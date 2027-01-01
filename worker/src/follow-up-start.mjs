/**
 * Follow-ups that act (issue #1309 part 3, `REQ-FOLLOW-UPS`, `DES-FOLLOW-UPS`, `CONST-TRIGGER-AUTHOR-GATE` "Follow-up"):
 * what a run pushed, noted as it ends; what a look at an item decides; the claim and the queued job; and the same checks
 * once more when that job is picked up. The rules themselves are follow-up.mjs's, pure; what a person may ask, how the task
 * ends and Stop following, is follow-up-asks.mjs's, which only writes the record this file reads.
 *
 * THE ONE PLACE THAT STARTS A PAID JOB FROM A FAILED CHECK, so each start passes everything twice. The look's own answer is
 * minutes old by then and only says that it is worth asking: before the claim the trigger and the project are read again,
 * then the item, the pull request, who pushed its head, its checks or its base, whether the issue's author may still
 * write, and whether a person is asked or a job of the item waits or runs. The job is then queued and, when a worker
 * picks it up, hours later perhaps, asked all of it again before anything is minted or reserved (`checkPickup`).
 * Whatever cannot be read starts nothing.
 *
 * ONCE. A start is written on the item's record first (the same compare-and-set every write of it takes), with its
 * signature, its number and the job id it will have, and queued under that id: two looks, two workers or a worker that
 * dies between the two make one job. A job whose claim is not on the record is refused at pickup, so nothing but a
 * claim can start one.
 */
