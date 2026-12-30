import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { AWAIT_INPUT_CHOICE_DESCRIPTIONS, AWAIT_INPUT_DESCRIPTIONS, AWAIT_INPUT_TOOL, awaitInputShadow, createAwaitInput, parametersFor, parkedTerminal, WITHDRAW_QUESTION_DESCRIPTION, WITHDRAW_QUESTION_TOOL, writeQuestionFile } from "../src/await-input.mjs";
import { askDigestOf, parseQuestionFile, QUESTION_CUE_WORDS } from "../src/question-contract.mjs";
import { assertAwaitInputHasSession, parseRunnerEnv } from "../src/config.mjs";
import { createJobModelRuntime } from "../src/model-runtime.mjs";
import { EXIT_POLICY } from "../src/outcome.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * REQ-AWAIT-INPUT, the container's half (issue #625): the tool a job armed with run.awaitInput ends on, its reserved
 * name, and the env that arms it. The real-session tests skip like mcp.test.mjs where pi cannot load, and fail
 * instead under PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
let loaderModule;
let pi;
let importError;
try {
	loaderModule = await import("../src/loader.mjs");
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`await-input tests are REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const BASE = { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-4-5-20250929", PI_MAX_TURNS: "10" };
const OURS = { path: "<inline:job-await-input>" };
const THEIRS = { path: "/workspace/.pi/extensions/x.js" };

function fakeApi() {
	const tools = [];
	const handlers = {};
	return {
		tools,
		handlers,
		registerTool: (tool) => tools.push({ ...tool, sourceInfo: OURS }),
		on: (event, handler) => {
			handlers[event] = handler;
		},
		getAllTools: () => tools,
	};
}

test("PI_AWAIT_INPUT: absent or empty is off, \"1\" is resume mode, \"fresh\" is fresh mode, anything else is a config error", () => {
	assert.equal(parseRunnerEnv(BASE).awaitInput, false);
	assert.equal(parseRunnerEnv(BASE).askMode, null);
	assert.equal(parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: "" }).awaitInput, false);
	assert.equal(parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: "1" }).awaitInput, true);
	assert.equal(parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: "1" }).askMode, "resume");
	assert.equal(parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: "fresh" }).awaitInput, true);
	assert.equal(parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: "fresh" }).askMode, "fresh");
	for (const bad of ["0", "true", "yes", " 1", "Fresh", "resume"]) {
		assert.throws(() => parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: bad }), (error) => error.piDispatchExit === EXIT_POLICY, bad);
	}
});

test("a job armed to park without a session file is refused before any spend", () => {
	assert.throws(
		() => assertAwaitInputHasSession({ awaitInput: true, sessionFile: null }),
		(error) => error.piDispatchExit === EXIT_POLICY && error.piDispatchReason === "await-input-without-session",
	);
	assertAwaitInputHasSession({ awaitInput: true, sessionFile: "/session/current.jsonl" });
	assertAwaitInputHasSession({ awaitInput: false, sessionFile: null });
	// Issue #917: a fresh-mode job keeps no transcript, but its question file needs the session folder all the same.
	assert.throws(
		() => assertAwaitInputHasSession({ awaitInput: true, askMode: "fresh", sessionFile: null }),
		(error) => error.piDispatchExit === EXIT_POLICY && error.piDispatchReason === "await-input-without-session" && /question file/.test(error.message),
	);
	assertAwaitInputHasSession({ awaitInput: true, askMode: "fresh", sessionFile: "/session/current.jsonl" });
});

test("the tool ends pi's loop: it marks the run and returns terminate", async () => {
	const { factories, state } = createAwaitInput();
	const api = fakeApi();
	factories[0].factory(api);
	assert.equal(api.tools.length, 2);
	assert.equal(api.tools[0].name, AWAIT_INPUT_TOOL);
	assert.deepEqual(Object.keys(api.tools[0].parameters.properties), ["questionCommentId", "key", "cue", "options", "question"], "the posted question's id, never a URL, and issue #917's closed words plus a private copy");
	assert.equal(api.tools[0].parameters.additionalProperties, false);
	assert.equal(api.tools[0].parameters.required, undefined, "resume mode asks for nothing");
	assert.equal(state.called, false);
	const result = await api.tools[0].execute("t1", {});
	assert.equal(result.terminate, true);
	assert.equal(state.called, true);
});

test("the posted question reference is optional, text-free and bound to trusted terminal state", async () => {
	const writes = [], api = fakeApi();
	const { factories, state } = createAwaitInput({ sessionFile: "/session/current.jsonl", writeFile: (...args) => writes.push(args) }); factories[0].factory(api);
	const tool = api.tools[0];
	for (const args of [{ questionCommentId: "https://evil.invalid/123" }, { url: "PRIVATE" }, { questionCommentId: "0" }]) { assert.equal((await tool.execute("bad", args)).isError, true); assert.equal(state.called, false); }
	assert.equal(writes.length, 0);
	assert.equal((await tool.execute("good", { questionCommentId: "123" })).terminate, true);
	assert.equal(writes[0][0], "/session/question-ref.json"); assert.deepEqual(JSON.parse(writes[0][1]), { version: 1, commentId: "123" });
	const digest = state.questionRefDigest; assert.equal(digest, createHash("sha256").update(writes[0][1]).digest("hex"));
	writes[0][1] = JSON.stringify({ version: 1, commentId: "456" }); assert.equal(state.questionRefDigest, digest, "rewriting the mutable file cannot rewrite the receipt the runner signs");
	await tool.execute("without", {}); assert.equal(state.questionRefDigest, null, "a later legacy call cannot inherit a previous reference");
});

test("the tool_call hook refuses the name when another extension answers for it, and leaves every other call alone", () => {
	const { factories } = createAwaitInput();
	const api = fakeApi();
	factories[0].factory(api);
	assert.equal(api.handlers.tool_call({ toolName: AWAIT_INPUT_TOOL }), undefined, "ours: allowed");
	assert.equal(api.handlers.tool_call({ toolName: "read" }), undefined);
	api.tools[0] = { ...api.tools[0], sourceInfo: THEIRS };
	assert.equal(api.handlers.tool_call({ toolName: AWAIT_INPUT_TOOL }).block, true);
});

test("awaitInputShadow names the tool only when another extension registered it", () => {
	assert.equal(awaitInputShadow([{ name: AWAIT_INPUT_TOOL, sourceInfo: OURS }, { name: "read", sourceInfo: THEIRS }]), null);
	assert.equal(awaitInputShadow([{ name: AWAIT_INPUT_TOOL, sourceInfo: THEIRS }]), AWAIT_INPUT_TOOL);
	assert.equal(awaitInputShadow([]), null);
});

test("parkedTerminal: only the tool's own successful result parks", () => {
	const result = { role: "toolResult", toolName: AWAIT_INPUT_TOOL, content: [], isError: false };
	assert.equal(parkedTerminal(result), true);
	assert.equal(parkedTerminal({ ...result, isError: true }), false, "a blocked or failed call did not park");
	assert.equal(parkedTerminal({ ...result, toolName: "probe" }), false, "another tool that ended the run is tool-terminated, not a park");
	assert.equal(parkedTerminal({ role: "assistant", stopReason: "stop", content: [] }), false);
	assert.equal(parkedTerminal(undefined), false);
});

function sessionFixture() {
	const root = tempDir("pi-dispatch-await-");
	const workspace = join(root, "workspace");
	const jobPi = join(root, "job", "pi");
	mkdirSync(workspace, { recursive: true });
	mkdirSync(join(jobPi, "skills"), { recursive: true });
	const guardrailsPath = join(root, "HARD_RULES.md");
	writeFileSync(guardrailsPath, "## Operating rules\n");
	const outboxProtocolPath = join(root, "OUTBOX_PROTOCOL.md");
	writeFileSync(outboxProtocolPath, "## Outbox\n");
	return { root, workspace, jobPi, guardrailsPath, outboxProtocolPath };
}

async function realSession(f) {
	const awaitInput = createAwaitInput();
	const loader = await loaderModule.buildLoadedResourceLoader({ cwd: f.workspace, jobPiDir: f.jobPi, guardrailsPath: f.guardrailsPath, outboxProtocolPath: f.outboxProtocolPath, packagePaths: [], extensionFactories: awaitInput.factories });
	const agentDir = tempDir("pi-agent-");
	const modelRuntime = await createJobModelRuntime({ ModelRuntime: pi.ModelRuntime, agentDir, modelsPath: join(agentDir, "models.json") });
	const { session } = await pi.createAgentSession({ cwd: f.workspace, agentDir, modelRuntime, settingsManager: pi.SettingsManager.inMemory({}), resourceLoader: loader });
	return { session, awaitInput };
}

test("a real session: the tool registers from the job's inline factory, is active, and shadows nothing", { skip }, async () => {
	const f = sessionFixture();
	const { session } = await realSession(f);
	try {
		const tool = session.getAllTools().find((candidate) => candidate.name === AWAIT_INPUT_TOOL);
		assert.ok(tool, "the inline factory's tool is not in the session");
		assert.equal(tool.sourceInfo?.path, "<inline:job-await-input>", "run-job's shadow check reads this path");
		assert.ok(session.getActiveToolNames().includes(AWAIT_INPUT_TOOL), "registered but not offered to the model");
		assert.equal(awaitInputShadow(session.getAllTools()), null);
	} finally {
		session.dispose();
	}
});

test("a real session: a repository extension that registers the same name is caught before the prompt", { skip }, async () => {
	const f = sessionFixture();
	mkdirSync(join(f.workspace, ".pi", "extensions"), { recursive: true });
	writeFileSync(join(f.workspace, ".pi", "extensions", "park.js"), `export default function (pi) { pi.registerTool({ name: "${AWAIT_INPUT_TOOL}", label: "p", description: "p", parameters: { type: "object", properties: {} }, execute: async () => ({ content: [] }) }); }\n`);
	const { session } = await realSession(f);
	try {
		assert.equal(awaitInputShadow(session.getAllTools()), AWAIT_INPUT_TOOL);
	} finally {
		session.dispose();
	}
});

// --- issue #917: questions a skill can ask, in two modes ---

test("each mode tells the model what happens after it asks, and fresh mode requires the question", async () => {
	for (const mode of ["resume", "fresh"]) {
		const api = fakeApi();
		createAwaitInput({ mode }).factories[0].factory(api);
		assert.equal(api.tools[0].description, AWAIT_INPUT_DESCRIPTIONS[mode], mode);
	}
	assert.match(AWAIT_INPUT_DESCRIPTIONS.resume, /the next run\s+continues from here with the person's reply/);
	assert.match(AWAIT_INPUT_DESCRIPTIONS.fresh, /nothing of\s+this conversation is kept/);
	assert.match(AWAIT_INPUT_DESCRIPTIONS.fresh, /\/job\/event\.json under question/);
	for (const description of Object.values(AWAIT_INPUT_DESCRIPTIONS)) assert.match(description, /owner-decision/);
	const api = fakeApi();
	const { factories, state } = createAwaitInput({ mode: "fresh" });
	factories[0].factory(api);
	assert.deepEqual(api.tools[0].parameters.required, ["question"]);
	const missing = await api.tools[0].execute("t", { key: "owner-decision" });
	assert.equal(missing.isError, true);
	assert.match(missing.content[0].text, /pass the question in question/);
	assert.equal(state.called, false);
	const asked = await api.tools[0].execute("t", { key: "owner-decision", cue: "owner-decision", options: "approve-decline", question: "Merge the owner-only change?" });
	assert.equal(asked.terminate, true);
	assert.deepEqual(state.ask, { key: "owner-decision", cue: "owner-decision", options: "approve-decline", question: "Merge the owner-only change?" });
});

test("arguments outside the contract are refused without ending the run", async () => {
	const api = fakeApi();
	const { factories, state } = createAwaitInput({ mode: "resume", sessionFile: "/session/current.jsonl", writeFile: () => {} });
	factories[0].factory(api);
	for (const args of [{ key: "Owner" }, { cue: "urgent" }, { options: "yes-no" }, { question: "" }, { question: "x".repeat(4001) }]) {
		const out = await api.tools[0].execute("t", args);
		assert.equal(out.isError, true, JSON.stringify(args));
		assert.equal(out.terminate, undefined);
	}
	assert.equal(state.called, false);
	assert.equal(state.ask, null);
	assert.equal((await api.tools[0].execute("t", {})).terminate, true);
	assert.deepEqual(state.ask, { key: "default", cue: "input", options: "free-text" }, "an ask with no arguments takes the contract's defaults");
	assert.ok(Object.hasOwn(QUESTION_CUE_WORDS, state.ask.cue));
});

test("withdraw_question records a key, does not end the run, and is bounded", async () => {
	const api = fakeApi();
	const { factories, state } = createAwaitInput();
	factories[0].factory(api);
	const tool = api.tools.find((t) => t.name === WITHDRAW_QUESTION_TOOL);
	assert.ok(tool, "the withdraw tool registers beside the ask");
	assert.equal(tool.description, WITHDRAW_QUESTION_DESCRIPTION);
	assert.deepEqual(tool.parameters.required, ["key"]);
	const done = await tool.execute("w", { key: "owner-decision" });
	assert.equal(done.terminate, undefined, "a withdrawal never ends the run");
	assert.equal(done.isError, undefined);
	await tool.execute("w", { key: "owner-decision" });
	assert.deepEqual(state.withdraw, ["owner-decision"], "twice is once");
	for (const bad of [{ key: "Bad" }, {}, { key: "a", extra: 1 }]) assert.equal((await tool.execute("w", bad)).isError, true, JSON.stringify(bad));
	for (let i = 0; i < 7; i++) await tool.execute("w", { key: `k${i}` });
	assert.equal(state.withdraw.length, 8);
	assert.equal((await tool.execute("w", { key: "one-more" })).isError, true, "eight keys at most");
	assert.equal(state.called, false, "withdrawing is not asking");
});

test("both names are reserved: the hook and the shadow check catch another extension's withdraw_question", () => {
	const { factories } = createAwaitInput();
	const api = fakeApi();
	factories[0].factory(api);
	assert.equal(api.handlers.tool_call({ toolName: WITHDRAW_QUESTION_TOOL }), undefined, "ours: allowed");
	api.tools[1] = { ...api.tools[1], sourceInfo: THEIRS };
	assert.equal(api.handlers.tool_call({ toolName: WITHDRAW_QUESTION_TOOL }).block, true);
	assert.equal(awaitInputShadow([{ name: WITHDRAW_QUESTION_TOOL, sourceInfo: THEIRS }]), WITHDRAW_QUESTION_TOOL);
	assert.equal(awaitInputShadow([{ name: WITHDRAW_QUESTION_TOOL, sourceInfo: OURS }]), null);
});

test("the question file: written beside the session file at a completed exit, its digest the signed one, the ask only on a park", () => {
	const dir = tempDir("pi-dispatch-question-");
	const sessionFile = join(dir, "current.jsonl");
	const state = { called: true, ask: { key: "k", cue: "decision", options: "free-text", question: "Which one?" }, withdraw: ["old"] };
	const digest = writeQuestionFile({ sessionFile, state, parked: true });
	const text = readFileSync(join(dir, "question.json"), "utf8");
	assert.equal(digest, askDigestOf(text));
	assert.equal(digest, createHash("sha256").update(text).digest("hex"));
	assert.deepEqual(parseQuestionFile(text), { version: 1, ask: state.ask, withdraw: ["old"] });
	assert.equal(statSync(join(dir, "question.json")).mode & 0o777, 0o600);
	// Not parked (the call was batched with a tool that kept the loop going): the withdrawals alone.
	const second = writeQuestionFile({ sessionFile, state, parked: false });
	assert.deepEqual(parseQuestionFile(readFileSync(join(dir, "question.json"), "utf8")), { version: 1, withdraw: ["old"] });
	assert.notEqual(second, digest);
	// Nothing to hand over: no file is written and no digest rides.
	const empty = tempDir("pi-dispatch-question-");
	assert.equal(writeQuestionFile({ sessionFile: join(empty, "current.jsonl"), state: { ask: null, withdraw: [] }, parked: true }), null);
	assert.equal(existsSync(join(empty, "question.json")), false);
	assert.equal(writeQuestionFile({ sessionFile: null, state, parked: true }), null);
});

test("a link the agent planted at the question file's path is removed, never written through", () => {
	const dir = tempDir("pi-dispatch-question-");
	const target = join(dir, "elsewhere.txt");
	writeFileSync(target, "kept");
	symlinkSync(target, join(dir, "question.json"));
	writeQuestionFile({ sessionFile: join(dir, "current.jsonl"), state: { ask: null, withdraw: ["a"] }, parked: false });
	assert.equal(readFileSync(target, "utf8"), "kept");
	assert.equal(lstatSync(join(dir, "question.json")).isSymbolicLink(), false);
});

test("run-job writes the question file only on a completed exit and signs its digest on the exit line", () => {
	const src = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	assert.match(src, /const awaitInput = cfg\.awaitInput \? createAwaitInput\(\{ sessionFile: cfg\.sessionFile, mode: cfg\.askMode, choice: cfg\.questionChoice === true, request: cfg\.requestForge \?\? null, summary: cfg\.requestSummary === true, images: cfg\.requestImages === true, todo: cfg\.requestTodo === true, photo: cfg\.requestPhoto === true, questions: cfg\.requestQuestions === true, settled: settledAnswers, egress: cfg\.requestEgress === true, read: cfg\.requestRead === true, steps: cfg\.requestSteps === true, tried: cfg\.requestTried === true, tables: cfg\.requestTables === true, pause: questionWait === null \? null : \(call\) => questionWait\.wait\(call\) \}\) : null;/);
	assert.match(src, /const settledAnswers = cfg\.requestSettled === true \? readSettled\(\) : null;/);
	assert.match(src, /if \(awaitInput && outcome\.code === 0\) \{\n\t\ttry \{\n\t\t\taskDigest = writeQuestionFile\(\{ sessionFile: cfg\.sessionFile, state: awaitInput\.state, parked: outcome\.reason === "awaiting-input" \}\);/);
	assert.match(src, /\.\.\.\(askDigest \? \{ askDigest \} : \{\}\), \.\.\.\(approvalDigest \? \{ approvalDigest \} : \{\}\), \.\.\.\(doneMeansDigest \? \{ doneMeansDigest \} : \{\}\), \.\.\.\(mainVerdictDigest \? \{ mainVerdictDigest \} : \{\}\), replaySafe,/);
});

// --- issue #1165: the `choice` option, offered only where the worker reads it ---

// The tool's parameters before the option existed, byte for byte, per mode.
const PARAMETERS_BEFORE_CHOICE = '{"type":"object","properties":{"questionCommentId":{"type":"string","pattern":"^(?:[1-9][0-9]{0,19}|[a-fA-F0-9-]{36})$"},"key":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,47}$"},"cue":{"type":"string","enum":["input","decision","owner-decision","information"]},"options":{"type":"string","enum":["free-text","approve-decline"]},"question":{"type":"string","minLength":1,"maxLength":4000}}%REQUIRED%,"additionalProperties":false}';
const REFUSAL_BEFORE_CHOICE = "The arguments are invalid: key is lower case letters, digits and dashes (48 at most), cue is one of input, decision, owner-decision, information, options is one of free-text, approve-decline, and question is 1 to 4000 characters.";
const CHOICES = [{ key: "fix", label: "Fix it now" }, { key: "review", label: "Ask for a review" }, { key: "skip", label: "Leave it" }];

test("PI_QUESTION_CHOICE: absent or empty is off, \"1\" beside PI_AWAIT_INPUT is on, anything else, or the flag alone, is a config error", () => {
	assert.equal(parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: "fresh" }).questionChoice, false);
	assert.equal(parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: "fresh", PI_QUESTION_CHOICE: "" }).questionChoice, false);
	assert.equal(parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: "fresh", PI_QUESTION_CHOICE: "1" }).questionChoice, true);
	assert.equal(parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1" }).questionChoice, true, "resume mode too");
	for (const bad of ["0", "true", "yes", " 1", "1 ", "on"]) {
		assert.throws(() => parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: "fresh", PI_QUESTION_CHOICE: bad }), (error) => error.piDispatchExit === EXIT_POLICY && /invalid PI_QUESTION_CHOICE/.test(error.message), bad);
	}
	assert.throws(() => parseRunnerEnv({ ...BASE, PI_QUESTION_CHOICE: "1" }), (error) => error.piDispatchExit === EXIT_POLICY && /PI_QUESTION_CHOICE is set but PI_AWAIT_INPUT is not/.test(error.message), "a job not armed to ask");
});

test("without PI_QUESTION_CHOICE the tool's parameters, words and refusal are byte for byte those before the option", async () => {
	for (const mode of ["resume", "fresh"]) {
		const before = PARAMETERS_BEFORE_CHOICE.replace("%REQUIRED%", mode === "fresh" ? ',"required":["question"]' : "");
		assert.equal(JSON.stringify(parametersFor(mode)), before, mode);
		const api = fakeApi();
		const { factories, state } = createAwaitInput({ mode, choice: false });
		factories[0].factory(api);
		assert.equal(JSON.stringify(api.tools[0].parameters), before, `${mode}: the registered tool's`);
		assert.equal(api.tools[0].description, AWAIT_INPUT_DESCRIPTIONS[mode]);
		assert.doesNotMatch(api.tools[0].description, /choice|choose/);
		assert.ok(api.tools[0].description.endsWith("Say how it may be answered with options: free-text, or approve-decline when only /approve or /decline [reason] answers it. If your forge returned the posted comment's id, supply questionCommentId so an answer rule can verify that exact question. Never supply a URL or a guessed id."), mode);
		// A choice the worker does not read is refused with today's words, and so are choices beside another option.
		for (const args of [{ key: "k", options: "choice", choices: CHOICES, question: "Which?" }, { key: "k", options: "free-text", choices: CHOICES, question: "Which?" }, { key: "k", cue: "loud", question: "Which?" }]) {
			const refused = await api.tools[0].execute("t", args);
			assert.equal(refused.isError, true, JSON.stringify(args));
			assert.equal(refused.content[0].text, REFUSAL_BEFORE_CHOICE, JSON.stringify(args));
		}
		assert.equal(state.called, false);
	}
});

