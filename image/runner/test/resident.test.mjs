import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_MODELS, NO_MODELS_VALUE, parseAllowedModels, parseRunnerEnv } from "../src/config.mjs";
import { EXIT_POLICY } from "../src/outcome.mjs";
import {
	assertOutsideResidentMounts,
	createKeylessRefusals,
	createResidentBackstop,
	MAX_TIMER_MS,
	readResidentMode,
	RESIDENT_BACKSTOP_GRACE_MS,
	RESIDENT_KEYLESS_SAY_MS,
	RESIDENT_MOUNT_ROOTS,
	RESIDENT_REFUSED_ENV,
} from "../src/resident.mjs";

/**
 * Issue #1136 (INT-RESIDENT-RUNTIME-CONTRACT): the runner's resident mode, its pure parts. What a real resident does
 * end to end, with the real pi, is resident.integration.test.mjs.
 */

const RESIDENT = { PI_RESIDENT: "1", PI_RESIDENT_NAME: "triage", PI_RESIDENT_HEARTBEAT: "/run/pi-dispatch/heartbeat/beat", PI_RESIDENT_SEGMENT_END_MS: "1767225600000" };
const policy = (error) => error?.piDispatchExit === EXIT_POLICY;

test("PI_RESIDENT unset or empty is a job, 1 is a resident, and anything else is refused", () => {
	assert.equal(readResidentMode({}), null);
	assert.equal(readResidentMode({ PI_RESIDENT: "" }), null);
	assert.deepEqual(readResidentMode(RESIDENT), { name: "triage", heartbeat: "/run/pi-dispatch/heartbeat/beat", segmentEndMs: 1767225600000, keyless: false, questions: false, messages: false, forgeRead: false, proposeNotes: false });
	// Issue #1193: whether its page may ask questions, for a starter's desk.
	assert.equal(readResidentMode({ ...RESIDENT, PI_RESIDENT_QUESTIONS: "1" }).questions, true);
	for (const bad of ["", "0", "true"]) assert.throws(() => readResidentMode({ ...RESIDENT, PI_RESIDENT_QUESTIONS: bad }), policy, JSON.stringify(bad));
	// Issue #1266: whether its entry declares messages, for its message tools and its desk.
	assert.equal(readResidentMode({ ...RESIDENT, PI_RESIDENT_MESSAGES: "1" }).messages, true);
	for (const bad of ["", "0", "true"]) assert.throws(() => readResidentMode({ ...RESIDENT, PI_RESIDENT_MESSAGES: bad }), policy, JSON.stringify(bad));
	// Issue #1263: whether its worker reads items for it, for item_text and its desk's reads.
	assert.equal(readResidentMode({ ...RESIDENT, PI_RESIDENT_FORGE_READ: "1" }).forgeRead, true);
	for (const bad of ["", "0", "true"]) assert.throws(() => readResidentMode({ ...RESIDENT, PI_RESIDENT_FORGE_READ: bad }), policy, JSON.stringify(bad));
	for (const bad of ["0", "true", "yes", " 1", "1 "]) assert.throws(() => readResidentMode({ ...RESIDENT, PI_RESIDENT: bad }), policy, JSON.stringify(bad));
});

test("PI_RESIDENT_KEYLESS=1 is the keyless rest of a spent day; unset is not, and anything else is refused (#1136)", () => {
	assert.equal(readResidentMode({ ...RESIDENT, PI_RESIDENT_KEYLESS: "1" }).keyless, true);
	assert.equal(readResidentMode(RESIDENT).keyless, false);
	for (const bad of ["", "0", "true", " 1"]) assert.throws(() => readResidentMode({ ...RESIDENT, PI_RESIDENT_KEYLESS: bad }), policy, JSON.stringify(bad));
});

test("the keyless refusals: every one counted, the first said at once and the rest at most once a minute, the count only (#1136)", () => {
	const lines = [];
	let t = 1_000;
	const refusals = createKeylessRefusals({ log: (event, fields) => lines.push([event, fields]), now: () => t });
	for (let i = 0; i < 500; i++) refusals.refused();
	assert.equal(refusals.count(), 500);
	assert.deepEqual(lines, [["resident_keyless_refused", { refused: 1 }]], "said once in its first minute, however many came");
	t += RESIDENT_KEYLESS_SAY_MS - 1;
	refusals.refused();
	assert.equal(lines.length, 1);
	t += 1;
	refusals.refused();
	assert.deepEqual(lines.at(-1), ["resident_keyless_refused", { refused: 502 }], "a minute on, said again with the count so far");
	assert.equal(RESIDENT_KEYLESS_SAY_MS, 60_000);
});

