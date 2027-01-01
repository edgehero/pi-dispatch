import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { apartHere } from "./helpers/apart-here.mjs";
import { AGENT_NAME, OWN_TOOLS, PERMISSIONS, SIGN_IN_AT, homeFiles, nearestLevel, runAntigravity } from "../src/antigravity.mjs";
import { createAwaitInput } from "../src/await-input.mjs";
import { createReportProgress } from "../src/report-progress.mjs";

const FAKE = fileURLToPath(new URL("fixtures/fake-agy.mjs", import.meta.url));
/** One run of the adapter with a program that plays `play`. */
async function played(t, play, { bin = null, signIn = "MADE-UP", loseAt = null, ...options } = {}) {
	const root = tempDir("agy-");
	const at = (name) => join(root, name), file = at("play.json"), read = (name) => (existsSync(at(name)) ? readFileSync(at(name), "utf8").trim().split("\n") : []);
	writeFileSync(file, JSON.stringify(play));
	writeFileSync(at("agy"), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
	chmodSync(at("agy"), 0o755);
	const { apart, done } = await apartHere({ bin: bin ?? at("agy"), base: root, signIn });
	const run = await runAntigravity({ apart, work: at("repo"), rules: "RULES", messages: ["Do it."], connectMs: [5000], env: { PATH: process.env.PATH, FAKE: file }, ...(loseAt && { onEvent: (e) => { if ([e.event, e.step_update?.step_type, `${e.step_update?.step_type}-${e.step_update?.state === "DONE" ? "over" : ""}`].includes(loseAt)) apart.close(); } }), ...options }).finally(done);
	assert.deepEqual(readdirSync(root).filter((name) => name.startsWith("agent-")), [], "nothing of the agent is left behind");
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
	assert.deepEqual([run.usage, run.atLeast, run.served], [{ input: 100, output: 10, cacheRead: 40 }, false, 0], "what came from the cache stands beside the input, and what it thought in the output");
	const [start] = run.starts;
	assert.match(start.cwd, /\/empty$/);
	assert.deepEqual(start.env.filter((name) => /AGY|GEMINI|SECRET|KEY|TOKEN/.test(name)), ["AGY_CLI_DISABLE_AUTO_UPDATE"]);
	for (const [flag, value] of [["--agent", AGENT_NAME], ["--model", "gemini-4-neon"], ["--effort", "low"], ["--conversation", "talk-0"]]) assert.equal(start.args[start.args.indexOf(flag) + 1], value);
	assert.ok(start.args.includes("--no-server"), "no server of its own outlives the run");
	assert.ok(!start.args.some((one) => /skip-permissions|sandbox/.test(one)), "nothing it may not do is approved for it");
});

test("its folder holds the rules, its agent, the skills and the one server, and takes every tool of its own away (issue #1842)", () => {
	const root = tempDir("agy-home-"), skill = join(root, "given", "tidy"), server = { url: "http://127.0.0.1:1/mcp", headers: { Authorization: "Bearer x" } };
	mkdirSync(join(skill, "scripts"), { recursive: true });
	writeFileSync(join(skill, "SKILL.md"), "TIDY");
	writeFileSync(join(skill, "scripts", "run.sh"), "#!/bin/sh\n");
	chmodSync(join(skill, "scripts", "run.sh"), 0o755);
	const files = homeFiles({ dir: "/run/1", work: "/workspace/repo", rules: "RULES", skills: [skill], names: ["bash", "read"], server, talk: [{ at: "home/.gemini/antigravity-cli/conversations/one", data: "b25l" }] });
	const at = (path) => files.find((file) => file.at === path), text = (path) => at(path).text ?? Buffer.from(at(path).data, "base64").toString();
	assert.deepEqual(files.map((file) => file.at), [
		"home/.gemini/config/AGENTS.md", `home/.gemini/config/agents/${AGENT_NAME}.md`, "skills/tidy/SKILL.md", "skills/tidy/scripts/run.sh", "home/.gemini/config/skills.json", "home/.gemini/config/mcp_config.json",
		"home/.gemini/antigravity-cli/settings.json", "home/.gemini/antigravity-cli/conversations/one",
	], "no hook: one that breaks lets everything through");
	assert.equal(text("home/.gemini/config/AGENTS.md"), "RULES");
	assert.deepEqual([text("skills/tidy/SKILL.md"), at("skills/tidy/SKILL.md").exec, at("skills/tidy/scripts/run.sh").exec], ["TIDY", false, true]);
	assert.deepEqual(JSON.parse(text("home/.gemini/config/skills.json")), { entries: [{ path: "/run/1/skills" }] });
	// Its agent has one tool of its own and says where the work is, since its own words name an empty folder for that.
	const agent = text(`home/.gemini/config/agents/${AGENT_NAME}.md`), head = agent.split("---")[1];
	assert.match(head, /^tools:\n  - update_steps\nmainAgent: true$/m);
	assert.ok(OWN_TOOLS.includes("update_steps") && agent.includes("Your work is in /workspace/repo."));
	assert.deepEqual(JSON.parse(text("home/.gemini/antigravity-cli/settings.json")), { useG1Credits: false, sharedServer: "off", permissions: { deny: ["command(*)", "unsandboxed(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)"], allow: ["mcp(pi-dispatch/*)"] } });
	assert.ok(Object.isFrozen(PERMISSIONS) && Object.isFrozen(PERMISSIONS.deny));
	assert.deepEqual(JSON.parse(text("home/.gemini/config/mcp_config.json")), { mcpServers: { "pi-dispatch": { serverUrl: server.url, headers: server.headers, timeoutSeconds: -1, tools: { bash: { eager: true, background: "off" }, read: { eager: true, background: "off" } } } } });
	assert.throws(() => homeFiles({ dir: "/run/1", work: "/w", rules: "", skills: [skill, join(root, "other", "tidy")], server }), /two skills have one name/);
});

