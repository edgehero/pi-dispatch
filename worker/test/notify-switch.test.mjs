// The two switches for what tells a person something (issue #1717, `INT-NOTIFY-SWITCH`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NOTIFY_KINDS, NOTIFY_OFF_KEY, heldToSwitch, makeNotifySwitch } from "../src/notify-switch.mjs";

/** The hash commands this reads and writes with, over a Map. */
function hashes() {
	const all = new Map(), of = (key) => { if (!all.has(key)) all.set(key, new Map()); return all.get(key); };
	return {
		all,
		hmget: async (key, ...fields) => fields.map((f) => of(key).get(f) ?? null),
		hexists: async (key, field) => (of(key).has(field) ? 1 : 0),
		hset: async (key, field, value) => { of(key).set(field, value); return 1; },
		hdel: async (key, field) => (of(key).delete(field) ? 1 : 0),
	};
}
const settled = () => new Promise((resolve) => setImmediate(resolve));
const fired = (redis, kind, over = {}) => { const ran = [], logs = []; return { ran, logs, fire: heldToSwitch({ redis, kind, fire: (f) => ran.push(f), log: (what, fields) => logs.push([what, fields]), ...over }) }; };

test("each kind is on until a person turns it off, says who did, and is on again after", async () => {
	const redis = hashes(), sw = makeNotifySwitch({ redis });
	assert.deepEqual(await sw.read(), { failure: null, needs: null, machine: null, done: null, late: null });
	await sw.turnOff("failure", { by: "ops", at: 1_700_000_000_000 });
	assert.deepEqual(await sw.read(), { failure: { by: "ops", at: 1_700_000_000_000 }, needs: null, machine: null, done: null, late: null });
	await sw.turnOn("failure");
	assert.deepEqual(await sw.read(), { failure: null, needs: null, machine: null, done: null, late: null });
	await assert.rejects(sw.turnOff("finished", { by: "ops", at: 1 }), RangeError); await assert.rejects(sw.turnOn("finished"), RangeError);
	assert.deepEqual([...redis.all.get(NOTIFY_OFF_KEY).keys()], []);
});

test("a field that holds anything else is off, and names nobody", async () => {
	const redis = hashes(), sw = makeNotifySwitch({ redis });
	for (const raw of ["", "1", "null", "{", '{"by":7,"at":"now"}', JSON.stringify({ by: "x".repeat(129), at: 1.5 })]) {
		await redis.hset(NOTIFY_OFF_KEY, "needs", raw);
		assert.deepEqual((await sw.read()).needs, { by: null, at: null }, raw);
		const got = fired(redis, "needs"); got.fire({ jobId: "gh-1" }); await settled();
		assert.deepEqual(got.ran, [], `and the script is held back: ${raw}`);
	}
});

test("a script runs while its own switch is on, whatever the other one says, and what was held back is one line in the log", async () => {
	for (const kind of ["failure", "needs"]) {
		const redis = hashes(), sw = makeNotifySwitch({ redis }), other = NOTIFY_KINDS.find((k) => k !== kind);
		await sw.turnOff(other, { by: "ops", at: 1 });
		const got = fired(redis, kind);
		got.fire({ jobId: "gh-1" }); await settled();
		assert.deepEqual(got.ran, [{ jobId: "gh-1" }], kind);
		await sw.turnOff(kind, { by: "ops", at: 1 });
		got.fire({ jobId: "gh-2" }); await settled();
		assert.deepEqual(got.ran, [{ jobId: "gh-1" }]);
		assert.deepEqual(got.logs, [["notify_switched_off", { kind, jobId: "gh-2" }]]);
		// What happened in between is not said later.
		await sw.turnOn(kind); await settled();
		assert.equal(got.ran.length, 1);
	}
});

