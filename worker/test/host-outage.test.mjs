// Issue #1422: a job its machine lost runs again, once. What must never happen: a job that failed by itself run again, one
// run twice, one run beside its own container that still works, or one counted twice.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOST_RETRY_GIVE_UP_MS, HOST_WELL_MS, hostRetryKey, makeHostOutage, parseLost } from "../src/host-outage.mjs";
import { STALLED_FAILED_REASON } from "../src/index.mjs";

function fakeRedis() {
	const strings = new Map(), hashes = new Map();
	const hash = (k) => hashes.get(k) ?? hashes.set(k, new Map()).get(k);
	return {
		strings, hash,
		set: async (k, v) => void strings.set(k, v),
		get: async (k) => strings.get(k) ?? null,
		hgetall: async (k) => Object.fromEntries(hash(k)),
		hlen: async (k) => hash(k).size,
		hdel: async (k, f) => Number(hash(k).delete(f)),
		eval: async (_script, _n, claim, list, entry, field, _ttl, max) => {
			if (strings.has(claim) || hash(list).size >= Number(max)) return 0;
			strings.set(claim, entry);
			hash(list).set(field, entry);
			return 1;
		},
	};
}
function world(over = {}) {
	const w = { up: true, full: false, gone: true, at: 1_000_000_000, told: [], given: [], retried: [], goneAsked: [], logs: [], state: "failed", redis: fakeRedis() };
	w.job = { id: "gh-1", queueName: "pi-dispatch", timestamp: 1, processedOn: w.at - 600_000, attemptsMade: 2, finishedOn: w.at, opts: { attempts: 2 }, data: { kind: "github" } };
	w.stored = { ...w.job, getState: async () => w.state, retry: async (from) => { w.retried.push(from); w.state = "waiting"; } };
	w.make = () => makeHostOutage({
		redis: w.redis, host: "mini1", answers: async () => w.up, diskFull: () => w.full,
		containerOf: (job) => ({ name: `pi-job-${job.id}`, venue: "local" }),
		containerGone: async (name, venue, o) => { w.goneAsked.push([name, venue, o]); return w.gone; },
		queueOf: () => ({ getJob: async () => w.stored }),
		tell: (job) => w.told.push(job.id), giveUp: (job) => w.given.push(job.id),
		log: (event) => w.logs.push(event), now: () => w.at, sleep: async () => { w.slept?.(); }, ...over,
	});
	w.outage = w.make();
	w.well = async () => { w.up = true; w.full = false; await w.outage.drain(); w.at += HOST_WELL_MS; await w.outage.drain(); };
	return w;
}
const infra = (over = {}) => Object.assign(new Error("docker"), { name: "InfraRetry", reason: "container-exit-unknown", budgetReserved: true, ...over });

