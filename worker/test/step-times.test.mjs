import assert from "node:assert/strict";
import { test } from "node:test";
import { recordedSkillSteps, STEP_TIME_MAX_MS } from "../src/skill-steps.mjs";
import { keepStepTimes, readStepTimes, STEP_TIMES_TTL_MS, stepTimesKeyFor, withLastStepTimes } from "../src/step-times.mjs";

const FACTS = { skill: "fix", source: "repository", steps: [{ id: "read", name: "Read" }, { id: "fix", name: "Fix" }], reported: true, reached: [0, 1], last: 1 };
const JOB = { kind: "github", repo: "acme/api" };
const store = () => {
	const held = new Map();
	return { held, sets: [], get: async (k) => held.get(k) ?? null, async set(k, v, ...rest) { this.sets.push([k, ...rest]); held.set(k, v); return "OK"; } };
};
const record = (over = {}, steps = {}) => ({ outcome: "completed", skillSteps: { ...FACTS, took: [240_000, 60_000], ...steps }, ...over });

test("a record's times are rebuilt: one per step, whole, in reach of a clock, and only for a step the run reported", () => {
	const took = (list, over = {}) => recordedSkillSteps({ ...FACTS, ...over, took: list }).took;
	assert.deepEqual(took([1, 2]), [1, 2]);
	assert.deepEqual(took([1, 2], { reached: [0], last: 0 }), [1, null]);
	assert.deepEqual(took([STEP_TIME_MAX_MS + 1, 5]), [null, 5]);
	for (const bad of [[1], [1, 2, 3], "x", undefined, [null, null], [-1, 0.5]]) assert.equal(took(bad), undefined, JSON.stringify(bad));
});

test("a completed run's times are there for the next run of that skill in that place, and for no other", async () => {
	const redis = store();
	assert.equal(await keepStepTimes({ redis, job: JOB, record: record() }), true);
	assert.deepEqual(redis.sets[0].slice(1), ["PX", STEP_TIMES_TTL_MS]);
	assert.match(redis.sets[0][0], /^run:step-times:[0-9a-f]{32}$/);
	assert.ok(![...redis.held.entries()].flat().join().includes("acme"), "no repository's name in a key a person did not ask for");
	const read = (job, facts = FACTS) => readStepTimes({ redis, job, facts });
	assert.deepEqual(await read(JOB), [240_000, 60_000]);
	assert.equal(await read({ ...JOB, repo: "acme/web" }), null);
	assert.equal(await read({ ...JOB, kind: "gitlab" }), null);
	assert.equal(await read(JOB, { ...FACTS, source: "overlay" }), null);
	assert.equal(await read(JOB, { ...FACTS, steps: [...FACTS.steps].reverse() }), null, "the skill's steps changed");
	assert.deepEqual(await read(JOB, { ...FACTS, steps: FACTS.steps.map((s) => ({ ...s, name: `${s.name} it` })) }), [240_000, 60_000], "a name put better is the same step");
	assert.deepEqual(stepTimesKeyFor({ kind: "local", folder: "/x" }, FACTS) === null, false);
	assert.equal(stepTimesKeyFor({ kind: "local" }, FACTS), null);
});

test("a run that failed, that stopped on a question or that measured nothing leaves the last times as they are", async () => {
	const redis = store();
	for (const r of [record({ outcome: "failed" }), record({ reason: "awaiting-input" }), record({ reason: "awaiting-approval" }), record({ question: { id: "a".repeat(64), generation: 1, role: "ask", mode: "fresh", cue: "input" } }), record({}, { took: undefined }), { outcome: "completed" }]) assert.equal(await keepStepTimes({ redis, job: JOB, record: r }), false);
	assert.equal(redis.sets.length, 0);
	const logs = [];
	assert.equal(await keepStepTimes({ redis: { set: () => new Promise(() => {}) }, job: JOB, record: record(), timeoutMs: 5, log: (event) => logs.push(event) }), false);
	assert.deepEqual(logs, ["step_times_unwritten"]);
});

test("a run that went on from another run's question and ended is the last time", async () => {
	assert.equal(await keepStepTimes({ redis: store(), job: JOB, record: record({ question: { id: "a".repeat(64), generation: 1, role: "continue", mode: "fresh", cue: "input" } }) }), true);
});

test("the facts of a run that starts carry the last times, and no answer from Valkey or no steps leaves them as they were", async () => {
	const redis = store();
	await keepStepTimes({ redis, job: JOB, record: record() });
	const facts = { ...FACTS };
	const asked = [];
	const read = withLastStepTimes(async (...args) => (asked.push(args), facts), { redis });
	assert.deepEqual(await read(JOB, "prepared", { image: "i" }), { ...facts, lastTook: [240_000, 60_000] });
	assert.deepEqual(asked, [[JOB, "prepared", { image: "i" }]]);
	assert.equal(await withLastStepTimes(async () => facts, { redis: { get: async () => { throw new Error("down"); } } })(JOB), facts);
	assert.equal(await withLastStepTimes(async () => facts, { redis: store() })(JOB), facts);
	assert.equal(await withLastStepTimes(async () => null, { redis })(JOB), null);
	redis.held.set([...redis.held.keys()][0], '{"v":2}');
	assert.equal(await readStepTimes({ redis, job: JOB, facts }), null);
});
