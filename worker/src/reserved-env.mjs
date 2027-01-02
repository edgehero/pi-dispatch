/**
 * Issue #503: the variable a keyless provider's `models.json` key names (`"apiKey": "$PI_DISPATCH_KEYLESS"`), so pi
 * composes the provider. `buildContainerEnv` writes it, with the fixed, non-secret value `keyless`, only when the
 * credential gate passed the job's provider keyless (env-allowlist.mjs, `resolveProviderCredential`): a provider pi does
 * not know, served by keyless model endpoints alone. Reserved in the set below, so neither `run.secrets` nor
 * `PI_FORWARD_ENV` can set it.
 */
export const KEYLESS_ENV_NAME = "PI_DISPATCH_KEYLESS";

/**
 * Issue #918: the variables that carry a granted private endpoint's host and port into a job,
 * `PI_DISPATCH_ENDPOINT_<ID>_HOST` and `_PORT`, where `<ID>` is the endpoint's id upper-cased with `-` turned into `_`
 * (one-to-one under the id grammar `[a-z0-9-]{1,32}`). A PREFIX, not names, since the ids are the operator's: every
 * check that refuses a reserved name refuses the whole prefix (`isPrivateEndpointEnvName`), so no forwarded variable,
 * trigger secret, bundle or MCP reference can set or read one, and the worker is the only writer. They carry no secret
 * (an address and a port the operator declared), so the redaction leaves them readable (`isNonSecretEnvKey`).
 */
export const PRIVATE_ENDPOINT_ENV_PREFIX = "PI_DISPATCH_ENDPOINT_";

/** Whether `name` is one of the private endpoint variables' names (`PRIVATE_ENDPOINT_ENV_PREFIX`). */
export function isPrivateEndpointEnvName(name) {
	return typeof name === "string" && name.startsWith(PRIVATE_ENDPOINT_ENV_PREFIX);
}

/** The two variables for one endpoint id: `{ host, port }` names. */
export function privateEndpointEnvNames(id) {
	const stem = `${PRIVATE_ENDPOINT_ENV_PREFIX}${String(id).toUpperCase().replaceAll("-", "_")}`;
	return { host: `${stem}_HOST`, port: `${stem}_PORT` };
}

/**
 * Issue #1264: the variable that carries a job's current access token for ONE MCP server the host is signed in to
 * (`signIn` in the overlay's mcp.json), `PI_DISPATCH_MCP_TOKEN_<NAME>`, where `<NAME>` is the server's name upper-cased
 * with `-` turned into `_` (one-to-one under the name grammar). A PREFIX for the endpoint variables' reason above: the
 * names are the operator's, and the worker is the only writer. Unlike those it IS a secret, so the redaction keeps it.
 */
export const MCP_TOKEN_ENV_PREFIX = "PI_DISPATCH_MCP_TOKEN_";

/** Whether `name` is one of the MCP access token variables' names (`MCP_TOKEN_ENV_PREFIX`). */
export function isMcpTokenEnvName(name) {
	return typeof name === "string" && name.startsWith(MCP_TOKEN_ENV_PREFIX);
}

/** The variable one server's access token travels in. */
export function mcpTokenEnvName(server) {
	return `${MCP_TOKEN_ENV_PREFIX}${String(server).toUpperCase().replaceAll("-", "_")}`;
}

/**
 * Issue #1606: the slot of the host's `.env` that holds the key of one login's included credit, `PI_PLAN_CREDIT_KEY_<NAME>`
 * (plan-credit.mjs `CREDIT_KEY_RE`). The worker alone reads it, for an attempt that credit pays for, and no container is given it
 * under this name: a trigger, a bundle, an MCP server or PI_FORWARD_ENV that names one would hand a job a key that pays past every limit.
 */
export const PLAN_CREDIT_KEY_PREFIX = "PI_PLAN_CREDIT_KEY_";

/** Whether `name` falls under a prefix whose variables only the worker reads or writes. */
export function isWorkerPrefixedEnvName(name) {
	return isPrivateEndpointEnvName(name) || isMcpTokenEnvName(name) || (typeof name === "string" && name.startsWith(PLAN_CREDIT_KEY_PREFIX));
}

