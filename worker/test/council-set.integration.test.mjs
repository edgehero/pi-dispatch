/**
 * Issues #1241 and #1566: a council that settles a set of questions, on a real Valkey: every question of it in one step and one run, or none of them and the
 * whole of it to its person. What holds for one request is `council-decide.integration.test.mjs`'s; here is what a set adds.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { askOf } from "../src/council-settle.mjs";
import { questionSetText } from "../src/request-contract.mjs";
import { closeCouncils, connectCouncils, decideWorld } from "./helpers/council-decide-world.mjs";
import { hex, SET, setOutputOf } from "./helpers/council-world.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("council-set tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; a settle needs a real Valkey";
let redis;
test.before(async () => { if (!skip) redis = await connectCouncils(url); });
test.after(closeCouncils);
const four = (picks) => Array(4).fill(picks);
const setWorld = (questions = SET) => decideWorld("question", { questions });

test("a set every condition holds for on each question is settled whole, once: one text, one run, one comment, one settle against the caps and one row of the bar", { skip }, async () => {
	const w = await setWorld();
	const { collected } = await w.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
	const request = await w.request();
	const [runId] = [...w.runs.keys()];
	assert.deepEqual([collected.outcomes, collected.questions.map((q) => q.would), collected.settled], [["settled"], ["per-key", "gradual"], { at: w.clock.at, runId }]);
	assert.deepEqual([request.state, request.answer.choice, request.answer.actor, w.runs.size, w.adds], ["answered", undefined, { kind: "council", id: w.council }, 1, 1]);
	assert.equal(request.answer.text, "The council of project api settled these 2 questions, and no person did:\n\n1. Limit: Per API key (per-key)\n2. Start: Bit by bit (gradual)");
	assert.deepEqual(w.comments, [`The council of project api settled these questions: 1: per-key, \`Per API key\`; 2: gradual, \`Bit by bit\` (2 of 2). The run resumes as ${runId}. To take over, stop it in the console or with \`pi-dispatch cancel ${runId}\`.`]);
	assert.deepEqual(w.audit.map((row) => [row.phase, row.choice, row.choices, row.agreed, row.of]), ["settling", "settled"].map((phase) => [phase, undefined, [["limit", "per-key"], ["start", "gradual"]], 2, 2]));
	assert.deepEqual([(await redis.keys(`${w.prefix}settled:ask:*`)).length, await redis.zcard(`${w.prefix}settled:p:api`)], [2, 1], "each question is known again by itself, and it is one settle of the day's ten");
	assert.deepEqual([(await w.record()).person, (await w.store.decisions("api")).length], [null, 5]);
});

test("one question short of anything leaves the whole set open, with the votes on the others kept as advice", { skip }, async () => {
	for (const [name, over] of Object.entries({
		"a split": { row: (i, at) => (at === 1 && i % 2 === 1 ? { choice: "now" } : {}) }, "a doubt": { row: (i, at) => (at === 1 && i === 2 ? { sure: "unsure" } : {}) }, "a person's": { row: (i, at) => (at === 1 ? { choice: "person" } : {}) },
		"an act nobody opened": { look: (at) => (at === 1 ? { act: "money" } : {}) }, "a thing not found": { look: (at) => (at === 1 ? { refers: 2, found: 1 } : {}) },
	})) {
		const w = await setWorld();
		await w.decide({}, setOutputOf(four(["per-key", "gradual"]), SET, over));
		const record = await w.record();
		assert.deepEqual([await w.by(), w.runs.size, w.comments, record.settled, record.questions[0].would], [null, 0, [], null, "per-key"], name);
		assert.equal((await w.answers([{ key: "limit", choice: "per-key" }, { key: "start", choice: "now" }])).ok, true, name);
	}
	const words = [...SET, { key: "who", name: "Who", question: "Who hears of the change first?" }];
	const w = await setWorld(words);
	await w.decide({}, setOutputOf(four(["per-key", "gradual", null]), words));
	assert.deepEqual([await w.by(), (await w.record()).settles, w.runs.size], [null, false, 0], "one only words can answer is never settled, so neither is its set");
});

test("a set that turned into other questions while its members voted, or in the moment before the write, stays its person's", { skip }, async () => {
	for (const moment of ["beforeRead", "beforeWrite"]) for (const [name, questions] of Object.entries({ "another question": [SET[0], { ...SET[1], question: "Release the change today?" }], "one more": [...SET, { key: "who", name: "Who", question: "Who hears of the change first?" }], "another choice": [SET[0], { ...SET[1], choices: [SET[1].choices[0], { key: "later", label: "Later" }] }], "one that a person settled": [SET[0], { ...SET[1], changed: "The limit moved." }] })) {
		const w = await setWorld();
		const key = `${w.prefix}q:${w.id}`;
		w[moment] = async () => { const raw = JSON.parse(await redis.get(key)); await redis.set(key, JSON.stringify({ ...raw, text: questionSetText(questions), request: { ...raw.request, questions } })); };
		await w.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
		assert.deepEqual([await w.by(), w.runs.size, w.comments], [null, 0, []], `${name}, ${moment}`);
	}
});

test("a question settled before, alone or in another set, makes the whole of a later set its person's", { skip }, async () => {
	const w = await setWorld();
	const item = `github:${w.repo}#131`;
	assert.equal(await w.store.takeSettle({ id: hex("earlier"), project: "api", item, asks: [askOf({ kind: "question", item, flow: "triage", ask: SET[1].question })] }), "ok");
	assert.equal((await w.decide({}, setOutputOf(four(["per-key", "gradual"]), SET))).collected.why, "kept-before");
	assert.equal(await w.by(), null);
	assert.equal(await redis.zcard(`${w.prefix}settled:p:api`), 1, "and it takes nothing of the caps");
});

test("a person says no to a settled set with /decline alone: it answers none of its questions, counts once and stops the run", { skip }, async () => {
	const say = (w, body) => w.runtime.personSays({ job: { id: "gh-person", kind: "github", repo: w.repo, target: { type: "issue", number: 131 }, flow: "fix", trigger: { deliveryId: "person", sender: { id: 7 }, matched: { type: "comment", index: 1, phrase: "@pi" }, comment: { body } } } });
	const w = await setWorld();
	await w.decide({}, setOutputOf(four(["per-key", "gradual"]), SET));
	for (const other of ["@pi /choose gradual", "@pi /approve", "@pi /choose per-key"]) assert.equal(await say(w, other), null, other);
	const before = (await w.held()).proof.length;
	const got = await say(w, "@pi /decline");
	assert.match(got.text, /^The council of project api had settled this request: 1: per-key; 2: gradual\. Your no counts against it/);
	const record = await w.record();
	assert.deepEqual([record.person.ended !== null || record.person.agreed === false, w.stopped.length, (await w.store.decisions("api")).length], [true, 1, 5], "a no names no choice, so it is no earlier decision");
	const item = `github:${w.repo}#131`;
	assert.deepEqual(await w.settledAnswers.forReview(item), [], "nor is it an answer that stands for the task: the set is asked again");
	assert.ok((await w.held()).proof.length >= before);
});

test("the question's own store takes a council's answer to words alone where they answer a set, and never with a choice beside them", { skip }, async () => {
	const settle = (w, over) => w.questions.settle({ id: w.id, generation: 1, council: hex("council"), decisionId: "council-1", judge: () => ({ choice: null, text: "The council settled it.", continuation: "gh-council-1", beside: [], ...over }) });
	const w = await setWorld();
	assert.deepEqual(await settle(w, { choice: "per-key" }), { refused: "not-settled" });
	assert.equal(await w.by(), null);
	assert.equal((await settle(w, {})).ok, true);
	const alone = await decideWorld("question", { request: { options: "free-text", choices: undefined } });
	assert.deepEqual([await settle(alone, {}), await alone.by()], [{ refused: "not-settled" }, null], "one question in words has nothing a council could choose");
});
