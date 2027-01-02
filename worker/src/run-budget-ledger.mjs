/**
 * The per-run budget ledger (issue #645, durable runs): a DURABLE record of every dollar hold a run has taken, so a
 * recovered run never reserves, settles or releases the same hold twice, and never releases a hold whose container
 * may still be alive.
 *
 * Why it exists: before #645 a dollar hold (`reserveDollars`'s `{ amountMicros, keys, ledgers }`) lived only in the
 * worker's memory. A worker that crashed between the reservation and the settlement left the hold counted at the
 * floor in every window it touched, which is the money-safe side, but the retry then reserved AGAIN, and nothing
 * anywhere remembered that the first hold existed. A recovery that wanted to release it could not know whether its
 * container was still running and spending under it.
 *
 * One hash per run, `run:budget:<sanitized run id>` (the run mirror's `sanitizeJobId`, so every per-run key of the
 * deployment spells a run the same way), with fields:
 *   - `slot`: "held" once the run's job-count slots are reserved (`claimSlot`), so a recovery carries them instead of
 *     reserving them a second time;
 *   - `seq`: the last container number handed out (`nextSeq`): attempt 1 is 1, attempt 2 is 2, a recovery's first
 *     container the next one. A container number is never reused, so a hold is addressed by it unambiguously;
 *   - `h<seq>`: the hold container `seq` ran under, as JSON, validated before it is written (`validHold`);
 *   - `s<seq>`: that hold's state, `held` and then exactly one of the terminal states `settled`, `released` or
 *     `settled-crashed`. A terminal state never changes again: every transition is one Lua script that moves a hold
 *     only FROM `held` (a compare-and-set, the idiom of dollar-budget.mjs's SETTLE_SCRIPT), so two racing callers
 *     cannot both move it, and nothing can move it back;
 *   - `at`: the injected clock at the last write, for doctor (how stale a ledger is), never for a decision.
 * The hash is PEXPIREd `ttlMs` (35 days by default, past the longest dollar window a hold can sit in: a month) on
 * every write, so a run that never reaches `remove` cannot leave it behind for ever.
 *
 * `settled-crashed` is the one state that needs a word. A crashed attempt's real spend is UNKNOWN: its transcript's
 * usage is agent-writable, so it cannot be trusted to settle down from. Its hold is therefore settled AT THE FLOOR:
 * the window keys already hold the whole reservation, so the settlement is bookkeeping only. Nothing is INCRBY'd and
 * nothing refunded; the state change only records that this hold is finished and must never be released, settled or
 * carried as a remainder by anyone. No settle or release here touches a `budget:usd:*` key: the caller moves the windows
 * (dollar-budget.mjs `settleDollars`, `releaseDollars`) after the move it was licensed by.
 *
 * ONE METHOD DOES touch them (issue #1149): `reserveHold` reserves the hold in its windows AND records it, in one script.
 * Reserving first and recording second left a gap: a worker that died between them left the reservation counted in every
 * window, with no record naming it, so no settle path (each starts from a recorded hold) could ever give it back. A record
 * written first (`reserving`) does not close the gap either: after a crash nobody could tell how many of its windows the
 * reserve had moved. In one script the windows and the record move together or not at all. The window plan (keys, caps,
 * TTLs, the grouping by ledger) is dollar-budget.mjs's (`dollarWindowPlan`), so the per-window rule lives in one place.
 *
 * Every method NEVER throws on a Valkey failure (or on a client that throws synchronously): it logs the error's code
 * (`run_budget_ledger_error`, with the operation, never a run id, a key or a value) and returns `{ error }`, where
 * `error` is a short code. The caller decides; for every write that guards money the decision is an InfraRetry, and
 * the method's JSDoc says which. A bad argument (a seq that is not a positive integer, a hold of the wrong shape) is
 * also returned as `{ error }`, not thrown: the processor turns either into the same never-started retry, and a
 * TypeError escaping a budget path would be retried as an unknown failure instead.
 *
 * `redis` is any ioredis-compatible client with `eval`, `hgetall` and `del`, injected so the error paths are testable
 * with a fake; the transitions themselves are tested against a real Valkey, because the atomicity of the scripts is
 * the whole argument.
 *
 * A SECOND KEY FAMILY (issue #1136, resident segments): `keyPrefix` puts the hashes under another prefix, where the id is
 * used as written rather than through `sanitizeJobId`. A resident's day is `resident:budget:<name>:<YYYY-MM-DD>`, one
 * hash per resident per UTC day, each segment's container one seq, so a resident's key can never be spelled as a run's
 * and a sanitized run id can never collide with a resident's. The states, the scripts and the TTL are the same. A
 * resident's settlement also records what the hold settled at (`c<seq>`, `settleHold`'s `settledMicros`), since the next
 * segment of the same day reserves the day hold less what the earlier ones settled, and the day's `spent` mark when a
 * segment ended on a spent hold, since that day's later segments start with no key whichever process reserves them; a
 * run's settle never passes either, so a run's hash keeps exactly the fields it had. `more` (issue #1906, `renewDay`) is
 * what of the day's settlements a person's ask for a new limit took out of the count; a reader that does not know it
 * counts the day as gone.
 */

