// Issue #834: the image's merge review proof, offline. The baked runner reads the worker's input from /job, arms its
// merge_verdict tool for that head, records one verdict in the outbox and refuses a second, and a job without the input
// gets no tool at all.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMergeVerdict, MERGE_VERDICT_FILE, MERGE_VERDICT_TOOL, readMergeReview } from "../../src/merge-verdict.mjs";

const review = readMergeReview();
assert.ok(review !== null, "the worker's input is read from /job");
assert.equal(readMergeReview({ path: "/nonexistent/merge-review.json" }), null, "no input, no review");
const outbox = mkdtempSync(join(tmpdir(), "merge-review-smoke-"));
const tools = [];
const api = { registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => tools };
for (const { factory } of createMergeVerdict({ head: review.head, outbox }).factories) factory(api);
const tool = tools.find((t) => t.name === MERGE_VERDICT_TOOL);
assert.ok(tool, "the verdict tool is armed");
const first = await tool.execute("call-1", { verdict: "approve" });
assert.equal(first.isError, undefined);
assert.deepEqual(JSON.parse(readFileSync(join(outbox, MERGE_VERDICT_FILE), "utf8")), { v: 1, verdict: "approve", head: review.head });
assert.equal((await tool.execute("call-2", { verdict: "reject" })).isError, true, "a second verdict changes nothing");
assert.equal((await tool.execute("call-3", { verdict: "maybe" })).isError, true);
process.stdout.write("merge review capability holds\n");
