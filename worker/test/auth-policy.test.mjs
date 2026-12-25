import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { parseAuthConnections } from "../src/auth-policy.mjs";
import { piGoogleAiUltraClient } from "../src/oauth-google-ai-ultra.mjs";
import { parseAuthConnections as existing } from "../src/auth-connections.mjs";
import { COMMUNITY_AUTH_ADAPTERS } from "../src/community-auth-metadata.mjs";
import { COMMUNITY_AUTH_ADAPTERS as existingMetadata } from "../src/community-auth-patches.mjs";

test("metadata consumers and the auth service share the exact parser and adapter descriptors", () => {
	assert.equal(parseAuthConnections, existing);
	assert.equal(COMMUNITY_AUTH_ADAPTERS, existingMetadata);
	const value = { version: 1, connections: [{ id: "main", provider: "openai", adapter: "openai-chatgpt", ownerHost: "worker" }], bindings: { openai: "main" } };
	assert.deepEqual(parseAuthConnections(JSON.stringify(value)), { ...value, connections: [{ ...value.connections[0], quotaWindows: ["five-hour", "seven-day"] }] });
	for (const invalid of [{ ...value, version: 3 }, { ...value, version: "1" }, { ...value, bindings: { anthropic: "main" } }, { ...value, connections: [{ ...value.connections[0], root: "/private" }] }, { ...value, connections: [{ ...value.connections[0], adapter: "unreviewed" }] }]) assert.throws(() => parseAuthConnections(invalid));
});
test("the read-only policy parser bundles without subscription adapters, OAuth code or provider SDKs", async () => {
	const result = await build({ entryPoints: [new URL("../src/auth-policy.mjs", import.meta.url).pathname], bundle: true, platform: "node", format: "esm", write: false, metafile: true });
	const paths = Object.keys(result.metafile.inputs).join("\n");
	assert.doesNotMatch(paths, /community-auth-adapters|community-auth-helper|oauth-openai|oauth-google-ai-ultra|jiti|@anthropic|node_modules\/openai|pi-ai/);
	assert.match(paths, /auth-policy\.mjs/);
	assert.match(paths, /community-auth-metadata\.mjs/);
});

/**
 * Issue #1397, the owner's decisions of 10 Dec: a Google AI Ultra row names its client (no default) and accepts Google's
 * Unpaid Services terms in a field of its own, each refused by name; it carries none of the other rows' fields, and no
 * other row carries its two.
 */
const GOOGLE_ID = "424242424242-ownfixture01.apps.googleusercontent.com";
const GOOGLE_SECRET = "own-client-secret-fixture-0001";
const google = (fields = {}) => ({ id: "ultra", provider: "google-ai-ultra", adapter: "google-ai-ultra", ownerHost: "worker", client: "pi", acceptsGoogleUnpaidServicesTerms: true, ...fields });
const policyOf = (row, bindings = {}) => ({ version: 1, connections: [row], bindings });
const codeOf = (row) => { try { parseAuthConnections(policyOf(row)); return "parsed"; } catch (error) { return error.code; } };

test("a Google AI Ultra row parses with pi's client or the operator's own, and binds its provider", () => {
	assert.deepEqual(parseAuthConnections(policyOf(google(), { "google-ai-ultra": "ultra" })), { version: 1, connections: [{ id: "ultra", provider: "google-ai-ultra", adapter: "google-ai-ultra", ownerHost: "worker", client: "pi", acceptsGoogleUnpaidServicesTerms: true }], bindings: { "google-ai-ultra": "ultra" } });
	assert.deepEqual(parseAuthConnections(policyOf(google({ client: { id: GOOGLE_ID, secret: GOOGLE_SECRET } }))).connections[0].client, { id: GOOGLE_ID, secret: GOOGLE_SECRET });
	// pi's own client id is a client like any other when an operator names it with its secret.
	const pi = piGoogleAiUltraClient();
	assert.equal(codeOf(google({ client: { id: pi.clientId, secret: pi.clientSecret } })), "parsed");
	assert.equal(parseAuthConnections(JSON.stringify(policyOf(google()))).connections[0].client, "pi", "the file's text as well as a value");
});

