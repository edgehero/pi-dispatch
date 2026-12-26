import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { test as nodeTest } from "node:test";
import { RELAY_TOKEN_RE, newRelayId, newRelayToken, relayTokenDigest } from "../src/model-relay-contract.mjs";
import { makeRelayFolders, readRelayCounts, readRelayGrant, removeRelayGrant, sweepRelayFiles, writeRelayGrant } from "../src/model-relay-files.mjs";
import { createModelRelay, makeFromThisHost } from "../src/model-relay-server.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const KEY = "sk-ant-real-key-that-stays-here";
/** Nothing here takes a second. A rule that breaks must fail its test, never leave it waiting. */
const test = (name, run) => nodeTest(name, { timeout: 20_000 }, run);
const until = async (met) => {
	for (let i = 0; !met(); i += 1) {
		assert.ok(i < 1000, `waited 5 seconds for ${met}`);
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
};
const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
const answer = (usage = { input_tokens: 1000, output_tokens: 100 }) => JSON.stringify({ type: "message", model: "claude-haiku-5-5", content: [{ type: "text", text: "hi" }], usage });

/** One call to the relay as any client makes it, with everything that came back. */
const call = (port, { path = "/anthropic/v1/messages", method = "POST", token, headers = {}, body = { model: "claude-haiku-5-5", max_tokens: 5 } } = {}) => new Promise((resolve, reject) => {
	const req = request({ host: "127.0.0.1", port, path, method, headers: { ...(token ? { "x-api-key": token } : {}), "content-type": "application/json", ...headers } }, (res) => {
		let text = "";
		res.on("data", (chunk) => { text += chunk; });
		res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text, word: res.headers["x-pi-dispatch-relay"] ?? null }));
		res.on("error", reject);
	});
	req.on("error", reject);
	req.end(method === "GET" ? undefined : typeof body === "string" ? body : JSON.stringify(body));
});

async function rig(t, { provider = (req, res) => { res.writeHead(200, { "content-type": "application/json", "set-cookie": "a=b" }); res.end(answer()); }, ...options } = {}) {
	const cwd = tempDir("pd-relay-");
	const seen = [];
	const upstream = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += chunk; });
		req.on("end", () => {
			seen.push({ url: req.url, headers: req.headers, body });
			provider(req, res, body);
		});
	});
	const at = `http://127.0.0.1:${await listen(upstream)}`;
	const folders = makeRelayFolders(cwd);
	const logs = [];
	const start = async () => {
		const relay = createModelRelay({ folders, log: (name, more) => logs.push(JSON.stringify([name, more])), origins: { anthropic: at, openai: at, openrouter: at }, env: {}, ...options });
		relays.push(relay);
		return { port: await listen(relay.server) };
	};
	const relays = [];
	const { port } = await start();
	t.after(async () => {
		for (const relay of relays) await relay.close();
		upstream.closeAllConnections();
		await new Promise((resolve) => upstream.close(resolve));
	});
	const id = newRelayId();
	const grant = (more = {}) => writeRelayGrant(folders, { id, job: "gh-1", attempt: 0, expiresAt: Date.now() + 60_000, capMicros: null, providers: { anthropic: { key: KEY, models: ["claude-haiku-5-5"] } }, ...more });
	return { cwd, folders, seen, logs, port, id, grant, start, counts: () => readRelayCounts(folders, id) };
}

