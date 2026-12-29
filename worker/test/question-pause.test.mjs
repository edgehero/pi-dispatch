import assert from "node:assert/strict";
import { test } from "node:test";
import { makePauseBoard, runWithPauses } from "../src/question-pause.mjs";
import { goesOf, makeQuestionPauseStore, PAUSE_ASKS_MAX, PAUSE_KEEP_MS, PAUSE_LIVE_STATES, PAUSE_TOTAL_MAX_MS, PAUSE_WHYS, pauseKey, pauseOfRunKey, pauseViewOf, SHARED_LOCK_WAIT_MS, wokenKey } from "../src/question-pause-store.mjs";

/**
 * Issue #1567 (DES-QUESTION-PAUSE): one job's waits, on an injected clock, with every step it asks of the container, the money, the
 * holds and the question written down in the order it asked. The world below stands in for run-container.mjs `boxOf`, the
 * processor's `ask` and the index's `holds`.
 */
const HOUR = 3_600_000;
const ID = "a".repeat(64);
const WAIT = "1".repeat(32);
const FACTS = { code: 0, turns: 3, tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, total: 15, cost: 0.1 }, usage: null, askDigest: "d" };

function fakeRedis() {
	const kept = new Map();
	return {
		kept,
		set: async (key, value) => (kept.set(key, value), "OK"),
		get: async (key) => kept.get(key) ?? null,
		mget: async (...keys) => keys.map((key) => kept.get(key) ?? null),
		del: async (...keys) => keys.filter((key) => kept.delete(key)).length,
		exists: async (key) => (kept.has(key) ? 1 : 0),
		hget: async (key, field) => kept.get(key)?.[field] ?? null,
		// The store's own steps, with nobody else beside them: whom a write may replace is held on a real Valkey (question-pause-wakes.test.mjs).
		async eval(script, count, ...rest) {
			const [keys, args] = [rest.slice(0, count), rest.slice(count)];
			const step = /^-- pause:(\w+)/.exec(script)[1];
			const word = kept.get(keys[0]);
			if (step === "put") return kept.set(keys[0], args[0]).set(keys[1], args[6]), 1;
			if (step === "unmark") return Number(kept.delete(keys[0]));
			if (word !== args[0] && word !== args[1]) return step === "take" ? null : 0;
			if (step === "take") return kept.delete(keys[0]), word;
			return kept.set(keys[0], args[1]).delete(keys[1]), 1;
		},
	};
}