/**
 * The environment variable names `buildContainerEnv` writes itself, spelled once (issue #225).
 *
 * This exists because `run.secrets` lets a trigger name env variables, and a trigger that names one the
 * closed map already owns would either be silently overwritten (the job runs without the value it asked
 * for, on a clean exit 0) or silently WIN (a trigger redirecting `PI_OFFLINE` or `PI_MAX_TURNS`). Both
 * are the inversion `env-allowlist.mjs`'s header exists to prevent, arriving through a new door.
 *
 * A SEPARATE MODULE, and it has no imports at all, on purpose. `triggers.mjs` is the shared validator:
 * it is pure and fs-free, the receiver loads it, and `admin/build.mjs` INLINES it into the published
 * console. Importing `env-allowlist.mjs` to reach these names would drag `node:fs`, `node:os` and pi's
 * compat shim into all three, to read a list of strings. So the list moves down here, where both can
 * have it for free.
 *
 * Only the STATIC names live here. The rest of the closed map is deployment state and cannot be known
 * from a triggers file at all: the provider's credential variable names come from `providerKeyCandidates`
 * once the job's provider is resolved, and `PI_FORWARD_ENV` is an operator env list. Those two are refused
 * PRE-SPEND, in the processor, where the resolved provider and the operator's forward list are in hand. `MINTED_TOKEN_VARS` and
 * `FORGE_HOST_VARS` (forges.mjs) and `EGRESS_ENV_VARS`/`WORKER_ONLY_SECRET_VARS` (config.mjs) stay in
 * their own modules and are imported by the validator beside this one, never copied into it.
 *
 * `worker/test/env-allowlist.test.mjs` pins this set against what `buildContainerEnv` actually emits, so
 * a variable added to the closed map and not to this list fails there rather than becoming a hole here.
 */
