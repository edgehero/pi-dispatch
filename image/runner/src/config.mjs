import { parseCanaryPath } from "./package-canary.mjs";
import { parseApprovalEnv } from "./request-approval.mjs";
import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { LAYOUT, LAYOUT_ENV, layoutName } from "./layout.mjs";
import { AWAIT_INPUT_ENV_VALUES, QUESTION_MODES } from "./question-contract.mjs";
import { requestForge } from "./request-contract.mjs";
import { configError } from "./outcome.mjs";

/**
 * Parse and VALIDATE the runner's environment.
 *
 * Every failure here is a deterministic misconfiguration -- a forgotten or malformed env var
 * that a worker template bug ships to every job, not a transient fault. So each throws a
 * configError (exit 2, not retried); routing them through the queue's retry would pay to
 * rediscover the same typo forever. This is a pure function so the classification is testable
 * without a container or a real pi.
 */
// env-internal PI_FLOW, PI_COMMAND, PI_PACKAGES, PI_SESSION_FILE: the worker's own per-job inputs
// (INT-CONTAINER-RUNTIME-CONTRACT). The container environment is BUILT rather than inherited, so a value in
// a host .env never arrives here to be overridden, and each of these four is present only when the job
// actually has one. A trigger naming one in `run.secrets` is refused at load, for the same reason.
// env-internal PI_RETRY_MAX, PI_RETRY_BASE_MS: this runner's own provider retry bounds, and the one pair
// here that the worker does NOT write. Nothing puts them on a container by default, so a bare .env line
// sets them on the host and changes nothing in here; PI_FORWARD_ENV is what carries a host value in.
// `steerFrames` (issue #686) is not read from `env`: PI_EXIT_AUTH has left the environment by the time this runs
// (run-job.mjs deletes it once the key is read), so the runner passes what the key read found, true when frame 1 came
// over the stdin frame channel (`stdin-frames`). It is what lets PI_STEER through on the sandbox layout.
// `resident` (issue #1136) is what src/resident.mjs `readResidentMode` found, read before this: a resident that lists no
// models pins none, so PI_PROVIDER and PI_MODEL are both absent (provider and model null) or both present, and its
// command and its cost cap are required, since a resident is its command and runs under a cap even when that cap is 0.
export function parseRunnerEnv(env, { steerFrames = false, resident = false } = {}) {
	// First, before any other read: every path this runner uses comes from the layout (issue #683), and a value the
	// table does not hold must not leave the job reading the default tree's files.
	const layout = parseLayout(env);
	const provider = resident ? optionalEnv(env, "PI_PROVIDER") : requireEnv(env, "PI_PROVIDER");
	const model = resident ? optionalEnv(env, "PI_MODEL") : requireEnv(env, "PI_MODEL");
	if ((provider === null) !== (model === null)) throw configError("a resident names both PI_PROVIDER and PI_MODEL, or neither");
	const maxTurns = parsePositiveInt(env, "PI_MAX_TURNS");
	const maxTokens = parseOptionalPositiveInt(env, "PI_MAX_TOKENS");
	const command = parseCommand(env, "PI_COMMAND");
	if (resident && command === null) throw configError("missing required env for a resident: PI_COMMAND");
	const maxCostMicros = parseCostMicros(env, "PI_MAX_COST_MICROS");
	if (resident && maxCostMicros === null) throw configError("missing required env for a resident: PI_MAX_COST_MICROS");

	return {
		...parseForkEnv(env),
		agent: parseAgent(env, { resident, layout }),
		provider,
		model,
		maxTurns,
		maxTokens,
		// Issue #501: the per-job dollar cap in integer micro-dollars, or null (no cap, today's behaviour).
		maxCostMicros,
		// Issue #1008: the list-price allowance for subscription calls in integer micro-dollars, or null (no allowance).
		// Parsed by the cap's own rule: the worker writes it only for a job whose trigger set run.maxSubscriptionUsd.
		// env-internal PI_SUBSCRIPTION_ALLOWANCE_MICROS: the worker's own per-job input (INT-CONTAINER-RUNTIME-CONTRACT), from the trigger's run.maxSubscriptionUsd; the container env is BUILT, never inherited, and `run.secrets` cannot bind it.
		subscriptionAllowanceMicros: parseCostMicros(env, "PI_SUBSCRIPTION_ALLOWANCE_MICROS"),
		// Issue #502: the models this job may call, as `{ provider, model }` pairs, or null (unrestricted). Issue #1136: a
		// resident is never unrestricted: with no list it may call no model (NO_MODELS), and with one, only those.
		allowedModels: parseAllowedModels(env, "PI_ALLOWED_MODELS") ?? (resident ? NO_MODELS : null),
		// REQ-GLOBAL-PI-OVERLAY: does the global overlay's `extensions/` dir load? ON by default -- the
		// operator staged that dir themselves with `import-pi`, so an unset flag means "load the setup they
		// staged", not "there is nothing here". PI_GLOBAL_ALLOW_EXTENSIONS survives only as the opt-OUT.
		allowGlobalExtensions: parseAllowGlobalExtensions(env, "PI_GLOBAL_ALLOW_EXTENSIONS"),
		// INT-CONTAINER-JOB-INPUTS: the staged pi packages this job loads, as ABSOLUTE container paths under
		// /opt/pi-global/packages. Empty when nothing is staged, or when the trigger opted out.
		packages: parsePackagePaths(env, "PI_PACKAGES"),
		// INT-UPDATES-KEYS (issue #796): which of those is a canary's candidate. Null on every other job.
		packageCanary: parseCanaryPath(env),
		// INT-SESSION-STORE-CONTRACT: the persisted transcript this job runs on, as an ABSOLUTE container
		// path under the per-job /session mount. `null` when the trigger did not arm run.resume, which is
		// the default and is byte-identical to every job before the feature existed.
		sessionFile: parseSessionFile(env, "PI_SESSION_FILE"),
		// INT-CONTAINER-JOB-INPUTS (issue #189): the trigger's run.flow, structurally, so run-job can
		// compare it against the loaded skill names. `null` when the job carries no flow (a bare
		// run.task cron job), which skips the check entirely.
		flow: parseFlowName(env, "PI_FLOW"),
		// INT-CONTAINER-JOB-INPUTS (issue #189): the trigger's run.command -- the registered extension
		// command this job dispatches instead of a prompt. `null` (the overwhelmingly common state)
		// means a prompt job, byte-identical to every job before the feature.
		command,
		// Issue #1848: whether that command must be the deployment's own, a staged package's or the overlay's.
		deploymentCommand: parseCommandSource(env, command),
		// INT-CONTAINER-JOB-INPUTS (issue #291): the trigger's run.excludeTools -- the pi tool names to
		// withhold from createAgentSession. `[]` (the overwhelmingly common state) means the full pinned
		// default set, byte-identical to every job before the feature.
		excludeTools: parseExcludeTools(env, "PI_EXCLUDE_TOOLS"),
		// INT-CONTAINER-JOB-INPUTS (issue #800): the trigger's run.excludeExtensions, whose overlay names the loader leaves out
		// before any factory runs (the worker already left out the packages), its run.excludeExtensionTools, which join the list
		// above in the session and are not held to pi's own names, and whether a name of the second that no staged package or overlay extension brought stops the
		// job. `[]`, `[]` and `false` (the overwhelmingly common state) are byte-identical to every job before the feature.
		excludeExtensions: parseExcludeTools(env, "PI_EXCLUDE_EXTENSIONS"),
		excludeExtensionTools: parseExcludeTools(env, "PI_EXCLUDE_EXTENSION_TOOLS"),
		excludeToolsStrict: parseExcludeToolsStrict(env, "PI_EXCLUDE_TOOLS_STRICT"),
		// INT-CONTAINER-JOB-INPUTS (issue #625): the trigger's run.awaitInput -- whether the job is offered the
		// await_human_input tool and may end as `awaiting-input`. `false` (the overwhelmingly common state) is
		// byte-identical to every job before the feature. Issue #917: `askMode` says which of the two modes armed it,
		// `resume` (a saved conversation the next run continues) or `fresh` (a new job of the same trigger answers it).
		awaitInput: parseAskMode(env, "PI_AWAIT_INPUT") !== null,
		askMode: parseAskMode(env, "PI_AWAIT_INPUT"),
		// Issue #1165: whether await_human_input also offers the `choice` option. `false` (no variable) keeps the tool's
		// schema and words byte for byte what they were before the option.
		questionChoice: parseQuestionChoice(env, "PI_QUESTION_CHOICE", parseAskMode(env, "PI_AWAIT_INPUT")),
		// Issue #1238: the forge the request fields are judged against, `{ kind, base, repo }`, or null when the worker did
		// not write PI_REQUEST_FIELDS. Null keeps both request tools' schemas and words byte for byte what they were.
		requestForge: parseRequestFields(env, "PI_REQUEST_FIELDS", parseAskMode(env, "PI_AWAIT_INPUT"), env.PI_QUESTION_CHOICE === "1"),
		// Issue #1356: whether await_human_input also offers `summary`, which only a worker that reads it writes beside
		// PI_REQUEST_FIELDS. `false` keeps the tool's schema and words byte for byte what they were.
		requestSummary: parseRequestSummary(env, "PI_REQUEST_SUMMARY", env.PI_REQUEST_FIELDS !== undefined && env.PI_REQUEST_FIELDS !== ""),
		// Issue #1405: whether both request tools also offer a detail's images, which only a worker that reads them writes
		// beside PI_REQUEST_FIELDS. `false` keeps their schemas and words byte for byte what they were.
		requestImages: parseRequestImages(env, "PI_REQUEST_IMAGES", env.PI_REQUEST_FIELDS !== undefined && env.PI_REQUEST_FIELDS !== ""),
		// Issue #1470: whether await_human_input also offers a To do (cue `action` with options `todo`), which only a worker
		// that reads one writes beside PI_REQUEST_FIELDS. `false` keeps the tool's schema and words byte for byte what they were.
		requestTodo: parseRequestTodo(env, "PI_REQUEST_TODO", env.PI_REQUEST_FIELDS !== undefined && env.PI_REQUEST_FIELDS !== ""),
		// Whether a To do's report may ask for a photo (issue #1475), which only a worker that reads one writes beside
		// PI_REQUEST_TODO. `false` keeps the tool's schema and words byte for byte what they were.
		requestPhoto: parseRequestPhoto(env, "PI_REQUEST_PHOTO", env.PI_REQUEST_TODO === "1"),
		// Issue #1566: whether await_human_input also offers a set, several questions asked in one call and answered together,
		// which only a worker that reads one writes beside PI_REQUEST_FIELDS. `false` keeps the tool's schema and words byte for
		// byte what they were.
		requestQuestions: parseRequestQuestions(env, "PI_REQUEST_QUESTIONS", env.PI_REQUEST_FIELDS !== undefined && env.PI_REQUEST_FIELDS !== ""),
		// Issue #1568: whether await_human_input refuses a question a person settled on this item, unless the call says what changed,
		// which only a worker that reads `changed` writes beside PI_REQUEST_FIELDS. `false` keeps the tool byte for byte what it was.
		requestSettled: parseRequestSettled(env, "PI_REQUEST_SETTLED", env.PI_REQUEST_FIELDS !== undefined && env.PI_REQUEST_FIELDS !== ""),
		requestEgress: parseRequestEgress(env, "PI_REQUEST_EGRESS", env.PI_REQUEST_FIELDS !== undefined && env.PI_REQUEST_FIELDS !== ""),
		// Issue #1706: whether `await_human_input` offers `read`, the files a question rests on, which only a worker that reads them writes
		// beside PI_REQUEST_FIELDS.
		requestRead: parseRequestRead(env, "PI_REQUEST_READ", env.PI_REQUEST_FIELDS !== undefined && env.PI_REQUEST_FIELDS !== ""),
		// Issue #1743: whether a To do's step may be an object with its command, page or message, which only a worker that reads one
		// writes beside PI_REQUEST_TODO. `false` keeps the tool's schema and words byte for byte what they were.
		requestSteps: parseRequestSteps(env, "PI_REQUEST_STEPS", env.PI_REQUEST_TODO === "1"),
		// Issue #1745: whether a To do says what the run tried first, may name a site and may say what changed since a no, which only a worker
		// that reads all three writes beside PI_REQUEST_TODO.
		requestTried: parseRequestTried(env, "PI_REQUEST_TRIED", env.PI_REQUEST_TODO === "1"),
		// Issue #1704: whether both request tools also offer a table in a detail, which only a worker that reads one writes beside
		// PI_REQUEST_FIELDS. `false` keeps their schemas and words byte for byte what they were.
		requestTables: parseRequestTables(env, "PI_REQUEST_TABLES", env.PI_REQUEST_FIELDS !== undefined && env.PI_REQUEST_FIELDS !== ""),
		...parseApprovalEnv(env),
		// INT-CONTAINER-JOB-INPUTS (issue #644): the trigger's run.progress -- whether the job is offered the
		// report_progress tool. `false` (the default) is byte-identical to every job before the feature.
		reportProgress: parseReportProgress(env, "PI_REPORT_PROGRESS"),
		proposeNotes: parseProposeNotes(env),
		// Issue #1328: whether the job is offered view_propose, `1`, and whether its outbox is there for that alone, `only`.
		proposeViews: parseProposeViews(env, "PI_PROPOSE_VIEWS"),
		// Issue #1568: whether this job is offered `done_means`, on an issue whose finish line nobody wrote yet.
		doneMeans: parseDoneMeans(env, "PI_DONE_MEANS"),
		// Issue #1581: the commit of the default branch this job tests after a merge, or null for every other job.
		mainCheck: parseMainCheck(env, "PI_MAIN_CHECK"),
		mainParts: parseMainParts(env, "PI_MAIN_PARTS"),
		roadmapEdit: parseRoadmapEdit(env, "PI_ROADMAP_EDIT"),
		roadmapBoard: parseRoadmapEdit(env, "PI_ROADMAP_BOARD"),
		roadmapLists: parseRoadmapLists(env),
		// INT-CONTAINER-JOB-INPUTS (issue #645): the trigger's run.recover. `recover` runs the tools one at a time so
		// a crash leaves at most one call whose effect is unknown; `recovering` says this attempt resumes a checkpoint
		// transcript the worker staged as PI_SESSION_FILE after an infrastructure failure. Both `false` (the default)
		// are byte-identical to every job before the feature.
		...parseRecover(env),
		// INT-CONTAINER-JOB-INPUTS (issue #646): the trigger's run.steer -- whether the job reads the operator's and the
		// forge's messages from the read-only /inbox mount and hands them to the running agent (src/inbox.mjs). `false`
		// (the default) is byte-identical to every job before the feature.
		// Issue #686: on the stdin frame channel (`steerFrames`) a copying venue's job reads its messages as frames.
		steer: parseSteerForLayout(parseSteer(env, "PI_STEER"), layout, steerFrames === true),
		// INT-CONTAINER-JOB-INPUTS (issue #1567): whether a question may wait inside this container (question-wait.mjs), and
		// whether this container goes on from a transcript that slept in that wait. Both `false` (the default) are
		// byte-identical to every job before the feature.
		...parseQuestionPause(env, layout),
		// Issue #683: which file layout this container uses, `mounts` or `sandbox` (layout.mjs).
		layout,
		retry: {
			maxRetries: parsePositiveInt(env, "PI_RETRY_MAX", 2),
			baseDelayMs: parsePositiveInt(env, "PI_RETRY_BASE_MS", 2000),
		},
	};
}

