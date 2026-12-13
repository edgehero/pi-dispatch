// Issue #1240 (INT-COUNCIL-RECORD): the council store's contract on an in-memory Valkey. The same contract runs on a real one in
// council-record.integration.test.mjs, so the stand-in cannot drift from it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { COUNCIL_CLASSABLE, COUNCIL_FILE_MISSING, councilId, councilRecordOf } from "../src/council-record.mjs";
import { councilStoreContract } from "./helpers/council-store-contract.mjs";
import { fakeCouncilRedis } from "./helpers/council-redis.mjs";

councilStoreContract(test, "in memory", async () => ({ redis: fakeCouncilRedis(), prefix: "council:", close: async () => {} }));

test("what a record says of its class and its files is every class or none, and closed words", () => {
	const id = councilId({ kind: "question", id: "a".repeat(64), generation: 1 });
	const base = { v: 1, id, project: "api", mode: "shadow", state: "finished", at: 5, request: { kind: "question", id: "a".repeat(64), generation: 1, choices: ["a", "b"] }, members: [{ role: "risk", model: "anthropic/claude-opus-5-5" }] };
	const one = (category, extra = {}) => ({ category, confidence: 1, probabilities: { [category]: 1, "Not A Word": 1, odd: "1" }, ...extra });
	const classed = (value) => councilRecordOf({ ...base, classed: value }).classed;
	assert.deepEqual(classed({ question: one("how-to"), request: one("scope", { note: "x" }), issue: one("product"), fourth: one("scope") }), { question: { category: "how-to", confidence: 1, probabilities: { "how-to": 1 } }, request: { category: "scope", confidence: 1, probabilities: { scope: 1 } }, issue: { category: "product", confidence: 1, probabilities: { product: 1 } } });
	for (const half of [{ request: one("scope"), issue: one("scope") }, { question: one("scope"), issue: one("scope") }, { question: one("scope"), request: one("scope"), issue: null }, { question: one("scope"), request: one("scope"), issue: one("Not A Word") }, one("scope"), [], null]) assert.equal(classed(half), null, JSON.stringify(half));
	const read = (value) => councilRecordOf({ ...base, read: value }).read;
	assert.deepEqual(COUNCIL_CLASSABLE.map((word) => read({ classed: word }).classed), [...COUNCIL_CLASSABLE]);
	assert.equal(read({ classed: "fine" }).classed, "cut", "a word nobody knows is never whole");
	assert.deepEqual([...COUNCIL_FILE_MISSING, "gone", undefined].map((missing) => read({ files: [{ name: "AGENTS.md", missing }] }).files[0].missing), [...COUNCIL_FILE_MISSING, null, null]);
	assert.deepEqual([read({ since: 2, images: 3 }).since, read({ since: -1, images: "3" }).images], [2, 0]);
});
