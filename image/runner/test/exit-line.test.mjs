import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HUNG_PROGRAMS, HUNG_PROGRAMS_MAX, HUNG_TOOLS, HUNG_TOOLS_MAX, HUNG_WAITS } from "../src/hung.mjs";
import { createExitWriter, drainStdin, EXIT_LINE_LOADED_MAX_BYTES, EXIT_LINE_MAX_BYTES, EXIT_LINE_WITH_MESSAGE_FLOOR_MAX_BYTES, EXIT_LINE_WITH_MESSAGE_MAX_BYTES, EXIT_MESSAGE_FLOOR_BYTES, EXIT_MESSAGE_MAX_BYTES, messageRoom, EXIT_TAIL_BYTES, EXIT_TERMINATED, exitLineJson, exitLineMac, exitLineMaxBytes, readExitKey, signExitLine, SUPERVISOR_LINE_BYTES, writeAllSync } from "../src/exit-line.mjs";
import { buildLoaded, fitLoaded } from "../src/loaded.mjs";
import { capExitMessage } from "../src/outcome.mjs";
import { SUBSCRIPTION_QUOTA_CODES } from "../src/provider-failure.mjs";
import { longestNames, maximalLoaded } from "./helpers/maximal-loaded.mjs";
import { deathFields, BY_SUPERVISOR } from "../src/supervise.mjs";
import { dollarSettlement } from "../../../worker/src/dollar-budget.mjs";
import { authenticExitLines, makeLogSink, RESOURCE_KEYS, RUNNER_POLICY_REASONS, TOKEN_KEYS } from "../../../worker/src/run-history.mjs";

/**
 * Issue #545: the runner's signed exit line, its key off stdin, and the SIGTERM path that writes a real line on a stop.
 * The worker's half (`authenticExitLines`, the sink) is imported directly, so the two sides of the MAC are checked
 * against each other rather than each against a copy of the other's rule.
 */

const KEY = "0123456789abcdef".repeat(4);

test("readExitKey: no PI_EXIT_AUTH reads nothing and is no problem (a worker or an image run that predates the channel)", () => {
	let drained = false;
	assert.deepEqual(readExitKey({}, { drain: () => ((drained = true), KEY) }), { key: null, problem: null });
	assert.equal(drained, false, "stdin is never touched without the variable, so a runner never blocks on a stdin no one writes");
});

test("readExitKey: PI_EXIT_AUTH=stdin takes the drained key, trimmed", () => {
	assert.deepEqual(readExitKey({ PI_EXIT_AUTH: "stdin" }, { drain: () => `${KEY}\n` }), { key: KEY, problem: null });
});

test("readExitKey: a malformed key, an unknown channel and an unreadable stdin are problems, never keys", () => {
	assert.deepEqual(readExitKey({ PI_EXIT_AUTH: "stdin" }, { drain: () => "" }), { key: null, problem: "malformed" });
	assert.deepEqual(readExitKey({ PI_EXIT_AUTH: "stdin" }, { drain: () => KEY.toUpperCase() }), { key: null, problem: "malformed" });
	assert.deepEqual(readExitKey({ PI_EXIT_AUTH: "stdin" }, { drain: () => `${KEY}0` }), { key: null, problem: "malformed" });
	assert.deepEqual(readExitKey({ PI_EXIT_AUTH: "file" }, { drain: () => KEY }), { key: null, problem: "unknown-channel" });
	assert.deepEqual(
		readExitKey({ PI_EXIT_AUTH: "stdin" }, {
			drain: () => {
				throw Object.assign(new Error("bad fd"), { code: "EBADF" });
			},
		}),
		{ key: null, problem: "unreadable" },
	);
});

test("drainStdin reads to EOF (so nothing stays in the pipe), keeps at most `max` bytes, and waits out EAGAIN", () => {
	const chunks = [Buffer.from("ab"), "EAGAIN", Buffer.from("cdef"), Buffer.from("gh")];
	let slept = 0;
	const read = (fd, buf) => {
		const next = chunks.shift();
		if (next === undefined) return 0;
		if (next === "EAGAIN") throw Object.assign(new Error("try again"), { code: "EAGAIN" });
		next.copy(buf);
		return next.length;
	};
	assert.equal(drainStdin({ read, max: 5, sleep: () => slept++ }), "abcde");
	assert.equal(chunks.length, 0, "every chunk was read, the ones past the cap included");
	assert.equal(slept, 1);
});

test("signExitLine puts an HMAC-SHA256 of the unsigned bytes last, keyed by the key's own characters", () => {
	const body = JSON.stringify({ event: "exit", jobId: "j", code: 0, tokens: { total: 1 } });
	const signed = signExitLine(body, KEY);
	const mac = createHmac("sha256", KEY).update(body).digest("hex");
	assert.equal(signed, `${body.slice(0, -1)},"auth":"${mac}"}`);
	assert.equal(exitLineMac(KEY, body), mac);
	assert.deepEqual(JSON.parse(signed), { ...JSON.parse(body), auth: mac });
});

test("the worker accepts the runner's signed line and nothing else: unsigned, wrong key, edited, or glued", () => {
	const body = JSON.stringify({ event: "exit", jobId: "j", code: 0, reason: "completed", tokens: { total: 5, cost: 0.5 } });
	const signed = signExitLine(body, KEY);
	assert.equal(authenticExitLines(`noise\n${signed}\n`, KEY), body);
	assert.equal(authenticExitLines(`${body}\n`, KEY), "", "an unsigned line");
	assert.equal(authenticExitLines(`${signExitLine(body, "f".repeat(64))}\n`, KEY), "", "a line signed with a key the tool made up");
	assert.equal(authenticExitLines(`${signed.replace('"total":5', '"total":0')}\n`, KEY), "", "an edited line");
	assert.equal(authenticExitLines(`partial write{"event":"exit","code":0${signed}\n`, KEY), body, "a genuine line glued to stray bytes, an anchor among them");
	assert.equal(authenticExitLines(`${signed}\n`, null), "", "no key, nothing authenticated");
	assert.equal(authenticExitLines(undefined, KEY), "");
});

test("createExitWriter writes one line only, signed when there is a key", () => {
	const out = [];
	const writer = createExitWriter({ key: KEY, jobId: "j", write: (s) => out.push(s), exit: () => assert.fail("no exit") });
	assert.equal(writer.writeExit({ code: 2, reason: "cost-cap" }), true);
	assert.equal(writer.writeExit({ code: 0, reason: "completed" }), false, "a second line is refused");
	assert.equal(out.length, 1);
	assert.equal(authenticExitLines(out[0], KEY), JSON.stringify({ event: "exit", jobId: "j", code: 2, reason: "cost-cap" }));
	const plain = [];
	createExitWriter({ key: null, jobId: "j", write: (s) => plain.push(s), exit: () => {} }).writeExit({ code: 0 });
	assert.equal(plain[0], `\n${JSON.stringify({ event: "exit", jobId: "j", code: 0 })}\n`, "no key: the unsigned line, byte for byte as before");
});

test("terminate writes a terminated line with the caller's counts and exits 143; after a line, it exits with that line's code", () => {
	const out = [];
	const exits = [];
	const writer = createExitWriter({ key: KEY, jobId: "j", write: (s) => out.push(s), exit: (c) => exits.push(c) });
	writer.terminate({ turns: 3, tokens: { total: 7 } });
	assert.deepEqual(exits, [EXIT_TERMINATED]);
	assert.deepEqual(JSON.parse(authenticExitLines(out.join(""), KEY)), { event: "exit", jobId: "j", code: 143, reason: "terminated", turns: 3, tokens: { total: 7 } });

	const out2 = [];
	const exits2 = [];
	const done = createExitWriter({ key: KEY, jobId: "j", write: (s) => out2.push(s), exit: (c) => exits2.push(c) });
	done.writeExit({ code: 0, reason: "completed" });
	done.terminate({ turns: 9 });
	assert.equal(out2.length, 1, "no second line after the decided one");
	assert.deepEqual(exits2, [0], "the process exits with the code its line said, so the container's code and the line agree");
});

