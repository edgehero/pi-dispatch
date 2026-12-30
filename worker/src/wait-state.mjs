/**
 * The `wait:` keyspace: what the worker remembers about a job it is holding (issue #230).
 *
 * Four things need remembering, and none of them can be derived from the delayed set alone:
 *
 *   1. WHEN THE HOLD STARTED. `job.timestamp` is the ENQUEUE instant, so it counts pause-window time,
 *      scope-mutex time and retry backoff as "waited": a job enqueued into a 22:00-08:00 quiet window would
 *      burn ten hours of its wait budget before the first check existed, then terminate having actually
 *      waited fourteen. The panel would report the wrong number for the same reason.
 *   2. WHICH JOB HOLDS A TARGET. A second delivery for the same repo/issue/flow while the first is held
 *      would otherwise hold too, and both would run when the condition cleared -- two paid runs for one
 *      intent, which the acceptance criteria refuse. The obvious fix, widening the queue's dedup window,
 *      is worse: that key carries no trigger identity (so it would suppress an unflagged sibling on the
 *      same target) and it OUTLIVES completion (so it would go on suppressing after this job finished).
 *   3. HOW MANY TIMES A CHECK HAS FAILED TO ANSWER (the enforcement slice writes it; the field is
 *      reserved here so both writers agree on the shape).
 *   4. WHAT TO SHOW AN OPERATOR: an id-only target and an operator-authored condition label, chosen by
 *      the worker rather than projected out of a delayed job's `.data`, which holds the issue title and
 *      body.
 *
 * Two fields say more of the same to an operator, for the same reason (issue #737): `after`, the job's own
 * `after` instant, and `a:<profile>`, what each check last answered and when (`<go|hold|fault|refuse|unclear>:<ms>`).
 * A console reads both from here, never from the job's data. `after` is not the hold's lease horizon: on the
 * polled path that is the next check, and on a throttled wake it is the maximum wait, so a console showing it
 * as the hold's end would draw a time nobody chose. The next wake is the defer record's (`defer-reasons.mjs`).
 *
 * WHY THIS IS NOT THE REDIS STATE `OQ-008` AND #242 REFUSED. That refusal is about a claim that would
 * survive a crash WRONGLY -- an in-flight count asserting a container the boot reaper had just killed.
 * This describes DELAYED JOBS, which are themselves Redis-persisted, so it is the same source of truth
 * rather than a second one. Every key carries a TTL sized to the hold it describes; a polled holder also
 * refreshes its own lease on each wake, while an `after` holder has no wakes to refresh on, which is
 * exactly why the supersede path VERIFIES the holder is still in the queue before it refuses anyone. A
 * holder it cannot verify admits rather than refuses. So the worst a leak costs is a duplicate run or a
 * stale panel row, never work that is dropped.
 *
 * The keys, all under one prefix so an operator can see the whole feature with one `KEYS wait:*`:
 *   wait:held                 SET of held job ids -- an index the readers and the worker's sweep prune, never a
 *                             source of truth
 *   wait:job:<jobId>          HASH { since, faults, throttles, checks, target, label, dedupId, after, leaseQueue, a:<profile> },
 *                             TTL sized to the hold
 *   wait:done:<dedupId>       STRING jobId -- this target's wait was satisfied, briefly remembered
 *   wait:key:<dedupId>        STRING jobId, or `<queueName> <jobId>` for a job on a queue other than the shared one (issue
 *                             #1737) -- the supersede lease, TTL sized to the expected hold
 *   wait:cleared:<jobId>      STRING <ms> -- this job's own conditions cleared (issue #1602), so while a later gate (a lock, a busy
 *                             repository) holds it, no other job's lease or mark ends it. The value is when the job was queued,
 *                             so another job under the same id does not have it. 25 hours, renewed at each pickup, and gone
 *                             as soon as a check of the job does not say go
 *
 * Dated requests (issue #1126, `deferred-start.mjs`) add four more, and four fields to the hold hash (`source`,
 * `dateLabel`, `readFailSince`, `wakeAt`, the last set right before the worker promotes a held job to read early), each
 * beside `after`, which a dated hold writes as its date:
 *   wait:dated:<key>          STRING `<atMs> <queueName> <jobId>` -- the dated lease: one held dated job per item, flow, trigger and
 *                             replica (or per cron trigger fired with `--after`), and the date it holds for, so a
 *                             newcomer can tell a duplicate (same date) from a move (a new date). TTL sized to the hold
 *   wait:ended:<item and flow> STRING <ms> -- when a dated hold of this item and flow last ended because its labels went
 *                             (cancelled, or its rule no longer matched), for an hour, so an undated label job queued
 *                             before that moment (a forge re-firing the rule on the removal, picked late) ends pending
 *   wait:woke:<item>          STRING <ms> -- when a wake notice for this item was last answered, for an hour, so a dated
 *                             job whose first hold comes just after a wake that found nothing to promote reads at once
 *   wait:item:<item>          HASH { <jobId>: `<queueName> <key>` } -- the per-item index of held dated jobs, so a wake
 *                             notice (a label removed) finds them, on whichever queue holds each, without a scan. TTL
 *                             the longest hold it lists; every reader treats a member as a hint and asks the job itself
 *
 * `wait:asked:<jobId>`, when a waiting job was last asked for, is ask-time.mjs's (issue #1309): the receiver writes it too.
 *
 * Start now (issue #1336) adds one more, written by the operator console and read by the wait gate:
 *   wait:start:<jobId>        STRING `<skip> <atMs> <by>` -- a person asked this held job to start now: `skip` is what the
 *                             gate treats as cleared (`date`, a dated request's date; `check`, its wait check), `by` the
 *                             console token name that asked. TTL `START_NOW_TTL_MS`. The gate READS it and never deletes
 *                             it, so a pickup a later gate defers (a busy folder, a full budget) still skips the same
 *                             wait when it comes back; it expires on its own. A worker older than this key never reads
 *                             it: the job then holds to its date, or asks its check again, as before.
 */

