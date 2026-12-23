// Issues #1241 and #1566 (REQ-COUNCIL, INT-COUNCIL-RECORD): a council of a set of questions, from what is asked to what is counted and kept.
import assert from "node:assert/strict";
import { test } from "node:test";
import { requestsDecided } from "../src/council-bounds.mjs";
import { councilCounted } from "../src/council-end.mjs";
import { COUNCIL_PREFIX, councilRecordOf } from "../src/council-record.mjs";
import { COUNCIL_SET_VERSION, councilParts } from "../src/council-set.mjs";
import { readSetAnswer, setAnswerOf, setAnswerSaid } from "../src/question-set.mjs";
import { questionSetText } from "../src/request-contract.mjs";
import { convention, councilWorld, hex, NOW, question, SET, setOutputOf, settingsOf } from "./helpers/council-world.mjs";

const WORDS = { key: "who", name: "Who", question: "Who hears of it first?" };
const set = (questions = SET, over = {}) => question({ options: "free-text", choices: undefined, text: questionSetText(questions), request: { questions, askedRunId: "gh-2f6a" }, continueJob: { kind: "github" }, ...over });
const four = (picks) => Array(4).fill(picks);
async function decided(votes, { questions = SET, settings = settingsOf({ mode: "shadow" }), ...over } = {}) {
	const w = await councilWorld({ settings });
	w.requests.question.set(hex("q"), set(questions));
	const { council } = await w.ask();
	w.council = council;
	await w.run((input) => { w.input = input; return setOutputOf(votes, questions, over); });
	return { w, record: await w.store.read(council) };
}

test("each question has its own votes, class, floor and count, and the set would be settled only where every one of them would", async () => {
	const { record } = await decided(four(["per-key", "gradual"]));
	assert.deepEqual([record.v, record.request.choices, record.outcomes, record.lean, record.would], [2, [], ["would-settle"], null, null]);
	assert.deepEqual(record.questions.map((q) => [q.key, q.would, q.outcomes, q.votes.length, q.votes[0].choice, q.classed?.question.category]), [["limit", "per-key", ["would-settle"], 4, "per-key", "convention"], ["start", "gradual", ["would-settle"], 4, "gradual", "convention"]]);
	assert.deepEqual([record.votes.length, record.votes[0].costMicros], [4, 9000], "one call a member a round, paid once");
	// One question short of one thing is the whole set's: what the others would be still stands beside them.
	for (const [name, over, ...outcomes] of [
		["a split on one", { row: (i, at) => (at === 1 && i % 2 === 1 ? { choice: "now" } : {}) }, "split"],
		["a doubt on one", { row: (i, at) => (at === 1 && i === 3 ? { sure: "unsure" } : {}) }, "unsure"],
		["a member short of context on one", { row: (i, at) => (at === 1 && i === 3 ? { enough: false } : {}) }, "thin-context"],
		["a floor act in one", { look: (at) => (at === 1 ? { act: "secret" } : {}) }, "floor"],
		["a class of a person's in one", { classed: (at) => convention(at === 1 ? "security" : "convention") }, "outside-mandate", "floor"],
	]) {
		const { record: got } = await decided(four(["per-key", "gradual"]), over);
		assert.deepEqual([got.outcomes, got.questions[0].outcomes, got.questions[0].would, got.questions[1].would], [outcomes, ["would-settle"], "per-key", null], name);
	}
	// A flag is on what the member read as one text.
	const { record: flagged } = await decided(four(["per-key", "gradual"]).slice(0, 1), { stop: "flagged", call: () => ({ flagged: true }) });
	assert.ok(flagged.outcomes.includes("flagged") && flagged.questions.every((q) => q.outcomes.includes("flagged") && q.would === null));
});

test("a question nobody votes on makes the set a person's, says which and why, and the votes on the others stay as advice", async () => {
	const questions = [SET[0], WORDS, { ...SET[1], changed: "The limit moved." }];
	const { record, w } = await decided(four(["per-key", null, null]), { questions, settings: settingsOf({ mode: "decide" }) });
	assert.deepEqual([record.mode, record.settles, record.outcomes.includes("would-settle"), record.questions.map((q) => [q.vote, q.never, q.would, q.votes.length])], ["shadow", false, false, [[true, null, "per-key", 4], [false, null, null, 0], [false, "settled-answer", null, 0]]]);
	assert.deepEqual(record.questions[1].conditions.find((c) => c.name === "floor"), { name: "floor", ok: false, why: "no-choices" });
	assert.deepEqual([record.questions[1].outcomes, record.outcomes], [["floor"], ["floor"]], "nobody was asked about it, so no vote of it is missing: the council did not fail");
	assert.equal(record.conditions.find((c) => c.name === "floor").ok, false);
	// The runner is told which it may ask about, and every question stands in the data the members read.
	const { input } = w;
	assert.deepEqual([input.version, input.questions.map((q) => q.key), input.data.request.questions.map((q) => [q.key, q.vote])], [2, ["limit"], [["limit", true], ["who", false], ["start", false]]]);
});

test("a set of which nobody votes on any question asks no member and costs nothing", async () => {
	const w = await councilWorld({ settings: settingsOf({ mode: "shadow" }) });
	w.requests.question.set(hex("q"), set(SET.map((q) => ({ ...q, changed: "It moved." }))));
	const { council } = await w.ask();
	const record = await w.store.read(council);
	assert.deepEqual([w.jobs.size, record.state, record.outcomes.includes("floor"), record.costMicros], [0, "finished", true, null]);
});

