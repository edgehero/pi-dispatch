import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync, statSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createAuthStore, authError } from "../src/auth-store.mjs";
import { createAuthService, parseAuthConnections, AUTH_SNAPSHOT_MARGIN_MS, AUTH_USAGE_LEASE_MS } from "../src/auth-connections.mjs";

const instant = 1_800_000_000_000;
const now = () => instant;
const policy = { version: 1, connections: [{ id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "host-a" }], bindings: { openai: "chatgpt" } };
const fresh = () => ({ access: "access-secret", refresh: "refresh-secret", expires: instant + 3600_000 });
function setup(override = {}) {
	const storeDir = join(tempDir("dispatch-auth-"), "private");
	const store = createAuthStore({ dir: storeDir });
	const adapter = { async login() { return fresh(); }, async refresh() { return fresh(); }, async validate() {}, ...override };
	const service = createAuthService({ policy, host: "host-a", now, store, adapters: { "openai-chatgpt": adapter } });
	return { service, store, storeDir, adapter };
}

test("readSnapshot never rotates or writes a marker when the existing bearer cannot cover the requested lease", async () => {
	let refreshes = 0;
	const { service, store } = setup({ refresh: async () => { refreshes++; return fresh(); } });
	await service.login("chatgpt");
	const before = store.read("chatgpt");
	const tooLong = await service.readSnapshot("openai", { deadlineAt: instant + 3600_000, renewable: true, extending: true });
	assert.equal(tooLong.ok, false); assert.equal(refreshes, 0);
	assert.deepEqual(store.read("chatgpt"), before);
	const copy = await service.readSnapshot("openai", { deadlineAt: instant + 15 * 60_000, renewable: true, extending: true });
	assert.equal(copy.snapshot.deadlineAt, instant + 15 * 60_000);
	assert.equal(copy.snapshot.generation, before.generation);
	assert.deepEqual(store.read("chatgpt"), before);
});

