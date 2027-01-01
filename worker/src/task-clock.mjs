/**
 * How long a task is worked on (issue #1699, `INT-TASK-CLOCK-KEYS`): one machine looks once a minute at every task that is followed, runs or waits in
 * line, and keeps on its clock whether its time counts and which step it is at. When a task ends, what it took goes to the list of its automation.
 *
 *   work:c:<item>      its clock, JSON, `WORK_KEPT_MS` after its last write (task-times.mjs `clockOf`)
 *   work:took:<mark>   the last finished tasks of an automation, by its mark (trigger-identity.mjs `automationMark`), `TOOK_KEPT_MS` after its last write
 *   work:clock:look    which machine looks this minute
 *   needs:late         the tasks that take longer than usual and did not end: field its reference, value `{ v: 1, at, job, step, said?, off? }`
 *
 * MEASURED BY LOOKING, not by events: a run that a stopped machine lost, a pause that a person lifted in the file or a merge on the forge all show at the
 * next look, and none of them has to remember to say so. A minute goes to where the task stood at its beginning, and a gap of more than
 * `CLOCK_GAP_MS` between two looks, a night with every machine off, goes to nobody.
 *
 * WHAT DOES NOT COUNT is what a person or a known time holds up (`standsAt`, `HELD_WHYS`, `FOLLOW_UP_STILL`). So a task that only waits for its answer
 * or for the end of quiet hours never becomes late. A machine that is away does count: nobody planned that, and the message is how a person hears of it.
 *
 * EACH AUTOMATION HAS ITS OWN TIME. A task that one automation sorted and another fixed is measured for each from its own first run on: the first run
 * of one that did not work on it before begins a time of its own beside the others. One whose first run was over before anybody looked, as each
 * task that was there at the upgrade, has a beginning that nobody saw (`part`): it shows a time, is never late and is in no list.
 *
 * LATE IS ONCE. A clock keeps that its task became late, whatever comes after: another run, a merge, a task that is opened again. Which machine says it
 * is settled by the message's own claim (needs-person.mjs), and only a machine with the script asks.
 */
import { randomUUID } from "node:crypto";
import { deferKey } from "./defer-reasons.mjs";
import { fingerprint } from "./fingerprint.mjs";
import { folderTaskFacts } from "./folder-tasks.mjs";
import { folderTaskOfJob } from "./local-item.mjs";
import { MAIN_TRIES_MAX } from "./main-check.mjs";
import { isMergeReview } from "./merge-review.mjs";
import { parseWorkItem } from "./pr-look.mjs";
import { TOOK_KEPT_MS, WORK_KEPT_MS } from "./retention.mjs";
import { CLOCK_AUTOMATIONS_MAX, CLOCK_GAP_MS, CLOCK_LOOK_MS, NEEDS_LATE_KEY, TASK_CLOCK_VERSION, TIMES_KEPT, TIME_STEPS, autoNow, clockOf, halfOf, lateAskOf, taskClockKey, tookKey, tookOf } from "./task-times.mjs";
import { automationMark, queuedByRows } from "./trigger-identity.mjs";
import { AFTER_MERGE_TYPE } from "./triggers.mjs";
import { endedOf, laneOf } from "./work-lanes.mjs";
import { WORK_ITEM_RE, parseWorkDueMember, reviewedItemOf, workAliasKey, workDueKey, workFactsKey, workItemOf } from "./work-record.mjs";