test("PI_ALLOWED_MODELS=none is the list of no model at all, the one empty list the guard takes, read by the parser a pi child's meter reads too (#1136)", () => {
	assert.equal(NO_MODELS_VALUE, "none");
	assert.equal(parseAllowedModels({ PI_ALLOWED_MODELS: NO_MODELS_VALUE }, "PI_ALLOWED_MODELS"), NO_MODELS, "by identity");
	assert.equal(parseRunnerEnv({ PI_MAX_TURNS: "5", PI_COMMAND: "serve", PI_MAX_COST_MICROS: "0", PI_ALLOWED_MODELS: NO_MODELS_VALUE }, { resident: true }).allowedModels, NO_MODELS);
	for (const near of ["None", "none,a/b", " none", "none/"]) assert.throws(() => parseAllowedModels({ PI_ALLOWED_MODELS: near }, "PI_ALLOWED_MODELS"), policy, JSON.stringify(near));
});

test("a resident needs its name and its segment's end; the beat file is optional and only in the heartbeat folder", () => {
	assert.equal(readResidentMode({ ...RESIDENT, PI_RESIDENT_HEARTBEAT: undefined }).heartbeat, null, "an entry with heartbeat false has no beat file");
	for (const name of [undefined, "", "Triage", "1triage", "a".repeat(25), "tri age", "tri_age"]) assert.throws(() => readResidentMode({ ...RESIDENT, PI_RESIDENT_NAME: name }), policy, JSON.stringify(name));
	for (const heartbeat of ["", "/run/pi-dispatch/heartbeat", "/run/pi-dispatch/heartbeat/", "/state/beat", "/run/pi-dispatch/heartbeat/../beat", "/run/pi-dispatch/heartbeat/a/b", "/run/pi-dispatch/heartbeat/.beat", "beat"]) {
		assert.throws(() => readResidentMode({ ...RESIDENT, PI_RESIDENT_HEARTBEAT: heartbeat }), policy, JSON.stringify(heartbeat));
	}
	for (const end of [undefined, "", "0", "-1", "1e12", "01767225600000", "1767225600000.5", " 1767225600000", "99999999999999999"]) {
		assert.throws(() => readResidentMode({ ...RESIDENT, PI_RESIDENT_SEGMENT_END_MS: end }), policy, JSON.stringify(end));
	}
	assert.equal(readResidentMode({ ...RESIDENT, PI_RESIDENT_SEGMENT_END_MS: "1" }).segmentEndMs, 1, "an end long past is a value, which the backstop acts on at once");
});

test("every job input a resident never carries is refused, by name, before anything reads it", () => {
	for (const key of RESIDENT_REFUSED_ENV) {
		assert.throws(() => readResidentMode({ ...RESIDENT, [key]: "x" }), (error) => policy(error) && error.message.includes(key), key);
		assert.throws(() => readResidentMode({ ...RESIDENT, [key]: "" }), policy, `${key} empty is still handed over`);
	}
	// The activity and time limits above all: armed, they would stop a resident as idle a few minutes into its day.
	for (const key of ["PI_JOB_IDLE_MS", "PI_JOB_STALL_MS", "PI_JOB_MAX_MS", "PI_JOB_LEFT_MS", "PI_SESSION_FILE", "PI_PACKAGES"]) assert.ok(RESIDENT_REFUSED_ENV.includes(key), key);
	// Issue #1165: a resident asks no question, so the choice option's flag is refused like PI_AWAIT_INPUT.
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_QUESTION_CHOICE"));
	assert.throws(() => readResidentMode({ ...RESIDENT, PI_QUESTION_CHOICE: "1" }), (error) => policy(error) && error.message.includes("PI_QUESTION_CHOICE"));
	// A job ignores the list: none of it is read without PI_RESIDENT.
	assert.equal(readResidentMode({ PI_SESSION_FILE: "/session/current.jsonl", PI_JOB_IDLE_MS: "600000" }), null);
});