import { TRIAL_AGENT_NAMES } from "./agent-trial-record.mjs";
import { issueBranch } from "./branch.mjs";
import { labelsMatchRequires, requiresOf } from "./deferred-start.mjs";
import { FOLLOW_UPS_KEPT, FOLLOW_UP_AGAIN_MS, FOLLOW_UP_CHECKS_WAIT_MS, FOLLOW_UP_HELD, FOLLOW_UP_MACHINE_GONE_MS, FOLLOW_UP_OFF_REASON, FOLLOW_UP_STALE_REASON, FOLLOW_UP_STOPS, checksSignature, conflictSignature, followUpChecksOf, followUpDeliveryId, followUpFindingsOf, followUpMachineOf, followUpPolicyOf, followUpsOf, isFixable, judgeFollowUp, pastItemLimit, roundToCome, taskEndOf, verdictAt } from "./follow-up.mjs";
import { lostJobsOf } from "./host-lost.mjs";
import { standsOnPerson } from "./council-request.mjs";
import { ITEM_CLOSED_REASON } from "./item-closed.mjs";
import { forgeDeliveryJobId } from "./job-id.mjs";
import { parseUsdMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { openedForOf } from "./new-task-job.mjs";
import { parseWorkItem } from "./pr-look.mjs";
import { isTodo } from "./question-todo.mjs";
import { driveRunFields } from "./roadmap-drive-start.mjs";
import { isForgeTriggerOf, queuedByOf } from "./trigger-identity.mjs";
import { workItemOf } from "./work-record.mjs";

/** The most one start's reads may take together; past it nothing starts, and the next look asks again. */
export const FOLLOW_UP_READ_TIMEOUT_MS = 60_000;
/** How long after the last push a forge may not say yet who made it (a feed written behind the push) before it is a person's. */
export const FOLLOW_UP_PUSH_LAG_MS = 15 * 60_000;
/** How long a queue may say a job ended before its run is on the record: the record is written beside the job's end. */
const ENDED_LAG_MS = 10 * 60_000;
/** The match a label or issue run carries, copied whole for `isForgeTriggerOf` to judge: every field it reads. */
const MATCHED_KEYS = Object.freeze(["index", "type", "action", "label", "phrase"]);
/** The trigger types whose run is the one that made the issue's change, whether or not it gets follow-ups. */
const MAKING_TYPES = new Set(["label", "issue"]);
const LIVE_STATES = new Set(["active", "waiting", "prioritized", "delayed", "paused", "waiting-children"]);
const SHA = /^[0-9a-f]{40,64}$/;

/**
 * The job fields of a follow-up: `trigger`'s own label job on the item, as `driveJobFields` builds drive's, less
 * its merge permission, with the follow-up's cap and what went wrong. `found` `{ entry, index }`, `made` the record's
 * note of the run that made the change, `item` the issue as the forge has it now.
 *
 * NEVER `mayMerge`, though the trigger holds it: nobody asked for this run, so it is not one that may land its change. The
 * merge gate still judges it as it judges any run of its trigger.
 *
 * NOR A LIMIT THE TRIGGER LIFTED (issue #1456), for the same reason: the trigger's "none" is left out, so the job takes the
 * deployment's turns, or 30 where those are lifted too (effective-job.mjs), and its cap is the policy's number alone.
 */
export function followUpJobFields({ found, made, number, item, policy, followUp, deliveryId }) {
	const { mayMerge: _mayMerge, mayMergePolicy: _policy, ...run } = driveRunFields(found.entry.run, found.entry.on, made.repo);
	for (const key of ["maxTurns", "maxCostUsd"]) if (isNoLimit(run[key])) delete run[key];
	return {
		repo: made.repo,
		target: { type: "issue", number, title: item.title, body: item.body },
		// Issue #1843: it goes back to a change that another agent made, so it is that agent's, unless its automation was kept with pi since.
		...(TRIAL_AGENT_NAMES.includes(made.agent) && found.entry.run.agent === undefined && { agent: made.agent }),
		...run,
		...(policy.cap !== undefined && { maxCostUsd: policy.cap }),
		queuedBy: queuedByOf(found.entry),
		trigger: { event: "issues", action: "follow-up", deliveryId, sender: {}, matched: { ...made.matched } },
		followUp,
	};
}

/**
 * The comment a conflict gets, once per conflict: fixed words, numbers and a commit. `waits` why it is not sent now, `sent`
 * whether any follow-up of this pull request ever ran.
 */
export function conflictComment({ tip, verdict, waits = null, sent = false }) {
	const next = waits === "asked" ? "pi-dispatch sends it back to its job once the open question on this work is answered."
		: waits === "on-hold" ? "pi-dispatch sends it back to its job once the To do on this work is reported."
		: verdict.word === "send" || verdict.word === "held" ? `pi-dispatch sends it back to the job that made the change (${verdict.try <= verdict.of ? `round ${verdict.try} of ${verdict.of}` : "once more, as a person asked"}).`
		: `pi-dispatch does not send it back to its job${sent ? " again" : ""}: it needs a person.`;
	return `This pull request no longer merges into the default branch at ${tip.slice(0, 12)}. ${next}`;
}

/**
 * The follow-ups. `store` the work store; `entries()` the live triggers file's entries, read fresh (a throw is a file that
 * cannot be read: nothing starts); `optedOut(kind, repo)` whether the repository's project turned them off; `forges` kind
 * to `{ kind, reads, read, selfId }`, the look's own; `authorCanWrite(kind, args)` the merge gate's author check;
 * `readItem({ kind, repo, target })` the issue as it is now, `{ state, title, body }`; `asked({ kind, repo, number, pullRequest })`
 * whether a question or approval is open on either, and which way it waits (`makeItemAsked`); `busy(items, { except })` whether a job of any of those items waits or
 * runs, but the one of the id `except`;
 * `queuePaused(queue)`; `jobState(jobId, queue)` the queue's word for a job, with when it ended, or null for one it does not hold;
 * `enqueue(kind, fields, queue)`; `comment(target, text)`. Every one of them may throw, which starts nothing. `placement` where a
 * job goes and whether its machine is gone (`makeOwnPlacement`, issue #1321); `queue` is a claim's own, absent for the shared one.
 */
export function makeFollowUps({ store, entries, optedOut = () => false, deploymentCap = () => null, forges, authorCanWrite, readItem, asked, busy, queuePaused = async () => false, jobState, enqueue, placement = { place: async () => ({}), away: async () => false }, comment = async () => {}, acts = undefined, now = Date.now, log = () => {}, readTimeoutMs = FOLLOW_UP_READ_TIMEOUT_MS }) {
	const bounded = (promise) => {
		let timer;
		return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("follow-up reads timed out"), { code: "timeout" })), readTimeoutMs); })]).finally(() => clearTimeout(timer));
	};
	/** The live trigger that made the item's change, and what it says of follow-ups now; null when it is no longer there. */
	function policyOf(kind, made) {
		const list = entries();
		const entry = list[made?.matched?.index];
		const job = { kind, flow: made?.flow, target: { type: "issue" }, trigger: { matched: made?.matched } };
		if (entry === undefined || !isForgeTriggerOf(list, entry, job)) return null;
		// Issue #1310: the deployment's per-job cap, read now, for a review whose own cap is that one (the item's limit counts it).
		let capMicros = null;
		try { const cap = deploymentCap(); capMicros = typeof cap === "string" || typeof cap === "number" ? parseUsdMicros(cap, "PI_MAX_COST_USD") : null; } catch { capMicros = null; }
		const policy = followUpPolicyOf(entry, { optedOut: optedOut(kind, made.repo) === true, deploymentCapMicros: capMicros, ...(acts !== undefined && { acts }) });
		return policy === null ? null : { policy, found: { entry, index: made.matched.index } };
	}

	/** The item's record with `change` made to its `followUps`, answered as it was written (or as it was, for a null). */
	async function write(item, record, change) {
		let written = record;
		const answer = await store.update(item, (current) => {
			const next = change(followUpsOf(current), current);
			if (next === null) { written = current; return current; }
			return (written = { ...current, followUps: next });
		});
		if (answer !== "ok" && answer !== "unchanged") throw Object.assign(new Error("the work record was not written"), { code: typeof answer === "string" ? answer : answer?.error });
		return written;
	}
	/** Set what the item's card says, keeping when it began to say it. A stop is also kept apart, for it outlives the state. */
	const stateOf = (verdict, at, before) => {
		if (verdict === null) return null;
		const { word, why, cause, sig, limit, machine } = verdict;
		const same = before !== null && before.word === word && before.why === why && before.cause === cause && before.sig === sig;
		return { word, why, cause, sig, try: verdict.try, of: verdict.of, ...(limit !== undefined && { limit }), ...(machine !== undefined && { machine }), at: same ? before.at : at };
	};
	async function settle(item, record, verdict, at) {
		const askedFor = followUpsOf(record).again;
		return write(item, record, (f, current) => {
			// Whose push the head is was judged by the one the record named then. A run that noted its own since decides it anew.
			if (verdict?.why === "follow-up-head-taken" && f.pushed?.head !== followUpsOf(record).pushed?.head) return null;
			const state = stateOf(verdict, at, f.state);
			const stopped = verdict?.word === "stopped" && FOLLOW_UP_STOPS.includes(verdict.why) ? (f.stopped !== null && f.stopped.why === verdict.why && f.stopped.pr === current.pr?.number ? f.stopped : { why: verdict.why, pr: current.pr?.number ?? null, at }) : f.stopped;
			const shadowed = verdict?.word === "would" && verdict.sig !== null && !f.shadow.some((s) => s.sig === verdict.sig && s.pr === current.pr?.number && s.head === current.pr?.head);
			const shadow = shadowed ? [...f.shadow, { sig: verdict.sig, cause: verdict.cause, pr: current.pr.number, head: current.pr.head, try: verdict.try, at }].slice(-FOLLOW_UPS_KEPT) : f.shadow;
			// Clean again: the next conflict is a new one, and is said again.
			const last = f.commented.at(-1);
			const commented = current.mergeable === "clean" && last !== undefined && last.clean !== true ? [...f.commented.slice(0, -1), { ...last, clean: true }] : f.commented;
			// The round a person asked for as the task's last ends with the hour, with the head it was asked for, and with an answer that no waiting changes.
			// Only the ask this look judged: one made while it read is the next look's.
			const expired = f.again !== null && f.again.at === askedFor?.at && (at - f.again.at >= FOLLOW_UP_AGAIN_MS || f.again.pr !== current.pr?.number || f.again.head !== current.pr?.head || !["send", "held"].includes(verdict?.word));
			if (JSON.stringify(state) === JSON.stringify(f.state) && stopped === f.stopped && !shadowed && commented === f.commented && !expired) return null;
			// It ended nothing then, so how the task should end is asked again (issue #1568).
			return { ...f, state, stopped, shadow, commented, ...(expired && { again: null, ...(roundToCome(f.end) && { end: null }) }) };
		});
	}

	/** Whether the last follow-up sent still waits or runs: `{ live: true }`, `{ live: false }`, or `{ unqueued: entry }`; `away` where its machine is gone. */
	async function lastSentOf(record, at) {
		const last = followUpsOf(record).sent.at(-1);
		if (last === undefined || last.gone === true) return { live: false };
		if ((record.runs ?? []).some((r) => r.runId === last.jobId && r.final === true)) return { live: false };
		const state = await jobState(last.jobId, last.queue);
		if (state === null) return last.queued === true ? { live: false } : { unqueued: last, away: await placement.away(last.queue) };
		if (LIVE_STATES.has(state.state)) return { live: true, away: await placement.away(last.queue) };
		return { live: at - (state.finishedOn ?? last.at) < ENDED_LAG_MS };
	}

	/**
	 * Whether the issue is still on someone's say-so: its author may write to the repository, as the merge gate asks it. For
	 * a task a person made in the console (issue #1358) pi-dispatch's own account is the author, which as an App may write
	 * nothing by that rule, and the say-so is the signed-in operator's who confirmed it. That is taken from the item's record
	 * alone (`openedFor`, written by the worker that opened it) and only while the forge names the same account as the author,
	 * the one this worker is: an issue our account opened any other way has no such note, and is judged as anyone's.
	 */
	async function saidSoOn({ kind, read, request, repo, number, record, self }) {
		const opened = openedForOf(record);
		if (opened !== null && opened.actor !== null && typeof read.issueAuthorIdOf === "function") {
			const author = await read.issueAuthorIdOf({ request, repo, number });
			if (author === null) return null;
			if (String(author) === opened.actor && String(self) === opened.actor) return true;
		}
		return authorCanWrite(kind, { request, repo, number });
	}

	/**
	 * Everything a start stands on, read now: `{ ok: true, item, followUp }`, or `{ why }` for what stops it. `record` the
	 * item's as it stands, `sig` the failure judged, `on` the trigger's own rule. The order is cheapest first; each answer
	 * is a word, never a value.
	 *
	 * `under` a later attempt of a job whose container started. Its own push moved the branch and may have changed what
	 * fails, so the head need not be the pinned one nor the failure the same, and the rest stands as it did: the pull
	 * request open and the job's own, its head pushed by the worker's account, the author, the labels, and something left
	 * to fix.
	 */
	async function readAgain({ kind, forge = forges[kind], number, record, made, sig, cause, on, at, under = false }) {
		const repo = made.repo;
		const branch = issueBranch(number);
		const f = followUpsOf(record);
		const item = await readItem({ kind, repo, target: { type: "issue", number } });
		if (item?.state !== "open") return { why: "item-closed" };
		if (!Array.isArray(item.labels)) return { why: "unread" };
		// What the trigger's rule asks of the issue now: the label that started the run may be gone (a run often takes it
		// off), but every `on.all` is there and no `on.none`, whether the label or the rule changed since.
		const { all, none } = requiresOf(on) ?? {};
		if (!labelsMatchRequires({ ...(all && { all }), ...(none && { none }) }, new Set(item.labels))) return { why: "labels-changed" };
		const { request } = await forge.reads(repo);
		const read = forge.read;
		const pr = await read.lookPullRequestOf({ request, repo, number: record.pr.number, etag: null });
		if (pr === null || pr.notModified) return { why: "unread" };
		if (pr.state !== "open" || pr.draft) return { why: "pull-request-changed" };
		const self = forge.selfId();
		const defaultBranch = await read.defaultBranchOf({ request, repo });
		if (self === null || self === undefined || defaultBranch === null || pr.authorId === null) return { why: "unread" };
		// The job's own pull request and no other: this worker's identity opened it, from the issue's own branch on the
		// repository itself, to the default branch. A fork's pull request of the same branch name fails the third.
		if (pr.authorId !== self || pr.branch !== branch || pr.headRepo !== repo.toLowerCase() || pr.base !== defaultBranch) return { why: "pull-request-changed" };
		const tip = await read.branchTipOf({ request, repo, branch });
		if (tip === null) return { why: "unread" };
		const by = await read.pushedByOf({ request, repo, branch, head: tip });
		// Not where the last run left it. Only another account's push is a takeover: the worker's own is a run's that crashed
		// before it was noted, and one the forge does not place yet is judged by the next look.
		if (!under && tip !== f.pushed?.head) return { why: by !== null && by !== self ? "head-taken" : "moved" };
		// The branch is where the last run left it and the pull request does not say so yet: it is behind, not taken.
		if (pr.head !== tip) return { why: "unread" };
		if (by === null) return { why: under || at - (f.pushed?.at ?? 0) < FOLLOW_UP_PUSH_LAG_MS ? "unread" : "push-unread" };
		if (by !== self) return { why: "head-taken" };
		let checks = [];
		let base = null;
		let findings = null;
		if (cause === "review") {
			// Issue #1310: the review's rejection of this very head, with the same findings, and what it found as the findings key
			// keeps it: the record holds their signature, never their words. A later attempt is past the head it was sent for. The
			// record is read again, as a check is: a review's note may have landed on it since the look judged it.
			const fresh = await store.read(record.item);
			if (fresh.error !== undefined || fresh.newer || fresh.record === null || fresh.record === undefined) return { why: "unread" };
			const v = verdictAt({ ...fresh.record, pr: { ...record.pr, head: tip } });
			if (v === null || v.verdict !== "reject" || (!under && v.sig !== sig)) return { why: "moved" };
			const got = typeof store.findingsOf === "function" ? await store.findingsOf([record.item]) : { error: "unwired" };
			if (got.error !== undefined) return { why: "unread" };
			const kept = (got.findings?.[record.item] ?? []).find((r) => r.runId === v.runId && r.head === tip);
			findings = kept === undefined ? null : followUpFindingsOf(kept.findings);
			if (findings === null || findings.length === 0) return { why: "unread" };
		} else if (cause === "checks") {
			const got = await read.checkCountsOf({ request, repo, sha: tip, ...(pr.pipeline && { pipeline: pr.pipeline }), etags: {} });
			if (got.state === "unreadable") return { why: got.tooMany === true ? "too-many-checks" : "unread" };
			if (under) {
				if (got.state === "passed") return { why: "moved" };
			} else {
				if (got.state !== "failed" || !isFixable(got.failing) || checksSignature(got.failing) !== sig) return { why: "moved" };
				// One of them runs again: whole only once it ended, or after as long as a look waits for it.
				if ((got.pending ?? 0) > 0 && at - Math.max(record.pr.movedAt ?? 0, f.pushed?.at ?? 0) < FOLLOW_UP_CHECKS_WAIT_MS) return { why: "checks-pending" };
			}
			checks = followUpChecksOf(got.failing);
		} else if (under) {
			if (pr.mergeable === "clean") return { why: "moved" };
		} else {
			if (pr.mergeable !== "conflict" && pr.mergeable !== "refused") return { why: pr.mergeable === "unknown" ? "unread" : "moved" };
			base = await read.branchTipOf({ request, repo, branch: defaultBranch });
			if (base === null) return { why: "unread" };
			if (conflictSignature(base) !== sig) return { why: "moved" };
		}
		const can = await saidSoOn({ kind, read, request, repo, number, record, self });
		if (can !== true) return { why: can === false ? "author-not-writer" : "author-unread" };
		return { ok: true, item, followUp: { cause, head: tip, ...(base !== null && { base }), checks, ...(findings !== null && { findings }) } };
	}

	/** The issue and its pull request, as the queue's jobs name them. */
	const itemsOf = ({ kind, item, repo, record }) => new Set([item, ...(record?.pr ? [workItemOf(kind, repo, { type: "pull_request", number: record.pr.number })] : [])]);
	/** What holds a start that is otherwise due: a person asked, a job of the item, or the paused queue. Null for nothing. */
	async function heldBy({ kind, item, number, record, repo, queue }) {
		const waits = await asked({ kind, repo, number, pullRequest: record.pr.number });
		if (waits) return waits === "on-hold" ? "on-hold" : "asked";
		if (await busy(itemsOf({ kind, item, repo, record }))) return "busy";
		if (await queuePaused(queue)) return "paused";
		return null;
	}

	/**
	 * Whose the branch is, where the pull request's head is not the commit the last run left: `behind` (the branch is still
	 * there and the pull request does not say so yet), `unread`, `ours` (the worker's own account pushed it, which no run has
	 * written down) or `taken`.
	 */
	async function whoseHead({ forge, repo, number, record }) {
		const branch = issueBranch(number);
		const { request } = await forge.reads(repo);
		const tip = await forge.read.branchTipOf({ request, repo, branch });
		if (tip === null) return "unread";
		if (tip === followUpsOf(record).pushed?.head) return "behind";
		const self = forge.selfId();
		const by = await forge.read.pushedByOf({ request, repo, branch, head: tip });
		return by === null ? "unread" : self !== null && self !== undefined && by === self ? "ours" : "taken";
	}

	async function sayConflict({ kind, item, record, made, verdict, waits, at }) {
		// Claimed before it is posted: a worker that dies between the two leaves a comment unsaid, never one said twice.
		let mine = false;
		let sent = false;
		const written = await write(item, record, (g, current) => {
			// The store asks again where another look wrote in between, and that look may have said it.
			mine = false;
			// Once per conflict. While main only moves on under the same conflict, at the same head, nobody is told again: a
			// busy default branch would otherwise get one comment per commit.
			const last = g.commented.at(-1);
			if (last !== undefined && last.pr === current.pr.number && last.head === current.pr.head && last.clean !== true) return null;
			if (g.commented.some((c) => c.sig === verdict.sig)) return null;
			mine = true;
			sent = g.sent.some((s) => s.pr === current.pr.number && s.unrun !== true);
			return { ...g, commented: [...g.commented, { sig: verdict.sig, pr: current.pr.number, head: current.pr.head, at }].slice(-FOLLOW_UPS_KEPT) };
		});
		if (mine) await Promise.resolve(comment({ kind, repo: made.repo, target: { type: "pull_request", number: record.pr.number } }, conflictComment({ tip: record.baseTip, verdict, waits, sent }))).catch(() => log("follow_up_comment_failed", { forge: kind }));
		return written;
	}

	/** The last round a person asked for never ran, so it ended nothing: what they said goes, and they are asked again (issue #1568). */
	const withoutRound = (f, jobId) => (f.end !== null && f.end.jobId === jobId ? { end: null } : {});
	const held = (verdict, why) => ({ ...verdict, word: "held", why });
	/** What a read that stopped a start says on the card: some wait for the next look, the rest need a person. */
	const afterRead = (verdict, why) => {
		if (why === "head-taken") return { ...verdict, word: "stopped", why: "follow-up-head-taken" };
		if (FOLLOW_UP_HELD.includes(why)) return held(verdict, why);
		return { ...verdict, word: "unable", why };
	};

	/** The id of the next follow-up of the item's pull request `pr`, by how many `f` holds for it. */
	const nextJobId = (kind, item, f, pr) => forgeDeliveryJobId(kind, followUpDeliveryId(item, pr, f.sent.filter((s) => s.pr === pr).length + 1));

	async function claimAndQueue({ kind, item, number, record, made, policy, found, verdict, entry, placed, got, at }) {
		let mine = entry;
		let written = record;
		// How many checks or findings it went back for, which is what a page says of the round once they are gone.
		const size = got.followUp.findings?.length ?? got.followUp.checks.length;
		let { sent } = followUpsOf(record);
		if (mine === null) {
			written = await write(item, record, (f, current) => {
				// The store asks again where someone wrote in between: what an earlier answer claimed was never written.
				mine = null;
				// Judged once more on the record as it is now: another worker's claim, a run that ended or Stop following since.
				const again = judgeFollowUp(current, policy, { at });
				if (again?.word !== "send" || again.sig !== verdict.sig) return null;
				mine = { sig: verdict.sig, cause: verdict.cause, pr: current.pr.number, head: got.followUp.head, try: again.try, ...(size > 0 && { n: size }), jobId: nextJobId(kind, item, f, current.pr.number), ...placed, at, queued: false, ...(again.again === true && { again: true }), ...(again.end !== undefined && { end: again.end }) };
				sent = [...f.sent, mine];
				return { ...f, sent, again: null, stopped: null, ...(again.end !== undefined && { end: { ...f.end, jobId: mine.jobId } }), state: stateOf(held(again, "in-flight"), at, f.state) };
			});
			if (mine === null) return written;
		}
		const followUp = { cause: got.followUp.cause, try: mine.try, of: policy.maxTries, pullRequest: mine.pr, head: got.followUp.head, ...(got.followUp.base !== undefined && { base: got.followUp.base }), checks: got.followUp.checks, ...(got.followUp.findings !== undefined && { findings: got.followUp.findings }), ...(mine.end !== undefined && { end: mine.end }), ...(policy.fresh === true && { fresh: true }), ...(made.byPerson === true && { byPerson: true }) };
		// The entry's place among those sent for its pull request, which no entry ever leaves (`FOLLOW_UPS_KEPT`), gives the id back.
		const deliveryId = followUpDeliveryId(item, mine.pr, sent.filter((s) => s.pr === mine.pr).findIndex((s) => s.jobId === mine.jobId) + 1);
		await enqueue(kind, followUpJobFields({ found, made, number, item: got.item, policy, followUp, deliveryId }), mine.queue);
		log("follow_up_queued", { forge: kind, jobId: mine.jobId, cause: mine.cause, try: mine.try });
		return write(item, written, (f) => ({ ...f, sent: f.sent.map((s) => (s.jobId === mine.jobId ? { ...s, queued: true } : s)), state: stateOf({ ...held(verdict, "in-flight"), try: mine.try }, at, f.state) }));
	}

	/** One look's answer for one item: the record as it then stands. Throws nothing a caller must know: it logs and leaves. */
	async function consider({ item, record, forge }) {
		const at = now();
		const ref = parseWorkItem(item);
		const f = followUpsOf(record);
		if (ref === null || record.type !== "issue" || f.made === null || forges[ref.kind] === undefined) return record;
		const { kind, number } = ref;
		forge ??= forges[kind];
		let live;
		try {
			live = policyOf(kind, f.made);
		} catch (error) {
			// The triggers file does not read: what the card said stands, and nothing starts.
			log("follow_up_held", { forge: kind, why: "triggers-unread", code: error?.newer === true ? "newer" : "invalid" });
			return record;
		}
		// The trigger moved, changed its flow or is gone: no job of the file made this change any more.
		if (live === null) return settle(item, record, null, at);
		const { policy, found } = live;
		let sent = { live: false };
		if (policy.mode === "on" && f.sent.length > 0) {
			try { sent = await lastSentOf(record, at); } catch { return record; }
		}
		const entry = sent.unqueued ?? null;
		let verdict = judgeFollowUp(record, policy, { at, inFlight: sent.live === true, except: entry?.jobId ?? null });
		// A claim that was never queued, for a failure that is not there any more: it is given up, and its round stays used. Since issue #1321
		// one whose machine is away for an hour is too, and says so (`gone`), so that the task asks a person. Its queue was just asked and
		// holds no such job; one that a worker adds after all is refused at its pickup.
		const changed = verdict === null || verdict.sig !== entry?.sig || verdict.word !== "send";
		const lost = !changed && sent.away === true && f.state?.why === "machine-away" && at - f.state.at >= FOLLOW_UP_MACHINE_GONE_MS;
		if (entry !== null && (changed || lost)) {
			record = await write(item, record, (g) => ({ ...g, sent: g.sent.map((s) => (s.jobId === entry.jobId ? { ...s, queued: true, ...(lost && { gone: true }) } : s)), ...withoutRound(g, entry.jobId) }));
			if (lost) {
				log("follow_up_machine_gone", { forge: kind, jobId: entry.jobId });
				verdict = judgeFollowUp(record, policy, { at });
			}
			if (verdict?.word === "send") return settle(item, record, held(verdict, "moved"), at);
		}
		if (verdict?.word === "stopped" && verdict.why === "follow-up-head-taken" && !(f.stopped?.why === verdict.why && f.stopped.pr === record.pr.number)) {
			// That stop holds, so three things are asked before someone is said to have taken it over. A job of the item that
			// waits or runs may have pushed it: a follow-up going on as its recovery, under another id, or a person's own run.
			// The pull request may only be behind its branch. And the worker's own push may be of a run that ended and is not on
			// the record yet: the last follow-up's, whose claim says it started, or any one's for a while after the push.
			let why = null;
			try {
				if (await bounded(busy(itemsOf({ kind, item, repo: f.made.repo, record })))) why = "busy";
				else {
					const whose = await bounded(whoseHead({ forge, repo: f.made.repo, number, record }));
					const last = f.sent.at(-1);
					const unwritten = last?.passed === true && !(record.runs ?? []).some((r) => r.runId === last.jobId && r.final === true);
					if (whose === "behind" || (whose === "ours" && unwritten) || (whose !== "taken" && at - (record.pr.movedAt ?? 0) < FOLLOW_UP_PUSH_LAG_MS)) why = "unread";
				}
			} catch { why = "unread"; }
			if (why !== null) return settle(item, record, held(verdict, why), at);
		}
		// Its machine is gone, and that machine's queue may hold the job: it goes once the machine is back, and never to another.
		if (sent.away === true && (verdict?.why === "in-flight" || verdict?.word === "send")) return settle(item, record, { ...held(verdict, "machine-away"), machine: followUpMachineOf(f.sent.at(-1)) }, at);
		if (verdict === null || verdict.word !== "send") {
			const written = await settle(item, record, verdict, at);
			// Said where a person has to come; shadow says `would-stop` and stays silent.
			if (verdict?.cause === "conflict" && verdict.word === "stopped" && ["follow-up-cap", "follow-up-item-spend"].includes(verdict.why)) return sayConflict({ kind, item, record: written, made: f.made, verdict, waits: null, at });
			return written;
		}
		let waits;
		let got = null;
		let placed = {};
		try {
			if (entry === null) placed = await bounded(placement.place(nextJobId(kind, item, f, record.pr.number), driveRunFields(found.entry.run, found.entry.on, f.made.repo)));
			waits = await bounded(heldBy({ kind, item, number, record, repo: f.made.repo, queue: (entry ?? placed).queue }));
			if (waits === null) got = await bounded(readAgain({ kind, forge, number, record, made: f.made, sig: verdict.sig, cause: verdict.cause, on: found.entry.on, at }));
		} catch (error) {
			log("follow_up_held", { forge: kind, why: "unread", ...(Number.isSafeInteger(error?.status) ? { status: error.status } : {}) });
			return settle(item, record, held(verdict, "unread"), at);
		}
		if (waits !== null) {
			const written = await settle(item, record, held(verdict, waits), at);
			return verdict.cause === "conflict" ? sayConflict({ kind, item, record: written, made: f.made, verdict, waits, at }) : written;
		}
		if (got.ok !== true) {
			log("follow_up_held", { forge: kind, why: got.why });
			const said = afterRead(verdict, got.why);
			const written = await settle(item, record, said, at);
			return verdict.cause === "conflict" && said.word === "unable" ? sayConflict({ kind, item, record: written, made: f.made, verdict: said, waits: null, at }) : written;
		}
		if (verdict.cause === "conflict") record = await sayConflict({ kind, item, record, made: f.made, verdict, waits: null, at });
		try {
			return await claimAndQueue({ kind, item, number, record, made: f.made, policy, found, verdict, entry, placed, got, at });
		} catch (error) {
			log("follow_up_unqueued", { forge: kind, code: typeof error?.code === "string" ? error.code : "error" });
			return (await store.read(item)).record ?? record;
		}
	}

	/**
	 * What a run left on the item's branch, noted as it ends and before the look that judges it: the branch's tip, and for a
	 * run of a trigger that follows up, what finds that trigger again. Read by the worker from the forge after the container
	 * exited, as the merge gate pins a granted run's head, never taken from the job. A run that did not push leaves the tip
	 * it found, which is then whoever's push it was: `pushedByOf` asks for that commit's pusher before every start.
	 *
	 * Nothing is read for an item no such run ever worked on, nor for a run that never started, a fork or a replica, whose
	 * branches are their own. A follow-up whose last attempt was refused may have run before it, which its claim says.
	 */
	async function afterRun({ job, item, final, runId, reason = null, started }) {
		const data = job?.data ?? {};
		const ref = parseWorkItem(item);
		if (!final || ref === null || data.fork !== undefined || data.replica !== undefined || forges[ref.kind] === undefined) return;
		if (!started) {
			if (data.followUp === undefined) return;
			const claim = followUpsOf((await store.read(item)).record).sent.find((s) => s.jobId === runId);
			if (claim?.passed !== true) {
				// Its issue closed while it waited: there was nothing to do, and an issue opened again has it to do still.
				if (claim !== undefined && reason === ITEM_CLOSED_REASON) await giveBack(item, runId);
				return;
			}
		}
		const at = now();
		const matched = data.trigger?.matched;
		// A label or issue run is the one that made the change, and its trigger decides whether anything goes back to it (an
		// issue trigger's never does). A comment's run or a review's on the same branch leaves that as it was and only moves
		// what was pushed.
		const own = data.target?.type === "issue" && MAKING_TYPES.has(matched?.type);
		let made = null;
		// A task a person gave a skill, a model, turns or an image of its own (issue #1358) is not the run the trigger describes, and
		// a follow-up is the trigger's: what comes of that one is theirs.
		if (own && data.newTask?.options === undefined && data.command === undefined && typeof data.flow === "string" && typeof data.repo === "string") {
			// Whether a person started it (issue #1241): a follow-up's run says what the run it goes back to said, so drive's and a bot's stay theirs.
			made = { runId, repo: data.repo, flow: data.flow, matched: Object.fromEntries(MATCHED_KEYS.filter((key) => matched[key] !== undefined).map((key) => [key, matched[key]])), ...(standsOnPerson(data) && { byPerson: true }), ...(TRIAL_AGENT_NAMES.includes(data.agent) && { agent: data.agent }) };
			try {
				const live = policyOf(ref.kind, made);
				// A run without a session is followed up only where its trigger says so (issue #1569, `policy.fresh`).
				if (live === null || live.policy.mode === "off" || (data.resume !== true && live.policy.fresh !== true)) made = null;
			} catch { made = null; }
		}
		const { record } = await store.read(item);
		if (made === null && followUpsOf(record).made === null) return;
		if (own && made === null) return void (await store.update(item, (current) => ({ ...current, followUps: { ...followUpsOf(current), made: null, pushed: null, state: null } })));
		let head = null;
		try {
			const forge = forges[ref.kind];
			const repo = made?.repo ?? followUpsOf(record).made.repo;
			const { request } = await bounded(forge.reads(repo));
			const tip = await bounded(forge.read.branchTipOf({ request, repo, branch: issueBranch(ref.number) }));
			head = typeof tip === "string" && SHA.test(tip) ? tip : null;
		} catch (error) {
			log("follow_up_push_unread", { runId, reason: Number.isSafeInteger(error?.status) ? `status-${error.status}` : "error" });
		}
		await store.update(item, (current) => {
			const f = followUpsOf(current);
			// A push by a run no person stands behind, a bot's comment on that branch, and what fails there is not the change a person asked for (issue #1241).
			const { byPerson, ...kept } = f.made ?? {};
			const stands = byPerson !== true || standsOnPerson(data) || (head !== null && head === f.pushed?.head);
			return { ...current, followUps: { ...f, made: made ?? (stands ? f.made : kept), pushed: head === null ? null : { head, runId, at } } };
		});
	}

	/** A follow-up refused at its pickup gives its round and its failure back; the entry stays, for the twenty it counts to. */
	const giveBack = (item, jobId) => write(item, null, (g) => ({ ...g, sent: g.sent.map((s) => (s.jobId === jobId ? { ...s, unrun: true } : s)), ...(g.sent.some((s) => s.jobId === jobId && s.passed !== true) && withoutRound(g, jobId)) }));

	/**
	 * A follow-up at pickup, before anything is checked, minted or reserved: `{ ok: true }`, `{ held: "busy" }` while another
	 * job of the item waits or runs, which the queue asks again in a while without an attempt spent, or `{ refused }` with the
	 * reason the run ends with. Throws where the forge, the file or Valkey did not answer, which the queue retries: nobody is
	 * waiting for this job, so it never starts on a doubt.
	 *
	 * THE TRIGGER ASKED IS THE JOB'S OWN, by the match it carries. Another trigger's run may have worked on the item since,
	 * and the record then names that one.
	 *
	 * A later attempt whose container started is asked less (`readAgain`, `under`), since its own push would read as someone
	 * else's. That it started is on its claim (`noteStarted`), never taken from the attempt's number: an attempt that ended
	 * before its container, at a credential store that was down, leaves the next one everything to ask.
	 *
	 * `byCouncil` (issue #1241) is a run that goes on with the last follow-up sent, by what a project's council settled. It has no claim of its own:
	 * that follow-up's stands for it, whose container ran, so it is asked what a later attempt is, with the cap this run was given
	 * (`capMicros`), and the head too: the last run on the item has ended, so nobody's push but that one's may be on the branch. It gives
	 * nothing back and uses nothing up.
	 */
	async function checkPickup(data, { jobId = null, attemptsMade = 0, byCouncil = false, capMicros = null } = {}) {
		const item = workItemOf(data.kind, data.repo, data.target);
		const ref = parseWorkItem(item);
		const readRecord = async () => {
			const got = await store.read(item);
			if (got.error !== undefined || got.newer) throw Object.assign(new Error("the follow-up's work record could not be read"), { code: got.error ?? "newer" });
			return got.record;
		};
		let record = ref === null ? null : await readRecord();
		const f = followUpsOf(record);
		const entry = byCouncil ? f.sent.at(-1) : f.sent.find((s) => s.jobId === jobId);
		if (ref === null || entry === undefined || f.made === null || forges[ref.kind] === undefined) return { refused: FOLLOW_UP_STALE_REASON };
		// Issue #1321: given up while its machine was away, and a person was asked instead: what they chose may be running.
		if (entry.gone === true) return { refused: FOLLOW_UP_STALE_REASON };
		const { kind, number } = ref;
		const { repo } = f.made;
		const forge = forges[kind];
		const refuse = async (why) => {
			// A claim that could not be marked keeps its round and its failure, which is the direction that sends nothing. One whose
			// container started at an earlier attempt keeps them too, whatever this says (`counts`, follow-up.mjs).
			if (!byCouncil) await giveBack(item, jobId).catch(() => {});
			return { refused: why };
		};
		// ONLY THE LAST ONE SENT GOES. One before it comes back when a person retries it from the failed list, and the next was
		// sent since for what it left: each would find the other one in line, and both would wait for ever. The older one ends.
		// No other job waits for a follow-up, which holds no lock, limit or wait lease while it is put back, so there is no
		// other such pair.
		if (entry !== f.sent.at(-1)) return refuse(FOLLOW_UP_STALE_REASON);
		const live = policyOf(kind, { ...f.made, flow: data.flow, matched: data.trigger?.matched });
		if (f.off !== null || live === null || live.policy.mode !== "on") return refuse(FOLLOW_UP_OFF_REASON);
		const { policy, found } = live;
		// Two paid runs on one branch undo each other's work, and neither's cost is on the record while both run. Once none
		// does, the record is read again: one that ended while this asked has put there what it cost and what it pushed.
		if (await busy(itemsOf({ kind, item, repo, record }), { except: jobId })) return { held: "busy" };
		record = await readRecord();
		if (followUpsOf(record).off !== null) return refuse(FOLLOW_UP_OFF_REASON);
		const at = now();
		const under = byCouncil || (attemptsMade > 0 && entry.passed === true);
		const ownCapMicros = data.maxCostUsd === undefined || isNoLimit(data.maxCostUsd) ? null : parseUsdMicros(data.maxCostUsd, "maxCostUsd");
		const jobCapMicros = byCouncil && Number.isSafeInteger(capMicros) ? Math.max(capMicros, ownCapMicros ?? 0) : ownCapMicros;
		const left = followUpsOf(record).pushed?.head;
		if (byCouncil && attemptsMade === 0 && typeof left === "string" && record.pr?.head !== left) return refuse("follow-up-head-taken");
		// Issue #1568: a person said meanwhile how the task ends, and their word is newer than the council's.
		if (byCouncil && taskEndOf(record) !== null) return refuse(FOLLOW_UP_OFF_REASON);
		if (under) {
			if (pastItemLimit(record, policy, jobCapMicros)) return refuse("follow-up-item-spend");
		} else {
			const verdict = judgeFollowUp(record, policy, { at, except: jobId, jobCapMicros });
			if (verdict?.why === "follow-up-head-taken") {
				const whose = await bounded(whoseHead({ forge, repo, number, record }));
				if (whose === "unread") throw Object.assign(new Error("who pushed the branch could not be read"), { code: "unread" });
				return refuse(whose === "taken" ? "follow-up-head-taken" : FOLLOW_UP_STALE_REASON);
			}
			if (verdict?.word === "stopped") return refuse(FOLLOW_UP_STOPS.includes(verdict.why) ? verdict.why : FOLLOW_UP_OFF_REASON);
			if (verdict === null || verdict.word !== "send" || verdict.sig !== entry.sig) return refuse(FOLLOW_UP_STALE_REASON);
		}
		if (await asked({ kind, repo, number, pullRequest: entry.pr })) return refuse(FOLLOW_UP_STALE_REASON);
		const read = await bounded(readAgain({ kind, number, record, made: f.made, sig: entry.sig, cause: entry.cause, on: found.entry.on, at, under }));
		if (read.ok === true) return { ok: true };
		if (read.why === "unread") throw Object.assign(new Error("the follow-up's pull request could not be read"), { code: "unread" });
		return refuse(read.why === "head-taken" ? "follow-up-head-taken" : FOLLOW_UP_STALE_REASON);
	}

	/**
	 * A follow-up's container is about to start: written on its claim, which is what a later attempt is judged by and what
	 * makes it a round. Throws where it was not written, and the container then does not start: a run nothing says happened
	 * would be sent again, and its push would read as someone else's.
	 */
	async function noteStarted(data, { jobId = null } = {}) {
		let mine = false;
		await write(workItemOf(data.kind, data.repo, data.target), null, (g) => {
			mine = g.sent.some((s) => s.jobId === jobId);
			return mine ? { ...g, sent: g.sent.map((s) => (s.jobId === jobId ? { ...s, passed: true, fault: undefined } : s)) } : null;
		});
		if (!mine) throw Object.assign(new Error("the follow-up has no claim"), { code: "unclaimed" });
	}

	/** A follow-up that a fault stopped (issue #1580): its round is not used, until its container starts again. */
	const stoppedByFault = (data, jobId) => write(workItemOf(data.kind, data.repo, data.target), null, (g) => (g.sent.some((s) => s.jobId === jobId) ? { ...g, sent: g.sent.map((s) => (s.jobId === jobId ? { ...s, fault: true } : s)) } : null));

	return { consider, afterRun, checkPickup, noteStarted, stoppedByFault };
}