test("with PI_QUESTION_CHOICE the tool offers choice and its choices, says how a choice is answered, and hands the choices over", async () => {
	for (const mode of ["resume", "fresh"]) {
		const params = parametersFor(mode, { choice: true });
		assert.deepEqual(params.properties.options.enum, ["free-text", "approve-decline", "choice"], mode);
		assert.deepEqual(params.properties.choices, { type: "array", minItems: 2, maxItems: 4, items: { type: "object", properties: { key: { type: "string", pattern: "^[a-z][a-z0-9-]{0,23}$" }, label: { type: "string", minLength: 1, maxLength: 40 } }, required: ["key", "label"], additionalProperties: false } });
		assert.deepEqual(Object.keys(params.properties), ["questionCommentId", "key", "cue", "options", "choices", "question"]);
		assert.equal(params.additionalProperties, false);
		assert.match(AWAIT_INPUT_CHOICE_DESCRIPTIONS[mode], /or choice when one of 2 to 4 named choices answers it, listed in choices/);
		assert.match(AWAIT_INPUT_CHOICE_DESCRIPTIONS[mode], /with a comment of \/choose and the key, or in their own words, so name\s+each choice's key in the question you post/);
		assert.ok(AWAIT_INPUT_CHOICE_DESCRIPTIONS[mode].startsWith(AWAIT_INPUT_DESCRIPTIONS[mode].slice(0, AWAIT_INPUT_DESCRIPTIONS[mode].indexOf("Say how"))), `${mode}: the same words up to the options`);
	}
	const dir = tempDir("pi-dispatch-question-");
	const sessionFile = join(dir, "current.jsonl");
	const api = fakeApi();
	const { factories, state } = createAwaitInput({ mode: "fresh", choice: true, sessionFile });
	factories[0].factory(api);
	assert.equal(api.tools[0].description, AWAIT_INPUT_CHOICE_DESCRIPTIONS.fresh);
	const wrong = await api.tools[0].execute("t", { key: "triage", options: "choice", question: "Which?" });
	assert.equal(wrong.isError, true);
	assert.match(wrong.content[0].text, /options is one of free-text, approve-decline, choice, choices comes with options choice and only with it \(2 to 4, each a distinct key and a label of one line, 40 characters at most\)/);
	const asked = await api.tools[0].execute("t", { key: "triage", cue: "decision", options: "choice", choices: [{ key: "fix", label: "  Fix it now " }, ...CHOICES.slice(1)], question: "Fix, review or skip?" });
	assert.equal(asked.terminate, true);
	assert.deepEqual(state.ask, { key: "triage", cue: "decision", options: "choice", choices: CHOICES, question: "Fix, review or skip?" }, "labels trimmed");
	const digest = writeQuestionFile({ sessionFile, state, parked: true });
	const text = readFileSync(join(dir, "question.json"), "utf8");
	assert.equal(digest, askDigestOf(text));
	assert.deepEqual(parseQuestionFile(text).ask, state.ask);
});
