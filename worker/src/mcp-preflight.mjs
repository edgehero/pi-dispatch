/**
 * The pickup's MCP question (REQ-MCP-OPERATOR-SERVERS, DES-MCP-EGRESS-PREFLIGHT): can this job use the overlay MCP
 * servers its trigger names (`run.mcp`)? Answered before anything is spent (CONST-BUDGET-BEFORE-TOKENS), from the
 * overlay's `mcp.json` read once for the job, and the answer carries the per-job document `prepare` writes to
 * `/job/mcp.json`, so the servers the job connects are exactly the servers this check passed.
 *
 * One of:
 *   { ok: true, document }        `document` null when the job names no server
 *                                 `signIn` beside it lists the servers whose access token this host has to hand the job, and
 *                                 `signInHost` the host that holds them, and `signInFor` each one's `{ server, binding }`, so a
 *                                 token is granted for the very entry the document was made from (issue #1264; none is
 *                                 there without one)
 *   { refused, name, why }        a determinate refusal, returned (CONST-RETRY-INFRA-ONLY): `refused` is the reason
 *   { unavailable: code }         the overlay could not be read just now, an errno that may pass: retried
 *
 * The refusals, in the order they are asked:
 *   mcp-list-invalid         the job's own list is not one the loader writes (queue data from another version, or a
 *                            hand-added job);
 *   mcp-config-invalid       the overlay's mcp.json cannot be read whole (or there is no overlay, or no file, when the
 *                            job names a server other than `forge`);
 *   mcp-server-unknown       a name the file does not offer, offers disabled, or refuses (doctor names why); or
 *                            `forge` on a job that is not a github or gitlab one;
 *   mcp-sign-in-split        two of them keep their sign-ins on different hosts (issue #1264), and a job runs on one;
 *   mcp-secret-reserved      a reference to a variable this deployment writes or pi reads for the job itself (a
 *                            credential the job spends with, `providerKeyNames`; a minted forge token; the egress or
 *                            runner variables): a server must never be handed the job's own credentials. Asked of
 *                            every reference before the next rule;
 *   mcp-secret-unmapped      a reference the job will not have: not a `run.secrets` name, and not a PI_FORWARD_ENV
 *                            name the worker's environment holds a value for;
 *   mcp-excluded             the trigger's own run.excludeTools leaves a server no way in that it had: its tools and
 *                            its resources reachable only through tools it removed (`mcpRouteProblem`);
 *   mcp-egress-unreachable   with the egress policy on, a streamable HTTP server the proxy would not let the job reach,
 *                            or the forge server's API host (api.github.com, or the configured GitLab's) unlisted;
 *   mcp-package-runner       with the egress policy on, a package runner whose registry the allowlist does not hold.
 *
 * `forge` (DES-FORGE-MCP) is not read from the overlay: its entry is the worker's (`forgeMcpServer`), so a job naming
 * only it needs no mcp.json at all, and it is exempt from the two secret rules, its one reference being the forge token
 * the worker itself writes into the container for this job. The overlay's top-level switches still govern it when the
 * file is there, so a file that is there and cannot be read refuses it like any other server.
 */
import { isWorkerPrefixedEnvName } from "./reserved-env.mjs";
import { allowlistEntryFor, egressRefusalFor, packageRunnerHosts } from "./egress-allowlist.mjs";
import { FORGE_MCP_KINDS, FORGE_MCP_SERVER_NAME, forgeMcpEgressUrl, forgeMcpServer, gitlabUrlProblem, jobMcpDocument, MCP_SERVER_NAME_RE, mcpSignInBinding, readOverlayMcp } from "./mcp-config.mjs";
import { MCP_SERVERS_MAX, RESERVED_ENV_NAMES, mcpServerToolPattern } from "./triggers.mjs";

/**
 * Errnos a read of the overlay may pass on a second try. Restated from model-catalog.mjs `OVERLAY_TRANSIENT_READ_CODES`
 * rather than imported, since that module loads pi's catalog; mcp-preflight.test.mjs holds the two equal.
 */
export const MCP_TRANSIENT_READ_CODES = new Set(["EIO", "EAGAIN", "EMFILE", "ENFILE"]);

/** A variable reference in a pi config value, `$NAME` or `${NAME}`, anywhere in the string (pi's own grammar). */
const CONFIG_REF_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g;

