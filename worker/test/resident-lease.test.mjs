import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { RESIDENT_GEN_PREFIX, RESIDENT_LEASE_PREFIX, RESIDENT_LEASE_TTL_MS, RESIDENT_SELF_FENCE_MS, makeResidentLease, parseLeaseValue, readResidentLease, residentGenKey, residentLeaseKey } from "../src/resident-lease.mjs";

// A resident's lease (issue #1136, DES-RESIDENT-SUPERVISOR): exactly one holder while both workers live, renew and release
// on the exact value, fenced writes, and the self-fence window. Against a fake that models the three scripts' effect on a
// keyspace (so the module's own handling of each reply is pinned), and against live Valkey, where the real Lua runs.

/** A keyspace the three scripts act on, by what each script does; `fail` makes the next call reject, `hang` never answer. */
function fakeRedis({ now }) {
	const store = new Map(); // key -> { value, expiresAt }
	const calls = [];
	let fail = null;
	let hang = false;
	const live = (key) => {
		const row = store.get(key);
		if (row && row.expiresAt !== null && row.expiresAt <= now()) store.delete(key);
		return store.get(key)?.value ?? null;
	};
	return {
		store,
		calls,
		failNext: (code) => { fail = code; },
		hangNext: () => { hang = true; },
		async get(key) { return live(key); },
		eval(script, n, ...rest) {
			const keys = rest.slice(0, n);
			const args = rest.slice(n);
			calls.push({ script, keys, args });
			if (hang) { hang = false; return new Promise(() => {}); }
			if (fail) { const code = fail; fail = null; return Promise.reject(Object.assign(new Error(code), { code })); }
			if (script.includes("INCR")) {
				const held = live(keys[0]);
				if (held !== null) return Promise.resolve([0, held]);
				const gen = Number(live(keys[1]) ?? 0) + 1;
				store.set(keys[1], { value: String(gen), expiresAt: null });
				const value = `${gen}:${args[0]}:${args[1]}`;
				store.set(keys[0], { value, expiresAt: now() + Number(args[2]) });
				return Promise.resolve([1, value]);
			}
			if (script.includes("~= ARGV[1] then return {0}")) {
				if (live(keys[0]) !== args[0]) return Promise.resolve([0]);
				store.set(keys[1], { value: args[1], expiresAt: null });
				return Promise.resolve([1, "OK"]);
			}
			if (script.includes("PEXPIRE")) {
				if (live(keys[0]) !== args[0]) return Promise.resolve(0);
				store.get(keys[0]).expiresAt = now() + Number(args[1]);
				return Promise.resolve(1);
			}
			if (script.includes("DEL")) {
				if (live(keys[0]) !== args[0]) return Promise.resolve(0);
				store.delete(keys[0]);
				return Promise.resolve(1);
			}
			throw new Error(`unmodelled script: ${script}`);
		},
	};
}

const SET_BODY = "return redis.call('SET', KEYS[2], ARGV[2])";

test("the lease keys and values: a name the rule admits only, and a value read back as generation, host and token (#1136)", () => {
	assert.equal(residentLeaseKey("triage"), `${RESIDENT_LEASE_PREFIX}triage`);
	assert.equal(residentGenKey("triage"), `${RESIDENT_GEN_PREFIX}triage`);
	for (const bad of ["pi-x", "../x", "", null]) {
		assert.throws(() => residentLeaseKey(bad), /not a resident name/);
		assert.throws(() => makeResidentLease({ redis: {}, name: bad, host: "mini2" }), /not a resident name/);
	}
	assert.throws(() => makeResidentLease({ redis: {}, name: "triage", host: "mini:2" }), /host must be a worker name/);
	assert.throws(() => makeResidentLease({ redis: {}, name: "triage", host: "mini2", token: "a:b" }), /token must be/);
	assert.deepEqual(parseLeaseValue("12:mini2:5f0c-ab"), { generation: 12, host: "mini2", token: "5f0c-ab" });
	for (const bad of ["0:mini2:t", "x:mini2:t", "1::t", "1:mini2:", "1:mini2:t:extra", 7, null]) assert.equal(parseLeaseValue(bad), null, String(bad));
});

