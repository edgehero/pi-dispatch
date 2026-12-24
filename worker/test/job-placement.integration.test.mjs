import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { parseConnection } from "../src/connection.mjs";
import { makeFollowUpAsks } from "../src/follow-up-asks.mjs";
import { makeDriveQueues, makeOwnPlacement, makeOwnQueuePaused, placeJob, taskQueueOf } from "../src/job-placement.mjs";
import { makeMergeGate } from "../src/merge-gate.mjs";
import { makeMergeGateStore, placedKey } from "../src/merge-gate-store.mjs";
import { makeMergeReview, makeReviewStart, reviewJobIdOf } from "../src/merge-review.mjs";
import { enqueueLateForgeJob, enqueueMergeReviewJob, makeQueue } from "../src/queue.mjs";
import { stageReviewKey } from "../src/review-stage.mjs";
import { driveRealKey } from "../src/roadmap-drive.mjs";
import { driveClaimsKey, makeDriveStarter } from "../src/roadmap-drive-start.mjs";
import { parseTriggers } from "../src/triggers.mjs";
import { makeWorkStore, workFactsOf } from "../src/work-record.mjs";
import { lastFollowUpEnded } from "../src/follow-up.mjs";
import { ITEM, MIN, redWorld } from "./helpers/follow-up-world.mjs";

// Issue #1321 (REQ-MACHINE-LABELS): the jobs a worker starts by itself go to a machine that can run them, over a real Valkey and real
// BullMQ queues, whose ids hold on one queue each. Every test tries to make a second paid job: a crash between the claim and the
// add, a fleet that changed between two tries, two workers at once.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the placement tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";

const row = (name, caps, more = {}) => ({ name, caps: ["b:local", ...caps].join(","), staleMs: 1_000, routes: "true", ...more });
const FLEET = [row("mini1", []), row("mini2", ["l:gpu"])];
/** The label moved to a machine that was not there, and mini2 still runs. */
const MOVED = [row("mini1", []), row("mini2", []), row("mini3", ["l:gpu"])];
const GONE = [row("mini1", []), row("mini3", ["l:gpu"])];

/** The shared queue and three machines' own, each under a name of this test's, and the fleet as each worker reads it. */
async function fleetOf(t) {
	const id = randomUUID();
	const queues = new Map(["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2", "pi-jobs@mini3"].map((name) => [name, makeQueue(parseConnection(url), { name: `pl-${id}-${name.replace("@", "-")}` })]));
	const redis = await queues.get("pi-jobs").client;
	const f = { id, redis, hosts: FLEET, paused: new Set(), queueNamed: (name = "pi-jobs") => queues.get(name) };
	t.after(async () => {
		for (const queue of queues.values()) await queue.obliterate({ force: true });
		// This test's own keys, each of which carries its id.
		const keys = [...await redis.keys(`*${id}*`), ...await redis.keys(`roadmap:p${id.slice(0, 8)}*`)];
		if (keys.length > 0) await redis.del(...keys);
		for (const queue of queues.values()) await queue.close();
	});
	f.placement = (hosts = () => f.hosts) => makeOwnPlacement({ readFleet: async () => ({ hosts: hosts() }) });
	/** Every job of the deployment, `[queue, id]`. */
	f.jobs = async () => (await Promise.all([...queues].map(async ([name, queue]) => (await queue.getJobs(["waiting", "active", "completed", "failed", "delayed", "prioritized", "paused"])).map((job) => [name, job.id])))).flat();
	f.seams = {
		queuePaused: async (name) => f.paused.has("pi-jobs") || f.paused.has(name),
		jobState: async (jobId, name) => { const job = await f.queueNamed(name).getJob(jobId); return job ? { state: await job.getState(), finishedOn: null } : null; },
		enqueue: (kind, fields, name) => enqueueLateForgeJob(f.queueNamed(name), kind, fields),
	};
	return f;
}

