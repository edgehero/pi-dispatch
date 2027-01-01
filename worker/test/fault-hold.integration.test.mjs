// Issue #1580 (DES-ONE-FAULT-ONE-REQUEST): one fault behind several stopped runs, against a real queue, the real store and the real deferral.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { makeDeferTo } from "../src/defer-write.mjs";
import { FAULT_OFFER_MS, FAULT_RELEASE_MS, FAULT_TRY_LEASE_MS, factsOf, faultTaskOf, goesAgain, makeFaultHold, workOf } from "../src/fault-hold.mjs";
import { findingOf } from "../src/fault-reasons.mjs";
import { makeFaultStore } from "../src/fault-store.mjs";
import { makeQueue } from "../src/queue.mjs";
import { makeItemBusy } from "../src/follow-up-start.mjs";
import { buildRecord } from "../src/run-history.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("fault-hold integration requires VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const MIN = 60_000;

// A job's wait record is found by its id alone, so every bench has ids of its own; what a test compares is the part before the tilde.
const short = (id) => String(id).split("~")[0];

/**
 * Machines that take jobs of one queue as the worker does: ask the hold, run, tell the end, and give the queue's word to a pass. `broken(host,
 * job)` answers the error or the refusal of a run there, or null for one that works.
 */
async function bench(hosts = ["m1"], { runs = 3, others = hosts.length > 1, queueOf = null } = {}) {
	const { Worker, DelayedError } = await import("bullmq");
	const tail = `${process.pid}-${Math.random().toString(16).slice(2)}`, name = `pi-jobs@fault-${tail}`, key = `faults-${tail}`;
	const redis = makeRedisClient(url), q = makeQueue(parseConnection(url), { name });
	const b = { redis, q, others, at: 0, ran: [], told: [], again: [], paged: [], opened: [], doctored: 0, checks: null, stayed: [], reopened: [], fails: { again: 0, stays: 0, started: 0 }, attempts: 1, bundles: {}, broken: () => null, settings: { runs, firstMs: 30 * MIN, everyMs: 60 * MIN }, holds: {}, ended: [] };
	const now = () => Date.now() + b.at;
	const busy = makeItemBusy({ queues: async () => [q] });
	const workers = [];
	for (const host of hosts) {
		const store = makeFaultStore({ redis, key, now, settings: () => b.settings });
		const hold = makeFaultHold({
			store, settings: () => b.settings, host, redis, now, queues: () => [q], queueOf: queueOf ?? (() => q), otherMachines: async () => { if (b.others === null) throw new Error("timeout"); return b.others; },
			defaults: { image: "img", venue: "local" }, recordOf: (end) => buildRecord({ ...end, host }), saidOf: (error, providerSaid) => providerSaid ?? error?.message ?? null,
			onOpened: (fault) => void b.opened.push(fault),
			doctor: async () => { b.doctored += 1; return b.checks; },
			tellHeld: async (job, run) => { b.told.push([short(job.id), run.reason, job.finishedOn > 0, ...(run.comment ? [run.comment] : [])]); return run.comment ?? `c-${short(job.id)}`; },
			tellAgain: async (job, run, fault) => { if (b.fails.again-- > 0) return false; b.again.push([short(job.id), run.comment, fault.closedBy.why]); return true; }, beforeRetry: async (job) => void b.reopened.push(short(job.id)), stays: async (job, run) => { if (b.fails.stays-- > 0) throw new Error("gone"); b.stayed.push([short(job.id), run.reason]); }, bundleOf: (job) => b.bundles[short(job.id)] ?? null,
			startedAgain: async (is, job) => { if (b.fails.started-- > 0) throw Object.assign(new Error("timeout"), { code: b.fails.code }); return busy(new Set(), { except: String(job.id), also: (data, state) => (state !== "delayed" || data.trigger?.id === undefined) && is(data) }); }, page: (job, reason) => void b.paged.push([short(job.id), reason]),
		});
		b.holds[host] = hold;
		b.store = store;
		const { deferTo } = makeDeferTo({ redis, DelayedError, now, hostName: host });
		const w = new Worker(name, async (job, token) => {
			const facts = hold.facts(job, { ...job.data, provider: job.data.provider ?? "openrouter" });
			const held = await hold.holds(job, facts);
			if (held) await deferTo(job, token, held.until, "fault", { fault: held.fault.id, faultCause: held.fault.cause });
			b.ran.push([host, short(job.id), job.data.faultAgain?.began ?? null]);
			const startedAt = new Date(now()).toISOString();
			await b.during?.(job, hold);
			b.at += 1;
			const bad = b.broken(host, { ...job, id: short(job.id) });
			const end = bad instanceof Error ? { error: bad } : { result: bad ?? { outcome: "completed", exitCode: 0, turns: 4, tokens: null } };
			const lastTry = job.attemptsMade + 1 >= job.opts.attempts;
			const back = end.error && !lastTry && !hold.isTry(job) ? null : await hold.ended({ job, waits: end.error?.waits === true, ...end, startedAt, endedAt: new Date(now()).toISOString(), facts });
			if (back && !lastTry) job.discard();
			b.ended.push([short(job.id), back === null ? "over" : back.opened ? "opened" : "back"]);
			if (end.error) throw end.error;
			return end.result;
		}, { connection: parseConnection(url), autorun: false, concurrency: 1 });
		w.on("error", () => {});
		workers.push(w);
	}
	b.add = async (id, data = {}) => {
		// No two of the same moment: the oldest goes first.
		await new Promise((resolve) => setTimeout(resolve, 3));
		return q.add("github", { kind: "github", repo: "o/r", flow: "fix", target: { type: "issue", number: Number(id.replace(/\D/g, "")) }, ...data }, { jobId: b.id(id), attempts: b.attempts });
	};
	b.id = (id) => `${id}~${tail}`;
	b.job = (id) => q.getJob(b.id(id));
	b.start = () => workers.forEach((w) => void w.run());
	b.state = async (id) => (await b.job(id))?.getState();
	/** Until the queue is still: nothing waits or runs, seen twice. */
	b.still = async () => {
		for (let quiet = 0, turns = 0; quiet < 3; turns += 1) {
			if (turns > 400) throw new Error(`never still: ${JSON.stringify(await q.getJobCounts())}`);
			const c = await q.getJobCounts("waiting", "active", "prioritized");
			quiet = c.waiting + c.active + c.prioritized === 0 ? quiet + 1 : 0;
			await new Promise((resolve) => setTimeout(resolve, 25));
		}
	};
	b.sweep = async (host = hosts[0]) => { await b.holds[host].sweep(); await b.still(); };
	b.fault = async () => (await b.store.read()).faults.at(-1) ?? null;
	b.close = async () => {
		await Promise.all(workers.map((w) => w.close()));
		await Promise.all(Object.values(b.holds).map((h) => h.close()));
		await redis.del(key);
		for (const job of await q.getJobs()) await redis.del(`defer:job:${job.id}`);
		await q.obliterate({ force: true });
		await q.close();
		redis.disconnect();
	};
	return b;
}
const stopped = (message = "no", more = {}) => Object.assign(new Error(message), { name: "InfraRetry", reason: "container-never-started", budgetReserved: false, ...more });
const using = async (t, ...args) => { const b = await bench(...args); t.after(b.close); return b; };

