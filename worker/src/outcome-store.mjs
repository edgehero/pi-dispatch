/**
 * The outcome records in Valkey (issue #1308, `INT-RUN-OUTCOME`), bounded as the touch index is (touch-state.mjs):
 *
 *   outcome:run:<run id>      one JSON record (outcome-record.mjs), gone when the run's history is;
 *   outcome:index             a sorted set of run ids by when the run ended, at most `OUTCOME_MAX_RUNS`;
 *   outcome:epoch             `since` (when following began), `newest` (the latest run end), `horizon` (the latest the count cut);
 *   outcome:before:<run id>   the branch's tip as the run's container started, kept a week at most (`OUTCOME_BEFORE_MS`);
 *   outcome:due               the looks still to come, each `{ step, subject }`, by when it is due;
 *   outcome:folders:<run id>  which folders its change touched, for 30 days and an operator's page alone (learned.mjs): the record names no path;
 *   outcome:later:<id>        a pattern of theirs a person said Not now to, for as long.
 *
 * Kept in Valkey and nowhere else, as the owner decided: a look runs on any worker, so a file would land on whichever host
 * took it. So a lost index, a record that is gone before its time and a run cut by the count are each a NAMED gap in what the
 * reader covers, never fewer runs.
 *
 * WHY THE LOOKS TO COME ARE NOT DELAYED JOBS. A delayed job waits in the queue's delayed set, which the console lists as work
 * in line and several readers scan up to a bound. A run is looked at for up to 14 days, so a busy fleet would keep hundreds
 * there and push real waiting jobs out of those reads. A look waits here instead and becomes a job when it is due.
 */
import { LEARNED_FOLDERS_MAX, LEARNED_KEPT_MS, folderOk } from "./learned.mjs";
import { OUTCOME_RUN_ID_RE, cleanOutcome, parseOutcome } from "./outcome-record.mjs";

const DAY = 86_400_000;
export const OUTCOME_PREFIX = "outcome";
export const OUTCOME_MAX_RUNS = 30_000;
/** The history's retention, but never more than 92 days; a history kept for good (0) is 92 here. */
export const OUTCOME_MAX_RETENTION_DAYS = 92;
export const OUTCOME_BEFORE_MS = 7 * DAY;
/** The most looks one sweep puts on the queue; the rest are due still at the next. */
export const OUTCOME_SWEEP_MAX = 100;
/** Why the records cover less than was asked, each a word the reader names. */
export const OUTCOME_GAPS = Object.freeze(["outcomes-not-started", "outcomes-index-lost", "outcomes-missing", "outcomes-trimmed", "outcomes-newer", "outcomes-unavailable"]);

export const outcomeKey = (runId, prefix = OUTCOME_PREFIX) => `${prefix}:run:${runId}`;
export const outcomeBeforeKey = (runId, prefix = OUTCOME_PREFIX) => `${prefix}:before:${runId}`;
export const outcomeFoldersKey = (runId, prefix = OUTCOME_PREFIX) => `${prefix}:folders:${runId}`;
export const outcomeLaterKey = (id, prefix = OUTCOME_PREFIX) => `${prefix}:later:${id}`;
const LEARNED_ID_RE = /^[0-9a-f]{16}$/;
export const outcomeTtlMs = (retentionDays = 30) => (Number(retentionDays) > 0 ? Math.min(Number(retentionDays), OUTCOME_MAX_RETENTION_DAYS) : OUTCOME_MAX_RETENTION_DAYS) * DAY;

