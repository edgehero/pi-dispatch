import { cleanTouch, touchScopeOf } from "./touch-state.mjs";
/** Host orchestration of durable approvals. No queue field can manufacture a system expiry decision: it must match
 * the private store and the one deterministic expiry job. All refusals happen before the caller's spend gates. */
import { approvalActor, approvalAudit, approvalReply, approvalRequestId, validateApprovalConfig } from "./approval-policy.mjs";
import { SENT_BACK_BY, approvalCarried, approvalChangeDeliveryId, approvalChangeJobId, approvalCouncilDeliveryId, approvalCouncilJobId } from "./approval-state.mjs";
import { RECOVERY_FIELDS, withJobDataVersion } from "./job-data-version.mjs";

export const APPROVAL_EXPIRED_COMMENT = "The approval request expired and was declined. The run will continue with that decision.";
export const APPROVAL_REVOKED_COMMENT = "The approval request was withdrawn because its trigger policy changed. No continuation was started.";
export const approvalExpiryJobId = (requestId) => `approval-expiry-${requestId}`;
const failed = (out) => out?.error ? { error: out.error } : { refused: typeof out?.refused === "string" && out.refused.startsWith("approval-") ? out.refused : "approval-state-conflict" };

/**
 * The live-file policy check as the runtime asks it: `(job, request?)` answers the check's `{ ok, digest }`, a refusal,
 * or, against a parked `request`, `approval-policy-changed` where the digest it was parked under or its action is gone.
 * `{ newer: true }` (issue #761) passes through untouched: the triggers file was written by a newer pi-dispatch, so this
 * build cannot judge the declaration either way. It is neither a refusal nor a changed policy, so no request is
 * cancelled, declined, decided or claimed on it; the processor defers the job (`newer-release`) and the sweep skips it.
 */
export function approvalPolicyOf(checkPolicy) {
	return async (job, request = null) => {
		let out;
		try { out = await checkPolicy(job); } catch { return { refused: "approval-policy-unavailable" }; }
		if (out?.newer === true) return { newer: true };
		if (!out?.ok) return failed(out);
		if (request && (out.digest !== request.configDigest || !job?.gates?.includes(request.action))) return { refused: "approval-policy-changed" };
		return out;
	};
}

/**
 * What the pickup does with a job the approval check reads, READ ONLY (issue #1141): the reads of `before` (the store's
 * `find`, and `policy`, `approvalPolicyOf`'s check of the live file) and the answer they lead to, with no write and no
 * clock. `makeApprovalRuntime().before` performs it; the trigger edit preview (`pickup-file-gates.mjs`) asks it with a
 * store that holds only `find` and `read`, so a write there is a TypeError and never a change. `host` is the host that
 * takes the job; null where that host is the request's own, as the queue routes a reply (`enqueueForgeJob`). One of:
 *
 *   - the policy check's own answer for a job with no request (`{ ok, digest }`, a refusal or `{ newer: true }`), or
 *     `{ ok: true }` for one that declares no gate;
 *   - `{ cancel: request, refused: "approval-policy-changed" }`: a parked request whose policy the live file changed,
 *     which is cancelled and refused;
 *   - `{ expiry: request }`: the request's own expiry job, which claims the system's decline;
 *   - `{ council: request }`: the job of a decision the project's council made (issue #1241), which claims it and goes on;
 *   - `{ carried: request }`: the job of a proposed change the worker carried on (issue #1571): it stands on the branch, or it goes back to pi;
 *   - `{ expired: request }`: a reply to a request the deadline already declined, refused `approval-expired`;
 *   - `{ decide: request, reply, actor }`: a reply that decides the request by compare-and-set, then claims it;
 *   - `{ refused }`, `{ newer: true }` or `{ error }`, as `before` answers them.
 */
