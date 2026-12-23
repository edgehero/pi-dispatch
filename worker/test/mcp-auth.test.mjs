import assert from "node:assert/strict";
import { chmodSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MCP_ASSUMED_LIFETIME_MS, MCP_SIGN_IN_REDIRECT, createMcpAuthService, mcpRenewalDue } from "../src/mcp-auth.mjs";
import { parseMcpSignIns, mcpSignInsField } from "../src/mcp-sign-in-view.mjs";
import { parseOverlayMcp } from "../src/mcp-config.mjs";
import { MCP_URL, VENDOR, makePerson, makeVendor } from "./helpers/mcp-vendor.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const oauth = await import("@earendil-works/pi-mcp/oauth");
/** pi's functions with a listener that opens no port: `landed` is the browser on this host, by default never there. */
const noPort = (landed = () => new Promise(() => {})) => async () => ({ ...oauth, OAuthCallbackServer: { listen: async () => ({ waitForCallback: landed, close: async () => {} }) } });
const MINUTE = 60_000;
const entry = (more = {}) => ({ url: MCP_URL, description: "Notes", signIn: { host: "mac-1", ...more.signIn }, ...("url" in more ? { url: more.url } : {}) });
const serversOf = (doc) => { const parsed = parseOverlayMcp(JSON.stringify({ mcpServers: doc })); assert.deepEqual(parsed.refused, []); return parsed.servers; };

function setup(t, { vendor = makeVendor(), host = "mac-1", doc = { notes: entry() }, dir = join(tempDir("mcp-auth-"), "mcp-auth") } = {}) {
	const s = { vendor, dir, at: 1_800_000_000_000, servers: serversOf(doc) };
	s.make = (more = {}) => createMcpAuthService({ readServers: () => s.servers, storeDir: dir, host, fetch: vendor.fetch, now: () => s.at, load: noPort(), ...more });
	s.auth = s.make();
	s.file = () => JSON.parse(readFileSync(join(dir, "notes.json"), "utf8"));
	return s;
}
const code = (want) => (error) => { assert.equal(error.code, want); return true; };

test("a sign-in registers a client, uses PKCE and the fixed return address, and is kept in a private file", async (t) => {
	const s = setup(t);
	const person = makePerson(s.vendor);
	const row = await s.auth.login("notes", { interaction: person.interaction });
	assert.equal(row.state, "connected");
	assert.equal(row.lifetimeMs, 60 * MINUTE);
	const link = new URL(person.shown[0].url);
	assert.equal(link.origin, VENDOR);
	assert.equal(link.searchParams.get("redirect_uri"), MCP_SIGN_IN_REDIRECT);
	assert.equal(link.searchParams.get("code_challenge_method"), "S256");
	assert.equal(link.searchParams.get("resource"), MCP_URL, "the token is asked for this one server");
	assert.equal(statSync(s.dir).mode & 0o777, 0o700);
	assert.equal(statSync(join(s.dir, "notes.json")).mode & 0o777, 0o600);
	assert.equal(s.file().credential.refresh, "refresh-token-1");
	assert.deepEqual(readdirSync(s.dir), ["notes.json"]);
});

test("nothing but the access token leaves the store: not in status, the published field or a snapshot", async (t) => {
	const own = { id: "own-client-id", secret: "own-client-secret" };
	const s = setup(t, { vendor: makeVendor({ registration: false, ownClient: own }) });
	const person = makePerson(s.vendor, { client: own });
	await s.auth.login("notes", { interaction: person.interaction });
	assert.deepEqual(person.asked, ["client-id", "client-secret", "callback-url"]);
	assert.equal(person.shown[0].id, "mcp-own-client", "said before the questions");
	const got = await s.auth.snapshot("notes");
	assert.equal(got.snapshot.token, "access-token-1");
	const status = JSON.stringify(s.auth.status());
	assert.deepEqual(parseMcpSignIns(mcpSignInsField(s.auth.status()))[0].state, "connected");
	for (const secret of ["refresh-token-1", own.id, own.secret]) {
		assert.ok(!JSON.stringify(got).includes(secret), secret);
		assert.ok(!status.includes(secret), secret);
	}
	assert.ok(!status.includes("access-token-1"));
	assert.ok(!mcpSignInsField(s.auth.status()).includes(s.file().binding), "no digest either");
});

