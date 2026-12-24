import assert from "node:assert/strict";
import { after, test } from "node:test";
import * as fs from "node:fs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { diskHeldKey } from "../src/disk-guard.mjs";
import { hostRetryKey } from "../src/host-lost.mjs";
import { MACHINE_JOURNAL_FILE, readJournal } from "../src/machine-journal.mjs";
import { NAME_KEYS, NAME_QUEUES, boundInValkey, jobsOn, nameKnown, nameTaken, removeQueues } from "../src/machine-names.mjs";
import { finishRenameOnce, makeRename, renameAtStart } from "../src/machine-rename.mjs";
import { hostQueueName, makeQueue } from "../src/queue.mjs";
import { validHostResult } from "../src/setup-contract.mjs";
import { killedAfter } from "./helpers/killed-after.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (INT-HOST-REQUESTS `rename`, DES-MACHINE-LEAVES-NOTHING-UNREAD): on a real Valkey, killed at every step.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the rename integration tests require VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const at = 1_800_000_000_000;
let n = 0;
const redis = url ? makeRedisClient(url) : null;
const made = new Set();
const names = new Set();
const open = (name) => { made.add(name); return makeQueue(parseConnection(url), { name }); };
after(async () => {
	if (!redis) return;
	for (const name of made) { const q = open(name); await q.obliterate({ force: true }).catch(() => {}); await q.close(); }
	// Other suites read every machine there is on this Valkey, so none of these stays.
	for (const name of names) for (const { of, set } of NAME_KEYS) if (typeof of === "function") { await redis.del(of(name)); if (set) await redis.srem(set, name); }
	redis.disconnect();
});

/** One machine under a name of its own, with everything a name leaves in Valkey, and its `.env`. */
async function machine() {
	const tag = `t${process.pid}x${++n}`;
	const from = `old-${tag}`, to = `new-${tag}`;
	names.add(from).add(to);
	const dir = tempDir("machine-rename-");
	writeFileSync(join(dir, ".env"), `VALKEY_URL=redis://valkey.example:6379\nPI_WORKER_NAME=${from}\nPI_MAX_TURNS=20\n`, { mode: 0o600 });
	for (const { of, set, fate } of NAME_KEYS) if (typeof of === "function" && fate !== "holds") { if (/^host:(?:h|moving)$/.test(of("").slice(0, -1))) await redis.hset(of(from), "name", from); else await redis.set(of(from), "x"); if (set) await redis.sadd(set, from); }
	const name = () => /^PI_WORKER_NAME=(.*)$/m.exec(readFileSync(join(dir, ".env"), "utf8"))[1];
	const env = (files = fs) => ({ dir, fs: files, uid: process.geteuid?.(), platform: process.platform, processEnv: {}, bootCheck: () => {} });
	return { dir, from, to, name, env };
}
function renameOf(m, over = {}) {
	const scheduled = [];
	const op = makeRename({
		host: m.from, named: true, managed: true, manager: "systemd", dir: m.dir, env: m.env(), fs, now: () => at,
		valkeyHere: async () => false, bound: () => boundInValkey(redis, m.from, { open }), taken: (name) => nameTaken(redis, name, { open }),
		automations: () => 1, receiver: async () => "restart", consoleHere: async () => false, restart: { underWay: () => false, schedule: (r) => scheduled.push(r) }, ...over,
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
	assert.equal(await finishRenameOnce({ dir: m.dir, redis, open, fs, afterwards: async (j) => told.push(j.to) }), true);
	await nothingLeft(m);
	assert.deepEqual(told, [m.to]);
	const now = open(hostQueueName(m.to));
	assert.equal(await now.isPaused(), true);
	assert.deepEqual((await jobsOn(now)).waiting.map((j) => [j.id, j.data.a]).sort(), [["late", 1], ["now", 2]]);
	assert.ok(Math.abs(Number(await redis.zscore(now.toKey("delayed"), "late")) - due) < 4096 * 2, "due when it was due");
	assert.equal((await now.getJob("late")).opts.attempts, 3);
	assert.equal(await redis.exists(diskHeldKey(m.to)), 1);
	await redis.del(diskHeldKey(m.to));
	await now.close();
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
			if (!life.dead() && m.name() === m.to) await finishRenameOnce({ dir: m.dir, redis: life.watch(redis, { later: true }), open: queue, fs: files });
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
		if (journal !== null) assert.equal(await finishRenameOnce({ dir: m.dir, redis, open, fs }), true);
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
	assert.deepEqual(await removeQueues(m.from, { open }), { ok: false, jobs: 1 });
	assert.deepEqual((await jobsOn(own)).waiting.map((j) => j.id), [job.id], "it came after the look and stays");
	assert.deepEqual([await nameKnown(redis, m.from, { open }), await nameKnown(redis, m.to, { open })], [true, false]);
	await job.remove();
	assert.deepEqual(await removeQueues(m.from, { open }), { ok: true });
	for (const { of, set } of NAME_KEYS) if (typeof of === "function") { await redis.del(of(m.from)); if (set) await redis.srem(set, m.from); }
	assert.equal(await nameKnown(redis, m.from, { open }), false);
});
