/**
 * The merge gate's decisions in Valkey (issue #834, `INT-MERGE-GATE-STATE`). Reason words, counts, ids and times only:
 * no pull request title, body, branch or path is ever written here.
 *
 *   merge-gate:run:<run id>        one JSON decision per run, its person's verdict added later (`agreement`);
 *   merge-gate:trigger:<key>       the trigger's runs, a sorted set by decision time, the newest `MERGE_GATE_JOURNAL_MAX`;
 *   merge-gate:review:<run id>     the review verdict for the head it was asked about (the grant's `review`);
 *   merge-gate:placed:<job id>     the queue a review's job was put on (issue #1321), written once, before the job is added;
 *   merge-gate:compared:<digest>:<class>  a grant's record for one class (issue #1315, merge-bar.mjs), the newest 50 rows, no expiry;
 *   merge-gate:before-bar:<digest>  a grant that merged when the bar came and goes on doing so until it is changed, no expiry;
 *   merge-gate:bar-started         written once a deployment, when those were marked, no expiry.
 * `<key>` is `cron:<id>` or `rule:<row>`, `<digest>` a grant's own (`grantRecordDigest`). Every other one expires `MERGE_GATE_KEPT_MS` after its last write, so a trigger that
 * stops running leaves nothing behind.
 */
import { MERGE_COMPARED_MAX } from "./merge-bar.mjs";
import { GRANT_MODE_CLASSES } from "./merge-grant.mjs";

export const MERGE_GATE_JOURNAL_MAX = 200;
export const MERGE_GATE_KEPT_MS = 35 * 24 * 3_600_000;
export const MERGE_GATE_PREFIX = "merge-gate";
const RUN_ID_RE = /^[A-Za-z0-9._:@-]{1,200}$/;
const KEY_RE = /^(?:cron:[A-Za-z0-9_-]{1,64}|rule:\d{1,6})$/;
export const runKey = (runId, prefix = MERGE_GATE_PREFIX) => `${prefix}:run:${runId}`;
export const triggerKey = (key, prefix = MERGE_GATE_PREFIX) => `${prefix}:trigger:${key}`;
/**
 * The stop that reaches every worker (issue #1228): `{ v: 1, by, at }`, no expiry. Set, the gate merges nothing and asks
 * for no grant's review on any worker, at its next look and right before a merge. Any value at all is a stop, so a value an
 * older or newer build wrote in another shape still stops: the safe reading. It does not stop an automation's own review
 * (`run.review`, issue #1310), which merges nothing: switching that automation off, or taking its review away, does.
 */
export const stopKey = (prefix = MERGE_GATE_PREFIX) => `${prefix}:stop`;
/**
 * A run's review verdict (issue #834, the review): `{ v: 1, head, verdict, reason, at }`, `verdict` approve, reject or null.
 * Issue #1310: the same key holds a head's, under its `stageReviewKey`, which names the review too, so a head is reviewed once by
 * the same review whichever run asks; and, under `<that>:missed`, the mark of a head whose review never ran (`markReviewMissed`).
 */
export const reviewKey = (runId, prefix = MERGE_GATE_PREFIX) => `${prefix}:review:${runId}`;

/** The queue a review's job is on: `pi-jobs` or a machine's own (issue #1321, merge-review.mjs `makeReviewStart`). */
export const placedKey = (jobId, prefix = MERGE_GATE_PREFIX) => `${prefix}:placed:${jobId}`;

// A merged decision is final (issue #834): no later write replaces it, so a step replayed after the merge, or a second
// look racing the first, can never turn "merged" into "left". Returns 0 when it kept a merged decision.
const RECORD = `-- merge-gate-record
local cur = redis.call('GET', KEYS[1])
if cur then
  local ok, d = pcall(cjson.decode, cur)
  if ok and type(d) == 'table' and d.outcome == 'merged' then return 0 end
end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[4])
redis.call('ZADD', KEYS[2], ARGV[2], ARGV[3])
local n = redis.call('ZCARD', KEYS[2])
if n > tonumber(ARGV[5]) then redis.call('ZREMRANGEBYRANK', KEYS[2], 0, n - tonumber(ARGV[5]) - 1) end
redis.call('PEXPIRE', KEYS[2], ARGV[4])
return 1`;

