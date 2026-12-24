// Issues #1241 and #1566 (INT-COUNCIL-JOB): a council of a set of questions. One call a member a round, with an answer on every question it is asked about.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ANSWER_CLASSIFICATIONS } from "../../../worker/src/answerer.mjs";
import { readCouncilOutput } from "../../../worker/src/council-output.mjs";
import { COUNCIL_SET_REASON_MAX, COUNCIL_SET_TOKENS, COUNCIL_VOTE_MAX_TOKENS, councilLookRules, councilRules, executeCouncil, readSetLook, readSetVote, validateCouncilInput } from "../src/council.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const ASKED = [{ key: "limit", choices: ["per-key", "per-account"] }, { key: "start", choices: ["now", "gradual", "later"] }];
const rows = (extra = []) => [...ASKED.map((q) => ({ key: q.key, name: q.key, question: `How about ${q.key}?`, choices: q.choices.map((key) => ({ key, label: `Take ${key}` })), vote: true })), ...extra];
const WORDS = { key: "who", name: "Who", question: "Who hears of it first?", choices: [], vote: false };
const input = (over = {}) => ({ version: 2, members: [{ role: "risk", looksFor: null, model: { provider: "p", id: "a" } }, { role: "cost", looksFor: null, model: { provider: "p", id: "b" } }], rounds: 2, limitMs: 300_000, decisionModel: null, questions: ASKED.map((q) => ({ ...q, asks: null })), look: false, data: { request: { questions: rows([WORDS]) }, item: null, project: { id: "api", files: [], answers: [] }, person: { notes: "x" }, earlier: [] }, earlier: [], ...over });
const vote = (picks = ["per-key", "gradual"], over = {}, row = {}) => JSON.stringify({ flagged: false, questions: ASKED.map((q, i) => ({ key: q.key, choice: picks[i], sure: "likely", enough: true, reason: `Why ${q.key}.`, ...row })), ...over });
const look = (row = {}) => JSON.stringify({ questions: ASKED.map((q) => ({ key: q.key, act: "code", besides: [], language: "en", refers: [], ...row })) });
const model = (id) => ({ provider: "p", id, type: "chat", api: "openai-completions", baseUrl: "https://openrouter.ai/api/v1", cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, maxTokens: 4000, compat: { maxTokensField: "max_tokens" } });
const classOf = (category) => ({ stopReason: "stop", answers: { category: { type: "choice", choice: category, confidence: 1, probabilities: { ...Object.fromEntries(ANSWER_CLASSIFICATIONS.map((name) => [name, 0])), [category]: 1 } } } });
function fake(replies, classify = []) {
	const calls = [];
	return {
		calls, getModel: (_provider, id) => (["a", "b"].includes(id) ? model(id) : undefined),
		getModelsOfType: () => [{ provider: "openrouter", id: "jev", type: "classifier", api: "typesafe-system-one", cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 64_000 }],
		classify: async (_m, request) => { calls.push({ classify: request.state.question }); return classify[calls.filter((c) => c.classify !== undefined).length - 1]; },
		completeSimple: async (m, context, options) => { calls.push({ id: m.id, system: context.systemPrompt, messages: structuredClone(context.messages), options }); return { role: "assistant", stopReason: "stop", content: [{ type: "text", text: replies[calls.filter((c) => c.id).length - 1] }], usage: { cost: { total: 0.01 } } }; },
	};
}
async function run(runtime, over = {}, more = {}) {
	const outbox = tempDir("pd-council-set-");
	let digest = null;
	const got = await executeCouncil({ input: input(over), runtime, capMicros: 300_000, outbox, env: {}, note: (d) => { digest = d; }, ...more });
	let result = null;
	try { result = JSON.parse(readFileSync(join(outbox, "council.json"), "utf8")); } catch {}
	return { got, outbox, digest, result };
}