test("a job's call goes on with the real key, its answer comes back, and what it used is counted; neither the key nor the token is written anywhere", async (t) => {
	const r = await rig(t);
	const token = r.grant();
	assert.match(token, RELAY_TOKEN_RE);
	const got = await call(r.port, { path: "/anthropic/v1/messages?beta=true", token, headers: { "anthropic-version": "2023-06-01", cookie: "x=y", "x-forwarded-for": "1.2.3.4", authorization: "Bearer sk-ant-someone-else", "accept-encoding": "gzip" } });
	assert.equal(got.status, 200);
	assert.equal(got.text, answer());
	assert.equal(got.headers["set-cookie"], undefined);
	assert.equal(r.seen[0].url, "/v1/messages?beta=true");
	assert.equal(r.seen[0].headers["x-api-key"], KEY);
	assert.equal(r.seen[0].headers["anthropic-version"], "2023-06-01");
	assert.equal(r.seen[0].headers["accept-encoding"], "identity");
	for (const gone of ["authorization", "cookie", "x-forwarded-for"]) assert.equal(r.seen[0].headers[gone], undefined, gone);
	assert.deepEqual(r.counts(), { version: 1, id: r.id, calls: 1, open: 0, unread: 0, unpriced: 0, input: 1000, output: 100, cacheRead: 0, cacheWrite: 0, costMicros: 150, refused: {} });
	const written = readdirSync(r.folders.counts).map((name) => readFileSync(join(r.folders.counts, name), "utf8")).join("") + r.logs.join("") + JSON.stringify(got);
	assert.ok(!written.includes(KEY) && !written.includes(token) && !readdirSync(r.folders.grants).join().includes(token));
	assert.equal(statSync(join(r.folders.grants, `${relayTokenDigest(token)}.json`)).mode & 0o777, 0o600);
	assert.ok(!readFileSync(join(r.folders.grants, `${relayTokenDigest(token)}.json`), "utf8").includes(token));
});

test("OpenAI and OpenRouter get the key as a bearer, and a client that sends the token that way is taken too", async (t) => {
	const r = await rig(t, { provider: (req, res) => { res.writeHead(200, { "content-type": "text/event-stream" }); res.end(`data: ${JSON.stringify({ type: "response.completed", response: { usage: { input_tokens: 10, output_tokens: 1 } } })}\n\n`); } });
	const token = r.grant({ providers: { openai: { key: "sk-openai-real", models: null }, openrouter: { key: "sk-or-real-key", models: null } } });
	const bearer = { authorization: `Bearer ${token}` };
	assert.equal((await call(r.port, { path: "/openai/v1/responses", headers: bearer, body: { model: "gpt-5.5", stream: true } })).status, 200);
	assert.equal((await call(r.port, { path: "/openrouter/api/v1/chat/completions", headers: bearer, body: { model: "openai/gpt-5.5" } })).status, 200);
	assert.deepEqual(r.seen.map((row) => row.headers.authorization), ["Bearer sk-openai-real", "Bearer sk-or-real-key"]);
	assert.equal(r.counts().calls, 2);
	assert.equal(r.counts().unread, 1, "the second answer does not say what it used in the form its route has");
});

test("what it refuses, each with its word, none of it sent on, and a job's refusals counted", async (t) => {
	const r = await rig(t);
	const token = r.grant();
	const words = async (more) => { const got = await call(r.port, { token, ...more }); return [got.status, got.word]; };
	assert.deepEqual(await words({ token: null }), [401, "token-unknown"]);
	assert.deepEqual(await words({ token: newRelayToken() }), [401, "token-unknown"]);
	assert.deepEqual(await words({ token: KEY }), [401, "token-unknown"], "the real key opens nothing here");
	assert.deepEqual(await words({ path: "/openai/v1/responses" }), [403, "provider-not-granted"]);
	assert.deepEqual(await words({ body: { model: "claude-opus-5-5" } }), [403, "model-not-granted"]);
	assert.deepEqual(await words({ body: { model: "claude-haiku-5-5", models: ["claude-haiku-5-5", "claude-opus-5-5"] } }), [403, "model-not-granted"]);
	assert.deepEqual(await words({ body: {} }), [403, "model-not-granted"]);
	assert.deepEqual(await words({ body: { model: { id: "claude-haiku-5-5" } } }), [403, "model-not-granted"]);
	assert.deepEqual(await words({ body: "{" }), [400, "request-unreadable"]);
	assert.deepEqual(await words({ body: { model: "claude-haiku-5-5", background: true } }), [403, "route-not-served"]);
	for (const path of ["/anthropic/v1/files", "/anthropic/v1/messages/batches", "/anthropic/v1/messages/../files", "/anthropic//v1/messages", "/v1/messages", "/constructor/v1/messages", "/anthropic/v1/messages?x=http://a", "http://evil.example/v1/messages"]) assert.deepEqual(await words({ path }), [403, "route-not-served"], path);
	assert.deepEqual(await words({ method: "GET", path: "/anthropic/v1/messages" }), [403, "route-not-served"]);
	assert.equal(r.seen.length, 0);
	assert.equal(r.counts().calls, 0);
	assert.deepEqual(r.counts().refused, { "provider-not-granted": 1, "model-not-granted": 4, "request-unreadable": 1, "route-not-served": 10 });
	assert.equal(r.logs.filter((line) => line.includes("route-not-served")).length, 1, "a job cannot fill the log");
});

