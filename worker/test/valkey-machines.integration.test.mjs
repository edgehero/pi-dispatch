import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { existsSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Redis } from "ioredis";
import { tempDir } from "./helpers/temp-dir.mjs";
import { JOIN_ALPHABET, KDF, joinBoxOf, joinCodeOf, newJoinCode, openJoinBox, sealJoinBox, shownCode } from "../src/join-code.mjs";
import { HOST_SET, hostKey } from "../src/host-registry.mjs";
import { hostRetiredKey, writeRetired } from "../src/machine-journal.mjs";
import { JOINED_PREFIX, JOIN_LINES_MAX, LEFT_AGAIN, applyMachines, dropMachines, giveMachineItsOwn, keepMachines, machinesPath, makeJoinLine, mayMakeUsers, ownValkeyUser, readMachines } from "../src/valkey-machines.mjs";

// Not database 0: a test here puts a row in the registry that does not read, and the files that share 1 read no registry.
const URL_ = process.env.VALKEY_TEST_URL ? Object.assign(new URL(process.env.VALKEY_TEST_URL), { pathname: "/1" }).href : null;
const skip = URL_ ? false : "no VALKEY_TEST_URL";
const clients = [];
const open = (options = {}) => { const c = new Redis(URL_ ?? "redis://127.0.0.1:1", { maxRetriesPerRequest: 0, enableOfflineQueue: true, retryStrategy: () => null, lazyConnect: true, ...options }); c.on("error", () => {}); clients.push(c); return c; };
const as = async (username, password) => { const c = open({ username, password }); await c.connect(); await c.ping(); return c; };
after(() => { for (const c of clients) c.disconnect(); });

/** A folder with its file, and a client that takes away again what a test put into Valkey. */
async function world(t) {
	const client = open(), path = machinesPath(join(tempDir("machines-"), "triggers.json"));
	const made = new Set();
	const seen = { call: async (...args) => { if (args[1] === "SETUSER") made.add(args[2]); return client.call(...args); } };
	t.after(async () => { if (made.size > 0) await client.call("ACL", "DELUSER", ...made); for (const user of made) await client.del(`${JOINED_PREFIX}${user}`, `pi-dispatch:join:${user.slice(5)}`); });
	return { client: seen, raw: client, path };
}
const users = async (client) => new Set(await client.call("ACL", "USERS"));

