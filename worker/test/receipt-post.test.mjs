import { test } from "node:test";
import assert from "node:assert/strict";
import { makeReceiptPoster, RECEIPT_RETRY_DELAYS_MS, receiptStands } from "../src/receipt-post.mjs";

// Issue #1522: a receipt whose post failed is tried again on a clock the test owns.
function clock() {
	const timers = [];
	const setTimer = (fn, ms) => {
		const timer = { fn, ms, unrefed: false, cleared: false, unref() { this.unrefed = true; } };
		timers.push(timer);
		return timer;
	};
	const clearTimer = (timer) => { timer.cleared = true; };
	// Fire the oldest timer that is still due to run, and wait for its async body.
	const fire = async () => {
		const timer = timers.find((t) => !t.cleared && !t.fired);
		assert.ok(timer, "a try is waiting");
		timer.fired = true;
		await timer.fn();
	};
	return { timers, setTimer, clearTimer, fire, waiting: () => timers.filter((t) => !t.cleared && !t.fired) };
}

function harness({ sends, stands = async () => true }) {
	const c = clock();
	const lines = [];
	const log = (event, fields) => lines.push({ event, ...fields });
	let calls = 0;
	const send = async () => {
		const answer = sends[calls++];
		if (answer instanceof Error) throw answer;
		return answer;
	};
	const poster = makeReceiptPoster({ log, setTimer: c.setTimer, clearTimer: c.clearTimer });
	return { c, lines, poster, send, stands, calls: () => calls };
}

test("a receipt that lands at once is sent once and leaves no try waiting", async () => {
	const h = harness({ sends: [true] });
	assert.equal(await h.poster.post({ jobId: "gh-poll-e1", send: h.send, stands: h.stands }), true);
	assert.equal(h.calls(), 1);
	assert.equal(h.c.timers.length, 0);
	assert.deepEqual(h.lines, []);
});

test("a failed post is tried again after a minute, and a try that lands says so", async () => {
	const h = harness({ sends: [false, true] });
	assert.equal(await h.poster.post({ jobId: "gh-poll-e1", send: h.send, stands: h.stands }), false);
	assert.deepEqual(h.c.waiting().map((t) => t.ms), [RECEIPT_RETRY_DELAYS_MS[0]]);
	assert.equal(h.c.timers[0].unrefed, true, "a waiting try never keeps a stopping process alive");
	await h.c.fire();
	assert.equal(h.calls(), 2);
	assert.deepEqual(h.lines, [{ event: "receipt_posted", jobId: "gh-poll-e1", attempt: 1 }]);
	assert.equal(h.poster.pending(), 0);
});

test("the tries follow the delays in turn and give up after the last, a throwing send counting as a failed try", async () => {
	const h = harness({ sends: [false, new Error("mint 500"), false, false] });
	await h.poster.post({ jobId: "gh-poll-e1", send: h.send, stands: h.stands });
	for (let i = 0; i < RECEIPT_RETRY_DELAYS_MS.length; i++) await h.c.fire();
	assert.deepEqual(h.c.timers.map((t) => t.ms), [...RECEIPT_RETRY_DELAYS_MS]);
	assert.equal(h.calls(), 1 + RECEIPT_RETRY_DELAYS_MS.length);
	assert.deepEqual(h.lines, [
		{ event: "receipt_post_failed", jobId: "gh-poll-e1", attempt: 1, why: "post" },
		{ event: "receipt_post_failed", jobId: "gh-poll-e1", attempt: 2, why: "post" },
		{ event: "receipt_post_failed", jobId: "gh-poll-e1", attempt: 3, why: "post" },
		{ event: "receipt_lost", jobId: "gh-poll-e1", why: "attempts", attempts: 4 },
	]);
	assert.equal(h.c.waiting().length, 0);
});

test("a job run again under its id drops the late receipt without sending it", async () => {
	const h = harness({ sends: [false], stands: async () => false });
	await h.poster.post({ jobId: "gh-poll-e1", send: h.send, stands: h.stands });
	await h.c.fire();
	assert.equal(h.calls(), 1, "the late receipt is never sent");
	assert.deepEqual(h.lines, [{ event: "receipt_lost", jobId: "gh-poll-e1", why: "superseded", attempts: 1 }]);
	assert.equal(h.c.waiting().length, 0);
});