test("one rule: the receiver's own, on the shared queue while a worker of an earlier release is live or the registry does not answer", async () => {
	const gpu = { requires: ["gpu"] };
	const placed = (hosts, fields = gpu) => makeOwnPlacement({ readFleet: async () => ({ hosts }) }).place("gh-1", fields);
	assert.deepEqual(await placed(FLEET), { queue: "pi-jobs@mini2" });
	assert.equal(await placeJob({ readHosts: async () => FLEET })("gh-1", gpu), "pi-jobs@mini2");
	assert.equal(await taskQueueOf({ readHosts: async () => FLEET })("github", { ...gpu, trigger: { deliveryId: "1" } }), "pi-jobs@mini2");
	assert.deepEqual(await placed([row("mini1", []), row("mini2", ["s:prod"])], { secretsProfile: "prod" }), { queue: "pi-jobs@mini2" }, "a secret profile too, which these starts never followed");
	assert.deepEqual(await placed([row("mini1", []), row("mini2", ["w:ci"])], { waitFor: [{ profile: "ci" }] }), { queue: "pi-jobs@mini2" });
	assert.deepEqual(await placed([...FLEET, { name: "old", caps: "s:prod", staleMs: 1_000, routes: "true" }]), {}, "it would look for the job on the shared queue");
	assert.deepEqual(await placed([...FLEET, { name: "old", caps: "", staleMs: 80_000, routes: "true" }]), { queue: "pi-jobs@mini2" }, "one that stopped looks nowhere");
	assert.deepEqual(await placed([row("mini1", [])]), {}, "nobody holds it: the shared queue, and its pickup refuses it in words");
	assert.deepEqual(await makeOwnPlacement({ readFleet: async () => { throw new Error("down"); } }).place("gh-1", gpu), {});
	assert.deepEqual(await makeOwnPlacement({ readFleet: async () => assert.fail("nothing is asked of a machine") }).place("gh-1", { flow: "fix" }), {});
});

test("a machine is gone only where the registry was read whole and does not list it", async () => {
	const awayFrom = (queue) => (fleet) => makeOwnPlacement({ readFleet: async () => { if (fleet instanceof Error) throw fleet; return fleet; } }).away(queue);
	const away = awayFrom("pi-jobs@mini2");
	assert.equal(await away({ hosts: GONE }), true);
	assert.equal(await away({ hosts: [row("mini2", [], { staleMs: 80_000 })] }), false, "a restart: its row still stands");
	assert.equal(await away({ hosts: GONE, incomplete: "1 host row not read" }), false);
	assert.equal(await away({ unreachable: "timeout" }), false);
	assert.equal(await away(new Error("down")), false);
	for (const shared of [undefined, null, "pi-jobs"]) assert.equal(await awayFrom(shared)({ hosts: [] }), false);
});

/** A red pull request whose record is in the real work store, one engine a worker. */
async function followUps(t, { run = { requires: ["gpu"] } } = {}) {
	const f = await fleetOf(t);
	const w = await redWorld({ run });
	await w.look({ engine: { consider: async () => null } });
	const store = makeWorkStore({ redis: f.redis, now: () => w.at, prefix: `pl-${f.id}:work:` });
	assert.equal(await store.update(ITEM, () => structuredClone(w.record()), { create: true }), "ok");
	f.w = w;
	f.store = store;
	f.record = async () => (await store.read(ITEM)).record;
	f.engine = (over = {}) => w.makeEngine({ store, busy: async () => false, ...f.seams, placement: f.placement(), ...over });
	f.look = async (engine = f.engine()) => { w.wait(5 * MIN); return engine.consider({ item: ITEM, record: await f.record() }); };
	f.sent = async () => (await f.record()).followUps.sent;
	f.state = async () => { const { state } = (await f.record()).followUps; return `${state.word} ${state.why}`; };
	return f;
}
const dies = (when, add) => async (...args) => { if (when === "after") await add(...args); throw Object.assign(new Error("the worker died"), { code: "ECONNRESET" }); };

