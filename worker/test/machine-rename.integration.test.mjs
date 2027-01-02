import assert from "node:assert/strict";
import { after, test } from "node:test";
import * as fs from "node:fs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_USE_KEY, agentJobsUseField } from "../src/agent-use.mjs";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { diskHeldKey } from "../src/disk-guard.mjs";
import { hostRetryKey } from "../src/host-lost.mjs";
import { hostKey } from "../src/host-registry.mjs";
import { MACHINE_JOURNAL_FILE, RETIRED_TTL_S, hostRenamedKey, hostRetiredKey, nameInUseAgain, nameNowOf, readJournal, readRenamed, readRetired, writeRenamed, writeRetired } from "../src/machine-journal.mjs";
import { NAME_KEYS, NAME_QUEUES, boundInValkey, claimName, freeName, jobsOn, nameClaimKey, nameKnown, nameTaken, removeQueues } from "../src/machine-names.mjs";
import { finishRenameOnce, makeRename, ownName, renameAtStart } from "../src/machine-rename.mjs";
import { runMachineFinish } from "../src/machine-wiring.mjs";
import { hostQueueName, makeQueue } from "../src/queue.mjs";
import { validHostResult } from "../src/setup-contract.mjs";
import { closeAfter } from "./helpers/close-after.mjs";
import { killedAfter } from "./helpers/killed-after.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (INT-HOST-REQUESTS `rename`, DES-MACHINE-LEAVES-NOTHING-UNREAD): on a real Valkey, killed at every step.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the rename integration tests require VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const at = 1_800_000_000_000;
let n = 0;
/** The wait for who read a machine's row before it went: nobody has here. */
const again = async () => {};
/** What changes something in Valkey: killed at a read is killed at the write before it. */
const WRITES = ["eval", "del", "srem", "hset", "set", "renamenx"];
const redis = url ? makeRedisClient(url) : null;
const left = closeAfter();
const made = new Set();
const names = new Set();
const open = (name) => { made.add(name); return left.keep(makeQueue(parseConnection(url), { name })); };
after(async () => {
	if (!redis) return;
	await left.closeAll();
	for (const name of made) { const q = open(name); await q.obliterate({ force: true }).catch(() => {}); await q.close(); }
	// Other suites read every machine there is on this Valkey, so none of these stays.
	for (const name of names) for (const { of, set } of NAME_KEYS) if (typeof of === "function") { await redis.del(of(name)); if (set) await redis.srem(set, name); }
	for (const name of names) await redis.del(nameClaimKey(name), hostRenamedKey(name), hostRetiredKey(name));
	redis.disconnect();
});

/** One machine under a name of its own, with everything a name leaves in Valkey, and its `.env`. */
async function machine() {
	const tag = `t${process.pid}x${++n}`;
	const from = `old-${tag}`, to = `new-${tag}`;
	names.add(from).add(to);
	const dir = tempDir("machine-rename-");
	writeFileSync(join(dir, ".env"), `VALKEY_URL=redis://valkey.example:6379\nPI_WORKER_NAME=${from}\nPI_MAX_TURNS=20\n`, { mode: 0o600 });
	for (const { of, set, fate } of NAME_KEYS) if (typeof of === "function" && fate !== "holds") { if (/^host:(?:h|moving)$/.test(of("").slice(0, -1))) await redis.hset(of(from), "name", from); else if (/^given:(?:look|gone)$/.test(of("").slice(0, -1))) await redis.sadd(of(from), from); else await redis.set(of(from), "x"); if (set) await redis.sadd(set, from); }
	const name = () => /^PI_WORKER_NAME=(.*)$/m.exec(readFileSync(join(dir, ".env"), "utf8"))[1];
	const env = (files = fs) => ({ dir, fs: files, uid: process.geteuid?.(), platform: process.platform, processEnv: {}, bootCheck: () => {} });
	return { dir, from, to, name, env };
}
function renameOf(m, over = {}) {
	const scheduled = [];
	const op = makeRename({
		host: m.from, named: true, managed: true, manager: "systemd", dir: m.dir, env: m.env(), fs, now: () => at,
		valkeyHere: async () => false, bound: () => boundInValkey(redis, m.from, { open }), taken: (name) => nameTaken(redis, name, { open }),
		automations: () => 1, receiver: async () => "restart", consoleHere: async () => false, restart: { underWay: () => false, schedule: (r) => scheduled.push(r) }, claim: (name, token) => claimName(redis, name, token), free: (name, token) => freeName(redis, name, token), ...over,
	});
	return { op, scheduled };
}
async function nothingLeft(m) {
	for (const { of, set } of NAME_KEYS) if (typeof of === "function") { assert.equal(await redis.exists(of(m.from)), 0, of(m.from)); if (set) assert.equal(await redis.sismember(set, m.from), 0, `${set} still lists it`); }
	for (const { of } of NAME_QUEUES) assert.deepEqual(await redis.keys(`bull:${of(m.from)}:*`), [], of(m.from));
	assert.equal(existsSync(join(m.dir, MACHINE_JOURNAL_FILE)), false);
}