const AGREE = `-- merge-gate-agreement
local raw = redis.call('GET', KEYS[1])
if not raw then return 0 end
local d = cjson.decode(raw)
d.agreement = { person = ARGV[1], at = tonumber(ARGV[2]) }
redis.call('SET', KEYS[1], cjson.encode(d), 'KEEPTTL')
return 1`;

// Issue #1310: a head's review missed, marked beside the head's key only where the head has no verdict and the mark is still the one
// the missed job was asked under (`after`, 0 for the head's own job): an older miss moves nothing, so two runs that ask after one
// miss share its job, and a miss of that job moves the mark on. The miss is written as given, with its count added. Returns the
// new count, or 0.
const MISSED = `-- merge-gate-review-missed
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
local n = 0
local raw = redis.call('GET', KEYS[2])
if raw then
  local ok, mark = pcall(cjson.decode, raw)
  if ok and type(mark) == 'table' and type(mark.n) == 'number' then n = mark.n end
end
if n ~= tonumber(ARGV[2]) then return 0 end
redis.call('SET', KEYS[2], string.sub(ARGV[1], 1, -2) .. ',"n":' .. (n + 1) .. '}', 'PX', ARGV[3])
return n + 1`;

/** One grant's record for one class, and the mark of a grant from before the bar (issue #1315). */
export const comparedKey = (digest, cls, prefix = MERGE_GATE_PREFIX) => `${prefix}:compared:${digest}:${cls}`;
export const beforeBarKey = (digest, prefix = MERGE_GATE_PREFIX) => `${prefix}:before-bar:${digest}`;
export const barStartedKey = (prefix = MERGE_GATE_PREFIX) => `${prefix}:bar-started`;
const DIGEST_RE = /^[0-9a-f]{64}$/;

// One row a run, newest decision first: a second reading of the same pull request (a week after the first) replaces its row, and a list
// that is not one starts again, since a record nobody can read must not hold a class open.
const COMPARE = `-- merge-gate-compare
local rows = {}
local raw = redis.call('GET', KEYS[1])
if raw then
  local ok, kept = pcall(cjson.decode, raw)
  if ok and type(kept) == 'table' then rows = kept end
end
local row = cjson.decode(ARGV[1])
local out = {}
local placed = false
-- One row a pull request: what the gate merged says more of it than what a person did with an earlier run's.
for _, r in ipairs(rows) do
  if type(r) == 'table' and row.change and r.change == row.change and r.merged and not row.merged then return #rows end
end
for _, r in ipairs(rows) do
  if type(r) == 'table' and r.run ~= row.run and not (row.change and r.change == row.change) and type(r.at) == 'number' then
    if not placed and row.at >= r.at then
      table.insert(out, row)
      placed = true
    end
    table.insert(out, r)
  end
end
if not placed then table.insert(out, row) end
while #out > tonumber(ARGV[2]) do table.remove(out) end
redis.call('SET', KEYS[1], cjson.encode(out))
return #out`;