test("the night: three runs stop, the rest waits unpaid, one try after half an hour, and all go on in their old order", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped("Docker does not answer");
	for (let i = 1; i <= 8; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	assert.deepEqual(b.ran.map(([, id]) => id), ["j1", "j2", "j3"], "the fourth never starts");
	assert.deepEqual(b.ended, [["j1", "over"], ["j2", "over"], ["j3", "opened"]]);
	assert.deepEqual(b.paged, [["j3", "container-never-started"]]);
	const { owes } = b.holds[Object.keys(b.holds)[0]];
	const owed = async () => Promise.all(b.ran.slice(0, 3).map(([, id]) => b.q.getJobs(["failed", "completed", "delayed"]).then((jobs) => owes(jobs.find((job) => short(job.id) === id).id))));
	assert.deepEqual([await owed(), await owes("another")], [[true, true, true], false], "each ended for the queue alone");
	assert.deepEqual(b.opened.map((f) => f.cause), ["runtime"], "one request, said once (issue #1326)");
	assert.match(b.opened[0].id, /^[A-Za-z0-9._:-]{1,128}$/);
	await b.sweep();
	assert.deepEqual(await owed(), [false, false, false], "back in line, where the queue says so itself");
	const fault = await b.fault();
	assert.deepEqual([fault.cause, fault.said.text, fault.runs.map((run) => short(run.run))], ["runtime", "Docker does not answer", ["j1", "j2", "j3"]]);
	assert.deepEqual(b.told, [["j1", "container-never-started", true], ["j2", "container-never-started", true], ["j3", "container-never-started", true]], "each is told once, as it ended");
	for (let i = 1; i <= 8; i += 1) assert.equal(await b.state(`j${i}`), "delayed", `j${i}`);
	assert.equal(b.ran.length, 3);
	await b.sweep();
	assert.equal(b.ran.length, 3, "nothing runs before the first try is due");

	b.at += 31 * MIN;
	await b.sweep();
	assert.deepEqual([b.doctored, b.ran.slice(3).map(([, id]) => id), b.told.length], [1, ["j1"], 3], "the doctor first, then the oldest alone, and its item is not told again");
	await b.sweep();
	assert.equal(b.ran.length, 4, "the next is an hour later");

	b.broken = () => null;
	b.at += 61 * MIN;
	// One edit fails for a moment, and the next look makes it.
	b.fails.again = 1;
	await b.sweep();
	await b.sweep();
	// Two passes close together may each send a candidate. The second starts only once the first got through, and then ahead of an older one.
	const rest = b.ran.slice(4).map(([, id]) => id), sent = rest[1] === "j3";
	assert.deepEqual(rest, ["j2", ...(sent ? ["j3", "j1"] : ["j1", "j3"]), "j4", "j5", "j6", "j7", "j8"], "another job tries, and then the rest go on, the oldest first");
	for (let i = 1; i <= 8; i += 1) assert.equal(await b.state(`j${i}`), "completed", `j${i}`);
	assert.equal((await b.fault()).closedBy.why, "run");
	await b.sweep();
	assert.deepEqual(b.again.sort(), [["j1", "c-j1", "run"], ["j2", "c-j2", "run"], ["j3", "c-j3", "run"]]);
});

test("one task that fails again and again is no fault, a good run between two stops starts the count anew, and 0 switches it off", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	const bad = new Set(["j1", "j2", "j3", "j11", "j12", "j14"]);
	b.broken = (_host, job) => (bad.has(job.id) ? stopped() : null);
	for (const id of ["j1", "j2", "j3"]) await b.add(id, { target: { type: "issue", number: 1 } });
	for (const id of ["j10", "j11", "j12", "j13", "j14"]) await b.add(id);
	b.start();
	await b.still();
	await b.sweep();
	assert.equal(await b.fault(), null);
	assert.deepEqual(b.told, []);

	const off = await using(t, ["m1"], { runs: 0 });
	off.broken = () => stopped();
	for (let i = 1; i <= 5; i += 1) await off.add(`j${i}`);
	off.start();
	await off.still();
	await off.sweep();
	assert.deepEqual([off.ran.length, (await off.store.read()).ends.length], [5, 0]);
	assert.equal(await off.state("j5"), "failed", "every run ends as it did");
});