test("the writer reads `resources` at write time, last of the fields and signed, and omits it when nothing was read (issue #596)", () => {
	const order = [];
	const used = { memPeak: 5, swapPeak: 0, oomKills: 0, memSomeUsec: null, memFullUsec: null, cpuUsec: 9, throttledUsec: 0, throttled: 0, pidsPeak: 3 };
	const out = [];
	const writer = createExitWriter({
		key: KEY,
		jobId: "j",
		write: (s) => {
			order.push("write");
			out.push(s);
		},
		exit: () => {},
		resources: () => {
			order.push("read");
			return used;
		},
	});
	assert.deepEqual(order, [], "not read when the writer is made: a peak read early would miss what the job did after");
	writer.writeExit({ code: 0, reason: "completed", turns: 1 });
	assert.deepEqual(order, ["read", "write"], "read once, just before the line is written");
	const body = authenticExitLines(out[0], KEY);
	assert.notEqual(body, "", "the block is inside the signed bytes");
	assert.deepEqual(Object.keys(JSON.parse(body)), ["event", "jobId", "code", "reason", "turns", "resources"], "last of the fields");
	assert.deepEqual(JSON.parse(body).resources, used);
	// The SIGTERM path goes through the same writer, so it carries the block too.
	const term = [];
	createExitWriter({ key: KEY, jobId: "j", write: (s) => term.push(s), exit: () => {}, resources: () => used }).terminate({ turns: 2 });
	assert.deepEqual(JSON.parse(authenticExitLines(term.join(""), KEY)).resources, used);
	// Nothing read, or a reader that throws: no key at all, so the line is byte-identical to one from before the field.
	for (const resources of [() => null, () => undefined, () => 7, () => { throw new Error("boom"); }]) {
		const plain = [];
		createExitWriter({ key: null, jobId: "j", write: (s) => plain.push(s), exit: () => {}, resources }).writeExit({ code: 0 });
		assert.equal(plain[0], `\n${JSON.stringify({ event: "exit", jobId: "j", code: 0 })}\n`);
	}
});

test("run-job.mjs hands the writer the cgroup reader, so every exit-line path carries `resources` (issue #596)", () => {
	const src = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	assert.match(src, /\n\t\tresources: \(\) => readCgroupUsage\(\),\n\t\}\);/);
	assert.match(src, /import \{ readCgroupUsage \} from "\.\/src\/cgroup-usage\.mjs";/);
});

test("run-job.mjs reads the key and installs the SIGTERM handler before main, and writes every exit line through the writer", () => {
	const src = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	const handler = src.indexOf('process.on("SIGTERM", () => {');
	// The meter's teardown (issue #500 part E's review) runs first, caught, so the line carries the final fold and is
	// written whatever the teardown did.
	assert.match(src, /process\.on\("SIGTERM", \(\) => \{\n\t\ttry \{\n\t\t\tfinishMeter\(\);\n\t\t\} catch \{\n[^}]*\}\n\t\texitWriter\.terminate\(\{ \.\.\.liveExitFields\(\), \.\.\.meteredExitFields\(\) \}\);\n\t\}\);/);
	const keyRead = src.indexOf("\texitKey = readExitKey(process.env);");
	const mainCall = src.indexOf("\n\tmain()");
	assert.ok(keyRead !== -1 && handler !== -1 && mainCall !== -1, "the key read, the handler and the main call are all there");
	assert.ok(keyRead < handler && handler < mainCall, "the key is read and the handler installed before main runs");
	assert.equal((src.match(/log\("exit"/g) ?? []).length, 0, "no exit line bypasses the writer, so none goes out unsigned");
	assert.match(src, /liveExitFields = \(\) => \(\{ turns: budget\.state\.turns, retryTurns: budget\.state\.retryTurns, session: /);
});

test("image entrypoint runs the runner under the exec-only node the Dockerfile installs (issue #545)", () => {
	const entrypoint = readFileSync(new URL("../../entrypoint.sh", import.meta.url), "utf8");
	const dockerfile = readFileSync(new URL("../../Dockerfile", import.meta.url), "utf8");
	// Issue #596: the entrypoint starts the supervisor, which holds the key too, under the same exec-only node and with
	// --disable-sigusr1, and it starts the runner the same way in turn (src/supervise.mjs RUNNER_NODE, RUNNER_NODE_FLAGS
	// and RUNNER_SCRIPT, pinned in supervise.test.mjs).
	// Issue #730: the entrypoint picks the node from PI_RUNNER_OBSERVABLE, defaulting to the exec-only one; the supervisor
	// (supervise.mjs runnerNodeFor) picks the runner's from the same variable.
	assert.match(entrypoint, /\n""\) node=\/opt\/pi-dispatch\/runner-node ;;\n/);
	assert.match(entrypoint, /\n1\) node=\/opt\/pi-dispatch\/runner-observable ;;\n/);
	assert.match(entrypoint, /\nexec "\$node" --disable-sigusr1 \/app\/image\/runner\/supervise\.mjs\n/);
	assert.match(dockerfile, /\nRUN install -o root -g root -m 0711 \/usr\/local\/bin\/node \/opt\/pi-dispatch\/runner-node\n/);
	assert.match(dockerfile, /\nRUN install -o root -g root -m 0755 \/usr\/local\/bin\/node \/opt\/pi-dispatch\/runner-observable\n/, "issue #730: the readable copy for the OpenShell venues");
	assert.ok(dockerfile.indexOf("runner-node") < dockerfile.indexOf("chmod -R a-w /opt/pi-dispatch"), "installed before /opt/pi-dispatch is made read-only");
});

/** Run the harness: key on stdin, wait for its tool child to forge, then stop it the way `docker stop` does. */
function runHarness({ key, bigField = 0 }) {
	return new Promise((resolve, reject) => {
		const env = { ...process.env };
		delete env.PI_EXIT_AUTH;
		if (key) env.PI_EXIT_AUTH = "stdin";
		if (bigField > 0) env.HARNESS_BIG_FIELD = String(bigField);
		const child = spawn(process.execPath, [new URL("./fixtures/exit-harness.mjs", import.meta.url).pathname], { stdio: ["pipe", "pipe", "pipe"], env });
		child.stdin.end(key ? `${key}\n` : "");
		let out = "";
		let stopped = false;
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			reject(new Error(`harness never became ready: ${out}`));
		}, 15_000);
		child.stdout.on("data", (d) => {
			out += d;
			if (!stopped && out.includes('"event":"ready"')) {
				stopped = true;
				child.kill("SIGTERM");
			}
		});
		child.on("close", (code, signal) => {
			clearTimeout(timer);
			resolve({ out, code, signal });
		});
	});
}

test("a tool child's forged exit lines are never read, and SIGTERM still yields the runner's real, signed line (issue #545)", async () => {
	const { out, code, signal } = await runHarness({ key: KEY });
	assert.equal(signal, null, "the handler ran: the process exited, it was not killed by the signal");
	assert.equal(code, 143);
	assert.equal((out.match(/"event":"exit"/g) ?? []).length, 3, "two forged lines from the tool, then the runner's own");
	const sink = makeLogSink({ logsDir: "/nonexistent", enabled: false, fs: { mkdirSync() {} } })("harness-1", { exitKey: KEY });
	sink.write(out);
	const read = await sink.close();
	assert.equal(read.exitAuth, "verified");
	assert.equal(read.exitLineCode, 143, "the line read is the runner's, whose code matches the process's");
	assert.equal(read.tokens.total, 1000, "the meter's real count, not the forged zero");
	assert.equal(read.tokens.cost, 1.8);
	assert.equal(read.turns, 2);
});

test("old-image compatibility: without a key the harness writes an unsigned line, and a keyless read takes the last line as before", async () => {
	const { out, code } = await runHarness({ key: null });
	assert.equal(code, 143);
	const own = out.split("\n").find((line) => line.includes('"input":900'));
	assert.ok(own && !own.includes('"auth"'), "the runner's own line is unsigned when no key was handed over");
	const sink = makeLogSink({ logsDir: "/nonexistent", enabled: false, fs: { mkdirSync() {} } })("harness-1");
	sink.write(out);
	const read = await sink.close();
	assert.equal("exitAuth" in read, false, "no key issued, so nothing is verified and nothing is required");
	assert.equal(read.tokens.total, 1000, "with the SIGTERM handler the runner's line is last even unsigned");
});

test("writeAllSync writes every byte through short writes and a full pipe's EAGAIN", () => {
	const got = [];
	let calls = 0;
	const write = (fd, buf, off, len) => {
		calls++;
		if (calls === 2) throw Object.assign(new Error("full"), { code: "EAGAIN" });
		const n = Math.min(len, 3);
		got.push(buf.subarray(off, off + n).toString());
		return n;
	};
	let slept = 0;
	writeAllSync(1, "abcdefgh", { write, sleep: () => slept++ });
	assert.equal(got.join(""), "abcdefgh");
	assert.equal(slept, 1);
	assert.throws(() => writeAllSync(1, "x", { write: () => { throw Object.assign(new Error("gone"), { code: "EPIPE" }); } }), /gone/);
});

test("a large exit line written on SIGTERM and exited on at once arrives whole and verified (PR #555's review)", async () => {
	const size = 1024 * 1024;
	const { out, code } = await runHarness({ key: KEY, bigField: size });
	assert.equal(code, 143);
	const verified = authenticExitLines(out, KEY);
	assert.notEqual(verified, "", "the signed line arrived whole: a truncated tail would fail its MAC");
	assert.equal(JSON.parse(verified).padding.length, size);
});