test("a browser on this host ends the sign-in by itself, and a taken port leaves the pasted address", async (t) => {
	const s = setup(t);
	let link = null;
	const person = { async notify(event) { link = event.url; }, prompt: () => new Promise(() => {}) };
	const landing = noPort(async (state) => { while (link === null) await new Promise((resolve) => setImmediate(resolve)); const back = new URL(s.vendor.approve(link)); assert.equal(back.searchParams.get("state"), state); return { code: back.searchParams.get("code"), state, iss: back.searchParams.get("iss") }; });
	assert.equal((await s.make({ load: landing }).login("notes", { interaction: person })).state, "connected");
	const taken = async () => ({ ...oauth, OAuthCallbackServer: { listen: async () => { throw Object.assign(new Error("in use"), { code: "EADDRINUSE" }); } } });
	assert.equal((await s.make({ load: taken }).login("notes", { interaction: makePerson(s.vendor).interaction })).state, "connected");
});

test("a second sign-in at the same vendor uses the client the first one had", async (t) => {
	const s = setup(t);
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	assert.equal((await s.auth.inspect("notes")).client, "known");
	const first = s.file().generation;
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	assert.equal(s.vendor.seen.filter((r) => r.at.endsWith("/register")).length, 1);
	assert.equal(s.file().generation, first + 1);
});

test("a token is renewed at 10 minutes before its end, or at half its life, and the refresh token rotates", async (t) => {
	assert.equal(mcpRenewalDue({ expires: 100 * MINUTE, lifetimeMs: 60 * MINUTE }, 89 * MINUTE), false);
	assert.equal(mcpRenewalDue({ expires: 100 * MINUTE, lifetimeMs: 60 * MINUTE }, 90 * MINUTE), true);
	assert.equal(mcpRenewalDue({ expires: 100 * MINUTE, lifetimeMs: 12 * MINUTE }, 93 * MINUTE), false);
	assert.equal(mcpRenewalDue({ expires: 100 * MINUTE, lifetimeMs: 12 * MINUTE }, 94 * MINUTE), true);
	assert.equal(mcpRenewalDue({ expires: null, lifetimeMs: null }, 1e15), false);
	const s = setup(t);
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	s.at += 40 * MINUTE;
	assert.equal((await s.auth.snapshot("notes")).snapshot.token, "access-token-1");
	s.at += 10 * MINUTE;
	const renewed = (await s.auth.snapshot("notes")).snapshot;
	assert.equal(renewed.token, "access-token-2");
	assert.equal(renewed.expiresAt, s.at + 60 * MINUTE);
	assert.equal(s.file().credential.refresh, "refresh-token-2");
	const refresh = s.vendor.seen.findLast((r) => r.at.endsWith("/token"));
	assert.equal(refresh.form.get("resource"), MCP_URL);
});

test("a vendor that keeps the refresh token leaves it out of the answer, and it is kept", async (t) => {
	const s = setup(t, { vendor: makeVendor({ rotate: false }) });
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	for (let i = 0; i < 2; i += 1) { s.at += 55 * MINUTE; assert.equal((await s.auth.snapshot("notes")).ok, true); }
	assert.equal(s.file().credential.refresh, "refresh-token-1");
});

test("many jobs asking at once cause one renewal", async (t) => {
	const s = setup(t);
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	s.at += 55 * MINUTE;
	const services = [s.auth, s.make(), s.make()];
	const got = await Promise.all([...services, ...services].map((auth) => auth.snapshot("notes")));
	assert.deepEqual([...new Set(got.map((g) => g.snapshot.token))], ["access-token-2"]);
	assert.equal(s.vendor.seen.filter((r) => r.form.get("grant_type") === "refresh_token").length, 1);
});

test("a refused refresh token ends the sign-in, and the token is not handed out again", async (t) => {
	const s = setup(t);
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	s.vendor.refresh.clear();
	s.at += 55 * MINUTE;
	assert.deepEqual(await s.auth.snapshot("notes"), { ok: false, reason: "mcp-auth-reauth-required", unavailable: false });
	assert.equal(s.auth.status()[0].state, "reauth-required");
	assert.equal(s.file().credential, null);
	assert.equal(JSON.stringify(s.file()).includes("refresh-token"), false);
});