test("parseRunnerEnv in resident mode: no model is pinned when none is listed, and the command and the cap are required", () => {
	const env = { PI_MAX_TURNS: "5", PI_COMMAND: "serve --once", PI_MAX_COST_MICROS: "0" };
	const cfg = parseRunnerEnv(env, { resident: true });
	assert.equal(cfg.provider, null);
	assert.equal(cfg.model, null);
	assert.equal(cfg.command, "serve --once");
	assert.equal(cfg.maxCostMicros, 0, "0 is the strictest cap, not none");
	assert.deepEqual([parseRunnerEnv({ ...env, PI_PROVIDER: "openrouter", PI_MODEL: "some-model" }, { resident: true }).provider], ["openrouter"]);
	assert.throws(() => parseRunnerEnv({ ...env, PI_PROVIDER: "openrouter" }, { resident: true }), policy, "a provider with no model");
	assert.throws(() => parseRunnerEnv({ ...env, PI_MODEL: "some-model" }, { resident: true }), policy, "a model with no provider");
	assert.throws(() => parseRunnerEnv({ ...env, PI_COMMAND: undefined }, { resident: true }), (error) => policy(error) && /PI_COMMAND/.test(error.message));
	assert.throws(() => parseRunnerEnv({ ...env, PI_COMMAND: "" }, { resident: true }), policy, "empty is unset for the command, so it is missing");
	assert.throws(() => parseRunnerEnv({ ...env, PI_MAX_COST_MICROS: undefined }, { resident: true }), (error) => policy(error) && /PI_MAX_COST_MICROS/.test(error.message));
	// A job is unchanged: both still required, and neither the command nor the cap.
	assert.throws(() => parseRunnerEnv(env), (error) => policy(error) && /PI_PROVIDER/.test(error.message));
	assert.equal(parseRunnerEnv({ PI_PROVIDER: "openrouter", PI_MODEL: "some-model", PI_MAX_TURNS: "5" }).maxCostMicros, null);
});

/** A clock and a timer queue the test moves by hand. */
function fakeTime(start) {
	let at = start;
	const timers = [];
	return {
		now: () => at,
		setTimer: (fn, ms) => {
			const timer = { fn, due: at + ms, ms };
			timers.push(timer);
			return timer;
		},
		clearTimer: (timer) => {
			const i = timers.indexOf(timer);
			if (i >= 0) timers.splice(i, 1);
		},
		pending: () => timers.length,
		delays: () => timers.map((timer) => timer.ms),
		/** Move the clock to `to`, running every timer that falls due on the way, in order. */
		advance(to) {
			for (;;) {
				timers.sort((a, b) => a.due - b.due);
				const next = timers[0];
				if (!next || next.due > to) break;
				timers.shift();
				at = Math.max(at, next.due);
				next.fn();
			}
			at = to;
		},
	};
}

test("the backstop: no line before the segment's end plus a minute, then one, once", () => {
	const end = 1_000_000_000;
	const time = fakeTime(end - 3_600_000);
	let fired = 0;
	const backstop = createResidentBackstop({ segmentEndMs: end, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer, onFire: () => fired++ });
	assert.equal(backstop.deadline, end + RESIDENT_BACKSTOP_GRACE_MS);
	backstop.start();
	time.advance(end);
	assert.equal(fired, 0, "at the segment's end the worker's SIGTERM still has its minute");
	time.advance(end + RESIDENT_BACKSTOP_GRACE_MS - 1);
	assert.equal(fired, 0, "a millisecond before the minute is up");
	time.advance(end + RESIDENT_BACKSTOP_GRACE_MS);
	assert.equal(fired, 1);
	time.advance(end + 10 * RESIDENT_BACKSTOP_GRACE_MS);
	assert.equal(fired, 1, "it fires once");
	assert.equal(time.pending(), 0);
});

test("the backstop: an end already past fires on the first tick, never inside start(); stop() before then keeps it quiet", () => {
	const time = fakeTime(5_000_000);
	let fired = 0;
	const past = createResidentBackstop({ segmentEndMs: 1, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer, onFire: () => fired++ });
	past.start();
	assert.equal(fired, 0, "start() returns before the line is written");
	assert.deepEqual(time.delays(), [0]);
	time.advance(5_000_000);
	assert.equal(fired, 1);
	const stopped = createResidentBackstop({ segmentEndMs: 1, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer, onFire: () => fired++ });
	stopped.start();
	stopped.stop();
	time.advance(9_000_000);
	assert.equal(fired, 1, "a run that wrote its own line stopped the backstop first");
	assert.equal(time.pending(), 0);
});