/** `plan(world)` runs at each poll, before the job looks: it answers, frees, aborts or moves what is busy. */
function world({ hours = 1, plan = () => {}, over = {}, shared = null, containers = 1 } = {}) {
	const did = [];
	const w = { at: 1_000_000, did, record: { id: ID, generation: 1, state: "open" }, busy: null, budget: { ok: true }, may: { ok: true }, claims: true, reads: true, gone: true, thaw: null, freeze: true, shared, signal: new AbortController(), looks: 0 };
	const step = (name, value) => (did.push(name), value);
	const redis = fakeRedis();
	const store = makeQuestionPauseStore({ redis, now: () => w.at });
	const board = makePauseBoard();
	w.answer = (text = "go left") => (w.record = { ...w.record, state: "answered", answer: { text } });
	w.view = () => pauseViewOf(redis.kept.get(pauseKey(ID)) ?? "null");
	w.ask = (what, generation = w.record.generation) => redis.kept.set(`run:question:pause:ask:${ID}`, `${what}:${generation}`);
	let started = 0;
	const start = ({ pausing, waking, used }) => {
		started += 1;
		w.read = (wait = WAIT) => pausing.onAnswered(wait);
		step(waking === null ? "start" : `wake:${waking.text}:${waking.waitedMs}`);
		if (used !== null) step(`used:${used.turns}`);
		if (w.starting) return w.starting(started);
		return new Promise((resolve) => {
			const box = {
				freeze: async () => step("freeze", w.freeze),
				thaw: async ({ text, last }) => {
					if ((w.thaw === null || w.thaw === "thaw-failed") && !(await last())) return "failed";
					await w.slow?.();
					step(`thaw:${text}`);
					if (w.thaw === null) {
						if (w.reads) w.read(w.wait);
						w.afterThaw(resolve, pausing, box);
					}
					return w.thaw;
				},
				kill: async ({ asleep = false } = {}) => {
					step(asleep ? "sleep" : "kill");
					w.dying?.();
					resolve({ ...FACTS, asleep });
				},
			};
			w.box = box;
			w.end = resolve;
			if (started < containers + 1 && waking === null) return pausing.onWaiting({ wait: WAIT, facts: FACTS }, box);
			if (waking !== null && w.reads) w.read(waking.wait);
			resolve({ ...FACTS, turns: 2, tokens: { ...FACTS.tokens, total: 9 }, exitReason: "done" });
		});
	};
	w.afterThaw = (resolve) => resolve({ ...FACTS, turns: 5, exitReason: "done" });
	const ask = {
		begin: async (facts, { used }) => step(`begin${used === null ? "" : `:${used.turns}`}`, w.begin ?? { ok: true, record: w.record, closing: {} }),
		read: async () => {
			w.looks += 1;
			await plan(w);
			return w.unreadable ? null : w.record;
		},
		asksBack: (record) => record.answer?.text === "?",
		may: async () => step("may", w.may),
		reserve: async () => step("reserve", w.budget),
		unreserve: async ({ ran = false } = {}) => step(ran ? "unreserve:spent" : "unreserve"),
		claim: async () => step("claim", w.claims ? { goes: async (job) => ((w.goes ?? true) === true && redis.kept.set(wokenKey(ID, w.record.generation), goesOf(job)), step("goes", w.goes ?? true)), undo: async () => (redis.kept.delete(wokenKey(ID, w.record.generation)), step("undo", true)) } : null),
		tell: async (record, { waitedMs }) => ({ text: record.answer.text, settled: null, moved: 4, waitedMs }),
	};
	const holds = {
		frozen: () => step("clocks:hold"),
		running: () => step("clocks:release"),
		giveBack: async () => step("give-back"),
		take: async () => step("take", w.busy === null ? { ok: true } : { busy: w.busy }),
		asleep: () => step("memory:back"),
		sharing: () => w.shared !== null,
		gone: () => w.gone,
		sharedKept: () => (w.shared === null ? null : { name: w.shared, waiting: 2 }),
		leave: async () => step("leave"),
	};
	w.waits = [];
	w.run = () => runWithPauses({ waited: (ms) => w.waits.push(ms), start, ask, holds, store, board, hours, memMiB: 1024, jobId: "job", queue: "q", runId: "run-1", host: "h", signal: w.signal.signal, now: () => w.at, sleep: async (ms) => void (w.at += ms), ...over });
	return Object.assign(w, { redis, store, board });
}
const count = (w, name) => w.did.filter((step) => step === name).length;

test("issue #1567: a run that never asks is started once and answers as its container did", async () => {
	const w = world({ containers: 0 });
	const result = await w.run();
	assert.deepEqual(w.did, ["start"]);
	assert.equal(result.exitReason, "done");
	assert.equal(result.pauseClosed, undefined);
});

test("issue #1567: an answer is met in order, and nothing runs before all of it is back: the automation, the holds, the money, the claim, the answer and the clocks", async () => {
	const w = world({ plan: (at) => at.looks === 5 && at.answer() });
	const from = w.at;
	const result = await w.run();
	assert.deepEqual([w.waits.length, w.waits[0] > 0, w.waits[0] <= w.at - from], [1, true, true], "what it waited is told once, for the time it worked");
	assert.deepEqual(w.did, ["start", "clocks:hold", "freeze", "begin", "give-back", "may", "take", "reserve", "claim", "goes", "clocks:release", "thaw:go left"], "and its clocks run from the moment it is told to go on");
	assert.deepEqual([result.turns, result.pauseClosed], [5, undefined], "the run that went on is the job's result, with its container's own counts");
	assert.deepEqual([w.view().state, w.view().moved, w.board.size], ["woken", 4, 0]);
	assert.equal(await w.store.standing(ID, 1), "woken", "the run queued for the answer finds that it was taken");
	assert.equal(await w.store.marked("q", "job"), null, "and a crash from here is a run's own");
});

test("issue #1567: while it waits the page and the queued run read it as live, with when it ends", async () => {
	let seen;
	let standing;
	const w = world({ hours: 2, plan: async (at) => {
		if (at.looks !== 3) return;
		seen = at.view();
		standing = await at.store.standing(ID, 1);
		assert.equal(await at.store.standing(ID, 2), null, "another ask is not this one");
		assert.ok(await at.store.marked("q", "job"), "a worker that dies now leaves what to record");
		at.answer();
	} });
	await w.run();
	assert.deepEqual([seen.state, seen.live, seen.until - seen.since, seen.keep, seen.runId, seen.host], ["paused", true, 2 * HOUR, true, "run-1", "h"]);
	assert.equal(standing, "live");
});