/**
 * The credentials a job is set up to spend with, as variable names: each builtin key variable of the providers it may
 * call (`providers`: its main provider and the ones on its model list), and every variable the overlay models.json
 * references anywhere (a custom provider's `apiKey` in any form, its headers, a model's or an override's headers),
 * since pi reads each of them for model calls. A builtin provider the job cannot call (its model list does not name
 * it, `jobProviders`) is not counted: its variable is one the operator may hand a server on purpose (`HF_TOKEN` for a
 * Hugging Face MCP server), as `run.secrets` may. A custom provider whose key is a `!command` names no variable this
 * can see: the operator who writes both files is the one who can avoid that pairing.
 */
export function providerKeyNames({ providers = [], candidatesOf = () => [], overlayModels = null } = {}) {
	const names = new Set();
	for (const provider of providers) for (const name of candidatesOf(provider) ?? []) if (typeof name === "string") names.add(name);
	const walk = (value) => {
		if (typeof value === "string") for (const match of value.matchAll(CONFIG_REF_RE)) names.add(match[1] ?? match[2]);
		else if (value !== null && typeof value === "object") Object.values(value).forEach(walk);
	};
	walk(overlayModels);
	return names;
}

/**
 * The providers a job may call: its own, and each on its model list (the trigger's, else the deployment's), which the
 * runner's model guard holds every call to. With no list there is no guard, and the job may call any provider whose
 * key its container holds (a pi child of its own, `--provider` and all), so every builtin provider (`everyProvider`)
 * counts. An operator who hands a server a provider's variable on purpose (`HF_TOKEN`) gives that trigger a list.
 */
export function jobProviders(job, { defaultProvider = null, allowedModels = null, everyProvider = [] } = {}) {
	const list = Array.isArray(job?.models) ? job.models : Array.isArray(allowedModels) ? allowedModels : null;
	const listed = list === null ? everyProvider : list.map((ref) => (typeof ref === "string" ? ref.split("/")[0] : ref?.provider));
	return [...new Set([job?.provider ?? defaultProvider, ...listed].filter((p) => typeof p === "string" && p !== ""))];
}

/**
 * The names a job's own container holds for itself, which no server may be handed: what `makeMcpCheck`'s `reserved` answers,
 * one function for the worker's pickup and the console's preview. `readModels` reads the overlay models.json. A read that may
 * pass on a retry is thrown to the check, which retries the job; any other failure adds no overlay names, and the model gates,
 * which run first, refuse every job such a file breaks.
 */
export function reservedJobNames(job, { readModels, defaultProvider = null, allowedModels = null, everyProvider = [], candidatesOf = () => [] }) {
	let overlayModels = null;
	try {
		overlayModels = readModels();
	} catch (error) {
		if (MCP_TRANSIENT_READ_CODES.has(error?.code)) throw error;
	}
	const providers = jobProviders(job, { defaultProvider, allowedModels, everyProvider });
	return new Set([...RESERVED_ENV_NAMES, ...providerKeyNames({ providers, candidatesOf, overlayModels })]);
}

/**
 * The check, bound to this deployment. `reserved(job)` is the set of variable names the job's own container holds for
 * itself; `hostEnv` is the worker's environment, which decides whether a PI_FORWARD_ENV name reaches the job at all;
 * `allowlist()` and `endpoints()` are read only when a server needs them, and `allowlist()` throws what its read threw.
 * `gitlabUrl` is the worker's configured GitLab URL (null when it serves no GitLab), which a gitlab job's forge server
 * calls.
 */
