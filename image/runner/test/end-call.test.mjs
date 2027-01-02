import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createCallEnder, endedText, LET_GO_MS } from "../src/end-call.mjs";

// Issue #1850: the idle limit ends the tool call that hangs, and the job goes on.

/** pi's own shape of `state.tools`: a getter and a setter that copies (agent.js). */
function agentWith(...tools) {
	let held = tools.slice();
	return { state: { get tools() { return held; }, set tools(next) { held = next.slice(); } } };
}
const text = (result) => result.content.map((part) => part.text).join("|");
/** A tool that ends by its signal, as pi's bash does: with what it printed and why. */
const obedient = { name: "bash", label: "x", execute: (_id, _args, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("so far\n\nCommand aborted")))) };
const run = (agent, signal, name = "bash") => agent.state.tools.find((tool) => tool.name === name).execute("id", {}, signal, () => {});

test("a call that runs is ended by its own signal, and says what it printed and why it ended", async () => {
	const ender = createCallEnder(), agent = agentWith(obedient), whole = new AbortController();
	ender.attach(agent);
	assert.equal(ender.end("WHY"), 0, "nothing runs yet");
	const call = run(agent, whole.signal);
	assert.equal(ender.running(), 1);
	assert.equal(ender.end("WHY"), 1);
	await assert.rejects(call, { message: "so far\n\nCommand aborted\n\nWHY" });
	assert.equal(whole.signal.aborted, false, "the run's own signal is left alone");
	assert.equal(ender.running(), 0);
});

test("the run's own end reaches the tool as ever, in the tool's own words", async () => {
	const ender = createCallEnder(), agent = agentWith(obedient), whole = new AbortController();
	ender.attach(agent);
	const call = run(agent, whole.signal);
	whole.abort();
	await assert.rejects(call, { message: "so far\n\nCommand aborted" });
});

test("a tool that ignores its signal is let go after its time, and what it does later harms nothing", async () => {
	let fire, later;
	const timers = { setTimeout: (fn, ms) => { assert.equal(ms, LET_GO_MS); fire = fn; return 1; }, clearTimeout: () => {} };
	const ender = createCallEnder({ timers }), agent = agentWith({ name: "deaf", execute: () => new Promise((_resolve, reject) => { later = reject; }) });
	ender.attach(agent);
	const call = run(agent, undefined, "deaf");
	ender.end("WHY");
	let done = false;
	void call.then(() => { done = true; });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(done, false, "it has its time first");
	fire();
	const result = await call;
	assert.deepEqual([text(result), result.isError], ["WHY", true]);
	later(new Error("too late"));
	await new Promise((resolve) => setImmediate(resolve));
});

test("a tool that answers as it is ended keeps its answer, which says that it was ended", async () => {
	const ender = createCallEnder(), agent = agentWith({ name: "polite", execute: (_id, _args, signal) => new Promise((resolve) => signal.addEventListener("abort", () => resolve({ content: [{ type: "text", text: "half" }], details: { n: 1 } }))) });
	ender.attach(agent);
	const call = run(agent, undefined, "polite");
	ender.end("WHY");
	const result = await call;
	assert.deepEqual([text(result), result.isError, result.details], ["half|WHY", true, { n: 1 }]);
});

test("a call nothing ends is the tool's own, its arguments, this and answer untouched, and a tool pi sets later is held too", async () => {
	const ender = createCallEnder(), answer = { content: [], details: {} }, seen = [];
	const tool = { name: "plain", secret: 7, execute(...args) { seen.push([this, args]); return answer; } };
	const agent = agentWith(tool);
	ender.attach(agent);
	const update = () => {};
	assert.equal(await agent.state.tools[0].execute("id", { a: 1 }, undefined, update), answer);
	assert.equal(seen[0][0], tool);
	assert.deepEqual([seen[0][1][0], seen[0][1][1], seen[0][1][3]], ["id", { a: 1 }, update]);
	assert.deepEqual([agent.state.tools[0].name, { ...agent.state.tools[0] }.secret], ["plain", 7]);
	const held = agent.state.tools[0];
	agent.state.tools = [agent.state.tools[0], { ...held, description: "told anew" }, obedient];
	assert.equal(agent.state.tools[0], held, "never wrapped twice");
	const call = run(agent, undefined);
	assert.equal(ender.end("WHY"), 1);
	await assert.rejects(call, /WHY$/);
	await assert.rejects(async () => { const a = agentWith({ name: "t", execute: () => { throw new Error("at once"); } }); ender.attach(a); await run(a, undefined, "t"); }, { message: "at once" });
	assert.equal(ender.running(), 0);
});

