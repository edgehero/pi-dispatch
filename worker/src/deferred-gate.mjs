/**
 * The dated request's gate (issue #1126, REQ-DEFERRED-START, DES-DEFERRED-START): what the processor does with a job that
 * carries `deferredStart`, with an undated label job while a dated hold waits on its item, and with a wake notice.
 *
 * Split out of index.mjs because it is one decision with many exits, each a returned policy outcome or a deferral, and
 * because the processor's wait gate already carries the `run.waitFor` tiers. The processor calls it inside that gate, so
 * every rule the gate's header states holds here too: above the scope acquire (a job held until December does not sit on
 * a folder mutex), determinate refusals first and holds after, and nothing reserved or spent on any path
 * (CONST-BUDGET-BEFORE-TOKENS). Every end RETURNS `outcome: "policy"` (CONST-RETRY-INFRA-ONLY), which also releases the
 * job's 10-minute window (#899), so a label taken off and put back is not swallowed against a job that ended.
 *
 * THE ORDER, for a job that carries a date:
 *   1. an invalid date: refused `deferred-start-invalid`, with a comment that gives the grammar;
 *   2. a date further out than `PI_DEFERRED_START_MAX_MS`: refused `deferred-start-beyond-max`, with a comment;
 *   3. a FIRST pickup before the date (strictly: never a millisecond early): the dated lease, then a hold until the
 *      later of the date and the trigger's own `after` (`deferred-start`). One hold per item, flow, trigger and replica: a newcomer with the same date ends
 *      `deferred-start-duplicate`, one with a new date takes the lease and wakes the old holder;
 *   4. a pickup before the date reads nothing unless the worker marked it woken (`noteWake`) more than a second before
 *      the date: any other goes back to the date (a promoting host's clock is ahead of this one's), unread;
 *   5. a WAKE (the date came, or a wake notice or a newcomer promoted it) or a pickup after a date set in the future: the
 *      lease asked first (held by another live job: `deferred-start-replaced`), then ONE fresh read of the item, and the
 *      item as it is now decides: its labels no longer matching the rule that fired it (`requires`) end
 *      `deferred-start-label-removed`, its date label gone ends `deferred-start-cancelled` (either leaves the moment in
 *      `wait:ended:`, for an undated re-fire picked after it), a moved or still future date holds again through 1 to 3, a
 *      read that fails defers `deferred-start-reread` (60 s backing off to 15 min) and gives up a day after the first
 *      failure, at the date or at an earlier wake (`deferred-start-unreadable`), and an item that is gone ends
 *      `deferred-start-item-gone`. At the date, a live undated job for the same item and flow, in its window or running,
 *      takes it (`deferred-start-joined`). Otherwise the job goes on with the item's fresh title and body.
 * A comment's or the console's date checks no label (a comment is its own request); a cron trigger fired with `--after`
 * reads its trigger again from the file, keeping what its enqueue added, and ends `deferred-start-trigger-gone` when it
 * is no longer there.
 * A date that has already passed at a FIRST pickup of a job enqueued that way runs now: the delivery is fresh.
 */

import { DEFERRED_START_INVALID_COMMENT, DEFERRED_START_UNREADABLE_COMMENT, dateHolds, datedStartOf, deferredStartBeyondMaxComment, deferredStartOf, isDateLabel, labelsMatchRequires, withoutDeferredKeyPart } from "./deferred-start.mjs";
import { semanticItemOfId } from "./forges.mjs";
import { jobIsLive, lostJobsOf } from "./host-lost.mjs";
import { cronJobId } from "./trigger-identity.mjs";
import { MOVES_FOLLOWED, leftBehind, queueJobWentTo, readSemanticWindowOwner, semanticWindowKeyOf } from "./bullmq-internals.mjs";
import { afterHolds, waitBackoffMs } from "./wait-for.mjs";

/** The re-read's first wait after a failed read of a wake, and the ceiling its backoff climbs to. */
export const DEFERRED_REREAD_BASE_MS = 60_000;
export const DEFERRED_REREAD_MAX_MS = 900_000;
/**
 * How long a held job's item may fail to read before the request is refused `deferred-start-unreadable`, from the first
 * failed read: at the date, or at an earlier wake (any label change wakes the hold, and reads the item).
 */