import { DOLLAR_CAP_REASON, DOLLAR_KEY_PREFIX, SETTLE_KEY_LUA, dollarWindowPlan } from "./dollar-budget.mjs";
import { sanitizeJobId } from "./run-history.mjs";

/** The key prefix of every run's budget ledger. */
export const RUN_BUDGET_KEY_PREFIX = "run:budget:";
/** The default TTL: 35 days, past a month window (the longest a hold's keys live), refreshed on every write. */
export const RUN_BUDGET_TTL_MS = 35 * 24 * 3600 * 1000;
/**
 * The most window keys a recorded hold may carry (issue #1163, measured): three windows (day, week, month) for each ledger
 * `dollarLedgers` builds, which is at most the four that settle to the job's cost (the deployment's, the repo or folder
 * row's, the project row's and `_other`'s) and one per model row reserved in, at most one per listed model, so
 * 3 x (4 + `MAX_ALLOWED_MODELS`) = 60 for a job with a model list. A resident has no `_other` ledger and at most
 * `RESIDENT_MODELS_MAX` model rows, 3 x (3 + 6) = 27, so every resident fits (a test holds both). It was 16, which a
 * resident with three model rows and every window set already passed (18, and 27 at six), as did any job with six
 * ledgers and every window set. What can still pass it is a job with NO model list, which reserves in every model row of scoped-limits.json: `reserveHold` refuses those
 * windows by name (`too-many-windows`) before anything is reserved, and the processor refuses the job as configuration.
 */
export const RUN_BUDGET_MAX_KEYS = 60;
/** `reserveHold`'s answer for more window keys than a record may carry: nothing reserved, nothing recorded. */
export const RUN_BUDGET_TOO_MANY_WINDOWS = "too-many-windows";
/** A hold's states. `held` is the only one a transition starts from; the other three are terminal. */
export const RUN_BUDGET_STATES = Object.freeze(["held", "settled", "released", "settled-crashed"]);

/** The ledger key of `runId`. */
export function runBudgetKeyFor(runId) {
	return `${RUN_BUDGET_KEY_PREFIX}${sanitizeJobId(runId)}`;
}

/** An id under another key prefix, used as written: letters, digits, `.`, `_`, `:` and `-`, at most 200 characters. */
const PREFIXED_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

// claimSlot: set `slot` only when absent. Returns 1 when this call set it, 0 when it already existed. The TTL is
// refreshed either way: a recovery claiming a carried slot is activity on the run.
const CLAIM_SCRIPT = `local set = redis.call('HSETNX', KEYS[1], 'slot', 'held')
redis.call('HSET', KEYS[1], 'at', ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[1])
return set`;

// Redis's own integer grammar (`isint`), the value INCRBY takes: "0", or an optional minus, a nonzero digit and digits,
// inside the signed 64-bit range, held by length and by comparing the digits as text, since a Lua number is a double.
// Both scripts that move windows read every window they move with it before any write: a script that errors part-way
// keeps the writes it made, so a value INCRBY would refuse must stop it before anything moved.
const ISINT_LUA = `local function isint(v)
	if v == '0' then return true end
	local neg = string.sub(v, 1, 1) == '-'
	local digits = neg and string.sub(v, 2) or v
	if not string.match(digits, '^[1-9]%d*$') then return false end
	if #digits ~= 19 then return #digits < 19 end
	return digits <= (neg and '9223372036854775808' or '9223372036854775807')
end`;

