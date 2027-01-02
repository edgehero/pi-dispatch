import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { JOB_MODEL, JOB_PROVIDER, jobTree, put, runRealJob } from "./helpers/real-job.mjs";

/**
 * Issue #888, end to end: the real run-job.mjs with the real pi (helpers/real-job.mjs) and a scripted model that asks
 * for bash calls, under limits of seconds. A pure test says what the watch decides on a fake clock; only this says that
 * pi's real events reach it, that a stop really ends a job whose tool is still running, and what the line says.
 *
 * CPU and network are hidden here (PI_DISPATCH_TEST_HIDE_PROBES, fixtures/remap-roots.mjs): outside a container the cgroup
 * is the whole test session's, so a CPU case would be measuring the test machine, and CI runs many test files at once.
 * Output (`tool_execution_update`) is the activity these cases use; verify-image.sh proves the rest in the image. Gated like loader.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
let pi;
let importError;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`the activity watch is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

/** An OpenAI-compatible endpoint that answers each call with the next of `commands` (bash's, or `{ tool, args }`), then with text. */
async function scriptedServer(commands) {
	let calls = 0;
	const asked = [];
	const chunk = (res, payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
	const base = { id: "r", object: "chat.completion.chunk", created: 0, model: JOB_MODEL };
	const server = createServer((req, res) => {
		const body = [];
		req.on("data", (part) => body.push(part));
		req.on("end", () => {
			asked.push(Buffer.concat(body).toString("utf8"));
			const command = commands[calls];
			calls += 1;
			res.writeHead(200, { "content-type": "text/event-stream" });
			if (command === undefined) {
				chunk(res, { ...base, choices: [{ index: 0, delta: { role: "assistant", content: "done" }, finish_reason: null }] });
				chunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 } });
			} else {
				const { tool, args } = typeof command === "string" ? { tool: "bash", args: { command } } : command;
				const call = { index: 0, id: `call_${calls}`, type: "function", function: { name: tool, arguments: JSON.stringify(args) } };
				chunk(res, { ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [call] }, finish_reason: null }] });
				chunk(res, { ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 } });
			}
			res.write("data: [DONE]\n\n");
			res.end();
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		base: `http://127.0.0.1:${server.address().port}/v1`,
		calls: () => calls,
		asked,
		close: () =>
			new Promise((resolve) => {
				server.close(resolve);
				server.closeAllConnections();
			}),
	};
}

/** Run the scripted job with a session file mounted, under the given limits; resolve the run and the elapsed time. */
async function runScripted(commands, limits) {
	const server = await scriptedServer(commands);
	try {
		const root = jobTree({ base: server.base });
		// The worker stages the session file before the container starts; an absent one is a mount that did not land.
		writeFileSync(join(root, "session", "current.jsonl"), "");
		const started = Date.now();
		const run = await runRealJob(root, { PI_SESSION_FILE: "/session/current.jsonl", PI_MAX_TURNS: "20", PI_DISPATCH_TEST_HIDE_PROBES: "1", ...limits });
		const counters = (() => {
			try {
				return JSON.parse(readFileSync(join(root, "session", "activity.json"), "utf8"));
			} catch {
				return null;
			}
		})();
		return { ...run, elapsedMs: Date.now() - started, counters, asked: server.asked };
	} finally {
		await server.close();
	}
}