export const DEFERRED_REREAD_GIVE_UP_MS = 24 * 3600 * 1000;

/** Every reason the dated gate ends a job with: each a returned policy outcome, recorded, before anything is spent. */
export const DEFERRED_START_REASONS = Object.freeze(["deferred-start-invalid", "deferred-start-beyond-max", "deferred-start-duplicate", "deferred-start-replaced", "deferred-start-pending", "deferred-start-label-removed", "deferred-start-cancelled", "deferred-start-item-gone", "deferred-start-unreadable", "deferred-start-joined", "deferred-start-trigger-gone"]);

// A job id a comment may name, the duplicate notice's rule: worker-minted, and no markup, mention or link.
const JOB_ID_RE = /^[A-Za-z0-9._:-]{1,200}$/;

/** Within this long before its date a held job holds to the instant without reading its item, even when woken. */
export const DATED_EARLY_MS = 1000;
/** The most an early pickup's return to its date adds for a promoting clock ahead of this one (see the gate). */
export const DATED_SKEW_HOP_MAX_MS = 30_000;

/** How many of a queue's running jobs the joined check reads at a date (`liveUndatedJob`). */
export const DATED_JOINED_ACTIVE_MAX = 500;

/**
 * `jobIsLive` by its id, for whoever holds a job's name and the queue it was on: false for one that is no more, true wherever it is under way.
 * One that was given to another machine's queue left its id behind as a job that is over (issue #1715), and what names it follows a moment
 * later, so the id is asked where it went. Null where it went on faster than it could be followed: that is not known, and never "gone".
 */
export async function jobIsLiveById(queue, jobId, queueNamed) {
	let at = queue;
	for (let moves = 0; moves <= MOVES_FOLLOWED; moves++) {
		const held = await at.getJob(jobId);
		if (held && (await jobIsLive(at, held))) return true;
		const went = await queueJobWentTo(queue, jobId);
		if ((went ?? queue.name) === at.name) return false;
		at = went === null ? queue : queueNamed(went);
	}
	return null;
}

/**
 * The live undated job that carries a dated job's item and flow at its date, or null (start.mjs wires it as
 * `liveWindowOwner`): the plain window's owner when it is still queued or running, else a job of the same queue that
 * RUNS, or waits for its machine to run once more (issue #1422), whose semantic id is `dedupId`. The window lives ten minutes from the undated job's enqueue (and goes on a policy end),
 * so a run that has gone on longer is in no window; the running jobs are read too, as many as one read takes
 * (`DATED_JOINED_ACTIVE_MAX`, far more than a fleet's concurrency). `queue` is a BullMQ queue (`client`, `getJob`,
 * `getJobs`).
 */
export async function liveUndatedJob({ queue, job, dedupId }) {
	const owner = await (await queue.client).get(semanticWindowKeyOf(queue, dedupId));
	if (typeof owner === "string" && owner !== "" && owner !== job?.id) {
		const found = await queue.getJob(owner);
		if (found && (await jobIsLive(queue, found))) return owner;
		// It went to another machine's queue and left its id here (issue #1715): live is what it is there.
		if (leftBehind(found) && (await readSemanticWindowOwner(queue, dedupId, owner)).state === "retained") return owner;
	}
	const running = await queue.getJobs(["active"], 0, DATED_JOINED_ACTIVE_MAX - 1);
	const live = [...(running ?? []), ...(await lostJobsOf(queue))].find((other) => other?.deduplicationId === dedupId && other.id !== job?.id);
	return live ? live.id : null;
}

/** The comment a dated job joined to a live job posts, naming that job: the duplicate notice's wording. */
export function deferredStartJoinedComment(jobId) {
	if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return null;
	return `pi-dispatch did not start a second job for this dated request. When its date came, job \`${jobId}\` for the same flow on this item was already queued or running, so the request was joined to it.`;
}

/**
 * The key one dated hold is kept per: a forge job's semantic dedup id without its dated part (item, flow, fork, replica)
 * and its trigger's index, so two triggers for one flow on one item each hold their own; a cron trigger fired by hand,
 * `cron:<trigger id>`, so a second `--after` (or a dated Fire now) moves the first; else the job's own id, which
 * coalesces nothing.
 */
