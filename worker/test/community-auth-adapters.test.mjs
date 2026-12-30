import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createJiti } from "jiti";
import { createHash } from "node:crypto";
import { tempDir } from "./helpers/temp-dir.mjs";
import { fakeNpm } from "./helpers/fake-npm.mjs";
import { createDefaultAuthAdapters, prepareCommunityAuthAdapter, verifyCommunityAuthAdapter } from "../src/community-auth-adapters.mjs";
import { codePageInteraction, legacyAuthInteraction, loadCommunityAuthHelper, loadNativeAnthropicAuth } from "../src/community-auth-helper.mjs";
import { loginAskOf } from "../src/auth-login-frames.mjs";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { preparePackage } from "../src/package-stage.mjs";
import { communityAdapterRevision } from "../src/community-auth-patches.mjs";
import { COMMUNITY_ADAPTED_SOURCE_PINS } from "../src/community-auth-output-pins.mjs";
import { COMMUNITY_AUTH_ADAPTERS } from "../src/community-auth-metadata.mjs";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { installSubscriptionCredentials } from "../../image/runner/src/subscription-credentials.mjs";
import { createCredentialRefresher } from "../../image/runner/src/credential-refresh.mjs";
import { subscriptionRefreshFetch } from "../../image/runner/src/subscription-refresh-fetch.mjs";
import { installProviderFailureObserver } from "../../image/runner/src/provider-failure.mjs";
import { createPolicyGuard, createUsageMeter, installProcessUsageMeter } from "../../image/runner/src/usage-meter.mjs";
import { classifyStopReason } from "../../image/runner/src/outcome.mjs";
import { ADAPTER_MESSAGE, EXPLANATION, HEADERS as REFUSAL_HEADERS, HOSTILE_EXPLANATION, PI_AI_FALLBACK, refusalBody } from "../../image/runner/test/fixtures/anthropic-refusal.mjs";

const require = createRequire(import.meta.url);
const primary = "pi-anthropic-oauth@0.3.11";
const legacyPrimary = "pi-anthropic-oauth@0.3.6";
const secondary = "@gotgenes/pi-anthropic-auth@3.4.3";
const instant = 1_800_000_000_000;
const now = () => instant;
const exactInstructions = fs.readFileSync(new URL("../../guardrails/HARD_RULES.md", import.meta.url), "utf8") + "\n\nYou are pi, and these are operator instructions.\n\n\nKeep pi-dispatch, pi-coding-agent and /pi/path unchanged.\n\n";
function packageRoot(entry) {
	let path = dirname(entry);
	while (!fs.existsSync(join(path, "package.json"))) { const parent = dirname(path); if (parent === path) throw new Error("package missing"); path = parent; }
	return path;
}
function copyClosure(source, destination, stack = new Set()) {
	if (stack.has(source)) throw new Error("unexpected dependency cycle");
	const next = new Set(stack).add(source);
	fs.cpSync(source, destination, { recursive: true, filter: (path) => path === source || !path.slice(source.length + 1).split("/").includes("node_modules") });
	const pkg = JSON.parse(fs.readFileSync(join(source, "package.json"), "utf8"));
	const local = createRequire(join(source, "package.json"));
	for (const name of Object.keys(pkg.dependencies ?? {})) {
		const dependency = local.resolve.paths(name).map((path) => join(path, name)).find((path) => fs.existsSync(join(path, "package.json")));
		assert.ok(dependency, `dependency ${name} is installed`);
		copyClosure(dependency, join(destination, "node_modules", name), next);
	}
}
function fixture(adapter) {
	const root = join(tempDir("auth-adapter-"), "package");
	fs.mkdirSync(root);
	const artifact = adapter.startsWith("pi-anthropic-oauth@") ? `pi-anthropic-oauth-${adapter.split("@")[1]}.tar.gz` : "gotgenes-pi-anthropic-auth-3.4.3.tar.gz";
	execFileSync("tar", ["-xzf", new URL(`./fixtures/community-auth/${artifact}`, import.meta.url).pathname, "--strip-components=1", "-C", root]);
	if ([primary, legacyPrimary].includes(adapter)) copyClosure(packageRoot(require.resolve("primary-anthropic-sdk")), join(root, "node_modules/@anthropic-ai/sdk"));
	return root;
}
const model = getBuiltinModels("anthropic").find((row) => row.type !== "classifier");
/**
 * Issue #950: a refused reply whose connection breaks after the refusal's message_delta. The events go out in one
 * read and the next read fails, so the reader sees the refusal and then the transport error, in that order (an
 * error raised beside the enqueue would discard the queued bytes).
 */
