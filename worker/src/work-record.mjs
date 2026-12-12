/**
 * One record per piece of work (issue #1309, `INT-WORK-RECORD`): every run on an issue or a pull request, with its cause,
 * outcome and spend, kept by the worker in Valkey so one place can say where an item stands and what it cost. Part 1
 * writes the runs; the pull request look (`pr-look.mjs`) fills `pr`, `checks`, `review` and `mergeable` later.
 *
 *   work:i:<item>                  the record, JSON, `v` 1, `<item>` as `workItemOf` spells it (`github:acme/web#12`)
 *   work:pr:<item>                 a pull request's join to its issue's record, written by the look (`joinPullRequest`)
 *
 * The record holds no string a stranger chose: references, ids, numbers, closed words and times. The flow is the
 * operator's own name from the triggers file, the reason one of the run record's closed words. No title, no branch,
 * no comment text. Every write is a compare-and-set on the record's `gen`, merged here and written by one script, so
 * two workers ending runs on the same item at once both land, and a record written twice (a lost lock's second
 * record) adds nothing twice: a run's spend counts once per attempt.
 */
import { isForgeKind, semanticItemOf } from "./forges.mjs";
import { meteredMicros } from "./dollar-budget.mjs";
import { WORK_KEPT_MS } from "./retention.mjs";

export const WORK_RECORD_VERSION = 1;
export const WORK_PREFIX = "work:";
/** The newest runs a record lists; an older run's spend stays in `spentMicros` through `spentEarlierMicros`. */
export const WORK_RUNS_KEPT = 50;
/** The attempts one run's spend is counted for: a run is retried at most a few times, so this only bounds a bad writer. */
export const WORK_ATTEMPTS_KEPT = 20;
export const WORK_RECORD_MAX_BYTES = 32 * 1024;
/** Why a run on the item started. `follow-up` is written by part 3's follow-ups only. */
export const WORK_CAUSES = Object.freeze(["start", "answer", "comment", "follow-up", "review", "drive"]);
/** The internal purposes that run on no one's work: a run of one is never listed on an item. */
export const WORK_UNFOLLOWED_PURPOSES = Object.freeze(["zero-touch-grouping", "model-pool-check", "dispatcher-decision", "answer-draft"]);

/**
 * An item's reference, `<forge>:<repo><sep><number>`, the roadmap's spelling (`ROADMAP_REF_RE`), folded to lower case:
 * every forge here treats a repository's path without case, and a webhook may spell it as the repository's page does,
 * so one item must not split into two records. The repository is cut nowhere: a path that does not fit is no item.
 */