test("a token ends when the worker takes its grant away, and at its own time; the next one of the same attempt goes on with the counts", async (t) => {
	let clock = Date.now();
	const r = await rig(t, { now: () => clock });
	const first = r.grant();
	assert.equal((await call(r.port, { token: first })).status, 200);
	removeRelayGrant(r.folders, first);
	assert.deepEqual([(await call(r.port, { token: first })).word, r.seen.length], ["token-unknown", 1]);
	const second = r.grant();
	assert.notEqual(second, first);
	assert.equal((await call(r.port, { token: second })).status, 200);
	assert.equal(r.counts().calls, 2);
	clock += 61_000;
	assert.equal((await call(r.port, { token: second })).word, "token-expired");
});

test("a request over the bound, and more at once than a job may have, are refused, and what they held is given back", async (t) => {
	const waiting = [];
	const r = await rig(t, { limits: { body: 2000, jobHeld: 3000, held: 10_000, jobRequests: 2, requests: 10 }, provider: (req, res) => waiting.push(() => { res.writeHead(200, { "content-type": "application/json" }); res.end(answer()); }) });
	const token = r.grant();
	const sized = (n) => ({ model: "claude-haiku-5-5", pad: "x".repeat(n) });
	assert.equal((await call(r.port, { token, body: sized(2500) }).catch(() => ({ word: "request-too-large" }))).word, "request-too-large");
	const open = [call(r.port, { token, body: sized(1700) }), call(r.port, { token, body: sized(100) })];
	await until(() => waiting.length >= 2);
	assert.equal((await call(r.port, { token })).word, "relay-busy");
	for (const go of waiting.splice(0)) go();
	assert.deepEqual((await Promise.all(open)).map((got) => got.status), [200, 200]);
	const after = call(r.port, { token, body: sized(1700) });
	await until(() => waiting.length >= 1);
	waiting.pop()();
	assert.equal((await after).status, 200);
});

test("a provider's refusal comes back as it is, one that cannot be reached is a 502 with our own words, and a job that hangs up is counted as not read", async (t) => {
	let mode = "refuse";
	const r = await rig(t, { provider: (req, res) => {
		if (mode === "refuse") { res.writeHead(429, { "content-type": "application/json", "retry-after": "7" }); return res.end('{"type":"error"}'); }
		if (mode === "break") return void req.socket.destroy();
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write(`data: ${JSON.stringify({ type: "ping" })}\n\n`);
	} });
	const token = r.grant();
	const refused = await call(r.port, { token });
	assert.deepEqual([refused.status, refused.headers["retry-after"], refused.text], [429, "7", '{"type":"error"}']);
	assert.deepEqual([r.counts().calls, r.counts().unread], [1, 0], "a refused call used nothing");
	mode = "break";
	const broken = await call(r.port, { token });
	assert.deepEqual([broken.status, broken.word], [502, "provider-unreachable"]);
	assert.ok(!broken.text.includes("127.0.0.1"));
	mode = "hang";
	await new Promise((resolve) => {
		const req = request({ host: "127.0.0.1", port: r.port, path: "/anthropic/v1/messages", method: "POST", headers: { "x-api-key": token } }, (res) => res.once("data", () => { req.destroy(); resolve(); }));
		req.on("error", () => {});
		req.end(JSON.stringify({ model: "claude-haiku-5-5" }));
	});
	await until(() => r.counts().open === 0);
	assert.deepEqual([r.counts().calls, r.counts().unread, r.counts().costMicros], [3, 1, 0]);
});