test("run-job.mjs writes the exit line synchronously to fd 1", () => {
	const src = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	// Issue #686: the transcript mirror's final drain runs first (stderr, never fd 1), then the line, synchronously.
	assert.match(src, /\n\t\twrite: \(line, \{ more = false \} = \{\}\) => \{\n(?:\t{3}(?:if \(!more\) )?transcriptMirror\?\.[a-z]+\(\);\n)*\t{3}writeAllSync\(1, line\);\n\t\t\},\n/);
});

test("readExitKey: PI_EXIT_AUTH=stdin-frames takes frame 1's key and how many bytes it took, never draining to EOF (#686)", () => {
	const got = readExitKey({ PI_EXIT_AUTH: "stdin-frames" }, { drain: () => assert.fail("never drained"), readFrame: () => ({ key: KEY, problem: null, bytes: Buffer.alloc(88) }) });
	assert.deepEqual(got, { key: KEY, problem: null, frames: true, consumed: 88 });
	assert.deepEqual(readExitKey({ PI_EXIT_AUTH: "stdin-frames" }, { readFrame: () => ({ key: null, problem: "malformed", bytes: Buffer.alloc(2) }) }), { key: null, problem: "malformed", frames: true, consumed: 2 });
	assert.deepEqual(readExitKey({ PI_EXIT_AUTH: "stdin-frames" }, { readFrame: () => { throw new Error("x"); } }), { key: null, problem: "unreadable", frames: true, consumed: 0 });
	assert.deepEqual(readExitKey({ PI_EXIT_AUTH: "stdin-lines" }), { key: null, problem: "unknown-channel" }, "any other value is still unknown");
});

test("a noted fact is on the line however the run ends, and a field the line itself sets wins (issue #796)", () => {
	const lines = (act) => {
		const out = [];
		const writer = createExitWriter({ jobId: "j", write: (s) => out.push(s), exit: () => {} });
		act(writer);
		return JSON.parse(out.join("").trim());
	};
	assert.equal(lines((w) => { w.note({ canaryLoad: "loaded" }); w.writeExit({ code: 0, reason: "completed" }); }).canaryLoad, "loaded");
	assert.equal(lines((w) => { w.note({ canaryLoad: "failed" }); w.terminate(); }).canaryLoad, "failed", "also on the SIGTERM path");
	assert.equal(Object.hasOwn(lines((w) => w.writeExit({ code: 0, reason: "completed" })), "canaryLoad"), false, "nothing noted, nothing said: a line stays what it was");
	assert.equal(lines((w) => { w.note({ code: 9 }); w.writeExit({ code: 0, reason: "completed" }); }).code, 0);
});

// ---- issue #800: one line, always inside the worker's tail, and always verifying ----

const LONGEST_RESOURCES = Object.fromEntries(RESOURCE_KEYS.map((key) => [key, Number.MAX_SAFE_INTEGER]));
/** The longest PI_JOB_ID the old 6 KiB test measures with. A real one can be longer: see the budget test below. */
const JOB_ID = "repeat:very-long-schedule-name:1767225600000";
/** The longest a cron trigger's id makes a job id: `pi-job-repeat_<176 characters>_<millis>`, worker/src/triggers.mjs CRON_ID_MAX. */
const LONGEST_JOB_ID = `pi-job-repeat_${"x".repeat(176)}_1767225600000`;

/**
 * Every field a decided line can carry at once, each at its largest: the old test's fields (the maximal ledger, the
 * context block, the longest session reason) plus the four it leaves out (modelRoles, steer, recovery, providerFailure),
 * and a provider error of the worst kind already through capExitMessage.
 */
function worstFields(message = `403 ${"\u0001".repeat(16000)}`) {
	const wide = (prefix, i) => `${prefix}-${i}`.padEnd(64, "x");
	const N = 99_999_999;
	const row = (provider, model) => ({ provider, model, calls: N, input: N, output: N, cacheRead: N, cacheWrite: N, cacheWrite1h: N, reasoning: N, total: N, cost: 99_999.99, unpriced: N, providerBilled: N });
	const reason = [...RUNNER_POLICY_REASONS].reduce((a, b) => (b.length > a.length ? b : a));
	return {
		...capExitMessage({ code: 2, reason, message }),
		turns: 4096,
		retryTurns: 4096,
		modelRoles: { refusals: Array.from({ length: 8 }, () => ({ agentHash: "a".repeat(64), reason: "invalid-arguments" })) },
		// `costNotional` (issue #1008) as wide as a float sum of dollars prints: 17 characters, as a real one measured; and
		// `allowanceMicros` at its largest, the most `run.maxSubscriptionUsd` accepts ($1,000,000), 13 digits. Every other key
		// at N, issue #1055's `turnsWarned` and `timeWarned` too (0 or 1 as written), like `costWarned`: a bound, not a run.
		tokens: Object.fromEntries(TOKEN_KEYS.map((key) => [key, key === "metered" ? true : key === "cost" ? 99_999.99 : key === "costNotional" ? 99_382.71604992478 : key === "allowanceMicros" ? 1_000_000_000_000 : N])),
		usage: { v: 1, piAi: "88.88.88", truncated: 1, models: [...Array.from({ length: 8 }, (_, i) => row(wide("provider", i), wide("model", i))), row("other", "other")] },
		context: { tokens: N, window: N },
		session: { resumed: false, reason: "resume-chain-too-long" },
		replaySafe: false,
		toolsStarted: true,
		// The longest closed code (issue #960 added a ChatGPT workplace limit that is the longest).
		providerFailure: { kind: "quota-exhausted", resetAt: 253402300799999, subscriptionCode: [...SUBSCRIPTION_QUOTA_CODES].reduce((a, b) => (b.length > a.length ? b : a)), subscriptionProvider: "anthropic" },
		// Issue #1606. A line has it beside `providerFailure` for a used-up balance only, whose failure has no code: this is more than one can carry.
		providerRefusal: "balance-exhausted",
		refusedCalls: N,
		recovery: { orphans: N, replayed: N, interrupted: N, notStarted: N },
		steer: { delivered: N, pending: N, deliveredIds: Array.from({ length: 16 }, () => "a".repeat(32)) },
	};
}
function writeOne(fields, options = {}) {
	const out = [];
	const writer = createExitWriter({ key: KEY, jobId: JOB_ID, write: (s) => out.push(s), exit: () => {}, resources: () => LONGEST_RESOURCES, ...options });
	writer.writeExit(fields);
	assert.equal(out.length, 1);
	return out[0];
}
/** Through the worker's real sink, in the chunks a pipe hands over, with the `.log` off. */
async function throughSink(text, { chunk = 4096, exitKey = KEY } = {}) {
	const sink = makeLogSink({ logsDir: "/nonexistent", enabled: false, fs: { mkdirSync() {} } })("exit-line", { exitKey });
	const bytes = Buffer.from(text, "utf8");
	for (let at = 0; at < bytes.length; at += chunk) sink.write(bytes.subarray(at, at + chunk));
	return sink.close();
}

test("the tail this budget is measured against is the worker's: a signed line of exactly 8192 characters verifies through the real sink, and one more does not", async () => {
	const padded = (size) => {
		const empty = `${signExitLine(JSON.stringify({ event: "exit", code: 0, reason: "stop", p: "" }), KEY)}\n`.length;
		return `${signExitLine(JSON.stringify({ event: "exit", code: 0, reason: "stop", p: "p".repeat(size - empty) }), KEY)}\n`;
	};
	const noise = "x".repeat(4000);
	assert.equal(padded(EXIT_TAIL_BYTES).length, EXIT_TAIL_BYTES);
	assert.equal((await throughSink(`${noise}\n${padded(EXIT_TAIL_BYTES)}`)).exitAuth, "verified");
	assert.equal((await throughSink(`${noise}\n${padded(EXIT_TAIL_BYTES + 1)}`)).exitAuth, "unverified", "its head left the tail, so the MAC cannot verify");
});

test("the supervisor's longest line is the 480 this budget sets aside, plus its job id, measured on the real writer", () => {
	const lengths = [];
	for (const [signal, oomKills] of [["SIGKILL", 1], ["SIGTERM", 0], ["SIGSTKFLT", 0], ["SIGVTALRM", 0]]) {
		const verdict = deathFields(signal, { oomKills });
		const line = writeOne({ code: verdict.code, reason: verdict.reason, ...(verdict.signal ? { signal: verdict.signal } : {}), by: BY_SUPERVISOR }, { jobId: "" });
		lengths.push(Buffer.byteLength(line));
	}
	assert.equal(Math.max(...lengths), SUPERVISOR_LINE_BYTES, `the lines were ${lengths}`);
	// The arithmetic the constant states: 8192 less the supervisor's line at a 44-character id, less 20 to spare.
	assert.equal(SUPERVISOR_LINE_BYTES + JOB_ID.length, 524);
	assert.equal(EXIT_TAIL_BYTES - 524 - 20, EXIT_LINE_MAX_BYTES);
});

