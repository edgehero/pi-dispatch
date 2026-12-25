/**
 * A roadmap's drive (issue #1254): starting the runs of the items in Now. Shadow first: each update a project keeps in
 * drive mode journals what drive WOULD start (`driveCandidate`), and each run a person starts with the project's drive
 * trigger is compared with the journal's last word before it (`compareStart`). The record, ten starts of which at least
 * nine match (`DRIVE_BAR`), is what a person reads before real starts are switched on; nothing here starts a run.
 *
 * THE DRIVE TRIGGER is a label trigger of the reviewed triggers file that opts in with `run.roadmapDrive: { project }`
 * (`INT-TRIGGERS-FILE-CONTRACT`): drive starts the job that trigger's label would start on the item, and nothing else.
 *
 * WHAT DRIVE WOULD START: the first issue in Now, in its order, that a person, an agent, a job or a resident put there
 * (or that is pinned there), that nothing
 * works on (no queued or running job for it, no question parked on it, no open pull request that closes it), in a
 * repository a drive trigger serves, while Now holds fewer items being worked than the project's Now limit. A pull
 * request, a closed item, one the last read did not see, and one only the flow's own update put into Now are never
 * started (the owner's decision of 8 Dec: what residents and jobs put in Now counts, roadmap-edit.mjs). Nor is one that waits
 * for what blocks it (issue #1310, as its note of 16 Dec says drive must): an issue the forge says blocks it ("blocked by"), or one a
 * goal's plan says it needs (its "Needs #N", which only the plan knows on a forge whose link is not written), that is not known
 * to be closed: open in the last read, unread by a read cut short, or a task of the plan whose issue nobody knows.
 *
 * Keys, per project `<p>`: `roadmap:<p>:drive` (the journal, the newest `DRIVE_JOURNAL_MAX` rows, `{ at, jobId, roadmap,
 * would, reason }`) and `roadmap:<p>:drive:compared` (the comparisons, the newest `DRIVE_COMPARED_MAX`, `{ at, jobId,
 * started, would, same }`). References, ids, times and closed words only.
 */
import * as nodeFs from "node:fs";
import { lostJobsOf } from "./host-lost.mjs";
import { parseTriggers } from "./triggers.mjs";

/** `startedBy` of a job drive's real starts queued (roadmap-drive-start.mjs). */
export const DRIVE_STARTED_BY = "roadmap-drive";
export const DRIVE_JOURNAL_MAX = 200;
export const DRIVE_COMPARED_MAX = 50;
/** The shadow record a person reads before real starts: of the last ten compared starts, nine matched. */
export const DRIVE_BAR = Object.freeze({ compared: 10, same: 9 });
export const DRIVE_REASONS = Object.freeze(["next-in-now", "now-empty", "now-full", "nothing-to-start", "not-placed-by-a-person", "waits-for-blockers", "waits-for-machine", "no-trigger", "queue-unread"]);
/** What the starter says of one item whose own machine holds it up (issue #1321): it is gone, or its queue is paused. The next of Now goes. */
export const DRIVE_MACHINE_WAITS = Object.freeze(["machine-away", "machine-paused"]);
export const driveKeys = (p) => ({ journal: `roadmap:${p}:drive`, compared: `roadmap:${p}:drive:compared` });

/** The label triggers of `triggers` (a parsed file) that opt in to `project`'s drive: `[{ index, trigger }]`. */
export function driveTriggersOf(triggers, project) {
	return (Array.isArray(triggers) ? triggers : []).map((trigger, index) => ({ index, trigger })).filter(({ trigger }) => trigger?.on?.type === "label" && trigger?.run?.roadmapDrive?.project === project);
}

/** A reader of the live triggers file's drive triggers, read on each call as the pickup's flags are: `(project) => [...]`. */
export function makeDriveTriggers({ triggersPath, fs = nodeFs }) {
	return function driveTriggers(project) {
		if (typeof triggersPath !== "string" || triggersPath === "") return [];
		try {
			return driveTriggersOf(parseTriggers(fs.readFileSync(triggersPath, "utf8"), triggersPath), project);
		} catch {
			return [];
		}
	};
}

/**
 * The project's members a drive trigger serves: its forge's members, narrowed to its `run.repository` where it has one
 * (an Azure trigger names the repository alone, which is a member's last segment: `azure:<project>/<repo>`).
 */
export function servedMembersOf(drives, members) {
	const served = new Set();
	for (const { trigger } of drives) {
		for (const m of Array.isArray(members) ? members : []) {
			const label = typeof m === "string" ? m : m?.label;
			if (typeof label !== "string" || !label.startsWith(`${trigger.run.kind}:`)) continue;
			const repo = trigger.run.repository;
			if (typeof repo === "string" && (trigger.run.kind === "azure" ? label.split("/").at(-1) !== repo : label !== `${trigger.run.kind}:${repo}`)) continue;
			served.add(label);
		}
	}
	return served;
}

