import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { RELAY_CALL_HEADER as WORKER_CALL_HEADER, RELAY_PROVIDERS, RELAY_REFUSALS, RELAY_REFUSAL_TEXT, RELAY_TOKEN_RE as WORKER_TOKEN_RE } from "../../../worker/src/model-relay-contract.mjs";
import { parseCredentialDrop } from "../src/credential-refresh.mjs";
import { tempDir } from "../../../worker/test/helpers/temp-dir.mjs";
import { verifyModelRelay } from "./fixtures/model-relay-smoke.mjs";
import { createJobModelRuntime, loadPiAuthStorage } from "../src/model-runtime.mjs";
import { classifyStopReason, loadRetryPredicate, relayKeptIt, relayRefusal } from "../src/outcome.mjs";
import { installProviderFailureObserver } from "../src/provider-failure.mjs";
import { resolvePiAiCompat } from "../src/usage-meter.mjs";
import { RELAY_CALL_HEADER, RELAY_ORIGINS, RELAY_TOKEN_RE, installModelRelay, parseModelRelay } from "../src/model-relay.mjs";

const TOKEN = `pdr_${"a".repeat(43)}`;
const NEXT = `pdr_${"b".repeat(43)}`;
const URL_ = "http://host.docker.internal:7791";
const env = (providers = ["anthropic", "openai", "openrouter"]) => ({ PI_JOB_MODEL_RELAY: JSON.stringify({ url: URL_, providers }) });
const world = ({ providers, newest = () => null, pin = true } = {}) => {
	const seen = [];
	const real = async (input, init) => { seen.push({ url: String(input?.url ?? input), ...init }); return new Response("{}"); };
	const target = { fetch: real };
	assert.equal(installModelRelay({ env: env(providers), target, newest, pin }), true);
	return { target, seen, real };
};

test("the runner and the worker agree on each provider's address and on a token's form", () => {
	assert.deepEqual(RELAY_ORIGINS, Object.fromEntries(Object.entries(RELAY_PROVIDERS).map(([name, row]) => [name, row.origin])));
	assert.equal(String(RELAY_TOKEN_RE), String(WORKER_TOKEN_RE));
});