for (const [why, set, unexpected] of [
	["the automation was changed", (w) => (w.may = { why: "changed" }), ["take", "reserve", "claim"]],
	["its budget is spent", (w) => (w.budget = { why: "budget" }), ["claim"]],
	["the queued run has it already", (w) => (w.claims = false), ["thaw:go left"]],
]) test(`issue #1567: an answer it may not go on with, since ${why}, closes the sandbox and leaves the answer to the queued run`, async () => {
	const w = world({ plan: (at) => at.looks === 2 && at.answer() });
	set(w);
	const result = await w.run();
	for (const step of unexpected) assert.equal(count(w, step), 0, step);
	assert.equal(result.pauseClosed, true);
	assert.equal(count(w, "kill"), 1);
	assert.equal(w.view().state, "closed");
	assert.equal(await w.store.standing(ID, 1), null, "the queued run may start");
	const took = w.did.lastIndexOf("take");
	if (took !== -1) assert.ok(w.did.lastIndexOf("give-back") > took, "what it had taken again went back");
	if (w.did.includes("claim")) assert.ok(w.did.includes("unreserve"), "and so did the money");
});

test("issue #1567: an answer whose slot, budget or automation is not to be had now waits its turn, asking every five seconds, and then goes on", async () => {
	for (const block of [(w) => (w.busy = "slot"), (w) => (w.budget = { wait: true }), (w) => (w.may = { wait: true })]) {
		const w = world({ plan: (at) => {
			if (at.looks === 1) at.answer();
			if (at.looks === 14) {
				assert.equal(at.view().state, "turn");
				Object.assign(at, { busy: null, budget: { ok: true }, may: { ok: true } });
			}
		} });
		block(w);
		await w.run();
		assert.equal(count(w, "may"), 4, "at 0, 5, 10 and 15 seconds");
		assert.equal(count(w, "thaw:go left"), 1);
		if (count(w, "reserve") > count(w, "claim")) assert.equal(count(w, "give-back"), 1 + 3, "a slot is not held while the money is waited for");
	}
});

test("issue #1567: a thaw that fails gives the answer, the slots and the money back, once the container is gone", async () => {
	for (const thaw of ["credential", "answer-unwritten", "thaw-failed"]) {
		const w = world({ plan: (at) => at.looks === 1 && at.answer() });
		w.thaw = thaw;
		const result = await w.run();
		assert.deepEqual(w.did.slice(-5), ["kill", "undo", "unreserve", "give-back", "leave"], "and first the container ends");
		assert.equal(result.pauseClosed, true);
		assert.equal(w.view().why, thaw === "thaw-failed" ? "failed" : thaw);
		assert.equal(await w.store.standing(ID, 1), null, "so the queued run may have the answer");
	}
});

test("issue #1567: nothing runs where the answer went back to the queued run meanwhile, or where nobody could write that it is used", async () => {
	for (const sleeps of [false, true]) {
		for (const fault of [(w) => (w.goes = false)]) {
			const w = world({ plan: (at) => {
				if (at.looks === 2 && sleeps) at.board.wanted({ memMiB: 1 });
				if (at.looks !== 5) return;
				fault(at);
				at.answer();
			} });
			assert.equal((await w.run()).pauseClosed, true);
			assert.deepEqual([w.did.some((step) => /^(thaw|wake):/.test(step)), count(w, "undo"), count(w, "unreserve")], [false, 1, 1], "the answer and the money go back");
			assert.equal(await w.store.standing(ID, 1), null, "and the queued run may have it");
		}
	}
});

