// Issue #1581: the image's proof of a test of main, offline. The baked runner reads the commit from PI_MAIN_CHECK, arms main_verdict, refuses a
// failure that names nothing and a second word, and writes the first one with its commit beside the session file.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseRunnerEnv } from "../../src/config.mjs";
import { createMainVerdict, MAIN_VERDICT_FILE, MAIN_VERDICT_TOOL, writeMainVerdictFile } from "../../src/main-verdict.mjs";

const { mainCheck: head } = parseRunnerEnv({ PI_PROVIDER: "openai", PI_MODEL: "x", PI_MAX_TURNS: "1", PI_MAIN_CHECK: process.env.PI_MAIN_CHECK });
assert.match(head ?? "", /^[0-9a-f]{40}$/, "the commit is read");
const dir = mkdtempSync(join(tmpdir(), "main-verdict-smoke-"));
const tools = [];
const { factories, state } = createMainVerdict();
for (const { factory } of factories) factory({ registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => tools });
const tool = tools.find((t) => t.name === MAIN_VERDICT_TOOL);
assert.ok(tool, "the tool is armed");
assert.equal((await tool.execute("a", { result: "failed" })).isError, true, "a failure names what does not work");
assert.equal((await tool.execute("b", { result: "failed", what: ["Export answers 500"] })).isError, undefined);
assert.equal((await tool.execute("c", { result: "passed" })).isError, true, "the first word stands");
assert.match(writeMainVerdictFile({ sessionFile: join(dir, "current.jsonl"), head, state }) ?? "", /^[0-9a-f]{64}$/);
assert.deepEqual(JSON.parse(readFileSync(join(dir, MAIN_VERDICT_FILE), "utf8")), { v: 1, head, result: "failed", what: ["Export answers 500"] });
process.stdout.write("main verdict capability holds\n");