test("auth policy rejects unknown version, cross-provider binding, relative roots and unreviewed credit", () => {
	for (const input of [{ ...policy, version: 3 }, { ...policy, bindings: { anthropic: "chatgpt" } }, { ...policy, connections: [{ ...policy.connections[0], extraUsageCreditMicros: -1 }] }, { ...policy, connections: [{ id: "claude", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.6", ownerHost: "host-a", root: "relative", digest: "a".repeat(64) }] }]) assert.throws(() => parseAuthConnections(input), /auth-/);
	assert.equal(parseAuthConnections(policy).connections[0].adapter, "openai-chatgpt");
});

test("a ChatGPT connection declares purchased credits with extraUsageCreditMicros, and its check and status rows name them (issue #1057)", async () => {
	const credited = { ...policy, connections: [{ ...policy.connections[0], extraUsageCreditMicros: 400_000 }] };
	assert.equal(parseAuthConnections(credited).connections[0].extraUsageCreditMicros, 400_000);
	assert.equal(Object.hasOwn(parseAuthConnections(policy).connections[0], "extraUsageCreditMicros"), false, "unset stays absent");
	// The same bounds as a Claude row's: a positive safe integer of micro-dollars, nothing else.
	for (const credit of [0, -1, 1.5, "400000", Number.MAX_SAFE_INTEGER + 1, null]) assert.throws(() => parseAuthConnections({ ...policy, connections: [{ ...policy.connections[0], extraUsageCreditMicros: credit }] }), /auth-policy-invalid/, String(credit));
	for (const [given, credit] of [[credited, 400_000], [policy, null]]) {
		const service = createAuthService({ policy: given, storeDir: join(tempDir("auth-chatgpt-credit-"), "private"), host: "host-a", now, adapters: { "openai-chatgpt": { async login() { return fresh(); } } } });
		await service.login("chatgpt");
		const checked = await service.check("openai", { readOnly: true });
		assert.equal(checked.ok, true);
		assert.equal(checked.extraUsageCreditMicros, credit, "the worker's check reads the credit off this row");
		assert.equal((await service.status())[0].extraUsageCreditMicros, credit, "and doctor's status rows");
	}
});

test("unmanaged providers stay unmanaged; selected disconnected provider never falls through to ambient keys", async () => {
	const { service } = setup();
	assert.deepEqual(await service.prepareSnapshot("anthropic", { deadlineAt: instant + 1000 }), { ok: true, managed: false, snapshot: null });
	assert.equal((await service.check("openai")).reason, "auth-reauth-required");
});

test("status and read-only credential checks do not create an absent private store", async () => {
	const { service, storeDir, store } = setup();
	assert.equal(existsSync(storeDir), false);
	assert.equal(store.read("chatgpt"), null);
	assert.equal((await service.status())[0].state, "disconnected");
	assert.equal((await service.check("openai", { readOnly: true })).reason, "auth-reauth-required");
	assert.equal(existsSync(storeDir), false);
});

test("login persists private credentials, while status and snapshot expose separate explicit shapes", async () => {
	const { service, storeDir } = setup();
	await service.login("chatgpt");
	const status = await service.status();
	assert.equal(status[0].state, "connected");
	assert.equal(status[0].compatibility, "verified");
	assert.equal(JSON.stringify(status).includes("secret"), false);
	assert.equal(statSync(storeDir).mode & 0o777, 0o700);
	assert.equal(statSync(join(storeDir, "chatgpt.json")).mode & 0o777, 0o600);
	const { snapshot } = await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 });
	assert.deepEqual(snapshot.env, { OPENAI_API_KEY: "access-secret" });
	assert.equal(JSON.stringify(snapshot).includes("refresh-secret"), false);
	assert.equal(await service.validateSnapshot(snapshot), true);
	assert.equal(await service.validateSnapshot({ ...snapshot, env: { OPENAI_API_KEY: "different-secret" } }), false);
	assert.equal(await service.validateSnapshot({ ...snapshot, env: { ...snapshot.env, ANTHROPIC_OAUTH_TOKEN: "extra" } }), false);
	await service.logout("chatgpt");
	assert.equal(await service.validateSnapshot(snapshot), false);
	assert.equal(readFileSync(join(storeDir, "chatgpt.json"), "utf8").includes("refresh-secret"), false);
});

test("serialized parallel jobs refresh a rotating credential once, then share its durable replacement", async () => {
	let refreshes = 0;
	const { service, store } = setup({ async login() { return { ...fresh(), expires: instant + 10_000 }; }, async refresh({ credential }) { refreshes++; assert.equal(credential.refresh, "refresh-secret"); await Promise.resolve(); return { ...fresh(), refresh: "rotated-secret" }; } });
	await service.login("chatgpt");
	const results = await Promise.all([service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 }), service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 })]);
	assert.equal(refreshes, 1);
	assert.equal(results.every((r) => r.ok), true);
	assert.equal(store.read("chatgpt").credential.refresh, "rotated-secret");
	assert.equal(results[0].snapshot.generation, results[1].snapshot.generation);
});

test("ambiguous rotation leaves a durable refusal marker and never retries the old token", async () => {
	let calls = 0;
	const { service, store } = setup({ async login() { return { ...fresh(), expires: instant + 10_000 }; }, async refresh() { calls++; throw new Error("provider echoed access-secret"); } });
	await service.login("chatgpt");
	const first = await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 });
	assert.equal(first.reason, "auth-refresh-uncertain");
	assert.equal(store.read("chatgpt").state, "refresh-uncertain");
	assert.equal((await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 })).reason, "auth-refresh-uncertain");
	assert.equal(calls, 1);
	assert.equal(JSON.stringify(await service.status()).includes("secret"), false);
});

test("known transient renewal failure preserves credentials while terminal failure requires reconnect", async () => {
	for (const transient of [true, false]) {
		const { service, store } = setup({ async login() { return { ...fresh(), expires: instant + 10_000 }; }, async refresh() { throw authError(transient ? "auth-network-unavailable" : "auth-reauth-required", { transient }); } });
		await service.login("chatgpt");
		const result = await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 });
		assert.equal(result.ok, false);
		assert.equal(store.read("chatgpt").state, transient ? "connected" : "reauth-required");
		assert.equal(store.read("chatgpt").credential !== null, transient);
	}
});