test("it has its sign-in where it looks for one, and none where it runs without", async (t) => {
	assert.equal(SIGN_IN_AT, "home/.gemini/antigravity-cli/antigravity-oauth-token-unified", "where the real program keeps one, measured with 1.6.7 (issue #1871)");
	for (const [signedIn, there] of [[true, "MADE-UP"], [false, ""]]) {
		const run = await played(t, { say: `../${SIGN_IN_AT}`, steps: [{ response: "Done." }] }, { signedIn });
		assert.deepEqual([run.end, run.heard, readFileSync(run.at("said"), "utf8")], ["done", ["Do it."], there]);
		// It reads that one only where an empty file of this name stands beside it.
		const files = [], apart = { start: (make) => { files.push(...make("/run/1").files); throw new Error("seen"); } };
		await runAntigravity({ apart, work: "/w", rules: "", messages: ["x"], signedIn }).catch(() => {});
		assert.deepEqual(files.filter((file) => file.at.includes("oauth-token")), signedIn ? [{ at: `${SIGN_IN_AT}-session`, text: "" }] : []);
	}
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
	const unknown = await played(t, { steps: [tool("run_command", "ACTIVE"), tool("run_command", "ERROR", { error: { message: 'unknown tool: "run_command" \u2014 check spelling' } }), { response: "Done." }] });
	assert.equal(unknown.end, "done", "a tool it was never offered does nothing, as with pi");
	for (const name of ["run_command", "read_file", "invoke_subagent", "a_new_one"]) assert.equal((await played(t, { steps: [{ step_type: name === "invoke_subagent" ? "subagent" : "tool", state: "DONE", tool_name: name }, { sleep: 4000 }, { response: "Done." }] })).end, "forbidden", name);
	assert.equal((await played(t, { steps: [...OWN_TOOLS.map((name) => tool(name, "DONE")), { response: "Done." }] })).end, "done", "the ones it keeps read and write nothing of the job");
	const voice = await played(t, { steps: [{ response: "Working." }, { step_type: "user_input", state: "DONE" }, { sleep: 4000 }, { response: "Done." }] });
	assert.equal(voice.end, "other-voice");
	const after = await played(t, { ignoreStop: true, steps: [...Array.from({ length: 10 }, () => EMPTY).flat(), { step_type: "user_input", state: "DONE", step_index: 900 }, { sleep: 200 }] });
	assert.equal(after.end, "other-voice", "also where it was stopped a moment before");
});

test("messages of its own are no other voice, and one that comes while it works is a turn of its own", async (t) => {
	const run = await played(t, { steps: [{ sleep: 500 }, { response: "One." }, { endTurn: true }, { response: "Two." }] }, { steer: [{ after: 100, text: "Also this." }] });
	assert.equal(run.end, "done");
	assert.deepEqual(run.heard, ["Do it.", "Also this."]);
	assert.equal(run.text, "Two.");
});

