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
const PARTS = [{ id: "checkout", name: "Checkout" }, { id: "exports", name: "Exports" }];
function armed(parts) {
	const tools = [];
	const hooks = {};
	const { factories, state } = createMainVerdict(parts === undefined ? undefined : { parts });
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

test("issue #1668: PI_MAIN_PARTS is a list of parts whole, or a config error; absent is none", () => {
	const read = (value) => parseRunnerEnv({ ...BASE, PI_MAIN_PARTS: value }).mainParts;
	assert.deepEqual([read(undefined), read(""), read(JSON.stringify(PARTS))], [[], [], PARTS]);
	for (const bad of ["x", "[]", "{}", JSON.stringify([{ id: "a" }]), JSON.stringify([{ id: "A", name: "A" }]), JSON.stringify([PARTS[0], PARTS[0]]), JSON.stringify([{ ...PARTS[0], test: "x" }]), JSON.stringify(Array.from({ length: 11 }, (_, i) => ({ id: `p${i}`, name: `P${i}` })))]) {
		assert.throws(() => read(bad), (error) => error.piDispatchExit === EXIT_POLICY, bad);
	}
});

test("issue #1668: a word for each part, nothing passed with one that broke, and what is left out is not tested", async () => {
	const { tool, state } = armed(PARTS);
	assert.deepEqual(tool.parameters.properties.parts.items.properties.part.enum, ["Checkout", "Exports"]);
	assert.match(tool.description, /not-tested/);
	const broke = { part: "Checkout", result: "broke", what: "pay answers\n 500" };
	const failed = { result: "failed", what: ["Pay answers 500"] };
	for (const bad of [
		{ result: "passed", parts: [broke] }, { ...failed, parts: [{ part: "Checkout", result: "broke" }] }, { ...failed, parts: [{ part: "Search", result: "works" }] }, { ...failed, parts: [broke, broke] },
		{ ...failed, parts: [{ part: "Exports", result: "works", what: "x" }] }, { ...failed, parts: [{ part: "Exports", result: "merged" }] }, { ...failed, parts: "all" },
	]) assert.equal((await tool.execute("c", bad)).isError, true, JSON.stringify(bad));
	assert.equal(state.said, null, "nothing of a refused call stays");
	assert.equal((await tool.execute("c1", { ...failed, parts: [broke] })).isError, undefined);
	assert.deepEqual(state.said, { ...failed, parts: [{ id: "checkout", result: "broke", what: "pay answers 500" }, { id: "exports", result: "not-tested" }] });
	const silent = armed(PARTS);
	await silent.tool.execute("c", { result: "passed" });
	assert.deepEqual(silent.state.said.parts.map((p) => p.result), ["not-tested", "not-tested"]);
	const none = armed();
	assert.equal(none.tool.parameters.properties.parts, undefined);
	assert.equal((await none.tool.execute("c", { result: "passed", parts: [] })).isError, true, "a job of a project without parts takes none");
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
