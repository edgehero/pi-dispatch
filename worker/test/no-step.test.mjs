import assert from "node:assert/strict";
import { test } from "node:test";
import { makeNoStepNotice, NO_STEP_AFTER_MS, NO_STEP_TTL_MS, noStepFor, noStepKeyFor, noStepText, parseNoStep, readNoSteps } from "../src/no-step.mjs";

const MIN = 60_000;

function harness({ status = "ready", fail = false } = {}) {
	const h = { fail, t: 1_700_000_000_000, keys: new Map(), sent: [], logs: [] };
	const redis = {
		status,
		set: async (key, value, px, ttl) => {
			h.sent.push(["set", key, px, ttl]);
			if (h.fail) throw new Error("no answer");
			h.keys.set(key, value);
			return "OK";
		},
		del: async (key) => {
			h.sent.push(["del", key]);
			if (h.fail) throw new Error("no answer");
			h.keys.delete(key);
			return 1;
		},
		mget: async (...keys) => keys.map((key) => h.keys.get(key) ?? null),
	};
	h.redis = redis;
	h.notice = makeNoStepNotice({ redis, jobId: "gh:7", log: (event, fields) => h.logs.push({ event, ...fields }), now: () => h.t });
	h.step = h.t;
	/** The attempt's first reading, which takes away what an earlier one may have left, answered. */
	h.first = async () => {
		h.notice.look({ lastStepAt: h.step });
		await new Promise((resolve) => setImmediate(resolve));
		h.sent.length = 0;
	};
	/** One reading each 15 s for `ms`, as the backstop reads. */
	h.run = (ms, by) => {
		for (let done = 0; done < ms; done += 15_000) {
			h.t += 15_000;
			h.notice.look({ lastStepAt: h.step, by });
		}
	};
	return h;
}

test("issue #1634: nothing is said before an hour without a step; then one log line and a key that is kept alive", async () => {
	const h = harness();
	await h.first();
	h.run(NO_STEP_AFTER_MS - 15_000, ["network"]);
	assert.deepEqual([h.sent, h.logs], [[], []]);
	h.run(15_000, ["network"]);
	assert.deepEqual(h.logs, [{ event: "run_no_step", jobId: "gh:7", since: new Date(h.step).toISOString(), minutes: 60, by: ["network"] }]);
	assert.deepEqual(h.sent, [["set", "run:no-step:gh_7", "PX", NO_STEP_TTL_MS]]);
	h.run(60 * MIN, ["network"]);
	assert.equal(h.logs.length, 1, "one line for the whole spell");
	assert.equal(h.sent.length, 61, "and the key once a minute, well inside its life");
	assert.deepEqual(parseNoStep(h.keys.get(noStepKeyFor("gh:7"))), { since: h.step, by: ["network"] });
	h.run(15_000, ["cpu"]);
	assert.deepEqual(parseNoStep(h.keys.get(noStepKeyFor("gh:7"))).by, ["cpu"], "what keeps it going changed: written at once");
});

test("issue #1634: a step, and the end of the reads, take the key away, and the next hour is a spell of its own", async () => {
	const h = harness();
	await h.first();
	h.run(61 * MIN, ["output"]);
	h.step = h.t;
	h.run(15_000, undefined);
	assert.equal(h.keys.size, 0);
	assert.deepEqual(h.sent.at(-1), ["del", "run:no-step:gh_7"]);
	await new Promise((resolve) => setImmediate(resolve));
	const sent = h.sent.length;
	h.run(30 * MIN);
	h.notice.clear();
	assert.equal(h.sent.length, sent, "nothing to take away, nothing sent");
	h.run(31 * MIN);
	assert.equal(h.logs.length, 2);
	assert.equal("by" in h.logs[1], false, "an image that does not say what keeps it going");
	assert.deepEqual(parseNoStep([...h.keys.values()][0]), { since: h.step, by: null });
	h.notice.clear();
	assert.equal(h.keys.size, 0);
});

test("issue #1634: a Valkey that is away or refuses costs the key and nothing else", async () => {
	const away = harness({ status: "reconnecting" });
	away.run(61 * MIN, ["cpu"]);
	assert.deepEqual([away.sent.length, away.logs.length], [0, 1]);
	const refuses = harness({ fail: true });
	refuses.run(61 * MIN, ["cpu"]);
	refuses.notice.clear();
	await new Promise((resolve) => setImmediate(resolve));
	assert.ok(refuses.sent.length > 1);
	assert.doesNotThrow(() => makeNoStepNotice({ jobId: "x", now: () => 2 * NO_STEP_AFTER_MS }).look({ lastStepAt: 0, by: ["cpu"] }));
});

