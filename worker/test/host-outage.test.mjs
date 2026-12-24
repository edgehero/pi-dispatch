// Issue #1422: a job its machine lost runs again, once. What must never happen: a job that failed by itself run again, one
// run twice, one run beside its own container that still works, or one counted twice.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cancelLost } from "../src/host-lost.mjs";
import { HOST_RETRY_GIVE_UP_MS, HOST_RETRY_OTHERS_MS, HOST_WELL_MS, hostRetryKey, makeHostOutage, parseLost } from "../src/host-outage.mjs";
import { STALLED_FAILED_REASON } from "../src/index.mjs";

function fakeRedis() {
	const strings = new Map(), hashes = new Map(), sets = new Map();
	const hash = (k) => hashes.get(k) ?? hashes.set(k, new Map()).get(k);
	return {
		strings, hash,
		set: async (k, v) => void strings.set(k, v),
		get: async (k) => strings.get(k) ?? null,
		hgetall: async (k) => Object.fromEntries(hash(k)),
		smembers: async (k) => [...(sets.get(k) ?? [])],
		hlen: async (k) => hash(k).size,
		hdel: async (k, f) => Number(hash(k).delete(f)),
		hget: async (k, f) => hash(k).get(f) ?? null,
		eval: async (script, n, claim, list, entry, ...rest) => {
			if (n === 1) {
				const [field] = rest;
				// REPLACE: (list, field, was, next)
				if (hash(claim).get(list) !== entry) return 0;
				if (field === "") hash(claim).delete(list);
				else hash(claim).set(list, field);
				return 1;
			}
			assert.match(script, /EXISTS/);
			const hosts = entry, [row, field, , max, host] = rest;
			if (strings.has(claim) || hash(list).size >= Number(max)) return 0;
			sets.set(hosts, new Set([...(sets.get(hosts) ?? []), host]));
			strings.set(claim, row);
			hash(list).set(field, row);
			return 1;
		},
	};
}
function world(over = {}) {
	const w = { up: true, full: false, gone: true, at: 1_000_000_000, cut: true, cutAsked: [], told: [], given: [], retried: [], goneAsked: [], logs: [], state: "failed", redis: fakeRedis() };
	w.job = { id: "gh-1", queueName: "pi-dispatch", timestamp: 1, processedOn: w.at - 600_000, attemptsMade: 2, finishedOn: w.at, opts: { attempts: 2 }, data: { kind: "github" } };
	w.stored = { ...w.job, getState: async () => w.state, retry: async (from) => { w.retried.push(from); w.state = "waiting"; } };
	w.make = () => makeHostOutage({
		redis: w.redis, host: w.host ?? "mini1", answers: async (venue) => (venue === "podman" ? w.podmanUp !== false : w.up), diskFull: () => w.full,
		containerOf: (job) => ({ name: `pi-job-${job.id}`, venue: w.venue ?? "local" }),
		containerGone: async (name, venue, o) => { w.goneAsked.push([name, venue, o]); await w.whileGone?.(); return w.gone; },
		cutShort: async (...asked) => { w.cutAsked.push(asked); return w.cut; },
		queueOf: () => ({ getJob: async () => w.stored }),
		tell: (job) => w.told.push(job.id), giveUp: (job, _entry, why) => w.given.push([job.id, why]),
		log: (event) => w.logs.push(event), now: () => w.at, sleep: async () => { w.slept?.(); }, ...over,
	});
	w.outage = w.make();
	w.row = () => parseLost([...w.redis.hash(hostRetryKey("mini1")).values()][0] ?? null);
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
		["a runner that ended itself", w.job, infra({ reason: "container-infra-exit", exitCode: 1 })],
		["a throw the queue never retries", w.job, new Error("plain")],
		["a job with one attempt", { ...w.job, opts: { attempts: 1 } }, infra()],
		["a recovery", { ...w.job, data: { kind: "github", recoveryOf: "gh-0" } }, infra()],
		["a council", { ...w.job, data: { kind: "council" } }, infra()],
		["a local event", { ...w.job, data: { kind: "local", localEvent: {} } }, infra()],
	]) assert.equal(await w.outage.adopt(job, err), false, why);
	assert.equal(await w.outage.adopt(w.job, infra({ reason: "no reason token" })), true, "an infrastructure failure with no reason of its own");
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
	assert.equal(w.row().cause, "disk-full");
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
	assert.deepEqual([w.given, w.retried], [[["gh-1", "host-wait-expired"]], []]);
});
test("the promised day ends while Docker stays down", async () => {
	const w = world();
	w.up = false;
	await w.outage.adopt(w.job, infra());
	w.at += HOST_RETRY_GIVE_UP_MS + 1;
	await w.outage.drain();
	assert.deepEqual([w.given, w.row()], [[["gh-1", "host-wait-expired"]], null]);
});
test("no proof that its container was cut short, no second run", async () => {
	const w = world();
	w.up = false;
	assert.equal(await w.outage.adopt(w.job, infra({ reason: "container-detached", exitCode: 125 })), true, "it waits until Docker can say");
	await w.outage.drain();
	assert.deepEqual(w.cutAsked, [], "not asked of a Docker that does not answer");
	w.cut = null; w.up = true;
	await w.outage.drain();
	assert.deepEqual([w.given, w.row().proven], [[], undefined], "not known yet");
	w.cut = false;
	await w.outage.drain();
	assert.deepEqual(w.cutAsked.at(-1), ["pi-job-gh-1", "local", w.job.processedOn]);
	assert.deepEqual([w.given, w.retried, w.row()], [[["gh-1", "host-cut-unproven"]], [], null]);
});
test("what already proves it is not asked again: a container that never started, or that a signal ended", async () => {
	for (const [err, options] of [[infra({ reason: "container-never-started", exitCode: 125 })], [infra({ exitCode: 137 })], [infra({ exitCode: 143 })], [infra({ reason: "no token here" }), { asked: false }]]) {
		const w = world();
		w.up = false; w.cut = false;
		assert.equal(await w.outage.adopt(w.job, err, options), true);
		await w.well();
		assert.deepEqual([w.retried, w.cutAsked], [["failed"], []]);
	}
	const w = world();
	w.up = false;
	await w.outage.adopt(w.job, infra({ exitCode: 1 }));
	assert.equal(w.row().proven, undefined);
});
test("a disk that stays full does not put off the question, which Docker soon forgets", async () => {
	const w = world();
	w.full = true;
	await w.outage.adopt(w.job, infra({ exitCode: 125 }));
	await w.outage.drain();
	assert.equal(w.row().proven, true);
	assert.deepEqual(w.retried, []);
});
test("a fault from before the attempt began never counts, for a stall either", async () => {
	const w = world();
	w.up = false;
	await w.outage.look();
	w.up = true; w.at += 300_000;
	const job = { ...w.job, processedOn: w.at };
	w.outage.ran(job, true);
	w.at += 180_000;
	// The queue's own pickup of the stalled job stamps a new start, which is not the attempt's.
	assert.equal(await w.outage.adopt({ ...job, processedOn: w.at }, new Error(STALLED_FAILED_REASON), { stalled: true }), false);
	assert.equal(await w.make().adopt({ ...job, processedOn: w.at }, new Error(STALLED_FAILED_REASON), { stalled: true }), false, "nor by the worker started since");
	const v = world();
	v.up = false;
	await v.outage.look();
	v.up = true; v.at += 10_000;
	assert.equal(await v.outage.adopt({ ...v.job, processedOn: v.at }, infra()), false);
});
test("a slot, a claim and a wait are one job's, not its id's", async () => {
	const w = world();
	await w.outage.note({ ...w.job, attemptsMade: 0 }, infra());
	const again = { ...w.job, timestamp: 2, processedOn: w.at };
	Object.assign(w.stored, again);
	w.up = false;
	assert.equal(await w.outage.adopt(again, infra({ reason: "container-never-started", budgetReserved: false })), true);
	await w.well();
	assert.deepEqual(w.retried, ["failed"]);
	assert.equal(await w.outage.slotKept(again), false, "the earlier job of this id held that slot");
	w.up = false; w.state = "failed";
	const third = { ...again, timestamp: 3 };
	assert.equal(await w.outage.adopt(third, infra()), true, "its own one retry");
	await w.well();
	assert.equal(w.retried.length, 1, "the job in the queue is another one");
});
test("a Podman job is judged by Podman, and a venue nobody can ask is not", async () => {
	const w = world();
	w.up = false; w.venue = "podman";
	assert.equal(await w.outage.adopt(w.job, infra({ exitCode: 137 })), false, "Docker is down, and it did not run there");
	w.podmanUp = false;
	assert.equal(await w.outage.adopt(w.job, infra({ exitCode: 137 })), true);
	w.up = false; w.podmanUp = true;
	await w.outage.drain();
	w.at += HOST_WELL_MS;
	await w.outage.drain();
	assert.deepEqual(w.retried, ["failed"], "and it goes back when Podman is well");
	const v = world();
	v.up = false; v.venue = "openshell";
	assert.equal(await v.outage.adopt(v.job, infra({ exitCode: 137 })), false);
});
test("a person's cancel ends the wait, whether or not the machine comes back", async () => {
	const w = world();
	const cancel = () => cancelLost({ redis: w.redis, queue: "pi-dispatch", job: w.job });
	assert.equal(await cancel(), null, "it does not wait");
	w.up = false;
	await w.outage.adopt(w.job, infra({ exitCode: 137 }));
	assert.equal(await cancel(), "cancelled");
	assert.equal(await cancel(), "cancelled");
	await w.outage.drain();
	assert.deepEqual([w.given, w.retried, w.row()], [[["gh-1", "operator-cancel"]], [], null]);
	assert.equal(await cancel(), null);
	// One that comes as the job goes back is told so.
	const v = world();
	v.up = false;
	await v.outage.adopt(v.job, infra({ exitCode: 137 }));
	let late = null;
	v.stored.retry = async () => { late = await cancelLost({ redis: v.redis, queue: "pi-dispatch", job: v.job }); };
	await v.well();
	assert.equal(late, "going");
});
test("a cancel between the reading of the row and the retry stops the retry", async () => {
	const w = world();
	w.up = false;
	await w.outage.adopt(w.job, infra({ exitCode: 137 }));
	w.whileGone = () => cancelLost({ redis: w.redis, queue: "pi-dispatch", job: w.job });
	await w.well();
	assert.deepEqual(w.retried, []);
	await w.outage.drain();
	assert.deepEqual(w.given, [["gh-1", "operator-cancel"]]);
});
test("the processor's judgment stands: what it did not hold for the machine's is not taken up again", async () => {
	const w = world();
	w.up = false;
	assert.equal(await w.outage.adopt(w.job, infra({ hostWait: null })), false);
	const entry = await w.outage.judge({ ...w.job, attemptsMade: 1 }, infra());
	assert.equal(w.row(), null, "to judge files nothing");
	w.up = true;
	assert.equal(await w.outage.adopt(w.job, infra({ hostWait: entry })), true, "nor is the machine asked again");
	assert.equal(w.row().attemptsMade, 2, "as the queue counts it since");
	assert.equal(await w.outage.judge({ ...w.job, attemptsMade: 3 }, infra()), null, "once for a job");
});
test("a Valkey that Docker took down with it does not hold up a job's end", async () => {
	const w = world();
	w.up = false;
	const outage = w.make({ readMs: 5, redis: { ...w.redis, get: () => new Promise(() => {}), set: async () => {} } });
	assert.equal((await outage.judge(w.job, infra())).cause, "runtime-not-answering");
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
test("a signal is the machine's only where its runtime stopped answering as it fell", async () => {
	const killed = () => infra({ exitCode: 137 });
	const w = world();
	w.full = true;
	assert.equal(await w.outage.adopt(w.job, killed()), false, "a person's kill of the job that filled the disk");
	const v = world();
	v.up = false;
	await v.outage.look();
	v.up = true; v.at += 30_000;
	assert.equal(await v.outage.adopt(v.job, killed()), false, "Docker was away half a minute before");
	const u = world();
	u.slept = () => { u.up = false; };
	assert.equal(await u.outage.adopt(u.job, killed()), true, "a daemon that goes down stops its containers first");
	assert.equal(u.row().proven, true);
});
test("a container that outlived its client is asked about whether or not a fault was seen", async () => {
	const lost = (over = {}) => infra({ reason: "container-detached", exitCode: 125, ...over });
	const w = world();
	w.cut = false;
	assert.equal(await w.outage.adopt(w.job, lost()), true, "Docker was back within the ten seconds the worker first asks it");
	await w.outage.drain();
	assert.deepEqual([w.given, w.retried], [[["gh-1", "host-cut-unproven"]], []]);
	const v = world();
	await v.outage.adopt(v.job, lost());
	await v.well();
	assert.deepEqual(v.retried, ["failed"], "cut short, so it runs again");
	// Podman says nothing of a container that is gone, so the worker's own stop of one that still ran is its proof.
	const p = world();
	p.venue = "podman"; p.cut = false;
	await p.outage.adopt(p.job, lost({ cutShort: true }));
	await p.well();
	assert.deepEqual([p.retried, p.cutAsked], [["failed"], []]);
	const d = world();
	d.cut = false;
	await d.outage.adopt(d.job, lost({ cutShort: true }));
	await d.outage.drain();
	assert.deepEqual(d.given, [["gh-1", "host-cut-unproven"]], "Docker's own word stands above it");
});
test("a job whose machine does not come back is ended by one of the others, once", async () => {
	const w = world();
	w.up = false;
	await w.outage.adopt(w.job, infra());
	const others = ["mini2", "mini3"].map((host) => { w.host = host; return w.make(); });
	w.up = true;
	await others[0].drain();
	w.at += HOST_RETRY_GIVE_UP_MS + 1;
	await others[0].drain();
	assert.deepEqual([w.given, w.retried, w.row() === null], [[], [], false], "its own machine first");
	w.at += HOST_RETRY_OTHERS_MS;
	await Promise.all(others.map((o) => o.drain()));
	assert.deepEqual(w.given, [["gh-1", "host-wait-expired"]]);
	await w.outage.drain();
	assert.deepEqual([w.given, w.retried, w.row()], [[["gh-1", "host-wait-expired"]], [], null]);
});