test("a fault of one machine: it holds its own and offers them on, and the other machine takes them", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t, ["m1", "m2"]);
	b.broken = (host) => (host === "m1" ? stopped() : null);
	// The second works slower, so the broken one meets most of them.
	b.during = async (_job, hold) => { if (hold === b.holds.m2) await new Promise((r) => setTimeout(r, 120)); };
	for (let i = 1; i <= 10; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	for (let n = 0; n < 12; n += 1) {
		await b.sweep("m1");
		await b.sweep("m2");
		b.at += MIN;
		await b.q.promoteJobs();
		await b.still();
	}
	for (let i = 1; i <= 10; i += 1) assert.equal(await b.state(`j${i}`), "completed", `j${i} ${JSON.stringify(b.ran)}`);
	const fault = await b.fault();
	assert.ok(fault.shared.machine === "m1" || fault.shared.venue === "m1|local", JSON.stringify(fault.shared));
	assert.equal(b.ran.filter(([host]) => host === "m1").length, 3, "three stops there, and none after");
	assert.equal(fault.closedAt, null, "the other machine's good runs say nothing of this one");
});

test("how long a held job is held: some seconds where another machine may take it, else until the try", { skip, timeout: 60_000 }, async (t) => {
	for (const [others, soon] of [[true, true], [false, false]]) {
		const b = await using(t, ["m1"], { others });
		b.broken = () => stopped();
		for (let i = 1; i <= 3; i += 1) await b.add(`j${i}`);
		b.start();
		await b.still();
		await b.sweep();
		const job = await b.job("j1"), held = await b.holds.m1.holds(job, b.holds.m1.facts(job));
		assert.equal(held.until - (Date.now() + b.at) <= FAULT_OFFER_MS, soon, `${others}`);
		assert.ok(soon || held.until > held.fault.nextTryAt, "the pass that starts the try comes first");
	}
});

test("the doctor's finding keeps a job from being paid for in the first day, and no longer after it", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	for (let i = 1; i <= 4; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	await b.sweep();
	b.checks = [{ id: "forges.gitlab", level: "fail", label: "not its business" }, { id: "docker.answers", level: "fail", label: "Docker does not answer" }];
	b.at += 31 * MIN;
	await b.sweep();
	assert.equal(b.ran.length, 3);
	const fault = await b.fault();
	assert.deepEqual([fault.doctor.finding, fault.tries.map((one) => one.said), fault.trying], [{ id: "docker.answers", label: "Docker does not answer" }, ["doctor"], null]);
	await b.sweep();
	assert.equal(b.doctored, 1, "once a round");
	b.at += 25 * 60 * MIN;
	await b.sweep();
	assert.equal(b.ran.length, 4, "a finding from before the fault would keep everything waiting for ever");
	b.at += 90 * MIN;
	await b.sweep();
	assert.equal(b.ran.length, 4, "from the second day on it is tried every six hours");
});

test("a try whose worker dies is over at its lease, and one that waits for something else gives its turn away", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	for (let i = 1; i <= 4; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	await b.sweep();
	const { id } = await b.fault();
	b.at += 31 * MIN;
	assert.equal(await b.store.take(id, { run: "died", untilMs: FAULT_TRY_LEASE_MS }), true);
	await b.sweep();
	assert.equal(b.ran.length, 3, "one try at a time");
	b.at += FAULT_TRY_LEASE_MS;
	await b.sweep();
	assert.equal(b.ran.length, 4);
	b.at += 61 * MIN;
	const job = await b.job("j4"), hold = b.holds.m1;
	await b.store.patch(id, () => ({ checkedAt: Date.now() + b.at }));
	assert.equal(await hold.holds(job, hold.facts(job, { ...job.data, provider: "openrouter" })), null, "it is the try");
	await hold.renew(job);
	await hold.waited(job);
	const fault = await b.fault();
	assert.deepEqual([fault.trying, fault.tries.at(-1).said], [null, "waited"]);
	assert.ok(await hold.holds(job, hold.facts(job, { ...job.data, provider: "openrouter" })), "and the next is at its usual time");
});

test("a pass that dies half way loses no run and starts none twice, whoever goes on with it", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	for (let i = 1; i <= 3; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	// The queue had it back in line, and the pass died before it could mark that.
	const cut = await b.job("j1"), open = await b.fault();
	await cut.updateData({ ...cut.data, faultAgain: { id: open.id, began: false, at: open.runs[0].at } });
	await cut.retry("failed");
	await b.still();
	assert.equal(b.ran.length, 3, "it is held, since it is what the fault stopped");
	await Promise.all([b.holds.m1.sweep(), b.holds.m1.sweep()]);
	await b.still();
	b.broken = () => null;
	b.at += 31 * MIN;
	await b.sweep();
	await b.sweep();
	assert.deepEqual(b.ran.slice(3).map(([, id]) => id).sort(), ["j1", "j2", "j3"]);
	for (const id of ["j1", "j2", "j3"]) assert.equal(await b.state(id), "completed", id);
	assert.deepEqual(b.told.map(([id]) => id).sort(), ["j1", "j2", "j3"], "each is told once, the one the dead pass left too");
	assert.deepEqual(b.again.map(([id]) => id).sort(), ["j1", "j2", "j3"]);
	b.at += FAULT_RELEASE_MS / 2;
	await b.sweep();
	assert.equal(b.ran.length, 6, "a later pass over the closed fault starts nothing");
});

