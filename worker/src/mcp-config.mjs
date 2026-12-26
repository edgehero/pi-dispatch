/**
 * The overlay's `mcp.json` (REQ-MCP-OPERATOR-SERVERS, INT-OVERLAY-MCP-CONFIG): the MCP servers the operator offers to
 * jobs, in pi's own `mcpServers` shape, read on the host. A job connects only servers named here, and only those its
 * trigger names (`run.mcp`); a repo's `.pi/mcp.json` is never read for a job.
 *
 * The file is mounted into an adversarial-input container, so it carries no credential. A credential is written as a
 * `${NAME}` reference, NAME in capitals, digits and `_`, which the job fills in from the variables its trigger already
 * passes (`run.secrets`, PI_FORWARD_ENV), and it may go wherever servers put one:
 *   - an env value is exactly `${NAME}`, and a header value is `${NAME}` or an auth scheme before it
 *     (`Bearer ${NAME}`; `MCP_HEADER_SCHEMES`): a VALUE there is never written in the overlay at all;
 *   - each value of a url's query is exactly `${NAME}`, for the same reason;
 *   - a url's path and an argument may hold references amid literal text (`/mcp/${KEY}/sse`, `--token=${T}`).
 * A literal path segment or argument is written as is: nothing can tell a key from a file name there, and two rules
 * that tried (credential-like header and env names, credential-like flags) were measured refusing `--max-tokens 4096`
 * while passing `X-Goog-Key`, `GH_PAT` and `--api_key=sk-...`. So the place for a credential is a reference, and the
 * docs say plainly that a literal argument or path is readable by every job. A url carries no fragment and no user
 * name or password. pi's own resolver would run a value starting with `!` and expand bare `$NAME`; the job resolves
 * the references itself, never pi.
 *
 * Accepted is a subset of pi 1.1.0's schema (core/mcp-servers.js `validateMcpServerConfig`; since 1.5.2 pi-mcp's
 * dist/config.js checks the fields MCP clients share and core/mcp-servers.js adds exposure and `auth`, accepting the
 * same entries as before), strict on keys: a key
 * pi-dispatch does not know is refused, so a key a later pi adds is read before a job relies on it. Refused outright:
 * `auth` and `oauth` (a credential flow the container cannot finish, and a token file it must not hold), `cwd` (a job
 * runs its servers in the checkout), and the legacy `sse` type, which pi refuses too. `allowPackageRunner` is
 * pi-dispatch's own: it stays in the overlay's file and is stripped (`piEntry`) before a job hands an entry to pi.
 *
 * Pure apart from the one read (`readOverlayMcp`), which judges each file the way `readOverlayModels` judges the
 * overlay's `models.json`.
 *
 * The one server a job may connect that this file does not define is the forge's own (`forgeMcpServer`,
 * DES-FORGE-MCP), whose name `forge` the overlay may therefore not use.
 */
import { createHash } from "node:crypto";
import { lstatSync as fsLstatSync, readFileSync as fsReadFileSync } from "node:fs";
import { basename, isAbsolute, join, posix } from "node:path";
import { findDuplicateKey } from "./json-duplicates.mjs";
import { mcpTokenEnvName } from "./reserved-env.mjs";

/**
 * What a sign-in to a server is bound to, as one digest (issue #1264, `mcp-auth.mjs`): its name, its url, the host that keeps
 * it and the scopes. The token is sent to the url, so one granted for another address is never this entry's.
 */
export function mcpSignInBinding(server) {
	return createHash("sha256").update(JSON.stringify([server.name, server.url, server.signIn?.host ?? null, server.signIn?.scopes ?? null])).digest("hex");
}

/** The file's name, in the overlay and in a host agent dir. */
export const MCP_CONFIG_FILE_NAME = "mcp.json";
/**
 * The second list, the console's own (issue #1323): the integrations and the servers a person added there. A file of its own, since
 * `import-pi` replaces `mcp.json` whole from the host's pi and would drop them. Every rule for an entry holds in both, and it
 * holds servers alone: codemode's two switches are `mcp.json`'s.
 */
export const MCP_ADDED_FILE_NAME = "mcp.integrations.json";
/** The largest overlay `mcp.json` read, in bytes. A server list is a few hundred bytes; this is a bound, not a budget. */
export const MCP_CONFIG_MAX_BYTES = 64 * 1024;
/**
 * A server name: lowercase words of letters and digits joined by single `-`, up to 32. Narrower than pi's, so no two
 * names share pi's namespace: pi writes `-` as `_` in `mcp__<server>__<tool>`, and a trailing `-` or a `--` would let one
 * server's tool name read as another's (`a-` with `x` and `a` with `_x` are both `mcp__a___x`).
 */
