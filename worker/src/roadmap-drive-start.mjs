/**
 * Drive's real starts (issue #1254, `CONST-TRIGGER-AUTHOR-GATE` "Roadmap drive exception", `INT-ROADMAP-DRIVE`). After
 * an update a project keeps in drive mode, the item drive would start (roadmap-drive.mjs `driveCandidate`) is started
 * with the drive trigger's job, as that trigger's label applied to the issue would start it, once every check holds again
 * here, read fresh and never cached:
 *   - the project's mode is still drive, its real starts are on (a person's switch, `makeDriveSwitch`), nothing stopped
 *     every project's drive (`roadmap-drive:stop`), and the queue is not paused (the kill switch);
 *   - the trigger is still in the live triggers file, a label trigger opting in to this project, serving the item's
 *     repository;
 *   - the item is open in a fresh read of the forge, an issue, still in Now of the roadmap in force and someone's say-so
 *     there (put there by a person, an agent, a job or a resident, or pinned there: roadmap-store.mjs `personsNow`);
 *   - nothing works on it, read again just before the claim (no queued or running job, no question parked on it, no open
 *     pull request that closes it), and Now holds fewer items being worked than its limit;
 *   - no start was claimed for it since someone last moved it into Now (`roadmap:<p>:drive:claims`, set before the job is
 *     queued and cleared by the store's write that is such a move: a person's, an agent's, a job's or a resident's, from
 *     another lane or from none; never the flow's own, never an Undo's, never a pin). The claim names the queue its job goes on where that is a
 *     machine's own (issue #1321, job-placement.mjs), chosen once: a later try adds there or, while that machine is gone or
 *     its queue is paused, not at all.
 * Each start is appended to the roadmap's audit file before the job is queued: a start that cannot be recorded does not
 * happen. The job carries `startedBy: "roadmap-drive"` and `roadmapDrive: { project, roadmap }`, its delivery id is the
 * project's, the item's and the claim's (`roadmap-drive-<p>-<n>-<seq>`), kept by the claim across a failed try, so one
 * entry into Now queues one job; it is queued with no semantic window (`enqueueLateForgeJob`), so it neither swallows a
 * person's later label job nor is swallowed by an earlier one. The item gets a note saying drive started it. Anything that fails or cannot be read starts nothing, with a closed reason.
 */
import { DRIVE_BLOCKERS_MAX, DRIVE_LINKS_UNREAD, DRIVE_STARTED_BY, DRIVE_STOP_KEY, blockersOf, driveRealKey, servedItem, servedMembersOf } from "./roadmap-drive.mjs";
import { labelDeferredStart } from "./deferred-start.mjs";
import { loginsRowDigest, mergePolicyDigest } from "./merge-policy.mjs";
import { forgeDeliveryJobId } from "./job-id.mjs";
import { queuedByOf } from "./trigger-identity.mjs";
import { jobLockFields } from "./triggers.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { positionsOf } from "./roadmap-plan.mjs";
import { personsNow, roadmapKeys } from "./roadmap-store.mjs";
import { readIsIncomplete } from "./roadmap-collect.mjs";
import { askedLogins } from "./login-choice.mjs";
import { askedOnlyLogins } from "./login-limits.mjs";

export { DRIVE_STARTED_BY };
export const driveClaimsKey = (p) => roadmapKeys(p).claims;
export const driveSeqKey = (p) => `roadmap:${p}:drive:seq`;
export const DRIVE_START_OUTCOMES = Object.freeze(["started", "off", "stopped", "paused", "no-trigger", "not-open", "not-in-now", "not-a-persons", "blocked", "busy", "now-full", "claimed", "machine-away", "machine-paused", "unrecorded", "unread", "refused"]);
/** How long one read of the forge before a start may take: past it nothing starts, and the next update asks again. */
export const DRIVE_READ_TIMEOUT_MS = 15_000;

/**
 * The trigger's `run` fields a label job carries, under the names `enqueueForgeJob` takes: receiver/src/trigger-groups.mjs's
 * label rule, less what drive refuses beside it (`command`, `replicas`) and what is no job field (`repository`, which
 * names the Azure repository); `mayMerge` and its policy digest are added as the receiver adds them. Held equal to the
 * rule's keys by a receiver test.
 */