export function makeMcpCheck({ globalPiDir, forwardEnv = [], hostEnv = {}, egress = false, reserved = () => new Set(), allowlist = () => [], siteOpen = () => null, endpoints = () => [], read = readOverlayMcp, gitlabUrl = null }) {
	return (job, { proved = false } = {}) => {
		const listed = job?.mcp;
		if (listed === undefined) return { ok: true, document: null };
		// The loader's shape, asked again: queue data is not always the current receiver's (an older or newer service,
		// a hand-added job, a stored repeatable), and a list that is not one must neither pass as "none" nor reach the
		// public comment. The name is withheld from the comment when it is not a valid name.
		if (!Array.isArray(listed) || listed.length === 0 || listed.length > MCP_SERVERS_MAX || new Set(listed).size !== listed.length || listed.some((name) => typeof name !== "string" || !MCP_SERVER_NAME_RE.test(name))) {
			return { refused: "mcp-list-invalid", name: null, why: "the job's run.mcp is not a list of server names the loader accepts" };
		}
		const names = listed;
		const overlayNames = names.filter((name) => name !== FORGE_MCP_SERVER_NAME);
		let parsed;
		try {
			parsed = read(globalPiDir || "");
		} catch (error) {
			if (!error?.mcpConfig && MCP_TRANSIENT_READ_CODES.has(error?.code)) return { unavailable: error.code };
			return { refused: "mcp-config-invalid", name: null, why: error?.mcpConfig ? "the overlay's list of MCP servers (mcp.json, mcp.integrations.json) cannot be read whole" : `the overlay's list of MCP servers cannot be read (${error?.code ?? "unreadable"})` };
		}
		if (parsed === null) {
			if (overlayNames.length > 0) return { refused: "mcp-config-invalid", name: null, why: globalPiDir ? "the overlay holds no mcp.json" : "this deployment has no overlay (PI_GLOBAL_PI_DIR)" };
			// Only `forge`: the overlay's defaults, as an empty file reads.
			parsed = { autoEnableCodemode: true, codemodeModels: true, servers: {}, refused: [] };
		}
		const refusedHere = new Map(parsed.refused.map((r) => [r.name, r.problem]));
		let servers = parsed.servers;
		if (overlayNames.length !== names.length) {
			// The kind is queue data like the list: a job from elsewhere naming `forge` on a kind with no forge server (or
			// no forge token) is refused here, never handed another forge's entry.
			if (!FORGE_MCP_KINDS.includes(job.kind)) return { refused: "mcp-server-unknown", name: FORGE_MCP_SERVER_NAME, why: "the forge's own server is offered to a github or gitlab job only" };
			if (job.kind === "gitlab" && (typeof gitlabUrl !== "string" || gitlabUrl === "")) return { refused: "mcp-server-unknown", name: FORGE_MCP_SERVER_NAME, why: "this worker has no GitLab URL configured" };
			const urlProblem = job.kind === "gitlab" ? gitlabUrlProblem(gitlabUrl) : null;
			if (urlProblem !== null) return { refused: "mcp-server-unknown", name: FORGE_MCP_SERVER_NAME, why: `GITLAB_URL cannot be handed to the forge server: ${urlProblem}` };
			servers = { ...parsed.servers, [FORGE_MCP_SERVER_NAME]: forgeMcpServer(job.kind, { gitlabUrl }) };
		}
		for (const name of overlayNames) {
			const server = Object.hasOwn(servers, name) ? servers[name] : undefined;
			if (!server) return { refused: "mcp-server-unknown", name, why: refusedHere.has(name) ? "the overlay refuses its entry (pi-dispatch doctor says why)" : "the overlay does not offer it" };
			if (server.enabled === false) return { refused: "mcp-server-unknown", name, why: "the overlay turns it off" };
		}
		const signIn = overlayNames.filter((name) => servers[name].signIn !== undefined);
		const holders = new Set(signIn.map((name) => servers[name].signIn.host));
		if (holders.size > 1) return { refused: "mcp-sign-in-split", name: null, why: `their sign-ins are kept on ${[...holders].join(" and ")}, and a job runs on one host` };
		// A forwarded name reaches the job only when the worker holds a value for it (env-allowlist.mjs buildContainerEnv).
		const forwarded = forwardEnv.filter((ref) => typeof hostEnv[ref] === "string" && hostEnv[ref] !== "");
		const mapped = new Set([...Object.keys(job.secrets ?? {}), ...forwarded]);
		let own;
		try {
			own = reserved(job);
		} catch (error) {
			// The overlay models.json read inside `reserved` that may pass on a retry: without it, a custom provider's
			// credential would drop out of the set for this one pickup.
			if (MCP_TRANSIENT_READ_CODES.has(error?.code)) return { unavailable: error.code };
			throw error;
		}
		// The forge server is exempt from both rules: its one reference is the token the worker mints for this job and
		// writes under exactly that name, which is the reason every other server is refused it.
		for (const name of overlayNames) {
			for (const ref of servers[name].refs) {
				if (own.has(ref) || isWorkerPrefixedEnvName(ref)) return { refused: "mcp-secret-reserved", name, why: `it references ${ref}, which this deployment uses for the job's own credentials or settings` };
			}
		}
		for (const name of overlayNames) {
			for (const ref of servers[name].refs) {
				// A stdio process can open the path in its env or arguments. An HTTP header or URL would send that
				// path as a credential instead of opening the file, which silently changes the requested authentication.
				if (Object.hasOwn(job.secretFiles ?? {}, ref)) {
					if (servers[name].transport === "stdio") continue;
					return { refused: "mcp-secret-unmapped", name, why: `it references file secret ${ref} in HTTP configuration; file paths are available to stdio servers only` };
				}
				if (!mapped.has(ref)) return { refused: "mcp-secret-unmapped", name, why: `it references ${ref}, which the trigger does not pass (run.secrets, or a PI_FORWARD_ENV name the worker holds a value for)` };
			}
		}
		const cut = mcpRouteProblem(servers, names, new Set(Array.isArray(job.excludeTools) ? job.excludeTools : []), { autoEnableCodemode: parsed.autoEnableCodemode });
		if (cut !== null) return { refused: "mcp-excluded", name: cut.name, why: cut.why };
		if (egress) {
			let list = null;
			let declared = null;
			// Issue #1876: a name on no list that the job's project reaches all the same.
			const open = siteOpen(job, { proved });
			// The allowlist read that may pass on a retry is retried, like the overlay's; any other failure refuses, since
			// without the list no server outside a declared endpoint can be judged reachable.
			const readList = () => {
				try {
					return allowlist(job);
				} catch (error) {
					if (MCP_TRANSIENT_READ_CODES.has(error?.code)) throw Object.assign(new Error("transient"), { transient: error.code });
					throw Object.assign(new Error("unreadable"), { unreadable: error?.code ?? "unreadable" });
				}
			};
			try {
				for (const name of names) {
					const server = servers[name];
					if (name === FORGE_MCP_SERVER_NAME) {
						// Its API host, judged as a streamable HTTP server's url is: the proxy sees the same CONNECT either way.
						list ??= readList();
						declared ??= endpoints();
						const refusal = egressRefusalFor(forgeMcpEgressUrl(job.kind, { gitlabUrl }), { allowlist: list, endpoints: declared, siteOpen: open });
						if (refusal !== null) return { refused: "mcp-egress-unreachable", name, why: refusal };
					} else if (server.transport === "http") {
						list ??= readList();
						declared ??= endpoints();
						const refusal = egressRefusalFor(server.url, { allowlist: list, endpoints: declared, siteOpen: open });
						if (refusal !== null) return { refused: "mcp-egress-unreachable", name, why: refusal };
					} else if (server.packageRunner) {
						list ??= readList();
						const missing = packageRunnerHosts(server.command).filter((host) => allowlistEntryFor(list, host) === null && open?.(host) !== true);
						if (missing.length > 0) return { refused: "mcp-package-runner", name, why: `it fetches its server from ${missing.join(" and ")}, which egress-allowlist.conf does not hold` };
					}
				}
			} catch (error) {
				if (error?.transient) return { unavailable: error.transient };
				if (error?.unreadable) return { refused: "mcp-egress-unreachable", name: null, why: `egress-allowlist.conf cannot be read (${error.unreadable})` };
				throw error;
			}
		}
		return { ok: true, document: jobMcpDocument({ ...parsed, servers }, names), ...(signIn.length > 0 ? { signIn, signInHost: servers[signIn[0]].signIn.host, signInFor: signIn.map((server) => ({ server, binding: mcpSignInBinding(servers[server]) })) } : {}) };
	};
}