test("acquire against a fake: one script with the lease and generation keys, a holder answered, an unread store never admits (#1136)", async () => {
	let t = 1_000;
	const now = () => t;
	const redis = fakeRedis({ now });
	const a = makeResidentLease({ redis, name: "triage", host: "mini2", token: "aaaa", now });
	const b = makeResidentLease({ redis, name: "triage", host: "mini3", token: "bbbb", now });
	assert.deepEqual(await a.acquire(), { held: true, value: "1:mini2:aaaa", generation: 1 });
	assert.deepEqual(redis.calls[0].keys, ["resident:lease:triage", "resident:gen:triage"]);
	assert.deepEqual(redis.calls[0].args, ["mini2", "aaaa", String(RESIDENT_LEASE_TTL_MS)]);
	assert.deepEqual(await b.acquire(), { held: false, holder: { generation: 1, host: "mini2", token: "aaaa" } });
	assert.equal(b.value(), null);
	assert.deepEqual(await a.acquire(), { held: true, value: "1:mini2:aaaa", generation: 1 }, "acquiring again answers what it holds, without a call");
	assert.equal(redis.calls.length, 2);
	redis.failNext("ECONNREFUSED");
	assert.deepEqual(await b.acquire(), { held: false, unreadable: "ECONNREFUSED" });
	const malformed = makeResidentLease({ redis: { eval: async () => "OK" }, name: "triage", host: "mini2", now });
	assert.deepEqual(await malformed.acquire(), { held: false, unreadable: "malformed" });
});

test("renew, release and heldFor against a fake: only a success moves the window, a definite loss ends it at once (#1136)", async () => {
	let t = 1_000;
	const now = () => t;
	const redis = fakeRedis({ now });
	const a = makeResidentLease({ redis, name: "triage", host: "mini2", token: "aaaa", now });
	await a.acquire();
	assert.equal(a.heldFor(), true);
	t += 10_000;
	assert.deepEqual(await a.renew(), { ok: true });
	t += RESIDENT_SELF_FENCE_MS - 1;
	assert.equal(a.heldFor(), true, "inside 15 s of the last success");
	redis.failNext("ETIMEDOUT");
	assert.deepEqual(await a.renew(), { ok: false, lost: false, unreadable: "ETIMEDOUT" });
	t += 1;
	assert.equal(a.heldFor(), false, "15 s without a successful renew: the self-fence");
	assert.equal(a.value(), "1:mini2:aaaa", "still the value it held, so a renew that answers again can recover it");
	assert.deepEqual(await a.renew(), { ok: true });
	assert.equal(a.heldFor(), true);
	// Expired: someone else holds it now, and the old holder's renew is a definite loss.
	t += RESIDENT_LEASE_TTL_MS;
	const b = makeResidentLease({ redis, name: "triage", host: "mini3", token: "bbbb", now });
	assert.deepEqual(await b.acquire(), { held: true, value: "2:mini3:bbbb", generation: 2 });
	assert.deepEqual(await a.renew(), { ok: false, lost: true });
	assert.equal(a.heldFor(), false);
	assert.equal(a.value(), null);
	assert.deepEqual(await a.release(), { ok: false }, "a lost lease releases nothing, and never b's");
	assert.equal(redis.store.get("resident:lease:triage").value, "2:mini3:bbbb");
	assert.deepEqual(await b.release(), { ok: true });
	assert.equal(b.heldFor(), false);
	assert.equal(redis.store.has("resident:lease:triage"), false);
});

test("a lease call that never answers is bounded, and reads as unanswered (#1136)", async () => {
	const redis = fakeRedis({ now: () => 0 });
	const a = makeResidentLease({ redis, name: "triage", host: "mini2", token: "aaaa", boundMs: 20 });
	redis.hangNext();
	assert.deepEqual(await a.acquire(), { held: false, unreadable: "ETIMEDOUT" });
	await a.acquire();
	redis.hangNext();
	assert.deepEqual(await a.renew(), { ok: false, lost: false, unreadable: "ETIMEDOUT" });
	redis.hangNext();
	assert.deepEqual(await a.fenced(SET_BODY, ["resident:status:triage"], ["x"]), { ok: false, unreadable: "ETIMEDOUT" });
	redis.hangNext();
	assert.deepEqual(await readResidentLease(redis, "triage", { boundMs: 20 }), { generation: 1, host: "mini2", token: "aaaa" }, "a get is its own call");
});

