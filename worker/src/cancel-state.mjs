import { makeLocalEventStore } from "./local-event-store.mjs";
import { makeTouchStore, touchScopeOf } from "./touch-state.mjs";
import { hostKey } from "./host-registry.mjs";
import { trackTouchAction } from "./touch-outbox.mjs";
import { isProjectId } from "./project-id.mjs";

const isWorkload = (job) => !["question-grouping", "model-pool-check", "dispatcher-decision", "merge-review", "council", "task-draft", "fix-draft"].includes(job.data?.kind) && !["zero-touch-grouping", "answer-draft", "model-pool-check", "dispatcher-decision", "merge-review", "council", "task-draft", "fix-draft"].includes(job.data?.purpose);

function stopTouch(job, queue, jobId, now) {
	const data = job.data ?? {};
	const owner = /^pi-jobs@([A-Za-z0-9._-]{1,64})$/.exec(queue?.name ?? "")?.[1] ?? null;
	// A shared-queue local job has no owning machine yet. Hashing an empty host manufactures a different
	// folder identity from its eventual run, so leave that attribution unknown rather than claiming a mismatch.
	const knownScope = /^[a-f0-9]{64}$/.test(data.touchScopeId ?? "") || !(data.kind === "local" || data.folder) || owner !== null;
	return { type: "stop", runId: jobId, at: now(), ...(knownScope ? { scopeId: touchScopeOf(data, owner) } : {}), ...(isProjectId(data.projectId) ? { project: data.projectId } : {}), nonce: `stop:${jobId}` };
}
/**
 * The `cancel:` keyspace: how an operator's cancel reaches the worker that owns a running job (issue #287).
 *
 * BullMQ's `cancelJob` aborts an entry in ONE process's tracked-job map -- it is unreachable from another
 * process, returns `false` silently for a job it does not hold, and nothing anywhere maps a jobId to the
 * host draining it. So the CLI and the panel cannot call it; they can only ask. This keyspace is the ask:
 *
 *   cancel:req:<jobId>        STRING "operator-cancel", TTL 60s -- the request. Written by the CLI or the
 *                             panel; consumed (DEL) by the worker that holds the job; deleted by the
 *                             requester itself when it gives up, so a request the operator was told failed
 *                             cannot fire a minute later. The TTL is the backstop for a requester that died.
 *   cancel:ack:<jobId>        STRING <workerName> -- the answer, written by the worker AFTER it raised the
 *                             abort. A name, possibly "", never a path (INT-HOST-REGISTRY-CONTRACT's content
 *                             rule). TTL 5m: long enough for a requester that polls slowly, gone before the
 *                             id could plausibly be reused.
 *
 * WHY A DURABLE KEY AND NOT PUB/SUB. A subscriber is a dedicated connection type this repo has zero of, and
 * fire-and-forget loses a cancel across a worker restart or a blip with no error anywhere -- the silent
 * no-op this project refuses. The key survives until someone answers or the TTL says nobody will, it is
 * operator-inspectable (`KEYS cancel:*`, the wait-state doctrine), and the ack the acceptance requires
 * ("a cancel of a job this host does not own says so") needs a readable key regardless.
 *
 * WHY THIS IS NOT THE REDIS STATE OQ-008 REFUSED. That refusal is about durable CONFIG whose deletion
 * silently loses an operator's edit. This is a transient, attended, TTL-bounded one-shot whose loss is
 * REPORTED: the requester is watching the ack poll, and a request that reaches nobody comes back as a
 * named timeout, never as silence.
 *
 * BESIDE IT, THE `defer:` KEYSPACE (issue #737), which this module deletes from and never writes:
 *
 *   defer:job:<jobId>         HASH, why the worker put a waiting job back on the delayed set
 *                             (`defer-reasons.mjs` holds the fields and their rules, `defer-write.mjs` writes
 *                             it, with its own TTL). `removeQueuedJob` deletes it once the job is removed, so a
 *                             removed job leaves no reason behind. The TTL is the backstop for a delete that
 *                             fails, and a record without its job is never shown: every reader starts from
 *                             the queue's own sets.
 */

import { approvalTakenBy, makeApprovalStore } from "./approval-state.mjs";
import { consoleAnswerBy, consoleQuestionOf } from "./console-answer.mjs";
import { councilOverruleOn } from "./council-overrule.mjs";
import { deferKey } from "./defer-reasons.mjs";
import { dropKey, dropModelAttempt, modelAttemptIdOf } from "./model-attempts.mjs";
import { dropModelSelection, storedSelectionIdentityOf } from "./model-selection-state.mjs";
import { dropLoginPin } from "./login-pins.mjs";
import { JOB_WENT_TO, jobKeyOf } from "./bullmq-internals.mjs";
import { windowsLeft } from "./machine-queue.mjs";
import { askStands, makeQuestionStore } from "./question-record.mjs";
import { sessionKeyFor } from "./session-key.mjs";
import { HELD_SET, jobKey, leaseHolder, leaseKey } from "./wait-state.mjs";
import { lifecycleRemovalLines } from "./lifecycle-feed.mjs";

/** How long an unanswered request may sit before redis reaps it (the requester deletes it sooner). */
export const CANCEL_REQ_TTL_MS = 60_000;

/** How long the worker's answer stays readable. Generous: an ack outliving its poller costs nothing. */
export const CANCEL_ACK_TTL_MS = 5 * 60_000;

