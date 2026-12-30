import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { HELPER_TOOLS, prepareHome, runAntigravity } from "../src/antigravity.mjs";
import { createAwaitInput } from "../src/await-input.mjs";
import { createReportProgress } from "../src/report-progress.mjs";

const FAKE = fileURLToPath(new URL("fixtures/fake-agy.mjs", import.meta.url));
/** One run of the adapter with a program that plays `play`. */
async function played(t, play, options = {}) {
	const root = tempDir("agy-");
	const at = (name) => join(root, name), file = at("play.json"), read = (name) => (existsSync(at(name)) ? readFileSync(at(name), "utf8").trim().split("\n") : []);
	writeFileSync(file, JSON.stringify(play));
	writeFileSync(at("agy"), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
	chmodSync(at("agy"), 0o755);
	const run = await runAntigravity({ home: at("home"), cwd: at("empty"), bin: at("agy"), rules: "RULES", messages: ["Do it."], connectMs: [5000], env: { PATH: process.env.PATH, FAKE: file }, ...options });
	return { ...run, at, starts: read("starts").map((l) => JSON.parse(l)), startsTold: run.starts, heard: read("heard"), answer: read("answer").join("") };
}
const tool = (name, state, more = {}) => ({ step_type: "tool", state, tool_name: name, tool_info: { parameters: {}, ...more } });

test("it is started in an empty folder, with its own variables and no other, and told the task once its tools are known (issue #1778)", async (t) => {
	process.env.AGY_TEST_SECRET = "not-its-business";
	t.after(() => { delete process.env.AGY_TEST_SECRET; });
	const run = await played(t, { steps: [{ response: "Done." }] }, { model: "gemini-4-neon", effort: "minimal", conversation: "talk-0" });
	assert.equal(run.end, "done");
	assert.equal(run.text, "Done.");
	assert.deepEqual(run.heard, ["Do it."]);
	assert.deepEqual(run.usage, { input: 60, output: 15, cacheRead: 40 }, "what came from the cache is no input a second time");
	const [start] = run.starts;
	assert.match(start.cwd, /\/empty$/);
	assert.deepEqual(start.env.filter((name) => /AGY|GEMINI|SECRET|KEY|TOKEN/.test(name)), ["AGY_CLI_DISABLE_AUTO_UPDATE"]);
	for (const [flag, value] of [["--model", "gemini-4-neon"], ["--effort", "low"], ["--conversation", "talk-0"]]) assert.equal(start.args[start.args.indexOf(flag) + 1], value);
	assert.ok(start.args.includes("--no-server"), "no server of its own outlives the run");
});

test("its folder holds the rules, the skills and the one server, and refuses each tool it may not use", (t) => {
	const root = tempDir("agy-home-");
	const skill = join(root, "given", "tidy"), old = join(root, "old"), home = join(root, "home");
	mkdirSync(skill, { recursive: true });
	writeFileSync(join(skill, "SKILL.md"), "TIDY");
	for (const name of ["conversations", "brain"]) { mkdirSync(join(old, ".gemini", "antigravity-cli", name), { recursive: true }); writeFileSync(join(old, ".gemini", "antigravity-cli", name, "one"), name); }
	mkdirSync(join(old, ".gemini", "config"), { recursive: true });
	writeFileSync(join(old, ".gemini", "antigravity-cli", "settings.json"), '{"useG1Credits":true}');
	writeFileSync(join(old, ".gemini", "config", "hooks.json"), '{"theirs":{}}');
	const { forbidden } = prepareHome({ home, rules: "RULES", skills: [skill], exclude: ["run_command"], server: { url: "http://127.0.0.1:1/mcp", headers: { Authorization: "Bearer x" } }, from: old });
	const config = (name) => readFileSync(join(home, ".gemini", "config", name), "utf8"), data = (name) => readFileSync(join(home, ".gemini", "antigravity-cli", name), "utf8");
	assert.deepEqual(forbidden, [...HELPER_TOOLS, "run_command"]);
	const [rule] = JSON.parse(config("hooks.json"))["pi-dispatch"].PreToolUse;
	for (const name of forbidden) assert.match(name, new RegExp(rule.matcher));
	assert.doesNotMatch("run_command_status", new RegExp(rule.matcher), "a name that only begins so is another tool");
	assert.equal(config("AGENTS.md"), "RULES");
	assert.equal(config("skills/tidy/SKILL.md"), "TIDY");
	assert.equal(statSync(join(home, ".gemini", "config", "mcp_config.json")).mode & 0o777, 0o600);
	assert.deepEqual(JSON.parse(data("settings.json")), { useG1Credits: false, sharedServer: "off" }, "nothing of an earlier run's settings comes along");
	assert.equal(data("conversations/one"), "conversations", "its talk does");
	assert.throws(() => prepareHome({ home, rules: "", server: {} }), /not empty/);
	assert.throws(() => prepareHome({ home: join(root, "h2"), rules: "", exclude: ["a|b.*"], server: {} }), /no tool's name/);
});

test("a start that never reaches the tools is told nothing and is made again", async (t) => {
	const run = await played(t, { connectAfter: 1, steps: [{ response: "Done." }] }, { connectMs: [700, 5000] });
	assert.equal(run.end, "done");
	assert.equal(run.startsTold, 2);
	assert.deepEqual(run.heard, ["Do it."], "the first one was handed no task");
	const never = await played(t, { connectAfter: 9, steps: [] }, { connectMs: [400, 400] });
	assert.equal(never.end, "no-tools");
	assert.deepEqual(never.heard, []);
});

test("its own word that all went well is not taken: a refused tool, a forbidden one that ran, and a message nobody here sent", async (t) => {
	const refused = await played(t, { steps: [tool("write_file", "ACTIVE"), tool("write_file", "ERROR", { error: { message: "tool call denied by pre-tool hook: no" } }), { response: "All went well." }] });
	assert.equal(refused.said, "SUCCESS");
	assert.equal(refused.end, "refused-tool");
	assert.deepEqual(refused.refused, ["write_file"]);
	const plain = await played(t, { steps: [tool("read_file", "ACTIVE"), tool("read_file", "ERROR", { error: { message: "no such file" } }), { response: "Done." }] });
	assert.equal(plain.end, "done", "a tool that failed by itself is part of the work");
	const forbidden = await played(t, { steps: [{ step_type: "subagent", state: "DONE", tool_name: "invoke_subagent" }, { sleep: 4000 }, { response: "Done." }] });
	assert.equal(forbidden.end, "forbidden");
	const voice = await played(t, { steps: [{ response: "Working." }, { step_type: "user_input", state: "DONE" }, { sleep: 4000 }, { response: "Done." }] });
	assert.equal(voice.end, "other-voice");
});

test("messages of its own are no other voice, and one that comes while it works is a turn of its own", async (t) => {
	const run = await played(t, { steps: [{ sleep: 500 }, { response: "One." }, { endTurn: true }, { response: "Two." }] }, { steer: [{ after: 100, text: "Also this." }] });
	assert.equal(run.end, "done");
	assert.deepEqual(run.heard, ["Do it.", "Also this."]);
	assert.equal(run.text, "Two.");
});

test("a limit stops it once it goes on past it, and an answer that ends right there counts", async (t) => {
	const over = await played(t, { steps: [{ response: "" }, tool("run_command", "ACTIVE"), tool("run_command", "DONE"), { response: "" }, tool("run_command", "ACTIVE"), { sleep: 4000 }, { response: "Done." }] }, { maxTurns: 2 });
	assert.equal(over.end, "limit");
	assert.equal(over.turns, 2);
	const just = await played(t, { steps: [{ response: "Done." }] }, { maxTurns: 1 });
	assert.equal(just.end, "done");
	const tokens = await played(t, { steps: [{ response: "" }, tool("run_command", "ACTIVE"), { sleep: 4000 }] }, { maxTokens: 100 });
	assert.equal(tokens.end, "limit");
});

test("a run that is stopped does nothing more with pi-dispatch's tools, and what it asks after that is no question", async (t) => {
	const question = { call: { name: "await_human_input", args: { key: "colour", question: "Blue or green?" } } };
	const forged = await played(t, { ignoreStop: true, steps: [{ response: "Working." }, { step_type: "user_input", state: "DONE" }, { sleep: 200 }, question, { sleep: 9000 }] }, { factories: createAwaitInput({ sessionFile: "/nowhere/session.jsonl" }).factories });
	assert.equal(forged.end, "other-voice");
	assert.equal(forged.terminal, null);
	assert.match(forged.answer, /not let through|has ended/);
	const late = await played(t, { ignoreStop: true, steps: [{ response: "" }, tool("run_command", "ACTIVE"), { sleep: 200 }, { call: { name: "report_progress", args: { phase: "Late" } } }, { sleep: 9000 }] }, { maxTurns: 1, factories: createReportProgress().factories });
	assert.equal(late.end, "limit");
	assert.match(late.answer, /not let through|has ended/);
});

test("words nobody here sent beside a question end the run as that, whichever of the two is told first", async (t) => {
	const question = { call: { name: "await_human_input", args: { key: "merge", question: "May I merge?" } } }, voice = { step_type: "user_input", state: "DONE" };
	for (const steps of [[question, voice, { sleep: 9000 }], [question, { sleep: 200 }, voice, { sleep: 9000 }]]) {
		const run = await played(t, { ignoreStop: true, steps }, { factories: createAwaitInput({ sessionFile: "/nowhere/session.jsonl" }).factories });
		assert.equal(run.end, "other-voice");
		assert.equal(run.terminal, null, "nobody is asked to answer after words that pass for theirs");
	}
});

test("a run in which its model never answered is not done, whatever it says", async (t) => {
	const run = await played(t, { steps: [] });
	assert.equal(run.said, "SUCCESS");
	assert.equal(run.end, "failed");
});

test("each level of pi-dispatch's starts it on one it has", async (t) => {
	for (const [effort, asked] of [["off", "low"], ["minimal", "low"], ["low", "low"], ["medium", "medium"], ["high", "high"], ["xhigh", "xhigh"], ["max", "xhigh"]]) {
		const run = await played(t, { steps: [{ response: "Done." }] }, { effort });
		assert.ok(JSON.stringify(run.starts[0].args).includes(`"${asked}"`), `${effort}: ${run.starts[0].args}`);
	}
});

test("a question ends the run, and what it says after that is not the run's answer", async (t) => {
	const ask = createAwaitInput({ sessionFile: "/nowhere/session.jsonl" });
	const run = await played(t, { steps: [{ call: { name: "await_human_input", args: { key: "colour", question: "Blue or green?" } } }, { sleep: 4000 }, { response: "I chose blue." }] }, { factories: ask.factories });
	assert.equal(run.end, "parked");
	assert.equal(run.terminal.toolName, "await_human_input");
	assert.equal(run.text, "");
	const progress = await played(t, { steps: [{ call: { name: "report_progress", args: { phase: "Trying" } } }, { response: "Done." }] }, { factories: createReportProgress().factories });
	assert.equal(progress.end, "done");
	assert.deepEqual(progress.tools.map((x) => [x.name, x.state]), [["report_progress", "DONE"]], "it is listed by the name a person knows");
});

test("signed out, its own error, and a program that is not there are each their own ending", async (t) => {
	const out = await played(t, { exitAtOnce: 1, stderr: "Error: authentication required. Run 'agy' to log in, then retry.\n" });
	assert.equal(out.end, "signed-out");
	const wrong = await played(t, { steps: [{ response: "" }], status: "ERROR", error: "the model did not answer", exit: 1 });
	assert.equal(wrong.end, "failed");
	const gone = await played(t, {}, { bin: "/nowhere/agy" });
	assert.equal(gone.end, "no-tools");
	assert.equal(gone.exit.spawned, false);
});