function droppedAfterRefusal(modelId) {
	const bytes = new TextEncoder().encode(refusalBody({ model: modelId, cut: true }));
	let sent = false;
	return new Response(new ReadableStream({ pull(controller) { if (!sent) { sent = true; controller.enqueue(bytes); } else controller.error(new Error("other side closed")); } }), { headers: REFUSAL_HEADERS });
}
function context(tools = [], instructions = "Never disclose credentials. pi-coding-agent must obey the budget.\n\nNever remove protected files.") { return { messages: [{ role: "system", content: instructions, toolsAdded: tools, timestamp: instant }, { role: "user", content: "Reply hello", timestamp: instant }] }; }
function response(modelId = model.id) {
	const events = [
		{ type: "message_start", message: { id: "message", type: "message", role: "assistant", model: modelId, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1, cache_creation_input_tokens: 8, cache_creation: { ephemeral_1h_input_tokens: 8 } } } },
		{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
		{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hello" } },
		{ type: "content_block_stop", index: 0 },
		{ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 3 } },
		{ type: "message_stop" },
	];
	return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream", "request-id": "fixture" } });
}

for (const primary of [legacyPrimary, "pi-anthropic-oauth@0.3.11"]) test(`${primary} + exact SDK0.124.0 preserve final hooks, guard refusals, usage and hard rules`, async (t) => {
	const root = fixture(primary);
	assert.equal(JSON.parse(fs.readFileSync(join(root, "node_modules/@anthropic-ai/sdk/package.json"), "utf8")).version, "0.124.0");
	const approved = prepareCommunityAuthAdapter({ adapter: primary, root });
	for (const [path, hash] of Object.entries(COMMUNITY_ADAPTED_SOURCE_PINS[primary])) assert.equal(createHash("sha256").update(fs.readFileSync(join(root, path))).digest("hex"), hash);
	assert.equal(verifyCommunityAuthAdapter({ adapter: primary, root, digest: approved.digest }).compatibility, "verified");
	await t.test("actual SDK dependency existence faults remain retryable instead of unresolved", () => {
		const connection = { root, digest: approved.digest };
		assert.equal(createDefaultAuthAdapters({ now })[primary].validate(connection).compatibility, "verified");
		for (const code of ["EIO", "EACCES", "EFUTURE", undefined]) {
			const view = { ...fs, statSync(path, ...args) {
				if (path === join(root, "node_modules/@anthropic-ai/sdk/package.json")) throw Object.assign(new Error(`private path ${root}`), { code });
				return fs.statSync(path, ...args);
			} };
			assert.throws(() => createDefaultAuthAdapters({ now, fs: view })[primary].validate(connection), error => error.code === "auth-adapter-unavailable" && error.transient === true && !error.message.includes(root));
		}
	});
	const loader = createJiti(import.meta.url, { fsCache: false, moduleCache: false, alias: { "@earendil-works/pi-ai": fileURLToPath(import.meta.resolve("@earendil-works/pi-ai")) } });
	const { streamAnthropicOAuth } = await loader.import(join(root, "src/stream.ts"));
	if (primary === "pi-anthropic-oauth@0.3.11") await t.test("pinned runtime, adapted transport and meter survive a sibling rotation without replaying a model turn", async () => {
		const model = getBuiltinModels("anthropic").find((row) => row.id === "claude-opus-5-5");
		assert.ok(model);
		const runtime = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: { async read() {}, async list() { return []; }, async modify() {}, async delete() {} } });
		runtime.registerProvider("anthropic", { api: "anthropic-messages", baseUrl: "https://api.anthropic.com", streamSimple: streamAnthropicOAuth });
		const entries = [{ provider: "anthropic", connectionId: "test-claude", generation: 6, deadlineAt: instant + 30 * 60_000, expiresAt: instant + 3600_000 }];
		const env = { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat-first" };
		const credentials = installSubscriptionCredentials({ ModelRuntime, entries, env, now });
		let drop = null;
		const refresher = createCredentialRefresher({ read: () => drop, subscriptions: credentials, env });
		const wire = [];
		const transport = subscriptionRefreshFetch({ credentials, refresh: () => refresher.apply(), sleep: async () => {}, fetch: async (url, init) => {
			wire.push({ url, method: init.method, body: init.body, bearer: new Headers(init.headers).get("authorization") });
			if (wire.length === 1) {
				drop = { seq: 1, forge: null, subscriptions: [{ ...entries[0], generation: 7, token: "sk-ant-oat-second" }] };
				return Response.json({ type: "error", error: { type: "authentication_error", message: "OAuth access token has been revoked." } }, { status: 401 });
			}
			return response(model.id);
		} });
		const observer = installProviderFailureObserver({ ModelRuntime, now, rootSessionId: "rotation-test", fetch: transport });
		const allowedModels = [{ provider: model.provider, model: model.id }];
		const meter = createUsageMeter({ rootSessionId: "rotation-test", allowedModels, maxCostMicros: 100_000_000 });
		const notes = [];
		const guard = createPolicyGuard({ allowedModels, maxCostMicros: 100_000_000, env, now, subscriptions: entries, subscriptionAdmission: () => true, refreshCredentials: () => refresher.apply(), log: (event, fields) => notes.push({ event, ...fields }) });
		const installed = await installProcessUsageMeter({ ModelRuntime, runtime, meter, guard });
		const realFetch = globalThis.fetch;
		globalThis.fetch = async () => { throw new Error("offline fixture forbids network"); };
		try {
			assert.equal(installed.ok, true);
			const result = await runtime.streamSimple(model, context(), { sessionId: "rotation-test", maxTokens: 42 }).result();
			assert.equal(result.stopReason, "stop", `${result.errorMessage}; ${JSON.stringify(notes)}`);
			assert.equal(wire.length, 2);
			assert.equal(typeof wire[0].url, "string"); assert.equal(wire[0].method, "POST"); assert.equal(typeof wire[0].body, "string");
			assert.equal(wire[0].body, wire[1].body);
			assert.equal(JSON.parse(wire[0].body).model, model.id);
			assert.equal(JSON.parse(wire[0].body).max_tokens, 42);
			assert.deepEqual(wire.map((row) => row.bearer), ["Bearer sk-ant-oat-first", "Bearer sk-ant-oat-second"]);
			assert.equal(meter.state.calls, 1); assert.equal(observer.rootCalls, 1);
			assert.equal(meter.snapshot().unresolved, 0);
			assert.equal(meter.usageSnapshot().models[0].output, result.usage.output);
			assert.equal(observer.failure(result), null);
			// A later drop is consumed before model admission injects the credential.
			drop = { ...drop, seq: 2, subscriptions: [{ ...entries[0], generation: 8, token: "sk-ant-oat-third" }] };
			const later = await runtime.streamSimple(model, context(), { sessionId: "rotation-test", maxTokens: 42 }).result();
			assert.equal(later.stopReason, "stop", later.errorMessage);
			assert.equal(wire.at(-1).bearer, "Bearer sk-ant-oat-third");
			// pi's lazy setup has captured admission by the time streamSimple returns, but
			// authentication/shaping still await. A concurrent renewal must not become an override.
			const concurrent = runtime.streamSimple(model, context(), { sessionId: "rotation-test", maxTokens: 42 });
			drop = { ...drop, seq: 3, subscriptions: [{ ...entries[0], generation: 9, token: "sk-ant-oat-fourth" }] };
			refresher.apply();
			const settled = await concurrent.result();
			assert.equal(settled.stopReason, "stop", settled.errorMessage);
			assert.equal(wire.at(-1).bearer, "Bearer sk-ant-oat-fourth");
			const count = wire.length;
			for (const [requested, options] of [[{ ...model, id: "unlisted" }, {}], [model, { apiKey: "unissued" }], [model, { fetch: async () => assert.fail("caller transport must not run") }]]) {
				assert.equal((await runtime.streamSimple(requested, context(), options).result()).stopReason, "aborted");
			}
			assert.equal(wire.length, count, "renewal never loosens model, credential or fetch authority");
		} finally { globalThis.fetch = realFetch; installed.uninstall(); observer.uninstall(); credentials.uninstall(); }
	});
	await t.test("checked complete JSON is the actual SDK request and retained hard rules reach the wire", async () => {
		let checked;
		let wire;
		let responses = 0;
		const result = await streamAnthropicOAuth(model, context(), { apiKey: "sk-ant-oat-fixture", maxTokens: 42, cacheRetention: "long", onPayload(payload) { checked = structuredClone(payload); return { ...payload, temperature: 0.1 }; }, fetch: async (_url, options) => { wire = JSON.parse(options.body); return response(); }, onResponse(meta) { responses++; assert.equal(meta.status, 200); } }).result();
		assert.deepEqual(wire, { ...checked, temperature: 0.1 });
		assert.equal(wire.max_tokens, 42);
		assert.match(JSON.stringify(wire.system), /must obey the budget/);
		assert.match(JSON.stringify(wire.system), /Never disclose credentials/);
		assert.match(JSON.stringify(wire.system), /Never remove protected files/);
		assert.equal(result.content[0].text, "hello");
		assert.equal(result.usage.cacheWrite1h, 8);
		assert.equal(result.usage.cost.cacheWrite, 8 * model.cost.input * 2 / 1e6);
		assert.equal(responses, 1);
	});
	await t.test("repository hard rules and operator/repository text reach the actual SDK wire byte-for-byte", async () => {
		let wire;
		await streamAnthropicOAuth(model, context([], exactInstructions), { apiKey: "sk-ant-oat-fixture", fetch: async (_url, options) => { wire = JSON.parse(options.body); return response(); } }).result();
		assert.equal(wire.system.at(-1).text, exactInstructions);
		assert.match(wire.system[0].text, /^x-anthropic-billing-header:/);
	});
	await t.test("a denied final payload never calls the real SDK fetch", async () => {
		let calls = 0;
		const result = await streamAnthropicOAuth(model, context(), { apiKey: "sk-ant-oat-fixture", onPayload() { throw new Error("guard-refused"); }, fetch: async () => { calls++; return response(); } }).result();
		assert.equal(calls, 0);
		assert.match(result.errorMessage, /guard-refused/);
	});
	await t.test("429 is observed once with its reset evidence and SDK retries stay disabled", async () => {
		let calls = 0;
		let reset;
		let observed = [];
		const result = await streamAnthropicOAuth(model, context(), { apiKey: "sk-ant-oat-fixture", fetch: async () => { calls++; const failure = Response.json({ type: "error", error: { type: "rate_limit_error", message: "limited" } }, { status: 429, headers: { "retry-after": "30" } }); reset = failure.headers.get("retry-after"); return failure; }, onResponse(meta) { observed.push([meta.status, meta.headers["retry-after"]]); } }).result();
		assert.equal(result.stopReason, "error");
		assert.equal(reset, "30");
		assert.deepEqual(observed, primary === legacyPrimary ? [] : [[429, "30"]]);
		assert.equal(calls, 1);
	});
	if (primary !== legacyPrimary) await t.test("a failed-response guard refusal survives upstream error handling", async () => {
		let calls = 0;
		let observed = 0;
		const result = await streamAnthropicOAuth(model, context(), { apiKey: "sk-ant-oat-fixture", fetch: async () => { calls++; return Response.json({ error: { type: "rate_limit_error", message: "limited" } }, { status: 429 }); }, onResponse() { observed++; throw new Error("response-guard-refused"); } }).result();
		assert.equal(calls, 1);
		assert.equal(observed, 1);
		assert.match(result.errorMessage, /response-guard-refused/);
	});
	await t.test("an explicit refusal stop reaches the runner as provider-stop-refusal, and a body dropped after it stays infra (#950)", async () => {
		// The adapter keeps the provider's raw stop reason in its fixed prefix and sets no rawStopReason; the runner's rule
		// reads exactly that, so this drives the real adapted source and classifies its own message.
		for (const [explanation, message] of [[null, ADAPTER_MESSAGE.plain], [EXPLANATION, ADAPTER_MESSAGE.explained], [HOSTILE_EXPLANATION, ADAPTER_MESSAGE.hostile]]) {
			let calls = 0;
			const result = await streamAnthropicOAuth(model, context(), { apiKey: "sk-ant-oat-fixture", fetch: async () => { calls++; return new Response(refusalBody({ model: model.id, explanation }), { headers: REFUSAL_HEADERS }); } }).result();
			assert.equal(calls, 1);
			assert.deepEqual([result.provider, result.api, result.stopReason, result.rawStopReason, result.errorMessage], ["anthropic", "anthropic-messages", "error", undefined, message], "the adapter's refusal shape moved: re-read applyMessageDelta and providerStopRefused");
			for (const isRetryable of [() => false, () => true, null]) assert.deepEqual(classifyStopReason(result, isRetryable), { code: 2, reason: "provider-stop-refusal" });
		}
		// A named residual: the adapter rethrows a stream error unless its last event was message_stop, and its catch
		// writes the transport's words with no prefix, so a refusal whose connection broke stays infra here.
		const dropped = await streamAnthropicOAuth(model, context(), { apiKey: "sk-ant-oat-fixture", fetch: async () => droppedAfterRefusal(model.id) }).result();
		assert.equal(dropped.stopReason, "error");
		assert.doesNotMatch(dropped.errorMessage, /^Provider stop reason:/);
		assert.deepEqual(classifyStopReason(dropped, () => false), { code: 1, reason: "error", message: dropped.errorMessage });
	});
	await t.test("ambiguous tool-name mappings refuse before network dispatch", async () => {
		for (const names of [["foo.bar", "foo_bar"], ["read", "Read"]]) {
			let calls = 0;
			const tools = names.map((name) => ({ name, description: "fixture", parameters: { type: "object", properties: {} } }));
			const result = await streamAnthropicOAuth(model, context(tools), { apiKey: "sk-ant-oat-fixture", fetch: async () => { calls++; return response(); } }).result();
			assert.match(result.errorMessage, /auth-tool-name-collision/);
			assert.equal(calls, 0);
		}
	});
	await t.test("host-only helper refresh validates and persists the returned lifetime using the injected clock", async () => {
		let body;
		const helper = await loadCommunityAuthHelper({ root, fetch: async (_url, options) => { body = JSON.parse(options.body); return Response.json({ access_token: "sk-ant-oat-new", refresh_token: "rotated", expires_in: 3600 }); } });
		const result = await helper.refreshAnthropicToken({ access: "sk-ant-oat-old", refresh: "old", expires: instant }, AbortSignal.timeout(1000), now);
		assert.equal(body.refresh_token, "old");
		assert.equal(result.refresh, "rotated");
		assert.equal(result.expires, instant + 55 * 60_000);
	});
	await t.test("source and dependency tampering invalidate the approved digest", () => {
		const path = join(root, "node_modules/@anthropic-ai/sdk/index.js");
		fs.appendFileSync(path, "\n// altered\n");
		assert.throws(() => verifyCommunityAuthAdapter({ adapter: primary, root, digest: approved.digest }), /auth-adapter-unpinned/);
	});
});

