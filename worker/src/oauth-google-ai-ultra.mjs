/**
 * The Google AI Ultra plan's sign-in and renewal on the connection's owner host (issue #1397,
 * `DES-HOST-OWNED-SUBSCRIPTION-AUTH`).
 *
 * THE PROTOCOL IS PI'S OWN CODE, NEVER A COPY. Google OAuth for a Desktop app client with a loopback redirect, PKCE, a
 * nonce checked in the ID token, the plan's quota scope, and DPoP (RFC 9449): the refresh token is bound to a P-256 key
 * made at sign-in, every call to the token endpoint carries a proof signed with it, and a refresh answers Google's
 * `use_dpop_nonce` and a clock-skewed `invalid_dpop_proof` with one retry each. pi 1.9.0 ships all of it in
 * `pi-ai/dist/auth/oauth/google-ai-ultra.js`, its loopback in `callback-server.js`, its PKCE in `pkce.js` and the
 * loopback's pages in `utils/oauth-page.js`. All four are pinned here by content hash (`auth-adapter-source-mismatch`
 * otherwise), each read once, and the bytes hashed are the bytes evaluated: each file's imports of another are rewritten
 * to the module evaluated from that one's pinned bytes, so nothing is read from disk after the hash, and an import of a
 * file outside the four is refused. As `loadNativeAnthropicAuth` evaluates pi's Claude sign-in, the protocol file has
 * two more changes only: its one `fetch` is this module's transport (the token endpoint alone, bounded, its failures
 * closed codes) and its `Date.now()` the injected clock. A rewrite of the protocol here would drift from the code pi and
 * Google keep working; a pinned evaluation breaks loudly on a pi bump.
 *
 * WHAT IS KEPT, AND WHERE. The credential (`access`, `refresh`, `expires`, `dpopKey`, the last `dpopNonce`, the
 * `clientId` the grant was issued to and `grantStartedAt`) is written to this host's private store alone
 * (auth-store.mjs). A job's snapshot carries the access token and nothing else; the refresh token, the key and the
 * client secret never leave this host. The ID token is checked as pi checks it and dropped. Its account subject is read
 * once at the sign-in (issue #1756) and kept only as a mark this store alone can compare (sign-in-facts.mjs
 * `accountMark`), so that signing in again as somebody else changes nothing.
 *
 * THE CLIENT is the connection row's (auth-policy.mjs): `"pi"`, pi's own Desktop client, which pi says Google approved
 * for pi alone, or the operator's own `{ id, secret }`. A grant belongs to the client it was issued to, so a policy that
 * names another client than the stored one needs a new sign-in, said without a call to Google.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { GOOGLE_DPOP_NONCE_RE, authError, validateAuthCredential } from "./auth-store.mjs";
import { makeSignInFacts, subjectOf } from "./sign-in-facts.mjs";

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
/**
 * How much of the plan's month is used in apps such as pi (issue #1746): one read, free, with the plan's access token as a plain
 * bearer. The scope it needs (`generative-language.peruserquota`) is one the sign-in asks for already. The address and the answer's
 * fields are from the public code of two tools that use them and from Google's page; a live account whose month was used up confirmed them (`OQ-064`).
 */
export const GOOGLE_PLAN_USE_URL = "https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota";
const PROVIDER = "google-ai-ultra";