test("issue #1567: once it is told to go on nothing of the wait ends it any more: its time, a press, the memory somebody needs or a stop, which is the run's own from there", async () => {
	for (const late of [(w) => (w.at += 2 * HOUR), (w) => w.board.closeAll("disk"), (w) => w.signal.abort("shutdown")]) {
		const w = world({ plan: (at) => at.looks === 1 && at.answer() });
		let thawing;
		w.slow = () => new Promise((resolve) => (thawing = resolve));
		const run = w.run();
		while (thawing === undefined) await new Promise(setImmediate);
		late(w);
		await new Promise((resolve) => setTimeout(resolve, 30));
		thawing();
		const result = await run;
		assert.deepEqual([w.did.includes("kill"), w.did.includes("undo"), result.pauseClosed], [false, false, undefined], String(late));
		assert.equal(await w.store.standing(ID, 1), "woken");
	}
	// Nobody could confirm its thaw, and its word that it read the answer came as it was being ended: no other run may have that answer.
	const w = world({ plan: (at) => at.looks === 1 && at.answer() });
	w.thaw = "thaw-failed";
	const { run } = w;
	w.dying = () => w.read();
	const result = await run();
	assert.deepEqual([w.did.includes("undo"), w.did.includes("unreserve:spent"), result.pauseClosed], [false, true, true]);
});

test("issue #1567: a container nobody can say is gone keeps its answer, its locks and its memory: an answer it may have read is another run's by no guess", async () => {
	const w = world({ plan: (at) => at.looks === 1 && at.answer() });
	Object.assign(w, { thaw: "thaw-failed", gone: false });
	assert.equal((await w.run()).pauseClosed, true);
	assert.deepEqual(w.did.slice(w.did.indexOf("kill")), ["kill", "unreserve:spent", "leave"]);
	const slept = world({ plan: (at) => at.looks === 1 && at.board.wanted({ memMiB: 1 }) });
	slept.gone = false;
	await slept.run();
	assert.equal(slept.view().why, "failed");
	assert.equal(slept.did.includes("memory:back"), false, "nothing starts in memory it may still hold");
});

test("issue #1567: something shared is held for fifteen minutes over all the waits of a run, however often a question goes back to pi", async () => {
	const w = world({ hours: 24, shared: "stack", plan: (at) => at.at - (at.from ??= at.at) >= 6 * 60_000 && at.record.state === "open" && at.answer("?") });
	w.afterThaw = (_resolve, pausing, box) => {
		w.from = undefined;
		w.record = { ...w.record, generation: w.record.generation + 1, state: "open" };
		pausing.onWaiting({ wait: (w.wait = String(w.record.generation).repeat(32).slice(0, 32)), facts: FACTS }, box);
	};
	const from = w.at;
	await w.run();
	assert.equal(count(w, "thaw:?"), 2);
	assert.equal(w.view().why, "lock");
	assert.ok(w.at - from >= SHARED_LOCK_WAIT_MS && w.at - from <= SHARED_LOCK_WAIT_MS + 5_000, String((w.at - from) / 60_000));
});

/** A run whose clock runs `faster` than its looks, and that asks once more each time it went on. */
function longRun({ hours, plan, faster = 60, over = {} }) {
	const w = world({ hours, plan, over: { sleep: async (ms) => void (w.at += ms * faster), ...over } });
	w.from = w.at;
	w.hour = () => (w.at - w.from) / HOUR;
	w.afterThaw = (_resolve, pausing, box) => {
		w.record = { ...w.record, generation: w.record.generation + 1, state: "open" };
		pausing.onWaiting({ wait: (w.wait = String(w.record.generation).repeat(32).slice(0, 32)), facts: FACTS }, box);
	};
	return w;
}
const closedAt = (w, hour) => {
	assert.equal(w.view().why, "time");
	assert.ok(w.hour() >= hour && w.hour() <= hour + 0.1, `closed after ${w.hour()} hours, not ${hour}`);
};

test("issue #1567: with the time over the sandbox is closed on its question, and Keep a day longer adds a day, up to 48 hours after the run first waited", async () => {
	assert.equal(PAUSE_TOTAL_MAX_MS, 48 * HOUR);
	const plain = world({ hours: 1 });
	const from = plain.at;
	assert.equal((await plain.run()).pauseClosed, true);
	assert.deepEqual([plain.at - from, plain.view().why], [HOUR, "time"]);

	// 24 hours of its own and a day more, and a second press then does nothing.
	const seen = [];
	const full = longRun({ hours: 24, plan: (at) => {
		if (at.looks === 2 || at.looks === 6) at.ask("keep");
		if ([1, 4, 8].includes(at.looks)) seen.push([at.view()?.keep ?? null, at.view() === null ? null : (at.view().until - at.from) / HOUR]);
	} });
	await full.run();
	assert.deepEqual(seen, [[null, null], [false, 48], [false, 48]], "its button is gone once there is nothing to add");
	assert.equal(full.view().most, null, "over, so nothing is left of it");
	closedAt(full, 48);

	// One hour of its own: a day more, and the second press adds what is left of the 48.
	const twice = longRun({ hours: 1, plan: (at) => {
		if (at.looks === 2 || at.looks === 6) at.ask("keep");
		if (at.looks === 5) seen.push([at.view().keep, (at.view().until - at.from) / HOUR, (at.view().most - at.from) / HOUR]);
	} });
	await twice.run();
	assert.deepEqual(seen.at(-1), [true, 25, 48]);
	closedAt(twice, 48);
});