function requireEnv(env, name) {
	const value = env[name];
	if (!value) throw configError(`missing required env: ${name}`);
	return value;
}

/** requireEnv's reading for a value that may be absent: unset or empty is null. */
function optionalEnv(env, name) {
	const value = env[name];
	return value ? value : null;
}

function parsePositiveInt(env, name, fallback) {
	const raw = env[name];
	if (raw === undefined || raw === "") {
		if (fallback !== undefined) return fallback;
		throw configError(`missing required env: ${name}`);
	}
	const n = Number.parseInt(raw, 10);
	if (!Number.isInteger(n) || n < 1 || String(n) !== String(raw).trim()) {
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want a positive integer)`);
	}
	return n;
}

/**
 * An OPTIONAL positive-int knob: an absent or empty var is `null` (the cap is disabled), not an
 * error. A present value is validated identically to parsePositiveInt -- a malformed cap is a
 * config error (exit 2), never a silently-ignored knob. This is the "unset means off" shape
 * parsePositiveInt cannot express, used by the optional PI_MAX_TOKENS budget.
 */
function parseOptionalPositiveInt(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return null;
	const n = Number.parseInt(raw, 10);
	if (!Number.isInteger(n) || n < 1 || String(n) !== String(raw).trim()) {
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want a positive integer)`);
	}
	return n;
}

