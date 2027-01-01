import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { tempDir } from "./helpers/temp-dir.mjs";
import { apartHere } from "./helpers/apart-here.mjs";
import { agentEnv, agentOutcome, decisionWords, firstMessage, rulesOf, runAgentJob } from "../src/agent-job.mjs";
import { writeAll } from "../src/agent-apart.mjs";
import { SIGN_IN_AT } from "../src/antigravity.mjs";
import { createAwaitInput } from "../src/await-input.mjs";
import { createReportProgress } from "../src/report-progress.mjs";

const FAKE = fileURLToPath(new URL("fixtures/fake-agy.mjs", import.meta.url));
/** One job with a program that plays `play`, its session file in `at("session.jsonl")`, and what its holder told the worker. */
async function job(t, play, { parts = {}, signIn = "MADE-UP", talk = null, limits = { maxTurns: 20, maxTokens: null }, everyMs, ...options } = {}) {
	const root = tempDir("job-"), at = (name) => join(root, name), told = [], logged = [], used = [];
	writeFileSync(at("play.json"), JSON.stringify(play));
	writeFileSync(at("agy"), `#!/bin/sh\nexport FAKE="${at("play.json")}"\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
	chmodSync(at("agy"), 0o755);
	mkdirSync(at("work"), { recursive: true });
	const { apart, done } = await apartHere({ bin: at("agy"), base: root, signIn, talk, tell: (what) => told.push(what), ...(everyMs && { everyMs }) });
	const sessionManager = SessionManager.create(at("work"), at("sessions"));
	const got = await runAgentJob({
		agent: "antigravity", apart, work: at("work"), prompt: "Do it.", rules: "RULE ONE", skills: [], parts, exclude: [], sessionManager, provider: "google-ai-ultra", model: "gemini-4-neon", limits, env: { ...process.env, GITHUB_TOKEN: "SECRET" }, signal: new AbortController().signal,
		usage: (now) => used.push(now), log: (event, fields) => logged.push([event, fields]), ...options,
	});
	apart.close();
	await done();
	assert.deepEqual(readdirSync(root).filter((name) => name.startsWith("agent-")), [], "nothing of the agent is left behind");
	const lines = readFileSync(sessionManager.getSessionFile(), "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((line) => line.type === "message").map((line) => line.message);
	return { ...got, told, logged, used, lines, heard: readFileSync(at("heard"), "utf8"), starts: readFileSync(at("starts"), "utf8").trim().split("\n").map((l) => JSON.parse(l)), at };
}
const command = { call: { name: "bash", args: { command: "echo made > made.txt && cat made.txt" } } };

test("a job of another agent is done in the repository's folder, and stands in pi's session file step by step (issue #1843)", async (t) => {
	const { run, outcome, lines, at, used, told } = await job(t, { keep: "TALK", steps: [{ response: "I will make it.", text: "I will make it." }, command, { response: "It is made.", text: "It is made." }] });
	assert.deepEqual([run.end, outcome], ["done", { code: 0, reason: "stop" }]);
	assert.equal(readFileSync(at("work/made.txt"), "utf8"), "made\n");
	assert.deepEqual(lines.map((m) => [m.role, m.role === "assistant" ? m.content.map((c) => c.text ?? c.name) : m.content[0].text.trim(), m.stopReason ?? null]), [
		["user", "Do it.", null], ["assistant", ["I will make it.", "bash"], "toolUse"], ["toolResult", "made", null], ["assistant", ["It is made."], "stop"],
	]);
	const [, call, result, last] = lines;
	assert.deepEqual([call.content[1].arguments, call.content[1].id === result.toolCallId, call.provider, call.model], [{ command: "echo made > made.txt && cat made.txt" }, true, "google-ai-ultra", "gemini-4-neon"]);
	assert.deepEqual([last.usage.input, last.usage.output, last.usage.cacheRead, last.usage.totalTokens, last.usage.cost.total], [100, 10, 40, 150, 0]);
	assert.deepEqual(used.at(-1), { input: 200, output: 20, cacheRead: 80, turns: 2, tools: 1 });
	assert.deepEqual(told.map((what) => Object.keys(what)), [["talk"]], "its talk goes to the worker, and the job's side only hears that it did");
	assert.deepEqual([told[0].talk.conversation, run.talk], ["talk-1", true]);
	assert.ok(!JSON.stringify(told).includes("MADE-UP"));
});

test("it is told the rules with the task as well, and gets nothing of the job's environment but the way to the network (issue #1843)", async (t) => {
	const { heard, starts } = await job(t, { steps: [command, { response: "Done." }] });
	assert.match(heard, /<rules>\nRULE ONE\n<\/rules>[\s\S]*Do it\./);
	assert.ok(!starts[0].env.includes("GITHUB_TOKEN"));
	assert.equal(firstMessage({ prompt: "Do it.", rules: "RULE", goesOn: true }), "Do it.", "a talk that goes on had them");
	assert.deepEqual(agentEnv({ PATH: "/bin", HTTPS_PROXY: "http://p", ANTHROPIC_API_KEY: "k", GH_TOKEN: "t", NODE_OPTIONS: "--import x", NO_PROXY: "" }), { NO_BROWSER: "1", NO_COLOR: "1", PATH: "/bin", HTTPS_PROXY: "http://p" });
	const loader = { getSystemPrompt: () => undefined, getAppendSystemPrompt: () => ["FLOOR", "PERSONA"], getAgentsFiles: () => ({ agentsFiles: [{ path: "/workspace/AGENTS.md", content: "Tabs." }] }) };
	assert.equal(rulesOf(loader), "FLOOR\n\nPERSONA\n\n# From /workspace/AGENTS.md\n\nTabs.");
});

test("a run that says it is done and touched nothing is not done (issue #1843)", async (t) => {
	const { outcome, run } = await job(t, { steps: [{ response: "All done." }] });
	assert.deepEqual([run.end, run.served, outcome], ["done", 0, { code: 2, reason: "agent-did-nothing" }]);
});

test("a question ends the job as pi's does, and the next one goes on in the talk its worker kept (issue #1843)", async (t) => {
	const awaitInput = createAwaitInput({ sessionFile: join(tempDir("ask-"), "s.jsonl"), mode: "resume" });
	const asked = await job(t, { keep: "TALK", steps: [{ response: "", text: "" }, { call: { name: "await_human_input", args: { question: "Blue or green?" } } }, { sleep: 3000 }, { response: "I chose blue." }] }, { parts: { awaitInput } });
	assert.deepEqual([asked.run.end, asked.outcome], ["parked", { code: 0, reason: "awaiting-input" }]);
	assert.equal(asked.lines.at(-1).toolName, "await_human_input");
	const { talk } = asked.told.find((what) => what.talk);
	const next = await job(t, { say: null, steps: [command, { response: "Done." }] }, { talk, prompt: "Green." });
	assert.deepEqual([next.starts[0].args.slice(-2), next.heard.trim()], [["--conversation", "talk-1"], "Green."]);
});

test("a sign-in that the agent renews goes to the worker, while it works and at its end (issue #1843)", async (t) => {
	const { told } = await job(t, { renew: [SIGN_IN_AT, '{"token":"NEW"}'], steps: [command, { sleep: 400 }, { response: "Done." }] }, { signIn: '{"token":"OLD"}', everyMs: 50 });
	assert.deepEqual(told.filter((what) => what.signIn), [{ signIn: '{"token":"NEW"}' }], "once, and what it had before is not told again");
	const broken = await job(t, { renew: [SIGN_IN_AT, '{"tok'], steps: [command, { response: "Done." }] }, { signIn: '{"token":"OLD"}', everyMs: 50 });
	assert.deepEqual(broken.told.filter((what) => what.signIn), [], "half of one is none");
});

test("each end has its own word and says whether another try is of use (issue #1843)", () => {
	const limits = { maxTurns: 3, maxTokens: 100 }, of = (end, more = {}, options = {}) => { const { code, reason } = agentOutcome({ end, turns: 1, served: 1, refused: [], terminal: null, ...more }, { limits, parts: {}, ...options }); return [code, reason]; };
	assert.deepEqual(of("limit", { turns: 3 }), [2, "turn_budget"]);
	assert.deepEqual(of("limit"), [2, "token_budget"]);
	assert.deepEqual(of("refused-tool", { refused: ["bash"] }), [2, "agent-tool-refused"]);
	for (const end of ["forbidden", "other-voice"]) assert.deepEqual(of(end), [2, "agent-stopped"]);
	assert.deepEqual(of("tools-lost"), [2, "agent-tools-lost"]);
	assert.deepEqual(of("signed-out"), [1, "agent-signed-out"], "its machine was asked just before, and is asked again before the next try");
	assert.deepEqual(of("no-model"), [2, "agent-model-unknown"], "another try would meet the same");
	for (const end of ["no-account", "no-tools"]) assert.deepEqual(of(end), [1, "agent-not-started"]);
	assert.deepEqual(of("failed"), [1, "agent-failed"]);
	assert.deepEqual(agentOutcome({ end: "plan-full", why: "a limit is full" }, { limits: {}, parts: {} }), { code: 1, reason: "error", message: "a limit is full", providerFailure: { kind: "quota-exhausted" } }, "its provider's words and what they mean, as of pi's own providers");
	assert.deepEqual(agentOutcome({ end: "failed", why: "it broke" }, { limits: {}, parts: {} }), { code: 1, reason: "error", message: "it broke" });
	assert.deepEqual(of("stopped", {}, { activityStop: "idle" }), [2, "idle"]);
	assert.deepEqual(of("done", {}, { activityStop: "idle" }), [0, "stop"], "one that was over before the stop came is over");
});

test("what a person decided on an approval is told in words, since its own talk holds the call without an answer (issue #1843)", () => {
	assert.equal(decisionWords(null), null);
	assert.match(decisionWords({ decision: "approved", action: "deploy" }), /"decision":"approved"/);
});

test("a holder whose worker is gone still takes its folder away, and says that the talk was not kept (issue #1843)", async (t) => {
	const root = tempDir("gone-"), { apart, done } = await apartHere({ bin: process.execPath, base: root, signIn: '{"token":"OLD"}', tell: () => { throw Object.assign(new Error("nobody reads"), { code: "EPIPE" }); }, everyMs: 20 });
	const child = apart.start(() => ({ files: [{ at: "home/talk/one", text: "x" }], args: ["-e", `require("node:fs").writeFileSync(process.env.HOME + "/token", '{"token":"NEW"}'); setTimeout(() => {}, 300);`], env: {}, signInAt: "home/token" }), { onLine: () => {}, onError: () => {} });
	assert.equal((await child.exited).code, 0);
	assert.equal(await child.keep(["home/talk"], "talk-1"), null);
	apart.close();
	await done();
	assert.deepEqual(readdirSync(root), []);
});

test("what is said to the worker is written whole, also where the pipe is full for now (issue #1843)", () => {
	const parts = [];
	let waits = 0, turn = 0;
	writeAll(1, "abcdefg", { write: (_fd, left) => { if (++turn % 2 === 0) throw Object.assign(new Error("full"), { code: "EAGAIN" }); parts.push(String(left.subarray(0, 3))); return Math.min(3, left.length); }, wait: () => { waits += 1; } });
	assert.deepEqual([parts.join(""), waits], ["abcdefg", 2]);
	assert.throws(() => writeAll(1, "x", { write: () => { throw Object.assign(new Error("gone"), { code: "EPIPE" }); } }), { code: "EPIPE" });
});