export function deferredLeaseKey(job) {
	const data = job?.data;
	if (typeof job?.deduplicationId === "string" && job.deduplicationId !== "") {
		const index = data?.trigger?.matched?.index;
		return `${withoutDeferredKeyPart(job.deduplicationId)}#${Number.isInteger(index) ? index : "?"}`;
	}
	if (cronFireOf(data)) return `cron:${data.trigger.id}`;
	return `job:${job?.id}`;
}

/** The item a forge job's dated hold is indexed under (`wait:item:<item>`), or null for a job with no item. */
export function deferredItemOf(job) {
	return typeof job?.deduplicationId === "string" ? semanticItemOfId(job.deduplicationId) : null;
}

/**
 * Whether a job is an undated LABEL job: one a label rule fired (an issue label, a pull or merge request label, an Azure
 * tag) that carries no date. Such a job arriving while a dated hold waits on its item and flow is what a forge re-firing
 * the job rule on a label REMOVAL looks like (Forgejo's `label_updated`, the poller's labels as they are now), so it must
 * not run now: a cancel must never turn into "run now".
 */
export function undatedLabelJob(data) {
	if (data === null || typeof data !== "object" || data.deferredStart !== undefined) return false;
	const matched = data.trigger?.matched;
	return matched?.type === "label" || (matched?.type === "pull_request" && (matched.action === "labeled" || matched.action === "label_updated"));
}

/** Whether a job is a cron trigger fired by hand (a job naming its cron trigger, issue #834's repository runs too), whose date re-reads the trigger. */
const cronFireOf = (data) => cronJobId(data) !== null && data.trigger.id !== "";

/**
 * Whether the item's labels (`names`) still match the rule that fired a label request. `requires`, the rule's selectors
 * the receiver carries, decides. A job queued without it (by a receiver from before it existed) falls back on what it
 * does carry: `matched.label`, the label that opened the rule; and for a label route that names none (a pull request
 * label rule), the floor every such rule has, a positive selector: an item left with nothing but date labels cannot match.
 */
function stillMatches(dated, matched, names) {
	if (dated.requires !== undefined) return labelsMatchRequires(dated.requires, names);
	if (typeof matched?.label === "string") return names.has(matched.label);
	const labelRoute = matched?.type === "label" || (matched?.type === "pull_request" && (matched.action === "labeled" || matched.action === "label_updated"));
	return !labelRoute || [...names].some((name) => !isDateLabel(name));
}

/** The status a failed read carried, when the forge said the item is gone (404, or GitLab's 410). */
const goneStatus = (error) => error?.status === 404 || error?.status === 410;

/**
 * Promote each held dated job `entries` names (`{ jobId, queueName }`), on its own queue, through `deps.promoteHeld`:
 * how many it moved. A hint list: an entry for a job that ended, or one no longer delayed, moves nothing. Never throws.
 */
export async function promoteHeldDated(entries, { deps, waitState = null, except = null } = {}) {
	let promoted = 0;
	if (typeof deps?.promoteHeld !== "function") return promoted;
	for (const entry of entries) {
		if (entry.jobId === except) continue;
		// Marked first, so the pickup this promote causes knows it was woken and reads the item before its date.
		await waitState?.noteWake?.(entry.jobId);
		try {
			if ((await deps.promoteHeld({ queueName: entry.queueName, jobId: entry.jobId })) === "promoted") promoted += 1;
		} catch {
			// A promote that failed leaves that job held to its date, where it reads the item anyway.
		}
	}
	return promoted;
}

/**
 * The wake notice, answered at pickup (issue #1126): promote every held dated job its item's index lists. Writes no run
 * record and posts nothing: a notice is not a request, and the jobs it wakes decide for themselves when they read the
 * item. `item` is the notice's semantic item; `log` the processor's.
 */
export async function answerDeferredStartWake(job, { waitState, deps, item }) {
	// Marked first: a dated job queued before this notice whose first hold lands after it reads the item at once.
	await waitState.noteItemWake(item);
	const holds = await waitState.itemHolds(item);
	const promoted = await promoteHeldDated(holds, { deps, waitState });
	deps?.log?.("deferred_start_wake", { jobId: job.id, held: holds.length, promoted });
	return { held: holds.length, promoted };
}