test("a rename: planned, applied, restarted, and nothing goes by the old name; a pause and a held disk go along", { skip }, async () => {
	const m = await machine();
	const own = open(hostQueueName(m.from));
	await own.pause();
	await redis.hset(AGENT_USE_KEY, m.from, "{}", agentJobsUseField(m.from), "{}");
	const { op, scheduled } = renameOf(m);
	const plan = await op.plan({ to: m.to });
	assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op: "rename", phase: "plan", ...plan }), true, JSON.stringify(plan));
	assert.deepEqual([plan.plan.automations, plan.plan.bound], [1, []]);
	assert.equal((await op.apply({ to: `${m.to}2` }, plan.digest, { by: "alice" })).reason, "plan-stale", "bound to the name a person saw");
	const got = await op.apply({ to: m.to }, plan.digest, { by: "alice" });
	assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op: "rename", phase: "apply", ...got }), true, JSON.stringify(got));
	assert.equal(m.name(), m.to);
	assert.deepEqual(scheduled, [{ mode: "drained", deadlineMs: 1_800_000 }]);
	assert.equal((await op.plan({ to: m.to })).reason, "machine-changing", "one at a time");
	// A cron's job that came onto the old queue before the restart, one due later among them.
	await own.add("job", { a: 1 }, { jobId: "late", attempts: 3, delay: 3_600_000 });
	await own.add("job", { a: 2 }, { jobId: "now" });
	const due = Number(await redis.zscore(own.toKey("delayed"), "late"));
	await own.close();
	assert.equal(renameAtStart({ dir: m.dir, workerName: m.to, env: m.env(), fs }), "go-on");
	const told = [];
	await writeRenamed(redis, { from: m.to, to: "elsewhere", at: 1 });
	assert.equal(await finishRenameOnce({ again, dir: m.dir, redis, open, fs, afterwards: async (j) => told.push(j.to) }), true);
	assert.equal(await readRenamed(redis, m.to), null, "it goes by that name now, whoever had it before");
	await redis.del(hostRenamedKey(m.to));
	await nothingLeft(m);
	assert.deepEqual(told, [m.to]);
	assert.equal(await redis.hexists(AGENT_USE_KEY, m.from), 0, "what an agent there said stands under one name (issue #1778)");
	assert.equal(await redis.hexists(AGENT_USE_KEY, agentJobsUseField(m.from)), 0, "and so does what the sign-in of its jobs said (issue #1896)");
	// The page of the name it had says which it has now, until a machine takes that name.
	assert.equal((await readRenamed(redis, m.from)).to, m.to);
	assert.equal(await redis.ttl(hostRenamedKey(m.from)), -1);
	await redis.del(hostRenamedKey(m.from));
	const now = open(hostQueueName(m.to));
	assert.equal(await now.isPaused(), true);
	assert.deepEqual((await jobsOn(now)).waiting.map((j) => [j.id, j.data.a]).sort(), [["late", 1], ["now", 2]]);
	assert.ok(Math.abs(Number(await redis.zscore(now.toKey("delayed"), "late")) - due) < 4096 * 2, "due when it was due");
	assert.equal((await now.getJob("late")).opts.attempts, 3);
	assert.equal(await redis.exists(diskHeldKey(m.to)), 1);
	await redis.del(diskHeldKey(m.to));
	await now.close();
});