test("a limit stops it once it goes on past it, and an answer that ends right there counts", async (t) => {
	const over = await played(t, { steps: [{ response: "" }, tool("update_steps", "ACTIVE"), tool("update_steps", "DONE"), { response: "" }, tool("update_steps", "ACTIVE"), { sleep: 4000 }, { response: "Done." }] }, { maxTurns: 2 });
	assert.equal(over.end, "limit");
	assert.equal(over.turns, 2);
	const just = await played(t, { steps: [{ response: "Done." }] }, { maxTurns: 1 });
	assert.equal(just.end, "done");
	const tokens = await played(t, { steps: [{ response: "" }, tool("run_command", "ACTIVE"), { sleep: 4000 }] }, { maxTokens: 100 });
	assert.equal(tokens.end, "limit");
});

const COUNTED = { input_tokens: 100, output_tokens: 10, thinking_tokens: 5, cache_read_tokens: 40 }, EMPTY = [{ response: "" }, { step_type: "error_message", state: "DONE" }];

test("a limit holds where nothing else happens: answers that are empty, one message more, and a talk it has shortened (issue #1842)", async (t) => {
	const forever = Array.from({ length: 30 }, () => [...EMPTY, { sleep: 40 }]).flat();
	for (const limit of [{ maxTurns: 2 }, { maxTokens: 300 }]) {
		const empty = await played(t, { steps: forever }, limit);
		assert.equal(empty.end, "limit", JSON.stringify(limit));
		assert.ok(empty.turns < 20, `${empty.turns} answers`);
	}
	const bare = await played(t, { steps: Array.from({ length: 30 }, () => [{ response: "" }, { sleep: 40 }]).flat() }, { maxTurns: 2 });
	assert.deepEqual([bare.end, bare.turns < 20], ["limit", true], "one answer after another, with no line between them");
	const by = await played(t, { steps: forever });
	assert.equal(by.end, "failed", "without a limit it is stopped too, for it never stops asking by itself");
	assert.ok(by.turns >= 10 && by.turns < 25, `${by.turns} answers`);
	const turns = [{ response: "One." }, { endTurn: true }, { sleep: 300 }, { response: "Two." }, { endTurn: true }, { sleep: 300 }, { response: "Three." }];
	const more = await played(t, { steps: turns }, { maxTurns: 1, messages: ["Do it.", "And this.", "And that."] });
	assert.deepEqual([more.end, more.turns <= 2], ["limit", true]);
	const steered = await played(t, { steps: turns }, { maxTurns: 1, steer: [{ after: 60_000, text: "Later." }] });
	assert.deepEqual([steered.end, steered.turns], ["limit", 1], "a message that would come later has no turn left either");
	const all = await played(t, { steps: turns }, { maxTurns: 3, messages: ["Do it.", "And this.", "And that."] });
	assert.deepEqual([all.end, all.turns, all.text], ["done", 3, "Three."]);
	const short = await played(t, { steps: [{ response: "" }, { step_type: "checkpoint", state: "DONE", usage: COUNTED }, { sleep: 4000 }, { response: "Done." }] }, { maxTokens: 300 });
	assert.deepEqual([short.end, short.turns], ["limit", 1], "it goes on by itself after that");
});

test("everything it says it used is counted: a talk it shortened, an answer that broke, one that came after it was stopped, and its own sum where that is larger (issue #1842)", async (t) => {
	const twice = { input: 200, output: 20, cacheRead: 80 };
	const short = await played(t, { steps: [{ step_type: "checkpoint", state: "DONE", usage: COUNTED }, { response: "Done." }] });
	assert.deepEqual([short.end, short.turns, short.usage], ["done", 1, twice]);
	const broke = await played(t, { steps: [{ step_type: "agent_response", state: "ACTIVE" }, { step_type: "agent_response", state: "ERROR", usage: COUNTED }, { response: "Done." }] });
	assert.deepEqual([broke.end, broke.turns, broke.usage], ["done", 2, twice]);
	const late = await played(t, { ignoreStop: true, steps: [{ response: "" }, tool("update_steps", "ACTIVE"), { sleep: 200 }, { response: "Late." }] }, { maxTurns: 1 });
	assert.deepEqual([late.end, late.usage, late.atLeast], ["limit", twice, true]);
	const usage = { input_tokens: 700, output_tokens: 5, cache_read_tokens: 0 }, sum = await played(t, { usage, steps: [{ response: "Done." }] });
	assert.deepEqual(sum.usage, { input: 700, output: 10, cacheRead: 40 });
	const on = await played(t, { usage, steps: [{ response: "Done." }] }, { conversation: "talk-0" });
	assert.deepEqual(on.usage, { input: 100, output: 10, cacheRead: 40 }, "in a talk that goes on, its sum holds the runs before this one");
});