export async function decideApprovalPickup(job, { store, policy, host = null, requireSessionDigest = false, validateConfig = validateApprovalConfig } = {}) {
	let configInvalid = false;
	if (job.gates !== undefined || job.gateTimeout !== undefined || job.gateBudgetRaiseUsd !== undefined) {
		try { validateConfig(job); } catch { configInvalid = true; }
	}
	const found = await store.find(job);
	if (!found.ok) return failed(found);
	const request = found.request;
	if (!request) {
		if (job.approvalRequestId) return { refused: "approval-request-stale" };
		if (configInvalid) return { refused: "approval-config-invalid" };
		return job.gates !== undefined ? policy(job) : { ok: true };
	}
	if (host !== null && request.host !== host) return { refused: "approval-host-mismatch" };
	if (requireSessionDigest && !/^[a-f0-9]{64}$/.test(request.sessionDigest ?? "")) return { refused: "approval-session-unavailable" };
	if (job.approvalRequestId && job.approvalRequestId !== request.requestId) return { refused: "approval-request-stale" };
	if (typeof job.id !== "string" || !job.id) return { refused: "approval-job-id-missing" };
	if (job.approvalRequestId !== request.requestId) return { refused: job.trigger?.comment ? "approval-request-unbound" : "approval-pending" };
	// The reply and the initiating trigger are independent declarations. Keeping the comment rule must
	// not preserve an approval whose original label/PR rule was revoked, including requests without a deadline.
	const initiating = await policy(request.resumeJob, request);
	const checked = initiating.ok ? await policy(job, request) : initiating;
	// Issue #1241: the run a council let go on has nobody who would ask again, so a file that cannot be read now is the queue's to retry.
	if (checked.refused === "approval-policy-unavailable" && request.decision?.actor?.kind === "council" && request.decision.decisionId === job.id) return { error: "approval-policy-unavailable" };
	if (!checked.ok) return checked.refused === "approval-policy-changed" ? { cancel: request, refused: "approval-policy-changed" } : checked;
	if (configInvalid) return { refused: "approval-config-invalid" };
	const expiryJob = job.id === approvalExpiryJobId(request.requestId) && job.approvalRequestId === request.requestId && job.trigger?.deliveryId === `expiry-${request.requestId}`;
	if (expiryJob) {
		if (request.decision?.actor?.kind !== "system" || request.decision?.actor?.id !== "expiry" || request.decision?.decision !== "declined") return { refused: "approval-expiry-invalid" };
		return { expiry: request };
	}
	// Issue #1241: the job that carries out a council's decision. Its name is no authority: the decision in the private store is, with that
	// very job's id as its own, and only the store's one step writes one by a council.
	const councilJob = job.id === approvalCouncilJobId(request) && job.trigger?.deliveryId === approvalCouncilDeliveryId(request.requestId);
	if (councilJob) {
		if (request.decision?.actor?.kind !== "council" || request.decision.decisionId !== job.id || !["approved", "declined"].includes(request.decision.decision)) return { refused: "approval-state-conflict" };
		return { council: request };
	}
	// Issue #1571: the job of a proposed change the worker carried on, held to the private store the same way.
	if (job.id === approvalChangeJobId(request) && job.trigger?.deliveryId === approvalChangeDeliveryId(request.requestId)) return approvalCarried(request) ? { carried: request } : { refused: "approval-state-conflict" };
	if (approvalCarried(request)) return { refused: "approval-pending" };
	if (request.decision?.actor?.kind === "system") return { expired: request };
	if (!job.trigger?.comment || typeof job.trigger.comment.body !== "string") return { refused: "approval-pending" };
	if (job.approvalRequestId !== request.requestId) return { refused: "approval-request-unbound" };
	// Issue #1736: what an agent's session said for a person answers a question, and never decides an approval, whatever its words are.
	if (job.console?.for !== undefined) return { refused: "approval-request-unbound" };
	const actor = approvalActor(job);
	if (!actor) return { refused: "approval-author-missing" };
	const reply = approvalReply(job.trigger.comment.body, { phrase: job.trigger?.matched?.phrase, choices: request.request?.choices ?? null });
	// Issue #1571: a proposed change is approved in the console, under its lines. A reply may ask for something else, or decline.
	if (request.change !== undefined && reply.decision === "approved") return { refused: "approval-change-console" };
	return { decide: request, reply, actor };
}

