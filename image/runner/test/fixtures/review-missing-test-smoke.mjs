// Issue #1573: the image's missing test proof, offline. The baked runner reads the worker's version 4 input from /job, arms its
// merge_verdict tool, takes whose a missing test is, and refuses a verdict or a finding that does not fit it.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMergeVerdict, MERGE_VERDICT_FILE, MERGE_VERDICT_TOOL, readMergeReview } from "../../src/merge-verdict.mjs";

const review = readMergeReview();
assert.deepEqual([review?.findings, review?.lines, review?.tests], [true, 2, true], "the worker's version 4 input is read from /job");
const outbox = mkdtempSync(join(tmpdir(), "review-missing-test-smoke-"));
const tools = [];
const api = { registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => tools };
for (const { factory } of createMergeVerdict({ ...review, outbox }).factories) factory(api);
const tool = tools.find((t) => t.name === MERGE_VERDICT_TOOL);
assert.ok(tool, "the verdict tool is armed");
const pipeline = { key: "no-test", line: "No test holds the limit.", holds: "2", test: "pipeline" };
const person = { key: "print-it", line: "Print one label on the real printer.", holds: "1", test: "person" };
for (const [call, why] of [
	[{ verdict: "reject", findings: [{ ...pipeline, test: "somebody" }] }, "a word that is neither"],
	[{ verdict: "approve", findings: [person] }, "an approval beside a test nobody ran"],
	[{ verdict: "reject", findings: [{ ...pipeline, holds: "outside" }] }, "a missing test that holds nothing back"],
]) assert.equal((await tool.execute("call", call)).isError, true, `${why} is refused`);
assert.equal((await tool.execute("call-1", { verdict: "reject", findings: [pipeline, person] })).isError, undefined);
assert.deepEqual(JSON.parse(readFileSync(join(outbox, MERGE_VERDICT_FILE), "utf8")), { v: 4, verdict: "reject", head: review.head, findings: [pipeline, person] });
process.stdout.write("review missing test capability holds\n");