test("a code is twelve signs a person can read, in two parts, and is taken as it is typed", () => {
	const code = newJoinCode();
	assert.match(shownCode(code), /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
	assert.equal(JOIN_ALPHABET.length, 32);
	assert.deepEqual(joinCodeOf(" k7qx 9m2d-4tfa "), joinCodeOf("K7QX-9M2D-4TFA"));
	assert.equal(joinCodeOf("K7QX-9M2D-4TFA").box, "pi-dispatch:join:k7qx");
	for (const bad of ["", null, "K7QX-9M2D", "K7QX-9M2D-4TF0", "K7QX-9M2D-4TFAA", "K7QX-9M2D-4TF*"]) assert.equal(joinCodeOf(bad), null);
});

test("a box opens with its own code alone, and holds nothing that can be read", async () => {
	const text = await sealJoinBox("K7QX9M2D4TFA", { password: "hush-hush" });
	assert.ok(!text.includes("hush"));
	assert.deepEqual(await openJoinBox("K7QX-9M2D-4TFA", text), { password: "hush-hush" });
	assert.equal(await openJoinBox("K7QX-9M2D-4TFB", text), null);
	assert.equal(await openJoinBox("K7QY-9M2D-4TFA", text), null);
	assert.equal(await openJoinBox("K7QX-9M2D-4TFA", "{}"), null);
	assert.equal(await openJoinBox("K7QX-9M2D-4TFA", "not json"), null);
});

test("a line opens its box once, and then its machine has a password of its own", { skip }, async (t) => {
	const { client, raw, path } = await world(t);
	assert.deepEqual(await mayMakeUsers(client), { ok: true });
	const { code, user } = await makeJoinLine({ client, path, settings: { release: "9.9.9" } });
	const parts = joinCodeOf(code), text = readFileSync(path, "utf8");
	assert.equal(statSync(path).mode & 0o777, 0o600);
	assert.ok(!text.includes(parts.key), "the part that never leaves the page is in no file");
	assert.equal(existsSync(`${path}.lock`), false);

	const box = await as(parts.user, parts.opens);
	await assert.rejects(box.get(parts.box), /NOPERM/);
	await assert.rejects(box.call("GETDEL", "bull:pi-dispatch:meta"), /NOPERM/);
	const settings = await openJoinBox(code, await box.getdel(parts.box));
	assert.equal(await box.getdel(parts.box), null, "the second time there is nothing");
	assert.equal(settings.release, "9.9.9");
	assert.ok(!text.includes(settings.password));

	const machine = await as(settings.user, settings.password);
	assert.equal(settings.user, user);
	assert.equal(await machine.set(`${JOINED_PREFIX}${user}`, "build4"), "OK");
	// Asked with DRYRUN by one who may: a refusal that did not hold would stop this Valkey under the other tests.
	for (const no of [
		["ACL", "LIST"], ["CONFIG", "GET", "requirepass"], ["SHUTDOWN"], ["DEBUG", "SLEEP", "0"], ["REPLICAOF", "NO", "ONE"], ["SLAVEOF", "NO", "ONE"], ["MODULE", "LIST"], ["FAILOVER"], ["BGREWRITEAOF"], ["BGSAVE"], ["SAVE"],
		["MONITOR"], ["MIGRATE", "h", "1", "k", "0", "1"], ["SYNC"], ["PSYNC", "?", "-1"], ["CLUSTER", "INFO"], ["FLUSHALL"], ["FLUSHDB"], ["SWAPDB", "0", "1"], ["CLIENT", "KILL", "TYPE", "normal"], ["CLIENT", "PAUSE", "1"], ["CLIENT", "UNPAUSE"],
	]) assert.match(String(await raw.call("ACL", "DRYRUN", user, ...no)), /no permissions/, no.join(" "));
	// What the queue's own client asks.
	for (const yes of [["CLIENT", "LIST"], ["CLIENT", "SETNAME", "x"], ["CLIENT", "SETINFO", "LIB-NAME", "x"], ["INFO"], ["EVALSHA", "x", "0"], ["XREAD", "STREAMS", "s", "0"], ["SCAN", "0"]]) assert.equal(await raw.call("ACL", "DRYRUN", user, ...yes), "OK", yes.join(" "));
	await assert.rejects(machine.call("ACL", "LIST"), /NOPERM/);
	await assert.rejects(machine.eval("return redis.call('ACL','LIST')", 0));

	await applyMachines({ client, path, now: () => 1000 });
	assert.equal((await users(raw)).has(parts.user), false, "the way to the box is shut once it was opened");
	assert.equal(readMachines(path).machines[0].used, 1000, "when it was used is kept, which is when it came");
	assert.equal(readMachines(path).machines[0].until > 0, true, "it has not come yet");
	await applyMachines({ client, path, rows: async () => [{ name: "build4", valkeyUser: user }] });
	assert.deepEqual(readMachines(path).machines.map(({ name, until, line, used }) => ({ name, until, line, used })), [{ name: "build4", until: null, line: null, used: 1000 }]);

	const ended = new Promise((resolve) => machine.once("close", resolve));
	await dropMachines({ client, path, of: (m) => m.name === "build4" });
	await ended;
	await assert.rejects(as(settings.user, settings.password), /WRONGPASS|closed/i);
	assert.deepEqual(readMachines(path), { machines: [], gone: [], undone: [] });
});

test("after a restart of Valkey each machine is let in again, and a line that waits still works", { skip }, async (t) => {
	const { client, raw, path } = await world(t);
	const own = await giveMachineItsOwn({ client, path, name: "mini2" });
	const { code } = await makeJoinLine({ client, path, settings: {} });
	const parts = joinCodeOf(code);
	await raw.call("ACL", "DELUSER", own.user, parts.user, readMachines(path).machines[1].user);
	await assert.rejects(as(own.user, own.password), /WRONGPASS|closed/i);
	await applyMachines({ client, path });
	await as(own.user, own.password);
	const box = await as(parts.user, parts.opens);
	assert.notEqual(await openJoinBox(code, await box.getdel(parts.box)), null);
});

test("a line of more than an hour is worth nothing, and one whose machine came late is not taken from it", { skip }, async (t) => {
	const { client, raw, path } = await world(t);
	const start = Date.now();
	const old = await makeJoinLine({ client, path, settings: {}, now: () => start });
	const late = await makeJoinLine({ client, path, settings: {}, now: () => start });
	assert.ok((await raw.pttl(joinBoxOf(joinCodeOf(old.code).opens))) <= 60 * 60_000, "Valkey itself lets go of the box");
	await raw.set(`${JOINED_PREFIX}${late.user}`, "slow-line");
	await applyMachines({ client, path, now: () => start + 61 * 60_000 });
	assert.deepEqual(readMachines(path).machines.map((m) => m.user), [late.user]);
	assert.equal((await users(raw)).has(old.user), false);
	await applyMachines({ client, path, now: () => start + 26 * 60 * 60_000 });
	assert.deepEqual(readMachines(path).machines, [], "it never ran, so its password ends too");
});

test("a line whose box somebody read without saying who they are is used up, and one that is being made is not", { skip }, async (t) => {
	const { raw, client, path } = await world(t);
	const { code } = await makeJoinLine({ client, path, settings: {} }), parts = joinCodeOf(code);
	assert.equal((await applyMachines({ client, path, now: () => Date.now() + 60_000 })).machines[0].line, parts.opens, "nobody was at it");
	await raw.del(parts.box);
	assert.equal((await applyMachines({ client, path })).machines[0].line, parts.opens, "its box may still be on its way");
	const [m] = (await applyMachines({ client, path, now: () => Date.now() + 60_000 })).machines;
	assert.deepEqual([m.line, m.name, m.until > 0], [null, null, true]);
	assert.equal((await users(raw)).has(parts.user), false);
	assert.deepEqual((await applyMachines({ client, path, now: () => Date.now() + 61 * 60_000 })).machines, [], "nobody came with it, so it goes after its hour");
});

test("only so many lines wait at once", { skip }, async (t) => {
	const { client, path } = await world(t);
	for (let i = 0; i < JOIN_LINES_MAX; i++) await makeJoinLine({ client, path, settings: {} });
	await assert.rejects(makeJoinLine({ client, path, settings: {} }), { code: "MACHINES_LINES" });
});

test("a machine taken off while Valkey does not answer goes once it does, and another deployment's stays", { skip }, async (t) => {
	const { client, raw, path } = await world(t);
	const other = await world(t);
	const theirs = await giveMachineItsOwn({ client: other.client, path: other.path, name: "theirs" });
	const ours = await giveMachineItsOwn({ client, path, name: "ours" });
	const dead = { call: async () => { throw new Error("Connection is closed."); } };
	await assert.rejects(dropMachines({ client: dead, path, of: (m) => m.name === "ours" }), /closed/);
	assert.deepEqual(readMachines(path), { machines: [], gone: [ours.user], undone: [] });
	await applyMachines({ client, path });
	const there = await users(raw);
	assert.equal(there.has(ours.user), false);
	assert.equal(there.has(theirs.user), true);
	assert.deepEqual(readMachines(path), { machines: [], gone: [], undone: [] });
});

test("a Valkey that makes no users leaves nothing in the list", async () => {
	const path = machinesPath(join(tempDir("machines-"), "triggers.json"));
	const refuses = { call: async (...args) => { if (args[0] === "ACL") throw new Error("NOPERM no"); return 1; } };
	assert.deepEqual(await mayMakeUsers(refuses), { reason: "refused" });
	await assert.rejects(makeJoinLine({ client: refuses, path, settings: {} }), /NOPERM/);
	assert.deepEqual(readMachines(path).machines, []);
});

test("a list that is not this account's own, or does not read, is not judged and not written over", async () => {
	const path = machinesPath(join(tempDir("machines-"), "triggers.json"));
	assert.deepEqual(readMachines(path), { machines: [], gone: [], undone: [] });
	writeFileSync(path, "{}", { mode: 0o600 });
	assert.deepEqual(readMachines(path), { unread: true });
	await assert.rejects(giveMachineItsOwn({ client: { call: async () => "OK" }, path, name: "x" }), { code: "MACHINES_UNREAD" });
	assert.equal(readFileSync(path, "utf8"), "{}");
	assert.deepEqual(await applyMachines({ client: { call: async () => assert.fail("asked Valkey") }, path }), { unread: true });
});

test("a worker knows whether it signs in as itself", () => {
	assert.equal(ownValkeyUser("redis://machine-0a1b2c3d@10.0.0.5:6379"), "machine-0a1b2c3d");
	for (const url of ["redis://10.0.0.5", "redis://default@10.0.0.5", "nonsense", undefined]) assert.equal(ownValkeyUser(url), null);
});

test("the list follows its machines: a new name, a newer password, one that left, and nobody is judged by rows that were not read", { skip }, async (t) => {
	const { client, path } = await world(t);
	const start = Date.now(), names = () => readMachines(path).machines.map((m) => [m.user, m.name]);
	const first = await giveMachineItsOwn({ client, path, name: "mini2", now: () => start }), other = await giveMachineItsOwn({ client, path, name: "build4", now: () => start });
	await applyMachines({ client, path, rows: async () => [{ name: "mini3", valkeyUser: first.user }] });
	assert.deepEqual(names(), [[first.user, "mini3"], [other.user, "build4"]], "it took a new name; the one that is off keeps its place");
	const second = await giveMachineItsOwn({ client, path, name: "mini3", now: () => start + 1 });
	await applyMachines({ client, path, rows: async () => [{ name: "mini3", valkeyUser: first.user }] });
	assert.equal(names().length, 3, "its first password stands while it still runs with it");
	await applyMachines({ client, path, rows: async () => [{ name: "mini3", valkeyUser: second.user }] });
	assert.deepEqual(names(), [[other.user, "build4"], [second.user, "mini3"]]);
	const asked = [];
	const left = async (name, since) => { asked.push([name, since]); return true; };
	await applyMachines({ client, path, left });
	assert.deepEqual([names().length, asked], [2, []], "rows that were not read say nothing of anybody");
	await applyMachines({ client, path, rows: async () => [{ name: "mini3", valkeyUser: second.user }, { name: "build4", valkeyUser: "" }], left });
	assert.equal(names().length, 2, "a machine that runs on the shared password has not left");
	await applyMachines({ client, path, rows: async () => [{ name: "mini3", valkeyUser: second.user }], left });
	assert.deepEqual([names(), asked], [[[second.user, "mini3"]], [["build4", start]]]);
	await assert.rejects(as(other.user, other.password), /WRONGPASS|closed/i);
});

test("one that is taken off while the list is being put back does not come back", { skip }, async (t) => {
	const { client, raw, path } = await world(t);
	const first = await giveMachineItsOwn({ client, path, name: "mini2" }), second = await giveMachineItsOwn({ client, path, name: "mini3" });
	await raw.call("ACL", "DELUSER", first.user, second.user);
	// Taken off just as Valkey says who is there: the drop waits for the list, or the list no longer holds it.
	let drop = null;
	const slow = { call: async (...args) => {
		if (args[1] === "USERS" && drop === null) { drop = dropMachines({ client, path, of: (m) => m.name === "mini3" }); await new Promise((r) => setTimeout(r, 100)); }
		return client.call(...args);
	} };
	await applyMachines({ client: slow, path });
	await drop;
	const there = await users(raw);
	assert.deepEqual([there.has(first.user), there.has(second.user)], [true, false]);
	assert.deepEqual(readMachines(path).machines.map((m) => m.name), ["mini2"]);

	// And by whoever took the list after ten seconds: what was put in meanwhile goes again.
	await raw.call("ACL", "DELUSER", first.user);
	const overtaken = { call: async (...args) => { const got = await client.call(...args); if (args[1] === "SETUSER") writeFileSync(path, JSON.stringify({ v: 1, machines: [] }), { mode: 0o600 }); return got; } };
	await applyMachines({ client: overtaken, path });
	assert.equal((await users(raw)).has(first.user), false);
});

test("the list is one account's, and one change at a time", async () => {
	const path = machinesPath(join(tempDir("machines-"), "triggers.json")), client = { call: async () => "OK" };
	await giveMachineItsOwn({ client, path, name: "a" });
	assert.equal(statSync(path).mode & 0o777, 0o600);
	nodeFs.chmodSync(path, 0o640);
	assert.deepEqual(readMachines(path), { unread: true }, "others can read it");
	nodeFs.chmodSync(path, 0o600);
	assert.deepEqual(readMachines(path, { uid: (process.geteuid?.() ?? 0) + 1 }), { unread: true }, "another account's");
	await Promise.all(["b", "c", "d"].map((name) => giveMachineItsOwn({ client, path, name })));
	assert.deepEqual(readMachines(path).machines.map((m) => m.name).sort(), ["a", "b", "c", "d"], "none of them wrote over another");
	// One that was left behind is taken after ten seconds, and one in use is waited for.
	writeFileSync(`${path}.lock`, "");
	const old = new Date(Date.now() - 11_000);
	utimesSync(`${path}.lock`, old, old);
	await giveMachineItsOwn({ client, path, name: "e" });
	assert.deepEqual([readMachines(path).machines.length, existsSync(`${path}.lock`)], [5, false]);
});

test("a full list takes nobody more, and still reads", async () => {
	const path = machinesPath(join(tempDir("machines-"), "triggers.json")), client = { call: async () => "OK" };
	const machines = Array.from({ length: 200 }, (_, i) => ({ user: `machine-${String(i).padStart(8, "0")}`, hash: "a".repeat(64), name: `m${i}`, at: 1 }));
	writeFileSync(path, JSON.stringify({ v: 1, machines }), { mode: 0o600 });
	await assert.rejects(giveMachineItsOwn({ client, path, name: "one-more" }), { code: "MACHINES_FULL" });
	await assert.rejects(makeJoinLine({ client, path, settings: {} }), { code: "MACHINES_FULL" });
	assert.equal(readMachines(path).machines.length, 200);
});

test("a machine that reports before anybody saw its line used came then", { skip }, async (t) => {
	const { client, raw, path } = await world(t);
	const { user } = await makeJoinLine({ client, path, settings: {} });
	await raw.set(`${JOINED_PREFIX}${user}`, "build5");
	const at = Date.now() + 1000;
	await applyMachines({ client, path, now: () => at, rows: async () => [{ name: "build5", valkeyUser: user }] });
	assert.deepEqual(readMachines(path).machines.map((m) => [m.name, m.used, m.line]), [["build5", at, null]]);
	await applyMachines({ client, path, now: () => at + 5000, rows: async () => [{ name: "build5-new", valkeyUser: user }] });
	assert.deepEqual(readMachines(path).machines.map((m) => [m.name, m.used]), [["build5-new", at]], "a new name does not make it come again");
});

test("a machine that says it left, or says no name at all, is not taken for one", { skip }, async (t) => {
	const { client, raw, path } = await world(t);
	const left = await makeJoinLine({ client, path, settings: {} }), odd = await makeJoinLine({ client, path, settings: {} });
	await raw.set(`${JOINED_PREFIX}${left.user}`, LEFT_AGAIN);
	await raw.set(`${JOINED_PREFIX}${odd.user}`, "<b>not a name</b>");
	await applyMachines({ client, path });
	const { machines, undone } = readMachines(path);
	assert.deepEqual(machines.map((m) => [m.user, m.name, m.line !== null]), [[odd.user, null, true]]);
	assert.deepEqual(undone.map((u) => u.line <= u.at), [true], "when its line was made and when it was seen to have left, for the page to say it");
	assert.equal((await giveMachineItsOwn({ client, path, name: "mini3" })).user.startsWith("machine-"), true);
	assert.deepEqual([readMachines(path).undone, readMachines(path).machines.at(-1).used], [undone, null], "kept by the next change, and one that was here before came by no line");
	assert.equal((await users(raw)).has(left.user), false);
});

test("the list is put back at each new connection, and a registry that was not read whole says nothing of anybody", { skip }, async (t) => {
	const { client, raw, path } = await world(t);
	const own = await giveMachineItsOwn({ client, path, name: "mini2" });
	const listeners = new Map(), asked = [];
	const kept = keepMachines({ client: { ...client, status: "connecting", on: (e, fn) => listeners.set(e, fn), off: (e) => listeners.delete(e) }, path, rows: async () => null, left: async (...a) => { asked.push(a); return true; } });
	await raw.call("ACL", "DELUSER", own.user);
	listeners.get("ready")();
	for (let i = 0; i < 100 && !(await users(raw)).has(own.user); i++) await new Promise((r) => setTimeout(r, 20));
	kept.stop();
	assert.equal((await users(raw)).has(own.user), true);
	assert.deepEqual([asked, listeners.size, readMachines(path).machines.length], [[], 0, 1]);
});

test("each guess at the rest of a code costs 128 MB", () => {
	assert.equal(128 * KDF.N * KDF.r * KDF.p, 128 * 1024 * 1024);
});

test("a machine that retired loses its password, and an earlier machine of its name takes nothing from it", { skip }, async (t) => {
	const { client, raw, path } = await world(t);
	const start = Date.now(), name = `gone-${process.pid}`, own = await giveMachineItsOwn({ client, path, name, now: () => start });
	const retired = (at) => writeRetired(raw, { v: 1, host: name, at, by: "ops", from: "machine", done: true, steps: [] });
	t.after(() => raw.del(hostRetiredKey(name)));
	const kept = keepMachines({ client: { ...client, get: (key) => raw.get(key), status: "connecting", on() {}, off() {} }, path, rows: async () => [] });
	t.after(() => kept.stop());
	await retired(start - 1000);
	await kept.look();
	assert.deepEqual(readMachines(path).machines.map((m) => m.user), [own.user], "that was another machine");
	await retired(start + 1000);
	await kept.look();
	assert.deepEqual(readMachines(path).machines, []);
	assert.equal((await users(raw)).has(own.user), false);
});

test("a machine that retired keeps its password while one row of the registry does not read, since that row can be its own", { skip }, async (t) => {
	const { client, raw, path } = await world(t);
	const start = Date.now(), name = `part-${process.pid}`, broken = `broken-${process.pid}`;
	await giveMachineItsOwn({ client, path, name, now: () => start });
	await writeRetired(raw, { v: 1, host: name, at: start + 1000, by: "ops", from: "machine", done: true, steps: [] });
	await raw.zadd(HOST_SET, Date.now(), broken);
	await raw.lpush(hostKey(broken), "not a row");
	t.after(async () => { await raw.del(hostRetiredKey(name), hostKey(broken)); await raw.zrem(HOST_SET, broken); });
	const kept = keepMachines({ client: new Proxy(raw, { get: (to, key) => { const v = key === "status" ? "connecting" : to[key]; return typeof v === "function" ? v.bind(to) : v; } }), path });
	t.after(() => kept.stop());
	await kept.look();
	assert.equal(readMachines(path).machines.length, 1, "one row did not read, so nobody is judged");
	await raw.del(hostKey(broken));
	await raw.zrem(HOST_SET, broken);
	await kept.look();
	assert.equal(readMachines(path).machines.length, 0, "read whole, the same machine goes");
});
