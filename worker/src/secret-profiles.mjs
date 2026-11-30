/**
 * The operator's declared secret-resolver profiles: parsing, merging, and the path bound (issue #225).
 *
 * A PROFILE is a name and an absolute path to a script the operator wrote. A trigger names the NAME; it
 * can never name the path. That distinction is the whole reason `run.secretsProfile` is allowed to exist:
 * `DES-SERVICE-ENV-SETUP-SEAM` rejected "making this reachable from configuration, which would turn a
 * boot-time root-adjacent exec into something a trigger file could name", and selecting among execs the
 * operator already declared is not naming one.
 *
 * PURE AND FS-FREE, like `triggers.mjs` and for a weaker but real version of its reason: `config.mjs`
 * imports this module, `runtime-settings.mjs` imports `config.mjs`, and `admin/build.mjs` inlines that
 * chain into the published console. Whether a path EXISTS is asked once, in `secrets.mjs`, on the worker
 * that is about to spawn it.
 *
 * `configError` is a local copy rather than an import from `config.mjs`, which imports this module: the
 * cycle would resolve (function declarations hoist) but would be a trap for the next reader. The same
 * duplication, for a related reason, is in `env-allowlist.mjs`.
 */

import { isAbsolute, normalize, sep } from "node:path";

function configError(message) {
	const error = new Error(message);
	error.piDispatchConfig = true;
	return error;
}

/**
 * A profile name. Deliberately the same charset `triggers.mjs` allows in `run.secretsProfile`, and it has
 * to be: a name that fails here after passing there would be an operator-visible contradiction between two
 * files that are meant to agree. Excluding `,` and `:` is load-bearing rather than tidy, since those are
 * this variable's own separators -- a name carrying either could not round-trip through its declaration.
 */
const PROFILE_NAME = /^[A-Za-z0-9._-]+$/;

/**
 * Parse `PI_SECRET_PROFILES`: `name:/abs/path,other:/abs/other`. Returns `{ [name]: path }`, empty when
 * unset. Throws (config-tagged, so the worker refuses to boot) on anything malformed.
 *
 * SET-BUT-GARBLED FAILS LOUD, which is `parsePollRepos`' doctrine and matters more here: a silently
 * dropped entry is a profile the operator believes is wired, and every trigger naming it would refuse at
 * delivery time with the operator looking at a line that appears to declare it.
 *
 * Each entry splits on its FIRST colon, so `prod:C:\pi\resolve.cmd` parses on Windows. That is the same
 * drive-letter hazard `config.mjs`'s `delimitedList` exists for, arriving from the other side: there the
 * colon must not be read as a separator, here exactly one of them must be.
 */
export function parseSecretProfiles(raw) {
	if (raw === undefined || raw === null || String(raw).trim() === "") return {};
	const profiles = {};
	for (const entry of String(raw).split(",")) {
		const text = entry.trim();
		if (text === "") continue; // a trailing comma is a typo, not a declaration
		const cut = text.indexOf(":");
		if (cut <= 0) {
			throw configError(`PI_SECRET_PROFILES entries must be name:/absolute/path, got ${JSON.stringify(text)}`);
		}
		const name = text.slice(0, cut).trim();
		const path = text.slice(cut + 1).trim();
		if (!PROFILE_NAME.test(name)) {
			throw configError(`PI_SECRET_PROFILES profile name ${JSON.stringify(name)} may use letters, digits, dot, dash and underscore only`);
		}
		if (Object.hasOwn(profiles, name)) {
			throw configError(`PI_SECRET_PROFILES declares ${JSON.stringify(name)} twice -- one of the two is not the resolver you think is running`);
		}
		if (path === "" || !isAbsolutePath(path)) {
			throw configError(`PI_SECRET_PROFILES profile ${JSON.stringify(name)} needs an ABSOLUTE path to its resolver -- a service manager's working directory is not your shell's, so a relative path is a different file on every host`);
		}
		defineProfile(profiles, name, path);
	}
	return profiles;
}

/**
 * OWN properties only, here and in every lookup over a profile table (issue #704 review). The charset admits
 * `toString`, `constructor` and `__proto__`, so `name in table` answers "declared" for a name nobody wrote,
 * and `table[name] = path` with `__proto__` sets the object's prototype instead of declaring a profile. A
 * defined property is an own, enumerable data property whatever the name.
 */
function defineProfile(table, name, path) {
	Object.defineProperty(table, name, { value: path, enumerable: true, writable: true, configurable: true });
}

/** Absolute on this platform, accepting a Windows drive letter or UNC root as `service.mjs` does. */
function isAbsolutePath(path) {
	return isAbsolute(path) || /^([A-Za-z]:[\\/]|\\\\)/.test(path);
}