test("a set's input names each question the members are asked about with its own choices, and nothing else is one", () => {
	assert.deepEqual(validateCouncilInput(input()), input());
	const q = input().questions;
	const data = (questions) => ({ ...input().data, request: { questions } });
	for (const [name, over] of Object.entries({
		"a version it is not": { version: 1 }, "choices of its own": { choices: ["a", "b"] }, "no question": { questions: [] }, "six": { questions: Array(6).fill(q[0]) }, "one choice": { questions: [{ ...q[0], choices: ["per-key"] }, q[1]] }, "a person's": { questions: [{ ...q[0], choices: ["per-key", "person"] }, q[1]] },
		"another order": { questions: [q[1], q[0]] }, "one that is not asked": { questions: [...q, { key: "who", choices: ["a", "b"], asks: null }] }, "one left out": { questions: [q[0]] }, "another choice in the data": { data: data([{ ...rows()[0], choices: [{ key: "x" }, { key: "y" }] }, rows()[1]]) }, "a key twice": { data: data([rows()[0], rows()[0]]) },
		"texts with no model": { questions: [{ ...q[0], asks: ["a", "b", "c"] }, q[1]] }, "two texts": { decisionModel: { provider: "openrouter", id: "jev" }, questions: [{ ...q[0], asks: ["a", "b"] }, q[1]] }, "a word more": { questions: [{ ...q[0], vote: true }, q[1]] },
	})) assert.throws(() => validateCouncilInput(input(over)), (e) => e.piDispatchReason === "council-refused", name);
});

test("an answer on a set is one row for each question asked, in order, or it is no answer to any of them", () => {
	const good = JSON.parse(vote());
	assert.deepEqual(readSetVote(vote(), ASKED), good);
	assert.deepEqual(readSetVote(vote(["person", "gradual"]), ASKED).questions[0].choice, "person");
	const [one, two] = good.questions;
	for (const [name, text] of Object.entries({
		"one missing": { flagged: false, questions: [one] }, "one twice": { flagged: false, questions: [one, one] }, "the other way round": { flagged: false, questions: [two, one] }, "one more": { flagged: false, questions: [one, two, { ...one, key: "who" }] }, "the other's choice": { flagged: false, questions: [{ ...one, choice: "gradual" }, two] },
		"a flag of its own": { flagged: false, questions: [{ ...one, flagged: true }, two] }, "no flag": { questions: [one, two] }, "a word more": { ...good, note: "x" },
	})) assert.equal(readSetVote(JSON.stringify(text), ASKED), null, name);
	// A key said twice keeps the last without a word, in a row as in the whole.
	assert.equal(readSetVote(vote().replace('"choice":"per-key"', '"choice":"per-account","choice":"per-key"'), ASKED), null);
	assert.equal(readSetVote(vote().replace('"flagged":false', '"flagged":true,"flagged":false'), ASKED), null);
	assert.equal(readSetVote(vote(undefined, {}, { reason: "y".repeat(900) }), ASKED).questions[1].reason.length, COUNCIL_SET_REASON_MAX);
});

test("a look names each question's own act, and what it leans on is held to that question's own words", () => {
	const data = { ...input().data, item: { title: "Limits", body: "The rate limits are 100 a minute for each key.", comments: [] } };
	data.request.questions = [{ ...rows()[0], question: "Do the rate limits hold per key?" }, rows()[1]];
	const refers = [{ what: "the rate limits", quote: "The rate limits are 100 a minute for each key." }];
	const got = readSetLook(look({ refers }), data, ASKED);
	assert.deepEqual(got.map((row) => [row.key, row.act, row.refers, row.found]), [["limit", "code", 1, 1], ["start", "code", 1, 0]], "the second question never says those words");
	for (const text of [look().replace("limit", "other"), JSON.stringify({ questions: [] }), look({ act: "nothing" }), look({ why: "x" }), "no"]) assert.equal(readSetLook(text, data, ASKED), null, text);
});