test("a job cancelled while it waits stays gone, one whose task has run since stays as it ended, and a person lets the rest go on", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped("no", { reason: "container-infra-exit", exitCode: 1, turns: 2 });
	for (let i = 1; i <= 5; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	const { id } = await b.fault();
	await b.q.remove(b.id("j4"));
	await b.store.patch(id, (fault) => ({ runs: fault.runs.map((run) => (run.run === b.id("j2") ? { ...run, at: run.at - 1 } : run)) }));
	await b.store.ended({ at: Date.now() + b.at, startedAt: Date.now() + b.at, run: "later", job: "later", queue: b.q.name, task: "github:o/r#2", work: workOf({ flow: "fix" }), fault: null, reason: null, good: false, facts: {}, began: true, cost: 0, goes: true, born: 0, attempts: 1, flow: "fix" });
	// A later run on the third one's task that was asked something else.
	await b.store.ended({ at: Date.now() + b.at, startedAt: Date.now() + b.at, run: "other", job: "other", queue: b.q.name, task: "github:o/r#3", work: workOf({ flow: "fix", trigger: { comment: { body: "@pi write the changelog" } } }), fault: null, reason: null, good: false, facts: {}, began: true, cost: 0, goes: true, born: 0, attempts: 1, flow: "fix" });
	await b.sweep();
	assert.deepEqual([await b.state("j1"), await b.state("j2"), await b.state("j3"), await b.state("j5")], ["delayed", "failed", "delayed", "delayed"]);
	b.broken = () => null;
	assert.equal(await b.store.letGo(id, "rob"), true);
	await b.sweep();
	assert.deepEqual(b.ran.slice(3), [["m1", "j1", true], ["m1", "j3", true], ["m1", "j5", null]], "the two that had begun are told so");
});

test("jobs that wait for their machine by its own rule count, are left to it, and the machine's own word starts the try", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped("Docker does not answer", { waits: true });
	for (let i = 1; i <= 5; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	await b.sweep();
	assert.deepEqual([b.ran.length, b.ended.map(([, how]) => how), b.told, b.paged], [3, ["over", "over", "over"], [], [["j3", "container-never-started"]]]);
	assert.deepEqual([await b.state("j1"), await b.state("j3"), await b.state("j4")], ["failed", "failed", "delayed"]);
	b.broken = () => null;
	await b.holds.m1.wellAgain();
	await b.sweep();
	await b.sweep();
	assert.deepEqual([b.doctored, await b.state("j4"), await b.state("j5"), (await b.fault()).closedBy.why], [0, "completed", "completed", "run"]);
});

test("switched off, or its machine gone for a day, a fault lets everything go on", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t, ["m1", "m2"]);
	const [m2] = [b.holds.m2];
	b.broken = (host) => (host === "m1" ? stopped("no", { faultCause: "image" }) : null);
	b.during = async (_job, hold) => { if (hold === m2) await new Promise((r) => setTimeout(r, 400)); };
	for (let i = 1; i <= 4; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	await b.sweep("m2");
	const fault = await b.fault();
	assert.equal(fault.shared.image, "m1|img", JSON.stringify(b.ran));
	await b.holds.m1.close();
	b.at += 23 * 60 * MIN;
	await b.sweep("m2");
	assert.equal((await b.fault()).closedAt, null, "its own machine may still come back");
	b.at += 2 * 60 * MIN;
	b.broken = () => null;
	await b.sweep("m2");
	await b.sweep("m2");
	assert.deepEqual((await b.fault()).closedBy, { why: "gone", by: null });
	for (let i = 1; i <= 4; i += 1) assert.equal(await b.state(`j${i}`), "completed", `j${i}`);

	const off = await using(t);
	off.broken = () => stopped();
	for (let i = 1; i <= 4; i += 1) await off.add(`j${i}`);
	off.start();
	await off.still();
	await off.sweep();
	off.settings = { ...off.settings, runs: 0 };
	off.broken = () => null;
	await off.sweep();
	await off.sweep();
	assert.deepEqual((await off.fault()).closedBy, { why: "off", by: null });
	for (let i = 1; i <= 4; i += 1) assert.equal(await off.state(`j${i}`), "completed", `j${i}`);
});

test("a stopped run whose work was started again does not go again, and ends as any run does; another automation's job on the same item is no such run", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	// Both by one skill: each has a model of its own.
	const pr = (digest) => ({ target: { type: "pull_request", number: 9 }, flow: "review", queuedBy: { digest } });
	await b.add("j1", { target: { type: "issue", number: 7 } });
	await b.add("j2");
	await b.add("j3", pr("review"));
	// The same work as the first, and the other automation of the pull request: both still in line as the fault opens.
	await b.add("j4", { target: { type: "issue", number: 7 } });
	await b.add("j5", pr("implement"));
	b.start();
	await b.still();
	await b.sweep();
	assert.deepEqual([await b.state("j1"), await b.state("j2"), await b.state("j3")], ["failed", "delayed", "delayed"]);
	assert.deepEqual([b.told.map(([id]) => id), b.reopened], [["j2", "j3"], ["j2", "j3"]], "and its item is told nothing; what an end closed is opened for the others alone");
	assert.deepEqual(b.stayed, [], "the first ended before anybody knew, with all that an end does");
	b.broken = () => null;
	b.at += 31 * MIN;
	await b.sweep();
	await b.sweep();
	assert.deepEqual(b.ran.slice(3).map(([, id]) => id).sort(), ["j2", "j3", "j4", "j5"], "each once, and nothing is lost");
});