/**
 * Every file of pi 1.9.0 this sign-in runs, by its path under pi-ai's `dist/` and its content: a pi bump that changes
 * any of them stops here until reviewed. `node:` built-ins are the only other imports they may have.
 *
 * Re-verified at 1.11.0: google-ai-ultra.js and pkce.js are byte-identical. callback-server.js passes the redirect
 * address to `complete` as a second argument (computed as before; the protocol's `finish` takes the code alone) and
 * gains `catchOAuthRedirectInApp` and `authorizationCodeFromRedirect` for an app that catches the redirect itself
 * (`AuthInteraction.catchRedirect`), which the protocol file does not call and `piInteraction` does not offer;
 * `waitForCallbackOrManualInput` is byte-identical and the file still imports oauth-page.js alone. oauth-page.js follows
 * the system's light or dark appearance and exports its stylesheet; its words are the same.
 *
 * Re-verified at 1.12.0: google-ai-ultra.js alone changed. A pasted address is read by callback-server.js's
 * `authorizationCodeFromRedirect`, given this sign-in's state, where the protocol file read it itself: the state is
 * still checked before the error and the code. Its words changed with it (`PI_SIGN_IN_FAILURES`), and "sign in again" no longer
 * names a command (`PI_SIGN_IN_AGAIN`). The endpoints, the scopes, PKCE, the nonce, DPoP and the refresh are the same.
 */
export const PINNED_GOOGLE_AI_ULTRA_OAUTH_SHA256 = Object.freeze({
	"auth/oauth/google-ai-ultra.js": "179d849bc9ef95fb290e26404cd18dd1e8e080df29011ad993b60f716fbda77e",
	"auth/oauth/callback-server.js": "18ec5666d9897fb68b7dcdffe74a8e99c3efad5ff8754fb76c1ce7b168dd6e9d",
	"auth/oauth/pkce.js": "d54668654e89d6fe6994a09a7f9399e732a411fcb31c99eb8b5e60349763708c",
	"utils/oauth-page.js": "5fea72c5416866225a5a0dd0bd0567e5fb59ae353064dd36a212f18d4dfa7d3c",
});
const PROTOCOL_FILE = "auth/oauth/google-ai-ultra.js";

/**
 * sha256 of pi-coding-agent's `dist/core/client-identity.js` at the pin, where pi keeps its own Google client. Re-verified
 * at 1.11.0: `PI_GOOGLE_AI_ULTRA_CLIENT` is unchanged; `getClientIdentity` names pi's client (`client: "pi-coding-agent"`).
 * At 1.12.0 a comment alone changed.
 */
export const PINNED_PI_CLIENT_IDENTITY_SHA256 = "2b8030b22f36e29f5a8e64ff9f049dba7b7b53f0af7bdc554706645bb2df7503";

/**
 * pi's own Google client for the plan, `PI_GOOGLE_AI_ULTRA_CLIENT` in pi-coding-agent's `dist/core/client-identity.js` (a
 * module pi does not export), read from the installed pi and held to the pinned hash, never copied into this repository.
 * pi says Google approved it for pi only and that other apps must register their own; a row chooses it explicitly with
 * `"client": "pi"`. Its secret is not confidential (an installed app's cannot be, RFC 8252 8.5), but it is still kept
 * off every status, snapshot and log line, as an operator's is. A pi that cannot be found is `auth-adapter-unavailable`;
 * a changed file, or one that no longer holds the client as pi wrote it, is `auth-adapter-source-mismatch`.
 */
export function piGoogleAiUltraClient({ resolve = import.meta.resolve, readFile = readFileSync } = {}) {
	let source;
	try {
		source = readFile(fileURLToPath(new URL("./core/client-identity.js", resolve("@earendil-works/pi-coding-agent"))));
	} catch {
		throw authError("auth-adapter-unavailable");
	}
	if (createHash("sha256").update(source).digest("hex") !== PINNED_PI_CLIENT_IDENTITY_SHA256) throw authError("auth-adapter-source-mismatch");
	const block = /export const PI_GOOGLE_AI_ULTRA_CLIENT = \{\s*clientId: "([^"\\]+)",\s*clientSecret: "([^"\\]+)",\s*\};/.exec(String(source));
	if (!block) throw authError("auth-adapter-source-mismatch");
	return Object.freeze({ clientId: block[1], clientSecret: block[2] });
}

/** The closed notice a sign-in shows before its link (auth-login-frames.mjs `LOGIN_NOTICES`). */
export const GOOGLE_UNPAID_SERVICES_NOTICE = "google-unpaid-services";