test("issue #1567: the 48 hours are counted from the first moment the run waited: a question back begins none anew, and neither do the hours it worked between", async () => {
	const w = longRun({ hours: 24, plan: (at) => {
		if (at.looks === 2) at.ask("keep");
		if (at.hour() >= 47 && at.record.generation === 1 && at.record.state === "open") at.answer("?");
		if (at.record.generation === 2) (at.second ??= [])[at.second.length] = at.view();
	} });
	await w.run();
	assert.equal(count(w, "thaw:?"), 1);
	const second = w.second.filter((view) => view?.generation === 2);
	assert.deepEqual([...new Set(second.map((view) => view.keep))], [false], "nothing is left to add for the question that came back");
	assert.ok((second[0].until - w.from) / HOUR <= 48);
	closedAt(w, 48);

	// It worked for two days on the first answer: the next question is written down, and waits for nobody.
	const long = longRun({ hours: 24, plan: (at) => at.record.generation === 1 && at.answer("?") });
	const again = long.afterThaw;
	long.afterThaw = (...args) => {
		long.at += 48 * HOUR;
		again(...args);
	};
	await long.run();
	assert.deepEqual([long.view().generation, long.view().why, count(long, "freeze")], [2, "time", 2]);
	assert.ok(long.hour() < 48.1);
});

test("issue #1567: a sandbox that sleeps is closed at the 48 hours as well, and one whose answer stands in line then goes on no more", async () => {
	const slept = longRun({ hours: 24, plan: (at) => {
		if (at.looks === 2) at.ask("keep");
		if (at.hour() >= 40) at.board.wanted({ memMiB: 512 });
	} });
	await slept.run();
	assert.deepEqual([count(slept, "sleep"), count(slept, "leave"), slept.board.size], [1, 1, 0]);
	closedAt(slept, 48);
	const inLine = longRun({ hours: 24, plan: (at) => {
		if (at.looks === 2) at.ask("keep");
		if (at.looks === 4) at.answer();
	} });
	inLine.busy = "lock";
	await inLine.run();
	assert.deepEqual([count(inLine, "thaw:go left"), count(inLine, "kill")], [0, 1]);
	closedAt(inLine, 48);
});

test("issue #1567: something shared is held for fifteen minutes and no longer, whatever is pressed, and its page says who waits", async () => {
	let seen;
	const w = world({ hours: 24, shared: "staging-stack", plan: (at) => {
		at.ask("keep");
		if (at.looks === 3) seen = at.view();
	} });
	const from = w.at;
	await w.run();
	assert.deepEqual([w.at - from, w.view().why], [SHARED_LOCK_WAIT_MS, "lock"]);
	assert.deepEqual([seen.state, seen.lock, seen.keep, seen.until - seen.since], ["lock", { name: "staging-stack", waiting: 2 }, false, SHARED_LOCK_WAIT_MS]);
});

test("issue #1567: Free it now, a stop of the worker, a full disk and a question that ended meanwhile each close it within a look", async () => {
	for (const [why, act] of [["freed", (w) => w.ask("free")], ["stopped", (w) => w.signal.abort("shutdown")], ["disk", (w) => w.board.closeAll("disk")], ["ended", (w) => (w.record = { ...w.record, state: "withdrawn" })], ["failed", (w) => w.end({ ...FACTS })]]) {
		const w = world({ plan: (at) => at.looks === 3 && act(at) });
		const from = w.at;
		assert.equal((await w.run()).pauseClosed, true, why);
		assert.equal(w.view().why, why);
		assert.ok(w.at - from <= 5_000, why);
		assert.deepEqual([count(w, "kill"), count(w, "claim"), w.board.size], [1, 0, 0]);
	}
	const gone = world({ plan: (at) => (at.record = undefined) });
	gone.begin = { ok: true, record: gone.record, closing: {} };
	await gone.run();
	assert.equal(gone.view().why, "ended");
});

