// Issue #1397: a Google AI Ultra connection through the owner host's auth service, its store, its CLI and every surface a
// credential could leak to. pi's pinned sign-in runs against a stub of Google's token endpoint (helpers/google-stub.mjs);
// the one socket opened is the sign-in's loopback callback on 127.0.0.1.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { googleStub, OWN_CLIENT } from "./helpers/google-stub.mjs";
import { createAuthService, JOB_ROUTE_MODES } from "../src/auth-connections.mjs";
import { createAuthStore } from "../src/auth-store.mjs";
import { createGoogleAiUltraAuthAdapter, piGoogleAiUltraClient } from "../src/oauth-google-ai-ultra.mjs";
import { makeSubscriptionRuntime } from "../src/subscription-runtime.mjs";
import { publishSubscriptionStatus, readSubscriptionStatus } from "../src/subscription-status.mjs";
import { makeCredentialRefresher } from "../src/credential-refresh.mjs";
import { runAuth } from "../src/auth-cli.mjs";
import { makeHostLogins, parseLoginRecord } from "../src/host-auth.mjs";
import { makeSignInWatch } from "../src/sign-in-watch.mjs";
import { subscriptionAuthView } from "../../admin/src/subscription-auth-view.mjs";

const instant = 1_800_000_000_000;
const MIN = 60_000;
const WEEK = 7 * 24 * 60 * MIN;
const row = (client = OWN_CLIENT) => ({ id: "ultra", provider: "google-ai-ultra", adapter: "google-ai-ultra", ownerHost: "host-a", client, acceptsGoogleUnpaidServicesTerms: true });
/** The modes a job path that predates the plan's carried (issue #1397): every job on the route is refused under them. */
const OLDER = Object.freeze([Object.freeze({ store: "api_key", inject: "apiKey" })]);

function world({ modes = JOB_ROUTE_MODES, answers = [] } = {}) {
	let clock = instant;
	const now = () => clock;
	const policy = { version: 1, connections: [row()], bindings: { "google-ai-ultra": "ultra" } };
	const storeDir = join(tempDir("dispatch-google-"), "private");
	const store = createAuthStore({ dir: storeDir });
	const stub = googleStub({ now, answers });
	const adapter = createGoogleAiUltraAuthAdapter({ fetch: stub.fetch, now });
	const service = createAuthService({ readPolicy: () => structuredClone(policy), host: "host-a", now, store, adapters: { "google-ai-ultra": adapter }, jobRouteModes: modes });
	const runtime = makeSubscriptionRuntime({ auth: service, quota: { read: async () => ({ state: "unknown", windows: [], extraUsage: { enabled: null }, version: 0 }) }, now });
	return { service, runtime, store, storeDir, stub, policy, now, at: (ms) => { clock = ms; } };
}

/** A browser on this host: it follows the sign-in link to the loopback callback. */
function browser(stub) {
	return (url) => {
		const link = stub.authorize(url);
		setTimeout(() => { globalThis.fetch(`${link.redirectUri}?code=browser-code&state=${link.state}`).then((r) => r.text()).catch(() => {}); }, 5);
	};
}
const interaction = (stub) => {
	const open = browser(stub);
	return { async notify(event) { if (event.type === "auth_url") open(event.url); }, prompt: (question) => new Promise((_resolve, reject) => question.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true })) };
};

/** The values that must never leave this host's store, read from the store itself after a sign-in. */
function secretsOf(storeDir) {
	const { credential } = JSON.parse(readFileSync(join(storeDir, "ultra.json"), "utf8"));
	return { refresh: credential.refresh, d: credential.dpopKey.d, clientSecret: OWN_CLIENT.secret, piSecret: piGoogleAiUltraClient().clientSecret };
}
function assertNoSecret(text, secrets, where) {
	for (const [name, value] of Object.entries(secrets)) assert.equal(String(text).includes(value), false, `${where} carries the ${name}`);
	assert.doesNotMatch(String(text), /GOCSPX-/, `${where} carries a client secret`);
}