export const cancelReqKey = (jobId) => `cancel:req:${jobId}`;
export const cancelAckKey = (jobId) => `cancel:ack:${jobId}`;
// Separate keys make an older worker fail closed: it cannot mistake an agent request for a human's.
export const agentCancelReqKey = (jobId) => `cancel:agent:req:${jobId}`;
export const agentCancelAckKey = (jobId) => `cancel:agent:ack:${jobId}`;

const cancelRequestKeyOf = (jobId, interventionOrigin) => (interventionOrigin === "agent" ? agentCancelReqKey(jobId) : cancelReqKey(jobId));

/**
 * Takes back a request whose answer was lost, for a caller that goes on to report a failure (the console's fleet reader; the
 * CLI's catch does the same under its own bound). A SET with no answer can still land: a Valkey that stopped answering holds
 * it on its socket and runs it when it wakes, so the DEL goes right behind it, in order. Not awaited: on the same outage it
 * has its own bound to wait out, and the caller already has its answer.
 */
export function withdrawCancel({ redis, jobId, interventionOrigin = "human" }) {
	Promise.resolve().then(() => redis.del(cancelRequestKeyOf(jobId, interventionOrigin))).catch(() => {});
}

/**
 * Ask whichever worker holds `jobId` to cancel it, and wait briefly for the answer.
 *
 * Resolves `{ ack: host }` when a worker acknowledged (host may be ""), or `{ timeout: true }` when nobody
 * did within `ackTimeoutMs` -- in which case the request key is deleted first, so the operator's "nothing
 * was changed" stays true after they walk away. Redis errors propagate: the callers (CLI, panel deps) each
 * already own a could-not-reach-Valkey message, and swallowing here would turn an unreachable Valkey into
 * a lying "no worker acknowledged".
 *
 * `pollMs`/`sleep` are injectable so tests never wait on a wall clock. The wait ends at `ackTimeoutMs` by whichever runs
 * out first: the sleeps it took, or the time `now` says has passed (issue #846). Counting sleeps alone, a GET that waited
 * out a Valkey restart in the client's queue was not counted at all, so a 10 s wait could last as long as the outage did.
 */
export async function requestCancel({ redis, jobId, interventionOrigin = "human", ackTimeoutMs = 10_000, pollMs = 250, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, onWritten = null }) {
	const requestKey = cancelRequestKeyOf(jobId, interventionOrigin);
	const ackKey = interventionOrigin === "agent" ? agentCancelAckKey(jobId) : cancelAckKey(jobId);
	await redis.set(requestKey, interventionOrigin === "agent" ? "agent-cancel" : "operator-cancel", "PX", CANCEL_REQ_TTL_MS);
	// When the request's TTL started, for a caller that names until when it may stand (the CLI, issue #846), and the start
	// of the wait for its acknowledgment, so a slow SET is not counted against it.
	onWritten?.();
	const deadline = now() + ackTimeoutMs;
	for (let waited = 0; ; waited += pollMs) {
		let host;
		try {
			host = await redis.get(ackKey);
		} catch (err) {
			// The request went out and its answer is what was lost, so no caller may say nothing was changed.
			if (err && typeof err === "object") err.valkeyMayStillRun = true;
			throw err;
		}
		if (host !== null && host !== undefined) return { ack: host };
		if (waited + pollMs > ackTimeoutMs || now() >= deadline) break;
		await sleep(pollMs);
	}
	// Losing this DEL leaves the request standing for its 60s TTL, where a worker can still read it, so that is no "nothing was
	// changed" and it rejects, marked, as a lost answer does. The worker-side GET racing the DEL by one tick is a named residual
	// (the operator is told to re-check `status`).
	try {
		await redis.del(requestKey);
	} catch (err) {
		if (err && typeof err === "object") err.valkeyMayStillRun = true;
		throw err;
	}
	// A worker may have committed the local signal tombstone before its bounded cancel poll stopped waiting for
	// Valkey. No acknowledgment is not proof of no change to that separate durable intent.
	return { timeout: true, ...(/^local-event-[a-f0-9]{32}$/.test(jobId) && { note: "No worker acknowledged. The local event cancellation may have been stored and pending signals cleared. Check the trigger and run status before cancelling again; later matching events remain eligible." }) };
}

/**
 * What a removed job had done before a cancel removed it, in the CLI's and the panel's words (issue #477), from BullMQ's
 * own counter. `attemptsMade` counts the attempts that FINISHED (moveToFinished/moveToFailed, bullmq 5.80.4). Most of
 * them wrote a run record, but not all: a gate above the processor's `try` (a `moveToDelayed` or a wait-state read that
 * rejects) fails the attempt with nothing recorded, by design (index.mjs). So the sentence says an attempt was made and
 * that whatever it recorded stays, never that a record exists. NOT `attemptsStarted`: a hold on run.waitFor, a
 * pause-gate move and a rootful-Podman deferral each take the job and hand it back to the delayed set with
 * `skipAttempt`, which counts a start and no attempt (moveToDelayed), so that counter is non-zero on jobs that never
 * ran. Cancel itself writes no record in any case.
 */
