/** Display-only receiver observations (#775). No request makes a storage command or carries request text here. */
import { DEFER_TIME_MAX_MS } from "./defer-reasons.mjs";
import { FORGE_KINDS } from "./forges.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

/** The forges a record counts: the forge table's own list (issue #824), so a forge added to FORGES is observed,
 * published and read with no edit here. */
export const RECEIVER_FORGES = FORGE_KINDS;
/** The most `forges` entries a record may name. A fixed bound, never this build's forge count: a newer receiver that
 * serves a forge this build does not know names more forges than this build has, and its record must still be read. */
export const RECEIVER_FORGES_MAX = 64;
export const RECEIVER_OUTCOMES = Object.freeze(["queued", "deduplicated", "held", "steered", "accepted", "dropped", "unauthorized", "not-configured", "lookup-failed", "enqueue-failed", "malformed", "error"]);
export const RECEIVER_TAKEN = Object.freeze(RECEIVER_OUTCOMES.slice(0, 5));
export const RECEIVER_REFUSED = Object.freeze(RECEIVER_OUTCOMES.slice(6));
export const RECEIVER_BEAT_MS = 15_000;
export const RECEIVER_TTL_MS = 90_000;
export const RECEIVER_HOSTS_MAX = 64;
export const RECEIVER_MAX_BYTES = 64 * 1024;
export const RECEIVER_LIVE = "receiver:live";
/**
 * What a receiver says it reads beyond the record's v1 core (issue #1126), as `reads` in its record: `dated-start`, the
 * `pi:after:` date labels and dated comments (`deferred-start.mjs`). A receiver that does not name it ignores a date label
 * and queues the job to run now, which doctor warns about. A word this build does not know (a newer receiver's) is
 * dropped on read; an older record without the field reads as reading none of them, which is true of it. Since issue #1359
 * `automation-off` too, an entry switched off in the triggers file: one that does not name it refuses the file, keeps the
 * rules it had and goes on starting what is off, so the console refuses the switch while one is live and doctor names it. A
 * poller's record carries the same words (poller-status.mjs).
 */
export const RECEIVER_READS = Object.freeze(["dated-start", "automation-off"]);
/** The word of a receiver or a poller that reads an automation's switch (issue #1359). */
export const READS_SWITCH = "automation-off";
/** The most `reads` entries a record may carry, and their charset: a fixed bound, never this build's count. */
export const RECEIVER_READS_MAX = 32;
const READ_WORD_RE = /^[a-z][a-z0-9-]{0,31}$/;
/** A record's `reads` as the words this build knows, undefined where the record has none, or null where it is no such list. */
export function readsOf(value) {
	if (value === undefined) return undefined;
	if (!Array.isArray(value) || value.length > RECEIVER_READS_MAX || value.some((w) => typeof w !== "string" || !READ_WORD_RE.test(w))) return null;
	return [...new Set(value.filter((w) => RECEIVER_READS.includes(w)))];
}
/**
 * Whether the `receiver` or the `poller` of one host starts an automation of event `type` on `forge` (null where it has none):
 * a receiver the forges its record says it serves and every watch rule, a poller GitHub's alone, and neither a schedule, which
 * is the worker's.
 */
export function takesIn(what, host, { type, forge }) {
	if (type === "watch") return what === "receiver";
	if (what === "poller") return forge === "github";
	return typeof forge === "string" && Array.isArray(host?.forges) && host.forges.includes(forge);
}
/** Those of `hosts` (a status read's) that are live, do not read the switch and that `starts` says it of, as `<name> (<version>)`. */
export function blindToSwitch(hosts, starts = () => true) {
	return (Array.isArray(hosts) ? hosts : []).filter((h) => starts(h) && nameOk(h?.name) && h.unreadable !== true && !(Array.isArray(h.reads) && h.reads.includes(READS_SWITCH))).map((h) => `${h.name} (${h.version})`);
}
export const receiverKey = (name) => `receiver:h:${name}`;
const HOUR = 3_600_000;
const integer = (n) => Number.isSafeInteger(n) && n >= 0;
const instant = (n) => integer(n) && n <= DEFER_TIME_MAX_MS;
const nameOk = (s) => typeof s === "string" && WORKER_NAME_RE.test(s);
const hourOf = (at) => Math.floor(at / HOUR) * HOUR;
const plainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** A forge's counts in a record that leaves it out: never observed, and zero in each of 24 hours, the newest the hour
 * that holds the record's `at`, or hour 23 for an `at` under 23 hours past the epoch, so no hour falls before the epoch
 * and a rebuilt record parses again (the console parses it twice). */