test("a sign-in on the owner host keeps the grant in its private store alone; a job on a plan model is admitted, any other model is not offered", async () => {
	const w = world();
	await w.service.login("ultra", { interaction: interaction(w.stub), signal: AbortSignal.timeout(10_000) });
	const file = join(w.storeDir, "ultra.json");
	assert.equal(statSync(file).mode & 0o777, 0o600);
	const saved = JSON.parse(readFileSync(file, "utf8"));
	assert.equal(saved.state, "connected");
	assert.deepEqual(Object.keys(saved.credential).sort(), ["access", "clientId", "dpopKey", "expires", "grantStartedAt", "refresh", "type"]);
	assert.equal(saved.credential.clientId, OWN_CLIENT.id);
	assert.equal(saved.credential.grantStartedAt, instant);
	const secrets = secretsOf(w.storeDir);
	const [status] = await w.service.status();
	assert.deepEqual([status.provider, status.adapter, status.state, status.active, status.compatibility, status.expiresAt, status.quotaWindows], ["google-ai-ultra", "google-ai-ultra", "connected", true, "verified", instant + 3_599_000, []]);
	assertNoSecret(JSON.stringify(status), { ...secrets, access: saved.credential.access }, "the safe status");
	// Since the plan's job path (issue #1397) a job on each of the plan's five models is admitted, and any other model is
	// not offered by the connection, refused before the sign-in, the quota or a renewal is asked.
	const api = { api: "google-interactions", baseUrl: "https://generativelanguage.googleapis.com/v1beta" };
	for (const model of ["gemini-helium", "gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon", "gemini-3.5-flash-lite"]) {
		const checked = await w.service.check("google-ai-ultra", { model, ...api });
		assert.deepEqual([checked.ok, checked.managed, checked.connectionId], [true, true, "ultra"], model);
	}
	for (const model of ["gemini-2.5-pro", "gemini-pro-latest", "gpt-6.2-sol"]) assert.deepEqual(await w.service.check("google-ai-ultra", { model, ...api }), { ok: false, managed: true, reason: "auth-model-not-offered", unavailable: false }, model);
	assert.equal((await w.service.check("google-ai-ultra", { model: "gemini-4-hydrogen", api: "google-generative-ai" })).reason, "auth-capability-unsupported", "another api is not the plan's");
	// A job path that does not carry the route (an older worker's modes) refuses every job on it before anything is
	// leased, renewed or spent.
	w.at(instant + 40 * MIN);
	const older = createAuthService({ readPolicy: () => structuredClone(w.policy), host: "host-a", now: w.now, store: w.store, adapters: { "google-ai-ultra": createGoogleAiUltraAuthAdapter({ fetch: w.stub.fetch, now: w.now }) }, jobRouteModes: OLDER });
	assert.deepEqual(await older.check("google-ai-ultra", { model: "gemini-4-hydrogen", ...api }), { ok: false, managed: true, reason: "auth-capability-unsupported", unavailable: false });
	const refused = await older.prepareSnapshot("google-ai-ultra", { deadlineAt: w.now() + 30 * MIN });
	assert.equal(refused.reason, "auth-capability-unsupported");
	assert.equal(refused.snapshot, undefined);
	assert.equal(w.stub.calls.length, 1, "the sign-in's code exchange alone: no renewal was attempted");
	assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), saved, "the store is as the sign-in left it");
	// Another provider is untouched by the Google row.
	assert.deepEqual(await w.service.check("openai"), { ok: true, managed: false });
});