test("issue #1724: a task somebody asked to hear of has a switch of its own, on the script for what waits", async () => {
	const redis = hashes(), sw = makeNotifySwitch({ redis }), done = { event: "done", cue: "merged", jobId: "gh-1" }, asks = { event: "question", cue: "decision", jobId: "gh-2" };
	const got = fired(redis, "needs"), failure = fired(redis, "failure");
	await sw.turnOff("needs", { by: "ops", at: 1 });
	got.fire(done); got.fire(asks); await settled();
	assert.deepEqual(got.ran, [done], "it waits for nobody");
	await sw.turnOff("done", { by: "ops", at: 1 }); await sw.turnOn("needs");
	got.fire(done); got.fire(asks); failure.fire({ jobId: "gh-3", event: "done" }); await settled();
	assert.deepEqual([got.ran, failure.ran], [[done, asks], [{ jobId: "gh-3", event: "done" }]], "and of the failure's script it says nothing");
	assert.deepEqual(got.logs, [["notify_switched_off", { kind: "needs", jobId: "gh-2" }], ["notify_switched_off", { kind: "done", jobId: "gh-1" }]]);
});

test("issue #1734: and so has a machine that work waits for", async () => {
	const redis = hashes(), sw = makeNotifySwitch({ redis }), away = { event: "machine", cue: "away", jobId: "mini2" }, got = fired(redis, "needs");
	await sw.turnOff("needs", { by: "ops", at: 1 }); got.fire(away); await settled();
	await sw.turnOff("machine", { by: "ops", at: 1 }); got.fire({ ...away, cue: "back" }); await settled();
	assert.deepEqual(got.ran, [away]); assert.deepEqual(got.logs, [["notify_switched_off", { kind: "machine", jobId: "mini2" }]]);
});

test("a switch nobody can read runs the script, after a bound", async () => {
	const failing = fired({ hexists: async () => { throw Object.assign(new Error("no"), { code: "ECONNREFUSED" }); } }, "failure");
	failing.fire({ jobId: "gh-1" }); await settled();
	assert.deepEqual(failing.ran, [{ jobId: "gh-1" }]); assert.deepEqual(failing.logs, [["notify_switch_unread", { kind: "failure", code: "ECONNREFUSED" }]]);
	const silent = fired({ hexists: () => new Promise(() => {}) }, "failure", { readMs: 5 });
	assert.equal(silent.fire({ jobId: "gh-1" }), undefined, "and nothing waits for it");
	await new Promise((resolve) => setTimeout(resolve, 40));
	assert.equal(silent.ran.length, 1);
	const none = fired({}, "needs", { log: () => { throw new Error("sink"); } });
	none.fire({ jobId: "gh-1" }); await settled();
	assert.equal(none.ran.length, 1, "a log that throws changes nothing");
});

test("each script is held to its own switch where the worker starts, and the worker says that it listens", () => {
	const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const wired = [...src.matchAll(/heldToSwitch\(\{ redis, kind: "([a-z]+)", log, fire: (\w+)\(/g)].map(([, kind, fire]) => [kind, fire]);
	assert.deepEqual(wired, [["failure", "makeOnFailure"], ["needs", "makeOnNeedsPerson"]]);
	assert.equal((src.match(/makeOn(?:Failure|NeedsPerson)\(\{/g) ?? []).length, 2, "and neither runs past its switch");
	assert.match(src, /^\t\tnotifySwitch: NOTIFY_SWITCH_VERSION,$/m, "what the console names an older worker by");
});

test("issue #1699: and a task that takes longer than usual, which the one for what waits says nothing of", async () => {
	const redis = hashes(), sw = makeNotifySwitch({ redis }), late = { event: "late", cue: "build", jobId: "gh-1" }, got = fired(redis, "needs");
	await sw.turnOff("needs", { by: "ops", at: 1 }); got.fire(late); await settled();
	await sw.turnOff("late", { by: "ops", at: 1 }); got.fire(late); await settled();
	assert.deepEqual(got.ran, [late]); assert.deepEqual(got.logs, [["notify_switched_off", { kind: "late", jobId: "gh-1" }]]);
});