test("the budget shrinks with a job id past 64 characters, so the pair still fits", () => {
	assert.equal(exitLineMaxBytes(JOB_ID), EXIT_LINE_MAX_BYTES);
	assert.equal(exitLineMaxBytes("x".repeat(64)), EXIT_LINE_MAX_BYTES);
	assert.equal(exitLineMaxBytes("x".repeat(65)), EXIT_LINE_MAX_BYTES - 1);
	assert.equal(exitLineMaxBytes(LONGEST_JOB_ID), EXIT_TAIL_BYTES - SUPERVISOR_LINE_BYTES - LONGEST_JOB_ID.length);
	assert.equal(exitLineMaxBytes(undefined), EXIT_LINE_MAX_BYTES);
});

test("exitLineJson is pure ASCII and JSON.parse reads back the same value, quotes, backslashes and astral characters included", () => {
	const value = { message: 'caf\u00e9 \u201cquoted\u201d \\ "plain" \u2028 \ud83d\ude00 \ud83d alone', "k\u00e9y": ["\u0400"] };
	const text = exitLineJson(value);
	assert.match(text, /^[\x00-\x7f]*$/);
	assert.deepEqual(JSON.parse(text), value);
	assert.equal(exitLineJson({ a: "plain", n: 1 }), JSON.stringify({ a: "plain", n: 1 }), "an ASCII line is byte-identical to what it always was");
});

test("the premise: a raw non-ASCII line split inside a character by the sink's chunks fails its MAC", async () => {
	const body = JSON.stringify({ event: "exit", jobId: "j", code: 2, reason: "error", message: "\u201c".repeat(4000) });
	const signed = `\n${signExitLine(body, KEY)}\n`;
	assert.equal((await throughSink(signed)).exitAuth, "unverified", "one chunk boundary falls inside a three-byte character");
	assert.equal((await throughSink(signed, { chunk: 1 << 20 })).exitAuth, "verified", "the same line in one chunk verifies, so the split is what broke it");
});

test("a non-ASCII message cut into 4 KiB chunks verifies through the worker's real sink, for each chunk offset", async () => {
	const line = writeOne({ code: 2, reason: "cost-cap", message: "\u201cnot allowed\u201d \ud83d\ude00 ".repeat(30) });
	assert.match(line, /^[\x00-\x7f]*$/, "nothing a chunk boundary can split");
	assert.deepEqual(JSON.parse(authenticExitLines(line, KEY)).message.slice(0, 2), ["\u201c", "n"].join(""));
	for (const noise of [0, 1, 2, 3, 4093, 4094, 4095]) {
		const read = await throughSink(`${"n".repeat(noise)}${line}`);
		assert.equal(read.exitAuth, "verified", `after ${noise} bytes of noise`);
		assert.equal(read.exitLineCode, 2);
		assert.equal(read.exitReason, "cost-cap");
	}
});

test("the numbers INT-RUNNER-EXIT-CODE-PROTOCOL states are measured here: every field together, and with the supervisor's line after it", () => {
	// `error` because providerFailure rides only that reason, so this is the largest line a run can really write. A
	// new field moves these, and the spec's sentence with them.
	const fields = { ...worstFields(), reason: "error" };
	const line = `\n${signExitLine(JSON.stringify({ event: "exit", jobId: JOB_ID, ...fields, resources: LONGEST_RESOURCES }), KEY)}\n`;
	assert.equal(line.length, 8460);
	const withSupervisor = line.length + SUPERVISOR_LINE_BYTES + JOB_ID.length;
	assert.equal(withSupervisor, 8984);
	assert.ok(withSupervisor > EXIT_TAIL_BYTES);
	const spec = readFileSync(new URL("../../../specs/interfaces.md", import.meta.url), "utf8");
	const section = spec.slice(spec.indexOf("**The whole line has a limit of its own (issue #800)"), spec.indexOf("**The job user cannot read its own inputs (issue #341)**"));
	for (const number of [line.length, withSupervisor, EXIT_LINE_MAX_BYTES]) assert.ok(section.includes(String(number)) || section.includes(number.toLocaleString("en-US")), `the spec does not say ${number}`);
	assert.ok(section.includes(`\`EXIT_LINE_LOADED_MAX_BYTES\`, ${EXIT_LINE_LOADED_MAX_BYTES.toLocaleString("en-US")} bytes`), "the spec names the lower limit");
});

test("a maximal line stays at or under 7,648 bytes and verifies, with the code, the reason and the money intact", async () => {
	const fields = worstFields();
	const uncut = `\n${signExitLine(JSON.stringify({ event: "exit", jobId: JOB_ID, ...fields, resources: LONGEST_RESOURCES }), KEY)}\n`;
	assert.ok(uncut.length > EXIT_LINE_MAX_BYTES, `the premise: this line is ${uncut.length} before the writer fits it`);
	assert.ok(uncut.length + SUPERVISOR_LINE_BYTES + JOB_ID.length > EXIT_TAIL_BYTES, "and with the supervisor's line it would have left the tail");
	const line = writeOne(fields);
	assert.ok(Buffer.byteLength(line) <= EXIT_LINE_MAX_BYTES, `the line is ${Buffer.byteLength(line)} bytes`);
	assert.equal(Buffer.byteLength(line), line.length, "ASCII, so the tail's characters are its bytes");
	const read = await throughSink(line);
	assert.equal(read.exitAuth, "verified");
	assert.equal(read.exitLineCode, fields.code);
	assert.equal(read.exitReason, fields.reason);
	assert.equal(read.tokens.total, 99_999_999);
	const parsed = JSON.parse(authenticExitLines(line, KEY));
	assert.deepEqual(parsed.steer, fields.steer, "every other field survives whole: only the message was cut");
	assert.deepEqual(parsed.providerFailure, fields.providerFailure, "the longest quota code is signed whole");
	assert.deepEqual(parsed.usage.models.length, 9);
	// Issue #985: its other fields alone pass 6 KiB, so the message keeps its head, 256 bytes as written, while the line
	// stays under 7 KiB (messageRoom): the numbers INT-RUNNER-EXIT-CODE-PROTOCOL states.
	assert.match(parsed.message, /^403 [\s\S]*\.\.\. \[truncated \d+ chars\]$/);
	assert.ok(exitLineJson(parsed.message).length - 2 <= EXIT_MESSAGE_FLOOR_BYTES);
	assert.ok(exitLineJson(parsed.message).length - 2 > EXIT_MESSAGE_FLOOR_BYTES - 6, "the floor, spent");
	assert.equal(Buffer.byteLength(line), 7010);
	assert.equal(Buffer.byteLength(line) + SUPERVISOR_LINE_BYTES + JOB_ID.length, 7534, "inside the tail with the supervisor's line, 658 bytes to spare");
});

test("issue #985: the message's room is the line's own, a 256-byte head while the line stays under 7 KiB, and past that the marker alone, never an empty message while the marker fits", () => {
	assert.deepEqual([1000, 4500, 6000, 6400, 7000, 7300].map(messageRoom), [2048, 1644, 256, 256, 168, -132], "min(2048, max(6144 - base, min(256, 7168 - base)))");
	const message = "m".repeat(1700);
	const sized = (pad, maxBytes = EXIT_LINE_MAX_BYTES) => bodyOf(writeOne({ code: 2, reason: "error", message, pad: "p".repeat(pad) }, { maxBytes, resources: () => null }));
	const base = bytesOf(writeOne({ code: 2, reason: "error", message: "", pad: "" }, { resources: () => null }));
	assert.equal(sized(0).message, message, "few keys: the whole ceiling");
	assert.equal(sized(7300 - base).message, `... [truncated ${message.length} chars]`, "a base past 7 KiB: the marker alone");
	assert.equal(sized(7300 - base, 7300 + 10).message, "", "and when even that would pass the hard cap, nothing");
});

test("a message of non-ASCII characters, which capExitMessage counts as one each and the line spells in six, is cut to fit on a whole code point", async () => {
	const message = "\ud83d\ude00\u201c".repeat(4000);
	const fields = capExitMessage({ code: 2, reason: "error", message });
	assert.ok(fields.message.length > 1000);
	const line = writeOne(fields);
	assert.ok(Buffer.byteLength(line) < EXIT_LINE_WITH_MESSAGE_MAX_BYTES, "held to its own 2 KiB first, inside the line's 6 KiB");
	assert.ok(Buffer.byteLength(line) <= EXIT_LINE_MAX_BYTES);
	assert.equal((await throughSink(line)).exitAuth, "verified");
	const parsed = JSON.parse(authenticExitLines(line, KEY));
	assert.doesNotMatch(parsed.message, /[\ud800-\udbff](?![\udc00-\udfff])/, "no half of a surrogate pair is left at the cut");
	assert.match(parsed.message, /\[truncated \d+ chars\]$/);
});