export const TASK_CLOCK_LOOK_KEY = "work:clock:look";
/** A little shorter than a look, so the next one is taken by whichever machine comes first. */
const LEASE_MS = CLOCK_LOOK_MS - 5_000;
const COMMAND_MS = 5_000;
/** The most jobs read of one queue and state. A task whose job is past it reads as one with none, so its time stands still and it is never late for it. */
export const CLOCK_JOBS_READ = 1_000;
/** A task whose record is younger than this had its first run between two looks. */
const FIRST_RUN_MS = 3 * CLOCK_LOOK_MS;
/** A merge that main's test did not list for this long has none (`MAIN_UNSEEN_MS` of the console). */
export const MAIN_UNSEEN_MS = 15 * 60_000;
/** A job taken this short ago may still be refused at its pickup, so it did not begin yet. The machine that took it wrote when, and its clock may be ahead of this one's. */
export const PICKUP_MS = 30_000;
/** A message that another machine claimed and that nobody wrote down as sent this long after it is not said to have gone out: that machine stopped in between. */
export const LATE_SURE_MS = 10 * 60_000;
/** One that became late longer ago is told to nobody: the script came only now, or no machine with one was there. */
export const LATE_TELL_MS = 24 * 3_600_000;
/** A task's clock is written again at least once a day while it stands still, so it stays as long as its record does. */
const REFRESH_MS = 24 * 3_600_000;

/**
 * Why a job waits that a person or a known time holds up (defer-reasons.mjs): quiet hours and pauses, a day it waits for, a plan or a model's
 * dollars that are used up until they are not, a sign-in, a fault with a request of its own, and a machine that a person has to upgrade.
 */
export const HELD_WHYS = Object.freeze(["pause-window", "dispatcher-paused", "deferred-start", "deferred-start-reread", "wait-after", "wait-hold", "subscription-quota", "subscription-reserve", "agent-limit", "model-window", "login-signed-out", "fault", "newer-release"]);

/** Why a follow-up waits (follow-up.mjs `FOLLOW_UP_HELD`) that a person or a known time holds up: dispatch is paused, a request is open or put off, its item was closed. */
export const FOLLOW_UP_STILL = Object.freeze(["paused", "asked", "on-hold", "item-closed"]);

/** Whether Valkey itself is gone, and not one key of it wrong: the next task would wait as long. */
const isGone = (error) => typeof error?.code === "string" || error?.name === "MaxRetriesPerRequestError" || error?.message === "Connection is closed.";

const bounded = (promise, ms = COMMAND_MS) => {
	let timer;
	return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("valkey did not answer"), { code: "ETIMEDOUT" })), ms); timer.unref?.(); })]).finally(() => clearTimeout(timer));
};

/**
 * Where a task stands for its clock, `{ step, goes }`, or `{ over: true }` once it is done. `step` is null where a person has it on the way: it stays
 * the one it was. `facts` the lane facts, `live` what is there of it now: `{ running, queued, held, reviewing, reviewHeld, main }`, `held` where every
 * job of it in line is held up (`HELD_WHYS`, or a paused queue), `main` whether a test of main has its merge still to answer for (`mainOf`).
 * Whether it asks a person something is not known here: whoever takes `goes` asks that first.
 */
export function standsAt(facts, { running = false, queued = false, held = false, reviewing = false, reviewHeld = false, main = null } = {}, now = Date.now()) {
	if (running) return { step: "build", goes: true };
	if (queued) return { step: "build", goes: !held };
	if (facts === null) return { step: null, goes: false };
	if (endedOf(facts) !== null) return main === null ? { over: true } : { step: "main", goes: main === "waits" };
	if (facts.folder) return ["asked", "queued"].includes(facts.folder.state) ? { step: "build", goes: true } : { step: facts.folder.state === "change" ? "merge" : null, goes: false };
	// No look comes any more, so what its checks said last says nothing of now.
	if (facts.look === "stopped" || facts.look === "capped") return { step: null, goes: false };
	const lane = laneOf(facts, {}, now)?.lane ?? null;
	if (lane === "line") return facts.followUp?.end?.choice === "close" ? { step: "merge", goes: true } : { step: "build", goes: !(facts.followUp?.word === "held" && FOLLOW_UP_STILL.includes(facts.followUp.why)) };
	if (lane === "merge") return { step: "merge", goes: facts.gate?.mode === "merge" && facts.gate.outcome === "waiting" };
	if (lane !== "review") return { step: null, goes: false };
	if (facts.pr?.draft === true) return { step: "merge", goes: false };
	if (facts.measured !== false && (facts.checks === null || facts.checks?.state === "pending")) return { step: "test", goes: true };
	return reviewing ? { step: "review", goes: !reviewHeld } : { step: "merge", goes: false };
}