test("a name a machine had leads to the one it has now, over any number of renames, and never to another machine's", { skip }, async () => {
	const t = `t${process.pid}x${++n}`;
	const [a, b, c, d, m, x] = ["a", "b", "c", "d", "m", "x"].map((s) => `chain-${s}-${t}`);
	for (const name of [a, b, c, d, m, x]) names.add(name);
	const went = async (from, to, when) => { await writeRenamed(redis, { from, to, at: when }); await nameInUseAgain(redis, to); };
	const now = async (host) => (await readRenamed(redis, host))?.to ?? null;
	await went(a, b, 100);
	await went(b, c, 200);
	assert.deepEqual([await now(a), await now(b), await now(c)], [c, c, null]);
	assert.equal((await readRenamed(redis, a)).at, 100, "when it left the name that is asked for");
	// A new machine takes the name in between, and then gets another name itself.
	await nameInUseAgain(redis, b);
	assert.equal(await redis.ttl(hostRenamedKey(b)), -1, "marked, and it does not end for that");
	assert.deepEqual([await now(a), await now(b)], [c, null]);
	await went(b, d, 300);
	assert.deepEqual([await now(a), await now(b)], [c, d], "each its own machine");
	// Another machine left this name before this one came to it.
	await went(d, m, 400);
	await went(c, d, 500);
	assert.deepEqual([await now(a), await now(d)], [d, null], "where it is, and not where the one before it went");
	await redis.del(hostRenamedKey(m));
	// There and back.
	await went(m, x, 100);
	await went(x, m, 200);
	assert.deepEqual([await now(m), await now(x)], [null, m]);
	await went(m, x, 300);
	assert.deepEqual([await now(m), await now(x)], [x, null]);
	// The last step done again after a cut is the same rename.
	await writeRenamed(redis, { from: m, to: x, at: 400 });
	assert.equal((await readRenamed(redis, m)).at, 300);
	// A record nobody wrote so: it ends.
	await redis.set(hostRenamedKey(a), JSON.stringify({ v: 1, went: [{ to: a, at: 1 }] }));
	assert.equal(await readRenamed(redis, a), null);
	await redis.set(hostRenamedKey(a), "{");
	assert.equal(await readRenamed(redis, a), null);
});

test("no rename while a fleet upgrade is on; and no job begins between its look and its restart", { skip }, async () => {
	const m = await machine();
	assert.equal((await renameOf(m, { upgrading: async () => true }).op.plan({ to: m.to })).reason, "fleet-upgrading");
	assert.equal((await renameOf(m, { upgrading: async () => { throw new Error("no"); } }).op.plan({ to: m.to })).reason, "fleet-upgrading", "not read is not none");
	const calls = [];
	const seams = { hold: () => calls.push("hold"), release: () => calls.push("release"), unmark: async () => calls.push("unmark"), bound: async () => { calls.push("look"); return []; }, taken: async () => false };
	const { digest } = await renameOf(m).op.plan({ to: m.to });
	const late = renameOf(m, { ...seams, mark: async () => false });
	assert.equal((await late.op.apply({ to: m.to }, digest)).reason, "fleet-upgrading");
	assert.deepEqual([calls, late.scheduled, existsSync(join(m.dir, MACHINE_JOURNAL_FILE)), m.name()], [["hold", "look", "release"], [], false, m.from]);
	calls.length = 0;
	assert.equal((await renameOf(m, { ...seams, mark: async () => true, claim: async () => false }).op.apply({ to: m.to }, digest)).reason, "name-taken");
	assert.deepEqual(calls, ["hold", "look", "release", "unmark"]);
	calls.length = 0;
	const done = await renameOf(m, { ...seams, mark: async () => true }).op.apply({ to: m.to }, digest, { by: "ann" });
	assert.equal(done.state, "applied", done.reason);
	assert.deepEqual(calls, ["hold", "look"], "it takes none until it is another");
});