/** Slack added to every lease so a hold that wakes exactly on time never races its own key's expiry. */
const LEASE_SLACK_MS = 60 * 60 * 1000;

/** The floor on a lease, so a short hold still leaves a trace long enough for a panel refresh to see it. */
const LEASE_MIN_MS = 5 * 60 * 1000;

// An INDEX SET, with the leak handled by the reader rather than by not having one.
//
// The first cut of this file had no index, on the reasoning that a SET cannot expire its members, so every
// hold ending by any route except the clean one would leave a member nothing removes. That reasoning was
// right about the leak and wrong about the cost of avoiding it: enumerating `wait:job:*` instead means a
// SCAN of the whole keyspace, and the panel does it every second -- worst on deployments with NOTHING held,
// because the exit-early condition never fires. Measured at 200k unrelated keys that is most of a refresh
// interval, for a feature nobody is using.
//
// So the index exists and the READER prunes it: a member whose hash is gone is stale by definition, and the
// reader removes it as it goes. Staleness is bounded by the next read, the hashes remain the source of
// truth, and the cost of listing held jobs becomes O(held) instead of O(keyspace).
//
// "Bounded by the next read" stopped being true once the tools and the web console read without writing (issue #1036):
// only the `/dispatch` panel and `/dispatch status` prune, so a deployment run from the tools and the console grew the
// index past what a read looks at (`HELD_LOOK_MAX` in the admin's reader) and every read said it was not whole. So the
// worker sweeps it too, on the retention timer (`sweepHeld`, issue #1075), and every pruner removes through one script
// (`pruneHeld`).
export const HELD_SET = "wait:held";
export const jobKey = (jobId) => `wait:job:${jobId}`;
export const leaseKey = (dedupId) => `wait:key:${dedupId}`;
/**
 * Who holds a supersede lease, `{ jobId, queueName }`, `queueName` null where the lease names none (issue #1737). A job on the
 * shared queue writes its id alone, as every release did, so an older worker beside this one, an older console's cancel and
 * a worker gone back a release read it as they always have. Only a job on a machine's own queue names its queue, and a
 * moved one follows (`claimOn`, machine-claims.mjs), then `pi-jobs <jobId>`.
 */
export function leaseHolder(value) {
	if (typeof value !== "string" || value === "") return { jobId: null, queueName: null };
	const m = /^(\S{1,200}) (\S{1,200})$/.exec(value);
	return m ? { jobId: m[2], queueName: m[1] } : { jobId: value, queueName: null };
}
/** A job's lease as it is written, `ownQueue` the queue it is on where that is not the shared one: see `leaseHolder`. */
const leaseValue = (jobId, ownQueue) => (typeof ownQueue === "string" && /^\S{1,200}$/.test(ownQueue) ? `${ownQueue} ${jobId}` : jobId);
export const satisfiedKey = (dedupId) => `wait:done:${dedupId}`;
export const clearedKey = (jobId) => `wait:cleared:${jobId}`;
export const datedLeaseKey = (key) => `wait:dated:${key}`;
export const itemIndexKey = (item) => `wait:item:${item}`;
export const endedKey = (itemFlow) => `wait:ended:${itemFlow}`;
export const wokeKey = (item) => `wait:woke:${item}`;
/** Issue #1336: a person's Start now for a held job, read by the wait gate (see the header). */
export const startNowKey = (jobId) => `wait:start:${jobId}`;
/** What Start now can skip: a dated request's date, or the job's wait check. */
export const START_NOW_SKIPS = Object.freeze(["date", "check"]);
/**
 * How long a Start now is honoured: a day, past any wait for a free slot a healthy fleet has, so a job that waits for a
 * slot or a budget after it started still skips its date or check when it comes back to the wait gate. A job that comes
 * back later than that holds again, and the console shows it held, with Start now on its row again.
 */
export const START_NOW_TTL_MS = 24 * 3600 * 1000;
/** A console token name, as the mark names who asked (`console-tokens.mjs`' name rule). */
const START_NOW_BY_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;

/** The mark's value for `{ skip, atMs, by }`, or null for anything outside its rules (the one writer's spelling). */
export function startNowValue({ skip, atMs, by } = {}) {
	if (!START_NOW_SKIPS.includes(skip) || !Number.isSafeInteger(atMs) || atMs < 0 || typeof by !== "string" || !START_NOW_BY_RE.test(by)) return null;
	return `${skip} ${atMs} ${by}`;
}

/** A mark read back, `{ skip, atMs, by }`, or null for anything `startNowValue` does not write. */
export function parseStartNow(value) {
	const m = typeof value === "string" ? /^(date|check) (\d{1,16}) ([a-z0-9][a-z0-9._-]{0,31})$/.exec(value) : null;
	if (!m) return null;
	const atMs = Number(m[2]);
	return Number.isSafeInteger(atMs) ? { skip: m[1], atMs, by: m[3] } : null;
}

