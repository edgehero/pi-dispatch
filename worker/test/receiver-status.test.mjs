import assert from "node:assert/strict";
import { test } from "node:test";
import { makeReceiverObservations, makeReceiverPublisher, parseReceiverStatus, pruneLiveIndex, readIndexedRecords, readReceiverStatus, receiverBind, receiverForgeFacts, receiverKey, receiverOutcome, RECEIVER_FORGES, RECEIVER_FORGES_MAX, RECEIVER_MAX_BYTES, RECEIVER_OUTCOMES, RECEIVER_LIVE, RECEIVER_TTL_MS } from "../src/receiver-status.mjs";
import { FORGE_KINDS } from "../src/forges.mjs";
import { DEFER_TIME_MAX_MS } from "../src/defer-reasons.mjs";

const AT = Date.UTC(2026, 10, 1, 12, 30);
const HOUR = 3_600_000;
const tick = () => new Promise((resolve) => setImmediate(resolve));
const record = (name = "mini1", at = AT) => ({ v: 1, name, version: "4.3.1", startedAt: at - 60_000, at, port: 3000, bind: "all", forges: ["github"], deliveries: makeReceiverObservations({ now: () => at }).snapshot() });
function redisFake() {
	const values = new Map(); const members = new Set(); const calls = [];
	return { values, members, calls,
		async set(k, value, px, ttl) { calls.push(["set", k, px, ttl]); values.set(k, value); return "OK"; },
		async sadd(_, name) { calls.push(["sadd", name]); members.add(name); return 1; },
		async sscan(_, cursor) { calls.push(["sscan", cursor]); return ["0", [...members]]; },
		async mget(...keys) { calls.push(["mget", ...keys]); return keys.map((k) => values.get(k) ?? null); },
		async pttl(k) { calls.push(["pttl", k]); return values.has(k) ? 89_000 : -2; },
		async srem(_, ...names) { calls.push(["srem", ...names]); for (const n of names) members.delete(n); },
		async eval(_script, n, _index, ...args) { calls.push(["eval"]); let removed = 0; for (let i = 0; i < n - 1; i++) if (!values.has(args[i])) { removed += members.delete(args[n - 1 + i]) ? 1 : 0; } return removed; },
	};
}

test("closed response mapping distinguishes every accepted/refused word without reading content (#775)", () => {
	for (const word of ["queued", "deduplicated", "held", "steered", "accepted"]) assert.equal(receiverOutcome(202, word), word);
	for (const [code, expected] of [[204, "dropped"], [401, "unauthorized"], [404, "not-configured"], [400, "malformed"], [405, "malformed"], [413, "malformed"], [415, "malformed"], [500, "error"]]) assert.equal(receiverOutcome(code), expected);
	assert.equal(receiverOutcome(503, "lookup-failed"), "lookup-failed");
	assert.equal(receiverOutcome(503, "enqueue-failed"), "enqueue-failed");
	for (const [code, word] of [[202, "sentinel"], [503, "sentinel"], [200, "queued"]]) assert.equal(receiverOutcome(code, word), null);
});

test("24 UTC-hour buckets roll over, idle away and remain bounded across reversal and floods (#775)", () => {
	let at = AT; const now = () => at;
	const obs = makeReceiverObservations({ now });
	for (let i = 0; i < 10_000; i++) obs.observe("github", 401);
	const before = obs.snapshot();
	assert.equal(before.github.unauthorized.hours.length, 24);
	assert.equal(receiverForgeFacts({ deliveries: before }, "github", now()).counts.unauthorized, 10_000);
	at += 24 * HOUR;
	assert.equal(receiverForgeFacts({ deliveries: obs.snapshot() }, "github", now()).counts.unauthorized, 0);
	assert.equal(obs.snapshot().github.unauthorized.lastAt, AT, "last events are independent of the bucket window");
	at = AT;
	obs.observe("github", 401);
	assert.equal(obs.snapshot().github.unauthorized.hours.reduce((n, r) => n + r[1], 0), 0, "an expired hour is not resurrected when the clock reverses");
	assert.ok(Object.values(obs.snapshot()).every((forge) => Object.values(forge).every((word) => word.hours.length === 24)));
});