test("token lifetime must cover the complete remaining deadline and margin even after successful refresh", async () => {
	const { service } = setup({ async login() { return { ...fresh(), expires: instant + 10_000 }; }, async refresh() { return { ...fresh(), expires: instant + 30 * 60_000 + AUTH_SNAPSHOT_MARGIN_MS }; } });
	await service.login("chatgpt");
	assert.equal((await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 })).reason, "auth-snapshot-too-short");
});

test("owner mismatch and unsupported routes refuse without renewal or credential disclosure", async () => {
	let calls = 0;
	const { service, store } = setup({ async refresh() { calls++; return fresh(); } });
	await service.login("chatgpt");
	assert.equal((await service.check("openai", { api: "openai-decisions" })).reason, "auth-capability-unsupported");
	assert.equal((await service.check("openai", { baseUrl: "https://attacker.invalid" })).reason, "auth-endpoint-unsupported");
	const other = createAuthService({ policy, host: "host-b", store, now, adapters: {} });
	assert.equal((await other.check("openai")).reason, "auth-owner-host");
	assert.equal((await other.status())[0].accountGroup, null);
	assert.equal(calls, 0);
});

test("same connection reconnect preserves account cooldown identity and replaces credential generation", async () => {
	const { service } = setup();
	const first = await service.login("chatgpt");
	const second = await service.login("chatgpt");
	assert.equal(first.accountGroup, second.accountGroup);
	assert.ok(second.generation > first.generation);
});

test("store refuses group-readable secrets and unparseable files", async () => {
	const { service, storeDir, store } = setup();
	await service.login("chatgpt");
	const path = join(storeDir, "chatgpt.json");
	chmodSync(path, 0o640);
	assert.throws(() => store.read("chatgpt"), /auth-store-permissions/);
	chmodSync(path, 0o600); writeFileSync(path, "not json");
	assert.throws(() => store.read("chatgpt"), /auth-store-invalid/);
});

test("a job arriving after the renewal marker waits for the replacement instead of refusing", async () => {
	let start;
	const started = new Promise((resolve) => { start = resolve; });
	let finish;
	const finishing = new Promise((resolve) => { finish = resolve; });
	const { service } = setup({ async login() { return { ...fresh(), expires: instant + 10_000 }; }, async refresh() { start(); await finishing; return { ...fresh(), refresh: "replacement" }; } });
	await service.login("chatgpt");
	const first = service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 });
	await started;
	const second = service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 });
	finish();
	assert.equal((await first).ok, true);
	assert.equal((await second).ok, true);
});

test("cancelled caller cannot interrupt rotation persistence or receive a usable snapshot", async () => {
	const caller = new AbortController();
	const { service, store } = setup({ async login() { return { ...fresh(), expires: instant + 10_000 }; }, async refresh({ signal }) { caller.abort(); assert.equal(signal.aborted, false); return { ...fresh(), refresh: "replacement" }; } });
	await service.login("chatgpt");
	await assert.rejects(service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000, signal: caller.signal }));
	assert.equal(store.read("chatgpt").credential.refresh, "replacement");
	assert.equal(store.read("chatgpt").state, "connected");
});

test("all unknown policy keys and malformed monitor selections fail closed", () => {
	for (const input of [{ ...policy, surprise: true }, { ...policy, connections: [{ ...policy.connections[0], env: { OPENAI_API_KEY: "bad" } }] }, { ...policy, connections: [{ ...policy.connections[0], quotaWindows: ["five-hour", "five-hour"] }] }, { ...policy, connections: [{ ...policy.connections[0], quotaWindows: ["invented"] }] }]) assert.throws(() => parseAuthConnections(input), /auth-policy-invalid/);
	assert.deepEqual(parseAuthConnections(policy).connections[0].quotaWindows, ["five-hour", "seven-day"]);
	assert.deepEqual(parseAuthConnections({ ...policy, connections: [{ ...policy.connections[0], quotaWindows: ["five-hour"] }] }).connections[0].quotaWindows, ["five-hour"]);
});