const unobserved = (at) => {
	const newest = Math.max(hourOf(at), 23 * HOUR);
	return Object.fromEntries(RECEIVER_OUTCOMES.map((word) => [word, { lastAt: null, hours: Array.from({ length: 24 }, (_, i) => [newest - (23 - i) * HOUR, 0]) }]));
};
const safeLog = (log, reason) => { try { log("receiver_status_unavailable", { reason }); } catch {} };

/** The address is classified and discarded. Both IPv4 and IPv6 socket answers occur for localhost. */
export function receiverBind(address) {
	if (typeof address !== "string") return null;
	const value = address.toLowerCase();
	if (["0.0.0.0", "::", "::0"].includes(value)) return "all";
	if (value === "::1" || /^(?:::ffff:)?127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(value)) return "loopback";
	return "address";
}

export function receiverOutcome(status, result) {
	if (status === 202) return RECEIVER_TAKEN.includes(result) ? result : null;
	if (status === 204) return "dropped";
	if (status === 401) return "unauthorized";
	if (status === 404) return "not-configured";
	if ([400, 405, 413, 415].includes(status)) return "malformed";
	if (status === 503) return result === "enqueue-failed" ? "enqueue-failed" : result === "lookup-failed" ? "lookup-failed" : null;
	return status === 500 ? "error" : null;
}

/** At most 24 hours per outcome and one last instant per forge/outcome pair. Reversal cannot resurrect a bucket. */
export function makeReceiverObservations({ now = Date.now } = {}) {
	let newest = hourOf(now());
	const words = Object.fromEntries(RECEIVER_FORGES.map((forge) => [forge, Object.fromEntries(RECEIVER_OUTCOMES.map((word) => [word, { lastAt: null, hours: new Map() }]))]));
	const trim = () => {
		newest = Math.max(newest, hourOf(now()));
		for (const forge of Object.values(words)) for (const value of Object.values(forge)) for (const hour of value.hours.keys()) if (hour < newest - 23 * HOUR) value.hours.delete(hour);
	};
	return {
		observe(forge, status, result) {
			const word = receiverOutcome(status, result);
			if (!RECEIVER_FORGES.includes(forge) || word === null) return;
			trim();
			const at = now();
			const value = words[forge][word];
			value.lastAt = Math.max(value.lastAt ?? 0, at);
			const hour = hourOf(at);
			if (hour >= newest - 23 * HOUR) value.hours.set(hour, Math.min(Number.MAX_SAFE_INTEGER, (value.hours.get(hour) ?? 0) + 1));
		},
		snapshot() {
			trim();
			return Object.fromEntries(RECEIVER_FORGES.map((forge) => [forge, Object.fromEntries(RECEIVER_OUTCOMES.map((word) => [word, { lastAt: words[forge][word].lastAt, hours: Array.from({ length: 24 }, (_, i) => { const at = newest - (23 - i) * HOUR; return [at, words[forge][word].hours.get(at) ?? 0]; }) }]))]));
		},
	};
}

/**
 * Strict rebuilding keeps a planted extension field out of the console and the agent's context.
 *
 * Tolerant across releases both ways, on its forges only (issue #824). A NEWER record may name a forge this build does
 * not know: it is dropped from `forges` and its `deliveries` are never read, so the forges this build knows still
 * show. An OLDER record may leave out a forge this build knows: the release that wrote it did not know that forge,
 * so it served none, and the forge reads as zero counts never observed. A forge the record names as served but whose
 * deliveries it leaves out is no record any release writes, and is refused, as is a malformed entry of a known forge.
 * So `v` stays 1 when a forge is added: another `v` still means a shape this build cannot read.
 */