/**
 * Union the env-declared profiles with the overlay-declared ones, refusing a name that appears in both.
 *
 * NEITHER SOURCE WINS, and that is a deliberate third answer. `runtime-settings.mjs` documents the
 * overlay's precedence as `overlay > env`, so quietly inverting it for this one key would leave two rules
 * in the codebase disagreeing about what an overlay is. But honouring it would let a settings file -- which
 * PI_SETTINGS_FILE can point anywhere, and which defaulted into the OS temp directory until issue #290 --
 * redirect a profile the operator wrote in `.env`. So a collision is
 * refused instead, per delivery and naming only the profile name. This project already refuses ambiguity
 * rather than resolving it: `PI_EGRESS` refuses any value but 0 or 1 because "a typo must never leave you
 * believing you have a policy you do not", and two declarations of one profile is exactly that.
 *
 * Returns `{ profiles }` or `{ ambiguous }` naming the first colliding profile.
 */
export function mergeSecretProfiles(envProfiles = {}, overlayProfiles = {}) {
	for (const name of Object.keys(overlayProfiles)) {
		if (Object.hasOwn(envProfiles, name)) return { ambiguous: name };
	}
	return { profiles: { ...envProfiles, ...overlayProfiles } };
}

/**
 * Whether `candidate` sits inside one of `roots`. Empty roots means NOTHING passes.
 *
 * FAIL-CLOSED BY DEFAULT is the whole design: with `PI_SECRET_RESOLVER_ROOTS` unset, an overlay-declared
 * profile resolves to no usable path, so the panel can declare nothing and the deployment is env-only. The
 * operator opts in to panel authoring by naming the directory their resolvers already live in. This is
 * `PI_DISPATCH_RUN_ROOTS`' shape, and `DES-PER-TRIGGER-JOB-IMAGE` predicted it: "If a future tool ever
 * takes an image parameter, the allowlist arrives with that tool, and this row is the reason it must."
 *
 * The comparison is on NORMALIZED paths with a separator boundary, so `/opt/pi-evil` does not pass for the
 * root `/opt/pi`. Callers pass a path they have already realpath'd, because normalization alone cannot see
 * through a symlink and this is a boundary, not a hint.
 */
export function withinRoots(candidate, roots = []) {
	if (!Array.isArray(roots) || roots.length === 0) return false;
	const target = normalize(candidate);
	return roots.some((root) => {
		const base = normalize(root).replace(new RegExp(`${sep === "\\" ? "\\\\" : sep}+$`), "");
		return target === base || target.startsWith(base + sep);
	});
}

/**
 * The profiles a host would actually resolve, for its capability row and for doctor (issue #704): every
 * env-declared profile, plus each overlay-declared one whose resolver is an executable file whose REALPATH
 * sits inside `roots`. That is the lookup `secrets.mjs -> makeSecretsResolver` makes per job, so a host
 * never advertises an overlay profile it would answer `secret-profile-unknown` for, and never hides one it
 * would serve.
 *
 * `realExecutablePath` is REQUIRED and injected, which keeps this module fs-free: the worker passes
 * `secrets.mjs -> realExecutable`, the probe its resolver uses, and that module is not imported here
 * because it loads pi through `env-allowlist.mjs`.
 *
 * Env profiles are taken as declared, with no probe, which is what the row always published: doctor is
 * where a missing env resolver is reported, and probing it here would change an existing host's row.
 *
 * `{ ambiguous }` when a name is declared in both sources (`mergeSecretProfiles`). The resolver then
 * refuses EVERY secrets job on this host, whatever profile it names, so the caller advertises no secret
 * profile at all rather than one it would refuse.
 */
export function servableSecretProfiles({ envProfiles = {}, overlayProfiles = {}, roots = [], realExecutablePath }) {
	const merged = mergeSecretProfiles(envProfiles, overlayProfiles);
	if (merged.ambiguous) return { ambiguous: merged.ambiguous };
	const profiles = { ...envProfiles };
	for (const [name, declared] of Object.entries(overlayProfiles)) {
		if (typeof declared !== "string") continue;
		let path;
		try {
			path = realExecutablePath(declared);
		} catch {
			path = null;
		}
		if (path && withinRoots(path, roots)) defineProfile(profiles, name, declared);
	}
	return { profiles };
}