test("a call that carries a relay token goes to the relay, whatever form it is asked in, and nothing else of it changes", async () => {
	const { target, seen } = world();
	const signal = new AbortController().signal;
	await target.fetch("https://api.anthropic.com/v1/messages?beta=true", { method: "POST", headers: { "X-Api-Key": TOKEN, "anthropic-version": "2023-06-01" }, body: "{}", signal });
	await target.fetch(new URL("https://api.openai.com/v1/responses"), { method: "POST", headers: new Headers({ authorization: `Bearer ${TOKEN}` }), body: "{}" });
	await target.fetch(new Request("https://openrouter.ai/api/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: '{"a":1}' }));
	assert.deepEqual(seen.map((row) => row.url), [`${URL_}/anthropic/v1/messages?beta=true`, `${URL_}/openai/v1/responses`, `${URL_}/openrouter/api/v1/chat/completions`]);
	assert.deepEqual([seen[0].headers["x-api-key"], seen[0].headers["anthropic-version"], seen[0].body, seen[0].signal], [TOKEN, "2023-06-01", "{}", signal]);
	assert.equal(seen[1].headers.authorization, `Bearer ${TOKEN}`);
	assert.deepEqual([RELAY_CALL_HEADER, ...seen.map((row) => row.headers[RELAY_CALL_HEADER])], [WORKER_CALL_HEADER, "1", "1", "1"], "so the relay can tell pi's calls from another program's");
	assert.deepEqual([seen[2].method, Buffer.from(seen[2].body).toString()], ["POST", '{"a":1}']);
});

test("a call with another key, to another address or to a provider this job has no grant for goes where it was going", async () => {
	const { target, seen } = world({ providers: ["anthropic"] });
	const calls = [["https://api.anthropic.com/v1/messages", { headers: { "x-api-key": "sk-ant-of-the-person" } }], ["https://api.anthropic.com/v1/messages", undefined], ["https://api.openai.com/v1/responses", { headers: { authorization: `Bearer ${TOKEN}` } }], ["https://api.anthropic.com.evil.example/v1/messages", { headers: { "x-api-key": TOKEN } }], ["http://api.anthropic.com/v1/messages", { headers: { "x-api-key": TOKEN } }], ["/relative", undefined]];
	for (const [url, init] of calls) await target.fetch(url, init);
	assert.deepEqual(seen.map((row) => row.url), calls.map(([url]) => url));
	assert.ok(seen.every((row) => new Headers(row.headers).get(RELAY_CALL_HEADER) === null), "a call that is not the relay's says nothing of one");
});

test("a job that waited sends the token it has now, also from a client that was built with the first", async () => {
	let token = null;
	const { target, seen } = world({ newest: () => token });
	const send = () => target.fetch("https://api.anthropic.com/v1/messages", { headers: { "x-api-key": TOKEN } });
	await send();
	token = NEXT;
	await send();
	assert.deepEqual(seen.map((row) => row.headers["x-api-key"]), [TOKEN, NEXT]);
	assert.deepEqual(parseCredentialDrop(JSON.stringify({ v: 1, seq: 1, relay: { token: NEXT } })).relay, { token: NEXT });
	assert.equal(parseCredentialDrop(JSON.stringify({ v: 1, seq: 1, relay: { token: "sk-real" } })), null);
	assert.equal(Object.hasOwn(parseCredentialDrop(JSON.stringify({ v: 1, seq: 1 })), "relay"), false);
});

test("pi's CLI replaces fetch as it starts, and a wrapper may call the one before it: both still end at the relay, once", async () => {
	const { target, seen } = world();
	const init = { headers: { "x-api-key": TOKEN } };
	const theirs = [];
	target.fetch = async (input) => { theirs.push(String(input)); return new Response("{}"); };
	await target.fetch("https://api.anthropic.com/v1/messages", init);
	assert.deepEqual([theirs, seen.length], [[`${URL_}/anthropic/v1/messages`], 0]);
	const before = target.fetch;
	target.fetch = (...args) => before(...args);
	await target.fetch("https://api.anthropic.com/v1/messages", init);
	assert.deepEqual(theirs.slice(1), [`${URL_}/anthropic/v1/messages`]);
	target.fetch = before;
	assert.equal(target.fetch, before, "put back, it is the same one");
});

test("in a script that uses pi, a fetch it sets itself is the one it finds there", async () => {
	const { target } = world({ pin: false });
	const fake = async () => new Response("{}");
	target.fetch = fake;
	assert.equal(target.fetch, fake);
});

test("a job with no relay keeps its fetch, and a value the worker does not write ends the job before a call", () => {
	const target = { fetch: () => {} };
	const { fetch } = target;
	assert.equal(installModelRelay({ env: {}, target }), false);
	assert.equal(target.fetch, fetch);
	for (const value of ["{", "null", "[]", '{"url":"http://a:1"}', '{"url":"https://a:1","providers":["anthropic"]}', '{"url":"http://a:1/x","providers":["anthropic"]}', '{"url":"http://a:1","providers":[]}', '{"url":"http://a:1","providers":["mistral"]}', '{"url":"http://a:1","providers":["constructor"]}']) assert.throws(() => parseModelRelay(value), /PI_JOB_MODEL_RELAY/, value);
});

test("pi itself, with a job's token under the key's variable, calls the relay on every api of a relayed provider, and no address of the model changes", async (t) => {
	const { target, seen } = world();
	const real = Object.getOwnPropertyDescriptor(globalThis, "fetch");
	Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: target.fetch });
	const names = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"];
	const before = names.map((name) => process.env[name]);
	for (const name of names) process.env[name] = TOKEN;
	t.after(() => {
		Object.defineProperty(globalThis, "fetch", real);
		names.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; });
	});
	const runtime = await createJobModelRuntime({ ModelRuntime, AuthStorage: await loadPiAuthStorage(), agentDir: "/nonexistent", modelsPath: null });
	const context = { messages: [{ role: "user", content: [{ type: "text", text: "hi" }], timestamp: 0 }] };
	for (const [provider, id, path] of [["anthropic", "claude-haiku-5-5", "/anthropic/v1/messages"], ["openai", "gpt-5.5", "/openai/v1/responses"], ["openrouter", "openai/gpt-5.5", "/openrouter/api/v1/chat/completions"]]) {
		seen.length = 0;
		const model = runtime.getModel(provider, id);
		assert.equal(new URL(model.baseUrl).origin, RELAY_ORIGINS[provider]);
		await (await runtime.streamSimple(model, context, { maxRetries: 0 })).result();
		assert.ok(seen.length > 0, provider);
		assert.equal(new URL(seen[0].url).pathname, path);
		assert.ok(JSON.stringify(seen[0].headers).includes(TOKEN));
	}
});

