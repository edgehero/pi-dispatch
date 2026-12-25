import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { queueKey } from "../src/bullmq-internals.mjs";
import { makeEndLostPause } from "../src/question-pause-ends.mjs";
import { goesOf, makeQuestionPauseStore, pauseKey, pausedRunKey, restingIn, wokenKey } from "../src/question-pause-store.mjs";
import { questionContinuationJobId } from "../src/question-runtime.mjs";
import { freezingProxy } from "./helpers/freezing-proxy.mjs";
import { clientAt, pickup, skip, until, valkey, valkeyUrl } from "./helpers/pause-pickup.mjs";

/**
 * Issue #1567 (DES-QUESTION-PAUSE), every way a wake can fail between the taken answer and the first token spent with it, on a real Valkey:
 * each answer ends in a run that read it, or in a question that is open again, and in one of the two alone.
 */

/** Where the answer of `w` ended once everything had its time: `asker` read it, `queued` has it, or `open` again. Never two of them, never none. */
async function ending(w) {
	const seen = { asker: w.heard.length > 0, queued: false, open: false };
	for (let look = 0; look < 6; look++) {
		if ((await w.record()).state === "open") {
			seen.open = true;
			break;
		}
		const got = await w.queued();
		if (got.continuation) {
			assert.equal(got.continuation.commentBody, "go left");
			seen.queued = true;
			break;
		}
		if (got.woken) {
			assert.ok(seen.asker, "told that the asker read it, and it never did");
			break;
		}
		if (got.reopened) continue;
		assert.equal(got.busy, true, JSON.stringify(got));
		w.ahead += 6 * 60_000;
		await w.others.runtime.sweep();
	}
	const where = Object.keys(seen).filter((key) => seen[key]);
	assert.equal(where.length, 1, `ends in one place: ${JSON.stringify(seen)}, ${(await w.record()).state}`);
	return where[0];
}
const asleep = async (w) => {
	await w.waits();
	w.board.wanted({ memMiB: 1 });
	await until("it sleeps", async () => (await w.view())?.state === "asleep");
};

test("issue #1567: a new container that never comes, fails as it starts or ends before it read its answer leaves the answer to the queued run, and one that read it keeps it", { skip }, async () => {
	const ends = [
		[() => { throw new Error("no container"); }, "queued"],
		[() => ({ code: 125, aborted: false, exitAuth: "none" }), "queued"],
		[() => ({ code: 137, aborted: false, exitAuth: "none", turns: null }), "queued"],
		[({ reads }) => (reads(), { code: 137, aborted: false, exitAuth: "none", turns: null }), "asker"],
		[({ reads }) => (reads(), { code: 0, aborted: false, exitAuth: "verified", exitReason: null, turns: 2 }), "asker"],
	];
	for (const [second, where] of ends) {
		const w = await pickup();
		await asleep(w);
		let during;
		w.second = async (box) => {
			during = [await w.others.pauses.standing(w.id, 1), Object.keys(await w.queued())];
			return second(box);
		};
		await w.answer();
		await w.result.catch(() => {});
		assert.deepEqual(during, ["live", ["busy"]], "while it starts the queued run waits, and ends nothing");
		assert.equal(await ending(w), where, String(second));
	}
});

test("issue #1617: a sleeping job asks for its room back as old as it is, not since its container started", { skip }, async () => {
	const w = await pickup();
	await asleep(w);
	const asked = [];
	const { wake } = w.hostBudget;
	w.hostBudget.wake = (ask) => (asked.push(ask.dueAt), wake(ask));
	w.job.timestamp -= 3_600_000;
	w.second = async ({ reads }) => (reads(), { code: 0, aborted: false, exitAuth: "verified", exitReason: null, turns: 2 });
	await w.answer();
	await w.result;
	assert.ok(asked.length > 0);
	assert.deepEqual([...new Set(asked)], [w.job.timestamp]);
});

test("issue #1567: a thaw that is refused, that fails or that nobody can confirm ends the container before its answer goes back", { skip }, async () => {
	for (const thaw of ["credential", "answer-unwritten", "thaw-failed"]) {
		const w = await pickup();
		w.thaw = thaw;
		await w.waits();
		await w.answer();
		assert.equal((await w.result).outcome, "completed");
		assert.equal(w.did.at(-1), "kill", thaw);
		assert.equal(await ending(w), "queued", thaw);
	}
});