/** The highest per-job cost cap the runner accepts: one million dollars, in micro-dollars. */
export const MAX_COST_MICROS_LIMIT = 1_000_000_000_000;

/**
 * Parse the per-job dollar cap (issue #501, INT-CONTAINER-RUNTIME-CONTRACT): an integer number of
 * micro-dollars from 0 to 1e12, or null when the variable is absent.
 *
 * Two departures from parseOptionalPositiveInt, both on purpose:
 *   - `0` is LEGAL. It is the cap a zero-rated local job runs under (#503 part 7): every call whose bound is
 *     0 passes, every priced call is refused. Reading 0 as "off" would turn the strictest cap into none.
 *   - An EMPTY value is a config error, not "unset". The worker omits the variable when there is no cap and
 *     never writes it empty, so an empty one is a template or hand-run mistake, and reading it as "no cap"
 *     would fail open on money. PI_MAX_TOKENS keeps its "empty is unset" reading for compatibility; a new
 *     money knob has no such history to honour.
 * Digits only, no sign, no exponent, no leading zero: `1e6` and `+5` are refused rather than coerced.
 */
// env-internal PI_MAX_COST_MICROS: the worker's own per-job input (INT-CONTAINER-RUNTIME-CONTRACT), derived from
// the operator's dollar settings; the container env is BUILT, never inherited, and `run.secrets` cannot bind it.
export function parseCostMicros(env, name) {
	const raw = env[name];
	if (raw === undefined) return null;
	if (!/^(?:0|[1-9][0-9]*)$/.test(raw)) {
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want an integer number of micro-dollars, 0 to ${MAX_COST_MICROS_LIMIT})`);
	}
	const n = Number(raw);
	if (!Number.isSafeInteger(n) || n > MAX_COST_MICROS_LIMIT) {
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want an integer number of micro-dollars, 0 to ${MAX_COST_MICROS_LIMIT})`);
	}
	return n;
}

/**
 * The model list of a resident that lists no models (issue #1136, INT-RESIDENT-RUNTIME-CONTRACT): every model is
 * unlisted, so the meter and the model guard (usage-meter.mjs) refuse every call, and the segment ends as
 * `resident-model-unlisted`. The ONE empty list either takes, by identity: any other empty list is still refused, since a
 * list that lost its entries to a template bug must say so, and the worker never writes an empty PI_ALLOWED_MODELS (the
 * parser below refuses one). The parser hands it over for `NO_MODELS_VALUE`, and parseRunnerEnv for a resident given no
 * list at all, so a resident is never unrestricted.
 */
export const NO_MODELS = Object.freeze([]);

/**
 * The one PI_ALLOWED_MODELS value that means no model at all (issue #1136): what the worker writes for a resident that
 * lists none (worker/src/resident-container.mjs `RESIDENT_NO_MODELS_VALUE`). The runner and every pi child's meter read
 * the list through the parser below, so a child the resident starts, which inherits the variable, is held to no model
 * as its parent is, rather than finding no list and running unrestricted. It cannot be a list entry: an entry needs its
 * `/`.
 */
export const NO_MODELS_VALUE = "none";

/**
 * Parse the allowed-model list (issue #502): comma-separated `provider/model` entries, each split at its
 * FIRST `/`, because a provider id carries no `/` while a model id may (`openrouter`'s `vendor/model`,
 * cloudflare's `@cf/vendor/model`). Returns null when the variable is absent (unrestricted).
 *
 * Strict, unlike PI_EXCLUDE_TOOLS, because this is an ALLOW list: anything this parser waves through
 * narrows or widens what the job may call. So:
 *   - an EMPTY value is a config error. The worker omits the variable for an unrestricted job; an empty
 *     list read as "unset" would fail open, and read as "nothing allowed" would refuse every call of a job
 *     whose operator meant something else. Neither guess is safe, so the runner refuses before any spend.
 *   - an empty segment (`a/b,,c/d`, a trailing comma) is refused rather than skipped: a list that lost an
 *     entry to a template bug must say so.
 *   - an entry with no `/`, an empty provider or model half, whitespace or a control character is refused.
 *     Matching is exact and case-sensitive at the guard, so a padded entry would silently match nothing.
 *   - the whole value `NO_MODELS_VALUE` is the list of no model at all (`NO_MODELS`, issue #1136), which the worker
 *     writes only for a resident that lists none; the worker's own reading of the deployment's list refuses it.
 * Entry text is echoed in the error: it is operator configuration, never payload, like PI_EXCLUDE_TOOLS.
 */
// The worker's own per-job input (INT-CONTAINER-RUNTIME-CONTRACT): the job's effective list, resolved from the trigger
// and the deployment's PI_ALLOWED_MODELS. No env-internal marker since issue #502, because .env.example documents the
// name (the worker's deployment default), like PI_PROVIDER. The container env is BUILT, never inherited, and neither
// `run.secrets` nor PI_FORWARD_ENV can set it.
export function parseAllowedModels(env, name) {
	const raw = env[name];
	if (raw === undefined) return null;
	if (raw === "") throw configError(`invalid ${name}: empty (omit it for an unrestricted job, or list provider/model entries)`);
	if (raw === NO_MODELS_VALUE) return NO_MODELS;
	return raw.split(",").map((entry) => {
		if (entry === "") throw configError(`invalid ${name}: an empty entry (a doubled or trailing comma)`);
		if (/[\s\u0000-\u001f\u007f]/.test(entry)) {
			throw configError(`invalid ${name} entry: ${JSON.stringify(entry)} (no whitespace or control characters)`);
		}
		const slash = entry.indexOf("/");
		if (slash <= 0 || slash === entry.length - 1) {
			throw configError(`invalid ${name} entry: ${JSON.stringify(entry)} (want provider/model)`);
		}
		return { provider: entry.slice(0, slash), model: entry.slice(slash + 1) };
	});
}

/**
 * Parse the overlay-extensions opt-OUT (REQ-GLOBAL-PI-OVERLAY). Unset, empty, and the legacy "1" all mean
 * LOAD; the exact string "0" is the only thing that disables. This mirrors the worker's
 * `globalExtensionsEnabled` exactly -- the two sides of the mount must read the same variable the same way,
 * and the runner cannot import from the worker (separate deployables), so the reading is duplicated here
 * the way parsePositiveInt already is.
 *
 * Any other value is a configError (exit 2, not retried) rather than a silent default. The worker only ever
 * emits "0" or nothing, so a third value here means a hand-run container or a worker-template regression --
 * precisely the case where guessing is worst. Guessing "load" would run extensions an operator believes
 * they disabled; guessing "disabled" would silently strip the setup a job's flow depends on and still exit
 * 0. Refusing is the only answer that cannot lie about which of the two happened.
 */
function parseAllowGlobalExtensions(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "" || raw === "1") return true;
	if (raw === "0") return false;
	throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "0" to disable the overlay's extensions, or leave it unset to load them)`);
}

// env-internal PI_AWAIT_INPUT: the worker's own per-job input (INT-CONTAINER-JOB-INPUTS), "1", "fresh" or absent.
// Strict for parseAllowGlobalExtensions' reason: a third value is a hand-run container or a worker regression,
// and guessing either way lies about whether the job can park. "1" is the resume mode (issue #625) and "fresh" the
// fresh one (issue #917), each by the contract's own table, so the two sides cannot spell a mode two ways.
function parseAskMode(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return null;
	for (const mode of QUESTION_MODES) if (raw === AWAIT_INPUT_ENV_VALUES[mode]) return mode;
	throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer await_human_input in resume mode, "fresh" in fresh mode, or leave it unset)`);
}

// env-internal PI_QUESTION_CHOICE: the worker's own per-job input (issue #1165), "1" or absent, written beside
// PI_AWAIT_INPUT by a worker that reads a `choice` question. A runner offers the option only then: an older worker's
// question file parser refuses an option it does not know, so a choice asked of it would be a question nobody sees.
// Strict for parseAskMode's reason, and refused without PI_AWAIT_INPUT: a job not armed to ask has no tool to offer it on.
function parseQuestionChoice(env, name, askMode) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer the choice option of await_human_input, or leave it unset)`);
	if (askMode === null) throw configError(`${name} is set but PI_AWAIT_INPUT is not: a job not armed to ask has no question to offer choices in`);
	return true;
}

