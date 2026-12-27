/** Host-only credential transactions. A refresh marker survives an ambiguous remote rotation. */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { isDeterminateFsCode } from "./transient.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute, subscriptionTokenShaped } from "./subscription-routes.mjs";

export function authError(code, { transient = false, uncertain = false } = {}) {
	const error = new Error(code);
	error.code = code;
	error.transient = transient;
	error.uncertain = uncertain;
	return error;
}

function storeReadError(error) {
	if (error?.code?.startsWith("auth-")) return error;
	const invalid = error instanceof SyntaxError || isDeterminateFsCode(error?.code);
	return authError(invalid ? "auth-store-invalid" : "auth-store-unavailable", { transient: !invalid });
}

export const AUTH_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
// RFC 6750 bearer grammar permits opaque tokens; an API key must never enter pi's ChatGPT branch.
export const validOpenAIAccessToken = (value) => typeof value === "string" && value.length > 0 && value.length <= 65_536 && !/^sk-/i.test(value) && /^[A-Za-z0-9._~+/-]+=*$/.test(value);
/**
 * A stored access token: the bearer grammar and its route's shape (subscription-routes.mjs, issue #1397). A `not-sk`
 * token also refuses `sk-` in any case, the rule its sign-in applies (oauth-openai.mjs), which is stricter than the
 * shape the drop and the runner check.
 */
const storedAccessShaped = (provider, access) => /^[A-Za-z0-9._~+/-]+=*$/.test(access) && subscriptionTokenShaped(provider, access) && (subscriptionRoute(provider).token !== "not-sk" || validOpenAIAccessToken(access));
const MAX_INSTANT = 253_402_300_799_999;
/** A P-256 coordinate or private scalar as a JWK writes it: 32 bytes, base64url without padding. */
const P256_PART_RE = /^[A-Za-z0-9_-]{43}$/;
/**
 * Issue #1397: a Google OAuth client id (`<project number>-<name>.apps.googleusercontent.com`), the one bound the policy
 * parser (auth-policy.mjs) and this store share.
 */
export const GOOGLE_CLIENT_ID_RE = /^[0-9]{1,32}-[a-z0-9]{1,64}\.apps\.googleusercontent\.com$/;
/** A DPoP nonce this store keeps: RFC 9449's NQCHAR, at most 1024 of them (oauth-google-ai-ultra.mjs leaves out any other). */
export const GOOGLE_DPOP_NONCE_RE = /^[\x21\x23-\x5b\x5d-\x7e]{1,1024}$/;
/**
 * Issue #1397: the fields a Google AI Ultra credential carries beyond access, refresh and expires, all kept in this
 * store alone (a snapshot carries the access token and nothing else): `dpopKey`, the P-256 key Google bound the refresh
 * token to at sign-in (every token request is signed with it, RFC 9449); `dpopNonce`, the nonce Google last gave a
 * refresh, if any; `clientId`, the Google client the grant was issued to; and `grantStartedAt`, when the sign-in was
 * made (Google ends the grant 7 days on). A credential of this provider without them cannot renew, so it is refused.
 */
function googleCredentialExtras(value) {
	const key = value.dpopKey;
	if (!key || typeof key !== "object" || Array.isArray(key) || Object.keys(key).sort().join() !== "crv,d,kty,x,y" || key.kty !== "EC" || key.crv !== "P-256" || ![key.x, key.y, key.d].every((part) => typeof part === "string" && P256_PART_RE.test(part))) throw authError("auth-credential-invalid");
	if (value.dpopNonce !== undefined && (typeof value.dpopNonce !== "string" || !GOOGLE_DPOP_NONCE_RE.test(value.dpopNonce))) throw authError("auth-credential-invalid");
	if (typeof value.clientId !== "string" || !GOOGLE_CLIENT_ID_RE.test(value.clientId)) throw authError("auth-credential-invalid");
	if (!Number.isSafeInteger(value.grantStartedAt) || value.grantStartedAt <= 0 || value.grantStartedAt > MAX_INSTANT) throw authError("auth-credential-invalid");
}
/** Display only (OQ-064): Google, not this estimate, decides when the grant ends. A token refresh is not a sign-in. */
export function estimatedGoogleGrantEnd(credential) {
	const start = credential?.grantStartedAt;
	const week = 7 * 24 * 60 * 60_000;
	return Number.isSafeInteger(start) && start > 0 && start <= MAX_INSTANT - week ? start + week : null;
}
const CREDENTIAL_EXTRAS = Object.freeze({ "google-ai-ultra": googleCredentialExtras });
export function validateAuthCredential(value, { provider } = {}) {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw authError("auth-credential-invalid");
	for (const name of ["access", "refresh"]) if (typeof value[name] !== "string" || !value[name] || value[name].length > 65_536 || /[\r\n\0]/.test(value[name])) throw authError("auth-credential-invalid");
	// No route, no shape: a call that names no provider, or a stored row of a provider this build has no route for,
	// is held to the grammar above alone, as before the table. It never borrows another provider's shape.
	if (SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) && !storedAccessShaped(provider, value.access)) throw authError("auth-credential-invalid");
	if (!Number.isSafeInteger(value.expires) || value.expires <= 0 || value.expires > MAX_INSTANT) throw authError("auth-credential-invalid");
	if (typeof provider === "string" && Object.hasOwn(CREDENTIAL_EXTRAS, provider)) CREDENTIAL_EXTRAS[provider](value);
	return { ...value, type: "oauth" };
}

