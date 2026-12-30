// Issue #1397: the Google AI Ultra plan's sign-in and renewal on the owner host, pi's pinned protocol code against a stub
// of Google's token endpoint (no live account: specs/open-questions.md). Every Google endpoint here is a stub; the one
// socket a test opens is the sign-in's own loopback callback on 127.0.0.1.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	createGoogleAiUltraAuthAdapter, GOOGLE_TOKEN_URL, googleAiUltraClient, loadGoogleAiUltraOAuth, PI_CLIENT_REFUSED, piGoogleAiUltraClient, PINNED_PI_CLIENT_IDENTITY_SHA256, PI_REFRESH_REFUSED,
	PI_SIGN_IN_AGAIN, PI_SIGN_IN_FAILURES, PINNED_GOOGLE_AI_ULTRA_OAUTH_SHA256, pinnedModuleSource, verifyPinnedGoogleAiUltraOAuth,
} from "../src/oauth-google-ai-ultra.mjs";
import { dpopKey, googleStub, idToken, OWN_CLIENT, QUOTA_SCOPE, TOKEN_URL } from "./helpers/google-stub.mjs";

const instant = 1_800_000_000_000;
const now = () => instant;
/** A file of pi-ai's `dist/`, by its path there (`auth/oauth/pkce.js`). */
const piFile = (name) => fileURLToPath(new URL(`../${name}`, import.meta.resolve("@earendil-works/pi-ai/providers/google-ai-ultra")));
const PROTOCOL = "auth/oauth/google-ai-ultra.js";
const own = { id: "ultra", provider: "google-ai-ultra", adapter: "google-ai-ultra", ownerHost: "host-a", client: OWN_CLIENT, acceptsGoogleUnpaidServicesTerms: true };
const piRow = { ...own, client: "pi" };