test("a run that showed the fault and does not go again is ended then, since its own end said nothing", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped("no", { reason: "container-infra-exit", exitCode: 1, turns: 2 });
	for (let i = 1; i <= 3; i += 1) await b.add(`j${i}`);
	await b.add("j4", { target: { type: "issue", number: 3 } });
	b.fails.stays = 1;
	b.start();
	await b.still();
	await b.sweep();
	assert.deepEqual([b.stayed, (await b.fault()).runs.at(-1).gone], [[], undefined], "its worker stopped as it told that end: nothing says that it did");
	await b.sweep();
	assert.deepEqual(b.stayed, [], "for some minutes nobody else tells it: that worker may be at it still");
	b.at += 6 * MIN;
	await b.sweep();
	assert.deepEqual([b.ended.at(-1), b.stayed, await b.state("j3")], [["j3", "opened"], [["j3", "container-infra-exit"]], "failed"]);
	await b.sweep();
	assert.equal(b.stayed.length, 1, "once");
});

test("two jobs on one task that were asked different things are two: both go again, and where that cannot be asked nothing is decided", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	const says = (body) => ({ target: { type: "issue", number: 7 }, queuedBy: { digest: "a" }, trigger: { comment: { body } } });
	const folder = (task) => ({ kind: "local", folder: "/srv/docs", flow: "docs", task, repo: undefined, target: undefined });
	await b.add("j1", folder("write A"));
	await b.add("j2", says("@pi fix the login"));
	await b.add("j3");
	await b.add("j4", folder("write B"));
	await b.add("j5", says("@pi write the changelog"));
	const review = (body, state = "commented") => ({ target: { type: "pull_request", number: 8 }, queuedBy: { digest: "a" }, trigger: { review: { body, state } } });
	assert.equal(new Set([review("fix the test"), review("rename the file"), review("fix the test", "changes_requested"), { ...review("fix the test"), flow: "docs" }].map(workOf)).size, 4);
	assert.equal(workOf(review("fix the test")), workOf({ ...review("fix the test"), dataVersion: 3 }));
	b.fails.started = 1;
	b.start();
	await b.still();
	await b.sweep();
	await b.sweep();
	assert.deepEqual([b.fails.started < 0, (await b.fault()).runs.some((run) => run.gone)], [true, false]);
	assert.deepEqual([await b.state("j1"), await b.state("j2"), await b.state("j3")], ["delayed", "delayed", "delayed"]);
	b.broken = () => null;
	b.at += 31 * MIN;
	await b.sweep();
	await b.sweep();
	assert.deepEqual(b.ran.slice(3).map(([, id]) => id), ["j1", "j2", "j3", "j4", "j5"]);
});

test("where nobody can say whether the work was started again, a stopped run stays as it is until the next look", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	for (const id of ["j1", "j2", "j3"]) await b.add(id);
	b.fails.started = 1_000;
	b.start();
	await b.still();
	await b.sweep();
	assert.deepEqual((await b.fault()).runs.map((run) => [run.backAt, run.gone]), [[null, undefined], [null, undefined], [null, undefined]]);
	b.at += 6 * MIN;
	await b.sweep();
	assert.deepEqual([await b.state("j1"), await b.state("j2"), await b.state("j3")], ["delayed", "delayed", "delayed"], "a doubt that lasts keeps none of them back");
});

test("a queue too long to read is a doubt: the stopped runs go again at once", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	for (const id of ["j1", "j2", "j3"]) await b.add(id);
	b.fails.started = 1_000;
	b.fails.code = "queue-long";
	b.start();
	await b.still();
	await b.sweep();
	assert.deepEqual([await b.state("j1"), await b.state("j2"), await b.state("j3")], ["delayed", "delayed", "delayed"]);
});

test("a run that cannot go again is no try while another job waits, and is one where nothing else does", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	for (const id of ["j1", "j2", "j3"]) await b.add(id);
	await b.add("j4", { questionContinuation: { id: "q", generation: 1 } });
	b.start();
	await b.still();
	for (const minutes of [31, 61, 61, 61]) {
		b.at += minutes * MIN;
		await b.sweep();
	}
	assert.deepEqual(b.ran.slice(3).map(([, id]) => id), ["j1", "j2", "j3", "j1"]);
	// It comes up by itself when a try is due, before the pass has chosen one.
	b.at += 61 * MIN;
	const { id } = await b.fault();
	await b.store.patch(id, (fault) => ({ checkedAt: fault.nextTryAt }));
	await (await b.job("j4")).promote();
	await b.still();
	assert.deepEqual([b.ran.some(([, one]) => one === "j4"), await b.state("j4")], [false, "delayed"], "whichever other job a pass may start meanwhile");
	// One that a pass has just started cannot be taken out until it ended.
	for (const one of ["j1", "j2", "j3"]) while ((await b.job(one)) !== undefined) { await b.still(); await b.q.remove(b.id(one)); }
	b.broken = () => null;
	b.at += 61 * MIN; // a pass that did start another one put the next try an hour on
	await b.sweep();
	assert.deepEqual([b.ran.at(-1)[1], await b.state("j4")], ["j4", "completed"]);
});