export function parseReceiverStatus(raw) {
	if (typeof raw !== "string" || Buffer.byteLength(raw) > RECEIVER_MAX_BYTES) return null;
	let d;
	try { d = JSON.parse(raw); } catch { return null; }
	if (!d || d.v !== 1 || !nameOk(d.name) || typeof d.version !== "string" || !/^[0-9A-Za-z.+-]{1,32}$/.test(d.version) || !instant(d.startedAt) || !instant(d.at) || !Number.isInteger(d.port) || d.port < 1 || d.port > 65535 || !["all", "loopback", "address"].includes(d.bind) || !Array.isArray(d.forges) || d.forges.length > RECEIVER_FORGES_MAX || !plainObject(d.deliveries)) return null;
	const forges = [...new Set(d.forges.filter((f) => RECEIVER_FORGES.includes(f)))];
	// Issue #1126: optional, so a record from before it reads as reading nothing; present, it must be a short list of words.
	const reads = readsOf(d.reads);
	if (reads === null) return null;
	const deliveries = {};
	for (const forge of RECEIVER_FORGES) {
		if (!Object.hasOwn(d.deliveries, forge)) {
			if (forges.includes(forge)) return null;
			deliveries[forge] = unobserved(d.at);
			continue;
		}
		deliveries[forge] = {};
		for (const word of RECEIVER_OUTCOMES) {
			// Older v1 receivers could not accept a local signal. Keep their exact absent field readable;
			// an explicitly malformed counter still refuses, as does any older required outcome missing.
			if (word === "accepted" && plainObject(d.deliveries[forge]) && !Object.hasOwn(d.deliveries[forge], word)) {
				deliveries[forge][word] = unobserved(d.at)[word];
				continue;
			}
			const v = d.deliveries[forge]?.[word];
			if (!v || !(v.lastAt === null || instant(v.lastAt)) || !Array.isArray(v.hours) || v.hours.length !== 24 || v.hours.some((r, i) => !Array.isArray(r) || r.length !== 2 || !instant(r[0]) || r[0] % HOUR !== 0 || !integer(r[1]) || i > 0 && r[0] !== v.hours[i - 1][0] + HOUR)) return null;
			deliveries[forge][word] = { lastAt: v.lastAt, hours: v.hours.map(([at, n]) => [at, n]) };
		}
	}
	return { v: 1, name: d.name, version: d.version, startedAt: d.startedAt, at: d.at, port: d.port, bind: d.bind, forges, ...(reads !== undefined ? { reads } : {}), deliveries };
}

function bounded(p, timeoutMs, onTimeout = () => {}) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => { onTimeout(); reject(new Error("timeout")); }, timeoutMs);
		Promise.resolve(p).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
	});
}

/**
 * One page of a display index checked and pruned by its writer: the receiver's and, since issue #970, the poller's
 * (poller-status.mjs), shared so the two cannot prune by different rules. `cursor` is `{ at }`, the rotating SSCAN
 * cursor the caller keeps between beats, moved on as soon as the page is read. At most 256 members of the page are
 * looked at, the writer's own name never. A member goes only while its record key is absent, checked and removed in one
 * script: a separate GET and SREM can erase a peer that republished between them. Throws "index" on an answer of the
 * wrong shape; `closed()` true skips the prune.
 */