// env-internal PI_REQUEST_FIELDS: the worker's own per-job input (issue #1238), the forge the job serves as JSON
// `{ kind, base, repo }`, or absent. A runner offers the request fields (priority, blocks, choices with their effect, a
// recommendation, details and links) on request_approval and await_human_input only then: an older worker's question file
// parser refuses a field it does not know, so a request sent to it would be a question nobody sees, and the forge is what
// a block's ref and a link are judged against. Strict for parseAskMode's reason: a value outside the shape is a hand-run
// container or a worker regression. Refused without PI_AWAIT_INPUT (gates arm it too) and without PI_QUESTION_CHOICE, which
// every worker that writes this one writes beside it, so a choice's effect always has a choice to sit on.
function parseRequestFields(env, name, askMode, questionChoice) {
	const raw = env[name];
	if (raw === undefined || raw === "") return null;
	let forge = null;
	try {
		const parsed = JSON.parse(raw);
		forge = requestForge(parsed);
		if (forge !== null && JSON.stringify(forge) !== JSON.stringify(parsed)) forge = null;
	} catch {
		forge = null;
	}
	if (forge === null) throw configError(`invalid ${name}: want the forge this job serves as JSON { kind, base, repo }, or leave it unset`);
	if (askMode === null) throw configError(`${name} is set but PI_AWAIT_INPUT is not: a job not armed to ask has no request to offer the fields on`);
	if (!questionChoice) throw configError(`${name} is set but PI_QUESTION_CHOICE is not: a worker that reads the request fields reads choices too`);
	return forge;
}

// env-internal PI_REQUEST_SUMMARY: the worker's own per-job input (issue #1356), "1" or absent. A runner offers a question's
// `summary` only then: a worker of an earlier release refuses a question's request with a key it does not know, so a
// summary sent to it would be a question nobody sees. Strict for parseAskMode's reason, and refused without
// PI_REQUEST_FIELDS, which every worker that writes this one writes beside it.
function parseRequestSummary(env, name, requestFields) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer a question's summary, or leave it unset)`);
	if (!requestFields) throw configError(`${name} is set but PI_REQUEST_FIELDS is not: a worker that reads a question's summary reads its request fields too`);
	return true;
}

// env-internal PI_REQUEST_IMAGES: the worker's own per-job input (issue #1405), "1" or absent. A runner offers `images` on a
// request's details only then: a worker of an earlier release refuses a detail with a key it does not know, and the request
// with it. Strict and refused alone for parseRequestSummary's reasons.
function parseRequestImages(env, name, requestFields) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer images in a request's details, or leave it unset)`);
	if (!requestFields) throw configError(`${name} is set but PI_REQUEST_FIELDS is not: a worker that reads a detail's images reads its request fields too`);
	return true;
}

// env-internal PI_REQUEST_TABLES: the worker's own per-job input (issue #1704), "1" or absent. A runner offers `table` in a request's
// details only then, for parseRequestImages' reason. Strict and refused alone for parseRequestSummary's reasons.
function parseRequestTables(env, name, requestFields) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer a table in a request's details, or leave it unset)`);
	if (!requestFields) throw configError(`${name} is set but PI_REQUEST_FIELDS is not: a worker that reads a table reads its request fields too`);
	return true;
}

// env-internal PI_REQUEST_TODO: the worker's own per-job input (issue #1470), "1" or absent. A runner offers a To do only then:
// a worker of an earlier release refuses a question file whose cue or options it does not know, so a To do sent to it would
// be one nobody sees. A flag of its own, never a key of PI_REQUEST_FIELDS, which an earlier runner reads strictly. Strict and
// refused alone for parseRequestSummary's reasons.
function parseRequestTodo(env, name, requestFields) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer a To do, or leave it unset)`);
	if (!requestFields) throw configError(`${name} is set but PI_REQUEST_FIELDS is not: a worker that reads a To do reads a question's request fields too`);
	return true;
}

// env-internal PI_REQUEST_PHOTO: the worker's own per-job input (issue #1475), "1" or absent. A runner offers a photo in a To do's
// report only then: a worker of an earlier release refuses a report with a part it does not know, so a To do sent to it would be
// one nobody sees. Strict and refused alone for parseRequestSummary's reasons.
function parseRequestPhoto(env, name, requestTodo) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer a photo in a To do's report, or leave it unset)`);
	if (!requestTodo) throw configError(`${name} is set but PI_REQUEST_TODO is not: a worker that reads a photo reads a To do too`);
	return true;
}

// env-internal PI_REQUEST_QUESTIONS: the worker's own per-job input (issue #1566), "1" or absent. A runner offers a set of
// questions only then: a worker of an earlier release refuses a request with a key it does not know, so a set sent to it would
// be one nobody sees. Strict and refused alone for parseRequestSummary's reasons.
function parseRequestQuestions(env, name, requestFields) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer a set of questions, or leave it unset)`);
	if (!requestFields) throw configError(`${name} is set but PI_REQUEST_FIELDS is not: a worker that reads a set of questions reads a question's request fields too`);
	return true;
}

// env-internal PI_REQUEST_SETTLED: the worker's own per-job input (issue #1568), "1" or absent. A runner refuses a settled question,
// and offers `changed`, only then: a worker of an earlier release refuses a request with a key it does not know. Strict and
// refused alone for parseRequestSummary's reasons.
function parseRequestSettled(env, name, requestFields) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to refuse what is settled, or leave it unset)`);
	if (!requestFields) throw configError(`${name} is set but PI_REQUEST_FIELDS is not: a worker that reads what changed since an answer reads a question's request fields too`);
	return true;
}

// env-internal PI_REQUEST_EGRESS: the worker's own per-job input (issue #1416), "1" or absent. A runner offers `egressHosts` only then:
// a worker of an earlier release refuses a request with a key it does not know. Strict and refused alone for parseRequestSummary's reasons.
function parseRequestEgress(env, name, requestFields) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer hosts to ask for, or leave it unset)`);
	if (!requestFields) throw configError(`${name} is set but PI_REQUEST_FIELDS is not: a worker that reads the hosts a question asks for reads a question's request fields too`);
	return true;
}

// env-internal PI_REQUEST_READ: the worker's own per-job input (issue #1706), "1" or absent. A runner offers `read` only then: a worker of
// an earlier release refuses a request with a key it does not know. Strict and refused alone for parseRequestSummary's reasons.
function parseRequestRead(env, name, requestFields) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer what a question rests on, or leave it unset)`);
	if (!requestFields) throw configError(`${name} is set but PI_REQUEST_FIELDS is not: a worker that reads what a question rests on reads a question's request fields too`);
	return true;
}

// env-internal PI_REQUEST_STEPS: the worker's own per-job input (issue #1743), "1" or absent. A runner offers a step that is an object only
// then: a worker of an earlier release takes a step for a line of text alone. Strict and refused alone for parseRequestSummary's reasons.
function parseRequestSteps(env, name, requestTodo) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer a step with its command, page or message, or leave it unset)`);
	if (!requestTodo) throw configError(`${name} is set but PI_REQUEST_TODO is not: a worker that reads such a step reads a To do too`);
	return true;
}

// env-internal PI_REQUEST_TRIED: the worker's own per-job input (issue #1745), "1" or absent. A runner offers what was tried only then: a
// worker of an earlier release refuses a To do with a key it does not know. Strict and refused alone for parseRequestSummary's reasons.
function parseRequestTried(env, name, requestTodo) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw !== "1") throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer what a To do was tried with first, or leave it unset)`);
	if (!requestTodo) throw configError(`${name} is set but PI_REQUEST_TODO is not: a worker that reads what was tried reads a To do too`);
	return true;
}

// env-internal PI_DONE_MEANS: the worker's own per-job input (issue #1568), "1" or absent. Strict for PI_REPORT_PROGRESS' reason.
function parseDoneMeans(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw === "1") return true;
	throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer done_means, or leave it unset)`);
}

// env-internal PI_MAIN_CHECK: the worker's own per-job input (issue #1581), the commit it tests or absent. Strict for the same reason.
function parseMainCheck(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return null;
	if (/^[0-9a-f]{40}$/.test(raw)) return raw;
	throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want the 40 characters of the commit this job tests, or leave it unset)`);
}

// env-internal PI_MAIN_PARTS: the worker's own per-job input (issue #1668), the parts of the project a test of main says a word of each, or absent.
// Strict for the same reason: a part this runner dropped would read as one the test did not try.
function parseMainParts(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return [];
	let parts;
	try { parts = JSON.parse(raw); } catch { parts = null; }
	const ok = Array.isArray(parts) && parts.length > 0 && parts.length <= 10
		&& parts.every((p) => p !== null && typeof p === "object" && Object.keys(p).sort().join() === "id,name" && /^[a-z0-9][a-z0-9-]{0,31}$/.test(p.id) && typeof p.name === "string" && p.name !== "" && p.name.length <= 40)
		&& new Set(parts.map((p) => p.id)).size === parts.length && new Set(parts.map((p) => p.name)).size === parts.length;
	if (!ok) throw configError(`invalid ${name} (want a list of at most 10 parts, each with its own id and name, or leave it unset)`);
	return parts;
}

