import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { AWAIT_INPUT_CHOICE_DESCRIPTIONS, AWAIT_INPUT_LOCAL_DESCRIPTION, AWAIT_INPUT_REQUEST_DESCRIPTIONS, AWAIT_INPUT_SUMMARY_DESCRIPTIONS, AWAIT_INPUT_TOOL, createAwaitInput, parametersFor, writeQuestionFile } from "../src/await-input.mjs";
import { parseRunnerEnv } from "../src/config.mjs";
import { createJobModelRuntime } from "../src/model-runtime.mjs";
import { EXIT_POLICY } from "../src/outcome.mjs";
import { askDigestOf, parseQuestionFile } from "../src/question-contract.mjs";
import { APPROVAL_DESCRIPTION, APPROVAL_REQUEST_DESCRIPTION, APPROVAL_TOOL, approvalTerminal, createRequestApproval, writeApprovalFile } from "../src/request-approval.mjs";
import { APPROVAL_FILE, parseApprovalFile } from "../src/request-contract.mjs";
import { REQUEST_EGRESS_WORDS, REQUEST_READ_WORDS, REQUEST_STEPS_WORDS, REQUEST_TRIED_WORDS, REQUEST_FIELD_WORDS, REQUEST_IMAGE_WORDS, REQUEST_TABLE_WORDS, REQUEST_PHOTO_WORDS, REQUEST_QUESTIONS_WORDS, REQUEST_SUMMARY_WORDS, REQUEST_TODO_WORDS, requestProperties, requestRefusalText } from "../src/request-fields.mjs";
import { RESIDENT_REFUSED_ENV } from "../src/resident.mjs";
import { readSettled, REQUEST_SETTLED_WORDS } from "../src/settled.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { trackPiRefreshes } from "./helpers/track-pi-refreshes.mjs";