test("a follow-up of a labelled automation goes to a machine that holds the label, by the queue on its claim", { skip }, async (t) => {
	const f = await followUps(t);
	await f.look();
	const [claim] = await f.sent();
	assert.deepEqual([claim.queue, claim.queued], ["pi-jobs@mini2", true]);
	assert.deepEqual(await f.jobs(), [["pi-jobs@mini2", claim.jobId]]);
	// It is found where it waits, whatever the fleet is by then, and is sent nowhere else.
	f.hosts = MOVED;
	for (let i = 0; i < 3; i += 1) await f.look();
	assert.equal(await f.state(), "held in-flight");
	assert.equal((await f.jobs()).length, 1);
});

test("a follow-up whose worker died between the claim and the add, or after the add, is one job, though the fleet changed meanwhile", { skip }, async (t) => {
	for (const when of ["before", "after"]) {
		const f = await followUps(t);
		await f.look(f.engine({ enqueue: dies(when, f.seams.enqueue) }));
		const [claim] = await f.sent();
		assert.deepEqual([claim.queue, claim.queued], ["pi-jobs@mini2", false], "the queue was on the claim before the add");
		assert.equal((await f.jobs()).length, when === "after" ? 1 : 0);
		f.hosts = MOVED;
		await f.look();
		await f.look();
		assert.deepEqual(await f.jobs(), [["pi-jobs@mini2", claim.jobId]], `it died ${when} the add`);
		assert.equal((await f.sent()).length, 1);
	}
});

test("two workers that read another fleet and look at once queue one follow-up", { skip }, async (t) => {
	for (let round = 0; round < 5; round += 1) {
		const f = await followUps(t);
		const record = await f.record();
		const other = f.engine({ placement: f.placement(() => MOVED) });
		await Promise.all([f.engine(), other].map((engine) => engine.consider({ item: ITEM, record: structuredClone(record) })));
		const [claim, ...more] = await f.sent();
		assert.deepEqual([more, await f.jobs()], [[], [[claim.queue, claim.jobId]]]);
		// And both at a claim whose add never happened.
		const g = await followUps(t);
		await g.look(g.engine({ enqueue: dies("before") }));
		const left = await g.record();
		await Promise.all([g.engine(), g.engine({ placement: g.placement(() => MOVED) })].map((engine) => engine.consider({ item: ITEM, record: structuredClone(left) })));
		assert.deepEqual((await g.jobs()).map(([queue]) => queue), ["pi-jobs@mini2"]);
	}
});

test("a follow-up placed on a machine that is gone waits for it and says so; it is never sent to another", { skip }, async (t) => {
	const f = await followUps(t);
	await f.look(f.engine({ enqueue: dies("before") }));
	f.hosts = GONE;
	await f.look();
	assert.equal(await f.state(), "held machine-away");
	assert.deepEqual(await f.jobs(), [], "a claim with no job is not made one on another machine");
	f.hosts = FLEET;
	await f.look();
	assert.deepEqual((await f.jobs()).map(([queue]) => queue), ["pi-jobs@mini2"]);
	// The same of one that waits in the queue of a machine that left.
	f.hosts = GONE;
	await f.look();
	assert.equal(await f.state(), "held machine-away");
	f.hosts = FLEET;
	await f.look();
	assert.equal(await f.state(), "held in-flight");
	assert.equal((await f.jobs()).length, 1);
	assert.equal((await f.sent()).length, 1);
});

test("a waiting follow-up of a machine that is gone for good: a person cancels it, and the round they ask for goes to a machine that runs", { skip }, async (t) => {
	const f = await followUps(t);
	await f.look();
	f.hosts = GONE;
	await f.look();
	assert.equal(await f.state(), "held machine-away");
	const [first] = await f.sent();
	await (await f.queueNamed("pi-jobs@mini2").getJob(first.jobId)).remove();
	await f.look();
	assert.equal(await f.state(), "stopped follow-up-repeat", "nothing goes back by itself for the same failure: a person is asked");
	const { pr } = await f.record();
	const asks = makeFollowUpAsks({ store: f.store, now: () => f.w.at });
	assert.equal((await asks.end({ item: ITEM, choice: "last", pullRequest: pr.number, head: pr.head })).ok, true);
	await f.look();
	const [, second] = await f.sent();
	assert.deepEqual([second.queue, await f.jobs()], ["pi-jobs@mini3", [["pi-jobs@mini3", second.jobId]]]);
	assert.notEqual(second.jobId, first.jobId);
});