test("each refusal of the relay, as pi reports it on every api, ends the run as what it is and never as the provider's", async (t) => {
	let word;
	const real = Object.getOwnPropertyDescriptor(globalThis, "fetch");
	Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: async () => new Response(JSON.stringify({ type: "error", error: { type: `model-relay-${word}`, message: RELAY_REFUSAL_TEXT[word] } }), { status: RELAY_REFUSALS[word], headers: { "content-type": "application/json", "x-pi-dispatch-relay": word } }) });
	const names = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"];
	const before = names.map((name) => process.env[name]);
	for (const name of names) process.env[name] = TOKEN;
	t.after(() => {
		Object.defineProperty(globalThis, "fetch", real);
		names.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; });
	});
	const isRetryable = await loadRetryPredicate({ candidates: resolvePiAiCompat() });
	const runtime = await createJobModelRuntime({ ModelRuntime, AuthStorage: await loadPiAuthStorage(), agentDir: "/nonexistent", modelsPath: null });
	const context = { messages: [{ role: "user", content: [{ type: "text", text: "hi" }], timestamp: 0 }] };
	const observer = installProviderFailureObserver({ ModelRuntime });
	t.after(() => observer.uninstall());
	for (word of Object.keys(RELAY_REFUSALS)) {
		for (const [provider, id] of [["anthropic", "claude-haiku-5-5"], ["openai", "gpt-5.5"], ["openrouter", "openai/gpt-5.5"]]) {
			const terminal = await (await runtime.streamSimple(runtime.getModel(provider, id), context, { maxRetries: 0 })).result();
			const said = classifyStopReason(terminal, isRetryable);
			const passes = ["relay-busy", "provider-unreachable"].includes(word);
			const wanted = word === "over-cap" ? { code: 2, reason: "cost-cap", why: "over-cap" } : { code: passes ? 1 : 2, reason: passes ? "error" : "model-relay-refused", message: terminal.errorMessage };
			assert.deepEqual(said, wanted, `${word} on ${provider}`);
			assert.equal(isRetryable(terminal), passes, `${word} on ${provider}: pi tries it again itself`);
			// The relay's own answer is no evidence about the provider: no model is set aside, and no plan's credit is closed.
			assert.deepEqual([observer.failure(terminal), observer.measured(terminal)], [null, { connection: true }], `${word} on ${provider}`);
			assert.equal("providerFailure" in observer.exitFields(said, terminal) || "providerRefusal" in observer.exitFields(said, terminal), false, `${word} on ${provider}`);
			assert.equal(relayKeptIt(terminal), word !== "provider-unreachable", `${word} on ${provider}`);
		}
	}
	for (const errorMessage of ['500 upstream said {"type":"model-relay-over-cap"}', '403 {"type":"error","error":{"type":"permission_error","message":"model-relay-over-cap"}}', undefined]) assert.equal(relayRefusal({ errorMessage }), null);
});

test("a whole job of this runner sends its model calls to the relay, and the image's check runs the same proof", async () => {
	await verifyModelRelay(tempDir("pd-model-relay-smoke-"), { ownProcesses: true });
	const script = readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8");
	assert.match(script, /\n\t\t\tmodelRelay\)[\s\S]*?--network none[\s\S]*?\/fixtures\/model-relay-smoke\.mjs[\s\S]*?'\^model relay capability holds\$'/);
});