test("credit and monitor policy edits and a removed login invalidate already prepared snapshots, and a default that moves does not", async () => {
	let current = structuredClone(policy);
	const storeDir = join(tempDir("auth-rebind-"), "private");
	const service = createAuthService({ readPolicy: () => current, storeDir, host: "host-a", now, adapters: { "openai-chatgpt": { async login() { return fresh(); } } } });
	await service.login("chatgpt");
	const { snapshot } = await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 });
	assert.equal(await service.validateSnapshot(snapshot), true);
	const signed = current;
	current = { ...signed, bindings: {} };
	assert.equal(await service.validateSnapshot(snapshot), true, "issue #1605: the job keeps the login it was admitted on");
	current = { ...signed, connections: [{ ...signed.connections[0], extraUsageCreditMicros: 1_000_000 }] };
	assert.equal(await service.validateSnapshot(snapshot), false);
	current = { ...signed, connections: [], bindings: {} };
	assert.equal(await service.validateSnapshot(snapshot), false);
});

test("a login changed or removed during remote renewal refuses the old prepared connection after preserving rotation", async () => {
	for (const edited of [{ ...policy, connections: [], bindings: {} }, { ...policy, connections: [{ ...policy.connections[0], extraUsageCreditMicros: 1_000_000 }] }]) {
	let current = structuredClone(policy);
	const storeDir = join(tempDir("auth-renew-rebind-"), "private");
	const store = createAuthStore({ dir: storeDir });
	const service = createAuthService({ readPolicy: () => current, store, host: "host-a", now, adapters: { "openai-chatgpt": { async login() { return { ...fresh(), expires: instant + 10_000 }; }, async refresh() { current = edited; return { ...fresh(), refresh: "rotated" }; } } } });
	await service.login("chatgpt");
	assert.equal((await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 })).reason, "auth-binding-changed");
	assert.equal(store.read("chatgpt").credential.refresh, "rotated");
	}
});

test("API-key-shaped OpenAI values cannot enter through login, refresh or an edited private store", async () => {
	const first = setup({ async login() { return { ...fresh(), access: "sk-paid-key" }; } });
	await assert.rejects(first.service.login("chatgpt"), /auth-credential-invalid/);
	const second = setup({ async login() { return { ...fresh(), expires: instant + 10_000 }; }, async refresh() { return { ...fresh(), access: "sk-paid-key" }; } });
	await second.service.login("chatgpt");
	assert.equal((await second.service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 })).ok, false);
	const third = setup();
	await third.service.login("chatgpt");
	const path = join(third.storeDir, "chatgpt.json");
	const saved = JSON.parse(readFileSync(path, "utf8"));
	writeFileSync(path, JSON.stringify({ ...saved, credential: { ...saved.credential, access: "sk-paid-key" } }));
	assert.equal((await third.service.check("openai")).reason, "auth-credential-invalid");
});

test("known earliest refresh time defers freely without invoking renewal or writing an uncertain marker", async () => {
	let calls = 0;
	const { service, store } = setup({ async login() { return { ...fresh(), expires: instant + 10_000, earliestRefreshAt: instant + 60_000 }; }, async refresh() { calls++; return fresh(); } });
	await service.login("chatgpt");
	const before = structuredClone(store.read("chatgpt"));
	assert.deepEqual(await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 }), { ok: false, reason: "auth-refresh-too-early", wait: "subscription-auth", until: instant + 60_000, unavailable: false, connection: "chatgpt" }, "issue #1298: the wait names its connection, which the job's record carries");
	assert.equal(calls, 0);
	assert.deepEqual(store.read("chatgpt"), before);
});