export const CONTAINER_ENV_NAMES = new Set([
	// Issue #730: the worker's choice of the readable runner node on the OpenShell venues (image/entrypoint.sh). Reserved,
	// so neither `run.secrets` nor `PI_FORWARD_ENV` can make a job's key holders readable on any venue.
	"PI_RUNNER_OBSERVABLE",
	// Issue #693: derived from the resolved job memory, never chosen by a trigger or forwarded host value.
	"PI_CODEMODE_MAX_WORKERS",
	// Issue #865: the job's size as the job reads it (job-size.mjs `jobSizeEnv`). A trigger binding one through
	// run.secrets, or a forwarded host value, would tell the job's tools a size the container was not given.
	"PI_JOB_SIZE_CPUS",
	"PI_JOB_SIZE_MEMORY_MIB",
	"PI_PROVIDER",
	"PI_MODEL",
	"PI_FORK_ENTRY",
	"PI_FORK_POSITION",
	"PI_THINKING_LEVEL",
	"PI_RUN_THINKING_LEVEL",
	"PI_MAX_TURNS",
	"PI_MAX_TOKENS",
	"PI_JOB_ID",
	"PI_GLOBAL_ALLOW_EXTENSIONS",
	"PI_PACKAGES",
	"PI_SESSION_FILE",
	"PI_FLOW",
	"PI_COMMAND",
	"PI_EXCLUDE_TOOLS",
	// Issue #800: a trigger binding one through run.secrets could name what its own exclusions leave out, or stop a job.
	"PI_EXCLUDE_EXTENSIONS",
	"PI_EXCLUDE_EXTENSION_TOOLS",
	"PI_EXCLUDE_TOOLS_STRICT",
	"PI_AWAIT_INPUT", "PI_APPROVAL_GATES", "PI_APPROVAL_DECISION", "PI_PROTECTED_FLOOR",
	// Issue #1165: a trigger binding it through run.secrets would offer its runner an option the worker did not choose to read.
	"PI_QUESTION_CHOICE",
	// Issue #1238: a trigger binding it through run.secrets would offer its runner fields the worker did not choose to read,
	// judged against a forge of its own choosing.
	"PI_REQUEST_FIELDS",
	// Issue #1356: a trigger binding it through run.secrets would offer its runner a summary the worker did not choose to read.
	"PI_REQUEST_SUMMARY",
	// Issue #1405: a trigger binding it through run.secrets would offer its runner images the worker did not choose to read.
	"PI_REQUEST_IMAGES",
	// Issue #1470: a trigger binding it through run.secrets would offer its runner a To do the worker did not choose to read.
	"PI_REQUEST_TODO",
	"PI_REQUEST_PHOTO",
	// Issue #1566: a trigger binding it through run.secrets would offer its runner a set of questions the worker did not choose to read.
	"PI_REQUEST_QUESTIONS",
	// Issue #1568: a trigger binding it through run.secrets would have its runner send a field the worker did not choose to read.
	"PI_REQUEST_SETTLED",
	"PI_REQUEST_EGRESS",
	// Issue #1706: a trigger binding it through run.secrets would have its runner send a field the worker did not choose to read.
	"PI_REQUEST_READ",
	// Issue #1743: a trigger binding it through run.secrets would have its runner send a step the worker did not choose to read.
	"PI_REQUEST_STEPS",
	"PI_REQUEST_TRIED",
	// Issue #1704: a trigger binding it through run.secrets would have its runner send a table the worker did not choose to read.
	"PI_REQUEST_TABLES",
	// Issue #644: a trigger binding it through run.secrets would offer itself a tool the operator did not arm.
	"PI_REPORT_PROGRESS",
	// Issue #1317: a trigger binding it through run.secrets would offer its job a tool whose file the worker did not choose to read.
	"PI_PROPOSE_NOTES",
	// Issue #1328: and this one a tool that writes a proposal on its project.
	"PI_PROPOSE_VIEWS",
	// Issue #1568: a trigger binding it through run.secrets would arm a tool whose list the worker did not choose to read.
	"PI_DONE_MEANS",
	"PI_MAIN_CHECK",
	"PI_MAIN_PARTS",
	"PI_ROADMAP_EDIT",
	"PI_ROADMAP_BOARD",
	// Central lists: a trigger binding it through run.secrets would offer its runner a `list` the worker did not arm.
	"PI_ROADMAP_LISTS",
	// Issue #645: a trigger binding either through run.secrets would arm checkpoints the operator did not, or make a fresh
	// run believe it is a continuation and resume a checkpoint that is not its own.
	"PI_RECOVER",
	"PI_RECOVERING",
	// Issue #646: a trigger binding it through run.secrets would tell the runner to watch an inbox the operator did not
	// arm, on a run the worker never opened one for.
	"PI_STEER",
	// Issue #683: which file layout the runner reads. A trigger binding it through run.secrets would point the runner at
	// a tree the worker never wrote, or, on a copying venue, back at /job, where nothing was uploaded.
	"PI_JOB_LAYOUT",
	"PI_MCP_SERVERS",
	// Issues #501, #502: the per-job dollar cap (written by the worker since #501, from the trigger's and the
	// deployment's caps) and the allowed-model list (reserved until #502 writes it). Neither can be bound through
	// `run.secrets`: a trigger setting its own cap, or its own list, would be the policy choosing itself.
	"PI_MAX_COST_MICROS",
	"PI_ALLOWED_MODELS",
	// Issue #1847: the helpers a run may go without. A trigger binding it through run.secrets would say so for itself.
	"PI_OPTIONAL_HELPERS",
	// Issue #1008: the list-price allowance for subscription calls, written by the worker from the trigger's
	// run.maxSubscriptionUsd. A trigger binding it through run.secrets would choose its own limit, or none.
	"PI_SUBSCRIPTION_ALLOWANCE_MICROS",
	// Issue #888: the idle and stall limits the runner stops a job on. A trigger binding either through run.secrets would
	// set its own limits past what the file and the deployment allow.
	"PI_JOB_IDLE_MS",
	"PI_JOB_STALL_MS",
	// Issue #1055: the ceiling and what is left of it, for the runner's warning before it. A trigger binding either would
	// move or silence that warning.
	"PI_JOB_MAX_MS",
	"PI_JOB_LEFT_MS",
	// Issue #888, part 3: a trigger binding it through run.secrets would make the runner read a drop folder the worker never
	// mounted, or stop it from applying one it did.
	"PI_CREDENTIAL_REFRESH",
	// Issue #1567: a trigger binding either through run.secrets would make its runner wait for an answer no worker brings, or
	// take a fresh run for one that slept.
	"PI_QUESTION_PAUSE",
	"PI_WAKE",
	// Issue #1843: a trigger binding it would start another agent than the one the worker checked and paid for.
	"PI_AGENT",
	"PI_MODEL_ROLES_FILE",
	"PI_AGENTS_FILE",
	// Issue #545: tells the runner the exit line's key waits on stdin. A trigger setting it would block its own runner
	// on a stdin no one writes, or turn the signed line off.
	"PI_EXIT_AUTH",
	// Issue #686: tells the runner to mirror its session file over stderr. A trigger setting it would send records no
	// worker reads into the job log, or, with the image's key, stream a transcript the operator did not arm.
	"PI_TRANSCRIPT",
	// Issue #704 part 3: tells the runner to read a project secret bundle's plain variables from the job directory's
	// bundle-env.json. A trigger setting it would make a runner refuse on a file nobody wrote, or read one it should not.
	"PI_BUNDLE_ENV",
	"PI_SECRET_FILES",
	"PI_OFFLINE",
	// Issue #796: names a canary's candidate. A trigger setting it would make a run report on a path nobody installed.
	"PI_PACKAGE_CANARY",
	"PI_SUBSCRIPTION_AUTH",
	// Issue #1397: the variable a Google AI Ultra plan's access token travels in (subscription-routes.mjs `env`), since pi
	// reads no key variable for the plan. Written only from a leased snapshot; a trigger binding it through run.secrets, or
	// a forwarded host value, would hand the runner a token no connection issued. Held to the route table by
	// worker/test/subscription-routes.test.mjs, since this module imports nothing.
	"PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN",
	"PLAYWRIGHT_BROWSERS_PATH",
	"PLAYWRIGHT_MCP_BROWSER",
	"PLAYWRIGHT_MCP_SANDBOX",
	// Issue #341: set beside `--user` so a uid with no passwd entry has a writable home. A new reservation, so a
	// triggers file binding a secret named HOME is now refused at parse (worker, receiver and admin alike).
	"HOME",
	// Issue #503: written only on the keyless branch of the credential gate (see KEYLESS_ENV_NAME at the top).
	KEYLESS_ENV_NAME,
]);

