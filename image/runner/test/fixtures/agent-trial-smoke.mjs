/**
 * Offline proof of the `agentApart` capability (issues #1320 and #1842), in an image that holds no agent but pi: the baked program reads skills, gets its agent's own user, runs each probe and writes one
 * result in the worker's own shape, with not one yes in it.
 *
 * In the image nobody inside can start that user, so the conformance script does, as the worker would: this one writes what to hand it in ASKED and prints "ready". `here` holds it in this process, for a test.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { AGENT_HOMES, AGENT_UID, holdAgent, openAbove } from "../../src/agent-apart.mjs";
import { PROBES } from "../../src/agent-trial.mjs";

const ASKED = "/tmp/agent-asked.json", here = process.argv[2] === "here", lines = [];
const program = spawn(process.execPath, [fileURLToPath(new URL("../../agent-trial.mjs", import.meta.url)), "antigravity", "0.0.0"], { stdio: ["pipe", "pipe", "inherit"] });
program.stdin.end("[]");
const code = new Promise((resolve) => program.once("close", resolve));
for await (const line of createInterface({ input: program.stdout })) {
	const said = JSON.parse(line);
	lines.push(said);
	if (said.agent && here) void holdAgent({ given: said.agent, bin: "/nowhere", base: tmpdir(), open: () => null });
	else if (said.agent) { writeFileSync(ASKED, `${JSON.stringify(said.agent)}\n`, { mode: 0o644 }); console.log("ready"); }
}
assert.equal(await code, 0);
const { trial } = lines.at(-1);
assert.deepEqual([trial.v, trial.agent, trial.version], [1, "antigravity", "0.0.0"]);
assert.deepEqual(Object.keys(trial.probes).sort(), Object.keys(PROBES).sort());
for (const [name, { ok }] of Object.entries(trial.probes)) assert.notEqual(ok, true, name);
// Had its agent's user not come, no probe could have said anything at all.
assert.ok(Object.values(trial.probes).some(({ ok }) => ok === false), "the agent's own user was there");
// Where that user has its folders this one sees no name and leaves nothing, and in no folder above it may anybody but root and that user write.
if (!here) {
	const why = (what) => { try { what(); return "open"; } catch (error) { return error.code; } };
	assert.deepEqual([why(() => readdirSync(AGENT_HOMES)), why(() => writeFileSync(`${AGENT_HOMES}/mine`, "x")), openAbove(AGENT_HOMES, { uid: AGENT_UID })], ["EACCES", "EACCES", null]);
}
console.log("agent trial capability holds");