/** How long an ended hold's moment is remembered: the longest an earlier gate (a pause window aside) defers a re-fire. */
export const DATED_ENDED_MS = 3600 * 1000;

/** A dated lease's value, `{ atMs, queueName, jobId }`, or null for anything a writer here does not write. */
export function parseDatedLease(value) {
	const m = typeof value === "string" ? /^(\d{1,16}) (\S{1,200}) (\S{1,200})$/.exec(value) : null;
	return m ? { atMs: Number(m[1]), queueName: m[2], jobId: m[3] } : null;
}

// How long "this target's wait has been satisfied" is remembered. The backoff ceiling, because that is the
// longest two jobs that cleared together can wake apart.
const SATISFIED_MS = 15 * 60 * 1000;

/**
 * How much later than the mark a person's request must be before the mark says nothing of it (issue #1602). The request's moment is the
 * console host's clock and the mark's this worker's, and the two may differ by this much, as `deferred-start.mjs` allows a receiver's. A
 * request inside it ends as it always did, which costs nothing; the other side would be a second paid run.
 */
const CONFIRMED_SKEW_MS = 5_000;

/** How long a job is known to have cleared (`clearedKey`): longer than any later gate defers it at once. */
const CLEARED_MS = 25 * 60 * 60 * 1000;

/**
 * THE ONE PRUNE OF THE HELD INDEX (issue #1075): the look at a member's hold and its removal in one step, so nothing can
 * land between them. KEYS[1] is HELD_SET, KEYS[2..] each member's hold hash (`jobKey`), ARGV[1..] the members, in the
 * same order. A member goes only while its hash has no `since` (absent or empty), which is what every reader calls
 * stale: the hash expired, the hold was released without the index, or only a counter made it (`noteCheck`). `hold`
 * writes `since` (HSETNX) before it adds the member, so a hold being written or renewed is never removed, on whatever
 * host, and two pruners at once (a reader and a sweep, the sweeps of several hosts) can do no harm: there is no lock
 * because there is nothing to serialise. A hash Valkey answers with an error (a key of another type) keeps its member,
 * as a reader that cannot read it keeps the row out and removes nothing. Answers how many members it removed.
 * REJECTED: the readers' `HGETALL` and then a separate `SREM`, which removed a member whose hold was written between the
 * two: a hold renewed after its hash expired lost its row until its next wake re-added it.
 */
export const HELD_PRUNE_SCRIPT = "local n = 0; for i = 2, #KEYS do local since = redis.pcall('HGET', KEYS[i], 'since'); if since == false or since == '' then n = n + redis.call('SREM', KEYS[1], ARGV[i - 1]) end end; return n";

/** Remove those of `ids` (members of HELD_SET) whose hold has no `since`, in one step (HELD_PRUNE_SCRIPT): how many went. */
export async function pruneHeld(redis, ids) {
	const members = ids.filter((id) => typeof id === "string");
	if (members.length === 0) return 0;
	const removed = await redis.eval(HELD_PRUNE_SCRIPT, members.length + 1, HELD_SET, ...members.map(jobKey), ...members);
	if (!Number.isSafeInteger(removed) || removed < 0) throw new Error("the held index prune answered something other than a count");
	return removed;
}

/**
 * How many members of the held index one sweep looks at (issue #1075). Five times what a reader looks at
 * (`HELD_LOOK_MAX`, 2,000), so one pass clears a backlog no reader can see past; a larger one is cleared over the
 * passes that follow, since each pass starts again from the index's start and what it removed is gone.
 */
export const HELD_SWEEP_LOOK_MAX = 10_000;
/** The COUNT each SSCAN page asks for, and so about how many members one prune script is handed. */
const HELD_SWEEP_PAGE = 64;

/**
 * The worker's sweep of the held index (issue #1075): SSCAN pages, each through `pruneHeld`, until the index has been
 * walked, `lookMax` members have been looked at, or `stopped()` (the retention sweep's close) says to stop.
 * `{ looked, removed, more }`, counts only, `more` true when members remain that this pass did not look at. Throws on a
 * Valkey fault or an answer of the wrong shape, which the retention sweep logs as `held_index_reaper_skipped`: a
 * sweep that did not finish leaves members for the next one and decides nothing.
 * Fleet-wide like the index, from every worker, unlocked: the script is what makes two at once harmless, and the
 * host-lost sweep is the precedent for a sweep every host runs.
 */
export async function sweepHeld({ redis, lookMax = HELD_SWEEP_LOOK_MAX, stopped = () => false }) {
	let cursor = "0";
	let looked = 0;
	let removed = 0;
	let cut = false;
	do {
		const reply = await redis.sscan(HELD_SET, cursor, "COUNT", HELD_SWEEP_PAGE);
		if (!Array.isArray(reply) || typeof reply[0] !== "string" || !/^\d{1,20}$/.test(reply[0]) || !Array.isArray(reply[1])) throw new Error("the held index answered SSCAN with an unexpected shape");
		cursor = reply[0];
		const page = reply[1].filter((id) => typeof id === "string");
		// A page is a hint's size, not the hint (a small set answers whole): the bound is held to the member.
		const ids = page.slice(0, Math.max(0, lookMax - looked));
		if (ids.length < page.length) cut = true;
		looked += ids.length;
		removed += await pruneHeld(redis, ids);
	} while (cursor !== "0" && looked < lookMax && !stopped());
	return { looked, removed, more: cut || cursor !== "0" };
}