test("a run says at least wherever something it used may be in no line, and not where all of it was told (issue #1842)", async (t) => {
	const error = { step_type: "error_message", state: "DONE" }, done = { response: "Done." }, work = [tool("update_steps", "ACTIVE"), tool("update_steps", "DONE")];
	const atLeast = async (play, options) => { const run = await played(t, play, options); return [run.end, run.atLeast]; };
	assert.deepEqual(await atLeast({ steps: [{ response: "" }, ...work, done] }), ["done", false]);
	assert.deepEqual(await atLeast({ steps: [...EMPTY, { step_type: "agent_response", state: "ERROR", usage: COUNTED }, error, done] }), ["done", false], "an empty answer and a broken one tell what they took");
	assert.deepEqual(await atLeast({ steps: [{ response: "" }, ...work, error, done] }), ["done", true], "a try after a tool that got no answer");
	assert.deepEqual(await atLeast({ steps: [...EMPTY, error, done] }), ["done", true], "one more after an empty answer");
	assert.deepEqual(await atLeast({ steps: [error, done] }), ["done", true], "the first of all");
	assert.deepEqual(await atLeast({ steps: [done, { endTurn: true }, error, done] }, { messages: ["Do it.", "And this."] }), ["done", true], "the first of a second message, which the answer before it tells nothing of");
	assert.deepEqual(await atLeast({ steps: [done, { endTurn: true }, done] }, { messages: ["Do it.", "And this."] }), ["done", false]);
	assert.deepEqual(await atLeast({ steps: [{ step_type: "agent_response", state: "DONE" }, ...work, done] }), ["done", true], "an answer that does not tell what it took");
	// A talk it could not shorten, and one that something outside ended: its program ends by itself, with a result.
	for (const play of [{ status: "ERROR", exit: 3 }, { status: "ERROR", exit: 1, error: "interrupted" }, { status: "ERROR" }, { exit: 1 }]) assert.deepEqual(await atLeast({ ...play, steps: [{ response: "" }, ...work] }), ["failed", true], JSON.stringify(play));
	const killed = await played(t, { steps: [{ response: "" }, ...work, { sleep: 9000 }] }, { onEvent: (e, _at, program) => { if (e.step_update?.step_type === "tool" && e.step_update.state === "DONE") program.kill("SIGKILL"); } });
	assert.deepEqual([killed.end, killed.exit.signal, killed.said, killed.atLeast], ["failed", "SIGKILL", null, true]);
});

test("ten answers in a row that did nothing end a run without a limit, and what did something begins that count again (issue #1842)", async (t) => {
	const empties = (n) => Array.from({ length: n }, () => EMPTY).flat(), work = [tool("update_steps", "ACTIVE"), tool("update_steps", "DONE")], done = { response: "Done." };
	assert.equal((await played(t, { steps: [...empties(9), done] })).end, "done");
	assert.equal((await played(t, { steps: [...empties(10), { sleep: 4000 }, done] })).end, "failed");
	assert.equal((await played(t, { steps: [...empties(6), ...work, ...empties(6), done] })).end, "done", "a tool did something");
	assert.equal((await played(t, { steps: [...empties(6), done, { endTurn: true }, ...empties(6), done] }, { messages: ["Do it.", "And this."] })).end, "done", "a message was answered");
	const unknown = (n, each = 1) => Array.from({ length: n }, () => [{ response: "" }, ...Array(each).fill(tool("no_such_tool", "ERROR", { error: { message: 'unknown tool: "no_such_tool"' } }))]).flat();
	assert.equal((await played(t, { steps: [...unknown(10), { sleep: 4000 }, done] })).end, "failed", "a tool there is none of does nothing");
	assert.equal((await played(t, { steps: [...unknown(5, 3), done] })).end, "done", "three of them in one answer are one answer");
	const fails = Array.from({ length: 12 }, () => [{ response: "" }, tool("update_steps", "ERROR", { error: { message: "no such step" } })]).flat();
	assert.equal((await played(t, { steps: [...fails, done] })).end, "done", "a tool that fails is work that goes on");
	// A test suite that fails beside an empty answer each time: pi-dispatch ran it each time.
	const suite = tool("mcp_pi-dispatch_bash", "ERROR", { error: { message: "Command exited with code 1" } }), failing = Array.from({ length: 12 }, () => [...EMPTY, { response: "" }, suite]).flat();
	assert.equal((await played(t, { steps: [...failing, done] })).end, "done", "a command that fails did something");
	const refused = Array.from({ length: 12 }, () => [...EMPTY, { response: "" }, tool("run_command", "ERROR", { error: { message: "permission denied" } })]).flat();
	assert.equal((await played(t, { steps: [...refused, { sleep: 4000 }, done] })).end, "failed", "one of its own that was refused did nothing");
});