test("issue #1567: a container that ends after its thaw and before it read its answer did nothing with it; one that read it had it", { skip }, async () => {
	for (const [reads, where] of [[false, "queued"], [true, "asker"]]) {
		const w = await pickup();
		w.reads = reads;
		await w.waits();
		await w.answer();
		await until("it goes on", () => w.end !== undefined);
		assert.deepEqual(await w.queued(), reads ? { woken: true, record: await w.record() } : { busy: true });
		w.end({ code: 137, exitAuth: "none", turns: null });
		await w.result.catch(() => {});
		assert.equal(await ending(w), where);
		if (!reads) continue;
		// The sweep that finds the answer bound to a run that is over leaves it: a question open again would be asked of a person twice.
		const { continuation } = (await w.record()).answer;
		const key = queueKey("pi-jobs", continuation);
		try {
			await valkey.hset(key, "name", "github", "finishedOn", "1", "failedReason", "x", "attemptsMade", "1", "returnvalue", JSON.stringify({ outcome: "infra", budgetReserved: false }));
			w.ahead += 31 * 60_000;
			await w.others.runtime.sweep();
			assert.deepEqual([(await w.record()).state, w.comments], ["claimed", []]);
		} finally {
			await valkey.del(key);
		}
	}
});

test("issue #1567: a step of the wake whose write or whose answer is lost gives the answer to one of the two, never to both or to none", { skip }, async () => {
	const lost = (step, lands) => ({ over: ({ store }) => {
		const { wake } = store;
		let once = false;
		return { store: { wake: async (args) => {
			const what = args.undo ? "undo" : args.goes ? "goes" : "claim";
			if (what !== step || once) return wake(args);
			once = true;
			if (lands) await wake(args);
			return { error: "question-state-unavailable" };
		} } };
	} });
	for (const [step, lands] of [["claim", false], ["claim", true], ["goes", false], ["goes", true]]) {
		const w = await pickup(lost(step, lands));
		await w.waits();
		await w.answer();
		await w.result;
		assert.deepEqual(w.heard, [], "nothing ran");
		assert.equal(await ending(w), "queued", `${step}, ${lands}`);
	}
	for (const lands of [false, true]) {
		const w = await pickup(lost("undo", lands));
		w.thaw = "thaw-failed";
		await w.waits();
		await w.answer();
		await w.result;
		assert.equal(await ending(w), "queued", `undo, ${lands}: asked again until it stands`);
	}
	const said = await pickup({ over: ({ pauses }) => {
		const { woke } = pauses;
		let tries = 0;
		return { pauses: { woke: async (...args) => ((tries += 1) < 3 ? false : woke(...args)) } };
	} });
	await said.waits();
	await said.answer();
	await until("it goes on", () => said.end !== undefined);
	said.end();
	await said.result;
	assert.equal(await said.others.pauses.standing(said.id, 1), "woken", "its job does not end before that it read the answer stands");
	assert.equal(await ending(said), "asker");
});

test("issue #1567: a worker that dies on the way leaves the answer to the queued run before the sandbox was told to go on, and the question to a person after", { skip }, async () => {
	const end = (w) => makeEndLostPause({ store: w.others.pauses, questions: w.others.store, runtime: w.others.runtime, recordRun: (made) => void (w.recorded = made) });
	// `alone`: the queued run is gone too, so nobody but the sweep comes to look.
	for (const [died, found, where, alone = false] of [["claimed", true, "queued"], ["claimed", false, "queued"], ["claimed", false, "queued", true], ["goes", true, "open"], ["goes", false, "open"], ["goes", false, "open", true], ["read", true, "asker"]]) {
		// The dead worker's last step is the one that never answers, and its job is found over by another.
		let bury;
		const never = new Promise((resolve) => (bury = () => resolve({ error: "question-state-unavailable" })));
		const w = await pickup({ over: ({ store, pauses }) => {
			const { wake } = store;
			return { store: { wake: async (args) => {
				if (args.goes && died === "claimed") return never;
				const got = await wake(args);
				return args.goes && died === "goes" ? never : got;
			} }, pauses: { put: pauses.put } };
		} });
		await w.waits();
		await w.answer();
		await until(died, async () => (died === "claimed" ? (await w.record()).state === "claimed" : (await valkey.get(wokenKey(w.id, 1))) !== null && (died === "goes" || (await w.others.pauses.standing(w.id, 1)) === "woken")));
		if (died === "claimed") assert.equal((await w.queued()).busy, true, "while its word that it waits stands, nobody takes the answer from it");
		await w.over();
		await valkey.del(`run:question:pause:${w.id}`);
		if (found) assert.equal(await end(w)({ job: { ...w.job, attemptsMade: 1 }, queue: w.job.queueName }), died !== "read", died);
		if (found && died !== "read") assert.equal(w.recorded.result.outcome, "completed");
		if (alone) {
			const queued = w.enqueued.length;
			for (let look = 0; look < 2; look++) {
				w.ahead += 31 * 60_000;
				await w.others.runtime.sweep();
			}
			assert.deepEqual([(await w.record()).state, w.enqueued.length > queued], where === "open" ? ["open", false] : ["answered", true], `${died}, by the sweep`);
		} else assert.equal(await ending(w), where, `${died}, found: ${found}`);
		if (where === "open") {
			assert.equal(w.comments.length > 0, true, "and its item hears it");
			assert.equal(await valkey.get(wokenKey(w.id, 1)), null);
			assert.equal((await w.answer()).answered.record.state, "answered", "a new answer starts a run");
		}
		w.controller.abort("shutdown");
		bury();
		w.end?.();
		await w.result.catch(() => {});
	}
});