test("a claim whose job no queue ever got is given up after an hour without its machine: the task asks a person, and that machine never runs it beside what they chose", { skip }, async (t) => {
	const f = await followUps(t);
	await f.look(f.engine({ enqueue: dies("before") }));
	const [first] = await f.sent();
	f.hosts = GONE;
	for (let i = 0; i < 12; i += 1) await f.look();
	assert.equal(await f.state(), "held machine-away", "55 minutes after it was first missed");
	assert.equal(workFactsOf(await f.record()).followUp.machine, "mini2", "the board and doctor read the lane facts");
	assert.equal(lastFollowUpEnded(await f.record()), false);
	await f.look();
	assert.equal(lastFollowUpEnded(await f.record()), true, "nothing waits in line any more");
	assert.equal(await f.state(), "stopped follow-up-repeat");
	assert.deepEqual([(await f.record()).followUps.state.machine, (await f.sent())[0].gone, await f.jobs()], ["mini2", true, []]);
	await f.look();
	assert.equal((await f.record()).followUps.state.machine, "mini2", "said as long as the stop holds");
	const { pr } = await f.record();
	assert.equal((await makeFollowUpAsks({ store: f.store, now: () => f.w.at }).end({ item: ITEM, choice: "last", pullRequest: pr.number, head: pr.head })).ok, true);
	// The machine is back, and with it a worker that had only been asleep between the claim and the add.
	f.hosts = FLEET;
	await f.look();
	const [, second] = await f.sent();
	assert.notEqual(second.jobId, first.jobId);
	const job = await f.queueNamed(second.queue).getJob(second.jobId);
	assert.deepEqual(await f.engine().checkPickup(job.data, { jobId: first.jobId }), { refused: "follow-up-stale" });
	assert.deepEqual(await f.engine().checkPickup(job.data, { jobId: second.jobId }), { ok: true });
});

test("a given up claim's job is refused at its pickup before anyone chose anything, and a job that is really in the machine's queue is never given up", { skip }, async (t) => {
	const f = await followUps(t);
	await f.look(f.engine({ enqueue: dies("before") }));
	const [claim] = await f.sent();
	f.hosts = GONE;
	for (let i = 0; i < 13; i += 1) await f.look();
	assert.equal(await f.state(), "stopped follow-up-repeat");
	assert.deepEqual(await f.engine().checkPickup({ kind: "forgejo", repo: "acme/web", target: { type: "issue", number: 12 }, flow: "fix", trigger: { matched: (await f.record()).followUps.made.matched } }, { jobId: claim.jobId }), { refused: "follow-up-stale" });
	assert.equal((await f.sent())[0].unrun, undefined, "it gives no round back, so nothing sends the failure again by itself");
	// The worker died after the add and before the claim's mark: the job is there.
	const g = await followUps(t);
	await g.look(g.engine({ enqueue: dies("after", g.seams.enqueue) }));
	g.hosts = GONE;
	for (let i = 0; i < 30; i += 1) await g.look();
	assert.equal(await g.state(), "held machine-away");
	const [there] = await g.sent();
	assert.deepEqual([there.gone, await g.jobs()], [undefined, [["pi-jobs@mini2", there.jobId]]]);
	// And a registry that was not read whole says of no machine that it is gone, however long.
	const h = await followUps(t);
	await h.look(h.engine({ enqueue: dies("before") }));
	for (let i = 0; i < 30; i += 1) await h.look(h.engine({ enqueue: dies("before"), placement: makeOwnPlacement({ readFleet: async () => ({ hosts: GONE, incomplete: "1 host row not read" }) }) }));
	assert.equal((await h.sent())[0].gone, undefined);
	// Nor at the hour itself, where it read whole until then: the claim is tried again and stays.
	const i = await followUps(t);
	await i.look(i.engine({ enqueue: dies("before") }));
	i.hosts = GONE;
	for (let n = 0; n < 12; n += 1) await i.look();
	assert.equal(await i.state(), "held machine-away");
	await i.look(i.engine({ enqueue: dies("before"), placement: makeOwnPlacement({ readFleet: async () => ({ hosts: GONE, incomplete: "1 host row not read" }) }) }));
	assert.equal((await i.sent())[0].gone, undefined);
});

