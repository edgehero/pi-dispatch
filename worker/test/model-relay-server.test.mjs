import assert from "node:assert/strict";
import { chmodSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { test as nodeTest } from "node:test";
import { getBuiltinModel } from "@earendil-works/pi-ai/providers/all";
import { relayCallBound } from "../src/model-relay-cap.mjs";
import { RELAY_REPLIES_KEPT, RELAY_CALL_HEADER, RELAY_TOKEN_RE, emptyRelayCounts, newRelayId, newRelayToken, relayTokenDigest } from "../src/model-relay-contract.mjs";
import { makeRelayFolders, readRelayCounts, readRelayGrant, relayPlace, removeRelayGrant, sweepRelayFiles, writeRelayCounts, writeRelayGrant } from "../src/model-relay-files.mjs";
import { createModelRelay, makeFromThisHost, readableShape } from "../src/model-relay-server.mjs";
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
	req.end(method === "GET" ? undefined : typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
});

async function rig(t, { provider = (req, res) => { res.writeHead(200, { "content-type": "application/json", "set-cookie": "a=b", "X-Pi-Dispatch-Relay": "over-cap" }); res.end(answer()); }, ...options } = {}) {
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
	assert.equal(got.headers["x-pi-dispatch-relay"], undefined, "only the relay speaks for itself");
	assert.equal(r.seen[0].url, "/v1/messages?beta=true");
	assert.equal(r.seen[0].headers["x-api-key"], KEY);
	assert.equal(r.seen[0].headers["anthropic-version"], "2023-06-01");
	assert.equal(r.seen[0].headers["accept-encoding"], "identity");
	for (const gone of ["authorization", "cookie", "x-forwarded-for"]) assert.equal(r.seen[0].headers[gone], undefined, gone);
	assert.deepEqual(r.counts(), { version: 1, id: r.id, calls: 1, failed: 0, open: 0, unread: 0, unpriced: 0, cut: 0, outside: 1, outsideMicros: 150, input: 1000, output: 100, cacheRead: 0, cacheWrite: 0, costMicros: 150, chargedMicros: 0, replies: {}, refused: {} });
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
	assert.deepEqual(JSON.parse((await call(r.port, { method: "GET", path: "/health" })).text), { relay: "pi-dispatch", version: 1, place: relayPlace(r.folders) });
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

test("a worker's start takes the grants of one that died, a grant past its end and a write's leftovers, and leaves a running worker's and what is not its own", async (t) => {
	const r = await rig(t);
	const kept = r.grant();
	const late = r.grant({ expiresAt: Date.now() - 1 });
	const written = (owner) => writeRelayGrant(r.folders, { id: newRelayId(), job: "gh-2", expiresAt: Date.now() + 60_000, providers: { anthropic: { key: KEY, models: null } } }, { owner });
	const [dead, reused, unsaid] = [{ pid: 11, start: "a" }, { pid: 12, start: "a" }, { pid: 13, start: "a" }].map(written);
	const identity = (pid) => ({ 11: { alive: false, start: null }, 12: { alive: true, start: "b" }, 13: { alive: true, start: null } })[pid] ?? { alive: true, start: null };
	// Each file's date is set by the test: the disk's own clock need not be the one the program reads.
	const age = (path, at = new Date(0)) => utimesSync(path, at, at);
	for (const name of [".x.json.1.tmp", ".y.json.1.tmp"]) writeFileSync(join(r.folders.grants, name), KEY);
	age(join(r.folders.grants, ".x.json.1.tmp"));
	age(join(r.folders.grants, ".y.json.1.tmp"), new Date(Date.now()));
	writeFileSync(join(r.folders.grants, "note.txt"), "a person's");
	const [old, recent] = [newRelayId(), newRelayId()];
	for (const id of [old, recent]) writeRelayCounts(r.folders, emptyRelayCounts(id));
	age(join(r.folders.counts, `${old}.json`));
	age(join(r.folders.counts, `${recent}.json`), new Date(Date.now()));
	assert.deepEqual(sweepRelayFiles(r.folders, { identity }), { removed: 3, failed: 0 });
	assert.deepEqual([kept, late, dead, reused, unsaid].map((token) => readRelayGrant(r.folders, token) !== null), [true, false, false, false, true]);
	assert.deepEqual(readdirSync(r.folders.grants).sort(), [".y.json.1.tmp", `${relayTokenDigest(kept)}.json`, `${relayTokenDigest(unsaid)}.json`, "note.txt"].sort());
	assert.deepEqual(readdirSync(r.folders.counts), [`${recent}.json`]);
});

const HAIKU = getBuiltinModel("anthropic", "claude-haiku-5-5").cost;
const asked = { model: "claude-haiku-5-5", max_tokens: 100, messages: [{ role: "user", content: "hi" }] };
/** What the relay holds for `asked` while it is under way. */
const ASKED_BOUND = relayCallBound({ provider: "anthropic", usage: "anthropic", model: asked.model, body: asked, bytes: Buffer.byteLength(JSON.stringify(asked)) }).micros;
const ASKED_COST = Math.ceil(1000 * HAIKU.input + 100 * HAIKU.output);

test("a grant with a cap: a call that could pass it is refused before it is sent, and one without a cap is only counted", async (t) => {
	const r = await rig(t);
	const token = r.grant({ capMicros: ASKED_BOUND - 1 });
	const no = await call(r.port, { token, body: asked });
	assert.deepEqual([no.status, no.word, r.seen.length], [403, "over-cap", 0]);
	assert.deepEqual([r.counts().calls, r.counts().chargedMicros, r.counts().refused], [0, 0, { "over-cap": 1 }]);
	assert.equal((await call(r.port, { token: r.grant({ capMicros: null }), body: asked })).status, 200);
	assert.deepEqual([r.counts().costMicros, r.counts().chargedMicros], [ASKED_COST, 0]);
});

test("what calls cost adds up to the cap, a call at the most it can cost while it is under way, and that is on disk before it leaves", async (t) => {
	const held = [];
	const r = await rig(t, { provider: (req, res) => {
		held.push(r.counts().chargedMicros);
		res.writeHead(200, { "content-type": "application/json" });
		res.end(answer());
	} });
	const cap = 2 * ASKED_COST + ASKED_BOUND;
	const token = r.grant({ capMicros: cap });
	const words = [];
	for (let i = 0; i < 4; i += 1) words.push((await call(r.port, { token, body: asked })).word);
	assert.deepEqual(words, [null, null, null, "over-cap"]);
	assert.deepEqual(held, [ASKED_BOUND, ASKED_COST + ASKED_BOUND, 2 * ASKED_COST + ASKED_BOUND]);
	assert.equal(r.counts().chargedMicros, 3 * ASKED_COST);
	// A relay that starts again has forgotten nothing.
	const again = await r.start();
	assert.equal((await call(again.port, { token, body: asked })).word, "over-cap");
});

test("a call that fits but for others under way waits for them, and is refused only where their end leaves no room", async (t) => {
	const waiting = [];
	const r = await rig(t, { provider: (req, res) => waiting.push(res) });
	const end = (usage) => {
		const res = waiting.shift();
		res.writeHead(200, { "content-type": "application/json" });
		res.end(answer(usage));
	};
	const token = r.grant({ capMicros: ASKED_BOUND + ASKED_COST });
	const first = call(r.port, { token, body: asked });
	await until(() => waiting.length === 1);
	let done = 0;
	const others = [1, 2].map(() => call(r.port, { token, body: asked }).finally(() => { done += 1; }));
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.deepEqual([waiting.length, done], [1, 0], "neither sent nor refused");
	end();
	assert.equal((await first).status, 200);
	await until(() => waiting.length === 1);
	end();
	assert.deepEqual((await Promise.all(others)).map((one) => one.word).toSorted(), [null, "over-cap"].toSorted());
	assert.equal(r.counts().chargedMicros, 2 * ASKED_COST);
});

test("whoever waits and goes away takes nothing with it", async (t) => {
	const waiting = [];
	const r = await rig(t, { provider: (req, res) => waiting.push(res) });
	const token = r.grant({ capMicros: ASKED_BOUND });
	const first = call(r.port, { token, body: asked });
	await until(() => waiting.length === 1);
	const left = request({ host: "127.0.0.1", port: r.port, path: "/anthropic/v1/messages", method: "POST", headers: { "x-api-key": token } });
	left.on("error", () => {});
	left.end(JSON.stringify(asked));
	await new Promise((resolve) => setTimeout(resolve, 100));
	left.destroy();
	await new Promise((resolve) => setTimeout(resolve, 100));
	waiting[0].writeHead(500);
	waiting[0].end("{}");
	assert.equal((await first).status, 500);
	await until(() => r.counts().open === 0);
	assert.deepEqual([r.counts().chargedMicros, r.counts().calls, r.counts().failed, r.counts().refused], [0, 1, 1, {}], "a refused call bills nothing");
	assert.equal(waiting.length, 1);
});

test("a call cut off counts all it could still have written, one that did not say what it used its whole bound, and one that ended is not cut off by whoever leaves", async (t) => {
	const start = `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { model: asked.model, usage: { input_tokens: 1000, output_tokens: 1 } } })}\n\n`;
	const stop = `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 100 } })}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n`;
	let text = start;
	const r = await rig(t, { provider: (req, res) => {
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write(text === "" ? "event: ping\ndata: {}\n\n" : text);
	} });
	const token = r.grant({ capMicros: 1_000_000_000 });
	const leave = () => new Promise((resolve) => {
		const req = request({ host: "127.0.0.1", port: r.port, path: "/anthropic/v1/messages", method: "POST", headers: { "x-api-key": token } }, (res) => res.once("data", () => {
			req.destroy();
			resolve();
		}));
		req.on("error", () => {});
		req.end(JSON.stringify({ ...asked, stream: true }));
	});
	const streamed = Buffer.byteLength(JSON.stringify({ ...asked, stream: true }));
	const wanted = [[start, ASKED_COST], ["", relayCallBound({ provider: "anthropic", usage: "anthropic", model: asked.model, body: asked, bytes: streamed }).micros], [start + stop, ASKED_COST]];
	let before = 0;
	let calls = 0;
	for (const [sent, cost] of wanted) {
		text = sent;
		await leave();
		calls += 1;
		await until(() => r.counts().open === 0 && r.counts().calls === calls);
		assert.equal(r.counts().chargedMicros - before, cost, JSON.stringify(sent.slice(-40)));
		before = r.counts().chargedMicros;
	}
	assert.deepEqual([r.counts().unread, r.counts().cut], [1, 1]);
});

test("a call given up before the provider said anything may still be billed, so it counts as not read, with its whole bound", async (t) => {
	let arrived;
	const there = new Promise((resolve) => { arrived = resolve; });
	const r = await rig(t, { provider: () => arrived() });
	const token = r.grant({ capMicros: 1_000_000_000 });
	const req = request({ host: "127.0.0.1", port: r.port, path: "/anthropic/v1/messages", method: "POST", headers: { "x-api-key": token } });
	req.on("error", () => {});
	const text = JSON.stringify(asked);
	req.end(text);
	await there;
	req.destroy();
	for (let i = 0; i < 200 && r.counts().open > 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
	const { calls, open, unread, failed, chargedMicros } = r.counts();
	assert.deepEqual({ calls, open, unread, failed, chargedMicros }, { calls: 1, open: 0, unread: 1, failed: 0, chargedMicros: relayCallBound({ provider: "anthropic", usage: "anthropic", model: asked.model, body: asked, bytes: Buffer.byteLength(text) }).micros });
});

test("a model a request names to fall back on is one the job may use, or the call is refused", async (t) => {
	const r = await rig(t);
	const token = r.grant();
	const refused = await call(r.port, { token, body: { ...asked, fallbacks: [{ model: "claude-opus-5" }] } });
	assert.deepEqual([refused.word, r.seen.length], ["model-not-granted", 0]);
	assert.equal((await call(r.port, { token, body: { ...asked, fallbacks: [{}] } })).word, "model-not-granted");
	assert.equal((await call(r.port, { token, body: { ...asked, fallbacks: [{ model: asked.model }] } })).status, 200);
});

test("a call pi did not make is counted apart, with what it cost, and the mark that tells them is not passed on", async (t) => {
	let status = 200;
	const r = await rig(t, { provider: (req, res) => { res.writeHead(status, { "content-type": "application/json" }); res.end(answer()); } });
	const token = r.grant();
	const pi = { [RELAY_CALL_HEADER]: "1" };
	await call(r.port, { token, body: asked, headers: pi });
	await call(r.port, { token, body: asked });
	status = 400;
	await call(r.port, { token, body: asked });
	const { calls, failed, outside, outsideMicros, costMicros } = r.counts();
	assert.deepEqual({ calls, failed, outside, outsideMicros, costMicros }, { calls: 3, failed: 1, outside: 1, outsideMicros: ASKED_COST, costMicros: 2 * ASKED_COST });
	assert.ok(r.seen.every((row) => row.headers[RELAY_CALL_HEADER] === undefined));
});

/** A request sent in parts: `more(text)` and `end(text)`, and `answered` for what came back, null where the connection was cut. */
const slowCall = (port, token) => {
	let resolve;
	const answered = new Promise((done) => { resolve = done; });
	const req = request({ host: "127.0.0.1", port, path: "/anthropic/v1/messages", method: "POST", headers: { "x-api-key": token, "content-type": "application/json" } }, (res) => {
		res.resume();
		resolve({ status: res.statusCode, word: res.headers["x-pi-dispatch-relay"] ?? null });
	});
	req.on("error", () => resolve(null));
	req.flushHeaders();
	return { more: (text) => req.write(text), end: (text) => req.end(text), answered };
};

test("a job that goes on sending after it was refused takes no room from another", async (t) => {
	const r = await rig(t, { limits: { body: 2_000, jobHeld: 3_000, held: 4_000, jobRequests: 8, requests: 20 } });
	const flood = r.grant({ id: newRelayId() });
	const token = r.grant();
	const sent = Array.from({ length: 6 }, () => slowCall(r.port, flood));
	for (const one of sent) one.more("x".repeat(2_500));
	const words = (await Promise.all(sent.map((one) => one.answered))).map((got) => got?.word ?? "cut");
	assert.ok(words.includes("request-too-large") || words.includes("relay-busy"), words.join());
	for (const one of sent) one.end("x".repeat(50_000));
	for (let i = 0; i < 3; i += 1) assert.equal((await call(r.port, { token, body: { ...asked, metadata: { user_id: "x".repeat(1_500) } } })).status, 200);
});

test("a token that was taken back while its call was still being read, or waited for room, is not used any more", async (t) => {
	const waiting = [];
	const r = await rig(t, { provider: (req, res) => waiting.push(res) });
	const text = JSON.stringify(asked);
	const slow = r.grant();
	const open = slowCall(r.port, slow);
	open.more(text.slice(0, 10));
	await new Promise((resolve) => setTimeout(resolve, 50));
	removeRelayGrant(r.folders, slow);
	open.end(text.slice(10));
	assert.deepEqual([await open.answered, r.seen.length], [{ status: 401, word: "token-unknown" }, 0]);

	const token = r.grant({ capMicros: ASKED_BOUND });
	const first = call(r.port, { token, body: asked });
	await until(() => waiting.length === 1);
	const second = call(r.port, { token, body: asked });
	await new Promise((resolve) => setTimeout(resolve, 50));
	removeRelayGrant(r.folders, token);
	waiting[0].writeHead(500);
	waiting[0].end("{}");
	assert.equal((await first).status, 500);
	assert.deepEqual([(await second).word, r.seen.length, r.counts().chargedMicros], ["token-unknown", 1, 0]);
});

test("what was read is what is sent on: a name given twice, or a body said to be packed, brings no other model in", async (t) => {
	const r = await rig(t);
	const token = r.grant();
	const text = JSON.stringify(asked);
	const twice = text.replace("{", '{"model":"claude-opus-5-5",');
	assert.equal((await call(r.port, { token, body: twice, headers: { "content-encoding": "gzip", "content-type": "text/plain" } })).status, 200);
	assert.equal(r.seen[0].body, text);
	assert.deepEqual([r.seen[0].headers["content-encoding"], r.seen[0].headers["content-type"], r.seen[0].headers["content-length"]], [undefined, "application/json", String(Buffer.byteLength(text))]);
});

test("a model that a tool or a setup kept elsewhere brings in is one the job may use, or the call is refused", async (t) => {
	const r = await rig(t);
	const token = r.grant({ providers: { anthropic: { key: KEY, models: [asked.model] }, openrouter: { key: "sk-or-real-key", models: ["openai/gpt-5.5"] } } });
	const word = async (body, path) => (await call(r.port, { token, body, ...(path ? { path } : {}) })).word;
	assert.equal(await word({ ...asked, tools: [{ type: "advisor_20260301", name: "advisor", model: "claude-fable-5-2" }] }), "model-not-granted");
	const chat = { model: "openai/gpt-5.5", messages: [] };
	const at = "/openrouter/api/v1/chat/completions";
	assert.equal(await word({ ...chat, plugins: [{ id: "fusion", analysis_models: ["openai/gpt-5.5", "x/dear"] }] }, at), "model-not-granted");
	assert.equal(await word({ ...chat, preset: "mine" }, at), "model-not-granted");
	assert.equal(r.seen.length, 0);
	const own = { name: "pick", input_schema: { type: "object", properties: { model: { type: "string" } } }, input_examples: [{ model: "a" }] };
	assert.equal(await word({ ...asked, tools: [own] }), null, "a tool of the job's own may well take a model's name");
});

test("a call whose count cannot be written is not sent", async (t) => {
	const r = await rig(t);
	const token = r.grant();
	assert.equal((await call(r.port, { token, body: asked })).status, 200);
	chmodSync(r.folders.counts, 0o500);
	assert.equal((await call(r.port, { token, body: asked })).word, "relay-busy");
	chmodSync(r.folders.counts, 0o700);
	assert.equal(r.seen.length, 1);
	assert.equal((await call(r.port, { token, body: asked })).status, 200);
	assert.deepEqual([r.counts().calls, r.counts().open], [2, 0]);
});

test("a call whose count cannot be written gives back the room it took under the cap", async (t) => {
	const r = await rig(t);
	const token = r.grant({ capMicros: ASKED_BOUND });
	chmodSync(r.folders.counts, 0o500);
	assert.equal((await call(r.port, { token, body: asked })).word, "relay-busy");
	chmodSync(r.folders.counts, 0o700);
	assert.equal((await call(r.port, { token, body: asked })).status, 200);
	assert.equal(r.counts().chargedMicros, ASKED_COST);
});

test("a body made of a great many parts is refused before it is read, and one with long texts is not", async (t) => {
	const r = await rig(t);
	const token = r.grant();
	const body = (messages) => `{"model":"claude-haiku-5-5","max_tokens":5,"messages":${messages}}`;
	for (const flood of [`[${"{},".repeat(2_000_000)}{}]`, `[${"0,".repeat(2_000_000)}0]`, "[".repeat(100_000) + "]".repeat(100_000)]) {
		const began = performance.now();
		assert.equal((await call(r.port, { token, body: body(flood) })).word, "request-too-large", flood.slice(0, 10));
		assert.ok(performance.now() - began < 5_000);
	}
	assert.equal(r.seen.length, 0);
	const broken = Buffer.concat([Buffer.from('{"model":"claude-haiku-5-5","max_tokens":5,"messages":"'), Buffer.from([0xff, 0xfe]), Buffer.from('"}')]);
	assert.equal((await call(r.port, { token, body: broken })).word, "request-unreadable");
	const text = `${'{"a":[1,2]},\\ '.repeat(200_000)}"`;
	assert.equal((await call(r.port, { token, body: body(JSON.stringify([{ role: "user", content: text }])) })).status, 200, "what a text holds is not a part");
	assert.equal(JSON.parse(r.seen[0].body).messages[0].content, text);
});

test("how a body is looked at: only what stands outside its texts counts", () => {
	const shape = (text) => readableShape(Buffer.from(text));
	const many = "{},".repeat(600_000);
	assert.equal(shape(`[${many}{}]`), false);
	for (const text of [JSON.stringify([many]), JSON.stringify(["\\", many]), JSON.stringify([`\"${many}`, `${many}\\`])]) assert.equal(shape(text), true, text.slice(0, 12));
	assert.equal(shape(`["\\\\",${many}{}]`), false, "a text that ends in a backslash has ended");
	assert.equal(shape(`{"a":"${many}`), true, "one that never ends is for the parser to refuse");
	assert.equal(shape("[".repeat(513)), false);
	assert.equal(shape("[]".repeat(1_000)), true);
});

test("a call that goes on from an answer counts what the relay saw of that one, and one it never saw as all the model can read", async (t) => {
	let n = 0;
	const r = await rig(t, { provider: (req, res) => {
		n += 1;
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write(`event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { id: `msg_${n}`, type: "message", model: "claude-haiku-5-5", usage: { input_tokens: 1000, output_tokens: 1 } } })}\n\n`);
		res.write(`event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: {}, usage: { output_tokens: 100 } })}\n\n`);
		if (n === 0) return void setTimeout(() => res.destroy(), 20);
		res.end(`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`);
	} });
	const token = r.grant({ capMicros: 100_000 });
	const from = (id) => ({ ...asked, thread: { type: "continue", previous_message_id: id } });
	assert.equal((await call(r.port, { token, body: from("msg_1") })).word, "over-cap", "not seen yet");
	assert.equal((await call(r.port, { token, body: asked })).status, 200);
	assert.deepEqual(Object.values(r.counts().replies), [1100]);
	assert.ok(!JSON.stringify(r.counts()).includes("msg_1"), "only a hash of the id is kept");
	assert.equal((await call(r.port, { token, body: from("msg_1") })).status, 200);
	assert.equal((await call(r.port, { token, body: from("msg_of_another_job") })).word, "over-cap");
	// A relay that starts again still knows, and no job keeps more than its newest.
	const again = await r.start();
	assert.equal((await call(again.port, { token, body: from("msg_2") })).status, 200);
	const full = { ...r.counts(), replies: Object.fromEntries(Array.from({ length: RELAY_REPLIES_KEPT }, (_, i) => [String(i).padStart(24, "a"), 5])) };
	writeRelayCounts(r.folders, full);
	// One that broke off is not known whole.
	n = -1;
	await call(r.port, { token, body: asked }).catch(() => null);
	await until(() => r.counts().open === 0 && r.counts().cut === 1);
	assert.equal((await call(r.port, { token, body: from("msg_0") })).word, "over-cap");
	n = 5;
	writeRelayCounts(r.folders, full);
	const third = await r.start();
	assert.equal((await call(third.port, { token, body: asked })).status, 200);
	const kept = Object.entries(r.counts().replies);
	assert.deepEqual([kept.length, kept.at(-1)[1], kept.some(([key]) => key === "0".padStart(24, "a"))], [RELAY_REPLIES_KEPT, 1100, false]);
	// A session that waits while its helpers make a thousand calls goes on from its own last answer.
	const own = kept.at(-1);
	const others = Object.fromEntries(Array.from({ length: 1_000 }, (_, i) => [String(i).padStart(24, "b"), 5]));
	writeRelayCounts(r.folders, { ...r.counts(), replies: { [own[0]]: own[1], ...others } });
	const fourth = await r.start();
	assert.equal((await call(fourth.port, { token, body: from("msg_6") })).status, 200);
});

test("a call to a model OpenRouter picks waits for a call of a known price that is under way", async (t) => {
	const waiting = [];
	const r = await rig(t, { provider: (req, res) => waiting.push(res) });
	const token = r.grant({ capMicros: 5_000_000, providers: { openrouter: { key: "sk-or-real-key", models: null } } });
	const go = (model) => call(r.port, { token, path: "/openrouter/api/v1/chat/completions", body: { model, max_tokens: 10, messages: [] } });
	const end = () => {
		const res = waiting.shift();
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ model: "openai/gpt-5.5", usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0.001, is_byok: false } }));
	};
	const first = go("openai/gpt-5.5");
	await until(() => waiting.length === 1);
	const second = go("openrouter/auto");
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.equal(waiting.length, 1);
	end();
	await until(() => waiting.length === 1);
	end();
	assert.deepEqual([(await first).status, (await second).status, r.counts().chargedMicros], [200, 200, 2_000]);
});