export function makeMergeGateStore({ redis, prefix = MERGE_GATE_PREFIX }) {
	return {
		async record({ key, runId, decision }) {
			if (!KEY_RE.test(key) || !RUN_ID_RE.test(runId)) throw new TypeError("merge gate key or run id out of range");
			return (await redis.eval(RECORD, 2, runKey(runId, prefix), triggerKey(key, prefix), JSON.stringify(decision), decision.at, runId, MERGE_GATE_KEPT_MS, MERGE_GATE_JOURNAL_MAX)) === 1;
		},
		async setReview({ runId, review }) {
			if (!RUN_ID_RE.test(runId) || !/^[0-9a-f]{40}$/.test(review?.head ?? "") || ![null, "approve", "reject"].includes(review.verdict)) throw new TypeError("merge gate review out of range");
			// First write wins: a run has one pinned head and one review, and a later settle of the same review (the pickup's
			// refused hook after the processor's collect) must never change a verdict the gate may already have read.
			return (await redis.set(reviewKey(runId, prefix), JSON.stringify(review), "PX", MERGE_GATE_KEPT_MS, "NX")) === "OK";
		},
		/** A head's review missed (`MISSED`): the new count of its misses, or 0 where the head has a verdict or the mark moved on. */
		async markReviewMissed({ key, after, review }) {
			if (!RUN_ID_RE.test(`${key}:missed`) || !Number.isSafeInteger(after) || after < 0 || !/^[0-9a-f]{40}$/.test(review?.head ?? "") || review.verdict !== null) throw new TypeError("merge gate review miss out of range");
			const miss = JSON.stringify({ v: 1, head: review.head, verdict: null, reason: typeof review.reason === "string" ? review.reason : null, at: review.at });
			return Number(await redis.eval(MISSED, 2, reviewKey(key, prefix), reviewKey(`${key}:missed`, prefix), miss, after, MERGE_GATE_KEPT_MS));
		},
		/** The stored review, or null when there is none or it is not one. A Valkey error throws, so the gate's step retries. */
		async reviewOf(runId) {
			if (!RUN_ID_RE.test(runId)) return null;
			const raw = await redis.get(reviewKey(runId, prefix));
			let review;
			try { review = JSON.parse(raw); } catch { return null; }
			return review !== null && typeof review === "object" && review.v === 1 && /^[0-9a-f]{40}$/.test(review.head ?? "") && [null, "approve", "reject"].includes(review.verdict) ? review : null;
		},
		/** The queue a review's job was put on, or null for one never asked. A Valkey error throws. */
		async placedOf(jobId) {
			return RUN_ID_RE.test(jobId) ? redis.get(placedKey(jobId, prefix)) : null;
		},
		/** Say which queue a review's job goes on, once: the first to say it wins, and every asker gets what stands. */
		async place({ jobId, queue }) {
			if (!RUN_ID_RE.test(jobId) || typeof queue !== "string" || queue === "") throw new TypeError("merge gate review queue out of range");
			await redis.set(placedKey(jobId, prefix), queue, "PX", MERGE_GATE_KEPT_MS, "NX");
			const placed = await redis.get(placedKey(jobId, prefix));
			if (typeof placed !== "string" || placed === "") throw new Error("the review's queue was not kept");
			return placed;
		},
		/** One comparison on a grant's record for a class (merge-bar.mjs `comparedRowOf`): one row a pull request, the newest 50. */
		async compare({ digest, cls, row }) {
			if (!DIGEST_RE.test(digest) || !GRANT_MODE_CLASSES.includes(cls) || !RUN_ID_RE.test(row?.run ?? "") || !Number.isFinite(row.at) || typeof row.same !== "boolean") throw new TypeError("merge gate comparison out of range");
			return redis.eval(COMPARE, 1, comparedKey(digest, cls, prefix), JSON.stringify({ run: row.run, at: row.at, same: row.same, ...(row.merged === true && { merged: true }), ...(typeof row.change === "string" && { change: row.change }) }), MERGE_COMPARED_MAX);
		},
		/** That record, newest first. A Valkey error throws. */
		async comparedOf(digest, cls) {
			return readMergeCompared(redis, digest, cls, { prefix });
		},
		async journal(key) {
			return readMergeGateJournal(redis, key, { prefix });
		},
		async barStarted() {
			return (await redis.exists(barStartedKey(prefix))) === 1;
		},
		/** Mark the grants that merged before there was a bar, then say it was done: a stop in between marks them again, never another set as done. */
		async startBar(digests) {
			for (const digest of digests) await redis.set(beforeBarKey(digest, prefix), "1");
			await redis.set(barStartedKey(prefix), "1", "NX");
		},
		async fromBefore(digest) {
			return DIGEST_RE.test(digest) && (await redis.exists(beforeBarKey(digest, prefix))) === 1;
		},
		async endBefore(digest) {
			return (await redis.del(beforeBarKey(digest, prefix))) === 1;
		},
		/** The stop, `{ by, at }`, or null. A Valkey error throws, so a reader fails closed by its own rule. */
		async stopOf() {
			const raw = await redis.get(stopKey(prefix));
			if (raw === null) return null;
			let d = null;
			try { d = JSON.parse(raw); } catch {}
			return { by: typeof d?.by === "string" && d.by !== "" ? d.by.slice(0, 128) : "unknown", at: Number.isFinite(d?.at) ? d.at : null };
		},
		async setStop({ by, at }) {
			await redis.set(stopKey(prefix), JSON.stringify({ v: 1, by: String(by ?? "unknown").slice(0, 128), at }));
			return true;
		},
		async clearStop() {
			return (await redis.del(stopKey(prefix))) === 1;
		},
		/** The run's decision as it stands, or null. A Valkey error throws. */
		async decisionOf(runId) {
			return readMergeGateDecision(redis, runId, { prefix });
		},
		/** Whether a decision of the trigger `key` merged pull request `number` (issue #1308: who merged a run's work). A Valkey error throws. */
		async mergedBy(key, number) {
			return (await readMergeGateJournal(redis, key, { prefix })).decisions.some((d) => d.outcome === "merged" && d.pullRequest === number);
		},
		async agreement({ runId, person, at }) {
			if (!RUN_ID_RE.test(runId) || !["merged", "closed", "open", "moved"].includes(person)) throw new TypeError("merge gate agreement out of range");
			return (await redis.eval(AGREE, 1, runKey(runId, prefix), person, at)) === 1;
		},
	};
}