/** What a test of main still says of a merged pull request: `waits`, `fails`, or null where none does or none is there. `state` is main's (main-check.mjs). */
export function mainOf(state, pr, now) {
	if (state === null || state.unread === true || state.seen === null || pr?.state !== "merged") return null;
	const test = state.merges.find((m) => m.number === pr.number)?.test ?? null;
	if (test === null) return Number.isFinite(pr.closedAt) && pr.closedAt > state.seen.at && now - pr.closedAt <= MAIN_UNSEEN_MS ? "waits" : null;
	if (test === "failed") return "fails";
	return test === "waiting" && !(state.tries >= MAIN_TRIES_MAX && state.run === null && state.want === null) ? "waits" : null;
}

/** Whether how it ended is a task that was done: a merge, an issue that closed as done, a change that was applied. One that was dropped says nothing of how long the work takes. */
export function wasDone(facts) {
	if (facts.folder) return facts.folder.closed?.how === "applied" && !facts.folder.back;
	return facts.pr !== null && facts.pr !== undefined ? facts.pr.state === "merged" : facts.closedAs !== "not-planned";
}

/**
 * A clock as it is at this look, or `before` itself where nothing moved. `at` is what `standsAt` said, with `goes` false where it asks a person.
 * `marks` the automations of its jobs now, each `{ mark, begun }`; `came` the one whose run came and went between two looks, or null; `part` where its
 * first run began before anybody looked.
 */
export function clockStep(before, { item, at, marks = [], came = null, part = false, now }) {
	const passed = before !== null && before.goes ? now - before.seen : 0;
	const counted = (before?.counted ?? 0) + (passed > 0 && passed <= CLOCK_GAP_MS ? passed : 0);
	let autos = before?.autos ?? [];
	for (const { mark, begun } of marks) {
		const had = autos.find((a) => a.mark === mark);
		// One that begins again is the one it goes by from now on.
		if (had === undefined) autos = [...autos, { mark, from: begun ? counted : null, at: {}, ...(part && { part: true }) }].slice(-CLOCK_AUTOMATIONS_MAX);
		else if (begun) autos = [...autos.filter((a) => a !== had), had.from === null ? { ...had, from: counted } : had];
	}
	// That one alone: another that only stood in line and was taken out of it never worked on the task.
	if (came !== null && marks.length === 0) autos = autos.map((a) => (a.from === null && a.mark === came ? { ...a, from: counted } : a));
	const reached = at.step === null ? 0 : TIME_STEPS.indexOf(at.step);
	autos = autos.map((a) => {
		const missing = a.from === null ? [] : TIME_STEPS.slice(1, reached + 1).filter((step) => a.at[step] === undefined);
		return missing.length === 0 ? a : { ...a, at: { ...a.at, ...Object.fromEntries(missing.map((step) => [step, counted - a.from])) } };
	});
	// In line for the first time: what it waits there is not yet time that it is worked on.
	const goes = at.goes && autos.some((a) => a.from !== null);
	const { ended: _ended, ...rest } = before ?? { item, late: undefined };
	// A machine whose clock is behind the last one's never sets the look back, or the minutes between the two would count twice.
	const seen = before !== null && before.seen > now && before.seen - now <= CLOCK_GAP_MS ? before.seen : now;
	return { ...rest, item, seen, goes, step: at.step ?? before?.step ?? null, counted, autos };
}
/** Whether the two say the same but for when they were looked at, while the time stands still. */
const same = (a, b) => a !== null && !a.goes && !b.goes && a.step === b.step && a.counted === b.counted && a.ended === b.ended && JSON.stringify(a.autos) === JSON.stringify(b.autos);