test("local logout clears credentials even when its adapter is missing or tampered", async () => {
	for (const code of ["ENOENT", "auth-adapter-unpinned"]) {
		let broken = false;
		let revoked = 0;
		const { service, store } = setup({ async validate() { if (broken) { const error = new Error(code); error.code = code; throw error; } }, async revoke() { revoked++; return { confirmed: true }; } });
		await service.login("chatgpt");
		const { snapshot } = await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 });
		broken = true;
		assert.deepEqual(await service.logout("chatgpt"), { id: "chatgpt", state: "disconnected", remoteRevocationConfirmed: false });
		assert.equal(store.read("chatgpt").credential, null);
		assert.equal(await service.validateSnapshot(snapshot), false);
		assert.equal(revoked, 0);
	}
});

test("damaged live policy refuses determinately without falling through to an API credential", async () => {
	let current = structuredClone(policy);
	const service = createAuthService({ readPolicy: () => current, storeDir: join(tempDir("auth-live-policy-"), "private"), host: "host-a", now, adapters: { "openai-chatgpt": { async login() { return fresh(); } } } });
	await service.login("chatgpt");
	assert.equal((await service.check("openai")).ok, true);
	current = "{ damaged policy";
	assert.deepEqual(await service.check("openai"), { ok: false, managed: true, reason: "auth-policy-invalid", unavailable: false });
	assert.deepEqual(await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 }), { ok: false, managed: true, reason: "auth-policy-invalid", unavailable: false });
});

test("transient policy I/O stays retryable and emits a closed reason without private paths", async () => {
	const service = createAuthService({ readPolicy() { throw Object.assign(new Error("EIO /private/operator/credential-secret"), { code: "EIO" }); }, storeDir: join(tempDir("auth-policy-io-"), "private"), host: "host-a", now, adapters: {} });
	const result = await service.check("openai");
	assert.deepEqual(result, { ok: false, managed: true, reason: "auth-policy-unavailable", unavailable: true });
	assert.equal(JSON.stringify(result).includes("operator"), false);
	assert.equal(JSON.stringify(result).includes("credential-secret"), false);
});

test("policy damage or I/O between preview and preparation retains the correct refusal class", async () => {
	for (const transient of [false, true]) {
		let armed = false;
		let reads = 0;
		const service = createAuthService({ readPolicy() { if (armed && ++reads === 2) { if (transient) throw Object.assign(new Error("/private/operator/secret"), { code: "EIO" }); return "{ damaged"; } return policy; }, storeDir: join(tempDir("auth-policy-race-"), "private"), host: "host-a", now, adapters: { "openai-chatgpt": { async login() { return fresh(); } } } });
		await service.login("chatgpt"); armed = true;
		const result = await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 });
		assert.equal(result.ok, false);
		assert.equal(result.managed, true);
		assert.equal(result.unavailable, transient);
		assert.equal(result.reason, transient ? "auth-state-unavailable" : "auth-policy-invalid");
		assert.equal(JSON.stringify(result).includes("operator"), false);
	}
});

test("Anthropic login, refresh and stored rows cannot substitute an API key or malformed bearer", async () => {
	const id = "claude";
	const adapterId = "pi-anthropic-oauth@0.3.6";
	const claudePolicy = { version: 1, connections: [{ id, provider: "anthropic", adapter: adapterId, ownerHost: "host-a", root: "/reviewed/claude", digest: "a".repeat(64) }], bindings: { anthropic: id } };
	for (const bad of ["sk-ant-api03-not-oauth", "sk-ant-oat with spaces"]) {
		const storeDir = join(tempDir("claude-invalid-"), "private");
		const store = createAuthStore({ dir: storeDir });
		let loginAccess = bad;
		const adapter = { validate() {}, login: async () => ({ ...fresh(), access: loginAccess, expires: instant + 10_000 }), refresh: async () => ({ ...fresh(), access: bad }) };
		const service = createAuthService({ policy: claudePolicy, host: "host-a", now, store, adapters: { [adapterId]: adapter } });
		await assert.rejects(service.login(id), /auth-credential-invalid/);
		loginAccess = "sk-ant-oat-valid-fixture";
		await service.login(id);
		assert.equal((await service.prepareSnapshot("anthropic", { deadlineAt: instant + 30 * 60_000 })).ok, false, "invalid renewal cannot enter a snapshot");
		await service.login(id);
		const path = join(storeDir, `${id}.json`);
		const saved = JSON.parse(readFileSync(path, "utf8"));
		writeFileSync(path, JSON.stringify({ ...saved, credential: { ...saved.credential, access: bad } }));
		assert.equal((await service.check("anthropic")).reason, "auth-credential-invalid");
		const prepared = await service.prepareSnapshot("anthropic", { deadlineAt: instant + 30 * 60_000 });
		assert.equal(prepared.ok, false);
		assert.equal(prepared.snapshot, undefined);
	}
});