test("at the budget's edge: a line that fits is untouched, and one byte over cuts the message to fit exactly or less", () => {
	const sized = (extra) => {
		const fields = { code: 2, reason: "error", message: "m".repeat(extra) };
		return { fields, line: writeOne(fields, { maxBytes: 600, resources: () => null }) };
	};
	const base = writeOne({ code: 2, reason: "error", message: "" }, { maxBytes: 600, resources: () => null });
	const room = 600 - Buffer.byteLength(base);
	const fits = sized(room);
	assert.equal(JSON.parse(authenticExitLines(fits.line, KEY)).message, fits.fields.message);
	assert.equal(Buffer.byteLength(fits.line), 600);
	const over = sized(room + 1);
	const cut = JSON.parse(authenticExitLines(over.line, KEY)).message;
	assert.notEqual(cut, over.fields.message);
	assert.match(cut, /^m+\.\.\. \[truncated \d+ chars\]$/);
	assert.ok(Buffer.byteLength(over.line) <= 600);
	assert.equal(/truncated (\d+)/.exec(cut)[1], String(over.fields.message.length - cut.indexOf(".")), "the marker counts what it took");
});

test("a room too small for the marker leaves an empty message, and a line with nothing left to cut keeps its verdict and its money, marked", () => {
	const noMessage = writeOne({ code: 2, reason: "error", message: "m".repeat(500) }, { maxBytes: 150 + JOB_ID.length, resources: () => null });
	const body = JSON.parse(authenticExitLines(noMessage, KEY));
	assert.equal(body.message, "");
	assert.ok(Buffer.byteLength(noMessage) <= 150 + JOB_ID.length);
	// A field no one bounded, past the whole budget: without a message to cut, only the last resort can still verify.
	const huge = writeOne({ code: 1, reason: "error", tokens: { total: 7, cost: 0.5 }, why: "over-cap", usage: { models: "u".repeat(20000) } });
	assert.ok(Buffer.byteLength(huge) <= EXIT_LINE_MAX_BYTES);
	assert.deepEqual(JSON.parse(authenticExitLines(huge, KEY)), { event: "exit", jobId: JOB_ID, code: 1, reason: "error", why: "over-cap", tokens: { total: 7, cost: 0.5 }, lineCut: true });
	const withMessage = writeOne({ code: 1, reason: "error", message: "m", usage: { models: "u".repeat(20000) } });
	assert.deepEqual(JSON.parse(authenticExitLines(withMessage, KEY)), { event: "exit", jobId: JOB_ID, code: 1, reason: "error", lineCut: true }, "the message is not worth keeping over a line that verifies");
});

test("a runner line at the budget plus the supervisor's line fits the tail: the runner's line verifies and decides, for the longest job id too", async () => {
	for (const jobId of [JOB_ID, "y".repeat(63), LONGEST_JOB_ID]) {
		const runner = writeOne(worstFields(), { jobId });
		assert.ok(Buffer.byteLength(runner) <= exitLineMaxBytes(jobId));
		const verdict = deathFields("SIGKILL", { oomKills: 1 });
		const supervisor = writeOne({ code: verdict.code, reason: verdict.reason, signal: verdict.signal, by: BY_SUPERVISOR }, { jobId });
		assert.equal(Buffer.byteLength(supervisor), SUPERVISOR_LINE_BYTES + jobId.length);
		assert.ok(Buffer.byteLength(runner) + Buffer.byteLength(supervisor) <= EXIT_TAIL_BYTES, jobId);
		const read = await throughSink(`${"agent noise\n".repeat(900)}${runner}${supervisor}`);
		assert.equal(read.exitAuth, "verified", jobId);
		assert.equal(read.exitLineCode, worstFields().code, "the runner's own line decides, not the supervisor's");
		assert.equal(read.tokens.total, 99_999_999, "with the tokens the supervisor never has");
		assert.equal(read.exitOomKilled, undefined);
	}
});

test("an older worker's read: the fields it knows parse off a fitted line as they always did, keyed or not", async () => {
	const line = writeOne(worstFields("\u201c".repeat(9000)), { key: null });
	const read = await throughSink(line, { exitKey: null });
	assert.equal("exitAuth" in read, false);
	assert.equal(read.exitLineCode, 2);
	assert.equal(read.tokens.total, 99_999_999);
	assert.ok(Buffer.byteLength(line) <= EXIT_LINE_MAX_BYTES, "the unsigned line is held to the same budget");
});

// ---- issue #800: the largest form of `loaded` that fits, then the message, then the field itself ----

/** The field as run-job.mjs notes it, small enough to tell its forms apart by eye and big enough to differ. */
const NOTED_LOADED = buildLoaded({
	at: "ready",
	pi: "1.5.0",
	roots: { packages: ["/opt/pi-global/packages/lint"], jobPi: "/job/pi", triggerSkills: "/job/trigger-skills", overlay: "/opt/pi-global", workspace: "/workspace" },
	flow: "deep",
	skills: [{ name: "deep", filePath: "/job/pi/skills/deep/SKILL.md" }],
	extensions: ["/opt/pi-global/extensions/git-guard.js"],
	tools: [{ name: "lint_run", path: "/opt/pi-global/packages/lint/ext.js" }, { name: "read", path: "builtin:read" }],
	active: ["read", "lint_run"],
	ownNames: ["read"],
	mcp: [["connected", 12]],
});
function linedWith(fields, { loaded = NOTED_LOADED, maxBytes = Number.POSITIVE_INFINITY, note = true, key = KEY } = {}) {
	const out = [];
	const writer = createExitWriter({ key, jobId: "j", write: (s) => out.push(s), exit: () => {}, maxBytes });
	if (note) writer.note({ loaded });
	writer.writeExit(fields);
	return out[0];
}
const bodyOf = (line, key = KEY) => JSON.parse(authenticExitLines(line, key));
const bytesOf = (line) => Buffer.byteLength(line, "utf8");

test("a noted `loaded` rides the line whole when it fits, under the same signature, and a read through the sink is unbothered by it", async () => {
	const line = linedWith({ code: 0, reason: "stop", tokens: { total: 1 } });
	const body = bodyOf(line);
	assert.deepEqual(body.loaded, NOTED_LOADED);
	assert.equal(body.loaded.cut.form, "full");
	const read = await throughSink(line);
	assert.equal(read.exitAuth, "verified");
	assert.equal(read.exitLineCode, 0);
	assert.equal(read.tokens.total, 1);
});

