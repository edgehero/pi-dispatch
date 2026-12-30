import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { STALLED_FAILED_REASON } from "../src/bullmq-internals.mjs";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { HOST_TTL_MS, hostKey } from "../src/host-registry.mjs";
import { AWAY_KEY, AWAY_KEPT_MS, AWAY_SHOWN_MS, AWAY_TOLD_MS, HEARD_KEY, SEEN_SET, SEEN_TTL_MS, lostInLine, makeAwayLook, markSeen, readSeen, seenKey } from "../src/host-seen.mjs";
import { makeNeedsPerson } from "../src/needs-person.mjs";
import { makeQueue } from "../src/queue.mjs";
import { checkpointPointerKey } from "../src/run-checkpoint.mjs";

const base = process.env.VALKEY_TEST_URL;
if (!base && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("host-seen integration requires VALKEY_TEST_URL");
const skip = base ? false : "needs VALKEY_TEST_URL";
// The set of machines, the marks and the switch are the whole fleet's, so no other file on this database starts a worker, and this one clears those keys alone.
const url = base ? Object.assign(new URL(base), { pathname: "/15" }).href : null;
let redis;
const clear = async () => { const names = ["build3", "idle", "mini1", "mini2", "ghost"]; await redis.del(SEEN_SET, AWAY_KEY, HEARD_KEY, ...names.map(seenKey), ...names.map(hostKey)); const told = await redis.keys("needs:told:*"); if (told.length > 0) await redis.del(...told); };
before(async () => { if (!skip) { redis = makeRedisClient(url); await clear(); } });
after(async () => { if (redis) { await clear(); await redis.quit(); } });

const JOBS = JSON.stringify([{ id: "gh-7", p: "billing", at: 5 }]);
/** Valkey's own time, which the records are written in: a machine's clock may stand elsewhere, as it does in the suite's run 399 days ahead. */
const valkeyNow = async () => { const [s, us] = await redis.time(); return Number(s) * 1000 + Math.floor(Number(us) / 1000); };
/** As if the last beat was `ms` ago: how long ago it was is read off the expiry alone. */
const ago = (name, ms) => redis.pexpire(seenKey(name), SEEN_TTL_MS - ms);
const one = async (name) => (await readSeen(redis)).find((row) => row.name === name);
const near = (got, want) => assert.ok(Math.abs(got - want) < 5_000, `${got} is about ${want}`);

test("a machine is away a minute after its last beat, with what it ran, and says how long it was gone once it is back", { skip }, async () => {
	await markSeen(redis, "build3", JOBS);
	const first = await one("build3");
	assert.equal(first.away, false);
	assert.equal(first.back, null);
	near(first.at, await valkeyNow());
	await ago("build3", AWAY_SHOWN_MS - 5_000);
	assert.equal((await one("build3")).away, false, "a worker that starts again is back before it");
	await ago("build3", 42 * 60_000);
	const gone = await one("build3");
	assert.equal(gone.away, true);
	near(gone.ageMs, 42 * 60_000);
	assert.deepEqual(gone.jobs.map((j) => j.id), ["gh-7"]);
	await markSeen(redis, "build3", "");
	const back = await one("build3");
	assert.equal(back.away, false);
	assert.deepEqual([back.jobs, back.back.from, back.back.jobs.map((j) => j.id)], [[], first.at, ["gh-7"]]);
	assert.ok(back.back.at >= first.at);
});

test("a restart is no absence, and what is no machine's name or has no time is no row", { skip }, async () => {
	await markSeen(redis, "mini1", "");
	await ago("mini1", AWAY_KEPT_MS - 10_000);
	await markSeen(redis, "mini1", "");
	assert.equal((await one("mini1")).back, null);
	await redis.sadd(SEEN_SET, "../x", "ghost");
	assert.deepEqual((await readSeen(redis)).map((r) => r.name), ["build3", "mini1"]);
});

test("one message when a machine with work has not answered for 10 minutes and one when it is back, however many machines look", { skip }, async () => {
	await clear();
	const said = [];
	const waits = { build3: 2, idle: 0, mini1: 1 };
	const look = (self) => { const needs = makeNeedsPerson({ redis, fire: (f) => said.push([f.jobId, f.event, f.cue, f.tasks, f.address]) }); return makeAwayLook({ redis, self, waitsFor: async (name) => waits[name] ?? 0, tell: needs.say }); };
	const [a, b] = [look("mini1"), look("mini2")];
	const all = async () => { await Promise.all([a.look(), b.look()]); };
	for (const name of ["build3", "idle", "mini1", "mini2"]) await markSeen(redis, name, name === "build3" ? JOBS : "");
	await ago("build3", AWAY_TOLD_MS - 60_000);
	await all(); await all();
	assert.deepEqual(said, [], "nine minutes");
	await ago("build3", AWAY_TOLD_MS + 1_000);
	await ago("idle", AWAY_TOLD_MS + 1_000);
	await all(); await all(); await all();
	assert.deepEqual(said, [["build3", "machine", "away", 2, "/fleet/host?name=build3"]], "once, and never of one that nothing waits for");
	await markSeen(redis, "build3", "");
	waits.build3 = 0;
	await all(); await all();
	assert.deepEqual(said.slice(1), [["build3", "machine", "back", 2, "/fleet/host?name=build3"]]);
	assert.equal(await redis.exists(AWAY_KEY), 0);
	// The next time is another one.
	waits.build3 = 1;
	await ago("build3", AWAY_TOLD_MS + 1_000);
	await all(); await all();
	assert.equal(said.length, 3);
});

test("nobody is told of itself, of a queue that was away, or of a retired machine", { skip }, async () => {
	await clear();
	const said = [];
	const make = (self = "mini1") => makeAwayLook({ redis, self, waitsFor: async () => 1, tell: async (f) => void said.push([f.jobId, f.cue]) });
	await markSeen(redis, "mini1", ""); await markSeen(redis, "build3", "");
	// Valkey was gone for an hour: the first look finds every beat old, and the next one finds them new.
	await ago("mini1", 3_600_000); await ago("build3", 3_600_000);
	const look = make();
	await look.look();
	await markSeen(redis, "mini1", ""); await markSeen(redis, "build3", "");
	await look.look();
	assert.deepEqual(said, []);
	await ago("mini1", AWAY_TOLD_MS + 1); await look.look(); await look.look();
	assert.deepEqual(said, [], "itself");
	await ago("build3", AWAY_TOLD_MS + 1); await look.look(); await look.look();
	assert.deepEqual(said, [["build3", "away"]]);
	await redis.del(seenKey("build3")); await redis.srem(SEEN_SET, "build3");
	await look.look();
	assert.deepEqual([said.length, await redis.exists(AWAY_KEY)], [1, 0], "retired: no word that it is back");
});

test("a run in the shared line that its machine lost counts as work for that machine, while no other one had a slot to pick it up", { skip }, async (t) => {
	const queue = makeQueue(parseConnection(url), { name: "host-seen-line" });
	const pointers = ["gh-1", "gh-2", "gh-3"].map(checkpointPointerKey);
	t.after(async () => { await redis.del(...pointers); await queue.obliterate({ force: true }); await queue.close(); });
	const pointer = (host) => JSON.stringify({ v: 1, host, hostQueue: `pi-jobs@${host}`, seq: 1, attempt: 1, at: 1_000, jobDir: "job-abc" });
	for (const id of ["gh-1", "gh-2", "gh-3", "gh-4"]) await queue.add("github", {}, { jobId: id });
	for (const [i, host] of ["build3", "mini1", "build3"].entries()) await redis.set(pointers[i], pointer(host));
	for (const id of ["gh-1", "gh-2", "gh-4"]) await redis.hset(queue.toKey(id), "defa", STALLED_FAILED_REASON);
	const jobs = ["gh-1", "gh-2", "gh-3", "gh-4", "gh-gone"].map((id) => ({ id }));
	assert.equal(await lostInLine({ redis, queue, name: "build3", jobs }), 1, "gh-2 is kept elsewhere, gh-3 was not lost, gh-4 has nothing kept");
	let asked;
	await markSeen(redis, "build3", JOBS);
	await ago("build3", AWAY_TOLD_MS + 1_000);
	const look = makeAwayLook({ redis, self: "mini1", tell: async () => {}, waitsFor: async (name, ran) => { asked = [name, ran.map((job) => job.id)]; return 0; } });
	await look.look(); await look.look();
	assert.deepEqual(asked, ["build3", ["gh-7"]], "what it ran is handed on");
});

/** As if nobody was heard from for `ms`: each machine's last beat and the fleet's are that old. */
const quiet = async (ms, ...names) => {
	const heard = Number(await redis.hget(HEARD_KEY, "at")) - ms;
	await redis.hset(HEARD_KEY, "at", heard);
	for (const name of names) { await ago(name, ms); await redis.hset(seenKey(name), "at", heard); }
};

test("after Valkey itself was away no machine is said to have been, only what was lost then", { skip }, async () => {
	await clear();
	await markSeen(redis, "build3", JOBS); await markSeen(redis, "mini1", "");
	await quiet(15 * 60_000, "build3", "mini1");
	await markSeen(redis, "mini1", ""); await markSeen(redis, "build3", "");
	assert.equal((await one("mini1")).back, null, "it lost nothing, so there is nothing to tell");
	const back = (await one("build3")).back;
	assert.deepEqual([back.all, back.jobs.map((j) => j.id)], [true, ["gh-7"]]);
	near(back.at - back.from, 15 * 60_000);
	// One machine alone that was away since, with another one heard from all along.
	await redis.hset(HEARD_KEY, "from", 1_000, "to", 200_000);
	await ago("build3", 15 * 60_000);
	await redis.hset(seenKey("build3"), "at", (await valkeyNow()) - 15 * 60_000);
	await markSeen(redis, "build3", "");
	assert.equal((await one("build3")).back.all, false);
});

test("a machine put back on a release that keeps no record is not away while its row is there, and nobody is told so", { skip }, async () => {
	await clear();
	await markSeen(redis, "mini2", JOBS);
	await ago("mini2", AWAY_TOLD_MS + 60_000);
	const said = [];
	const look = makeAwayLook({ redis, self: "mini1", waitsFor: async () => 2, tell: async (f) => void said.push(f.cue) });
	await redis.hset(hostKey("mini2"), "name", "mini2");
	assert.equal((await one("mini2")).away, false);
	await look.look(); await look.look();
	assert.deepEqual(said, []);
	// Just gone, its row still stands for a moment: that is no older release.
	await ago("mini2", HOST_TTL_MS - 5_000);
	assert.equal((await one("mini2")).away, true);
	await ago("mini2", AWAY_TOLD_MS + 60_000);
	await redis.del(hostKey("mini2"));
	assert.equal((await one("mini2")).away, true);
	await look.look(); await look.look();
	assert.deepEqual(said, ["away"]);
	await redis.hset(hostKey("mini2"), "name", "mini2");
	await look.look();
	assert.deepEqual(said, ["away", "back"], "there again on the older release");
});

test("nobody hears that a machine is back who was not told that it was away, whatever the switch says by then", { skip }, async () => {
	await clear();
	const said = [];
	let off = true;
	const look = makeAwayLook({ redis, self: "mini1", waitsFor: async () => 1, off: async () => off, tell: async (f) => { if (!off) said.push(f.cue); } });
	const gone = async () => { await ago("build3", AWAY_TOLD_MS + 1_000); await look.look(); await look.look(); };
	await markSeen(redis, "build3", "");
	await gone();
	off = false;
	await look.look();
	await markSeen(redis, "build3", ""); await look.look();
	assert.deepEqual([said, await redis.exists(AWAY_KEY)], [[], 0]);
	await gone();
	await markSeen(redis, "build3", ""); await look.look();
	assert.deepEqual(said, ["away", "back"]);
});

test("the old record of a machine on an older release goes once its row stood beside it for two minutes, so its later silence is no absence of days", { skip }, async () => {
	await clear();
	const kept = async () => (await redis.exists(seenKey("mini2"))) === 1 && (await redis.sismember(SEEN_SET, "mini2")) === 1;
	await markSeen(redis, "mini2", JOBS); await ago("mini2", 3 * 86_400_000);
	await redis.hset(hostKey("mini2"), "name", "mini2");
	await markSeen(redis, "mini1", "");
	assert.equal(await kept(), true, "a worker that has just come back writes its row a moment before its record");
	await redis.hset(seenKey("mini2"), "older", (await valkeyNow()) - 60_000);
	await markSeen(redis, "mini1", "");
	assert.equal(await kept(), true);
	// Its row goes and comes: the two minutes begin again.
	await redis.del(hostKey("mini2")); await markSeen(redis, "mini1", "");
	assert.equal(await redis.hexists(seenKey("mini2"), "older"), 0);
	await redis.hset(hostKey("mini2"), "name", "mini2"); await redis.hset(seenKey("mini2"), "older", (await valkeyNow()) - AWAY_KEPT_MS - 1_000);
	await markSeen(redis, "mini1", "");
	assert.equal(await kept(), false);
	await redis.del(hostKey("mini2"));
	assert.deepEqual((await readSeen(redis)).map((row) => row.name), ["mini1"]);
	// One that writes its record is never taken for one, however long both stand.
	await markSeen(redis, "build3", ""); await redis.hset(hostKey("build3"), "name", "build3"); await redis.hset(seenKey("build3"), "older", 1);
	await markSeen(redis, "mini1", "");
	assert.equal(await redis.exists(seenKey("build3")), 1);
	await markSeen(redis, "build3", "");
	assert.equal(await redis.hexists(seenKey("build3"), "older"), 0, "its own beat ends the mark, so a later silence is judged anew");
});