test("logout after an adapter change does not invent remote revocation of the old grant", async () => {
	const { service, storeDir } = setup();
	await service.login("chatgpt");
	const path = join(storeDir, "chatgpt.json");
	const saved = JSON.parse(readFileSync(path, "utf8"));
	writeFileSync(path, JSON.stringify({ ...saved, adapter: "previous-adapter" }));
	const result = await service.logout("chatgpt");
	assert.equal(result.remoteRevocationConfirmed, false);
	assert.equal(JSON.parse(readFileSync(path, "utf8")).credential, null);
});

// Issue #1252: a ChatGPT sign-in reaches only its Codex catalog. A model it does not offer is refused by the binding alone,
// before the sign-in's state is read, so a disconnected connection and a connected one answer it alike, and never as a
// fault to retry.
test("a ChatGPT connection refuses a model its Codex catalog does not offer, before the sign-in, as a closed reason (#1252)", async () => {
	const { service } = setup();
	const before = await service.check("openai", { model: "gpt-5.4-mini" });
	assert.deepEqual([before.ok, before.managed, before.reason, before.unavailable], [false, true, "auth-model-not-offered", false]);
	assert.equal((await service.check("openai", { model: "gpt-5.6-luna" })).reason, "auth-reauth-required", "an offered model reaches the sign-in's own answer");
	await service.login("chatgpt");
	assert.equal((await service.check("openai", { model: "gpt-5.4-mini", api: "openai-responses", baseUrl: "https://api.openai.com/v1" })).reason, "auth-model-not-offered");
	assert.equal((await service.check("openai", { model: "gpt-5.6-luna", api: "openai-responses", baseUrl: "https://api.openai.com/v1" })).ok, true);
	assert.equal((await service.check("openai")).ok, true, "a check that names no model (doctor's, the binding's) is not judged");
	assert.deepEqual(await service.check("anthropic", { model: "gpt-5.4-mini" }), { ok: true, managed: false }, "an unbound provider stays unmanaged");
});

// ── Several logins of one provider on one host (issue #1605) ────────────────────────────────────────────────────────

