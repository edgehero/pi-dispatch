// Issue #1242: what a council's settings say its votes may need, worked out by the worker (council-cost.mjs), against the bound
// this runner refuses a vote by, over pi's own catalog. The worker does not ship the runner, so nothing else holds the two together.
import assert from "node:assert/strict";
import { test } from "node:test";
import { clampThinkingLevel } from "@earendil-works/pi-ai/models";
import { getAllBuiltinModels, getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { COUNCIL_CLASS_MAX_BYTES, COUNCIL_CONTEXT_MAX_BYTES } from "../../../worker/src/council-context.mjs";
import { COUNCIL_SET_VOTE_TOKENS, COUNCIL_VOTE_TOKENS, councilClassMicros, councilCostOf, councilVoteMicros } from "../../../worker/src/council-cost.mjs";
import { ANSWER_CATEGORY_QUESTION } from "../src/answerer.mjs";
import { COUNCIL_DEEP_THINKING_MAX_TOKENS, COUNCIL_REASON_MAX, COUNCIL_THINKING_MAX_TOKENS, COUNCIL_SET_REASON_MAX, COUNCIL_SET_TOKENS, COUNCIL_VOTE_MAX_TOKENS, councilRules } from "../src/council.mjs";
import { councilCostBound } from "../src/usage-meter.mjs";

const CHAT = getBuiltinProviders().flatMap((provider) => getBuiltinModels(provider)).filter((m) => m.type === undefined || m.type === "chat");
const prose = (n) => "Keep the API stable. ".repeat(Math.ceil(n / 21)).slice(0, n);
/** A request that fills the room its members have, as the worker writes it, in words. */
const DATA = (() => {
	const data = { request: { kind: "question", question: prose(400), choices: ["a", "b"].map((key) => ({ key, label: prose(40), effect: prose(140) })), details: [{ title: prose(60), body: prose(8000) }] }, item: { title: prose(80), body: prose(3500), comments: [{ author: "lee", body: prose(1000) }] }, project: { id: "api", files: [{ name: "AGENTS.md", text: "" }], answers: [] }, person: { notes: prose(1900) }, earlier: [prose(3000)] };
	const room = COUNCIL_CONTEXT_MAX_BYTES - Buffer.byteLength(JSON.stringify(data));
	data.project.files[0].text = prose(room);
	return JSON.stringify(data);
})();
const VOTE = { choice: "per-account", sure: "unsure", enough: false, flagged: false, reason: prose(COUNCIL_REASON_MAX) };
const options = (model) => {
	const level = clampThinkingLevel(model, "off");
	return { maxTokens: level === "off" ? COUNCIL_VOTE_MAX_TOKENS : ["minimal", "low"].includes(level) ? COUNCIL_THINKING_MAX_TOKENS : COUNCIL_DEEP_THINKING_MAX_TOKENS, ...(level === "off" ? {} : { reasoning: level }), apiKey: "sk-test" };
};
const vote = (model, members, round) => {
	const messages = [{ role: "user", content: DATA, timestamp: 0 }];
	if (round === 2) messages.push({ role: "assistant", content: [{ type: "text", text: JSON.stringify(VOTE) }], api: model.api, provider: model.provider, model: model.id, stopReason: "stop", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } }, timestamp: 0 }, { role: "user", content: `The other members' first votes, as data: ${JSON.stringify(Array(members - 1).fill({ role: "maintainer", ...VOTE }))}`, timestamp: 0 });
	return councilCostBound("streamSimple", model, { systemPrompt: councilRules({ role: "maintainer", looksFor: prose(200), members }), messages }, options(model), {});
};

test("what a vote is counted at by the worker holds what this runner bounds it at, for every chat model of pi's catalog, and little more", () => {
	assert.deepEqual(COUNCIL_VOTE_TOKENS, { off: COUNCIL_VOTE_MAX_TOKENS, low: COUNCIL_THINKING_MAX_TOKENS, deep: COUNCIL_DEEP_THINKING_MAX_TOKENS });
	assert.ok(DATA.length > COUNCIL_CONTEXT_MAX_BYTES - 64 && CHAT.length > 1000);
	let known = 0;
	for (const model of CHAT) for (const members of [2, 5]) {
		const said = councilVoteMicros(model, { members });
		const bounds = [vote(model, members, 1), vote(model, members, 2)];
		const what = `${model.provider}/${model.id} (${members}): ${JSON.stringify(said)} against ${JSON.stringify(bounds)}`;
		if (said === null) { assert.ok(bounds.every((bound) => !Number.isFinite(bound)), what); continue; }
		known++;
		for (const i of [0, 1]) {
			assert.ok(said[i] >= bounds[i], what);
			// A little over, and no more, or it says too little; but a model that is dearer past a length may be past it here alone.
			if (!(model.cost.tiers?.length > 0)) assert.ok(said[i] <= bounds[i] * 1.15 + 1, what);
		}
	}
	assert.ok(known > 2000, String(known));
});

