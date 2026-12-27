/**
 * Where a project's weeks are kept, and who closes them (issue #1572, `INT-WEEK-RECORD`).
 *
 *   week:p:<project>   a hash of Monday to that week's record (week-record.mjs), the newest `WEEK_KEPT`, a year of them;
 *   week:zone          the console's time zone, which a week starts and ends in; a worker's own until a console said one;
 *   week:claim         which worker closes now, for `WEEK_CLAIM_MS`.
 *
 * WHO. Every worker looks every `WEEK_TICK_MS`; the one that takes the claim closes what is due for every project, from one reading of the
 * run history. A record is written where there is none and never over one, so a week is closed once however many look.
 *
 * WHEN. `WEEK_WAIT_MS` after the week ended, and up to `WEEK_LOOK_WAIT_MS` while an item of it was not looked at since (a machine that was off,
 * a forge that did not answer), or an hour after this worker started where that is later: past that it is closed as it is known, and says that what became of a task is not known. A project seen for the first time gets
 * the last `WEEK_BACK` weeks at once, each as partial as the kept runs make it; one that no run and no task reaches is marked as nothing
 * known (`-`), and no page draws it as a week in which nothing happened.
 *
 * A read that fails writes nothing: the next look tries again. The run history itself is only read, never changed.
 */
import { randomUUID } from "node:crypto";
import { readCapacityRecords, recordsWholeFrom } from "./capacity-records.mjs";
import { makeFolderTasks } from "./folder-tasks.mjs";
import { makePlans } from "./goal-plan.mjs";
import { liveHostNamesOf, readLiveHosts } from "./host-registry.mjs";
import { parseLocalItem } from "./local-item.mjs";
import { partsOf } from "./project-parts.mjs";
import { progressOf } from "./progress-record.mjs";
import { makeProgressStore } from "./progress-store.mjs";
import { decisionsOf } from "./roadmap-decisions.mjs";
import { roadmapKeys } from "./roadmap-store.mjs";
import { recordInProject } from "./cost-fold.mjs";
import { WEEK_REACH_BEFORE_MS, isZone, parseWeek, weekAfter, weekAt, weekCountOf, weekOf } from "./week-record.mjs";
import { WORK_ITEM_RE, runItemOf, workAliasKey, workFactsKey, workLabelsKey, workLabelsOf } from "./work-record.mjs";

export const WEEK_PREFIX = "week";
export const WEEK_ZONE_KEY = "week:zone";
export const WEEK_CLAIM_KEY = "week:claim";
export const weekKey = (project, prefix = WEEK_PREFIX) => `${prefix}:p:${project}`;
/** A year of weeks, and the one a leap leaves. */
export const WEEK_KEPT = 53;
/** The key goes this long after its last write: a project that is gone keeps nothing past what a year of weeks would. */
export const WEEK_TTL_MS = 400 * 86_400_000;
export const WEEK_TICK_MS = 10 * 60_000;
export const WEEK_CLAIM_MS = 10 * 60_000;
export const WEEK_WAIT_MS = 60 * 60_000;
export const WEEK_LOOK_WAIT_MS = 24 * 60 * 60_000;
/** And never longer than this, for a worker that just started and has its looks still to make. */
export const WEEK_LOOK_WAIT_MOST_MS = 7 * 86_400_000;
export const WEEK_BACK = 4;
/** A week nothing is known of. */
const NOTHING = "-";
const MGET_MAX = 500;