/**
 * What waits for somebody on the item or its pull request: `{ questions, todos, approvals }`, how many questions are open, how many of them To
 * dos, and each approval that is not over. A record this build cannot read counts as an open question, and a store that did not answer
 * throws. `number` or `pullRequest` is null where there is none. Read by the follow-ups and by the merge gate (merge-open.mjs).
 */
export function makeItemOpen({ questions, approvals }) {
	const answered = (got) => {
		if (got?.ok !== true) throw Object.assign(new Error("the open questions could not be read"), { code: got?.error ?? got?.refused ?? "unread" });
		return got;
	};
	return async ({ kind, repo, number, pullRequest }) => {
		const out = { questions: 0, todos: 0, approvals: [] };
		for (const target of [{ type: "issue", number }, { type: "pull_request", number: pullRequest }]) {
			if (target.number === null) continue;
			const open = answered(await questions.openOnItem({ kind, repo, target }));
			out.questions += open.records.length + open.unreadable;
			out.todos += open.records.filter((record) => isTodo(record)).length;
			const { request } = answered(await approvals.find({ kind, repo, target }));
			if (request && request.state !== "finished") out.approvals.push(request);
		}
		return out;
	};
}

/**
 * Whether a question or an approval is open on the item or its pull request, as `makeFollowUps` asks it: false, `"asked"`, or
 * `"on-hold"` where all that is open is a To do (issue #1470), held until a day or asking now, so the follow-up can say what it
 * waits for: a person's report, and no answer. Either way none goes. A record this build cannot read counts as one that is open,
 * and a store that did not answer throws: a person may be asked.
 */
