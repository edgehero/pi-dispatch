/**
 * Integrations (issue #1323): outside tools a person adds in one Confirm, each a reviewed entry of this release,
 * `integrations/<name>/integration.json`. An entry carries everything adding one by hand asked a person to work out: the server's
 * address, the header its token goes in, which tools read and which write, the token to make and its scopes. The same rules build
 * the entries of a server a person describes in a form of their own (`ownServerEntries`).
 *
 * READING AND WRITING ARE TWO NAMES. `sentry` offers the reading tools with a reading token, `sentry-write` those and the writing
 * ones with another. A trigger names one of them in `run.mcp`, so what an automation may change outside is one word a person
 * reads, and THE TOKEN'S SCOPE IS THE BOUNDARY: hiding a tool keeps the agent from reaching for it, and binds nobody.
 *
 * WHAT A NAME OFFERS IS A LIST, never a rule of what to leave out. Every other tool of the server is hidden, its resources with
 * them, so a tool the vendor adds later reaches no job until a release lists it. The one entry without a list (`tools: "all"`)
 * is for an address at which the vendor itself answers reading tools alone, and says so (`why`).
 *
 * No entry holds a tool that merges, approves, deploys or deletes (`CONST-MERGE-NEVER-AUTOMATIC`), whatever it is called for.
 *
 * WHERE EACH FACT COMES FROM. The tool names, addresses, headers and scopes were read at the vendors' own sources on 2026-12-25
 * (`docs` in each entry); none was tried with an account. A name the vendor changes stops being offered, and nothing else is.
 */
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MCP_DESCRIPTION_MAX_CHARS, MCP_SERVER_NAME_RE, parseAddedMcp } from "./mcp-config.mjs";
import { isReservedEnvName } from "./triggers.mjs";

export const BUILTIN_INTEGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "integrations");
export const INTEGRATION_FORMAT_VERSION = 1;
export const WRITE_SUFFIX = "-write";
export const INTEGRATION_LIMITS = Object.freeze({ tools: 64, text: 300, bytes: 16 * 1024 });
/** Where an entry's token goes in a header, filled with each name's own variable. */
export const TOKEN_MARK = "${TOKEN}";
/** What no tool offered to a job through an entry of this release may be named for. */
const NEVER_RE = /^(?:(?:auto|un|re)?(?:merge|approve|deploy|publish)|delete|remove|destroy|purge)/;
/** By its words, whatever their case: `merge_pr`, `mergePr`, `MERGE_PR` and `closeAndMERGE` are one. */
export const neverOffered = (tool) => tool.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).some((word) => NEVER_RE.test(word));
const TOOL_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/;
const ENV_RE = /^[A-Z][A-Z0-9_]{0,127}$/;

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const line = (v, max = INTEGRATION_LIMITS.text) => typeof v === "string" && v.trim() !== "" && v.length <= max && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v);
const only = (v, allowed) => plain(v) && Object.keys(v).every((key) => allowed.includes(key));
const https = (v) => { try { return new URL(v).protocol === "https:"; } catch { return false; } };

/** The names an integration stands under: one for reading, and one for writing beside it. */
export const writeNameOf = (name) => `${name}${WRITE_SUFFIX}`;
/** A server name that leaves room for its writing twin and is no writing name itself. */
export const integrationNameOk = (name) => typeof name === "string" && MCP_SERVER_NAME_RE.test(name) && MCP_SERVER_NAME_RE.test(writeNameOf(name)) && !name.endsWith(WRITE_SUFFIX) && name !== "forge" && !name.includes("dispatch");

function toolsProblem(tools, what) {
	if (!Array.isArray(tools) || tools.length === 0 || tools.length > INTEGRATION_LIMITS.tools || new Set(tools).size !== tools.length) return `${what} must be 1 to ${INTEGRATION_LIMITS.tools} different tool names`;
	const wrong = tools.find((tool) => typeof tool !== "string" || !TOOL_RE.test(tool));
	return wrong === undefined ? null : `${what} holds ${JSON.stringify(wrong)}, which is no tool name: name each tool, without a pattern`;
}
const tokenProblem = (token, what) => (only(token, ["name", "make", "scopes"]) && ENV_RE.test(token.name) && !isReservedEnvName(token.name) && line(token.make) && line(token.scopes) ? null : `${what}.token must hold a variable's name, what to make and its scopes`);