test("issue #1567: a store that cannot be read ends nothing: it waits, and takes the answer once it reads again", async () => {
	const w = world({ plan: (at) => {
		if (at.looks === 1) at.unreadable = true;
		if (at.looks === 8) at.unreadable = false;
		if (at.looks === 4) at.answer();
	} });
	await w.run();
	assert.equal(w.view().state, "woken");
});

test("issue #1567: a sandbox that could not be frozen, and any fault on the way, is ended on its question and never left standing", async () => {
	const w = world();
	w.freeze = false;
	assert.equal((await w.run()).pauseClosed, true);
	assert.deepEqual(w.did, ["start", "clocks:hold", "freeze", "kill", "leave"]);
	const said = [];
	const broken = world({ plan: () => { throw Object.assign(new Error("x"), { code: "EBROKEN" }); }, over: { log: (event, fields) => said.push([event, fields.code]) } });
	assert.equal((await broken.run()).pauseClosed, true);
	assert.equal(count(broken, "kill"), 1);
	assert.ok(said.some(([event, code]) => event === "question_pause_failed" && code === "EBROKEN"));
});

test("issue #1567: memory somebody needs puts it to sleep, and its answer goes on in a new container with what is left of its limits; both containers count", async () => {
	const w = world({ plan: (at) => {
		if (at.looks === 2) at.board.wanted({ memMiB: 512 });
		if (at.looks === 6) {
			assert.equal(at.view().state, "asleep");
			at.answer();
		}
	} });
	const result = await w.run();
	assert.deepEqual(w.did.slice(4), ["give-back", "sleep", "memory:back", "may", "take", "reserve", "claim", "goes", "clocks:release", `wake:go left:5000`, "used:3"]);
	assert.deepEqual([result.turns, result.tokens.total, result.pauseClosed], [5, 24, undefined]);
});

test("issue #1422: a full disk closes one that sleeps too, and its answer starts nothing here; it is asked for no memory a second time", async () => {
	const w = world({ plan: (at) => {
		if (at.looks === 2) at.board.wanted({ memMiB: 512 });
		if (at.looks !== 6) return;
		assert.deepEqual([at.view().state, at.board.size], ["asleep", 1]);
		at.board.wanted({ memMiB: 512 });
		at.answer();
		at.board.closeAll("disk");
	} });
	assert.equal((await w.run()).pauseClosed, true);
	assert.deepEqual([w.view().why, count(w, "sleep"), count(w, "claim"), w.did.some((step) => step.startsWith("wake:")), w.board.size], ["disk", 1, 0, false, 0]);
});

test("issue #1567: a run that slept and whose new container never came gives the answer back, and ends on its question with what it had used", async () => {
	for (const never of [() => Promise.reject(new Error("no container")), () => Promise.resolve({ code: 125 }), () => Promise.resolve({ code: 137, aborted: true, started: false })]) {
		const w = world({ plan: (at) => (at.looks === 1 ? at.board.wanted({ memMiB: 1 }) : at.looks === 3 && at.answer()) });
		const plain = w.run;
		let n = 0;
		Object.defineProperty(w, "starting", { get: () => (n++ === 0 ? undefined : never) });
		const result = await plain();
		assert.deepEqual(w.did.slice(-4), ["undo", "unreserve", "give-back", "leave"]);
		assert.deepEqual([result.pauseClosed, result.turns, result.askDigest], [true, 3, "d"], "a run that ran is not refunded or started over as one that never did");
		assert.equal(await w.store.standing(ID, 1), null, "the queued run may take it");
	}
});

test("issue #1567: a first container that never came is the job's own failure, and is thrown", async () => {
	const w = world();
	w.starting = () => Promise.reject(new Error("no container"));
	await assert.rejects(w.run(), /no container/);
});

test("issue #1567: the longest waiting sleeps first, only as many as are needed, and one that keeps something shared is closed instead", () => {
	const board = makePauseBoard();
	const asked = [];
	for (const [id, since] of [["young", 30], ["old", 10], ["middle", 20]]) board.add(id, { since, memMiB: 1024, yield: () => asked.push(id), close: () => {} });
	board.wanted({ memMiB: 1500 });
	assert.deepEqual(asked, ["old", "middle"]);
	board.wanted({ memMiB: 1500 });
	assert.deepEqual(asked, ["old", "middle"], "asked once, while it goes");
});