/** Why a stored subscription row is not one: it throws, and returns nothing for a row that is. */
function checkSubscriptionRow(row, id) {
	if (!["connected", "disconnected", "reauth-required", "refresh-uncertain"].includes(row.state) || typeof row.accountGroup !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(row.accountGroup) || (row.lastRefreshAt !== null && !Number.isSafeInteger(row.lastRefreshAt)) || (row.extraUsage !== undefined && !["unknown", "enabled", "disabled"].includes(row.extraUsage))) throw authError("auth-store-invalid");
	if (row.credential !== null) validateAuthCredential(row.credential, { provider: row.provider });
}

/**
 * The private store: one file per id, a lock per file, each write atomic and durable. `checkRow(row, id)` says what a row
 * of this store holds, past the version, the id and the generation every store shares: a subscription's (the default), or
 * an MCP server's sign-in (`mcp-auth.mjs`, issue #1264), each in a folder of its own. A transaction with `replaceInvalid` is
 * handed null for a file whose content is damaged, to write over; one that others may read is refused as ever.
 */
export function createAuthStore({ dir, fs = nodeFs, lock = null, uid = process.getuid?.(), checkRow = checkSubscriptionRow } = {}) {
	if (typeof dir !== "string" || !dir.startsWith("/")) throw authError("auth-store-invalid");
	function secure(path, directory = false) {
		const stat = fs.lstatSync(path);
		if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile()) || (stat.mode & 0o077) !== 0 || (uid !== undefined && stat.uid !== uid)) throw authError("auth-store-permissions");
	}
	function initialize() {
		try {
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			secure(dir, true);
		} catch (error) { throw storeReadError(error); }
	}
	function pathFor(id) {
		if (typeof id !== "string" || !AUTH_ID_RE.test(id)) throw authError("auth-connection-invalid");
		return join(dir, `${id}.json`);
	}
	function read(id) {
		try {
			try { secure(dir, true); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
			const path = pathFor(id);
			try { secure(path); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
			const fd = fs.openSync(path, nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW);
			let text;
			try { if (fs.fstatSync(fd).size > 512 * 1024) throw authError("auth-store-invalid"); text = fs.readFileSync(fd, "utf8"); } finally { fs.closeSync(fd); }
			const row = JSON.parse(text);
			if (row?.version !== 1 || row.id !== id || !Number.isSafeInteger(row.generation) || row.generation < 0) throw authError("auth-store-invalid");
			checkRow(row, id);
			return row;
		} catch (error) {
			// Only malformed bytes or a determinate path error can certify a policy refusal.
			throw storeReadError(error);
		}
	}
	function write(id, row) {
		const path = pathFor(id);
		const temporary = join(dir, `.${id}.${randomUUID()}.tmp`);
		let fd;
		try {
			fd = fs.openSync(temporary, "wx", 0o600);
			fs.writeFileSync(fd, JSON.stringify({ ...row, version: 1, id }));
			fs.fsyncSync(fd);
			fs.closeSync(fd); fd = undefined;
			fs.renameSync(temporary, path);
			const directory = fs.openSync(dir, "r");
			try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
		} finally {
			if (fd !== undefined) fs.closeSync(fd);
			try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== "ENOENT") throw error; }
		}
	}
	/** `brief` gives a lock that cannot be had up after a tenth of a second instead of twenty, for a step that is tried again by itself. */
	async function transaction(id, fn, { signal, replaceInvalid = false, brief = false } = {}) {
		initialize();
		const path = pathFor(id);
		// proper-lockfile locks a name, not the inode replaced by atomic rename. Never steal a live holder.
		let compromised = false;
		let release;
		try { const acquire = lock ?? (await import("proper-lockfile")).default.lock; release = await acquire(path, { realpath: false, stale: 30_000, update: 5_000, retries: { retries: brief ? 2 : 80, minTimeout: 25, maxTimeout: 250 }, onCompromised: () => { compromised = true; } }); }
		catch { throw authError("auth-store-unavailable", { transient: true }); }
		try {
			signal?.throwIfAborted();
			let saved;
			try { saved = read(id); } catch (error) { if (!replaceInvalid || error?.code !== "auth-store-invalid") throw error; saved = null; }
			return await fn(saved, async (row) => { if (compromised) throw authError("auth-store-lock-lost"); write(id, row); });
		} finally { await release(); }
	}
	// A directory watch survives the atomic rename of a connection file. It is only a wake-up:
	// subscribers re-read under the ordinary transaction lock and never trust event contents.
	function watch(id, changed) {
		const filename = `${id}.json`;
		pathFor(id);
		let degraded = false;
		const unavailable = () => { if (!degraded) { degraded = true; changed({ watchFailed: true }); } };
		const watcher = fs.watch(dir, { persistent: false }, (_event, name) => {
			// A nameless event may be our own lock directory. Treating it as a connection
			// update can make read -> lock event -> read loop forever; periodic reads remain.
			if (name === null || name === undefined) unavailable();
			else if (String(name) === filename) changed();
		});
		watcher.on("error", unavailable);
		return () => watcher.close();
	}
	/** The ids that have a file here; none where the folder does not exist. */
	function ids() {
		try {
			secure(dir, true);
			return fs.readdirSync(dir).filter((name) => name.endsWith(".json") && !name.startsWith(".")).map((name) => name.slice(0, -5)).filter((id) => AUTH_ID_RE.test(id)).sort();
		} catch (error) {
			if (error?.code === "ENOENT") return [];
			throw storeReadError(error);
		}
	}
	return { read, transaction, watch, ids };
}