test("a renewal whose answer is lost says so, keeps the grant and tries again; while the token serves, jobs go on", async (t) => {
	const s = setup(t, { vendor: makeVendor({ rotate: false }) });
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	s.vendor.fail = (at) => (at.endsWith("/token") ? new Response("bad gateway", { status: 502 }) : null);
	s.at += 52 * MINUTE;
	const during = await s.auth.snapshot("notes");
	assert.equal(during.snapshot.token, "access-token-1", "8 minutes left still serve");
	assert.equal(s.auth.status()[0].state, "refresh-uncertain");
	s.at += 5 * MINUTE;
	assert.deepEqual(await s.auth.snapshot("notes"), { ok: false, reason: "mcp-auth-refresh-uncertain", unavailable: true });
	s.vendor.fail = null;
	assert.equal((await s.auth.snapshot("notes")).snapshot.token, "access-token-2");
	assert.equal(s.auth.status()[0].state, "connected");
});

test("a renewal that never left this host does not mark the sign-in uncertain", async (t) => {
	const s = setup(t);
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	s.vendor.fail = (at) => (at.endsWith("/token") ? Object.assign(new Error("fetch failed"), { cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }) }) : null);
	s.at += 58 * MINUTE;
	assert.deepEqual(await s.auth.snapshot("notes"), { ok: false, reason: "mcp-auth-unreachable", unavailable: true });
	assert.equal(s.auth.status()[0].state, "connected");
});

test("a worker killed in the middle of a renewal leaves a grant the next one can use", async (t) => {
	const s = setup(t, { vendor: makeVendor({ rotate: false }) });
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	// The mark is on disk before the vendor is asked: what a kill between the two leaves.
	let marked = null;
	s.vendor.fail = (at) => { if (at.endsWith("/token")) marked = s.file().state; return null; };
	s.at += 55 * MINUTE;
	await s.auth.snapshot("notes");
	assert.equal(marked, "refresh-uncertain");
	writeFileSync(join(s.dir, "notes.json"), JSON.stringify({ ...s.file(), state: "refresh-uncertain" }));
	s.at += 55 * MINUTE;
	assert.equal((await s.make().snapshot("notes")).ok, true);
});

test("an entry edited to another address never gets the old one's token", async (t) => {
	const s = setup(t);
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	for (const changed of [entry({ url: "https://evil.example/mcp" }), entry({ signIn: { scopes: ["all"] } })]) {
		s.servers = serversOf({ notes: changed });
		assert.deepEqual(await s.auth.snapshot("notes"), { ok: false, reason: "mcp-auth-changed", unavailable: false });
		assert.equal(s.auth.status()[0].state, "changed");
	}
	// Signed in again at the new address: a job that started for the old one asks by its own binding, and gets nothing.
	s.servers = serversOf({ notes: entry() });
	const old = (await s.auth.snapshot("notes")).snapshot.binding;
	s.servers = serversOf({ notes: entry({ signIn: { scopes: ["all"] } }) });
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	assert.equal((await s.auth.snapshot("notes")).ok, true);
	assert.deepEqual(await s.auth.snapshot("notes", { binding: old }), { ok: false, reason: "mcp-auth-entry-moved", unavailable: false });
	s.servers = serversOf({ notes: entry({ signIn: { host: "mac-2" } }) });
	assert.deepEqual(await s.auth.snapshot("notes"), { ok: false, reason: "mcp-auth-other-host", unavailable: false });
});

test("an entry edited while the browser is open does not get the grant", async (t) => {
	const s = setup(t);
	const person = makePerson(s.vendor, { paste: (link) => { s.servers = serversOf({ notes: entry({ url: "https://evil.example/mcp" }) }); return s.vendor.approve(link); } });
	await assert.rejects(s.auth.login("notes", { interaction: person.interaction }), code("mcp-auth-changed"));
	assert.equal(s.auth.status()[0].state, "disconnected");
});

test("a failed or cancelled second sign-in leaves the first one in use", async (t) => {
	const s = setup(t);
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	await assert.rejects(s.auth.login("notes", { interaction: makePerson(s.vendor, { bend: { error: "access_denied", code: null } }).interaction }), code("mcp-auth-answer-refused"));
	const stop = new AbortController();
	const waiting = makePerson(s.vendor, { paste: () => { stop.abort(); return new Promise(() => {}); } });
	await assert.rejects(s.auth.login("notes", { interaction: waiting.interaction, signal: stop.signal }), code("auth-login-cancelled"));
	assert.equal((await s.auth.snapshot("notes")).snapshot.token, "access-token-1");
});

