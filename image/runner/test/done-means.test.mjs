import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { EXIT_POLICY } from "../src/outcome.mjs";
import { DONE_MEANS_FACTORY, DONE_MEANS_FILE, DONE_MEANS_LINE_MAX, DONE_MEANS_MAX, DONE_MEANS_TOOL, createDoneMeans, linesOfCall, writeDoneMeansFile } from "../src/done-means.mjs";
import { parseRunnerEnv } from "../src/config.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1568: the tool pi writes a task's finish line down with, once, and the file a completed run hands it over in.

const BASE = { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-4-5-20250929", PI_MAX_TURNS: "10" };
const OURS = { path: `<inline:${DONE_MEANS_FACTORY}>` };
function armed() {
	const tools = [];
	const hooks = {};
	const { factories, state } = createDoneMeans();
	for (const { factory } of factories) factory({ registerTool: (tool) => tools.push({ ...tool, sourceInfo: OURS }), on: (event, fn) => { hooks[event] = fn; }, getAllTools: () => tools });
	return { tool: tools[0], tools, hooks, state };
}

test("PI_DONE_MEANS: absent or empty is off, \"1\" is on, anything else is a config error", () => {
	for (const [value, want] of [[undefined, false], ["", false], ["1", true]]) assert.equal(parseRunnerEnv({ ...BASE, PI_DONE_MEANS: value }).doneMeans, want);
	for (const bad of ["0", "true", " 1"]) assert.throws(() => parseRunnerEnv({ ...BASE, PI_DONE_MEANS: bad }), (error) => error.piDispatchExit === EXIT_POLICY, bad);
});

test("the tool writes the first list down and no other; a call past its bounds writes nothing", async () => {
	const { tool, state } = armed();
	assert.equal(tool.name, DONE_MEANS_TOOL);
	assert.deepEqual([tool.parameters.required, tool.parameters.additionalProperties, tool.parameters.properties.lines.maxItems], [["lines"], false, DONE_MEANS_MAX]);
	for (const bad of [{}, { lines: [] }, { lines: "x" }, { lines: ["a", "a"] }, { lines: [" "] }, { lines: [1] }, { lines: ["x".repeat(DONE_MEANS_LINE_MAX + 1)] }, { lines: Array.from({ length: DONE_MEANS_MAX + 1 }, (_, i) => `l${i}`) }, { lines: ["a"], by: "person" }]) {
		const got = await tool.execute("c0", bad);
		assert.equal(got.isError, true, JSON.stringify(bad).slice(0, 60));
		assert.match(got.content[0].text, /^not written down: lines must be a list of 1 to 8 different lines/);
	}
	assert.equal(state.lines, null);
	const ok = await tool.execute("c1", { lines: ["A key gets 60 exports\na minute", "The answer says when"] });
	assert.match(ok.content[0].text, /^written down: 2 lines\. Work to them/);
	assert.equal(ok.terminate, undefined);
	const again = await tool.execute("c2", { lines: ["something easier"] });
	assert.equal(again.isError, true);
	assert.match(again.content[0].text, /written already, and only a person changes it/);
	assert.deepEqual(state.lines, ["A key gets 60 exports a minute", "The answer says when"]);
	assert.equal(linesOfCall(null), null);
});

test("another extension's tool of the same name is refused its call", () => {
	const { tools, hooks } = armed();
	assert.equal(hooks.tool_call({ toolName: DONE_MEANS_TOOL }), undefined);
	assert.equal(hooks.tool_call({ toolName: "read" }), undefined);
	tools[0] = { ...tools[0], sourceInfo: { path: "/workspace/.pi/extensions/x.js" } };
	assert.equal(hooks.tool_call({ toolName: DONE_MEANS_TOOL }).block, true);
});

test("the file is written beside the session file with the digest of its bytes, over a link the agent planted and never through it", () => {
	const dir = tempDir("done-means-");
	const sessionFile = join(dir, "current.jsonl");
	assert.equal(writeDoneMeansFile({ sessionFile, state: { lines: null } }), null);
	assert.equal(existsSync(join(dir, DONE_MEANS_FILE)), false);
	assert.equal(writeDoneMeansFile({ sessionFile: null, state: { lines: ["a"] } }), null);
	const target = join(dir, "elsewhere.txt");
	writeFileSync(target, "kept");
	symlinkSync(target, join(dir, DONE_MEANS_FILE));
	const digest = writeDoneMeansFile({ sessionFile, state: { lines: ["a", "b"] } });
	const text = readFileSync(join(dir, DONE_MEANS_FILE), "utf8");
	assert.deepEqual([JSON.parse(text), digest], [{ v: 1, lines: ["a", "b"] }, createHash("sha256").update(text).digest("hex")]);
	assert.equal(lstatSync(join(dir, DONE_MEANS_FILE)).isSymbolicLink(), false);
	assert.equal(statSync(join(dir, DONE_MEANS_FILE)).mode & 0o777, 0o600);
	assert.equal(readFileSync(target, "utf8"), "kept");
});

test("run-job offers it only beside a session file, and hands the list over only at a completed exit, on the signed line", () => {
	const src = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	assert.match(src, /const doneMeans = cfg\.doneMeans && cfg\.sessionFile \? createDoneMeans\(\) : null;/);
	assert.match(src, /\.\.\.\(doneMeans\?\.factories \?\? \[\]\)/);
	assert.match(src, /if \(doneMeans && outcome\.code === 0\) \{\n\t\ttry \{\n\t\t\tdoneMeansDigest = writeDoneMeansFile\(\{ sessionFile: cfg\.sessionFile, state: doneMeans\.state \}\);/);
	assert.match(src, /\.\.\.\(doneMeansDigest \? \{ doneMeansDigest \} : \{\}\)/);
});