const INIT = `-- outcome-init
if redis.call('EXISTS', KEYS[1]) == 0 then redis.call('HSET', KEYS[1], 'since', ARGV[1]) end
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`;
// The first record of a run wins, so a record written twice for one end changes nothing; a later end under the same id (a
// redelivery after a lost queue) is another run and takes its place. An epoch that says a run is still in its time
// while the index is gone starts again: it cannot vouch for what was lost.
const CREATE = `-- outcome-create
if redis.call('EXISTS', KEYS[3]) == 0 or (redis.call('EXISTS', KEYS[2]) == 0 and tonumber(redis.call('HGET', KEYS[3], 'newest') or '0') > tonumber(ARGV[7])) then
  redis.call('DEL', KEYS[3]); redis.call('HSET', KEYS[3], 'since', ARGV[1])
end
local prior = redis.call('ZSCORE', KEYS[2], ARGV[2])
if prior and tonumber(prior) >= tonumber(ARGV[3]) and redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('SET', KEYS[1], ARGV[4], 'PX', ARGV[5])
redis.call('ZADD', KEYS[2], ARGV[3], ARGV[2])
redis.call('HSET', KEYS[3], 'newest', math.max(tonumber(redis.call('HGET', KEYS[3], 'newest') or '0'), tonumber(ARGV[3])))
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', '(' .. ARGV[7])
local over = redis.call('ZCARD', KEYS[2]) - tonumber(ARGV[8])
if over > 0 then
  local cut = redis.call('ZRANGE', KEYS[2], 0, over - 1, 'WITHSCORES')
  for i = 1, #cut, 2 do redis.call('DEL', ARGV[9] .. cut[i]) end
  redis.call('HSET', KEYS[3], 'horizon', math.max(tonumber(redis.call('HGET', KEYS[3], 'horizon') or '0'), tonumber(cut[#cut])))
  redis.call('ZREMRANGEBYRANK', KEYS[2], 0, over - 1)
end
redis.call('PEXPIRE', KEYS[2], ARGV[6]); redis.call('PEXPIRE', KEYS[3], ARGV[6])
return 1`;
const SWAP = `-- outcome-swap
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
return 1`;
const READ = `-- outcome-read
return { redis.call('HGETALL', KEYS[2]), redis.call('EXISTS', KEYS[1]), redis.call('ZRANGEBYSCORE', KEYS[1], ARGV[1], '+inf', 'WITHSCORES') }`;
export const OUTCOME_SCRIPTS = Object.freeze({ INIT, CREATE, SWAP, READ });

/** A look as the due set holds it. */
export const dueMember = ({ step, subject }) => JSON.stringify({ step, subject });
const idOk = (runId) => typeof runId === "string" && OUTCOME_RUN_ID_RE.test(runId);
function bounded(task, timeoutMs) {
	let timer;
	return Promise.race([Promise.resolve().then(task), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("outcome-timeout")), timeoutMs); })]).finally(() => clearTimeout(timer));
}

/**
 * The store. Every write and every single read throws when Valkey does not answer, so a step is retried; `readAll` answers
 * what it covers instead, because a page must say so rather than fail.
 */