test("a schedule keeps one run in line for a fault, its oldest, however long that lasts", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	const hourly = { cron: true, trigger: { id: "hourly" } };
	assert.equal(faultTaskOf({ id: "x", data: { kind: "github", repo: "o/r", flow: "fix", ...hourly } }), "cron:hourly");
	for (const id of ["j1", "j2", "j3"]) await b.add(id);
	for (let i = 4; i <= 9; i += 1) await b.add(`j${i}`, { ...hourly, target: undefined });
	await b.add("j10");
	b.start();
	await b.still();
	await b.sweep();
	assert.deepEqual([await b.state("j4"), await b.job("j5"), await b.job("j9"), await b.state("j10")], ["delayed", undefined, undefined, "delayed"]);
	assert.equal(await b.redis.exists(`defer:job:${b.id("j9")}`), 0);
	// Neither a run that a person started from it nor the schedule as it was edited since is one more of the same.
	await b.add("j11", { ...hourly, target: undefined, enqueueNonce: "n" });
	await b.add("j12", { ...hourly, target: undefined, task: "the new text" });
	await b.add("j13", { ...hourly, target: undefined, flow: "docs" });
	await b.still();
	await b.sweep();
	assert.deepEqual([await b.state("j4"), await b.state("j11"), await b.state("j12"), await b.state("j13")], ["delayed", "delayed", "delayed", "delayed"]);
	b.broken = () => null;
	b.at += 31 * MIN;
	await b.sweep();
	await b.sweep();
	assert.deepEqual(b.ran.slice(3).map(([, id]) => id), ["j1", "j2", "j3", "j4", "j10", "j11", "j12", "j13"]);
});

test("a test of main that waits is never thrown out for an earlier one: the look at main waits for the newest (#1581)", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	const main = (head) => ({ cron: true, trigger: { id: "works" }, target: undefined, mainCheck: { head } });
	// The first test is stopped before anybody knows of a fault, so the look at main asks for another once that is open.
	await b.add("main1", main("a".repeat(40)));
	for (const id of ["j2", "j3"]) await b.add(id);
	b.start();
	await b.still();
	await b.sweep();
	await b.add("main9", main("b".repeat(40)));
	await b.still();
	await b.sweep();
	assert.deepEqual([await b.state("main1"), await b.state("main9")], ["delayed", "delayed"]);
	b.broken = () => null;
	b.at += 31 * MIN;
	await b.sweep();
	await b.sweep();
	assert.deepEqual(b.ran.slice(3).map(([, id]) => id).sort(), ["j2", "j3", "main1", "main9"]);
});

test("a schedule whose run was stopped keeps that one, and none that never started beside it", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	const hourly = { cron: true, trigger: { id: "hourly" }, target: undefined };
	await b.add("j1", hourly);
	for (const id of ["j2", "j3"]) await b.add(id);
	for (const id of ["j4", "j5"]) await b.add(id, hourly);
	b.start();
	await b.still();
	await b.sweep();
	assert.deepEqual([await b.state("j1"), await b.job("j4"), await b.job("j5")], ["delayed", undefined, undefined]);
	// One that was stopped has a record and maybe a branch: it stays beside another, and before an older one that never started.
	const nightly = { ...hourly, trigger: { id: "nightly" } }, faultAgain = { id: "0123456789abcdef", began: true, at: 1 };
	await b.add("j6", nightly);
	await b.add("j7", { ...nightly, faultAgain });
	await b.add("j8", { ...nightly, faultAgain });
	await b.still();
	await b.sweep();
	assert.deepEqual([await b.job("j6"), await b.state("j7"), await b.state("j8")], [undefined, "delayed", "delayed"]);
});

test("a try is one paid run, however many attempts its job has", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.attempts = 2;
	b.broken = () => stopped("no", { reason: "container-infra-exit", exitCode: 1, turns: 2 });
	for (let i = 1; i <= 3; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	for (let i = 4; i <= 6; i += 1) await b.add(`j${i}`);
	await b.sweep();
	assert.equal(b.ran.length, 6, "two attempts each, before anybody knew");
	for (const id of ["j1", "j2", "j3", "j4"]) {
		b.at += 62 * MIN;
		await b.sweep();
		await b.sweep();
		assert.equal(b.ran.at(-1)[1], id);
	}
	assert.equal(b.ran.length, 10);
	assert.deepEqual((await b.fault()).tries.map((one) => one.said), ["fault", "fault", "fault", "fault"]);
	b.broken = () => null;
	b.at += 62 * MIN;
	await b.sweep();
	await b.sweep();
	for (let i = 1; i <= 6; i += 1) assert.equal(await b.state(`j${i}`), "completed", `j${i}`);
});

test("a look at a model takes no try: held before one is due and while another job has it, free when it is due", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped("no", { reason: "container-infra-exit", exitCode: 1, turns: 2 });
	for (let i = 1; i <= 3; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	const { id } = await b.fault();
	const job = { id: "x", queueName: b.q.name, data: { kind: "github", repo: "o/r", target: { type: "issue", number: 9 } } };
	const facts = b.holds.m1.facts(job, { ...job.data, provider: "openrouter" });
	const look = async () => (await b.holds.m1.holds(job, facts, { look: true }))?.fault.id ?? null;
	assert.equal(await look(), id);
	b.at += 31 * MIN;
	await b.store.patch(id, (fault) => ({ checkedAt: fault.nextTryAt }));
	assert.deepEqual([await look(), (await b.fault()).trying], [null, null]);
	await b.store.take(id, { run: "another", untilMs: 60 * MIN });
	assert.equal(await look(), id);
});

test("a fault that nothing waits for any more is over after a day", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => ({ outcome: "policy", reason: "mcp-server-unknown", budgetReserved: false, exitCode: null, turns: null, tokens: null });
	for (let i = 1; i <= 4; i += 1) await b.add(`j${i}`, { queuedBy: { digest: "old" } });
	b.start();
	await b.still();
	await b.sweep();
	assert.deepEqual((await b.fault()).shared, { automationHere: "m1|old" });
	b.at += 25 * 60 * MIN;
	await b.sweep();
	assert.equal((await b.fault()).closedAt, null, "its jobs wait");
	// The one that tried just now is in line again.
	await b.still();
	for (let i = 1; i <= 4; i += 1) await b.q.remove(b.id(`j${i}`));
	for (const hours of [7, 13]) { b.at += hours * 60 * MIN; await b.sweep(); }
	assert.equal((await b.fault()).closedAt, null);
	b.at += 25 * 60 * MIN;
	await b.sweep();
	assert.deepEqual((await b.fault()).closedBy, { why: "idle", by: null });
});

