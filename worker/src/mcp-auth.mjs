/**
 * This host's sign-ins to MCP servers that take only OAuth (issue #1264, REQ-MCP-HOST-SIGN-IN, DES-MCP-HOST-SIGN-IN,
 * INT-MCP-SIGN-IN-STORE).
 *
 * A server in the overlay's mcp.json may carry `signIn: { host }`. The worker of that name holds the sign-in: a person
 * signs in once (`pi-dispatch mcp login`, or the console, which runs the same command there), the grant stays in a
 * private folder of that host, this module renews it, and a job gets the current ACCESS token of each server its
 * trigger names and nothing else. The refresh token, a client secret and the client's registration never leave the
 * store: `snapshot` is the one way anything of a grant gets out, and it carries the access token alone.
 *
 * The protocol is pi's own (`@earendil-works/pi-mcp/oauth`: discovery, registration, PKCE, the exchange, the refresh),
 * called as functions; what is kept, when a renewal is due and what a failure means are decided here. Imported when a
 * sign-in or a renewal happens, never at a worker's start.
 *
 * WHAT BINDS A GRANT (`mcpSignInBinding`): the server's name, its url, the host and the scopes. The access token is
 * sent to the url, so an entry edited to another address must never be handed the token of the old one: a grant whose
 * binding is not the entry's is no grant (`changed`), and the person signs in again.
 *
 * WHERE ITS SECRETS GO: to the two sites a preview names, the one a person signs in at and the one that gives the tokens, and
 * nowhere else. A server's metadata names a revocation address too: one on any other site is not used, and the sign-out then
 * says what is left to do there.
 *
 * WHEN A RENEWAL'S RESULT IS UNKNOWN (the vendor may have rotated the refresh token and the answer was lost, or this
 * process died in between) the row says `refresh-uncertain` and the grant is KEPT, and the next renewal sends the same
 * refresh token again. A subscription's store refuses to (`auth-connections.mjs`) because its providers are known to
 * end an account's grant on a replay. Here the vendors are many, and signing in again is the worst the replay can lead
 * to, which is what giving up would cost every time a vendor answers 502.
 */
import { createHash, randomBytes } from "node:crypto";
import { authError, createAuthStore } from "./auth-store.mjs";
import { credentialDropTokenAllowed } from "./credential-refresh.mjs";
import { authUrlProblem, makeMcpAuthFetch, neverSent } from "./mcp-auth-fetch.mjs";
import { mcpSignInBinding } from "./mcp-config.mjs";
import { MCP_SIGN_IN_PORT, MCP_SIGN_IN_REDIRECT } from "./mcp-sign-in-view.mjs";

export { MCP_SIGN_IN_REDIRECT };
/** A token is renewed this long before it ends, or at half its life where that is shorter. */
export const MCP_RENEW_BEFORE_MS = 10 * 60_000;
/** The shortest-lived token a job can be kept on: a renewal is looked for every minute and must reach the job in time. */
export const MCP_TOKEN_MIN_LIFETIME_MS = 10 * 60_000;
/** What a container must have left on its token when it starts. */
export const MCP_TOKEN_MIN_RUNWAY_MS = 4 * 60_000;
/** The life assumed of a token whose vendor names none but gives a refresh token (RFC 6749 only recommends naming it). */
export const MCP_ASSUMED_LIFETIME_MS = 60 * 60_000;
const STORED_STATES = ["connected", "disconnected", "reauth-required", "refresh-uncertain"];
const MAX_INSTANT = 253_402_300_799_999;
const TEXT_MAX = 65_536;

const text = (value, max = TEXT_MAX) => typeof value === "string" && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
const instant = (value) => Number.isSafeInteger(value) && value > 0 && value <= MAX_INSTANT;
const bad = () => authError("auth-store-invalid");