test("a Google AI Ultra row without a client, or with a malformed one, is auth-policy-google-client: there is no default", () => {
	const { client, ...noClient } = google();
	assert.equal(client, "pi");
	assert.equal(codeOf(noClient), "auth-policy-google-client");
	for (const bad of [null, "", "PI", "pi ", "google", true, 1, [], {}, { id: GOOGLE_ID }, { secret: GOOGLE_SECRET }, { id: GOOGLE_ID, secret: GOOGLE_SECRET, redirect: "x" },
		{ id: "not-a-client-id", secret: GOOGLE_SECRET }, { id: `${GOOGLE_ID} `, secret: GOOGLE_SECRET }, { id: GOOGLE_ID.replace(".apps.", ".evil."), secret: GOOGLE_SECRET }, { id: `${"1".repeat(33)}-a.apps.googleusercontent.com`, secret: GOOGLE_SECRET },
		{ id: GOOGLE_ID, secret: "short" }, { id: GOOGLE_ID, secret: "has space inside the secret" }, { id: GOOGLE_ID, secret: "x".repeat(129) }, { id: GOOGLE_ID, secret: "GOCSPX-é-not-ascii-0123456789" }, { id: 1, secret: GOOGLE_SECRET }]) {
		assert.equal(codeOf(google({ client: bad })), "auth-policy-google-client", JSON.stringify(bad));
	}
});

test("a Google AI Ultra row must accept Google's Unpaid Services terms with exactly true: anything else is auth-policy-unpaid-terms", () => {
	const { acceptsGoogleUnpaidServicesTerms, ...noTerms } = google();
	assert.equal(acceptsGoogleUnpaidServicesTerms, true);
	assert.equal(codeOf(noTerms), "auth-policy-unpaid-terms");
	for (const bad of [false, null, "true", 1, "yes", {}, []]) assert.equal(codeOf(google({ acceptsGoogleUnpaidServicesTerms: bad })), "auth-policy-unpaid-terms", JSON.stringify(bad));
});

test("a Google AI Ultra row carries no other row's field, and no other row carries its two", () => {
	for (const field of [{ root: "/opt/pi-packages/x" }, { digest: "a".repeat(64) }, { quotaWindows: ["seven-day"] }, { quotaWindows: [] }, { extraUsageCreditMicros: 1_000_000 }, { unknown: 1 }]) {
		assert.equal(codeOf(google(field)), "auth-policy-invalid", JSON.stringify(field));
	}
	assert.equal(codeOf(google({ adapter: "openai-chatgpt" })), "auth-adapter-unsupported");
	const openai = { id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "worker" };
	const claude = { id: "claude", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "worker", root: "/opt/pi-packages/pi-anthropic-oauth", digest: "a".repeat(64) };
	for (const row of [openai, claude]) {
		assert.equal(codeOf(row), "parsed");
		for (const field of [{ client: "pi" }, { client: { id: GOOGLE_ID, secret: GOOGLE_SECRET } }, { acceptsGoogleUnpaidServicesTerms: true }]) assert.equal(codeOf({ ...row, ...field }), "auth-policy-invalid", `${row.provider} ${JSON.stringify(field)}`);
	}
});

/**
 * GOLDENS, written before issue #1397 changed the parser: an existing row parses to exactly what it did, so its binding
 * signature (auth-connections.mjs `authBindingSignature`, which every prepared snapshot and quota binding carries) is
 * unchanged and no job admitted before an upgrade is refused after it as `auth-binding-changed`.
 */
test("existing rows parse exactly as before, and their binding signatures are the goldens", async () => {
	const { authBindingSignature } = await import("../src/auth-connections.mjs");
	const parsed = parseAuthConnections({ version: 1, connections: [
		{ id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "host-a", extraUsageCreditMicros: 5_000_000, quotaWindows: ["seven-day"] },
		{ id: "claude", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "host-a", root: "/opt/pi-packages/pi-anthropic-oauth", digest: "a".repeat(64) },
	], bindings: { openai: "chatgpt", anthropic: "claude" } });
	assert.equal(JSON.stringify(parsed), '{"version":1,"connections":[{"id":"chatgpt","provider":"openai","adapter":"openai-chatgpt","ownerHost":"host-a","quotaWindows":["seven-day"],"extraUsageCreditMicros":5000000},{"id":"claude","provider":"anthropic","adapter":"pi-anthropic-oauth@0.3.11","ownerHost":"host-a","quotaWindows":["five-hour","seven-day"],"root":"/opt/pi-packages/pi-anthropic-oauth","digest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}],"bindings":{"openai":"chatgpt","anthropic":"claude"}}');
	assert.equal(authBindingSignature(parsed.connections[0]), "59793a7a4fe44b59c19cf7ea2449edacd0e7d4df129aa65c06ffe04343790ecd");
	assert.equal(authBindingSignature(parsed.connections[1]), "f7c4585afacbcdc82d18804c57dd946e237752e4d5c781fcceba3e8430f1af42");
	// A Google row's signature moves with its client: a new client is a new binding.
	const pi = authBindingSignature(parseAuthConnections(policyOf(google())).connections[0]);
	assert.notEqual(pi, authBindingSignature(parseAuthConnections(policyOf(google({ client: { id: GOOGLE_ID, secret: GOOGLE_SECRET } }))).connections[0]));
});

// ── Version 2: what people call a login, and which plan it is (issue #1605) ─────────────────────────────────────────

