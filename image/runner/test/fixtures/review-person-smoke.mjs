// Issue #1315: the image's proof of a reviewer's third word, offline. The baked runner reads the worker's version 5 input from /job, arms its
// merge_verdict tool, records that a person should look with why, and refuses the word without a reason or beside a finding.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMergeVerdict, MERGE_VERDICT_FILE, MERGE_VERDICT_TOOL, readMergeReview } from "../../src/merge-verdict.mjs";

const review = readMergeReview();
assert.deepEqual([review?.findings, review?.lines, review?.tests, review?.person], [true, 0, true, true], "the worker's version 5 input is read from /job");
const outbox = mkdtempSync(join(tmpdir(), "review-person-smoke-"));
const tools = [];
const api = { registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => tools };
for (const { factory } of createMergeVerdict({ ...review, outbox }).factories) factory(api);
const tool = tools.find((t) => t.name === MERGE_VERDICT_TOOL);
assert.ok(tool, "the verdict tool is armed");
const reason = "It renames a column customers export.";
for (const [call, why] of [
	[{ verdict: "person", findings: [] }, "the word without a reason"],
	[{ verdict: "person", findings: [{ key: "wrong", line: "It is wrong." }], reason }, "the word beside a finding"],
	[{ verdict: "approve", findings: [], reason }, "a reason beside another word"],
]) assert.equal((await tool.execute("call", call)).isError, true, `${why} is refused`);
assert.equal((await tool.execute("call-1", { verdict: "person", findings: [], reason })).isError, undefined);
assert.deepEqual(JSON.parse(readFileSync(join(outbox, MERGE_VERDICT_FILE), "utf8")), { v: 5, verdict: "person", head: review.head, findings: [], reason });
process.stdout.write("review person capability holds\n");