test("a call to a model OpenRouter picks that breaks off costs what it can have on the model that answered, and the job goes on", async (t) => {
	let n = 0;
	const r = await rig(t, { provider: (req, res) => {
		n += 1;
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write(`data: ${JSON.stringify({ id: "gen-1", model: "openai/gpt-5.5", choices: [{ delta: { content: "a" } }] })}\n\n`);
		if (n === 2) return void setTimeout(() => res.destroy(), 20);
		res.end(`data: ${JSON.stringify({ id: "gen-1", model: "openai/gpt-5.5", choices: [], usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0.004, is_byok: false } })}\n\ndata: [DONE]\n\n`);
	} });
	const token = r.grant({ capMicros: 5_000_000, providers: { openrouter: { key: "sk-or-real-key", models: null } } });
	const body = { model: "openrouter/auto", stream: true, max_tokens: 1000, messages: [] };
	const go = () => call(r.port, { token, path: "/openrouter/api/v1/chat/completions", body });
	assert.equal((await go()).status, 200);
	assert.equal(r.counts().chargedMicros, 4_000);
	await go().catch(() => null);
	await until(() => r.counts().open === 0 && r.counts().calls === 2);
	const most = relayCallBound({ provider: "openrouter", usage: "completions", model: "openai/gpt-5.5", body: { ...body, model: "openai/gpt-5.5" }, bytes: JSON.stringify(body).length }).micros;
	assert.equal(r.counts().chargedMicros, 4_000 + most);
	assert.equal((await go()).status, 200, "it does not end the job");
});

test("where OpenRouter picks the model a job's calls go one by one, each counts what its answer says it cost, and one past the cap is the last", async (t) => {
	const waiting = [];
	const r = await rig(t, { provider: (req, res) => waiting.push(res) });
	const token = r.grant({ capMicros: 10_000, providers: { openrouter: { key: "sk-or-real-key", models: null } } });
	const go = () => call(r.port, { token, path: "/openrouter/api/v1/chat/completions", body: { model: "openrouter/auto", messages: [] } });
	const end = (usage) => {
		const res = waiting.shift();
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ model: "x/dear", usage: { prompt_tokens: 10, completion_tokens: 10, ...usage } }));
	};
	const all = [go(), go(), go()];
	await until(() => waiting.length === 1);
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.equal(waiting.length, 1, "one at a time");
	end({ cost: 0.004, is_byok: false });
	await until(() => waiting.length === 1);
	assert.equal(r.counts().chargedMicros, 10_000, "the second has all that is left");
	end({ cost: 0.4, is_byok: false });
	assert.deepEqual((await Promise.all(all)).map((got) => got.word).toSorted(), [null, null, "over-cap"].toSorted());
	assert.deepEqual([r.seen.length, r.counts().chargedMicros], [2, 404_000]);
});