test("epoch-zero last taken/refused times survive an expired count window; only null means absent (#775)", () => {
	let at = 0;
	const observations = makeReceiverObservations({ now: () => at });
	observations.observe("github", 202, "queued");
	observations.observe("gitlab", 404);
	at = 25 * HOUR;
	const parsed = parseReceiverStatus(JSON.stringify({ ...record("mini1", at), startedAt: 0, deliveries: observations.snapshot() }));
	assert.ok(parsed, "zero is allowed by the published timestamp contract");
	const github = receiverForgeFacts(parsed, "github", at);
	assert.equal(github.counts.queued, 0);
	assert.equal(github.lastTaken, 0);
	assert.equal(github.lastRefused, null);
	const gitlab = receiverForgeFacts(parsed, "gitlab", at);
	assert.equal(gitlab.counts["not-configured"], 0);
	assert.equal(gitlab.lastRefused, 0);
	assert.equal(gitlab.lastTaken, null);
	const empty = receiverForgeFacts(parsed, "forgejo", at);
	assert.equal(empty.lastTaken, null);
	assert.equal(empty.lastRefused, null);
});

test("the record reader rebuilds all fields and refuses newer versions, bad dates, missing counts and excessive bytes (#775)", () => {
	const r = record();
	const parsed = parseReceiverStatus(JSON.stringify({ ...r, address: "PRIVATE_ADDRESS", body: "PRIVATE_BODY" }));
	assert.deepEqual(parsed, r);
	for (const bad of [{ ...r, v: 2 }, { ...r, version: 1 }, { ...r, at: Number.MAX_SAFE_INTEGER }, { ...r, name: "a/b" }, { ...r, deliveries: {} }]) assert.equal(parseReceiverStatus(JSON.stringify(bad)), null);
	assert.equal(parseReceiverStatus(" ".repeat(65537)), null);
});

// Issue #824: the record's forges are the forge table's, and a record of another release is read across a forge one of
// the two does not know. A widened list stands in for that release: `[...FORGE_KINDS, "bitbucket"]` is a newer one.
// `n` deliveries of every word in the newest hour, or in each of the 24 with `every`.
const HOURS = (at, n = 0, every = false) => Array.from({ length: 24 }, (_, i) => [Math.floor(at / HOUR) * HOUR - (23 - i) * HOUR, every || i === 23 ? n : 0]);
const written = (forges, at = AT, n = 0, every = false) => ({ v: 1, name: "mini1", version: "9.0.0", startedAt: at - 60_000, at, port: 3000, bind: "all", forges, deliveries: Object.fromEntries(forges.map((forge) => [forge, Object.fromEntries(RECEIVER_OUTCOMES.map((word) => [word, { lastAt: n ? at : null, hours: HOURS(at, n, every) }]))])) });
const reparsed = (parsed) => parseReceiverStatus(JSON.stringify(parsed));

test("the record's forges are FORGE_KINDS itself, and each is observed, published and read on its own (#824)", () => {
	assert.equal(RECEIVER_FORGES, FORGE_KINDS, "the forge table's own list, not a copy of it");
	for (const kind of FORGE_KINDS) {
		const observations = makeReceiverObservations({ now: () => AT });
		observations.observe(kind, 202, "queued");
		const parsed = parseReceiverStatus(JSON.stringify({ ...record(), forges: [kind], deliveries: observations.snapshot() }));
		assert.deepEqual(parsed?.forges, [kind], `${kind}: a record serving it is read`);
		for (const forge of FORGE_KINDS) assert.equal(receiverForgeFacts(parsed, forge, AT).counts.queued, forge === kind ? 1 : 0, `${kind}: ${forge}`);
	}
	assert.deepEqual(parseReceiverStatus(JSON.stringify(written(FORGE_KINDS)))?.forges, [...FORGE_KINDS]);
});