test("one call a member a round answers every question, the second round shows each member the others', and the worker reads it back question by question", async () => {
	const replies = [look(), look({ act: "docs" }), vote(), vote(["per-account", "gradual"]), vote(), vote()];
	const runtime = fake(replies);
	const { got, outbox, digest, result } = await run(runtime, { look: true });
	assert.deepEqual([got.stop, runtime.calls.length, result.version, result.votes.length, result.classed], [null, 6, 2, 4, [null, null]]);
	assert.deepEqual(result.votes[1], { member: 1, round: 1, ...JSON.parse(vote(["per-account", "gradual"])), costMicros: 10_000, ms: result.votes[1].ms });
	assert.equal(runtime.calls[0].system, councilLookRules({ set: true }));
	assert.equal(runtime.calls[2].system, councilRules({ role: "risk", looksFor: null, members: 2, set: true }));
	// Room for an answer on each question, and the same room is what the bound is counted by.
	assert.ok(runtime.calls.every((call) => call.options.maxTokens === COUNCIL_VOTE_MAX_TOKENS + COUNCIL_SET_TOKENS));
	assert.ok(runtime.calls[4].messages.at(-1).content.includes(JSON.stringify([{ role: "cost", questions: JSON.parse(vote(["per-account", "gradual"])).questions }])));
	const row = (key, choices, v) => ({ key, choices, vote: v, never: null, asked: false, classed: null, looks: [], votes: [] });
	const record = { members: [{}, {}], rounds: 2, request: { choices: [] }, look: true, questions: [...ASKED.map((q) => row(q.key, q.choices, true)), row("who", [], false)] };
	const read = readCouncilOutput({ dir: outbox, digest, record });
	assert.deepEqual(read.questions.map((q) => [q.key, q.votes.map((v) => v.choice), q.looks.map((l) => l.act)]), [["limit", ["per-key", "per-account", "per-key", "per-key"], ["code", "docs"]], ["start", Array(4).fill("gradual"), ["code", "docs"]], ["who", [], []]]);
	assert.deepEqual([read.votes.map((v) => [v.member, v.round, v.costMicros]), read.reasons.length, read.reasons[1]], [[[0, 1, 10_000], [1, 1, 10_000], [0, 2, 10_000], [1, 2, 10_000]], 8, { member: 0, round: 1, question: "start", text: "Why start." }]);
	// Read by nothing else: another question, another order of them, or one request in its place.
	assert.equal(readCouncilOutput({ dir: outbox, digest, record: { ...record, questions: [record.questions[1], record.questions[0]] } }), null);
	assert.equal(readCouncilOutput({ dir: outbox, digest, record: { ...record, questions: undefined, request: { choices: ["per-key", "gradual"] } } }), null);
});

test("a flag is on the whole set and stops it there", async () => {
	const runtime = fake([vote(undefined, { flagged: true })]);
	const { got, result } = await run(runtime);
	assert.deepEqual([got.stop, runtime.calls.length, result.votes.length, result.votes[0].flagged], ["flagged", 1, 1, true]);
});

test("each question is classed by its own three texts, and one whose class does not come leaves the others theirs", async () => {
	const decisionModel = { provider: "openrouter", id: "jev" };
	const asks = (name) => [`${name} alone`, `${name} whole`, `${name} with its issue`];
	const questions = [{ ...ASKED[0], asks: asks("limit") }, { ...ASKED[1], asks: asks("start") }];
	const all = fake([vote(), vote(), vote(), vote()], Array(6).fill(classOf("convention")));
	const { result } = await run(all, { decisionModel, questions });
	assert.deepEqual([all.calls.slice(0, 6).map((c) => c.classify), result.classed.map((c) => c.issue.category)], [[...asks("limit"), ...asks("start")], ["convention", "convention"]]);
	const lost = fake([vote(), vote(), vote(), vote()], [classOf("convention"), null, classOf("scope"), classOf("scope"), classOf("scope")]);
	assert.deepEqual((await run(lost, { decisionModel, questions })).result.classed.map((c) => c?.question.category ?? null), [null, "scope"]);
	// One that has no class is asked no reading, and the votes on it still come.
	const half = fake([vote(), vote(), vote(), vote()], Array(3).fill(classOf("scope")));
	const got = await run(half, { decisionModel, questions: [{ ...ASKED[0], asks: null }, questions[1]] });
	assert.deepEqual([half.calls.filter((c) => c.classify !== undefined).length, got.result.classed.map((c) => c?.issue.category ?? null), got.result.votes.length], [3, [null, "scope"], 4]);
});

test("the cap is held against an answer on every question: a set needs more of it than one request does", async () => {
	const single = { version: 1, choices: ASKED[0].choices, asks: null, questions: undefined, data: { ...input().data, request: { question: "How about limit?", choices: rows()[0].choices } } };
	const lowest = async (over, answer) => {
		for (let capMicros = 5_000; capMicros <= 60_000; capMicros += 1_000) {
			const runtime = fake(Array(4).fill(answer));
			const wanted = JSON.parse(JSON.stringify(input(over)));
			const { got } = await run(runtime, {}, { input: wanted, capMicros });
			if (got.refused === undefined) return capMicros;
			assert.deepEqual([got, runtime.calls.length], [{ refused: "council-over-cap" }, 0]);
		}
		return assert.fail("no cap holds it");
	};
	const one = await lowest(single, JSON.stringify({ choice: "per-key", sure: "likely", enough: true, flagged: false, reason: "x" }));
	assert.ok(await lowest({}, vote()) > one);
});