test("every call that runs is ended, and the words name the time and what was waited on, never a name that is not known", async () => {
	const ender = createCallEnder(), agent = agentWith(obedient);
	ender.attach(agent);
	const calls = [run(agent), run(agent)];
	assert.equal(ender.end("WHY"), 2);
	for (const call of await Promise.allSettled(calls)) assert.match(call.reason.message, /WHY$/);
	const said = endedText({ idleMs: 20 * 60_000, hung: { tools: ["bash"], openS: 1200, programs: [["cat", "fifo"], ["other", "lock"], ["node", "sleeping"]] } });
	assert.match(said, /almost no CPU or network for 20 minutes, so pi-dispatch stopped it\. At that moment cat waited for a named pipe with nothing at its other end, and another program waited for a file lock\. It may have done part of its work/);
	assert.match(endedText({ idleMs: 60_000 }), /for 1 minute, so pi-dispatch stopped it\. It may/);
	assert.match(endedText({ idleMs: 3_000 }), /for 3 seconds,/);
});

test("after an ended call the process is put out of its own way as it leaves, with the same code; else nothing is done", async () => {
	const ran = [], execve = (...args) => ran.push(args), ender = createCallEnder(), agent = agentWith(obedient);
	ender.attach(agent);
	ender.leave(0, { execve });
	assert.deepEqual([ran, ender.ended()], [[], 0]);
	const call = run(agent);
	ender.end("WHY");
	await assert.rejects(call);
	ender.leave(2, { execve });
	assert.deepEqual([ran, ender.ended()], [[["/bin/sh", ["sh", "-c", "exit 2"], {}]], 1]);
	ender.leave(2, { execve: null });
	assert.equal(ran.length, 1);
});

test("after an ended call an error nobody caught is written before the process leaves, and else left to node", async () => {
	const said = [], write = (text) => said.push(text);
	const ender = createCallEnder({ letGoMs: 1 });
	ender.crashed(new Error("before"), { write });
	assert.deepEqual(said, [], "node prints it itself");
	const agent = { state: {} };
	let tools = [{ name: "slow", execute: () => new Promise(() => {}) }];
	Object.defineProperty(agent.state, "tools", { get: () => tools, set: (next) => { tools = next; }, configurable: true });
	ender.attach(agent);
	const call = agent.state.tools[0].execute("1", {});
	ender.end("stopped");
	await assert.doesNotReject(call);
	ender.crashed(new Error("LATE"), { write });
	ender.crashed("a word", { write });
	assert.match(said[0], /^Error: LATE\n\s+at /);
	assert.equal(said[1], "a word\n");
	assert.doesNotThrow(() => ender.crashed(new Error("x"), { write: () => { throw new Error("closed"); } }));
});

test("a real process that throws after an ended call says why it ended, with the code node gives it", () => {
	const script = `
		import { createCallEnder } from ${JSON.stringify(new URL("../src/end-call.mjs", import.meta.url).href)};
		const ender = createCallEnder({ letGoMs: 1 });
		let tools = [{ name: "slow", execute: () => new Promise(() => {}) }];
		const state = Object.defineProperty({}, "tools", { get: () => tools, set: (next) => { tools = next; }, configurable: true });
		ender.attach({ state });
		process.on("uncaughtExceptionMonitor", (error) => ender.crashed(error));
		process.on("exit", (code) => ender.leave(code));
		const call = state.tools[0].execute("1", {});
		ender.end("stopped");
		await call;
		setTimeout(() => { throw new Error("CRASH-WORDS"); }, 1);`;
	const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 20_000 });
	assert.equal(run.status, 1, run.stderr);
	assert.match(run.stderr, /Error: CRASH-WORDS/);
});