test("a rename is refused for each thing that is bound to the machine, and nothing is written", { skip }, async () => {
	const m = await machine();
	const own = open(hostQueueName(m.from));
	await own.add("job", { kind: "github" }, { jobId: "waits" });
	await redis.hset(hostRetryKey(m.from), "pi-jobs:x:1", "{}");
	const got = await renameOf(m).op.plan({ to: m.to });
	assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op: "rename", phase: "plan", ...got }), true, JSON.stringify(got));
	assert.equal(got.reason, "machine-bound");
	assert.deepEqual(got.plan.bound, [{ what: "queued", count: 1, names: ["waits"] }, { what: "retrying", count: 1, names: ["pi-jobs:x:1"] }]);
	await redis.del(hostRetryKey(m.from));
	await (await own.getJob("waits")).remove();
	const cases = [
		[{ valkeyHere: async () => true }, "holds-valkey"], [{ valkeyHere: async () => null }, "valkey-unknown"], [{ named: false }, "not-named"], [{ managed: false }, "not-managed"],
		[{ bound: async () => { throw new Error("no"); } }, "bound-unread"], [{ taken: async () => true }, "name-taken"],
	];
	for (const [over, reason] of cases) assert.equal((await renameOf(m, over).op.plan({ to: m.to })).reason, reason);
	writeFileSync(join(m.dir, ".env"), "PI_MAX_TURNS=20\n");
	assert.equal((await renameOf(m).op.plan({ to: m.to })).reason, "name-shadowed", "a name from elsewhere stays there");
	const other = open(hostQueueName(m.to));
	await other.add("job", {}, { jobId: "theirs" });
	assert.equal(await nameTaken(redis, m.to, { open }), true, "a queue with work in it has an owner");
	await other.close();
	await own.close();
	assert.equal(existsSync(join(m.dir, MACHINE_JOURNAL_FILE)), false);
});

test("killed at any step, the machine has one name and the next start leaves nothing under the other", { skip, timeout: 240_000 }, async () => {
	const ends = { before: 0, after: 0 };
	for (let kill = 0, over = false; !over; kill += 1) {
		const m = await machine();
		const plan = await renameOf(m).op.plan({ to: m.to });
		assert.equal(plan.state, "planned");
		// The whole of it in one process that dies after `kill` calls: the files, then the queues and the keys.
		const life = killedAfter(kill);
		const files = life.watch(fs, { only: ["writeFileSync", "renameSync", "rmSync", "writeSync", "openSync", "fchmodSync"] });
		const jobs = (got) => (Array.isArray(got) ? got.map((j) => life.watch(j, { only: ["remove"], later: true })) : got);
		const queue = (name) => life.watch(open(name), { only: ["pause", "add", "obliterate", "getJobs"], wrap: { getJobs: jobs }, later: true });
		const straggler = open(hostQueueName(m.from));
		await straggler.pause();
		try {
			await renameOf(m, { fs: files, env: m.env(files) }).op.apply({ to: m.to }, plan.digest, { by: "alice" });
			await straggler.add("job", { a: 1 }, { jobId: "straggler" });
			if (!life.dead() && m.name() === m.to) await finishRenameOnce({ again, dir: m.dir, redis: life.watch(redis, { only: WRITES, later: true }), open: queue, fs: files });
			over = !life.dead();
		} catch (error) {
			assert.equal(error.code, "KILLED", error.stack);
		}
		// Whoever starts it again: the name its file gives it, as often as it asks to be started again.
		let starts = 0;
		for (let said = "restart"; said === "restart"; starts += 1) {
			assert.ok(starts < 3, `kill ${kill}: it goes round`);
			assert.ok([m.from, m.to].includes(m.name()), `kill ${kill}: one of its two names`);
			said = renameAtStart({ dir: m.dir, workerName: m.name(), env: m.env(), fs });
		}
		const { journal } = readJournal(m.dir, { fs });
		if (journal !== null) assert.equal(await finishRenameOnce({ again, dir: m.dir, redis, open, fs }), true);
		ends[m.name() === m.to ? "after" : "before"] += 1;
		const now = open(hostQueueName(m.name()));
		const there = (await jobsOn(now)).waiting.map((j) => j.id);
		if (m.name() === m.to) {
			await nothingLeft(m);
			assert.deepEqual(there, there.length > 0 ? ["straggler"] : [], `kill ${kill}: the job is on the queue somebody reads, once`);
			assert.equal(await now.isPaused(), true, `kill ${kill}: still paused`);
		} else {
			assert.equal(journal, null, `kill ${kill}`);
			assert.equal(await redis.exists(diskHeldKey(m.from)), 1, `kill ${kill}: the old name is whole`);
			assert.equal(await redis.exists(diskHeldKey(m.to)), 0);
		}
		await redis.del(...NAME_KEYS.filter((k) => k.of).flatMap((k) => [k.of(m.from), k.of(m.to)]));
		for (const { set } of NAME_KEYS) if (set) await redis.srem(set, m.from, m.to);
		await now.close();
		await straggler.close();
	}
	assert.ok(ends.before > 0 && ends.after > 10, JSON.stringify(ends));
});

