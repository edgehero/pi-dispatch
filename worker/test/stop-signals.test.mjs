import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Issue #1465, `DES-STOP-HANDLERS-STAY-ARMED`. proper-lockfile registers signal-exit 3, whose SIGTERM and SIGINT listener
// sends the signal to its own process again whenever it counts itself the only listener left. A one-shot stop listener is
// removed before it runs, so a process that loaded proper-lockfile after arming its stop died by that second signal at the
// start of its drain: the worker exited 143 and launchd started it again. Two guards, for the two ways back: the scan sees a
// stop listener written one-shot, or taken away, in any tree, and the child proves the worker's real stop survives the late
// load and a second signal.

const root = fileURLToPath(new URL("../../", import.meta.url));
const TREES = ["worker/src", "receiver/src", "admin/src", "gateway/src", "image"];
// A stop signal by its name, in any quotes; case matters, so `"signed"` or `"Sigma"` is no signal.
const SIGNAL_NAME = String.raw`["'\x60]SIG[A-Z]+["'\x60]`;
// Where a variable's name says nothing, only a listener on the process or on a seam that stands for it is read as a
// signal's: `once(signal, "abort")` is an AbortSignal, and `child.once(event, ...)` a child's.
const ON_PROCESS = String.raw`\b(process|proc|signals)\s*(\?\.)?\s*\.\s*`;
// A one-shot listener on a stop signal: by name on any emitter (`process.once`, `signals.once`, `ctx.signals.once`), by a
// variable on the process or its seam, through `events.once(process, ...)`, or prepended.
const ONE_SHOT_STOP = [
	new RegExp(String.raw`\.\s*(once|prependOnceListener)\s*\(\s*${SIGNAL_NAME}`),
	new RegExp(String.raw`${ON_PROCESS}(once|prependOnceListener)\s*\(\s*[A-Za-z_$][\w$]*\s*,`),
	new RegExp(String.raw`\bonce\s*\(\s*process\s*,\s*${SIGNAL_NAME}`),
];
// A stop listener taken away: by name on any emitter, or by a variable on the process or its seam. Each place that does is
// named below with why it is safe there, and each entry must match exactly one line, so a new one fails until it is read
// and named.
const STOP_REMOVAL = [
	new RegExp(String.raw`\.\s*(removeListener|off|removeAllListeners)\s*(\?\.)?\s*\(\s*${SIGNAL_NAME}`),
	new RegExp(String.raw`${ON_PROCESS}(removeListener|off|removeAllListeners)\s*(\?\.)?\s*\(\s*[A-Za-z_$][\w$]*\s*[,)]`),
];
const REMOVAL_EXEMPTIONS = [
	["worker/src/agent-trial.mjs", "off = (name, fn) => process.off(name, fn)", "an agent trial's, taken away in its finally, once its container is gone and what it saw is kept: a repeat before that does nothing"],
	["worker/src/backup.mjs", 'ctx.signals.off?.("SIGTERM", onTerm);', "a backup or restore run's own halt, taken away once the run has started everything again"],
	["worker/src/backup.mjs", 'ctx.signals.off?.("SIGINT", onInt);', "the same, for SIGINT"],
	["worker/src/canary-runtime.mjs", "signals.removeListener?.(sig, onStopSignal)", "the canary's handler, taken away at the end of its close(), once its containers are gone"],
	["worker/src/chat-fork.mjs", "proc.removeListener(signal, handler);", "the terminal chat's handlers while it asks and while pi runs, taken away once that is over: a command a person runs, with nothing to drain"],
	["worker/src/chat-view.mjs", "proc.removeListener(event, handler)", "the terminal chat's screen guard, taken away once the screen is given back"],
	["worker/src/model-relay-cli.mjs", 'signals.off("SIGTERM", stop);', "the relay's, taken away once it is told to stop or a newer release is on the disk; what is left is its bounded drain, which a second signal may cut"],
	["worker/src/model-relay-cli.mjs", 'signals.off("SIGINT", stop);', "the same, for SIGINT"],
	["admin/src/dispatch-chat.mjs", "removeListener: (s, h) => proc.removeListener(s, h),", "the seam the terminal chat's fork takes its handlers away through, at the same moment as chat-fork.mjs"],
	["admin/src/dispatch-chat.mjs", 'proc.removeListener("SIGINT", holdSigint);', "the chat's handlers, taken away once pi has exited and its copy is removed"],
	["admin/src/dispatch-chat.mjs", 'proc.removeListener("SIGTERM", cleanup);', "the same, for SIGTERM"],
	["admin/src/dispatch-chat.mjs", 'proc.removeListener("SIGHUP", cleanup);', "the same, for SIGHUP"],
	["image/display/with-display.mjs", 'signals.removeListener("SIGTERM", stop);', "the display run's, taken away in its finally, beside the kills, once its work is done"],
	["image/display/with-display.mjs", 'signals.removeListener("SIGINT", stop);', "the same, for SIGINT"],
];