export const DRIVE_RUN_FIELDS = Object.freeze(["flow", "packages", "image", "backend", "excludeTools", "excludeExtensions", "excludeExtensionTools", "mcp", "privateEndpoints", "locks", "thinkingLevel", "requires", "provider", "model", "maxTurns", "models", "fallbackModels", "modelSelection", "auxiliaryModels", "maxCostUsd", "maxSubscriptionUsd", "idleTimeoutMinutes", "stallTimeoutMinutes", "maxMinutes", "skillsDir", "instructions", "resume", "awaitInput", "gates", "gateTimeout", "gateBudgetRaiseUsd", "progress", "proposeViews", "statusComment", "recover", "steer", "secrets", "secretFiles", "secretsProfile", "waitFor"]);
/** Switches a label job carries only when armed (the receiver's `=== true` rule), so an unarmed job's data is unchanged. */
const ARMED_ONLY = ["awaitInput", "progress", "proposeViews", "statusComment", "recover", "steer"];
/** Each forge's label event, as the receiver names it on the job (`trigger.event`). */
export const LABEL_EVENT = Object.freeze({ github: "issues", gitlab: "issue", forgejo: "issues", azure: "workitem.updated" });

/** A label trigger's run fields as a label job carries them (the receiver's build: absent stays absent). */
export function driveRunFields(run, on = undefined, repo = undefined) {
	const out = jobLockFields(run, repo);
	for (const key of DRIVE_RUN_FIELDS) if (run?.[key] !== undefined) out[key] = run[key];
	Object.assign(out, askedLogins(run), askedOnlyLogins(run), on === undefined ? {} : { loginsRow: loginsRowDigest({ on, run }) });
	for (const key of ARMED_ONLY) if (out[key] !== true) delete out[key];
	if (out.gates === undefined) {
		delete out.gateTimeout;
		delete out.gateBudgetRaiseUsd;
	}
	// The trigger's merge permission, as the receiver's label job carries it (receiver/src/trigger-groups.mjs): its own
	// conditions, and a merge grant's, decide every merge of a run drive starts.
	if (run?.mayMerge === true && on !== undefined) Object.assign(out, { mayMerge: true, mayMergePolicy: mergePolicyDigest({ on, run }) });
	return out;
}

/**
 * Where an item is, as a forge job names it: `{ kind, repo, projectId?, azure? }`, or null. `member` the item's member
 * label (`github:acme/web`), `ref` its reference, `trigger` the drive trigger (an Azure work item takes its repository
 * from it), `projectIdOf(path)` GitLab's numeric project id for a path.
 */
