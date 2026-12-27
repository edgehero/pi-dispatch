import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { tempDir } from "./helpers/temp-dir.mjs";
import { askRelayHere, makeRelayTelemetry, RELAY_ASK_MS } from "../src/model-relay-host.mjs";
import { parseRelayField, relayField } from "../src/model-relay-field.mjs";
import { makeRelayFolders, noteRelayAgreement, setRelayInstalled, setRelayProven, writeRelayGrant } from "../src/model-relay-files.mjs";
import { createModelRelay } from "../src/model-relay-server.mjs";
import { newRelayId } from "../src/model-relay-contract.mjs";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const telemetry = (cwd, over = {}) => makeRelayTelemetry({ cwd, setting: "auto", port: 7791, serves: true, env: { ANTHROPIC_API_KEY: "sk-ant-value", GROQ_API_KEY: "gsk-value", OPENAI_API_KEY: "sk-value" }, provider: "anthropic", model: "claude-opus-4-5", logins: () => ({ held: ["anthropic", "groq", "openai"], managed: ["openai"] }), ask: async () => ({ state: "up", release: "5.9.0" }), ...over });

test("a machine says whether its relay answers, what it does and which keys go to it, and no key", async () => {
	const cwd = tempDir("pd-relay-host-");
	const read = telemetry(cwd);
	assert.deepEqual([parseRelayField(read()).state, parseRelayField(read()).due], ["not-set-up", false], "nobody installed it, so nothing is asked");
	setRelayInstalled(cwd, true);
	assert.equal(parseRelayField(read()).state, "unasked");
	await settle();
	const said = read();
	assert.deepEqual(parseRelayField(said), { setting: "auto", state: "up", mode: "count", runs: 0, due: false, jobs: 0, release: "5.9.0", apart: null, main: "anthropic", providers: { anthropic: "relay", groq: "not-served", openai: "subscription" } });
	assert.ok(!/value/.test(said), "names and words alone");
	setRelayProven(cwd, true);
	writeRelayGrant(makeRelayFolders(cwd), { id: newRelayId(), job: "gh-1", attempt: 0, expiresAt: Date.now() + 60_000, capMicros: null, providers: { anthropic: { key: "sk-ant-value", models: null } } });
	assert.deepEqual([parseRelayField(read()).due, parseRelayField(read()).jobs], [true, 1]);
	noteRelayAgreement(cwd, { agrees: false, relay: { calls: 2, meterCalls: 1, costMicros: 5, meterMicros: 1 }, wanted: 50, at: "2026-12-27T10:00:00.000Z" });
	assert.equal(parseRelayField(read()).apart, "2026-12-27");
});

test("the relay is asked once a minute at most, off the beat, and a beat says the last answer", async () => {
	const cwd = tempDir("pd-relay-host-");
	setRelayInstalled(cwd, true);
	let at = 1_000_000, asked = 0, answer = { state: "up", release: "5.9.0" };
	const read = telemetry(cwd, { now: () => at, ask: async () => { asked += 1; if (answer === null) throw new Error("gone"); return answer; } });
	read(); await settle(); read(); read(); await settle();
	assert.deepEqual([asked, parseRelayField(read()).state], [1, "up"]);
	answer = null;
	at += RELAY_ASK_MS;
	assert.equal(parseRelayField(read()).state, "up", "the beat does not wait");
	await settle();
	assert.deepEqual([asked, parseRelayField(read()).state, parseRelayField(read()).release], [2, "down", null]);
});

test("off, no egress policy and enforce are each their own word, and none of the first two asks anything", async () => {
	const cwd = tempDir("pd-relay-host-");
	setRelayInstalled(cwd, true);
	let asked = 0;
	const ask = async () => { asked += 1; return { state: "up" }; };
	const word = (over) => { const r = parseRelayField(telemetry(cwd, { ask, ...over })()); return [r.state, r.mode, r.due]; };
	assert.deepEqual(word({ setting: "off" }), ["off", "off", false]);
	assert.deepEqual(word({ serves: false }), ["no-policy", "count", false]);
	await settle();
	assert.equal(asked, 0);
	assert.deepEqual(word({ setting: "enforce" }), ["unasked", "enforce", true]);
	for (let i = 0; i < 2; i += 1) noteRelayAgreement(cwd, { agrees: true, relay: {}, wanted: 2, at: "2026-12-27T10:00:00.000Z" });
	assert.deepEqual(word({}), ["unasked", "enforce", false], "it moved on by itself");
	assert.deepEqual(word({ setting: "count" }), ["unasked", "count", true], "a person's word wins");
});

test("the port is asked as it is: this relay, something else, or nothing", async () => {
	const relay = createModelRelay({ folders: makeRelayFolders(tempDir("pd-relay-host-")), release: "5.9.0" });
	const other = createServer((_req, res) => res.end("hello"));
	const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
	const [port, otherPort] = [await listen(relay.server), await listen(other)];
	assert.deepEqual(await askRelayHere({ port }), { state: "up", release: "5.9.0" });
	assert.deepEqual(await askRelayHere({ port: otherPort }), { state: "other" });
	await relay.close();
	assert.deepEqual(await askRelayHere({ port }), { state: "down" });
	other.closeAllConnections();
	await new Promise((resolve) => other.close(resolve));
});

test("a row's text that no worker wrote is none, and what is not a word of ours is left out", () => {
	const good = { setting: "auto", state: "up", mode: "count", runs: 3, due: true, jobs: 2, release: "5.9.0", apart: null, main: "anthropic", providers: { anthropic: "relay" } };
	assert.deepEqual(parseRelayField(relayField(good)), good);
	assert.deepEqual(parseRelayField({ ...good, runs: 99, jobs: "2", release: "<b>", apart: "yesterday", providers: { anthropic: "relay", groq: "relay", "../x": "not-served", mistral: "because", google: "not-served" } }), { ...good, runs: 50, jobs: 0, release: null, providers: { anthropic: "relay", google: "not-served" } });
	for (const bad of ["", "{", "x".repeat(5_000), null, undefined, [], { ...good, setting: "on" }, { ...good, state: "fine" }, { ...good, mode: "auto" }, { ...good, runs: -1 }]) assert.equal(parseRelayField(bad), null);
	assert.equal(relayField({ ...good, state: "fine" }), "");
});