/** The hold hash's field prefix for a check's last answer: `a:<profile>`. */
export const WAIT_ANSWER_PREFIX = "a:";

/** The answers a check's field may hold, the gate's own vocabulary for what it was told (`answerOf`). */
export const WAIT_ANSWERS = Object.freeze(["go", "hold", "fault", "refuse", "unclear"]);

/**
 * A profile name that may become a field. The wait loader's charset with a length bound, so a field name stays a
 * short token whatever a newer loader admits; a longer name keeps its hold and simply records no answer.
 */
export const WAIT_PROFILE_FIELD_RE = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * What a check's verdict says, as the hold hash records it, or null when it says nothing about the condition: an
 * aborted check (a restart or a cancel stopped it), a profile this worker does not declare, and a target no check
 * can be handed are each decided by the gate without an answer. `hold` with a fault is `fault` (the check could not
 * tell); anything the gate does not understand is `unclear`, the same shape it holds rather than runs.
 *
 * In the gate's own order of tests (index.mjs, after the check loop), so a verdict carrying two signals is recorded
 * as what the gate did with it: a `refuse` that also says aborted is refused there, and recorded so here.
 */
export function answerOf(verdict) {
	const v = verdict !== null && typeof verdict === "object" ? verdict : {};
	if (v.unusableTarget || v.profileUnknown) return null;
	if (v.verdict === "refuse") return "refuse";
	if (v.aborted) return null;
	if (v.verdict === "hold") return v.fault === true ? "fault" : "hold";
	if (v.verdict === "go") return "go";
	return "unclear";
}

/**
 * Build the state accessor. `redis` is the same client the budget uses; nothing here is on the paid path,
 * so every method is written to FAIL OPEN: a redis blip must never refuse a job or wedge a hold, it may
 * only cost the panel a row. The one exception is `claim`, whose failure mode is spelled out on it.
 */