// reserveHold (issue #1149): reserve ARGV[1] in every window and record the hold, or neither. KEYS[1..n] are the windows,
// KEYS[n+1] the ledger; ARGV[2] the seq, ARGV[3] the hold record, ARGV[4] the ledger's TTL and ARGV[5] `at`, then each
// window's cap and TTL in seconds. A seq that already has a state reserves nothing ({2}). Every window is checked against
// its cap BEFORE any is incremented, so a refusal ({0, window, total that would have gone over}) writes nothing and leaves
// nothing to give back; a window whose value INCRBY would refuse (`isint`) errors before any write. A value the grammar
// admits but no cap does (past 2^53) is refused against its cap, so INCRBY never meets a total that would overflow. A
// total equal to the cap fits. The TTL is set on a window's first write only (budget.mjs's set-once idiom, as
// `reserveDollars`). The record is written only when the seq has none: `h<seq>` (the hold JSON), `s<seq>` = held and
// `at`, and the ledger's TTL is refreshed. A seq that already has a state (held or terminal) is never overwritten, since a
// terminal state put back to `held` could be settled a second time. A script runs whole, so two reserves at a window's
// last room cannot both fit.
const RESERVE_SCRIPT = `${ISINT_LUA}
local n = #KEYS - 1
local ledger = KEYS[n + 1]
if redis.call('HEXISTS', ledger, 's' .. ARGV[2]) == 1 then return {2} end
local amount = tonumber(ARGV[1])
for i = 1, n do
	local v = redis.call('GET', KEYS[i])
	local cur = 0
	if v then
		if not isint(v) then return redis.error_reply('ERR value is not an integer or out of range') end
		cur = tonumber(v)
	end
	if cur + amount > tonumber(ARGV[4 + 2 * i]) then return {0, i, cur + amount} end
end
for i = 1, n do
	if redis.call('INCRBY', KEYS[i], ARGV[1]) == amount then redis.call('EXPIRE', KEYS[i], ARGV[5 + 2 * i]) end
end
redis.call('HSET', ledger, 'h' .. ARGV[2], ARGV[3], 's' .. ARGV[2], 'held', 'at', ARGV[5])
redis.call('PEXPIRE', ledger, ARGV[4])
return {1}`;

// releaseHold / settleHold (issue #1156): the hold `held` -> ARGV[2] and every window moved by its own delta, or neither.
// KEYS[1..n] are the hold's windows, KEYS[n+1] the ledger; ARGV[1] the seq, ARGV[2] the state it moves to, ARGV[3] the
// ledger's TTL, ARGV[4] `at`, ARGV[5] what the hold settled at, written as `c<seq>` by exactly the call that moved it
// ('' writes none: a run's settle and every release), ARGV[6] '1' to write the day's `spent` mark, the seq that spent the
// day, in the same step (a resident's segment that ended on a spent hold, issue #1136), then one delta per window. Only
// FROM `held`: HGET of an absent field is false in Lua, never 'held', and a hold that is not held answers {0} with nothing
// written and no window moved, so of two racing calls one moves the hold and its windows and the other neither. Every
// window a delta moves is read before anything is written: a value INCRBY would refuse (`isint`), or one past 18 digits,
// where a delta (a safe integer) could take INCRBY past the signed 64-bit range, errors before any write. Then the record,
// and each window under dollar-budget.mjs's rule (`settle_key`: a missing key skipped and never recreated, a result below
// 0 clamped back to 0, a delta of 0 nothing), whose statuses come back in key order after the 1: {1, s1, ..., sn}.
const HOLD_MOVE_SCRIPT = `${ISINT_LUA}
${SETTLE_KEY_LUA}
local n = #KEYS - 1
local ledger = KEYS[n + 1]
if redis.call('HGET', ledger, 's' .. ARGV[1]) ~= 'held' then return {0} end
for i = 1, n do
	if ARGV[6 + i] ~= '0' then
		local v = redis.call('GET', KEYS[i])
		if v and (not isint(v) or #string.gsub(v, '^%-', '') > 18) then return redis.error_reply('ERR value is not an integer or out of range') end
	end
end
redis.call('HSET', ledger, 's' .. ARGV[1], ARGV[2], 'at', ARGV[4])
if ARGV[5] ~= '' then redis.call('HSET', ledger, 'c' .. ARGV[1], ARGV[5]) end
if ARGV[6] == '1' then redis.call('HSET', ledger, 'spent', ARGV[1]) end
redis.call('PEXPIRE', ledger, ARGV[3])
local out = {1}
for i = 1, n do out[i + 1] = settle_key(KEYS[i], ARGV[6 + i]) end
return out`;

