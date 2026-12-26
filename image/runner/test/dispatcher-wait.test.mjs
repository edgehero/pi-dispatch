import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { PROPOSAL_LIMITS, STARTS_MAX, proposalProblem, readWorkflowFile, waitRefusal } from "../src/dispatcher-wait.mjs";
import { dispatcherWaitProof } from "./fixtures/dispatcher-wait-smoke.mjs";
import { dispatcherStartsProof } from "./fixtures/dispatcher-starts-smoke.mjs";

const WORKFLOW = { minutes: [5, 60], events: ["checkout-errors", "deploys"], checkpointMaxBytes: 512 };

test("issue #789: the image's dispatcherWorkflow proof holds against this runner", async () => {
	assert.equal(await dispatcherWaitProof(), true);
});

test("issue #1268: the image's dispatcherStarts proof holds against this runner", async () => {
	assert.equal(await dispatcherStartsProof(), true);
});

test("issue #789: dispatcher_wait holds a call to the reviewed waits and names why it refuses", () => {
	assert.equal(waitRefusal({ next: "wait" }, WORKFLOW), null);
	assert.equal(waitRefusal({ next: "wait", minutes: 5, events: ["deploys"] }, WORKFLOW), null);
	assert.equal(waitRefusal({ next: "finish", checkpoint: { notes: "done", facts: ["a"] } }, WORKFLOW), null);
	assert.equal(waitRefusal({ next: "review" }, WORKFLOW), null);
	const cases = [
		[null, /an object/],
		[[], /an object/],
		[{ next: "wait", minutes: 61 }, /minutes is 5 to 60/],
		[{ next: "wait", minutes: 7.5 }, /minutes is 5 to 60/],
		[{ next: "wait", events: ["deploys", "deploys"] }, /events are among/],
		[{ next: "wait", events: ["other"] }, /events are among/],
		[{ next: "finish", minutes: 10 }, /belong to a wait/],
		[{ next: "review", checkpoint: { notes: "n" } }, /keeps no checkpoint/],
		[{ next: "wait", checkpoint: { notes: "n", source: "x" } }, /notes, facts/],
		[{ next: "wait", checkpoint: { facts: Array(17).fill("f") } }, /at most 16 lines/],
		[{ next: "wait", checkpoint: { notes: "x".repeat(600) } }, /at most 512 bytes/],
		[{ next: "wait", model: "x" }, /only next, minutes, events and checkpoint/],
	];
	for (const [args, why] of cases) assert.match(waitRefusal(args, WORKFLOW), why, JSON.stringify(args));
	assert.match(waitRefusal({ next: "wait", events: ["deploys"] }, { ...WORKFLOW, events: [] }), /waits for no event/);
});

test("issue #789: the workflow file is exactly the host's shape or the run refuses", () => {
	const dir = tempDir("pi-wf-file-");
	const job = join(dir, "job");
	mkdirSync(job);
	const put = (doc) => writeFileSync(join(job, "workflow.json"), typeof doc === "string" ? doc : JSON.stringify(doc));
	const good = { version: 1, minutes: [5, 1440], events: [], checkpointMaxBytes: 16384 };
	put(good);
	assert.deepEqual(readWorkflowFile(job), { minutes: [5, 1440], events: [], checkpointMaxBytes: 16384 });
	for (const bad of [{ ...good, version: 2 }, { ...good, minutes: [60, 5] }, { ...good, minutes: [5, 1441] }, { ...good, events: ["Bad Name"] }, { ...good, events: ["a", "a"] }, { ...good, checkpointMaxBytes: 100 }, { ...good, extra: true }]) {
		put(bad);
		assert.throws(() => readWorkflowFile(job), /malformed/, JSON.stringify(bad));
	}
	put("x".repeat(9000));
	assert.throws(() => readWorkflowFile(job), /small regular file/);
	mkdirSync(join(dir, "dir-job"));
	mkdirSync(join(dir, "dir-job", "workflow.json"));
	assert.throws(() => readWorkflowFile(join(dir, "dir-job")), /small regular file/);
});

test("issue #1268: a step names starts of its list and one bounded proposal, by the host's own rules, and an older file offers neither", async () => {
	const more = { ...WORKFLOW, starts: [{ name: "fix-it", kind: "automation" }, { name: "deep-look", kind: "investigation" }], propose: true };
	const propose = { title: "Weekly check", why: "Three failures.", schedule: "0 6 * * 1", task: "List what is behind.\nOne line each.", maxTurns: 20 };
	for (const good of [{ next: "wait", start: ["fix-it"] }, { next: "finish", start: ["deep-look", "fix-it"], propose }, { next: "review", propose }]) assert.equal(waitRefusal(good, more), null, JSON.stringify(good));
	const cases = [
		[{ next: "wait", start: ["other"] }, /start names some of fix-it, deep-look/],
		[{ next: "wait", start: ["fix-it", "fix-it"] }, /each once/],
		[{ next: "wait", start: "fix-it" }, /each once/],
		[{ next: "wait", start: [{ name: "fix-it", issue: 8 }] }, /each once/],
		[{ next: "wait", issue: 8 }, /only next, minutes, events, checkpoint, start and propose/],
		[{ next: "wait", propose: { ...propose, folder: "/etc" } }, /propose is/],
		[{ next: "wait", propose: { ...propose, schedule: "daily" } }, /five fields/],
		[{ next: "wait", propose: { ...propose, task: "x".repeat(2001) } }, /1 to 2000/],
	];
	for (const [args, why] of cases) assert.match(waitRefusal(args, more), why, JSON.stringify(args));
	assert.match(waitRefusal({ next: "wait", start: ["fix-it"] }, WORKFLOW), /only next, minutes, events and checkpoint/);

	// The two copies of the rule, the runner's and the host's, judge the same proposals.
	const host = await import("../../../worker/src/dispatcher-workflow-runtime.mjs");
	const { START_LIMITS } = await import("../../../worker/src/dispatcher-contract.mjs");
	assert.deepEqual([PROPOSAL_LIMITS, STARTS_MAX], [host.PROPOSAL_LIMITS, START_LIMITS.starts]);
	for (const p of [propose, null, [], { ...propose, why: "a\nb" }, { ...propose, task: "a\u0007b" }, { ...propose, title: " " }, { ...propose, maxTurns: 0 }, { ...propose, maxTurns: 101 }, { title: "x" }]) assert.equal(proposalProblem(p), host.proposalProblem(p), JSON.stringify(p));

	const job = join(tempDir("pi-dispatcher-starts-"), "job");
	mkdirSync(job);
	const good = { version: 2, minutes: [5, 60], events: [], checkpointMaxBytes: 512, starts: more.starts, propose: false };
	const put = (doc) => writeFileSync(join(job, "workflow.json"), JSON.stringify(doc));
	put(good);
	assert.deepEqual(readWorkflowFile(job), { minutes: [5, 60], events: [], checkpointMaxBytes: 512, starts: more.starts, propose: false });
	for (const bad of [{ ...good, version: 1 }, { ...good, starts: [] }, { ...good, starts: [{ name: "a" }] }, { ...good, starts: [{ name: "a", kind: "other" }] }, { ...good, starts: [more.starts[0], more.starts[0]] }, { ...good, propose: "yes" }]) {
		put(bad);
		assert.throws(() => readWorkflowFile(job), /malformed/, JSON.stringify(bad));
	}
});