// env-internal PI_PROPOSE_VIEWS: the worker's own per-job input (issue #1328): "1", "only" (a forge job, whose outbox exists for
// the proposal and offers no chaining), or absent. Strict for PI_REPORT_PROGRESS' reason.
function parseProposeViews(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return null;
	if (raw === "1" || raw === "only") return raw;
	throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" or "only" to offer view_propose, or leave it unset)`);
}

// env-internal PI_REPORT_PROGRESS: the worker's own per-job input (issue #644), "1" or absent. Strict for
// parseAskMode's reason: a third value is a hand-run container or a worker regression.
function parseReportProgress(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw === "1") return true;
	throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer report_progress, or leave it unset)`);
}

// env-internal PI_PROPOSE_NOTES: the worker's own per-job input (issue #1317): "1", "only" (a forge job, as PI_PROPOSE_VIEWS has it), or
// absent: offer note_propose. Strict for parseReportProgress' reason.
function parseProposeNotes(env) {
	const raw = env.PI_PROPOSE_NOTES;
	if (raw === undefined || raw === "") return null;
	if (raw === "1" || raw === "only") return raw;
	throw configError(`invalid PI_PROPOSE_NOTES: ${JSON.stringify(raw)} (want "1" or "only" to offer note_propose, or leave it unset)`);
}

// env-internal PI_ROADMAP_EDIT, PI_ROADMAP_BOARD: the worker's own per-job inputs (issue #1254), "1" or absent: offer
// roadmap_move, and with the second also roadmap_pin, roadmap_drive and the notPlanned lane (a worker of before 8 Dec
// sets only the first, and applies only moves to Now, Next and Later). Strict
// for parseReportProgress' reason.
function parseRoadmapEdit(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw === "1") return true;
	throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to offer the roadmap tools, or leave it unset)`);
}

// env-internal PI_ROADMAP_LISTS: the worker's own per-job input (a central list names the job's project), "1" or absent:
// roadmap_move and roadmap_pin take a `list` argument, a central list's id. Only beside both flags above, whose tools it
// widens: alone it names tools the job is not offered, a worker's bug refused before any spend. Strict for
// parseReportProgress' reason.
function parseRoadmapLists(env) {
	if (!parseRoadmapEdit(env, "PI_ROADMAP_LISTS")) return false;
	if (env.PI_ROADMAP_EDIT !== "1" || env.PI_ROADMAP_BOARD !== "1") throw configError("PI_ROADMAP_LISTS is set but PI_ROADMAP_EDIT and PI_ROADMAP_BOARD are not both \"1\": a job not offered the roadmap's board tools has no list argument to take");
	return true;
}

// env-internal PI_JOB_LAYOUT: the worker's own per-job input (issue #683), the name of a layout.mjs table row, or absent
// for `mounts`. Refused when it names no row: the paths every later read uses come from it.
function parseLayout(env) {
	const layout = layoutName(env);
	if (layout === null) throw configError(`invalid ${LAYOUT_ENV}: ${JSON.stringify(env.PI_JOB_LAYOUT)} (want one of: mounts, sandbox)`);
	return layout;
}

// A steered job on the sandbox layout has no inbox DIRECTORY to read (layout.mjs: a copying venue has no read-only
// mount). Since issue #686 it reads its messages as frames on stdin instead, and the worker sends PI_STEER there only
// beside PI_EXIT_AUTH=stdin-frames (`steerFrames`). One that arrives without it is a worker regression, refused rather
// than run with every message an operator sends waiting unread.
function parseSteerForLayout(steer, layout, steerFrames = false) {
	if (steer && layout === "sandbox" && !steerFrames) throw configError("invalid PI_STEER: the sandbox layout has no inbox to steer through without the stdin frame channel");
	return steer;
}

// env-internal PI_STEER: the worker's own per-job input (issue #646), "1" or absent. Strict for parseAskMode's
// reason: a third value is a hand-run container or a worker regression, and guessing "off" would drop every message an
// operator believes the run is reading.
function parseSteer(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw === "1") return true;
	throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to read the run's inbox, or leave it unset)`);
}