test("a newer record naming a forge this build does not know is read, that forge and its counts dropped (#824)", () => {
	const newer = written([...FORGE_KINDS, "bitbucket"], AT, 2);
	const parsed = parseReceiverStatus(JSON.stringify(newer));
	assert.ok(parsed, "a forge added in a later release does not make its record unreadable here");
	assert.deepEqual(parsed.forges, [...FORGE_KINDS]);
	assert.deepEqual(Object.keys(parsed.deliveries), [...FORGE_KINDS]);
	for (const forge of FORGE_KINDS) assert.equal(receiverForgeFacts(parsed, forge, AT).counts.queued, 2, forge);
	assert.deepEqual(reparsed(parsed), parsed, "the console parses a rebuilt record again");
	// The bound on the raw list is fixed, so a newer receiver may name more forges than this build has.
	const many = Array.from({ length: RECEIVER_FORGES_MAX - FORGE_KINDS.length }, (_, i) => `forge${i}`);
	assert.deepEqual(parseReceiverStatus(JSON.stringify({ ...written(FORGE_KINDS), forges: [...FORGE_KINDS, ...many] }))?.forges, [...FORGE_KINDS]);
	assert.equal(parseReceiverStatus(JSON.stringify({ ...written(FORGE_KINDS), forges: [...FORGE_KINDS, ...many, "one-more"] })), null, "past the fixed bound");
	// An entry that is no forge name is dropped like an unknown forge, and a repeat is read once.
	assert.deepEqual(parseReceiverStatus(JSON.stringify({ ...written(FORGE_KINDS), forges: [FORGE_KINDS[1], 7, null, FORGE_KINDS[1], { x: 1 }, FORGE_KINDS[0]] }))?.forges, [FORGE_KINDS[1], FORGE_KINDS[0]]);
	// Six forges fit the byte bound at their largest values and seven do not, so a release that brings the table to seven
	// forges must keep its record within the bound or raise `v`.
	const largest = (n) => ({ ...written([...FORGE_KINDS, "forge-a", "forge-b", "forge-c", "forge-d", "forge-e", "forge-f", "forge-g"].slice(0, n), DEFER_TIME_MAX_MS, Number.MAX_SAFE_INTEGER, true), name: "a".repeat(64), version: "1".repeat(32), port: 65535, bind: "loopback" });
	assert.ok(Buffer.byteLength(JSON.stringify(largest(6))) <= RECEIVER_MAX_BYTES, "six forges at their largest fit");
	assert.ok(parseReceiverStatus(JSON.stringify(largest(6))));
	assert.ok(Buffer.byteLength(JSON.stringify(largest(7))) > RECEIVER_MAX_BYTES, "seven do not");
});

test("an older record that leaves out a forge this build knows reads it as zero counts, never observed, and a served one left out is refused (#824)", () => {
	for (const missing of FORGE_KINDS) {
		const known = FORGE_KINDS.filter((kind) => kind !== missing);
		const parsed = parseReceiverStatus(JSON.stringify(written(known, AT, 3)));
		assert.ok(parsed, `${missing}: a record of a release without it is read`);
		assert.deepEqual(parsed.forges, known);
		assert.deepEqual(Object.keys(parsed.deliveries), [...FORGE_KINDS], `${missing}: every forge this build knows has counts`);
		const facts = receiverForgeFacts(parsed, missing, AT);
		assert.ok(Object.values(facts.counts).every((n) => n === 0), `${missing}: zero counts`);
		assert.equal(facts.lastTaken, null); assert.equal(facts.lastRefused, null);
		for (const kind of known) assert.equal(receiverForgeFacts(parsed, kind, AT).counts.queued, 3, `${missing}: ${kind} keeps its counts`);
		assert.deepEqual(reparsed(parsed), parsed, `${missing}: the console parses a rebuilt record again`);
	}
	// Near the epoch the zero hours still start at it, so the rebuilt record parses again.
	const early = parseReceiverStatus(JSON.stringify({ ...written([], HOUR), startedAt: 0 }));
	assert.ok(early && reparsed(early), "a record from the epoch's first day");
	// No release writes a forge as served and leaves out its counts, so that, a malformed entry of a known forge and
	// deliveries that is no object are still refused.
	const r = written(FORGE_KINDS);
	const without = (forge) => ({ ...r, deliveries: Object.fromEntries(Object.entries(r.deliveries).filter(([f]) => f !== forge)) });
	for (const forge of FORGE_KINDS) assert.equal(parseReceiverStatus(JSON.stringify(without(forge))), null, `${forge}: served, so its counts were written`);
	const word = RECEIVER_OUTCOMES[0];
	for (const entry of [null, [], "x", {}, { ...r.deliveries[FORGE_KINDS[0]], [word]: { lastAt: null, hours: HOURS(AT).slice(1) } }, { ...r.deliveries[FORGE_KINDS[0]], [word]: { lastAt: -1, hours: HOURS(AT) } }]) {
		assert.equal(parseReceiverStatus(JSON.stringify({ ...r, forges: [], deliveries: { ...r.deliveries, [FORGE_KINDS[0]]: entry } })), null, JSON.stringify(entry)?.slice(0, 60));
	}
	for (const deliveries of [undefined, null, [], "x", 7]) assert.equal(parseReceiverStatus(JSON.stringify({ ...r, forges: [], deliveries })), null, String(deliveries));
	// A newer forge's entry is never read, so its shape is that release's business.
	assert.ok(parseReceiverStatus(JSON.stringify({ ...r, deliveries: { ...r.deliveries, bitbucket: "any shape" } })));
});