test("a run that lost pi-dispatch's tools is not done, whatever it says, and one that came back to them is (issue #1842)", async (t) => {
	const progress = { call: { name: "report_progress", args: { phase: "Trying" } } }, { factories } = createReportProgress();
	const back = await played(t, { steps: [{ leave: "back" }, progress, { response: "Done." }] }, { factories });
	assert.deepEqual([back.end, back.served, back.tools.map((x) => [x.name, x.state])], ["done", 1, [["report_progress", "DONE"]]]);
	const gone = await played(t, { steps: [{ leave: true }, { response: "I ran the tests." }] }, { factories });
	assert.deepEqual([gone.said, gone.end, gone.served], ["SUCCESS", "tools-lost", 0]);
	const name = "mcp_pi-dispatch_report_progress", unknown = (one) => [tool(one, "ACTIVE"), tool(one, "ERROR", { error: { message: `unknown tool: "${one}" \u2014 check spelling` } }), { sleep: 300 }, { response: "Done." }];
	assert.equal((await played(t, { steps: unknown(name) }, { factories })).end, "tools-lost", "one it was given and its program does not know");
	assert.equal((await played(t, { steps: unknown(`${name}s`) }, { factories })).end, "done", "a name its model made up is a mistake it can go on from");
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
	assert.deepEqual([run.text, run.atLeast], ["", true], "it asks its model at once after a tool, and nothing tells of that one");
	const lost = await played(t, { steps: [{ call: { name: "await_human_input", args: { key: "size", question: "One or two?" } } }, { sleep: 9000 }] }, { factories: createAwaitInput({ sessionFile: "/nowhere/session.jsonl" }).factories, loseAt: "tool-over" });
	assert.deepEqual([lost.end, lost.terminal, lost.talk], ["failed", null, null], "nobody is asked what the run could not hear");
	const progress = await played(t, { steps: [{ call: { name: "report_progress", args: { phase: "Trying" } } }, { response: "Done." }] }, { factories: createReportProgress().factories });
	assert.equal(progress.end, "done");
	assert.deepEqual(progress.tools.map((x) => [x.name, x.state]), [["report_progress", "DONE"]], "it is listed by the name a person knows");
});

test("its talk is handed back and goes on in a new folder, and where its own user is gone there is none", async (t) => {
	const first = await played(t, { keep: "TALK", steps: [{ response: "Done." }] });
	assert.deepEqual(first.talk, [{ at: "home/.gemini/antigravity-cli/conversations/talk-1.db", data: Buffer.from("TALK").toString("base64") }]);
	const next = await played(t, { say: "../home/.gemini/antigravity-cli/conversations/talk-1.db", steps: [{ response: "Done." }] }, { talk: first.talk, conversation: first.conversation });
	assert.equal(readFileSync(next.at("said"), "utf8"), "TALK");
	const lines = [];
	const lost = await played(t, { steps: [{ response: "Working." }, { sleep: 9000 }] }, { log: (...line) => lines.push(line), loseAt: "agent_response" });
	assert.deepEqual([lost.end, lost.talk, lines.filter(([name]) => name === "agent_talk_not_kept")], ["failed", null, [["agent_talk_not_kept", { reason: "holder-gone" }]]]);
	const early = await played(t, { connectAfter: 9, steps: [] }, { loseAt: "init", connectMs: [5000, 5000] });
	assert.deepEqual([early.end, early.startsTold, early.exit.lost], ["no-tools", 1, true], "and it is not started again where nothing can");
});