export async function driveScopeOf({ member, ref, trigger, projectIdOf = async () => null }) {
	const m = memberRepo(member);
	if (!m) return null;
	if (m.kind === "azure") {
		// The board keeps a reference in lower case, and a job's window, its repository and its credential go by the name as it is written: so by the member's then.
		const [named, own] = [/^azure:([^/#!]+)#/.exec(ref)?.[1], m.repo.split("/")[0]];
		const project = named !== undefined && named === named.toLowerCase() && named === own.toLowerCase() ? own : named;
		const repository = trigger?.run?.repository ?? m.repo.split("/").at(-1);
		return project && repository ? { kind: "azure", repo: `${project}/${repository}`, azure: { project, repository } } : null;
	}
	if (m.kind === "gitlab") {
		const projectId = await projectIdOf(m.repo);
		return Number.isSafeInteger(projectId) ? { kind: "gitlab", repo: m.repo, projectId } : null;
	}
	return { kind: m.kind, repo: m.repo };
}

/**
 * A job, or an item named as one, with GitLab's numeric project id on it (issue #1443): `(job, kind) => job`. What starts from a work
 * record knows the project's path alone, and GitLab's reader, its comments and its jobs name a project by its number. Another forge's is
 * answered as it is. Throws `unread` where GitLab gave no number, so nothing is read, said or queued for a project that is not known.
 */
export const withProjectId = (projectIdOf) => async (job, kind = job.kind) => {
	if (kind !== "gitlab" || job.projectId !== undefined) return job;
	const projectId = await projectIdOf(job.repo);
	if (!Number.isSafeInteger(projectId)) throw Object.assign(new Error("the GitLab project's number could not be read"), { code: "unread" });
	return { ...job, projectId };
};

/** The job drive queues: the label job of `trigger` (its index `index`) on the item, with drive's provenance. */
export function driveJobFields({ trigger, index, scope, number, item, project, roadmapId, deliveryId }) {
	const deferredStart = labelDeferredStart(item.labels, { any: trigger.on?.any, all: trigger.on?.all, none: trigger.on?.none });
	return {
		repo: scope.repo,
		...(scope.projectId !== undefined && { projectId: scope.projectId }),
		...(scope.azure !== undefined && { azure: scope.azure }),
		target: { type: "issue", number, title: item.title, body: item.body },
		...driveRunFields(trigger.run, trigger.on, scope.repo),
		...(deferredStart !== undefined && { deferredStart }),
		queuedBy: queuedByOf(trigger),
		trigger: { event: LABEL_EVENT[scope.kind], action: DRIVE_STARTED_BY, deliveryId, sender: {}, matched: { index, type: "label" } },
		startedBy: DRIVE_STARTED_BY,
		roadmapDrive: { project, roadmap: roadmapId },
	};
}

/**
 * The starter. `redis` (`get`, `hgetall`, `hsetnx`, `hdel`, `incr`), `store` the roadmap store, `projects()` the live
 * parsed projects.json, `driveTriggers(project)` the live file's drive triggers, `readItem(scope, number)` the item as the
 * forge has it now (`{ state, title, body, labels }`), `projectIdOf(path)` GitLab's, `enqueue(kind, fields)` the forge
 * job on the claim's queue (`enqueue(kind, fields, queue)`), `queuePaused(queue)`, `placement` where a job goes and whether its machine
 * is gone (`makeOwnPlacement`), `queue` absent for the shared one; `audit` the roadmap audit file, `note(scope, number, text)` the item's note.
 * `planNeeds(project)` what a goal's plan says each item needs (`planNeedsOf`), and `readLinks(member, ref)` one item's facts read
 * alone (`readRoadmapItem`: `{ item }` with its `blockedBy`, `{ closed }`, `{ missing }` or `{ noReader }`), by which the starter
 * reads, before its claim, the item's own links as they are now and every blocker the open items of the read do not hold; links
 * it could not read whole (`linksUnread`) are a wait, named `DRIVE_LINKS_UNREAD`.
 * `start({ project, would, facts })` answers `{ outcome, reason?, jobId?, ref?, on? }`. Never throws.
 */
export function makeDriveStarter({ redis, store, projects = () => [], driveTriggers = () => [], readItem, projectIdOf, enqueue, busyRefs = async () => new Set(), queuePaused = async () => false, placement = { place: async () => ({}), away: async () => false }, planNeeds = async () => new Map(), readLinks = null, audit, note = async () => {}, now = () => Date.now(), log = () => {}, readTimeoutMs = DRIVE_READ_TIMEOUT_MS }) {
	const parse = (text) => {
		try {
			const v = JSON.parse(text);
			return v && typeof v === "object" ? v : null;
		} catch {
			return null;
		}
	};
	const says = (outcome, extra = {}) => ({ outcome, ...extra });
	/**
	 * Issue #1310, drive waits: what blocks `would` that is not closed now. The read's judgement (`blockersOf`) and the item's own
	 * links read now are put together; one the read holds open, or a plan's need whose issue nobody knows, waits with no read; every
	 * other is read alone, so a blocker in a repository the read did not read whole, or one reopened since, is seen as it is now.
	 * Only one the forge answers closed is closed: unread, missing or no reader is not known, and waits. More than
	 * `DRIVE_BLOCKERS_MAX` waits for a person. Answers `{ on }`, or `{ closed: true }` where the item itself closed meanwhile.
	 */
	const blockersNow = async ({ would, fact, facts, needs }) => {
		const judged = blockersOf(would, { facts, needs });
		let own = [];
		let ownUnread = fact.linksUnread === true;
		if (typeof readLinks === "function") {
			const got = await bounded(Promise.resolve(readLinks(fact.member, would)));
			if (got?.closed === true) return { closed: true };
			own = Array.isArray(got?.item?.blockedBy) ? got.item.blockedBy : [];
			// Its own links not read whole now (a links read that failed, more blockers than the answer held): a link it has may be
			// one not seen, so it waits, for the next update or for a person.
			ownUnread = got?.item?.linksUnread === true;
		}
		if (ownUnread) return { on: [DRIVE_LINKS_UNREAD] };
		const all = [...new Set([...judged.open, ...judged.unknown, ...judged.closed, ...own])].filter((b) => typeof b === "string" && b !== would);
		if (all.length > DRIVE_BLOCKERS_MAX) return { on: all.slice(0, 8) };
		if (judged.open.length > 0) return { on: judged.open.slice(0, 8) };
		if (typeof readLinks !== "function") return { on: judged.unknown.slice(0, 8) };
		const repo = (ref) => /^([a-z]+:.+)[#!][1-9][0-9]{0,9}$/.exec(ref)?.[1] ?? null;
		// A blocker of the item's own repository is read through the item's own member (an Azure project's spelling); any other by its own.
		const memberOf = (b) => (repo(b) === repo(would) ? fact.member : repo(b));
		const states = await Promise.all(all.map(async (b) => {
			try {
				const got = await bounded(Promise.resolve(readLinks(memberOf(b), b)));
				return got?.closed === true ? null : b;
			} catch {
				return b;
			}
		}));
		return { on: states.filter((b) => b !== null).slice(0, 8) };
	};
	const bounded = (promise) => {
		let timer;
		return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("drive read timed out"), { code: "timeout" })), readTimeoutMs); })]).finally(() => clearTimeout(timer));
	};
	return {
		/**
		 * The claims of items that are gone go, so the hash does not grow: those of an item on no lane whose placer the store no
		 * longer remembers. Every other claim stays, also of an item that left Now however long ago (issue #1363): the flow may
		 * put it there again, and a pin would then start it a second time. What frees one is someone's own move into Now, in the
		 * store's write.
		 */
		async release(project) {
			try {
				const record = await store.current(project);
				if (!record || record.corrupt) return;
				const kept = new Set([...positionsOf(record.roadmap).keys(), ...Object.keys(record.before ?? {})]);
				const claims = (await redis.hgetall(driveClaimsKey(project))) ?? {};
				const gone = Object.keys(claims).filter((ref) => !kept.has(ref));
				if (gone.length > 0) await redis.hdel(driveClaimsKey(project), ...gone);
			} catch (error) {
				log("roadmap_drive_claims_unreleased", { project, code: typeof error?.code === "string" ? error.code : "error" });
			}
		},
		async start({ project, would, facts }) {
			try {
				if (typeof would !== "string") return says("refused", { reason: "nothing-to-start" });
				const entry = (projects() ?? []).find((p) => p?.id === project);
				if (entry?.roadmap?.mode !== "drive") return says("off", { reason: "mode" });
				const [real, stopped] = await Promise.all([redis.get(driveRealKey(project)), redis.get(DRIVE_STOP_KEY)]);
				if (parse(real)?.on !== true) return says("off");
				// Any value at all is a stop, a malformed one included, as the switch and the pickup read it.
				if (stopped !== null && stopped !== undefined) return says("stopped");
				if (await queuePaused()) return says("paused");
				const fact = (Array.isArray(facts?.items) ? facts.items : []).find((i) => i.ref === would);
				if (!fact || fact.kind !== "issue") return says("not-open", { ref: would });
				// The first drive trigger in the file's order that serves the item (INT-ROADMAP-DRIVE).
				const serving = driveTriggers(project).find((d) => servedItem(fact, servedMembersOf([d], entry.members)));
				if (!serving) return says("no-trigger", { ref: would });
				const number = Number(/[#]([1-9][0-9]{0,9})$/.exec(would)?.[1]);
				const scope = await bounded(driveScopeOf({ member: fact.member, ref: would, trigger: serving.trigger, projectIdOf }));
				if (!scope || !Number.isSafeInteger(number)) return says("unread", { ref: would });
				const item = await bounded(Promise.resolve(readItem(scope, number)));
				// An Azure work item's state is its process's own word, which the reader leaves unread (null): there the item
				// is open when the update's whole read of the open items held it, the read this candidate came from.
				const open = item?.state === "open" || (scope.kind === "azure" && item?.state === null && !readIsIncomplete(facts));
				if (!open) return says("not-open", { ref: would });
				const [current, pins] = await Promise.all([store.current(project), store.pins(project)]);
				if (!current || current.corrupt || !Array.isArray(current.roadmap?.lanes?.now) || !current.roadmap.lanes.now.includes(would)) return says("not-in-now", { ref: would });
				// What the flow may do alone is read again too: a switch turned on since the pickup counts at once.
				const alone = (projects() ?? []).find((p) => p?.id === project)?.roadmap?.alone ?? null;
				if (!personsNow(current, pins ?? {}, alone).has(would)) return says("not-a-persons", { ref: would });
				// Issue #1310: what blocks it, read again now: its "blocked by" links as the read and the forge have them now, and
				// what a goal's plan says it needs; each blocker read alone unless the read holds it open.
				const blockers = await blockersNow({ would, fact, facts, needs: await planNeeds(project) });
				if (blockers.closed === true) return says("not-open", { ref: would });
				if (blockers.on.length > 0) return says("blocked", { ref: would, on: blockers.on });
				// What is being worked, read again now: a person's start since the update's read is never doubled, and Now's
				// limit counts what is worked as it is now.
				const busy = await busyRefs(project);
				const openPull = new Set((Array.isArray(facts?.items) ? facts.items : []).filter((i) => i.kind === "pr").flatMap((i) => (Array.isArray(i.closes) ? i.closes : [])));
				const worked = (ref) => busy.has(ref) || openPull.has(ref);
				if (worked(would)) return says("busy", { ref: would });
				if (Number.isSafeInteger(entry.roadmap.nowLimit) && current.roadmap.lanes.now.filter(worked).length >= entry.roadmap.nowLimit) return says("now-full", { ref: would });
				// The claim: one delivery id per move into Now by someone. A start whose job was not queued keeps its claim unqueued and
				// its id, so the next try asks the queue for the same job (its id is the guard), never a second one.
				const seq = Number(await redis.incr(driveSeqKey(project)));
				const d = `roadmap-drive-${project}-${number}-${seq}`;
				const fresh = { d, q: false, ...(await placement.place(forgeDeliveryJobId(scope.kind, d), driveRunFields(serving.trigger.run, serving.trigger.on, scope.repo))) };
				let claim = fresh;
				if (Number(await redis.hsetnx(driveClaimsKey(project), would, JSON.stringify(fresh))) !== 1) {
					claim = parse((await redis.hgetall(driveClaimsKey(project)))?.[would]);
					if (!claim || typeof claim.d !== "string" || claim.q !== false) return says("claimed", { ref: would });
				}
				const deliveryId = claim.d;
				// Its machine's queue may hold the job already, so it is never added to another: it goes once that machine is back.
				if (await placement.away(claim.queue)) return says("machine-away", { ref: would });
				// Its own queue's pause holds this item alone, the kill switch every one of Now.
				if (claim.queue !== undefined && (await queuePaused(claim.queue))) return says((await queuePaused()) ? "paused" : "machine-paused", { ref: would });
				try {
					audit.append({ at: new Date(now()).toISOString(), project, outcome: "drive-start", ref: would, deliveryId, roadmap: current.id, trigger: serving.index, writer: { kind: DRIVE_STARTED_BY } });
				} catch {
					if (claim === fresh) await redis.hdel(driveClaimsKey(project), would);
					return says("unrecorded", { ref: would });
				}
				const fields = driveJobFields({ trigger: serving.trigger, index: serving.index, scope, number, item, project, roadmapId: current.id, deliveryId });
				let queued;
				try {
					queued = await enqueue(scope.kind, fields, claim.queue);
				} catch (error) {
					try {
						audit.append({ at: new Date(now()).toISOString(), project, outcome: "drive-start-failed", ref: would, deliveryId, writer: { kind: DRIVE_STARTED_BY } });
					} catch {}
					log("roadmap_drive_unqueued", { project, code: typeof error?.code === "string" ? error.code : "error" });
					return says("unread", { ref: would });
				}
				await redis.hset(driveClaimsKey(project), would, JSON.stringify({ ...claim, q: true }));
				const jobId = typeof queued?.jobId === "string" ? queued.jobId : null;
				log("roadmap_drive_started", { project, jobId });
				await Promise.resolve(note(scope, number, `pi-dispatch's roadmap drive started a run on this issue: it is in Now of project ${project}'s roadmap, and drive's real starts are on for that project. A person put it there; drive starts nothing else.`)).catch(() => log("roadmap_drive_note_failed", { project }));
				return says("started", { ref: would, jobId });
			} catch (error) {
				log("roadmap_drive_start_failed", { project, code: typeof error?.code === "string" ? error.code : "error" });
				return says("unread");
			}
		},
	};
}