/** The CLI's line beside the sign-in link: the loopback port is a free one, so a browser elsewhere pastes the address. */
export const GOOGLE_AI_ULTRA_LOGIN_INSTRUCTIONS = "The sign-in returns to a free port on 127.0.0.1 on this host. From a browser on another machine, paste the whole address it ended on (http://127.0.0.1:<port>/oauth2callback?...) into this terminal.";

/**
 * pi's own words for its failures, which this module turns into closed codes: fixed by the content pin above, and each
 * held to the pinned source by a test. A message that ends in `:` is a prefix (pi appends Google's status and error).
 * Google's own text never travels further than this mapping.
 */
export const PI_SIGN_IN_AGAIN = "Your Google AI Ultra plan sign-in is no longer valid. Please sign in again.";
export const PI_REFRESH_REFUSED = "Google token refresh failed:";
/** pi's words for Google's `invalid_client` at the token endpoint (`describeTokenError`: the prefix, the status, the code). */
export const PI_CLIENT_REFUSED = /^Google (?:token refresh|sign-in) failed: \d{3} invalid_client\b/;
export const PI_SIGN_IN_FAILURES = Object.freeze([
	["Login cancelled", "auth-login-cancelled"],
	["Google AI Ultra plan authorization failed: access_denied", "auth-login-cancelled"],
	["Google AI Ultra plan sign-in timed out", "auth-login-timeout"],
	["Expected the full address from the browser's address bar", "auth-callback-invalid"],
	["State mismatch", "auth-callback-invalid"],
	["Missing authorization code", "auth-callback-invalid"],
	["Google did not grant access to the Google AI Ultra plan. Try signing in again.", "auth-permission-missing"],
	["Google sign-in returned no ID token", "auth-identity-invalid"],
	["Google sign-in returned an ID token that failed validation", "auth-identity-invalid"],
	["Google sign-in failed:", "auth-login-failed"],
	["Google AI Ultra plan authorization failed:", "auth-login-failed"],
]);

/**
 * The pinned files' path and text, each read once, or `auth-adapter-source-mismatch` for a file whose bytes are not the
 * pinned ones. The text returned is decoded from the very bytes hashed.
 */
export function verifyPinnedGoogleAiUltraOAuth({ resolve = import.meta.resolve, readFile = readFileSync } = {}) {
	const directory = new URL("../", resolve("@earendil-works/pi-ai/providers/google-ai-ultra"));
	const files = {};
	for (const [name, pinned] of Object.entries(PINNED_GOOGLE_AI_ULTRA_OAUTH_SHA256)) {
		const path = fileURLToPath(new URL(name, directory));
		const bytes = readFile(path);
		if (createHash("sha256").update(bytes).digest("hex") !== pinned) throw authError("auth-adapter-source-mismatch");
		files[name] = { path, source: typeof bytes === "string" ? bytes : Buffer.from(bytes).toString("utf8") };
	}
	return files;
}

/** A response body as text, at most `maxBytes`, or `auth-response-invalid` (uncertain: the call reached Google). */
async function boundedText(response, maxBytes = 128 * 1024) {
	const reader = response.body?.getReader?.();
	if (!reader) {
		const text = await response.text();
		if (Buffer.byteLength(text) > maxBytes) throw authError("auth-response-invalid", { uncertain: true });
		return text;
	}
	const chunks = [];
	let size = 0;
	try {
		for (;;) {
			const item = await reader.read();
			if (item.done) break;
			size += item.value.byteLength;
			if (size > maxBytes) throw authError("auth-response-invalid", { uncertain: true });
			chunks.push(Buffer.from(item.value));
		}
	} finally { await reader.cancel().catch(() => {}); }
	return Buffer.concat(chunks).toString("utf8");
}

