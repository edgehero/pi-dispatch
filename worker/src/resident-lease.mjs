/**
 * A resident's lease (issue #1136, `DES-RESIDENT-SUPERVISOR`, "The lease, specified fresh"): which worker runs a resident,
 * so that while two workers carrying its `worker` name are both alive, exactly one runs it. Built from two idioms that
 * ship: `canary-lock.mjs` (compare-and-set renew and release on the exact value, and a store that cannot be read never
 * admits) and the generation of `updates.mjs`' `SET_DESIRED` (an `INCR` counter, so every holder's value is new).
 *
 *   `resident:lease:<name>`  a string, `<gen>:<host>:<uuid>`, `PX 30000`, renewed every 5 s by its holder: the fence
 *   `resident:gen:<name>`    an integer, raised by `INCR` in the acquire script, no expiry; safe to lose, since the
 *                            lease value's random part still fences
 *
 * THE SELF-FENCE is the supervisor's, read here: after 15 s with no successful renew (`heldFor` false, half the TTL, so
 * the holder acts while its lease may still be live) it withdraws the resident's credential, stops its container,
 * removes its grants and network, and writes NOTHING else, since a successor may already hold the lease. A renew whose
 * answer is "not yours" makes `heldFor` false at once.
 *
 * FENCED WRITES (`fenced`): a status or segment write runs inside one script that first compares the lease's exact value,
 * so a holder that lost its lease writes nothing, however late its write arrives.
 *
 * Every call is bounded (`boundMs`): the worker's client queues a command against an unreachable server forever
 * (`maxRetriesPerRequest: null`), and a lease whose renew never returns must not hold the supervisor's tick.
 */

import { randomUUID } from "node:crypto";
import { residentNameProblem } from "./container-names.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

export const RESIDENT_LEASE_PREFIX = "resident:lease:";
export const RESIDENT_GEN_PREFIX = "resident:gen:";
/** The lease's life without a renew. */
export const RESIDENT_LEASE_TTL_MS = 30_000;
/** How often the holder renews. */
export const RESIDENT_LEASE_RENEW_MS = 5_000;
/** How long a holder may go without a successful renew before it fences itself: half the TTL. */
export const RESIDENT_SELF_FENCE_MS = 15_000;
/** The bound on one lease call. */
export const RESIDENT_LEASE_BOUND_MS = 2_000;

/** `resident:lease:<name>`, for a name the name rule admits only. */
export function residentLeaseKey(name) {
	if (residentNameProblem(name) !== null) throw new TypeError("residentLeaseKey: not a resident name");
	return `${RESIDENT_LEASE_PREFIX}${name}`;
}

/** `resident:gen:<name>`, for a name the name rule admits only. */
export function residentGenKey(name) {
	if (residentNameProblem(name) !== null) throw new TypeError("residentGenKey: not a resident name");
	return `${RESIDENT_GEN_PREFIX}${name}`;
}

// The acquire, one script: the lease held answers who holds it; otherwise the generation rises and the lease is set.
const ACQUIRE = `local held = redis.call('GET', KEYS[1])
if held then return {0, held} end
local gen = redis.call('INCR', KEYS[2])
local value = tostring(gen) .. ':' .. ARGV[1] .. ':' .. ARGV[2]
if not redis.call('SET', KEYS[1], value, 'PX', ARGV[3], 'NX') then return {0, ''} end
return {1, value}`;
const RENEW = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) else return 0 end";
const RELEASE = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";
/**
 * The fence every fenced write runs behind: the lease's exact value first, then the caller's body as a function, so the
 * reply says which happened (`{0}` fenced, `{1, result}` written) whatever the body returns.
 */
const fencedScript = (body) => `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return {0} end
local function body()
${body}
end
return {1, body()}`;

/** A lease value read back: `{ generation, host, token }`, or null for anything that is not one. */
export function parseLeaseValue(value) {
	if (typeof value !== "string") return null;
	const m = /^([1-9][0-9]{0,15}):([A-Za-z0-9._-]{1,64}):([A-Za-z0-9-]{1,64})$/.exec(value);
	if (!m || !WORKER_NAME_RE.test(m[2]) || !Number.isSafeInteger(Number(m[1]))) return null;
	return { generation: Number(m[1]), host: m[2], token: m[3] };
}

/** `promise`'s answer, or a rejection once `ms` have passed; the timer is cleared when the answer comes. */
function bounded(promise, ms) {
	let timer;
	return Promise.race([
		Promise.resolve(promise).finally(() => clearTimeout(timer)),
		new Promise((_resolve, reject) => {
			timer = setTimeout(() => reject(Object.assign(new Error(`no answer in ${ms} ms`), { code: "ETIMEDOUT" })), ms);
		}),
	]);
}

const codeOf = (error) => (typeof error?.code === "string" ? error.code : "error");

/**
 * Who holds `name`'s lease now: `{ generation, host, token }`, null when nobody does, or `{ unreadable: code }` when
 * Valkey did not answer. A read for the CLI and the console; it fences nothing.
 */