test("a state that cannot be read is never a yes: that try sends nothing and the next one asks again", async () => {
	let asks = 0;
	const stands = async () => {
		asks++;
		if (asks === 1) throw new Error("valkey unreachable");
		return true;
	};
	const h = harness({ sends: [false, true], stands });
	await h.poster.post({ jobId: "gh-poll-e1", send: h.send, stands });
	await h.c.fire();
	assert.equal(h.calls(), 1);
	await h.c.fire();
	assert.equal(h.calls(), 2);
	assert.deepEqual(h.lines, [
		{ event: "receipt_post_failed", jobId: "gh-poll-e1", attempt: 1, why: "state-unread" },
		{ event: "receipt_posted", jobId: "gh-poll-e1", attempt: 2 },
	]);
});

test("close drops every waiting try and logs each, a try already running sends nothing after it, and a post failing after it is logged too", async () => {
	const h = harness({ sends: [false, false, true] });
	await h.poster.post({ jobId: "gh-poll-e1", send: h.send, stands: h.stands });
	let release;
	const slow = new Promise((resolve) => { release = resolve; });
	const second = harness({ sends: [false, true], stands: () => slow.then(() => true) });
	await second.poster.post({ jobId: "gh-poll-e2", send: second.send, stands: second.stands });
	const running = second.c.fire();
	second.poster.close();
	release();
	await running;
	assert.equal(second.calls(), 1, "a try that was asking when the worker stopped sends nothing");
	assert.deepEqual(second.lines, [{ event: "receipt_lost", jobId: "gh-poll-e2", why: "shutdown" }], "and says it dropped it");
	h.poster.close();
	assert.equal(h.c.timers[0].cleared, true);
	assert.deepEqual(h.lines, [{ event: "receipt_lost", jobId: "gh-poll-e1", why: "shutdown" }]);
	assert.equal(h.poster.pending(), 0);
	assert.equal(await h.poster.post({ jobId: "gh-poll-e3", send: h.send, stands: h.stands }), false);
	assert.equal(h.c.timers.length, 1, "after close, a failed post waits for nothing");
	assert.deepEqual(h.lines.at(-1), { event: "receipt_lost", jobId: "gh-poll-e3", why: "shutdown" }, "a first post that failed after the stop is said too");
});

test("no log line carries the receipt's text", async () => {
	const h = harness({ sends: [false, false, false, false] });
	await h.poster.post({ jobId: "gh-poll-e1", send: h.send, stands: h.stands });
	for (let i = 0; i < RECEIPT_RETRY_DELAYS_MS.length; i++) await h.c.fire();
	for (const line of h.lines) {
		assert.deepEqual(Object.keys(line).filter((k) => !["event", "jobId", "attempt", "attempts", "why"].includes(k)), []);
	}
});

test("a receipt stands while its job is in the same end, or gone from the queue", async () => {
	const job = { id: "gh-poll-e1", finishedOn: 123 };
	const queue = (found) => ({ getJob: async (id) => (assert.equal(id, "gh-poll-e1"), found) });
	const held = (state, finishedOn = 123) => ({ finishedOn, getState: async () => state });
	assert.equal(await receiptStands(queue(null), job, "failed"), true, "a removed job cannot run again");
	assert.equal(await receiptStands(queue(held("failed")), job, "failed"), true);
	assert.equal(await receiptStands(queue(held("completed")), job, "completed"), true);
	for (const state of ["waiting", "active", "delayed", "completed"]) {
		assert.equal(await receiptStands(queue(held(state)), job, "failed"), false, `an operator ran it again: ${state}`);
	}
	assert.equal(await receiptStands(queue(held("failed", 456)), job, "failed"), false, "run again and failed again: a later end");
	await assert.rejects(receiptStands({ getJob: async () => { throw new Error("closed"); } }, job, "failed"), /closed/);
});