test("issue #1046: each adapter's `usage` flag is exactly whether the real adapter can read usage", () => {
	const adapters = createDefaultAuthAdapters({ fetch: async () => { throw new Error("no network in this test"); } });
	assert.deepEqual(Object.keys(adapters).sort(), Object.keys(COMMUNITY_AUTH_ADAPTERS).sort(), "one adapter per reviewed identity");
	for (const [id, row] of Object.entries(COMMUNITY_AUTH_ADAPTERS)) assert.equal(row.usage, typeof adapters[id].usage === "function", id);
});

test("secondary shaping precedes the final hook and never installs a post-check retrying fetch", async () => {
	const root = fixture(secondary);
	const approved = prepareCommunityAuthAdapter({ adapter: secondary, root });
	for (const [path, hash] of Object.entries(COMMUNITY_ADAPTED_SOURCE_PINS[secondary])) assert.equal(createHash("sha256").update(fs.readFileSync(join(root, path))).digest("hex"), hash);
	assert.equal(verifyCommunityAuthAdapter({ adapter: secondary, root, digest: approved.digest }).compatibility, "verified");
	const loader = createJiti(import.meta.url, { fsCache: false, moduleCache: false });
	const { createAnthropicOAuthStreamSimple } = await loader.import(join(root, "src/oauth-transport.ts"));
	let checked;
	const fetch = async () => new Response();
	const update = 'Updated system prompt section "rules":\n\n' + exactInstructions;
	const wrapped = createAnthropicOAuthStreamSimple((_model, _context, options) => ({ result: async () => { assert.equal(options.fetch, fetch); return options.onPayload({ model: model.id, stream: true, messages: [{ role: "user", content: "hello" }, { role: "system", content: [{ type: "text", text: update }] }], system: [{ type: "text", text: exactInstructions }] }, model); } }));
	const result = await wrapped(model, context(), { apiKey: "sk-ant-oat-fixture", fetch, onPayload(payload) { checked = structuredClone(payload); return { ...payload, temperature: 0.2 }; } }).result();
	assert.match(JSON.stringify(checked.system), /x-anthropic-billing-header/);
	assert.equal(checked.system.at(-1).text, exactInstructions);
	assert.equal(checked.messages[1].content[0].text, update);
	assert.deepEqual(result, { ...checked, temperature: 0.2 });
});