/** The job id a person's end of a request is kept under (issue #1357): the person as a digest, never a job that ran. */
export const APPROVAL_END_PREFIX = "console-end-";

/**
 * Whether a person may END `request` (issue #1357), as the store holds it: `{ ok: true }`, or `{ refused }`. Only a request
 * nothing can decide any more: its trigger's policy changed since it asked, its gates are gone or another trigger took its place (`policy` is
 * `approvalPolicyOf`'s check of the live file, the sweep's and the pickup's own). Such a request with no deadline is never
 * swept, and while it stands every run on its item is refused `approval-pending`. One that still follows its trigger is
 * approved or declined, never ended; one a job took is being carried out, unless that job is gone (`taken`, the store's own
 * read of it: a cancel removed it and Valkey did not answer the rest), since it alone could finish the request: that is
 * `{ ok: true, lost: <the job> }`, whatever its trigger says. `{ newer: true }` and
 * `approval-policy-unavailable` pass through: what nobody could judge is not changed.
 *
 * `runGone` (issue #1309): the caller read that the run that asked has left the run history. No console can approve or decline it
 * then, since an answer goes on from that run's record, while it still holds its item; so a person may end it too,
 * `{ ok: true, runGone: true }`. Ending grants nothing and starts nothing.
 */
export async function judgeApprovalEnd(request, { policy, taken = null, runGone = false }) {
	if (!request) return { refused: "approval-request-missing" };
	if (request.state === "finished") return { refused: "approval-already-ended" };
	// What a project's council decided and no run took is a person's to end at any time (issue #1241): they overrule it, whatever its trigger says
	// and whether its job waits, which then finds the request ended and starts nothing.
	if (request.state === "decided" && request.decision?.actor?.kind === "council") return { ok: true };
	const held = taken === null ? null : await taken(request);
	if (held !== null && !held.ok) return failed(held);
	if (held?.gone === true) return { ok: true, lost: held.taker };
	if (request.state === "claimed") return { refused: "approval-state-conflict" };
	const live = await policy(request.resumeJob, request);
	if (live.newer === true) return { newer: true };
	if (live.ok) return runGone ? { ok: true, runGone: true } : { refused: "approval-policy-current" };
	return live.refused === "approval-policy-changed" ? { ok: true } : live;
}

/**
 * End the request `requestId` for a person (issue #1357): judged again, then the store's own `cancel`, one compare-and-set
 * that frees the item. Nothing is approved and nothing is queued. `person` is a digest of who, kept as the record's job id,
 * so the same person's second press answers as the first. A forge reply, the sweep or another person that came first leaves
 * `approval-already-ended`; a reply queued before it finds its request gone and starts nothing. A request whose decision's job is
 * gone is released instead (`release`, judged in the store's one step: never one whose job is on a queue). The wait's end is recorded as
 * the sweep records it; where that failed the end stands and says `touchWarning`.
 */
export async function endChangedApproval({ requestId, person, runGone = false } = {}, { store, policy, touchStore = null, now = () => Date.now() } = {}) {
	if (!/^[a-f0-9]{64}$/.test(person ?? "")) return { refused: "approval-author-missing" };
	const jobId = `${APPROVAL_END_PREFIX}${person}`;
	const read = await store.read(requestId);
	if (!read.ok) return failed(read);
	if (read.request?.state === "finished" && read.request.jobId === jobId) return { ok: true, request: read.request };
	const judged = await judgeApprovalEnd(read.request, { policy, taken: store.taken, runGone });
	if (!judged.ok) return judged;
	// Its wait ended when its decision was taken, so nothing more is recorded of it.
	if (judged.lost !== undefined) {
		const released = await store.release({ requestId, taker: judged.lost, jobId });
		return released.ok ? { ok: true, request: released.request } : released.refused === "request-stale" ? { refused: "approval-already-ended" } : failed(released);
	}
	const at = now();
	const event = cleanTouch({ type: "wait-end", reason: "approval-policy-changed", runId: read.request.runId, at, parkedAt: read.request.createdAt, scopeId: touchScopeOf(read.request.resumeJob, read.request.host), nonce: requestId });
	// The intent first, as `terminalMove` does: a later fault leaves a fact to repair, never a second end.
	if (touchStore && event) await touchStore.begin(event);
	const ended = await store.cancel({ requestId, jobId });
	if (!ended.ok) {
		if (touchStore && event) await touchStore.abort(event);
		return ended.refused === "request-stale" ? { refused: "approval-already-ended" } : failed(ended);
	}
	const sent = touchStore && event ? await touchStore.write(event) : { ok: true };
	return { ok: true, request: ended.request, ...(sent.ok ? {} : { touchWarning: "touch-tracking-incomplete" }) };
}