/**
 * Whether a drive trigger serves the item: its member is served, or, for an Azure work item (which belongs to its Azure
 * project, `azure:<project>#<n>`, whichever repository read it), a served member is of that project.
 */
export function servedItem(fact, servedMembers) {
	const azure = /^azure:([^/#!]+)#/.exec(fact.ref);
	if (azure) return [...servedMembers].some((m) => m.startsWith(`azure:${azure[1]}/`));
	return servedMembers.has(fact.member);
}

/**
 * A run record that is not a person's start with the drive trigger: a replica past the first, a question's or an
 * approval's continuation, a console answer, a parked reply, and a duplicate notice. Each carries its first run's
 * trigger and target, and none is a new choice of what to work on.
 */
export function driveSkipsJob(data) {
	return (Number.isSafeInteger(data?.replica) && data.replica > 1) || data?.questionContinuation !== undefined || data?.approvalRequestId !== undefined || data?.console !== undefined || data?.parkedReply !== undefined || data?.duplicateOf !== undefined;
}

/** The reference of the issue a forge job is for, as the roadmap spells it, or null (a pull request, or none). */
export function jobIssueRefOf(data) {
	const n = data?.target?.number;
	if (data?.target?.type !== "issue" || !Number.isSafeInteger(n) || n <= 0) return null;
	if (data.kind === "azure") return typeof data.azure?.project === "string" ? `azure:${data.azure.project}#${n}` : null;
	return ["github", "gitlab", "forgejo"].includes(data.kind) && typeof data.repo === "string" ? `${data.kind}:${data.repo}#${n}` : null;
}

/** `jobIssueRefOf`, and the pull or merge request a job is for, as the roadmap spells one (issue #1363): `!` on GitLab and Azure DevOps. */
export function jobItemRefOf(data) {
	const n = data?.target?.number;
	if (data?.target?.type !== "pull_request" || !Number.isSafeInteger(n) || n <= 0) return jobIssueRefOf(data);
	if (data.kind === "azure") return typeof data.azure?.project === "string" && typeof data.azure.repository === "string" ? `azure:${data.azure.project}/${data.azure.repository}!${n}` : null;
	return ["github", "gitlab", "forgejo"].includes(data.kind) && typeof data.repo === "string" ? `${data.kind}:${data.repo}${data.kind === "gitlab" ? "!" : "#"}${n}` : null;
}

/** The most jobs of a queue's one state, and open questions, one read of the work takes. */
const WORK_JOBS_MAX = 1000;
/**
 * What is being worked, read now: the items with a queued or running job on any of `queues()` (BullMQ queues, a promise or not),
 * those whose job waits there for its machine to come back (issue #1422, `lostJobsOf`), and those with a question open on them (`questions()`, the question store), as `refOf` names them. It answers whole or it
 * THROWS: where a queue or the questions did not answer, where a read stopped at its bound, and at a question a newer release
 * wrote (issue #1363). Short, it would call an item free that somebody works on, and drive would then pay for it twice and an
 * update would take it away.
 */
export function makeWorkReader({ queues, questions, refOf = jobIssueRefOf }) {
	return async function workRefs() {
		const lists = await Promise.all((await queues()).flatMap((q) => [q.getJobs(["active", "waiting", "prioritized", "paused"], 0, WORK_JOBS_MAX - 1), q.getJobs(["delayed"], 0, WORK_JOBS_MAX - 1), lostJobsOf(q)]));
		const refs = new Set(lists.flat().map((job) => refOf(job?.data)).filter(Boolean));
		const open = await questions().openIds(1000);
		if (open?.error) throw Object.assign(new Error("the open questions could not be read"), { code: open.error });
		const parked = Array.isArray(open?.ids) && open.ids.length > 0 ? await questions().readMany(open.ids) : null;
		if (parked?.error || parked?.refused) throw Object.assign(new Error("the open questions could not be read"), { code: parked.error ?? parked.refused });
		const records = parked?.records instanceof Map ? [...parked.records.values()] : [];
		if (lists.some((jobs) => jobs.length >= WORK_JOBS_MAX) || !Array.isArray(open?.ids) || open.total > open.ids.length || records.some((record) => record?.newer)) throw Object.assign(new Error("what is being worked could not be read whole"), { code: "not-whole" });
		for (const record of records) {
			const ref = record ? refOf(record) : null;
			if (ref) refs.add(ref);
		}
		return refs;
	};
}

/** Whether a plan's need names a task whose issue nobody knows (`planNeedsOf`): never known to be closed, so what needs it waits. */
const unknownNeed = (ref) => ref.startsWith("unknown:");

/** The most blockers of one item drive judges, or reads one by one before a start: past them it waits for a person. */
export const DRIVE_BLOCKERS_MAX = 20;
/** What an item waits for whose own "blocked by" links could not be read whole just before a start (issue #1310). */
export const DRIVE_LINKS_UNREAD = "its links unread";

/** `ref`'s repository as a read's row names it, `kind:path`, or null for a reference of no forge. */
function repositoryOf(ref) {
	const m = /^([a-z]+):(.+)[#!][1-9][0-9]{0,9}$/.exec(ref);
	return m === null ? null : `${m[1]}:${m[2]}`;
}

/**
 * What blocks `ref`, judged on one read (issue #1310): the forge's "blocked by" links on its fact and the issues a goal's plan says
 * it needs (`needs`, a map of reference to the references it needs), each `open` (the read holds it among the open items, or a
 * plan's need whose issue nobody knows), `closed` (among what closed in the last 14 days, or its own repository was read whole and
 * the read no longer holds it) or `unknown` (a repository the read did not read whole, or one the project does not hold, which no
 * read of it sees). A repository is whole only by its own row: read, and not cut short. More than `DRIVE_BLOCKERS_MAX` of them is
 * a wait for a person (`many`).
 */
export function blockersOf(ref, { facts, needs = new Map() }) {
	const items = Array.isArray(facts?.items) ? facts.items : [];
	const open = new Set(items.map((i) => i?.ref));
	const done = new Set((Array.isArray(facts?.done) ? facts.done : []).map((d) => d?.ref));
	const whole = new Set((Array.isArray(facts?.repos) ? facts.repos : []).filter((r) => r?.state === "read" && r.cut !== true).map((r) => r.member));
	const fact = items.find((i) => i?.ref === ref);
	const on = [...new Set([...(Array.isArray(fact?.blockedBy) ? fact.blockedBy : []), ...(needs.get(ref) ?? [])])].filter((b) => typeof b === "string" && b !== ref);
	const out = { open: [], closed: [], unknown: [], many: on.length > DRIVE_BLOCKERS_MAX };
	for (const b of on) {
		if (unknownNeed(b) || open.has(b)) out.open.push(b);
		else if (done.has(b) || whole.has(repositoryOf(b))) out.closed.push(b);
		else out.unknown.push(b);
	}
	return out;
}

/** What blocks `ref` that the read does not know to be closed: the open ones and those it could not judge. */
export function openBlockers(ref, { facts, needs = new Map() }) {
	const b = blockersOf(ref, { facts, needs });
	return [...b.open, ...b.unknown];
}

/**
 * What drive would start: `{ would, reason }`. `roadmap` the roadmap in force, `facts` the last read's (`member`,
 * `kind`, `closes` per item), `busy` the references with a queued or running job, `nowLimit` the project's,
 * `servedMembers` the members a drive trigger serves, `persons` the items of Now someone's say-so put or pinned there
 * (roadmap-store.mjs `personsNow`; anything but that Set counts none, so a caller that does not say starts nothing), `needs` what `blockersOf`
 * reads (issue #1310): an item with an open blocker waits and is passed over, and where every one waits, `waits` names the first;
 * one whose blockers the read could not judge is drive's with `check`, which the starter reads one by one before its claim.
 * `skip` the items the starter just found blocked, passed over as waiting, or one of `DRIVE_MACHINE_WAITS`.
 */
export function driveCandidate({ roadmap, facts, busy = new Set(), nowLimit = null, servedMembers = new Set(), persons = null, needs = new Map(), skip = new Map() }) {
	const now = Array.isArray(roadmap?.lanes?.now) ? roadmap.lanes.now : [];
	if (servedMembers.size === 0) return { would: null, reason: "no-trigger" };
	if (now.length === 0) return { would: null, reason: "now-empty" };
	const items = Array.isArray(facts?.items) ? facts.items : [];
	const factOf = new Map(items.map((i) => [i.ref, i]));
	const openPull = new Set(items.filter((i) => i.kind === "pr").flatMap((i) => (Array.isArray(i.closes) ? i.closes : [])));
	const worked = (ref) => busy.has(ref) || openPull.has(ref);
	if (Number.isSafeInteger(nowLimit) && now.filter(worked).length >= nowLimit) return { would: null, reason: "now-full" };
	let notAPersons = false;
	let waits = null;
	for (const ref of now) {
		const fact = factOf.get(ref);
		if (!fact || fact.kind !== "issue" || worked(ref) || !servedItem(fact, servedMembers)) continue;
		if (!(persons instanceof Set) || !persons.has(ref)) {
			notAPersons = true;
			continue;
		}
		// It waits until every issue it needs is closed, and the next one in Now that needs nothing open goes first.
		if (DRIVE_MACHINE_WAITS.includes(skip.get(ref))) {
			waits ??= { ref, on: [], machine: true };
			continue;
		}
		const blockers = skip.has(ref) ? { open: skip.get(ref), closed: [], unknown: [], many: false } : blockersOf(ref, { facts, needs });
		if (skip.has(ref) || blockers.open.length > 0 || blockers.many) {
			waits ??= { ref, on: [...blockers.open, ...blockers.unknown, ...blockers.closed].slice(0, 8) };
			continue;
		}
		return { would: ref, reason: "next-in-now", ...(blockers.unknown.length > 0 && { check: blockers.unknown }) };
	}
	if (waits?.machine === true) return { would: null, reason: "waits-for-machine", waits: { ref: waits.ref, on: [] } };
	if (waits !== null) return { would: null, reason: "waits-for-blockers", waits };
	return { would: null, reason: notAPersons ? "not-placed-by-a-person" : "nothing-to-start" };
}

/** A person's start compared with what drive would have started just before it: `{ started, would, same }`. */
export function compareStart(journal, started, startedAt) {
	const before = (Array.isArray(journal) ? journal : []).find((row) => Date.parse(row?.at ?? "") <= startedAt) ?? null;
	const would = typeof before?.would === "string" ? before.would : null;
	return { started, would, same: would !== null && would === started };
}

/** The shadow record: of the last ten comparisons (newest first), how many matched, and whether the bar is met. */
export function shadowBar(compared) {
	const last = (Array.isArray(compared) ? compared : []).slice(0, DRIVE_BAR.compared);
	const same = last.filter((c) => c?.same === true).length;
	return { compared: last.length, same, met: last.length >= DRIVE_BAR.compared && same >= DRIVE_BAR.same };
}

/** The drive journal and comparisons over one Valkey client (`lpush`, `ltrim`, `lrange`). */
export function makeDriveStore({ redis }) {
	const parse = (text) => {
		try {
			return JSON.parse(text);
		} catch {
			return null;
		}
	};
	const push = async (key, row, max) => {
		await redis.lpush(key, JSON.stringify(row));
		await redis.ltrim(key, 0, max - 1);
	};
	const rows = async (key, count) => ((await redis.lrange(key, 0, count - 1)) ?? []).map(parse).filter((r) => r && typeof r === "object");
	return {
		journal: (p, row) => push(driveKeys(p).journal, row, DRIVE_JOURNAL_MAX),
		journalRows: (p, count = 20) => rows(driveKeys(p).journal, count),
		compare: (p, row) => push(driveKeys(p).compared, row, DRIVE_COMPARED_MAX),
		comparedRows: (p, count = DRIVE_BAR.compared) => rows(driveKeys(p).compared, count),
	};
}

/**
 * Drive's real starts (issue #1254, `CONST-TRIGGER-AUTHOR-GATE` "Roadmap drive exception"): the switch. Keys:
 * `roadmap:<p>:drive:real` (JSON `{ on: true, by, at }`, a person's, per project), `roadmap-drive:stop` (JSON `{ by,
 * role, at }`, every project's drive stopped; outside the `roadmap:` prefix, so no project's keys meet it). Real starts
 * run for a project only while its switch is on and nothing stopped them.
 */
export const DRIVE_STOP_KEY = "roadmap-drive:stop";
export const driveRealKey = (p) => `roadmap:${p}:drive:real`;

/** The switch over one Valkey client (`get`, `set`, `del`): reads and the writes the console's actions make. */
export function makeDriveSwitch({ redis }) {
	const parse = (text) => {
		try {
			const v = JSON.parse(text);
			return v && typeof v === "object" ? v : null;
		} catch {
			return null;
		}
	};
	return {
		/** `{ on, by, at }` for a project whose real starts are on, or null. */
		async state(p) {
			const v = parse(await redis.get(driveRealKey(p)));
			return v?.on === true ? v : null;
		},
		/**
		 * `{ by, role, at }` while every project's drive is stopped, or null. A value that is not one is a stop too
		 * (`{ malformed: true }`), as the starter and the pickup read any value, so the console shows it and can resume it.
		 */
		async stopped() {
			const raw = await redis.get(DRIVE_STOP_KEY);
			if (raw === null || raw === undefined) return null;
			return parse(raw) ?? { malformed: true };
		},
		turnOn: (p, by, at) => redis.set(driveRealKey(p), JSON.stringify({ on: true, by, at })),
		turnOff: (p) => redis.del(driveRealKey(p)),
		stop: (by, role, at) => redis.set(DRIVE_STOP_KEY, JSON.stringify({ by, role, at })),
		resume: () => redis.del(DRIVE_STOP_KEY),
	};
}