/**
 * Issue #1238, the container's half: the request fields request_approval and await_human_input offer where the worker
 * wrote PI_REQUEST_FIELDS, one refusal naming every broken bound, and the files that hand the fields over. The
 * real-session tests drive a scripted offline model through the pinned pi: a call that breaks three bounds reaches the
 * tool's own judgement (pi's schema check does not answer first), its refusal reaches the model word for word, and the
 * model's second call parks. They skip like await-input.test.mjs where pi cannot load, and fail instead under
 * PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
let loaderModule;
let pi;
let piAi;
let importError;
try {
	loaderModule = await import("../src/loader.mjs");
	pi = await import("@earendil-works/pi-coding-agent");
	trackPiRefreshes(pi.ModelRuntime);
	piAi = await import("@earendil-works/pi-ai");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`request-fields tests are REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const BASE = { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-4-5-20250929", PI_MAX_TURNS: "10" };
const FORGE = { kind: "github", base: "https://github.com", repo: "acme/web" };
const FLAG = JSON.stringify(FORGE);

function fakeApi() {
	const tools = [];
	return { tools, registerTool: (tool) => tools.push({ ...tool, sourceInfo: { path: "<inline:test>" } }), on() {}, getAllTools: () => tools };
}

const CARD_CALL = {
	action: "budget-raise",
	summary: "Raise this run's cap from $2.00 to $6.00 to finish the browser tests.",
	priority: "high",
	blocks: [{ ref: "acme/web#415", why: "The fix is half done: 2 commits on pi/issue-415." }],
	choices: [{ key: "ship-what-works", label: "Ship what works", effect: "Opens the pull request with the 2 commits and files checkout on its own." }],
	recommendation: { choice: "approve", sure: "likely", why: "The suite stopped at 3 of 4 browser jobs when the cap ran out.", change: "If checkout is flaky, ship what works and file the flake." },
	details: [{ title: "What ran out", body: "The unit suite passed in 4 minutes.\nThe browser suite stopped at job 3." }],
	links: [{ label: "Failing browser job", url: "https://ci.acme.dev/runs/8812/jobs/4" }],
};
const THREE_BROKEN = { ...CARD_CALL, priority: "urgent", choices: [{ key: "decline", label: "Decline it" }], links: [{ label: "Failing job", url: "http://ci.acme.dev/runs/8812" }] };
const THREE_SENTENCES = ["priority is one of blocking, high, normal, low.", "choices[0].key is taken: approve and decline are the gate's own.", "links[0] is not https."];

test("PI_REQUEST_FIELDS: absent is off, the forge as JSON beside both question flags is on, anything else is a config error", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1" };
	assert.equal(parseRunnerEnv(armed).requestForge, null);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_FIELDS: "" }).requestForge, null);
	assert.deepEqual(parseRunnerEnv({ ...armed, PI_REQUEST_FIELDS: FLAG }).requestForge, FORGE);
	assert.deepEqual(parseRunnerEnv({ ...armed, PI_AWAIT_INPUT: "fresh", PI_REQUEST_FIELDS: FLAG }).requestForge, FORGE, "fresh mode too");
	const refused = (env, pattern) => assert.throws(() => parseRunnerEnv(env), (error) => error.piDispatchExit === EXIT_POLICY && pattern.test(error.message), JSON.stringify(env.PI_REQUEST_FIELDS));
	for (const bad of ["1", "{}", "null", "[]", JSON.stringify({ ...FORGE, base: "https://github.com/" }), JSON.stringify({ ...FORGE, kind: "bitbucket" }), JSON.stringify({ ...FORGE, token: "x" }), "{not json"]) refused({ ...armed, PI_REQUEST_FIELDS: bad }, /invalid PI_REQUEST_FIELDS/);
	refused({ ...BASE, PI_REQUEST_FIELDS: FLAG }, /PI_AWAIT_INPUT is not/);
	refused({ ...BASE, PI_AWAIT_INPUT: "1", PI_REQUEST_FIELDS: FLAG }, /PI_QUESTION_CHOICE is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_FIELDS"), "a resident never parks a request");
});

test("without the flag both tools are what they were; with it each says the fields and takes them, types only", () => {
	for (const mode of ["resume", "fresh"]) {
		const before = createAwaitInput({ mode, choice: true });
		const api = fakeApi();
		before.factories[0].factory(api);
		assert.equal(api.tools[0].description, AWAIT_INPUT_CHOICE_DESCRIPTIONS[mode]);
		assert.deepEqual(api.tools[0].parameters, parametersFor(mode, { choice: true }));
		const after = createAwaitInput({ mode, choice: true, request: FORGE });
		const api2 = fakeApi();
		after.factories[0].factory(api2);
		assert.equal(api2.tools[0].description, AWAIT_INPUT_REQUEST_DESCRIPTIONS[mode]);
		assert.ok(AWAIT_INPUT_REQUEST_DESCRIPTIONS[mode].startsWith(AWAIT_INPUT_CHOICE_DESCRIPTIONS[mode]), "the earlier words stand, the request words follow");
		assert.ok(AWAIT_INPUT_REQUEST_DESCRIPTIONS[mode].endsWith(REQUEST_FIELD_WORDS));
		const params = api2.tools[0].parameters;
		assert.deepEqual(Object.keys(params.properties), ["questionCommentId", "key", "cue", "options", "choices", "priority", "blocks", "recommendation", "details", "links", "question"]);
		assert.equal(params.additionalProperties, false);
		// The new fields' bounds are judged in execute, so the schema holds no length, count, pattern or enum for them.
		const newFields = JSON.stringify(["choices", "priority", "blocks", "recommendation", "details", "links"].map((k) => params.properties[k]));
		assert.doesNotMatch(newFields, /"(?:minLength|maxLength|minItems|maxItems|pattern|enum|required|additionalProperties)"/);
		assert.deepEqual(params.properties.choices.items.properties, { key: { type: "string" }, label: { type: "string" }, effect: { type: "string" } });
	}
	// A request offered without choice is no request: the worker writes PI_REQUEST_FIELDS only beside PI_QUESTION_CHOICE.
	const lone = createAwaitInput({ mode: "resume", choice: false, request: FORGE });
	const api3 = fakeApi();
	lone.factories[0].factory(api3);
	assert.deepEqual(api3.tools[0].parameters, parametersFor("resume"));

	const gate = createRequestApproval(["budget-raise"]);
	const g1 = fakeApi();
	gate.factories[0].factory(g1);
	assert.equal(g1.tools[0].description, APPROVAL_DESCRIPTION);
	assert.equal(JSON.stringify(g1.tools[0].parameters), '{"type":"object","properties":{"action":{"type":"string","enum":["budget-raise"]},"summary":{"type":"string","maxLength":16384}},"required":["action","summary"],"additionalProperties":false}', "byte for byte the tool before #1238");
	const gated = createRequestApproval(["budget-raise"], { request: FORGE });
	const g2 = fakeApi();
	gated.factories[0].factory(g2);
	assert.equal(g2.tools[0].description, APPROVAL_REQUEST_DESCRIPTION);
	assert.match(APPROVAL_REQUEST_DESCRIPTION, /^Ask a person to decide on a declared action\. Write the summary so it explains the request on its own\./);
	assert.match(APPROVAL_REQUEST_DESCRIPTION, /A named choice comes back as decision question with the text Chosen: <key> \(<label>\), and approves nothing\./);
	assert.match(APPROVAL_REQUEST_DESCRIPTION, /A person picks a named choice with \/choose and its key, so name each choice's key in the summary you post\./, "a person on the forge reads the keys in the summary alone");
	assert.doesNotMatch(APPROVAL_REQUEST_DESCRIPTION, /council/, "no council until #1240 builds one");
	assert.deepEqual(Object.keys(g2.tools[0].parameters.properties), ["action", "summary", "priority", "blocks", "choices", "recommendation", "details", "links"]);
});

test("request_approval: a call that breaks three bounds is refused whole and parks nothing; the card's call parks with its fields", async () => {
	const gate = createRequestApproval(["budget-raise"], { request: FORGE });
	const api = fakeApi();
	gate.factories[0].factory(api);
	const refused = await api.tools[0].execute("call1", THREE_BROKEN);
	assert.equal(refused.isError, true);
	assert.notEqual(refused.terminate, true, "the run goes on and can call again");
	assert.equal(refused.content[0].text, requestRefusalText(THREE_SENTENCES));
	assert.equal(refused.content[0].text, "The call is refused, and nothing waits: priority is one of blocking, high, normal, low. choices[0].key is taken: approve and decline are the gate's own. links[0] is not https. Correct every one and call again.");
	assert.equal(gate.state.called, false);
	assert.equal(gate.state.summary, null);
	// A summary the worker could not keep is refused here, beside the fields' sentences, never dropped at the park.
	const lone = await api.tools[0].execute("call1", { ...CARD_CALL, summary: "half a pair \ud800", priority: "now" });
	assert.equal(lone.content[0].text, requestRefusalText(["summary is not well formed.", "priority is one of blocking, high, normal, low."]));
	const parked = await api.tools[0].execute("call2", CARD_CALL);
	assert.equal(parked.terminate, true);
	assert.deepEqual(parked.details, { approval: { action: "budget-raise", toolCallId: "call2" } }, "the result's details carry no model text");
	assert.equal(gate.state.summary, CARD_CALL.summary);
	assert.deepEqual(gate.state.request, { priority: "high", blocks: CARD_CALL.blocks, choices: CARD_CALL.choices, recommendation: CARD_CALL.recommendation, details: CARD_CALL.details, links: CARD_CALL.links });
});

test("approval.json: written exclusively at a parked approval, its digest the file's, and parsed back against the forge", async () => {
	const dir = tempDir("request-fields-approval-");
	const sessionFile = join(dir, "current.jsonl");
	writeFileSync(join(dir, APPROVAL_FILE), "planted");
	const gate = createRequestApproval(["budget-raise"], { request: FORGE });
	const api = fakeApi();
	gate.factories[0].factory(api);
	const result = await api.tools[0].execute("call2", CARD_CALL);
	const approval = approvalTerminal({ role: "toolResult", toolName: APPROVAL_TOOL, toolCallId: "call2", ...result }, gate.state);
	const digest = writeApprovalFile({ sessionFile, state: gate.state, approval });
	const text = readFileSync(join(dir, APPROVAL_FILE), "utf8");
	assert.equal(digest, askDigestOf(text));
	assert.deepEqual(parseApprovalFile(text, { forge: FORGE }), { version: 1, action: "budget-raise", toolCallId: "call2", summary: CARD_CALL.summary, request: gate.state.request });
	assert.equal(parseApprovalFile(text), null, "fields with no forge to judge them by are refused");
	// A call without the fields still hands over the summary; a tool offered without the flag hands over nothing.
	const plain = createRequestApproval(["budget-raise"], { request: FORGE });
	const api2 = fakeApi();
	plain.factories[0].factory(api2);
	const r2 = await api2.tools[0].execute("call3", { action: "budget-raise", summary: "only a summary" });
	const a2 = approvalTerminal({ role: "toolResult", toolName: APPROVAL_TOOL, toolCallId: "call3", ...r2 }, plain.state);
	assert.ok(writeApprovalFile({ sessionFile, state: plain.state, approval: a2 }));
	assert.deepEqual(parseApprovalFile(readFileSync(join(dir, APPROVAL_FILE), "utf8")), { version: 1, action: "budget-raise", toolCallId: "call3", summary: "only a summary" });
	const off = createRequestApproval(["budget-raise"]);
	const api3 = fakeApi();
	off.factories[0].factory(api3);
	const r3 = await api3.tools[0].execute("call4", { action: "budget-raise", summary: "no flag" });
	assert.equal(writeApprovalFile({ sessionFile, state: off.state, approval: approvalTerminal({ role: "toolResult", toolName: APPROVAL_TOOL, toolCallId: "call4", ...r3 }, off.state) }), null);
	assert.equal(writeApprovalFile({ sessionFile, state: gate.state, approval: null }), null, "nothing without the approval it ended on");
});

test("await_human_input: every broken bound at once, then an ask whose request rides question.json", async () => {
	const dir = tempDir("request-fields-question-");
	const sessionFile = join(dir, "current.jsonl");
	const tool = createAwaitInput({ sessionFile, mode: "resume", choice: true, request: FORGE });
	const api = fakeApi();
	tool.factories[0].factory(api);
	const ask = api.tools[0];
	const choices = [{ key: "per-key", label: "Per API key", effect: "Each key gets its own limit." }, { key: "per-account", label: "Per account" }];
	const broken = await ask.execute("q1", { key: "scope", cue: "decision", options: "choice", choices: [{ key: "per-key", label: "l".repeat(41) }], priority: "now", recommendation: { choice: "approve", sure: "sure", why: "x" }, question: "Which scope?" });
	assert.equal(broken.isError, true);
	assert.equal(broken.content[0].text, requestRefusalText(["priority is one of blocking, high, normal, low.", "choices holds 2 to 4.", "choices[0].label is longer than 40 characters.", "recommendation.choice names no choice."]));
	assert.equal(tool.state.called, false);
	const ok = await ask.execute("q2", { key: "scope", cue: "decision", options: "choice", choices, priority: "blocking", blocks: [{ ref: "#131", why: "The fix cannot start until the scope is known." }], recommendation: { choice: "per-key", sure: "likely", why: "The docs say per key." }, question: "Which scope?" });
	assert.equal(ok.terminate, true);
	assert.deepEqual(tool.state.ask, { key: "scope", cue: "decision", options: "choice", choices: choices.map(({ key, label }) => ({ key, label })), question: "Which scope?", request: { priority: "blocking", blocks: [{ ref: "#131", why: "The fix cannot start until the scope is known." }], effects: { "per-key": "Each key gets its own limit." }, recommendation: { choice: "per-key", sure: "likely", why: "The docs say per key." } } });
	const digest = writeQuestionFile({ sessionFile, state: tool.state, parked: true });
	const text = readFileSync(join(dir, "question.json"), "utf8");
	assert.equal(digest, askDigestOf(text));
	assert.deepEqual(parseQuestionFile(text, { forge: FORGE }).ask, tool.state.ask);
	// A plain ask under the flag carries no request, so its file is what it always was.
	const plain = createAwaitInput({ sessionFile, mode: "resume", choice: true, request: FORGE });
	const api2 = fakeApi();
	plain.factories[0].factory(api2);
	await api2.tools[0].execute("q3", { key: "scope", question: "Which scope?" });
	assert.deepEqual(plain.state.ask, { key: "scope", cue: "input", options: "free-text", question: "Which scope?" });
});

// Issue #1356: a question's summary, In short on the console, offered only where the worker reads it.
test("PI_REQUEST_SUMMARY: absent is off, 1 beside PI_REQUEST_FIELDS is on, anything else is a config error", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: FLAG };
	assert.equal(parseRunnerEnv(armed).requestSummary, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_SUMMARY: "" }).requestSummary, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_SUMMARY: "1" }).requestSummary, true);
	const refused = (env, pattern) => assert.throws(() => parseRunnerEnv(env), (error) => error.piDispatchExit === EXIT_POLICY && pattern.test(error.message), JSON.stringify(env.PI_REQUEST_SUMMARY));
	for (const bad of ["0", "true", "yes", " 1"]) refused({ ...armed, PI_REQUEST_SUMMARY: bad }, /invalid PI_REQUEST_SUMMARY/);
	refused({ ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_SUMMARY: "1" }, /PI_REQUEST_FIELDS is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_SUMMARY"), "a resident never parks a request");
});

// Issue #1405: images in a request's details, offered only where the worker reads them.
test("PI_REQUEST_IMAGES: absent is off, 1 beside PI_REQUEST_FIELDS is on, anything else is a config error", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: FLAG };
	assert.equal(parseRunnerEnv(armed).requestImages, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_IMAGES: "" }).requestImages, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_IMAGES: "1" }).requestImages, true);
	const refused = (env, pattern) => assert.throws(() => parseRunnerEnv(env), (error) => error.piDispatchExit === EXIT_POLICY && pattern.test(error.message), JSON.stringify(env.PI_REQUEST_IMAGES));
	for (const bad of ["0", "true", "yes", " 1"]) refused({ ...armed, PI_REQUEST_IMAGES: bad }, /invalid PI_REQUEST_IMAGES/);
	refused({ ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_IMAGES: "1" }, /PI_REQUEST_FIELDS is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_IMAGES"), "a resident never parks a request");
});

test("a detail's images: without the flag both tools are what they were and refuse one; with it each says it, refuses every broken bound at once and hands the names over", async () => {
	const tools = (images) => {
		const ask = createAwaitInput({ mode: "resume", choice: true, request: FORGE, summary: true, images });
		const gate = createRequestApproval(["budget-raise"], { request: FORGE, images });
		const [a, g] = [fakeApi(), fakeApi()];
		ask.factories[0].factory(a);
		gate.factories[0].factory(g);
		return { ask, gate, a: a.tools[0], g: g.tools[0] };
	};
	const off = tools(false);
	assert.equal(off.a.description, AWAIT_INPUT_SUMMARY_DESCRIPTIONS.resume);
	assert.equal(off.g.description, APPROVAL_REQUEST_DESCRIPTION);
	assert.deepEqual(off.a.parameters, parametersFor("resume", { choice: true, request: true, summary: true }));
	for (const kind of ["question", "approval"]) assert.doesNotMatch(JSON.stringify(requestProperties({ kind })), /image|artifacts/i, `${kind}: not a word of them`);
	const image = { file: "shot.png", caption: "The last test run" };
	const details = [{ title: "Which tests are left", body: "All 14 time out.", images: [image] }];
	const refused = requestRefusalText(["details[0] is { title, body }."]);
	assert.equal((await off.a.execute("q1", { key: "k", question: "Merge?", details })).content[0].text, refused, "a worker of an earlier release would refuse the whole request");
	assert.equal((await off.g.execute("a1", { ...CARD_CALL, details })).content[0].text, refused);
	assert.equal(off.ask.state.called || off.gate.state.called, false, "nothing waits");

	const on = tools(true);
	assert.equal(on.a.description, `${AWAIT_INPUT_SUMMARY_DESCRIPTIONS.resume} ${REQUEST_IMAGE_WORDS}`);
	assert.equal(on.g.description, `${APPROVAL_REQUEST_DESCRIPTION} ${REQUEST_IMAGE_WORDS}`);
	assert.equal(REQUEST_IMAGE_WORDS, "Where a picture says it faster, save a screenshot in /artifacts first and name the file in a detail's images. An image is shown as it is and nothing in it is cleaned, so never photograph a secret.");
	for (const tool of [on.a, on.g]) {
		assert.deepEqual(tool.parameters.properties.details.items.properties.images, { type: "array", items: { type: "object", properties: { file: { type: "string" }, caption: { type: "string" } } } }, "types only: each bound is judged in execute");
		assert.match(tool.parameters.properties.details.description, /up to 2 images, 4 in the whole request: each the file name of a png, jpeg, gif or webp you saved in \/artifacts \(never a path or an address\) and a caption of one line saying what it shows \(140 characters at most\)\.$/);
	}
	const broken = [{ title: "t", body: "b", images: [{ file: "https://ci.acme.dev/shot.png", caption: "x" }, { file: "a.png", caption: "c".repeat(141) }, image] }];
	const sentences = requestRefusalText(["details[0].images holds at most 2.", "details[0].images[0].file is the name of a file in /artifacts: letters, digits, dot, dash and underscore, starting with a letter or digit, 64 at most, with no path or address.", "details[0].images[1].caption is longer than 140 characters."]);
	assert.equal((await on.a.execute("q2", { key: "k", question: "Merge?", details: broken })).content[0].text, sentences);
	assert.equal((await on.g.execute("a2", { ...CARD_CALL, details: broken })).content[0].text, sentences);
	assert.equal(on.ask.state.called || on.gate.state.called, false);
	assert.equal((await on.a.execute("q3", { key: "k", question: "Merge?", details })).terminate, true);
	assert.equal((await on.g.execute("a3", { ...CARD_CALL, details })).terminate, true);
	assert.deepEqual(on.ask.state.ask.request, { details });
	assert.deepEqual(on.gate.state.request.details, details);
	// Images need the request fields: without the forge there are none, nor their words.
	const lone = createRequestApproval(["budget-raise"], { images: true });
	const api = fakeApi();
	lone.factories[0].factory(api);
	assert.equal(api.tools[0].description, APPROVAL_DESCRIPTION);
});

test("a question's summary: without it the tool is what it was; with it the tool says it and takes it first, judged and handed over in the request", async () => {
	for (const mode of ["resume", "fresh"]) {
		const before = createAwaitInput({ mode, choice: true, request: FORGE });
		const a1 = fakeApi();
		before.factories[0].factory(a1);
		assert.equal(a1.tools[0].description, AWAIT_INPUT_REQUEST_DESCRIPTIONS[mode], "no summary without the flag");
		assert.deepEqual(a1.tools[0].parameters, parametersFor(mode, { choice: true, request: true }));
		assert.ok(!Object.hasOwn(a1.tools[0].parameters.properties, "summary"));
		const after = createAwaitInput({ mode, choice: true, request: FORGE, summary: true });
		const a2 = fakeApi();
		after.factories[0].factory(a2);
		assert.equal(a2.tools[0].description, AWAIT_INPUT_SUMMARY_DESCRIPTIONS[mode]);
		assert.equal(AWAIT_INPUT_SUMMARY_DESCRIPTIONS[mode], `${AWAIT_INPUT_REQUEST_DESCRIPTIONS[mode]} ${REQUEST_SUMMARY_WORDS}`, "the earlier words stand, the summary's follow");
		assert.equal(REQUEST_SUMMARY_WORDS, "Say what you ask in a few sentences in summary, which a person reads first.");
		const params = a2.tools[0].parameters;
		assert.deepEqual(Object.keys(params.properties), ["questionCommentId", "key", "cue", "options", "choices", "summary", "priority", "blocks", "recommendation", "details", "links", "question"]);
		assert.deepEqual(Object.keys(params.properties.summary), ["type", "description"], "types only: its bound is judged in execute");
		assert.equal(params.additionalProperties, false);
		// A summary needs the request fields: without the forge there is none.
		const lone = createAwaitInput({ mode, choice: true, summary: true });
		const a3 = fakeApi();
		lone.factories[0].factory(a3);
		assert.deepEqual(a3.tools[0].parameters, parametersFor(mode, { choice: true }));
		assert.equal(a3.tools[0].description, AWAIT_INPUT_CHOICE_DESCRIPTIONS[mode], "nor its words");
	}
	const dir = tempDir("request-fields-summary-");
	const sessionFile = join(dir, "current.jsonl");
	const tool = createAwaitInput({ sessionFile, mode: "resume", choice: true, request: FORGE, summary: true });
	const api = fakeApi();
	tool.factories[0].factory(api);
	const ask = api.tools[0];
	const base = { key: "scope", cue: "decision", options: "choice", choices: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }], question: "Which scope?" };
	for (const [summary, sentence] of [["", "summary is empty."], [" \n ", "summary is empty."], ["s".repeat(16385), "summary is longer than 16,384 characters."], ["half a pair \ud800", "summary is not well formed."], [7, "summary is text."], ["a\u0007bell", "summary holds a control character."]]) {
		const refused = await ask.execute("q1", { ...base, summary });
		assert.equal(refused.isError, true, JSON.stringify(summary).slice(0, 40));
		assert.equal(refused.content[0].text, requestRefusalText([sentence]));
		assert.equal(tool.state.called, false);
	}
	const words = "The export limit is 60 a minute.\nThe issue asks for it both per key and per account.";
	const ok = await ask.execute("q2", { ...base, summary: words, priority: "high" });
	assert.equal(ok.terminate, true);
	assert.deepEqual(tool.state.ask.request, { summary: words, priority: "high" }, "the summary rides the request, first, and never the ask itself");
	assert.equal(Object.hasOwn(tool.state.ask, "summary"), false);
	const digest = writeQuestionFile({ sessionFile, state: tool.state, parked: true });
	const text = readFileSync(join(dir, "question.json"), "utf8");
	assert.equal(digest, askDigestOf(text));
	assert.deepEqual(parseQuestionFile(text, { forge: FORGE }).ask, tool.state.ask, "this release's contract reads it back");
	// Without the flag the tool refuses a summary itself as well as in its schema, which pi judges first.
	const unread = createAwaitInput({ sessionFile, mode: "resume", choice: true, request: FORGE });
	const api3 = fakeApi();
	unread.factories[0].factory(api3);
	const notOffered = await api3.tools[0].execute("q4", { ...base, summary: "Scope of the limit." });
	assert.equal(notOffered.isError, true);
	assert.equal(notOffered.content[0].text, requestRefusalText(["summary is not offered here: leave it out."]));
	assert.equal(unread.state.called, false);
	// A summary alone is a request: its only field.
	const only = createAwaitInput({ sessionFile, mode: "resume", choice: true, request: FORGE, summary: true });
	const api2 = fakeApi();
	only.factories[0].factory(api2);
	await api2.tools[0].execute("q3", { key: "scope", question: "Which scope?", summary: "Scope of the limit." });
	assert.deepEqual(only.state.ask, { key: "scope", cue: "input", options: "free-text", question: "Which scope?", request: { summary: "Scope of the limit." } });
});

// Issue #1470: a To do, offered only where the worker reads one.
test("PI_REQUEST_TODO: absent is off, 1 beside PI_REQUEST_FIELDS is on in both modes, anything else is a config error", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: FLAG };
	assert.equal(parseRunnerEnv(armed).requestTodo, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_TODO: "" }).requestTodo, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_TODO: "1" }).requestTodo, true);
	assert.equal(parseRunnerEnv({ ...armed, PI_AWAIT_INPUT: "fresh", PI_REQUEST_TODO: "1" }).requestTodo, true);
	const refused = (env, pattern) => assert.throws(() => parseRunnerEnv(env), (error) => error.piDispatchExit === EXIT_POLICY && pattern.test(error.message), JSON.stringify(env.PI_REQUEST_TODO));
	for (const bad of ["0", "true", "yes", " 1"]) refused({ ...armed, PI_REQUEST_TODO: bad }, /invalid PI_REQUEST_TODO/);
	refused({ ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_TODO: "1" }, /PI_REQUEST_FIELDS is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_TODO"), "an always-on automation asks on its page, which takes no To do yet");
});

test("PI_REQUEST_PHOTO: absent is off, 1 beside PI_REQUEST_TODO is on, anything else is a config error (issue #1475)", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "fresh", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: FLAG, PI_REQUEST_TODO: "1" };
	assert.deepEqual([armed, { ...armed, PI_REQUEST_PHOTO: "" }, { ...armed, PI_REQUEST_PHOTO: "1" }].map((env) => parseRunnerEnv(env).requestPhoto), [false, false, true]);
	const refused = (env, pattern) => assert.throws(() => parseRunnerEnv(env), (error) => error.piDispatchExit === EXIT_POLICY && pattern.test(error.message));
	for (const bad of ["0", "true", " 1"]) refused({ ...armed, PI_REQUEST_PHOTO: bad }, /invalid PI_REQUEST_PHOTO/);
	refused({ ...armed, PI_REQUEST_TODO: "", PI_REQUEST_PHOTO: "1" }, /PI_REQUEST_TODO is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_PHOTO"));
});

test("a photo is offered beside a To do and only there, and a To do without it is what it was, byte for byte (issue #1475)", async () => {
	const registered = (over) => { const tool = createAwaitInput({ mode: "fresh", choice: true, request: FORGE, summary: true, ...over }); const api = fakeApi(); tool.factories[0].factory(api); return { tool, ask: api.tools[0] }; };
	const call = { ...TODO_CALL, todo: { ...TODO_CALL.todo, report: { reference: true, photo: "the label on the old battery" } } };
	const off = registered({ todo: true });
	assert.doesNotMatch(JSON.stringify([off.ask.description, off.ask.parameters]), /photo/i);
	assert.equal((await off.ask.execute("q", call)).content[0].text, requestRefusalText(["todo.report is { reference, date, note }."]), "an earlier worker would drop the whole ask");
	const on = registered({ todo: true, photo: true });
	assert.equal(on.ask.description, `${off.ask.description} ${REQUEST_PHOTO_WORDS}`);
	assert.deepEqual(Object.keys(on.ask.parameters.properties.todo.properties.report.properties), ["reference", "date", "photo", "note"]);
	assert.match(on.ask.parameters.properties.todo.description, /reference, date and photo, each true or what it is called/);
	assert.equal((await on.ask.execute("q", call)).terminate, true);
	assert.deepEqual(on.tool.state.ask.request.todo.report, { reference: true, photo: "the label on the old battery" });
	assert.doesNotMatch(JSON.stringify(registered({ photo: true }).ask.parameters), /photo/i, "none without a To do");
});

test("a task on a folder is told of its own page and next copy, and never of an issue, a comment or a forge (issue #1474)", async () => {
	const local = { kind: "local", base: null, repo: "ops" };
	assert.deepEqual(parseRunnerEnv({ ...BASE, PI_AWAIT_INPUT: "fresh", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: JSON.stringify(local) }).requestForge, local);
	const tool = createAwaitInput({ mode: "fresh", choice: true, request: local, summary: true, images: true, todo: true, photo: true, questions: true, settled: [] });
	const api = fakeApi();
	for (const { factory } of tool.factories) factory(api);
	const [ask, withdraw] = api.tools;
	assert.ok(ask.description.startsWith(AWAIT_INPUT_LOCAL_DESCRIPTION));
	const said = JSON.stringify(api.tools.map(({ name, description, promptSnippet, parameters }) => ({ name, description, promptSnippet, parameters })));
	assert.doesNotMatch(said, /comment|pull request|merge request|\bissue\b|forge|repository|this flow/i);
	assert.match(ask.description, /new copy of the folder that holds what you changed so far/);
	assert.match(JSON.stringify(ask.parameters), /another task of this project \(ops-12\)/);
	assert.equal(ask.parameters.properties.questionCommentId, undefined);
	assert.ok(withdraw);
	const parked = await ask.execute("q", { key: "battery", question: "Which battery is in it?", blocks: [{ ref: "ops-12", why: "it waits for the size" }] });
	assert.equal(parked.terminate, true, parked.content[0].text);
	assert.match(parked.content[0].text, /A new run of this task starts/);
	const dir = tempDir("request-fields-local-");
	writeQuestionFile({ sessionFile: join(dir, "current.jsonl"), state: tool.state, parked: true });
	assert.equal(parseQuestionFile(readFileSync(join(dir, "question.json"), "utf8"), { forge: local }).ask.key, "battery");
});

const TODO_CALL = {
	questionCommentId: "4242",
	key: "ups-batteries",
	cue: "action",
	options: "todo",
	todo: { steps: ["Buy 2 batteries of type B12", "Swap them"], neededBy: { date: "2026-12-20", why: "It holds for 4 minutes" }, outsideCost: { amount: "38", currency: "EUR", note: "from batteries.example" }, report: { reference: "the order number", date: true }, for: "Ada", effects: { done: "I mark the UPS as renewed.", cannot: "I plan a longer shutdown instead." } },
	links: [{ label: "A shop that has them", url: "https://batteries.example/b12" }],
	question: "Can someone buy and swap the batteries of the UPS?",
};

test("without PI_REQUEST_TODO the tool is what it was, byte for byte, and refuses a To do; with it the tool says when one is right and takes it", async () => {
	const TODO_WORDS = "Where the next step is something only a person can do outside pi-dispatch, such as buying a part, booking a service or swapping a battery, ask for a To do: cue action with options todo, always the two together, and only for that. What you can do yourself is no To do, and what needs a decision or an answer is a question. Say in question what is needed, and give the steps, the day, the cost and what you need back in todo, and where to buy or book in links. You never buy or book anything yourself, and you never ask for a card number, an account, a password or any other payment detail. Nobody can check that it was done: what you get is the person's word. They tick the steps, say when an ordered thing arrives and report it in the operator console or with pi-dispatch chat. A reply to your comment does not report it, so say that in the comment.";
	assert.equal(REQUEST_TODO_WORDS, TODO_WORDS);
	for (const mode of ["resume", "fresh"]) {
		const registered = (over) => {
			const tool = createAwaitInput({ mode, choice: true, request: FORGE, summary: true, ...over });
			const api = fakeApi();
			tool.factories[0].factory(api);
			return { tool, ask: api.tools[0] };
		};
		const off = registered({});
		assert.equal(off.ask.description, AWAIT_INPUT_SUMMARY_DESCRIPTIONS[mode]);
		const schema = JSON.stringify(off.ask.parameters);
		assert.doesNotMatch(schema, /todo|"action"|neededBy/i, `${mode}: not a word of one`);
		assert.deepEqual([off.ask.parameters.properties.cue.enum, off.ask.parameters.properties.options.enum], [["input", "decision", "owner-decision", "information"], ["free-text", "approve-decline", "choice"]]);
		for (const call of [TODO_CALL, { key: "k", question: "Buy it?", cue: "action" }, { key: "k", question: "Buy it?", options: "todo" }, { key: "k", question: "Buy it?", todo: {} }]) {
			const refused = await off.ask.execute("q1", call);
			assert.equal(refused.content[0].text, requestRefusalText(["a To do is not offered here: ask a question."]), "a worker of an earlier release would drop the whole ask");
			assert.equal(off.tool.state.called, false);
		}
		const on = registered({ todo: true });
		assert.equal(on.ask.description, `${AWAIT_INPUT_SUMMARY_DESCRIPTIONS[mode]} ${TODO_WORDS}`);
		const props = on.ask.parameters.properties;
		assert.deepEqual([props.cue.enum.at(-1), props.options.enum.at(-1), Object.keys(props.todo.properties)], ["action", "todo", ["steps", "neededBy", "outsideCost", "report", "for", "effects"]]);
		assert.doesNotMatch(JSON.stringify(props.todo), /"(?:maxItems|maxLength|pattern|enum|required)"/, "types only: each bound is judged in execute");
		const { todo, cue, options, ...rest } = props;
		const { cue: cueBefore, options: optionsBefore, ...before } = off.ask.parameters.properties;
		assert.deepEqual(rest, before, "every other field is what it was");
		// A To do without the request fields: none, nor its words.
		const lone = createAwaitInput({ mode, choice: true, todo: true });
		const api = fakeApi();
		lone.factories[0].factory(api);
		assert.equal(api.tools[0].description, AWAIT_INPUT_CHOICE_DESCRIPTIONS[mode]);
		assert.deepEqual(api.tools[0].parameters, parametersFor(mode, { choice: true }));
	}
});

test("a To do: one refusal names every broken bound and both missing halves, and a good one rides question.json with pi's estimate named", async () => {
	for (const mode of ["resume", "fresh"]) {
		const dir = tempDir("request-fields-todo-");
		const sessionFile = join(dir, "current.jsonl");
		const tool = createAwaitInput({ sessionFile, mode, choice: true, request: FORGE, summary: true, todo: true });
		const api = fakeApi();
		tool.factories[0].factory(api);
		const ask = api.tools[0];
		const refusedWith = async (call, sentences) => {
			const got = await ask.execute("q1", call);
			assert.equal(got.isError, true);
			assert.equal(got.content[0].text, requestRefusalText(sentences));
			assert.equal(tool.state.called, false, "nothing waits");
		};
		await refusedWith({ ...TODO_CALL, todo: { steps: [...Array(8).fill("One"), "Nine"], neededBy: { date: "2026-02-30", why: "x" }, outsideCost: { amount: "38,50", currency: "euro" }, report: { photo: true }, for: "a\nb" } }, [
			"todo.steps holds at most 8.",
			"todo.neededBy.date is a day, written YYYY-MM-DD.",
			"todo.outsideCost.amount is digits with at most two decimals after a dot, such as 38 or 12.50.",
			"todo.outsideCost.currency is a currency's three letter code, such as EUR.",
			"todo.report is { reference, date, note }.",
			"todo.for is one line, with no control characters.",
		]);
		await refusedWith({ ...TODO_CALL, options: "free-text", todo: undefined }, ["cue action comes with options todo, and only with it."]);
		await refusedWith({ ...TODO_CALL, cue: "input", links: [{ label: "x", url: "http://batteries.example" }] }, ["cue action comes with options todo, and only with it.", "links[0] is not https."]);
		await refusedWith({ ...TODO_CALL, cue: "decision", options: "free-text" }, ["todo comes with options todo, and only with it."]);
		const { question, ...wordless } = TODO_CALL;
		await refusedWith(wordless, ["question is missing: say what a person needs to do."]);
		const ok = await ask.execute("q2", TODO_CALL);
		assert.equal(ok.terminate, true, ok.content[0].text);
		const want = { questionCommentId: "4242", key: "ups-batteries", cue: "action", options: "todo", question, request: { todo: { ...TODO_CALL.todo, outsideCost: { amount: "38", currency: "EUR", note: "from batteries.example", basis: "estimate" } }, links: TODO_CALL.links } };
		assert.deepEqual(tool.state.ask, want);
		const digest = writeQuestionFile({ sessionFile, state: tool.state, parked: true });
		const text = readFileSync(join(dir, "question.json"), "utf8");
		assert.equal(digest, askDigestOf(text));
		assert.deepEqual(parseQuestionFile(text, { forge: FORGE }).ask, want, `${mode}: the worker's copy of the contract reads it back`);
	}
	// The question alone is one: every part of `todo` is optional.
	const tool = createAwaitInput({ mode: "fresh", choice: true, request: FORGE, todo: true });
	const api = fakeApi();
	tool.factories[0].factory(api);
	assert.equal((await api.tools[0].execute("q1", { questionCommentId: "4242", key: "k", cue: "action", options: "todo", question: "Reset the router by hand?" })).terminate, true);
	assert.deepEqual(tool.state.ask, { questionCommentId: "4242", key: "k", cue: "action", options: "todo", question: "Reset the router by hand?" });
});

test("PI_REQUEST_TRIED: absent is off, 1 beside PI_REQUEST_TODO is on, anything else is a config error (issue #1745)", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: JSON.stringify(FORGE), PI_REQUEST_TODO: "1" };
	assert.equal(parseRunnerEnv(armed).requestTried, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_TRIED: "1" }).requestTried, true);
	const refused = (env, words) => assert.throws(() => parseRunnerEnv(env), words);
	for (const bad of ["0", "true", " 1"]) refused({ ...armed, PI_REQUEST_TRIED: bad }, /invalid PI_REQUEST_TRIED/);
	refused({ ...armed, PI_REQUEST_TODO: undefined, PI_REQUEST_TRIED: "1" }, /PI_REQUEST_TODO is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_TRIED"), "an always-on automation writes its page by hand");
});

test("a To do says what was tried first, names its closed site and is held to a no a person gave (issue #1745)", async () => {
	const made = (over = {}) => {
		const tool = createAwaitInput({ mode: "fresh", choice: true, request: FORGE, summary: true, images: true, todo: true, egress: true, settled: [], ...over });
		const api = fakeApi();
		tool.factories[0].factory(api);
		return { tool, ask: api.tools[0] };
	};
	const off = made();
	const on = made({ tried: true });
	assert.equal(on.ask.description, `${off.ask.description} ${REQUEST_TRIED_WORDS}`);
	const { todo: before, ...rest } = off.ask.parameters.properties;
	const { todo, ...same } = on.ask.parameters.properties;
	assert.deepEqual(Object.keys(same), Object.keys(rest));
	assert.deepEqual(Object.keys(todo.properties).filter((key) => !(key in before.properties)), ["tried"]);
	const call = { key: "carrier", cue: "action", options: "todo", question: "Write to the carrier and ask what a parcel to Norway costs", todo: { tried: [{ did: " Looked on the shop's own API ", ended: "It has no prices" }] }, egressHosts: ["parcels.example"] };
	assert.equal((await on.ask.execute("q1", call)).terminate, true);
	assert.deepEqual(on.tool.state.ask.request.todo.tried, [{ did: "Looked on the shop's own API", ended: "It has no prices" }]);
	assert.deepEqual(on.tool.state.ask.request.egressHosts, ["parcels.example"]);
	const refused = await off.ask.execute("q2", call);
	assert.equal(refused.isError, true, "a worker of an earlier release is sent none");
	assert.match(refused.content[0].text, /todo is \{ steps, neededBy, outsideCost, report, for, effects \}\. egressHosts comes with options free-text, and only with it\./);
	for (const tried of [[{ did: "x" }], [{ did: "x", ended: "y", more: 1 }], Array(4).fill({ did: "x", ended: "y" }), "x"]) assert.equal((await made({ tried: true }).ask.execute("q3", { ...call, todo: { tried } })).isError, true, JSON.stringify(tried));
	// A person said no to it: the same To do comes back only with what changed, in whatever words its key is asked again.
	const no = { key: "carrier", question: "Write to the carrier and ask what a parcel to Norway costs", answer: "Look it up yourself, on parcels.example", answered: "2026-12-29", todo: true };
	const again = async (over, settled = [no]) => { const { ask, tool } = made({ tried: true, settled }); const got = await ask.execute("q4", { ...call, ...over }); return { parked: got.terminate === true, text: got.content[0].text, changed: tool.state.ask?.request?.changed }; };
	const back = await again({ question: "Please mail the carrier" });
	assert.equal(back.parked, false);
	assert.match(back.text, /\n- the To do: "Write to the carrier[^"]*" was answered on 2026-12-29: Look it up yourself, on parcels\.example\n/);
	assert.deepEqual([(await again({ key: "other", question: "Mail the shop's owner about prices" })).parked, (await again({ changed: "Its page says to ask by mail" })).parked], [true, true]);
	assert.equal((await again({ changed: "Its page says to ask by mail" })).changed, "Its page says to ask by mail");
	// A no to work is no answer to a question, a question's answer none to work, and a person's rule refuses nothing.
	assert.equal((await again({ cue: "input", options: "free-text", todo: undefined })).parked, true, "the question the no asked for");
	assert.equal((await again({}, [{ ...no, todo: undefined }])).parked, true);
	assert.equal((await again({}, [{ ...no, rule: true }])).parked, true);
});

// Issue #1566: a set of questions, offered only where the worker reads one.
test("PI_REQUEST_STEPS: absent is off, 1 beside PI_REQUEST_TODO is on, anything else is a config error (issue #1743)", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: JSON.stringify(FORGE), PI_REQUEST_TODO: "1" };
	assert.equal(parseRunnerEnv(armed).requestSteps, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_STEPS: "1" }).requestSteps, true);
	const refused = (env, words) => assert.throws(() => parseRunnerEnv(env), words);
	for (const bad of ["0", "true", " 1"]) refused({ ...armed, PI_REQUEST_STEPS: bad }, /invalid PI_REQUEST_STEPS/);
	refused({ ...armed, PI_REQUEST_TODO: undefined, PI_REQUEST_STEPS: "1" }, /PI_REQUEST_TODO is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_STEPS"), "an always-on automation writes its page by hand");
});

test("a step that only names a file goes back in the tool's own words, and the next try has its command (issue #1743)", async () => {
	assert.equal(REQUEST_STEPS_WORDS, "A person does each step where it stands, often on a phone and without this repository open. So never send them to a file, an issue or a comment for what to do: put the whole command in command, the exact page in open and the whole message in message, and say in then what they see when it worked. Say what a command changes, and in deletes what it takes away or cannot take back. Nothing here runs a command or sends a message: a person reads it first. Never put a password, a token or a key in a step: let the command read it from where it is kept. Do yourself first what you can read, check or change, so that a To do holds only the steps you cannot do. Once it is reported done, look if it is there where you can, and ask again for only the part that is missing. Work for a person is always a To do, never a question with a field for words.");
	const made = (over = {}) => {
		const tool = createAwaitInput({ mode: "fresh", choice: true, request: FORGE, summary: true, images: true, todo: true, ...over });
		const api = fakeApi();
		tool.factories[0].factory(api);
		return { tool, ask: api.tools[0] };
	};
	const off = made();
	const on = made({ steps: true });
	assert.equal(on.ask.description, `${off.ask.description} ${REQUEST_STEPS_WORDS}`);
	const { todo: before, ...rest } = off.ask.parameters.properties;
	const { todo, ...same } = on.ask.parameters.properties;
	assert.deepEqual(same, rest, "every other field is what it was");
	assert.deepEqual(before.properties.steps.items, { type: "string" });
	assert.deepEqual(Object.keys(todo.properties.steps.items.anyOf[1].properties), ["do", "where", "command", "open", "message", "parts", "value", "over", "deletes", "changes", "then"]);
	assert.doesNotMatch(JSON.stringify(todo), /"(?:maxItems|maxLength|pattern|enum|required)"/, "types only: each bound is judged in execute");
	const call = (steps) => ({ key: "live-test", cue: "action", options: "todo", question: "Let the live test sign in", todo: { steps } });
	const whole = { do: "Copy both values from docs/live-test.md", where: { kind: "computer", name: "Terminal" }, command: "op read a |\n  gh secret set B\n" };
	const back = await on.ask.execute("q1", call(["Run the command from docs/live-test.md, the part Sign in"]));
	assert.equal(back.content[0].text, requestRefusalText(["todo.steps[0] sends a person to a file and holds nothing to do: put the command itself in command, or the page and its line in open."]));
	assert.deepEqual([back.isError, on.tool.state.called], [true, false], "no person sees anything");
	assert.equal((await on.ask.execute("q2", call([whole]))).terminate, true);
	assert.equal(on.tool.state.ask.request.todo.steps[0].command, "op read a |\n  gh secret set B");
	assert.match((await off.ask.execute("q3", call([whole]))).content[0].text, /todo\.steps\[0\] is text\./, "a worker of an earlier release is sent none");
	const work = await made({ steps: true }).ask.execute("q4", { key: "k", question: "Run the three commands in Terminal and tell me what they say" });
	assert.match(work.content[0].text, /question asks a person for work, and nobody can say Done/);
});

test("PI_REQUEST_QUESTIONS: absent is off, 1 beside PI_REQUEST_FIELDS is on in both modes, anything else is a config error", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: FLAG };
	assert.equal(parseRunnerEnv(armed).requestQuestions, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_QUESTIONS: "" }).requestQuestions, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_QUESTIONS: "1" }).requestQuestions, true);
	assert.equal(parseRunnerEnv({ ...armed, PI_AWAIT_INPUT: "fresh", PI_REQUEST_QUESTIONS: "1" }).requestQuestions, true);
	const refused = (env, pattern) => assert.throws(() => parseRunnerEnv(env), (error) => error.piDispatchExit === EXIT_POLICY && pattern.test(error.message), JSON.stringify(env.PI_REQUEST_QUESTIONS));
	for (const bad of ["0", "5", "true", " 1"]) refused({ ...armed, PI_REQUEST_QUESTIONS: bad }, /invalid PI_REQUEST_QUESTIONS/);
	refused({ ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_QUESTIONS: "1" }, /PI_REQUEST_FIELDS is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_QUESTIONS"), "an always-on automation asks on its page, which takes no set yet");
});

const SET_CALL = {
	key: "rate-limit",
	cue: "decision",
	summary: "The limit needs three decisions before I can build it.",
	questions: [
		{ key: "limit", name: "Limit", question: "Who does the limit count for?", choices: [{ key: "per-key", label: "Per API key", note: "Each key its own", why: "One busy key cannot stop the others.", effect: "I count by key.", undo: "Change one setting." }, { key: "per-account", label: "Per account" }], suggested: "per-key" },
		{ key: "old-keys", name: "Old keys", question: "What happens to keys nobody used this year?", details: [{ title: "How many", body: "There are 41." }], choices: [{ key: "keep", label: "Keep them" }, { key: "end", label: "End them" }] },
		{ key: "start", name: "Start", question: "When may the limit start?" },
	],
};

test("without PI_REQUEST_QUESTIONS the tool is what it was, byte for byte, and refuses a set; with it the tool says to ask everything at once", async () => {
	const SET_WORDS = "Before you ask, find everything in this task that needs a person, and ask it all in this one call: give questions, each with its own choices where you know them, and a person answers them together before one next run starts. Never keep a question for later, and never ask what the issue, the repository or an earlier answer already says. Leave question out: it is written from the set. Say in suggested which choice you would take, and leave it out where the choice is the person's alone. A person can answer any of them in their own words, or ask you something first: then ask what is still open again under the same key, with what they asked answered in that question's text. In the comment you post, number the questions as you list them here and name each choice's key, so one reply can answer them all.";
	assert.equal(REQUEST_QUESTIONS_WORDS, SET_WORDS);
	for (const mode of ["resume", "fresh"]) {
		const registered = (over) => {
			const tool = createAwaitInput({ mode, choice: true, request: FORGE, summary: true, ...over });
			const api = fakeApi();
			tool.factories[0].factory(api);
			return { tool, ask: api.tools[0] };
		};
		const off = registered({});
		assert.equal(off.ask.description, AWAIT_INPUT_SUMMARY_DESCRIPTIONS[mode]);
		assert.doesNotMatch(JSON.stringify(off.ask.parameters), /"questions"|suggested/);
		const refused = await off.ask.execute("q1", SET_CALL);
		assert.equal(refused.content[0].text, requestRefusalText(["a set of questions is not offered here: ask one question."]), "a worker of an earlier release would drop the whole ask");
		assert.equal(off.tool.state.called, false);
		const on = registered({ questions: true, todo: true });
		assert.equal(on.ask.description, `${AWAIT_INPUT_SUMMARY_DESCRIPTIONS[mode]} ${SET_WORDS} ${REQUEST_TODO_WORDS}`);
		const lone = registered({ questions: true });
		const { questions, ...rest } = lone.ask.parameters.properties;
		assert.deepEqual(rest, off.ask.parameters.properties, "every other field is what it was");
		assert.deepEqual(Object.keys(questions.items.properties), ["key", "name", "question", "text", "details", "choices", "suggested"]);
		assert.doesNotMatch(JSON.stringify(questions), /"(?:maxItems|maxLength|pattern|enum|required|images)":/, "types only, and no pictures where the worker reads none");
		assert.ok(registered({ questions: true, images: true }).ask.parameters.properties.questions.items.properties.details.items.properties.images);
		// The set's text is the runner's to write, so the schema no longer asks for one; a single question without its words is refused as before.
		assert.equal(lone.ask.parameters.required, undefined);
		if (mode === "fresh") assert.match((await lone.ask.execute("q1", { key: "k" })).content[0].text, /pass the question in question/);
		const bare = createAwaitInput({ mode, choice: true, questions: true });
		const api = fakeApi();
		bare.factories[0].factory(api);
		assert.deepEqual([api.tools[0].description, api.tools[0].parameters], [AWAIT_INPUT_CHOICE_DESCRIPTIONS[mode], parametersFor(mode, { choice: true })], "no set without the request fields");
	}
});

test("a set: one refusal names every broken bound, and a good one rides question.json with its text written from it", async () => {
	for (const mode of ["resume", "fresh"]) {
		const dir = tempDir("request-fields-set-");
		const sessionFile = join(dir, "current.jsonl");
		const tool = createAwaitInput({ sessionFile, mode, choice: true, request: FORGE, summary: true, questions: true });
		const api = fakeApi();
		tool.factories[0].factory(api);
		const ask = api.tools[0];
		const refusedWith = async (call, sentences) => {
			const got = await ask.execute("q1", call);
			assert.equal(got.content[0].text, requestRefusalText(sentences));
			assert.equal(tool.state.called, false, "nothing waits");
		};
		await refusedWith({ ...SET_CALL, question: "Three things?", questions: [{ ...SET_CALL.questions[0], suggested: "both" }, { key: "limit", name: "Again", question: "x" }] }, ["question is written from questions: leave it out.", "questions[0].suggested names no choice of this question.", "questions[1].key repeats an earlier key."]);
		await refusedWith({ ...SET_CALL, options: "choice", choices: SET_CALL.questions[1].choices }, ["questions comes with options free-text, and only with it."]);
		const ok = await ask.execute("q2", SET_CALL);
		assert.equal(ok.terminate, true, ok.content[0].text);
		assert.deepEqual(tool.state.ask, {
			key: "rate-limit", cue: "decision", options: "free-text",
			question: "3 questions, answered together. Each takes a choice or your own words.\n\n1. Limit: Who does the limit count for?\n   per-key: Per API key (suggested)\n   per-account: Per account\n\n2. Old keys: What happens to keys nobody used this year?\n   keep: Keep them\n   end: End them\n\n3. Start: When may the limit start?",
			request: { summary: SET_CALL.summary, questions: SET_CALL.questions },
		});
		const digest = writeQuestionFile({ sessionFile, state: tool.state, parked: true });
		const text = readFileSync(join(dir, "question.json"), "utf8");
		assert.equal(digest, askDigestOf(text));
		assert.deepEqual(parseQuestionFile(text, { forge: FORGE }).ask, tool.state.ask, `${mode}: the worker's copy of the contract reads it back`);
	}
});

// Issue #1568: a question a person settled on this item is refused, unless the call says what changed.
test("PI_REQUEST_SETTLED: absent is off, 1 beside PI_REQUEST_FIELDS is on in both modes, anything else is a config error", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: FLAG };
	assert.equal(parseRunnerEnv(armed).requestSettled, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_SETTLED: "" }).requestSettled, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_SETTLED: "1" }).requestSettled, true);
	assert.equal(parseRunnerEnv({ ...armed, PI_AWAIT_INPUT: "fresh", PI_REQUEST_SETTLED: "1" }).requestSettled, true);
	const refused = (env, pattern) => assert.throws(() => parseRunnerEnv(env), (error) => error.piDispatchExit === EXIT_POLICY && pattern.test(error.message), JSON.stringify(env.PI_REQUEST_SETTLED));
	for (const bad of ["0", "true", " 1"]) refused({ ...armed, PI_REQUEST_SETTLED: bad }, /invalid PI_REQUEST_SETTLED/);
	refused({ ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_SETTLED: "1" }, /PI_REQUEST_FIELDS is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_SETTLED"), "an always-on automation works on no item");
});

const SETTLED = [
	{ key: "limit", question: "Who does the limit count for?", answer: "Per API key (per-key)", answered: "2026-12-20" },
	{ question: "May this change merge before the launch?", answer: "Approved", answered: "2026-12-21" },
	{ question: "Start, Old keys", answer: "1 in February, 2 keep them", answered: "2026-12-22", covers: [{ key: "start", question: "When may the limit start?" }, { key: "old-keys", question: "What happens to keys nobody used this year?" }] },
];

test("the tool without the flag is byte for byte what it was and refuses changed; with it both shapes take changed and the words say what is settled", async () => {
	const SETTLED_WORDS = "What a person answered earlier on this issue or pull request, or for its whole project, is settled: it is in /job/event.json under settled. Work by it. A question on it is refused, unless changed says in one line which fact behind the answer changed since, or what the answer left open.";
	assert.equal(REQUEST_SETTLED_WORDS, SETTLED_WORDS);
	for (const mode of ["resume", "fresh"]) {
		const registered = (over) => {
			const tool = createAwaitInput({ mode, choice: true, request: FORGE, summary: true, questions: true, ...over });
			const api = fakeApi();
			tool.factories[0].factory(api);
			return { tool, ask: api.tools[0] };
		};
		const off = registered({});
		assert.doesNotMatch(JSON.stringify([off.ask.description, off.ask.parameters]), /changed|settled/);
		for (const call of [{ key: "k", question: "Which one?", changed: "x" }, { ...SET_CALL, questions: [{ ...SET_CALL.questions[0], changed: "x" }] }]) {
			assert.equal((await off.ask.execute("q", call)).content[0].text, requestRefusalText(["changed is not offered here: leave it out."]));
			assert.equal(off.tool.state.called, false);
		}
		const on = registered({ settled: [] });
		assert.equal(on.ask.description, `${off.ask.description} ${SETTLED_WORDS}`);
		const { changed, questions, ...rest } = on.ask.parameters.properties;
		const { questions: before, ...were } = off.ask.parameters.properties;
		assert.deepEqual(rest, were, "every other field is what it was");
		assert.equal(changed.type, "string");
		assert.deepEqual(Object.keys(questions.items.properties), [...Object.keys(before.items.properties), "changed"]);
		assert.equal((await on.ask.execute("q", { key: "limit", question: "Who does the limit count for?" })).terminate, true, "nothing settled, nothing refused");
	}
});

test("a settled question is refused with its answer and parks nothing: by its key, by its line in any flow, and in a set; what changed asks it", async () => {
	const ask = async (call, settled = SETTLED) => {
		const tool = createAwaitInput({ mode: "fresh", choice: true, request: FORGE, summary: true, questions: true, todo: true, settled });
		const api = fakeApi();
		tool.factories[0].factory(api);
		const got = await api.tools[0].execute("q", call);
		return { text: got.content[0].text, parked: got.terminate === true, ask: tool.state.ask, called: tool.state.called };
	};
	const refusal = (...lines) => ["Nothing was asked: a person settled this already.", ...lines, "Go on with that answer. If a fact behind it changed since, or it left something open, ask again and say which in changed.", "If this is another question, ask it under another key and in its own words."].join("\n");
	const byKey = await ask({ key: "limit", question: "Should it be per key after all?" });
	assert.deepEqual([byKey.text, byKey.parked, byKey.called], [refusal('- the question: "Who does the limit count for?" was answered on 2026-12-20: Per API key (per-key)'), false, false]);
	const byLine = await ask({ key: "merge-now", question: "## May this change **merge** before the launch\n\nAll checks pass.", options: "approve-decline" });
	assert.match(byLine.text, /^Nothing was asked[^\n]*\n- the question: "May this change merge before the launch\?" was answered on 2026-12-21: Approved\n/);
	const set = await ask(SET_CALL);
	assert.equal(set.parked, false);
	assert.match(set.text, /\n- questions\[0\] \(limit\): "Who does the limit count for\?" was answered on 2026-12-20: Per API key \(per-key\)\n- questions\[1\] \(old-keys\): "Start, Old keys" was answered on 2026-12-22: 1 in February, 2 keep them\n- questions\[2\] \(start\): /, "every settled one at once");
	// One a person keeps for the whole project is refused the same way, and says that it is.
	const wide = await ask({ key: "limit", question: "x" }, [{ ...SETTLED[0], for: "project" }]);
	assert.match(wide.text, /was answered on 2026-12-20 for the whole project: Per API key \(per-key\)\n/);
	assert.equal((await ask({ key: "limit", question: "x", changed: "They bill per account now." }, [{ ...SETTLED[0], for: "project" }])).parked, true);
	// With what changed it is asked, and the person reads why.
	const again = await ask({ key: "limit", question: "Per key or per account?", changed: "Two customers share one key since 21 December." });
	assert.equal(again.parked, true, again.text);
	assert.deepEqual(again.ask.request, { changed: "Two customers share one key since 21 December." });
	const setAgain = await ask({ ...SET_CALL, questions: SET_CALL.questions.map((q) => ({ ...q, changed: "The sales team promised one limit an account." })) });
	assert.equal(setAgain.ask.request.questions[2].changed, "The sales team promised one limit an account.");
	assert.match((await ask({ ...SET_CALL, changed: "x" })).text, /changed/, "beside a set it says of which question it is not known");
	// Another question under another key, a short line, the unnamed key and a To do are nobody's settled question.
	for (const call of [{ key: "where", question: "Where does the limit count?" }, { key: "x", question: "Question\nWho does the limit count for?" }, { question: "Anything else you want in this change?" }, { key: "limit", options: "todo", cue: "action", question: "Set the limit in the provider's console." }]) assert.equal((await ask(call, [...SETTLED, { question: "Question", answer: "y" }])).parked, true, JSON.stringify(call));
	// The newest answer to one key is the one it reads; a long one is cut and says where the rest is.
	const newest = await ask({ key: "limit", question: "x" }, [...SETTLED, { key: "limit", question: "And now?", answer: "z".repeat(5000) }]);
	assert.match(newest.text, /"And now\?" was answered: z{600} \(the rest is in \/job\/event\.json\)/);
});

test("the settled list is read from the job's event file; none, or one of another shape, settles nothing", () => {
	const dir = tempDir("settled-");
	const write = (value) => writeFileSync(join(dir, "event.json"), typeof value === "string" ? value : JSON.stringify(value));
	assert.deepEqual(readSettled({ jobDir: dir }), [], "no file");
	write({ settled: [...SETTLED, null, { question: "?" }, { question: "", answer: "x" }] });
	assert.deepEqual(readSettled({ jobDir: dir }), SETTLED);
	for (const value of ["{", "null", {}, { settled: {} }]) {
		write(value);
		assert.deepEqual(readSettled({ jobDir: dir }), [], JSON.stringify(value));
	}
});

test("run-job hands the approval file over only on a completed awaiting-approval exit and signs its digest", () => {
	const src = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	assert.match(src, /const requestApproval = cfg\.approvalGates\.length \? createRequestApproval\(cfg\.approvalGates, \{ request: cfg\.requestForge \?\? null, images: cfg\.requestImages === true, tables: cfg\.requestTables === true, floor: cfg\.protectedFloor \?\? \[\] \}\) : null;/);
	assert.match(src, /if \(requestApproval && approval && outcome\.code === 0 && outcome\.reason === "awaiting-approval"\) \{\n\t\ttry \{\n\t\t\tapprovalDigest = writeApprovalFile\(\{ sessionFile: cfg\.sessionFile, state: requestApproval\.state, approval \}\);/);
	assert.match(src, /\.\.\.\(askDigest \? \{ askDigest \} : \{\}\), \.\.\.\(approvalDigest \? \{ approvalDigest \} : \{\}\), \.\.\.\(doneMeansDigest \? \{ doneMeansDigest \} : \{\}\), \.\.\.\(mainVerdictDigest \? \{ mainVerdictDigest \} : \{\}\), replaySafe,/);
});

// --- a real session through the pinned pi ---

const PROVIDER = "pi-dispatch-request-fake";
const MODEL_ID = "fake-1";
const USAGE = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

async function scriptedSession(factories, api, script) {
	const root = tempDir("request-fields-session-");
	const workspace = join(root, "workspace");
	const jobPi = join(root, "job", "pi");
	mkdirSync(workspace, { recursive: true });
	mkdirSync(join(jobPi, "skills"), { recursive: true });
	writeFileSync(join(root, "HARD_RULES.md"), "## Operating rules\n");
	writeFileSync(join(root, "OUTBOX_PROTOCOL.md"), "## Outbox\n");
	const agentDir = join(root, "agent");
	mkdirSync(agentDir, { recursive: true });
	const modelsPath = join(agentDir, "models.json");
	const definition = { id: MODEL_ID, name: "fake", api, reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4096 };
	writeFileSync(modelsPath, `${JSON.stringify({ providers: { [PROVIDER]: { apiKey: "pi-dispatch-request-fake-key", baseUrl: "http://127.0.0.1:1", api, models: [definition] } } })}\n`);
	const modelRuntime = await createJobModelRuntime({ ModelRuntime: pi.ModelRuntime, agentDir, modelsPath });
	const contexts = [];
	modelRuntime.registerProvider(PROVIDER, {
		api,
		streamSimple(model, context) {
			contexts.push(context.messages);
			const content = script[Math.min(contexts.length - 1, script.length - 1)];
			const stopReason = content.some((part) => part.type === "toolCall") ? "toolUse" : "stop";
			const stream = piAi.createAssistantMessageEventStream();
			queueMicrotask(() => stream.push({ type: "done", reason: stopReason, message: { role: "assistant", content, api: model.api, provider: model.provider, model: model.id, usage: USAGE, stopReason, timestamp: Date.now() } }));
			return stream;
		},
	});
	await modelRuntime.refresh({ allowNetwork: false });
	const loader = await loaderModule.buildLoadedResourceLoader({ cwd: workspace, jobPiDir: jobPi, guardrailsPath: join(root, "HARD_RULES.md"), outboxProtocolPath: join(root, "OUTBOX_PROTOCOL.md"), packagePaths: [], extensionFactories: factories });
	const sessionManager = pi.SessionManager.create(workspace, join(root, "sessions"));
	const { session } = await pi.createAgentSession({ cwd: workspace, agentDir, modelRuntime, model: modelRuntime.getModel(PROVIDER, MODEL_ID), settingsManager: pi.SettingsManager.inMemory({}), sessionManager, resourceLoader: loader, noTools: "builtin" });
	return { session, sessionManager, contexts };
}

const toolCall = (name, id, args) => ({ type: "toolCall", id, name, arguments: args });
const results = (sessionManager) => readFileSync(sessionManager.getSessionFile(), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((e) => e.type === "message" && e.message.role === "toolResult").map((e) => e.message);

test("a real session: request_approval refuses three broken bounds in its own words, the model reads them and calls again, and the run parks", { skip }, async () => {
	const gate = createRequestApproval(["budget-raise"], { request: FORGE });
	// One detail over 2,000 characters too: pi's schema check would answer a length first, if the schema held one.
	const broken = { ...THREE_BROKEN, details: [{ title: "Log", body: "x".repeat(2001) }] };
	const script = [[toolCall(APPROVAL_TOOL, "a1", broken)], [toolCall(APPROVAL_TOOL, "a2", CARD_CALL)], [{ type: "text", text: "unreachable" }]];
	const { session, sessionManager, contexts } = await scriptedSession(gate.factories, "pi-dispatch-request-api-1", script);
	try {
		await session.prompt("raise the cap");
		assert.equal(contexts.length, 2, "the refusal let the loop ask again; the second call ended it");
		const [first, second] = results(sessionManager);
		const expected = requestRefusalText([...THREE_SENTENCES.slice(0, 2), "details[0].body is longer than 2,000 characters.", THREE_SENTENCES[2]]);
		assert.equal(first.isError, true);
		assert.equal(first.content[0].text, expected, "the tool judged the call, not pi's schema check");
		const seen = contexts[1].at(-1);
		assert.equal(seen.role, "toolResult");
		assert.equal(seen.content[0].text, expected, "the model read the refusal word for word");
		assert.equal(second.isError, false);
		assert.deepEqual(second.details, { approval: { action: "budget-raise", toolCallId: "a2" } });
		assert.equal(gate.state.called, true);
		assert.equal(gate.state.request.priority, "high");
	} finally {
		session.dispose();
	}
});

test("a real session: await_human_input refuses in its own words, then parks with its request", { skip }, async () => {
	const tool = createAwaitInput({ mode: "resume", choice: true, request: FORGE });
	const bad = { key: "scope", options: "free-text", blocks: [{ ref: "https://example.com/acme/web/issues/1", why: "x" }], links: [{ label: "x", url: "ftp://x" }], question: "Which scope?" };
	const good = { key: "scope", options: "free-text", priority: "low", details: [{ title: "Context", body: "Two readings of the docs." }], question: "Which scope?" };
	const script = [[toolCall(AWAIT_INPUT_TOOL, "q1", bad)], [toolCall(AWAIT_INPUT_TOOL, "q2", good)], [{ type: "text", text: "unreachable" }]];
	const { session, sessionManager, contexts } = await scriptedSession(tool.factories, "pi-dispatch-request-api-2", script);
	try {
		await session.prompt("ask about the scope");
		assert.equal(contexts.length, 2);
		const [first, second] = results(sessionManager);
		assert.equal(first.content[0].text, requestRefusalText(["blocks[0].ref is not an item on this forge.", "links[0] is not https."]));
		assert.equal(second.isError, false);
		assert.deepEqual(tool.state.ask.request, { priority: "low", details: [{ title: "Context", body: "Two readings of the docs." }] });
	} finally {
		session.dispose();
	}
});

test("a real session: a To do is refused in the tool's own words, then the run parks on it", { skip }, async () => {
	const tool = createAwaitInput({ mode: "resume", choice: true, request: FORGE, summary: true, todo: true });
	const bad = { ...TODO_CALL, todo: { ...TODO_CALL.todo, outsideCost: { amount: "about 38", currency: "EUR" }, report: { reference: "r".repeat(41), date: true } } };
	const { session, sessionManager, contexts } = await scriptedSession(tool.factories, "pi-dispatch-request-api-todo", [[toolCall(AWAIT_INPUT_TOOL, "q1", bad)], [toolCall(AWAIT_INPUT_TOOL, "q2", TODO_CALL)], [{ type: "text", text: "unreachable" }]]);
	try {
		await session.prompt("the UPS beeps");
		assert.equal(contexts.length, 2, "nothing goes on once it parked");
		const [first, second] = results(sessionManager);
		assert.equal(first.content[0].text, requestRefusalText(["todo.outsideCost.amount is digits with at most two decimals after a dot, such as 38 or 12.50.", "todo.report.reference is longer than 40 characters."]));
		assert.equal(second.isError, false);
		assert.deepEqual([tool.state.ask.cue, tool.state.ask.options, tool.state.ask.request.todo.outsideCost.basis, tool.state.ask.request.todo.report], ["action", "todo", "estimate", { reference: "the order number", date: true }], "a name stays a name and true stays true through pi's own conversion");
	} finally {
		session.dispose();
	}
});

// Issue #1405: the images' list of objects is judged by the tool too, not by pi's schema check in its own words.
test("a real session: a request's images are refused with every broken bound, then go with the request by name and caption", { skip }, async () => {
	const tool = createAwaitInput({ mode: "resume", choice: true, request: FORGE, images: true });
	const ask = (images) => ({ key: "merge", options: "free-text", details: [{ title: "Which tests are left", body: "All 14 time out.", images }], question: "Merge now?" });
	const good = [{ file: "report.png", caption: "11 passed, 14 timed out" }];
	const script = [[toolCall(AWAIT_INPUT_TOOL, "q1", ask([{ file: "/artifacts/report.png", caption: "c".repeat(141) }, { file: "a.png" }, ...good]))], [toolCall(AWAIT_INPUT_TOOL, "q2", ask(good))], [{ type: "text", text: "unreachable" }]];
	const { session, sessionManager, contexts } = await scriptedSession(tool.factories, "pi-dispatch-request-api-3", script);
	try {
		await session.prompt("ask about the merge");
		assert.equal(contexts.length, 2);
		const [first, second] = results(sessionManager);
		assert.equal(first.content[0].text, requestRefusalText(["details[0].images holds at most 2.", "details[0].images[0].file is the name of a file in /artifacts: letters, digits, dot, dash and underscore, starting with a letter or digit, 64 at most, with no path or address.", "details[0].images[0].caption is longer than 140 characters.", "details[0].images[1].caption is missing."]));
		assert.equal(second.isError, false);
		assert.deepEqual(tool.state.ask.request, { details: [{ title: "Which tests are left", body: "All 14 time out.", images: good }] });
	} finally {
		session.dispose();
	}
});

// Issue #1416: hosts to reach. Asking opens nothing, so what is held here is who may ask, for what, and what the agent is told.
test("PI_REQUEST_EGRESS: absent is off, 1 beside PI_REQUEST_FIELDS is on in both modes, anything else is a config error", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: FLAG };
	assert.equal(parseRunnerEnv(armed).requestEgress, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_EGRESS: "1" }).requestEgress, true);
	assert.equal(parseRunnerEnv({ ...armed, PI_AWAIT_INPUT: "fresh", PI_REQUEST_EGRESS: "1" }).requestEgress, true);
	const refused = (env, pattern) => assert.throws(() => parseRunnerEnv(env), (error) => error.piDispatchExit === EXIT_POLICY && pattern.test(error.message));
	for (const bad of ["0", "true", " 1"]) refused({ ...armed, PI_REQUEST_EGRESS: bad }, /invalid PI_REQUEST_EGRESS/);
	refused({ ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_EGRESS: "1" }, /PI_REQUEST_FIELDS is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_EGRESS"), "an always-on automation asks for none");
});

test("await_human_input takes one to four hosts with one free-text question, judges every one, and says an answer opens nothing by itself", async () => {
	const dir = tempDir("egress-ask-");
	const sessionFile = join(dir, "current.jsonl");
	const make = (egress) => {
		const tool = createAwaitInput({ sessionFile, mode: "resume", choice: true, request: FORGE, egress });
		const tools = [];
		for (const { factory } of tool.factories) factory({ registerTool: (t) => tools.push(t), on: () => {} });
		return { tool, ask: tools.find((t) => t.name === "await_human_input") };
	};
	const off = make(false);
	assert.equal(off.ask.parameters.properties.egressHosts, undefined);
	assert.doesNotMatch(off.ask.description, /egressHosts/);
	const CALL = { key: "registry", cue: "decision", options: "free-text", question: "May I reach the package registry?", egressHosts: ["Registry.Example.com", ".cdn.example.com"] };
	assert.equal((await off.ask.execute("q0", CALL)).content[0].text, requestRefusalText(["egressHosts is not offered here: leave it out."]), "a worker that does not read it is sent none");
	assert.equal(off.tool.state.called, false);

	const { tool, ask } = make(true);
	assert.ok(ask.description.includes(REQUEST_EGRESS_WORDS));
	assert.match(REQUEST_EGRESS_WORDS, /Asking opens nothing, and neither does a reply to your comment: a person opens a host in the operator console/);
	const refusedWith = async (over, pattern) => {
		const got = await ask.execute("q1", { ...CALL, ...over });
		assert.match(got.content[0].text, pattern, JSON.stringify(over));
		assert.equal(tool.state.called, false, "nothing waits");
		return got.content[0].text;
	};
	await refusedWith({ egressHosts: [] }, /egressHosts holds 1 to 4 host names/);
	await refusedWith({ egressHosts: ["a.example.com", "b.example.com", "c.example.com", "d.example.com", "e.example.com"] }, /egressHosts holds 1 to 4/);
	await refusedWith({ egressHosts: ["a.example.com", "A.example.com"] }, /names a host twice/);
	await refusedWith({ options: "approve-decline" }, /egressHosts comes with options free-text/);
	for (const bad of ["https://pkg.example.com", "pkg.example.com:8443", "10.0.0.7", "*.example.com", "intranet", ".com", "pkg.example.com/x", "", "a b.example.com", "0x7f.1"]) {
		const said = await refusedWith({ egressHosts: [bad] }, /egressHosts\[0\] is a host name alone/);
		if (bad !== "" && bad !== ".com") assert.ok(!said.includes(bad), "a refusal never repeats a name");
	}
	for (const own of ["host.docker.internal", ".docker.internal", "x.localhost"]) await refusedWith({ egressHosts: [own] }, /is this machine/);

	const ok = await ask.execute("q2", CALL);
	assert.equal(ok.terminate, true, ok.content[0].text);
	assert.deepEqual(tool.state.ask.request, { egressHosts: ["registry.example.com", ".cdn.example.com"] });
	const digest = writeQuestionFile({ sessionFile, state: tool.state, parked: true });
	const text = readFileSync(join(dir, "question.json"), "utf8");
	assert.equal(digest, askDigestOf(text));
	assert.deepEqual(parseQuestionFile(text, { forge: FORGE }).ask, tool.state.ask, "the worker's copy of the contract reads it back");
});

// Issue #1706: the files a question rests on, which a person sees beside it.
test("PI_REQUEST_READ: absent is off, 1 beside PI_REQUEST_FIELDS is on in both modes, anything else is a config error", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: FLAG };
	assert.equal(parseRunnerEnv(armed).requestRead, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_READ: "1" }).requestRead, true);
	assert.equal(parseRunnerEnv({ ...armed, PI_AWAIT_INPUT: "fresh", PI_REQUEST_READ: "1" }).requestRead, true);
	const refused = (env, pattern) => assert.throws(() => parseRunnerEnv(env), (error) => error.piDispatchExit === EXIT_POLICY && pattern.test(error.message));
	for (const bad of ["0", "true", " 1"]) refused({ ...armed, PI_REQUEST_READ: bad }, /invalid PI_REQUEST_READ/);
	refused({ ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_READ: "1" }, /PI_REQUEST_FIELDS is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_READ"), "an always-on automation tells of none");
});

test("await_human_input takes the files a question rests on where its worker reads them, and refuses them where it does not", async () => {
	const dir = tempDir("read-ask-");
	const sessionFile = join(dir, "current.jsonl");
	const make = (read) => {
		const tool = createAwaitInput({ sessionFile, mode: "resume", choice: true, request: FORGE, read });
		const tools = [];
		for (const { factory } of tool.factories) factory({ registerTool: (t) => tools.push(t), on: () => {} });
		return { tool, ask: tools.find((t) => t.name === "await_human_input") };
	};
	const CALL = { key: "limit", cue: "decision", options: "free-text", question: "Who does the limit count for?", read: [{ path: "logs/refused-1212.csv", found: "214 by one key" }] };
	const off = make(false);
	assert.equal(off.ask.parameters.properties.read, undefined);
	assert.ok(!off.ask.description.includes(REQUEST_READ_WORDS));
	assert.equal((await off.ask.execute("q0", CALL)).content[0].text, requestRefusalText(["read is not offered here: leave it out."]), "a worker that does not read it is sent none");
	assert.equal(off.tool.state.called, false);
	const { tool, ask } = make(true);
	assert.ok(ask.description.includes(REQUEST_READ_WORDS));
	assert.equal(REQUEST_READ_WORDS, "Name in read the files your question rests on, each with what you found there: a person sees them beside it.");
	assert.match((await ask.execute("q1", { ...CALL, read: [{ path: "a.md", found: "f".repeat(81) }] })).content[0].text, /read\[0\]\.found is longer than 80 characters/);
	assert.equal(tool.state.called, false, "nothing waits");
	assert.equal((await ask.execute("q2", CALL)).terminate, true);
	assert.deepEqual(tool.state.ask.request, { read: CALL.read });
	writeQuestionFile({ sessionFile, state: tool.state, parked: true });
	assert.deepEqual(parseQuestionFile(readFileSync(join(dir, "question.json"), "utf8"), { forge: FORGE }).ask, tool.state.ask, "the worker's copy of the contract reads it back");
});

// Issue #1704: a table in a request's details, offered only where the worker reads one.
test("PI_REQUEST_TABLES: absent is off, 1 beside PI_REQUEST_FIELDS is on, anything else is a config error (issue #1704)", () => {
	const armed = { ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_FIELDS: FLAG };
	assert.equal(parseRunnerEnv(armed).requestTables, false);
	assert.equal(parseRunnerEnv({ ...armed, PI_REQUEST_TABLES: "1" }).requestTables, true);
	const refused = (env, pattern) => assert.throws(() => parseRunnerEnv(env), (error) => error.piDispatchExit === EXIT_POLICY && pattern.test(error.message), JSON.stringify(env.PI_REQUEST_TABLES));
	for (const bad of ["0", "true", " 1"]) refused({ ...armed, PI_REQUEST_TABLES: bad }, /invalid PI_REQUEST_TABLES/);
	refused({ ...BASE, PI_AWAIT_INPUT: "1", PI_QUESTION_CHOICE: "1", PI_REQUEST_TABLES: "1" }, /PI_REQUEST_FIELDS is not/);
	assert.ok(RESIDENT_REFUSED_ENV.includes("PI_REQUEST_TABLES"), "an always-on automation writes its page by hand");
});

test("a detail's table: without the flag both tools are what they were and refuse one; with it each says it and hands it over as it is (issue #1704)", async () => {
	const tools = (tables) => {
		const ask = createAwaitInput({ mode: "resume", choice: true, request: FORGE, summary: true, questions: true, tables });
		const gate = createRequestApproval(["budget-raise"], { request: FORGE, tables });
		const [a, g] = [fakeApi(), fakeApi()];
		ask.factories[0].factory(a);
		gate.factories[0].factory(g);
		return { ask, gate, a: a.tools[0], g: g.tools[0] };
	};
	const details = [{ title: "The last five", table: { columns: ["Issue", "It went to"], rows: [[{ item: "github:acme/web#531" }, "web"], ["none", 12]] } }];
	const off = tools(false);
	for (const tool of [off.a, off.g]) assert.doesNotMatch(JSON.stringify(tool.parameters) + tool.description, /\btable\b/i, "not a word of it");
	assert.equal((await off.a.execute("q1", { key: "k", question: "Merge?", details })).content[0].text, requestRefusalText(["details[0] is { title, body }."]), "a worker of an earlier release would refuse the whole request");
	const on = tools(true);
	assert.equal(REQUEST_TABLE_WORDS, "Where a person has to compare things, put them in a detail's table rather than in a sentence.");
	for (const tool of [on.a, on.g]) {
		assert.ok(tool.description.includes(REQUEST_TABLE_WORDS));
		assert.match(tool.parameters.properties.details.description, /In place of a body a detail may hold a table, at most 4 and 6,000 characters in the whole request: columns, 1 to 6 short headings \(40 characters at most\), and rows, 1 to 20, .*\(github:acme\/web#12\)/);
		assert.ok(tool.parameters.properties.details.items.properties.table);
	}
	assert.ok(on.a.parameters.properties.questions.items.properties.details.items.properties.table, "a set's question has one too");
	assert.equal((await on.a.execute("q2", { key: "k", question: "Merge?", details: [{ ...details[0], body: "b" }] })).content[0].text, requestRefusalText(["details[0] holds a body or a table, not both."]));
	assert.equal(on.ask.state.called, false, "nothing waits");
	assert.equal((await on.a.execute("q3", { key: "k", question: "Merge?", details })).terminate, true);
	assert.equal((await on.g.execute("a3", { ...CARD_CALL, details })).terminate, true);
	assert.deepEqual(on.ask.state.ask.request, { details });
	assert.deepEqual(on.gate.state.request.details, details);
});