/** The interaction a terminal gives a sign-in, its browser being this test: it follows the link to the loopback callback. */
function loopback(stub, { events = [], query = (link) => `code=browser-code&state=${link.state}` } = {}) {
	return {
		events,
		async notify(event) {
			events.push(event);
			if (event.type !== "auth_url") return;
			const link = stub.authorize(event.url);
			setTimeout(() => { globalThis.fetch(`${link.redirectUri}?${query(link)}`).then((r) => r.text()).catch(() => {}); }, 5);
		},
		prompt(question) {
			events.push({ type: "prompt", message: question.message });
			// A terminal's question, ended by pi once the callback lands.
			return new Promise((_resolve, reject) => question.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
		},
	};
}

/** A person on another machine: the browser cannot reach the loopback, so they paste the address it ended on. */
function pasted(stub, { events = [], answer = (link) => `${link.redirectUri}?state=${link.state}&code=pasted-code&scope=openid` } = {}) {
	return {
		events,
		async notify(event) { events.push(event); if (event.type === "auth_url") stub.authorize(event.url); },
		async prompt(question) { events.push({ type: "prompt", message: question.message }); return answer(stub.link); },
	};
}

test("every file of pi's the sign-in runs is pinned by content; a change to any is auth-adapter-source-mismatch", () => {
	const files = verifyPinnedGoogleAiUltraOAuth();
	assert.deepEqual(Object.keys(files), ["auth/oauth/google-ai-ultra.js", "auth/oauth/callback-server.js", "auth/oauth/pkce.js", "utils/oauth-page.js"]);
	for (const [name, { path, source }] of Object.entries(files)) assert.equal(source, readFileSync(piFile(name), "utf8"), `${name} at ${path}`);
	for (const [name, pinned] of Object.entries(PINNED_GOOGLE_AI_ULTRA_OAUTH_SHA256)) assert.equal(createHash("sha256").update(readFileSync(piFile(name))).digest("hex"), pinned, name);
	for (const name of Object.keys(PINNED_GOOGLE_AI_ULTRA_OAUTH_SHA256)) {
		const readFile = (path) => (path === piFile(name) ? `${readFileSync(path, "utf8")}\n// altered\n` : readFileSync(path));
		assert.throws(() => verifyPinnedGoogleAiUltraOAuth({ readFile }), (error) => error.code === "auth-adapter-source-mismatch", name);
	}
});

test("pi's own client is read from the installed pi-coding-agent's client-identity.js, held to its pinned hash, never copied here", () => {
	const path = fileURLToPath(new URL("./core/client-identity.js", import.meta.resolve("@earendil-works/pi-coding-agent")));
	const source = readFileSync(path, "utf8");
	const block = /export const PI_GOOGLE_AI_ULTRA_CLIENT = \{\s*clientId: "([^"]+)",\s*clientSecret: "([^"]+)",\s*\};/.exec(source);
	assert.ok(block, "pi's constant, read from the installed pin");
	assert.deepEqual({ ...piGoogleAiUltraClient() }, { clientId: block[1], clientSecret: block[2] });
	assert.deepEqual({ ...googleAiUltraClient("pi") }, { clientId: block[1], clientSecret: block[2] });
	assert.equal(createHash("sha256").update(source).digest("hex"), PINNED_PI_CLIENT_IDENTITY_SHA256);
	// Neither value is written in this repository: a pi bump that moves them is read, not copied.
	const own = readFileSync(new URL("../src/oauth-google-ai-ultra.mjs", import.meta.url), "utf8");
	assert.ok(!own.includes(block[1]) && !own.includes(block[2]));
	const resolve = () => "file:///nowhere/pi-coding-agent/dist/index.js";
	assert.throws(() => piGoogleAiUltraClient({ resolve, readFile: () => { throw new Error("ENOENT"); } }), /auth-adapter-unavailable/);
	assert.throws(() => piGoogleAiUltraClient({ resolve, readFile: () => Buffer.from(source + " ") }), /auth-adapter-source-mismatch/);
	assert.throws(() => piGoogleAiUltraClient({ resolve: () => { throw new Error("no pi"); } }), /auth-adapter-unavailable/);
	assert.deepEqual({ ...googleAiUltraClient(OWN_CLIENT) }, { clientId: OWN_CLIENT.id, clientSecret: OWN_CLIENT.secret });
	for (const bad of [undefined, null, "own", {}, { id: OWN_CLIENT.id }]) assert.throws(() => googleAiUltraClient(bad), /auth-policy-google-client/);
});

test("every word of pi's this module maps to a code is in the pinned source, and the evaluation changes only the imports, fetch and the clock", () => {
	const protocol = readFileSync(piFile(PROTOCOL), "utf8");
	const server = readFileSync(piFile("auth/oauth/callback-server.js"), "utf8");
	const both = `${protocol}\n${server}`;
	assert.ok(protocol.includes(`const SIGN_IN_AGAIN = ${JSON.stringify(PI_SIGN_IN_AGAIN)};`));
	assert.ok(protocol.includes(`describeTokenError("${PI_REFRESH_REFUSED.slice(0, -1)}"`));
	assert.ok(protocol.includes('describeTokenError("Google sign-in failed", status, body)') && protocol.includes("return new Error(`${prefix}: ${status} ${body.error ?? \"\"} ${body.error_description ?? \"\"}`.trim());"), "the words PI_CLIENT_REFUSED reads");
	assert.match("Google token refresh failed: 401 invalid_client The OAuth client was not found.", PI_CLIENT_REFUSED);
	assert.doesNotMatch("Google token refresh failed: 400 invalid_grant", PI_CLIENT_REFUSED);
	for (const [words] of PI_SIGN_IN_FAILURES) {
		// Some of pi's words are built from parts: the callback server names its provider (`providerName`), and after them what Google answered.
		const built = words.replace(/^Google AI Ultra plan /, "").replace(/: access_denied$/, ":");
		assert.ok(both.includes(words.replace(/:$/, "")) || (protocol.includes('providerName: "Google AI Ultra plan"') && server.includes(built.replace(/:$/, ""))), words);
	}
	const evaluated = new Map();
	loadGoogleAiUltraOAuth({ fetch: async () => { throw new Error("no call"); }, now, evaluate: (text, { filename }) => { evaluated.set(filename, text); return { configureDispatchModules() {}, configureDispatchAuth() {}, createGoogleAiUltraOAuth() {} }; } });
	assert.deepEqual([...evaluated.keys()].sort(), Object.keys(PINNED_GOOGLE_AI_ULTRA_OAUTH_SHA256).map(piFile).sort(), "each pinned file evaluated once, from its own path");
	for (const [filename, text] of evaluated) assert.doesNotMatch(text, /from "\.{1,2}\//, `${filename}: no import of a file is left to read from disk`);
	// The protocol file: its two preludes, then its own text with each import a binding, its fetch the transport, its clock ours.
	const lines = evaluated.get(piFile(PROTOCOL)).split("\n");
	assert.match(lines[1], /^export function configureDispatchAuth\(/);
	assert.match(lines[2], /^export function configureDispatchModules\(modules\) \{ \(\{ authorizationCodeFromRedirect, startOAuthCallbackServer, waitForCallbackOrManualInput \} = modules\["auth\/oauth\/callback-server\.js"\]\); \(\{ generatePKCE \} = modules\["auth\/oauth\/pkce\.js"\]\); \}$/);
	const body = lines.slice(3).join("\n");
	assert.equal(body.replace("await dispatchFetch(TOKEN_URL, {", "await fetch(TOKEN_URL, {").replaceAll("dispatchNow()", "Date.now()"), protocol.replace(/^import \{ ([^}]+?),? \} from "\.[^"]+";$/gm, "let $1;"), "the source runs as pinned but for its imports, its one fetch and its clock");
	assert.doesNotMatch(body, /\bDate\.now\(\)|(?<!dispatch)fetch\(/);
});

test("the bytes hashed are the bytes run: nothing of pi's is read from disk after its hash, and an unpinned import is refused", async () => {
	// The pinned texts under a folder that does not exist: any read of a file from disk would fail the evaluation.
	const files = Object.fromEntries(Object.entries(verifyPinnedGoogleAiUltraOAuth()).map(([name, { source }]) => [name, { path: `/nonexistent-pi-ai/dist/${name}`, source }]));
	const create = loadGoogleAiUltraOAuth({ fetch: async () => { throw new Error("no call"); }, now, verify: () => files });
	const stub = googleStub({ now });
	const { credential } = await createGoogleAiUltraAuthAdapter({ fetch: stub.fetch, now, readFile: (path, ...rest) => readFileSync(path, ...rest), load: () => loadGoogleAiUltraOAuth({ fetch: stub.fetch, now, verify: () => files }) }).login({ interaction: pasted(stub), signal: AbortSignal.timeout(10_000), connection: own });
	assert.equal(typeof create, "function");
	assert.equal(credential.access, "ya29.access-from-code-1-0123456789", "a whole sign-in runs on the pinned texts alone");
	// A pinned file that imports one outside the pins, or loads code any other way, is refused before it runs.
	const page = files["utils/oauth-page.js"];
	for (const planted of ['import { x } from "./unpinned.js";', 'import x from "../../utils/oauth-page.js";', 'import * as http from "http";', 'const m = await import("./pkce.js");', 'const m = require("./pkce.js");', 'export { x } from "./pkce.js";']) {
		const tampered = { ...files, "utils/oauth-page.js": { ...page, source: `${planted}\n${page.source}` } };
		assert.throws(() => pinnedModuleSource(tampered, "utils/oauth-page.js"), (error) => error.code === "auth-adapter-source-mismatch", planted);
	}
	assert.doesNotThrow(() => pinnedModuleSource(files, "auth/oauth/callback-server.js"), "a node: built-in is the one other import a pinned file may have");
	// And a changed dependency on disk is refused by its pin, pkce.js and the pages included (the first test reads each).
	for (const name of ["auth/oauth/pkce.js", "utils/oauth-page.js"]) {
		const readFile = (path, ...rest) => (path === piFile(name) ? `${readFileSync(path, "utf8")} ` : readFileSync(path, ...rest));
		await assert.rejects(createGoogleAiUltraAuthAdapter({ fetch: stub.fetch, now, readFile }).validate(), (error) => error.code === "auth-adapter-source-mismatch", name);
	}
});

test("a sign-in through the loopback callback: Google's notice before the link, PKCE, nonce and DPoP, and the credential this host keeps", async () => {
	const stub = googleStub({ now });
	const adapter = createGoogleAiUltraAuthAdapter({ fetch: stub.fetch, now });
	const interaction = loopback(stub);
	const { credential, ...rest } = await adapter.login({ interaction, signal: AbortSignal.timeout(10_000), connection: own });
	assert.deepEqual(rest, {}, "no registration: no account subject is kept");
	// The notice, then the link and pi's question; pi's own info and progress text never reach the channel.
	assert.deepEqual(interaction.events.map((e) => e.type), ["notice", "auth_url", "prompt"]);
	assert.deepEqual(interaction.events[0], { type: "notice", id: "google-unpaid-services" });
	assert.deepEqual(interaction.events[2], { type: "prompt", message: "Paste the final callback URL" });
	const link = stub.link;
	assert.equal(new URL(link.url).origin, "https://accounts.google.com");
	assert.equal(link.clientId, OWN_CLIENT.id);
	assert.match(link.redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/oauth2callback$/);
	assert.ok(link.scope.split(" ").includes(QUOTA_SCOPE));
	assert.equal(link.method, "S256");
	assert.ok(link.state && link.nonce && link.state !== link.nonce);
	// One code exchange, signed with the key the credential keeps, for this client and redirect.
	assert.equal(stub.calls.length, 1);
	const [exchange] = stub.calls;
	assert.equal(exchange.body.grant_type, "authorization_code");
	assert.equal(exchange.body.code, "browser-code");
	assert.equal(exchange.body.client_id, OWN_CLIENT.id);
	assert.equal(exchange.body.client_secret, OWN_CLIENT.secret);
	assert.equal(exchange.body.redirect_uri, link.redirectUri);
	assert.equal(createHash("sha256").update(exchange.body.code_verifier).digest("base64url"), link.challenge);
	assert.equal(exchange.proof.payload.iat, instant / 1000, "the proof's time is the injected clock");
	assert.deepEqual(Object.keys(credential).sort(), ["access", "clientId", "dpopKey", "expires", "grantStartedAt", "refresh", "type"]);
	assert.equal(credential.type, "oauth");
	assert.equal(credential.access, "ya29.access-from-code-1-0123456789");
	assert.equal(credential.refresh, "1//refresh-secret-fixture-0123");
	assert.equal(credential.expires, instant + 3_599_000);
	assert.equal(credential.clientId, OWN_CLIENT.id);
	assert.equal(credential.grantStartedAt, instant);
	assert.deepEqual(Object.keys(credential.dpopKey).sort(), ["crv", "d", "kty", "x", "y"]);
	assert.deepEqual([credential.dpopKey.x, credential.dpopKey.y], [exchange.proof.header.jwk.x, exchange.proof.header.jwk.y], "the stored key is the one the grant is bound to");
	assert.doesNotMatch(JSON.stringify(credential), /private-google-subject|id_token/);
	// Whose it is goes to the store beside it, for its mark (#1756), once.
	assert.deepEqual([adapter.said(credential.access), adapter.said(credential.access)], [{ accountId: "private-google-subject" }, {}]);
});

test("pi's own client signs in when the row says \"pi\"", async () => {
	const stub = googleStub({ now });
	const { credential } = await createGoogleAiUltraAuthAdapter({ fetch: stub.fetch, now }).login({ interaction: loopback(stub), signal: AbortSignal.timeout(10_000), connection: piRow });
	assert.equal(stub.link.clientId, piGoogleAiUltraClient().clientId);
	assert.equal(stub.calls[0].body.client_secret, piGoogleAiUltraClient().clientSecret);
	assert.equal(credential.clientId, piGoogleAiUltraClient().clientId);
});

test("a sign-in through the pasted final address works on whatever free port the loopback took", async () => {
	const stub = googleStub({ now });
	const interaction = pasted(stub);
	const { credential } = await createGoogleAiUltraAuthAdapter({ fetch: stub.fetch, now }).login({ interaction, signal: AbortSignal.timeout(10_000), connection: own });
	const port = Number(new URL(stub.link.redirectUri).port);
	assert.ok(port > 0 && port !== 1455, `a dynamic port, not ChatGPT's fixed one: ${port}`);
	assert.equal(stub.calls[0].body.code, "pasted-code");
	assert.equal(stub.calls[0].body.redirect_uri, stub.link.redirectUri);
	assert.equal(credential.access, "ya29.access-from-code-1-0123456789");
	// What a pasted answer that is not this sign-in's says, each as a closed code with nothing sent.
	for (const [answer, code] of [
		[(link) => `${link.redirectUri}?state=another-state&code=c`, "auth-callback-invalid"],
		[() => "not an address", "auth-callback-invalid"],
		[(link) => `${link.redirectUri}?state=${link.state}`, "auth-callback-invalid"],
		[(link) => `${link.redirectUri}?state=${link.state}&error=access_denied`, "auth-login-cancelled"],
		[(link) => `${link.redirectUri}?state=${link.state}&error=server_error`, "auth-login-failed"],
	]) {
		const other = googleStub({ now });
		await assert.rejects(createGoogleAiUltraAuthAdapter({ fetch: other.fetch, now }).login({ interaction: pasted(other, { answer }), signal: AbortSignal.timeout(10_000), connection: own }), (error) => error.code === code, code);
		assert.equal(other.calls.length, 0);
	}
});

test("a grant without the plan's quota scope, an ID token not for this sign-in, and a refused exchange are each refused by code", async () => {
	const cases = [
		[{ scope: "openid email profile" }, null, "auth-permission-missing"],
		[{}, (link) => ({ aud: "someone-else.apps.googleusercontent.com", nonce: link.nonce }), "auth-identity-invalid"],
		[{}, (link) => ({ aud: link.clientId, nonce: "replayed" }), "auth-identity-invalid"],
		[{}, (link) => ({ aud: link.clientId, nonce: link.nonce, iss: "https://evil.example" }), "auth-identity-invalid"],
		[{}, (link) => ({ aud: link.clientId, nonce: link.nonce, exp: instant / 1000 - 3600 }), "auth-identity-invalid"],
	];
	for (const [options, claims, code] of cases) {
		const stub = googleStub({ now, ...options, ...(claims ? { answers: [() => Response.json({ access_token: "ya29.a-0123456789abcdef", refresh_token: "1//r", expires_in: 3599, scope: `openid ${QUOTA_SCOPE}`, id_token: idToken({ iss: "https://accounts.google.com", exp: instant / 1000 + 3600, ...claims(stub.link) }) })] } : {}) });
		await assert.rejects(createGoogleAiUltraAuthAdapter({ fetch: stub.fetch, now }).login({ interaction: pasted(stub), signal: AbortSignal.timeout(10_000), connection: own }), (error) => error.code === code, code);
	}
	const refused = googleStub({ now, answers: [() => Response.json({ error: "invalid_grant", error_description: "private Google text" }, { status: 400 })] });
	await assert.rejects(createGoogleAiUltraAuthAdapter({ fetch: refused.fetch, now }).login({ interaction: pasted(refused), signal: AbortSignal.timeout(10_000), connection: own }), (error) => error.code === "auth-login-failed" && !error.message.includes("private"));
	// A wrong or deleted secret of the row's own client names the client.
	const client = googleStub({ now, answers: [() => Response.json({ error: "invalid_client", error_description: "private Google text" }, { status: 401 })] });
	await assert.rejects(createGoogleAiUltraAuthAdapter({ fetch: client.fetch, now }).login({ interaction: pasted(client), signal: AbortSignal.timeout(10_000), connection: own }), (error) => error.code === "auth-client-invalid" && !error.message.includes("private"));
});

test("a sign-in cancelled during the code exchange ends as cancelled, never as a network failure; its bound ends it as a timeout", async () => {
	for (const [reason, code] of [[undefined, "auth-login-cancelled"], [new DOMException("The operation timed out.", "TimeoutError"), "auth-login-timeout"]]) {
		const controller = new AbortController();
		const stub = googleStub({ now });
		// The exchange is under way when the person cancels: the request ends on its signal, as a real fetch's does.
		const fetch = async (url, options) => {
			controller.abort(reason);
			await new Promise((resolve) => setTimeout(resolve, 1));
			throw options.signal.reason;
		};
		const adapter = createGoogleAiUltraAuthAdapter({ fetch, now });
		await assert.rejects(adapter.login({ interaction: pasted(stub), signal: controller.signal, connection: own }), (error) => error.code === code, code);
	}
});

async function stored({ dpopNonce } = {}) {
	return { type: "oauth", access: "ya29.old-access-0123456789abcdef", refresh: "1//refresh-secret-fixture-0123", expires: instant + 60_000, dpopKey: await dpopKey(), ...(dpopNonce ? { dpopNonce } : {}), clientId: OWN_CLIENT.id, grantStartedAt: instant - 86_400_000 };
}

test("a refresh signs with the stored key, keeps Google's newest nonce, and keeps everything else this host's", async () => {
	const stub = googleStub({ now });
	const credential = await stored();
	const next = await createGoogleAiUltraAuthAdapter({ fetch: stub.fetch, now }).refresh({ credential, connection: own, signal: AbortSignal.timeout(10_000) });
	assert.equal(stub.calls.length, 1);
	const [call] = stub.calls;
	assert.deepEqual(call.body, { grant_type: "refresh_token", refresh_token: credential.refresh, client_id: OWN_CLIENT.id, client_secret: OWN_CLIENT.secret });
	assert.deepEqual([call.proof.header.jwk.x, call.proof.header.jwk.y], [credential.dpopKey.x, credential.dpopKey.y]);
	assert.equal(call.proof.payload.nonce, undefined, "no nonce kept yet");
	assert.deepEqual(next, { type: "oauth", access: "ya29.access-from-refresh-1-0123456789", refresh: credential.refresh, expires: instant + 3_599_000, dpopKey: credential.dpopKey, dpopNonce: "nonce-from-google-1", clientId: OWN_CLIENT.id, grantStartedAt: credential.grantStartedAt });
	// A kept nonce is sent as the proof's.
	const again = googleStub({ now });
	await createGoogleAiUltraAuthAdapter({ fetch: again.fetch, now }).refresh({ credential: await stored({ dpopNonce: "kept-nonce" }), connection: own, signal: AbortSignal.timeout(10_000) });
	assert.equal(again.calls[0].proof.payload.nonce, "kept-nonce");
});

test("Google's use_dpop_nonce and a clock-skewed invalid_dpop_proof are each retried once, as pi retries them", async () => {
	const nonce = googleStub({ now, answers: [() => Response.json({ error: "use_dpop_nonce" }, { status: 400, headers: { "DPoP-Nonce": "fresh-nonce" } })] });
	const renewed = await createGoogleAiUltraAuthAdapter({ fetch: nonce.fetch, now }).refresh({ credential: await stored({ dpopNonce: "stale" }), connection: own, signal: AbortSignal.timeout(10_000) });
	assert.deepEqual(nonce.calls.map((c) => c.proof.payload.nonce), ["stale", "fresh-nonce"]);
	assert.equal(renewed.access, "ya29.access-from-refresh-2-0123456789");
	assert.equal(renewed.dpopNonce, "nonce-from-google-1");
	// This host's clock is an hour ahead of Google's: the retry takes the proof's time from Google's Date header.
	const google = instant - 3_600_000;
	const skew = googleStub({ now, answers: [() => Response.json({ error: "invalid_dpop_proof" }, { status: 400, headers: { Date: new Date(google).toUTCString() } })] });
	await createGoogleAiUltraAuthAdapter({ fetch: skew.fetch, now }).refresh({ credential: await stored(), connection: own, signal: AbortSignal.timeout(10_000) });
	assert.deepEqual(skew.calls.map((c) => c.proof.payload.iat), [instant / 1000, google / 1000]);
	// Neither is retried twice: a second use_dpop_nonce with the same nonce is a refusal like any other.
	const loop = googleStub({ now, answers: [1, 2, 3].map(() => () => Response.json({ error: "use_dpop_nonce" }, { status: 400, headers: { "DPoP-Nonce": "same" } })) });
	await assert.rejects(createGoogleAiUltraAuthAdapter({ fetch: loop.fetch, now }).refresh({ credential: await stored(), connection: own, signal: AbortSignal.timeout(10_000) }), (error) => error.code === "auth-provider-refused" && error.transient === true);
	assert.equal(loop.calls.length, 2);
});

test("a refresh's failures: an ended grant needs a sign-in, a refused client names the client, anything else keeps the connection and is retried", async () => {
	const refuse = (status, body, headers = {}) => () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
	for (const [answer, code, transient, uncertain] of [
		[refuse(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." }), "auth-reauth-required", false, false],
		[refuse(401, { error: "unauthorized_client" }), "auth-reauth-required", false, false],
		[refuse(500, "<html>private Google error page</html>"), "auth-provider-refused", true, false],
		[refuse(503, { error: "backend_error" }), "auth-provider-refused", true, false],
		[refuse(429, { error: "rate_limit_exceeded" }), "auth-provider-refused", true, false],
		[refuse(400, { error: "invalid_request" }), "auth-provider-refused", true, false],
		[refuse(401, { error: "invalid_client", error_description: "The OAuth client was deleted." }), "auth-client-invalid", false, false],
		[refuse(200, { access_token: "AIzaSy-an-api-key-not-a-bearer-0123", expires_in: 3599 }), "auth-response-invalid", true, false],
		[refuse(200, { expires_in: 3599 }), "auth-provider-refused", true, false],
		// Google does not rotate the refresh token, so no answer cannot have lost the grant: transient, never uncertain.
		[refuse(200, "x".repeat(200 * 1024)), "auth-response-invalid", true, false],
		[() => { throw new TypeError("fetch failed"); }, "auth-network-unavailable", true, false],
		[() => { throw new DOMException("The operation timed out.", "TimeoutError"); }, "auth-network-unavailable", true, false],
	]) {
		const stub = googleStub({ now, answers: [answer] });
		await assert.rejects(createGoogleAiUltraAuthAdapter({ fetch: stub.fetch, now }).refresh({ credential: await stored(), connection: own, signal: AbortSignal.timeout(10_000) }), (error) => {
			assert.equal(error.code, code);
			assert.equal(error.transient, transient, code);
			assert.equal(error.uncertain, uncertain, code);
			assert.equal(error.grantKept === true, code === "auth-client-invalid", `${code}: only a refused client keeps the grant without a retry`);
			assert.doesNotMatch(error.message, /private|expired or revoked|deleted/);
			return true;
		});
	}
});

test("a client the policy no longer names, or a stored key pi cannot read, needs a sign-in, and nothing is sent", async () => {
	const stub = googleStub({ now });
	const adapter = createGoogleAiUltraAuthAdapter({ fetch: stub.fetch, now });
	const credential = await stored();
	for (const connection of [piRow, { ...own, client: { ...OWN_CLIENT, id: "555555555555-anotherclient0123.apps.googleusercontent.com" } }]) {
		assert.equal(adapter.issuedFor({ connection, credential }), false);
		// Nothing was sent, so the stored grant stays as it was (`beforeRefresh`), should the policy name its client again.
		await assert.rejects(adapter.refresh({ credential, connection, signal: AbortSignal.timeout(10_000) }), (error) => error.code === "auth-reauth-required" && error.transient === false && error.beforeRefresh === true);
	}
	assert.equal(adapter.issuedFor({ connection: own, credential }), true);
	// The same client with a rotated secret keeps the grant.
	assert.equal(adapter.issuedFor({ connection: { ...own, client: { ...OWN_CLIENT, secret: "rotated-secret-fixture-0002" } }, credential }), true);
	await assert.rejects(adapter.refresh({ credential: { ...credential, dpopKey: { ...credential.dpopKey, d: 7 } }, connection: own, signal: AbortSignal.timeout(10_000) }), (error) => error.code === "auth-reauth-required");
	assert.equal(stub.calls.length, 0);
});

test("pi's source changed on disk: the sign-in and the renewal refuse before the notice and before any call", async () => {
	const stub = googleStub({ now });
	const readFile = (path, ...rest) => (path === piFile("auth/oauth/callback-server.js") ? "export {};\n" : readFileSync(path, ...rest));
	const adapter = createGoogleAiUltraAuthAdapter({ fetch: stub.fetch, now, readFile });
	await assert.rejects(adapter.validate(), (error) => error.code === "auth-adapter-source-mismatch");
	const interaction = loopback(stub);
	await assert.rejects(adapter.login({ interaction, signal: AbortSignal.timeout(10_000), connection: own }), (error) => error.code === "auth-adapter-source-mismatch");
	assert.deepEqual(interaction.events, []);
	await assert.rejects(adapter.refresh({ credential: await stored(), connection: own, signal: AbortSignal.timeout(10_000) }), (error) => error.code === "auth-adapter-source-mismatch" && error.beforeRefresh === true);
	assert.equal(stub.calls.length, 0);
	assert.equal(GOOGLE_TOKEN_URL, TOKEN_URL);
});