test("only a closed bind word leaves the listening socket (#775)", () => {
	for (const [address, expected] of [["0.0.0.0", "all"], ["::", "all"], ["::1", "loopback"], ["127.4.5.6", "loopback"], ["::ffff:127.0.0.1", "loopback"], ["192.0.2.1", "address"]]) assert.equal(receiverBind(address), expected);
	assert.equal(receiverBind(undefined), null);
});

test("publisher writes whole JSON with expiry, indexes it, prunes only bounded expired observations and stops (#775)", async () => {
	const redis = redisFake(); redis.members.add("expired");
	let every; let unref = 0; let cleared = 0;
	const publisher = makeReceiverPublisher({ client: () => redis, ...record(), observations: makeReceiverObservations({ now: () => AT }), now: () => AT, setIntervalFn: (fn) => { every = fn; return { unref: () => unref++ }; }, clearIntervalFn: () => cleared++ });
	publisher.start(); await tick();
	assert.deepEqual(redis.calls[0], ["set", receiverKey("mini1"), "PX", 90_000]);
	assert.ok(parseReceiverStatus(redis.values.get(receiverKey("mini1"))));
	assert.equal(redis.members.has("mini1"), true); assert.equal(redis.members.has("expired"), false);
	assert.equal(unref, 1);
	publisher.close(); every(); await tick();
	assert.equal(cleared, 1); assert.equal(redis.calls.filter((c) => c[0] === "set").length, 1);
});

test("a timed out client stays one actual flight; close prevents a late connection from publishing (#775)", async () => {
	let release; let asked = 0; const logs = [];
	const client = new Promise((resolve) => { release = resolve; });
	const publisher = makeReceiverPublisher({ client: () => { asked++; return client; }, ...record(), observations: makeReceiverObservations({ now: () => AT }), now: () => AT, timeoutMs: 5, log: (event, fields) => logs.push({ event, ...fields }) });
	publisher.beat(); await new Promise((resolve) => setTimeout(resolve, 12));
	publisher.beat(); publisher.beat();
	assert.equal(asked, 1); assert.deepEqual(logs, [{ event: "receiver_status_unavailable", reason: "timeout" }]);
	const redis = redisFake(); publisher.close(); release(redis); await tick();
	assert.deepEqual(redis.calls, []);
});

test("invalid identities and throwing sinks never construct a client or throw (#775)", () => {
	let calls = 0;
	const p = makeReceiverPublisher({ client: () => { calls++; throw new Error("PRIVATE"); }, ...record("bad/name"), observations: {}, log: () => { throw new Error("sink"); }, now: () => AT });
	p.start(); p.beat(); p.close(); assert.equal(calls, 0);
});