test("a name the service gets from elsewhere is not fought: the old one is put back once and it is over", { skip }, async () => {
	const m = await machine();
	const { op } = renameOf(m);
	await op.apply({ to: m.to }, (await op.plan({ to: m.to })).digest, { by: "alice" });
	const start = () => renameAtStart({ dir: m.dir, workerName: m.from, env: m.env(), fs });
	assert.equal(start(), "restart", "the first time it may have been cut short");
	assert.equal(start(), "dropped");
	assert.equal(m.name(), m.from);
	assert.equal(start(), "none");
	await redis.del(...NAME_KEYS.filter((k) => k.of).map((k) => k.of(m.from)));
	for (const { set } of NAME_KEYS) if (set) await redis.srem(set, m.from);
});

test("a queue with a job in line is never removed, and a name nothing goes by is not known", { skip }, async (t) => {
	const m = await machine();
	const own = open(hostQueueName(m.from));
	t.after(() => own.close());
	const job = await own.add("run", { a: 1 });
	assert.deepEqual(await removeQueues(redis, m.from, { open }), { ok: false, jobs: 1 });
	assert.deepEqual((await jobsOn(own)).waiting.map((j) => j.id), [job.id], "it came after the look and stays");
	assert.deepEqual([await nameKnown(redis, m.from, { open }), await nameKnown(redis, m.to, { open })], [true, false]);
	await job.remove();
	assert.deepEqual(await removeQueues(redis, m.from, { open }), { ok: true });
	for (const { of, set } of NAME_KEYS) if (typeof of === "function") { await redis.del(of(m.from)); if (set) await redis.srem(set, m.from); }
	assert.equal(await nameKnown(redis, m.from, { open }), false);
});

test("one name, two machines: one gets it, whoever asks first; the other keeps its own and nothing of it is changed", { skip }, async () => {
	const [a, b] = [await machine(), await machine()];
	const to = a.to;
	// Both have looked before either applies, and the row of a machine is not what decides it.
	const [oa, ob] = [renameOf(a, { taken: async () => false }).op, renameOf(b, { taken: async () => false }).op];
	const [pa, pb] = [await oa.plan({ to }), await ob.plan({ to })];
	const got = await Promise.all([oa.apply({ to }, pa.digest, { by: "alice" }), ob.apply({ to }, pb.digest, { by: "bob" })]);
	assert.deepEqual(got.map((g) => [g.state, g.reason]).sort(), [["applied", "ready"], ["refused", "name-taken"]]);
	const [won, lost] = got[0].state === "applied" ? [a, b] : [b, a];
	assert.deepEqual([won.name(), lost.name(), readJournal(lost.dir).journal], [to, lost.from, null]);
	assert.equal((await renameOf(lost).op.plan({ to })).reason, "name-taken", "and it stays taken until that rename is done");
	assert.equal(await finishRenameOnce({ again, dir: won.dir, redis, open, fs }), true);
	assert.equal(await redis.exists(nameClaimKey(to)), 0);
	// An apply that changed nothing gives the name back.
	const broken = renameOf(lost, { env: { ...lost.env(), fs: { ...fs, renameSync: () => { throw Object.assign(new Error("x"), { code: "EIO" }); } } } });
	const plan = await broken.op.plan({ to: lost.from === b.from ? b.to : `${lost.from}2` });
	assert.notEqual((await broken.op.apply({ to: plan.plan.to }, plan.digest, { by: "bob" })).state, "applied");
	if (readJournal(lost.dir).journal === null) assert.equal(await redis.exists(nameClaimKey(plan.plan.to)), 0);
	await redis.del(nameClaimKey(plan.plan.to));
});

test("a machine whose row somebody removed still has its name: its worker is connected", { skip }, async () => {
	const { Worker } = await import("bullmq");
	const m = await machine();
	const w = left.keep(new Worker(hostQueueName(m.to), async () => {}, { connection: parseConnection(url) }));
	await w.waitUntilReady();
	assert.equal(await redis.exists(hostKey(m.to)), 0);
	assert.equal((await renameOf(m).op.plan({ to: m.to })).reason, "name-taken");
	await w.close();
	for (let i = 0; i < 100 && await nameTaken(redis, m.to, { open }); i += 1) await new Promise((r) => setTimeout(r, 25));
	assert.equal((await renameOf(m).op.plan({ to: m.to })).state, "planned");
	await redis.del(...NAME_KEYS.filter((k) => k.of).map((k) => k.of(m.from)));
	for (const { set } of NAME_KEYS) if (set) await redis.srem(set, m.from);
});