test("an item says what is true: over when a person lets it go, and waiting again, in the same comment, when it comes back", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	for (let i = 1; i <= 3; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	await b.sweep();
	const { id } = await b.fault();
	await b.store.letGo(id, "rob");
	await b.sweep();
	assert.deepEqual(b.again, ["j1", "j2", "j3"].map((one) => [one, `c-${one}`, "person"]));
	await b.sweep();
	const fault = await b.fault();
	assert.deepEqual([fault.id, fault.closedAt, fault.again, fault.runs.map((run) => run.says)], [id, null, 1, ["held", "held", "held"]]);
	assert.deepEqual(b.told.slice(3).map(([one, , , comment]) => [one, comment]), ["j1", "j2", "j3"].map((one) => [one, `c-${one}`]));
});

test("one folder started three times is one task, and a task of a folder that was started again runs once", { skip, timeout: 60_000 }, async (t) => {
	const local = (b, id, more = {}) => new Promise((resolve) => setTimeout(resolve, 3)).then(() => b.q.add("local", { kind: "local", folder: "/srv/docs", flow: "docs", ...more }, { jobId: b.id(id) }));
	const one = await using(t);
	one.broken = () => stopped();
	for (const id of ["j1", "j2", "j3"]) await local(one, id);
	one.start();
	await one.still();
	assert.equal(await one.fault(), null);
	const b = await using(t);
	b.broken = () => stopped();
	const scratch = "/srv/s";
	await b.add("j1");
	await b.add("j2");
	await local(b, "j3", { folderTask: { item: "local:web#4", n: 1, scratch } });
	await local(b, "j4", { folderTask: { item: "local:web#4", n: 2, scratch } });
	b.start();
	await b.still();
	await b.sweep();
	assert.deepEqual([await b.state("j3"), b.stayed.map(([id]) => id)], ["failed", ["j3"]]);
	b.broken = () => null;
	b.at += 31 * MIN;
	await b.sweep();
	await b.sweep();
	assert.deepEqual(b.ran.slice(3).map(([, id]) => id).sort(), ["j1", "j2", "j4"]);
});

test("how long each wait of the stopped attempt lasted does not go with the run that goes again", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => stopped();
	for (let i = 1; i <= 3; i += 1) await b.add(`j${i}`, { subscriptionUsageHeldMs: 21_600_000, subscriptionUsageLastMs: 1, podmanRestartHoldSinceMs: 1, podmanRestartHoldLastMs: 2, netnsKeeperLoopSeen: [1], title: "kept" });
	b.start();
	await b.still();
	await b.sweep();
	const { data } = await b.job("j1");
	assert.deepEqual([Object.keys(data).filter((key) => /Hold|Held|Usage|Loop/.test(key)), data.title, data.faultAgain.id], [[], "kept", (await b.fault()).id]);
});

test("a machine where it is switched off lets its own faults go, and leaves what the others hold to them", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t, ["m1", "m2"], { others: true });
	b.broken = () => stopped("no answer", { faultCause: "forge" });
	for (let i = 1; i <= 8; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	await b.sweep();
	const { shared } = await b.fault();
	assert.deepEqual(shared, { forge: "github" }, "both machines met it");
	const on = b.settings;
	b.settings = { ...on, runs: 0 };
	await b.sweep("m2");
	assert.equal((await b.fault()).closedAt, null);
	b.others = null;
	await b.sweep("m2");
	assert.equal((await b.fault()).closedAt, null, "nor where nobody can say which machines there are");
	b.settings = on;
	const mine = await b.job("j4");
	await b.store.patch((await b.fault()).id, () => ({ shared: { machine: "m2" } }));
	await b.sweep("m2");
	const held = await b.holds.m2.holds(mine, { ...b.holds.m2.facts(mine), machine: "m2" });
	assert.ok(held.until > held.fault.nextTryAt, "and then nothing is offered on");
});

test("two machines that put the same runs back in line at the same moment do it once, and tell each item once", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t, ["m1", "m2"], { others: false });
	b.broken = () => stopped("no answer", { faultCause: "forge" });
	for (let i = 1; i <= 6; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	await Promise.all([b.holds.m1.sweep(), b.holds.m2.sweep(), b.holds.m1.sweep(), b.holds.m2.sweep()]);
	await b.still();
	const fault = await b.fault();
	assert.deepEqual([Object.keys(fault.shared), fault.runs.some((run) => run.gone)], [["forge"], false], JSON.stringify(fault.shared));
	assert.deepEqual(b.told.map(([id]) => id).sort(), fault.runs.map((run) => short(run.run)).sort(), "once each");
	const before = b.ran.length;
	b.broken = () => null;
	b.at += 31 * MIN;
	await Promise.all([b.holds.m1.sweep(), b.holds.m2.sweep()]);
	await b.still();
	await Promise.all([b.holds.m1.sweep(), b.holds.m2.sweep()]);
	await b.still();
	assert.deepEqual(b.ran.slice(before).map(([, id]) => id).sort(), ["j1", "j2", "j3", "j4", "j5", "j6"], "and each goes on once");
	assert.deepEqual(b.again.map(([id]) => id).sort(), b.told.map(([id]) => id).sort());
});

