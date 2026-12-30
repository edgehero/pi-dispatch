/**
 * Offline proof of the `agentTrial` capability (issue #1320), in an image that holds no agent but pi: the baked program reads skills, runs each probe and writes one result in the
 * worker's own shape, with not one yes in it. Run directly, as the image's conformance script does.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PROBES } from "../../src/agent-trial.mjs";

const program = fileURLToPath(new URL("../../agent-trial.mjs", import.meta.url));
const ran = spawnSync(process.execPath, [program, "antigravity", "0.0.0"], { input: "[]", encoding: "utf8", timeout: 120_000 });
assert.equal(ran.status, 0, ran.stderr);
const lines = ran.stdout.trim().split("\n").map((line) => JSON.parse(line)), { trial } = lines.at(-1);
assert.deepEqual([trial.v, trial.agent, trial.version], [1, "antigravity", "0.0.0"]);
assert.deepEqual(Object.keys(trial.probes).sort(), Object.keys(PROBES).sort());
for (const [name, { ok }] of Object.entries(trial.probes)) assert.notEqual(ok, true, name);
console.log("agent trial capability holds");