// settleCrashed: every `s<k>` == held with k < ARGV[1] becomes settled-crashed, in ONE script, so two recoveries that
// race see the holds once between them: the second runs after the first has moved them all and finds none. Returns
// the seqs it moved. The pattern is anchored and digits-only, so `slot` and `seq` (which also start with "s") never
// match. Nothing is written, and the TTL is not touched, when no hold moved: a ledger that has expired is not revived.
const CRASHED_SCRIPT = `local flat = redis.call('HGETALL', KEYS[1])
local below = tonumber(ARGV[1])
local moved = {}
for i = 1, #flat, 2 do
	local k = string.match(flat[i], '^s(%d+)$')
	if k and flat[i + 1] == 'held' and tonumber(k) < below then
		redis.call('HSET', KEYS[1], flat[i], 'settled-crashed')
		moved[#moved + 1] = tonumber(k)
	end
end
if #moved > 0 then
	redis.call('HSET', KEYS[1], 'at', ARGV[3])
	redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return moved`;

// nextSeq: HINCRBY and the TTL in one script, so a container number is never handed out on a key with no expiry.
const SEQ_SCRIPT = `local n = redis.call('HINCRBY', KEYS[1], 'seq', 1)
redis.call('HSET', KEYS[1], 'at', ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[1])
return n`;

// renewDay (issue #1906): what a resident's day settled so far stops counting against its day hold, written as `more` in one
// script that looks at the hash as it is then. Only where no hold is `held` (its segment would still spend under the old
// count), the day is not marked `spent` (it was used up, and a person's ask never buys that back), and the amount is above
// what an earlier ask wrote. `moreSeq` is the newest hold of that moment: only a crash after it can take the day again.
// KEYS[1] the ledger; ARGV[1] the amount, ARGV[2] the TTL, ARGV[3] `at`.
const RENEW_SCRIPT = `local flat = redis.call('HGETALL', KEYS[1])
local more, seq = 0, '0'
for i = 1, #flat, 2 do
	if flat[i] == 'spent' then return 0 end
	if flat[i] == 'more' then more = tonumber(flat[i + 1]) or 0 end
	if flat[i] == 'seq' then seq = flat[i + 1] end
	if string.match(flat[i], '^s%d+$') and flat[i + 1] == 'held' then return 0 end
end
if #flat == 0 or tonumber(ARGV[1]) <= more then return 0 end
redis.call('HSET', KEYS[1], 'more', ARGV[1], 'moreSeq', seq, 'at', ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`;

const isSeq = (n) => Number.isSafeInteger(n) && n >= 1;
const isDollarKey = (k) => typeof k === "string" && k.length > DOLLAR_KEY_PREFIX.length + 1 && k.length <= 256 && k.startsWith(`${DOLLAR_KEY_PREFIX}:`);
const isDollarPrefix = (p) => typeof p === "string" && p.length <= 256 && (p === DOLLAR_KEY_PREFIX || p.startsWith(`${DOLLAR_KEY_PREFIX}:`));

/**
 * The hold as it is stored, `{ amountMicros, keys, ledgers? }`, or `null` when `hold` is not the shape
 * `reserveDollars` returns: `amountMicros` a non-negative safe integer, `keys` an array of at most
 * `RUN_BUDGET_MAX_KEYS` distinct `budget:usd:*` keys, and `ledgers`, when present, `[{ keyPrefix, keys }]` whose keys
 * flatten, in order, to exactly `keys` (holdLedgers' grouping). Only those fields are kept: a hold is settled later by
 * exactly these keys, so anything else written beside them would be a field nobody validated.
 *
 * `ledgers` is optional because reserveDollars' zero-amount hold (`{ amountMicros: 0, keys: [] }`) carries none.
 */