test("the backstop: a deadline past what one timer holds is waited for in pieces, and a clock that moved back is read again", () => {
	const start = 1_000;
	const time = fakeTime(start);
	let fired = 0;
	const far = start + 3 * MAX_TIMER_MS;
	const backstop = createResidentBackstop({ segmentEndMs: far, graceMs: 0, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer, onFire: () => fired++ });
	backstop.start();
	assert.deepEqual(time.delays(), [MAX_TIMER_MS], "never a delay Node would read as 1 ms");
	time.advance(start + MAX_TIMER_MS);
	assert.equal(fired, 0);
	assert.deepEqual(time.delays(), [MAX_TIMER_MS]);
	time.advance(far - 1);
	assert.equal(fired, 0);
	time.advance(far);
	assert.equal(fired, 1);
	// A timer that fires while the clock reads earlier than the deadline (it was set back) waits again.
	let early = 0;
	let at = 10_000;
	const timers = [];
	const moved = createResidentBackstop({ segmentEndMs: 20_000, graceMs: 0, now: () => at, setTimer: (fn, ms) => timers.push({ fn, ms }), clearTimer: () => {}, onFire: () => early++ });
	moved.start();
	at = 15_000;
	timers.shift().fn();
	assert.equal(early, 0, "5 s still to go by the clock as it now reads");
	assert.deepEqual(timers.map((timer) => timer.ms), [5_000]);
});

test("the backstop refuses a missing end, a negative grace or no handler", () => {
	for (const bad of [{ segmentEndMs: "1", onFire() {} }, { segmentEndMs: 1, graceMs: -1, onFire() {} }, { segmentEndMs: 1 }, { segmentEndMs: 1.5, onFire() {} }]) {
		assert.throws(() => createResidentBackstop(bad), TypeError, JSON.stringify(bad));
	}
});

test("nothing under a resident's own mounts is read as configuration: the agent dir and each entry are judged by where they resolve", () => {
	const links = new Map([
		["/home/pi/.pi/agent/extensions/linked.js", "/state/ext.js"],
		["/home/pi/.pi/agent/extensions/secret.js", "/run/secrets/token"],
		["/home/pi/.pi/agent/extensions/beat.js", "/run/pi-dispatch/heartbeat/beat"],
	]);
	const realpath = (path) => links.get(path) ?? path;
	assert.doesNotThrow(() => assertOutsideResidentMounts(["/home/pi/.pi/agent", "/home/pi/.pi/agent/extensions/own.js"], { realpath }));
	for (const path of ["/state", "/state/.pi/agent", "/feed/x", "/exchange/in/x.js", "/run/pi-dispatch/credentials", "/run/secrets", "/pages/ext.js", "/pages", "/inbox", "/inbox/000001-ext.js", ...links.keys()]) {
		assert.throws(() => assertOutsideResidentMounts([path], { realpath }), (error) => policy(error) && RESIDENT_MOUNT_ROOTS.some((root) => error.message.endsWith(root)), path);
	}
	// By path segment, not by prefix: a folder whose name only starts like a mount is not one.
	assert.doesNotThrow(() => assertOutsideResidentMounts(["/stateful/x", "/feeds", "/run/pi-dispatchx", "/run/user", "/pagesx", "/inboxes"], { realpath }));
	// A path that does not exist is judged as written: nothing is read from it, and it cannot be a link.
	const missing = () => {
		throw Object.assign(new Error("no such file"), { code: "ENOENT" });
	};
	assert.throws(() => assertOutsideResidentMounts(["/state/.pi/agent"], { realpath: missing }), policy);
	assert.doesNotThrow(() => assertOutsideResidentMounts(["/home/nobody/.pi/agent"], { realpath: missing }));
});

test("a resident may run on a subscription (issue #1218): PI_SUBSCRIPTION_AUTH and its allowance are read as a job reads them, and staged packages stay refused", () => {
	assert.ok(!RESIDENT_REFUSED_ENV.includes("PI_SUBSCRIPTION_AUTH"));
	assert.ok(!RESIDENT_REFUSED_ENV.includes("PI_SUBSCRIPTION_ALLOWANCE_MICROS"));
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_PACKAGES"), "an adapter loads from its own verified root, never a package list");
});