test("a set of five questions is counted the same way: one call a member with an answer on each of them", () => {
	assert.equal(COUNCIL_SET_VOTE_TOKENS, COUNCIL_SET_TOKENS);
	const said = { flagged: false, questions: Array.from({ length: 5 }, (_, i) => ({ key: `question-number-${i + 1}-long-k`, choice: "per-account-and-per-key-x", sure: "unsure", enough: false, reason: prose(COUNCIL_SET_REASON_MAX) })) };
	const bound = (model, members, round) => {
		const messages = [{ role: "user", content: DATA, timestamp: 0 }];
		if (round === 2) messages.push({ role: "assistant", content: [{ type: "text", text: JSON.stringify(said) }], api: model.api, provider: model.provider, model: model.id, stopReason: "stop", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } }, timestamp: 0 }, { role: "user", content: `The other members' first votes, as data: ${JSON.stringify(Array(members - 1).fill({ role: "maintainer", questions: said.questions }))}`, timestamp: 0 });
		const own = options(model);
		return councilCostBound("streamSimple", model, { systemPrompt: councilRules({ role: "maintainer", looksFor: prose(200), members, set: true }), messages }, { ...own, maxTokens: own.maxTokens + 4 * COUNCIL_SET_TOKENS }, {});
	};
	let known = 0;
	for (const model of CHAT) for (const members of [2, 5]) {
		const counted = councilVoteMicros(model, { members, questions: 5 });
		const bounds = [bound(model, members, 1), bound(model, members, 2)];
		if (counted === null) { assert.ok(bounds.every((b) => !Number.isFinite(b)), model.id); continue; }
		known++;
		for (const i of [0, 1]) {
			assert.ok(counted[i] >= bounds[i], `${model.provider}/${model.id} (${members}, ${i}): ${counted[i]} against ${bounds[i]}`);
			if (!(model.cost.tiers?.length > 0)) assert.ok(counted[i] <= bounds[i] * 1.15 + 1, `${model.provider}/${model.id} (${members}, ${i}): ${counted[i]} against ${bounds[i]}`);
		}
	}
	assert.ok(known > 2000, String(known));
	const c = { members: ["anthropic/claude-haiku-5-5", "google/gemini-3.8-flash"].map((model, i) => ({ role: `m${i}`, model })), rounds: 2, maxCostUsd: "5", decisionModel: null };
	const models = { modelOf: ({ provider, id }) => CHAT.find((m) => m.provider === provider && m.id === id) ?? null, classifierOf: () => null };
	assert.ok(councilCostOf(c, { ...models, questions: 5 }).startMicros > councilCostOf(c, models).startMicros);
});

test("and so for the three readings of a class, for every decision model of it", () => {
	const classifiers = getBuiltinProviders().flatMap((provider) => getAllBuiltinModels(provider)).filter((m) => m.type === "classifier");
	const ask = (n) => ({ state: { question: prose(n) }, questions: { category: ANSWER_CATEGORY_QUESTION } });
	let known = 0;
	for (const model of classifiers) {
		const said = councilClassMicros(model);
		const bound = [1500, COUNCIL_CLASS_MAX_BYTES - 2048, COUNCIL_CLASS_MAX_BYTES - 2048].reduce((sum, n) => sum + councilCostBound("classify", model, ask(n), {}, {}), 0);
		if (said === null) { assert.ok(!Number.isFinite(bound), `${model.provider}/${model.id}`); continue; }
		known++;
		assert.ok(said >= bound && said <= bound * 1.2 + 3, `${model.provider}/${model.id}: ${said} against ${bound}`);
	}
	assert.ok(known > 0, String(classifiers.length));
});

test("a cap against its models: it holds every vote, it can end halfway, it never starts, or a price is missing", () => {
	const find = (provider, id) => CHAT.find((m) => m.provider === provider && m.id === id) ?? null;
	const of = (models, over = {}) => councilCostOf({ members: models.map((model, i) => ({ role: `m${i}`, model })), rounds: 2, maxCostUsd: "0.30", decisionModel: null, ...over }, { modelOf: ({ provider, id }) => find(provider, id), classifierOf: () => null });
	const dear = ["anthropic/claude-opus-5-5", "openai/gpt-5.2", "anthropic/claude-haiku-5-5"];
	const cheap = ["anthropic/claude-haiku-5-5", "google/gemini-3.8-flash"];
	// Counted before anything is sent: every member's look at its longest and the dearest last vote (issue #1241), where advice alone asks no look.
	const first = of(dear, { maxCostUsd: "0.80" });
	assert.equal(first.holds, "part", JSON.stringify(first));
	assert.deepEqual([of(dear).holds, of(dear, { mode: "advise" }).holds], ["none", "part"]);
	const votes = dear.map((ref) => councilVoteMicros(find(...ref.split("/")), { members: 3 }));
	assert.equal(first.startMicros, votes.reduce((sum, [look]) => sum + look, 0) + Math.max(...votes.map(([, last]) => last)));
	assert.equal(of(dear, { maxCostUsd: ((first.startMicros - 1) / 1e6).toFixed(6) }).holds, "none");
	assert.equal(first.calls, 6);
	assert.equal(of(cheap).holds, "all");
	assert.equal(of(dear, { maxCostUsd: "0.10" }).holds, "none");
	assert.equal(of(dear, { maxCostUsd: (first.allMicros / 1e6).toFixed(6) }).holds, "all", "the sum it names is enough");
	assert.ok(of(dear, { rounds: 1 }).allMicros < first.allMicros && of(dear, { rounds: 1 }).calls === 3);
	assert.deepEqual(of(["ollama/llama3.1:8b", "openai/gpt-5.2"]).unknown, ["ollama/llama3.1:8b"]);
	assert.deepEqual([of(dear, { decisionModel: "openrouter/typesafe/jev-9" }).holds, of(dear, { decisionModel: "openrouter/typesafe/jev-9" }).unknown], ["unknown", ["openrouter/typesafe/jev-9"]]);
});