/**
 * A server's exposures as pi reads them (`getMcpToolExposure`): an exact tool name first, then the patterns in order,
 * the first that matches winning, else the server's own. So a pattern after `*` never applies, and `*` replaces the
 * default; any exact name and any earlier pattern may still match a tool.
 */
function exposuresOf(server) {
	const own = server.exposure ?? "codemode";
	const entries = Object.entries(server.toolExposure ?? {}).filter(([key]) => !key.startsWith("dispatch_"));
	const tools = entries.filter(([key]) => !key.includes("*")).map(([, value]) => value);
	let base = own;
	for (const [key, value] of entries.filter(([key]) => key.includes("*"))) {
		if (key === "*") {
			base = value;
			break;
		}
		tools.push(value);
	}
	return { own, tools: [base, ...tools] };
}

/**
 * Whether each named server keeps a way in through the tools `excluded` leaves, as pi 1.1.0 routes them: a `direct` tool
 * needs nothing; a `codemode` or `deferred` tool is reached by whichever discovery tool is active, since codemode calls
 * both kinds and tool_search loads both, and pi activates codemode when some server has a codemode tool (and
 * `autoEnableCodemode` is not false) and tool_search when some server has a deferred one; the resource tools take their
 * server's own exposure, and a `hidden` server's resources are never offered. Judged only for what the trigger's
 * exclusions take away: a server the overlay leaves no way in is the overlay's, not this trigger's to be refused for.
 * Returns a `{ name, why }` for each server the exclusions cut off, in the list's order. The console says each one it did
 * not already cut (`trigger-environment-plans.mjs`); a pickup refuses on the first, `mcpRouteProblem`.
 */