/** Code without comments, each comment's line breaks kept so a hit names its real line (bullmq-internals.test.mjs's rule). */
function stripComments(text) {
	return text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, "")).replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

function sourceFiles(dir) {
	const out = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "test") continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) out.push(...sourceFiles(path));
		else if (/\.(mjs|cjs|js|ts)$/.test(entry.name)) out.push(path);
	}
	return out;
}

test("no tree arms a stop signal one-shot, or takes one away where no entry says why (#1465)", () => {
	// The patterns are not vacuous: each spelling they must catch is caught, and ordinary code is not.
	const oneShot = (line) => ONE_SHOT_STOP.some((re) => re.test(line));
	const removal = (line) => STOP_REMOVAL.some((re) => re.test(line));
	for (const planted of [
		'process.once("SIGTERM", stop)',
		"process.once('SIGINT', resolve)",
		"process . once ( \x60SIGBREAK\x60, f)",
		"process.once(sig, handler)",
		"process.once(stopSignal, handler)",
		'signals.once("SIGTERM", stop)',
		'ctx.signals.once("SIGINT", halt)',
		"ctx.signals.once(sig, halt)",
		'await once(process, "SIGTERM")',
		'process.prependOnceListener("SIGTERM", stop)',
	]) assert.ok(oneShot(planted), planted);
	for (const fine of [
		'process.on("SIGTERM", shutdown)',
		'signals.on("SIGINT", stop)',
		'child.once("exit", done)',
		'display.once("error", () => finish(null))',
		'await events.once(signal, "abort")',
		'await once(process, "beforeExit")',
		'emitter.once("signed", ok)',
		"layout.once(design, draw)",
	]) assert.ok(!oneShot(fine), fine);
	for (const planted of ['process.removeListener("SIGTERM", stop)', 'process.off("SIGINT", stop)', "signals.removeListener?.(sig, onStop)", 'process.removeAllListeners("SIGTERM")', "proc.removeListener(event, handler)"]) assert.ok(removal(planted), planted);
	for (const fine of ['proc.removeListener("exit", cleanup);', "socket.removeListener(name, fn)", 'emitter.off("Signal", f)']) assert.ok(!removal(fine), fine);
	assert.equal(stripComments('const a = 1; // process.once("SIGTERM", f)\n/* signals.off("SIGINT", g) */ const b = 2;'), "const a = 1; \n const b = 2;");

	const oneShots = [];
	const removals = [];
	const exemptionHits = new Map(REMOVAL_EXEMPTIONS.map(([file, text]) => [`${file}\u0000${text}`, 0]));
	let scanned = 0;
	for (const tree of TREES) {
		for (const file of sourceFiles(join(root, tree))) {
			scanned += 1;
			const rel = relative(root, file).split(sep).join("/");
			stripComments(readFileSync(file, "utf8")).split("\n").forEach((line, i) => {
				if (oneShot(line)) oneShots.push(`${rel}:${i + 1}: ${line.trim()}`);
				if (!removal(line)) return;
				const named = REMOVAL_EXEMPTIONS.find(([f, text]) => f === rel && line.includes(text));
				if (named) exemptionHits.set(`${named[0]}\u0000${named[1]}`, exemptionHits.get(`${named[0]}\u0000${named[1]}`) + 1);
				else removals.push(`${rel}:${i + 1}: ${line.trim()}`);
			});
		}
	}
	assert.ok(scanned > 100, `the scan read ${scanned} files; the trees moved`);
	assert.deepEqual(oneShots, [], "arm a stop signal with on, keep it, and make a repeat do nothing (DES-STOP-HANDLERS-STAY-ARMED)");
	assert.deepEqual(removals, [], "a stop listener taken away: keep it while anything can still be drained, or name the line in REMOVAL_EXEMPTIONS with why");
	for (const [key, hits] of exemptionHits) assert.equal(hits, 1, `REMOVAL_EXEMPTIONS entry ${key.replace("\u0000", ": ")} must match exactly one line, and matches ${hits}`);
});