test("issue #1567: a project whose share is full asks its own sandboxes alone, however long another's has waited", () => {
	const asked = [];
	const board = makePauseBoard();
	for (const [id, project, since] of [["a", "shop", 1], ["b", "web", 2], ["c", "web", 3]]) board.add(id, { since, memMiB: 100, project, yield: () => asked.push(id), close() {} });
	board.wanted({ memMiB: 50, project: "web" });
	assert.deepEqual(asked, ["b"]);
	board.wanted({ memMiB: 50 });
	assert.deepEqual(asked, ["b", "a"]);
});

test("issue #1567: a sandbox that holds something shared is closed for memory, never slept", async () => {
	const w = world({ shared: "staging-stack", plan: (at) => at.looks === 2 && at.board.wanted({ memMiB: 1 }) });
	await w.run();
	assert.deepEqual([count(w, "sleep"), count(w, "kill"), w.view().why], [0, 1, "memory"]);
});

test("issue #1567: a question back to pi wakes the same run, which waits again with the money its first wait gave back, five times and no more", async () => {
	const w = world({ hours: 24, plan: (at) => (at.record = { ...at.record, state: "answered", answer: { text: "?" } }) });
	w.afterThaw = (resolve, pausing, box) => {
		w.record = { ...w.record, generation: w.record.generation + 1, state: "open" };
		pausing.onWaiting({ wait: (w.wait = String(w.record.generation).repeat(32).slice(0, 32)), facts: FACTS }, box);
	};
	const result = await w.run();
	assert.equal(count(w, "thaw:?"), PAUSE_ASKS_MAX);
	assert.equal(PAUSE_ASKS_MAX, 5, "the number the docs and the preview say");
	assert.deepEqual([count(w, "begin"), result.pauseClosed, w.view().why], [6, true, "asks"]);
});

test("issue #1567: a press that comes as pi goes on is not for what pi asks next", async () => {
	for (const what of ["free", "keep"]) {
		const w = world({ hours: 1, plan: (at) => at.record.generation === 1 && at.answer("?") });
		w.afterThaw = (_resolve, pausing, box) => {
			w.ask(what, 1);
			w.record = { ...w.record, generation: 2, state: "open" };
			pausing.onWaiting({ wait: (w.wait = "2".repeat(32)), facts: FACTS }, box);
		};
		const from = w.at;
		await w.run();
		assert.equal(w.view().why, "time", what);
		assert.ok(w.at - from >= HOUR && w.at - from <= HOUR + 5_000, String((w.at - from) / HOUR));
	}
});

test("issue #1567: the store never throws, and a queued run that cannot read whether the sandbox waits is told so", async () => {
	const down = makeQuestionPauseStore({ redis: new Proxy({}, { get: () => async () => { throw new Error("down"); } }) });
	assert.deepEqual([await down.put(ID, { state: "paused" }), await down.read(ID), await down.command(ID, 1, "free"), await down.takeCommand(ID, 1), await down.standing(ID, 1)], [false, null, false, null, "unread"]);
	await assert.rejects(down.marked("q", "job"), /down/, "a crash's reader has to know the difference");
	const redis = fakeRedis();
	const store = makeQuestionPauseStore({ redis });
	assert.equal(await store.command(ID, 1, "burn"), false);
	assert.equal(await store.command("nope", 1, "free"), false);
	assert.equal(await store.command(ID, undefined, "free"), false, "a press that does not say which wait it is for is for none");
	assert.equal(redis.kept.size, 0);
	redis.kept.set(wokenKey(ID, 1), "1");
	assert.equal(await store.standing(ID, 1), "woken");
	await store.put(ID, { generation: 1, state: "woken", runId: "r1", moved: 4 });
	assert.deepEqual([(await store.ofRun("r1")).state, await store.ofRun("r2")], ["woken", null], "a page that knows the run finds what it waited on");
	assert.equal((await store.ofRun("r1")).id, ID, "and which question it was");
	redis.kept.set(pauseOfRunKey("r2"), ID);
	assert.equal(await store.ofRun("r2"), null, "but never another run's wait under the same question");
	for (const bad of ["{", "null", '{"v":2}', '{"v":1,"generation":1,"state":"dancing"}']) assert.equal(pauseViewOf(bad), null);
	assert.ok(PAUSE_LIVE_STATES.every((state) => pauseViewOf(JSON.stringify({ v: 1, generation: 1, state })).live) && PAUSE_WHYS.length === new Set(PAUSE_WHYS).size);
});