test("a job lost while Docker was down waits, is told once, and runs again once when Docker is back", async () => {
	const w = world();
	w.up = false;
	assert.equal(await w.outage.adopt(w.job, infra()), true);
	assert.deepEqual(w.told, ["gh-1"]);
	await w.outage.drain();
	assert.deepEqual(w.retried, [], "not while Docker is down");
	await w.well();
	assert.deepEqual(w.retried, ["failed"]);
	assert.deepEqual(w.goneAsked, [["pi-job-gh-1", "local", { force: true }]]);
	assert.equal(await w.outage.slotKept(w.job), true, "its lost attempt's slot is still counted");
	assert.equal(await w.outage.slotKept({ ...w.job, attemptsMade: 3 }), false, "for that one attempt alone");
	// The second loss is an ordinary failure.
	w.up = false;
	assert.equal(await w.outage.adopt({ ...w.job, attemptsMade: 3 }, infra()), false);
	await w.well();
	assert.equal(w.retried.length, 1);
});
test("two workers that see one loss file it once", async () => {
	const w = world();
	w.up = false;
	const got = await Promise.all([w.outage.adopt(w.job, infra()), w.make().adopt(w.job, infra())]);
	assert.deepEqual(got.sort(), [false, true]);
});
test("Docker has to stay well for a while before a job goes back", async () => {
	const w = world();
	w.up = false;
	await w.outage.adopt(w.job, infra());
	w.up = true;
	await w.outage.drain();
	assert.deepEqual(w.retried, []);
	w.up = false; w.at += HOST_WELL_MS;
	await w.outage.drain();
	w.up = true;
	await w.outage.drain();
	assert.deepEqual(w.retried, [], "it went down between: the wait starts again");
});
test("a container that still runs, or that nothing can say of, holds its job back", async () => {
	for (const gone of [false, null]) {
		const w = world();
		w.up = false;
		await w.outage.adopt(w.job, infra());
		w.gone = gone;
		await w.well();
		assert.deepEqual(w.retried, []);
		w.gone = true;
		await w.outage.drain();
		assert.deepEqual(w.retried, ["failed"]);
	}
});
test("a job that failed by itself is never run again", async () => {
	const w = world();
	assert.equal(await w.outage.adopt(w.job, infra()), false, "Docker answers, both times it is asked");
	w.up = false;
	for (const [why, job, err] of [
		["a provider's signed failure", w.job, infra({ providerFailure: { kind: "auth" } })],
		["one the queue is told never to retry", w.job, infra({ name: "UnrecoverableError" })],
		["a configuration refused", w.job, infra({ piDispatchConfig: true })],
		["a reason of its own", w.job, infra({ reason: "recovery-failed" })],
		["a job with one attempt", { ...w.job, opts: { attempts: 1 } }, infra()],
		["a recovery", { ...w.job, data: { kind: "github", recoveryOf: "gh-0" } }, infra()],
		["a council", { ...w.job, data: { kind: "council" } }, infra()],
		["a local event", { ...w.job, data: { kind: "local", localEvent: {} } }, infra()],
	]) assert.equal(await w.outage.adopt(job, err), false, why);
	assert.equal(await w.outage.adopt(w.job, new Error("plain")), true, "a throw with no reason is a worker error");
});
test("a fault long before the end explains nothing, and one in the last minute does", async () => {
	const w = world();
	w.up = false;
	await w.outage.look();
	w.up = true; w.at += 120_000;
	assert.equal(await w.outage.adopt(w.job, infra()), false);
	const v = world();
	v.up = false;
	await v.outage.look();
	v.up = true; v.at += 30_000;
	assert.equal(await v.outage.adopt(v.job, infra()), true);
	const u = world();
	u.slept = () => { u.up = false; };
	assert.equal(await u.outage.adopt(u.job, infra()), true, "a daemon that was only just going down is asked again");
});
test("a full disk is the machine's too", async () => {
	const w = world();
	w.full = true;
	assert.equal(await w.outage.adopt(w.job, infra()), true);
	assert.equal(parseLost(w.redis.hash(hostRetryKey("mini1")).get("pi-dispatch gh-1")).cause, "disk-full");
	await w.outage.drain();
	w.at += HOST_WELL_MS;
	await w.outage.drain();
	assert.deepEqual(w.retried, [], "still full");
	await w.well();
	assert.deepEqual(w.retried, ["failed"]);
});
test("a stalled job is taken only by the machine that ran it, also by the worker started since", async () => {
	const w = world();
	w.up = false;
	assert.equal(await w.outage.adopt(w.job, new Error(STALLED_FAILED_REASON), { stalled: true }), false, "nobody knows who ran it");
	w.outage.ran(w.job, true);
	await w.outage.look();
	const other = w.make({});
	w.up = true;
	assert.equal(await other.adopt(w.job, new Error(STALLED_FAILED_REASON), { stalled: true }), true);
	await w.well();
	assert.equal(await w.outage.slotKept(w.job), true, "its slot was taken before it stalled");
	const v = world();
	v.up = false;
	v.outage.ran(v.job, false);
	await v.outage.adopt(v.job, new Error(STALLED_FAILED_REASON), { stalled: true });
	await v.well();
	assert.equal(await v.outage.slotKept(v.job), false, "one that never took a slot is counted anew");
});
test("the slot of the first attempt is kept where the last one never started", async () => {
	const w = world();
	w.up = false;
	await w.outage.note({ ...w.job, finishedOn: null, attemptsMade: 1 }, infra());
	await w.outage.adopt(w.job, infra({ reason: "container-never-started", budgetReserved: false }));
	await w.well();
	assert.equal(await w.outage.slotKept(w.job), true);
	const v = world();
	v.up = false;
	await v.outage.adopt(v.job, infra({ reason: "container-never-started", budgetReserved: false }));
	await v.well();
	assert.equal(await v.outage.slotKept(v.job), false, "no attempt holds one: it is counted anew");
});
test("a job a person retried or removed meanwhile is left alone", async () => {
	for (const change of [(w) => { w.stored = null; }, (w) => { w.state = "active"; }, (w) => { w.stored.attemptsMade = 3; }]) {
		const w = world();
		w.up = false;
		await w.outage.adopt(w.job, infra());
		change(w);
		await w.well();
		assert.deepEqual(w.retried, []);
		assert.equal(w.redis.hash(hostRetryKey("mini1")).size, 0);
	}
	const w = world();
	w.up = false;
	await w.outage.adopt(w.job, infra());
	const outage = w.make({});
	void outage;
	w.stored.getState = async () => (w.goneAsked.length > 0 ? "active" : "failed");
	await w.well();
	assert.deepEqual(w.retried, [], "taken while its container was asked after");
});
test("after a day the job fails as any other does", async () => {
	const w = world();
	w.up = false;
	await w.outage.adopt(w.job, infra());
	w.at += HOST_RETRY_GIVE_UP_MS + 1;
	await w.well();
	assert.deepEqual([w.given, w.retried], [["gh-1"], []]);
});
test("a job another worker failed as stalled loses its container here; one this worker saw stall is let finish", async () => {
	const live = (w) => [{ job: { ...w.job, attemptsMade: 0 }, attempt: 1 }];
	const w = world();
	w.stored.failedReason = STALLED_FAILED_REASON;
	await w.outage.stopLost(live(w), () => true);
	assert.equal(w.goneAsked.length, 0);
	await w.outage.stopLost(live(w));
	assert.deepEqual(w.goneAsked, [["pi-job-gh-1", "local", { force: true }]]);
	for (const change of [{ finishedOn: null }, { failedReason: "other" }, { timestamp: 9 }, { attemptsMade: 0 }]) {
		const v = world();
		Object.assign(v.stored, { failedReason: STALLED_FAILED_REASON }, change);
		await v.outage.stopLost(live(v));
		assert.equal(v.goneAsked.length, 0, JSON.stringify(change));
	}
});