export function makeOutcomeStore({ redis, now = Date.now, retentionDays = 30, timeoutMs = 2_000, prefix = OUTCOME_PREFIX, maxRuns = OUTCOME_MAX_RUNS }) {
	const ttl = outcomeTtlMs(retentionDays);
	const index = `${prefix}:index`;
	const epoch = `${prefix}:epoch`;
	const due = `${prefix}:due`;
	const ask = (task) => bounded(task, timeoutMs);
	return {
		retentionMs: ttl,
		/** When a record of a run that ended at `endedAt` is gone. */
		expiresAt: (endedAt) => endedAt + ttl,
		async initialize() {
			await ask(() => redis.eval(INIT, 1, epoch, now(), ttl));
		},
		/** Keep a run's record. False when this run's is there already, or its history would be gone by now. */
		async create(value) {
			const record = cleanOutcome(value);
			if (record === null) throw new TypeError("outcome record out of range");
			const endedAt = Date.parse(record.endedAt);
			const left = endedAt + ttl - now();
			if (left <= 0) return false;
			return (await ask(() => redis.eval(CREATE, 3, outcomeKey(record.runId, prefix), index, epoch, now(), record.runId, endedAt, JSON.stringify(record), left, ttl, now() - ttl, maxRuns, `${prefix}:run:`))) === 1;
		},
		/** One run's record: `{ record }`, `{ newer: true }`, or `{ record: null }` for none and for one that does not read. */
		async get(runId) {
			return idOk(runId) ? parseOutcome(await ask(() => redis.get(outcomeKey(runId, prefix)))) : { record: null };
		},
		/** Several runs' records, in order, null for each that is absent or does not read. */
		async getMany(runIds) {
			const ids = runIds.filter(idOk);
			return ids.length === 0 ? [] : (await ask(() => redis.mget(...ids.map((id) => outcomeKey(id, prefix))))).map((raw) => parseOutcome(raw).record ?? null);
		},
		/**
		 * `change(record)` written over the record it was given, tried again when another look wrote in between: the new record,
		 * or null when the record is gone, is a newer release's, or `change` answered null.
		 */
		async update(runId, change) {
			if (!idOk(runId)) return null;
			for (let attempt = 0; attempt < 5; attempt += 1) {
				const raw = await ask(() => redis.get(outcomeKey(runId, prefix)));
				const { record } = parseOutcome(raw);
				if (!record) return null;
				const changed = change(record);
				if (changed === null) return null;
				const next = cleanOutcome(changed);
				if (next === null) throw new TypeError("outcome record out of range");
				if ((await ask(() => redis.eval(SWAP, 1, outcomeKey(runId, prefix), raw, JSON.stringify(next)))) === 1) return next;
			}
			throw new Error("outcome record kept changing");
		},
		/**
		 * The run's container is about to start. True the first time only, so a retried attempt and a recovery keep the tip the
		 * first one started from: what they find on the branch may be the first one's own work.
		 */
		async markStart(runId) {
			return idOk(runId) && (await ask(() => redis.set(outcomeBeforeKey(runId, prefix), JSON.stringify({ v: 1, at: now(), read: "unread", tip: null, requests: 0 }), "PX", OUTCOME_BEFORE_MS, "NX"))) === "OK";
		},
		/** The tip that read gave: `{ read: "tip" | "absent" | "unread", tip, requests }`. */
		async setBefore(runId, { read, tip = null, requests = 0 }) {
			if (!idOk(runId)) return;
			await ask(() => redis.set(outcomeBeforeKey(runId, prefix), JSON.stringify({ v: 1, at: now(), read, tip, requests }), "PX", OUTCOME_BEFORE_MS, "XX"));
		},
		/** `{ at, read, tip, requests }` as the run started, or null when no container of it is known to have. */
		async beforeOf(runId) {
			if (!idOk(runId)) return null;
			const raw = await ask(() => redis.get(outcomeBeforeKey(runId, prefix)));
			try {
				const v = JSON.parse(raw);
				return v !== null && typeof v === "object" && ["tip", "absent", "unread"].includes(v.read) ? { at: Number.isSafeInteger(v.at) ? v.at : null, read: v.read, tip: v.read === "tip" && typeof v.tip === "string" ? v.tip : null, requests: Number.isSafeInteger(v.requests) ? v.requests : 0 } : null;
			} catch { return null; }
		},
		/** Keep which folders a run's change touched (epic #1327). */
		async keepFolders(runId, folders) {
			if (idOk(runId)) await ask(() => redis.set(outcomeFoldersKey(runId, prefix), JSON.stringify(folders.filter(folderOk).slice(0, LEARNED_FOLDERS_MAX)), "PX", LEARNED_KEPT_MS));
		},
		/** The folders of several runs' changes, a map with a run nobody kept any of left out. */
		async foldersOf(runIds) {
			const ids = runIds.filter(idOk);
			const out = new Map();
			for (let from = 0; from < ids.length; from += 500) {
				const part = ids.slice(from, from + 500);
				const rows = await ask(() => redis.mget(...part.map((id) => outcomeFoldersKey(id, prefix))));
				part.forEach((id, i) => {
					try { const list = JSON.parse(rows[i]); if (Array.isArray(list)) out.set(id, list.filter(folderOk).slice(0, LEARNED_FOLDERS_MAX)); } catch { /* one that does not read is one nobody kept */ }
				});
			}
			return out;
		},
		/** A person said Not now to a pattern, for as long as one is counted: whether it is one's id. */
		async sayLater(id) {
			if (!LEARNED_ID_RE.test(id ?? "")) return false;
			await ask(() => redis.set(outcomeLaterKey(id, prefix), String(now()), "PX", LEARNED_KEPT_MS));
			return true;
		},
		async unsayLater(id) {
			if (LEARNED_ID_RE.test(id ?? "")) await ask(() => redis.del(outcomeLaterKey(id, prefix)));
		},
		/** Which of the patterns `ids` a person said Not now to. */
		async laterOf(ids) {
			const asked = ids.filter((id) => LEARNED_ID_RE.test(id));
			if (asked.length === 0) return new Set();
			const rows = await ask(() => redis.mget(...asked.map((id) => outcomeLaterKey(id, prefix))));
			return new Set(asked.filter((_id, i) => rows[i] !== null && rows[i] !== undefined));
		},
		/** A look to come. Its member is the look itself, so asking for one look twice keeps one. */
		async addDue(look, at) {
			await ask(() => redis.zadd(due, at, dueMember(look)));
		},
		/** A look that is on the queue now is due again at `at`, unless it was taken before then. */
		async postponeDue(member, at) {
			await ask(() => redis.zadd(due, "XX", at, member));
		},
		/** The looks due by now, soonest first, as `{ member, step, subject }`; a member that does not read has a null step. */
		async dueNow(limit = OUTCOME_SWEEP_MAX) {
			const members = await ask(() => redis.zrangebyscore(due, "-inf", now(), "LIMIT", 0, limit));
			return members.map((member) => {
				try { const { step, subject } = JSON.parse(member); return { member, step, subject }; } catch { return { member, step: null, subject: null }; }
			});
		},
		async dropDue(member) {
			await ask(() => redis.zrem(due, member));
		},
		/**
		 * Every record kept, and what they cover: `{ records, coverage: { fromMs, partial, reasons } }`. `fromMs` is the instant
		 * from which every followed run's record is here. Never throws: a Valkey that does not answer covers nothing.
		 */
		async readAll() {
			const nothing = { records: [], coverage: { fromMs: now(), partial: true, reasons: ["outcomes-unavailable"] } };
			try {
				const at = now();
				const raw = await ask(() => redis.eval(READ, 2, index, epoch, at - ttl));
				if (!Array.isArray(raw) || !Array.isArray(raw[0]) || !Array.isArray(raw[2])) return nothing;
				const facts = {};
				for (let i = 0; i + 1 < raw[0].length; i += 2) facts[raw[0][i]] = raw[0][i + 1];
				const since = /^\d+$/.test(facts.since ?? "") ? Number(facts.since) : null;
				const reasons = [];
				if (since === null) reasons.push("outcomes-not-started");
				// An epoch that outlived its index is told HERE, before the next run repairs it: an idle fleet would otherwise
				// read what was lost as nothing delivered.
				const lost = Number(raw[1]) !== 1 && Number(facts.newest ?? 0) > at - ttl;
				if (lost) reasons.push("outcomes-index-lost");
				const horizon = Number(facts.horizon) || 0;
				if (horizon > at - ttl) reasons.push("outcomes-trimmed");
				const ids = raw[2].filter((_, i) => i % 2 === 0);
				const ends = raw[2].filter((_, i) => i % 2 === 1).map(Number);
				const records = [];
				let missing = 0;
				let newer = 0;
				for (let from = 0; from < ids.length; from += 500) {
					const rows = await ask(() => redis.mget(...ids.slice(from, from + 500).map((id) => outcomeKey(id, prefix))));
					rows.forEach((row, i) => {
						const got = parseOutcome(row);
						if (got.record) records.push(got.record);
						else if (got.newer) newer += 1;
						// A record goes at the same instant its run leaves the index: one gone a moment before the other is not lost.
						else if (ends[from + i] + ttl > at + 60_000) missing += 1;
					});
				}
				if (missing > 0) reasons.push("outcomes-missing");
				if (newer > 0) reasons.push("outcomes-newer");
				return { records, coverage: { fromMs: Math.max(since ?? at, horizon > 0 ? horizon + 1 : 0, at - ttl, lost ? at : 0), partial: reasons.length > 0, reasons, missing, newer } };
			} catch {
				return nothing;
			}
		},
	};
}