export function validHold(hold) {
	if (!hold || typeof hold !== "object" || Array.isArray(hold)) return null;
	const { amountMicros, keys, ledgers } = hold;
	if (!Number.isSafeInteger(amountMicros) || amountMicros < 0) return null;
	if (!Array.isArray(keys) || keys.length > RUN_BUDGET_MAX_KEYS || !keys.every(isDollarKey)) return null;
	if (new Set(keys).size !== keys.length) return null;
	if (ledgers === undefined) return { amountMicros, keys: [...keys] };
	if (!Array.isArray(ledgers) || ledgers.length > RUN_BUDGET_MAX_KEYS) return null;
	const out = [];
	for (const l of ledgers) {
		if (!l || typeof l !== "object" || !isDollarPrefix(l.keyPrefix) || !Array.isArray(l.keys) || l.keys.length === 0) return null;
		out.push({ keyPrefix: l.keyPrefix, keys: [...l.keys] });
	}
	const flat = out.flatMap((l) => l.keys);
	if (flat.length !== keys.length || flat.some((k, i) => k !== keys[i])) return null;
	// Each ledger's keys sit under its own prefix: a hold whose model ledger names a deployment key is not reserveDollars'.
	if (!out.every((l) => l.keys.every((k) => k.startsWith(`${l.keyPrefix}:`)))) return null;
	return { amountMicros, keys: [...keys], ledgers: out };
}

/**
 * Build the ledger. `now` (ms since the epoch) stamps `at`; `ttlMs` is the hash's expiry, refreshed on every write;
 * `log(event, fields)` receives `run_budget_ledger_error` with `{ op, code }` and never a run id, a key or a value.
 * A `ttlMs` that is not a positive safe integer is a wiring defect and throws here, at construction, never per call.
 */