export function makeItemAsked(stores) {
	const openOn = makeItemOpen(stores);
	return async (item) => {
		const open = await openOn(item);
		// Issue #1571: a proposed change that is being put on the branch, or whose checks run, holds the item until its own run goes on.
		if (open.questions > open.todos || open.approvals.some((a) => a.state === "pending" || (a.state === "decided" && a.change !== undefined))) return "asked";
		return open.todos > 0 ? "on-hold" : false;
	};
}

/** The most jobs read of one queue and state; a fuller one is a queue not read whole. */
export const FOLLOW_UP_JOBS_READ = 1_000;
const JOB_STATES = Object.freeze(["active", "waiting", "prioritized", "paused", "delayed", "waiting-children"]);
/**
 * Whether a job of any of `items` (`workItemOf`'s spelling) waits or runs on any queue of the deployment, so one item never
 * has a follow-up beside another paid run. `queues()` the shared queue and every host's, or a throw when they could not be
 * listed. A queue not read whole throws: the job may be on the part not read. An approval's own deadline job, which waits
 * for days after the decision was made, is not a run of the item while it waits (it is once it runs), and neither is the
 * one of the id `except`, the job asking.
 * `states` narrows the states read (issue #1508: `["active"]`, whether another job of an issue still runs, for its working
 * marker); every state a job that has not ended can be in, by default. `skip(job)` leaves one out that is not another run, and `also(data, state)` takes one in
 * that names no item and still writes to its branch (the merge gate's, merge-open.mjs).
 */