test("close after SET prevents a late SADD; rejected writes expose no error values (#775)", async () => {
	let finish; const redis = redisFake(); redis.set = () => new Promise((resolve) => { finish = resolve; });
	const p = makeReceiverPublisher({ client: () => redis, ...record(), observations: makeReceiverObservations({ now: () => AT }), now: () => AT });
	p.beat(); await tick(); p.close(); finish("OK"); await tick(); assert.deepEqual(redis.calls, []);
	const logs = [];
	const broken = makeReceiverPublisher({ client: () => { throw new Error("SECRET_ADDRESS"); }, ...record(), observations: {}, now: () => AT, log: (event, fields) => logs.push({ event, ...fields }) });
	broken.beat(); await tick(); assert.deepEqual(logs, [{ event: "receiver_status_unavailable", reason: "write" }]); broken.close();
});

test("read discovery is capped before commands, prioritizes live names and reports incomplete population (#775)", async () => {
	const redis = redisFake();
	for (let i = 0; i < 300; i++) redis.members.add(`a${i}`);
	redis.values.set(receiverKey("live"), JSON.stringify(record("live")));
	const view = await readReceiverStatus(redis, { names: ["live"], now: () => AT });
	assert.equal(view.complete, false); assert.equal(view.hosts[0].name, "live"); assert.equal(view.hosts[0].ageMs, 1000);
	const get = redis.calls.find((c) => c[0] === "mget"); assert.equal(get.length, 65); assert.equal(get[1], receiverKey("live"));
});

test("expiry is authoritative across clock skew; nonexpiring/corrupt data and failed index/read are unknown (#775)", async () => {
	const redis = redisFake(); redis.members.add("mini1"); redis.values.set(receiverKey("mini1"), JSON.stringify(record("mini1", AT - 120_000)));
	let view = await readReceiverStatus(redis, { now: () => AT }); assert.equal(view.complete, true); assert.equal(view.hosts[0].ageMs, 1000);
	redis.pttl = async () => -1;
	view = await readReceiverStatus(redis, { now: () => AT }); assert.equal(view.complete, false); assert.equal(view.hosts[0].unreadable, true);
	redis.sscan = async () => { throw new Error("SECRET"); }; redis.pttl = async () => 90_000;
	view = await readReceiverStatus(redis, { names: ["mini1"], now: () => AT }); assert.equal(view.complete, false); assert.equal(view.hosts[0].name, "mini1"); assert.doesNotMatch(JSON.stringify(view), /SECRET/);
	redis.mget = async () => []; view = await readReceiverStatus(redis, { names: ["mini1"], now: () => AT }); assert.equal(view.complete, false); assert.equal(view.hosts[0].unreadable, true);
});

test("the complete vocabulary is the forge table's forges and twelve words (#775, #824, #911)", () => {
	assert.equal(RECEIVER_FORGES, FORGE_KINDS); assert.equal(RECEIVER_OUTCOMES.length, 12); assert.equal(RECEIVER_LIVE, "receiver:live"); assert.equal(RECEIVER_TTL_MS, 90_000);
});

test("legacy v1 receiver snapshots omit accepted but no other required outcome (#911)", () => {
	const legacy = written(["github"]);
	delete legacy.deliveries.github.accepted;
	const parsed = parseReceiverStatus(JSON.stringify(legacy));
	assert.ok(parsed);
	assert.equal(receiverForgeFacts(parsed, "github", AT).counts.accepted, 0);
	assert.equal(parsed.deliveries.github.accepted.lastAt, null);
	assert.equal(parsed.deliveries.github.accepted.hours.length, 24);
	for (const invalid of [null, {}, { lastAt: null, hours: [] }]) {
		assert.equal(parseReceiverStatus(JSON.stringify({ ...legacy, deliveries: { github: { ...legacy.deliveries.github, accepted: invalid } } })), null);
	}
	delete legacy.deliveries.github.queued;
	assert.equal(parseReceiverStatus(JSON.stringify(legacy)), null);
});