test("a job's snapshot holds the access token alone: no refresh token, key or client secret reaches a snapshot, the drop, the status, Valkey, a log line or the console", async () => {
	const w = world();
	// The sign-in from the console's channel (`auth login --frames`), its every output line kept.
	const stdin = new PassThrough();
	const out = [];
	const err = [];
	const open = browser(w.stub);
	const write = (line) => {
		out.push(line);
		for (const frame of String(line).split("\n").filter(Boolean).map((l) => JSON.parse(l))) if (frame.t === "link") open(frame.url);
	};
	const code = await runAuth(["login", "ultra", "--frames"], { write, writeErr: (v) => err.push(v), configure: () => ({ auth: w.service, runtime: w.runtime }), configFn: () => ({ authConnectionsFile: "/p.json", valkeyUrl: "redis://127.0.0.1:6656", workerName: "host-a" }), redisFn: () => ({ on() {}, quit: async () => {} }), terminalInput: stdin, now: w.now, setTimer: () => null });
	assert.equal(code, 0, err.join(""));
	const frames = out.join("").split("\n").filter(Boolean).map((l) => JSON.parse(l));
	assert.deepEqual(frames.map((f) => f.t), ["notice", "link", "ask", "done"], "Google's notice first, then the link; pi's own text never");
	assert.deepEqual(frames[0], { t: "notice", id: "google-unpaid-services" });
	assert.equal(new URL(frames[1].url).origin, "https://accounts.google.com");
	assert.deepEqual(frames[2], { t: "ask", kind: "text", hint: "callback-url" });
	const { ends, ...done } = frames[3];
	assert.deepEqual(done, { t: "done", state: "connected" });
	assert.deepEqual([Object.keys(ends), ends.basis], [["basis", "from", "to"], "expected"], "and until when, which is a day and no secret");
	const secrets = secretsOf(w.storeDir);
	assertNoSecret(out.join("") + err.join(""), secrets, "the CLI's output");

	const prepared = await w.service.prepareSnapshot("google-ai-ultra", { deadlineAt: w.now() + 30 * MIN });
	assert.equal(prepared.ok, true, prepared.reason);
	const access = JSON.parse(readFileSync(join(w.storeDir, "ultra.json"), "utf8")).credential.access;
	assert.deepEqual(prepared.snapshot.env, { PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN: access });
	assertNoSecret(JSON.stringify(prepared), { ...secrets, clientId: OWN_CLIENT.id }, "the snapshot");
	for (const field of ["googleClientKind", "acceptsGoogleUnpaidServicesTerms", "estimatedGrantEndAt"]) assert.ok(!Object.hasOwn(prepared.snapshot, field), field);
	assert.equal(await w.service.validateSnapshot(prepared.snapshot), true);

	// The credential drop a running job's renewals travel in.
	const writes = [];
	const logs = [];
	let t = w.now();
	const refresher = makeCredentialRefresher({ dir: "/unused", subscriptions: [prepared.snapshot], extend: async (snap, { deadlineAt }) => ({ ...snap, generation: snap.generation + 1, deadlineAt, expiresAt: deadlineAt + 6 * MIN }), now: () => t, log: (event, fields) => logs.push({ event, ...fields }), write: (payload) => writes.push(payload) });
	t += 25 * MIN;
	await refresher.check();
	refresher.stop();
	assert.ok(writes.length > 0, JSON.stringify(logs));
	assert.equal(writes.at(-1).subscriptions[0].token, access);
	assertNoSecret(JSON.stringify(writes) + JSON.stringify(logs), secrets, "the credential drop");

	// Valkey: the published status, its key and its value, and a sign-in session's published record.
	const sent = [];
	await publishSubscriptionStatus({ set: async (...args) => { sent.push(args); } }, "host-a", w.runtime);
	assert.equal(sent.length, 1);
	assertNoSecret(JSON.stringify(sent), { ...secrets, access, clientId: OWN_CLIENT.id }, "the status Valkey holds");
	assert.equal(/"(?:client|clientId|grantStartedAt|dpopKey|dpopNonce|credential)":/.test(sent[0][1]), false);
	const published = [];
	const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stdin: { write() {}, on() {} }, pid: 4242, kill() {} });
	const logins = makeHostLogins({ host: "host-a", cliPath: "/opt/pd/cli.mjs", cwd: "/srv/pd", spawn: () => child, publish: async (key, value) => { published.push([key, value]); }, now: w.now, platform: "linux", killGroup() {}, setTimer: () => ({}), clearTimer() {}, log: (event, fields) => logs.push({ event, ...fields }) });
	const { session } = logins.start("ultra");
	for (const frame of frames.slice(0, 3)) child.stdout.emit("data", `${JSON.stringify(frame)}\n`);
	await new Promise((resolve) => setImmediate(resolve));
	const record = parseLoginRecord(published.at(-1)[1], { host: "host-a", session });
	assert.deepEqual(record.frames.map((f) => f.t), ["notice", "link"], "the notice and the link are a record's frames; the question is its ask");
	assertNoSecret(JSON.stringify(published) + JSON.stringify(logs), secrets, "a sign-in's Valkey record and the worker's log");

	// Through the host's actual publication and the fleet reader, not the richer local status.
	const status = await readSubscriptionStatus({ get: async (key) => key === sent[0][0] ? sent[0][1] : null }, ["host-a"]);
	const view = subscriptionAuthView(status, { now: w.now() });
	const [plan] = view.connections;
	assert.deepEqual([plan.googleClientKind, plan.acceptsGoogleUnpaidServicesTerms, plan.estimatedGrantEndAt], ["own", true, instant + WEEK]);
	assert.deepEqual([view.connections[0].provider, view.connections[0].adapter, view.connections[0].compatibility, view.connections[0].state], ["google-ai-ultra", "google-ai-ultra", "verified", "connected"]);
	assertNoSecret(JSON.stringify(view), { ...secrets, access }, "the console's DTO");
});