/**
 * Parse `PI_RENEWABLE_PROFILES`: `name:/abs/path,other:/abs/other` (issue #1136), the resolvers of a writer resident's
 * renewable forge token (`INT-RESIDENTS-BLOCK`'s `forge.profile`). Returns `{ [name]: path }`, empty when unset. Throws
 * (config-tagged, so the worker refuses to boot) on anything malformed, `parseSecretProfiles`' doctrine and grammar.
 *
 * ITS OWN NAMESPACE, for the reason `PI_SECRET_BUNDLES` has one: the script answers a different question. A secret
 * profile prints one value for one reference; a renewable resolver prints one JSON object, `{ token, expiresAt }`, a
 * GitHub App installation token of the OPERATOR'S own App and when it runs out (`judgeRenewableAnswer`). A profile
 * reachable as the other would have its answer refused on every call, or worse, a JSON object handed to a job as a value.
 *
 * ENV ONLY, never the settings overlay, which `PI_SETTINGS_FILE` can point anywhere: a renewable resolver mints a forge
 * WRITE token that a long-running container holds, and a door to name that script belongs beside the deployment's other
 * forge credentials, in the file a person reviews, as `PI_SECRET_PROFILES`' own env half is.
 */
export function parseRenewableProfiles(raw) {
	if (raw === undefined || raw === null || String(raw).trim() === "") return {};
	const profiles = {};
	for (const entry of String(raw).split(",")) {
		const text = entry.trim();
		if (text === "") continue;
		const cut = text.indexOf(":");
		if (cut <= 0) throw configError(`PI_RENEWABLE_PROFILES entries must be name:/absolute/path, got ${JSON.stringify(text)}`);
		const name = text.slice(0, cut).trim();
		const path = text.slice(cut + 1).trim();
		if (!PROFILE_NAME.test(name) || name.length > 64) throw configError(`PI_RENEWABLE_PROFILES profile name ${JSON.stringify(name)} may use 1 to 64 letters, digits, dot, dash and underscore only`);
		if (Object.hasOwn(profiles, name)) throw configError(`PI_RENEWABLE_PROFILES declares ${JSON.stringify(name)} twice -- one of the two is not the resolver you think is running`);
		if (path === "" || !isAbsolutePath(path)) throw configError(`PI_RENEWABLE_PROFILES profile ${JSON.stringify(name)} needs an ABSOLUTE path to its resolver -- a service manager's working directory is not your shell's`);
		defineProfile(profiles, name, path);
	}
	return profiles;
}

/**
 * The longest a renewable token may still have to live when the worker takes it (`CONST-TOKEN-SCOPED-PER-JOB`): an
 * installation token's hour plus five minutes for the clocks of two hosts. A longer one is not an installation token
 * of an App, which is the short-lived bound the writer side is admitted on, so it is refused, never shortened.
 */
export const RENEWABLE_MAX_AHEAD_MS = 65 * 60_000;
/**
 * A GitHub App installation token: GitHub's `ghs_` prefix, then the credential drop's grammar (printable ASCII, the
 * whole token 8 to 4096 bytes, `credentialDropTokenAllowed` in credential-refresh.mjs). A personal access token
 * (`ghp_`, `github_pat_`), an OAuth or user token (`gho_`, `ghu_`) and anything else is refused: none of them is the
 * hour-long installation token of the operator's own App.
 */
export const INSTALLATION_TOKEN_RE = /^ghs_[\x21-\x7e]{4,4092}$/;
/** `expiresAt` as GitHub and `@octokit/auth-app` write it: an ISO 8601 UTC time, `Z`, seconds, optional milliseconds. */
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
/** The closed words a renewable answer is refused with (`judgeRenewableAnswer`), for logs and the docs. */
export const RENEWABLE_REFUSALS = Object.freeze(["malformed", "not-installation", "expired", "too-far", "own-token"]);

/**
 * A renewable resolver's answer, judged (PURE): `{ token, expiresAt }` (`expiresAt` in epoch milliseconds) or
 * `{ refused }`, one of `RENEWABLE_REFUSALS`:
 *
 *   malformed         not ONE JSON object holding exactly `token` (a string) and `expiresAt` (an ISO 8601 UTC time)
 *   not-installation  a token that is not a GitHub App installation token (`INSTALLATION_TOKEN_RE`)
 *   expired           `expiresAt` is not more than `minLeftMs` after `now` (0: already past)
 *   too-far           `expiresAt` is more than `RENEWABLE_MAX_AHEAD_MS` after `now`
 *   own-token         `isOwnToken(token)`: a credential pi-dispatch itself holds or minted, never a resident's (the
 *                     caller's question: a value of the worker's own forge variables, a token its own App minted)
 *
 * One trailing newline is allowed, as every CLI prints one. The token is never in what this returns on a refusal.
 */