export function ranBefore(job) {
	const made = Number.isInteger(job?.attemptsMade) && job.attemptsMade > 0 ? job.attemptsMade : 0;
	if (made === 0) return "it never ran; no record written";
	return made === 1
		? "it made 1 attempt before and was waiting to retry; whatever that attempt recorded stays, and cancel writes none"
		: `it made ${made} attempts before and was waiting to retry; whatever those attempts recorded stays, and cancel writes none`;
}

/**
 * Whether the hold is still there, read back after its delete failed: its CLOCK (`since`), the field that makes the hash
 * a hold, since the worker's own counters can re-create the key without it. True or false as read, null when it cannot
 * be read (issue #867: a hold read back gone is known gone, one not read back is not known either way).
 */
async function holdInPlace(redis, jobId) {
	if (typeof redis?.hexists !== "function") return null;
	try {
		return (await redis.hexists(jobKey(jobId), "since")) === 1;
	} catch {
		return null;
	}
}

/**
 * Whether a command's failure means it was never sent: a bounded client's timeout that came while the command still
 * waited for a connection (`makeRedisClient`'s `BoundedRedis` takes such a command out of its queue, so it is never sent
 * later either), told apart from one that reached a socket by the missing `valkeyMayStillRun`.
 */
function neverSent(err) {
	return err?.code === "ETIMEDOUT" && err?.message === "Command timed out" && err?.valkeyMayStillRun !== true;
}

/**
 * Whether a failure is Valkey giving no answer (issue #867): a bounded client's timeout, or a command it sent whose answer
 * was lost (`valkeyMayStillRun`). An answer that changed nothing carries the failure's words as `noAnswer`, so a caller can
 * say Valkey did not answer, and when to ask again, rather than quote it as a refusal; a caller that does not read it
 * says what it said before.
 */
function noAnswer(err) {
	return err?.code === "ETIMEDOUT" || err?.valkeyMayStillRun === true;
}
const noAnswerOf = (err) => (noAnswer(err) ? { noAnswer: err?.message ?? String(err) } : {});

/**
 * Remove a job that is held on a `run.waitFor` condition: hold keys first, then the job (issue #230's
 * sequence, issue #287's shared home). This is the inner body of the admin's `cancelHeldJob`, moved here
 * so the CLI's held path and the panel's are ONE sequence rather than two copies that can drift -- the
 * read-model's own rule is that key derivations are imported from the worker, never re-implemented.
 *
 * Returns `{ ok: true, jobId, attemptsMade }`, `{ invalid: <reason> }` (refused, or failed before anything was
 * deleted: nothing was changed), or `{ invalid: <reason>, cleared: true }` when it failed once the hold's first key had
 * been sent for deletion (most often `remove` refusing a job a worker locked in between): the hold is gone, or partly
 * gone, while the job's own removal failed, which a caller must never word as "nothing was changed". A first delete
 * that failed answers `{ invalid }` only when the hold is read back in place afterwards (Valkey refused the command:
 * NOPERM, READONLY, MISCONF), or when it was never sent (`neverSent`); a hold not read back, or a read that fails, keeps
 * the mark, since a refusal can answer a resend of a delete that already ran. Never throws.
 * Issue #867: a cleared answer whose failure was a lost answer (`valkeyMayStillRun`: the command reached a Valkey that
 * then did not answer, so it may still run) says which write that was, `unanswered`: "hold" for the hold's first delete,
 * when the hold could not be read back either (the hold may or may not be gone, and the job was not asked to go), "job"
 * for the job's own removal (the hold is gone, and the job may or may not be). A job whose state cannot be read is
 * refused as that, never as one that left the hold. An answer that changed nothing because Valkey gave none (a read past
 * its bound, a delete never sent) carries the failure's words as `noAnswer`.
 * Writes no run record of its own (INT-RUN-HISTORY-FILE-CONTRACT records terminal states of runs, and a removed hold
 * is none); `attemptsMade` is what the job had done before, for the caller's sentence (`ranBefore`, issue #477): a job
 * held again on a retry has made attempts, and whatever they recorded stays. Once the job is removed, its model attempt
 * key goes too (`dropModelAttempt`, issue #812: bounded by `timeoutMs`, best-effort), since no retry is left to read it.
 * `dropDefer` (removeQueuedJob's) deletes the job's defer record beside it, both sent before either is waited for, so the
 * two cost a caller one bound, as they do for a waiting job, rather than two in a row.
 * An approval the job had taken ends with it (`endTakenApproval`, issue #1357), said as `approval` on the answer, and so
 * does the question whose answer it carries (`endCarriedQuestion`, issue #1436, `question`), unless `endQuestion` is false.
 * A question store that gave no answer before anything was deleted refuses the cancel (`questionUnread`, its words): a job
 * removed while its question still reads answered is queued again, and spends. A failure once the question has ended is no
 * failed cancel: `{ ok: true, left: <its words> }`, since the job that stayed refuses itself at its pickup.
 * `feed` (issue #1136) is the caller's job lifecycle feed: a removal that succeeded writes the job's `ended` line there
 * (`lifecycleRemovalLines`), in the feed of the process that removed it. A held job was picked up once, so it was
 * admitted then.
 */