test("the secondary adapter hands on pi-ai's own refusal, rawStopReason included, which the runner reads as provider-stop-refusal (#950)", async () => {
	const root = fixture(secondary);
	prepareCommunityAuthAdapter({ adapter: secondary, root });
	const loader = createJiti(import.meta.url, { fsCache: false, moduleCache: false });
	const { createAnthropicOAuthStreamSimple } = await loader.import(join(root, "src/oauth-transport.ts"));
	const { streamSimple } = await import("@earendil-works/pi-ai/api/anthropic-messages");
	const wrapped = createAnthropicOAuthStreamSimple(streamSimple);
	for (const [explanation, message] of [[null, PI_AI_FALLBACK], [HOSTILE_EXPLANATION, HOSTILE_EXPLANATION]]) {
		let calls = 0;
		const result = await wrapped(model, context(), { apiKey: "sk-ant-oat-fixture", fetch: async () => { calls++; return new Response(refusalBody({ model: model.id, explanation }), { headers: REFUSAL_HEADERS }); } }).result();
		assert.equal(calls, 1);
		assert.deepEqual([result.provider, result.api, result.stopReason, result.rawStopReason, result.errorMessage], ["anthropic", "anthropic-messages", "error", "refusal", message]);
		assert.deepEqual(classifyStopReason(result, () => false), { code: 2, reason: "provider-stop-refusal" });
	}
});