/**
 * The transport pi's token calls use: Google's token endpoint and nothing else (`auth-endpoint-unsupported`), each call
 * and its body bounded. A refusal is handed back as Google sent it, since pi itself reads `use_dpop_nonce`,
 * `invalid_dpop_proof` and the `DPoP-Nonce` and `Date` headers to retry; a call that got no answer is
 * `auth-network-unavailable`, transient and uncertain (a renewal reads it as transient alone, `renewalFailure`). A call
 * its caller aborted for any reason but a timeout (a person's cancel) is that abort, handed on as it is, never a network
 * failure.
 */
export function googleTokenFetch({ fetch = globalThis.fetch, facts = null } = {}) {
	return async (input, options = {}) => {
		if (String(input) !== GOOGLE_TOKEN_URL) throw authError("auth-endpoint-unsupported");
		let response;
		let text;
		try {
			response = await fetch(input, { ...options, signal: AbortSignal.any([...(options.signal ? [options.signal] : []), AbortSignal.timeout(15_000)]) });
			text = await boundedText(response);
		} catch (error) {
			if (error?.code === "auth-response-invalid") throw error;
			if (options.signal?.aborted && options.signal.reason?.name !== "TimeoutError") throw options.signal.reason;
			throw authError("auth-network-unavailable", { transient: true, uncertain: true });
		}
		if (facts !== null && response.status === 200) {
			let body = null;
			try { body = JSON.parse(text); } catch { /* pi says what is wrong with it */ }
			// A live renewal (2026-12-30, OQ-064) said how long the sign-in itself still lasts, and that was not a week.
			facts.note(body?.access_token, { endsIn: body?.refresh_token_expires_in, accountId: typeof body?.id_token === "string" ? subjectOf(body.id_token) : undefined });
		}
		return new Response([204, 205, 304].includes(response.status) ? null : text, { status: response.status, headers: response.headers });
	};
}

const DISPATCH_PRELUDE = "let dispatchFetch = globalThis.fetch; let dispatchNow = Date.now;\nexport function configureDispatchAuth(transport, clock) { dispatchFetch = transport; dispatchNow = clock; }\n";
/** One named import of another file, as pi's compiled modules write them: `import { a, b } from "./x.js";`, a long one with a comma after its last name. */
const RELATIVE_IMPORT_RE = /^import \{ ([A-Za-z_$][\w$]*(?:, [A-Za-z_$][\w$]*)*),? \} from "(\.{1,2}\/[^"]+)";$/gm;
/**
 * Anything else that could load code: another import form than a `node:` built-in's, a re-export from a file, a dynamic
 * import, a require.
 */