export async function removeHeldJob({ redis, queue, jobId, timeoutMs = 2_000, dropDefer = false, touchStore = undefined, touchOutbox = null, now = Date.now, interventionOrigin = "human", feed = null, endQuestion = true }) {
	// Set as the first hold key's delete is sent, before it is answered: a delete lost in transit may still have landed.
	let cleared = false;
	// The write in flight, for `unanswered`: the hold's first delete, then the job's removal; null between them, where a
	// failure leaves the hold known gone and the job not asked.
	let step = null;
	let held = null;
	let question = {};
	try {
		const hash = await redis.hgetall(jobKey(jobId));
		// A hold is a hash with a CLOCK, not merely a non-empty hash: the worker's own counters create this
		// key before anything is held, so "non-empty" would let this tool reach a job that is not waiting.
		if (!hash || !hash.since) return { invalid: `job ${jobId} is not waiting on a condition` };
		const job = await queue.getJob(jobId);
		if (!job) return { invalid: `job ${jobId} is no longer in the queue` };
		// STATE, not existence. `release` is fail-open by design, so a redis blip can leave the hash behind
		// while the job wakes, runs and completes -- and bullmq will happily `remove()` a completed job. That
		// would answer `applied: true` to an operator who approved a dialog reading "It will never run", for
		// a job whose run record is already on disk.
		let unread = null;
		const state = await job.getState().catch((err) => ((unread = err), null));
		// Issue #867: a read that failed (on a bounded queue, one Valkey did not answer) says nothing of where the job is,
		// so it is no job that "has already left the hold": nothing was sent, and that is what is said, before the
		// failure's own words, which a caller may cut.
		if (unread !== null) return { invalid: `the state of job ${jobId} could not be read, so nothing was changed: ${unread?.message ?? String(unread)}`, ...noAnswerOf(unread) };
		if (state !== "delayed" && state !== "waiting" && state !== "prioritized") {
			return { invalid: `job ${jobId} is ${state ?? "in an unknown state"}, not waiting -- it has already left the hold` };
		}
		held = job;
		// Issue #1436: the question first, before a key is deleted, so a refusal here changed nothing of the hold.
		question = endQuestion ? await endCarriedQuestion(redis, job, jobId, { now, timeoutMs, interventionOrigin }) : {};
		if (question.unanswered !== undefined) return { invalid: questionUnreadRefusal(jobId, question.unanswered), questionUnread: question.unanswered };
		if (question.claimed && !QUEUED_STATES.includes(await stateOf(job))) return { invalid: `job ${jobId} is no longer waiting -- it has already left the hold` };
		// The hold goes FIRST. If `remove` throws (an active job is locked) or a caller's timeout fires
		// mid-sequence, an orphaned hash would keep a row on the panel for a job that no longer exists; an
		// orphaned JOB is merely a job that still runs, which is the state the operator was already in.
		cleared = true;
		step = "hold";
		try {
			await redis.del(jobKey(jobId));
		} catch (err) {
			// A failed DEL may still have run: ioredis resends an unanswered command after a reconnect, and the refusal
			// (an ACL without DEL, a read-only replica, a failed save) can be the answer to that resend. So the hold is
			// read back, and only a hold still in place makes "nothing was changed" true; a read that fails keeps the mark.
			// A DEL never sent changed nothing either, whatever the read says. One read back gone ran.
			const inPlace = await holdInPlace(redis, jobId);
			if (inPlace === true || neverSent(err)) cleared = false;
			else if (inPlace === false) step = null;
			throw err;
		}
		step = null;
		await redis.srem(HELD_SET, jobId).catch(() => {});
		if (hash.dedupId) {
			if (leaseHolder(await redis.get(leaseKey(hash.dedupId))).jobId === jobId) await redis.del(leaseKey(hash.dedupId));
		}
		const store = touchStore === undefined ? (typeof redis?.eval === "function" ? makeTouchStore({ redis, now }) : null) : touchStore;
		const remove = async () => {
			step = "job";
			const freeWindows = await windowsLeft(redis, queue, job);
			await job.remove();
			await freeWindows();
			return { ok: true };
		};
		const removal = interventionOrigin === "agent" ? await remove() : await trackTouchAction({ store, outbox: touchOutbox, event: stopTouch(job, queue, jobId, now), act: remove, succeeded: () => !(job.attemptsMade > 0) && isWorkload(job) });
		step = null;
		lifecycleRemovalLines(feed, job);
		const [approval, asked] = await Promise.all([endTakenApproval(redis, job, jobId, { now, timeoutMs, interventionOrigin }), endQuestion ? endCarriedQuestion(redis, job, jobId, { now, timeoutMs, interventionOrigin, removed: question }) : {}, dropDefer ? dropDeferRecord(redis, jobId, timeoutMs) : null, dropAttemptOf(redis, queue, jobId, timeoutMs, job), overruleRecovered(redis, job, { now, interventionOrigin })]);
		// Issue #477: what the job had done, for the caller's sentence (`ranBefore`); read off the job just removed.
		return { ok: true, jobId, attemptsMade: attemptsOf(job), ...approval, ...asked, ...(removal.touchWarning ? { touchWarning: removal.touchWarning } : {}) };
	} catch (err) {
		const invalid = err?.message ?? String(err);
		if (question.question === "ended") return { ok: true, jobId, attemptsMade: attemptsOf(held), question: "ended", left: invalid };
		if (!cleared) return { invalid, ...noAnswerOf(err) };
		return { invalid, cleared: true, ...(err?.valkeyMayStillRun === true && step !== null ? { unanswered: step } : {}) };
	}
}