test("a start under the new name looks once more: another that lives there keeps it, this one goes back to its own", { skip }, async () => {
	const { Worker } = await import("bullmq");
	const beats = async (name, at) => redis.hset(hostKey(name), "name", name, "beatAt", String(at));
	const look = { waitMs: 40, everyMs: 10 };
	const renamed = async () => { const m = await machine(); const { op } = renameOf(m); await op.apply({ to: m.to }, (await op.plan({ to: m.to })).digest, { by: "alice" }); assert.equal(m.name(), m.to); return m; };
	const start = (m, over = {}) => ownName({ dir: m.dir, redis, open, env: m.env(), fs, ...look, ...over });
	const back = async (m, why) => { assert.deepEqual([m.name(), readJournal(m.dir).journal, await redis.exists(hostKey(m.from), diskHeldKey(m.from))], [m.from, null, 2], why); };
	// Its own, also with the row of its last start still there.
	const own = await renamed();
	assert.equal(await start(own), "go-on");
	await beats(own.to, 1);
	assert.equal(await start(own), "go-on");
	assert.equal(readJournal(own.dir).journal.on, true, "and from here on it only goes forward");
	// One that beats on.
	const beaten = await renamed();
	await beats(beaten.to, 1);
	let t = 1;
	assert.equal(await start(beaten, { wait: async () => { t += 1; await beats(beaten.to, t); } }), "restart");
	await back(beaten, "a row that beats on is another's");
	// One that is connected.
	const m = await renamed();
	const w = left.keep(new Worker(hostQueueName(m.to), async () => {}, { connection: parseConnection(url) }));
	await w.waitUntilReady();
	assert.equal(await start(m), "restart");
	await back(m, "a worker that is connected is another's");
	await w.close();
	// One whose hold on the name ran out, and another took it.
	const late = await renamed();
	await redis.set(nameClaimKey(late.to), "f".repeat(32));
	assert.equal(await start(late), "restart");
	await back(late, "another rename has the name");
	assert.equal(await redis.get(nameClaimKey(late.to)), "f".repeat(32), "and keeps it");
	for (const x of [own, beaten, m, late]) { await redis.del(...NAME_KEYS.filter((k) => k.of).flatMap((k) => [k.of(x.from), k.of(x.to)]), nameClaimKey(x.to)); for (const { set } of NAME_KEYS) if (set) await redis.srem(set, x.from, x.to); }
});

/** A worker's connection under a name, as this machine's own from before its power went looks to Valkey. */
async function oldConnection(name) {
	const { Worker } = await import("bullmq");
	const w = left.keep(new Worker(hostQueueName(name), async () => {}, { connection: parseConnection(url), autorun: false }));
	await w.waitUntilReady();
	return w;
}
const clear = async (...machines) => { for (const x of machines) { await redis.del(...NAME_KEYS.filter((k) => k.of).flatMap((k) => [k.of(x.from), k.of(x.to)]), nameClaimKey(x.to)); for (const { set } of NAME_KEYS) if (set) await redis.srem(set, x.from, x.to); } };
const idsOn = async (name) => { const q = open(hostQueueName(name)); try { return (await jobsOn(q)).waiting.map((j) => j.id).sort(); } finally { await q.close(); } };