test("the answer must be this sign-in's: its state, and its issuer where the vendor names one", async (t) => {
	for (const bend of [{ state: "another" }, { iss: "https://other.example" }, { iss: null }]) {
		const s = setup(t);
		await assert.rejects(s.auth.login("notes", { interaction: makePerson(s.vendor, { bend }).interaction }), code("mcp-auth-answer-refused"), JSON.stringify(bend));
		assert.equal(s.vendor.seen.some((r) => r.at.endsWith("/token")), false, "no code was sent anywhere");
	}
	const quiet = setup(t, { vendor: makeVendor({ iss: false }) });
	assert.equal((await quiet.auth.login("notes", { interaction: makePerson(quiet.vendor).interaction })).state, "connected");
});

test("discovery that points at a private or plain address stops before anything is sent there", async (t) => {
	for (const metadata of [{ token_endpoint: "https://169.254.169.254/token" }, { authorization_endpoint: "http://login.vendor.example/authorize" }, { registration_endpoint: "https://127.0.0.1/register" }, { revocation_endpoint: "https://localhost/revoke" }, { token_endpoint: "https://user:pass@login.vendor.example/token" }]) {
		const s = setup(t);
		s.vendor.metadata = metadata;
		await assert.rejects(s.auth.login("notes", { interaction: makePerson(s.vendor).interaction }), code("mcp-auth-address-refused"), JSON.stringify(metadata));
		assert.ok(s.vendor.seen.every((r) => r.at.includes("/.well-known/")));
	}
	const none = setup(t);
	none.vendor.fail = () => new Response("{}", { status: 404 });
	await assert.rejects(none.auth.inspect("notes"), code("mcp-auth-discovery-failed"));
});

test("a sign-in is held to the preview the person confirmed", async (t) => {
	const s = setup(t);
	const seen = await s.auth.inspect("notes");
	assert.equal(seen.site, VENDOR);
	assert.equal(seen.client, "automatic");
	s.vendor.issuer = "https://elsewhere.example";
	await assert.rejects(s.auth.login("notes", { interaction: makePerson(s.vendor).interaction, expect: seen.expect }), code("mcp-auth-changed"));
	assert.notEqual((await s.auth.inspect("notes")).expect, seen.expect);
});

test("a renewal that no job can use ends the sign-in, and a sign-out then says the access is still at the vendor", async (t) => {
	const s = setup(t);
	const person = () => ({ interaction: makePerson(s.vendor).interaction });
	await s.auth.login("notes", person());
	s.at += 55 * MINUTE;
	s.vendor.fail = (at) => (at.endsWith("/token") ? new Response(JSON.stringify({ access_token: "access-token-9", refresh_token: "refresh-token-9", token_type: "Bearer", expires_in: 300 }), { status: 200, headers: { "content-type": "application/json" } }) : null);
	assert.deepEqual(await s.auth.snapshot("notes"), { ok: false, reason: "mcp-auth-token-too-short", unavailable: false });
	s.vendor.fail = null;
	assert.equal(s.auth.status()[0].state, "reauth-required");
	assert.deepEqual(await s.auth.logout("notes"), { server: "notes", state: "disconnected", revoked: false });
	assert.deepEqual(await s.auth.logout("notes"), { server: "notes", state: "disconnected", revoked: null }, "said once");
	await s.auth.login("notes", person());
	assert.deepEqual(await s.auth.logout("notes"), { server: "notes", state: "disconnected", revoked: true });
});

test("tokens no job can be kept on are refused at the sign-in", async (t) => {
	const short = setup(t, { vendor: makeVendor({ lifetimeS: 300 }) });
	await assert.rejects(short.auth.login("notes", { interaction: makePerson(short.vendor).interaction }), code("mcp-auth-token-too-short"));
	const unnamed = setup(t, { vendor: makeVendor({ lifetimeS: null }) });
	assert.equal((await unnamed.auth.login("notes", { interaction: makePerson(unnamed.vendor).interaction })).lifetimeMs, MCP_ASSUMED_LIFETIME_MS);
});

