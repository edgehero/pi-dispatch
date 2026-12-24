import assert from "node:assert/strict";
import { test } from "node:test";
import { detachableJobs } from "../src/bullmq-internals.mjs";
import { makeConsumerSupervisor } from "../src/consumer-supervision.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("consumer gate integration requires VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, ms = 8_000) {
	const end = performance.now() + ms;
	while (!(await check())) {
		if (performance.now() > end) throw new Error("it did not happen in time");
		await wait(10);
	}
}

/** A real queue and a real worker under the supervisor; `gates.<id>` ends the job of that id. */
async function bench(concurrency = 3) {
	const { Worker } = await import("bullmq");
	const { makeQueue } = await import("../src/queue.mjs");
	const { parseConnection } = await import("../src/connection.mjs");
	const name = `gate-test-${process.pid}-${Math.random().toString(16).slice(2)}`;
	const q = makeQueue(parseConnection(url), { name });
	const started = [], ends = new Map(), faults = [];
	const w = new Worker(name, async (job) => {
		started.push(job.id);
		if (job.data.long) await new Promise((resolve) => ends.set(job.id, resolve));
	}, { connection: parseConnection(url), autorun: false, maxStalledCount: 0, drainDelay: 0.3, concurrency });
	w.on("error", () => {});
	const supervisor = makeConsumerSupervisor({ onFatal: (fault) => faults.push(fault) });
	const slots = detachableJobs(w, { onWaits: (jobId, waits) => supervisor.waits("shared", jobId, waits) });
	supervisor.attach(w, "shared");
	await w.waitUntilReady();
	return { q, w, supervisor, slots, started, ends, faults, add: (id, data = {}) => q.add("j", data, { jobId: id }), async close() {
		for (const end of ends.values()) end();
		supervisor.stop();
		await w.close();
		await q.obliterate({ force: true });
		await q.close();
	} };
}

test("idle under a hold: not while a job runs, then at once, and never once the hold has ended", { skip }, async () => {
	const b = await bench();
	try {
		await b.add("long", { long: true });
		await until(() => b.started.includes("long"));
		b.supervisor.hold("machine-retire");
		let said;
		void b.supervisor.idle("machine-retire", { everyMs: 20 }).then((v) => { said = v; });
		await wait(300);
		assert.equal(said, undefined);
		b.ends.get("long")();
		await until(() => said !== undefined);
		assert.deepEqual([said, b.faults], [true, []]);
		assert.equal(await b.supervisor.idle("disk"), false, "nobody holds it for that");
	} finally { await b.close(); }
});

test("issue #1567: idle does not wait for a job that waits paused, and does for one that went on without its slot", { skip }, async () => {
	const b = await bench();
	try {
		await b.add("asks", { long: true });
		await until(() => b.started.includes("asks"));
		b.supervisor.hold("machine-retire");
		b.slots.leave("asks");
		assert.equal(await Promise.race([b.supervisor.idle("machine-retire", { everyMs: 20 }), wait(2_000)]), true, "it waits paused");
		// From here the machine is let go of, so an answer may not wake it: the stop would end what it had just gone on with.
		const wakes = (reason) => { b.supervisor.hold(reason); const held = b.supervisor.wakesHeld(); b.supervisor.release(reason); return held; };
		assert.equal(b.supervisor.wakesHeld(), true);
		b.supervisor.release("machine-retire");
		assert.deepEqual([b.supervisor.wakesHeld(), wakes("disk"), wakes("machine-rename")], [false, false, true]);
		b.supervisor.hold("machine-retire");
		b.slots.waits("asks", false);
		let said;
		void b.supervisor.idle("machine-retire", { everyMs: 20 }).then((v) => { said = v; });
		await wait(300);
		assert.equal(said, undefined, "it works again");
		b.ends.get("asks")();
		await until(() => said !== undefined);
		assert.deepEqual([said, b.faults], [true, []]);
	} finally { await b.close(); }
});

test("a hold takes no job that arrives after it, not even in the fetch that was already waiting", { skip }, async () => {
	const b = await bench();
	try {
		await b.add("first");
		await until(() => b.started.includes("first"));
		await wait(50);
		// The worker now blocks in waitForJob: BullMQ's own pause lets this fetch take one more job.
		assert.equal(b.supervisor.hold("disk"), true);
		await b.add("held");
		await wait(900);
		assert.deepEqual(b.started, ["first"]);
		assert.equal(await (await b.q.getJob("held")).getState(), "waiting", "it stays in line, for this host or another");
		assert.equal(JSON.parse(b.supervisor.snapshot(1)).rows[0].state, "paused");
		b.supervisor.release("disk");
		await until(() => b.started.includes("held"));
		assert.deepEqual(b.faults, []);
	} finally { await b.close(); }
});

