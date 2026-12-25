import assert from "node:assert/strict";
import { test } from "node:test";
import { OUTCOME_AFTERS, OUTCOME_CHANGES, OUTCOME_CHECK_STATES, OUTCOME_DELIVERIES, OUTCOME_FIELDS, OUTCOME_LOOKS_MAX, OUTCOME_MERGED_BY, OUTCOME_REVIEWS, OUTCOME_STEPS, OUTCOME_UNFOLLOWED_PURPOSES, cleanOutcome, instantOf, isOutcomeStep, newOutcome, nextLookOf, outcomePending, outcomeStepJobId, parseOutcome, withLook } from "../src/outcome-record.mjs";
import { JOB_DATA_VERSION, jobDataVersionFor } from "../src/job-data-version.mjs";
import { enqueueOutcomeJob } from "../src/queue.mjs";
import { WORK_UNFOLLOWED_PURPOSES } from "../src/work-record.mjs";

const DAY = 86_400_000;
const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const at = instantOf(T0);
const HEAD = "a".repeat(40);
const checks = { state: "passed", passed: 2, failed: 0, pending: 0, at };
const full = {
	v: 1, runId: "run-1", repo: "github:acme/web", kind: "github", branch: "issue", endedAt: at, before: null, head: HEAD, change: "pushed", pullRequest: 9, openedAt: at, checks, checksEditable: false,
	review: "approve", delivery: "merged", mergedAt: at, mergeSeenAt: at, mergeCommit: "c".repeat(64), mergedBy: "grant", firstPass: true, after: "stable", afterChecks: checks, revertedAt: null, requests: 9, looks: [{ step: "look-0", at, read: true }],
};

test("#1308 no field of an outcome record can hold a branch, a check's name, a commit message or a title", () => {
	assert.deepEqual(cleanOutcome(full), full);
	assert.deepEqual(OUTCOME_FIELDS, Object.keys(full).slice(1), "the whole contract is tested below, field by field");
	for (const text of ["pi/issue-5", "ci / test (push)", "Revert \"Add a note\"", "Fix the login page"]) {
		for (const field of OUTCOME_FIELDS) assert.equal(cleanOutcome({ ...full, [field]: text }), null, `${field} refuses ${text}`);
		for (const nested of ["checks", "afterChecks"]) for (const key of Object.keys(checks)) assert.equal(cleanOutcome({ ...full, [nested]: { ...checks, [key]: text } }), null, `${nested}.${key}`);
		for (const key of ["step", "at", "read"]) assert.equal(cleanOutcome({ ...full, looks: [{ ...full.looks[0], [key]: text }] }), null, `looks.${key}`);
	}
	const extra = cleanOutcome({ ...full, title: "Fix the login page", checks: { ...checks, names: ["ci / test"] }, looks: [{ ...full.looks[0], branch: "pi/issue-5" }] });
	assert.deepEqual(extra, full, "and a field nobody listed is left out, in the nested ones too");
});

test("#1308 a record outside its contract reads as none, a newer release's as newer, and unread is null", () => {
	assert.deepEqual(parseOutcome(JSON.stringify(full)), { record: full });
	assert.deepEqual(parseOutcome(JSON.stringify({ ...full, v: 2 })), { newer: true });
	for (const bad of [null, "", "{", "[]", JSON.stringify({ ...full, v: 0 }), JSON.stringify({ ...full, delivery: "landed" }), JSON.stringify({ ...full, repo: "forgejo:acme/web" }), JSON.stringify({ ...full, change: null })]) assert.deepEqual(parseOutcome(bad), { record: null });
	const fresh = newOutcome({ runId: "run-1", kind: "forgejo", repo: "Acme/Web", branch: "schedule", endedAt: T0 });
	assert.deepEqual([fresh.repo, fresh.change, fresh.delivery, fresh.checks, fresh.review, fresh.firstPass, fresh.after], ["forgejo:acme/web", "unknown", "unknown", null, null, null, null]);
	assert.throws(() => newOutcome({ runId: "run 1", kind: "github", repo: "a/b", branch: "issue", endedAt: T0 }));
	assert.deepEqual([OUTCOME_CHANGES, OUTCOME_CHECK_STATES, OUTCOME_REVIEWS, OUTCOME_DELIVERIES, OUTCOME_MERGED_BY, OUTCOME_AFTERS].map((l) => l.length), [3, 5, 4, 6, 2, 5]);
	assert.deepEqual([...OUTCOME_UNFOLLOWED_PURPOSES].sort(), [...WORK_UNFOLLOWED_PURPOSES, "merge-review"].sort());
});