/**
 * The states a job that has not started waits in, by the names `job.getState()` answers with: what `removeQueuedJob`
 * removes. `paused` is the CLI's own list since issue #287; BullMQ 5.80.4 reads a job in a paused queue's list as
 * `waiting`, so on it that job is removed under that word.
 */
export const QUEUED_STATES = Object.freeze(["delayed", "waiting", "prioritized", "paused"]);

/**
 * Remove a job that waits to start (issue #737): the ONE sequence `pi-dispatch cancel` and the console's cancel-queued
 * run, so the two cannot drift. Who may be removed is the caller's rule, not this function's: the CLI removes a job
 * waiting to retry too, and the console refuses one that has ever started. `job` is the job the caller found on `queue`.
 *
 *   held on run.waitFor (its `wait:job` hash has `since`)  -> `removeHeldJob`, hold keys first, then the job;
 *   delayed, waiting, prioritized or paused (`QUEUED_STATES`) -> `job.remove()`;
 *   any other state                                      -> nothing is changed.
 *
 * A HOLD IS JUDGED FIRST: a held job IS delayed, and the plain path would strand its `wait:*` keys as a panel row for a
 * job that no longer exists. So a hash that cannot be read refuses, nothing changed (issue #867): it was read as no hold,
 * and a read that timed out on a Valkey that then woke removed a held job by the plain path, leaving its hash and its
 * `wait:held` member as a panel row for a job that was gone. A client with no `hgetall` (a bare test wiring) has no hold
 * to read. `state` is the state the caller already read, or null to read it here.
 *
 * `guard` (optional; the CLI passes none) is a caller's last check, asked with `job` right before the removal is sent:
 * before `removeHeldJob` for a held job, and after the state check, before `remove()`, otherwise. It answers null to go
 * on, or what to refuse with; a guard that throws refuses too. BullMQ's remove checks only the job's lock and its
 * scheduler, so a caller whose rule is about what the job has DONE (the console's never-started rule) reads that again
 * here, one round trip before the remove (for a held job, before `removeHeldJob`'s own reads and deletes), rather than
 * at its own earlier check.
 *
 * Once the job is removed, its defer record (`defer:job:<jobId>`) is deleted too: bounded by `timeoutMs`, best-effort,
 * and only after a removal that succeeded, so a job that stays keeps its reason. Its model attempt key goes the same way
 * (issue #812), beside the record, so the two deletes share one bound: here for a waiting job, inside `removeHeldJob`
 * (`dropDefer`) for a held one. Returns, and never throws:
 *   `{ ok: true, held: true, jobId, attemptsMade }`         a held job, removed;
 *   `{ invalid, holdUnread, noAnswer? }`                     the hold's hash could not be read (`holdUnread`, the failure's
 *                                                            words; `noAnswer` when Valkey gave none): nothing was sent;
 *   `{ invalid, noAnswer? }`                                 `removeHeldJob`'s own refusal of a held job, nothing changed;
 *   `{ invalid, cleared: true, unanswered? }`                `removeHeldJob` failed after its hold's keys were deleted: the
 *                                                            hold is gone and the job's own removal failed (never "nothing
 *                                                            was changed"), or a write of it was not answered
 *                                                            (`unanswered`, removeHeldJob's);
 *   `{ refused, error? }`                                    the guard's answer (`refused`), or its throw (`refused` null,
 *                                                            `error` the throw); nothing was sent;
 *   `{ notQueued: true, state }`                             not waiting to start (`active`, `completed`, `unknown`...);
 *   `{ ok: true, held: false, jobId, state, attemptsMade }`  a waiting job, removed;
 *   `{ raced: true, state, error }`                          `remove()` threw (most often: a worker took the job between
 *                                                            the read and the remove, or it is a job scheduler's next
 *                                                            run, which BullMQ refuses to remove); `state` is read again,
 *                                                            and says so where the job was moved to another machine.
 *                                                            An `error` with `valkeyMayStillRun` was sent and not answered,
 *                                                            so the remove may yet run (issue #867).
 * `attemptsMade` is the job's own count for the caller's sentence (`ranBefore`), 0 when it is not a positive whole number.
 * Either `ok` carries `approval` where the job had taken an approval's decision: `"ended"`, or `"unread"` where the store did
 * not say (`endTakenApproval`, issue #1357). It carries `question` the same way where the job carried an answer to a question
 * (issue #1436, `endCarriedQuestion`), which the caller's `endQuestion: false` leaves as it is (a person taking the answer
 * back, who wants to be asked again). That question ends right after the guard and before the removal, so an answered one has
 * one winner: a worker's claim that came first leaves the removal to BullMQ's lock, and one that comes after is refused.
 * Hence two more answers: `{ invalid, questionUnread }`, the question store gave no answer and the job was left in line (its
 * end may still land, and the job then refuses itself); and `left` on an `ok`, the removal's own failure after its question
 * ended, where the job that stayed, or the worker that took it, starts nothing.
 *
 * `feed` (issue #1136) is the caller's job lifecycle feed (`pi-dispatch cancel`'s, the console's, the panel's): a job
 * removed here, held or waiting, ends in it once its removal succeeded (`lifecycleRemovalLines`: its `ended` line, and
 * its `admitted` line first when it never reached a worker that would have written one). Never on a refusal or a race.
 */