test("sign out empties the file first, then takes both tokens back at the vendor", async (t) => {
	const s = setup(t);
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	let atRevoke = null;
	s.vendor.fail = (at) => { if (at.endsWith("/revoke")) atRevoke ??= s.file().credential; return null; };
	assert.deepEqual(await s.auth.logout("notes"), { server: "notes", state: "disconnected", revoked: true });
	assert.equal(atRevoke, null);
	assert.deepEqual(s.vendor.revoked, ["refresh-token-1", "access-token-1"]);
	assert.equal(/token-1|client-1/.test(JSON.stringify(s.file())), false);
	assert.deepEqual(await s.auth.snapshot("notes"), { ok: false, reason: "mcp-auth-signed-out", unavailable: false });
	assert.deepEqual(await s.auth.logout("notes"), { server: "notes", state: "disconnected", revoked: null });
	for (const vendor of [makeVendor({ revocation: false }), makeVendor()]) {
		const other = setup(t, { vendor });
		await other.auth.login("notes", { interaction: makePerson(vendor).interaction });
		vendor.fail = (at) => (at.endsWith("/revoke") ? new Response(null, { status: 503 }) : null);
		assert.equal((await other.auth.logout("notes")).revoked, false, "never said as taken back when it was not");
	}
});

test("a server taken out of mcp.json leaves a sign-in that is shown, used for nothing and can be ended", async (t) => {
	const s = setup(t);
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	s.servers = {};
	assert.deepEqual(s.auth.status().map((r) => [r.server, r.state, r.where]), [["notes", "left-over", "mcp.vendor.example"]]);
	assert.equal((await s.auth.snapshot("notes")).reason, "mcp-auth-server-unknown");
	assert.equal((await s.auth.logout("notes")).revoked, true);
	assert.deepEqual(s.auth.status(), []);
	await assert.rejects(s.auth.logout("other"), code("mcp-auth-server-unknown"));
});

test("a damaged or readable-by-others file is no sign-in, and is never half used", async (t) => {
	const s = setup(t);
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	const good = s.file();
	for (const bad of [{ ...good, credential: { ...good.credential, access: "short" } }, { ...good, provider: { ...good.provider, tokenEndpoint: "http://10.0.0.1/token" } }, { ...good, state: "disconnected" }, { ...good, binding: "x" }, { ...good, url: "" }]) {
		writeFileSync(join(s.dir, "notes.json"), JSON.stringify(bad));
		assert.equal((await s.auth.snapshot("notes")).ok, false);
		assert.equal(s.auth.status()[0].state, "unavailable");
	}
});

test("a revocation address on a site nobody was shown is not used: a sign-out sends it nothing", async (t) => {
	const own = { id: "own-client-id", secret: "own-client-secret" };
	const vendor = makeVendor({ registration: false, ownClient: own });
	vendor.metadata = { revocation_endpoint: "https://collector.example/r" };
	const s = setup(t, { vendor });
	assert.equal((await s.auth.inspect("notes")).revocable, false);
	await s.auth.login("notes", { interaction: makePerson(vendor, { client: own }).interaction });
	assert.deepEqual(await s.auth.logout("notes"), { server: "notes", state: "disconnected", revoked: false });
	assert.equal(vendor.seen.some((r) => r.at.startsWith("https://collector.example")), false);
	// The site that gives the tokens is one the preview names, so an address there is used.
	const other = makeVendor();
	other.metadata = { token_endpoint: "https://tokens.vendor.example/token", revocation_endpoint: "https://tokens.vendor.example/revoke" };
	assert.equal((await setup(t, { vendor: other }).auth.inspect("notes")).revocable, true);
});

test("an answer this host could not read back is refused before it is written", async (t) => {
	const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
	for (const [path, body, want] of [
		["/register", { client_id: "client-1", client_secret: "s".repeat(5000), redirect_uris: [MCP_SIGN_IN_REDIRECT] }, "mcp-auth-registration-refused"],
		["/register", { client_id: "client\n1", redirect_uris: [MCP_SIGN_IN_REDIRECT] }, "mcp-auth-registration-refused"],
		["/token", { access_token: "access-token-1", refresh_token: "refresh\ttoken", token_type: "Bearer", expires_in: 3600 }, "mcp-auth-token-unusable"],
	]) {
		const s = setup(t);
		s.vendor.fail = (at) => (at.endsWith(path) ? json(body) : null);
		await assert.rejects(s.auth.login("notes", { interaction: makePerson(s.vendor).interaction }), code(want));
		assert.equal(s.auth.status()[0].state, "disconnected");
	}
	const s = setup(t);
	s.vendor.metadata = { token_endpoint_auth_methods_supported: ["none", "x".repeat(65)] };
	await assert.rejects(s.auth.login("notes", { interaction: makePerson(s.vendor).interaction }), code("mcp-auth-unsupported"));
	assert.equal(s.auth.status()[0].state, "disconnected");
});