export async function pruneLiveIndex(redis, { live, keyOf, self, cursor, closed = () => false }) {
	const indexed = await redis.sscan(live, cursor.at, "COUNT", 64);
	if (!Array.isArray(indexed) || typeof indexed[0] !== "string" || !/^\d{1,20}$/.test(indexed[0]) || !Array.isArray(indexed[1])) throw new Error("index");
	cursor.at = indexed[0];
	const look = indexed[1].slice(0, 256).filter((n) => nameOk(n) && n !== self);
	if (look.length && !closed()) {
		const removed = await redis.eval("local n = 0; for i = 2, #KEYS do if redis.call('EXISTS', KEYS[i]) == 0 then n = n + redis.call('SREM', KEYS[1], ARGV[i - 1]) end end; return n", look.length + 1, live, ...look.map(keyOf), ...look);
		if (!integer(removed)) throw new Error("index");
	}
}

/**
 * The bounded read under a display index, shared by the receiver's reader and, since issue #970, the poller's: read
 * only, live names first. Discovery takes at most four SSCAN pages and 256 names; `names` (already known live hosts) go
 * first, then the rest, sorted, and at most `hostsMax` records are read. One deadline bounds the whole read, discovery
 * and the record commands together. Each record comes with its PTTL, which the caller judges against its own TTL.
 *
 * Returns `{ wanted, rows, complete, more, moreUnknown }`: `rows` is `[{ name, value, ttl }]` in `wanted`'s order, or
 * null when the record commands failed or ran out of time (every wanted name is then unknown). `complete` is false for a
 * discovery that did not finish, an index member that is no name, or names past `hostsMax` (`more` counts those, a
 * floor where `moreUnknown`).
 */
export async function readIndexedRecords(redis, { live, keyOf, names = [], hostsMax, timeoutMs, clock }) {
	const deadline = clock() + timeoutMs;
	// Spent for good once a bound fires. `left <= 0` alone is not enough: the bound's timer and this clock are different
	// clocks, and a timer can fire a fraction of a millisecond before the deadline it was set from, so the next check would
	// still see time left and start the row reads this deadline already ruled out.
	let spent = false;
	const within = (fn) => {
		const left = deadline - clock();
		if (spent || left <= 0) return Promise.reject(new Error("timeout"));
		try { return bounded(fn(), Math.max(1, Math.ceil(left)), () => { spent = true; }); } catch { return Promise.reject(new Error("unavailable")); }
	};
	let complete = true;
	const indexed = [];
	try {
		let cursor = "0";
		for (let page = 0; page < 4; page++) {
			const answer = await within(() => redis.sscan(live, cursor, "COUNT", 64));
			if (!Array.isArray(answer) || typeof answer[0] !== "string" || !/^\d{1,20}$/.test(answer[0]) || !Array.isArray(answer[1])) throw new Error("index");
			cursor = answer[0];
			const room = 256 - indexed.length;
			indexed.push(...answer[1].slice(0, room));
			if (answer[1].length > room) complete = false;
			if (cursor === "0") break;
			if (page === 3 || indexed.length >= 256) { complete = false; break; }
		}
	} catch { complete = false; }
	const known = [...new Set(names.filter(nameOk))].sort();
	const rest = [...new Set(indexed.filter(nameOk))].filter((n) => !known.includes(n)).sort();
	if (indexed.some((n) => !nameOk(n))) complete = false;
	const all = [...known, ...rest];
	const wanted = all.slice(0, hostsMax);
	const more = Math.max(0, all.length - wanted.length);
	const moreUnknown = !complete;
	if (more) complete = false;
	if (!wanted.length) return { wanted, rows: [], complete, more, moreUnknown };
	let values;
	let ttls;
	try {
		[values, ttls] = await within(() => Promise.all([redis.mget(...wanted.map(keyOf)), Promise.all(wanted.map((name) => Promise.resolve().then(() => redis.pttl(keyOf(name))).catch(() => null)))]));
		if (!Array.isArray(values) || values.length !== wanted.length) throw new Error("records");
	} catch { return { wanted, rows: null, complete: false, more, moreUnknown }; }
	return { wanted, rows: wanted.map((name, i) => ({ name, value: values[i], ttl: ttls[i] })), complete, more, moreUnknown };
}

