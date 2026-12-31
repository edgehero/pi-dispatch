// Issue #1699: the image's proof of a review that says what proves each line of Done means, offline. The baked runner reads the worker's version 6
// input from /job, arms its merge_verdict tool, records what proves each line that is true, and refuses a line without one or an open one with one.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMergeVerdict, MERGE_VERDICT_FILE, MERGE_VERDICT_TOOL, readMergeReview } from "../../src/merge-verdict.mjs";

const review = readMergeReview();
assert.deepEqual([review?.findings, review?.lines, review?.tests, review?.person, review?.proof], [true, 2, true, false, true], "the worker's version 6 input is read from /job");
const outbox = mkdtempSync(join(tmpdir(), "review-proof-smoke-"));
const tools = [];
const api = { registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => tools };
for (const { factory } of createMergeVerdict({ ...review, outbox }).factories) factory(api);
const tool = tools.find((t) => t.name === MERGE_VERDICT_TOOL);
assert.ok(tool, "the verdict tool is armed");
const one = { line: "1", how: "test", what: "limits.test.ts, 4 tests" };
const findings = [{ key: "late", line: "It does not say when to try again.", holds: "2" }];
for (const [call, why] of [
	[{ verdict: "approve", findings: [], proof: [one] }, "a true line without a proof"],
	[{ verdict: "reject", findings, proof: [one, { line: "2", how: "read", what: "src/limits.ts" }] }, "a proof of a line that is open"],
]) assert.equal((await tool.execute("call", call)).isError, true, `${why} is refused`);
assert.equal((await tool.execute("call-1", { verdict: "reject", findings, proof: [one] })).isError, undefined);
assert.deepEqual(JSON.parse(readFileSync(join(outbox, MERGE_VERDICT_FILE), "utf8")), { v: 6, verdict: "reject", head: review.head, findings, proof: [{ ...one, line: 1 }] });
process.stdout.write("review proof capability holds\n");