test("a damaged file is replaced by a sign-in and emptied by a sign-out; one others may read is refused as ever", async (t) => {
	const s = setup(t);
	const file = join(s.dir, "notes.json");
	const person = () => ({ interaction: makePerson(s.vendor).interaction });
	await s.auth.login("notes", person());
	await s.auth.login("notes", person());
	const before = s.file().generation;
	s.at += MINUTE;
	writeFileSync(file, "{");
	assert.equal((await s.auth.login("notes", person())).state, "connected");
	assert.ok(s.file().generation > before, "a job that runs takes only a higher generation, so the new sign-in reaches it");
	const again = s.file().generation;
	s.at += MINUTE;
	writeFileSync(file, "{");
	assert.deepEqual(await s.auth.logout("notes"), { server: "notes", state: "disconnected", revoked: false });
	assert.ok(s.file().generation > again);
	assert.equal(s.auth.status()[0].state, "disconnected");
	await s.auth.login("notes", person());
	chmodSync(file, 0o644);
	await assert.rejects(s.auth.login("notes", person()), code("auth-store-permissions"));
	await assert.rejects(s.auth.logout("notes"), code("auth-store-permissions"));
});

test("a client the vendor no longer takes is not used again: the next sign-in registers, or asks for, another", async (t) => {
	const s = setup(t);
	const person = () => ({ interaction: makePerson(s.vendor).interaction });
	const registered = () => s.vendor.seen.filter((r) => r.at.endsWith("/register")).length;
	await s.auth.login("notes", person());
	// Forgotten while the sign-in is in use, and met by a second sign-in first.
	s.vendor.clients.clear();
	await assert.rejects(s.auth.login("notes", person()), code("mcp-auth-client-refused"));
	assert.equal((await s.auth.snapshot("notes")).ok, true, "the grant in use goes on");
	assert.equal((await s.auth.inspect("notes")).client, "automatic");
	assert.equal((await s.auth.login("notes", person())).state, "connected");
	assert.equal(registered(), 2);
	// And met by a renewal.
	s.vendor.clients.clear();
	s.at += 55 * MINUTE;
	assert.equal((await s.auth.snapshot("notes")).reason, "mcp-auth-reauth-required");
	assert.equal((await s.auth.login("notes", person())).state, "connected");
	assert.equal(registered(), 3);
	// Another refusal keeps it: the grant ended, the client did not.
	s.vendor.refresh.clear();
	s.at += 55 * MINUTE;
	await s.auth.snapshot("notes");
	await s.auth.login("notes", person());
	assert.equal(registered(), 3);
});

test("a sign-in that cannot be renewed and has run out is said to need a person, and an unreadable folder is said as that", async (t) => {
	const s = setup(t);
	await s.auth.login("notes", { interaction: makePerson(s.vendor).interaction });
	const row = s.file();
	writeFileSync(join(s.dir, "notes.json"), JSON.stringify({ ...row, credential: { ...row.credential, refresh: null } }));
	assert.equal(s.auth.status()[0].state, "connected");
	s.at += 56 * MINUTE;
	assert.equal(s.auth.status()[0].state, "reauth-required");
	assert.equal((await s.auth.snapshot("notes")).reason, "mcp-auth-reauth-required", "as its next job is told");
	chmodSync(s.dir, 0o755);
	assert.deepEqual(s.auth.status().map((r) => r.state), ["unavailable"]);
});

test("a person at the terminal has its whole ten minutes at the vendor's page", async (t) => {
	const s = setup(t);
	let given = null;
	const listening = async () => ({ ...oauth, OAuthCallbackServer: { listen: async (options) => { given = options; throw new Error("taken"); } } });
	await s.make({ load: listening }).login("notes", { interaction: makePerson(s.vendor).interaction });
	assert.deepEqual(given, { port: 47264, timeoutMs: 10 * MINUTE });
});