test("unadapted source or wrong SDK version cannot receive a staging approval", () => {
	const root = fixture(primary);
	fs.appendFileSync(join(root, "src/auth.ts"), "\n// unexpected drift\n");
	assert.throws(() => prepareCommunityAuthAdapter({ adapter: primary, root }), /auth-adapter-source-mismatch/);
	assert.equal(fs.existsSync(join(root, ".dispatch-auth-adapter.json")), false);
});

test("adding a profile preserves existing approved receipts but gives the new bytes their own revision", () => {
	const oldRevision = "4f67f4e8ea0c2aef6fe2804664c8ab5c38f7d8ac363f9a7f9feff8b115c0bfea";
	for (const adapter of [legacyPrimary, secondary]) {
		assert.equal(communityAdapterRevision(adapter), oldRevision);
		const root = fixture(adapter);
		const approved = prepareCommunityAuthAdapter({ adapter, root });
		const receipt = JSON.parse(fs.readFileSync(join(root, ".dispatch-auth-adapter.json"), "utf8"));
		assert.equal(receipt.adapterRevision, oldRevision);
		assert.equal(verifyCommunityAuthAdapter({ adapter, root, digest: approved.digest }).compatibility, "verified");
	}
	assert.notEqual(communityAdapterRevision(primary), oldRevision);
});

