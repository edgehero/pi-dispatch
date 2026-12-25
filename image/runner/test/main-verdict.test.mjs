import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseRunnerEnv } from "../src/config.mjs";
import { MAIN_FAILED_LINE_MAX, MAIN_FAILED_MAX, MAIN_VERDICT_FACTORY, MAIN_VERDICT_FILE, MAIN_VERDICT_TOOL, createMainVerdict, mainVerdictOfCall, writeMainVerdictFile } from "../src/main-verdict.mjs";
import { EXIT_POLICY } from "../src/outcome.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1581: the tool a test of main says its result with, once, and the file a completed run hands it over in.
const BASE = { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-4-5-20250929", PI_MAX_TURNS: "10" };
const HEAD = "0123456789abcdef0123456789abcdef01234567";
function armed() {
	const tools = [];
	const hooks = {};
	const { factories, state } = createMainVerdict();
	for (const { factory } of factories) factory({ registerTool: (tool) => tools.push({ ...tool, sourceInfo: { path: `<inline:${MAIN_VERDICT_FACTORY}>` } }), on: (event, fn) => { hooks[event] = fn; }, getAllTools: () => tools });
	return { tool: tools[0], tools, hooks, state };
}

test("PI_MAIN_CHECK: absent or empty is no test, a whole commit is one, anything else is a config error", () => {
	for (const [value, want] of [[undefined, null], ["", null], [HEAD, HEAD]]) assert.equal(parseRunnerEnv({ ...BASE, PI_MAIN_CHECK: value }).mainCheck, want);
	for (const bad of ["1", "main", HEAD.slice(1), HEAD.toUpperCase()]) assert.throws(() => parseRunnerEnv({ ...BASE, PI_MAIN_CHECK: bad }), (error) => error.piDispatchExit === EXIT_POLICY, bad);
});

test("the first word stands, and a call past the tool's bounds says nothing", async () => {
	const { tool, state } = armed();
	assert.equal(tool.name, MAIN_VERDICT_TOOL);
	for (const bad of [null, {}, { result: "maybe" }, { result: "failed" }, { result: "failed", what: [] }, { result: "failed", what: [" "] }, { result: "failed", what: ["a", "a"] }, { result: "failed", what: [1] }, { result: "failed", what: ["x".repeat(MAIN_FAILED_LINE_MAX + 1)] }, { result: "failed", what: Array.from({ length: MAIN_FAILED_MAX + 1 }, (_, i) => `l${i}`) }, { result: "passed", what: ["x"] }, { result: "passed", by: "me" }]) {
		assert.equal(mainVerdictOfCall(bad), null, JSON.stringify(bad)?.slice(0, 60));
		if (bad !== null) assert.equal((await tool.execute("c", bad)).isError, true);
	}
	assert.equal(state.said, null);
	assert.equal((await tool.execute("c1", { result: "failed", what: ["Export\nanswers  500"] })).isError, undefined);
	assert.equal((await tool.execute("c2", { result: "passed" })).isError, true);
	assert.deepEqual(state.said, { result: "failed", what: ["Export answers 500"] });
});

test("another extension's tool of the same name is refused its call", () => {
	const { tools, hooks } = armed();
	assert.equal(hooks.tool_call({ toolName: MAIN_VERDICT_TOOL }), undefined);
	assert.equal(hooks.tool_call({ toolName: "read" }), undefined);
	tools[0] = { ...tools[0], sourceInfo: { path: "/workspace/.pi/extensions/x.js" } };
	assert.equal(hooks.tool_call({ toolName: MAIN_VERDICT_TOOL }).block, true);
});

test("the file is written beside the session file with the digest of its bytes, over a link the agent planted and never through it", () => {
	const dir = tempDir("main-verdict-");
	const at = { sessionFile: join(dir, "current.jsonl"), head: HEAD };
	assert.equal(writeMainVerdictFile({ ...at, state: { said: null } }), null);
	assert.equal(writeMainVerdictFile({ ...at, head: null, state: { said: { result: "passed", what: [] } } }), null);
	assert.equal(existsSync(join(dir, MAIN_VERDICT_FILE)), false);
	writeFileSync(join(dir, "elsewhere"), "kept");
	symlinkSync(join(dir, "elsewhere"), join(dir, MAIN_VERDICT_FILE));
	const digest = writeMainVerdictFile({ ...at, state: { said: { result: "passed", what: [] } } });
	assert.equal(lstatSync(join(dir, MAIN_VERDICT_FILE)).isFile(), true);
	const text = readFileSync(join(dir, MAIN_VERDICT_FILE), "utf8");
	assert.equal(text, `{"v":1,"head":"${HEAD}","result":"passed","what":[]}\n`);
	assert.equal(digest, createHash("sha256").update(text).digest("hex"));
	assert.equal(readFileSync(join(dir, "elsewhere"), "utf8"), "kept");
});
