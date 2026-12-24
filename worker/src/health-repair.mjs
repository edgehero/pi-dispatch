/**
 * The record of what pi-dispatch would start on a health target's issue (issue #1316, `REQ-HEALTH-TARGETS`). IT STARTS
 * NOTHING. A label trigger of the reviewed file opts in with `run.healthRepair: { project }`; once a minute every
 * issue of a target that is off is judged by the checks a roadmap's drive makes before a real start, and the verdict is
 * written down where it changed. A minute and not a measurement, because an issue is opened, worked on and labelled again between
 * two of those, and a start is compared with the last word before it. When a person starts the trigger's job on such an issue, that start is compared with the
 * last verdict before it (`compareStart`), and the last ten are held to drive's own bar (`shadowBar`). The bar is shown and
 * switches nothing.
 *
 * No queue is handed to this module and none is imported: what it needs of one, the issues being worked, comes in as a set of
 * references (`busyRefs`). A test walks its import graph and runs it whole with every queue method refusing.
 *
 * Keys, per project `<p>`: `health:repair:<p>` (the verdicts, the newest 200, `{ at, issue, source, target, would, reason,
 * trigger }`) and `health:repair:<p>:compared` (the comparisons, the newest 50, `{ at, jobId, started, would, same }`), each
 * 35 days after its last write; `health:repair:<p>:pulls`, which of the issues an open pull request closed at the last read of the
 * forge, and `health:repair:<p>:look:<minute>`, one worker's one look, both for minutes. References, ids, times and closed words only.
 */
import { readFileSync } from "node:fs";
import { DRIVE_BAR, compareStart, driveSkipsJob, jobIssueRefOf, servedMembersOf, shadowBar } from "./roadmap-drive.mjs";
import { parseTriggersDocument } from "./triggers.mjs";
import { isHealthSource, matchesWatchFinding, watchFingerprint } from "./watch-contract.mjs";
import { readWatchIssue } from "./watch-issue.mjs";

export const HEALTH_REPAIR_JOURNAL_MAX = 200;
export const HEALTH_REPAIR_COMPARED_MAX = 50;
const TTL_MS = 35 * 86_400_000;
const LOOK_MS = 60_000;
/** How long one read of the project's open pull requests answers the looks after it. */
export const HEALTH_REPAIR_FORGE_MS = 5 * 60_000;
/**
 * Why a verdict is what it is: `would-start`, or the check that says no, in the order they are made. `being-worked` is a job
 * queued or running for the issue or a question open on it; `unread` is a check that could not be made.
 */
export const HEALTH_REPAIR_REASONS = Object.freeze(["would-start", "no-trigger", "being-worked", "open-pull-request", "day-cap", "unread"]);
export const healthRepairKeys = (project) => ({ journal: `health:repair:${project}`, compared: `health:repair:${project}:compared`, pulls: `health:repair:${project}:pulls` });

/** The label triggers of a parsed file that opt in to `project`'s repair record: `[{ index, trigger }]`. */
export function healthRepairTriggersOf(triggers, project) {
	return (Array.isArray(triggers) ? triggers : []).map((trigger, index) => ({ index, trigger })).filter(({ trigger }) => trigger?.on?.type === "label" && trigger?.run?.healthRepair?.project === project);
}

/** The issue rules of `source` that a finding of `target` would meet, each with that finding's fingerprint. */
export function healthIssueRules(doc, source, target) {
	const finding = { fields: { target }, severity: "warning" };
	return doc.triggers.filter((t) => t.on.type === "watch" && t.on.source === source && t.run.issue && matchesWatchFinding(t.on, finding)).map((t) => ({ target: t.run.issue, source, ruleId: t.on.id, fingerprint: watchFingerprint(source, t.on, finding) }));
}