export async function readResidentLease(redis, name, { boundMs = RESIDENT_LEASE_BOUND_MS } = {}) {
	try {
		const value = await bounded(redis.get(residentLeaseKey(name)), boundMs);
		return value === null ? null : parseLeaseValue(value) ?? { unreadable: "malformed" };
	} catch (error) {
		return { unreadable: codeOf(error) };
	}
}

/**
 * One worker's lease on one resident. `redis` is an ioredis-shaped client (`eval(script, numKeys, ...keysAndArgs)`),
 * `name` a resident's name, `host` this worker's name, `token` the value's random part (a fresh uuid by default), `now`
 * the clock `heldFor` reads.
 *
 *   acquire()  `{ held: true, value, generation }`; `{ held: false, holder }` when another value holds it (`holder` is
 *              `parseLeaseValue`'s, or null for a value that is none); `{ held: false, unreadable: code }` when Valkey
 *              did not answer, which never admits. Acquiring again while this lease holds a value answers that value
 *              without asking Valkey: a holder keeps its lease by `renew`, and asks `heldFor` whether it still may act.
 *   renew()    `{ ok: true }`; `{ ok: false, lost: true }` when the value is no longer this one (expired, or another's);
 *              `{ ok: false, lost: false, unreadable: code }` when Valkey did not answer. Only a success moves the
 *              time `heldFor` counts from.
 *   release()  `{ ok: true }` when this value was deleted; `{ ok: false }` when it was not this one's (or not answered).
 *              Either way this lease holds nothing after it.
 *   fenced(body, keys, args)  runs `body` (Lua, a function body that `return`s) behind the fence: KEYS[1] and ARGV[1] are
 *              the lease's, so the body's own keys start at KEYS[2] and its args at ARGV[2]. `{ ok: true, result }`, or
 *              `{ ok: false, fenced: true }` when the lease is not this value, or `{ ok: false, unreadable: code }`.
 *   heldFor(ms) whether this lease is held and its last success (acquire or renew) is younger than `ms` (the self-fence
 *              window, 15 s by default). False once lost or released.
 *   value(), generation()  the value held, or null.
 */
export function makeResidentLease({ redis, name, host, ttlMs = RESIDENT_LEASE_TTL_MS, token = randomUUID(), now = () => Date.now(), boundMs = RESIDENT_LEASE_BOUND_MS }) {
	const leaseKey = residentLeaseKey(name);
	const genKey = residentGenKey(name);
	if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) throw new TypeError("makeResidentLease: host must be a worker name");
	if (typeof token !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(token)) throw new TypeError("makeResidentLease: token must be 1 to 64 letters, digits or dashes");
	if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw new TypeError("makeResidentLease: ttlMs must be a positive integer");
	let held = null; // the value this lease holds, or null
	let confirmedAt = null; // when an acquire or a renew last succeeded
	const call = (script, keys, args) => bounded(redis.eval(script, keys.length, ...keys, ...args), boundMs);
	return {
		key: leaseKey,
		async acquire() {
			if (held !== null) return { held: true, value: held, generation: parseLeaseValue(held).generation };
			let reply;
			try {
				reply = await call(ACQUIRE, [leaseKey, genKey], [host, token, String(ttlMs)]);
			} catch (error) {
				return { held: false, unreadable: codeOf(error) };
			}
			if (!Array.isArray(reply)) return { held: false, unreadable: "malformed" };
			const [won, value] = reply;
			if (Number(won) === 1 && parseLeaseValue(value) !== null) {
				held = value;
				confirmedAt = now();
				return { held: true, value, generation: parseLeaseValue(value).generation };
			}
			return { held: false, holder: parseLeaseValue(value) };
		},
		async renew() {
			if (held === null) return { ok: false, lost: true };
			let reply;
			try {
				reply = await call(RENEW, [leaseKey], [held, String(ttlMs)]);
			} catch (error) {
				return { ok: false, lost: false, unreadable: codeOf(error) };
			}
			if (Number(reply) === 1) {
				confirmedAt = now();
				return { ok: true };
			}
			held = null;
			confirmedAt = null;
			return { ok: false, lost: true };
		},
		async release() {
			const value = held;
			held = null;
			confirmedAt = null;
			if (value === null) return { ok: false };
			try {
				return { ok: Number(await call(RELEASE, [leaseKey], [value])) === 1 };
			} catch {
				// A release that did not answer leaves the lease to expire on its own, inside the TTL.
				return { ok: false };
			}
		},
		async fenced(body, keys = [], args = []) {
			if (held === null) return { ok: false, fenced: true };
			let reply;
			try {
				reply = await call(fencedScript(body), [leaseKey, ...keys], [held, ...args.map(String)]);
			} catch (error) {
				return { ok: false, unreadable: codeOf(error) };
			}
			if (Array.isArray(reply) && Number(reply[0]) === 1) return { ok: true, result: reply.length > 1 ? reply[1] : null };
			return { ok: false, fenced: true };
		},
		heldFor(ms = RESIDENT_SELF_FENCE_MS) {
			return held !== null && confirmedAt !== null && now() - confirmedAt < ms;
		},
		value: () => held,
		generation: () => (held === null ? null : parseLeaseValue(held).generation),
	};
}