test("jobs came while it was renamed, and it is cut at any step from its first start under the new name: it only goes forward from there, whatever stands under that name", { skip, timeout: 300_000 }, async () => {
	const ends = { restart: 0, wait: 0 };
	for (let kill = 0, over = false; !over; kill += 1) {
		const m = await machine();
		const { op } = renameOf(m);
		await op.apply({ to: m.to }, (await op.plan({ to: m.to })).digest, { by: "alice" });
		const own = open(hostQueueName(m.from));
		for (const [i, id] of ["one", "two"].entries()) await own.add("job", { id }, { jobId: id, timestamp: at + i });
		const life = killedAfter(kill);
		const files = life.watch(fs, { only: ["writeFileSync", "renameSync", "rmSync", "writeSync", "openSync"] });
		try {
			const look = { waitMs: 20, everyMs: 10 };
			const first = await ownName({ dir: m.dir, redis, open, env: m.env(files), fs: files, ...look });
			if (life.dead()) throw Object.assign(new Error("its journal was not written"), { code: "KILLED" });
			assert.equal(first, "go-on");
			await finishRenameOnce({ again, dir: m.dir, redis: life.watch(redis, { only: WRITES, later: true }), open, fs: files });
			over = !life.dead();
		} catch (error) { assert.equal(error.code, "KILLED", error.stack); }
		if (over) { assert.deepEqual([await idsOn(m.to), await idsOn(m.from)], [["one", "two"], []]); await own.close(); await clear(m); break; }
		// It comes up again, with its old connection still there, or with its reservation taken by another meanwhile.
		const stolen = kill % 2 === 1;
		const w = stolen ? null : await oldConnection(m.to);
		if (stolen) await redis.set(nameClaimKey(m.to), "f".repeat(32));
		const said = [];
		const start = () => ownName({ dir: m.dir, redis, open, env: m.env(), fs, waitMs: 20, everyMs: 10, log: (event, f) => said.push([event, f.why]) });
		const { journal } = readJournal(m.dir);
		if (journal === null) { over = true; assert.deepEqual(await idsOn(m.to), ["one", "two"]); await w?.close(); await own.close(); await clear(m); break; }
		const got = await start();
		ends[got] += 1;
		if (got === "restart") {
			assert.notEqual(journal.on, true, `kill ${kill}`);
			assert.deepEqual([m.name(), await idsOn(m.from), await idsOn(m.to)], [m.from, ["one", "two"], []], `kill ${kill}: the old name is whole`);
			await w?.close();
		} else {
			const why = stolen ? "name-reserved" : "name-in-use";
			assert.deepEqual([got, journal.on, m.name(), readJournal(m.dir).journal.waits, said], ["wait", true, m.to, why, [["machine_rename_waits", why]]], `kill ${kill}`);
			assert.equal(await start(), "wait", "for as long as it takes");
			await w?.close();
			if (stolen) await redis.del(nameClaimKey(m.to));
			let last = "wait";
			for (let i = 0; i < 50 && last === "wait"; i += 1) last = await start();
			assert.deepEqual([last, readJournal(m.dir).journal.waits], ["go-on", undefined]);
			assert.equal(await finishRenameOnce({ again, dir: m.dir, redis, open, fs }), true);
			assert.deepEqual([await idsOn(m.to), await idsOn(m.from)], [["one", "two"], []], `kill ${kill}: every job on the queue somebody reads`);
		}
		await own.close();
		await clear(m);
	}
	assert.ok(ends.restart > 0 && ends.wait > 8, JSON.stringify(ends));
});

test("under a name it only goes forward to: a file somebody changed is written again, a name from elsewhere is waited out, and neither puts the old one back", { skip }, async () => {
	const m = await machine();
	const { op } = renameOf(m);
	await op.apply({ to: m.to }, (await op.plan({ to: m.to })).digest, { by: "alice" });
	assert.equal(await ownName({ dir: m.dir, redis, open, env: m.env(), fs, waitMs: 20, everyMs: 10 }), "go-on");
	const start = (workerName, over = {}) => renameAtStart({ dir: m.dir, workerName, env: m.env(), fs, ...over });
	// Also where an earlier start tried it once already, or runs under a third name: neither is a reason to go back.
	for (const [runsAs, tried] of [[m.from, false], [m.from, true], ["a-third", true]]) {
		writeFileSync(join(m.dir, MACHINE_JOURNAL_FILE), JSON.stringify({ ...readJournal(m.dir).journal, tried }));
		writeFileSync(join(m.dir, ".env"), readFileSync(join(m.dir, ".env"), "utf8").replace(/^PI_WORKER_NAME=.*$/m, `PI_WORKER_NAME=${m.from}`));
		assert.deepEqual([start(runsAs), m.name()], ["restart", m.to], `${runsAs} ${tried}`);
	}
	for (let i = 0; i < 3; i += 1) assert.deepEqual([start(m.from), m.name(), readJournal(m.dir).journal.waits], ["wait", m.to, "name-shadowed"]);
	assert.deepEqual([start(m.from, { lock: () => ({ refusal: "setup-busy" }) }), readJournal(m.dir).journal.waits], ["wait", "setup-lock"]);
	assert.equal(start(m.to), "go-on");
	await clear(m);
});