test("a machine's own queue that is paused holds a follow-up before its claim, and one that asks nothing of a machine is claimed and queued as before", { skip }, async (t) => {
	const f = await followUps(t);
	f.paused.add("pi-jobs@mini2");
	await f.look();
	assert.deepEqual([await f.state(), await f.sent(), await f.jobs()], ["held paused", [], []]);
	const plain = await followUps(t, { run: {} });
	await plain.look(plain.engine({ placement: makeOwnPlacement({ readFleet: async () => assert.fail("the fleet is not read") }) }));
	const [claim] = await plain.sent();
	assert.deepEqual(Object.keys(claim), ["sig", "cause", "pr", "head", "try", "n", "jobId", "at", "queued"], "the claim of the release before");
	assert.deepEqual(await plain.jobs(), [["pi-jobs", claim.jobId]]);
});

// ── The roadmap's drive ───────────────────────────────────────────────────────────────────────────────────────────────

const REF = "github:acme/web#2";
async function drive(t, { run = { requires: ["gpu"] } } = {}) {
	const f = await fleetOf(t);
	const project = `p${f.id.slice(0, 8)}`;
	const [trigger] = parseTriggers(JSON.stringify({ version: 24, triggers: [{ on: { type: "label", any: ["go"] }, run: { kind: "github", flow: "fix", provider: "openai", model: "gpt-x", roadmapDrive: { project }, ...run } }] }), "/t.json");
	await f.redis.set(driveRealKey(project), JSON.stringify({ on: true, by: "ops", at: "x" }));
	f.notes = [];
	f.claim = async () => JSON.parse((await f.redis.hgetall(driveClaimsKey(project)))[REF]);
	f.starter = (over = {}) => makeDriveStarter({
		redis: f.redis,
		store: { current: async () => ({ id: "0123456789abcdef", roadmap: { lanes: { now: [REF], next: [], later: [], notPlanned: [] } }, placed: { [REF]: "person" } }), pins: async () => ({}) },
		projects: () => [{ id: project, members: ["github:acme/web"], roadmap: { mode: "drive", nowLimit: 2 } }],
		driveTriggers: () => [{ index: 0, trigger }], readItem: async () => ({ state: "open", title: "T", body: "B", labels: ["go"] }), projectIdOf: async () => null,
		audit: { append: () => {} }, note: async (scope, number) => f.notes.push(number), ...f.seams, placement: f.placement(), ...over,
	});
	f.start = async (starter = f.starter()) => (await starter.start({ project, would: REF, facts: { items: [{ ref: REF, kind: "issue", member: "github:acme/web", closes: [] }], repos: [] } })).outcome;
	return f;
}

test("drive's start goes by its claim's queue: a crash on either side of the add, a fleet that changed, two workers at once", { skip }, async (t) => {
	for (const when of ["before", "after"]) {
		const f = await drive(t);
		assert.equal(await f.start(f.starter({ enqueue: dies(when, f.seams.enqueue) })), "unread");
		assert.deepEqual([(await f.claim()).queue, (await f.claim()).q], ["pi-jobs@mini2", false]);
		f.hosts = MOVED;
		assert.equal(await f.start(), "started");
		assert.equal(await f.start(), "claimed");
		assert.deepEqual((await f.jobs()).map(([queue]) => queue), ["pi-jobs@mini2"], `it died ${when} the add`);
		assert.deepEqual([(await f.claim()).queue, (await f.claim()).q], ["pi-jobs@mini2", true]);
	}
	for (let round = 0; round < 5; round += 1) {
		const f = await drive(t);
		await Promise.all([f.start(), f.start(f.starter({ placement: f.placement(() => MOVED) }))]);
		assert.deepEqual((await f.jobs()).map(([queue]) => queue), [(await f.claim()).queue]);
	}
});