export const WORK_ITEM_RE = /^(github|gitlab|forgejo|azure):[^#!\s\p{Cc}\p{Cf}]{1,250}[#!][1-9][0-9]{0,9}$/u;
const RUN_ID_RE = /^[A-Za-z0-9._:@-]{1,200}$/;
const FLOW_RE = /^[A-Za-z0-9._-]{1,64}$/;
const REASON_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const OUTCOMES = new Set(["completed", "policy", "failed"]);

export const workRecordKey = (item, prefix = WORK_PREFIX) => `${prefix}i:${item}`;
export const workAliasKey = (pullRequest, prefix = WORK_PREFIX) => `${prefix}pr:${pullRequest}`;

/** `workItemOf("github", "Acme/Web", { type: "issue", number: 12 })` is `github:acme/web#12`; anything else is null. */
export function workItemOf(kind, repo, target) {
	if (!isForgeKind(kind) || typeof repo !== "string" || repo === "" || target === null || typeof target !== "object") return null;
	if (target.type !== "issue" && target.type !== "pull_request") return null;
	if (!Number.isSafeInteger(target.number) || target.number < 1) return null;
	const item = `${kind}:${semanticItemOf(kind, repo, target)}`.toLowerCase();
	return WORK_ITEM_RE.test(item) ? item : null;
}

/**
 * Why the run started, from the job's own closed fields. An answer's run is checked first: a question's continuation
 * keeps the `matched.type` of the run that asked, and an answer arrives as a comment, so either would otherwise read as
 * the run that started the work or as a comment.
 */
export function causeOf(data) {
	if (data === null || typeof data !== "object") return "start";
	if (data.questionContinuation !== undefined || data.questionAnswer !== undefined || data.approvalRequestId !== undefined || data.parkedReply !== undefined) return "answer";
	// A merge review refused before it resolves is recorded from its raw reference, `kind: "merge-review"`, with no purpose.
	if (data.purpose === "merge-review" || data.kind === "merge-review") return "review";
	if (data.startedBy === "roadmap-drive") return "drive";
	if (data.trigger?.matched?.type === "comment") return "comment";
	return "start";
}

/**
 * What a run record adds to its item, or null when it is on no item: `{ item, pullRequest, run, attempt, micros, final }`.
 * `runId` is the run's, `runIdOf(job)`, so a recovery's `.rN` record lands on the run it continues.
 * `final` is the caller's (`isFinalOutcome`): an attempt the queue retries or a recovery continues is not, and adds its
 * spend without ending the run. A merge review is a local job; its item is the reviewed run's own, so its cost counts
 * where the change is. `pullRequest` is the run's item when that is a pull request, which `noteRun` follows to the
 * issue it joined.
 */
export function workRunOf({ job, record, final, runId }) {
	const data = job?.data ?? {};
	if (record === null || typeof record !== "object") return null;
	if (WORK_UNFOLLOWED_PURPOSES.includes(record.purpose) || WORK_UNFOLLOWED_PURPOSES.includes(data.purpose)) return null;
	let item = null;
	if (data.purpose === "merge-review" || data.kind === "merge-review" || record.purpose === "merge-review") {
		const subject = data.mergeReview?.subject;
		if (subject?.type === "cron") item = workItemOf(subject.kind, subject.repo, { type: "pull_request", number: data.mergeReview?.pullRequest });
		else item = workItemOf(subject?.kind, subject?.repo, subject?.target);
	} else if (data.cron !== true && data.roadmap === undefined) {
		item = workItemOf(data.kind, data.repo, data.target);
	}
	if (item === null) return null;
	if (typeof runId !== "string" || !RUN_ID_RE.test(runId)) return null;
	const micros = record.dollars?.settledMicros ?? meteredMicros(record.tokens?.cost);
	return {
		item,
		pullRequest: data.target?.type === "pull_request" && data.purpose !== "merge-review" ? item : null,
		attempt: attemptKeyOf(record, runId),
		micros: Number.isSafeInteger(micros) && micros >= 0 ? micros : 0,
		final: final === true,
		run: {
			runId,
			flow: typeof record.flow === "string" && FLOW_RE.test(record.flow) ? record.flow : null,
			triggerIndex: Number.isSafeInteger(record.triggerIndex) && record.triggerIndex >= 0 ? record.triggerIndex : null,
			outcome: OUTCOMES.has(record.outcome) ? record.outcome : null,
			reason: typeof record.reason === "string" && REASON_RE.test(record.reason) ? record.reason : null,
			cause: causeOf(data),
			endedAt: Number.isSafeInteger(record.endedAt) ? record.endedAt : typeof record.endedAt === "string" && Number.isFinite(Date.parse(record.endedAt)) ? Date.parse(record.endedAt) : null,
		},
	};
}

/**
 * Which attempt of the run this record is, as the record counts its spend: the attempt number, and for a recovery job
 * (`<runId>.rN`, queued with attempts of its own) its `rN` too, since every recovery's first record is attempt 1 again.
 * Counted by the attempt number alone, a recovery's cost was dropped as an attempt already counted.
 */
export function attemptKeyOf(record, runId) {
	const attempt = Number.isSafeInteger(record?.attempt) && record.attempt >= 1 && record.attempt <= 999 ? record.attempt : 1;
	const jobId = typeof record?.jobId === "string" ? record.jobId : runId;
	if (jobId === runId) return String(attempt);
	const suffix = jobId.startsWith(`${runId}.`) ? jobId.slice(runId.length + 1) : "";
	return `${/^r[0-9]{1,4}$/.test(suffix) ? suffix : "x"}/${attempt}`;
}

/** A new record for `item`, before its first run. */
export function emptyWorkRecord(item, at) {
	return { v: WORK_RECORD_VERSION, gen: 0, item, runs: [], spentMicros: 0, spentEarlierMicros: 0, pr: null, checks: null, review: null, mergeable: null, gate: null, since: at, updatedAt: at, lookedAt: null, closedAt: null };
}

/**
 * `current` with one run record's facts merged in, or `current` itself when they add nothing (the same attempt of a run
 * already counted and already final). Pure, so the compare-and-set loop can run it again on a newer read.
 */
export function mergeWorkRun(current, { run, attempt, micros, final }, at) {
	const runs = current.runs.map((r) => ({ ...r, attempts: [...r.attempts] }));
	let entry = runs.find((r) => r.runId === run.runId);
	if (entry === undefined) {
		entry = { ...run, settledMicros: 0, attempts: [], final: false };
		runs.push(entry);
	}
	const counted = entry.attempts.includes(attempt);
	if (counted && (entry.final || !final)) return current;
	if (!counted && entry.attempts.length < WORK_ATTEMPTS_KEPT) {
		entry.attempts.push(attempt);
		entry.settledMicros += micros;
	}
	// The latest record of a run says how it stands: a retried attempt's outcome until the final record ends it. A final
	// run is never reopened by an attempt's record written after it (a lost lock's late copy).
	if (!entry.final) Object.assign(entry, { outcome: run.outcome, reason: run.reason, endedAt: run.endedAt, final });
	runs.sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
	let spentEarlierMicros = current.spentEarlierMicros;
	for (const dropped of runs.splice(WORK_RUNS_KEPT)) spentEarlierMicros += dropped.settledMicros;
	const spentMicros = runs.reduce((sum, r) => sum + r.settledMicros, spentEarlierMicros);
	return { ...current, runs, spentEarlierMicros, spentMicros, updatedAt: at };
}

/**
 * A stored record, checked: null when it is not one this release can read. A newer version reads as `{ newer: true }`
 * so a reader says so and never shows it as no work.
 */
export function workRecordOf(raw) {
	if (typeof raw !== "string") return null;
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (parsed === null || typeof parsed !== "object" || !Number.isSafeInteger(parsed.v)) return null;
	if (parsed.v > WORK_RECORD_VERSION) return { newer: true };
	if (typeof parsed.item !== "string" || !WORK_ITEM_RE.test(parsed.item) || !Array.isArray(parsed.runs) || !Number.isSafeInteger(parsed.gen)) return null;
	return parsed;
}

// The write: the record moves from the `gen` it was read at to the next, or not at all. KEYS: the record. ARGV: the gen
// read, the record's JSON, the TTL in ms. A `gen` counts only as a whole number from 0 to 2^53 - 1, JavaScript's safe
// integer, so this side and `genOfRaw` read the same gen from any stored value: a string or a fraction is 0 on both.
const WORK_CAS = `-- work-record-cas
local cur = redis.call("GET", KEYS[1])
local gen = 0
if cur then
  local ok, rec = pcall(cjson.decode, cur)
  if ok and type(rec) == "table" and type(rec.gen) == "number" and rec.gen >= 0 and rec.gen <= 9007199254740991 and rec.gen == math.floor(rec.gen) then gen = rec.gen end
  if ok and type(rec) == "table" and tonumber(rec.v) and tonumber(rec.v) > ${WORK_RECORD_VERSION} then return "newer" end
end
if tostring(gen) ~= ARGV[1] then return "stale" end
redis.call("SET", KEYS[1], ARGV[2], "PX", ARGV[3])
return "ok"`;

/**
 * How often a write reads again when another write won the race, before it gives up and says so. Each round only one
 * writer wins, so this is at least the most runs that end on one item at once (a trigger's replicas, at most 8), with
 * a short random wait between rounds so the losers do not meet again on the same read.
 */
const CAS_TRIES = 16;
const CAS_JITTER_MS = 15;

/**
 * `makeWorkStore({ redis, now, prefix })`. `noteRun` is the run hook's write; `read` and `aliasOf` the reads;
 * `joinPullRequest` the look's join of a job's own pull request to its issue. Each answers an outcome word and never
 * throws past a Valkey error, which it returns as `{ error }` so the caller logs a code, never a value.
 */
export function makeWorkStore({ redis, now = Date.now, prefix = WORK_PREFIX }) {
	async function readRaw(item) {
		return workRecordOf(await redis.get(workRecordKey(item, prefix)));
	}
	async function aliasOf(pullRequest) {
		const item = await redis.get(workAliasKey(pullRequest, prefix));
		return typeof item === "string" && WORK_ITEM_RE.test(item) ? item : null;
	}
	return {
		aliasOf,
		/** The record of `item`: `{ record }` (null when there is none), `{ newer: true }`, or `{ error }`. */
		async read(item) {
			if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { error: "item-invalid" };
			try {
				const got = await readRaw(item);
				return got?.newer ? { newer: true } : { record: got };
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * Add one run record's facts to its item's record: "ok", "unchanged" (nothing new), "newer" (a newer release's
		 * record, left as it is), "too-large", "contended" (every try lost a race), or `{ error }`.
		 */
		async noteRun(fact) {
			try {
				const item = fact.pullRequest !== null ? (await aliasOf(fact.pullRequest)) ?? fact.item : fact.item;
				for (let i = 0; i < CAS_TRIES; i++) {
					const at = now();
					const raw = await redis.get(workRecordKey(item, prefix));
					const parsed = workRecordOf(raw);
					if (parsed?.newer) return "newer";
					// A record this release cannot read is replaced, as an unreadable file would be: the runs it held are lost,
					// which the next write says by starting from nothing rather than refusing every write after it.
					const current = parsed ?? emptyWorkRecord(item, at);
					const next = mergeWorkRun(current, fact, at);
					if (next === current) return "unchanged";
					const from = raw === null ? 0 : parsed !== null ? parsed.gen : genOfRaw(raw);
					const text = JSON.stringify({ ...next, gen: from + 1 });
					if (Buffer.byteLength(text) > WORK_RECORD_MAX_BYTES) return "too-large";
					const answer = await redis.eval(WORK_CAS, 1, workRecordKey(item, prefix), String(from), text, String(WORK_KEPT_MS));
					if (answer === "ok" || answer === "newer") return answer;
					await new Promise((resolve) => setTimeout(resolve, 1 + Math.floor(Math.random() * CAS_JITTER_MS)));
				}
				return "contended";
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
		/**
		 * Join a job's own pull request to its issue's record, so a run on the pull request (a review trigger, a comment on
		 * it) is listed with the issue's runs. The look calls this only after its own-pull-request test passed.
		 */
		async joinPullRequest(pullRequest, item) {
			if (!WORK_ITEM_RE.test(pullRequest) || !WORK_ITEM_RE.test(item)) return { error: "item-invalid" };
			try {
				await redis.set(workAliasKey(pullRequest, prefix), item, "PX", WORK_KEPT_MS);
				return "ok";
			} catch (error) {
				return { error: error?.code ?? "valkey" };
			}
		},
	};
}

/** The `gen` of a stored value this release cannot read as a record, so the compare-and-set can still replace it. */
function genOfRaw(raw) {
	try {
		const gen = JSON.parse(raw)?.gen;
		return Number.isSafeInteger(gen) ? gen : 0;
	} catch {
		return 0;
	}
}

/**
 * The run hook (`recordRun` in start.mjs): never awaited by its caller, never throws, logs a code and never a value.
 */
export function makeWorkRecorder({ store, log = () => {} }) {
	return async ({ job, record, final, runId }) => {
		try {
			const fact = workRunOf({ job, record, final, runId });
			if (fact === null) return;
			const answer = await store.noteRun(fact);
			if (answer !== "ok" && answer !== "unchanged") log("work_record_skipped", { runId: fact.run.runId, reason: typeof answer === "string" ? answer : `valkey-${answer?.error ?? "error"}` });
		} catch {
			log("work_record_skipped", { reason: "error" });
		}
	};
}