test("the interface outcome table is pinned both ways to the exported closed vocabulary (#775)", async () => {
	const { readFileSync } = await import("node:fs");
	const spec = readFileSync(new URL("../../specs/interfaces.md", import.meta.url), "utf8");
	const block = spec.split("<!-- receiver-outcomes:start -->")[1].split("<!-- receiver-outcomes:end -->")[0];
	const words = [...block.matchAll(/^\| ([a-z][a-z-]+) \|/gm)].map((m) => m[1]);
	assert.deepEqual(words, RECEIVER_OUTCOMES);
});

test("one deadline bounds the entire discovery and starts no row commands after slow pages exhaust it (#775)", async () => {
	let scans = 0; let gets = 0;
	const redis = { async sscan() { scans++; await new Promise((resolve) => setTimeout(resolve, 12)); return ["1", ["mini1"]]; }, mget() { gets++; return []; }, pttl() { throw new Error("late read"); } };
	const read = await readReceiverStatus(redis, { now: () => AT, timeoutMs: 20 });
	assert.equal(read.complete, false); assert.equal(read.moreUnknown, true); assert.ok(scans <= 2); assert.equal(gets, 0);
});

test("a bound that fires while the clock still shows time left ends the read too: a timer and a clock can disagree (#775)", async () => {
	let gets = 0;
	const redis = { sscan: () => new Promise(() => {}), mget() { gets++; return []; }, pttl() { return -2; } };
	// The clock never moves, as when a timer fires a fraction of a millisecond before the deadline it was set from.
	const read = await readReceiverStatus(redis, { names: ["mini1"], now: () => AT, timeoutMs: 1, clock: () => 0 });
	assert.equal(gets, 0, "no row command starts once a bound has fired");
	assert.deepEqual(read.hosts, [{ name: "mini1", unreadable: true }]);
	assert.equal(read.complete, false);
});

test("an index member republished while a prune starts cannot lose its fresh membership (#775)", async () => {
	const redis = redisFake(); redis.members.add("restarted");
	const scan = redis.sscan; redis.sscan = async (...args) => { const answer = await scan(...args); redis.values.set(receiverKey("restarted"), JSON.stringify(record("restarted"))); return answer; };
	const publisher = makeReceiverPublisher({ client: () => redis, ...record(), observations: makeReceiverObservations({ now: () => AT }), now: () => AT });
	publisher.beat(); await tick(); publisher.close();
	assert.equal(redis.members.has("restarted"), true); assert.equal(redis.calls.some((c) => c[0] === "eval"), true);
});

// The index prune and the bounded read are shared by two writers and readers since issue #970 (the receiver's and the
// poller's heartbeat), so each rule they hold is pinned here directly.
function pruneFake({ members, cursor = "0", live = new Set() }) {
	const calls = [];
	return { calls,
		async sscan(_, at) { calls.push(["sscan", at]); return [cursor, [...members]]; },
		async eval(_script, n, index, ...args) { calls.push(["eval", n, index, ...args]); let removed = 0; for (let i = 0; i < n - 1; i++) if (!live.has(args[i]) && members.delete(args[n - 1 + i])) removed++; return removed; },
	};
}

test("the shared prune sends no script once its writer has closed, and leaves the index as it was", async () => {
	const members = new Set(["mini1", "gone"]);
	const redis = pruneFake({ members });
	await pruneLiveIndex(redis, { live: RECEIVER_LIVE, keyOf: receiverKey, self: "mini1", cursor: { at: "0" }, closed: () => true });
	assert.deepEqual(redis.calls, [["sscan", "0"]], "the page is read, the prune is not sent");
	assert.deepEqual([...members].sort(), ["gone", "mini1"]);
});

test("the shared prune never names its own writer, whose record may be between two writes, and removes only absent peers", async () => {
	const members = new Set(["mini1", "gone", "alive"]);
	const redis = pruneFake({ members, live: new Set([receiverKey("alive")]) });
	await pruneLiveIndex(redis, { live: RECEIVER_LIVE, keyOf: receiverKey, self: "mini1", cursor: { at: "0" } });
	const call = redis.calls.find((c) => c[0] === "eval");
	assert.deepEqual(call, ["eval", 3, RECEIVER_LIVE, receiverKey("gone"), receiverKey("alive"), "gone", "alive"], "the keys and members the script checks, the writer's own name in neither");
	assert.deepEqual([...members].sort(), ["alive", "mini1"]);
});