test("whether two logins are one account is one closed word, and nothing of the account is said", async () => {
	const row = (id, more = {}) => ({ id, provider: "openai", adapter: "openai-chatgpt", ownerHost: "host-a", ...more });
	const claude = (id) => ({ id, provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.6", ownerHost: "host-a", root: `/opt/${id}`, digest: "a".repeat(64) });
	const connections = [row("one"), row("two"), row("three"), row("four"), row("far", { ownerHost: "host-b" }), claude("claude-one"), claude("claude-two")];
	const SUBJECTS = { one: "user-secret-1", two: "user-secret-2", three: "user-secret-1", four: undefined, "claude-one": undefined, "claude-two": undefined };
	const adapter = { async login({ connection }) { return { credential: { ...fresh(), access: connection.provider === "openai" ? "access-secret" : "sk-ant-oat01-secret" }, registration: { hostId: "h", ...(SUBJECTS[connection.id] ? { subject: SUBJECTS[connection.id] } : {}) } }; } };
	const serviceOf = (rows) => createAuthService({ policy: { version: 1, connections: rows, bindings: {} }, host: "host-a", now, storeDir: join(tempDir("auth-same-"), "private"), adapters: { "openai-chatgpt": adapter, "pi-anthropic-oauth@0.3.6": adapter } });
	const service = serviceOf(connections);
	const words = async (from = service) => Object.fromEntries((await from.status()).map(({ id, sameAccount = null }) => [id, sameAccount]));
	assert.deepEqual(await words(), { one: "unknown", two: "unknown", three: "unknown", four: "unknown", far: null, "claude-one": "unknown", "claude-two": "unknown" }, "nobody signed in");
	for (const id of Object.keys(SUBJECTS)) await service.login(id);
	assert.deepEqual(await words(), { one: "same-as:three", two: "unknown", three: "same-as:one", four: "unknown", far: null, "claude-one": "unknown", "claude-two": "unknown" }, "a different subject proves nothing, so nobody is told that the account is another");
	assert.doesNotMatch(JSON.stringify(await service.status()), /user-secret|subject/);
	await service.logout("three");
	assert.equal((await words()).one, "unknown", "a login that is signed out is no login of that account now");
	// The only login of its provider: there is nothing to say, and its row is what it always was.
	const alone = serviceOf([row("one"), row("far", { ownerHost: "host-b" }), claude("claude-one")]);
	await alone.login("one");
	assert.equal((await alone.status()).some((entry) => Object.hasOwn(entry, "sameAccount")), false);
});

test("a login's name and plan are on its owner's status alone, never on a check, a snapshot or another host's row", async () => {
	const named = { version: 2, connections: [{ ...policy.connections[0], name: "Work-name", plan: "Pro-plan" }, { ...policy.connections[0], id: "far", ownerHost: "host-b", name: "Far-name", plan: "Far-plan" }], bindings: { openai: "chatgpt" } };
	const service = createAuthService({ policy: named, storeDir: join(tempDir("auth-named-"), "private"), host: "host-a", now, adapters: { "openai-chatgpt": { async login() { return fresh(); } } } });
	await service.login("chatgpt");
	const rows = await service.status();
	assert.deepEqual(rows.map(({ id, name = null, plan = null }) => [id, name, plan]), [["chatgpt", "Work-name", "Pro-plan"], ["far", null, null]]);
	const checked = await service.check("openai");
	const prepared = await service.prepareSnapshot("openai", { deadlineAt: instant + 30 * 60_000 });
	assert.equal(prepared.ok, true);
	assert.doesNotMatch(JSON.stringify([checked, prepared]), /Work-name|Pro-plan/);
	assert.equal(await service.validateSnapshot(prepared.snapshot), true);
	named.connections[0] = { ...named.connections[0], name: "Renamed", plan: "Other" };
	assert.equal(await service.validateSnapshot(prepared.snapshot), true, "a new name leaves a running job alone");
});

test("a file of a version this build does not know stops every provider of the host, one on a key too, and is no provider without a login", async () => {
	let current = structuredClone(policy);
	const service = createAuthService({ readPolicy: () => current, storeDir: join(tempDir("auth-newer-"), "private"), host: "host-a", now, adapters: { "openai-chatgpt": { async login() { return fresh(); } } } });
	await service.login("chatgpt");
	current = { ...current, version: 3 };
	for (const provider of ["openai", "openrouter"]) assert.deepEqual(await service.check(provider), { ok: false, managed: true, reason: "auth-policy-invalid", unavailable: false });
	await assert.rejects(service.status(), { code: "auth-policy-invalid" }, "so nothing is published, and the last status runs out");
});

/** A login whose clock moves on where a busy host is slow: `at.check` before the lock, `at.lock` inside it, `at.refresh` in a renewal. */
function slowHost({ expires, renewed = instant + 3600_000, at }) {
	let clock = instant;
	let measured = false;
	const store = createAuthStore({ dir: join(tempDir("dispatch-auth-slow-"), "private") });
	const calls = [];
	const slow = (where) => { if (measured) clock += at[where] ?? 0; };
	const adapter = {
		async login() { return { ...fresh(), expires }; },
		async validate() { slow("check"); },
		async refresh() { calls.push("refresh"); slow("refresh"); return { ...fresh(), access: "access-renewed", expires: renewed }; },
		async usage({ access }) { calls.push(access); return { seen: true }; },
	};
	const service = createAuthService({ policy, host: "host-a", now: () => clock, adapters: { "openai-chatgpt": adapter }, store: { ...store, transaction: (id, fn, opts) => store.transaction(id, (saved, write) => { slow("lock"); return fn(saved, write); }, opts) } });
	return { calls, read: async () => { await service.login("chatgpt"); measured = true; return service.usage("chatgpt"); } };
}

test("issue #1746: a usage read that nobody waits for never renews, so a renewal without an answer can't take a login from its jobs", async () => {
	let clock = instant;
	const store = createAuthStore({ dir: join(tempDir("dispatch-auth-page-"), "private") }), calls = [];
	const adapter = { async login() { return { ...fresh(), expires: instant + 3600_000 }; }, async validate() {}, async refresh() { calls.push("refresh"); throw new TypeError("fetch failed"); }, async usage() { calls.push("usage"); return { seen: true }; } };
	const service = createAuthService({ policy, host: "host-a", now: () => clock, adapters: { "openai-chatgpt": adapter }, store });
	await service.login("chatgpt");
	assert.equal((await service.usage("chatgpt", { renew: false })).kind, "observation");
	clock = instant + 2 * 3600_000;
	assert.deepEqual(await service.usage("chatgpt", { renew: false }), { kind: "unavailable", reason: "auth-snapshot-too-short" });
	assert.deepEqual([calls, store.read("chatgpt").state], [["usage"], "connected"]);
	// A person's own read may, and what it leaves behind is why a page's may not.
	assert.equal((await service.usage("chatgpt")).kind, "unavailable");
	assert.deepEqual([calls, store.read("chatgpt").state], [["usage", "refresh"], "refresh-uncertain"]);
});

test("issue #1639: a usage read on a slow host gives a reading, however long the check, the lock or a renewal took", async () => {
	const hour = instant + 3600_000;
	for (const [what, options, calls] of [
		["the issue's case: 1,001 ms inside the lock", { expires: hour, at: { lock: 1_001 } }, ["access-secret"]],
		["longer than the whole read may take", { expires: hour, at: { lock: AUTH_USAGE_LEASE_MS + 1 } }, ["access-secret"]],
		["before the lock", { expires: hour, at: { check: AUTH_USAGE_LEASE_MS + 1 } }, ["access-secret"]],
		["in a renewal", { expires: instant + 60_000, at: { refresh: AUTH_USAGE_LEASE_MS + 1 } }, ["refresh", "access-renewed"]],
	]) {
		const h = slowHost(options);
		const got = await h.read();
		assert.deepEqual([got.kind, got.reason, got.payload], ["observation", undefined, { seen: true }], what);
		assert.deepEqual(h.calls, calls, what);
	}
});

test("issue #1639: a sign-in that is too short for a usage read still says so, on a slow host and on a quick one", async () => {
	for (const at of [{}, { lock: 1_001, refresh: 1_001 }]) {
		// Renewed, and what came back lasts no longer than the margin asks.
		const h = slowHost({ expires: instant + 60_000, renewed: instant + AUTH_SNAPSHOT_MARGIN_MS, at });
		assert.deepEqual(await h.read(), { kind: "unavailable", reason: "auth-snapshot-too-short" });
		assert.deepEqual(h.calls, ["refresh"], "and the provider is not asked");
	}
	// A machine that slept through the renewal: the new token is over before it is used.
	const slept = slowHost({ expires: instant + 60_000, at: { refresh: 3600_000 } });
	assert.deepEqual([await slept.read(), slept.calls], [{ kind: "unavailable", reason: "auth-snapshot-too-short" }, ["refresh"]]);
});