/**
 * The job data that carries out a council's decision on `request` (issue #1241): the parked run's own job and nothing of the council's, so it
 * is that trigger's run on that item with its gates, limits and secrets, and what approving grants is the gate's at its pickup. The
 * comment is the command the gate reads, as a deadline's decline is; who decided is in the private store alone, and `byCouncil` says only
 * that no person did, which takes the job every exemption an answer has and keeps an earlier release from running it. What a person
 * did to start the run that asked stays with that run: their reply, its receipt, their console's name and the date they gave it.
 */
export const councilApprovalFields = (request) => {
	const job = { ...request.resumeJob };
	for (const field of ["replyReceivedAt", "parkedReply", "console", "deferredStart", "deferredStartWake"]) delete job[field];
	return withJobDataVersion({
		...job, approvalRequestId: request.requestId, byCouncil: true,
		trigger: { ...job.trigger, deliveryId: approvalCouncilDeliveryId(request.requestId), comment: { body: request.decision.decision === "approved" ? "/approve" : "/decline" } },
	});
};

/**
 * The job data that goes on after a proposed change (issue #1571), made as a council's is: the parked run's own job and what the store
 * holds. `byChange` says which it is, `approved` where the change a person approved stands on the branch, or `sent-back` where the
 * patch goes back to the run and no person did anything. It keeps an earlier release from running it, and decides nothing.
 */
export const changeApprovalFields = (request) => {
	const { byCouncil: _council, ...fields } = councilApprovalFields(request);
	return withJobDataVersion({ ...fields, byChange: request.decision.actor.kind === SENT_BACK_BY.kind ? "sent-back" : "approved", trigger: { ...fields.trigger, deliveryId: approvalChangeDeliveryId(request.requestId) } });
};

/** checkPolicy(job) returns {ok:true,digest}; enqueueExpiry(request) must use approvalExpiryJobId(request.requestId), enqueueCouncil(request) approvalCouncilJobId(request).
 * The comment hook receives (request, fixedText); it owns forge delivery/idempotence, never a model summary. */