// env-internal PI_RECOVER, PI_RECOVERING: the worker's own per-job inputs (issue #645), "1" or absent. Strict for
// parseAskMode's reason. PI_RECOVERING is set only on a recovery attempt, beside PI_RECOVER and a staged checkpoint.
function parseRecoverFlag(env, name, meaning) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw === "1") return true;
	throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to ${meaning}, or leave it unset)`);
}

/**
 * The two recovery flags, and the combinations that cannot be a real job (issue #645). Each refusal is a worker
 * regression or a hand-run container, and each would otherwise run a recovery that lies about what it resumed:
 *   - PI_RECOVERING without PI_RECOVER: the interrupted attempt ran its tools in parallel, so more than one call may
 *     have been under way when it died, and the "only the first orphan can have started" reading recovery rests on
 *     does not hold for that transcript.
 *   - PI_RECOVERING without PI_SESSION_FILE: there is no checkpoint to resume, and the recovery prompt would tell
 *     the model the workspace matches a transcript it cannot see.
 *   - PI_RECOVERING with PI_COMMAND: a command job dispatches an extension handler, not a model turn, so there is
 *     no tool loop to resume and the recovery prompt would be fed to a command run as prose.
 * PI_SESSION_FILE and PI_COMMAND are read raw here rather than through their parsers so this stays one pure step;
 * their own parsers still validate their shapes. Each refusal carries the plain `config` reason, deliberately: a
 * reason of its own would be a new word in the run record's reason enum, which the worker owns, for a fault that
 * only a worker and image of different releases can produce.
 */
function parseRecover(env) {
	const recover = parseRecoverFlag(env, "PI_RECOVER", "run the job's tools one at a time so a crash can be recovered");
	const recovering = parseRecoverFlag(env, "PI_RECOVERING", "resume the staged checkpoint after a crash");
	if (recovering && !recover) throw configError("PI_RECOVERING is set but PI_RECOVER is not: the interrupted attempt did not run its tools one at a time");
	if (recovering && !env.PI_SESSION_FILE) throw configError("PI_RECOVERING is set but PI_SESSION_FILE is not: there is no checkpoint to resume");
	if (recovering && env.PI_COMMAND) throw configError("PI_RECOVERING is set on a command job (PI_COMMAND): a command run has no tool loop to resume");
	return { recover, recovering };
}

// env-internal PI_QUESTION_PAUSE, PI_WAKE: the worker's own per-job inputs (issue #1567), "1" or absent. Strict for parseAskMode's
// reason. A wait needs a question to wait on and the answer's mount, which the sandbox layout has none of; a wake needs a
// transcript to go on from, and is never a crash's recovery as well: that one answers the same open call with other words.
function parseQuestionPause(env, layout) {
	const questionPause = parseRecoverFlag(env, "PI_QUESTION_PAUSE", "let a question wait inside the container");
	const waking = parseRecoverFlag(env, "PI_WAKE", "go on from a transcript that slept in a question");
	if (questionPause && !env.PI_AWAIT_INPUT) throw configError("PI_QUESTION_PAUSE is set but PI_AWAIT_INPUT is not: a job not armed to ask has no question to wait on");
	if (questionPause && layout !== "mounts") throw configError("PI_QUESTION_PAUSE is set on a venue with no answer mount");
	if (waking && !questionPause) throw configError("PI_WAKE is set but PI_QUESTION_PAUSE is not: only a job that may wait can have slept");
	if (waking && !env.PI_SESSION_FILE) throw configError("PI_WAKE is set but PI_SESSION_FILE is not: there is no transcript to go on from");
	if (waking && env.PI_RECOVERING) throw configError("PI_WAKE and PI_RECOVERING are both set: a run goes on from a sleep or from a crash, never both");
	return { questionPause, waking };
}

/**
 * A job armed to park must have somewhere to keep the transcript it parks with (issue #625). The worker only
 * arms PI_AWAIT_INPUT beside run.resume, and refuses run.resume with no session store before any spend, so a
 * job here without PI_SESSION_FILE is a worker regression or a hand-run container. Refused, never run: a parked
 * run with no transcript is a question nobody can resume, ending as a clean exit 0.
 *
 * Issue #917: a fresh-mode job keeps no transcript, but it still needs the folder: the question file it hands the
 * worker is written beside PI_SESSION_FILE (the per-job session folder, which every venue brings back), and the worker
 * stages that folder for every fresh-mode job. Without it the question would be asked into nothing.
 */
export function assertAwaitInputHasSession({ awaitInput, askMode = null, sessionFile }) {
	if (awaitInput && !sessionFile) {
		if (askMode === "fresh") throw configError("PI_AWAIT_INPUT is fresh but PI_SESSION_FILE is not: the question file would have no folder to go in", "await-input-without-session");
		throw configError("PI_AWAIT_INPUT is set but PI_SESSION_FILE is not: a parked run would keep no transcript to resume", "await-input-without-session");
	}
}

/**
 * Parse a ":"-delimited list of staged pi package roots (INT-CONTAINER-JOB-INPUTS).
 *
 * Unset or empty is `[]` -- a deployment that staged no packages, or a trigger that opted out with
 * `run.packages: false`, is the normal state, not a misconfiguration. Every present entry must be an
 * ABSOLUTE path with no `..` segment, or it is a configError (exit 2, not retried).
 *
 * The validation lives HERE, before pi ever sees the value, because pi's own resolver gives no
 * second chance:
 *
 * - A local source that does not resolve is SKIPPED with no error and no diagnostic
 *   (package-manager resolveLocalExtensionSource: `if (!existsSync(resolved)) return;`). A typo
 *   therefore reads exactly like "this trigger staged nothing" -- clean exit 0, no tools.
 * - A RELATIVE entry is resolved against the process cwd, which is `/workspace` -- the adversarial
 *   clone. `PI_PACKAGES=packages/tools` would load an extension out of the checked-out branch, which
 *   is the entire trust boundary the runner exists to hold. Absolute-only closes that by construction,
 *   and rejecting `..` stops an entry from climbing out of the read-only staging mount.
 */
function parsePackagePaths(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return [];

	const paths = [];
	for (const entry of raw.split(":")) {
		// Empty segments are the shape a shell leaves behind ("a::b", a trailing ":"), not an error.
		if (entry === "") continue;
		if (!entry.startsWith("/")) {
			throw configError(`invalid ${name} entry: ${JSON.stringify(entry)} (want an absolute container path)`);
		}
		if (entry.split("/").includes("..")) {
			throw configError(`invalid ${name} entry: ${JSON.stringify(entry)} (must not contain a ".." segment)`);
		}
		paths.push(entry);
	}
	return paths;
}

/**
 * Parse the flow name the worker forwarded (issue #189). Unset or empty is `null` -- a job whose
 * trigger names no flow has nothing to verify, and that is the normal state for a bare run.task
 * cron job, not a misconfiguration.
 *
 * Deliberately NO charset validation here, unlike every sibling parser above. The value is used for
 * exactly two things -- name-equality against pi's loaded skill set and one log field -- and is
 * never interpolated into a path or a shell word, so a strange name cannot escape anything. Refusing
 * a shape the worker's own validator accepted (parseTriggers pins run.flow to a non-empty string,
 * nothing narrower) would mean an image upgrade starts failing jobs that ran yesterday, for a value
 * the operator's reviewed file has carried all along. The comparison simply misses and the miss is
 * reported, which is this variable's whole purpose.
 */
function parseFlowName(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return null;
	return raw;
}

/**
 * Parse the command a run.command trigger dispatches (issue #189). Unset or empty is `null` -- a
 * prompt job, the default. Unlike PI_FLOW this one IS validated, strictly, because the value is not
 * merely compared: run-job rebuilds the prompt as `/<value>` and hands it to session.prompt(), whose
 * dispatch grammar at the pin reads the command NAME up to the first space and passes EVERYTHING
 * after it -- including a newline and whatever follows -- as args. So:
 *   - a leading "/" is refused: the runner adds the slash, and accepting one here would make
 *     "//name" -- a prompt, silently, since no command named "/name" can register;
 *   - surrounding whitespace is refused rather than trimmed: a trailing space changes the args a
 *     handler receives, and normalizing here would make the container disagree with the reviewed
 *     file about what runs;
 *   - control characters are refused outright: a newline would smuggle a second line into what the
 *     operator reviewed as one command line.
 * All deterministic misconfigurations: configError, exit 2, never retried.
 */
function parseCommand(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return null;
	if (raw.startsWith("/")) {
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (no leading "/" -- the runner adds it)`);
	}
	if (raw !== raw.trim()) {
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (no surrounding whitespace)`);
	}
	// Every C0 control plus DEL, written as escapes so the source itself carries no control byte.
	if (/[\u0000-\u001f\u007f]/.test(raw)) {
		throw configError(`invalid ${name}: contains a control character (a newline or tab would change what dispatches)`);
	}
	return raw;
}

/**
 * Parse the tool denylist a run.excludeTools trigger carries (issue #291). Unset or empty is `[]` --
 * the full pinned default set, the default for every job.
 *
 * Shape only, deliberately: entries are returned VERBATIM (no trim, no membership check), because this
 * function promises purity and pi-freedom, and membership is the one check that needs the pinned
 * artifact -- it runs in run-job's pre-spend assert (tools.mjs), where a padded or misspelled entry
 * fails with the entry shown verbatim. One validator owns the grammar; a second normalizing pass here
 * would be a second place to disagree with the first (PI_COMMAND's own rule, one parser up).
 * Empty segments are skipped for parsePackagePaths' reason: they are the shape a shell leaves behind.
 */
// env-internal PI_EXCLUDE_TOOLS, PI_EXCLUDE_EXTENSIONS, PI_EXCLUDE_EXTENSION_TOOLS: the worker's own per-job inputs
// (INT-CONTAINER-JOB-INPUTS). The container env is BUILT, never inherited, and a trigger naming one in `run.secrets` is
// refused at load.
function parseExcludeTools(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return [];
	return raw.split(",").filter((entry) => entry !== "");
}

// env-internal PI_EXCLUDE_TOOLS_STRICT: the worker's own per-job input (INT-CONTAINER-JOB-INPUTS), set only where it knows a name
// that matches nothing can only be wrong. Refused beyond its one value, PI_REPORT_PROGRESS' rule: a typo here must not read as off.
function parseExcludeToolsStrict(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return false;
	if (raw === "1") return true;
	throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want "1" to stop a job on a tool name no staged package or overlay extension brought, or leave it unset)`);
}

// env-internal PI_COMMAND_SOURCE: the worker's own per-job input (INT-CONTAINER-JOB-INPUTS), set only for a command that writes a roadmap.
export function parseCommandSource(env, command) {
	const raw = env.PI_COMMAND_SOURCE;
	if (raw === undefined || raw === "") return false;
	if (raw !== "deployment") throw configError('invalid PI_COMMAND_SOURCE: want "deployment", or leave it unset');
	if (command === null) throw configError("PI_COMMAND_SOURCE is set on a job with no PI_COMMAND");
	return true;
}

/**
 * The command NAME inside a run.command string -- pi's own parse, verbatim (text to the first space,
 * dist/core/agent-session.js _tryExecuteExtensionCommand). Exported so run-job's pre-prompt
 * getCommand() verification and the tests read the string the same way pi will.
 */
export function commandName(command) {
	const spaceIndex = command.indexOf(" ");
	return spaceIndex === -1 ? command : command.slice(0, spaceIndex);
}

/**
 * Parse the persisted-session path (INT-SESSION-STORE-CONTRACT).
 *
 * Unset or empty is `null` -- the trigger did not arm `run.resume`, which is the default. A present
 * value must be an ABSOLUTE container path with no `..` segment and must not live under `/workspace`,
 * or it is a configError (exit 2, not retried).
 *
 * The absolute-and-no-`..` rules are parsePackagePaths' rules for parsePackagePaths' reason: a relative
 * path resolves against the cwd, which is `/workspace` -- the adversarial clone.
 *
 * The `/workspace` exclusion is the one that is specific to this variable, and it is a narrowing rather
 * than a guard against anything we do today. The worker never points here; a worker-template bug that
 * did would put the transcript inside the worktree the agent commits from, one `git add -A` away from a
 * public pull request. Refusing the shape makes that unreachable rather than merely unlikely -- the same
 * move `--pull=never` makes one layer up.
 */