test("fenced against a fake: the lease's key and value first, the body's own keys and args after, nothing written once lost (#1136)", async () => {
	let t = 0;
	const redis = fakeRedis({ now: () => t });
	const a = makeResidentLease({ redis, name: "triage", host: "mini2", token: "aaaa", now: () => t });
	assert.deepEqual(await a.fenced(SET_BODY, ["resident:status:triage"], ["x"]), { ok: false, fenced: true }, "nothing held, nothing sent");
	assert.equal(redis.calls.length, 0);
	await a.acquire();
	assert.deepEqual(await a.fenced(SET_BODY, ["resident:status:triage"], [{ toString: () => "running" }]), { ok: true, result: "OK" });
	const call = redis.calls.at(-1);
	assert.deepEqual(call.keys, ["resident:lease:triage", "resident:status:triage"]);
	assert.deepEqual(call.args, ["1:mini2:aaaa", "running"], "args are sent as strings");
	assert.match(call.script, /^if redis\.call\('GET', KEYS\[1\]\) ~= ARGV\[1\] then return \{0\} end\nlocal function body\(\)\nreturn redis\.call/);
	t += RESIDENT_LEASE_TTL_MS;
	const b = makeResidentLease({ redis, name: "triage", host: "mini3", token: "bbbb", now: () => t });
	await b.acquire();
	assert.deepEqual(await a.fenced(SET_BODY, ["resident:status:triage"], ["stale"]), { ok: false, fenced: true });
	assert.equal(redis.store.get("resident:status:triage").value, "running", "the stale holder wrote nothing");
});

// ── live Valkey: the real Lua ────────────────────────────────────────────────────────────────────────────────────

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-lease tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the lease scripts need real Valkey";
let redis;
const names = [];
async function live() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		// Database 0 is the suite's shared never-flushed database: every name here is unique and removed after.
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	const name = `t${randomBytes(8).toString("hex")}`;
	names.push(name);
	return name;
}
test.after(async () => {
	if (!redis) return;
	for (const name of names) await redis.del(residentLeaseKey(name), residentGenKey(name), `resident:status:${name}`);
	await redis.quit();
});

test("live Valkey: two leases racing, exactly one wins, every time (#1136)", { skip }, async () => {
	for (let round = 0; round < 20; round++) {
		const name = await live();
		const racers = ["mini2", "mini3", "mini4"].map((host) => makeResidentLease({ redis, name, host }));
		const answers = await Promise.all(racers.map((lease) => lease.acquire()));
		assert.equal(answers.filter((a) => a.held).length, 1, JSON.stringify(answers));
		const winner = answers.find((a) => a.held);
		for (const lost of answers.filter((a) => !a.held)) assert.deepEqual(lost.holder, parseLeaseValue(winner.value));
		assert.equal(await redis.get(residentGenKey(name)), "1", "one generation for one acquire");
		const ttl = await redis.pttl(residentLeaseKey(name));
		assert.ok(ttl > 0 && ttl <= RESIDENT_LEASE_TTL_MS, String(ttl));
	}
});

test("live Valkey: a stale holder's renew and fenced write fail; expiry hands the lease to a new holder with a higher generation (#1136)", { skip }, async () => {
	const name = await live();
	const statusKey = `resident:status:${name}`;
	const a = makeResidentLease({ redis, name, host: "mini2", ttlMs: 300 });
	assert.equal((await a.acquire()).generation, 1);
	assert.deepEqual(await a.renew(), { ok: true });
	assert.deepEqual(await a.fenced(SET_BODY, [statusKey], ["from-a"]), { ok: true, result: "OK" });
	assert.equal(await redis.get(statusKey), "from-a");
	const b = makeResidentLease({ redis, name, host: "mini3", ttlMs: 30_000 });
	assert.equal((await b.acquire()).held, false, "held while a renews");
	await new Promise((resolve) => setTimeout(resolve, 450));
	const won = await b.acquire();
	assert.equal(won.held, true, "expired, so the next acquire wins");
	assert.equal(won.generation, 2, "with a higher generation");
	assert.deepEqual(await a.fenced(SET_BODY, [statusKey], ["stale"]), { ok: false, fenced: true });
	assert.equal(await redis.get(statusKey), "from-a", "the stale holder wrote nothing");
	assert.deepEqual(await a.renew(), { ok: false, lost: true });
	assert.deepEqual(await a.release(), { ok: false }, "the stale holder cannot erase the successor");
	assert.equal((await readResidentLease(redis, name)).host, "mini3");
	assert.deepEqual(await b.fenced(SET_BODY, [statusKey], ["from-b"]), { ok: true, result: "OK" });
	assert.deepEqual(await b.release(), { ok: true });
	assert.equal(await readResidentLease(redis, name), null);
	assert.equal(await redis.get(residentGenKey(name)), "2", "the generation stays, with no expiry");
	assert.equal(await redis.pttl(residentGenKey(name)), -1);
});