const OTHER_LOAD_RE = /^\s*import\b(?![^;\n]*\bfrom "node:[a-z_/]+";)|^\s*export\b[^;\n]*\bfrom\s*["']|\bimport\s*\(|\brequire\s*\(/m;

/**
 * A pinned file's text as it is evaluated: each import of another pinned file becomes bindings that
 * `configureDispatchModules` fills from that file's own evaluation, so no file is read again after its hash. An import of
 * a file outside the pins, or any other way of loading code, is `auth-adapter-source-mismatch`.
 */
export function pinnedModuleSource(files, name) {
	const imports = [];
	const source = files[name].source.replace(RELATIVE_IMPORT_RE, (_line, names, specifier) => {
		const target = posix.normalize(posix.join(posix.dirname(name), specifier));
		if (!Object.hasOwn(files, target)) throw authError("auth-adapter-source-mismatch");
		imports.push({ names, target });
		return `let ${names};`;
	});
	if (OTHER_LOAD_RE.test(source)) throw authError("auth-adapter-source-mismatch");
	const assign = imports.map(({ names, target }) => `({ ${names} } = modules[${JSON.stringify(target)}]);`).join(" ");
	return { source: `export function configureDispatchModules(modules) { ${assign} }\n${source}`, imports: imports.map(({ target }) => target) };
}

/**
 * pi's `createGoogleAiUltraOAuth`, evaluated from the pinned bytes with this module's transport and clock. Each pinned
 * file is evaluated once, from its own text, its imports filled from the others' evaluations.
 */
export function loadGoogleAiUltraOAuth({ fetch = globalThis.fetch, now = () => Date.now(), verify = verifyPinnedGoogleAiUltraOAuth, evaluate = null, facts = null } = {}) {
	const files = verify();
	const run = evaluate ?? ((text, options) => createJiti(import.meta.url, { fsCache: false, moduleCache: false }).evalModule(text, options));
	const modules = {};
	const load = (name, seen = []) => {
		if (Object.hasOwn(modules, name)) return modules[name];
		if (seen.includes(name)) throw authError("auth-adapter-source-mismatch");
		const { source, imports } = pinnedModuleSource(files, name);
		for (const target of imports) load(target, [...seen, name]);
		const text = name === PROTOCOL_FILE ? DISPATCH_PRELUDE + source.replace("await fetch(TOKEN_URL, {", "await dispatchFetch(TOKEN_URL, {").replaceAll("Date.now()", "dispatchNow()") : source;
		const module = run(text, { filename: files[name].path });
		if (typeof module?.configureDispatchModules !== "function") throw authError("auth-adapter-unavailable");
		module.configureDispatchModules(modules);
		modules[name] = module;
		return module;
	};
	const module = load(PROTOCOL_FILE);
	if (typeof module.configureDispatchAuth !== "function" || typeof module.createGoogleAiUltraOAuth !== "function") throw authError("auth-adapter-unavailable");
	module.configureDispatchAuth(googleTokenFetch({ fetch, facts }), now);
	return module.createGoogleAiUltraOAuth;
}

/** A row's `client` as pi's sign-in takes it: pi's own for `"pi"`, else the operator's `{ id, secret }`. */
export function googleAiUltraClient(client) {
	if (client === "pi") return piGoogleAiUltraClient();
	if (client && typeof client === "object" && typeof client.id === "string" && typeof client.secret === "string") return Object.freeze({ clientId: client.id, clientSecret: client.secret });
	throw authError("auth-policy-google-client");
}

const codeOf = (error) => (typeof error?.code === "string" && /^auth-[a-z-]+$/.test(error.code) ? error : null);

/** A sign-in's failure as a closed code: pi's words by `PI_SIGN_IN_FAILURES`, anything else `auth-login-failed`. */
function signInFailure(error) {
	if (codeOf(error)) return error;
	if (PI_CLIENT_REFUSED.test(typeof error?.message === "string" ? error.message : "")) return authError("auth-client-invalid");
	// An ID token whose claims are not JSON.
	if (error instanceof SyntaxError) return authError("auth-identity-invalid");
	const message = typeof error?.message === "string" ? error.message : "";
	for (const [words, code] of PI_SIGN_IN_FAILURES) if (words.endsWith(":") ? message.startsWith(words) : message === words) return authError(code);
	return authError("auth-login-failed");
}

/**
 * A renewal's failure as a closed code. pi's "sign in again" (Google's `invalid_grant` or `unauthorized_client`: the
 * 7-day grant ended or was revoked, or the client may no longer use it, and a stored key pi cannot read) needs a new
 * sign-in. Google's `invalid_client` (a wrong or deleted secret of the row's own client) is `auth-client-invalid`, a
 * refusal that is not retried and keeps the grant (`grantKept`), since the row's `client` is what to fix. Everything else
 * is transient and keeps the connection, a call that got no answer, a body past its bound and a failure this mapping
 * does not know included: Google does not rotate the refresh token on a refresh (pi keeps the one it had), so no answer
 * can have lost the grant, and the next renewal simply asks again. The uncertain marker a rotating grant needs would only
 * force a new sign-in here.
 */
function renewalFailure(error) {
	const coded = codeOf(error);
	if (coded) return coded.uncertain === true ? authError(coded.code, { transient: true }) : coded;
	const message = typeof error?.message === "string" ? error.message : "";
	if (message === PI_SIGN_IN_AGAIN) return authError("auth-reauth-required");
	if (PI_CLIENT_REFUSED.test(message)) return Object.assign(authError("auth-client-invalid"), { grantKept: true });
	if (message.startsWith(PI_REFRESH_REFUSED)) return authError("auth-provider-refused", { transient: true });
	return authError("auth-adapter-unavailable", { transient: true });
}

/**
 * The credential this host keeps, built field by field so nothing else pi or Google returns is stored. A `dpopNonce`
 * this store cannot keep (auth-store.mjs bounds it) is left out rather than refusing the grant: the next refresh is
 * answered `use_dpop_nonce` with a fresh one, which pi retries once.
 */
function keptCredential(value, { failure }) {
	const nonce = typeof value?.dpopNonce === "string" && GOOGLE_DPOP_NONCE_RE.test(value.dpopNonce) ? value.dpopNonce : undefined;
	const key = value?.dpopKey;
	const candidate = {
		type: "oauth",
		access: value?.access,
		refresh: value?.refresh,
		expires: Number.isFinite(value?.expires) ? Math.floor(value.expires) : value?.expires,
		dpopKey: key && typeof key === "object" ? { kty: key.kty, crv: key.crv, x: key.x, y: key.y, d: key.d } : key,
		...(nonce === undefined ? {} : { dpopNonce: nonce }),
		clientId: value?.clientId,
		grantStartedAt: value?.grantStartedAt,
	};
	try { return validateAuthCredential(candidate, { provider: PROVIDER }); } catch { throw failure(); }
}

/**
 * pi's interaction for its sign-in, over this project's (the CLI's terminal, or the console's frames). Only the sign-in
 * link is handed on: pi's `info` (Google's notice in pi's words) and `progress` are free text, which no channel relays,
 * and the closed notice the login sent first stands for the former. pi's question becomes the one fixed question every
 * callback sign-in asks, so the console reads it as a callback address whatever port the loopback took.
 */
function piInteraction(interaction, signal) {
	return {
		signal,
		notify(event) {
			if (event?.type !== "auth_url" || typeof event.url !== "string") return;
			// A channel that fails to show the link leaves the sign-in to its timeout or a cancel; pi's flow must not throw here.
			try { Promise.resolve(interaction.notify({ type: "auth_url", url: event.url })).catch(() => {}); } catch { /* as above */ }
		},
		prompt(question) {
			return Promise.resolve().then(() => interaction.prompt({ type: "manual_code", message: "Paste the final callback URL", ...(question?.signal ? { signal: question.signal } : {}) }));
		},
	};
}

const LOGIN_MS = 10 * 60_000;
const REFRESH_MS = 15_000;

/**
 * The adapter `auth-connections.mjs` drives: `validate()`, `issuedFor({ connection, credential })`,
 * `login({ interaction, signal, connection })` and `refresh({ credential, connection, signal })`. No `usage` (Google
 * publishes none for the plan) and no `revoke` (a DPoP-bound grant's revocation is not in pi's pinned code; a sign-out
 * clears this host's store, and the grant ends at Google when its days are over). `client`, when given, signs every connection in with that client (a test's); otherwise each
 * connection's policy `client` decides. `validationError` maps a local read failure of the pinned source to a closed
 * code (community-auth-adapters.mjs passes its own).
 */
export function createGoogleAiUltraAuthAdapter({ client = null, fetch = globalThis.fetch, now = () => Date.now(), readFile = readFileSync, load = null, validationError = (error) => codeOf(error) ?? authError("auth-adapter-unavailable", { transient: true }) } = {}) {
	const verify = () => verifyPinnedGoogleAiUltraOAuth({ readFile });
	const facts = makeSignInFacts({ now });
	let loaded = null;
	const oauthFor = (resolved) => (load ?? (() => (loaded ??= loadGoogleAiUltraOAuth({ fetch, now, verify, facts }))))()(resolved);
	const clientOf = (connection) => client ?? googleAiUltraClient(connection?.client);
	function validate() {
		try { verify(); } catch (error) { throw validationError(error); }
	}
	return {
		async validate() { validate(); },
		said: (access) => facts.take(access),
		/** Whether a stored credential was issued to the client the connection's policy names now (no call to Google). */
		issuedFor({ connection, credential }) {
			try { return credential?.clientId === clientOf(connection).clientId; } catch { return false; }
		},
		async login({ interaction, signal, connection } = {}) {
			if (typeof interaction?.prompt !== "function" || typeof interaction?.notify !== "function") throw authError("auth-interaction-required");
			const resolved = clientOf(connection);
			validate();
			let oauth;
			try { oauth = oauthFor(resolved); } catch (error) { throw validationError(error); }
			// Google's notice comes before the link, in fixed words the channel renders by id (auth-login-frames.mjs).
			await interaction.notify({ type: "notice", id: GOOGLE_UNPAID_SERVICES_NOTICE });
			const loginSignal = signal ?? AbortSignal.timeout(LOGIN_MS);
			let credential;
			try { credential = await oauth.login(piInteraction(interaction, loginSignal)); }
			catch (error) {
				// A sign-in its caller ended (a person's cancel, the CLI's own bound) ends as that, wherever pi was in it.
				if (loginSignal.aborted) throw authError(loginSignal.reason?.name === "TimeoutError" ? "auth-login-timeout" : "auth-login-cancelled");
				throw signInFailure(error);
			}
			return { credential: keptCredential({ ...credential, clientId: resolved.clientId, grantStartedAt: now() }, { failure: () => authError("auth-response-invalid") }) };
		},
		async refresh({ credential, connection, signal } = {}) {
			const resolved = clientOf(connection);
			// The grant is the client's it was issued to: under another, Google would refuse it. The policy changed the
			// client, so a new sign-in is needed and nothing is sent; the stored grant stays as it was (`beforeRefresh`), as
			// the status and the check leave it, should the policy name its client again.
			if (credential?.clientId !== resolved.clientId) throw Object.assign(authError("auth-reauth-required"), { beforeRefresh: true });
			// A local read of the pinned source only: its failure proves the renewal never reached Google.
			let oauth;
			try { validate(); oauth = oauthFor(resolved); }
			catch (error) { const failure = validationError(error); failure.beforeRefresh = true; throw failure; }
			const { access, refresh, expires, dpopKey, dpopNonce } = credential;
			let next;
			try { next = await oauth.refresh({ type: "oauth", access, refresh, expires, dpopKey, ...(dpopNonce === undefined ? {} : { dpopNonce }) }, signal ?? AbortSignal.timeout(REFRESH_MS)); }
			catch (error) { throw renewalFailure(error); }
			// The refresh token, its key, the client and the grant's start are this host's own, never Google's answer.
			return keptCredential({ ...next, refresh, dpopKey, clientId: credential.clientId, grantStartedAt: credential.grantStartedAt }, { failure: () => authError("auth-response-invalid", { transient: true }) });
		},
		/** Google's answer as it came; plan-use.mjs says what of it is a number. A failure names no token and nothing Google said. */
		async usage({ access, signal }) {
			try {
				const response = await fetch(GOOGLE_PLAN_USE_URL, { headers: { Authorization: `Bearer ${access}`, Accept: "application/json" }, redirect: "error", signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15_000)]) });
				if (!response.ok) throw authError("auth-usage-unavailable", { transient: response.status === 429 || response.status >= 500 });
				return JSON.parse(await boundedText(response));
			} catch (error) { throw codeOf(error) ?? authError("auth-usage-unavailable", { transient: !(error instanceof SyntaxError) }); }
		},
	};
}
