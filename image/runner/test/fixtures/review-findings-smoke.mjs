// Issue #1310: the image's review findings proof, offline. The baked runner reads the worker's version 2 input from /job, arms
// its merge_verdict tool with findings for that head, records the verdict and what it found in the outbox, refuses findings past
// its bounds, and still reads version 1 as the word alone.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMergeVerdict, MERGE_VERDICT_FILE, MERGE_VERDICT_TOOL, readMergeReview } from "../../src/merge-verdict.mjs";

const review = readMergeReview();
assert.ok(review !== null && review.findings === true, "the worker's version 2 input is read from /job");
const outbox = mkdtempSync(join(tmpdir(), "review-findings-smoke-"));
const tools = [];
const api = { registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => tools };
for (const { factory } of createMergeVerdict({ head: review.head, findings: true, outbox }).factories) factory(api);
const tool = tools.find((t) => t.name === MERGE_VERDICT_TOOL);
assert.ok(tool, "the verdict tool is armed");
assert.equal((await tool.execute("call-0", { verdict: "reject", findings: [{ key: "Not A Key", line: "x" }] })).isError, true, "a key off its shape is refused");
assert.equal((await tool.execute("call-1", { verdict: "reject", findings: Array.from({ length: 11 }, (_, i) => ({ key: `k${i}`, line: "x" })) })).isError, true, "more than 10 is refused");
const first = await tool.execute("call-2", { verdict: "reject", findings: [{ key: "no-test", line: "No test covers the empty list." }] });
assert.equal(first.isError, undefined);
assert.deepEqual(JSON.parse(readFileSync(join(outbox, MERGE_VERDICT_FILE), "utf8")), { v: 2, verdict: "reject", head: review.head, findings: [{ key: "no-test", line: "No test covers the empty list." }] });
assert.equal((await tool.execute("call-3", { verdict: "approve", findings: [] })).isError, true, "a second verdict changes nothing");
process.stdout.write("review findings capability holds\n");