test("a person who chose what the council would have on every question agrees, and one other choice or their own words is one miss", async () => {
	const answers = async (rows, more = {}) => {
		const { w } = await decided(four(["per-key", "gradual"]));
		const said = setAnswerOf(SET, rows);
		w.requests.question.set(hex("q"), set(SET, { state: "answered", answer: { decisionId: "d", actor: { kind: "operator", id: hex("ops") }, text: said.text, at: NOW + 60_000, ...more } }));
		await w.runtime.decided({ kind: "question", id: hex("q") });
		const record = await w.store.read(w.council);
		return { record, earlier: (await w.store.decisions("api")).filter((d) => !d.ask.startsWith("Earlier ask")) };
	};
	const same = await answers([{ key: "limit", choice: "per-key" }, { key: "start", choice: "gradual" }]);
	assert.deepEqual([same.record.person.agreed, same.record.questions.map((q) => q.chose)], [true, [{ choice: "per-key", agreed: true }, { choice: "gradual", agreed: true }]]);
	// Each of them is an earlier decision by itself, in the words it asked.
	assert.deepEqual(same.earlier.map((d) => [d.ask, d.choice, d.label]).sort(), [[SET[1].question, "gradual", "Bit by bit"], [SET[0].question, "per-key", "Per API key"]].sort());
	assert.deepEqual([same.earlier.map((d) => d.set), requestsDecided(same.earlier)], [[same.record.id, same.record.id], 1], "and the two are one request for the five a council needs");
	const other = await answers([{ key: "limit", choice: "per-key" }, { key: "start", choice: "now" }]);
	assert.deepEqual([other.record.person.agreed, other.record.questions.map((q) => q.chose.agreed)], [false, [true, false]]);
	const words = await answers([{ key: "limit", choice: "per-key" }, { key: "start", words: "On Monday" }]);
	assert.deepEqual([words.record.person.agreed, words.record.questions[1].chose, words.earlier.find((d) => d.ask === SET[1].question).said], [false, { choice: null, agreed: false }, "On Monday"]);
	// A comment nobody can hold to the questions is a person's own answer: a doubt is on their side.
	const loose = await answers([], { text: "Just do what you think is best" });
	assert.deepEqual([loose.record.person.agreed, loose.earlier.length, loose.earlier[0].said], [false, 1, "Just do what you think is best"]);
	// Something asked back decides nothing yet, so it is no miss.
	const asks = await answers([{ key: "limit", choice: "per-key" }, { key: "start", ask: "What does it cost?" }]);
	assert.deepEqual([asks.record.person.agreed, asks.record.person.asks, asks.earlier.map((d) => d.ask)], [null, true, [SET[0].question]]);
});

test("a set's record is one an earlier release says a later one wrote, and holds no word of a question", async () => {
	const { w, record } = await decided(four(["per-key", "gradual"]));
	const stored = JSON.parse(await w.redis.get(`${COUNCIL_PREFIX}r:${record.id}`) ?? "null");
	assert.equal(stored.v, COUNCIL_SET_VERSION);
	for (const q of SET) assert.ok(!JSON.stringify(stored).includes(q.question) && !JSON.stringify(stored).includes(q.choices[0].label));
	for (const broken of [{ questions: undefined }, { questions: [] }, { questions: [stored.questions[0], stored.questions[0]] }, { questions: [{ ...stored.questions[0], choices: ["a"] }] }, { v: 1 }]) assert.equal(councilRecordOf({ ...stored, ...broken }), null, JSON.stringify(broken).slice(0, 60));
	assert.deepEqual(councilCounted(await w.store.stored(record.id), { stop: null }).questions.map((q) => q.would), ["per-key", "gradual"], "counted again from what is kept, it says the same");
	assert.deepEqual(councilParts(record).map((part) => [part.request.choices, part.would]), [[["per-key", "per-account"], "per-key"], [["now", "gradual"], "gradual"]]);
	assert.equal(councilParts({}), null);
});

test("each question is classed and held to the language and the pointer rules by its own words, and all of them are data", async () => {
	const asked = async (second) => (await decided([["per-key", "gradual"]], { questions: [SET[0], { ...SET[1], ...second }], stop: "unanswered", classed: () => null })).w.input;
	const plain = await asked({});
	assert.deepEqual(plain.questions.map((q) => q.asks.length), [3, 3]);
	assert.ok(plain.questions[0].asks[0].includes(SET[0].question) && !plain.questions[0].asks.join().includes(SET[1].question), "one question's text is never the class of the one beside it");
	assert.deepEqual(plain.data.request.questions.map((q) => q.suggested ?? null), ["per-account", null], "the agent's own word is read as its word");
	for (const second of [{ question: "Doe je dat meteen of in kleine stappen, en wie hoort het dan het eerst?" }, { question: "Shall I do what the issue asks?" }, { text: "The rest is on https://example.com/plan." }, { choices: [{ key: "now", label: "At once", undo: "See the linked page https://example.com/undo." }, { key: "gradual", label: "Bit by bit" }] }]) {
		assert.deepEqual((await asked(second)).questions.map((q) => q.asks !== null), [true, false], JSON.stringify(second));
	}
});

test("the answer of a settled set is the text a person's would be under a line that says whose it is, and is read as nobody's", () => {
	const rows = [{ key: "limit", choice: "per-key" }, { key: "start", choice: "gradual" }];
	const { text } = setAnswerOf(SET, rows, { council: "api" });
	assert.equal(text.split("\n")[0], "The council of project api settled these 2 questions, and no person did:");
	assert.deepEqual(text.split("\n").slice(1), setAnswerOf(SET, rows).text.split("\n").slice(1));
	assert.deepEqual([setAnswerSaid(text), readSetAnswer(SET, text)], [null, null]);
	assert.notEqual(setAnswerSaid(setAnswerOf(SET, rows).text), null);
});