test("signed out, its own error, and a program that is not there are each their own ending", async (t) => {
	const out = await played(t, { exitAtOnce: 1, stderr: "Error: authentication required. Run 'agy' to log in, then retry.\n" });
	assert.equal(out.end, "signed-out");
	// As the real one said each of these before it did anything (1.6.7, with a made-up sign-in).
	for (const [said, end] of [["error: Request had invalid authentication credentials.", "signed-out"], ["error: The caller does not have permission\n\nRun /logout to sign in with another account.", "no-account"], ['error: Eligibility check failed: Get "https://www.googleapis.com/oauth2/v2/userinfo": Forbidden', "no-account"]]) assert.equal((await played(t, { exitAtOnce: 1, stderr: `${said}\n` })).end, end, said);
	const wrong = await played(t, { steps: [{ response: "" }], status: "ERROR", error: "the model did not answer", exit: 1 });
	assert.equal(wrong.end, "failed");
	for (const more of [{ exit: 3 }, { status: "ERROR" }]) assert.equal((await played(t, { steps: [{ response: "Done." }], ...more })).end, "failed", `it takes both to be done: ${JSON.stringify(more)}`);
	const over = await played(t, { steps: [{ response: "Working." }], status: "ERROR", error: "agent executor error: Error 401, Message: Request had invalid authentication credentials., Status: UNAUTHENTICATED", exit: 3 });
	assert.equal(over.end, "signed-out", "one that ended while it worked");
	// As the real one said it (1.6.7) where its provider answered 429 half way.
	const words = "RESOURCE_EXHAUSTED (code 429): You have exhausted your capacity on this model. Your quota will reset after 1h59m32s.";
	const full = await played(t, { steps: [{ response: "Working." }], status: "ERROR", error: "You have exhausted your quota on this model.", exit: 1, stderr: `error: You have exhausted your quota on this model.\nAGY_ERROR: ${JSON.stringify({ short_error: words, status: "RESOURCE_EXHAUSTED", error_code: 429 })}\n` });
	assert.deepEqual([full.end, full.why, over.why], ["plan-full", words, undefined]);
	assert.deepEqual([wrong.why, (await played(t, { steps: [], exit: 1 })).why], ["the model did not answer", null], "what it said of any other end, where it said something");
	const none = await played(t, { steps: [], status: "ERROR", error: "failed to construct executor: plan model not specified; you must specify a valid model", exit: 3 });
	assert.equal(none.end, "no-account");
	const gone = await played(t, {}, { bin: "/nowhere/agy" });
	assert.equal(gone.end, "no-tools");
	assert.equal(gone.exit.spawned, false);
});

test("a level its model lacks is changed for the nearest one before anything is asked, and a model its account lacks ends it at once (issue #1843)", async (t) => {
	const of = async (play, effort) => { const run = await played(t, { steps: [{ response: "Done." }], ...play }, { model: "m", effort }); return [run.end, run.startsTold, run.starts.map(({ args }) => (args.includes("--effort") ? args[args.indexOf("--effort") + 1] : null))]; };
	assert.deepEqual(await of({ levels: ["low", "medium", "high"] }, "max"), ["done", 1, ["xhigh", "high"]]);
	assert.deepEqual(await of({ levels: ["low", "high"] }, "medium"), ["done", 1, ["medium", "high"]], "the next one up, as pi does it");
	assert.deepEqual(await of({ levels: [] }, "high"), ["done", 1, ["high", null]], "a model without levels gets none");
	assert.deepEqual(await of({ noModel: true }, "high"), ["no-model", 1, ["high"]]);
	assert.deepEqual(await of({ noService: true }, "high"), ["no-account", 1, ["high"]], "with no list beside it, its service gave no models at all: seen while that was away");
	assert.deepEqual(await of({ levels: ["other"] }, "high"), ["done", 1, ["high", null]]);
	assert.deepEqual([nearestLevel("xhigh", ["low"]), nearestLevel("low", ["high", "xhigh"]), nearestLevel("low", [])], ["low", "high", null]);
});