test("issue #1567: where the queued run is over by the time the answer comes back, whatever it ended as, the sweep opens the question again: a job id the queue has is not queued twice", { skip }, async () => {
	for (const result of [{ outcome: "completed", reason: "question-answered", budgetReserved: false }, { outcome: "policy", reason: "lock-wait", budgetReserved: false }]) {
		const w = await pickup();
		w.thaw = "thaw-failed";
		await w.waits();
		await w.answer();
		await w.result;
		const { continuation } = (await w.record()).answer;
		assert.equal(continuation, questionContinuationJobId(await w.record()), "bound to its queued run again");
		const key = queueKey("pi-jobs", continuation);
		try {
			await valkey.hset(key, "name", "github", "finishedOn", "1", "returnvalue", JSON.stringify(result));
			w.ahead += 31 * 60_000;
			await w.others.runtime.sweep();
			assert.equal((await w.record()).state, "open", result.reason);
			assert.equal(w.comments.length, 1, "and its item hears it");
		} finally {
			await valkey.del(key);
		}
	}
});

test("issue #1567: while Valkey says nothing, a stop, a cancel and the time limit each end the container within a moment, waiting or going on", { skip, timeout: 60_000 }, async () => {
	for (const [when, how] of [["waits", "stop"], ["waits", "cancel"], ["goes on", "stop"], ["goes on", "cancel"], ["goes on", "limit"]]) {
		const proxy = await freezingProxy(valkeyUrl());
		const redis = await clientAt(proxy.url);
		try {
			const w = await pickup({ redis, timeoutMs: how === "limit" ? 2_500 : 60_000 });
			await w.waits();
			w.reads = false;
			if (when === "goes on") {
				await w.answer();
				await until("it goes on", () => w.end !== undefined);
			}
			proxy.freeze();
			if (w.read) w.read();
			await new Promise((resolve) => setTimeout(resolve, 1_200));
			const from = Date.now();
			if (how !== "limit") w.controller.abort(how === "stop" ? "shutdown" : "operator-cancel");
			await until("it is ended", () => (when === "waits" ? w.did.at(-1) === "kill" : w.stops.length === 1));
			assert.ok(Date.now() - from < 4_000, `${when}, ${how}: ${Date.now() - from} ms`);
			w.end?.({ code: 137, aborted: true });
			proxy.thaw();
			await w.result.catch(() => {});
			assert.equal((await w.record()).state, when === "waits" ? "open" : "claimed");
		} finally {
			proxy.close();
			redis.disconnect();
		}
	}
});

test("issue #1567: while the fleet is paused an answer waits in line, and its page says for what; then it goes on", { skip }, async () => {
	const w = await pickup();
	w.fleet = true;
	await w.waits();
	await w.answer();
	await until("it stands in line", async () => (await w.view()).state === "turn");
	assert.equal((await w.view()).hold, "fleet");
	assert.equal((await w.record()).state, "answered");
	assert.deepEqual(w.did, ["start", "freeze"]);
	w.fleet = false;
	await until("it goes on", () => w.end !== undefined);
	w.end();
	await w.result;
	assert.equal(await ending(w), "asker");
});

