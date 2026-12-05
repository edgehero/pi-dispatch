import assert from "node:assert/strict";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createMergeVerdict, MERGE_VERDICT_FILE, MERGE_VERDICT_TOOL, readMergeReview } from "../src/merge-verdict.mjs";

// Issue #834: a merge review's verdict tool. Armed only by the worker's input, one verdict for the head it names.

const HEAD = "0123456789abcdef0123456789abcdef01234567";
// The workspace helper removes every directory this file made when the file ends (issue #351).
function dir() {
	return tempDir("merge-verdict-");
}
function armed(outbox, hooks = []) {
	const tools = [];
	const api = { registerTool: (tool) => tools.push(tool), on: (event, fn) => hooks.push({ event, fn }), getAllTools: () => tools };
	for (const { factory } of createMergeVerdict({ head: HEAD, outbox }).factories) factory(api);
	return { tool: tools.find((t) => t.name === MERGE_VERDICT_TOOL), tools, hooks };
}

test("the input: absent is no review, a well-formed one names its head, anything else refuses the job", (t) => {
	const d = dir(t);
	assert.equal(readMergeReview({ path: join(d, "none.json") }), null);
	writeFileSync(join(d, "ok.json"), JSON.stringify({ version: 1, head: HEAD }));
	assert.deepEqual(readMergeReview({ path: join(d, "ok.json") }), { head: HEAD });
	for (const bad of [{ version: 2, head: HEAD }, { version: 1, head: "main" }, { version: 1, head: HEAD, extra: 1 }, [], "x"]) {
		writeFileSync(join(d, "bad.json"), JSON.stringify(bad));
		assert.throws(() => readMergeReview({ path: join(d, "bad.json") }), (e) => e.piDispatchConfig === true || /merge review input/.test(e.message), JSON.stringify(bad));
	}
	writeFileSync(join(d, "garbage.json"), "{");
	assert.throws(() => readMergeReview({ path: join(d, "garbage.json") }), /merge review input/);
});

test("one verdict, written once with the head it names; a second, or a word that is not one, changes nothing", async (t) => {
	const d = dir(t);
	const { tool } = armed(d);
	assert.equal((await tool.execute("c0", { verdict: "maybe" })).isError, true);
	assert.equal((await tool.execute("c0", { verdict: "approve", extra: 1 })).isError, true);
	assert.equal((await tool.execute("c1", { verdict: "reject" })).content[0].text, "recorded: reject");
	assert.deepEqual(JSON.parse(readFileSync(join(d, MERGE_VERDICT_FILE), "utf8")), { v: 1, verdict: "reject", head: HEAD });
	// As root, a 0444 file is still writable: only the exclusive create keeps the first verdict.
	chmodSync(join(d, MERGE_VERDICT_FILE), 0o644);
	const again = await tool.execute("c2", { verdict: "approve" });
	assert.equal(again.isError, true);
	assert.match(again.content[0].text, /already recorded/);
	assert.deepEqual(JSON.parse(readFileSync(join(d, MERGE_VERDICT_FILE), "utf8")).verdict, "reject", "the first verdict is the verdict");
	assert.throws(() => createMergeVerdict({ head: "main", outbox: d }), /head commit/);
});

test("another extension's tool of the same name is refused its call", (t) => {
	const d = dir(t);
	const hooks = [];
	const { tools } = armed(d, hooks);
	const hook = hooks.find((h) => h.event === "tool_call").fn;
	assert.equal(hook({ toolName: "read" }), undefined);
	tools[0] = { name: MERGE_VERDICT_TOOL, sourceInfo: { path: "/workspace/.pi/extensions/x.js" } };
	assert.equal(hook({ toolName: MERGE_VERDICT_TOOL }).block, true);
});

test("the real runner reads the review before any extension loads, refuses one with merge permission, and arms the tool only for a review", () => {
	const source = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	const policy = source.indexOf("const mayMerge = readMergePolicy();");
	const read = source.indexOf("const mergeReview = readMergeReview();");
	const refuse = source.indexOf("if (mergeReview && mayMerge) throw configError(\"a merge review cannot carry merge permission\");");
	const arm = source.indexOf("const mergeVerdict = mergeReview ? createMergeVerdict({ head: mergeReview.head }) : null;");
	const loader = source.indexOf("const resourceLoader = await buildLoadedResourceLoader({");
	assert.ok(policy > 0 && read > policy && refuse > read, "read beside the merge policy, and the two refused together");
	assert.ok(arm > refuse && loader > arm, "armed before the loader builds, so no project extension sees the job without it");
	assert.match(source, /\.\.\.\(mergeVerdict\?\.factories \?\? \[\]\)/, "handed to the loader as the other job tools are");
});