export function judgeRenewableAnswer(text, { now, minLeftMs = 0, isOwnToken = () => false } = {}) {
	let value;
	try {
		value = JSON.parse(String(text ?? ""));
	} catch {
		return { refused: "malformed" };
	}
	if (value === null || typeof value !== "object" || Array.isArray(value)) return { refused: "malformed" };
	const keys = Object.keys(value);
	if (keys.length !== 2 || !keys.includes("token") || !keys.includes("expiresAt")) return { refused: "malformed" };
	const { token, expiresAt } = value;
	if (typeof token !== "string" || !/^[\x21-\x7e]{8,4096}$/.test(token)) return { refused: "malformed" };
	if (typeof expiresAt !== "string" || !ISO_UTC.test(expiresAt)) return { refused: "malformed" };
	const at = Date.parse(expiresAt);
	if (!Number.isSafeInteger(at)) return { refused: "malformed" };
	if (!INSTALLATION_TOKEN_RE.test(token)) return { refused: "not-installation" };
	if (!Number.isFinite(now)) throw new TypeError("judgeRenewableAnswer: now is an epoch in milliseconds");
	if (at <= now + Math.max(0, minLeftMs)) return { refused: "expired" };
	if (at - now > RENEWABLE_MAX_AHEAD_MS) return { refused: "too-far" };
	let own = false;
	try {
		own = isOwnToken(token) === true;
	} catch {
		// A question that could not be answered is answered "own": a resident never takes a token on a guess.
		own = true;
	}
	if (own) return { refused: "own-token" };
	return { token, expiresAt: at };
}

/**
 * The output formats a bundle resolver may declare (issue #704). DECLARED, never sniffed: `{"A":"1"}` is one
 * malformed dotenv line and `A=1` is malformed JSON, so a sniffer would have to pick, and the pick would change
 * the day a manager prints a JSON-looking value. The operator says which one their script prints.
 */
export const BUNDLE_FORMATS = Object.freeze(["dotenv", "json"]);

/**
 * Parse `PI_SECRET_BUNDLES`: `name:/abs/path:format,other:/abs/other:format` (issue #704). Returns
 * `{ [name]: { path, format } }`, empty when unset. Throws (config-tagged, so the worker refuses to boot) on
 * anything malformed, `parseSecretProfiles`' doctrine and for its reason.
 *
 * ITS OWN NAMESPACE, never a flag on a `PI_SECRET_PROFILES` entry. The two scripts answer different questions
 * (one prints one value for one reference, the other prints a whole environment) and are called with different
 * caps and parsers: a profile reachable as a bundle would have its single value parsed as dotenv and refused
 * as `malformed` on every job, and a bundle reachable as a profile would put its whole environment into ONE
 * variable. Two variables keep each script reachable only as what it was written to be, the reason
 * `PI_WAIT_PROFILES` is separate from both.
 *
 * The NAME splits on the FIRST colon and the FORMAT on the LAST one, so `shop:C:\pi\shop.cmd:json` keeps its
 * drive letter (the hazard `parseSecretProfiles` states). The format is REQUIRED: a missing one is a boot
 * refusal naming the two choices, never a default, because a default would be the sniffing above with a
 * slower fuse (the first operator whose script prints JSON gets every job refused as `malformed`).
 */
export function parseSecretBundleProfiles(raw) {
	if (raw === undefined || raw === null || String(raw).trim() === "") return {};
	const bundles = {};
	for (const entry of String(raw).split(",")) {
		const text = entry.trim();
		if (text === "") continue;
		const cut = text.indexOf(":");
		const last = text.lastIndexOf(":");
		if (cut <= 0 || last === cut) {
			throw configError(`PI_SECRET_BUNDLES entries must be name:/absolute/path:format (format ${BUNDLE_FORMATS.join(" or ")}), got ${JSON.stringify(text)}`);
		}
		const name = text.slice(0, cut).trim();
		const path = text.slice(cut + 1, last).trim();
		const format = text.slice(last + 1).trim();
		if (!PROFILE_NAME.test(name)) {
			throw configError(`PI_SECRET_BUNDLES profile name ${JSON.stringify(name)} may use letters, digits, dot, dash and underscore only`);
		}
		if (!BUNDLE_FORMATS.includes(format)) {
			throw configError(`PI_SECRET_BUNDLES profile ${JSON.stringify(name)} must end in :dotenv or :json, the format its resolver prints -- it is never guessed from the output`);
		}
		if (Object.hasOwn(bundles, name)) {
			throw configError(`PI_SECRET_BUNDLES declares ${JSON.stringify(name)} twice -- one of the two is not the resolver you think is running`);
		}
		if (path === "" || !isAbsolutePath(path)) {
			throw configError(`PI_SECRET_BUNDLES profile ${JSON.stringify(name)} needs an ABSOLUTE path to its resolver -- a service manager's working directory is not your shell's, so a relative path is a different file on every host`);
		}
		Object.defineProperty(bundles, name, { value: Object.freeze({ path, format }), enumerable: true, writable: true, configurable: true });
	}
	return bundles;
}
