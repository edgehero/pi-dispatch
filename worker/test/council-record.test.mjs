// Issue #1240 (INT-COUNCIL-RECORD): the council store's contract on an in-memory Valkey. The same contract runs on a real one in
// council-record.integration.test.mjs, so the stand-in cannot drift from it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { COUNCIL_CLASSABLE, COUNCIL_FILE_MISSING, councilId, councilRecordOf, makeCouncilStore } from "../src/council-record.mjs";
import { TEXT, councilStoreContract, recordOf } from "./helpers/council-store-contract.mjs";
import { fakeCouncilRedis } from "./helpers/council-redis.mjs";

councilStoreContract(test, "in memory", async () => ({ redis: fakeCouncilRedis(), prefix: "council:", close: async () => {} }));

test("what a record says of its class and its files is every class or none, and closed words", () => {
	const id = councilId({ kind: "question", id: "a".repeat(64), generation: 1 });
	const base = { v: 1, id, project: "api", mode: "shadow", state: "finished", at: 5, request: { kind: "question", id: "a".repeat(64), generation: 1, choices: ["a", "b"] }, members: [{ role: "risk", model: "anthropic/claude-opus-5-5" }], rounds: 1 };
	const one = (category, extra = {}) => ({ category, confidence: 1, probabilities: { [category]: 1, "Not A Word": 1, odd: "1" }, ...extra });
	const classed = (value) => councilRecordOf({ ...base, classed: value }).classed;
	assert.deepEqual(classed({ question: one("how-to"), request: one("scope", { note: "x" }), issue: one("product"), fourth: one("scope") }), { question: { category: "how-to", confidence: 1, probabilities: { "how-to": 1 } }, request: { category: "scope", confidence: 1, probabilities: { scope: 1 } }, issue: { category: "product", confidence: 1, probabilities: { product: 1 } } });
	for (const half of [{ request: one("scope"), issue: one("scope") }, { question: one("scope"), issue: one("scope") }, { question: one("scope"), request: one("scope"), issue: null }, { question: one("scope"), request: one("scope"), issue: one("Not A Word") }, one("scope"), []]) assert.equal(councilRecordOf({ ...base, classed: half }), null, "half a class is a damaged record, and no record with no class");
	assert.equal(classed(null), null);
	const read = (value) => councilRecordOf({ ...base, read: value }).read;
	assert.deepEqual(COUNCIL_CLASSABLE.map((word) => read({ classed: word }).classed), [...COUNCIL_CLASSABLE]);
	assert.equal(read({ classed: "fine" }).classed, "cut", "a word nobody knows is never whole");
	assert.deepEqual([...COUNCIL_FILE_MISSING, "gone", undefined].map((missing) => read({ files: [{ name: "AGENTS.md", missing }] }).files[0].missing), [...COUNCIL_FILE_MISSING, null, null]);
	assert.deepEqual([read({ since: 2, images: 3 }).since, read({ since: -1, images: "3" }).images], [2, 0]);
});

test("a record damaged in one place is no record, for that one alone: a time no date holds, rounds nobody votes, a certainty that is no number, a list that is none", async () => {
	const one = recordOf({ state: "voting", startedAt: 1, deadlineAt: 2 }, "1"), two = recordOf({}, "2");
	const text = (over) => ({ category: "product", confidence: 0.9, probabilities: {}, ...over });
	const classes = (over) => ({ classed: { question: text(over), request: text(), issue: text() } });
	const never = 9_007_199_254_740_991;
	const damage = {
		"asked at no time": { at: never }, "started at no time": { startedAt: never }, "ended in words": { endedAt: "soon" }, "a deadline before time": { deadlineAt: -1 }, "a person at no time": { person: { by: "person", at: never } }, "taken at no time": { taken: { at: never } },
		"no round": { rounds: 0 }, "a third round": { rounds: 3 }, "rounds in words": { rounds: "2" }, "no member": { members: [] },
		"a certainty in words": classes({ confidence: "0.9" }), "no certainty": classes({ confidence: undefined }), "more than certain": classes({ confidence: 1.5 }), "classes that are none": classes({ probabilities: null }),
		"votes that are no list": { votes: {} }, "conditions that are no list": { conditions: "x" }, "outcomes that are no list": { outcomes: { a: 1 } }, "a mandate that is no list": { mandate: { classes: "x" } }, "gates that are no list": { mandate: { gates: 7 } },
	};
	for (const [what, over] of Object.entries(damage)) assert.equal(councilRecordOf({ ...one, ...over }), null, what);
	// What only is not there is no damage: an older build's record, and one that has not started.
	for (const over of [{ votes: undefined, conditions: null, outcomes: undefined }, { mandate: null }, { classed: null }, { startedAt: null, deadlineAt: undefined }, { rounds: 1 }]) assert.notEqual(councilRecordOf({ ...one, ...over }), null, JSON.stringify(over));
	const redis = fakeCouncilRedis();
	const beside = makeCouncilStore({ redis, now: () => 5 });
	await beside.open(one, TEXT); await beside.open(two, TEXT);
	redis.strings.set(`council:r:${one.id}`, JSON.stringify({ ...one, mandate: { classes: "x" } }));
	assert.deepEqual([...(await beside.readMany([one.id, two.id])).keys()], [two.id]);
	const { records, unreadable } = await beside.list("api");
	assert.deepEqual([records.map((r) => r.id), unreadable], [[two.id], 1], "the list says that one is not there, and holds the other");
	assert.equal(await beside.read(one.id), null);
});