test("after the hold, jobs start beside one that still runs", { skip }, async () => {
	const b = await bench();
	try {
		await b.add("long", { long: true });
		await until(() => b.started.includes("long"));
		b.supervisor.hold("disk");
		await b.add("held");
		await wait(700);
		assert.deepEqual(b.started, ["long"]);
		b.supervisor.release("disk");
		// BullMQ's own resume() takes nothing until `long` ends.
		await until(() => b.started.includes("held"), 3_000);
		assert.equal(b.ends.has("long"), true);
		assert.equal(await (await b.q.getJob("long")).getState(), "active");
	} finally { await b.close(); }
});

test("a job that ends during the hold takes no next one with it", { skip }, async () => {
	const b = await bench(1);
	try {
		await b.add("long", { long: true });
		await until(() => b.started.includes("long"));
		await b.add("next");
		b.supervisor.hold("disk");
		b.ends.get("long")();
		await until(async () => (await (await b.q.getJob("long")).getState()) === "completed");
		await wait(700);
		assert.deepEqual(b.started, ["long"]);
		b.supervisor.release("disk");
		await until(() => b.started.includes("next"));
	} finally { await b.close(); }
});

/** Slow every answer that brings a job, so that a hold can begin while one is on its way to the worker. */
function slowTake(w, ms = 80) {
	const real = w.nextJobFromJobData;
	const seen = { taken: 0 };
	w.nextJobFromJobData = async function (data, ...rest) {
		if (data) { seen.taken++; await wait(ms); }
		return real.call(this, data, ...rest);
	};
	return seen;
}

test("a job whose fetch was under way when the hold began is started, not left with a lock nothing renews", { skip }, async () => {
	const b = await bench(3);
	try {
		await wait(100);
		const seen = slowTake(b.w);
		await b.add("taken");
		await until(() => seen.taken === 1);
		b.supervisor.hold("disk");
		await b.add("held");
		await until(() => b.started.includes("taken"), 2_000);
		await until(async () => (await (await b.q.getJob("taken")).getState()) === "completed");
		await wait(500);
		assert.deepEqual(b.started, ["taken"], "the job it had goes on, the next one waits");
		b.supervisor.release("disk");
		await until(() => b.started.includes("held"));
	} finally { await b.close(); }
});

test("a job that another one's end brought along as the hold began is started too, whatever ended beside it", { skip }, async () => {
	const b = await bench(2);
	try {
		for (const id of ["one", "two"]) await b.add(id, { long: true });
		await until(() => b.ends.size === 2);
		await b.add("brought");
		const seen = slowTake(b.w, 400);
		b.ends.get("one")();
		await until(() => seen.taken === 1);
		b.supervisor.hold("disk");
		// The loop asks for a job for this free place, and waits at the gate while "brought" is still on its way.
		b.ends.get("two")();
		await until(() => b.started.includes("brought"), 2_000);
	} finally { await b.close(); }
});

test("a stop during a hold ends the worker, and takes no job", { skip }, async () => {
	const b = await bench();
	try {
		// Its first fetch came back with nothing and the next one waits in Valkey: none is on its way as the hold begins.
		await until(() => Boolean(b.w.waiting));
		b.supervisor.hold("disk");
		await b.add("held");
		await wait(700);
		b.supervisor.stop();
		const closed = await Promise.race([b.w.close().then(() => true), wait(5_000).then(() => false)]);
		assert.equal(closed, true, "a fetch that waits at the gate does not keep the worker open");
		assert.deepEqual(b.started, []);
		assert.equal(b.supervisor.hold("disk"), false, "nothing holds a worker that stops");
	} finally { await b.close(); }
});

test("a hold taken before the loop's first fetch holds that too", { skip }, async () => {
	const { Worker } = await import("bullmq");
	const { makeQueue } = await import("../src/queue.mjs");
	const { parseConnection } = await import("../src/connection.mjs");
	const name = `gate-boot-${process.pid}-${Math.random().toString(16).slice(2)}`;
	const q = makeQueue(parseConnection(url), { name });
	await q.add("j", {}, { jobId: "waiting" });
	const started = [];
	const supervisor = makeConsumerSupervisor({});
	supervisor.hold("disk");
	const w = new Worker(name, async (job) => { started.push(job.id); }, { connection: parseConnection(url), autorun: false, maxStalledCount: 0, drainDelay: 0.3 });
	w.on("error", () => {});
	supervisor.attach(w, "host");
	try {
		await wait(900);
		assert.deepEqual(started, []);
		supervisor.release("disk");
		await until(() => started.includes("waiting"));
	} finally {
		supervisor.stop();
		await w.close();
		await q.obliterate({ force: true });
		await q.close();
	}
});