test("#1308 the next look: one at a time, by when it is due, and none that has nothing left to say", () => {
	const base = { ...full, change: "pushed", delivery: "open", checks: null, mergedAt: null, mergeSeenAt: null, mergeCommit: null, after: null, looks: [] };
	const walk = (record, change = () => ({}), opts = { after: true }) => {
		const steps = [];
		for (let next = nextLookOf(record, opts); next !== null; next = nextLookOf(record, opts)) {
			steps.push([next.step, (next.at - T0) / 60_000]);
			record = { ...record, ...change(next.step), looks: withLook(record.looks, { step: next.step, at: instantOf(next.at), read: true }) };
		}
		return steps;
	};
	assert.deepEqual(walk(base), [["look-0", 0], ["checks-0", 15], ["checks-1", 60], ["checks-2", 120], ["delivery-1d", 1440], ["delivery-7d", 10080]]);
	assert.deepEqual(walk(base, (step) => (step === "checks-0" ? { checks } : {})).map(([s]) => s), ["look-0", "checks-0", "delivery-1d", "delivery-7d"]);
	const merge = { delivery: "moved", mergeCommit: HEAD, mergeSeenAt: instantOf(T0 + DAY), after: "watching" };
	assert.deepEqual(walk({ ...base, checks }, (step) => (step === "delivery-1d" ? merge : {})), [["look-0", 0], ["delivery-1d", 1440], ["after-1d", 2880], ["after-7d", 11520]], "what followed a merge counts from the look that saw it");
	assert.deepEqual(walk({ ...base, checks }, (step) => (step === "delivery-1d" ? merge : {}), { after: false }).at(-1)[0], "delivery-1d", "a forge whose lab is not done");
	assert.deepEqual(walk({ ...base, change: "none", delivery: "none", pullRequest: null }), [["look-0", 0]]);
	assert.deepEqual(walk(base, undefined, { expiresAt: T0 + 60 * 60_000 }).map(([s]) => s), ["look-0", "checks-0"], "a look at or past the record's end is not asked for");
});

test("#1308 a look is still to come until a day after its time, whichever were missed before it, and never once the last one was taken", () => {
	const HOUR = 60 * 60_000;
	const base = { ...full, checks: null, change: "pushed", delivery: null, pullRequest: null, mergedAt: null, mergeSeenAt: null, mergeCommit: null, mergedBy: null, firstPass: null, after: null, afterChecks: null, looks: [] };
	assert.equal(outcomePending(base, T0 + HOUR), true, "the first look is due, not lost");
	assert.equal(outcomePending(base, T0 + 3 * DAY), true, "the first ones were missed, and the one of 7 days is still to come");
	assert.equal(outcomePending(base, T0 + 8 * DAY - 1), true);
	assert.equal(outcomePending(base, T0 + 8 * DAY), false, "a day late, nobody waits for the last one");
	const looked = { ...base, looks: [{ step: "look-0", at, read: true }] };
	assert.equal(outcomePending({ ...looked, change: "none", delivery: "none" }, T0 + HOUR), false, "a run that changed nothing is looked at once");
	const merged = { ...looked, checks, pullRequest: 9, delivery: "merged", mergedAt: at, mergeSeenAt: at, mergeCommit: "c".repeat(64), after: "watching" };
	assert.equal(outcomePending(merged, T0 + 6 * DAY), true, "what followed its merge is still watched");
	assert.equal(outcomePending({ ...merged, after: "stable", looks: [...merged.looks, { step: "after-1d", at, read: true }, { step: "after-7d", at, read: true }] }, T0 + 7 * DAY), false);
});

test("#1308 a step's name is a closed list and its job is one per run and step, at the version an older worker waits for", async () => {
	assert.equal(OUTCOME_STEPS.length, OUTCOME_LOOKS_MAX);
	assert.ok(OUTCOME_STEPS.every(isOutcomeStep));
	for (const bad of ["look-1", "checks-3", "delivery-2d", "after-0", "", null, "look-0 "]) assert.equal(isOutcomeStep(bad), false);
	assert.match(outcomeStepJobId("run-1", "look-0"), /^outcome-[0-9a-f]{32}-look-0$/);
	const added = [];
	const queue = { add: async (...args) => added.push(args) };
	const subject = { v: 1, runId: "run-1" };
	assert.equal(await enqueueOutcomeJob(queue, "after-7d", subject), outcomeStepJobId("run-1", "after-7d"));
	const [name, data, opts] = added[0];
	assert.deepEqual([name, data.kind, data.outcome, data.dataVersion], ["outcome", "outcome", { step: "after-7d", subject }, 28]);
	assert.deepEqual([opts.attempts, opts.delay, opts.removeOnComplete, opts.removeOnFail], [2, undefined, true, true]);
	assert.ok(JOB_DATA_VERSION >= 28 && jobDataVersionFor({ kind: "outcome" }) === 28);
	await assert.rejects(enqueueOutcomeJob(queue, "look-1", subject));
	const nine = Array.from({ length: 9 }, () => null).reduce((looks, _, i) => withLook(looks, { step: OUTCOME_STEPS[i % 8], at, read: true }), []);
	assert.equal(nine.length, 8);
});