const LOGIN = { id: "one", provider: "openai", adapter: "openai-chatgpt", ownerHost: "worker" };
const fileOf = (version, ...rows) => ({ version, connections: rows, bindings: {} });
const refusalOf = (file) => { try { parseAuthConnections(file); return "parsed"; } catch (error) { return error.code; } };

test("version 2 adds a name and a plan to a row of any provider, and each file keeps its version", () => {
	const claude = { id: "claude", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "worker", root: "/opt/pi-packages/pi-anthropic-oauth", digest: "a".repeat(64) };
	const named = parseAuthConnections(JSON.stringify(fileOf(2, { ...LOGIN, name: "Work", plan: "ChatGPT Pro" }, { ...claude, name: "\u00c9quipe \ud83d\udc69\u200d\ud83d\udcbb" }, google({ plan: "AI Ultra" }), { ...LOGIN, id: "two" })));
	assert.equal(named.version, 2);
	assert.deepEqual(named.connections.map(({ name = null, plan = null }) => [name, plan]), [["Work", "ChatGPT Pro"], ["\u00c9quipe \ud83d\udc69\u200d\ud83d\udcbb", null], [null, "AI Ultra"], [null, null]]);
	assert.deepEqual(Object.keys(named.connections[3]), ["id", "provider", "adapter", "ownerHost", "quotaWindows"], "a row without them has neither field");
	assert.deepEqual([parseAuthConnections(fileOf(2, LOGIN)).version, parseAuthConnections(fileOf(1, LOGIN)).version], [2, 1]);
	assert.deepEqual(parseAuthConnections(fileOf(2, LOGIN)).connections, parseAuthConnections(fileOf(1, LOGIN)).connections);
	for (const field of [{ name: "Work" }, { plan: "Pro" }]) assert.equal(refusalOf(fileOf(1, { ...LOGIN, ...field })), "auth-policy-invalid", "version 1 knows neither");
	for (const version of [0, 3, "2", null, undefined, 2.5]) assert.equal(refusalOf(fileOf(version, LOGIN)), "auth-policy-invalid", String(version));
});

test("a name and a plan are short, on one line, whole on a screen, and no two logins share a name", () => {
	for (const [field, max] of [["name", 60], ["plan", 40]]) {
		assert.equal(refusalOf(fileOf(2, { ...LOGIN, [field]: "\ud83d\ude80".repeat(max) })), "parsed", "counted as a reader counts");
		for (const bad of ["", " ", " Work", "Work ", "x".repeat(max + 1), "a\nb", "a\rb", "a\u2028b", "a\u0085b", "a\tb", "a\u0007b", "a\u202eb", "a\u200bb", "a\u2066b", "a\u{e0041}b", `a${" ".repeat(9)}b`, null, 7, true, ["Work"], { text: "Work" }]) assert.equal(refusalOf(fileOf(2, { ...LOGIN, [field]: bad })), "auth-policy-invalid", `${field} ${JSON.stringify(bad)}`);
	}
	for (const [first, second] of [["Work", "Work"], ["Work", "work"], ["\u00c9quipe", "E\u0301quipe"], ["Work", "\uff37ork"], ["My work", "My  work"], ["My work", "My\u00a0work"], ["Home \u2764", "Home \u2764\ufe0f"]]) assert.equal(refusalOf(fileOf(2, { ...LOGIN, name: first }, { ...LOGIN, id: "two", name: second })), "auth-policy-invalid", `${first} and ${second}`);
	assert.equal(refusalOf(fileOf(2, { ...LOGIN, name: "Work", plan: "Pro" }, { ...LOGIN, id: "two", name: "Home", plan: "Pro" })), "parsed", "a plan may be the same");
});

test("a name and a plan are not what a login is: its signature is the golden of the row without them, and every other field moves it", async () => {
	const { authBindingSignature } = await import("../src/auth-connections.mjs");
	const { UNSIGNED_CONNECTION_FIELDS } = await import("../src/auth-policy.mjs");
	assert.deepEqual(UNSIGNED_CONNECTION_FIELDS, ["name", "plan", "credit"]);
	const row = { id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "host-a", extraUsageCreditMicros: 5_000_000, quotaWindows: ["seven-day"] };
	const signed = (fields) => authBindingSignature(parseAuthConnections(fileOf(2, { ...row, ...fields })).connections[0]);
	for (const fields of [{}, { name: "Work" }, { name: "Home", plan: "Pro" }]) assert.equal(signed(fields), "59793a7a4fe44b59c19cf7ea2449edacd0e7d4df129aa65c06ffe04343790ecd");
	const moved = [{ id: "other" }, { ownerHost: "host-b" }, { extraUsageCreditMicros: 6_000_000 }, { quotaWindows: ["five-hour"] }].map(signed);
	assert.equal(new Set([...moved, signed({})]).size, 5);
});