export function makeRunBudgetLedger({ redis, now = Date.now, ttlMs = RUN_BUDGET_TTL_MS, log = () => {}, keyPrefix = RUN_BUDGET_KEY_PREFIX } = {}) {
	if (!Number.isSafeInteger(ttlMs) || ttlMs < 1) throw new TypeError("ttlMs must be a positive safe integer of milliseconds");
	// Issue #1136: another family's prefix ends in `:` and is never inside the runs' own, so no key of it is a run's.
	if (typeof keyPrefix !== "string" || !/^[a-z][a-z0-9-]*(?::[a-z0-9-]+)*:$/.test(keyPrefix) || (keyPrefix !== RUN_BUDGET_KEY_PREFIX && keyPrefix.startsWith(RUN_BUDGET_KEY_PREFIX))) throw new TypeError("keyPrefix must be a key prefix ending in a colon, outside run:budget:");
	const ttl = String(ttlMs);
	const at = () => String(now());
	// The runs' key, byte for byte as before; another family's id is used as written, held to `PREFIXED_ID` (null refuses).
	const keyOf = (id) => (keyPrefix === RUN_BUDGET_KEY_PREFIX ? runBudgetKeyFor(id) : typeof id === "string" && PREFIXED_ID.test(id) ? `${keyPrefix}${id}` : null);

	async function attempt(op, fn) {
		try {
			return { value: await fn() };
		} catch (error) {
			const code = typeof error?.code === "string" ? error.code : "valkey";
			log("run_budget_ledger_error", { op, code });
			return { error: code };
		}
	}

	return {
		/**
		 * Claim the run's job-count slot: "new" when this call claimed it (the caller reserves the job-count ledgers, as
		 * every job did before #645), "carried" when an earlier attempt already had (a recovery skips reserveLedgers:
		 * the slot it would take is the one the crashed attempt is still counted in). `{ error }` on a Valkey fault: the
		 * caller cannot know which, so it reserves nothing and throws a never-started InfraRetry.
		 */
		async claimSlot(runId) {
			const key = keyOf(runId);
			if (key === null) return { error: "bad-id" };
			const r = await attempt("claimSlot", () => redis.eval(CLAIM_SCRIPT, 1, key, ttl, at()));
			if (r.error) return { error: r.error };
			return Number(r.value) === 1 ? "new" : "carried";
		},

		/**
		 * Reserve `amountMicros` in every active window of `ledgers` (dollar-budget.mjs `dollarWindowPlan` at `now`, a Date,
		 * as `reserveDollars` takes it) and record the hold container `seq` runs under as `held`, in one script (issue
		 * #1149). The answers are `reserveDollars`' own, so a caller handles either the same way:
		 *   - `{ allowed: true, hold }`: reserved and recorded (`hold` as the record stores it);
		 *   - `{ allowed: false, reason: "dollar-cap", ledger, window, reservedMicros, capMicros, stranded: 0 }`: the first
		 *     window the amount would take over its cap, and the total it would have reached. Nothing was written, so
		 *     nothing is given back and nothing is stranded;
		 *   - `{ error }` with no hold: nothing was reserved or recorded (`"bad-seq"`, `"bad-amount"`, `"bad-plan"`,
		 *     `"bad-hold"`, `"bad-id"`, or `"exists"`: the seq already has a record, which is left as it was), or
		 *     `{ error: "too-many-windows", windows }` (issue #1163): the windows to reserve are more than a record carries
		 *     (`RUN_BUDGET_MAX_KEYS`), a refusal the caller names, since asking again meets the same windows;
		 *   - `{ error, hold }`: Valkey failed or did not answer, so the script may have run whole or not at all. The caller
		 *     must then treat the hold as maybe recorded: it calls `releaseHold(runId, seq, hold)`, which runs after the
		 *     script on the same connection if the script ran at all, and gives `hold` back in its windows in the same step
		 *     only if it finds the hold held (issue #1156). "not-held" means the script never ran (or someone else finished
		 *     the hold), and nothing is given back.
		 * An amount of 0, or `ledgers` with no active window, reserves in no window and records the hold alone.
		 *
		 * THE ONE WAY A HOLD IS RECORDED (issue #1181): the ledger has no method that records a hold its caller reserved
		 * itself, since a caller that dies between such a reserve and its record leaves a reservation no record names, the
		 * gap issue #1149 closed.
		 */
		async reserveHold(runId, seq, { ledgers, amountMicros, now = new Date() } = {}) {
			if (!isSeq(seq)) return { error: "bad-seq" };
			if (!Number.isSafeInteger(amountMicros) || amountMicros < 0) return { error: "bad-amount" };
			let plan;
			try {
				plan = dollarWindowPlan({ ledgers, amountMicros, now });
			} catch {
				return { error: "bad-plan" };
			}
			// Issue #1163: more windows than a record carries is a determinate answer of its own, never `bad-hold`, so the
			// caller names it rather than reading it as a hold that could not be recorded.
			if (plan.windows.length > RUN_BUDGET_MAX_KEYS) return { error: RUN_BUDGET_TOO_MANY_WINDOWS, windows: plan.windows.length };
			const stored = validHold(plan.hold);
			if (!stored) return { error: "bad-hold" };
			const key = keyOf(runId);
			if (key === null) return { error: "bad-id" };
			const { windows } = plan;
			const r = await attempt("reserveHold", () => redis.eval(RESERVE_SCRIPT, windows.length + 1, ...windows.map((w) => w.key), key, String(amountMicros), String(seq), JSON.stringify(stored), ttl, at(), ...windows.flatMap((w) => [String(w.cap), String(w.ttl)])));
			if (r.error) return { error: r.error, hold: stored };
			const [status, index, total] = Array.isArray(r.value) ? r.value.map(Number) : [];
			if (status === 1) return { allowed: true, hold: stored };
			if (status === 2) return { error: "exists" };
			const refused = status === 0 ? windows[index - 1] : undefined;
			if (refused) return { allowed: false, reason: DOLLAR_CAP_REASON, ledger: refused.ledger, window: refused.window, reservedMicros: total, capMicros: refused.cap, stranded: 0 };
			// A reply this script never gives: whether it ran cannot be read from it.
			return { error: "bad-reply", hold: stored };
		},

		/**
		 * Issue #1156: `held` -> `released` for container `seq`, and every window of `hold` (the hold as recorded, held to
		 * `validHold`) given back its whole `amountMicros`, in ONE script (HOLD_MOVE_SCRIPT), so the hold is never
		 * released while its windows keep it, nor given back while it still reads as held. The answers:
		 *   - `{ moved: true, statuses }`: released and given back, `statuses` one per key of `hold.keys` (0 given back, 1
		 *     missing and skipped, 2 clamped at 0), for the caller to log (dollar-budget.mjs `logSettledKeys`);
		 *   - "not-held": absent or already terminal, so nothing moved and no window was touched: someone else finished it,
		 *     and giving it back again would refund money twice;
		 *   - `{ error }`: refused before Valkey was asked ("bad-seq", "bad-hold", "bad-id"), or Valkey failed or did not
		 *     answer, when the script may have run whole or not at all: either the hold is released and given back, or it is
		 *     still held with its windows keeping it, for a recovery's `settleCrashed` (or a resident's walk) to floor. The
		 *     caller's record then names no window as holding it.
		 */
		async releaseHold(runId, seq, hold) {
			if (!isSeq(seq)) return { error: "bad-seq" };
			const stored = validHold(hold);
			if (!stored) return { error: "bad-hold" };
			return moveHold("releaseHold", runId, seq, "released", stored, stored.keys.map(() => -stored.amountMicros), {});
		},

		/**
		 * Issue #1156: `held` -> `settled` for container `seq`, and every window of `hold` (held to `validHold`) moved by
		 * its own delta, in ONE script (HOLD_MOVE_SCRIPT). `deltas` is one safe integer per key of `hold.keys`, in order:
		 * the job's windows to the job's cost and each model's to its own, less the reservation (dollar-budget.mjs
		 * `holdDeltas`), 0 for a key that keeps it; anything else is `{ error: "bad-deltas" }` and moves nothing. With
		 * `settledMicros` (a resident's segment, issue #1136) the same step records what the hold settled at as `c<seq>`; an
		 * amount that is not a non-negative safe integer is `{ error: "bad-amount" }` and moves nothing. `spent: true` (a
		 * segment that ended on a spent hold) also writes the day's `spent` mark in that step, and only with an amount. A
		 * run's settle passes neither and writes exactly the fields it always did. The answers are `releaseHold`'s.
		 */
		async settleHold(runId, seq, hold, { deltas, settledMicros, spent = false } = {}) {
			if (!isSeq(seq)) return { error: "bad-seq" };
			const stored = validHold(hold);
			if (!stored) return { error: "bad-hold" };
			if (!Array.isArray(deltas) || deltas.length !== stored.keys.length || !deltas.every((d) => Number.isSafeInteger(d))) return { error: "bad-deltas" };
			if (settledMicros !== undefined && (!Number.isSafeInteger(settledMicros) || settledMicros < 0)) return { error: "bad-amount" };
			return moveHold("settleHold", runId, seq, "settled", stored, deltas, { settledMicros, spent: settledMicros !== undefined && spent === true });
		},

		/**
		 * Settle at the floor every hold still `held` below container `belowSeq` (the holds of the run's earlier, crashed
		 * containers), in one atomic script: `{ settled: [seq, ...] }`, ascending, or `{ error }`. Bookkeeping only: the
		 * window keys keep the whole reservation, which is what a crashed attempt of unknown spend is charged.
		 *
		 * The CALLER MUST HAVE CONFIRMED those containers are dead before calling (the same host's boot reaper has
		 * removed them, or the running-jobs check shows none of the run's containers alive). A hold settled here can
		 * never be released, which is the safe direction, but a container still alive under it would keep spending
		 * against a hold that is already closed, and its own settlement would then find it "not-held".
		 *
		 * Exactly once: two recoveries racing each run the script whole, so the second sees the holds already moved and
		 * returns `{ settled: [] }`.
		 */
		async settleCrashed(runId, belowSeq) {
			if (!isSeq(belowSeq)) return { error: "bad-seq" };
			const key = keyOf(runId);
			if (key === null) return { error: "bad-id" };
			const r = await attempt("settleCrashed", () => redis.eval(CRASHED_SCRIPT, 1, key, String(belowSeq), ttl, at()));
			if (r.error) return { error: r.error };
			const settled = (Array.isArray(r.value) ? r.value : []).map(Number).sort((a, b) => a - b);
			return { settled };
		},

		/**
		 * Issue #1906: from now on `micros` of what this resident's day settled stops counting against its day hold
		 * (RENEW_SCRIPT). `{ renewed: true }`; "not-renewed" where a hold is held, the day is marked spent, there is no such
		 * day or an earlier ask wrote as much; or `{ error }`, when it may have been written or not.
		 */
		async renewDay(runId, micros) {
			if (!Number.isSafeInteger(micros) || micros <= 0) return { error: "bad-amount" };
			const key = keyOf(runId);
			if (key === null) return { error: "bad-id" };
			const r = await attempt("renewDay", () => redis.eval(RENEW_SCRIPT, 1, key, String(micros), ttl, at()));
			if (r.error) return { error: r.error };
			return Number(r.value) === 1 ? { renewed: true } : "not-renewed";
		},

		/**
		 * The next container number of the run (attempt 1 is 1, attempt 2 is 2, a recovery's first container the next),
		 * or `{ error }`: the caller cannot record a hold without one, so it throws a never-started InfraRetry before
		 * reserving anything.
		 */
		async nextSeq(runId) {
			const key = keyOf(runId);
			if (key === null) return { error: "bad-id" };
			const r = await attempt("nextSeq", () => redis.eval(SEQ_SCRIPT, 1, key, ttl, at()));
			if (r.error) return { error: r.error };
			const n = Number(r.value);
			return isSeq(n) ? n : { error: "bad-reply" };
		},

		/**
		 * The ledger as `{ slot, seq, at, holds: [{ seq, state, amountMicros }] }` (holds ascending; `slot` null when not
		 * claimed; `amountMicros` null for a hold record that does not parse), `{ absent: true }` when there is none, or
		 * `{ error }`. A hold whose settlement recorded its amount (`c<seq>`, issue #1136) also carries `settledMicros`
		 * (null when that field does not parse), and a resident's day whose hold was spent carries `spent: true` (any
		 * value of the field, so a mark that does not parse still reads as spent); a run's never does. For doctor and
		 * tests, and for a resident's next
		 * reservation, where the lease means one writer per resident; no run's decision reads it, because for a run a read
		 * followed by a write is exactly the race the scripts exist to avoid.
		 */
		async read(runId) {
			const key = keyOf(runId);
			if (key === null) return { error: "bad-id" };
			const r = await attempt("read", () => redis.hgetall(key));
			if (r.error) return { error: r.error };
			const h = r.value && typeof r.value === "object" ? r.value : {};
			if (Object.keys(h).length === 0) return { absent: true };
			const holds = [];
			for (const [field, state] of Object.entries(h)) {
				const m = /^s(\d+)$/.exec(field);
				if (!m) continue;
				const seq = Number(m[1]);
				let amountMicros = null;
				try {
					const parsed = JSON.parse(h[`h${seq}`]);
					if (Number.isSafeInteger(parsed?.amountMicros)) amountMicros = parsed.amountMicros;
				} catch {
					// an unparseable record reads as an unknown amount; doctor says so rather than guessing
				}
				const hold = { seq, state, amountMicros };
				if (Object.hasOwn(h, `c${seq}`)) {
					const settled = Number(h[`c${seq}`]);
					hold.settledMicros = /^(0|[1-9][0-9]*)$/.test(h[`c${seq}`]) && Number.isSafeInteger(settled) ? settled : null;
				}
				holds.push(hold);
			}
			holds.sort((a, b) => a.seq - b.seq);
			const stamp = Number(h.at);
			// Issue #1906: one that does not parse adds nothing, so the day reads as gone.
			const more = /^[1-9][0-9]*$/.test(h.more ?? "") && Number.isSafeInteger(Number(h.more)) ? Number(h.more) : 0;
			return { slot: h.slot ?? null, seq: Number(h.seq) || 0, at: Number.isFinite(stamp) ? stamp : null, holds, ...(Object.hasOwn(h, "spent") ? { spent: true } : {}), ...(more > 0 && { moreMicros: more, moreSeq: Number(h.moreSeq) || 0 }) };
		},

		/** Delete the ledger at the run's final outcome: `{ ok: true }` or `{ error }` (the TTL removes it anyway). */
		async remove(runId) {
			const key = keyOf(runId);
			if (key === null) return { error: "bad-id" };
			const r = await attempt("remove", () => redis.del(key));
			return r.error ? { error: r.error } : { ok: true };
		},
	};

	// The hold's windows first and its ledger last, as RESERVE_SCRIPT takes them; the deltas as text, which INCRBY reads.
	async function moveHold(op, runId, seq, to, stored, deltas, { settledMicros, spent = false }) {
		const key = keyOf(runId);
		if (key === null) return { error: "bad-id" };
		const r = await attempt(op, () => redis.eval(HOLD_MOVE_SCRIPT, stored.keys.length + 1, ...stored.keys, key, String(seq), to, ttl, at(), settledMicros === undefined ? "" : String(settledMicros), spent ? "1" : "0", ...deltas.map(String)));
		if (r.error) return { error: r.error };
		const [moved, ...statuses] = Array.isArray(r.value) ? r.value.map(Number) : [];
		if (moved === 1) return { moved: true, statuses };
		if (moved === 0) return "not-held";
		// A reply this script never gives: whether it ran cannot be read from it.
		return { error: "bad-reply" };
	}
}