/** What a row of this store holds; throws for anything else, so a damaged file is never half used. */
export function checkMcpSignInRow(row) {
	if (!STORED_STATES.includes(row.state) || !/^[a-f0-9]{64}$/.test(row.binding ?? "") || !(row.signedInAt === null || instant(row.signedInAt)) || !(row.lastRefreshAt === null || instant(row.lastRefreshAt))) throw bad();
	if (!text(row.url, 2048) || !URL.canParse(row.url)) throw bad();
	const { client, provider, credential } = row;
	if (client !== null && (!text(client?.id, 2048) || !(client.secret === null || text(client.secret, 4096)) || typeof client.own !== "boolean")) throw bad();
	if (provider !== null) {
		if (!text(provider?.issuer, 2048) || authUrlProblem(provider.tokenEndpoint) !== null || !(provider.revocationEndpoint === null || authUrlProblem(provider.revocationEndpoint) === null) || !(provider.resource === null || text(provider.resource, 2048))) throw bad();
		if (!Array.isArray(provider.authMethods) || !provider.authMethods.every((method) => text(method, 64))) throw bad();
	}
	if (credential !== null) {
		if (client === null || provider === null || !credentialDropTokenAllowed(credential?.access) || !(credential.refresh === null || text(credential.refresh)) || !(credential.expires === null || instant(credential.expires)) || !(credential.lifetimeMs === null || instant(credential.lifetimeMs))) throw bad();
	}
	if ((row.state === "connected" || row.state === "refresh-uncertain") !== (credential !== null)) throw bad();
	if (row.leftAtVendor !== undefined && row.leftAtVendor !== true) throw bad();
}

/** Whether a token should be renewed now: near its end, by its own life. One that names no end is never due. */
export function mcpRenewalDue(credential, at) {
	if (credential.expires === null) return false;
	return at >= credential.expires - Math.min(MCP_RENEW_BEFORE_MS, Math.floor((credential.lifetimeMs ?? 2 * MCP_RENEW_BEFORE_MS) / 2));
}

/** The vendor's token answer as this store keeps it, or a throw. `previous` keeps a refresh token the answer leaves out. */
function credentialOf(tokens, { at, previous = null }) {
	if (!/^bearer$/i.test(tokens.token_type)) throw authError("mcp-auth-token-unusable");
	// The job's drop takes 8 to 4096 printable characters (INT-CREDENTIAL-DROP): one it cannot carry is said at the sign-in,
	// not at the first renewal of a paid run.
	if (!credentialDropTokenAllowed(tokens.access_token)) throw authError("mcp-auth-token-unusable");
	const refresh = tokens.refresh_token ?? previous?.refresh ?? null;
	if (refresh !== null && !text(refresh)) throw authError("mcp-auth-token-unusable");
	const named = tokens.expires_in === undefined ? null : Math.floor(tokens.expires_in * 1000);
	if (named !== null && !instant(at + named)) throw authError("mcp-auth-token-unusable");
	const lifetimeMs = named ?? (refresh === null ? null : MCP_ASSUMED_LIFETIME_MS);
	if (lifetimeMs !== null && lifetimeMs < MCP_TOKEN_MIN_LIFETIME_MS) throw authError("mcp-auth-token-too-short");
	return { access: tokens.access_token, refresh, expires: lifetimeMs === null ? null : at + lifetimeMs, lifetimeMs };
}

const codeOf = (error) => (typeof error?.code === "string" && /^(?:auth|mcp-auth)-[a-z-]+$/.test(error.code) ? error.code : null);
/** The vendor's own words for a refusal that no retry of the same request changes. */
const GRANT_ENDED = new Set(["invalid_grant", "invalid_client", "unauthorized_client", "invalid_scope", "access_denied", "invalid_target"]);
/** Of those, the ones that say the vendor no longer takes this CLIENT: signing in with it again would fail the same way. */
const CLIENT_REFUSED = new Set(["invalid_client", "unauthorized_client"]);
/** The longest a person has at the vendor's page: the terminal's own bound (the console ends a sign-in sooner). */
export const MCP_SIGN_IN_BOUND_MS = 10 * 60_000;

/**
 * The service. `readServers()` gives the overlay's servers by name (`readOverlayMcp(...).servers`), read at each call:
 * an entry changed or removed counts from then on. `host` is this worker's name.
 */