function parseSessionFile(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return null;
	if (!raw.startsWith("/")) {
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want an absolute container path)`);
	}
	if (raw.split("/").includes("..")) {
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (must not contain a ".." segment)`);
	}
	if (raw === LAYOUT.workspace || raw.startsWith(`${LAYOUT.workspace}/`)) {
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (must not be under ${LAYOUT.workspace} -- the transcript would land in the worktree the agent commits from)`);
	}
	return raw;
}

/**
 * Assert the /session mount actually landed, before any spend.
 *
 * Separate from parseRunnerEnv for assertPackagePathsExist's reason: parseRunnerEnv promises to be PURE.
 * Collaborators are injected so this is unit-testable without a container.
 *
 * The file MUST exist, and that is not a quirk -- the host stages it, always, as a 0-byte file even on a
 * cold start (INT-SESSION-STORE-CONTRACT). So absence does not mean "nothing to resume"; it means the
 * bind mount did not land. Distinguishing those two is the entire value of the check, and it is the same
 * inference assertPackagePathsExist makes about an unmounted package root.
 *
 * The writability probe earns its place separately. `createAgentSession` appends a thinking-level entry
 * BEFORE the first prompt, so a uid mismatch on the mount surfaces as an EACCES thrown from inside pi --
 * which classifyThrow files as exit 1, retryable, for a fault no retry can fix. Probing here turns that
 * into a readable pre-spend exit 2 naming the path.
 */
export function assertSessionMountReady(sessionFile, { fileExists = existsSync, checkWritable = defaultCheckWritable, accessCode = defaultAccessCode, uid = process.getuid?.() } = {}) {
	if (!sessionFile) return;
	// `existsSync` answers false for a file it may not LOOK at, so a 0700 /session owned by another uid would
	// read as "did not land" and send the operator hunting for a mount that is there (issue #341). Asked first,
	// by the directory's own access code, so the two faults name themselves.
	if (DENIED.has(accessCode(dirname(sessionFile), constants.X_OK))) {
		throw configError(`session mount is not accessible to the job user (uid ${uid}): ${dirname(sessionFile)} (PI_SESSION_FILE)`);
	}
	if (!fileExists(sessionFile)) {
		throw configError(`session mount did not land: ${sessionFile} (PI_SESSION_FILE)`);
	}
	try {
		checkWritable(dirname(sessionFile));
	} catch (err) {
		throw configError(`session mount is not writable: ${dirname(sessionFile)} (PI_SESSION_FILE): ${err?.message}`);
	}
}

function defaultCheckWritable(dir) {
	accessSync(dir, constants.W_OK);
}

/** The error code `access(2)` answers for `path` and `mode`, or null when allowed. Never throws. */
function defaultAccessCode(path, mode) {
	try {
		accessSync(path, mode);
		return null;
	} catch (err) {
		return err?.code ?? "UNKNOWN";
	}
}

// The two codes that mean "this uid may not", as opposed to "not there". Nothing else refuses: an ENOENT is the
// caller's own concern, and an unexpected code is left to the read that follows, which fails loudly on its own.
const DENIED = new Set(["EACCES", "EPERM"]);

/**
 * Assert the job user can read its own inputs, before any spend (issue #341, INT-RUNNER-EXIT-CODE-PROTOCOL).
 *
 * On a daemon that enforces bind-mount ownership, the host's per-job dir is a 0700 `mkdtemp` owned by the
 * worker, so a job user with any other uid cannot even traverse `/job`. Without this check that surfaces three
 * different ways, none of them honest: a prompt job reports "missing job input" (existsSync answers false for a
 * file it may not look at), a COMMAND job never reads prompt.md at all, and the loader existsSync-gates
 * `/job/trigger-skills`, so the job's own skills silently vanish and the job spends anyway.
 *
 * Every job runs it, prompt or command, over `/job` and the operator's overlay at `/opt/pi-global` (the loader
 * existsSync-gates the overlay too, so an untraversable one would drop the operator's models and skills without a
 * word). An absent dir is not this check's business: `/job`'s absence is the prompt read's fault to name, and an
 * absent overlay is simply not configured, which also keeps the image's own "missing job input" contract steps
 * meaningful.
 */
export function assertJobInputsReadable(dirs, { accessCode = defaultAccessCode, uid = process.getuid?.() } = {}) {
	for (const dir of [dirs].flat()) {
		if (DENIED.has(accessCode(dir, constants.R_OK | constants.X_OK))) {
			throw configError(`job inputs are not readable by the job user (uid ${uid}): ${dir}`, "job-inputs-unreadable");
		}
	}
}

/**
 * Read the prompt, naming WHY it could not be read.
 *
 * A missing prompt file is a worker bug (it failed to write /job inputs), not infra -- the same job would fail
 * identically on retry, so it is config, exit 2. An unreadable one is the uid fault `assertJobInputsReadable`
 * exists for, reached here when the directory is traversable but the file is not; it carries the same reason.
 */
export function readPrompt(path, { readFile = (p) => readFileSync(p, "utf8"), uid = process.getuid?.() } = {}) {
	try {
		return readFile(path);
	} catch (err) {
		if (err?.code === "ENOENT") throw configError(`missing job input: ${path}`);
		if (DENIED.has(err?.code)) {
			throw configError(`job inputs are not readable by the job user (uid ${uid}): ${path}`, "job-inputs-unreadable");
		}
		throw err;
	}
}

// Mount roots a HOME must never sit under: pi writes auth.json and every CLI writes its caches into HOME, and a
// HOME inside a mount lands them in the operator's folder, the job inputs or the transcript store.
export const HOME_FORBIDDEN_ROOTS = Object.freeze([LAYOUT.workspace, LAYOUT.job, LAYOUT.outbox, LAYOUT.session, LAYOUT.artifacts]);

/**
 * The advisory lines a job's mounts earn, as `[event, fields]` pairs for the caller to log (issue #341).
 *
 * ADVISORY, never an exit: each describes a job that runs today and may be doing exactly what its trigger wants
 * (a read-only review of a folder the job user cannot write is a legitimate job). What they buy is that the
 * reason a write later fails is already in the log, instead of an EACCES from deep inside a tool.
 *
 *   - `workspace_not_writable` / `outbox_not_writable`: the mount exists and this uid may not write it.
 *   - `home_not_writable` / `agent_dir_not_writable`: pi swallows the auth-lock failure (measured: a job with HOME=/
 *     still reaches "no configured auth"), so an unwritable HOME or `~/.pi/agent` otherwise shows up only as a
 *     playwright, npm or gh failure later, or a credential that is never saved.
 *   - `home_under_mount`: HOME inside a mount root. Podman gives a `--user` with no passwd entry HOME=/workspace
 *     (measured), which would put auth.json into the operator's repository as an untracked file.
 *
 * Fields carry paths and the uid only, never content.
 */
export function mountAdvisories({ env = process.env, uid = process.getuid?.(), accessCode = defaultAccessCode } = {}) {
	// The env, not a `home` default: a default parameter cannot express "HOME is unset", which is a case this names.
	// env-internal HOME: the container's own home, set by the image's passwd entry or on the command line beside `--user`;
	// read here only to report whether it is usable, never chosen.
	const home = env.HOME;
	const out = [];
	for (const [path, event] of [[LAYOUT.workspace, "workspace_not_writable"], [LAYOUT.outbox, "outbox_not_writable"]]) {
		const code = accessCode(path, constants.W_OK);
		if (code !== null && code !== "ENOENT") out.push([event, { path, uid, code }]);
	}
	if (typeof home === "string" && home !== "") {
		if (HOME_FORBIDDEN_ROOTS.some((root) => home === root || home.startsWith(`${root}/`))) {
			out.push(["home_under_mount", { home, uid }]);
		}
		const code = accessCode(home, constants.W_OK);
		if (code !== null) out.push(["home_not_writable", { home, uid, code }]);
		// The one dir pi writes its credentials into. A writable HOME with a root-owned agent dir under it is the exact
		// case pi's swallowed lock failure hides; absent is fine, pi creates it.
		const agentDir = `${home.replace(/\/+$/, "")}/.pi/agent`;
		const agentCode = accessCode(agentDir, constants.W_OK);
		if (agentCode !== null && agentCode !== "ENOENT") out.push(["agent_dir_not_writable", { path: agentDir, uid, code: agentCode }]);
	} else {
		out.push(["home_not_writable", { home: home ?? null, uid, code: "UNSET" }]);
	}
	return out;
}

/**
 * Assert every staged package root is actually present on disk.
 *
 * Separate from parseRunnerEnv on purpose: parseRunnerEnv promises to be PURE, and this touches the
 * filesystem. `fileExists` is injected so the check is unit-testable without a container.
 *
 * This is the only thing that turns a mount failure into a visible failure. The SDK will not tell
 * you: pi skips an absent local package source silently (no error, no diagnostic), and the one error
 * it does raise lands in `extensionsResult.errors`, which nothing reads -- and which already carries
 * an entry for `/job/pi/extensions` on EVERY job, so it can never be surfaced wholesale. A job whose
 * packages never mounted would otherwise run to a clean exit 0 without the tools its flow was
 * written for, and report success for work it could not have done.
 */
export function assertPackagePathsExist(paths, { fileExists = existsSync, accessCode = defaultAccessCode, uid = process.getuid?.() } = {}) {
	for (const path of paths) {
		// Asked before existence, for the same reason as the session assert: `existsSync` answers false for a path
		// this uid may not look at, which would name a mounted package as never mounted (issue #341).
		if (DENIED.has(accessCode(path, constants.X_OK))) {
			throw configError(`staged package path is not readable by the job user (uid ${uid}): ${path} (PI_PACKAGES)`, "job-inputs-unreadable");
		}
		if (!fileExists(path)) {
			throw configError(`staged package path does not exist: ${path} (PI_PACKAGES)`);
		}
	}
}

/**
 * Force pi's offline mode on for this process (INT-SDK-SESSION-OPTIONS).
 *
 * Offline is a property of the RUNNER, not of its caller. The worker sets PI_OFFLINE=1 on every job
 * today, but a hand-run container, a debugging `docker run`, or a future worker regression must not
 * be able to re-arm pi's job-time-install path: with offline off, an unresolved package source is a
 * live `npm install` from inside the job, against a network the job's own input can influence, at
 * agent runtime. Setting it here means the guarantee cannot be dropped by whoever starts us.
 *
 * Idempotent, and only ever tightens: an env that already says exactly "1" is left untouched.
 * Anything else -- unset, "0", "true", "yes" -- is overwritten with "1". pi's own
 * isOfflineModeEnabled accepts "true"/"yes" too, but writing the canonical "1" keeps the value we
 * assert on and the value pi reads identical.
 */
// env-internal PI_OFFLINE: the worker sets it on the container and this function then forces it, so it
// states what the sandbox already is rather than choosing it. Reserved by name, so `run.secrets` cannot bind it.
export function enforceOfflineMode(env = process.env) {
	if (env.PI_OFFLINE === "1") return;
	env.PI_OFFLINE = "1";
}

/**
 * The SettingsManager.inMemory() object every job runs on (INT-SDK-SESSION-OPTIONS), one spelling for
 * run-job.mjs and for the loopback tests that must run pi the way the runner does.
 *
 * - `retry` pins pi's own retry settings rather than inheriting `maxRetries ?? 3`: an upstream default
 *   change would silently move our spend (CONST-PI-VERSION-PINNED's reasoning, applied to a default).
 *   `maxAgentDelayMs` is pinned to 60000, pi 0.99.1's own default (pi-ai utils/retry.js
 *   DEFAULT_MAX_AGENT_RETRY_DELAY_MS), for the same reason: it is new since 0.80.7, it caps the backoff
 *   pi sleeps between agent retries (retryDelayMs: min(base * 2^(n-1), maxAgentDelayMs)), and at 0.80.7
 *   there was no cap at all. At the runner's defaults (PI_RETRY_MAX 2, PI_RETRY_BASE_MS 2000) the delays
 *   are 2 s and 4 s and the cap never binds; it binds only once base * 2^(n-1) passes 60 s. Placed BEFORE
 *   the spread so a future PI_RETRY_* knob for it would win.
 * - `cacheWarming: "off"`: pi 0.86.0 made "streaming" the default, which re-sends the cached prefix with
 *   maxTokens 1 during long tool runs, for up to an hour, as extra PAID requests the turn budget never
 *   sees, and pi 1.5.2's default, "idle", also warms between agent runs. A job pays for its turns, not for
 *   keeping a cache warm between them.
 *
 * No telemetry key: pi 1.7.0 removed install telemetry, its `enableInstallTelemetry` setting and `PI_TELEMETRY`
 * (issue #1119), and with them the switch that also kept pi's attribution headers off. Those are kept off by the
 * meter's runtime wrapper now (usage-meter.mjs, withoutAttribution).
 *
 * inMemory() writes to the GLOBAL scope of a storage with no project file, so a serviced project's
 * .pi/settings.json cannot override any of these spend controls.
 */
export function jobSettings(retry) {
	return {
		retry: { enabled: true, maxAgentDelayMs: 60_000, ...retry },
		cacheWarming: "off",
	};
}

/**
 * Issue #1843: the agent of this job where it is not pi, or null. What such a job can't have is refused here as well, by name: the worker refused it before it spent anything, and a runner that dropped it in silence would
 * leave out what somebody asked for.
 */
export const OTHER_AGENTS = Object.freeze(["antigravity"]);
function parseAgent(env, { resident, layout }) {
	// env-internal PI_AGENT: the worker's own per-job input, absent for pi.
	const agent = env.PI_AGENT;
	if (agent === undefined) return null;
	if (!OTHER_AGENTS.includes(agent)) throw configError("PI_AGENT names an agent this image has no adapter for");
	if (resident || layout !== "mounts") throw configError("a job of another agent runs in a container of its own on this machine");
	for (const name of ["PI_COMMAND", "PI_COMMAND_SOURCE", "PI_PACKAGES", "PI_STEER", "PI_RECOVER", "PI_RECOVERING", "PI_QUESTION_PAUSE", "PI_FORK_ENTRY", "PI_MAX_COST_MICROS", "PI_ALLOWED_MODELS", "PI_SUBSCRIPTION_ALLOWANCE_MICROS", "PI_SUBSCRIPTION_AUTH"]) if (env[name] !== undefined && env[name] !== "") throw configError(`${name} is set, which a job of ${agent} can't have`);
	return agent;
}