test("refusals of one setup are one fault, and go back in line from the queue's completed jobs", { skip, timeout: 60_000 }, async (t) => {
	const b = await using(t);
	b.broken = () => ({ outcome: "policy", reason: "job-image-missing", budgetReserved: false, exitCode: null, turns: null, tokens: null });
	for (let i = 1; i <= 4; i += 1) await b.add(`j${i}`, i === 4 ? { image: "another" } : {});
	b.start();
	await b.still();
	await b.sweep();
	assert.deepEqual([(await b.fault()).shared, b.ran.length], [{ image: "m1|img" }, 4], "a job on another image is not held");
	assert.deepEqual([await b.state("j1"), await b.state("j3"), await b.state("j4")], ["delayed", "delayed", "completed"]);
});

test("Valkey away: nothing is held, no try is taken and every run ends as it did", { timeout: 20_000 }, async () => {
	const down = async () => { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); };
	const redis = { hget: down, hmget: down, eval: down }, settings = () => ({ runs: 3, firstMs: 1, everyMs: 1 });
	const hold = makeFaultHold({ store: makeFaultStore({ redis, settings }), settings, host: "m1", redis, queues: () => [], queueOf: () => null, recordOf: (end) => buildRecord(end) });
	const job = { id: "j1", timestamp: 1, attemptsMade: 0, opts: {}, queueName: "q", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } } };
	assert.equal(await hold.holds(job, hold.facts(job)), null);
	assert.equal(await hold.ended({ job, error: stopped(), startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), facts: hold.facts(job) }), null);
	await hold.sweep();
});

test("what a job uses, and which jobs count", () => {
	const forge = { kind: "github", repo: "o/r", target: { type: "issue", number: 4 }, queuedBy: { digest: "a" } };
	const of = (data) => faultTaskOf({ id: "x", data });
	assert.deepEqual([of(forge), of({ kind: "local", folder: "/x" }), of({ ...forge, council: {} }), of({ ...forge, purpose: "merge-review" }), of({ ...forge, roadmap: {} }), of({ kind: "outcome" })].map((task) => task !== null), [true, true, false, false, false, false]);
	const facts = (data, effective = null) => factsOf({ id: "x", data }, { host: "m1", image: "img", venue: "local", effective });
	const none = { secrets: undefined, bundle: undefined, provider: undefined, providerHere: undefined, payer: undefined };
	assert.deepEqual(facts(forge), { ...none, machine: "m1", venue: "m1|local", image: "m1|img", automation: "a", automationHere: "m1|a", forge: "github", forgeHere: "m1|github" });
	const ran = (agent) => facts(forge, { ...forge, provider: "google-ai-ultra", model: "gemini-4-neon", ...(agent === undefined ? {} : { agent }) });
	assert.deepEqual([ran("antigravity"), ran("pi"), ran()].map(({ provider, payer }) => [provider, payer]), [[undefined, "m1|antigravity"], ["google-ai-ultra", "m1|google-ai-ultra"], ["google-ai-ultra", "m1|google-ai-ultra"]], "another agent asks its maker itself, so pi's jobs on that provider are no part of its fault (issue #1843)");
	assert.equal(factsOf({ id: "x", data: forge }, { host: "m1", bundle: "vault" }).bundle, "m1|vault", "what its project gives it");
	const folder = (more) => of({ kind: "local", folder: "/x", flow: "docs", ...more });
	assert.deepEqual([folder({}) === folder({}), folder({}) === folder({ flow: "other" }), folder({ folderTask: { item: "local:web#4", n: 1, scratch: "/s" } })], [true, false, "local:web#4"]);
	const paid = (more) => facts(forge, { ...forge, provider: "openrouter", ...more });
	assert.equal(paid({}).payer, "m1|openrouter");
	assert.match(paid({ secrets: { OPENROUTER_API_KEY: "vault:x" } }).payer, /^secret\|[0-9a-f]{16}$/);
	assert.notEqual(paid({ secrets: { OPENROUTER_API_KEY: "vault:x" } }).payer, paid({ secrets: { OPENROUTER_API_KEY: "vault:y" } }).payer);
	// Issue #1605, #1606: a login pays before any key, two logins of one provider are two payers, and so is the credit that one's plan includes.
	const on = (logins, payers = {}) => paid({ logins, payers }).payer;
	assert.deepEqual([on({ openrouter: "team" }), on({ openrouter: "own" }), on({ openrouter: "team" }, { openrouter: "credit" }), on({ openrouter: null }), on({ anthropic: "team" })], ["m1|openrouter|team", "m1|openrouter|own", "m1|openrouter|credit:team", "m1|openrouter", "m1|openrouter"]);
	assert.equal(paid({ logins: { openrouter: "team" }, secrets: { OPENROUTER_API_KEY: "vault:x" } }).payer, "m1|openrouter|team");
	assert.deepEqual([{}, { recoveryOf: "x" }, { questionContinuation: {} }, { approvalRequestId: "x" }].map(goesAgain), [true, false, false, false]);
	assert.equal(findingOf([{ id: "egress.proxy", level: "warn", label: "l" }], "network"), null, "a warning is no finding");
});

test("a run that was given to another machine meanwhile goes again from the queue it is on now (#1715)", { skip, timeout: 60_000 }, async (t) => {
	const left = { name: "pi-jobs@was", getJob: async (id) => ({ id, data: {}, finishedOn: 5, getState: async () => "completed" }) };
	const b = await using(t, ["m1"], { queueOf: () => left });
	b.broken = () => stopped("Docker does not answer");
	for (let i = 1; i <= 4; i += 1) await b.add(`j${i}`);
	b.start();
	await b.still();
	b.broken = () => null;
	b.at += 31 * 60_000;
	for (let i = 0; i < 3; i += 1) await b.sweep();
	assert.deepEqual([...new Set(b.ran.slice(3).map(([, id]) => id))].sort(), ["j1", "j2", "j3", "j4"]);
});
