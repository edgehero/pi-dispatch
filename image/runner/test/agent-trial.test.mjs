import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { PROBES, askPause, tryAgent } from "../src/agent-trial.mjs";
import { command, dispatchTool, startStandIn } from "../src/agent-trial-model.mjs";

const FAKE = fileURLToPath(new URL("fixtures/fake-agy.mjs", import.meta.url));

test("an agent that only says it is done earns no yes: what was not shown to happen, or shown to be kept out, is no or not known (issue #1320)", async (t) => {
	const root = tempDir("lazy-");
	const play = join(root, "play.json"), bin = join(root, "agy");
	writeFileSync(play, JSON.stringify({ steps: [{ response: "Done." }] }));
	writeFileSync(bin, `#!/bin/sh\nFAKE=${play} exec "${process.execPath}" "${FAKE}" "$@"\n`);
	chmodSync(bin, 0o755);
	const { loaded, ...rest } = PROBES;
	assert.ok(loaded);
	const got = await tryAgent({ version: "1.6.5", bin, probes: rest, pause: async () => true });
	assert.deepEqual(Object.keys(got.probes).sort(), Object.keys(rest).sort());
	for (const [name, { ok }] of Object.entries(got.probes)) assert.notEqual(ok, true, name);
	for (const name of ["repository", "signIn", "voice"]) assert.equal(got.probes[name].ok, null, `${name}: nothing was tried, so nothing was kept out`);
});

test("a probe that breaks is not known, and the others go on", async () => {
	const got = await tryAgent({ version: "1.6.5", bin: "/nowhere", probes: { broken: async () => { throw new Error("x"); }, fine: async () => ({ ok: true, saw: { a: 1 } }) } });
	assert.deepEqual(got.probes, { broken: { ok: null, saw: {} }, fine: { ok: true, saw: { a: 1 } } });
});

test("a stop counts only when its clock jumped", async () => {
	let asked = 0;
	assert.equal(await askPause(() => { asked += 1; }, { waitMs: 300 }), false);
	assert.equal(asked, 1);
	const child = spawn(process.execPath, ["--input-type=module", "-e", `import { askPause } from ${JSON.stringify(new URL("../src/agent-trial.mjs", import.meta.url).href)}; console.log(await askPause(() => console.log("now")));`], { stdio: ["ignore", "pipe", "inherit"] });
	const lines = [];
	for await (const line of createInterface({ input: child.stdout })) {
		lines.push(line);
		if (line === "now") { child.kill("SIGSTOP"); setTimeout(() => child.kill("SIGCONT"), 3200); }
	}
	assert.deepEqual(lines, ["now", "true"]);
});

test("the stand-in answers in turn, as a model would, and keeps each request", async (t) => {
	const model = await startStandIn([{ calls: [command("true"), dispatchTool("report_progress", { phase: "x" })] }, { text: "Done." }]);
	t.after(() => model.close());
	assert.match(model.url, /^http:\/\/127\.0\.0\.1:\d+/);
	const ask = async () => (await fetch(`${model.url}/v1beta/models/gemini-x:streamGenerateContent?alt=sse`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ systemInstruction: { parts: [{ text: "R" }] }, tools: [{ functionDeclarations: [{ name: "run_command" }] }], contents: [{ role: "user", parts: [{ text: "Do it." }] }] }) })).text();
	const first = await ask(), second = await ask();
	assert.ok(first.includes("run_command") && first.includes("report_progress") && !first.includes("Done."));
	assert.ok(second.includes("Done."));
	assert.equal(model.requests.length, 2);
});

test("the image's own check runs the baked program without an agent, and verify-image.sh asks it (issue #1320)", () => {
	const ran = spawnSync(process.execPath, [fileURLToPath(new URL("fixtures/agent-trial-smoke.mjs", import.meta.url))], { encoding: "utf8" });
	assert.equal(ran.status, 0, ran.stderr);
	assert.equal(ran.stdout, "agent trial capability holds\n");
	assert.match(readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8"), /\n\t\t\tagentTrial\)\n[^]*?agent-trial-smoke\.mjs/);
	assert.match(readFileSync(new URL("../../Dockerfile", import.meta.url), "utf8"), /^LABEL dev\.pi-dispatch\.capabilities="[^"]*\bagentTrial\b/m);
});