/** Writes a value only where it is still what was read: a look that took too long never writes over the next one's. */
const SWAP = "if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]) return 1";
const SWAP_FIELD = "if redis.call('HGET', KEYS[1], ARGV[1]) ~= ARGV[2] then return 0 end redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) return 1";

const DUE_KINDS = Object.freeze(["github", "gitlab", "forgejo", "azure"]);
const chunked = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const jsonOf = (text) => { try { return JSON.parse(text); } catch { return null; } };

/**
 * The look. `queues()` every job queue; `entries()` the triggers file, `{ loaded, raw }`: as the loader has it, one that is off as none, and as a person
 * wrote it, which an automation's mark is made of; it throws where the file was not read. `folderTasks()` the tasks pi-dispatch keeps itself; `asked({ kind, repo, number, pullRequest })` whether a request is open on a task of a forge; `mainState(id)` main's
 * state by its automation. Never throws: what fails is one line in the log, and the next look goes on from what is kept.
 */
export function makeTaskClock({ redis, queues, entries, folderTasks = async () => [], asked, mainState = async () => null, now = Date.now, log = () => {}, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
	const note = (what, error) => { try { log("task_clock_unavailable", { what, code: typeof error?.code === "string" ? error.code : "error" }); } catch { /* nothing */ } };
	const mget = async (keys) => (await Promise.all(chunked(keys, 200).map((some) => bounded(redis.mget(...some))))).flat();

	/** Every job that is on a task, once, `{ item, id, state, held?, review, began, data }`, by the item its work is kept under. */
	async function jobsNow() {
		const rows = [];
		for (const queue of await queues()) {
			// BullMQ gives a paused queue's jobs as waiting too, and one can move on between two reads: the first place it was found in is where it is.
			const had = new Set();
			for (const [state, name] of [["active", "running"], ["paused", "paused"], ["waiting", "line"], ["prioritized", "line"], ["delayed", "delayed"], ["waiting-children", "line"]]) for (const job of await bounded(queue.getJobs([state], 0, CLOCK_JOBS_READ - 1), 4 * COMMAND_MS)) {
				const data = job?.data;
				if (data === undefined || data === null || had.has(job.id)) continue;
				had.add(job.id);
				// The deadline of a request waits for days and is no run of its task.
				if (name !== "running" && typeof data.trigger?.deliveryId === "string" && data.trigger.deliveryId.startsWith("expiry-")) continue;
				const review = isMergeReview(data);
				const item = review ? reviewedItemOf(data.mergeReview?.subject, data.mergeReview?.pullRequest) : folderTaskOfJob(data)?.item ?? workItemOf(data.kind, data.repo, data.target);
				if (item !== null) rows.push({ item, id: String(job.id), state: name, review, began: Number.isSafeInteger(job.processedOn) ? job.processedOn : null, data });
			}
		}
		const waiting = rows.filter((row) => row.state === "delayed");
		const whys = await Promise.all(waiting.map((row) => bounded(redis.hget(deferKey(row.id), "why"))));
		waiting.forEach((row, i) => { row.held = HELD_WHYS.includes(whys[i]); });
		for (const row of rows) if (row.state === "paused") row.held = true;
		const items = [...new Set(rows.map((row) => row.item))];
		const aliases = items.length === 0 ? [] : await mget(items.map((item) => workAliasKey(item)));
		const joined = new Map(items.map((item, i) => [item, typeof aliases[i] === "string" && WORK_ITEM_RE.test(aliases[i]) ? aliases[i] : item]));
		return rows.map((row) => ({ ...row, item: joined.get(row.item) }));
	}

	const folderMark = (item, flow) => fingerprint({ folder: item.slice(0, item.lastIndexOf("#")), flow: flow ?? null });
	/** The automation a job is of, by its mark; null where the file does not say for certain which. */
	function markOf(row, file) {
		const task = folderTaskOfJob(row.data);
		// A task in a folder has no entry in the file: the ones like it are those of its project and its skill.
		if (task !== null) return folderMark(task.item, row.data.flow);
		const found = file === null ? null : queuedByRows(file.loaded, row.data);
		const at = found === null ? [] : [...found.same, ...found.edited];
		const marks = new Set(at.map((i) => automationMark(file.raw[i])));
		return marks.size === 1 ? [...marks][0] : null;
	}
	/** The one of a task that nothing of runs or waits, by its last run: its row still has its forge and its skill. */
	function markOfLast(facts, file) {
		// One that was refused before it began worked on nothing.
		if (facts?.last?.ran === false) return null;
		if (facts?.folder) return facts.last ? folderMark(facts.item, facts.last.flow) : null;
		const entry = Number.isSafeInteger(facts?.last?.triggerIndex) ? file?.raw[facts.last.triggerIndex] : undefined;
		return entry !== undefined && typeof facts.last.flow === "string" && entry.run?.flow === facts.last.flow && entry.run.kind === facts.item?.slice(0, facts.item.indexOf(":")) ? automationMark(entry) : null;
	}

	async function look() {
		const start = now();
		const [members, rows, folder, lateNow] = await Promise.all([
			Promise.all(DUE_KINDS.map((kind) => bounded(redis.zrange(workDueKey(kind), 0, -1)))), jobsNow(), folderTasks(), bounded(redis.hgetall(NEEDS_LATE_KEY)),
		]);
		let file = null;
		try { file = entries(); } catch (error) { note("triggers", error); }
		const folderBy = new Map(folder.filter((row) => row?.task).map(({ item, task }) => [item, folderTaskFacts(task)]));
		const byItem = Map.groupBy(rows, (row) => row.item);
		const items = [...new Set([...members.flat().flatMap((m) => parseWorkDueMember(m)?.item ?? []), ...byItem.keys(), ...folderBy.keys()])];
		if (items.length === 0) return;
		const [factTexts, clockTexts] = await Promise.all([mget(items.map((item) => workFactsKey(item))), mget(items.map(taskClockKey))]);
		const mains = new Map();
		const mainAt = async (item, facts) => {
			const ref = facts?.pr?.state === "merged" && file !== null ? parseWorkItem(item) : null;
			const entry = ref === null ? undefined : file.loaded.find((e) => e?.on?.type === AFTER_MERGE_TYPE && e.run?.kind === ref.kind && String(e.run.repository).toLowerCase() === ref.repo.toLowerCase());
			if (entry === undefined) return null;
			if (!mains.has(entry.on.id)) mains.set(entry.on.id, bounded(mainState(entry.on.id)));
			return mainOf(await mains.get(entry.on.id), facts.pr, start);
		};
		const taken = new Map();
		const tookAll = (mark) => { if (!taken.has(mark)) taken.set(mark, bounded(redis.hgetall(tookKey(mark))).then(tookOf)); return taken.get(mark); };
		for (const [i, item] of items.entries()) {
			try {
				const read = jsonOf(factTexts[i]);
				const own = folderBy.get(item);
				const facts = own !== undefined ? { ...(read?.item === item ? read : { item }), folder: own } : read?.item === item && (read.v ?? 0) <= 1 ? read : null;
				await one(item, { facts, rows: byItem.get(item) ?? [], text: clockTexts[i] ?? null, file, tookAll, mainAt, start });
			} catch (error) {
				if (isGone(error)) throw error;
				note("task", error);
			}
		}
		for (const [item, text] of Object.entries(lateNow ?? {})) {
			const late = lateAskOf(text);
			// A newer release's stays that one's.
			if (late === null ? !(jsonOf(text)?.v > 1) : start - late.at > WORK_KEPT_MS) await bounded(redis.hdel(NEEDS_LATE_KEY, item));
		}
	}

	async function one(item, { facts, rows, text, file, tookAll, mainAt, start }) {
		const before = text === null ? null : clockOf(text);
		// A newer release's, which is that one's to keep.
		if (text !== null && before === null) return;
		const runs = rows.filter((row) => !row.review), reviews = rows.filter((row) => row.review);
		const running = runs.some((row) => row.state === "running");
		const line = runs.filter((row) => row.state !== "running");
		const live = {
			running, queued: line.length > 0, held: line.length > 0 && line.every((row) => row.held === true),
			reviewing: reviews.length > 0, reviewHeld: reviews.length > 0 && reviews.every((row) => row.held === true), main: await mainAt(item, facts),
		};
		const at = standsAt(facts, live, start);
		if (at.over) return before === null || before.ended !== undefined ? undefined : end(item, { before, text, facts, file, start });
		if (at.goes) at.goes = !(await asksNow(item, facts));
		const known = (row) => ({ mark: markOf(row, file), begun: row.state === "running" && (row.began === null || Math.abs(start - row.began) >= PICKUP_MS) });
		const ran = !neverRan(facts) && (facts?.runs ?? 0) > 0;
		let marks = runs.map(known).filter(({ mark }) => mark !== null).sort((a, b) => Number(a.begun) - Number(b.begun));
		const first = before === null || before.autos.length === 0;
		if (first && marks.length === 0) marks = [markOfLast(facts, file)].filter((mark) => mark !== null).map((mark) => ({ mark, begun: true }));
		if (first && marks.length === 0) return;
		const part = first && ((ran && !(Number.isSafeInteger(facts.since) && start - facts.since < FIRST_RUN_MS)) || runs.some((row) => row.state === "running" && row.began !== null && start - row.began >= FIRST_RUN_MS));
		let next = clockStep(before, { item, at, marks, came: markOfLast(facts, file), part, now: start });
		if (next.goes && next.late === undefined) {
			const auto = autoNow(next), whole = auto.part === true ? null : halfOf((await tookAll(auto.mark)).map((row) => row.took));
			const took = next.counted - auto.from;
			if (whole !== null && took > whole.longest) {
				// The message first: where this machine stops in between, the next look finds the task late again and its message asked for.
				const job = runs.find((row) => row.state === "running")?.id ?? rows[0]?.id ?? facts?.last?.runId ?? item;
				await bounded(redis.hsetnx(NEEDS_LATE_KEY, item, JSON.stringify({ v: 1, at: start, step: next.step ?? "build", job })));
				next = { ...next, late: { at: start, took, low: whole.low, high: whole.high } };
			}
		}
		if (!same(before, next) || start - before.seen > REFRESH_MS || next.late !== before.late) await keep(item, text, next);
	}
	/** Whether the one run its record has was refused before it began. */
	const neverRan = (facts) => facts?.runs === 1 && facts.last?.ran === false;
	const keep = (item, text, clock) => bounded(redis.eval(SWAP, 1, taskClockKey(item), text ?? "", JSON.stringify({ v: TASK_CLOCK_VERSION, ...clock }), String(WORK_KEPT_MS)));

	/** Whether a person is asked something on it. One that nobody could tell of counts as asked: its time stands still, and it is not late for it. */
	async function asksNow(item, facts) {
		if (facts?.folder) return facts.folder.asks === true;
		const ref = parseWorkItem(item);
		if (ref === null) return false;
		const change = facts?.type === "pull_request";
		try { return (await bounded(asked({ kind: ref.kind, repo: ref.repo, number: change ? null : ref.number, pullRequest: change ? ref.number : facts?.pr?.number ?? null }))) !== false; }
		catch (error) { note("asked", error); return true; }
	}

	/** It is done: what it took goes to each automation that worked on it, and the clock keeps when it ended. A task that is opened again goes on from here. */
	async function end(item, { before, text, facts, file, start }) {
		const ended = endedOf(facts);
		const last = clockStep(before, { item, at: { step: null, goes: false }, came: markOfLast(facts, file), now: start });
		// One whose only run a look saw at its pickup, where it was refused, is a person's work.
		if (wasDone(facts) && !neverRan(facts)) for (const auto of last.autos) {
			if (auto.from === null || auto.part === true) continue;
			const key = tookKey(auto.mark);
			// One that was over within a look took less than one.
			await bounded(redis.hset(key, item, JSON.stringify({ v: 1, took: Math.max(CLOCK_LOOK_MS, last.counted - auto.from), at: auto.at, end: ended.at })));
			const all = await bounded(redis.hgetall(key));
			const kept = new Set(tookOf(all).slice(0, TIMES_KEPT).map((row) => row.item));
			const gone = Object.keys(all ?? {}).filter((field) => !kept.has(field));
			if (gone.length > 0) await bounded(redis.hdel(key, ...gone));
			await bounded(redis.pexpire(key, TOOK_KEPT_MS));
		}
		await bounded(redis.hdel(NEEDS_LATE_KEY, item));
		await keep(item, text, { ...last, ended: ended.at });
	}

	let looking = false;
	/** One look, by the machine that comes first this minute. */
	async function tick() {
		if (looking) return false;
		looking = true;
		try {
			if ((await bounded(redis.set(TASK_CLOCK_LOOK_KEY, randomUUID(), "PX", LEASE_MS, "NX"))) !== "OK") return false;
			await look();
			return true;
		} catch (error) { note("look", error); return false; }
		finally { looking = false; }
	}
	let timer = null;
	return {
		tick, look,
		start() { if (timer === null) { timer = setIntervalFn(() => void tick(), CLOCK_LOOK_MS); timer?.unref?.(); void tick(); } },
		close() { if (timer !== null) clearIntervalFn(timer); timer = null; },
	};
}

/**
 * The message (`PI_ON_NEEDS_PERSON`, event `late`), on a machine with the script: once for each task that became late, by the message's own claim.
 * `off()` whether the switch for it is off: then none goes out, and none is sent for it later. `tell` is `makeNeedsPerson`'s `say`: whether this call
 * sent it. `said` is written only then, for a page says by it that a message went out; `off` where none did, or where nobody can tell.
 */
export function makeLateTell({ redis, tell, off = async () => false, now = Date.now, log = () => {}, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
	const note = (error) => { try { log("needs_person_unavailable", { what: "late", code: typeof error?.code === "string" ? error.code : "error" }); } catch { /* nothing */ } };
	let looking = false;
	// The ones another machine claimed, and since when this one knows: not since the task is late, which may be hours before a machine with the script came.
	const claimed = new Map();
	async function look() {
		if (looking) return;
		looking = true;
		try {
			const all = (await bounded(redis.hgetall(NEEDS_LATE_KEY))) ?? {};
			for (const item of claimed.keys()) if (!Object.hasOwn(all, item)) claimed.delete(item);
			for (const [item, text] of Object.entries(all)) {
				const late = lateAskOf(text);
				if (late === null || late.said !== undefined || late.off !== undefined || !WORK_ITEM_RE.test(item)) continue;
				const silent = now() - late.at > LATE_TELL_MS || (await Promise.resolve().then(off).catch((error) => (note(error), false)));
				const sent = !silent && (await tell({ event: "late", cue: late.step, jobId: late.job, id: item, generation: 0 }));
				// Another machine is at it, and writes so in a moment.
				if (!silent && !sent) {
					if (!claimed.has(item)) claimed.set(item, now());
					if (now() - claimed.get(item) <= LATE_SURE_MS) continue;
				}
				await bounded(redis.eval(SWAP_FIELD, 1, NEEDS_LATE_KEY, item, text, JSON.stringify({ v: 1, ...late, [sent ? "said" : "off"]: now() })));
			}
		} catch (error) { note(error); }
		finally { looking = false; }
	}
	let timer = null;
	return {
		look,
		start() { if (timer === null) { timer = setIntervalFn(() => void look(), CLOCK_LOOK_MS); timer?.unref?.(); void look(); } },
		close() { if (timer !== null) clearIntervalFn(timer); timer = null; },
	};
}