/**
 * An undated label job while a dated hold waits on its item and flow (issue #1126): the holds it must not run past, as
 * index entries whose holder is still live, or `[]` (none, a Valkey fault, or a holder that cannot be checked: then the
 * job runs as it always did, and the hold still reads the item at its date). The caller wakes them and ends the job
 * `deferred-start-pending`.
 */
export async function pendingDatedHolds(job, { waitState, deps }) {
	const item = deferredItemOf(job);
	if (item === null || typeof job.deduplicationId !== "string") return [];
	const holds = await waitState.itemHolds(item);
	if (holds.length === 0) return [];
	const own = withoutDeferredKeyPart(job.deduplicationId);
	const live = [];
	for (const hold of holds) {
		const cut = hold.key.lastIndexOf("#");
		if ((cut < 0 ? hold.key : hold.key.slice(0, cut)) !== own || hold.jobId === job.id) continue;
		let alive = null;
		try {
			alive = typeof deps?.isJobLive === "function" ? await deps.isJobLive(hold.jobId, hold.queueName) : null;
		} catch {
			alive = null;
		}
		if (alive === true) live.push(hold);
	}
	return live;
}

/**
 * How much earlier than a hold's end an undated label job's enqueue may read and still count as queued before it (the
 * receiver's clock stamps `job.timestamp`, the worker's the end). A few seconds covers hosts whose clocks agree to NTP's
 * usual accuracy; a job label put back within that margin of a cancel also ends pending, and is put back once more.
 */
export const DATED_ENDED_SKEW_MS = 5_000;

/**
 * Whether an undated label job was queued before a dated hold of its item and flow ended because its labels went (issue
 * #1126): a forge re-firing the rule on that removal, picked late because an earlier gate (the canary, a pause window, a
 * host that cannot fit it) deferred it while the wake ended the hold. Such a job ends `deferred-start-pending` too, with
 * no hold left to wake. A job label added again after the cancel is newer, and runs.
 */
export async function queuedBeforeDatedEnd(job, { waitState }) {
	if (deferredItemOf(job) === null || typeof job.deduplicationId !== "string" || !Number.isSafeInteger(job.timestamp)) return false;
	const endedAt = await waitState.endedAt(withoutDeferredKeyPart(job.deduplicationId));
	return endedAt !== null && job.timestamp <= endedAt + DATED_ENDED_SKEW_MS;
}

/**
 * The fields the enqueue of a hand-fired cron trigger adds to its schedule's data (`enqueueTriggerRunReporting` in
 * queue.mjs, and `withModelSelectionGeneration`), which the authored schedule a date re-reads does not have: the add's
 * nonce, a random pool's selection generation (its durable choice is keyed on it), and the data version.
 */
export const CRON_ENQUEUE_FIELDS = Object.freeze(["enqueueNonce", "modelSelectionGeneration", "dataVersion"]);

/**
 * The gate for a job that carries `deferredStart`. Returns null when the job goes on (its date has come and the item said
 * so, or it never needed holding), or the policy result it ended with; a hold or a re-read defers (`deferTo` throws the
 * DelayedError). `ctx`:
 *   job, token, nowMs, project      the pickup's own;
 *   holdUntil                       the trigger's own `after` instant, or null;
 *   waitState, deps, deferTo, said  the processor's seams (`said.comment` is this attempt's counted adapter);
 *   end(reason, logEvent, fields, sentence)  the wait gate's refusal (records, comments, releases the waitFor lease);
 *   maxMs()                         PI_DEFERRED_START_MAX_MS;
 *   supersedeRecheckMs              the lease re-check cadence;
 *   joinTo(holder, untilMs)         leave this job's request on the live job that carries it on (issue #1309): false when it
 *                                   cannot, since that job is ending without starting, or the write was not answered;
 *   startedNow                      a person's Start now that skips the date (issue #1336): the gate treats the date as
 *                                   come, so the job takes the wake's path at once (the lease, the one fresh read of its
 *                                   item, its labels, the joined check), and every refusal still applies.
 */
