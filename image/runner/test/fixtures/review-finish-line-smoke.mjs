// Issue #1568: the image's finish line proof, offline. The baked runner reads the worker's version 3 input from /job, arms its
// merge_verdict tool for a list of that many lines, takes what each finding holds the change back for, and refuses a verdict that
// does not follow from its findings.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMergeVerdict, MERGE_VERDICT_FILE, MERGE_VERDICT_TOOL, readMergeReview } from "../../src/merge-verdict.mjs";

const review = readMergeReview();
assert.deepEqual([review?.findings, review?.lines], [true, 2], "the worker's version 3 input is read from /job");
const outbox = mkdtempSync(join(tmpdir(), "review-finish-line-smoke-"));
const tools = [];
const api = { registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => tools };
for (const { factory } of createMergeVerdict({ ...review, outbox }).factories) factory(api);
const tool = tools.find((t) => t.name === MERGE_VERDICT_TOOL);
assert.ok(tool, "the verdict tool is armed");
const line = { key: "no-time", line: "At the limit it does not say when to try again.", holds: "2" };
const beside = { key: "expired-key", line: "Exports of an expired key count too.", holds: "outside" };
for (const [call, why] of [
	[{ verdict: "reject", findings: [{ ...line, holds: "3" }] }, "a line the list does not have"],
	[{ verdict: "reject", findings: [{ key: "x", line: "x" }] }, "a finding that holds nothing it names"],
	[{ verdict: "reject", findings: [beside] }, "a rejection that nothing holds"],
	[{ verdict: "approve", findings: [line] }, "an approval that something holds"],
]) assert.equal((await tool.execute("call", call)).isError, true, `${why} is refused`);
assert.equal((await tool.execute("call-1", { verdict: "reject", findings: [line, beside] })).isError, undefined);
assert.deepEqual(JSON.parse(readFileSync(join(outbox, MERGE_VERDICT_FILE), "utf8")), { v: 3, verdict: "reject", head: review.head, findings: [line, beside] });
process.stdout.write("review finish line capability holds\n");