/** The record over one Valkey client. */
export function makeHealthRepairStore(redis) {
	const push = async (key, row, max) => {
		await redis.multi().lpush(key, JSON.stringify(row)).ltrim(key, 0, max - 1).pexpire(key, TTL_MS).exec();
	};
	const rows = async (key, count) => ((await redis.lrange(key, 0, count - 1)) ?? []).map((text) => { try { return JSON.parse(text); } catch { return null; } }).filter((row) => row !== null && typeof row === "object");
	return {
		journal: (project, row) => push(healthRepairKeys(project).journal, row, HEALTH_REPAIR_JOURNAL_MAX),
		journalRows: (project, count = HEALTH_REPAIR_JOURNAL_MAX) => rows(healthRepairKeys(project).journal, count),
		compare: (project, row) => push(healthRepairKeys(project).compared, row, HEALTH_REPAIR_COMPARED_MAX),
		comparedRows: (project, count = DRIVE_BAR.compared) => rows(healthRepairKeys(project).compared, count),
		/** One minute's look at a project, for one worker. */
		look: async (project, now) => (await redis.set(`${healthRepairKeys(project).journal}:look:${Math.floor(now / LOOK_MS)}`, "1", "PX", 2 * LOOK_MS, "NX")) === "OK",
		async pulls(project) {
			try {
				const kept = JSON.parse((await redis.get(healthRepairKeys(project).pulls)) ?? "null");
				return Number.isFinite(kept?.at) && [kept.issues, kept.closed, kept.unread].every(Array.isArray) ? kept : null;
			} catch (error) {
				if (error instanceof SyntaxError) return null;
				throw error;
			}
		},
		keepPulls: (project, kept) => redis.set(healthRepairKeys(project).pulls, JSON.stringify(kept), "PX", HEALTH_REPAIR_FORGE_MS),
	};
}

/**
 * `makeHealthRepair(...)` -> `{ record(project), noteStart(job, project) }`. `healthStates(source)` the kept
 * states by target, `readItems(members)` the open items of those repositories (`readRoadmapItems`), `busyRefs()` the issues
 * being worked, `dayCapReached(project, run)` whether the project's own day cap would refuse that trigger's job now
 * (`health-day-cap.mjs`), `runIdOf(job)` its run.
 */
