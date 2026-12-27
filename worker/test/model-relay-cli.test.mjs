import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { statSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cli.mjs";
import { modelRelayPort, modelRelaySetting } from "../src/model-relay-contract.mjs";
import { relayListenAddress, runModelRelay } from "../src/model-relay-cli.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const folder = () => tempDir("pd-relay-cli-");
const freePort = async () => {
	const server = createServer();
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address();
	await new Promise((resolve) => server.close(resolve));
	return String(port);
};

test("it serves until it is asked to stop, makes its folder for its owner alone, and says only where it listens", { timeout: 20_000 }, async () => {
	const cwd = folder();
	const signals = new EventEmitter();
	const lines = [];
	let ready;
	const started = new Promise((resolve) => { ready = resolve; });
	const port = await freePort();
	const done = runModelRelay([], { env: { PI_MODEL_RELAY_PORT: port, ANTHROPIC_API_KEY: "sk-ant-not-for-the-relay" }, cwd, platform: "darwin", signals, out: (text) => { lines.push(text); ready(); }, now: () => new Date(0) });
	await started;
	assert.deepEqual(JSON.parse(lines[0]), { at: "1970-01-01T00:00:00.000Z", event: "model_relay_ready", address: "127.0.0.1", port: Number(port) });
	assert.equal((await (await fetch(`http://127.0.0.1:${port}/health`)).json()).relay, "pi-dispatch");
	assert.equal(statSync(join(cwd, "model-relay", "grants")).mode & 0o777, 0o700);
	const errors = [];
	assert.equal(await runModelRelay([], { env: { PI_MODEL_RELAY_PORT: port }, cwd, platform: "darwin", signals: new EventEmitter(), err: (text) => errors.push(text) }), 1);
	assert.match(errors[0], /is in use/);
	signals.emit("SIGTERM");
	assert.equal(await done, 0);
	assert.equal(signals.listenerCount("SIGTERM"), 0);
	assert.ok(!lines.join("").includes("sk-ant"));
	await assert.rejects(fetch(`http://127.0.0.1:${port}/health`));
});

test("a call under way when it is asked to stop gets its answer", { timeout: 20_000 }, async (t) => {
	const { makeRelayFolders, writeRelayGrant } = await import("../src/model-relay-files.mjs");
	const { newRelayId } = await import("../src/model-relay-contract.mjs");
	const { createModelRelay } = await import("../src/model-relay-server.mjs");
	let go;
	let arrived;
	const here = new Promise((resolve) => { arrived = resolve; });
	const upstream = createServer((req, res) => { go = () => res.end('{"usage":{"input_tokens":1,"output_tokens":1}}'); arrived(); });
	await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
	t.after(() => upstream.close());
	const folders = makeRelayFolders(folder());
	const token = writeRelayGrant(folders, { id: newRelayId(), job: "a", expiresAt: Date.now() + 60_000, providers: { anthropic: { key: "sk-ant-real", models: null } } });
	const relay = createModelRelay({ folders, env: {}, origins: { anthropic: `http://127.0.0.1:${upstream.address().port}` } });
	await new Promise((resolve) => relay.server.listen(0, "127.0.0.1", resolve));
	const call = fetch(`http://127.0.0.1:${relay.server.address().port}/anthropic/v1/messages`, { method: "POST", headers: { "x-api-key": token }, body: '{"model":"m"}' });
	await here;
	const closed = relay.close({ drainMs: 10_000 });
	go();
	assert.equal((await call).status, 200);
	await closed;
});

test("where it listens, which ports it takes, and what it refuses to start on", async () => {
	assert.deepEqual(["darwin", "win32", "linux"].map(relayListenAddress), ["127.0.0.1", "127.0.0.1", "0.0.0.0"]);
	assert.deepEqual([undefined, null, "", "7000", "65535"].map(modelRelayPort), [7791, 7791, 7791, 7000, 65535]);
	for (const bad of ["80", "1023", "70000", "7791 ", "-1", "1e4"]) assert.throws(() => modelRelayPort(bad), /1024 to 65535/, bad);
	assert.deepEqual([undefined, null, "", "auto", "off", "count", "enforce"].map(modelRelaySetting), ["auto", "auto", "auto", "auto", "off", "count", "enforce"]);
	for (const bad of ["0", "OFF", "on", "false"]) assert.throws(() => modelRelaySetting(bad), /PI_MODEL_RELAY must be one of/, bad);
	const said = [];
	const run = (argv, more) => runModelRelay(argv, { env: {}, cwd: folder(), err: (text) => said.push(text), out: (text) => said.push(text), ...more });
	assert.equal(await run(["--help"]), 0);
	assert.equal(await run(["start"]), 2);
	assert.equal(await run([], { env: { PI_MODEL_RELAY_PORT: "80" } }), 2);
	const cwd = folder();
	symlinkSync(tmpdir(), join(cwd, "model-relay"));
	assert.equal(await run([], { cwd }), 1);
	assert.match(said.at(-1), /is not a folder of its own/);
	assert.equal(await main(["relay", "--help"], {}, { cwd: folder(), write: (text) => said.push(text) }), 0);
	assert.match(said.at(-1), /pi-dispatch relay/);
});