test("renewal on the owner host stores Google's new access token and nonce, and keeps the grant, its key and its client", async () => {
	const w = world();
	await w.service.login("ultra", { interaction: interaction(w.stub), signal: AbortSignal.timeout(10_000) });
	const before = JSON.parse(readFileSync(join(w.storeDir, "ultra.json"), "utf8"));
	w.at(instant + 40 * MIN);
	const prepared = await w.service.prepareSnapshot("google-ai-ultra", { deadlineAt: w.now() + 30 * MIN });
	assert.equal(prepared.ok, true, prepared.reason);
	assert.equal(w.stub.calls.length, 2);
	assert.equal(w.stub.calls[1].body.grant_type, "refresh_token");
	const after = JSON.parse(readFileSync(join(w.storeDir, "ultra.json"), "utf8"));
	assert.equal(after.state, "connected");
	assert.equal(after.generation, before.generation + 1);
	assert.equal(after.credential.access, "ya29.access-from-refresh-2-0123456789");
	assert.equal(after.credential.dpopNonce, "nonce-from-google-1");
	assert.equal(after.credential.expires, w.now() + 3_599_000);
	for (const kept of ["refresh", "dpopKey", "clientId", "grantStartedAt"]) assert.deepEqual(after.credential[kept], before.credential[kept], kept);
	assert.deepEqual(prepared.snapshot.env, { PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN: after.credential.access });
	assertNoSecret(JSON.stringify(prepared), secretsOf(w.storeDir), "a renewed snapshot");
	const [renewed] = await w.service.status();
	assert.equal(renewed.lastRefreshAt, w.now());
	assert.equal(renewed.estimatedGrantEndAt, instant + WEEK, "a token renewal is not another weekly sign-in");
	assertNoSecret(JSON.stringify(renewed), { ...secretsOf(w.storeDir), clientId: OWN_CLIENT.id, nonce: after.credential.dpopNonce }, "the status after a renewal");
});

test("an ended grant needs a sign-in; any other refusal from Google keeps the connection and its grant", async () => {
	const ended = world({ answers: [undefined, () => Response.json({ error: "invalid_grant" }, { status: 400 })] });
	await ended.service.login("ultra", { interaction: interaction(ended.stub), signal: AbortSignal.timeout(10_000) });
	ended.at(instant + 40 * MIN);
	assert.deepEqual(await ended.service.prepareSnapshot("google-ai-ultra", { deadlineAt: ended.now() + 30 * MIN }), { ok: false, reason: "auth-reauth-required", unavailable: false });
	assert.equal(ended.store.read("ultra").state, "reauth-required");
	assert.equal(ended.store.read("ultra").credential, null, "the ended grant and its key are gone from the store");
	assert.equal((await ended.service.status())[0].state, "reauth-required");

	const down = world({ answers: [undefined, () => new Response("<html>unavailable</html>", { status: 500 })] });
	await down.service.login("ultra", { interaction: interaction(down.stub), signal: AbortSignal.timeout(10_000) });
	const kept = down.store.read("ultra").credential;
	down.at(instant + 40 * MIN);
	assert.deepEqual(await down.service.prepareSnapshot("google-ai-ultra", { deadlineAt: down.now() + 30 * MIN }), { ok: false, reason: "auth-provider-refused", unavailable: true });
	assert.equal(down.store.read("ultra").state, "connected");
	assert.deepEqual(down.store.read("ultra").credential, kept);
	// The next pickup asks Google again, and gets the renewal.
	const again = await down.service.prepareSnapshot("google-ai-ultra", { deadlineAt: down.now() + 30 * MIN });
	assert.equal(again.ok, true);
	assert.equal(down.stub.calls.length, 3);
});

