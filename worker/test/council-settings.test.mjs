// Issue #1240 (INT-PROJECTS-FILE-CONTRACT, REQ-PROJECT-COUNCIL): a project's council block, its strict parser and its stored form.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ANSWER_CLASSIFICATIONS } from "../src/answerer.mjs";
import { COUNCIL_FLOOR_CLASSES, COUNCIL_MANDATE_CLASSES, COUNCIL_MANDATE_GATES, COUNCIL_MANDATE_CLASS_VERSIONS, COUNCIL_MANDATE_GATE_VERSIONS, COUNCIL_MODE_VERSIONS, COUNCIL_NOTES_MAX, councilModelOf, councilOn, councilSettingsDigest, councilSetupDigest, councilVersionFor, parseCouncilSettings, storedCouncil } from "../src/council-settings.mjs";
import { parseProjects, PROJECTS_VERSION, projectsFingerprintInput, projectsVersionFor } from "../src/projects.mjs";

const MEMBERS = Object.freeze([{ role: "risk", model: "anthropic/claude-opus-5-5", looksFor: "what cannot be undone" }, { role: "cost", model: "openrouter/openai/gpt-5.2" }]);
const parse = (council) => parseCouncilSettings(council, "council", "/p.json");
const refused = (council, re) => assert.throws(() => parse(council), (e) => e.piDispatchConfig === true && re.test(e.message), `${JSON.stringify(council)} ${re}`);
const file = (project, version = 4) => JSON.stringify({ version, projects: [{ id: "api", members: ["github:acme/api"], ...project }] });

test("a council takes the issue's defaults: two rounds, $0.30 a council, $3.00 a day, five minutes, and an empty mandate", () => {
	assert.deepEqual(parse({ mode: "shadow", members: MEMBERS }), {
		mode: "shadow",
		members: [{ role: "risk", model: "anthropic/claude-opus-5-5", looksFor: "what cannot be undone" }, { role: "cost", model: "openrouter/openai/gpt-5.2", looksFor: null }],
		rounds: 2, maxCostUsd: "0.30", dayUsd: "3.00", maxMinutes: 5, mandate: { classes: [], gates: [] }, notes: null, decisionModel: null,
	});
});

test("absent is off, off needs no members, and only advise and shadow run one", () => {
	assert.equal(parseProjects(file({}), "/p.json")[0].council, undefined);
	assert.equal(councilOn(undefined), false);
	assert.deepEqual(parse({ mode: "off" }).members, []);
	assert.equal(councilOn(parse({ mode: "off" })), false);
	for (const mode of ["advise", "shadow"]) assert.equal(councilOn(parse({ mode, members: MEMBERS })), true);
	assert.equal(councilOn({ ...parse({ mode: "shadow", members: MEMBERS }), mode: "decide" }), false, "a mode this build does not run starts nothing");
});

test("decide is refused by name, and says who decides instead", () => {
	refused({ mode: "decide", members: MEMBERS }, /mode "decide" is not in this release.*a person decides every request/);
	refused({ mode: "on", members: MEMBERS }, /mode must be one of off, advise, shadow/);
	refused({ members: MEMBERS }, /mode must be one of/);
});

test("no file puts the floor in a mandate: security and money are refused by name, in either list", () => {
	assert.deepEqual(COUNCIL_FLOOR_CLASSES, ["security", "money"]);
	for (const floor of COUNCIL_FLOOR_CLASSES) {
		refused({ mode: "shadow", members: MEMBERS, mandate: { classes: ["convention", floor] } }, new RegExp(`mandate\\.classes names ${floor}, which no council decides`));
		refused({ mode: "shadow", members: MEMBERS, mandate: { gates: [floor] } }, new RegExp(`mandate\\.gates names ${floor}, which no council decides`));
		assert.ok(!COUNCIL_MANDATE_CLASSES.includes(floor));
	}
	// An approval, a question nothing covers, a gate pi-dispatch cannot enforce, and the roadmap that a later row adds.
	for (const classes of [["approval"], ["uncovered"], ["roadmap"], ["convention", "convention"], "convention"]) refused({ mode: "shadow", members: MEMBERS, mandate: { classes } }, /mandate\.classes must/);
	for (const gates of [["deploy"], ["merge"], ["push"], ["budget-raise", "budget-raise"]]) refused({ mode: "shadow", members: MEMBERS, mandate: { gates } }, /mandate\.gates must list each of budget-raise at most once/);
	refused({ mode: "shadow", members: MEMBERS, mandate: { classes: [], floor: [] } }, /mandate must be an object of classes and gates/);
	assert.ok(COUNCIL_MANDATE_CLASSES.every((c) => ANSWER_CLASSIFICATIONS.includes(c)), "each class is one the decision model answers with");
	assert.deepEqual(COUNCIL_MANDATE_GATES, ["budget-raise"]);
});