/** A timeout diagnoses the write but never frees its flight: ioredis may still have it queued offline. */
export function makeReceiverPublisher({ client, name, version, port, bind, forges, reads = [], observations, now = Date.now, log = () => {}, timeoutMs = 2000, intervalMs = RECEIVER_BEAT_MS, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
	let closed = false;
	let busy = false;
	let timer = null;
	const prune = { at: "0" };
	const startedAt = now();
	const valid = nameOk(name) && Number.isInteger(port) && port > 0 && port <= 65535 && ["all", "loopback", "address"].includes(bind);
	if (!valid) safeLog(log, "identity-or-socket");
	const beat = () => {
		if (closed || busy || !valid) return;
		busy = true;
		let reported = false;
		const fail = (reason) => { if (!reported) { reported = true; safeLog(log, reason); } };
		const timeout = setTimeout(() => fail("timeout"), timeoutMs);
		timeout.unref?.();
		const work = async () => {
			const redis = await client();
			if (closed) return;
			const record = { v: 1, name, version, startedAt, at: now(), port, bind, forges, ...(reads.length > 0 ? { reads } : {}), deliveries: observations.snapshot() };
			if (!parseReceiverStatus(JSON.stringify(record))) throw new Error("record");
			if (await redis.set(receiverKey(name), JSON.stringify(record), "PX", RECEIVER_TTL_MS) !== "OK") throw new Error("set");
			if (closed) return;
			if (!integer(await redis.sadd(RECEIVER_LIVE, name))) throw new Error("index");
			if (closed) return;
			await pruneLiveIndex(redis, { live: RECEIVER_LIVE, keyOf: receiverKey, self: name, cursor: prune, closed: () => closed });
		};
		Promise.resolve().then(work).catch(() => fail("write")).finally(() => { clearTimeout(timeout); busy = false; });
	};
	return {
		start() { if (closed || timer || !valid) return; beat(); timer = setIntervalFn(beat, intervalMs); timer.unref?.(); },
		beat,
		close() { closed = true; if (timer) clearIntervalFn(timer); timer = null; },
	};
}

/** Read-only, live names first. Incomplete reads cannot prove no receiver or a zero delivery count. */
export async function readReceiverStatus(redis, { names = [], now = Date.now, timeoutMs = 2000, clock = () => performance.now() } = {}) {
	const read = await readIndexedRecords(redis, { live: RECEIVER_LIVE, keyOf: receiverKey, names, hostsMax: RECEIVER_HOSTS_MAX, timeoutMs, clock });
	const { more, moreUnknown } = read;
	if (read.rows === null) return { hosts: read.wanted.map((name) => ({ name, unreadable: true })), complete: false, more, moreUnknown };
	let { complete } = read;
	const hosts = [];
	for (const { name, value, ttl } of read.rows) {
		if (value === null || ttl === -2) continue;
		const record = parseReceiverStatus(value);
		if (!record || record.name !== name || !Number.isInteger(ttl) || ttl < 0 || ttl > RECEIVER_TTL_MS) { hosts.push({ name, unreadable: true }); complete = false; continue; }
		hosts.push({ ...record, ageMs: RECEIVER_TTL_MS - ttl });
	}
	return { hosts, complete, more, moreUnknown };
}

/** Current counts are folded on the reader's clock; a dead process never freezes an old busy hour in view. */
export function receiverForgeFacts(record, forge, now) {
	if (!record?.deliveries?.[forge]) return null;
	const start = hourOf(now) - 23 * HOUR;
	const end = hourOf(now);
	const counts = {};
	const last = (words) => {
		const times = words.map((word) => record.deliveries[forge][word].lastAt).filter((at) => at !== null);
		return times.length ? Math.max(...times) : null;
	};
	for (const word of RECEIVER_OUTCOMES) counts[word] = Math.min(Number.MAX_SAFE_INTEGER, record.deliveries[forge][word].hours.reduce((sum, [at, n]) => sum + (at >= start && at <= end ? n : 0), 0));
	return { counts, lastTaken: last(RECEIVER_TAKEN), lastRefused: last(RECEIVER_REFUSED) };
}