/**
 * Issue #500: the names the RUNNER sets in its own environment inside the container, for its descendants: the child
 * ledger directory and the runner's pid (image/runner/src/usage-meter.mjs, openChildLedger), and the hash of the price
 * table the runner hands its children (publishPriceTable, issue #587's review). The worker never writes
 * them, so they are not in the set above (which a test pins to what buildContainerEnv emits). They are reserved all the
 * same: a trigger binding one through `run.secrets`, or a host value forwarded through `PI_FORWARD_ENV`, would arrive in
 * the runner's environment before the runner sets its own, and a value the runner then failed to replace would point
 * every pi child's ledger at a directory the agent chose. Refused at load in both lists, and deleted by
 * buildContainerEnv after both loops as the backstop.
 */
export const RUNNER_ENV_NAMES = new Set(["PI_DISPATCH_CHILD_LEDGER", "PI_DISPATCH_PRICE_TABLE", "PI_DISPATCH_RUNNER_PID"]);

/** The names `PI_FORWARD_ENV` lists: split on commas, trimmed, none empty. What a list may hold is `forwardEnvList`'s to judge (config.mjs). */
export function forwardedEnvNames(raw) {
	return String(raw ?? "")
		.split(",")
		.map((name) => name.trim())
		.filter((name) => name !== "");
}