// KEYS: the hash. ARGV: Monday, its record, how many are kept, the key's TTL. Written where there is none, the oldest cut past the bound.
const KEEP = `-- week-keep
if redis.call('HSETNX', KEYS[1], ARGV[1], ARGV[2]) == 0 then return 0 end
local weeks = redis.call('HKEYS', KEYS[1])
table.sort(weeks)
for i = 1, #weeks - tonumber(ARGV[3]) do redis.call('HDEL', KEYS[1], weeks[i]) end
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1`;
const RELEASE = `-- week-release
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;
export const WEEK_SCRIPTS = Object.freeze({ KEEP, RELEASE });

/** The weeks over one Valkey client. Throws where Valkey does not answer. */
export function makeWeekStore({ redis }) {
	return {
		/** The console's zone, or null where none said one this build knows. */
		async zone() {
			const zone = await redis.get(WEEK_ZONE_KEY);
			return isZone(zone) ? zone : null;
		},
		/** A console says its zone. */
		async sayZone(zone) {
			if (isZone(zone)) await redis.set(WEEK_ZONE_KEY, zone);
		},
		/** The records of the weeks `mondays`, in order: the record, `{ newer: true }`, or null for one that is not there, not known or does not read. */
		async read(project, mondays) {
			if (mondays.length === 0) return [];
			return (await redis.hmget(weekKey(project), ...mondays)).map((raw) => (raw === null || raw === undefined || raw === NOTHING ? null : parseWeek(raw)));
		},
		/** Which of `mondays` nobody closed yet. */
		async open(project, mondays) {
			const got = await redis.hmget(weekKey(project), ...mondays);
			return mondays.filter((_week, i) => got[i] === null || got[i] === undefined);
		},
		/** Keep a week, or that nothing is known of it (`record` null): whether it was written. */
		async keep(project, week, record) {
			return Number(await redis.eval(KEEP, 1, weekKey(project), week, record === null ? NOTHING : JSON.stringify(record), String(WEEK_KEPT), String(WEEK_TTL_MS))) === 1;
		},
		async claim(token) {
			return (await redis.set(WEEK_CLAIM_KEY, token, "PX", WEEK_CLAIM_MS, "NX")) === "OK";
		},
		async release(token) {
			await redis.eval(RELEASE, 1, WEEK_CLAIM_KEY, token);
		},
	};
}

/** A JSON value of Valkey's, or null for none and for one that does not read. */
const stored = (raw) => { try { return typeof raw === "string" ? JSON.parse(raw) : null; } catch { return null; } };

/**
 * `makeWeekReader(...)` -> `read({ project, weeks, records? })`: the records of one project's weeks as they count now, in the order asked, which
 * must be oldest first. `project` is its row of projects.json; `history()` one reading of the run history for several projects. `automations()`
 * answers the triggers file's rows (`automationRows`) or null, `plansFile()` `{ subscriptions, pricing, unread }` (`declaredPlans`).
 * Throws where Valkey does not answer, since nothing is then known.
 */
export function makeWeekReader({ redis, logsDir, retentionDays = 30, localHost = null, indexMax, now = Date.now, automations = () => null, plansFile = async () => ({ subscriptions: [], unread: false }), liveHosts = async () => liveHostNamesOf(await readLiveHosts(redis, { now, prune: false })), readRecords = readCapacityRecords, folder = makeFolderTasks({ redis, now: async () => now() }), fs, yielding = true }) {
	const store = makeWeekStore({ redis });
	const plansOf = makePlans({ redis, now });
	const progress = makeProgressStore({ redis, now });
	async function mget(keys) {
		const out = [];
		for (let i = 0; i < keys.length; i += MGET_MAX) out.push(...(await redis.mget(...keys.slice(i, i + MGET_MAX))));
		if (out.length !== keys.length) throw new Error("the week's read answered for another number of keys");
		return out;
	}
	/** Every machine's runs since a week before `week`, with from when on they are whole. */
	async function history(week) {
		const sinceMs = Math.max(0, week.fromMs - WEEK_REACH_BEFORE_MS);
		const read = await readRecords({ redis, logsDir, sinceMs, nowMs: now(), retentionDays, localHost, fs, yielding, ...(indexMax ? { indexMax } : {}) });
		if (read.mirrorState.startsWith("unreachable")) throw new Error("the run mirror did not answer");
		const whole = recordsWholeFrom(read, { localHost, live: await liveHosts(), nowMs: now() });
		const [plans, folderRows] = await Promise.all([plansFile(), folder.rows()]);
		return { records: read.records, wholeFromMs: whole.fromMs, unread: whole.partial, plans, rows: automations(), folderRows };
	}
	/** `late` is filled with the Mondays whose items were not all looked at since the week ended. */
	async function read({ project, weeks, given = null, late = new Set() }) {
		const h = given ?? (await history(weeks[0]));
		const rules = project.taskKinds ?? [];
		const worked = [...new Set(h.records.filter((r) => recordInProject(r, project.id)).map(runItemOf).filter((item) => item !== null))];
		// A job's own pull request is its issue's task, also where no run on the issue itself is in reach.
		const aliases = new Map((await mget(worked.map((item) => workAliasKey(item)))).map((issue, i) => [worked[i], issue]).filter(([, issue]) => typeof issue === "string" && WORK_ITEM_RE.test(issue)));
		const items = [...new Set(worked.map((item) => aliases.get(item) ?? item))];
		const [factsRaw, labelsRaw, roadmapRaw, planRows, before] = await Promise.all([
			mget(items.map((item) => workFactsKey(item))),
			mget(items.map((item) => workLabelsKey(item))),
			redis.get(roadmapKeys(project.id).items),
			plansOf.rows(project.id),
			// Every week that is kept: a task counts once, however late its second pull request comes.
			store.read(project.id, Array.from({ length: WEEK_KEPT }, (_, i) => weekAfter(weeks[0].week, -1 - i))),
		]);
		const facts = new Map(items.map((item, i) => [item, stored(factsRaw[i])]));
		const labels = new Map(items.map((item, i) => [item, workLabelsOf(stored(labelsRaw[i]))]).filter(([, l]) => l !== null));
		const doneList = stored(roadmapRaw)?.done;
		const done = new Map((Array.isArray(doneList) ? doneList : []).filter((d) => typeof d?.ref === "string").map((d) => [d.ref.toLowerCase(), d]));
		const kept = h.folderRows.filter(({ item, task }) => task?.closed?.how === "applied" && parseLocalItem(item)?.project === project.id).map(({ item, task }) => ({ ref: item, at: Date.parse(task.closed.at) }));
		// A plan of a later release, or one that does not read, leaves the goal's number not known.
		const plans = planRows.some((row) => row.plan === null) ? null : planRows.map((row) => row.plan);
		const counted = new Set(before.flatMap((w) => (w?.tasks ?? []).map((t) => t.ref)));
		const parts = partsOf(project);
		const shown = parts.length === 0 ? null : await Promise.all([
			progress.parts(project.id, parts.map((part) => part.id)), progress.paths(items), progress.repairItems(project.id), progress.pictures(project.id, weeks.map((w) => w.week)),
			Promise.all(weeks.map((w) => progress.askedIn(project.id, w.fromMs, w.toMs))), redis.get(roadmapKeys(project.id).decisions),
		]);
		return weeks.map((week, i) => {
			const { record, behind } = weekCountOf({
				project: project.id, week, nowMs: now(), records: h.records, wholeFromMs: h.wholeFromMs, unread: h.unread, subscriptions: h.plans.subscriptions, pricing: h.plans.pricing,
				rules, rows: h.rows, facts, done, labels, kept, before: counted, aliases, plans, short: h.plans.unread ? ["plans-unread"] : [],
			});
			for (const t of record.tasks) counted.add(t.ref);
			// Issue #1668: what the week was for the project's parts, where it names some.
			if (shown !== null) {
				const [kept, paths, repairItems, pictures, asked, decisions] = shown;
				const of = progressOf({ project, parts: kept, week, nowMs: now(), tasks: record.tasks, labels, paths, repairItems, asked: asked[i], picture: pictures[i], decided: decisionsOf(decisions).decided ?? [] });
				if (of !== null) record.progress = of;
			}
			if (behind) late.add(week.week);
			return record;
		});
	}
	return { store, history, read };
}

/** Whether nothing a week counts is known: no day of it is in the kept runs, and no task finished in it. */
export const isNothingCounted = (record) => record.days.length === 7 && record.runs === 0 && record.tasks.length === 0;
/** Whether nothing at all is known of a week, its project's parts neither. */
export const isNothingKnown = (record) => isNothingCounted(record) && record.progress === undefined;

/**
 * `makeWeekCloser(...)` -> `{ tick, start, close }`: closes every project's weeks that are over. `projects()` the live projects, `zone` this
 * worker's own time zone, used until a console said one. Never throws; a fault is logged by its code and tried again at the next look.
 */
export function makeWeekCloser({ reader, projects, zone, now = Date.now, log = () => {}, token = randomUUID, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
	const { store } = reader;
	const startedAt = now();
	/** Until when a week waits for looks that are behind. */
	const waitsUntil = (week) => Math.max(week.toMs + WEEK_LOOK_WAIT_MS, Math.min(startedAt + WEEK_WAIT_MS, week.toMs + WEEK_LOOK_WAIT_MOST_MS));
	let timer = null;
	let running = null;
	async function closeAll() {
		const list = projects() ?? [];
		if (list.length === 0) return 0;
		const own = (await store.zone()) ?? (isZone(zone) ? zone : "UTC");
		// The weeks that are over, the newest `WEEK_BACK`, oldest first.
		const last = weekAt(now() - WEEK_WAIT_MS, own).week;
		const mondays = Array.from({ length: WEEK_BACK }, (_, i) => weekAfter(last, i - WEEK_BACK));
		const due = [];
		for (const project of list) {
			const open = await store.open(project.id, mondays);
			if (open.length > 0) due.push({ project, weeks: open.map((week) => weekOf(week, own)) });
		}
		if (due.length === 0) return 0;
		const mine = token();
		if (!(await store.claim(mine))) return 0;
		let closed = 0;
		try {
			const oldest = due.map((d) => d.weeks[0]).sort((a, b) => a.fromMs - b.fromMs)[0];
			const given = await reader.history(oldest);
			for (const { project, weeks } of due) {
				try {
					// All of them are counted before the first is kept: what an earlier one counted a later one does not.
					const late = new Set();
					const records = await reader.read({ project, weeks, given, late });
					if (weeks.some((week) => late.has(week.week) && now() < waitsUntil(week))) continue;
					for (const record of records) if (await store.keep(project.id, record.week, isNothingKnown(record) ? null : record)) closed += 1;
				} catch (error) {
					log("week_not_closed", { project: project.id, reason: typeof error?.code === "string" ? error.code : "error" });
				}
			}
		} finally {
			await store.release(mine).catch(() => {});
		}
		if (closed > 0) log("weeks_closed", { count: closed });
		return closed;
	}
	const tick = () => (running ??= closeAll().catch((error) => { log("week_not_closed", { project: null, reason: typeof error?.code === "string" ? error.code : "error" }); return 0; }).finally(() => { running = null; }));
	return {
		tick,
		start() {
			if (timer !== null) return this;
			timer = setIntervalFn(() => void tick(), WEEK_TICK_MS);
			timer?.unref?.();
			void tick();
			return this;
		},
		async close() {
			if (timer !== null) clearIntervalFn(timer);
			timer = null;
			await running;
		},
	};
}