export async function removeQueuedJob({ redis, queue, job, jobId, state = null, timeoutMs = 2_000, guard = null, touchStore = undefined, touchOutbox = null, now = Date.now, interventionOrigin = "human", feed = null, endQuestion = true }) {
	let holdUnread = null;
	const hash = typeof redis?.hgetall !== "function" ? null : await Promise.resolve()
		.then(() => redis.hgetall(jobKey(jobId)))
		.catch((err) => ((holdUnread = err), null));
	if (holdUnread !== null) {
		const words = holdUnread?.message ?? String(holdUnread);
		return { invalid: `could not read whether job ${jobId} is held on a wait condition, so nothing was changed: ${words}`, holdUnread: words, ...noAnswerOf(holdUnread) };
	}
	if (hash?.since) {
		const stop = await guarded(guard, job);
		if (stop !== null) return stop;
		const res = await removeHeldJob({ redis, queue, jobId, timeoutMs, dropDefer: true, touchStore, touchOutbox, now, interventionOrigin, feed, endQuestion });
		if (res.questionUnread !== undefined) return { invalid: res.invalid, questionUnread: res.questionUnread };
		if (!res.ok) return res.cleared === true ? { invalid: res.invalid, cleared: true, ...(res.unanswered ? { unanswered: res.unanswered } : {}) } : { invalid: res.invalid, ...(res.noAnswer !== undefined ? { noAnswer: res.noAnswer } : {}) };
		return { ok: true, held: true, jobId: res.jobId, attemptsMade: res.attemptsMade, ...(res.approval ? { approval: res.approval } : {}), ...(res.question ? { question: res.question } : {}), ...(res.left !== undefined ? { left: res.left } : {}), ...(res.touchWarning ? { touchWarning: res.touchWarning } : {}) };
	}
	if (!job) return { notQueued: true, state: "unknown" };
	const current = typeof state === "string" ? state : await stateOf(job);
	if (!QUEUED_STATES.includes(current)) return { notQueued: true, state: current };
	const stop = await guarded(guard, job);
	if (stop !== null) return stop;
	const question = endQuestion ? await endCarriedQuestion(redis, job, jobId, { now, timeoutMs, interventionOrigin }) : {};
	if (question.unanswered !== undefined) return { invalid: questionUnreadRefusal(jobId, question.unanswered), questionUnread: question.unanswered };
	// Its run has claimed the question. Put back in line by a later gate it is still this cancel's; taken since the state was
	// read it is a worker's, which can have ended it by now, and BullMQ would remove a job that ran.
	const since = question.claimed ? await stateOf(job) : current;
	if (!QUEUED_STATES.includes(since)) return { notQueued: true, state: since };
	let removal;
	let localSignalChanged = null;
	try {
		const store = touchStore === undefined ? (typeof redis?.eval === "function" ? makeTouchStore({ redis, now }) : null) : touchStore;
		if (job.data?.localEvent) {
			localSignalChanged = "unknown";
			await makeLocalEventStore({ redis, now }).cancel(job.data.localEvent);
			localSignalChanged = "yes";
		}
		removal = interventionOrigin === "agent" ? (await removeFrom(redis, queue, job), { ok: true }) : await trackTouchAction({ store, outbox: touchOutbox, event: stopTouch(job, queue, jobId, now), act: async () => { await removeFrom(redis, queue, job); return { ok: true }; }, succeeded: () => !(job.attemptsMade > 0) && isWorkload(job) });
	} catch (error) {
		if (question.question === "ended") return { ok: true, held: false, jobId, state: current, attemptsMade: attemptsOf(job), question: "ended", left: error?.message ?? String(error) };
		return { raced: true, state: await wentElsewhere(redis, queue, jobId) ? "on another machine's queue" : await stateOf(job), error, ...(localSignalChanged && { localSignalChanged }) };
	}
	lifecycleRemovalLines(feed, job);
	const [approval, asked] = await Promise.all([endTakenApproval(redis, job, jobId, { now, timeoutMs, interventionOrigin }), endQuestion ? endCarriedQuestion(redis, job, jobId, { now, timeoutMs, interventionOrigin, removed: question }) : {}, dropDeferRecord(redis, jobId, timeoutMs), dropAttemptOf(redis, queue, jobId, timeoutMs, job), overruleRecovered(redis, job, { now, interventionOrigin })]);
	return { ok: true, held: false, jobId, state: current, attemptsMade: attemptsOf(job), ...approval, ...asked, ...(removal.touchWarning ? { touchWarning: removal.touchWarning } : {}) };
}

/**
 * BullMQ removes no run of a schedule that stands. On the queue of a machine that is gone nobody takes that schedule away, and the
 * machine could never be retired while the run waits (issue #1361), so there the schedule ends with it.
 */
async function removeFrom(redis, queue, job) {
	const freeWindows = await windowsLeft(redis, queue, job);
	const got = await takeOut(redis, queue, job);
	await freeWindows();
	return got;
}
/** Whether a move took the job off this queue since it was read (issue #1715): its id is refused there for a minute, and a cancel asked again finds it. */
const wentElsewhere = async (redis, queue, jobId) => typeof redis?.hget === "function" && typeof await Promise.resolve().then(() => redis.hget(jobKeyOf(queue, jobId), JOB_WENT_TO)).catch(() => null) === "string";
async function takeOut(redis, queue, job) {
	try { return await job.remove(); } catch (error) {
		const host = /^pi-jobs@(.+)$/.exec(queue?.name ?? "")?.[1];
		if (!host || !job.repeatJobKey || error?.valkeyMayStillRun === true || Number(await redis.exists(hostKey(host))) !== 0) throw error;
		await queue.removeJobScheduler(job.repeatJobKey);
		// Its next run went with the schedule; one in line did not.
		return job.remove();
	}
}