test("counting tokens is free and no call; a relay that starts again goes on with the counts, and what was open then is not read", async (t) => {
	const r = await rig(t);
	const token = r.grant();
	assert.equal((await call(r.port, { token, path: "/anthropic/v1/messages/count_tokens" })).status, 200);
	assert.equal(r.counts(), null);
	assert.equal((await call(r.port, { token })).status, 200);
	const path = join(r.folders.counts, `${r.id}.json`);
	writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), open: 2 }));
	const again = await r.start();
	assert.equal((await call(again.port, { token })).status, 200);
	assert.deepEqual([r.counts().calls, r.counts().open, r.counts().unread], [2, 0, 2]);
});

test("the worker can ask whether it answers, and whether it reads the grant it wrote", async (t) => {
	const r = await rig(t);
	const token = r.grant();
	assert.deepEqual(JSON.parse((await call(r.port, { method: "GET", path: "/health" })).text), { relay: "pi-dispatch", version: 1 });
	assert.deepEqual(JSON.parse((await call(r.port, { method: "GET", path: "/grant", token })).text), { id: r.id, providers: ["anthropic"] });
	assert.equal((await call(r.port, { method: "GET", path: "/grant" })).status, 401);
});

test("only this machine and its container bridges may connect", async (t) => {
	const from = makeFromThisHost({ interfaces: () => ({ lo: [{ address: "127.0.0.1", family: "IPv4", cidr: "127.0.0.1/8" }], eth0: [{ address: "192.168.1.20", family: "IPv4", cidr: "192.168.1.20/24" }], docker0: [{ address: "172.17.0.1", family: "IPv4", cidr: "172.17.0.1/16" }] }) });
	assert.deepEqual(["127.0.0.1", "::1", "192.168.1.20", "::ffff:172.17.0.9", "192.168.1.21", "10.0.0.4", "2001:db8::1", undefined].map(from), [true, true, true, true, false, false, false, false]);
	const r = await rig(t, { fromThisHost: () => false });
	await assert.rejects(call(r.port, { token: r.grant() }));
	assert.equal(r.seen.length, 0);
});

test("a grant that is not whole, is a link or names what the relay does not know opens nothing, and is not written either", async (t) => {
	const r = await rig(t);
	for (const more of [{ providers: {} }, { providers: { mistral: { key: "0123456789", models: null } } }, { providers: { anthropic: { key: "short", models: null } } }, { providers: { anthropic: { key: newRelayToken(), models: null } } }, { expiresAt: -1 }, { id: "../x" }, { providers: { anthropic: { key: KEY, models: null, more: 1 } } }]) assert.throws(() => r.grant(more), /would refuse/);
	const token = r.grant();
	const path = join(r.folders.grants, `${relayTokenDigest(token)}.json`);
	const other = newRelayToken();
	symlinkSync(path, join(r.folders.grants, `${relayTokenDigest(other)}.json`));
	assert.equal(readRelayGrant(r.folders, other), null);
	writeFileSync(path, readFileSync(path, "utf8").slice(0, -20));
	assert.equal(readRelayGrant(r.folders, token), null);
});

test("the sweep takes every grant and count but those of attempts that go on, and a grant past its end whoever holds it", async (t) => {
	const r = await rig(t);
	const kept = r.grant();
	const late = r.grant({ expiresAt: Date.now() - 1 });
	const other = r.grant({ id: newRelayId() });
	writeFileSync(join(r.folders.grants, ".x.json.1.tmp"), KEY);
	writeFileSync(join(r.folders.grants, "note.txt"), "a person's");
	assert.deepEqual(sweepRelayFiles(r.folders, { keep: new Set([r.id]) }), { removed: 2, failed: 0 });
	assert.deepEqual([kept, late, other].map((token) => readRelayGrant(r.folders, token) !== null), [true, false, false]);
	assert.deepEqual(readdirSync(r.folders.grants).sort(), [`${relayTokenDigest(kept)}.json`, "note.txt"].sort());
});