export function makeApprovalRuntime({ store, checkPolicy, validateConfig = validateApprovalConfig, now = () => Date.now(), host, hostQueue = null, requireSessionDigest = false, enqueueExpiry, enqueueCouncil = async () => { throw new Error("no queue for a council's decision"); }, carryChange = async () => { throw new Error("no runtime for a proposed change"); }, comment = async () => {}, touchStore = null, touchOutbox = null } = {}) {
	if (!store || typeof checkPolicy !== "function" || typeof host !== "string" || !host) throw new TypeError("approval runtime needs store, checkPolicy and host");
	const policy = approvalPolicyOf(checkPolicy);
	const waitWriter = touchOutbox ?? (touchStore ? { begin: typeof touchStore.begin === "function" ? (event) => touchStore.begin(event) : async (event) => ({ event }), applied: (intent) => touchStore.write(intent.event), abort: (intent) => touchStore.abort?.(intent.event) } : null);
	const waitEvent = (request, reason, at = now()) => {
		if (reason === "approval-expired") {
			if (request.decision?.actor?.kind !== "system" || request.decision.actor.id !== "expiry") return null;
			at = Number.isSafeInteger(request.expiresAt) ? Math.min(request.expiresAt, request.decision.at) : request.decision.at;
		} else if (Number.isSafeInteger(request.decision?.at)) {
			at = request.decision.actor?.kind === "system" && request.decision.actor.id === "expiry" && Number.isSafeInteger(request.expiresAt) ? Math.min(request.expiresAt, request.decision.at) : request.decision.at;
		}
		return cleanTouch({ type: "wait-end", reason, runId: request.runId, at, parkedAt: request.createdAt, scopeId: touchScopeOf(request.resumeJob, host), nonce: request.requestId });
	};
	const beginWait = async (event) => {
		if (!waitWriter || !event) return null;
		try { return await waitWriter.begin(event); } catch { return { event, error: "touch-index-unavailable" }; }
	};
	const publishWait = async (request, reason, intent = null, at = now()) => {
		const event = waitEvent(request, reason, at);
		if (!waitWriter || !event) return null;
		try {
			intent ??= await beginWait(event);
			const sent = await waitWriter.applied({ ...intent, event });
			return sent?.ok ? null : "touch-tracking-incomplete";
		} catch { return "touch-tracking-incomplete"; }
	};
	const terminalMove = async (request, reason, move) => {
		const at = now();
		// Persist intent before the approval transition. A later publication fault repairs only this fact,
		// never repeats the cancellation, decline or paid continuation that already happened.
		const intent = await beginWait(cleanTouch({ type: "wait-end", reason, runId: request.runId, at, parkedAt: request.createdAt, scopeId: touchScopeOf(request.resumeJob, host), nonce: request.requestId }));
		const result = await move();
		if (!result.ok) { try { if (intent) await waitWriter.abort(intent); } catch {} return result; }
		const touchWarning = await publishWait(result.request, reason, intent, at);
		return touchWarning ? { ...result, touchWarning } : result;
	};
	return {
		finish: ({ requestId, jobId } = {}) => store.finish({ requestId, jobId }),
		async modelSelectionContext(job) {
			if (!job?.approvalRequestId) return null;
			const found = await store.find(job);
			if (found.newer === true) return { newer: true };
			if (!found.ok || !found.request || found.request.requestId !== job.approvalRequestId || found.request.host !== host) return { refused: "model-selection-continuation-unavailable" };
			return { sessionKey: found.request.sessionKey, sourceRunId: found.request.runId, required: true };
		},
		async before(job) {
			// The reads and the answer are `decideApprovalPickup`'s (issue #1141), shared with the trigger edit preview; the
			// writes they lead to (a cancel, the wait's end, a decision and its touch, the claim) are made here, and only here.
			const decided = await decideApprovalPickup(job, { store, policy, host, requireSessionDigest, validateConfig });
			let request;
			if (decided.cancel) {
				const cancelled = await terminalMove(decided.cancel, "approval-policy-changed", () => store.cancel({ requestId: decided.cancel.requestId, jobId: job.id }));
				return cancelled.ok ? { refused: "approval-policy-changed", request: cancelled.request, audit: approvalAudit(cancelled.request), ...(cancelled.touchWarning ? { touchWarning: cancelled.touchWarning } : {}) } : failed(cancelled);
			}
			if (decided.expired) { const touchWarning = await publishWait(decided.expired, "approval-expired"); return { refused: "approval-expired", ...(touchWarning ? { touchWarning } : {}) }; }
			if (decided.expiry) {
				request = decided.expiry;
				await publishWait(request, "approval-expired");
			} else if (decided.council) {
				// No person did anything, so no touch is written: the wait ends when the council decided.
				request = decided.council;
				await publishWait(request, "council-settled");
			} else if (decided.carried) {
				request = decided.carried;
				// A person's approval is their touch on the run that asked, at the moment they gave it. A change sent back never waited on one.
				if (request.decision.actor.kind !== SENT_BACK_BY.kind) {
					const writer = touchOutbox ?? (touchStore?.begin ? { begin: (event) => touchStore.begin(event), applied: (intent) => touchStore.write(intent.event) } : null);
					const event = cleanTouch({ runId: request.runId, cause: "approval-decision", at: request.decision.at, parkedAt: request.createdAt, scopeId: touchScopeOf(request.resumeJob, host), nonce: request.decision.decisionId });
					if (writer && event) { try { await writer.applied({ ...(await writer.begin(event)), event }); } catch { /* a statistic, never the run */ } }
				}
			} else if (decided.decide) {
				request = decided.decide;
				const touch = { runId: request.runId, cause: "approval-decision", at: now(), parkedAt: request.createdAt, scopeId: touchScopeOf(request.resumeJob, host), nonce: job.id };
				const writer = touchOutbox ?? (touchStore?.begin ? { begin: (event) => touchStore.begin(event), applied: (intent) => touchStore.write(intent.event), abort: (intent) => touchStore.abort(intent.event) } : null);
				const intent = writer ? await writer.begin(touch) : null;
				const decidedNow = await store.decide({ requestId: request.requestId, decisionId: job.id, ...decided.reply, actor: decided.actor });
				if (!decidedNow.ok) { if (intent) await writer.abort(intent); return failed(decidedNow); }
				request = decidedNow.request;
				// A human racing the exact deadline may cause the store to persist an expiry decline. Only its own
				// synthetic job may consume it; otherwise both the human job and the sweep could start containers.
				if (request.decision.actor.kind === "system") { if (intent) await writer.abort(intent); const touchWarning = await publishWait(request, "approval-expired"); return { refused: "approval-expired", ...(touchWarning ? { touchWarning } : {}) }; }
				const event = cleanTouch({ ...touch, at: request.decision.at, nonce: request.decision.decisionId });
				if (intent) await writer.applied({ ...intent, event });
				else if (touchStore) await touchStore.write(event);
			} else return decided;
			const claimed = await store.claim({ requestId: request.requestId, jobId: job.id });
			if (!claimed.ok) return failed(claimed);
			request = claimed.request;
			return {
				ok: true,
				decision: { requestId: request.requestId, action: request.action, toolCallId: request.toolCallId, decision: request.decision.decision, text: request.decision.text },
				request,
				audit: approvalAudit(request),
				...(request.action === "budget-raise" && request.decision.decision === "approved" ? { budgetCapUsd: job.gateBudgetRaiseUsd } : {}),
			};
		},
		// Issue #1238: `handed` is what the parked run's approval file held, scrubbed (`{ summary?, request? }`), or null for a
		// runner that wrote none: the request is published without them, exactly as before. Issue #1571: `proposed` is what the worker made of
		// a proposed change on the branch, `{ change }`, with `sentBack` for one that goes straight back to its run.
		async afterPark({ job, session, metadata, rawJob = job, handed = null, proposed = null } = {}) {
			if (!metadata || !job?.gates?.includes(metadata.action) || typeof metadata.toolCallId !== "string" || !session?.key || typeof job.id !== "string") return { refused: "approval-park-invalid" };
			if (requireSessionDigest && !/^[a-f0-9]{64}$/.test(session.digest ?? "")) return { refused: "approval-session-unavailable" };
			const checked = await policy(job);
			if (!checked.ok) return checked;
			const requestId = approvalRequestId(job.id, metadata.toolCallId);
			const prior = await store.read(requestId);
			if (!prior.ok) return failed(prior);
			if (prior.request) {
				if (prior.request.runId !== job.id || prior.request.action !== metadata.action || prior.request.configDigest !== checked.digest || prior.request.sessionKey !== session.key || prior.request.host !== host || prior.request.sessionDigest !== session.digest) return { refused: "approval-request-conflict" };
				return { ...prior, audit: approvalAudit(prior.request) };
			}
			const createdAt = now();
			const resumeJob = { ...rawJob };
			// Issue #1571: nor what the run that asked was itself, the one queued for an answer or the recovery of a lost one. The run that goes on is
			// neither: taken for one it would be refused as an old answer's, or end as a recovery with nothing left to recover. Nor what
			// the pickup derived for itself, a cap and the logins (issue #1605): the run that goes on has a pickup of its own.
			for (const field of ["id", "maxCostMicros", "logins", "planOnly", "approvalDecision", "approvalRequestId", "byCouncil", "byChange", "questionContinuation", ...RECOVERY_FIELDS]) delete resumeJob[field];
			const out = await store.publish({
				requestId, runId: job.id, kind: job.kind, repo: job.repo,
				target: job.target, action: metadata.action, toolCallId: metadata.toolCallId,
				configDigest: checked.digest, sessionKey: session.key, host, ...(hostQueue !== null ? { hostQueue } : {}), createdAt,
				...(session.digest !== undefined ? { sessionDigest: session.digest } : {}),
				...(job.gateTimeout !== undefined ? { expiresAt: createdAt + job.gateTimeout * 86400_000 } : {}),
				resumeJob,
				...(typeof handed?.summary === "string" ? { summary: handed.summary } : {}),
				...(handed?.request ? { request: handed.request } : {}),
				...(proposed !== null ? { change: JSON.stringify(proposed.change) } : {}),
			}, typeof proposed?.sentBack === "string" ? { sentBack: proposed.sentBack } : {});
			return out.ok ? { ...out, audit: approvalAudit(out.request) } : failed(out);
		},
		async sweep(limit = 100) {
			// Issue #1309: and what a worker of an earlier release left in the list of open requests. A hint for readers, so a
			// tidying that failed is no failure of the sweep: the next one does it.
			await store.tidyOpen();
			const due = await store.due(limit, host);
			if (!due.ok) return failed(due);
			let enqueued = 0;
			const failures = [];
			for (const id of due.requestIds) {
				const read = await store.read(id);
				if (!read.ok) { failures.push({ requestId: id, ...failed(read) }); continue; }
				if (!read.request || read.request.host !== host) continue;
				const checked = await policy(read.request.resumeJob, read.request);
				// A newer triggers file (issue #761): neither expired nor revoked here. Left due, so the next sweep asks again,
				// and the build that reads the file decides it.
				if (checked.newer) continue;
				if (!checked.ok) {
					if (checked.refused === "approval-policy-changed") {
						const cancelled = await terminalMove(read.request, "approval-policy-changed", () => store.cancel({ requestId: id, jobId: approvalExpiryJobId(id) }));
						if (!cancelled.ok) failures.push({ requestId: id, ...failed(cancelled) });
						else {
							try { await comment(cancelled.request, APPROVAL_REVOKED_COMMENT); } catch { failures.push({ requestId: id, error: "approval-expiry-comment-failed" }); }
						}
					} else failures.push({ requestId: id, ...checked });
					continue;
				}
				// Issue #1241: a council's decision whose job never came in, or was lost before it claimed it: queued again under its own id, which
				// the queue keeps once. Nothing is judged again and nobody is told again.
				if (read.request.state === "decided" && read.request.decision?.actor?.kind === "council") {
					try { await enqueueCouncil(read.request); enqueued++; } catch { failures.push({ requestId: id, error: "approval-council-enqueue-failed" }); }
					continue;
				}
				// Issue #1571: a proposed change that was approved, or goes back to its run: carried on from where it stands, however far it came.
				if (read.request.state === "decided" && approvalCarried(read.request)) {
					try { if ((await carryChange(read.request)) === true) enqueued++; } catch { failures.push({ requestId: id, error: "approval-change-carry-failed" }); }
					continue;
				}
				const expired = await terminalMove(read.request, "approval-expired", () => store.expire(id));
				if (!expired.ok) {
					if (expired.refused !== "already-decided" && expired.refused !== "request-stale") failures.push({ requestId: id, ...failed(expired) });
					continue;
				}
				try {
					if (typeof enqueueExpiry !== "function") { failures.push({ requestId: id, refused: "approval-expiry-queue-unavailable" }); continue; }
					const queued = await enqueueExpiry(expired.request);
					if (queued?.error || queued?.refused || queued?.ok === false) { failures.push({ requestId: id, ...failed(queued) }); continue; }
					enqueued++;
					await comment(expired.request, APPROVAL_EXPIRED_COMMENT);
				} catch { failures.push({ requestId: id, error: "approval-expiry-enqueue-failed" }); }
			}
			return { ok: failures.length === 0, enqueued, failures };
		},
	};
}