export const MCP_SERVER_NAME_RE = /^(?=[a-z0-9-]{1,32}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The exposures pi 1.1.0 takes, by their current names (pi's alias `codemode-deferred` is refused, not translated). */
export const MCP_EXPOSURES = Object.freeze(["codemode", "deferred", "direct", "hidden"]);
/**
 * The longest server `description`, in characters: the most pi shows of it where it lists the server, in the
 * `mcp_servers` section before it connects (since pi 1.8.0, and shorter there when many servers share the section's
 * 4,096 characters) and, since pi 1.9.0, in the `codemode` section once it has (pi-coding-agent
 * extensions/mcp/index.js, MAX_SERVER_DESCRIPTION_CHARS, pinned by mcp-config.test.mjs). It was 300, which let an
 * operator write a description whose end pi never shows.
 */
export const MCP_DESCRIPTION_MAX_CHARS = 250;
/** Top-level keys. `$schema` (pi 1.8.0) only names the schema an editor checks the file against; it is never passed on. */
export const MCP_TOP_KEYS = Object.freeze(["$schema", "autoEnableCodemode", "codemodeModels", "mcpServers"]);
/** Keys every server may carry. */
const COMMON_KEYS = ["type", "description", "exposure", "toolExposure", "timeout", "enabled"];
/** Keys of a streamable HTTP server. `signIn` is pi-dispatch's own (issue #1264). */
export const MCP_HTTP_KEYS = Object.freeze([...COMMON_KEYS, "url", "headers", "signIn"]);
/**
 * Keys of `signIn` (issue #1264): `host`, the worker that holds the sign-in, renews it and runs the jobs that use the
 * server, and `scopes`, what the sign-in asks for. A client id or secret is never one: this file is mounted into every
 * job, so the sign-in asks the person for them and they stay in that host's private store (`mcp-auth.mjs`).
 */
export const MCP_SIGN_IN_KEYS = Object.freeze(["host", "scopes"]);
export const MCP_SIGN_IN_SCOPES_MAX = 32;
/** A worker's name, as `AUTH_ID_RE` holds a connection's owner host. */
const SIGN_IN_HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** One OAuth scope (RFC 6749 section 3.3, `scope-token`). */
const SCOPE_RE = /^[\x21\x23-\x5b\x5d-\x7e]{1,256}$/;
/** Keys of a stdio server. `allowPackageRunner` is pi-dispatch's own. */
export const MCP_STDIO_KEYS = Object.freeze([...COMMON_KEYS, "command", "args", "env", "allowPackageRunner"]);
/** pi keys refused with a reason, rather than as unknown. */
export const MCP_REFUSED_KEYS = Object.freeze({
	auth: "it sends a pi login's token, which a job does not hold",
	oauth: "pi's own OAuth needs a sign-in in a browser and a token file, and a job has neither; write `\"signIn\": { \"host\": \"<worker name>\" }`, and the host signs in and hands each job a short-lived token (docs/mcp.md)",
	cwd: "a job runs its servers in the checkout",
	protocol: "a job connects with MCP's handshake, and the stateless revision this chooses (2026-07-28, pi 1.8.0) is not taken",
});
/**
 * Commands that fetch the server they run from a package registry at start (`npx -y pkg`, `uvx pkg`). A job reaches a
 * registry only when the operator allowlists it, and runs whatever version it finds there, so such a server is
 * refused unless its entry says `allowPackageRunner: true`.
 */
export const MCP_PACKAGE_RUNNERS = Object.freeze(["npx", "npm", "pnpm", "pnpx", "yarn", "bunx", "bun", "uvx", "uv", "pipx"]);
/**
 * The folders an absolute stdio command may sit under: the job image's system folders and the overlay. Named rather
 * than excluded, since the job's root filesystem is writable and a list of folders the job writes (`/workspace`,
 * `/tmp`, `/var/tmp`, `/dev/shm`...) always has a next one. A bare name is looked up on the image's PATH.
 */
export const MCP_COMMAND_ROOTS = Object.freeze(["/usr", "/bin", "/sbin", "/opt", "/app"]);
/** The auth schemes a header value may name before its reference, compared without case. */
export const MCP_HEADER_SCHEMES = Object.freeze(["Bearer", "Basic", "Token", "Bot", "ApiKey", "Key", "Splunk", "SSWS", "Digest", "Sentry-Bearer"]);
/** Names a plain object would not keep as its own key. */
const RESERVED_NAMES = ["__proto__", "constructor", "prototype"];
/** A header name, as HTTP takes it (RFC 9110 token). */
const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** An env value. */
const ENV_REF_RE = /^\$\{([A-Z_][A-Z0-9_]*)\}$/;
/** A header value: a reference, optionally after an auth scheme and a space. */
const HEADER_REF_RE = new RegExp(`^(?:(?:${MCP_HEADER_SCHEMES.join("|")}) )?\\$\\{([A-Z_][A-Z0-9_]*)\\}$`, "i");
/** Any reference, as it is written. */
const REF_RE = /\$\{([A-Z_][A-Z0-9_]*)\}/g;

function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The name a header (`header: true`) or env value references, or `{ problem }`. Every such value is a reference.
 */
export function refValue(value, { header = false } = {}) {
	if (typeof value !== "string") return { problem: "is not a string" };
	const match = (header ? HEADER_REF_RE : ENV_REF_RE).exec(value);
	if (match) return { name: match[1] };
	const shape = header ? `\`\${NAME}\`, or an auth scheme and a space before it (\`Bearer \${NAME}\`; ${MCP_HEADER_SCHEMES.join(", ")})` : "exactly `${NAME}`";
	return { problem: `must be ${shape}, NAME in capitals, digits and \`_\`: a value is never written in the overlay, which every job can read` };
}

/**
 * Why text that may hold references amid literal text (a url path, an argument) breaks the grammar, or null; `refs`
 * collects the names. Every `${` opens a whole reference, so nothing reads one way here and another in the job.
 */
function mixedProblem(value, refs) {
	if (value.startsWith("!")) return "starts with `!`";
	const rest = value.replace(REF_RE, (_, name) => {
		refs.add(name);
		return "";
	});
	if (rest.includes("${")) return "has a `${` that is not a whole `${NAME}` reference (NAME in capitals, digits and `_`)";
	return null;
}

/** Why a `signIn` value is not one, or null. */
function signInProblem(value) {
	if (!isRecord(value)) return 'must be an object, `{ "host": "<worker name>" }`';
	for (const key of Object.keys(value)) {
		if (/client|secret/i.test(key)) return `takes no ${shown(key)}: every job can read this file, so the sign-in asks for a client id and secret itself`;
		if (!MCP_SIGN_IN_KEYS.includes(key)) return `takes no ${shown(key)} (accepted: ${MCP_SIGN_IN_KEYS.join(", ")})`;
	}
	if (typeof value.host !== "string" || !SIGN_IN_HOST_RE.test(value.host)) return "needs `host`, the name of the worker that holds the sign-in";
	if (value.scopes === undefined) return null;
	if (!Array.isArray(value.scopes) || value.scopes.length === 0 || value.scopes.length > MCP_SIGN_IN_SCOPES_MAX || new Set(value.scopes).size !== value.scopes.length || !value.scopes.every((scope) => typeof scope === "string" && SCOPE_RE.test(scope))) {
		return `\`scopes\` must be a list of 1 to ${MCP_SIGN_IN_SCOPES_MAX} different scope names, each without a space`;
	}
	return null;
}

/** A name from the operator's file, quoted as JSON, so a control character in it is shown and never sent. */
const shown = (name) => JSON.stringify(name);

/**
 * The server, checked and normalised (`{ name, transport, ...pi keys }`), or `{ name, problem }`. `transport` is
 * "http" or "stdio"; `allowPackageRunner` is kept on the normalised entry for pi-dispatch and stripped by `piEntry`.
 */
function checkServer(name, raw) {
	const refuse = (problem) => ({ name, problem });
	if (!MCP_SERVER_NAME_RE.test(name)) return refuse("the name must be lowercase letters and digits, words joined by single `-`, up to 32");
	if (name.includes("dispatch")) return refuse("a name holding `dispatch` is reserved for the dispatch admin");
	// Refused rather than shadowed: an overlay `forge` that won over the worker's would hand a github job's token to a
	// server the operator wrote, and one that lost would be an entry that reads as offered and is never used.
	if (name === FORGE_MCP_SERVER_NAME) return refuse("`forge` is reserved for the worker's own forge server (the job's GitHub or GitLab, as its own token), which a trigger names in run.mcp without an overlay entry");
	if (!isRecord(raw)) return refuse("the entry is not an object");
	for (const key of Object.keys(raw)) {
		if (Object.hasOwn(MCP_REFUSED_KEYS, key)) return refuse(`\`${key}\` is not accepted: ${MCP_REFUSED_KEYS[key]}`);
	}
	const { type } = raw;
	if (type === "sse") return refuse("the legacy SSE transport is not supported; use the server's streamable HTTP URL");
	if (type !== undefined && !["http", "streamable-http", "stdio"].includes(type)) return refuse("`type` must be http, streamable-http or stdio");
	const hasUrl = raw.url !== undefined;
	const hasCommand = raw.command !== undefined;
	if (hasUrl === hasCommand) return refuse("the entry needs exactly one of `url` (streamable HTTP) or `command` (stdio)");
	const transport = hasUrl ? "http" : "stdio";
	if (type !== undefined && (type === "stdio") !== (transport === "stdio")) return refuse(`\`type\` ${type} does not match a server with \`${hasUrl ? "url" : "command"}\``);
	const allowed = transport === "http" ? MCP_HTTP_KEYS : MCP_STDIO_KEYS;
	for (const key of Object.keys(raw)) {
		if (!allowed.includes(key)) return refuse(`${shown(key)} is not a key a ${transport === "http" ? "streamable HTTP" : "stdio"} server takes here`);
	}

	if (typeof raw.description !== "string" || raw.description.trim() === "") return refuse("`description` is required: one sentence on what the server offers, which pi puts in the job's prompt");
	if (raw.description.length > MCP_DESCRIPTION_MAX_CHARS || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(raw.description)) return refuse(`\`description\` must be one line of at most ${MCP_DESCRIPTION_MAX_CHARS} characters, with no control or format characters`);
	if (raw.exposure !== undefined && !MCP_EXPOSURES.includes(raw.exposure)) return refuse(`\`exposure\` must be one of ${MCP_EXPOSURES.join(", ")}`);
	if (raw.toolExposure !== undefined) {
		if (!isRecord(raw.toolExposure)) return refuse("`toolExposure` must map tool names or `*` patterns to exposures");
		for (const [tool, exposure] of Object.entries(raw.toolExposure)) {
			if (!MCP_EXPOSURES.includes(exposure)) return refuse(`\`toolExposure\` ${shown(tool)} must be one of ${MCP_EXPOSURES.join(", ")}`);
		}
	}
	if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") return refuse("`enabled` must be true or false");
	if (raw.timeout !== undefined && !(Number.isInteger(raw.timeout) && raw.timeout > 0 && raw.timeout <= 600)) return refuse("`timeout` must be a whole number of seconds from 1 to 600");

	const entry = { name, transport };
	for (const key of ["description", "exposure", "toolExposure", "timeout", "enabled"]) if (raw[key] !== undefined) entry[key] = raw[key];
	const refs = new Set();

	if (transport === "http") {
		if (typeof raw.url !== "string") return refuse("`url` must be a string");
		if (raw.url.includes("#")) return refuse("`url` must not carry a fragment");
		const urlProblem = mixedProblem(raw.url, refs);
		if (urlProblem) return refuse(`\`url\` ${urlProblem}`);
		// Read as a URL parser reads it, never by cutting the text: the parser also takes `https:/h`, a backslash and a
		// tab as the start of the host. Parsed whole, with two different words standing in for each reference, the url
		// must be written exactly as the parser writes it back (one spelling, no guessing at the others), and its host
		// must come out the same both times, so no reference is ever part of it.
		const stand = (word) => raw.url.replace(REF_RE, word);
		if (!URL.canParse(stand("refa"))) return refuse("`url` is not a URL");
		const url = new URL(stand("refa"));
		if (url.host !== new URL(stand("refb")).host) return refuse("`url` holds a reference in its host; the host is written as is, since the egress check reads it before the job starts");
		if (url.href !== stand("refa") && url.href !== `${stand("refa")}/`) return refuse(`\`url\` must be written in its plain form, as a URL parser writes it back (${JSON.stringify(url.href.replaceAll("refa", "${...}"))})`);
		if (url.protocol !== "https:" && url.protocol !== "http:") return refuse("`url` must be http or https");
		if (url.username !== "" || url.password !== "") return refuse("`url` must not carry a user name or password; send a credential in a header, as a `${NAME}` reference");
		const query = raw.url.includes("?") ? raw.url.slice(raw.url.indexOf("?") + 1) : undefined;
		if (query !== undefined) {
			for (const pair of query.split("&")) {
				const eq = pair.indexOf("=");
				const value = eq === -1 ? "" : pair.slice(eq + 1);
				if (!ENV_REF_RE.test(value)) return refuse(`\`url\` query value ${shown(eq === -1 ? pair : pair.slice(0, eq))} must be exactly \`\${NAME}\`: a query is where hosted servers put a key, so no value there is written in the overlay`);
			}
		}
		entry.url = raw.url;
		if (raw.headers !== undefined) {
			if (!isRecord(raw.headers)) return refuse("`headers` must map header names to strings");
			for (const [header, value] of Object.entries(raw.headers)) {
				if (!HEADER_NAME_RE.test(header) || RESERVED_NAMES.includes(header)) return refuse(`header name ${shown(header)} is not a valid HTTP header name`);
				const ref = refValue(value, { header: true });
				if (ref.problem) return refuse(`header ${shown(header)} ${ref.problem}`);
				refs.add(ref.name);
			}
			entry.headers = { ...raw.headers };
		}
		if (raw.signIn !== undefined) {
			const problem = signInProblem(raw.signIn);
			if (problem) return refuse(`\`signIn\` ${problem}`);
			// The token goes to this url and is granted for it, so it is one fixed https address: a reference in it would make
			// the address the job calls another than the one the person signed in to.
			if (url.protocol !== "https:") return refuse("a server with `signIn` needs an https `url`: its access token is sent there");
			if (refs.size > 0) return refuse("a server with `signIn` takes no `${NAME}` reference: the host signs in to exactly the `url` written, and the access token is its credential");
			if (Object.keys(raw.headers ?? {}).some((header) => header.toLowerCase() === "authorization")) return refuse("a server with `signIn` takes no `Authorization` header: the worker writes it");
			entry.signIn = { host: raw.signIn.host, ...(raw.signIn.scopes !== undefined ? { scopes: [...raw.signIn.scopes] } : {}) };
		}
	} else {
		if (typeof raw.command !== "string" || raw.command === "") return refuse("`command` must be a non-empty string");
		if (raw.command.startsWith("!")) return refuse("`command` starts with `!`");
		if (raw.command.includes("$")) return refuse("`command` holds a `$`; it is used as written, and a reference goes in an argument or `env`");
		if (raw.command.startsWith("~")) return refuse("`command` must not start with `~`, which pi reads as the job's home folder");
		if (!isAbsolute(raw.command) && raw.command.includes("/")) return refuse("`command` must be an absolute path or a bare name found on the job image's PATH");
		if (isAbsolute(raw.command)) {
			const normalised = posix.normalize(raw.command);
			if (!MCP_COMMAND_ROOTS.some((r) => normalised.startsWith(`${r}/`))) return refuse(`\`command\` must sit under ${MCP_COMMAND_ROOTS.join(", ")} (the job image's own folders and the overlay at /opt/pi-global); the job writes the others`);
		}
		if (raw.allowPackageRunner !== undefined && typeof raw.allowPackageRunner !== "boolean") return refuse("`allowPackageRunner` must be true or false");
		const runner = MCP_PACKAGE_RUNNERS.includes(basename(raw.command));
		if (runner && raw.allowPackageRunner !== true) return refuse(`\`command\` ${basename(raw.command)} fetches the server from a package registry at start; install it in the job image, or set \`allowPackageRunner: true\` and allowlist the registry`);
		entry.command = raw.command;
		if (raw.args !== undefined) {
			if (!Array.isArray(raw.args) || !raw.args.every((arg) => typeof arg === "string")) return refuse("`args` must be a list of strings");
			for (const arg of raw.args) {
				const problem = mixedProblem(arg, refs);
				if (problem) return refuse(`an argument ${problem}`);
				if (arg.startsWith("~")) return refuse("an argument starts with `~`, which pi reads as the job's home folder, a folder the job writes");
			}
			entry.args = [...raw.args];
		}
		if (raw.env !== undefined) {
			if (!isRecord(raw.env)) return refuse("`env` must map variable names to strings");
			for (const [key, value] of Object.entries(raw.env)) {
				if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || RESERVED_NAMES.includes(key)) return refuse(`env name ${shown(key)} is not a variable name`);
				const ref = refValue(value);
				if (ref.problem) return refuse(`env ${key} ${ref.problem}`);
				refs.add(ref.name);
			}
			entry.env = { ...raw.env };
		}
		entry.packageRunner = runner;
	}
	entry.refs = [...refs].sort();
	return entry;
}

/**
 * Parse an overlay `mcp.json`. Throws an Error (marked `mcpConfig`) for a file that cannot be read as a whole: not
 * JSON, a duplicate key, not an object, an unknown top-level key. Returns `{ autoEnableCodemode, servers, refused }`:
 * `servers` the accepted entries by name, `refused` `[{ name, problem }]` for each entry that is not accepted. A
 * refused entry is never offered to a job; doctor names it, and import-pi leaves it behind.
 */
export function parseOverlayMcp(text, path = MCP_CONFIG_FILE_NAME) {
	const fail = (why) => {
		const error = new Error(`${path}: ${why}`);
		error.mcpConfig = true;
		return error;
	};
	let value;
	try {
		value = JSON.parse(text);
	} catch {
		// Never the parser's message: V8 quotes the text around the error, which can be a header's value.
		throw fail("not valid JSON");
	}
	const duplicate = findDuplicateKey(text);
	if (duplicate) throw fail(`the key ${JSON.stringify(duplicate.at)} appears twice; JSON keeps only the last, so the file would not say what it reads as`);
	if (!isRecord(value)) throw fail("expected an object with an `mcpServers` object");
	for (const key of Object.keys(value)) {
		if (!MCP_TOP_KEYS.includes(key)) throw fail(`${shown(key)} is not a top-level key here (accepted: ${MCP_TOP_KEYS.join(", ")})`);
	}
	if (value.$schema !== undefined && typeof value.$schema !== "string") throw fail("`$schema` must be a string, the schema an editor checks the file against");
	if (value.autoEnableCodemode !== undefined && typeof value.autoEnableCodemode !== "boolean") throw fail("`autoEnableCodemode` must be true or false");
	// pi-dispatch's own (pi's loader ignores a top-level key it does not know): whether a job's codemode scripts may call
	// `models.classify()` and `models.generateImages()`. On by default, as in the pi CLI; every such call is metered,
	// held to the job's model list, and refused under a cost cap when it cannot be bounded (DES-MCP-CODEMODE-MODELS).
	if (value.codemodeModels !== undefined && typeof value.codemodeModels !== "boolean") throw fail("`codemodeModels` must be true or false");
	if (value.mcpServers !== undefined && !isRecord(value.mcpServers)) throw fail("`mcpServers` must be an object of servers by name");
	const servers = {};
	const refused = [];
	for (const [name, raw] of Object.entries(value.mcpServers ?? {})) {
		const entry = checkServer(name, raw);
		if (entry.problem) refused.push(entry);
		else servers[name] = entry;
	}
	return { autoEnableCodemode: value.autoEnableCodemode ?? true, codemodeModels: value.codemodeModels ?? true, servers, refused };
}

/**
 * The forge's own MCP server (DES-FORGE-MCP): the one server a job may connect that the overlay does not define. A
 * github or gitlab trigger names it in `run.mcp` as `forge`, and the worker writes its entry here, so the server, its
 * pin (baked in the job image) and the token it is handed are this repository's, never a trigger's or the overlay's.
 * The token is the one the job already holds for its CLI (GH_TOKEN, GITLAB_TOKEN; env-allowlist.mjs
 * `buildContainerEnv`): no new credential, and no power the job's `gh` or `glab` does not already have.
 */
export const FORGE_MCP_SERVER_NAME = "forge";
/**
 * The job kinds that may name it. Forgejo and Azure DevOps have no forge MCP server this repository has verified, and a
 * cron job holds no forge token of its own (a `run.github` token is not a forge job's).
 */
export const FORGE_MCP_KINDS = Object.freeze(["github", "gitlab"]);
/**
 * The commands a `forge` entry runs: never a server itself, but the image's wrapper around it
 * (image/forge-mcp/forge-mcp-github.sh, forge-mcp-gitlab.sh), which withholds the server's merge and approval tools
 * (CONST-MERGE-NEVER-AUTOMATIC) from every list and refuses every call to them. The withheld names live in the image,
 * beside the pin they were read against, and never here. github-mcp-server is baked from its release tarball at an
 * exact version and per-architecture sha256, @zereight/mcp-gitlab from a committed lockfile (image/Dockerfile).
 */
export const GITHUB_MCP_COMMAND = "/usr/local/bin/forge-mcp-github";
export const GITLAB_MCP_COMMAND = "/usr/local/bin/forge-mcp-gitlab";
/** The host github-mcp-server calls for every tool (REST and GraphQL), which the egress allowlist must hold. */
export const GITHUB_MCP_API_HOST = "api.github.com";

/**
 * The REST root of a GitLab instance URL as the worker is configured with it (`GITLAB_URL`): its path kept, trailing
 * `/` dropped, and `/api/v4` added once (a URL already ending in it is not given a second).
 */
export function gitlabApiV4(gitlabUrl) {
	return `${String(gitlabUrl).trim().replace(/\/+$/, "").replace(/\/api\/v4$/i, "").replace(/\/+$/, "")}/api/v4`;
}

/**
 * Why `GITLAB_URL` cannot be written into the forge entry's GITLAB_API_URL, or null. mcp-gitlab splits that value on
 * `,` into several instances, a query or a fragment would end up inside every path it builds, and a user name or
 * password would be a credential written in the job's `/job/mcp.json`; the worker's own clients tolerate some of these,
 * so the forge entry asks for itself rather than trusting that they were refused at load.
 */
export function gitlabUrlProblem(gitlabUrl) {
	// Surrounding whitespace is not refused: the URL parser drops it, as it does for the worker's own clients, and
	// gitlabApiV4 trims it, so a quoted .env value that works for them works here.
	if (typeof gitlabUrl !== "string" || gitlabUrl.trim() === "") return "it is not set";
	if (gitlabUrl.includes(",")) return "it holds a comma, which the server reads as a list of instances";
	if (!URL.canParse(gitlabUrl)) return "it is not a URL";
	const url = new URL(gitlabUrl);
	if (url.protocol !== "https:" && url.protocol !== "http:") return "it is not http or https";
	if (url.username !== "" || url.password !== "") return "it carries a user name or password";
	if (gitlabUrl.includes("?") || gitlabUrl.includes("#")) return "it carries a query or a fragment";
	return null;
}

/**
 * The forge server's entry for a job of `kind`, in the normalised shape `checkServer` returns, or null for a kind that
 * has none. `gitlabUrl` is the worker's configured GitLab URL (config.gitlab.apiUrl), written into the entry as a
 * literal: it is the deployment's, not a secret, and the server would otherwise default to gitlab.com.
 *
 * github-mcp-server 2.0.2 reads its settings through viper with the `GITHUB_` prefix (cmd/github-mcp-server/main.go):
 * GITHUB_PERSONAL_ACCESS_TOKEN is the token; GITHUB_TOOLSETS `default` is context, repos, issues, pull_requests and
 * users, so `actions` (workflow runs and triggers) stays off; GITHUB_LOCKDOWN_MODE `1` (strconv.ParseBool) withholds
 * content on a public repository from authors without push access, a best-effort filter and not an authorization
 * boundary. With an EMPTY token the release binary falls back to its baked-in OAuth client and a browser login with a
 * local callback listener; the runner refuses a reference the container holds empty (`mcp-secret-missing`) before
 * the server starts, so that path is never reached.
 *
 * @zereight/mcp-gitlab 2.1.67 (build/config.js, build/index.js): GITLAB_PERSONAL_ACCESS_TOKEN is sent as a Bearer
 * token; GITLAB_API_URL is the REST root; GITLAB_DISABLE_VERSION_CHECK must be exactly `true`, or it asks
 * registry.npmjs.org for a newer release at every start. It starts an HTTP listener only on SSE or STREAMABLE_HTTP
 * `true` and an OAuth flow only on GITLAB_USE_OAUTH `true`; a stdio server starts with only its own `env` and the
 * runner's base names (`inheritEnv: false`, image/runner/src/mcp.mjs), so none of them can reach it.
 */
export function forgeMcpServer(kind, { gitlabUrl = "https://gitlab.com" } = {}) {
	if (kind === "github") {
		return {
			name: FORGE_MCP_SERVER_NAME,
			transport: "stdio",
			description: "This job's GitHub repository host, through GitHub's own MCP server, as the job's own token: issues, pull requests, repositories and code.",
			command: GITHUB_MCP_COMMAND,
			env: { GITHUB_PERSONAL_ACCESS_TOKEN: "${GH_TOKEN}", GITHUB_LOCKDOWN_MODE: "1", GITHUB_TOOLSETS: "default" },
			packageRunner: false,
			refs: ["GH_TOKEN"],
		};
	}
	if (kind === "gitlab") {
		return {
			name: FORGE_MCP_SERVER_NAME,
			transport: "stdio",
			description: "This job's GitLab instance, through a GitLab MCP server, as the job's own token: issues, merge requests, repositories and code.",
			command: GITLAB_MCP_COMMAND,
			env: { GITLAB_PERSONAL_ACCESS_TOKEN: "${GITLAB_TOKEN}", GITLAB_API_URL: gitlabApiV4(gitlabUrl), GITLAB_DISABLE_VERSION_CHECK: "true" },
			packageRunner: false,
			refs: ["GITLAB_TOKEN"],
		};
	}
	return null;
}

/** The URL whose host and port the forge server calls, for the egress check: api.github.com, or the GitLab instance. */
export function forgeMcpEgressUrl(kind, { gitlabUrl = "https://gitlab.com" } = {}) {
	return kind === "github" ? `https://${GITHUB_MCP_API_HOST}/` : gitlabApiV4(gitlabUrl);
}

/** The entry as pi takes it: pi's keys only, with `type` written out. */
export function piEntry(server) {
	const { name, transport, refs, packageRunner, signIn, ...rest } = server;
	return { type: transport === "http" ? "http" : "stdio", ...rest };
}

/** The per-job document's name in the job's folder, read in the container as `/job/mcp.json`. */
export const JOB_MCP_FILE = "mcp.json";
/** The per-job document's version: the runner refuses one it does not know. */
export const JOB_MCP_VERSION = 1;

/**
 * The per-job document the worker writes to `/job/mcp.json` (INT-CONTAINER-JOB-INPUTS) for the servers a job's
 * trigger names, in that order: each in pi's shape with every reference still a reference, `toolExposure` gaining
 * `"dispatch_*": "hidden"` (an MCP tool by that name is never offered, the admin's tools being the one recursion
 * vector), and the names each server references, so the runner resolves those and no other. Never a value: the
 * worker holds the trigger's resolved secrets, and none of them reaches this file. A server with `signIn` (issue #1264)
 * gains the `Authorization` header here, a reference to the variable its access token travels in, which no overlay
 * entry may name; `signIn` itself is the host's and stays out. `codemodeModels` is the overlay's
 * (on unless it says false): codemode's `models.*` reach the runner's meter and guards like any model call
 * (image/runner/test/codemode-models.integration.test.mjs).
 */
export function jobMcpDocument(parsed, names) {
	const servers = {};
	const refs = {};
	for (const name of names) {
		const server = parsed.servers[name];
		const entry = piEntry(server);
		// pi takes an exact tool name before any pattern, and the patterns in order (core/mcp-servers.js
		// `getMcpToolExposure`), so the hide goes FIRST and a key of the operator's that names only such tools (an exact
		// `dispatch_` name, which would beat the pattern, or a narrower pattern) goes. Any other key stays as written: a
		// `dispatch*` pattern still governs `dispatcher_run`, and the hide, being first, still governs `dispatch_run`.
		const kept = Object.entries(entry.toolExposure ?? {}).filter(([key]) => !key.startsWith("dispatch_"));
		entry.toolExposure = Object.fromEntries([["dispatch_*", "hidden"], ...kept]);
		servers[name] = entry;
		refs[name] = [...server.refs];
		if (server.signIn !== undefined) {
			const token = mcpTokenEnvName(name);
			entry.headers = { ...entry.headers, Authorization: `Bearer \${${token}}` };
			refs[name].push(token);
		}
	}
	return { version: JOB_MCP_VERSION, autoEnableCodemode: parsed.autoEnableCodemode, codemodeModels: parsed.codemodeModels !== false, servers, refs };
}

/** The text of an overlay `mcp.json` holding exactly `parsed`'s accepted servers, as import-pi writes it. */
export function overlayMcpText(parsed) {
	const mcpServers = {};
	for (const [name, server] of Object.entries(parsed.servers)) {
		const { type, ...entry } = piEntry(server);
		if (server.packageRunner) entry.allowPackageRunner = true;
		if (server.signIn !== undefined) entry.signIn = server.signIn;
		mcpServers[name] = server.transport === "http" ? { type, ...entry } : entry;
	}
	const out = { mcpServers };
	if (parsed.autoEnableCodemode === false) out.autoEnableCodemode = false;
	if (parsed.codemodeModels === false) out.codemodeModels = false;
	return `${JSON.stringify(out, null, 2)}\n`;
}

/** Where a server is: its URL's host and port, or its command's base name. Never a header, an env value or an argument. */
export function mcpServerWhere(server) {
	if (server.transport === "http") return URL.canParse(server.url) ? new URL(server.url).host : "an unreadable url";
	return basename(server.command);
}

export const ABSENT_CODES = new Set(["ENOENT", "ELOOP", "ENOTDIR", "ENAMETOOLONG"]);

/** One list file of the overlay, parsed, or null when there is none. */
function readListFile(globalPiDir, file, { readFileSync, lstatSync }) {
	const path = join(globalPiDir, file);
	const fail = (why) => {
		const error = new Error(`${path}: ${why}`);
		error.mcpConfig = true;
		return error;
	};
	let text;
	try {
		const entry = lstatSync(path);
		if (entry.isSymbolicLink()) throw fail("is a link; replace it with the file itself (the job's read-only mount cannot follow links reliably)");
		if (!entry.isFile()) throw fail("is not a regular file; replace it with the file itself");
		if (entry.size > MCP_CONFIG_MAX_BYTES) throw fail(`is larger than ${MCP_CONFIG_MAX_BYTES} bytes`);
		text = String(readFileSync(path, "utf8"));
	} catch (error) {
		if (ABSENT_CODES.has(error?.code)) return null;
		throw error;
	}
	return file === MCP_ADDED_FILE_NAME ? parseAddedMcp(text, path) : parseOverlayMcp(text, path);
}

/** The console's list, parsed as `parseOverlayMcp` parses the other: servers and nothing else. */
export function parseAddedMcp(text, path = MCP_ADDED_FILE_NAME) {
	const parsed = parseOverlayMcp(text, path);
	const other = Object.keys(JSON.parse(text)).find((key) => key !== "mcpServers");
	if (other === undefined) return parsed;
	const error = new Error(`${path}: ${shown(other)} belongs in ${MCP_CONFIG_FILE_NAME}; this file holds \`mcpServers\` alone`);
	error.mcpConfig = true;
	throw error;
}

/**
 * The two lists as the one every reader asks for (issue #1323). A name in both is refused in both: neither file may quietly
 * decide where the other's token is sent. `added` names the servers that stand in the console's list.
 */
export function mergeOverlayMcp(own, added) {
	if (added === null) return own;
	const first = own ?? { autoEnableCodemode: true, codemodeModels: true, servers: {}, refused: [] };
	const names = (list) => new Set([...Object.keys(list.servers), ...list.refused.map((r) => r.name)]);
	const other = names(added);
	const twice = [...names(first)].filter((name) => other.has(name));
	const keep = (servers) => Object.entries(servers).filter(([name]) => !twice.includes(name));
	const left = (refused) => refused.filter((r) => !twice.includes(r.name));
	return {
		...first,
		servers: Object.fromEntries([...keep(first.servers), ...keep(added.servers)]),
		refused: [...left(first.refused), ...left(added.refused).map((r) => ({ ...r, added: true })), ...twice.map((name) => ({ name, added: true, problem: `it stands in both ${MCP_CONFIG_FILE_NAME} and ${MCP_ADDED_FILE_NAME}; take it out of one` }))],
		added: Object.keys(added.servers).filter((name) => !twice.includes(name)),
	};
}

/**
 * The overlay's MCP servers (`<globalPiDir>/mcp.json`, then the console's `mcp.integrations.json`), as one list: `null` when there
 * is neither file, the `parseOverlayMcp` result otherwise. Judged as the overlay readers beside it judge `models.json`
 * (`readOverlayModels`): a link of any kind, a named pipe, socket or device, and a file over `MCP_CONFIG_MAX_BYTES` are refused
 * (marked `mcpConfig`); any other fs error is rethrown with its code. Either file broken breaks the read: a job must not start
 * on half a list whose other half may name the same server.
 */
export function readOverlayMcp(globalPiDir, { readFileSync = fsReadFileSync, lstatSync = fsLstatSync } = {}) {
	if (typeof globalPiDir !== "string" || globalPiDir === "") return null;
	const read = (file) => readListFile(globalPiDir, file, { readFileSync, lstatSync });
	return mergeOverlayMcp(read(MCP_CONFIG_FILE_NAME), read(MCP_ADDED_FILE_NAME));
}

/** The console's list with `set` (raw entries by name) put in and `remove` taken out, as it is written: names in order. */
export function addedMcpText(text, { set = {}, remove = [] }) {
	const servers = { ...(text === null ? {} : JSON.parse(text).mcpServers), ...set };
	for (const name of remove) delete servers[name];
	return `${JSON.stringify({ mcpServers: Object.fromEntries(Object.entries(servers).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) }, null, 2)}\n`;
}