test("a renewal that gets no answer keeps the connection, and the next one renews it without a sign-in", async () => {
	for (const fault of [() => { throw new TypeError("fetch failed"); }, () => new Response("x".repeat(200 * 1024), { status: 200 })]) {
		const w = world({ answers: [undefined, fault] });
		await w.service.login("ultra", { interaction: interaction(w.stub), signal: AbortSignal.timeout(10_000) });
		const kept = w.store.read("ultra").credential;
		w.at(instant + 40 * MIN);
		const first = await w.service.prepareSnapshot("google-ai-ultra", { deadlineAt: w.now() + 30 * MIN });
		assert.equal(first.ok, false);
		assert.equal(first.unavailable, true, "retried as infrastructure, never a refusal");
		assert.equal(w.store.read("ultra").state, "connected", "no uncertain marker: Google does not rotate the refresh token");
		assert.deepEqual(w.store.read("ultra").credential, kept);
		assert.equal((await w.service.status())[0].state, "connected");
		const second = await w.service.prepareSnapshot("google-ai-ultra", { deadlineAt: w.now() + 30 * MIN });
		assert.equal(second.ok, true, second.reason);
		assert.equal(w.store.read("ultra").credential.access, "ya29.access-from-refresh-3-0123456789");
		assert.equal(w.stub.calls.length, 3, "the sign-in's exchange, the renewal with no answer, the renewal that worked");
	}
});

test("Google refusing the row's client keeps the grant and is not retried: the client is what to fix", async () => {
	const w = world({ answers: [undefined, () => Response.json({ error: "invalid_client" }, { status: 401 })] });
	await w.service.login("ultra", { interaction: interaction(w.stub), signal: AbortSignal.timeout(10_000) });
	const kept = w.store.read("ultra");
	w.at(instant + 40 * MIN);
	assert.deepEqual(await w.service.prepareSnapshot("google-ai-ultra", { deadlineAt: w.now() + 30 * MIN }), { ok: false, reason: "auth-client-invalid", unavailable: false });
	assert.deepEqual(w.store.read("ultra"), kept, "the grant, its key and its state are as they were");
	assert.equal((await w.service.status())[0].state, "connected");
});

test("the renewal's own client check keeps the stored grant too, with nothing sent", async () => {
	// An adapter without the status and check's hook reaches the renewal's own check, as a policy changed mid-renewal could.
	const w = world();
	await w.service.login("ultra", { interaction: interaction(w.stub), signal: AbortSignal.timeout(10_000) });
	const kept = w.store.read("ultra");
	const { issuedFor: _hook, ...renewal } = createGoogleAiUltraAuthAdapter({ fetch: w.stub.fetch, now: w.now });
	const policy = { version: 1, connections: [row("pi")], bindings: { "google-ai-ultra": "ultra" } };
	const service = createAuthService({ policy, host: "host-a", now: w.now, store: w.store, adapters: { "google-ai-ultra": renewal }, jobRouteModes: JOB_ROUTE_MODES });
	w.at(instant + 40 * MIN);
	assert.equal((await service.prepareSnapshot("google-ai-ultra", { deadlineAt: w.now() + 30 * MIN })).reason, "auth-reauth-required");
	assert.deepEqual(w.store.read("ultra"), kept, "the grant stays, should the policy name its client again");
	assert.equal(w.stub.calls.length, 1);
});

test("only the owner publishes the configured client kind and acceptance; only a current sign-in has an estimated end", async () => {
	const w = world();
	const [before] = await w.service.status();
	assert.deepEqual([before.googleClientKind, before.acceptsGoogleUnpaidServicesTerms, before.estimatedGrantEndAt], ["own", true, null]);
	const other = createAuthService({ policy: w.policy, host: "host-b", store: w.store, now: w.now });
	const [remote] = await other.status();
	for (const key of ["googleClientKind", "acceptsGoogleUnpaidServicesTerms", "estimatedGrantEndAt"]) assert.ok(!Object.hasOwn(remote, key), key);
	await w.service.login("ultra", { interaction: interaction(w.stub), signal: AbortSignal.timeout(10_000) });
	w.at(instant + WEEK);
	const [due] = await w.service.status();
	assert.deepEqual([due.state, due.estimatedGrantEndAt], ["connected", w.now()], "the estimate is not a refusal from Google");
	assert.equal((await w.service.check("google-ai-ultra")).ok, true);
	assert.equal(w.stub.calls.length, 1, "no probe on a status read");
	await w.store.transaction("ultra", (saved, write) => write({ ...saved, credential: { ...saved.credential, grantStartedAt: 253_402_300_799_999 } }));
	assert.equal((await w.service.status())[0].estimatedGrantEndAt, null, "a week beyond the maximum representable status date is unknown");
	await w.service.logout("ultra");
	assert.equal((await w.service.status())[0].estimatedGrantEndAt, null);
});