test("issue #1634: the key is read strictly: a time and the kinds this release knows", () => {
	for (const bad of [null, undefined, "", "no", "[]", "null", '{"v":2,"since":1}', '{"v":1}', '{"v":1,"since":-1}', '{"v":1,"since":"1"}', '{"v":1,"since":9e15}', JSON.stringify({ v: 1, since: 1, by: ["x".repeat(300)] })]) assert.equal(parseNoStep(bad), null, String(bad));
	assert.deepEqual(parseNoStep('{"v":1,"since":5,"by":["network","<b>","cpu","cpu"],"note":"x"}'), { since: 5, by: ["cpu", "network"] });
	assert.deepEqual(parseNoStep('{"v":1,"since":5,"by":"cpu"}'), { since: 5, by: null });
});

test("issue #1634: how it is said", () => {
	assert.deepEqual([60, 61, 130, 1440, 1500, 0].map((m) => noStepFor(m * MIN)), ["1 h", "1 h 1 min", "2 h 10 min", "1 d", "1 d 1 h", "0 min"]);
	assert.equal(noStepText({ since: 0, by: ["network"] }, 130 * MIN), "No step for 2 h 10 min. Kept alive by network traffic.");
	assert.equal(noStepText({ since: 0, by: ["output", "cpu", "network"] }, 60 * MIN), "No step for 1 h. Kept alive by its command's output, processor use in the background and network traffic.");
	assert.equal(noStepText({ since: 0, by: null }, 60 * MIN), "No step for 1 h.");
});

test("issue #1634: many runs in one read, a recovery by the run it continues, the longest first", async () => {
	const h = harness();
	h.keys.set(noStepKeyFor("a"), '{"v":1,"since":9,"by":["cpu"]}');
	h.keys.set(noStepKeyFor("b"), '{"v":1,"since":5}');
	assert.deepEqual(await readNoSteps(h.redis, ["a", "b.r2", "b", "c"]), [{ run: "b", since: 5, by: null }, { run: "a", since: 9, by: ["cpu"] }]);
	assert.deepEqual(await readNoSteps({}, []), []);
});

test("issue #1634: a key an earlier attempt of the same run left goes at the first reading, once", async () => {
	const h = harness();
	h.keys.set(noStepKeyFor("gh:7"), JSON.stringify({ v: 1, since: h.t - 90 * MIN, by: ["cpu"] }));
	h.run(15_000);
	assert.equal(h.keys.size, 0);
	await new Promise((resolve) => setImmediate(resolve));
	h.run(30 * MIN);
	h.notice.clear();
	assert.deepEqual(h.sent, [["del", "run:no-step:gh_7"]]);
});

test("issue #1634: a key that Valkey did not take away at the step is taken away at the next reading it answers", async () => {
	for (const away of [(h) => (h.redis.status = "reconnecting"), (h) => (h.fail = true)]) {
		const h = harness();
		h.run(61 * MIN, ["cpu"]);
		away(h);
		h.step = h.t;
		h.run(15_000);
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal(h.keys.size, 1);
		h.redis.status = "ready";
		h.fail = false;
		h.run(15_000);
		assert.equal(h.keys.size, 0);
	}
});

test("issue #1634: a DEL answered after a newer write does not make the notice forget that a key stands", async () => {
	const h = harness();
	h.notice.look({ lastStepAt: h.t });
	h.t += 61 * MIN;
	h.notice.look({ lastStepAt: h.step, by: ["cpu"] });
	await new Promise((resolve) => setImmediate(resolve));
	h.notice.clear();
	assert.equal(h.keys.size, 0);
});

test("issue #1634: a recovery is listed as the run it goes on with, once", async () => {
	const h = harness();
	h.keys.set(noStepKeyFor("gh:7"), JSON.stringify({ v: 1, since: 5 }));
	assert.deepEqual(await readNoSteps(h.redis, ["gh:7.r1", "gh:7"]), [{ run: "gh:7", since: 5, by: null }]);
});