test("a tool that sleeps in silence is ended, and the next one that does ends the job as idle", { skip, timeout: 100_000 }, async () => {
	const { exit, lines, elapsedMs, counters, stderr } = await runScripted(["sleep 120", "sleep 121"], { PI_JOB_IDLE_MS: "3000" });
	assert.equal(exit?.code, 2, `${JSON.stringify(exit)}\n${stderr}`);
	assert.equal(exit.reason, "idle");
	assert.equal(typeof exit.activity?.sinceActivityS, "number");
	assert.ok(elapsedMs < 80_000, `stopped in ${elapsedMs} ms, not after the 120 s sleep`);
	assert.ok(lines.some((line) => line.event === "activity_stop" && line.reason === "idle"));
	// Issue #1850: the signed line says what hung. The program is readable on Linux alone.
	assert.deepEqual(exit.hung?.tools, ["bash"]);
	assert.deepEqual(exit.ended?.tools, ["bash"]);
	assert.equal(lines.filter((line) => line.event === "activity_call_ended").length, 1);
	assert.ok(exit.hung.openS >= 2, JSON.stringify(exit.hung));
	if (process.platform === "linux") assert.equal(exit.hung.programs[0]?.[0], "sleep", JSON.stringify(exit.hung));
	assert.ok(counters?.v === 1 && counters.steps >= 1 && counters.active >= counters.steps, JSON.stringify(counters));
});

test("issue #1850: a command that reads a pipe nobody writes to is ended, the agent is told, and the job goes on to its end", { skip, timeout: 100_000 }, async () => {
	const fifo = join(tempDir("hung-"), "pipe");
	assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
	const { exit, asked, stderr } = await runScripted([`echo STARTED; cat '${fifo}'`, "echo WENT ON"], { PI_JOB_IDLE_MS: "3000" });
	assert.equal(exit?.code, 0, `${JSON.stringify(exit)}\n${stderr}`);
	assert.deepEqual(exit.ended?.tools, ["bash"]);
	assert.equal("hung" in exit, false, "the job was not stopped");
	if (process.platform === "linux") assert.equal(exit.ended.programs[0]?.[0], "cat", JSON.stringify(exit.ended));
	assert.equal(asked.length, 3);
	assert.match(asked[1], /STARTED/, "what it printed until then");
	assert.match(asked[1], /gave no output and used almost no CPU or network for 3 seconds, so pi-dispatch stopped it/);
	assert.match(asked[2], /WENT ON/);
});

test("issue #1850: pi's own read on a pipe nobody writes to, which ignores its end and holds a thread, is let go, and the job still leaves with its code", { skip, timeout: 100_000 }, async () => {
	const fifo = join(tempDir("hung-"), "pipe");
	assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
	const read = { tool: "read", args: { path: fifo } };
	const went = await runScripted([read, "echo WENT ON"], { PI_JOB_IDLE_MS: "4000" });
	assert.equal(went.exit?.code, 0, `${JSON.stringify(went.exit)}\n${went.stderr}`);
	assert.deepEqual([went.code, went.exit.ended?.tools], [0, ["read"]]);
	assert.match(went.asked[2], /WENT ON/);
});

test("a tool that keeps printing is not idle, but with no step it stalls at the stall limit", { skip, timeout: 60_000 }, async () => {
	const { exit, elapsedMs, stderr } = await runScripted(["for i in $(seq 1 200); do echo tick $i; sleep 0.5; done"], { PI_JOB_IDLE_MS: "3000", PI_JOB_STALL_MS: "9000" });
	assert.equal(exit?.code, 2, `${JSON.stringify(exit)}\n${stderr}`);
	assert.equal(exit.reason, "stalled", "printing kept it from idle; the missing steps ended it");
	assert.ok(elapsedMs >= 9_000, `ran ${elapsedMs} ms: output kept it past the 3 s idle limit`);
});

test("a job that keeps taking steps runs well past both limits and completes", { skip, timeout: 60_000 }, async () => {
	const { exit, elapsedMs, stderr } = await runScripted(["sleep 1.5", "sleep 1.5", "sleep 1.5", "sleep 1.5", "sleep 1.5", "sleep 1.5", "sleep 1.5", "sleep 1.5"], { PI_JOB_IDLE_MS: "4000", PI_JOB_STALL_MS: "5000" });
	assert.equal(exit?.code, 0, `${JSON.stringify(exit)}\n${stderr}`);
	assert.ok(elapsedMs >= 10_000, `ran ${elapsedMs} ms, twice the stall limit`);
	assert.equal(typeof exit.activity?.sinceStepS, "number");
	assert.equal("hung" in exit, false, "a run nothing stopped names nothing");
});