// index.mjs imports bullmq, so the child needs it; this skips where wiring.test.mjs skips and is required where it is.
let bullmqError = null;
try {
	await import("bullmq");
} catch (error) {
	bullmqError = error;
}
if (bullmqError && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`the worker's stop test is REQUIRED here but bullmq could not import.\n${bullmqError}`);
// On Windows a SIGTERM from another process ends it outright, and nssm stops the worker with Ctrl-C instead.
const skip = bullmqError ? `bullmq not installed (node ${process.version}); CI runs this` : process.platform === "win32" ? "a SIGTERM ends a Windows process outright" : false;

/** Starts the child, sends SIGTERM once it is ready (and `again` once it says it is stopping), and resolves its exit and lines. */
function stopChild(arg, { again = null } = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [fileURLToPath(new URL("./helpers/stop-signal-child.mjs", import.meta.url)), arg], { cwd: join(root, "worker"), stdio: ["ignore", "pipe", "pipe"] });
		const lines = [];
		let rest = "";
		let stderr = "";
		const bound = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`the child did not end within 30 s; stderr: ${stderr.slice(-2000)}`)); }, 30_000);
		child.stderr.on("data", (d) => { stderr += d; });
		child.stdout.on("data", (d) => {
			rest += d;
			let at;
			while ((at = rest.indexOf("\n")) !== -1) {
				const text = rest.slice(0, at);
				rest = rest.slice(at + 1);
				let line;
				try {
					line = JSON.parse(text);
				} catch {
					continue; // a line a dependency printed is not the worker's
				}
				lines.push(line);
				if (line.event === "ready") child.kill("SIGTERM");
				if (line.event === "worker_stopping" && again) child.kill(again);
			}
		});
		child.on("exit", (code, signal) => { clearTimeout(bound); resolve({ code, signal, lines, stderr }); });
	});
}

test("a worker that loads proper-lockfile after arming its stop still drains and exits 0 on SIGTERM (#1465)", { skip, timeout: 60_000 }, async () => {
	const { code, signal, lines, stderr } = await stopChild("late-lockfile");
	const events = lines.map((l) => l.event);
	// signal-exit is armed beside the worker's own listener: without this the test would pass with nothing to survive.
	assert.equal(lines.find((l) => l.event === "ready")?.sigtermListeners, 2, "proper-lockfile no longer registers signal-exit: re-read DES-STOP-HANDLERS-STAY-ARMED against it");
	assert.deepEqual({ code, signal }, { code: 0, signal: null }, `the stop was cut short; stderr: ${stderr.slice(-2000)}`);
	assert.deepEqual(events.filter((e) => e !== "ready"), ["worker_stopping", "closer_done", "worker_stopped"]);
	assert.deepEqual(lines.find((l) => l.event === "worker_stopping"), { event: "worker_stopping", signal: "SIGTERM", jobs: 0 });
	assert.deepEqual(lines.find((l) => l.event === "worker_stopped"), { event: "worker_stopped", signal: "SIGTERM", code: 0 });
});

test("a second signal during the drain is said and changes nothing: the drain ends and the worker exits 0 (#1465)", { skip, timeout: 60_000 }, async () => {
	// A second SIGTERM, as a second `service stop` sends; the child's closer waits until the worker has said it, so the
	// signal always lands during the drain.
	const { code, signal, lines, stderr } = await stopChild("repeat", { again: "SIGTERM" });
	assert.deepEqual({ code, signal }, { code: 0, signal: null }, `the second signal cut the stop short; stderr: ${stderr.slice(-2000)}`);
	assert.deepEqual(lines.map((l) => l.event).filter((e) => e !== "ready"), ["worker_stopping", "worker_stop_signal_repeated", "closer_done", "worker_stopped"]);
	assert.deepEqual(lines.find((l) => l.event === "worker_stop_signal_repeated"), { event: "worker_stop_signal_repeated", signal: "SIGTERM", first: "SIGTERM", force: "SIGKILL" });
	assert.deepEqual(lines.find((l) => l.event === "worker_stopped"), { event: "worker_stopped", signal: "SIGTERM", code: 0 });
});

test("without proper-lockfile the worker's stop is the same, with its one listener (#1465)", { skip, timeout: 60_000 }, async () => {
	const { code, signal, lines } = await stopChild("no-lockfile");
	assert.equal(lines.find((l) => l.event === "ready")?.sigtermListeners, 1);
	assert.deepEqual({ code, signal }, { code: 0, signal: null });
	assert.deepEqual(lines.map((l) => l.event).filter((e) => e !== "ready"), ["worker_stopping", "closer_done", "worker_stopped"]);
});