test("drive waits for a machine that is gone and for one whose queue is paused, and a trigger that asks nothing starts as before", { skip }, async (t) => {
	const f = await drive(t);
	await f.start(f.starter({ enqueue: dies("before") }));
	f.hosts = GONE;
	assert.equal(await f.start(), "machine-away");
	assert.deepEqual([await f.jobs(), f.notes], [[], []]);
	f.hosts = FLEET;
	f.paused.add("pi-jobs@mini2");
	assert.equal(await f.start(), "machine-paused", "this item alone waits");
	f.paused.add("pi-jobs");
	assert.equal(await f.start(), "paused", "the kill switch holds every one");
	let asked = 0;
	assert.equal(await f.start(f.starter({ queuePaused: async () => (asked += 1) > 1 })), "paused", "one that came while the item was read too");
	f.paused.clear();
	assert.equal(await f.start(), "started");
	assert.equal((await f.jobs()).length, 1);
	const plain = await drive(t, { run: {} });
	assert.equal(await plain.start(plain.starter({ placement: makeOwnPlacement({ readFleet: async () => assert.fail("the fleet is not read") }) })), "started");
	assert.deepEqual([Object.keys(await plain.claim()), (await plain.jobs()).map(([queue]) => queue)], [["d", "q"], ["pi-jobs"]]);
});

test("a machine's own paused queue holds what is placed on it alone, and the shared queue's pause every start", { skip }, async (t) => {
	const f = await fleetOf(t);
	const paused = makeOwnQueuePaused({ shared: f.queueNamed(), queueNamed: f.queueNamed });
	assert.deepEqual([await paused(), await paused("pi-jobs@mini2")], [false, false]);
	await f.queueNamed("pi-jobs@mini2").pause();
	assert.deepEqual([await paused(), await paused("pi-jobs@mini1"), await paused("pi-jobs@mini2")], [false, false, true]);
	await f.queueNamed("pi-jobs@mini2").resume();
	await f.queueNamed().pause();
	assert.deepEqual([await paused(), await paused("pi-jobs@mini1")], [true, true]);
});

test("host queues that cannot be listed stop drive only where a trigger asks something of a machine", async () => {
	const many = async () => { throw Object.assign(new Error("65 names"), { code: "queues-unread" }); };
	const queues = (runs, every = many) => makeDriveQueues({ every, before: () => ["shared", "own"], runs: () => runs })();
	assert.deepEqual(await queues([{ flow: "fix" }, {}]), ["shared", "own"], "as before machines had labels");
	assert.deepEqual(await queues([{ flow: "fix" }], async () => ["every"]), ["every"]);
	for (const run of [{ requires: ["gpu"] }, { backend: "podman" }, { secretsProfile: "prod", secrets: { A: "b" } }]) await assert.rejects(queues([{ flow: "fix" }, run]), /65 names/);
});

// ── A review ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const SHA = "a".repeat(40);
const RUN = { flow: "fix", provider: "openai", model: "gpt-x", requires: ["gpu"] };
async function reviews(t) {
	const f = await fleetOf(t);
	const store = makeMergeGateStore({ redis: f.redis, prefix: `pl-${f.id}` });
	const key = stageReviewKey("github", "acme/web", SHA, null);
	f.store = store;
	f.reference = (more = {}) => ({ subject: { runId: "gh-1", repo: "acme/web", kind: "github", type: "label", target: { type: "issue", number: 2 }, trigger: { matched: { index: 0, type: "label" } }, stage: true, head: SHA, reviewKey: key, ...more }, head: SHA, base: "b".repeat(40), pullRequest: 5 });
	f.asker = (hosts, over = {}) => makeReviewStart({ store, placement: f.placement(hosts), onShared: async (jobId) => Boolean(await f.queueNamed().getJob(jobId)), enqueue: (queue, reference, opts) => enqueueMergeReviewJob(f.queueNamed(queue), reference, opts), ...over });
	return f;
}