test("one that cannot write down that it only goes forward does not go on", { skip }, async () => {
	const m = await machine();
	const { op } = renameOf(m);
	await op.apply({ to: m.to }, (await op.plan({ to: m.to })).digest, { by: "alice" });
	const own = open(hostQueueName(m.from));
	await own.add("job", {}, { jobId: "one" });
	const full = { ...fs, fsyncSync: () => { throw Object.assign(new Error("x"), { code: "ENOSPC" }); } };
	const said = [];
	assert.equal(await ownName({ dir: m.dir, redis, open, env: m.env(), fs: full, waitMs: 20, everyMs: 10, log: (event, f) => said.push([f.why, f.code]) }), "wait");
	assert.deepEqual(said, [["journal", "ENOSPC"]]);
	await assert.rejects(finishRenameOnce({ again, dir: m.dir, redis, open, fs: full }), { code: "ENOSPC" });
	assert.deepEqual([await idsOn(m.from), await idsOn(m.to)], [["one"], []]);
	await own.obliterate({ force: true });
	await own.close();
	await clear(m);
});

test("pi-dispatch machine finish holds the name against another's reservation, and never against a worker that has it", { skip }, async () => {
	const m = await machine();
	const { op } = renameOf(m);
	await op.apply({ to: m.to }, (await op.plan({ to: m.to })).digest, { by: "alice" });
	const own = open(hostQueueName(m.from));
	await own.add("job", {}, { jobId: "one" });
	assert.equal(await ownName({ dir: m.dir, redis, open, env: m.env(), fs, waitMs: 20, everyMs: 10 }), "go-on");
	await redis.set(nameClaimKey(m.to), "f".repeat(32));
	const run = async (running) => {
		const out = [];
		const service = async () => ({ serviceUnitState: async () => ({ installed: true, running }), runService: async () => 0 });
		const code = await runMachineFinish({ env: { PI_WORKER_NAME: m.to, VALKEY_URL: url }, shellEnv: {}, dir: m.dir, home: m.dir, backends: ["local"], spawnFn: () => { throw new Error("no program here"); }, service, look: { waitMs: 20, everyMs: 10 }, out: (t) => out.push(t) });
		return [code, out.join("")];
	};
	// Its worker runs: the person's word goes to Valkey, and the jobs are that worker's to move.
	const [busy, said] = await run(true);
	assert.deepEqual([busy, await redis.get(nameClaimKey(m.to)), await idsOn(m.from)], [1, readJournal(m.dir).journal.token, ["one"]]);
	assert.match(said, /its worker, which runs, does the rest by itself\. The name is held for this machine now/);
	const w = await oldConnection(m.to);
	await redis.set(nameClaimKey(m.to), "f".repeat(32));
	const [no, why] = await run(false);
	assert.deepEqual([no, await idsOn(m.from)], [1, ["one"]]);
	assert.match(why, /^Another worker goes by the name .*give that one another name in its console once no job is in line for it, or stop its worker there: pi-dispatch service stop\./);
	await w.close();
	await new Promise((r) => setTimeout(r, 200));
	assert.equal((await run(false))[0], 0);
	assert.deepEqual([await idsOn(m.to), readJournal(m.dir).journal], [["one"], null]);
	await own.close();
	await clear(m);
});

test("a machine that is gone is known as gone for as long as no other has its name: a file may name it a year later, and nobody waits for it for ever", { skip }, async () => {
	const t = `t${process.pid}x${++n}`, [old, gone, off] = ["old", "gone", "off"].map((s) => `kept-${s}-${t}`);
	for (const name of [old, gone, off]) names.add(name);
	const now = (host) => nameNowOf(redis, host, { inUse: async () => false });
	const retire = (host, more) => writeRetired(redis, { v: 1, host, at: Date.now(), by: "ann", from: "machine", done: true, steps: [], ...more });
	await writeRenamed(redis, { from: old, to: gone, at: 100 });
	await retire(gone);
	await retire(off, { done: false, off: "deadline" });
	// Nothing here ends by itself: with an end, a job would wait for the machine's name again from that day on.
	assert.deepEqual([await redis.ttl(hostRenamedKey(old)), await redis.ttl(hostRetiredKey(gone))], [-1, -1]);
	assert.deepEqual([await now(old), await now(gone), await now(off)], [null, null, off], "one that was called off is there");
	const ends = await redis.ttl(hostRetiredKey(off));
	assert.ok(ends > 0 && ends <= RETIRED_TTL_S, "and what was only called off is forgotten");
	// A machine takes the name: it is that machine from its start on, also before it has a queue.
	await nameInUseAgain(redis, gone);
	assert.deepEqual([await readRetired(redis, gone), await now(gone)], [null, gone]);
});