/** A grant's record for one class, newest first (issue #1315); a list that is not one is empty, which opens nothing. A Valkey error throws. */
export async function readMergeCompared(redis, digest, cls, { prefix = MERGE_GATE_PREFIX } = {}) {
	if (!DIGEST_RE.test(digest ?? "") || !GRANT_MODE_CLASSES.includes(cls)) return [];
	let rows = null;
	try { rows = JSON.parse(await redis.get(comparedKey(digest, cls, prefix))); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
	return (Array.isArray(rows) ? rows : []).filter((row) => row !== null && typeof row === "object" && Number.isFinite(row.at) && typeof row.same === "boolean");
}

/** A decision read back, or null: held to the shape the gate writes, so a page draws only words it knows. */
export function decisionOf(raw) {
	let d;
	try { d = JSON.parse(raw); } catch { return null; }
	if (d === null || typeof d !== "object" || d.v !== 1 || !["would-merge", "merged", "left", "waiting"].includes(d.outcome)) return null;
	return d;
}

const PERSONS_REASONS = Object.freeze(["class-person", "review-person", "main-fails", "parts-not-ready", "set-partly-merged"]);

/**
 * How a person's verdict reads against the gate's: `agreed`, `disagreed`, or `pending` while the pull request is open, or
 * when it was merged at another head than the one judged (`moved`), which is no verdict on this decision. `none` where the gate had no
 * opinion a person could share: it left the change to one because the grant, the deployment or the reviewer says a person has to look, or because of main (issue #1581) or the other parts of its set (#1319).
 */
export function agreementWord(decision) {
	const person = decision?.agreement?.person;
	if (person !== "merged" && person !== "closed") return "pending";
	if (decision.outcome === "left" && PERSONS_REASONS.includes(decision.reason)) return "none";
	if (decision.outcome === "would-merge") return person === "merged" ? "agreed" : "disagreed";
	if (decision.outcome === "left") return person === "closed" ? "agreed" : "disagreed";
	return "pending";
}

/** The trigger's decisions, newest first, and their counts: read by the console, never written. */
export async function readMergeGateJournal(redis, key, { limit = MERGE_GATE_JOURNAL_MAX, prefix = MERGE_GATE_PREFIX } = {}) {
	if (!KEY_RE.test(key)) return { decisions: [], counts: countsOf([]) };
	const ids = await redis.zrevrange(triggerKey(key, prefix), 0, Math.max(0, Math.min(limit, MERGE_GATE_JOURNAL_MAX) - 1));
	const raws = ids.length === 0 ? [] : await redis.mget(...ids.map((id) => runKey(id, prefix)));
	const decisions = raws.map(decisionOf).filter((d) => d !== null);
	return { decisions, counts: countsOf(decisions) };
}

/** One run's decision, or null. */
export async function readMergeGateDecision(redis, runId, { prefix = MERGE_GATE_PREFIX } = {}) {
	if (!RUN_ID_RE.test(runId ?? "")) return null;
	const raw = await redis.get(runKey(runId, prefix));
	return raw === null ? null : decisionOf(raw);
}

export function countsOf(decisions) {
	const counts = { wouldMerge: 0, merged: 0, left: 0, waiting: 0, agreed: 0, disagreed: 0, pending: 0 };
	for (const d of decisions) {
		if (d.outcome === "would-merge") counts.wouldMerge++;
		else if (d.outcome === "merged") counts.merged++;
		else if (d.outcome === "left") counts.left++;
		else counts.waiting++;
		// A merged pull request has no person's verdict to read (issue #834): it is in no agreement count.
		const word = d.outcome === "waiting" || d.outcome === "merged" ? "none" : agreementWord(d);
		if (word !== "none") counts[word]++;
	}
	return counts;
}