export function makeWaitState({ redis, now = () => Date.now(), counterTtlMs = 25 * 3600 * 1000 }) {
	const leaseMs = (untilMs) => Math.max(LEASE_MIN_MS, (untilMs ?? 0) - now() + LEASE_SLACK_MS);

	/**
	 * Whether a lease's holder lives (issue #1737): asked for on the queue its lease names, on the shared one, where a machine
	 * that is retired gives its jobs before their leases are written again, and on the one its last hold was on. True where one
	 * has it, false where none does, null where one could not say or the hold is of a release that did not write its queue.
	 */
	const holderLive = async (holder, leaseQueue, isLive) => {
		const heldOn = await redis.hget(jobKey(holder), "leaseQueue");
		let live = false;
		for (const queue of new Set([leaseQueue, null, heldOn || null])) {
			const answer = await isLive(holder, queue);
			if (answer === true) return true;
			if (answer !== false) live = null;
		}
		return live === false && leaseQueue === null && typeof heldOn !== "string" && (await redis.hget(jobKey(holder), "since")) ? null : live;
	};

	return {
		/**
		 * Record (or refresh) a hold. `since` is written ONCE with HSETNX so a re-pick does not restart the
		 * clock -- that is the whole point of not using `job.timestamp`, and a plain HSET here would
		 * reintroduce the bug from the other side by resetting the wait on every wake.
		 *
		 * `afterMs` is the job's own `after` instant (`afterMs(job.data)`), written as `after` beside the label in
		 * the same HSET when it is a whole number of milliseconds; the hold's lease horizon `untilMs` never is.
		 */
		async hold(jobId, { dedupId, target, label, untilMs, afterMs = null, source = null, dateLabel = null, ownQueue = null }) {
			try {
				const key = jobKey(jobId);
				const ttl = leaseMs(untilMs);
				// `since` FIRST, before the member is added below (issue #1075): the held index's prune removes a member
				// only while its hash has no `since` (HELD_PRUNE_SCRIPT), so this order is what keeps a hold being written
				// out of every pruner's reach. A member added first could be pruned before its `since` landed.
				await redis.hsetnx(key, "since", String(now()));
				// A dated hold (issue #1126) also says where its date came from, `source` and the date label, for
				// the console's In line; the caller passes only values `deferred-start.mjs` produced, and a reader checks them again.
				// `leaseQueue` is the queue the job was on at this hold, empty for the shared one (issue #1737): `claim` asks there too
				// when the lease names none, as one that an older release wrote, or wrote again after a rollback, does not.
				await redis.hset(key, "target", target ?? "", "label", label ?? "", "dedupId", dedupId ?? "", "leaseQueue", ownQueue ?? "", ...(Number.isSafeInteger(afterMs) ? ["after", String(afterMs)] : []), ...(typeof source === "string" ? ["source", source, "dateLabel", dateLabel ?? ""] : []));
				await redis.pexpire(key, ttl);
				await redis.sadd(HELD_SET, jobId);
				// Refresh OUR lease only, and re-read to find out whether it IS ours: `hold` is no longer
				// reached solely after a successful claim (the throttle path holds to stamp a clock without
				// ever winning a lease), so ownership is a question rather than an assumption.
				// Extending a lease this job LOST would hand the winner a longer deafening window than its own
				// hold asked for, which is the failure the three-way claim exists to avoid.
				if (dedupId && leaseHolder(await redis.get(leaseKey(dedupId))).jobId === jobId) await redis.pexpire(leaseKey(dedupId), ttl);
			} catch {
				// Fail open: an unrecorded hold is an invisible row, not a wrong decision.
			}
		},

		/**
		 * Take the supersede lease for a target, or say what to do instead. Returns `{ ok: true }` when this
		 * job may hold, `{ heldBy }` when another job verifiably still does, or `{ retry: true }` when the
		 * holder could not be checked.
		 *
		 * `SET NX PX` is the coalescing mechanism: atomic, so two deliveries arriving together cannot both win.
		 *
		 * THE THREE-WAY ANSWER IS THE POINT, and a two-way one is wrong in both directions. Admitting an
		 * unverified holder means two jobs hold the same target and BOTH are paid when it clears -- the exact
		 * accumulation `REQ-WAIT-FOR` promises will not happen. Refusing one means a holder that is gone
		 * deafens the target for the rest of its lease, and a refused forge delivery is gone for good. So a
		 * holder we cannot check produces neither: the caller re-defers and asks again, which costs one wake
		 * and decides nothing until the answer is known.
		 *
		 * `isLive` returns true, false, or null/undefined for "cannot tell" (no probe wired, or it threw). It is asked about
		 * the queue the lease names (issue #1737): a job on a machine's own queue is not on the shared one, and "gone" there
		 * let the newcomer take the place over, so both ran and both were paid. `ownQueue` is the queue this
		 * job is on where that is not the shared one, else null, and `isLive` is handed null for the shared one.
		 *
		 * "Gone" is said only where it is on none of the queues it could be on (`holderLive`), and a hold that does not say its
		 * queue is an older release's: not known. A holder of an older release that is in its very first check has no hold yet
		 * and is read as gone, as before.
		 */
		async claim(jobId, { dedupId, untilMs, isLive, ownQueue = null }) {
			if (!dedupId) return { ok: true }; // no semantic identity to coalesce on (a job id is unique already)
			try {
				const key = leaseKey(dedupId);
				const value = leaseValue(jobId, ownQueue);
				const won = await redis.set(key, value, "PX", leaseMs(untilMs), "NX");
				if (won) return { ok: true };
				const current = await redis.get(key);
				const { jobId: holder, queueName: holderQueue } = leaseHolder(current);
				if (holder === null || holder === jobId) {
					// Expired between the two calls, or it is us. Ours from an older release, or from before a move, names the wrong queue
					// or none, and the hold that follows says that it names the right one: written again here first.
					if (holder !== null && current !== value) await redis.set(key, value, "PX", leaseMs(untilMs));
					return { ok: true };
				}

				let live = null;
				if (typeof isLive === "function") {
					try {
						live = await holderLive(holder, holderQueue, isLive);
					} catch {
						live = null; // a probe that threw has not told us the holder is alive
					}
				}
				if (live === false) {
					// The holder can no longer wake. Take the lease over rather than leaving a key that
					// refuses every later delivery for this target until it expires.
					await redis.set(key, value, "PX", leaseMs(untilMs));
					return { ok: true, tookOverFrom: holder };
				}
				if (live !== true) return { retry: true, holder };
				return { heldBy: holder };
			} catch {
				// A redis fault reached us before any decision was made. Ask again rather than guess: both
				// guesses are wrong in a way an operator cannot see.
				return { retry: true, holder: null };
			}
		},

		/**
		 * Mark a target as SATISFIED by this job, and read who satisfied it.
		 *
		 * The lease alone cannot close one window. Two deliveries can both be holding when a worker outage
		 * outlives the lease TTL -- the delayed jobs survive, being Redis-persisted, while the lease does not
		 * -- and if the condition cleared during that outage each one wakes, finds no holder, claims cleanly,
		 * and runs. Two paid runs for one intent, which is the accumulation `REQ-WAIT-FOR` promises against.
		 *
		 * So the job that clears a target says so, and a sibling waking after it refuses. The marker lives for
		 * `SATISFIED_MS` because that is the longest two jobs which cleared TOGETHER can wake apart: the
		 * backoff ceiling. It is deliberately not longer -- a delivery arriving well after a wait completed is
		 * a genuinely new intent, and coalescing it would be the dedup-window mistake this design already
		 * refused once.
		 */
		async markSatisfied(jobId, { dedupId }) {
			if (!dedupId) return;
			try {
				await redis.set(satisfiedKey(dedupId), jobId, "PX", SATISFIED_MS);
			} catch {
				// Fail open: the cost is the duplicate this marker exists to prevent, not a wrong refusal.
			}
		},

		/**
		 * This job's own conditions cleared (issue #1602), and whether they did. A gate after this one can put it back in line, and it then
		 * meets this gate again with its lease given up. Another job may hold by then, one a person confirmed for the same target, and
		 * that one must not end a job that had only a later gate to pass. A job whose check does not say go any more waits as any other
		 * does, and gives this up (`forgetCleared`): two that wait for the same thing still end in one run. `queuedAt` is the job's own
		 * `timestamp`. Fail open, as the mark above.
		 */
		async noteCleared(jobId, queuedAt) {
			try {
				await redis.set(clearedKey(jobId), String(queuedAt), "PX", CLEARED_MS);
			} catch {
				// Without it the job is judged as one that never cleared.
			}
		},

		async hasCleared(jobId, queuedAt) {
			try {
				return (await redis.get(clearedKey(jobId))) === String(queuedAt);
			} catch {
				return false;
			}
		},

		async forgetCleared(jobId) {
			try {
				await redis.del(clearedKey(jobId));
			} catch {
				// It stays until it expires: two runs of one request at worst, which the check of each allowed.
			}
		},

		/**
		 * `confirmedAt` (issue #1602) is when a person confirmed this run on the console, or null for every other job. The mark is for jobs
		 * that waited beside the one that wrote it: a run confirmed after it was written waited beside nobody, so for that run it is no
		 * answer. When it was written is read off what is left of its life, so what is stored stays as every release reads it.
		 */
		async satisfiedBy(dedupId, { confirmedAt = null } = {}) {
			if (!dedupId) return null;
			try {
				const by = await redis.get(satisfiedKey(dedupId));
				if (!by || !Number.isSafeInteger(confirmedAt)) return by;
				const left = Number(await redis.pttl(satisfiedKey(dedupId)));
				// Gone since the read above, or without an end, which no release writes.
				if (left < 0) return left === -2 ? null : by;
				return confirmedAt > now() + left - SATISFIED_MS + CONFIRMED_SKEW_MS ? null : by;
			} catch {
				return null;
			}
		},

		/**
		 * Take back this job's own satisfied mark (issue #1309): the job its wait cleared for was dropped unstarted, since its
		 * item closed, so the target was satisfied for nobody, and a request made after a reopen must not be refused against
		 * it. Only the mark this job wrote. Fail open: the mark goes by itself within `SATISFIED_MS`.
		 */
		async clearSatisfied(jobId, { dedupId }) {
			if (!dedupId) return;
			try {
				if ((await redis.get(satisfiedKey(dedupId))) === jobId) await redis.del(satisfiedKey(dedupId));
			} catch {
				// Fail open, as above.
			}
		},

		/** Drop a hold: the job is running, refusing, or expiring. Only clears a lease this job actually owns. */
		async release(jobId, { dedupId } = {}) {
			try {
				await redis.srem(HELD_SET, jobId);
				await redis.del(jobKey(jobId));
				if (dedupId) {
					if (leaseHolder(await redis.get(leaseKey(dedupId))).jobId === jobId) await redis.del(leaseKey(dedupId));
				}
			} catch {
				// Fail open: the TTLs are the backstop, and every field here is advisory.
			}
		},

		/**
		 * Take the DATED lease (issue #1126) for `key` at `atMs`, or say what to do instead:
		 *   `{ ok: true }`                     this job holds it now (it was free, it was ours, or its holder is gone:
		 *                                      `tookOverFrom` then names that holder);
		 *   `{ ok: true, replaced: holder }`   another job held it for a DIFFERENT date, and this newcomer moved it: the
		 *                                      caller wakes that holder, which finds the lease taken and ends;
		 *   `{ duplicateOf: holder }`          another job verifiably still holds it for the SAME date: this one ends;
		 *   `{ retry: true, holder }`          the holder could not be checked, or Valkey faulted: re-defer and ask again.
		 * A newcomer with a new date wins whoever held it, so the date a person set last is the one that holds, and a stale
		 * delivery that wins it back is put right at its date, when the holder reads the item again.
		 */
		async claimDated(jobId, { key, atMs, untilMs, isLive, queueName = "-" }) {
			const leaseKey = datedLeaseKey(key);
			const value = `${atMs} ${queueName} ${jobId}`;
			try {
				if (await redis.set(leaseKey, value, "PX", leaseMs(untilMs), "NX")) return { ok: true };
				const current = parseDatedLease(await redis.get(leaseKey));
				const holder = current?.jobId ?? null;
				const heldAt = current?.atMs ?? null;
				if (holder === null || holder === jobId) {
					await redis.set(leaseKey, value, "PX", leaseMs(untilMs));
					return { ok: true };
				}
				if (heldAt !== atMs) {
					await redis.set(leaseKey, value, "PX", leaseMs(untilMs));
					return { ok: true, replaced: holder, queueName: current.queueName };
				}
				let live = null;
				if (typeof isLive === "function") {
					try {
						live = await isLive(holder, current.queueName);
					} catch {
						live = null;
					}
				}
				if (live === false) {
					await redis.set(leaseKey, value, "PX", leaseMs(untilMs));
					return { ok: true, tookOverFrom: holder };
				}
				if (live !== true) return { retry: true, holder };
				return { duplicateOf: holder };
			} catch {
				return { retry: true, holder: null };
			}
		},

		/** Who holds the dated lease for `key`, `{ jobId, queueName, atMs }`, or null (none, unreadable, or a Valkey fault). */
		async datedHolder(key) {
			try {
				return parseDatedLease(await redis.get(datedLeaseKey(key)));
			} catch {
				return null;
			}
		},

		/** Drop the dated lease for `key`, only while this job holds it, and the job's entry in its item's index. Fail open. */
		async releaseDated(jobId, { key, item }) {
			try {
				if (typeof item === "string" && item !== "") await redis.hdel(itemIndexKey(item), jobId);
				if (typeof key === "string" && key !== "" && parseDatedLease(await redis.get(datedLeaseKey(key)))?.jobId === jobId) await redis.del(datedLeaseKey(key));
			} catch {
				// Fail open: both keys carry a TTL, and a stale index member is asked about before anything acts on it.
			}
		},

		/**
		 * List this held dated job in its item's index, with the queue that holds it and its lease key, and keep the index
		 * alive at least as long as this hold. Fail open: an unlisted hold misses an early wake and still reads the item at
		 * its date.
		 */
		async indexItem(item, jobId, { queueName, key, untilMs }) {
			if (typeof item !== "string" || item === "") return;
			try {
				const indexKey = itemIndexKey(item);
				await redis.hset(indexKey, jobId, `${queueName} ${key}`);
				const ttl = leaseMs(untilMs);
				const left = Number(await redis.pttl(indexKey));
				if (!(left >= ttl)) await redis.pexpire(indexKey, ttl);
			} catch {
				// Fail open, as above.
			}
		},

		/**
		 * The held dated jobs an item's index lists, `[{ jobId, queueName, key }]`, or `[]` on a Valkey fault. A HINT: an
		 * entry may name a job that has ended, and every caller asks the job itself before acting on it.
		 */
		async itemHolds(item) {
			if (typeof item !== "string" || item === "") return [];
			try {
				const entries = await redis.hgetall(itemIndexKey(item));
				const out = [];
				for (const [jobId, value] of Object.entries(entries ?? {})) {
					const cut = typeof value === "string" ? value.indexOf(" ") : -1;
					if (cut > 0) out.push({ jobId, queueName: value.slice(0, cut), key: value.slice(cut + 1) });
				}
				return out;
			} catch {
				return [];
			}
		},

		/**
		 * Remember that a dated hold of `itemFlow` (an item and flow, and replica) ended at `atMs` because its labels went
		 * (issue #1126), for `DATED_ENDED_MS`. Fail open: a lost moment costs the one race it covers.
		 */
		async noteEnded(itemFlow, atMs) {
			if (typeof itemFlow !== "string" || itemFlow === "" || !Number.isSafeInteger(atMs)) return;
			try {
				await redis.set(endedKey(itemFlow), String(atMs), "PX", DATED_ENDED_MS);
			} catch {
				// Fail open, as above.
			}
		},

		/** Remember that a wake notice for `item` was answered now (issue #1126), for `DATED_ENDED_MS`. Fail open. */
		async noteItemWake(item) {
			if (typeof item !== "string" || item === "") return;
			try {
				await redis.set(wokeKey(item), String(now()), "PX", DATED_ENDED_MS);
			} catch {
				// Fail open: a lost mark leaves a hold that came after its wake to read the item at its date.
			}
		},

		/** When a wake notice for `item` was last answered, in ms, or null (none, or a fault). */
		async itemWokeAt(item) {
			if (typeof item !== "string" || item === "") return null;
			try {
				const value = await redis.get(wokeKey(item));
				return typeof value === "string" && /^\d{1,16}$/.test(value) ? Number(value) : null;
			} catch {
				return null;
			}
		},

		/** When a dated hold of `itemFlow` last ended because its labels went, in ms, or null (none, or a fault). */
		async endedAt(itemFlow) {
			if (typeof itemFlow !== "string" || itemFlow === "") return null;
			try {
				const value = await redis.get(endedKey(itemFlow));
				return typeof value === "string" && /^\d{1,16}$/.test(value) ? Number(value) : null;
			} catch {
				return null;
			}
		},

		/**
		 * How long this held job's item has failed to read, in ms, starting the clock on the first failure of a wake (at
		 * its date, or an earlier wake a label change brought; HSETNX, so a re-pick does not restart it): the re-read backs off by it and gives up at a day. Null on a fault,
		 * which the caller reads as a first failure. `clearReadFailure` ends the run once a read answered.
		 */
		async noteReadFailure(jobId) {
			try {
				await redis.hsetnx(jobKey(jobId), "readFailSince", String(now()));
				await redis.pexpire(jobKey(jobId), counterTtlMs);
				const since = Number(await redis.hget(jobKey(jobId), "readFailSince"));
				return Number.isFinite(since) && since > 0 ? Math.max(0, now() - since) : null;
			} catch {
				return null;
			}
		},

		async clearReadFailure(jobId) {
			try {
				await redis.hdel(jobKey(jobId), "readFailSince");
			} catch {
				// Fail open: a stale clock gives up a little early on the next failure, and never runs anything.
			}
		},

		/**
		 * Mark a held dated job as woken (issue #1126, `wakeAt` in its hold hash), right before something promotes it to
		 * read its item early: a wake notice, a re-fired job label, a newer date. Only while the hold hash exists, and
		 * keeping its TTL, so a hold that ended in between leaves no stray key. Fail open: an unmarked wake holds to the
		 * date and reads the item there.
		 */
		async noteWake(jobId) {
			try {
				const ttl = await redis.pttl(jobKey(jobId));
				if (!(ttl > 0)) return;
				await redis.hset(jobKey(jobId), "wakeAt", String(now()));
				await redis.pexpire(jobKey(jobId), ttl);
			} catch {
				// Fail open, as above.
			}
		},

		/**
		 * Whether a held dated job was woken since it last looked, clearing the mark. True on a fault: an early read is
		 * the safe answer, and costs one read.
		 */
		async takeWake(jobId) {
			try {
				const at = await redis.hget(jobKey(jobId), "wakeAt");
				if (at === null || at === undefined) return false;
				await redis.hdel(jobKey(jobId), "wakeAt");
				return true;
			} catch {
				return true;
			}
		},

		/**
		 * The two per-job counters the polled tier keeps: how many checks have run, and how many of them in a
		 * ROW could not answer. Both live beside `since` so one hash carries the whole hold, and both come
		 * back 0 when nothing was written -- an unrecorded hold must read as a fresh one rather than as a
		 * job that has already exhausted its budget.
		 */
		async counters(jobId) {
			try {
				const h = await redis.hget(jobKey(jobId), "checks");
				const f = await redis.hget(jobKey(jobId), "faults");
				const t = await redis.hget(jobKey(jobId), "throttles");
				return { checks: Number(h) || 0, faults: Number(f) || 0, throttles: Number(t) || 0 };
			} catch {
				return { checks: 0, faults: 0, throttles: 0 };
			}
		},

		/**
		 * Count a wake that was denied the check lease, or clear the count when one is granted.
		 *
		 * This is the only observable the capacity bound has. The lease caps how much wall-clock a worker
		 * spends checking, which is what it is for -- but a cap that is being hit constantly means demand
		 * exceeds it, and the plan's own economics say that arrives quietly: paid jobs starve behind checks
		 * that spend nothing, and nothing in the product explains why. A consecutive-denial count is the
		 * symptom an operator can actually see, so it is kept and its overflow is logged rather than absorbed.
		 */
		async noteThrottle(jobId, { denied }) {
			try {
				if (!denied) return void (await redis.hset(jobKey(jobId), "throttles", "0"));
				const n = Number(await redis.hincrby(jobKey(jobId), "throttles", 1)) || 0;
				await redis.pexpire(jobKey(jobId), counterTtlMs); // see noteCheck: a counter may CREATE this hash
				return n;
			} catch {
				return 0;
			}
		},

		/**
		 * Record what a check answered. `checks` only ever grows; `faults` is a CONSECUTIVE count, so a check
		 * that answered resets it -- a script that works after an outage has not accumulated a debt. Returns the
		 * consecutive faults after a fault (issue #1298), 0 otherwise or when the counter could not be read.
		 */
		async noteCheck(jobId, { fault }) {
			let faults = 0;
			try {
				await redis.hincrby(jobKey(jobId), "checks", 1);
				// Issue #1298: the consecutive count after this check, returned so the wait's record can carry it.
				if (fault) faults = Number(await redis.hincrby(jobKey(jobId), "faults", 1)) || 0;
				else await redis.hset(jobKey(jobId), "faults", "0");
				// A counter can CREATE this hash: on a job's first polled wake nothing has held yet, and a path
				// that exits before `hold` (a lease denial, an unverified supersede) would otherwise leave a
				// key with NO expiry at all. That breaks the invariant this whole keyspace rests on -- "every
				// hash carries a TTL", which is why there is no index set to leak instead -- and the panel
				// would render a held row nothing could ever remove.
				await redis.pexpire(jobKey(jobId), counterTtlMs);
			} catch {
				// Fail open: a lost counter costs a longer wait, never a wrong verdict.
			}
			return faults;
		},

		/**
		 * Record what one profile's check last answered, `a:<profile>` = `<answer>:<ms>`, for a console to show
		 * beside the hold. One field per profile, overwritten by its next answer, so the hash grows with the job's
		 * conditions and never with its wakes. Like a counter it may create the hash, so it carries the counters'
		 * TTL for their reason. A profile or an answer outside its rule is not written, silently: the answers are
		 * the gate's own vocabulary, and a profile name past the field rule keeps its hold without the detail.
		 * Fail open.
		 */
		async noteAnswer(jobId, { profile, answer } = {}) {
			if (typeof profile !== "string" || !WAIT_PROFILE_FIELD_RE.test(profile) || !WAIT_ANSWERS.includes(answer)) return;
			try {
				await redis.hset(jobKey(jobId), `${WAIT_ANSWER_PREFIX}${profile}`, `${answer}:${now()}`);
				await redis.pexpire(jobKey(jobId), counterTtlMs);
			} catch {
				// Fail open: a lost answer costs a console its detail, never the gate its decision.
			}
		},

		/**
		 * A person's Start now for this job (issue #1336, `wait:start:<id>`), `{ skip, atMs, by }`, or null: none, one this
		 * build does not read, or a read that failed. Read, never taken: see the header. A fault answers null, so the job
		 * waits as it would have, the safe side of a wait a person asked to skip.
		 */
		async startNowOf(jobId) {
			try {
				return parseStartNow(await redis.get(startNowKey(jobId)));
			} catch {
				return null;
			}
		},

		/** How long this job has been held, in ms, or null when nothing was recorded. */
		async heldForMs(jobId) {
			try {
				const since = await redis.hget(jobKey(jobId), "since");
				// ABSENT IS NOT ZERO, and conflating them is not a rounding error: `Number(null)` is 0, so a
				// job with no recorded hold would read as held since the epoch and every bound measured from
				// here -- the maximum hold above all -- would fire on its first check.
				if (typeof since !== "string" || since.trim() === "") return null;
				const ms = Number(since);
				return Number.isFinite(ms) && ms > 0 ? Math.max(0, now() - ms) : null;
			} catch {
				return null;
			}
		},
	};
}