/** The attempts `job` made, for the caller's sentence (`ranBefore`): 0 where BullMQ's count is no positive whole number. */
const attemptsOf = (job) => (Number.isInteger(job?.attemptsMade) && job.attemptsMade > 0 ? job.attemptsMade : 0);

/**
 * The question whose answer the waiting job `jobId` with `data` carries (issue #1436), read off the store and nothing written:
 * `{ ok, record, generation, open }`, `record` null for a job that carries none, else the store's refusal or error. Three
 * jobs carry one: the new run an answered question started and the console's answer to a question asked without a saved
 * conversation, which both name it; a comment that a worker bound as the answer, found by its job's id; and the console's
 * reply to a saved conversation, which names it under `console.question`. One an earlier release queued names none there: it
 * goes on in the item's conversation, so it answers what was asked last in that one before it was queued, by the record's
 * `sessionKey`. Never by the flow: the reply's is the comment trigger's, and any flow may have asked. `open` says the job
 * answers the question before a worker takes it, as a console's answer does: a comment is one only once it is bound.
 */
export async function carriedQuestion(store, data, jobId, { queuedAt = null } = {}) {
	if (data === null || typeof data !== "object" || data.approvalRequestId !== undefined) return { ok: true, record: null };
	const named = data.questionContinuation ?? data.questionAnswer;
	if (named !== undefined && named !== null) {
		const got = await store.read(named.id);
		if (got.newer) return { refused: "question-newer" };
		return got.ok ? { ok: true, record: got.record, generation: named.generation, open: data.questionContinuation === undefined } : got;
	}
	if (data.parkedReply === true && consoleAnswerBy(data.console) !== null) {
		const asked = consoleQuestionOf(data.console);
		if (asked !== null && !asked.invalid) {
			const got = await store.read(asked.id);
			if (got.newer) return { refused: "question-newer" };
			return got.ok ? { ok: true, record: got.record, generation: asked.generation, open: true } : got;
		}
		const session = sessionKeyFor(data);
		const got = await store.openOnItem(data);
		if (!got.ok) return got;
		const record = session === null ? null : got.records.find((r) => r.mode === "resume" && r.sessionKey === session && !(Number.isSafeInteger(queuedAt) && r.askedAt > queuedAt)) ?? null;
		// One of the item's records could not be read, and it may be the one.
		if (record === null && session !== null && got.unreadable > 0) return { refused: "question-newer" };
		return { ok: true, record, generation: record?.generation ?? null, open: true };
	}
	if (data.trigger?.matched?.type !== "comment") return { ok: true, record: null };
	const got = await store.answeredBy(jobId);
	return got.ok ? { ok: true, record: got.record, generation: got.record?.generation ?? null, open: false } : got;
}

/**
 * What cancelling the job does to the question it carries (issue #1436), as its preview says it: `"ends"` for one whose answer
 * a worker took, `"endsOpen"` for one still open, null where it ends none.
 */
export function carriedQuestionEnds({ record, generation, open }, jobId) {
	if (!record || !askStands(record, generation)) return null;
	if (record.state === "open") return open ? "endsOpen" : null;
	if (record.state !== "answered" && record.state !== "claimed") return null;
	return record.answer?.continuation === jobId || (record.state === "answered" && record.answer?.decisionId === jobId) ? "ends" : null;
}

/**
 * A person cancelled the waiting run a project's council had settled (issue #1241), and so overruled it: that request counts as missed. An
 * agent's cancel says nothing of what a person thinks. Never throws, and changes nothing of the cancel.
 */
const overruleCouncil = async (redis, actor, { now, interventionOrigin }) => {
	if (actor?.kind === "council" && interventionOrigin !== "agent") await councilOverruleOn({ redis, now })({ council: actor.id, ended: "cancelled" });
};

/**
 * The same of the job that goes on with such a run after its host was lost: it carries a request that the first job has claimed, so the run says whose it is
 * (`ofRun`, which knows the runs a council let go on and no other).
 */
const overruleRecovered = async (redis, job, { now, interventionOrigin }) => {
	const of = job?.data?.recoveryOf;
	if (typeof of === "string" && interventionOrigin !== "agent" && typeof redis?.get === "function" && typeof redis.eval === "function") await councilOverruleOn({ redis, now })({ runId: of, ended: "cancelled" });
};

/**
 * End the question whose answer a cancelled job carries (issue #1436): until a run takes it, the sweep queues an answered
 * question's new run again, so a cancel that left it answered did not hold and the run came back and spent. Asked twice.
 * Before the removal it ends an answered question, and an open one a console's answer waits to answer, in the record's own
 * compare-and-set: a worker's claim comes first or is refused, and a removal that then fails, or is never answered, leaves a
 * job that refuses itself. Once the job is gone (`removed`, the first one's answer) it ends what could not end before: a
 * question that job had claimed (a later gate put it back in line), and a saved conversation's, whose pickup only reads its record.
 * An agent's cancel leaves an open question to the person it asks, since no agent takes a question back.
 *
 * `{}` for a job that carries none, or that changes none; `{ question: "ended" }`; `{ question: "unread" }` where the store
 * says it cannot be changed here (a newer release's) or, after the removal, gave no answer; before it, no answer is
 * `{ unanswered: <its words> }`, and the caller removes nothing, and `{ claimed: true }` one this job's run has claimed.
 */