/** Why a parsed `integration.json` is not one, or null. */
export function integrationProblem(doc) {
	if (!only(doc, ["version", "name", "label", "summary", "docs", "server", "read", "write"])) return "holds a key an integration does not have";
	if (doc.version !== INTEGRATION_FORMAT_VERSION) return `version must be ${INTEGRATION_FORMAT_VERSION}`;
	if (!integrationNameOk(doc.name)) return "name must be an MCP server name that leaves room for its -write twin";
	if (!line(doc.label, 40) || !line(doc.summary, 160)) return "label and summary must each be one short line";
	if (typeof doc.docs !== "string" || !https(doc.docs)) return "docs must be one https link";
	const { server, read, write } = doc;
	if (!only(server, ["url", "address", "headers"]) || (server.url === undefined) === (server.address === undefined)) return "server must hold exactly one of url and address";
	if (server.url !== undefined ? !https(server.url) : !line(server.address)) return "server.url must be https, and server.address says which address to give";
	if (!plain(server.headers) || Object.values(server.headers).filter((value) => typeof value === "string" && value.endsWith(TOKEN_MARK)).length !== 1 || Object.keys(server.headers).length !== 1) return `server.headers must be one header, its token written ${TOKEN_MARK}`;
	if (!only(read, ["tools", "why", "token"])) return "read holds a key it does not have";
	if (read.tools === "all" ? !line(read.why) || server.url === undefined || write !== undefined : read.why !== undefined) return "read.tools is \"all\" only at the vendor's own reading address, with why, and with no write";
	const problem = (read.tools === "all" ? null : toolsProblem(read.tools, "read.tools")) ?? tokenProblem(read.token, "read");
	if (problem) return problem;
	if (write !== undefined) {
		if (!only(write, ["does", "tools", "token"]) || !line(write.does, 160)) return "write must hold does, tools and token";
		const wrong = toolsProblem(write.tools, "write.tools") ?? tokenProblem(write.token, "write");
		if (wrong) return wrong;
		if (write.tools.some((tool) => read.tools.includes(tool))) return "a tool stands in both read.tools and write.tools";
		if (write.token.name === read.token.name) return "reading and writing need two tokens";
	}
	const never = [...(read.tools === "all" ? [] : read.tools), ...(write?.tools ?? [])].find(neverOffered);
	if (never !== undefined) return `${never} is a tool no integration offers: one that merges, approves, deploys, publishes or deletes stays a person's`;
	const built = integrationEntries(doc, { url: server.url ?? "https://example.com/mcp" });
	return built.problem ?? null;
}

/** The release's catalogue, in name order: `{ name, doc }`, or `{ name, refused }` for one this release got wrong. */
export function builtinIntegrations({ dir = BUILTIN_INTEGRATIONS_DIR, fs = nodeFs } = {}) {
	let names = [];
	try { names = fs.readdirSync(dir).filter((name) => MCP_SERVER_NAME_RE.test(name)).sort(); } catch { return []; }
	return names.map((name) => {
		try {
			const doc = JSON.parse(fs.readFileSync(join(dir, name, "integration.json"), "utf8"));
			const refused = integrationProblem(doc) ?? (doc.name === name ? null : "its folder and its name differ");
			return refused === null ? { name, doc } : { name, refused };
		} catch {
			return { name, refused: "integration.json does not read" };
		}
	});
}

/** One server entry as the overlay holds it, offering exactly `tools` (`"all"`: what the server lists). */
function entryOf({ url, command, args, env, headers, signIn, description, tools }) {
	return {
		...(command === undefined ? { type: "http", url } : { type: "stdio", command, ...(args.length === 0 ? {} : { args }) }),
		...(env === undefined ? {} : { env }),
		...(headers === undefined ? {} : { headers }),
		...(signIn === undefined ? {} : { signIn }),
		description: description.length > MCP_DESCRIPTION_MAX_CHARS ? `${description.slice(0, MCP_DESCRIPTION_MAX_CHARS - 3)}...` : description,
		// The server's own exposure covers what no list names, its resources with them.
		...(tools === "all" ? {} : { exposure: "hidden", toolExposure: Object.fromEntries(tools.map((tool) => [tool, "codemode"])) }),
	};
}

/** `entries` as the overlay's rules read them: `{ entries, hosts }`, or `{ problem, name }` for the first one they refuse. */
export function judgedEntries(entries) {
	let parsed;
	try { parsed = parseAddedMcp(JSON.stringify({ mcpServers: entries })); } catch (error) { return { problem: error.message, name: null }; }
	if (parsed.refused.length > 0) return { problem: parsed.refused[0].problem, name: parsed.refused[0].name };
	const reserved = Object.values(parsed.servers).flatMap((server) => server.refs).find((ref) => isReservedEnvName(ref));
	if (reserved !== undefined) return { problem: `${reserved} is a name this deployment keeps for the job itself`, name: null };
	const hosts = [...new Set(Object.values(parsed.servers).filter((server) => server.transport === "http").map((server) => new URL(server.url).hostname))];
	return { entries, hosts, refs: Object.fromEntries(Object.entries(parsed.servers).map(([name, server]) => [name, server.refs])) };
}