/** A run whose word that it read its answer waits until `land()`: its link to Valkey is away meanwhile. */
async function lateWord() {
	let land;
	const link = new Promise((resolve) => (land = resolve));
	const w = await pickup({ over: ({ pauses }) => {
		const { woke } = pauses;
		return { pauses: { woke: async (...args) => {
			await link;
			return (w.landed = await woke(...args));
		} } };
	} });
	await w.waits();
	await w.answer();
	await until("it goes on", () => w.end !== undefined);
	assert.equal(await w.others.pauses.standing(w.id, 1), "live");
	return Object.assign(w, { land });
}

test("issue #1567: a run that says it read its answer after its question went back to a person writes nothing, so the next answer starts a run", { skip }, async () => {
	for (const lands of ["before", "after"]) {
		const w = await lateWord();
		// Its worker lost Valkey, so its job counted as lost and another worker ended it.
		await w.over();
		assert.equal((await w.queued()).reopened, true);
		assert.equal((await w.record()).state, "open");
		const land = async () => {
			w.land();
			await until("it landed", () => w.landed !== undefined);
			assert.equal(w.landed, "gone", lands);
		};
		if (lands === "before") await land();
		// Its last word that it waits lasts a minute, and holds the next answer no longer than that.
		await valkey.del(pauseKey(w.id));
		assert.equal((await w.answer()).answered.record.state, "answered");
		if (lands === "after") await land();
		assert.equal(await valkey.get(wokenKey(w.id, 1)), null);
		assert.equal((await w.queued()).continuation?.commentBody, "go left", lands);
		w.end();
		await w.result;
		assert.notEqual((await w.view())?.state, "woken", "and its page does not say that it went on with it");
	}
});

test("issue #1567: who finds a run lost just as it says that it read its answer leaves it the answer; from the step that takes it back a late word finds none of its own", { skip }, async () => {
	const w = await lateWord();
	const seen = await w.record();
	w.land();
	await until("it landed", () => w.landed !== undefined);
	assert.deepEqual([w.landed, await w.others.runtime.reopenLost(seen)], [true, { woken: true }]);
	await w.over();
	w.ahead += 31 * 60_000;
	await w.others.runtime.sweep();
	assert.deepEqual([(await w.record()).state, await w.others.pauses.standing(w.id, 1), w.comments], ["claimed", "woken", []]);
	w.end();
	await w.result;
	assert.equal(await ending(w), "asker");

	const lost = await lateWord();
	await lost.over();
	const record = await lost.record();
	const taken = { id: lost.id, generation: 1, runId: record.askedRunId, undo: record.answer.startedAt, continuation: questionContinuationJobId(record), keep: true };
	assert.equal((await lost.others.store.wake(taken)).ok, true);
	assert.equal(await lost.others.pauses.standing(lost.id, 1), "lost", "nobody has it between the two steps, and whoever looks takes the second");
	lost.land();
	await until("it landed", () => lost.landed !== undefined);
	assert.equal(lost.landed, "gone");
	assert.deepEqual([(await lost.queued()).reopened, (await lost.record()).state, await valkey.get(wokenKey(lost.id, 1))], [true, "open", null]);
	lost.end();
	await lost.result;
});