export const THINKING_LEVELS = Object.freeze(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

/** Worker-owned inputs only; a partial request must never silently become an ordinary resumed job. */
export function parseForkEnv(env) {
	// env-internal PI_FORK_ENTRY: worker-selected entry in the staged transcript.
	const entry = env.PI_FORK_ENTRY;
	// env-internal PI_FORK_POSITION: worker-selected before/at boundary.
	const position = env.PI_FORK_POSITION;
	// env-internal PI_THINKING_LEVEL: per-job reasoning override, never deployment configuration.
	const thinkingLevel = env.PI_THINKING_LEVEL;
	if (thinkingLevel !== undefined && !THINKING_LEVELS.includes(thinkingLevel)) throw configError("invalid PI_THINKING_LEVEL");
	const runThinkingLevel = parseRunThinkingLevel(env);
	// One level per job: the worker writes a fork's or a trigger's, never both, so both is a request this runner cannot
	// read one way. REJECTED: letting either win, which would run a level nobody can tell was chosen.
	if (thinkingLevel !== undefined && runThinkingLevel !== null) throw configError("PI_THINKING_LEVEL and PI_RUN_THINKING_LEVEL cannot both be set");
	if (entry === undefined && position === undefined) return { fork: null, thinkingLevel: thinkingLevel ?? null, runThinkingLevel };
	if (typeof entry !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(entry)) throw configError("invalid PI_FORK_ENTRY");
	if (position !== "before" && position !== "at") throw configError("invalid PI_FORK_POSITION");
	if (!env.PI_SESSION_FILE || env.PI_COMMAND || env.PI_RECOVERING) throw configError("fork requires a staged session and cannot be a command or recovery job");
	return { fork: { entry, position }, thinkingLevel: thinkingLevel ?? null, runThinkingLevel };
}

/**
 * Issue #1409: a trigger's `run.thinkingLevel`, or null. A REQUEST, unlike a fork's PI_THINKING_LEVEL: the session runs at
 * pi's `clampThinkingLevel(model, level)` for the model this attempt runs (the nearest level it has, searching up first),
 * so a fallback model that lacks the level runs at its nearest one rather than refusing the job. The capability
 * `runThinkingLevel` declares that this runner reads it.
 */
export function parseRunThinkingLevel(env) {
	// env-internal PI_RUN_THINKING_LEVEL: the worker's own per-job input, from the trigger's run.thinkingLevel; the container env is BUILT, never inherited, and `run.secrets` cannot bind it.
	const level = env.PI_RUN_THINKING_LEVEL;
	if (level === undefined) return null;
	if (!THINKING_LEVELS.includes(level)) throw configError("invalid PI_RUN_THINKING_LEVEL");
	return level;
}