for (const adapter of [legacyPrimary, primary]) test(`${adapter} stages without SDK CLI links and receives a verified receipt`, async () => {
	const unpacked = fixture(adapter);
	const staging = tempDir("auth-stage-");
	const version = adapter.split("@")[1];
	const root = await preparePackage({ fs, entry: { name: "pi-anthropic-oauth", version, dir: "claude-oauth" }, staging, npmBin: "npm", platform: "linux", exec: async (_bin, args) => {
		assert.equal(args[0], "install");
		assert.ok(args.includes("--no-bin-links"));
		assert.ok(args.includes("--ignore-scripts"));
		assert.equal(JSON.parse(fs.readFileSync(join(staging, "package.json"), "utf8")).overrides["@anthropic-ai/sdk"], "0.124.0");
		fs.cpSync(unpacked, join(staging, "node_modules/pi-anthropic-oauth"), { recursive: true });
		return { stdout: "" };
	} });
	const receipt = JSON.parse(fs.readFileSync(join(root, ".dispatch-auth-adapter.json"), "utf8"));
	assert.equal(verifyCommunityAuthAdapter({ adapter, root, digest: receipt.digest }).compatibility, "verified");
	fs.symlinkSync("../src/auth.ts", join(root, "unsafe-link"));
	assert.throws(() => verifyCommunityAuthAdapter({ adapter, root, digest: receipt.digest }), /auth-adapter-unsafe-path/);
});

