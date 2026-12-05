import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { readWorkflowFile, waitRefusal } from "../src/dispatcher-wait.mjs";
import { dispatcherWaitProof } from "./fixtures/dispatcher-wait-smoke.mjs";

const WORKFLOW = { minutes: [5, 60], events: ["checkout-errors", "deploys"], checkpointMaxBytes: 512 };

test("issue #789: the image's dispatcherWorkflow proof holds against this runner", async () => {
	assert.equal(await dispatcherWaitProof(), true);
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
	put("x".repeat(5000));
	assert.throws(() => readWorkflowFile(job), /small regular file/);
	mkdirSync(join(dir, "dir-job"));
	mkdirSync(join(dir, "dir-job", "workflow.json"));
	assert.throws(() => readWorkflowFile(join(dir, "dir-job")), /small regular file/);
});