test("a policy that names another client needs a sign-in, said with nothing sent to Google", async () => {
	const w = world();
	await w.service.login("ultra", { interaction: interaction(w.stub), signal: AbortSignal.timeout(10_000) });
	w.policy.connections[0].client = "pi";
	const [changed] = await w.service.status();
	assert.equal(changed.state, "reauth-required");
	assert.deepEqual([changed.googleClientKind, changed.estimatedGrantEndAt], ["pi", null], "the old grant does not belong to this client");
	assert.deepEqual(await w.service.check("google-ai-ultra"), { ok: false, managed: true, reason: "auth-reauth-required", unavailable: false });
	w.at(instant + 40 * MIN);
	assert.equal((await w.service.prepareSnapshot("google-ai-ultra", { deadlineAt: w.now() + 30 * MIN })).reason, "auth-reauth-required");
	assert.equal(w.stub.calls.length, 1, "the sign-in's code exchange alone");
	// Signing in again under the new client restores it.
	await w.service.login("ultra", { interaction: interaction(w.stub), signal: AbortSignal.timeout(10_000) });
	assert.equal(w.store.read("ultra").credential.clientId, piGoogleAiUltraClient().clientId);
	const [again] = await w.service.status();
	assert.equal(again.state, "connected");
	assert.deepEqual([again.googleClientKind, again.estimatedGrantEndAt], ["pi", w.now() + WEEK]);
	assertNoSecret(JSON.stringify(again), { ...secretsOf(w.storeDir), clientId: piGoogleAiUltraClient().clientId }, "pi client status");
});

test("the store holds a Google credential to its whole shape: a renewable grant needs its key, its client and its start", async () => {
	const { validateAuthCredential } = await import("../src/auth-store.mjs");
	const { dpopKey } = await import("./helpers/google-stub.mjs");
	const key = await dpopKey();
	const good = { type: "oauth", access: "ya29.a0-google-access-token-fixture", refresh: "1//refresh", expires: instant + 3_599_000, dpopKey: key, clientId: OWN_CLIENT.id, grantStartedAt: instant };
	assert.deepEqual(validateAuthCredential(good, { provider: "google-ai-ultra" }), good);
	assert.deepEqual(validateAuthCredential({ ...good, dpopNonce: "nonce-1" }, { provider: "google-ai-ultra" }).dpopNonce, "nonce-1");
	const { dpopKey: _key, ...keyless } = good;
	const { clientId: _client, ...clientless } = good;
	const { grantStartedAt: _start, ...startless } = good;
	for (const bad of [keyless, clientless, startless, { ...good, access: "AIzaSy-a-gemini-api-key-0123456789" }, { ...good, access: "short" },
		{ ...good, dpopKey: { ...key, d: undefined } }, { ...good, dpopKey: { ...key, crv: "P-384" } }, { ...good, dpopKey: { ...key, kty: "RSA" } }, { ...good, dpopKey: { ...key, x: "too-short" } }, { ...good, dpopKey: { ...key, extra: "1" } },
		{ ...good, dpopNonce: "" }, { ...good, dpopNonce: "has space" }, { ...good, dpopNonce: "x".repeat(1025) }, { ...good, clientId: "not-a-google-client" }, { ...good, grantStartedAt: 0 }, { ...good, grantStartedAt: "now" }]) {
		assert.throws(() => validateAuthCredential(bad, { provider: "google-ai-ultra" }), /auth-credential-invalid/, JSON.stringify(Object.keys(bad)));
	}
	// Another provider's credential is held to what it always was: none of the Google fields is asked of it.
	assert.equal(validateAuthCredential({ access: "sk-ant-oat01-x", refresh: "r", expires: instant }, { provider: "anthropic" }).type, "oauth");
});