export function createMcpAuthService({ readServers, storeDir, host, fetch = makeMcpAuthFetch(), now = () => Date.now(), random = randomBytes, load = () => import("@earendil-works/pi-mcp/oauth"), fs, store = createAuthStore({ dir: storeDir, checkRow: checkMcpSignInRow, ...(fs ? { fs } : {}) }) } = {}) {
	/** The entry that asks for a sign-in, or a closed refusal. */
	function entryOf(name) {
		const servers = readServers() ?? {};
		const server = Object.hasOwn(servers, name) ? servers[name] : null;
		if (!server) throw authError("mcp-auth-server-unknown");
		if (!server.signIn) throw authError("mcp-auth-no-sign-in");
		return server;
	}
	function ownEntry(name) {
		const server = entryOf(name);
		if (server.signIn.host !== host) throw authError("mcp-auth-other-host");
		return server;
	}
	/** The row, null where the file is damaged too: a sign-in replaces such a file, so nobody has to delete it by hand. */
	function stored(name) {
		try { return store.read(name); } catch (error) { if (error?.code === "auth-store-invalid") return null; throw error; }
	}
	/** A row's next generation. With none to count from (a damaged file replaced, a folder put back) it starts at the clock, above any this server had: a running job takes only a higher one. */
	const nextGeneration = (saved) => (saved === null ? now() : saved.generation + 1);
	const empty = (server) => ({ version: 1, id: server.name, generation: 0, state: "disconnected", binding: mcpSignInBinding(server), url: server.url, signedInAt: null, lastRefreshAt: null, client: null, provider: null, credential: null });

	/** A sign-in with nothing to renew it whose token no job could start with any more: its next job is refused, so it is said. */
	const ranOut = (row) => row.credential !== null && row.credential.refresh === null && row.credential.expires !== null && row.credential.expires - now() <= MCP_TOKEN_MIN_RUNWAY_MS;

	/** What anyone may be told of a server's sign-in: never a token, a client id, a digest or a vendor's text. */
	function safe(server, row, state = null) {
		const bound = row !== null && (state === "left-over" || row.binding === mcpSignInBinding(server));
		const live = bound ? row : null;
		return {
			server: server.name,
			where: new URL(server.url).host,
			ownerHost: server.signIn.host,
			state: state ?? (row === null ? "disconnected" : bound ? (ranOut(row) ? "reauth-required" : row.state) : row.credential === null ? "disconnected" : "changed"),
			scopes: server.signIn.scopes ? [...server.signIn.scopes] : null,
			issuer: live?.provider ? new URL(live.provider.issuer).host : null,
			signedInAt: live?.credential ? live.signedInAt : null,
			lastRefreshAt: live?.credential ? live.lastRefreshAt : null,
			expiresAt: live?.credential?.expires ?? null,
			lifetimeMs: live?.credential?.lifetimeMs ?? null,
			renewable: live?.credential ? live.credential.refresh !== null : null,
			revocable: live?.provider ? live.provider.revocationEndpoint !== null : null,
		};
	}
	/** A sign-in kept here that no entry gives this host any more: shown, so a person can end it, and used for nothing. */
	const leftOver = (row) => safe({ name: row.id, url: row.url, signIn: { host } }, row, "left-over");
	function status() {
		const servers = readServers() ?? {};
		const rows = Object.values(servers).filter((server) => server.signIn).map((server) => {
			if (server.signIn.host !== host) return safe(server, null, "other-host");
			try { return safe(server, store.read(server.name)); } catch { return safe(server, null, "unavailable"); }
		});
		// A folder that cannot be listed says nothing of what is left over in it; each server above has said it cannot be read.
		let held = [];
		try { held = store.ids(); } catch { /* as above */ }
		for (const id of held) {
			if (Object.hasOwn(servers, id) && servers[id].signIn?.host === host) continue;
			try { const row = store.read(id); if (row?.credential) rows.push(leftOver(row)); } catch { /* No entry asks for it, and nothing of it can be said. */ }
		}
		return rows;
	}

	/** Who this server says signs people in, read afresh, each address held to the rule its requests are. */
	async function discover(server, signal) {
		const oauth = await load();
		let found;
		let resource;
		try {
			found = await oauth.discoverOAuthServerInfo(server.url, { fetch, signal });
			resource = oauth.selectResource(server.url, found.resourceMetadata) ?? null;
		} catch (error) { throw authError(codeOf(error) ?? "mcp-auth-discovery-failed", { transient: neverSent(error) }); }
		const metadata = found.authorizationServerMetadata;
		// No metadata, no sign-in: pi would guess `/authorize` and `/token` on the server's own address.
		if (!metadata) throw authError("mcp-auth-discovery-failed");
		for (const address of [metadata.issuer, metadata.authorization_endpoint, metadata.token_endpoint, metadata.registration_endpoint, metadata.revocation_endpoint]) {
			if (address === undefined || address === null || address === "") continue;
			if (typeof address !== "string" || authUrlProblem(address) !== null) throw authError("mcp-auth-address-refused");
		}
		const site = new URL(metadata.authorization_endpoint).origin;
		const tokenSite = new URL(metadata.token_endpoint).origin;
		const revocation = typeof metadata.revocation_endpoint === "string" && metadata.revocation_endpoint !== "" ? metadata.revocation_endpoint : null;
		return {
			oauth, metadata, resource, issuer: found.authorizationServerUrl, site, tokenSite,
			// A sign-out sends it the refresh token and the client's secret, so it has to be a site the person was shown.
			revocationEndpoint: revocation !== null && [site, tokenSite].includes(new URL(revocation).origin) ? revocation : null,
		};
	}
	/** Whether the row already holds a client this sign-in can use: the same entry, issuer and token address. */
	const knownClient = (server, row, found) => (row?.client && row.client.refused !== true && row.provider && row.binding === mcpSignInBinding(server) && row.provider.issuer === String(found.issuer) && new URL(row.provider.tokenEndpoint).origin === found.tokenSite ? row.client : null);

	/** Who signs people in to `server` now, with the preview's facts and the digest a confirmed preview is held to. */
	async function look(server, signal) {
		const found = await discover(server, signal);
		const row = stored(server.name);
		const known = knownClient(server, row, found);
		const client = known ? "known" : found.metadata.registration_endpoint ? "automatic" : "own";
		const expect = createHash("sha256").update(JSON.stringify([mcpSignInBinding(server), found.site, found.tokenSite, client])).digest("hex");
		return { found, known, facts: { ...safe(server, row), site: found.site, tokenSite: found.tokenSite, client, revocable: found.revocationEndpoint !== null, expect } };
	}
	/** What a sign-in will do, for its preview: the sites it uses and whether the person has to bring a client. */
	const inspect = async (name, { signal } = {}) => (await look(ownEntry(name), signal)).facts;

	/** The authorization answer: the browser on this host, or the address the person pastes, whichever comes first. */
	async function answerOf({ oauth, authorization, interaction, signal }) {
		let callback = null;
		try { callback = await oauth.OAuthCallbackServer.listen({ port: MCP_SIGN_IN_PORT, timeoutMs: MCP_SIGN_IN_BOUND_MS }); } catch { /* The port is taken: pasting the address is the way that is left. */ }
		const ended = new AbortController();
		const until = signal ? AbortSignal.any([signal, ended.signal]) : ended.signal;
		const pasted = interaction.prompt({ type: "text", id: "callback-url", message: "Paste the whole address your browser ended on", signal: until }).then((input) => oauth.responseFromRedirectUrl(String(input), authorization));
		const landed = callback ? callback.waitForCallback(authorization.state) : new Promise(() => {});
		const aborted = new Promise((_, reject) => {
			const stop = () => reject(authError("auth-login-cancelled"));
			if (signal?.aborted) stop();
			else signal?.addEventListener("abort", stop, { once: true });
		});
		for (const promise of [pasted, landed, aborted]) promise.catch(() => {});
		try { return await Promise.race([pasted, landed, aborted]); }
		catch (error) { throw authError(codeOf(error) ?? "mcp-auth-answer-refused"); }
		finally { ended.abort(); await callback?.close().catch(() => {}); }
	}

	/**
	 * A person signs in. The browser step holds no lock and changes nothing: the grant in use keeps serving and renewing
	 * for the jobs that run, and is replaced only once the new one is in hand. `expect` is `inspect`'s digest where the
	 * person confirmed a preview: a server that names another site by now ends the sign-in.
	 */
	async function login(name, { interaction, signal, expect = null } = {}) {
		const server = ownEntry(name);
		const binding = mcpSignInBinding(server);
		const { found, known, facts } = await look(server, signal);
		if (expect !== null && facts.expect !== expect) throw authError("mcp-auth-changed");
		const { oauth, metadata, resource } = found;
		const scope = server.signIn.scopes?.join(" ");
		let client = known;
		if (!client && metadata.registration_endpoint) {
			let registered;
			try {
				registered = await oauth.registerClient(found.issuer, { metadata, scope, fetch, signal, clientMetadata: { client_name: "pi-dispatch", redirect_uris: [MCP_SIGN_IN_REDIRECT], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" } });
			} catch (error) { throw authError(codeOf(error) ?? "mcp-auth-registration-refused"); }
			client = { id: registered.client_id, secret: registered.client_secret ?? null, own: false };
			if (!text(client.id, 2048) || !(client.secret === null || text(client.secret, 4096))) throw authError("mcp-auth-registration-refused");
		}
		if (!client) {
			// The vendor registers nobody by itself: a client the person made there, with this return address on it.
			await interaction.notify({ type: "notice", id: "mcp-own-client" });
			const id = String(await interaction.prompt({ type: "text", id: "client-id", message: `Client id (its return address must be ${MCP_SIGN_IN_REDIRECT})`, signal })).trim();
			const secret = String(await interaction.prompt({ type: "text", id: "client-secret", message: "Client secret (- if it has none)", signal })).trim();
			client = { id, secret: secret === "-" ? null : secret, own: true };
			if (!text(client.id, 2048) || !(client.secret === null || text(client.secret, 4096))) throw authError("mcp-auth-client-invalid");
		}
		const information = { client_id: client.id, ...(client.secret === null ? {} : { client_secret: client.secret }) };
		const state = random(32).toString("hex");
		let started;
		try { started = await oauth.startAuthorization(found.issuer, { metadata, clientInformation: information, redirectUrl: MCP_SIGN_IN_REDIRECT, scope, state, resource: resource ?? undefined }); }
		catch { throw authError("mcp-auth-unsupported"); }
		const url = started.authorizationUrl;
		// Google gives a refresh token only when asked this way, and again only with a fresh consent (its own two parameters).
		if (url.origin === "https://accounts.google.com") { url.searchParams.set("access_type", "offline"); url.searchParams.set("prompt", "consent"); }
		// Every channel that shows the link takes at most this much of one; a longer one is said, never silently not shown.
		if (url.href.length > 2048) throw authError("mcp-auth-unsupported");
		await interaction.notify({ type: "auth_url", url: url.href });
		const response = await answerOf({ oauth, authorization: { state, redirectUrl: MCP_SIGN_IN_REDIRECT }, interaction, signal });
		// RFC 9207: a code issued by another authorization server is never sent to this one.
		if (response.iss !== undefined ? response.iss !== metadata.issuer : metadata.authorization_response_iss_parameter_supported === true) throw authError("mcp-auth-answer-refused");
		let tokens;
		try { tokens = await oauth.exchangeAuthorizationCode(found.issuer, { metadata, clientInformation: information, code: response.code, codeVerifier: started.codeVerifier, redirectUrl: MCP_SIGN_IN_REDIRECT, resource: resource ?? undefined, fetch, signal }); }
		catch (error) {
			// A client this host already had and the vendor no longer takes: marked, so the next sign-in brings a new one. The grant
			// that may still be in use stays as it is.
			if (known && CLIENT_REFUSED.has(error?.code)) {
				await store.transaction(name, async (saved, write) => { if (saved?.client?.id === known.id) await write({ ...saved, client: { ...saved.client, refused: true } }); });
				throw authError("mcp-auth-client-refused");
			}
			throw authError(codeOf(error) ?? "mcp-auth-exchange-refused");
		}
		const at = now();
		const credential = credentialOf(tokens, { at });
		return store.transaction(name, async (saved, write) => {
			// The entry as it is NOW: one edited while the browser was open is another server, and this grant is not its.
			if (mcpSignInBinding(ownEntry(name)) !== binding) throw authError("mcp-auth-changed");
			const row = { ...empty(server), generation: nextGeneration(saved), state: "connected", signedInAt: at, lastRefreshAt: at, client, credential,
				provider: { issuer: String(found.issuer), tokenEndpoint: metadata.token_endpoint, revocationEndpoint: found.revocationEndpoint, authMethods: [...(metadata.token_endpoint_auth_methods_supported ?? [])], resource } };
			// Held to what is read back, before it is written: a vendor's odd answer must not leave a file nobody can use or end.
			try { checkMcpSignInRow(row); } catch { throw authError("mcp-auth-unsupported"); }
			await write(row);
			return safe(server, row);
		}, { signal, replaceInvalid: true });
	}

	/** The row's grant renewed under its lock; answers the row to use, or throws a closed code. */
	async function renew(row, write) {
		const { client, provider, credential } = row;
		await write({ ...row, state: "refresh-uncertain" });
		const settle = async (next, error = null) => { await write(next); if (error) throw error; return next; };
		let tokens;
		try {
			const oauth = await load();
			tokens = await oauth.refreshAuthorization(provider.issuer, {
				metadata: { token_endpoint: provider.tokenEndpoint, token_endpoint_auth_methods_supported: provider.authMethods },
				clientInformation: { client_id: client.id, ...(client.secret === null ? {} : { client_secret: client.secret }) },
				refreshToken: credential.refresh, resource: provider.resource ?? undefined, fetch,
				// Once the request may have been sent, a caller's cancel cannot be let discard a rotated replacement.
				signal: AbortSignal.timeout(15_000),
			});
		} catch (error) {
			if (GRANT_ENDED.has(error?.code)) return settle({ ...row, state: "reauth-required", generation: row.generation + 1, credential: null, client: CLIENT_REFUSED.has(error.code) ? null : client }, authError("mcp-auth-reauth-required"));
			// Never sent: the grant is as it was, and so is what the row said of it.
			if (neverSent(error)) return settle(row, authError("mcp-auth-unreachable", { transient: true }));
			throw authError("mcp-auth-refresh-uncertain", { transient: true, uncertain: true });
		}
		let next;
		try { next = credentialOf(tokens, { at: now(), previous: credential }); }
		// The vendor renewed it into something no job can use: that is final, unlike an answer that never came. The access it gave
		// is not kept, so a sign-out can only tell the person that it is still there.
		catch (error) { return settle({ ...row, state: "reauth-required", generation: row.generation + 1, credential: null, leftAtVendor: true }, error); }
		return settle({ ...row, state: "connected", generation: row.generation + 1, lastRefreshAt: now(), credential: next });
	}

	/**
	 * The access token for one server, renewed first when it is due: `{ ok: true, snapshot }`, or `{ ok: false, reason,
	 * unavailable }`, `unavailable` where another try may do better. `minRunwayMs` is what the token must have left;
	 * `refresh: false` only reads (a sibling's renewal picked up, never one of its own).
	 */
	async function snapshot(name, { minRunwayMs = MCP_TOKEN_MIN_RUNWAY_MS, refresh = true, signal, binding = null } = {}) {
		try {
			const server = ownEntry(name);
			const bound = mcpSignInBinding(server);
			// The caller holds a document made from another entry than the one there now: its own trouble, not the sign-in's.
			if (binding !== null && binding !== bound) throw authError("mcp-auth-entry-moved");
			return await store.transaction(name, async (saved, write) => {
				if (saved === null || saved.state === "disconnected") throw authError("mcp-auth-signed-out");
				if (saved.binding !== bound) throw authError("mcp-auth-changed");
				if (saved.credential === null) throw authError("mcp-auth-reauth-required");
				let row = saved;
				const enough = () => row.credential.expires === null || row.credential.expires - now() > minRunwayMs;
				const due = mcpRenewalDue(row.credential, now()) || !enough();
				if (refresh && due) {
					if (row.credential.refresh === null) {
						if (!enough()) { await write({ ...row, state: "reauth-required", generation: row.generation + 1, credential: null }); throw authError("mcp-auth-reauth-required"); }
					} else {
						try { row = await renew(row, write); }
						// A renewal is tried well before the end, so a vendor that is away now costs nothing while the token still serves.
						catch (error) { if (error.transient !== true || !enough()) throw error; }
					}
				}
				if (!enough()) throw authError("mcp-auth-refresh-uncertain", { transient: true });
				return { ok: true, snapshot: { server: name, binding: bound, generation: row.generation, expiresAt: row.credential.expires, renewAt: row.credential.expires === null || row.credential.refresh === null ? null : row.credential.expires - Math.min(MCP_RENEW_BEFORE_MS, Math.floor(row.credential.lifetimeMs / 2)), token: row.credential.access } };
			}, { signal });
		} catch (error) {
			if (signal?.aborted) throw error;
			const reason = codeOf(error);
			return { ok: false, reason: reason ?? "mcp-auth-store-unavailable", unavailable: reason === null || error.transient === true };
		}
	}

	/** Signed out here first, then said to the vendor: a revocation that fails leaves nothing usable on this host. */
	async function logout(name, { signal } = {}) {
		// By the row, not the entry: a server taken out of mcp.json leaves a grant a person must still be able to end.
		let damaged = null;
		try { if (store.read(name) === null) ownEntry(name); }
		catch (error) { if (error?.code !== "auth-store-invalid") throw error; damaged = ownEntry(name); }
		const before = await store.transaction(name, async (saved, write) => {
			// A damaged file says nothing that could be sent to the vendor: it is emptied, and what is left there is the person's to remove.
			if (saved === null && damaged) await write({ ...empty(damaged), generation: nextGeneration(null) });
			if (saved === null) return null;
			await write({ ...saved, generation: saved.generation + 1, state: "disconnected", signedInAt: null, lastRefreshAt: null, client: null, provider: null, credential: null, leftAtVendor: undefined });
			return saved;
		}, { signal, replaceInvalid: damaged !== null });
		if (damaged && !before) return { server: name, state: "disconnected", revoked: false };
		const endpoint = before?.provider?.revocationEndpoint ?? null;
		if (!before?.credential) return { server: name, state: "disconnected", revoked: before?.leftAtVendor === true ? false : null };
		if (endpoint === null) return { server: name, state: "disconnected", revoked: false };
		let revoked = true;
		const { client, credential, provider } = before;
		const basic = client.secret !== null && (provider.authMethods.length === 0 || provider.authMethods.includes("client_secret_basic"));
		// RFC 7009: the refresh token first, whose end is to end the access tokens too; the access token as well, for one that keeps them.
		for (const [token, hint] of [[credential.refresh, "refresh_token"], [credential.access, "access_token"]]) {
			if (token === null) continue;
			const body = new URLSearchParams({ token, token_type_hint: hint, ...(basic ? {} : { client_id: client.id, ...(client.secret === null ? {} : { client_secret: client.secret }) }) });
			try {
				const response = await fetch(endpoint, { method: "POST", headers: { Accept: "application/json", "content-type": "application/x-www-form-urlencoded", ...(basic ? { Authorization: `Basic ${Buffer.from(`${client.id}:${client.secret}`).toString("base64")}` } : {}) }, body, signal });
				if (!response.ok) revoked = false;
			} catch { revoked = false; }
		}
		return { server: name, state: "disconnected", revoked };
	}

	return { status, inspect, login, logout, snapshot, watch: (name, changed) => store.watch?.(name, changed) };
}