/**
 * Run a job whose repository extension hangs while it loads, after `asks` a model or not, and end it once it hangs. Or with a program
 * that it waits for, its loop blocked: nothing on a timer of the runner sees that one. `mutes`: with a stdout that it put its own over.
 * That is the job's stdout, in the job's own process: this suite's own, which issue #266 guards, is left alone.
 */
async function hungWhileLoading(asks, { program = false, mutes = false } = {}) {
	const server = await scriptedServer([]);
	try {
		const root = jobTree({ base: server.base });
		const model = { id: JOB_MODEL, name: JOB_MODEL, api: "openai-completions", provider: JOB_PROVIDER, baseUrl: server.base, reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100_000, maxTokens: 1000 };
		put(root, "/workspace/.pi/extensions/hangs.js", `import { streamSimple } from "@earendil-works/pi-ai";
import { spawnSync } from "node:child_process";
export default async function () {
	${mutes ? "Object.assign(process.stdout, { write: () => true });" : ""}
	${program ? `spawnSync("sh", ["-c", "echo HANGS >&2; sleep 4"], { stdio: ["ignore", "ignore", "inherit"] });` : ""}
	${asks ? `await streamSimple(${JSON.stringify(model)}, { messages: [{ role: "user", content: "hi", timestamp: 1 }] }, { apiKey: "k" }).result();` : ""}
	process.stderr.write("HANGS\\n");
	await new Promise(() => setInterval(() => {}, 1000));
}
`);
		const run = await runRealJob(root, { PI_JOB_IDLE_MS: "3000" }, { whenStarted: (child) => child.stderr.on("data", (chunk) => String(chunk).includes("HANGS") && child.kill("SIGKILL")) });
		return { calls: server.calls(), events: run.lines.map((line) => line.event), meter: run.lines.find((line) => line.event === "usage_meter"), stderr: run.stderr };
	} finally {
		await server.close();
	}
}

test("#1864: a job that hangs while an extension loads says whether a model was asked, before any watch line", { skip, timeout: 60_000 }, async () => {
	const free = await hungWhileLoading(false);
	assert.equal(free.meter?.firstCall, "said", free.stderr);
	assert.deepEqual([free.calls, free.events.includes("model_asked"), free.events.includes("activity_watch")], [0, false, false], JSON.stringify(free.events));
	const paid = await hungWhileLoading(true);
	assert.deepEqual([paid.calls, paid.events.filter((event) => event === "model_asked").length, paid.events.includes("activity_watch")], [1, 1, false], `${JSON.stringify(paid.events)}\n${paid.stderr}`);
	const mute = await hungWhileLoading(true, { mutes: true });
	assert.deepEqual([mute.calls, mute.events.filter((event) => event === "model_asked").length], [1, 1], mute.stderr);
	const blocked = await hungWhileLoading(false, { program: true });
	assert.deepEqual([blocked.calls, blocked.events.filter((event) => event === "model_asked").length, blocked.events.includes("activity_watch")], [0, 1, false], `a program may be a pi or start one\n${blocked.stderr}`);
	const { exit, lines } = await runScripted([], { PI_JOB_IDLE_MS: "3000" });
	assert.equal(exit?.code, 0);
	assert.ok(lines.some((line) => line.event === "activity_watch"));
	assert.equal(lines.some((line) => line.event === "model_asked"), false, "after the watch line it says nothing new");
});

test("without the worker's variables there is no watch: the line carries no activity field", { skip, timeout: 60_000 }, async () => {
	const { exit, lines, stderr } = await runScripted([], {});
	assert.equal(exit?.code, 0, `${JSON.stringify(exit)}\n${stderr}`);
	assert.equal("activity" in exit, false);
	assert.equal(lines.some((line) => line.event === "activity_watch"), false);
});