export async function deferredStartGate(ctx) {
	const { job, token, nowMs, project, holdUntil, waitState, deps, deferTo, end, maxMs, supersedeRecheckMs, startedNow = false, joinTo = async () => true } = ctx;
	let dated = deferredStartOf(job.data);
	if (dated === null || dated.read !== undefined) return null;
	const key = deferredLeaseKey(job);
	const item = deferredItemOf(job);
	const ending = async (reason, logEvent, fields = {}, sentence = null) => {
		await waitState.releaseDated(job.id, { key, item });
		// A hold its labels ended leaves its moment for an undated re-fire picked after it (`queuedBeforeDatedEnd`).
		if ((reason === "deferred-start-cancelled" || reason === "deferred-start-label-removed") && item !== null && typeof job.deduplicationId === "string") await waitState.noteEnded(withoutDeferredKeyPart(job.deduplicationId), nowMs);
		return await end(reason, logEvent, { source: dated.source, ...fields }, sentence);
	};

	// This job ends because another live one carries its request. Its time goes to that one first; where it cannot, nothing
	// is decided, and the next pickup asks again: the other job is then gone, or has the request.
	const endJoined = async (holder, untilMs, reason, logEvent, fields, sentence = null) => {
		if (!(await joinTo(holder, untilMs))) await deferTo(job, token, nowMs + supersedeRecheckMs, "wait-supersede", { project, holder });
		return await ending(reason, logEvent, fields, sentence);
	};

	// The two determinate refusals, checked on every pass, so a date a re-read found is held to the same rules.
	const judge = async (current) => {
		if (current.invalid) return await ending("deferred-start-invalid", "deferred_start_invalid", {}, DEFERRED_START_INVALID_COMMENT);
		if (current.at - nowMs > maxMs()) return await ending("deferred-start-beyond-max", "deferred_start_beyond_max", { delayMs: current.at - nowMs }, deferredStartBeyondMaxComment(maxMs()));
		return null;
	};
	// Step 3: take the lease and hold until the later of the date and the trigger's own `after`.
	const holdUntilDate = async (atMs, { first = false } = {}) => {
		const untilMs = Math.max(atMs, holdUntil ?? 0);
		const claim = await waitState.claimDated(job.id, { key, atMs, untilMs, isLive: deps?.isJobLive, queueName: job.queueName ?? ctx.queueName });
		if (claim.duplicateOf) return await endJoined(claim.duplicateOf, untilMs, "deferred-start-duplicate", "deferred_start_duplicate", { heldBy: claim.duplicateOf });
		if (claim.retry) {
			deps?.log?.("deferred_start_lease_unverified", { jobId: job.id, heldBy: claim.holder ?? null, delayMs: supersedeRecheckMs });
			await deferTo(job, token, nowMs + supersedeRecheckMs, "wait-supersede", { project, ...(typeof claim.holder === "string" ? { holder: claim.holder } : {}) });
		}
		if (claim.replaced) {
			// The holder of the old date ends when it wakes and finds the lease taken; waking it now ends it now, rather
			// than leaving a row in the console's In line until a date nobody asked for any more.
			await promoteHeldDated([{ jobId: claim.replaced, queueName: claim.queueName }], { deps, waitState });
			deps?.log?.("deferred_start_moved", { jobId: job.id, from: claim.replaced });
		}
		if (claim.tookOverFrom) deps?.log?.("deferred_start_lease_taken_over", { jobId: job.id, from: claim.tookOverFrom });
		await waitState.hold(job.id, { dedupId: key, target: ctx.target, label: ctx.label, untilMs, afterMs: untilMs, source: dated.source, dateLabel: dated.label ?? null, ownQueue: typeof job.queueName === "string" && job.queueName !== ctx.queueName ? job.queueName : null });
		await waitState.indexItem(item, job.id, { queueName: job.queueName ?? ctx.queueName, key, untilMs });
		deps?.log?.("deferred_start_held", { jobId: job.id, until: new Date(untilMs).toISOString(), source: dated.source });
		// A first hold that lands after a wake notice for its item, from its own enqueue on (a polling cycle queues the job
		// and the removal's notice together, and the notice may be answered first, finding nothing to promote): woken now,
		// so its next pickup reads the item and sees the cancel, as it would have with the notice second.
		const wokeAt = first && Number.isSafeInteger(job.timestamp) ? await waitState.itemWokeAt(item) : null;
		const wokenSince = wokeAt !== null && wokeAt + DATED_ENDED_SKEW_MS >= job.timestamp;
		if (wokenSince) {
			await waitState.noteWake(job.id);
			deps?.log?.("deferred_start_woken_since", { jobId: job.id, wokeAt: new Date(wokeAt).toISOString() });
		}
		await deferTo(job, token, wokenSince ? nowMs : untilMs, "deferred-start", { project });
	};

	const refused = await judge(dated);
	if (refused) return refused;
	const held = (await waitState.heldForMs(job.id)) !== null;
	// Still before the date: strict for the date itself (a dated request never starts before it, so a pickup a few
	// milliseconds early defers to the instant), the wait gate's one-second tolerance for the trigger's own `after`.
	// Issue #1336: a person's Start now is the date come, as if the clock had reached it. The trigger's own `after` is not
	// the date's: past this gate its tier holds the job as it always did (`wait-after`).
	const beforeDate = (atMs) => !startedNow && (dateHolds(atMs, nowMs) || afterHolds(holdUntil ?? null, nowMs));
	// A first pickup before the date holds; nothing to read yet.
	if (!held && beforeDate(dated.at)) return await holdUntilDate(dated.at, { first: true });
	// A held job picked up before its date reads its item only when something woke it to (`noteWake`: a wake notice, a
	// re-fired job label, a newer date), and not within the last second. Otherwise the queue promoted it by a clock
	// ahead of this host's (BullMQ promotes by the promoting worker's own clock), and it goes back to its date with no
	// read and no lease write; the read waits for now >= date. Back to the date as THAT clock counts it: as far past the
	// date as this pickup came before it (at most `DATED_SKEW_HOP_MAX_MS`), so a host behind by a few seconds costs one
	// more pickup, not one per millisecond until its clock catches up. It never starts before its date by this clock.
	if (held && beforeDate(dated.at)) {
		const woken = await waitState.takeWake(job.id);
		if (!woken || (dated.at > nowMs && dated.at - nowMs <= DATED_EARLY_MS)) {
			const untilMs = Math.max(dated.at, holdUntil ?? 0);
			const earlyMs = untilMs - nowMs;
			deps?.log?.("deferred_start_early", { jobId: job.id, earlyMs, woken });
			await deferTo(job, token, untilMs + Math.min(earlyMs, DATED_SKEW_HOP_MAX_MS), "deferred-start", { project });
		}
	}
	// A date that had already passed when the job was enqueued, on a first pickup: the delivery is the item as it is now.
	const enqueuedAt = Number.isSafeInteger(job.timestamp) ? job.timestamp : nowMs;
	if (!held && dated.at <= enqueuedAt + 1000) {
		await waitState.releaseDated(job.id, { key, item });
		return null;
	}

	// Step 4, a wake. The lease first: free, and a newer date's holder makes the read pointless.
	const lease = await waitState.datedHolder(key);
	if (lease !== null && lease.jobId !== job.id) {
		let live = null;
		try {
			live = typeof deps?.isJobLive === "function" ? await deps.isJobLive(lease.jobId, lease.queueName) : null;
		} catch {
			live = null;
		}
		if (live === true) return await endJoined(lease.jobId, Math.max(lease.atMs, holdUntil ?? 0), "deferred-start-replaced", "deferred_start_replaced", { heldBy: lease.jobId });
		if (live !== false) {
			deps?.log?.("deferred_start_lease_unverified", { jobId: job.id, heldBy: lease.jobId, delayMs: supersedeRecheckMs });
			await deferTo(job, token, nowMs + supersedeRecheckMs, "wait-supersede", { project, holder: lease.jobId });
		}
	}

	// The fresh read: the trigger again for a cron fire (from the CLI, or the console's dated Fire now or cron re-run),
	// the item again for a forge request. Decided by what the job is, never by its source alone: a console date on a cron
	// fire has no forge item to read.
	let fresh;
	const cronFire = cronFireOf(job.data);
	if (cronFire) {
		const schedule = typeof deps?.freshSchedule === "function" ? await Promise.resolve().then(() => deps.freshSchedule(job.data?.trigger?.id)).catch(() => undefined) : undefined;
		if (schedule === null) return await ending("deferred-start-trigger-gone", "deferred_start_trigger_gone", {});
		fresh = schedule === undefined ? { data: null } : { data: schedule };
	} else {
		try {
			if (typeof deps?.readItem !== "function") throw new Error("no item reader");
			const read = await deps.readItem(job.data);
			if (read === null || typeof read !== "object" || !Array.isArray(read.labels)) throw new Error("unreadable item");
			fresh = read;
		} catch (error) {
			if (goneStatus(error)) return await ending("deferred-start-item-gone", "deferred_start_item_gone", {});
			const failing = (await waitState.noteReadFailure(job.id)) ?? 0;
			if (failing >= DEFERRED_REREAD_GIVE_UP_MS) return await ending("deferred-start-unreadable", "deferred_start_unreadable", { failingMs: failing }, DEFERRED_START_UNREADABLE_COMMENT);
			// Doubling every ten base periods, to the 15-minute ceiling: `waitBackoffMs` is the wait gate's one backoff rule.
			const delayMs = Math.min(waitBackoffMs(DEFERRED_REREAD_BASE_MS, failing), DEFERRED_REREAD_MAX_MS);
			deps?.log?.("deferred_start_reread", { jobId: job.id, failingMs: failing, delayMs, ...(Number.isSafeInteger(error?.status) ? { status: error.status } : {}) });
			await deferTo(job, token, nowMs + delayMs, "deferred-start-reread", { project });
		}
		await waitState.clearReadFailure(job.id);
		if (dated.source === "label") {
			const names = new Set(fresh.labels.filter((name) => typeof name === "string"));
			// The rule that fired the job, whole: an `any` hit, every `all` label, no `none` label. Its labels no longer
			// matching ends the request, whichever label of the rule went (a pull request rule names none in `matched`).
			if (!stillMatches(dated, job.data?.trigger?.matched, names)) return await ending("deferred-start-label-removed", "deferred_start_label_removed", {});
			const now = datedStartOf([...names]);
			if (now === null) return await ending("deferred-start-cancelled", "deferred_start_cancelled", {});
			dated = now.invalid ? { invalid: true, source: "label" } : { at: now.at, source: "label", ...(now.label !== undefined ? { label: now.label } : {}), ...(dated.requires !== undefined ? { requires: dated.requires } : {}) };
			const again = await judge(dated);
			if (again) return again;
		}
	}
	// A date the read moved, or one a wake came early for: hold again until it (strict, as above).
	if (beforeDate(dated.at)) return await holdUntilDate(dated.at);

	// At the date: a live undated job for this item and flow already carries the request.
	if (typeof job.deduplicationId === "string" && typeof deps?.liveWindowOwner === "function") {
		let owner = null;
		try {
			owner = await deps.liveWindowOwner(job, withoutDeferredKeyPart(job.deduplicationId));
		} catch {
			owner = null;
		}
		if (typeof owner === "string" && owner !== job.id) return await endJoined(owner, holdUntil, "deferred-start-joined", "deferred_start_joined", { joinedTo: owner }, deferredStartJoinedComment(owner));
	}

	// Go on, with the item as it is now. A pull request's head and base are dropped, so the flow resolves them fresh, as a
	// comment-routed pull request job always has; a cron fire runs its trigger as the file says now. The read is marked
	// on the job, so a later deferral (a busy scope, a full budget) re-picks it without reading again.
	const marked = { ...dated, read: nowMs };
	if (cronFire) {
		// The trigger as the file has it now, with what the enqueue added kept (`CRON_ENQUEUE_FIELDS`): without the
		// selection generation a random pool's run has no durable identity and is refused before it starts.
		const kept = Object.fromEntries(CRON_ENQUEUE_FIELDS.filter((field) => job.data?.[field] !== undefined && fresh.data?.[field] === undefined).map((field) => [field, job.data[field]]));
		if (fresh.data !== null) job.data = { ...fresh.data, ...kept, deferredStart: marked };
		else job.data = { ...job.data, deferredStart: marked };
	} else {
		const target = job.data?.target ?? {};
		job.data = { ...job.data, target: { type: target.type, number: target.number, title: fresh.title, body: fresh.body }, deferredStart: marked };
	}
	try {
		await job.updateData?.(job.data);
	} catch {
		// Fail open: this attempt runs on what it read; a later pickup reads the item again.
	}
	await waitState.releaseDated(job.id, { key, item });
	deps?.log?.("deferred_start_cleared", { jobId: job.id, source: dated.source });
	return null;
}