async function endCarriedQuestion(redis, job, jobId, { now, timeoutMs, interventionOrigin, removed = null }) {
	if (removed?.question === "ended" || typeof redis?.eval !== "function" || typeof redis.get !== "function") return removed ?? {};
	let timer;
	const late = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs, { error: `no answer within ${timeoutMs} ms` }); });
	const end = (async () => {
		const store = makeQuestionStore({ redis, now });
		const got = await carriedQuestion(store, job?.data ?? null, jobId, { queuedAt: job?.timestamp ?? null });
		if (!got.ok || !got.record) return got;
		const open = got.open && interventionOrigin !== "agent" && (removed !== null || got.record.mode !== "resume");
		const ended = await store.cancel({ id: got.record.id, jobId, generation: got.generation, open, removed: removed !== null, by: interventionOrigin === "agent" ? "agent" : "" });
		if (ended.ok && ended.record) await overruleCouncil(redis, got.record.answer?.actor, { now, interventionOrigin });
		return ended;
	})().catch((error) => ({ error: error?.message ?? String(error) }));
	let done;
	try { done = await Promise.race([end, late]); } finally { clearTimeout(timer); }
	if (done.ok) return done.record ? { question: "ended" } : {};
	if (done.error !== undefined) return removed === null ? { unanswered: done.error } : { question: "unread" };
	if (done.refused === "question-claimed") return { claimed: true };
	return ["question-newer", "state-invalid"].includes(done.refused) ? { question: "unread" } : {};
}

/** Why a cancel changed nothing of a job whose question's store gave no answer: the outcome first, the failure's words last. */
const questionUnreadRefusal = (jobId, words) => `job ${jobId} was not removed: whether the question it answers ended could not be read; cancel it again (${words})`;

/**
 * End the approval request a removed job had taken (issue #1357). A pickup decides and claims a request before the gates that
 * may put its job back in line (a subscription limit, a private endpoint's slot, a secret bundle, a lock's keeper), and from
 * there that job alone can finish it: removed without this, the request stays claimed, and its item takes no answer and no
 * run again. One still pending is left as it is, since a person is then asked again. `{}` for a job that took none, else
 * `{ approval: "ended" }`, or `{ approval: "unread" }` where the store did not answer and the request may still stand.
 */
async function endTakenApproval(redis, job, jobId, { now, timeoutMs, interventionOrigin }) {
	const requestId = job?.data?.approvalRequestId;
	if (typeof requestId !== "string" || typeof redis?.eval !== "function" || typeof redis.get !== "function") return {};
	let timer;
	const late = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs, { approval: "unread" }); });
	const end = (async () => {
		const store = makeApprovalStore({ redis, now });
		const got = await store.read(requestId);
		if (!got.ok) return { approval: "unread" };
		if (!approvalTakenBy(got.request, jobId)) return {};
		if (!(await store.cancel({ requestId, jobId })).ok) return { approval: "unread" };
		await overruleCouncil(redis, got.request.decision?.actor, { now, interventionOrigin });
		return { approval: "ended" };
	})().catch(() => ({ approval: "unread" }));
	try { return await Promise.race([end, late]); } finally { clearTimeout(timer); }
}

/** `removeQueuedJob`'s guard asked: null to go on (no guard, or a null answer), else `{ refused }`, or `{ refused: null, error }` for a throw. */
async function guarded(guard, job) {
	if (typeof guard !== "function") return null;
	try {
		const answer = await guard(job);
		return answer === null || answer === undefined ? null : { refused: answer };
	} catch (error) {
		return { refused: null, error };
	}
}

/** A job's state, "unknown" where it cannot be read, as the CLI has always read it. */
function stateOf(job) {
	return Promise.resolve()
		.then(() => job.getState())
		.catch(() => "unknown");
}

/**
 * Delete a removed job's model attempt key (issue #812), under the id the processor wrote it with: the job's queue's name
 * and its id. A queue handle without a name (BullMQ's always has one) names no key, so nothing is sent.
 */
async function dropAttemptOf(redis, queue, jobId, timeoutMs, job) {
	// Issue #1605: and the note of its logins, which names no queue.
	await dropLoginPin(redis, jobId, timeoutMs);
	if (typeof queue?.name !== "string" || queue.name === "") return;
	await dropModelAttempt(redis, modelAttemptIdOf(queue.name, jobId), timeoutMs);
	const stored = storedSelectionIdentityOf(job, { queueName: queue.name });
	if (stored !== null) await dropModelSelection(redis, stored, timeoutMs);
}

/**
 * Delete a removed job's defer record, bounded and best-effort (model-attempts.mjs `dropKey`, the one such delete): the
 * record's own TTL is the backstop for a delete that fails, and a record whose job is gone is never read.
 */
function dropDeferRecord(redis, jobId, timeoutMs) {
	return dropKey(redis, deferKey(jobId), timeoutMs);
}