export function mcpRouteCuts(servers, names, excluded, { autoEnableCodemode = true } = {}) {
	const routes = (removed) => {
		const all = names.map((name) => exposuresOf(servers[name]));
		const has = (kind) => all.some(({ own, tools }) => own === kind || tools.includes(kind));
		const discovery = (!removed.has("codemode") && autoEnableCodemode !== false && has("codemode")) || (!removed.has("tool_search") && has("deferred"));
		const reach = (exposure) => exposure === "direct" || ((exposure === "codemode" || exposure === "deferred") && discovery);
		const widest = ["direct", "codemode", "deferred"].find((kind) => all.some(({ own }) => own === kind)) ?? "hidden";
		return names.map((name, i) => {
			const { own, tools } = all[i];
			const toolRoute = !removed.has(mcpServerToolPattern(name)) && tools.some(reach);
			// pi registers the resource tools once, with the widest exposure among the servers that offer resources
			// and are not hidden (syncResourceTools), and read_mcp_resource reads any of them. Whether a server lists
			// resources is unknown until it connects, so each one that is not hidden is assumed to.
			const resourceRoute = !removed.has("read_mcp_resource") && own !== "hidden" && reach(widest);
			return toolRoute || resourceRoute;
		});
	};
	const before = routes(new Set());
	const after = routes(excluded);
	return names.filter((_, k) => before[k] && !after[k]).map((name) => ({ name, why: "run.excludeTools removes every tool that reaches it (its own, the discovery tools that reach them, and read_mcp_resource)" }));
}

/** The first server `mcpRouteCuts` finds, or null: what a pickup refuses on. */
export function mcpRouteProblem(servers, names, excluded, options) {
	return mcpRouteCuts(servers, names, excluded, options)[0] ?? null;
}

/**
 * Whether a job names a server of the overlay whose access token its host hands it (issue #1264), which needs an image that takes one. Asked
 * before the whole check, for the image's; a file that cannot be read answers no, and that check says why.
 */
export function jobTakesMcpToken(job, { globalPiDir, host, read = readOverlayMcp } = {}) {
	if (!Array.isArray(job?.mcp) || !globalPiDir) return false;
	try {
		const servers = read(globalPiDir)?.servers ?? {};
		return job.mcp.some((name) => typeof name === "string" && Object.hasOwn(servers, name) && servers[name].signIn?.host === host);
	} catch {
		return false;
	}
}

/**
 * The refusal's public sentence, per reason. Fixed text: the comment posts on the issue, and `why` can name an
 * internal host or a variable, which belong in the worker's log, not in a thread anyone can read.
 */
export const MCP_REFUSAL_COMMENT = Object.freeze({
	"mcp-list-invalid": "the list this job carries is not one the triggers file's loader writes (a service in this deployment may be at another version)",
	"mcp-config-invalid": "this deployment's list of MCP servers (mcp.json in the overlay) cannot be used",
	"mcp-server-unknown": "this deployment does not offer that server",
	"mcp-secret-reserved": "that server would be handed a variable this deployment keeps for the job itself",
	"mcp-secret-unmapped": "a credential that server needs is not passed by this trigger",
	"mcp-excluded": "this trigger's run.excludeTools removes every way the job could reach that server",
	"mcp-egress-unreachable": "the egress policy does not let a job reach that server",
	"mcp-package-runner": "the egress policy does not let a job reach the registry that server is fetched from",
	// Issue #1264: the servers a host signs in to. No machine is named: the comment is public.
	"mcp-sign-in-needed": "nobody is signed in to that server on the machine that keeps its sign-in",
	"mcp-sign-in-ended": "the sign-in to that server has ended, so a person has to sign in again",
	"mcp-sign-in-changed": "that server's entry changed since a person signed in to it, so a person has to sign in again",
	"mcp-sign-in-unconfirmed": "its vendor did not answer when its access was due for renewal, so there was no token to start with",
	"mcp-sign-in-other-host": "another machine keeps its sign-in, and this job can run only on this one",
	"mcp-sign-in-split": "their sign-ins are kept on different machines, and a job runs on one",
	"mcp-sign-in-venue": "a job in this trigger's venue cannot be handed a token that is renewed while it runs",
});

/**
 * The whole public comment of an MCP refusal before starting: the server's NAME when the check named one (operator
 * configuration, the same class as the image ref on the image refusals) and the reason's clause above. One function
 * for the processor, which posts it, and the reason catalog (issue #710), which reads the nameless form as its sentence.
 */
export function mcpRefusalComment(refused, name) {
	return `Refused: this trigger names MCP server${name ? ` "${name}"` : "s"} in \`run.mcp\`, and ${MCP_REFUSAL_COMMENT[refused] ?? "it cannot be used"}. The job would have run without the servers its flow was written against; the worker's log says why (\`refused_mcp\`). Not run.`;
}