test("members: two to five, each role and each model once, and what a member looks for is one bounded line", () => {
	const five = ["a", "b", "c", "d", "e"].map((role) => ({ role, model: `openrouter/vendor/${role}` }));
	assert.equal(parse({ mode: "shadow", members: five }).members.length, 5);
	for (const members of [undefined, [], [MEMBERS[0]], [...five, { role: "f", model: "openrouter/vendor/f" }], "risk"]) refused({ mode: "shadow", members }, /members must be 2 to 5 members/);
	refused({ mode: "shadow", members: [MEMBERS[0], { ...MEMBERS[1], role: "risk" }] }, /member 2 repeats an earlier member's role/);
	refused({ mode: "shadow", members: [MEMBERS[0], { role: "cost", model: "Anthropic/Claude-Opus-5-5" }] }, /member 2 is on an earlier member's model/);
	for (const role of ["", "Risk", "risk\n", "r".repeat(25), 4, "risk-"]) refused({ mode: "shadow", members: [{ ...MEMBERS[0], role }, MEMBERS[1]] }, /member 1's role must be/);
	for (const model of ["opus", "", 3, "a b/c"]) refused({ mode: "shadow", members: [{ ...MEMBERS[0], model }, MEMBERS[1]] }, /member 1's model must be provider\/model/);
	for (const looksFor of ["", "two\nlines", "x".repeat(201), 5]) refused({ mode: "shadow", members: [{ ...MEMBERS[0], looksFor }, MEMBERS[1]] }, /member 1's looksFor/);
	refused({ mode: "shadow", members: [{ ...MEMBERS[0], tools: ["bash"] }, MEMBERS[1]] }, /member 1 must be an object of role, model and looksFor/);
});

test("one model is one member, by whatever route, speed, snapshot or thinking level it is named", () => {
	const pair = (a, b) => parse({ mode: "shadow", members: [{ role: "a", model: a }, { role: "b", model: b }] });
	const opus = "anthropic/claude-opus-5-5";
	const same = [
		[opus, "openrouter/anthropic/claude-opus-5-5"], [opus, "anthropic/claude-opus-5-5:high"], [opus, "openrouter/anthropic/claude-opus-5.5:batch"], [opus, "github-copilot/claude-opus-5.5"],
		[opus, "amazon-bedrock/us.anthropic.claude-opus-5-5"], [opus, "google-vertex/claude-opus-5-5@20260101"], ["anthropic/claude-opus-4-5-20251101", "amazon-bedrock/eu.anthropic.claude-opus-4-5-20251101-v1:0"],
		["anthropic/claude-opus-4-6", "amazon-bedrock/anthropic.claude-opus-4-6-v1"], ["openai/gpt-4o", "openai/gpt-4o-2024-08-06"], ["openai/gpt-5.2", "azure/GPT-5.2"], ["mistral/codestral-latest", "openrouter/mistralai/codestral"],
		[opus, "vercel-ai-gateway/anthropic/claude-opus-5.5-fast"], [opus, "vercel-ai-gateway/anthropic/claude-opus-5.5-batch"], ["openai/gpt-4o-2024-08-06-batch", "openai/gpt-4o-fast-latest"], ["anthropic/claude-opus-5-5-20260101-fast", "openrouter/anthropic/claude-opus-5.5-fast:thinking"],
		["openai/gpt-5.2", "openrouter/openai/gpt-5.2-chat-latest"], ["openai/gpt-5.2", "azure/gpt-5.2-chat"], [opus, "anthropic/claude-opus-5-5-thinking"], ["openai/gpt-5.2-thinking", "openrouter/openai/gpt-5.2-chat-latest"],
		// A name that moves is whichever version is newest, so it may be any of them.
		[opus, "openrouter/anthropic/claude-opus-latest"], ["openrouter/anthropic/claude-opus-latest", "anthropic/claude-opus-5-5:high"], ["google/gemini-flash-latest", "google/gemini-3.8-flash"], ["openrouter/~anthropic/claude-opus-latest", "anthropic/claude-opus-4-5-20251101"],
	];
	for (const [entry, name] of [[opus, "claude-opus-5-5"], ["openrouter/anthropic/claude-opus-5.5-fast", "claude-opus-5-5"], ["x/y/claude-opus-5-5-batch", "claude-opus-5-5"], ["openrouter/openai/gpt-5.2-latest", "gpt-5-2"], ["openai/gpt-4o-2024-08-06", "gpt-4o"], ["fireworks/glm-5p3", "glm-5-3"], ["ollama/llama-70b-q4", "llama-70b-q4"], ["openrouter/openai/gpt-5.2-chat-latest", "gpt-5-2"], ["p/claude-opus-5.5-thinking", "claude-opus-5-5"], ["openai/chat-latest", "chat"], ["p/rethinking", "rethinking"], ["p/fast", "fast"], ["p/breakfast", "breakfast"]]) assert.equal(councilModelOf(entry), name, entry);
	for (const [a, b] of same) assert.throws(() => pair(a, b), /member 2 is on an earlier member's model/, `${a} + ${b}`);
	const apart = [[opus, "anthropic/claude-sonnet-5-5"], [opus, "anthropic/claude-opus-4-5"], ["openai/gpt-5.2", "openai/gpt-5.2-pro"], ["ollama/llama3.1:8b", "ollama/llama3.1:70b"], ["openai/gpt-5.4", "openai/gpt-5.4-mini"], ["openrouter/sakana/fugu-ultra", "openrouter/sakana/fugu-ultra-v2"], ["anthropic/claude-sonnet-5-5", "openrouter/anthropic/claude-opus-latest"], ["google/gemini-3.8-flash-lite", "google/gemini-flash-latest"], ["openai/gpt-5.2", "openai/gpt-5-chat-latest"]];
	for (const [a, b] of apart) assert.equal(pair(a, b).members.length, 2, `${a} + ${b}`);
	assert.equal(councilModelOf("nonsense"), "");
});

test("a word a later release adds has that release's version, and a file that holds it is written at it and refused below it", () => {
	assert.deepEqual([COUNCIL_MODE_VERSIONS, COUNCIL_MANDATE_CLASS_VERSIONS, COUNCIL_MANDATE_GATE_VERSIONS], [{ off: 4, advise: 4, shadow: 4 }, { convention: 4, "how-to": 4, decided: 4, scope: 4, product: 4 }, { "budget-raise": 4 }]);
	for (const table of [COUNCIL_MODE_VERSIONS, COUNCIL_MANDATE_CLASS_VERSIONS, COUNCIL_MANDATE_GATE_VERSIONS]) assert.ok(Math.max(...Object.values(table)) <= PROJECTS_VERSION, "raise PROJECTS_VERSION with the word");
	const c = { mode: "shadow", mandate: { classes: ["scope"], gates: ["budget-raise"] } };
	assert.equal(councilVersionFor(c), 4);
	assert.equal(councilVersionFor(c, { modes: { shadow: 7 } }), 7);
	assert.equal(councilVersionFor(c, { classes: { scope: 8, product: 99 } }), 8);
	assert.equal(councilVersionFor(c, { gates: { "budget-raise": 9 } }), 9);
	for (const odd of [undefined, {}, { mode: "constructor", mandate: { classes: "scope" } }]) assert.equal(councilVersionFor(odd), 1);
	const rows = (council) => [{ id: "api", members: ["github:acme/api"], council }];
	assert.equal(projectsVersionFor(rows(storedCouncil(parse({ mode: "off" })))), 4);
	assert.equal(projectsVersionFor(rows(c), { table: {} }), 4, "the words are asked though the field's table says nothing");
	assert.equal(projectsVersionFor([{ id: "api", members: ["github:acme/api"] }]), 1);
});

test("a council keeps its own digest: who answers and by what, never its caps or its mode", () => {
	const base = { mode: "shadow", members: MEMBERS, notes: "a", mandate: { classes: ["scope", "product"] } };
	const setup = (over) => councilSetupDigest(parse({ ...base, ...over }));
	for (const same of [{}, { mode: "advise" }, { maxCostUsd: "0.20" }, { dayUsd: "9" }, { maxMinutes: 2 }, { mandate: { classes: ["product", "scope"] } }]) assert.equal(setup(same), setup(), JSON.stringify(same));
	const others = [{ notes: "b" }, { notes: undefined }, { rounds: 1 }, { mandate: { classes: ["scope"] } }, { mandate: { classes: ["scope", "product"], gates: ["budget-raise"] } }, { decisionModel: "openrouter/typesafe/jev-1.13" }, { members: [{ ...MEMBERS[0], looksFor: "anything" }, MEMBERS[1]] }, { members: [MEMBERS[0], { role: "cost", model: "openai/gpt-5.4" }] }, { members: [{ ...MEMBERS[0], role: "worry" }, MEMBERS[1]] }];
	assert.equal(new Set([setup(), ...others.map(setup)]).size, others.length + 1);
	assert.match(setup(), /^[a-f0-9]{64}$/);
	assert.match(councilSettingsDigest(parse(base)), /^[a-f0-9]{64}$/, "whole: it is a boundary, not a label");
});

test("the caps and rounds are held to their ranges, and a council cap above its day is refused", () => {
	refused({ mode: "shadow", members: MEMBERS, maxCostUsd: "5.00" }, /maxCostUsd is above dayUsd/);
	assert.equal(parse({ mode: "shadow", members: MEMBERS, maxCostUsd: 0.5, dayUsd: "0.5" }).maxCostUsd, "0.50");
	for (const key of ["maxCostUsd", "dayUsd"]) for (const value of ["0", "-1", "1e3", "x", true]) refused({ mode: "shadow", members: MEMBERS, [key]: value }, new RegExp(`${key} must be a dollar amount`));
	for (const rounds of [0, 3, 1.5, "2", null]) refused({ mode: "shadow", members: MEMBERS, rounds }, /rounds must be a whole number from 1 to 2/);
	for (const maxMinutes of [0, 31, 2.5]) refused({ mode: "shadow", members: MEMBERS, maxMinutes }, /maxMinutes must be a whole number from 1 to 30/);
});

test("the notes are the person's own words: bounded, new lines allowed, and never echoed in a refusal", () => {
	assert.equal(parse({ mode: "shadow", members: MEMBERS, notes: "Keep it documented.\nAsk me about money." }).notes, "Keep it documented.\nAsk me about money.");
	for (const notes of ["", "  ", "n".repeat(COUNCIL_NOTES_MAX + 1), "private-note\u0007", "\ud800", 4]) {
		assert.throws(() => parse({ mode: "shadow", members: MEMBERS, notes }), (e) => /notes, when given/.test(e.message) && !e.message.includes("private-note"));
	}
	refused({ mode: "shadow", members: MEMBERS, decisionModel: "jev" }, /decisionModel must be provider\/model/);
	refused({ mode: "shadow", members: MEMBERS, quorum: 2 }, /unknown key "quorum"/);
	for (const council of [null, [], "shadow"]) refused(council, /must be an object/);
});

test("a council needs the file's version 4, a near miss of its key is refused, and what is stored reads back the same", () => {
	const council = { mode: "advise", members: MEMBERS, rounds: 1, notes: "Keep it documented.", decisionModel: "openrouter/typesafe/jev-1.13", mandate: { classes: ["decided"], gates: ["budget-raise"] } };
	assert.throws(() => parseProjects(file({ council }, 3), "/p.json"), /council needs "version": 4 in this file/);
	for (const key of ["councils", "Council", "coun-cil"]) assert.throws(() => parseProjects(file({ [key]: council }), "/p.json"), /did you mean "council"/);
	const [project] = parseProjects(file({ council }), "/p.json");
	const again = parseProjects(file({ council: storedCouncil(project.council) }), "/p.json")[0];
	assert.deepEqual(again.council, project.council);
	assert.deepEqual(storedCouncil(parse({ mode: "off" })).members, undefined);
	assert.equal(storedCouncil(undefined), undefined);
});

test("any change of the settings moves their digest, the notes too, and a host with another council has another fingerprint", () => {
	const base = { mode: "shadow", members: MEMBERS, notes: "a" };
	const digest = councilSettingsDigest(parse(base));
	assert.equal(councilSettingsDigest(parse({ ...base, rounds: 2 })), digest, "a default written out is the same council");
	for (const change of [{ mode: "advise" }, { notes: "b" }, { rounds: 1 }, { maxCostUsd: "0.20" }, { dayUsd: "2" }, { maxMinutes: 4 }, { mandate: { classes: ["scope"] } }, { decisionModel: "openrouter/typesafe/jev-1.13" }, { members: [MEMBERS[1], MEMBERS[0]] }]) assert.notEqual(councilSettingsDigest(parse({ ...base, ...change })), digest, JSON.stringify(change));
	const input = (project) => projectsFingerprintInput(parseProjects(file(project), "/p.json"))[0];
	assert.deepEqual(Object.keys(input({})), ["id", "members"], "a project without a council keeps the fingerprint it had");
	assert.deepEqual(Object.keys(input({ council: { mode: "off" } })), ["id", "members"]);
	assert.deepEqual(input({ council: base }).council, digest, "a digest, never the notes");
});