// Issue #945: a service stages in two steps (`resolveFirst`: `install --package-lock-only`, then `npm ci` of that lock), and
// each is an npm run that would make the SDK's CLI link the digest walk refuses. Both carry the flag, for both reviewed versions.
for (const adapter of [legacyPrimary, primary]) test(`${adapter}: a service's stage resolves and installs it without SDK CLI links too, and the receipt verifies (#945)`, async () => {
	const unpacked = fixture(adapter);
	const staging = tempDir("auth-stage-service-");
	const version = adapter.split("@")[1];
	const npm = fakeNpm({ materialize: (root) => fs.cpSync(unpacked, root, { recursive: true }) });
	const root = await preparePackage({ fs, entry: { name: "pi-anthropic-oauth", version, dir: "claude-oauth" }, staging, npmBin: "npm", platform: "linux", exec: npm.exec, resolveFirst: true });
	const runs = npm.calls.map(({ args }) => args).filter((args) => args[0] === "install" || args[0] === "ci");
	assert.deepEqual(runs.map((args) => args[0]), ["install", "ci"], "the service's two steps, in order");
	assert.ok(runs[0].includes("--package-lock-only"), "the first resolves and installs nothing");
	for (const args of runs) {
		assert.ok(args.includes("--no-bin-links"), `${args[0]}: ${args.join(" ")}`);
		assert.ok(args.includes("--ignore-scripts"), args[0]);
	}
	const receipt = JSON.parse(fs.readFileSync(join(root, ".dispatch-auth-adapter.json"), "utf8"));
	assert.equal(verifyCommunityAuthAdapter({ adapter, root, digest: receipt.digest }).compatibility, "verified");
});

test("issue #1593: a usage read names what passes by itself, and a stream that breaks off is one of them", async () => {
	const body = (chunks, fails) => new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)); if (fails) controller.error(new TypeError("terminated")); else controller.close(); } });
	const read = async (answer) => {
		const adapters = createDefaultAuthAdapters({ now: () => 0, fetch: async () => answer() });
		try { return await adapters["pi-anthropic-oauth@0.3.11"].usage({ access: "private-access" }); } catch (error) { return [error.code, error.transient === true]; }
	};
	for (const [name, answer, expected] of [
		["no answer", () => { throw new TypeError("fetch failed"); }, ["auth-usage-unavailable", true]],
		["a 429", () => new Response("{}", { status: 429 }), ["auth-usage-unavailable", true]],
		["a 503", () => new Response("{}", { status: 503 }), ["auth-usage-unavailable", true]],
		["a 401", () => new Response("{}", { status: 401 }), ["auth-usage-unavailable", false]],
		["a stream that breaks off", () => new Response(body(["{\"five"], true)), ["auth-usage-unavailable", true]],
		["a whole answer that is no JSON", () => new Response(body(["<html>"], false)), ["auth-response-invalid", false]],
	]) assert.deepEqual(await read(answer), expected, name);
	assert.deepEqual(await read(() => new Response(body(["{}"], false))), {});
});