test("issue #1567: a late write replaces its own run's word and no other's: the page, a mark of a later attempt, and a press meant for an earlier wait", { skip }, async () => {
	const store = makeQuestionPauseStore({ redis: valkey });
	const id = randomBytes(32).toString("hex");
	const queue = `q-${id.slice(0, 12)}`;
	const at = async () => (({ generation, state, runId }) => `${generation} ${state} ${runId}`)(await store.read(id));
	const put = (generation, state, runId) => store.put(id, { generation, state, runId });
	try {
		for (const [generation, state, runId, wrote, stands] of [
			[1, "paused", "a", true, "1 paused a"], [1, "waking", "a", true, "1 waking a"], [1, "paused", "b", false, "1 waking a"],
			[1, "woken", "a", true, "1 woken a"], [1, "closed", "a", false, "1 woken a"], [2, "paused", "b", true, "2 paused b"],
			[1, "closed", "a", false, "2 paused b"], [2, "closed", "b", true, "2 closed b"], [1, "waking", "b", false, "2 closed b"], [1, "closed", "a", false, "2 closed b"],
			// A question that is asked anew once its record is gone counts from one again.
			[1, "paused", "c", true, "1 paused c"], [2, "paused", "c", true, "2 paused c"],
		]) assert.deepEqual([await put(generation, state, runId), await at()], [wrote, stands], `${generation} ${state} ${runId}`);
		assert.equal((await store.ofRun("a")), null, "and a run whose word it was no more is not said to wait on it");

		assert.equal(await store.command(id, 1, "free"), true);
		assert.equal(await store.takeCommand(id, 2), null);
		assert.equal(await store.takeCommand(id, 1), "free");
		assert.equal(await store.takeCommand(id, 1), null, "taken once");
		await store.command(id, 2, "keep");
		assert.equal(await store.takeCommand(id, 2), "keep");

		await store.mark(queue, "job", { startedAt: "second" });
		await store.unmark(queue, "job", "first");
		assert.deepEqual(await store.marked(queue, "job"), { startedAt: "second" });
		await store.unmark(queue, "job", "second");
		assert.equal(await store.marked(queue, "job"), null);
		await store.mark(queue, "job", { startedAt: null });
		await store.unmark(queue, "job", null);
		assert.equal(await store.marked(queue, "job"), null);

		await valkey.set(wokenKey(id, 1), goesOf(queueKey(queue, "other")), "PX", 60_000);
		assert.equal(await store.woke(id, 1, queue, "job"), "gone", "another job goes on with it");
		assert.equal(await store.woke(id, 1, queue, "other"), true);
		assert.equal(await store.woke(id, 1, queue, "other"), true, "asked again where the reply was lost");
	} finally {
		await valkey.del(pauseKey(id), wokenKey(id, 1), pausedRunKey(queue, "job"), `run:question:pause:ask:${id}`, ...["a", "b", "c"].map((run) => `run:question:pause:of:${run}`));
	}
});

test("issue #1567: a backup's drain and the canary read which active jobs only wait, off the real queue", { skip }, async () => {
	const { makeQueue } = await import("../src/queue.mjs");
	const { parseConnection } = await import("../src/connection.mjs");
	const { defaultLive } = await import("../src/backup.mjs");
	const name = `p4-${randomBytes(4).toString("hex")}`;
	const queue = makeQueue(parseConnection(valkeyUrl()), { name: `pi-jobs@${name}` });
	const id = randomBytes(32).toString("hex");
	const store = makeQuestionPauseStore({ redis: valkey });
	try {
		await queue.waitUntilReady();
		for (const job of ["waits", "works"]) {
			await valkey.hset(queue.toKey(job), "name", "local", "data", JSON.stringify({ kind: "local", flow: job }), "opts", "{}", "timestamp", "1");
			await valkey.lpush(queue.toKey("active"), job);
		}
		await store.mark(queue.name, "waits", { question: { id } });
		await store.put(id, { generation: 1, state: "paused", runId: "waits" });
		assert.deepEqual([...await restingIn(queue, queue.name)], ["waits"]);
		const rows = async () => (await defaultLive({ env: { VALKEY_URL: valkeyUrl(), PI_WORKER_NAME: name }, cwd: "/nowhere" }).runningJobs()).map((job) => [job.id, job.waits === true]).sort();
		assert.deepEqual(await rows(), [["waits", true], ["works", false]]);
		await store.put(id, { generation: 1, state: "waking", runId: "waits" });
		assert.deepEqual(await rows(), [["waits", false], ["works", false]], "it goes on, so it is waited for");
	} finally {
		await valkey.del(pauseKey(id), pausedRunKey(queue.name, "waits"), "run:question:pause:of:waits");
		await queue.obliterate({ force: true }).catch(() => {});
		await queue.close();
	}
});

test("issue #1622: a run that takes messages says it waits for an answer while its sandbox sleeps too, when no relay says it", { skip }, async () => {
	const w = await pickup({ job: { steer: true } });
	const said = () => w.sent.filter(([name, key]) => name === "zadd" && key.startsWith("run:steer:asks:")).map((c) => c.at(-1));
	await asleep(w);
	await until("it is said", () => said().length > 0);
	assert.deepEqual([...new Set(said())], [w.job.id]);
	await w.answer();
	await w.result;
	// One that takes no messages itself says it too: another run on its item may, and would get the answer.
	const quiet = await pickup();
	const told = () => quiet.sent.filter(([name, key]) => String(key).startsWith("run:steer:asks:") && ["zadd", "zrem"].includes(name)).map(([name]) => name);
	await asleep(quiet);
	await until("it is said", () => told().includes("zadd"));
	await quiet.answer();
	await quiet.result;
	assert.equal(told().at(-1), "zrem", "and takes it back when it goes on, so that a comment is a message again");
});