test("the default Google adapter reads pi's pinned source through the host's file system, and a status says why it cannot", async () => {
	const fs = await import("node:fs");
	const { createDefaultAuthAdapters } = await import("../src/community-auth-adapters.mjs");
	const pinned = (path) => /pi-ai\/dist\/auth\/oauth\/(google-ai-ultra|callback-server)\.js$/.test(String(path));
	const withRead = (readFileSync) => createDefaultAuthAdapters({ fetch: async () => { throw new Error("no call"); }, fs: { ...fs, readFileSync } })["google-ai-ultra"];
	await withRead(fs.readFileSync).validate();
	await assert.rejects(withRead((path, ...rest) => (pinned(path) ? "altered" : fs.readFileSync(path, ...rest))).validate(), (error) => error.code === "auth-adapter-source-mismatch");
	await assert.rejects(withRead((path, ...rest) => { if (pinned(path)) throw Object.assign(new Error("gone"), { code: "ENOENT" }); return fs.readFileSync(path, ...rest); }).validate(), (error) => error.code === "auth-adapter-unstaged" && error.transient === false);
	await assert.rejects(withRead((path, ...rest) => { if (pinned(path)) throw Object.assign(new Error("busy"), { code: "EIO" }); return fs.readFileSync(path, ...rest); }).validate(), (error) => error.code === "auth-adapter-unavailable" && error.transient === true);
	// The service's status names it: an unpinned adapter, never connected.
	const policy = { version: 1, connections: [row()], bindings: {} };
	const adapters = { "google-ai-ultra": withRead((path, ...rest) => (pinned(path) ? "altered" : fs.readFileSync(path, ...rest))) };
	const service = createAuthService({ policy, host: "host-a", store: createAuthStore({ dir: join(tempDir("dispatch-google-"), "private") }), adapters });
	assert.deepEqual([(await service.status())[0].state, (await service.status())[0].compatibility], ["adapter-unavailable", "unpinned"]);
});

test("the end that Google names at a renewal is the end, not a week (#1756, OQ-064)", async () => {
	// As a live account answered on 2026-12-30: the access and the sign-in end together, and both count down to one moment.
	const ends = (left) => ({ call }) => Response.json({ access_token: `ya29.access-from-refresh-${call}-0123456789`, expires_in: Math.min(left, 3599), refresh_token_expires_in: left, token_type: "Bearer" }, { headers: { "DPoP-Nonce": "nonce-from-google-1" } });
	const w = world({ answers: [undefined, ends(75 * 60 - 3600), ends(75 * 60 - 3660)] });
	await w.service.login("ultra", { interaction: interaction(w.stub) });
	const end = async () => (await w.service.status())[0].loginEnds;
	assert.deepEqual(await end(), { basis: "expected", from: instant + WEEK, to: instant + WEEK }, "nothing was named at the sign-in");
	for (const minutes of [60, 61]) {
		w.at(instant + minutes * MIN);
		await w.service.prepareSnapshot("google-ai-ultra", { login: "ultra", leaseMs: 1_000 });
		assert.deepEqual(await end(), { basis: "said", from: instant + 75 * MIN, to: instant + 75 * MIN, short: true }, `renewed after ${minutes} minutes`);
	}
	const text = JSON.stringify(await w.service.status());
	assertNoSecret(text, secretsOf(w.storeDir), "the status");
});

test("a Google login no job uses learns its end once, and one of 75 minutes is told of when it ended, not when it was made (#1756)", async () => {
	const end = instant + 75 * MIN, left = (at) => ({ call }) => Response.json({ access_token: `ya29.access-from-refresh-${call}-0123456789`, expires_in: Math.floor((end - at) / 1000), refresh_token_expires_in: Math.floor((end - at) / 1000), token_type: "Bearer" }, { headers: { "DPoP-Nonce": "nonce-from-google-1" } });
	const over = () => Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400, headers: { "DPoP-Nonce": "nonce-from-google-1" } });
	const w = world({ answers: [undefined, left(instant + 61 * MIN), over] }), told = [], logged = [];
	await w.service.login("ultra", { interaction: interaction(w.stub) });
	let at = instant;
	const watch = makeSignInWatch({ auth: w.service, tell: (cue) => told.push([cue.cue, (at - instant) / MIN]), now: () => at, log: (event) => logged.push([event, (at - instant) / MIN]) });
	for (let minute = 0; minute <= 200; minute += 1) { at = instant + minute * MIN; w.at(at); await watch.look(); }
	const [row] = await w.service.status();
	assert.equal(row.state, "reauth-required");
	assert.ok(logged.every(([event]) => event.startsWith("sign_in_renew")), JSON.stringify(logged));
	assert.deepEqual(told.map(([cue]) => cue), ["ended"], JSON.stringify({ told, logged }));
	assert.ok(told[0][1] <= 121, `told ${told[0][1]} minutes after the sign-in`);
});