test("a review goes where its trigger's venue and labels lead, once a head: after a crash, a changed fleet, a changed trigger, and for two workers at once", { skip }, async (t) => {
	const f = await reviews(t);
	await assert.rejects(f.asker(undefined, { enqueue: dies("before") }).ask(f.reference(), RUN), /died/);
	assert.equal(await f.store.placedOf(reviewJobIdOf(f.reference())), "pi-jobs@mini2", "kept before the add");
	f.hosts = MOVED;
	// The look tried again, another run that pushed the same head, and a trigger that asks for no label any more.
	for (const [reference, run] of [[f.reference(), RUN], [f.reference({ runId: "gh-2" }), RUN], [f.reference(), { ...RUN, requires: undefined }]]) await f.asker().ask(reference, run);
	assert.deepEqual((await f.jobs()).map(([queue]) => queue), ["pi-jobs@mini2"]);
	for (let round = 0; round < 5; round += 1) {
		const g = await reviews(t);
		await Promise.all([g.asker().ask(g.reference(), RUN), g.asker(() => MOVED).ask(g.reference({ runId: "gh-2" }), RUN), g.asker().ask(g.reference(), { ...RUN, requires: undefined })]);
		assert.equal((await g.jobs()).length, 1);
	}
});

test("a review of a trigger that asks nothing is on the shared queue, and a label set later moves neither it nor one an earlier release put there", { skip }, async (t) => {
	const f = await reviews(t);
	await f.asker(() => assert.fail("the fleet is not read")).ask(f.reference(), { ...RUN, requires: undefined });
	await f.asker().ask(f.reference(), RUN);
	const old = await reviews(t);
	await enqueueMergeReviewJob(old.queueNamed(), old.reference(), { jobId: reviewJobIdOf(old.reference()) });
	await old.asker().ask(old.reference(), RUN);
	for (const g of [f, old]) assert.deepEqual(await g.jobs(), [["pi-jobs", reviewJobIdOf(g.reference())]]);
	assert.ok((await f.redis.pttl(placedKey(reviewJobIdOf(f.reference()), `pl-${f.id}`))) > 0, "kept no longer than its verdict");
});

test("a review whose machine is gone is said so at its deadline; the next run's review is paid for, and the old one not when that machine returns", { skip }, async (t) => {
	const f = await reviews(t);
	const [first, noted] = [f.reference(), []];
	await f.asker().ask(first, RUN);
	const gate = makeMergeGate({ triggersPath: "/none", store: f.store, enqueue: async () => {}, reviewAway: f.asker(() => GONE).away, onReview: (note) => noted.push([note.verdict, note.reason]), selfId: () => 1 });
	await gate.reviewDeadline(first.subject);
	assert.deepEqual(noted, [[null, "machine-away"]]);
	const again = f.reference({ runId: "gh-2", reviewMissed: 1 });
	await f.asker(() => GONE).ask(again, RUN);
	assert.deepEqual((await f.jobs()).map(([queue]) => queue).sort(), ["pi-jobs@mini2", "pi-jobs@mini3"]);
	const runtime = makeMergeReview({ triggersPath: "/t.json", fs: { readFileSync: () => JSON.stringify({ version: 24, triggers: [] }) }, store: f.store, enqueueStep: async () => {}, mint: async () => "t" });
	assert.equal((await runtime.resolve({ kind: "merge-review", mergeReview: first })).result.reason, "merge-review-not-needed", "mini2 came back");
	assert.equal((await runtime.resolve({ kind: "merge-review", mergeReview: again })).result.reason, "merge-review-grant-changed", "the one that was asked for again goes on to its own checks");
	// Its machine runs and it simply never settled: the words stay the old ones.
	const slow = await reviews(t);
	await slow.asker().ask(slow.reference(), RUN);
	const said = [];
	await makeMergeGate({ triggersPath: "/none", store: slow.store, enqueue: async () => {}, reviewAway: slow.asker().away, onReview: (note) => said.push(note.reason), selfId: () => 1 }).reviewDeadline(slow.reference().subject);
	assert.deepEqual(said, ["timed-out"]);
});
