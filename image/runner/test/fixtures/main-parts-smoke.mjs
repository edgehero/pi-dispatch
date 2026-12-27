// Issue #1668: the image's proof of a test of main that says a word of each part, offline. The baked runner reads the parts from PI_MAIN_PARTS,
// takes a word for each by its name, refuses a pass beside one that broke, and writes one it left out as not tested.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseRunnerEnv } from "../../src/config.mjs";
import { createMainVerdict, MAIN_VERDICT_FILE, MAIN_VERDICT_TOOL, writeMainVerdictFile } from "../../src/main-verdict.mjs";

const { mainCheck: head, mainParts: parts } = parseRunnerEnv({ PI_PROVIDER: "openai", PI_MODEL: "x", PI_MAX_TURNS: "1", PI_MAIN_CHECK: process.env.PI_MAIN_CHECK, PI_MAIN_PARTS: process.env.PI_MAIN_PARTS });
assert.deepEqual(parts.map((p) => p.name), ["Checkout", "Exports"], "the parts are read");
const dir = mkdtempSync(join(tmpdir(), "main-parts-smoke-"));
const tools = [];
const { factories, state } = createMainVerdict({ parts });
for (const { factory } of factories) factory({ registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => tools });
const tool = tools.find((t) => t.name === MAIN_VERDICT_TOOL);
const broke = { part: "Checkout", result: "broke", what: "the pay page answers 500" };
assert.equal((await tool.execute("a", { result: "passed", parts: [broke] })).isError, true, "nothing passed with a part that broke");
assert.equal((await tool.execute("b", { result: "failed", what: ["Pay answers 500"], parts: [{ part: "Search", result: "works" }] })).isError, true, "a part nobody named is none");
assert.equal((await tool.execute("c", { result: "failed", what: ["Pay answers 500"], parts: [broke] })).isError, undefined);
assert.match(writeMainVerdictFile({ sessionFile: join(dir, "current.jsonl"), head, state }) ?? "", /^[0-9a-f]{64}$/);
assert.deepEqual(JSON.parse(readFileSync(join(dir, MAIN_VERDICT_FILE), "utf8")), { v: 1, head, result: "failed", what: ["Pay answers 500"], parts: [{ id: "checkout", result: "broke", what: "the pay page answers 500" }, { id: "exports", result: "not-tested" }] });
process.stdout.write("main parts capability holds\n");