test("`loaded` rides every path a run can end on: the decided line, the catch line, the classifier's and SIGTERM's", () => {
	const terminated = [];
	const writer = createExitWriter({ key: KEY, jobId: "j", write: (s) => terminated.push(s), exit: () => {} });
	writer.note({ loaded: NOTED_LOADED });
	writer.terminate({ turns: 1 });
	assert.equal(bodyOf(terminated[0]).loaded.at, "ready", "SIGTERM");
	assert.equal(bodyOf(terminated[0]).reason, "terminated");
	assert.equal(bodyOf(linedWith({ code: 2, reason: "config", message: "refused" })).loaded.at, "ready", "the catch line's shape");
	assert.equal(bodyOf(linedWith({ code: 0, reason: "stop", turns: 0, retryTurns: 0, toolsStarted: 0, replaySafe: false })).loaded.at, "ready", "the classifier's shape");
	const src = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	assert.equal(src.match(/exitWriter\.note\(\{ loaded/g)?.length, 1);
	// The other such write says that a model was asked while the job loads (issue #1864), and is no exit line.
	const writes = src.match(/\bwriteAllSync\(.*/g) ?? [];
	assert.deepEqual([writes.length, writes.filter((write) => !write.includes('event: "model_asked"')).length], [2, 1], "one write of an exit line, inside the one writer: none skips what is noted");
});

test("the supervisor's own line names no `loaded`: its writer notes nothing, which is how the worker can tell the runner never said", async () => {
	const src = readFileSync(new URL("../src/supervise.mjs", import.meta.url), "utf8");
	assert.doesNotMatch(src, /\.note\(/);
});

test("which form is chosen at each boundary: full, compact, minimal, then the message, then the field, then the last resort", () => {
	const message = "m".repeat(400);
	const fields = { code: 2, reason: "error", message, tokens: { total: 7 } };
	const [, compactForm, minimalForm] = fitLoaded(NOTED_LOADED);
	const size = (form, messageText = message) => bytesOf(`\n${signExitLine(JSON.stringify({ event: "exit", jobId: "j", ...(form ? { loaded: form } : { loadedCut: true }), ...fields, message: messageText }), KEY)}\n`);
	const sizes = { full: size(NOTED_LOADED), compact: size(compactForm), minimal: size(minimalForm), minimalBare: size(minimalForm, ""), none: size(null), noneBare: size(null, "") };
	assert.ok(sizes.full > sizes.compact && sizes.compact > sizes.minimal && sizes.minimal > sizes.minimalBare, JSON.stringify(sizes));
	const at = (maxBytes) => bodyOf(linedWith(fields, { maxBytes }));
	const formAt = (maxBytes) => at(maxBytes).loaded?.cut.form ?? null;

	assert.equal(formAt(sizes.full), "full", "exactly fits");
	assert.equal(formAt(sizes.full - 1), "compact");
	assert.equal(at(sizes.full - 1).message, message, "the message is whole while a form still gives way");
	assert.equal(formAt(sizes.compact), "compact");
	assert.equal(formAt(sizes.compact - 1), "minimal");
	assert.equal(formAt(sizes.minimal), "minimal");
	assert.equal(at(sizes.minimal).message, message);

	const cut = at(sizes.minimal - 1);
	assert.equal(cut.loaded.cut.form, "minimal", "one byte under: the smallest form stays and the message pays");
	assert.match(cut.message, /^m+\.\.\. \[truncated \d+ chars\]$/);
	assert.equal(at(sizes.minimalBare).message, "", "down to nothing before the field goes");
	assert.equal(at(sizes.minimalBare).loaded.cut.form, "minimal");

	const dropped = at(sizes.minimalBare - 1);
	assert.equal(Object.hasOwn(dropped, "loaded"), false, "no room for even its smallest form: the field goes");
	assert.equal(dropped.loadedCut, true, "and says so, so it never reads like an older image's silence");
	assert.ok(dropped.message.length > 0, "and the message gets what that freed");
	assert.deepEqual(at(sizes.noneBare), { event: "exit", jobId: "j", code: 2, reason: "error", message: "", tokens: { total: 7 }, loadedCut: true });
	// The last resort drops what is not the settlement's, and this line holds nothing else to drop, so it is no smaller than the bare line above.
	assert.deepEqual(at(sizes.noneBare - 1), { event: "exit", code: 2, lineCut: true, loadedCut: true }, "the smallest line, which still verifies");
	for (const maxBytes of [sizes.full, sizes.full - 1, sizes.compact - 1, sizes.minimal - 1, sizes.minimalBare, sizes.minimalBare - 1, sizes.noneBare]) {
		assert.ok(bytesOf(linedWith(fields, { maxBytes })) <= maxBytes, `the line is held to ${maxBytes}`);
	}
});

test("a line with no message goes straight from the smallest form to no field", () => {
	const fields = { code: 0, reason: "stop", tokens: { total: 7 } };
	const [, , minimalForm] = fitLoaded(NOTED_LOADED);
	const minimal = bytesOf(`\n${signExitLine(JSON.stringify({ event: "exit", jobId: "j", loaded: minimalForm, ...fields }), KEY)}\n`);
	assert.equal(bodyOf(linedWith(fields, { maxBytes: minimal })).loaded.cut.form, "minimal");
	assert.equal(Object.hasOwn(bodyOf(linedWith(fields, { maxBytes: minimal - 1 })), "loaded"), false);
	assert.equal(Object.hasOwn(bodyOf(linedWith(fields, { maxBytes: minimal - 1 })), "lineCut"), false, "the verdict's fields all still fit");
});

test("the worst line has no room for even the smallest form beside the lower limit: it says so, and the verdict and the money stay under the hard cap", async () => {
	const fields = worstFields();
	const out = [];
	const writer = createExitWriter({ key: KEY, jobId: JOB_ID, write: (s) => out.push(s), exit: () => {}, resources: () => LONGEST_RESOURCES });
	writer.note({ loaded: maximalLoaded() });
	writer.writeExit(fields);
	const line = out[0];
	assert.ok(bytesOf(line) <= EXIT_LINE_MAX_BYTES, `the line is ${bytesOf(line)} bytes`);
	assert.ok(bytesOf(line) > EXIT_LINE_LOADED_MAX_BYTES, "the premise: this line is past the lower limit with nothing of `loaded` on it");
	const body = bodyOf(line);
	assert.equal(Object.hasOwn(body, "loaded"), false, "so a form of it could only have made that longer");
	assert.equal(body.loadedCut, true);
	assert.equal(body.code, fields.code);
	assert.deepEqual(body.tokens, fields.tokens);
	assert.deepEqual(body.usage, fields.usage);
	assert.deepEqual(body.resources, LONGEST_RESOURCES);
	assert.match(body.message, /\[truncated \d+ chars\]$/, "issue #985: past 6 KiB without it, the message keeps its 256-byte head");
	const read = await throughSink(`${"agent noise\n".repeat(900)}${line}`);
	assert.equal(read.exitAuth, "verified");
	assert.equal(read.tokens.total, 99_999_999);
});

/** One model, a provider's HTML error through capExitMessage: what a failed run really writes beside what it loaded. */
function everydayFields() {
	const message = `403 ${'<p class="x">Forbidden.</p>\n'.repeat(600)}`;
	return { ...capExitMessage({ code: 2, reason: "provider-auth-refused", message }), turns: 4, retryTurns: 0, tokens: Object.fromEntries(TOKEN_KEYS.map((key) => [key, key === "metered" ? true : 99_999])), usage: { v: 1, piAi: "1.5.0", models: [{ provider: "anthropic", model: "claude-sonnet-4-5-20250929", calls: 9, input: 99_999, output: 99_999, cacheRead: 99_999, cacheWrite: 99_999, cacheWrite1h: 0, reasoning: 0, total: 99_999, cost: 12.5, unpriced: 0, providerBilled: 0 }] }, session: { resumed: false, reason: "absent" }, replaySafe: false, toolsStarted: 1 };
}
function linedAtBudget(fields, loaded, resources = LONGEST_RESOURCES) {
	const out = [];
	const writer = createExitWriter({ key: KEY, jobId: JOB_ID, write: (s) => out.push(s), exit: () => {}, resources: () => resources });
	writer.note({ loaded });
	writer.writeExit(fields);
	return out[0];
}

test("an everyday line keeps the largest field whole: five packages, three overlay extensions, two servers, one model and a capped provider error", () => {
	const packages = Array.from({ length: 5 }, (_, i) => `/opt/pi-global/packages/pkg${i}`);
	const guards = ["git-guard.ts", "secret-scan.ts", "commit-style.ts"];
	const everyday = buildLoaded({
		at: "ready",
		pi: "1.5.0",
		roots: { packages, jobPi: "/job/pi", triggerSkills: "/job/trigger-skills", overlay: "/opt/pi-global", workspace: "/workspace" },
		flow: "deep",
		skills: [{ name: "deep", filePath: "/job/pi/skills/deep/SKILL.md" }],
		extensions: [...packages.map((root) => `${root}/ext.js`), ...guards.map((guard) => `/opt/pi-global/extensions/${guard}`)],
		tools: [...packages.flatMap((root, i) => ["run", "check", "report"].map((verb) => ({ name: `pkg${i}_${verb}_tool`, path: `${root}/ext.js` }))), ...guards.map((guard, i) => ({ name: `guard_${i}_check`, path: `/opt/pi-global/extensions/${guard}` })), { name: "read", path: "builtin:read" }, { name: "bash", path: "builtin:bash" }, { name: "report_progress", path: "<inline:job-report-progress>" }],
		active: ["read", "bash", "report_progress"],
		ownNames: ["read", "bash"],
		mcp: [["connected", 12], ["connected", 40]],
	});
	const line = linedAtBudget(everydayFields(), everyday);
	assert.equal(bodyOf(line).loaded.cut.form, "full", `the line is ${bytesOf(line)} bytes`);
	assert.ok(bytesOf(line) <= EXIT_LINE_LOADED_MAX_BYTES);
	// Every list at its cap and every name at its longest is what falls, and only beside that error: with none it stays whole.
	const { message: _message, ...withoutError } = everydayFields();
	assert.equal(bodyOf(linedAtBudget({ ...withoutError, code: 0, reason: "stop" }, longestNames())).loaded.cut.form, "full");
	assert.equal(bodyOf(linedAtBudget({ ...withoutError, code: 0, reason: "stop" }, maximalLoaded())).loaded.cut.form, "full", "every count at its bound too");
	const fallen = bodyOf(linedAtBudget(everydayFields(), longestNames()));
	assert.equal(fallen.loaded.cut.form, "compact");
	assert.equal(fallen.message, everydayFields().message, "and the message is whole");
});

test("a form of `loaded` grows the line only to its own limit, past which the field goes and the rest of the line keeps the hard cap", () => {
	assert.equal(EXIT_TAIL_BYTES - EXIT_LINE_LOADED_MAX_BYTES, 2048, "the 2 KiB outcome.mjs says a line had inside the tail before the field");
	const fields = (pad, over = {}) => ({ code: 0, reason: "stop", tokens: { total: 7 }, ...over, pad: "p".repeat(pad) });
	const size = (form, pad, over) => bytesOf(`\n${signExitLine(JSON.stringify({ event: "exit", jobId: "j", ...(form ? { loaded: form } : { loadedCut: true }), ...fields(pad, over) }), KEY)}\n`);
	const [full, compact, minimal] = fitLoaded(NOTED_LOADED);
	const padFor = (form, limit = EXIT_LINE_LOADED_MAX_BYTES, over) => limit - size(form, 0, over);
	const at = (pad, over) => bodyOf(linedWith(fields(pad, over), { maxBytes: EXIT_LINE_MAX_BYTES }));
	const formAt = (pad) => at(pad).loaded?.cut.form ?? null;

	assert.equal(formAt(padFor(full)), "full", "exactly at the limit");
	assert.equal(formAt(padFor(full) + 1), "compact", "one byte over, the next smaller form");
	assert.equal(formAt(padFor(compact)), "compact");
	assert.equal(formAt(padFor(compact) + 1), "minimal");
	assert.equal(formAt(padFor(minimal)), "minimal");
	const past = at(padFor(minimal) + 1);
	assert.equal(Object.hasOwn(past, "loaded"), false, "past that, no form: the line does not take a display field over the limit");
	assert.equal(past.loadedCut, true, "and says so");
	assert.equal(past.pad.length, padFor(minimal) + 1, "the rest of the line stays whole");
	assert.equal(Object.hasOwn(past, "lineCut"), false, "and nothing the settlement reads was touched");

	// The message pays first, to the same limit, and takes back what the field frees once it goes.
	const message = "m".repeat(1500);
	const over = { code: 2, reason: "error", message };
	const bare = padFor(minimal, EXIT_LINE_LOADED_MAX_BYTES, { ...over, message: "" });
	const paid = at(bare - 500, over);
	assert.equal(paid.loaded.cut.form, "minimal");
	assert.match(paid.message, /^m+\.\.\. \[truncated \d+ chars\]$/);
	assert.ok(bytesOf(linedWith(fields(bare - 500, over), { maxBytes: EXIT_LINE_MAX_BYTES })) <= EXIT_LINE_LOADED_MAX_BYTES);
	const whole = at(bare + 1, over);
	assert.equal(Object.hasOwn(whole, "loaded"), false);
	// Issue #985: the message is held to what the line leaves under 6 KiB, the same limit as the field's.
	assert.match(whole.message, /^m+\.\.\. \[truncated \d+ chars\]$/);
	assert.ok(bytesOf(linedWith(fields(bare + 1, over), { maxBytes: EXIT_LINE_MAX_BYTES })) <= EXIT_LINE_WITH_MESSAGE_FLOOR_MAX_BYTES);

	// 7648 stays the limit of a line with no `loaded`, noted or not.
	const hardFit = EXIT_LINE_MAX_BYTES - bytesOf(linedWith(fields(0), { note: false, maxBytes: EXIT_LINE_MAX_BYTES }));
	const atHardCap = linedWith(fields(hardFit), { note: false, maxBytes: EXIT_LINE_MAX_BYTES });
	assert.equal(bytesOf(atHardCap), EXIT_LINE_MAX_BYTES);
	assert.equal(bodyOf(atHardCap).pad.length, hardFit, "nothing noted, nothing lower");
	// The limit is a ceiling on the budget and not a floor: a smaller budget, a long job id's, still holds a form to itself.
	assert.ok(bytesOf(linedWith(fields(0), { maxBytes: size(compact, 0) })) <= size(compact, 0));
	assert.equal(bodyOf(linedWith(fields(0), { maxBytes: size(compact, 0) })).loaded.cut.form, "compact");
});

test("what a job writes after its line cannot cost the line: a large `loaded` still verifies with 1,500 bytes more of stdout behind it, through the real sink", async () => {
	// The process lives on after the line (`process.exitCode`, run-job.mjs) until its event loop drains, so this is an
	// extension's timer, a child that outlived the session, or a shutdown log, and the tail keeps the LAST 8 KiB.
	const fields = everydayFields();
	const AFTER = "a shutdown log line\n".repeat(75);
	assert.equal(AFTER.length, 1500);
	const wholeField = bytesOf(`\n${signExitLine(JSON.stringify({ event: "exit", jobId: JOB_ID, loaded: maximalLoaded(), ...fields, resources: LONGEST_RESOURCES }), KEY)}\n`);
	// The premise: written whole, this line would not survive the run's tail. Since the roadmap's three job tools joined the
	// closed list (#1286) the worst full form passes even the hard cap, which the budget below keeps it from too.
	assert.ok(wholeField > EXIT_LINE_LOADED_MAX_BYTES, `the premise: the full form is past the budget, at ${wholeField} bytes`);
	assert.ok(wholeField + AFTER.length > EXIT_TAIL_BYTES, "and written whole it would leave the tail");
	const line = linedAtBudget(fields, maximalLoaded());
	assert.ok(bytesOf(line) <= EXIT_LINE_LOADED_MAX_BYTES, `the line is ${bytesOf(line)} bytes`);
	const read = await throughSink(`${"agent noise\n".repeat(900)}${line}${AFTER}`);
	assert.equal(read.exitAuth, "verified");
	assert.equal(read.exitLineCode, fields.code);
	assert.equal(read.exitReason, fields.reason);
	assert.equal(read.tokens.total, 99_999);
	assert.equal(read.usage.models.length, 1, "the ledger the settlement reads");

	// At the limit exactly, with the supervisor's longest line behind it as well, where a run's tail is at its most crowded.
	const pad = EXIT_LINE_LOADED_MAX_BYTES - bytesOf(`\n${signExitLine(JSON.stringify({ event: "exit", jobId: JOB_ID, loaded: NOTED_LOADED, code: 0, reason: "stop", tokens: { total: 7 }, pad: "" }), KEY)}\n`);
	const out = [];
	const writer = createExitWriter({ key: KEY, jobId: JOB_ID, write: (s) => out.push(s), exit: () => {} });
	writer.note({ loaded: NOTED_LOADED });
	writer.writeExit({ code: 0, reason: "stop", tokens: { total: 7 }, pad: "p".repeat(pad) });
	assert.equal(bytesOf(out[0]), EXIT_LINE_LOADED_MAX_BYTES);
	assert.equal(bodyOf(out[0]).loaded.cut.form, "full");
	const verdict = deathFields("SIGKILL", { oomKills: 1 });
	const supervisor = writeOne({ code: verdict.code, reason: verdict.reason, signal: verdict.signal, by: BY_SUPERVISOR });
	const crowded = await throughSink(`${"agent noise\n".repeat(900)}${out[0]}${AFTER}${supervisor}`);
	assert.equal(crowded.exitAuth, "verified");
	assert.equal(crowded.tokens.total, 7, "the runner's own line still decides");
});

test("non-ASCII in a noted field is escaped with the rest, so the record can never be what splits the line", () => {
	const line = linedWith({ code: 0, reason: "stop" }, { loaded: { ...NOTED_LOADED, pi: "1.5.0-а" } });
	assert.match(line, /^[\x00-\x7f]*$/);
	assert.equal(bodyOf(line).loaded.pi, "1.5.0-а");
});

test("a noted `loaded` that cannot be fitted costs the field and never the line: the money still verifies", () => {
	const line = linedWith({ code: 0, reason: "stop", tokens: { total: 7 } }, { loaded: { v: 1, at: "ready", tiers: { package: null } } });
	const body = bodyOf(line);
	assert.equal(Object.hasOwn(body, "loaded"), false);
	assert.equal(body.loadedCut, true, "a note that did not make it is said");
	assert.equal(body.tokens.total, 7);
});

test("`loadedCut` is said only of a noted `loaded`: a line with nothing noted stays what an older worker has always read", () => {
	assert.equal(Object.hasOwn(bodyOf(linedWith({ code: 0, reason: "stop" }, { note: false })), "loadedCut"), false);
	assert.equal(Object.hasOwn(bodyOf(linedWith({ code: 0, reason: "stop", message: "m".repeat(400) }, { note: false, maxBytes: 200 })), "loadedCut"), false, "however far the line was cut");
	assert.equal(Object.hasOwn(bodyOf(linedWith({ code: 0, reason: "stop" })), "loadedCut"), false, "nor when the field made it");
});

test("a field the last resort keeps is not bounded either, so past it the line is event, code and lineCut, and still verifies", async () => {
	for (const fields of [{ code: 2, reason: "r".repeat(20_000) }, { code: 2, reason: "error", tokens: { total: 7, pad: "x".repeat(20_000) } }, { code: 2, reason: "error", why: "w".repeat(20_000) }]) {
		const line = writeOne(fields);
		assert.ok(Buffer.byteLength(line) <= EXIT_LINE_MAX_BYTES, `the line is ${Buffer.byteLength(line)} bytes`);
		assert.deepEqual(JSON.parse(authenticExitLines(line, KEY)), { event: "exit", code: 2, lineCut: true });
		const read = await throughSink(line);
		assert.equal(read.exitAuth, "verified");
		assert.equal(read.exitLineCode, 2);
		assert.equal(read.tokens, null, "no tokens to trust, so the dollars settle at the floor: it fails closed");
	}
	assert.deepEqual(bodyOf(linedWith({ code: 2, reason: "r".repeat(20_000) }, { maxBytes: EXIT_LINE_MAX_BYTES })), { event: "exit", code: 2, lineCut: true, loadedCut: true }, "a noted `loaded` is still said");
	assert.deepEqual(bodyOf(linedWith({ code: 1, reason: "error", tokens: { total: 7 }, usage: { models: "u".repeat(20_000) } }, { maxBytes: EXIT_LINE_MAX_BYTES })), { event: "exit", jobId: "j", code: 1, reason: "error", tokens: { total: 7 }, lineCut: true, loadedCut: true }, "and on the last resort too");
	assert.deepEqual(bodyOf(linedWith({ reason: "r".repeat(20_000) }, { note: false, maxBytes: EXIT_LINE_MAX_BYTES })), { event: "exit", lineCut: true }, "a line that named no code names none");
	const longId = "i".repeat(9000);
	const out = [];
	createExitWriter({ key: KEY, jobId: longId, write: (s) => out.push(s), exit: () => {} }).writeExit({ code: 2, reason: "error" });
	assert.deepEqual(bodyOf(out[0]), { event: "exit", code: 2, lineCut: true }, "the smallest line names no job id, so even an id past the whole tail cannot cost it");
	assert.ok(Buffer.byteLength(out[0]) < 200);
});

test("the last resort keeps what the settlement reads: a trusted metered run that falls to it settles metered wherever `usage` fits", async () => {
	const RESERVED = 2_000_000;
	const tokens = Object.fromEntries(TOKEN_KEYS.map((key) => [key, key === "metered" ? true : key === "cost" ? 1.5 : key === "costCapMicros" ? RESERVED : key === "calls" ? 3 : 0]));
	const row = { provider: "anthropic", model: "claude-sonnet-4-5-20250929", calls: 3, input: 10, output: 20, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 30, cost: 1.5, unpriced: 0, providerBilled: 0 };
	const usage = { v: 1, piAi: "1.5.0", truncated: 0, models: [row] };
	// A field nothing bounds, past the whole budget: only the last resort can still verify.
	const fields = (over = {}) => ({ code: 0, reason: "stop", tokens, usage, session: { resumed: false, reason: "r".repeat(20_000) }, ...over });
	const settled = async (line) => {
		const read = await throughSink(`${"agent noise\n".repeat(900)}${line}`);
		assert.equal(read.exitAuth, "verified");
		return { read, money: dollarSettlement({ tokens: read.tokens, usage: read.usage, reservedMicros: RESERVED, trusted: true }) };
	};

	const line = writeOne(fields());
	assert.ok(bytesOf(line) <= EXIT_LINE_MAX_BYTES);
	const body = bodyOf(line);
	assert.equal(body.lineCut, true, "the premise: this line fell to the last resort");
	assert.equal(Object.hasOwn(body, "session"), false);
	assert.deepEqual(body.usage, usage);
	const { read, money } = await settled(line);
	assert.deepEqual(money, { settledMicros: 1_500_000, basis: "metered" }, "what it spent, where tokens alone settle at the whole reservation");
	assert.equal(read.usage.models[0].cost, 1.5);

	// With a noted `loaded` too: the settlement's fields are worth more than a form's room, and the field says it went.
	const noted = linedWith(fields(), { maxBytes: EXIT_LINE_MAX_BYTES });
	assert.equal(bodyOf(noted).loadedCut, true);
	assert.deepEqual((await settled(noted)).money, { settledMicros: 1_500_000, basis: "metered" });

	// At the budget's edge, by the byte: `usage` stays while it fits, and past that the line still verifies, at the floor.
	const longUsage = { ...usage, models: Array.from({ length: 9 }, (_, i) => ({ ...row, provider: `provider-${i}`.padEnd(64, "x"), model: `model-${i}`.padEnd(64, "x") })) };
	const edge = bytesOf(writeOne(fields({ usage: longUsage })));
	assert.deepEqual(bodyOf(writeOne(fields({ usage: longUsage }), { maxBytes: edge })).usage, longUsage, "exactly at the budget");
	const without = writeOne(fields({ usage: longUsage }), { maxBytes: edge - 1 });
	assert.equal(Object.hasOwn(bodyOf(without), "usage"), false, "one byte under, it goes");
	assert.deepEqual(bodyOf(without).tokens, tokens, "and the tokens stay");
	assert.deepEqual((await settled(without)).money, { settledMicros: RESERVED, basis: "floor" }, "calls with no ledger settle at the floor, which fails closed");

	// A ledger nothing bounds is what it always was: the last resort goes on without it.
	const unbounded = writeOne(fields({ usage: { models: "u".repeat(20_000) } }));
	assert.equal(Object.hasOwn(bodyOf(unbounded), "usage"), false);
	assert.equal(bodyOf(unbounded).lineCut, true);
});

test("a long non-ASCII error is held to 2 KiB as written before any form is chosen, so it cannot cost the record of what loaded", async () => {
	assert.equal(EXIT_MESSAGE_MAX_BYTES, 2048);
	const capped = capExitMessage({ code: 2, reason: "provider-auth-refused", message: "中".repeat(1700) });
	assert.equal(capped.message.length, 1700, "the premise: capExitMessage counts each as one, and the line spells each in six");
	const out = [];
	const writer = createExitWriter({ key: KEY, jobId: JOB_ID, write: (s) => out.push(s), exit: () => {} });
	writer.note({ loaded: NOTED_LOADED });
	writer.writeExit(capped);
	const body = bodyOf(out[0]);
	assert.equal(body.loaded.cut.form, "full");
	assert.match(body.message, /^中+\.\.\. \[truncated \d+ chars\]$/);
	assert.ok(exitLineJson(body.message).length - 2 <= EXIT_MESSAGE_MAX_BYTES, "held as written");
	assert.equal((await throughSink(out[0])).exitAuth, "verified");
	// Every measurement at 12 digits, a terabyte or 11 days of CPU time. At 2^53 each, which no run has, the line was 10 bytes
	// under this limit, and issue #1739's key takes it to the next form.
	const widest = Object.fromEntries(RESOURCE_KEYS.map((key) => [key, 999_999_999_999]));
	assert.equal(bodyOf(linedAtBudget({ ...capped, turns: 4 }, longestNames(), widest)).loaded.cut.form, "full", "every list at its cap too");
	const worstForm = bodyOf(linedAtBudget({ ...capped, turns: 4 }, maximalLoaded()));
	assert.equal(worstForm.loaded.cut.form, "compact", "and only every count at its bound as well takes the next form");
	assert.match(worstForm.message, /^中+\.\.\. \[truncated \d+ chars\]$/, "with the error held to no less than the 2 KiB above");
	assert.equal(worstForm.message, body.message);
	const ascii = "m".repeat(1700);
	assert.equal(bodyOf(linedWith(capExitMessage({ code: 2, reason: "error", message: ascii }))).message, ascii, "what capExitMessage passes in ASCII is untouched");
});

test("issue #1850: the largest line of a run its idle limit ended, with everything it waited on, keeps every word and verifies", async () => {
	const { providerFailure, providerRefusal, message, ...rest } = worstFields();
	const widest = (names, n) => [...names].sort((a, b) => b.length - a.length).slice(0, n);
	const hung = { tools: widest(HUNG_TOOLS, HUNG_TOOLS_MAX), openS: 2_678_400, programs: widest(HUNG_PROGRAMS, HUNG_PROGRAMS_MAX).map((name) => [name, widest(HUNG_WAITS, 1)[0]]) };
	const N = 2_678_400;
	const line = writeOne({ ...rest, code: 2, reason: "idle", activity: { sinceStepS: N, sinceActivityS: N, sinceRestartS: N, cpu: false, net: false }, hung, ended: hung });
	assert.ok(Buffer.byteLength(line) <= EXIT_LINE_MAX_BYTES, `${Buffer.byteLength(line)} bytes`);
	assert.deepEqual(JSON.parse(authenticExitLines(line, KEY)).hung, hung);
	const read = await throughSink(line);
	assert.deepEqual([read.hung, read.ended], [hung, hung]);
	// A provider's error after a call was ended: the message gives way, and every other field stands.
	const failed = writeOne({ ...worstFields(), reason: "error", activity: { sinceStepS: N, sinceActivityS: N, sinceRestartS: N, cpu: false, net: false }, ended: hung });
	assert.ok(Buffer.byteLength(failed) <= EXIT_LINE_MAX_BYTES, `${Buffer.byteLength(failed)} bytes`);
	const after = await throughSink(failed);
	assert.deepEqual([after.exitAuth, after.ended, after.tokens?.cost], ["verified", hung, 99_999.99]);
});