test("the shared prune moves its cursor to the one the page answered, so the next beat reads the next page", async () => {
	const redis = pruneFake({ members: new Set(["gone"]), cursor: "17" });
	const cursor = { at: "0" };
	await pruneLiveIndex(redis, { live: RECEIVER_LIVE, keyOf: receiverKey, self: "mini1", cursor });
	assert.equal(cursor.at, "17");
	await pruneLiveIndex(redis, { live: RECEIVER_LIVE, keyOf: receiverKey, self: "mini1", cursor });
	assert.deepEqual(redis.calls.filter((c) => c[0] === "sscan").map((c) => c[1]), ["0", "17"]);
});

test("the shared read reads at most hostsMax records from a finished discovery and says the rest were not read", async () => {
	const redis = redisFake();
	for (const name of ["a1", "a2", "a3"]) { redis.members.add(name); redis.values.set(receiverKey(name), JSON.stringify(record(name))); }
	const read = await readIndexedRecords(redis, { live: RECEIVER_LIVE, keyOf: receiverKey, hostsMax: 2, timeoutMs: 1000, clock: () => 0 });
	assert.deepEqual(read.wanted, ["a1", "a2"]);
	assert.equal(read.rows.length, 2);
	assert.equal(read.more, 1);
	assert.equal(read.moreUnknown, false, "the discovery itself finished");
	assert.equal(read.complete, false, "a name past the bound is a record not read");
	const all = await readIndexedRecords(redis, { live: RECEIVER_LIVE, keyOf: receiverKey, hostsMax: 3, timeoutMs: 1000, clock: () => 0 });
	assert.deepEqual({ more: all.more, complete: all.complete }, { more: 0, complete: true });
});

test("`reads` (issue #1126): the publisher names what it reads, a reader keeps the words it knows, and a record without it reads none", async () => {
	const { RECEIVER_READS, RECEIVER_READS_MAX } = await import("../src/receiver-status.mjs");
	assert.deepEqual(RECEIVER_READS, ["dated-start", "automation-off"]);
	const r = record();
	assert.equal(parseReceiverStatus(JSON.stringify(r)).reads, undefined, "an older record: the field stays absent, so nothing is claimed for it");
	assert.deepEqual(parseReceiverStatus(JSON.stringify({ ...r, reads: ["dated-start", "a-newer-word", "dated-start"] })).reads, ["dated-start"]);
	for (const bad of ["dated-start", [7], ["Dated"], Array.from({ length: RECEIVER_READS_MAX + 1 }, (_, i) => `w${i}`)]) assert.equal(parseReceiverStatus(JSON.stringify({ ...r, reads: bad })), null, JSON.stringify(bad).slice(0, 40));
	const sets = [];
	const publisher = makeReceiverPublisher({ client: async () => ({ set: async (_k, v) => (sets.push(JSON.parse(v)), "OK"), sadd: async () => 1, sscan: async () => ["0", []], eval: async () => 0 }), name: "mini1", version: "9.0.0", port: 3000, bind: "all", forges: ["github"], reads: RECEIVER_READS, observations: makeReceiverObservations({ now: () => AT }), now: () => AT });
	publisher.beat();
	await new Promise((resolve) => setImmediate(resolve));
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(sets[0].reads, ["dated-start", "automation-off"]);
	// Issue #1359: those that do not read an automation's switch, by name and release; one whose record could not be read is no such claim.
	const { blindToSwitch, READS_SWITCH } = await import("../src/receiver-status.mjs");
	assert.ok(RECEIVER_READS.includes(READS_SWITCH));
	assert.deepEqual(blindToSwitch([{ name: "mini1", version: "5.7.1", reads: ["dated-start"] }, { name: "mini2", version: "5.8.0", reads: [...RECEIVER_READS] }, { name: "build3", version: "5.4.4" }, { name: "x", unreadable: true }]), ["mini1 (5.7.1)", "build3 (5.4.4)"]);
	assert.deepEqual(blindToSwitch(undefined), []);
});