export function makeHealthRepair({ redis, store, healthStates, triggersPath, readFile = readFileSync, readItems, busyRefs, dayCapReached, runIdOf, now = Date.now, log = () => {} }) {
	const document = () => parseTriggersDocument(readFile(triggersPath, "utf8"), triggersPath);
	const attempt = async (read) => {
		try {
			return { value: await read() };
		} catch {
			return null;
		}
	};
	/** The open issues of the project's targets that are off now: `[{ ref, member, source, target }]`. */
	async function offIssues(doc, project) {
		const out = new Map();
		for (const [source, declared] of Object.entries(doc.watchSources ?? {})) {
			if (!isHealthSource(declared) || declared.project !== project) continue;
			const states = await healthStates(source);
			for (const { id } of declared.health.targets) {
				if (states.get(id)?.state !== "off") continue;
				for (const rule of healthIssueRules(doc, source, id)) {
					const issue = await readWatchIssue(redis, rule);
					if (issue?.state !== "mapped" || issue.issueId === null) continue;
					const member = `${rule.target.kind}:${rule.target.repo}`;
					out.set(`${member}#${issue.issueId}`, { ref: `${member}#${issue.issueId}`, member, source, target: id });
				}
			}
		}
		return [...out.values()];
	}
	/**
	 * Which of `asked` (`[{ ref, member }]`) an open pull request closes: `{ closed, unread }`, sets of references and of repositories
	 * that could not be read. The forge is asked once in `HEALTH_REPAIR_FORGE_MS` over all workers, a read that failed included; sooner
	 * for an issue that read did not ask of, and for one whose run has just ended (`ended`), which is when a pull request appears.
	 */
	async function openPulls(project, asked, ended) {
		let kept = await store.pulls(project);
		const at = now();
		if (kept === null || ended || !(at >= kept.at && at - kept.at < HEALTH_REPAIR_FORGE_MS) || asked.some(({ ref }) => !kept.issues.includes(ref))) {
			const members = [...new Set(asked.map((i) => i.member))];
			const items = await attempt(() => readItems(members));
			const closes = new Set((items?.value?.items ?? []).filter((i) => i.kind === "pr").flatMap((i) => (Array.isArray(i.closes) ? i.closes : [])));
			const refs = asked.map((i) => i.ref);
			kept = { at, issues: refs, closed: refs.filter((ref) => closes.has(ref)), unread: items === null ? members : (items.value?.repos ?? []).filter((r) => r.state !== "read" || r.cut === true).map((r) => r.member) };
			await store.keepPulls(project, kept);
		}
		return { closed: new Set(kept.closed), unread: new Set(kept.unread) };
	}
	return {
		/**
		 * Judges each off target's issue and writes down the verdicts that changed. Never throws. `once` is one object for all the
		 * projects of one look: what is being worked is every project's answer, and the queue is asked for it once.
		 */
		async record(project, once = {}) {
			try {
				const doc = document();
				const repairs = healthRepairTriggersOf(doc.triggers, project);
				if (repairs.length === 0) return;
				const issues = await offIssues(doc, project);
				if (issues.length === 0 || !(await store.look(project, now()))) return;
				for (const issue of issues) issue.repair = repairs.find((r) => servedMembersOf([r], [issue.member]).has(issue.member)) ?? null;
				const last = new Map();
				for (const row of await store.journalRows(project)) if (!last.has(row.issue)) last.set(row.issue, row);
				const busy = await (once.busy ??= attempt(busyRefs));
				// No word of the forge is needed for an issue nobody would start or somebody works on.
				const asked = issues.filter((i) => i.repair !== null && busy?.value.has(i.ref) !== true);
				const pulls = asked.length === 0 ? null : await openPulls(project, asked, asked.some((i) => busy !== null && last.get(i.ref)?.reason === "being-worked"));
				const caps = new Map();
				for (const { repair } of asked) if (!caps.has(repair.index)) caps.set(repair.index, await attempt(() => dayCapReached(project, repair.trigger.run)));
				for (const { ref, member, source, target, repair } of issues) {
					const trigger = repair?.index ?? null;
					const capped = caps.get(trigger) ?? null;
					const reason = trigger === null ? "no-trigger"
						: busy?.value.has(ref) ? "being-worked"
						: pulls.closed.has(ref) ? "open-pull-request"
						: capped?.value === true ? "day-cap"
						: busy === null || capped === null || pulls.unread.has(member) ? "unread"
						: "would-start";
					const row = { at: new Date(now()).toISOString(), issue: ref, source, target, would: reason === "would-start" ? ref : null, reason, trigger };
					const before = last.get(ref);
					if (before?.reason === reason && before?.trigger === trigger) continue;
					await store.journal(project, row);
				}
			} catch (error) {
				log("health_repair_unrecorded", { project, code: typeof error?.code === "string" ? error.code : "error" });
			}
		},
		/** A person's start with a repair trigger on an issue the record knows, compared with its last word before it. Never throws. */
		async noteStart(job, project) {
			try {
				const started = jobIssueRefOf(job?.data);
				const index = job?.data?.trigger?.matched?.index;
				if (started === null || !Number.isSafeInteger(index) || job.data.startedBy !== undefined || job.data.followUp !== undefined || driveSkipsJob(job.data)) return;
				if (!healthRepairTriggersOf(document().triggers, project).some((r) => r.index === index)) return;
				const verdicts = (await store.journalRows(project)).filter((row) => row.issue === started);
				if (verdicts.length === 0) return;
				const jobId = runIdOf(job);
				if ((await store.comparedRows(project, HEALTH_REPAIR_COMPARED_MAX)).some((row) => row.jobId === jobId)) return;
				const startedAt = Number.isFinite(job.data.recoveryOfCreatedAt) ? job.data.recoveryOfCreatedAt : Number.isFinite(job.timestamp) ? job.timestamp : now();
				await store.compare(project, { at: new Date(now()).toISOString(), jobId, ...compareStart(verdicts, started, startedAt) });
			} catch (error) {
				log("health_repair_uncompared", { project, code: typeof error?.code === "string" ? error.code : "error" });
			}
		},
	};
}

/** The record as a page reads it: the last ten compared starts, how many matched, drive's bar, and each issue's last verdict. */
export async function readHealthRepair(store, project) {
	const [compared, journal] = await Promise.all([store.comparedRows(project), store.journalRows(project)]);
	const verdicts = new Map();
	for (const row of journal) if (typeof row.issue === "string" && !verdicts.has(row.issue)) verdicts.set(row.issue, { at: row.at ?? null, issue: row.issue, source: row.source ?? null, target: row.target ?? null, would: typeof row.would === "string", reason: HEALTH_REPAIR_REASONS.includes(row.reason) ? row.reason : "unread" });
	const { compared: count, same, met } = shadowBar(compared);
	return {
		compared: compared.map((row) => ({ at: row.at ?? null, jobId: row.jobId ?? null, started: row.started ?? null, would: row.would ?? null, same: row.same === true })),
		matched: same, count, bar: { ...DRIVE_BAR, met }, verdicts: [...verdicts.values()],
	};
}