/**
 * The overlay entries one integration of the catalogue adds, `{ entries, hosts, refs }` or `{ problem }`. `url` is the address a
 * person gives where the vendor's server is one they run themselves (`server.address`). With `write` false it is the reading name alone.
 */
export function integrationEntries(doc, { url, write = true } = {}) {
	const at = doc.server.url ?? url;
	if (typeof at !== "string") return { problem: "it needs the address of your own server", name: doc.name };
	const headersFor = (token) => Object.fromEntries(Object.entries(doc.server.headers).map(([name, value]) => [name, value.replace(TOKEN_MARK, `\${${token.name}}`)]));
	const entries = { [doc.name]: entryOf({ url: at, headers: headersFor(doc.read.token), description: `${doc.label}, reading only: ${doc.summary}`, tools: doc.read.tools }) };
	if (doc.write && write) entries[writeNameOf(doc.name)] = entryOf({ url: at, headers: headersFor(doc.write.token), description: `${doc.label}, reading and writing (it ${doc.write.does}): ${doc.summary}`, tools: [...doc.read.tools, ...doc.write.tools] });
	return judgedEntries(entries);
}

/**
 * The entries of a server a person describes: its name, its address, what it is for, the tools that read and those that write, and
 * a header with a token for each of the two, or a sign-in one machine keeps. A `command` with its `args` in place of an address is a
 * server the job image carries, and its token is a variable by name (`${NAME}`), which it gets in its environment. `readTools` may be `"all"`, the person's own choice for
 * a server they know. Their tools are theirs to name: the words a release may not offer are said by the console, never refused here.
 */
export function ownServerEntries({ name, url, command, args = [], description, header = null, readValue = null, writeValue = null, signInHost = null, readTools, writeTools = [] }) {
	if (!integrationNameOk(name)) return { problem: "the name must be lowercase letters and digits, words joined by single dashes, up to 26, and not end in -write", name };
	const wrong = (readTools === "all" ? null : toolsProblem(readTools, "the reading tools")) ?? (writeTools.length === 0 ? null : toolsProblem(writeTools, "the writing tools"));
	if (wrong) return { problem: wrong, name };
	if (readTools === "all" && writeTools.length > 0) return { problem: "with every tool offered for reading there is nothing left to keep apart: name the reading tools too", name };
	if (header !== null && signInHost !== null) return { problem: "it takes a header or a sign-in, not both", name };
	if (command === undefined && header === null && (readValue !== null || writeValue !== null)) return { problem: signInHost === null ? "a token goes in a header: name the header it is sent in" : "with a sign-in it takes no token of its own", name };
	if (writeValue !== null && writeTools.length === 0) return { problem: "a token for writing needs the tools that write: name them", name };
	if (writeTools.length > 0 && header !== null && (writeValue === null || writeValue === readValue)) return { problem: "writing needs a token of its own: name another variable for it", name };
	const variable = (value) => /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value ?? "")?.[1];
	if (command !== undefined) {
		if (header !== null || signInHost !== null) return { problem: "a command takes no header and no sign-in: name the variable it reads its token from", name };
		if ([readValue, writeValue].some((value) => value !== null && variable(value) === undefined)) return { problem: "a command's token is one variable, written ${NAME}", name };
		if (writeTools.length > 0 && (writeValue === null || writeValue === readValue)) return { problem: "writing needs a token of its own: name another variable for it", name };
	}
	const how = (value) => (command !== undefined ? { command, args, ...(value === null ? {} : { env: { [variable(value)]: value } }) } : { url, ...(header === null ? {} : { headers: { [header]: value } }), ...(signInHost === null ? {} : { signIn: { host: signInHost } }) });
	const entries = { [name]: entryOf({ ...how(readValue), description, tools: readTools }) };
	if (writeTools.length > 0) entries[writeNameOf(name)] = entryOf({ ...how(writeValue), description: `${description} (reading and writing)`, tools: [...readTools, ...writeTools.filter((tool) => !readTools.includes(tool))] });
	const judged = judgedEntries(entries);
	if (judged.problem || writeTools.length === 0) return judged;
	// By the variables the two names read, not by how they are written: `Bearer ${A}` and `bearer ${A}` are one token.
	const [reads, writes] = [judged.refs[name], judged.refs[writeNameOf(name)]];
	if (writes.length > 0 && writes.every((ref) => reads.includes(ref))) return { problem: "writing needs a token of its own: name another variable for it", name };
	// With a sign-in, or with no token at all, both names are the same account at the server: only the list of tools keeps them apart.
	return writes.length === 0 ? { ...judged, oneAccount: true } : judged;
}