export function makeItemBusy({ queues, states = JOB_STATES }) {
	return async (items, { except = null, skip = () => false, also = () => false } = {}) => {
		for (const queue of await queues()) {
			for (const state of states) {
				const jobs = await queue.getJobs([state], 0, FOLLOW_UP_JOBS_READ - 1);
				for (const job of jobs) {
					const data = job?.data;
					if (except !== null && String(job?.id) === except) continue;
					if (data !== undefined && skip(job)) continue;
					// The deadline job waits, delayed, for days; one that runs is a run of the item like any other (issue #1508).
					if (state !== "active" && typeof data?.trigger?.deliveryId === "string" && data.trigger.deliveryId.startsWith("expiry-")) continue;
					if (items.has(workItemOf(data?.kind, data?.repo, data?.target)) || (data !== undefined && also(data, state))) return true;
				}
				if (jobs.length >= FOLLOW_UP_JOBS_READ) throw Object.assign(new Error("a queue holds more jobs than were read"), { code: "queue-long" });
			}
			// Issue #1422: one that its machine lost is in no state of these, and runs once more.
			if (states.includes("waiting")) for (const job of await lostJobsOf(queue)) if (String(job.id) !== except && (items.has(workItemOf(job.data?.kind, job.data?.repo, job.data?.target)) || (job.data !== undefined && also(job.data, "waiting")))) return true;
		}
		return false;
	};
}