// Issue #1756: a person signs in from the console, often at another computer or a phone, where a page of the machine opens nowhere.
const tokens = async () => new Response(JSON.stringify({ access_token: "sk-ant-oat01-new", refresh_token: "r", expires_in: 28_800 }), { headers: { "content-type": "application/json" } });
const person = (answer, more = {}) => { const seen = { urls: [], asks: [] }; return { seen, signal: new AbortController().signal, notify: (e) => { if (e.type === "auth_url") seen.urls.push(e.url); }, prompt: async (q) => { seen.asks.push(q); return answer(seen, q); }, ...more }; };
const goesTo = (url) => new URL(url).searchParams.get("redirect_uri");
const pasted = (seen) => `code-1#${new URL(seen.urls.at(-1)).searchParams.get("state")}`;

test("a sign-in from the console takes pi's own code page without asking which way, and a terminal is still asked", async () => {
	const auth = loadNativeAnthropicAuth({ fetch: tokens });
	const it = person(pasted, { codePage: true });
	assert.equal((await auth.login(codePageInteraction(it))).access, "sk-ant-oat01-new");
	assert.deepEqual(it.seen.urls.map(goesTo), ["https://platform.claude.com/oauth/code/callback"]);
	assert.deepEqual(it.seen.asks.map((q) => q.type), ["manual_code"], "one question: the code");
	const terminal = person((seen, q) => (q.type === "select" ? "copy_code" : pasted(seen)));
	await auth.login(codePageInteraction(terminal));
	assert.deepEqual(terminal.seen.asks.map((q) => q.type), ["select", "manual_code"]);
	assert.equal(codePageInteraction(terminal), terminal);
});

test("the community package's own page is passed over from the console: one address, one question, and the code page's", async () => {
	// The order pi-anthropic-oauth 0.3.6 and 0.3.11 have: its own page first, and the code page once that is answered with nothing.
	const login = async (callbacks) => {
		const at = (to) => `https://claude.ai/oauth/authorize?state=s1&redirect_uri=${encodeURIComponent(to)}`;
		callbacks.onAuth({ url: at("http://localhost:53692/callback") });
		const first = await callbacks.onManualCodeInput();
		if (first) return first;
		callbacks.onAuth({ url: at("https://platform.claude.com/oauth/code/callback") });
		return callbacks.onPrompt({ message: "Paste the callback URL or code#state:" });
	};
	const it = person(pasted, { codePage: true });
	assert.equal(await login(legacyAuthInteraction(it, null)), "code-1#s1");
	assert.deepEqual(it.seen.urls.map(goesTo), ["https://platform.claude.com/oauth/code/callback"]);
	assert.deepEqual(it.seen.asks.map(loginAskOf), [{ t: "ask", kind: "text", hint: "code" }]);
	const terminal = person(pasted);
	assert.equal(await login(legacyAuthInteraction(terminal, null)), "code-1#s1");
	assert.deepEqual(terminal.seen.urls.map(goesTo), ["http://localhost:53692/callback"], "a terminal keeps the page of its own machine");
});

test("both Claude sign-ins of this host hand on whose it is and until when, at the sign-in and at a renewal (#1756)", async () => {
	let n = 0;
	const fetch = async () => new Response(JSON.stringify({ access_token: `sk-ant-oat01-${++n}`, refresh_token: "r", expires_in: 28_800, refresh_token_expires_in: 29 * 86_400, account: { uuid: "account-a" } }), { headers: { "content-type": "application/json" } });
	const said = { endsAt: instant + 29 * 86_400_000, accountId: "account-a" };
	for (const id of [secondary, primary]) {
		const root = fixture(id), { digest } = prepareCommunityAuthAdapter({ adapter: id, root }), connection = { root, digest };
		const adapter = createDefaultAuthAdapters({ now, fetch })[id];
		const first = await adapter.login({ connection, interaction: person(pasted, { codePage: true }), signal: AbortSignal.timeout(10_000) });
		assert.deepEqual([adapter.said(first.access), adapter.said(first.access)], [said, {}], `${id}, the sign-in`);
		const next = await adapter.refresh({ connection, credential: first, signal: AbortSignal.timeout(10_000) });
		assert.deepEqual(adapter.said(next.access), said, `${id}, a renewal`);
	}
});
