/**
 * Worker configuration, from the environment. Validated and fail-loud: a misconfigured worker
 * should refuse to start with a clear message, not launch and fail per-job.
 *
 * Errors are tagged `piDispatchConfig` so the CLI/entry can print them cleanly and exit non-zero.
 */

import { chmodSync, existsSync, lstatSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import { delimiter, isAbsolute, posix, relative, resolve, sep } from "node:path";
import { modelRelayPort, modelRelaySetting } from "./model-relay-contract.mjs";
import { SESSION_KEY_PATTERN } from "./session-key.mjs";
import { DEFAULT_BACKEND, OPENSHELL_BACKENDS, OPENSHELL_BIND_BACKEND, backendRefusals, parseBackendFloor, parseBackendList } from "./backends.mjs";
import { egressArmed, egressProxyName } from "./egress.mjs";
import { MINTED_TOKEN_VARS, RECEIVER_ONLY_VARS } from "./forges.mjs";
import { BUILD_CACHE_KEEP_HOURS, BUILD_CACHE_KEEP_MAX_HOURS, DISK_CRITICAL_GB, DISK_CRITICAL_PERCENT, DISK_GB_MAX, DISK_LOW_GB, DISK_LOW_PERCENT, DISK_PERCENT_MAX } from "./disk-marks.mjs";
import { SWEEP_INTERVAL_HOURS, SWEEP_INTERVAL_MAX_HOURS } from "./retention-sweep.mjs";
import { ARTIFACTS_RETENTION_DAYS_DEFAULT, LOG_RETENTION_DAYS_DEFAULT, RUN_MIRROR_MAX_RUNS_DEFAULT, RUN_MIRROR_MAX_RUNS_MAX, RUN_MIRROR_MAX_RUNS_MIN } from "./retention.mjs";
import { DOCTOR_INTERVAL_HOURS, DOCTOR_INTERVAL_MAX_HOURS } from "./doctor-spawner.mjs";
import { parseRenewableProfiles, parseSecretBundleProfiles, parseSecretProfiles } from "./secret-profiles.mjs";
import { WAIT_AFTER_MAX_DEFAULT_MS, WAIT_INTERVAL_FLOOR_MS, parseWaitProfiles } from "./wait-for.mjs";
import { parseHealthProbes } from "./health-profiles.mjs";
import { DEFERRED_START_MAX_DEFAULT_MS } from "./deferred-start.mjs";
import { FAULT_FIRST_TRY_MINUTES_DEFAULT, FAULT_RUNS_DEFAULT, FAULT_TRY_EVERY_MINUTES_DEFAULT } from "./fault-judge.mjs";
import { LOCK_WAIT_MAX_DEFAULT_MS } from "./named-locks.mjs";
import { imageRefProblem } from "./image-ref.mjs";
import { jobSizeDefaults, parseCpus, parseMemory } from "./job-size.mjs";
import { hostBudgetSettings } from "./host-budget.mjs";
import { CONTAINER_ENV_NAMES, KEYLESS_ENV_NAME, RUNNER_ENV_NAMES, forwardedEnvNames, isWorkerPrefixedEnvName } from "./reserved-env.mjs";
import { JOB_IDLE_MINUTES_DEFAULT, JOB_IDLE_MINUTES_MAX, JOB_MINUTES_MAX, JOB_STALL_MINUTES_DEFAULT } from "./job-limits.mjs";
import { modelIdProblem, modelListProblem, providerIdProblem } from "./model-ref.mjs";
import { DEFAULT_MAX_TURNS, NO_LIMIT, isNoLimit } from "./no-limit.mjs";
import { goalsLookCap, stepsDraftCap, taskDraftCap, taskDraftPicturesCap } from "./task-draft-cap.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

export { WORKER_NAME_RE };
import { DOLLAR_ENV_NAMES, DOLLAR_WINDOW_KEYS, checkDollarInvariant, optionalUsdMicros } from "./money.mjs";

/**
 * The VALKEY_URL the worker uses when none is set. ONE constant (issue #503's review): doctor judges the model endpoints
 * file against this port too, and a doctor that read an unset VALKEY_URL as "no queue port" passed an endpoint on 6379
 * that the worker refuses. valkey-endpoint.mjs re-exports it.
 */
export const DEFAULT_VALKEY_URL = "redis://127.0.0.1:6379";
/** The model a job runs on when nothing names one (`PI_MODEL` unset): one copy, for `loadConfig` and doctor. */
export const DEFAULT_MODEL = "claude-sonnet-5-5";
/** The provider a job runs on when nothing names one (`PI_PROVIDER` unset). */
export const DEFAULT_PROVIDER = "anthropic";

export function configError(message) {
	const error = new Error(message);
	error.piDispatchConfig = true;
	return error;
}

// The chain caps' DEFAULTS, exported (issue #54) so the admin's read-model can state them without a
// second literal to drift and without calling loadConfig, whose GitHub-auth validation throws on
// problems unrelated to a path read (the documented reason resolvePaths never calls it). The env
// OVERRIDES stay right here in loadConfig; only the defaults are shared.
export const CHAIN_DEPTH_MAX_DEFAULT = 1; // DES-JOB-OUTBOX-CHAINING; 0 = chaining kill-switch (fail-closed)
export const CHAIN_MAX_PER_JOB_DEFAULT = 2; // INT-OUTBOX-CONTRACT: max request-<n>.json collected per parent

/** Issue #1362: the folders this machine's own scripts may live in, each absolute, for the failure script's reason below. */
export function scriptRootsOf(raw) {
	const roots = delimitedList(raw);
	for (const root of roots) if (!isAbsolute(root)) throw configError(`invalid PI_SCRIPT_ROOTS: ${JSON.stringify(root)} (want absolute folders)`);
	return roots;
}

// The failure hook's command (issue #288). Unset/blank -> null (the feature is off). Set -> one
// ABSOLUTE path, verbatim; a relative path refuses at boot, because resolving it against a service
// manager's working directory would make the hook fire or vanish depending on who started the worker.
// `isAbsolute` is the PLATFORM's: on Windows it accepts `C:\...` where the posix one would refuse it,
// and that half is only testable on Windows itself -- the same only-runnable-there caveat this file
// already records for the drive-letter split below.
export const parseOnFailure = (raw) => hookPath("PI_ON_FAILURE", raw);
/** Issue #1326: the script that hears when a person is needed, by the failure hook's rule. */
export const parseOnNeedsPerson = (raw) => hookPath("PI_ON_NEEDS_PERSON", raw);
/** Issue #1778: where Google's own agent is on this machine, so the worker can ask it how full its limits are. A whole path: a service has a PATH of its own, and a folder of a repository must never answer. */
export const parseAntigravityBin = (raw) => hookPath("PI_ANTIGRAVITY_BIN", raw);
function hookPath(name, raw) {
	if (raw === undefined || raw === "") return null;
	if (typeof raw !== "string" || !isAbsolute(raw)) {
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want an absolute path to one executable)`);
	}
	return raw;
}

// `max` is optional and defaults to no upper bound, which is the convention `optionalBoundedInt` below
// already documents -- so every existing caller is unchanged by its arrival.
// Issue #1293 (PR 4): exported, with the parses below, for the registry of keys (env-registry.mjs), which judges a value
// the console would write by the parse the worker boots with rather than by a copy of it.
export function boundedInt(env, name, fallback, min, want, max = undefined) {
	const raw = env[name];
	if (raw === undefined || raw === "") {
		if (fallback !== undefined) return fallback;
		throw configError(`missing required env: ${name}`);
	}
	const n = Number.parseInt(raw, 10);
	if (!Number.isInteger(n) || n < min || (max !== undefined && n > max) || String(n) !== String(raw).trim()) {
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want ${want})`);
	}
	return n;
}

export function positiveInt(env, name, fallback) {
	return boundedInt(env, name, fallback, 1, "a positive integer");
}

/**
 * `PI_MAX_TURNS` (issue #1456): a positive whole number, or `none` for no turn limit. Unset or empty is the default, which
 * is a limit: nobody lifts one by leaving a line empty. Exported for the registry of keys, so a browser's edit is judged
 * by this parse.
 */
export function maxTurnsFrom(env) {
	const raw = env.PI_MAX_TURNS;
	if (typeof raw === "string" && isNoLimit(raw.trim())) return NO_LIMIT;
	return boundedInt(env, "PI_MAX_TURNS", DEFAULT_MAX_TURNS, 1, "a positive integer, or none for no turn limit");
}

// min=0: accepts 0 (a sentinel, e.g. "keep forever" for log retention), still rejects negatives and non-integers.
// Exported for the poller's POLL_CATCHUP_MINUTES (issue #880), whose 0 is a sentinel too: one parse, one message.
export function nonNegativeInt(env, name, fallback, max = undefined) {
	return boundedInt(env, name, fallback, 0, max === undefined ? "a non-negative integer" : `an integer 0-${max}`, max);
}

// An OPTIONAL bounded int: an unset or empty var is `null` (the feature it gates is disabled), a present
// one is validated in `[min, max]` (max undefined = no upper bound) and otherwise a config error. Unlike
// `boundedInt`, absence is a first-class "off", not a fallback default -- used by the optional week/month
// spend ceilings and the soft-hold band, which default to disabled rather than to a number.
export function optionalBoundedInt(env, name, min, max) {
	const raw = env[name];
	if (raw === undefined || raw === "") return null;
	const n = Number.parseInt(raw, 10);
	const inRange = Number.isInteger(n) && n >= min && (max === undefined || n <= max) && String(n) === String(raw).trim();
	if (!inRange) {
		const want = max === undefined ? `an integer >= ${min}` : `an integer ${min}-${max}`;
		throw configError(`invalid ${name}: ${JSON.stringify(raw)} (want ${want})`);
	}
	return n;
}

// Split a PATH-style list on the OS path delimiter (`;` on Windows, `:` elsewhere) so a Windows
// drive-letter colon is not mistaken for a separator. Trims, drops empties. Entries are stored
// verbatim; downstream (task 3.1) realpaths them, so no posix normalisation happens here.
export function delimitedList(raw) {
	return (raw ?? "")
		.split(delimiter)
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

// PI_FORWARD_ENV, with the token names the worker itself owns refused at boot. env-allowlist.mjs sets
// them from the per-job mint; forwarding one from the host would silently swap which credential every job
// spends, so this fails loud here rather than per-job.
//
// Derived from the forge table rather than written out, because this list and the mint that writes those
// names have to agree and used to be two hand-maintained lists twenty lines apart in different files. A
// forge added to the mint but missed here is not refused -- so an operator could forward a long-lived host
// token under that name into every container of every forge, with nothing failing and nothing logged.
// `forges.mjs` derives both from one row, and `env-allowlist.test.mjs` binds them.

/**
 * Names the WORKER holds that must never reach a job container, for a different reason than the minted
 * ones above: nothing overrides them, they simply do not belong in there.
 *
 * `GITHUB_APP_PRIVATE_KEY` is the App's signing key. It mints installation tokens for every repository
 * the App is installed on, with no expiry of its own -- so forwarding it hands an agent that is reading
 * adversarial issue text something strictly worse than the per-job token the whole of
 * `CONST-TOKEN-SCOPED-PER-JOB` exists to bound. This became reachable the moment the key could be an
 * environment value at all (issue #208); before that, `PI_FORWARD_ENV` could only have carried the PATH.
 *
 * `GITHUB_APP_PRIVATE_KEY_PATH` is deliberately NOT here: a path string with no mount behind it is inert
 * inside a container, and refusing harmless things is how a refusal stops being read.
 *
 * `VALKEY_PASSWORD` (issue #468) is the queue's password. Whoever holds it can read every queued job (its task text,
 * its repository), enqueue work this deployment's worker runs with its provider key and forge credentials, and delete
 * the queue: the very thing the password was added to keep from another account on the host, and so no more a job
 * container's than theirs.
 *
 * Kept separate from `MINTED_TOKEN_VARS`, which is defined as "every name any forge's mint can write"
 * and derived from the forge table. This is not that, and folding it in would make that definition a lie.
 */
export const WORKER_ONLY_SECRET_VARS = new Set(["GITHUB_APP_PRIVATE_KEY", "VALKEY_PASSWORD", "MERGE_APP_PRIVATE_KEY", "FORGEJO_MERGE_TOKEN", "GITLAB_MERGE_TOKEN"]);

/** Why each of `WORKER_ONLY_SECRET_VARS` stays in the worker, for the refusal that names it. */
const WORKER_ONLY_WHY = Object.freeze({
	GITHUB_APP_PRIVATE_KEY: "the App's signing key mints tokens for every repository the App is installed on",
	VALKEY_PASSWORD: "the queue's password lets whoever holds it read, enqueue and delete this deployment's jobs",
	MERGE_APP_PRIVATE_KEY: "the merge identity's signing key approves and merges pull requests wherever that App is installed (issue #834)",
	FORGEJO_MERGE_TOKEN: "Forgejo's merge identity, a repository admin, approves and merges pull requests (issue #1231)",
	GITLAB_MERGE_TOKEN: "GitLab's merge identity, a Maintainer, approves and merges merge requests (issue #1250)",
});

/**
 * The proxy variables the egress policy writes into the closed container env (REQ-EGRESS-ALLOWLIST).
 * Refused in `PI_FORWARD_ENV` only WHILE THE POLICY IS ARMED, and the conditionality is the point: with
 * no policy these are an ordinary operator escape hatch, and `docs/egress.md` still documents the manual
 * form that uses them. With a policy, a forwarded value would point every job at an operator's own proxy
 * instead of the one the worker attached to the network -- and it would read exactly like the control
 * working, which is the failure class this file already refuses for the minted token.
 */
export const EGRESS_ENV_VARS = new Set(["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_USE_ENV_PROXY"]);

export function forwardEnvList(raw, egressArmed = false) {
	const names = forwardedEnvNames(raw);
	const minted = names.filter((n) => MINTED_TOKEN_VARS.has(n));
	if (minted.length > 0) {
		throw configError(
			`PI_FORWARD_ENV must not forward ${minted.join(", ")} -- the worker mints a per-job token (CONST-TOKEN-SCOPED-PER-JOB) and a forwarded operator token would silently override it`,
		);
	}
	// OQ-043: a receiver-only credential (FORGEJO_PERMISSION_TOKEN) is an ADMIN account's token, kept apart from the job's
	// precisely so no job holds it. Forwarding it would undo that with one config line.
	const receiverOnly = names.filter((n) => RECEIVER_ONLY_VARS.has(n));
	if (receiverOnly.length > 0) {
		throw configError(
			`PI_FORWARD_ENV must not forward ${receiverOnly.join(", ")} -- only the receiver reads it, for the author gate's permission lookup, and it belongs to an account that is an admin of the repositories, which is exactly what a job must not hold (OQ-043)`,
		);
	}
	const workerOnly = names.filter((n) => WORKER_ONLY_SECRET_VARS.has(n));
	if (workerOnly.length > 0) {
		throw configError(
			`PI_FORWARD_ENV must not forward ${workerOnly.join(", ")} -- ${workerOnly.map((n) => WORKER_ONLY_WHY[n]).join("; ")}, and a job container is the last place it belongs (CONST-TOKEN-SCOPED-PER-JOB)`,
		);
	}
	// Issue #503: the keyless marker is the worker's to set, and only for a job whose provider is served by keyless
	// endpoints alone. Forwarded, it would make any provider whose models.json key is `$PI_DISPATCH_KEYLESS` look
	// configured, so it is refused whatever the egress policy.
	if (names.includes(KEYLESS_ENV_NAME)) {
		throw configError(`PI_FORWARD_ENV must not forward ${KEYLESS_ENV_NAME} -- the worker sets it itself, only for a job whose provider has every model on a keyless model endpoint (model-endpoints.json)`);
	}
	// Issue #502 (PR #536's review): every name the worker writes into a job's container itself. The forward loop runs
	// AFTER that write, so a forwarded host value REPLACES the per-job one: `PI_MODEL` or `PI_PROVIDER` would run a model
	// the pre-spend gates never checked, `PI_ALLOWED_MODELS` would swap a trigger's narrower list for the deployment's,
	// `PI_MAX_TURNS` would lift the turn limit. One rule over the whole closed set rather than a list of the ones that
	// happen to matter today. HOME is the one exception, and an old one: forwarding it is supported, the job-user path
	// overrides it beside `--user` and says so at boot (`forward_env_home_overridden`).
	// Issues #918 and #1264: and every variable under a prefix only the worker writes (`isWorkerPrefixedEnvName`): a private
	// endpoint's address, an MCP server's access token.
	const owned = names.filter((n) => (CONTAINER_ENV_NAMES.has(n) || isWorkerPrefixedEnvName(n)) && n !== "HOME" && n !== KEYLESS_ENV_NAME);
	if (owned.length > 0) {
		throw configError(`PI_FORWARD_ENV must not forward ${owned.join(", ")} -- the worker writes ${owned.length === 1 ? "it" : "them"} into every job's container itself, and a forwarded host value would replace the per-job one (a forwarded PI_MODEL runs a model the pre-spend checks never saw)`);
	}
	// Issue #500: the names the runner sets in its own environment for its descendants (RUNNER_ENV_NAMES). A forwarded
	// host value would sit in the runner's environment before the runner sets its own.
	const runnerOwned = names.filter((n) => RUNNER_ENV_NAMES.has(n));
	if (runnerOwned.length > 0) {
		throw configError(`PI_FORWARD_ENV must not forward ${runnerOwned.join(", ")} -- the job's runner sets ${runnerOwned.length === 1 ? "it" : "them"} inside the container for its own child processes, and a forwarded value would point their usage ledger at a directory nobody reads`);
	}
	const egress = egressArmed ? names.filter((n) => EGRESS_ENV_VARS.has(n)) : [];
	if (egress.length > 0) {
		throw configError(
			`PI_FORWARD_ENV must not forward ${egress.join(", ")} while the egress policy is armed -- it sets them itself, pointing at the proxy on this job's network, and a forwarded value would silently redirect every job while looking like the control working (REQ-EGRESS-ALLOWLIST). Set PI_EGRESS=0 to use your own proxy: docs/egress.md`,
		);
	}
	return names;
}

/**
 * `PI_MODEL` (issue #673): the deployment's default model, held to the one model-id rule every other source of a
 * job's model is (`modelIdProblem`: a trigger's `run.model`, the settings overlay, `pi-dispatch run --model`). The
 * run record writes whichever source won, and the console's runs filter accepts every id that rule does, so a run
 * on the env default is never one the console cannot find. Refused at boot, like every other knob here; doctor
 * fails the same row first. SET BUT EMPTY IS REFUSED, not read as unset: before #673 an empty value survived
 * `??` and every job ran on a model named "", and an `.env` line `PI_MODEL=` is more likely a template left
 * half-filled than a wish for the default. The value is never echoed. The original case is kept: pi resolves
 * ids exactly, and only the check lowercases.
 */
export function modelFrom(env) {
	const raw = env.PI_MODEL;
	if (raw === undefined) return DEFAULT_MODEL;
	const problem = modelIdProblem(raw);
	if (problem !== null) throw configError(`invalid PI_MODEL: it ${problem} (leave it unset for the default)`);
	return raw;
}

/** `PI_PROVIDER` (issue #673), by `modelFrom`'s rule against the provider shape. */
export function providerFrom(env) {
	const raw = env.PI_PROVIDER;
	if (raw === undefined) return DEFAULT_PROVIDER;
	const problem = providerIdProblem(raw);
	if (problem !== null) throw configError(`invalid PI_PROVIDER: it ${problem} (leave it unset for the default)`);
	return raw;
}

/**
 * PI_ALLOWED_MODELS (issue #502): the deployment's allowed-model list, comma-separated `provider/model`, the
 * grammar a trigger's `run.models` has (`modelListProblem`, model-ref.mjs), so a list means the same thing in
 * either place. A job's effective list is its trigger's, else this one, else none (unrestricted).
 *
 * ENV ONLY, and never a settings-overlay key, for the reason `run.image` resolves against env only: the overlay is
 * writable by a model-callable tool (`dispatch_set`), and a list a tool could widen is not a policy. Refused at boot
 * when malformed, like every other knob here. Unset or empty is unrestricted: an empty env var is how an `.env`
 * template says "not set", unlike an empty `run.models`, which a reviewed file only holds by mistake.
 *
 * NO WHITESPACE anywhere in the value (PR #536's lab review). The launchd and other non-systemd wrappers SOURCE the
 * `.env` with a shell, which reads `PI_ALLOWED_MODELS=a/b, c/d` as a one-off assignment followed by a command named
 * `c/d`: the variable is never set and every job runs unrestricted, with nothing failing. A worker that does see the
 * spaced value (systemd reads it whole) therefore refuses it rather than trimming it, so the same line cannot mean a
 * list on one host and no list on another. An empty segment between two commas is refused too, never skipped.
 */
export function allowedModelsFrom(env) {
	const raw = env.PI_ALLOWED_MODELS;
	if (raw === undefined || raw === "") return null;
	if (/\s/.test(raw)) throw configError("invalid PI_ALLOWED_MODELS: write the list with no spaces (a/b,c/d) -- a shell that sources .env cuts an unquoted value at the first space and leaves the variable unset, so jobs would run with no list");
	const list = raw.split(",");
	const problem = modelListProblem(list);
	if (problem !== null) throw configError(`invalid PI_ALLOWED_MODELS: the list ${problem}`);
	return list;
}

/**
 * `PI_OPTIONAL_MODELS` (issue #1847): the helper models (`run.auxiliaryModels`) a job on this machine may go without while their plan has no room
 * or their sign-in ended, or null. The same grammar and refusals as PI_ALLOWED_MODELS. A model that is no helper of a job counts for nothing there.
 */
export function optionalModelsFrom(env) {
	const raw = env.PI_OPTIONAL_MODELS;
	if (raw === undefined || raw === "") return null;
	if (/\s/.test(raw)) throw configError("invalid PI_OPTIONAL_MODELS: write the list with no spaces (a/b,c/d) -- a shell that sources .env cuts an unquoted value at the first space, so the list would be another one");
	const list = raw.split(",");
	const problem = modelListProblem(list);
	if (problem !== null) throw configError(`invalid PI_OPTIONAL_MODELS: the list ${problem}`);
	return list;
}

/** `PI_MERGE_GATE` (issue #834): absent, empty or `on` is on, `off` is off, anything else refuses the start. */
export function mergeGateSwitch(raw) {
	if (raw === undefined || raw === "" || raw === "on") return true;
	if (raw === "off") return false;
	throw configError("PI_MERGE_GATE must be on or off (absent is on)");
}

/** `PI_MODEL_RELAY` and `PI_MODEL_RELAY_PORT` (issue #1311): their one parse is the relay contract's; here a bad value prints as a config error. */
export function modelRelayFrom(env) {
	try {
		return { setting: modelRelaySetting(env.PI_MODEL_RELAY), port: modelRelayPort(env.PI_MODEL_RELAY_PORT) };
	} catch (error) {
		throw configError(error.message);
	}
}

/**
 * PI_EGRESS (REQ-EGRESS-ALLOWLIST). The parse itself lives in egress.mjs, because `doctor` and `up` read
 * the environment directly and three copies of one default is two chances to flip it in the wrong number
 * of places. Here it only gains the `piDispatchConfig` tag, so a bad value prints as a config error and
 * the worker refuses to boot rather than guessing a security posture.
 */
export function egressEnabled(env) {
	try {
		return egressArmed(env);
	} catch (error) {
		throw configError(error.message);
	}
}

/**
 * PI_BACKENDS and PI_BACKEND_FLOOR (issue #227). Both parse in `backends.mjs` for `egressEnabled`'s reason
 * directly above: `doctor` reads the environment itself, and three copies of one grammar is two chances to
 * disagree about what an operator's floor says. Here they gain the `piDispatchConfig` tag only.
 *
 * ENV-ONLY, never the overlay and never the deployment pointer, on `secretResolverRoots`' rule: a bound
 * that can be widened from the surface it bounds is not a bound. The pointer needs no edit to enforce it --
 * `POINTER_ENV_ALLOWLIST` is an ALLOWLIST (of the path and URL variables `resolvePaths` reads), so a
 * name absent from it is refused by omission, and a capability grant is never added to it.
 */
export function backendSet(env) {
	try {
		return parseBackendList(env.PI_BACKENDS);
	} catch (error) {
		throw configError(error.message);
	}
}

export function backendFloorOf(env) {
	try {
		return parseBackendFloor(env.PI_BACKEND_FLOOR);
	} catch (error) {
		throw configError(error.message);
	}
}

/**
 * The openshell venue's two settings (issue #684): `PI_OPENSHELL_ENGINE`, the gateway's compute driver whose CLI reads the
 * job image (`docker`, the default, or `podman`, the two v1 admits), and `PI_OPENSHELL_GATEWAY`, a registered gateway's
 * name (unset: the CLI's active one). Judged only while the venue is blessed, as doctor judges them, so a value left in
 * the env of a deployment that never chose the venue refuses nothing; while blessed a bad one stops the boot here rather
 * than every job at its start.
 *
 * Issue #686 part 3: both OpenShell venues share them (one gateway, one engine), so either name in PI_BACKENDS judges
 * them. Bind mode is refused on the Podman driver: it was measured on the Docker driver only, and a rootless Podman maps
 * the sandbox's uid away from the worker's, so a bind would be neither readable nor removable by the uid that owns it.
 */
export function openshellFrom(env, backends) {
	const engine = env.PI_OPENSHELL_ENGINE === undefined || env.PI_OPENSHELL_ENGINE === "" ? "docker" : env.PI_OPENSHELL_ENGINE;
	const gateway = env.PI_OPENSHELL_GATEWAY || null;
	if (!OPENSHELL_BACKENDS.some((name) => backends.includes(name))) return { engine, gateway };
	if (engine !== "docker" && engine !== "podman") throw configError(`PI_OPENSHELL_ENGINE must be docker or podman, the compute drivers the openshell venue admits (got ${JSON.stringify(engine)})`);
	if (gateway !== null && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(gateway)) throw configError("PI_OPENSHELL_GATEWAY must be a registered gateway's name (`openshell gateway list`), or unset for the CLI's active gateway");
	if (engine === "podman" && backends.includes(OPENSHELL_BIND_BACKEND)) throw configError(`PI_BACKENDS names ${OPENSHELL_BIND_BACKEND} with PI_OPENSHELL_ENGINE=podman: bind mode was measured on OpenShell's Docker driver only, and a rootless Podman maps the sandbox's uid away from the worker's, so its binds would not be the worker's to read or remove. Use the docker driver, or the copy venue (openshell)`);
	return { engine, gateway };
}

/**
 * THE BOOT REFUSAL. A deployment whose configuration needs something its backends cannot provide is refused
 * here, named backend by named property, rather than discovering it per job.
 *
 * The RULES live in `backends.mjs` as a pure function over an explicit backend list; this only re-tags them
 * so the CLI prints them cleanly, which is `egressEnabled`'s arrangement. That split is not tidiness: a
 * rule reachable only through `loadConfig` can only be exercised with backend names `parseBackendList`
 * accepts, and there is exactly one today, so three of these rules survived a mutation pass unprotected
 * while living here.
 */
function refuseBackendShortfall(config) {
	const [first] = backendRefusals(config);
	if (first) throw configError(first);
}

/**
 * The deployment's default job size (issue #596): `{ memMiB, cpuCenti, memSet, cpuSet }` from `PI_JOB_MEMORY` and
 * `PI_JOB_CPUS`, unset or empty meaning the built-in 4g and 2. A value the size parsers refuse (`job-size.mjs`) is a
 * config error naming the key and the rule, so a typo stops the worker at boot rather than every job at its start.
 */
export function jobSizeFrom(env) {
	try {
		return jobSizeDefaults(env);
	} catch (error) {
		throw configError(error.message);
	}
}

/**
 * The host budget's four settings (issue #596, phase 2): `PI_HOST_MEMORY_BUDGET`, `PI_HOST_CPU_BUDGET` (each `auto`, a
 * value or `off`) and `PI_HOST_RESERVE_MEMORY`, `PI_HOST_RESERVE_CPUS` (each `auto` or a value), judged against the
 * deployment's default job size so a budget below one default job is refused here. A bad value is a config error naming
 * the key and the rule, at boot (exit 2), never a refusal per job. ENV ONLY in this release, never the settings overlay:
 * a budget that moved under running jobs would strand the holds taken against the old one.
 */
export function hostBudgetFrom(env, jobSize = jobSizeFrom(env)) {
	try {
		return hostBudgetSettings(env, jobSize);
	} catch (error) {
		throw configError(error.message);
	}
}

/**
 * PI_JOB_IMAGE as the worker runs it (issue #471): unset or empty is pi-job:latest (`||`, so "" falls back), and any
 * other value is judged by the one image rule `run.image` is (`image-ref.mjs`). A refused value is a config error at
 * boot (exit 2), naming the key: before #471 a dash-leading value booted, and every job then handed the runtime a flag
 * where the image belongs, after its budget slot was reserved.
 */
export function jobImageFrom(env) {
	const image = env.PI_JOB_IMAGE || "pi-job:latest";
	const problem = imageRefProblem(image);
	if (problem) throw configError(`PI_JOB_IMAGE ${problem.reason} (got ${JSON.stringify(image)})`);
	return image;
}

// The operator's global pi overlay dir (REQ-GLOBAL-PI-OVERLAY). Unset/empty = feature off. When set it
// must EXIST at boot -- a typo pointing at nothing would silently drop the operator's whole setup on
// every job, so fail loud like every other config error rather than degrade to nothing. And it must be
// ABSOLUTE (PR #553's review): the value becomes the source of the job's `-v <dir>:/opt/pi-global:ro`, and a
// relative one is resolved differently by the worker and the container runtime (the worker against its own
// working directory; the runtime against the client's, or a bare name as a named volume or an error), so the
// job could mount another folder, or none, than the one the worker judged. Every relative value is refused.
function resolveGlobalPiDir(env, fileExists) {
	const dir = env.PI_GLOBAL_PI_DIR;
	if (dir === undefined || dir === "") return null;
	if (!isAbsolute(dir)) throw configError(`PI_GLOBAL_PI_DIR must be an absolute path (got ${JSON.stringify(dir)}): a relative value is resolved differently by the worker and the container runtime, so a job could mount another folder than the one the worker checks`);
	if (!fileExists(dir)) throw configError(`PI_GLOBAL_PI_DIR does not exist: ${dir}`);
	return dir;
}

/**
 * Does the overlay's `extensions/` dir load in job containers (REQ-GLOBAL-PI-OVERLAY)?
 *
 * ON by default. The operator vetted this code twice already -- once by having it in their own `~/.pi/agent`,
 * once by staging it into the overlay with `import-pi` -- so a third gate is friction, not safety, and the
 * setup they staged is the setup a job should get. `PI_GLOBAL_ALLOW_EXTENSIONS` survives only as the
 * opt-OUT: the exact string "0" disables them. Unset, empty, and the legacy "1" all mean LOAD, so an .env
 * that still carries the old arming flag keeps working and says the same thing it always did.
 *
 * Any OTHER value is a config error, not a default in either direction. The strict-parse discipline is
 * unchanged, but the thing it now defends against has flipped: under the old fail-closed reading a typo
 * degraded to "dormant", which was merely disappointing; now the damaging misreading is "the operator
 * believes they turned extensions off and they are still loading into every adversarial-input container".
 * `PI_GLOBAL_ALLOW_EXTENSIONS=false` must therefore refuse to boot rather than be quietly ignored. "0" is
 * the canonical opt-out because it is the exact inverse of the "1" already written in existing .env files
 * and matches the single-character discipline of PI_AUTH_FROM_PI=0 / PI_CAPTURE_JOB_LOGS=1.
 *
 * Exported so `doctor` reports the same reading the worker will boot with (it deliberately re-reads env
 * defaults rather than calling loadConfig, which throws on unrelated GitHub-auth problems).
 */
export function globalExtensionsEnabled(env) {
	const raw = env.PI_GLOBAL_ALLOW_EXTENSIONS;
	if (raw === undefined || raw === "" || raw === "1") return true;
	if (raw === "0") return false;
	throw configError(
		`invalid PI_GLOBAL_ALLOW_EXTENSIONS: ${JSON.stringify(raw)} (want "0" to disable the overlay's extensions, or leave it unset to load them)`,
	);
}

/**
 * Does the worker publish each running job's transcript to Valkey (issue #643, `DES-LIVE-TRANSCRIPT-STREAM`)?
 *
 * ON by default: watching a run is what the console and the panel are for, and what leaves the host is redacted,
 * capped at 2,000 entries and gone 24 hours after the run. `PI_LIVE_TRANSCRIPTS=0` is the opt-out, for a deployment
 * that must keep transcript text (PII: issue and tool text) off its Valkey. Strict, for `globalExtensionsEnabled`'s
 * reason: `PI_LIVE_TRANSCRIPTS=false` read as ON would be an operator believing PII stays on the host while it does
 * not, so any value but unset, empty, "1" or "0" refuses to boot.
 */
export function liveTranscriptsEnabled(env) {
	const raw = env.PI_LIVE_TRANSCRIPTS;
	if (raw === undefined || raw === "" || raw === "1") return true;
	if (raw === "0") return false;
	throw configError(`invalid PI_LIVE_TRANSCRIPTS: ${JSON.stringify(raw)} (want "0" to keep transcripts off Valkey, or leave it unset to publish them)`);
}

/**
 * Does the worker read each running job's progress from its transcript (issue #644, `DES-RUN-PROGRESS`)? Turns, steps,
 * the tool running and a declared phase, to the `run:progress:` key, the run record's `progress` and, where a trigger
 * opts in, the forge status comment. ON by default, like the live transcript. `PI_RUN_PROGRESS=0` turns all three off.
 * Strict, for `liveTranscriptsEnabled`'s reason: any value but unset, empty, "1" or "0" refuses to boot. Independent of
 * `PI_LIVE_TRANSCRIPTS`: with transcripts off and progress on, the file is still tailed and no transcript text is
 * published (the key carries a redacted phase name and note only, from a job that opted into `run.progress`).
 */
export function runProgressEnabled(env) {
	const raw = env.PI_RUN_PROGRESS;
	if (raw === undefined || raw === "" || raw === "1") return true;
	if (raw === "0") return false;
	throw configError(`invalid PI_RUN_PROGRESS: ${JSON.stringify(raw)} (want "0" to turn run progress off, or leave it unset to read it)`);
}

/**
 * Does this worker follow what became of its own forge runs' work (issue #1308, `REQ-RUN-OUTCOMES`)? Read by each worker for
 * its own runs. ON by default. Strict, for `runProgressEnabled`'s reason.
 */
export function outcomesEnabled(env) {
	const raw = env.PI_OUTCOMES;
	if (raw === undefined || raw === "" || raw === "1") return true;
	if (raw === "0") return false;
	throw configError(`invalid PI_OUTCOMES: ${JSON.stringify(raw)} (want "0" to stop following what became of this worker's runs, or leave it unset to follow them)`);
}

/**
 * Does this process write the job lifecycle feed (issue #1136, `INT-JOB-LIFECYCLE-FEED`)? The worker and the receiver
 * each read it for their own lines, so a host turns the feed off by setting it for both. ON by default. Strict, for
 * `runProgressEnabled`'s reason: any value but unset, empty, "1" or "0" refuses to boot.
 */
export function lifecycleFeedEnabled(env) {
	const raw = env.PI_LIFECYCLE_FEED;
	if (raw === undefined || raw === "" || raw === "1") return true;
	if (raw === "0") return false;
	throw configError(`invalid PI_LIFECYCLE_FEED: ${JSON.stringify(raw)} (want "0" to stop writing the job lifecycle feed, or leave it unset to write it)`);
}

// An older reader drops this event. Enable the shadow copy only after upgrading the resident hosts.
export function receiptMirrorEnabled(env) {
	const raw = env.PI_LIFECYCLE_RECEIPTS;
	if (raw === undefined || raw === "" || raw === "0") return false;
	if (raw !== "1" || !lifecycleFeedEnabled(env)) throw configError("PI_LIFECYCLE_RECEIPTS needs 0 or 1, and 1 needs the lifecycle feed enabled");
	return true;
}

/**
 * Does this worker answer the console's host requests (issue #1293, `INT-HOST-REQUESTS`)? ON by default; a host opts out
 * with `PI_HOST_REQUESTS=0` in its own `.env`, a key no browser path sets. Strict, for `lifecycleFeedEnabled`'s reason:
 * any value but unset, empty, "1" or "0" refuses to boot, so `false` is never read as on.
 */
export function hostRequestsEnabled(env) {
	const raw = env.PI_HOST_REQUESTS;
	if (raw === undefined || raw === "" || raw === "1") return true;
	if (raw === "0") return false;
	throw configError(`invalid PI_HOST_REQUESTS: ${JSON.stringify(raw)} (want "0" to take no host requests from the console, or leave it unset to take them)`);
}

/**
 * Parse the worker's config from `env` (default process.env). Every MONEY default is conservative:
 * spend controls (`PI_DAILY_CAP`, `PI_MAX_TURNS`) exist to bound money, so they default low, and a
 * cap of 0 would fail closed (budget.mjs refuses every job) rather than mean "unlimited". The turn limit is the one an
 * operator may lift, by a word of its own (`maxTurnsFrom`, issue #1456), never by a 0 or an empty value. The optional
 * week/month ceilings and the soft-hold band default to disabled (`null`) -- the mandatory daily cap is
 * always the primary money bound; the others are additive ceilings an operator opts into.
 *
 * The operator's OWN staged setup is the deliberate exception: `allowGlobalExtensions` defaults to ON
 * (REQ-GLOBAL-PI-OVERLAY). Staging is itself the vetting step, so the overlay an operator built is the
 * overlay their jobs get, and the knob is an opt-out. That relaxation stops there -- it never touches the
 * spend caps above, the per-job token scoping, or the admin-extension recursion block.
 */
export function loadConfig(env = process.env, { fileExists = existsSync } = {}) {
	const model = modelFrom(env); // an exact model version, not a moving alias; deterministic per CONST-PI-VERSION-PINNED. Shape-checked (#673)
	// #227. Hoisted above the object because `defaultBackend` INDEXES `backends`, and a property cannot read
	// a sibling of the literal it is in. (Calling the parser twice would be harmless -- `egressEnabled` is
	// called twice a few properties down for the same reason -- so this is about the index, not the throw.)
	const backends = backendSet(env);
	const backendFloor = backendFloorOf(env);
	// Issue #761: hoisted for the same reason, `consoleAuditRetentionDays` inherits it when its own key is unset.
	const logRetentionDays = nonNegativeInt(env, "PI_LOG_RETENTION_DAYS", LOG_RETENTION_DAYS_DEFAULT); // 0 = keep forever
	const config = {
		valkeyUrl: env.VALKEY_URL ?? DEFAULT_VALKEY_URL,
		// Issue #57. What this machine calls itself: the key of its registry row, the `host` on every log
		// line and run record, and the BullMQ worker name. Always populated -- a deployment that declares
		// nothing still has an identity, which is what lets a fleet of two be TOLD APART before anyone has
		// configured anything. `workerNameDeclared` is kept separately because "the operator named this
		// machine" and "we read the hostname" are different facts, and a later slice gates a host-visible
		// side effect on the first rather than the second.
		workerName: workerName(env),
		workerNameDeclared: Boolean(env.PI_WORKER_NAME),
		concurrency: positiveInt(env, "PI_CONCURRENCY", 3), // DES-CONCURRENCY-3
		dailyCap: positiveInt(env, "PI_DAILY_CAP", 25), // bounds container STARTS per day (money)
		weeklyCap: optionalBoundedInt(env, "PI_WEEKLY_CAP", 1), // REQ-SPEND-CAPS-MULTI-WINDOW; null = weekly window disabled
		monthlyCap: optionalBoundedInt(env, "PI_MONTHLY_CAP", 1), // null = monthly window disabled
		softHoldPct: optionalBoundedInt(env, "PI_SOFT_HOLD_PCT", 1, 99), // null = soft-hold band disabled
		provider: providerFrom(env),
		model,
		maxTurns: maxTurnsFrom(env), // pi has no turn limit; we impose one, unless a person wrote none (issue #1456)
		// Issue #888 (REQ-JOB-ACTIVITY-LIMITS): a running job's limits, in whole minutes. Idle: next to nothing happened and nothing
		// was waited on. Stall: the agent took no step, however busy the container (0 turns it off). Max: a wall-clock
		// ceiling, unset by default. A trigger's run.idleTimeoutMinutes, run.stallTimeoutMinutes and run.maxMinutes take
		// precedence (job-limits.mjs `effectiveJobLimits` says how).
		jobIdleMinutes: boundedInt(env, "PI_JOB_IDLE_MINUTES", JOB_IDLE_MINUTES_DEFAULT, 1, `an integer 1-${JOB_IDLE_MINUTES_MAX}`, JOB_IDLE_MINUTES_MAX),
		jobStallMinutes: nonNegativeInt(env, "PI_JOB_STALL_MINUTES", JOB_STALL_MINUTES_DEFAULT, JOB_MINUTES_MAX),
		jobMaxMinutes: optionalBoundedInt(env, "PI_JOB_MAX_MINUTES", 1, JOB_MINUTES_MAX),
		allowedModels: allowedModelsFrom(env), // issue #502: the deployment's allowed-model list; null = unrestricted. ENV ONLY, never the settings overlay
		maxTokens: optionalBoundedInt(env, "PI_MAX_TOKENS", 1), // issue #25; null = per-job token budget disabled (lagging in-run backstop)
		dailyTokenCap: optionalBoundedInt(env, "PI_DAILY_TOKEN_CAP", 1), // issue #25; null = daily token counter disabled (check-AFTER, host-side)
		// Issue #501. The dollar settings, each an operator's decimal (`"2.50"`) kept AS WRITTEN once it parses, so
		// the overlay and env carry one kind of value and `effectiveJobOf` converts both to micro-dollars the same
		// way. Unset or empty is null: no per-job cap, no window. The cross-key rule is below, after the object is
		// built.
		maxCostUsd: usdSetting(env, "PI_MAX_COST_USD"),
		dailyCostUsd: usdSetting(env, "PI_DAILY_COST_USD"),
		weeklyCostUsd: usdSetting(env, "PI_WEEKLY_COST_USD"),
		monthlyCostUsd: usdSetting(env, "PI_MONTHLY_COST_USD"),
		// Issue #596: the deployment's default job size (`PI_JOB_MEMORY`, `PI_JOB_CPUS`; 4g and 2 when unset), refused here at
		// boot (exit 2) naming the key, never at a job. A project row's size overrides it (INT-SCOPED-LIMITS-FILE-CONTRACT).
		// The VALIDATION is this field's job; nothing reads its value. The pickup resolves each job's size from the same two
		// settings (`jobSizeEnv`, start.mjs) with the same parser, so a value that got past here cannot be read otherwise.
		jobSize: jobSizeFrom(env),
		// Issue #596, phase 2: the host budget's settings (`hostBudgetFrom`), refused here at boot naming the key. The worker
		// builds its one budget from them (start.mjs), and doctor reads them with the same function.
		hostBudget: hostBudgetFrom(env),
		jobImage: jobImageFrom(env), // || (not ??) so an empty string falls back; "" is falsy and would throw inside buildDockerRunArgs AFTER a budget slot was reserved
		globalPiDir: resolveGlobalPiDir(env, fileExists), // REQ-GLOBAL-PI-OVERLAY: operator's ~/.pi/agent subset, :ro-mounted; null = off
		allowGlobalExtensions: globalExtensionsEnabled(env), // REQ-GLOBAL-PI-OVERLAY: ON unless PI_GLOBAL_ALLOW_EXTENSIONS=0
		// REQ-EGRESS-ALLOWLIST. `egress` gates the whole feature; `egressProxy` names the component the
		// per-job network is built around. Read BEFORE forwardEnv below, because the forward list's refusal
		// of the proxy variables is conditional on it.
		egress: egressEnabled(env),
		// #227. The blessed set and the minimum every member of it must declare. The default set is the one
		// name every existing deployment is already running, so an operator who has never heard of either
		// variable gets exactly what they had.
		backends,
		backendFloor,
		// The FIRST blessed name, which is what a deployment means by "the one my jobs run on unless a
		// trigger says otherwise". `parseBackendList` never returns empty, so the fallback is belt-and-braces
		// against a future edit rather than a reachable branch today.
		defaultBackend: backends[0] ?? DEFAULT_BACKEND,
		egressProxy: egressProxyName(env), // one derivation, shared with the panel's sandbox (#277)
		forwardEnv: forwardEnvList(env.PI_FORWARD_ENV, egressEnabled(env)), // extra host var NAMES to forward (e.g. a custom provider's key); explicit allowlist, GitHub token names refused
		authFromPi: env.PI_AUTH_FROM_PI !== "0", // ON by default: use the key in ~/.pi/agent/auth.json when the env has none (api-key only). PI_AUTH_FROM_PI=0 forces env-only.
		authConnectionsFile: env.PI_AUTH_CONNECTIONS_FILE ? resolve(env.PI_AUTH_CONNECTIONS_FILE) : null,
		authStoreDir: env.PI_AUTH_STORE_DIR ? resolve(env.PI_AUTH_STORE_DIR) : null,
		// Issue #1008: the quota reserve, a whole percent 1-99 of a Claude subscription window. At or above it only jobs of
		// triggers with run.quotaReserve start on a connection this host owns; the rest wait (subscription-runtime.mjs).
		// Unset or empty is off. ENV ONLY, read on the owner host, like the connection policy it narrows.
		quotaReservePercent: optionalBoundedInt(env, "PI_QUOTA_RESERVE_PERCENT", 1, 99),
		optionalModels: optionalModelsFrom(env), // issue #1847: the helpers a job may go without here; an automation's own list wins
		// Issue #834: the deployment's switch for the merge gate, on unless PI_MERGE_GATE=off. Off, no gate is queued and a
		// queued one records `stop-switch`. Any other value refuses the start: a typo must not leave the gate on unseen.
		mergeGate: mergeGateSwitch(env.PI_MERGE_GATE),
		// Issue #1311: whether this machine's jobs get a relay token instead of the model key, and where the relay listens.
		modelRelay: modelRelayFrom(env),
		// Issue #1358: what one draft of a task may spend, in micros; 0 turns drafts off (task-draft-cap.mjs).
		taskDraftCapMicros: taskDraftCap(env),
		taskDraftPicturesCapMicros: taskDraftPicturesCap(env),
		stepsDraftCapMicros: stepsDraftCap(env),
		goalsLookCapMicros: goalsLookCap(env),
		jobsDir: jobsDirPath(env),
		// Issue #1136: the residents' host folders (`PI_RESIDENTS_DIR`), one 0700 folder per resident holding its heartbeat,
		// its feed copy and a writer's credential drop; and the largest size an entry may ask for. Refused at boot naming the
		// key (`residentsDirRefusingOverlap`, `residentMaxFrom`).
		residentsDir: residentsDirRefusingOverlap(env),
		residentMax: residentMaxFrom(env),
		// REQ-RESURRECTABLE-SANDBOX. `||` (not `??`) so an empty string falls back, matching logsDir.
		sandboxDir: env.PI_SANDBOX_DIR || defaultSandboxDir(env),
		// Whether an operator chose it: a chosen folder that is not there may be on a disk that is not mounted (`keptRuns`).
		sandboxDirSet: Boolean(env.PI_SANDBOX_DIR),
		// Hours a finished run's directory stays re-openable. NOTE THE SENTINEL, which is the OPPOSITE of
		// logRetentionDays' and sessionsTtlDays': 0 means the feature is OFF (nothing is retained, cleanup
		// is the `rm` it always was), NOT keep-forever. There is deliberately no keep-forever value -- a
		// full repository clone per run with no ceiling is a disk bomb, and `--pin` exists for the one run
		// worth keeping longer, bounded by sandboxPinDays.
		sandboxRetentionHours: nonNegativeInt(env, "PI_SANDBOX_RETENTION_HOURS", 24),
		sandboxPinDays: nonNegativeInt(env, "PI_SANDBOX_PIN_DAYS", 7), // `--pin` extends to now + this, never to forever
		sandboxIdleMinutes: nonNegativeInt(env, "PI_SANDBOX_IDLE_MINUTES", 30), // bash's own TMOUT inside a sandbox; 0 = no idle logout
		// Issue #920 (REQ-FORGE-JOB-ARTIFACTS): what a forge job leaves in /artifacts, kept here after the job. The store,
		// `||` like the sandbox's, so an empty string falls back. A count of 0 turns the feature off: no folder is made or
		// mounted and the agent is not told of one. Each bound is a ceiling, so a value past it refuses to boot naming the
		// key rather than keep more than the operator meant. The per-file cap is never above the per-run one.
		artifactsDir: artifactsDirPath(env),
		artifactsMaxFiles: nonNegativeInt(env, "PI_ARTIFACTS_MAX_FILES", 20, 200),
		artifactsMaxFileMb: boundedInt(env, "PI_ARTIFACTS_MAX_FILE_MB", 10, 1, "an integer 1-1024", 1024),
		artifactsMaxRunMb: boundedInt(env, "PI_ARTIFACTS_MAX_RUN_MB", 25, 1, "an integer 1-4096", 4096),
		// Days a run's files stay; 0 keeps them (the log retention's sentinel, NOT the sandbox's "off").
		artifactsRetentionDays: nonNegativeInt(env, "PI_ARTIFACTS_RETENTION_DAYS", ARTIFACTS_RETENTION_DAYS_DEFAULT),
		// Issue #920, part 3: the console's address as a reviewer reaches it, for the link in a run's artifacts comment.
		consolePublicUrl: consolePublicUrlOf(env),
		triggersFile: env.PI_TRIGGERS_FILE ?? null, // DES-CRON-VIA-BULLMQ-SCHEDULER: unified triggers file; null = cron disabled for the worker (it selects on.type:"cron")
		pauseWindowsFile: pauseWindowsFilePath(env), // REQ-SCOPED-PAUSE-WINDOWS: per-folder/repo timed pause; null = no scoped pauses
		privateEndpointsFile: privateEndpointsFilePath(env), // issue #918: the declared private endpoints (INT-PRIVATE-ENDPOINTS-FILE-CONTRACT); null = private-endpoints.json in the deployment folder, and a missing default file declares none
		modelEndpointsFile: modelEndpointsFilePath(env), // issue #503: the declared model endpoints (INT-MODEL-ENDPOINTS-FILE-CONTRACT); null = model-endpoints.json in the deployment folder, and a missing default file declares none
		envelopeFile: envelopeFilePath(env), // issue #504: the allocation envelope (INT-ENVELOPE-FILE-CONTRACT); null = no envelope and no delegation anywhere
		projectsFile: projectsFilePath(env), // issue #499: named groups of repos and folders (INT-PROJECTS-FILE-CONTRACT); null = no projects, and every record's project is null
		scopedLimitsFile: scopedLimitsFilePath(env), // issue #242: per-scope run caps + concurrency (INT-SCOPED-LIMITS-FILE-CONTRACT); null = none. The one-job-per-folder mutex for local jobs is code, not configuration, and holds regardless
		schedulerStallMax: positiveInt(env, "PI_SCHEDULER_STALL_MAX", 2), // CONST-RETRY-INFRA-ONLY: per-scheduler stall backstop; positiveInt rejects <1 so a 0 threshold fails closed
		logsDir: logsDirPath(env), // || (not ??) inside logsDirPath, so an empty string falls back to the default
		settingsFile: settingsFilePath(env), // || (not ??) inside settingsFilePath, so an empty string falls back; INT-CONFIG-OVERLAY-CONTRACT
		captureJobLogs: env.PI_CAPTURE_JOB_LOGS === "1", // no-pii-in-logs: raw job-log capture is opt-in; anything but "1" is off
		liveTranscripts: liveTranscriptsEnabled(env), // issue #643: the live transcript stream, ON unless PI_LIVE_TRANSCRIPTS=0
		runProgress: runProgressEnabled(env), // issue #644: run progress (key, record field, status comment), ON unless PI_RUN_PROGRESS=0
		lifecycleReceipts: receiptMirrorEnabled(env),
		outcomes: outcomesEnabled(env), // issue #1308: what became of each forge run's work, ON unless PI_OUTCOMES=0
		lifecycleFeed: lifecycleFeedEnabled(env), // issue #1136: the job lifecycle feed in the logs folder, ON unless PI_LIFECYCLE_FEED=0
		hostRequests: hostRequestsEnabled(env), // issue #1293: answer the console's host requests, ON unless PI_HOST_REQUESTS=0
		logRetentionDays,
		// Issue #761: the console audit trail's own retention (`console-audit/` month files), so that shortening the run
		// history for privacy does not shorten the security trail with it. Unset or empty INHERITS `logRetentionDays`,
		// 0 included (keep forever), which is exactly what every release before this one did; "0" keeps forever; any other
		// non-negative integer is days; anything else refuses to boot naming the key. The worker reads it because the worker
		// runs the sweep (start.mjs `makeConsoleAuditReaper`); the console never reaps. Not a `PI_CONSOLE_*` key the console
		// reads (doctor's `CONSOLE_ENV_KEYS`): setting only this one must not make doctor think a console exists here.
		consoleAuditRetentionDays: nonNegativeInt(env, "PI_CONSOLE_AUDIT_RETENTION_DAYS", logRetentionDays),
		// Issue #761: how many runs the shared run index (`runs:index`) keeps. Every writer trims the shared index to its
		// OWN cap, so in a fleet the lowest setting wins, and each trim raises the fleet's horizon (`runs:horizon`) so a
		// reader sees the cut rather than idle time. Bounded both ways (retention.mjs says why): a value out of bounds, or
		// not a plain integer, refuses to boot naming the key; unset or empty is the default.
		runMirrorMaxRuns: boundedInt(env, "PI_RUN_MIRROR_MAX_RUNS", RUN_MIRROR_MAX_RUNS_DEFAULT, RUN_MIRROR_MAX_RUNS_MIN, `an integer ${RUN_MIRROR_MAX_RUNS_MIN}-${RUN_MIRROR_MAX_RUNS_MAX}`, RUN_MIRROR_MAX_RUNS_MAX),
		// issue #292, OQ-007: how often the three host-side retention sweeps re-run while the worker is up.
		// 0 = BOOT-ONLY, which is byte-identical to every version before this one -- start.mjs does not even
		// CONSTRUCT the sweep at 0, so no timer, no closer and no second invocation of any reaper is reachable.
		// The ceiling is enforced because setInterval clamps a delay past 2^31-1 ms to 1ms (see
		// SWEEP_INTERVAL_MAX_HOURS); a hot loop over the filesystem is a worse failure than a slow sweep.
		sweepIntervalHours: nonNegativeInt(env, "PI_SWEEP_INTERVAL_HOURS", SWEEP_INTERVAL_HOURS, SWEEP_INTERVAL_MAX_HOURS),
		// Issue #1422: the machine's own disk (disk-guard.mjs). Each mark is off at 0%, and its GB, 0 for none, stand where they
		// are less; neither waits for the sweep above.
		diskLowPercent: nonNegativeInt(env, "PI_DISK_LOW_PERCENT", DISK_LOW_PERCENT, DISK_PERCENT_MAX),
		diskLowGb: nonNegativeInt(env, "PI_DISK_LOW_GB", DISK_LOW_GB, DISK_GB_MAX),
		diskCriticalPercent: nonNegativeInt(env, "PI_DISK_CRITICAL_PERCENT", DISK_CRITICAL_PERCENT, DISK_PERCENT_MAX),
		diskCriticalGb: nonNegativeInt(env, "PI_DISK_CRITICAL_GB", DISK_CRITICAL_GB, DISK_GB_MAX),
		buildCacheKeepHours: boundedInt(env, "PI_BUILD_CACHE_KEEP_HOURS", BUILD_CACHE_KEEP_HOURS, 1, `an integer 1-${BUILD_CACHE_KEEP_MAX_HOURS}`, BUILD_CACHE_KEEP_MAX_HOURS),
		// Issue #712: how often the worker runs `pi-dispatch doctor --publish` as a child (the first run shortly after boot).
		// 0 = never, and start.mjs then constructs nothing; capped for the sweep's reason (setInterval's clamp).
		updatesLook: env.PI_UPDATES_LOOK === "1",
		doctorIntervalHours: nonNegativeInt(env, "PI_DOCTOR_INTERVAL_HOURS", DOCTOR_INTERVAL_HOURS, DOCTOR_INTERVAL_MAX_HOURS),
		// REQ-RESUMABLE-SESSION. NO DEFAULT AT ALL, deliberately unlike every sibling above: unset means the
		// feature is unavailable, and a trigger that armed run.resume then refuses PRE-SPEND rather than
		// running silently without persistence. A transcript is the most PII-bearing artifact this system
		// holds -- tool output, file contents, the agent's own reasoning -- and a DEFAULT would turn that
		// refusal into a silent success on a path nobody chose. That reasoning stands on its own and does
		// not rest on where the other stores default: issue #290 moved logs and settings to ~/.pi-dispatch
		// and this one still has no default, for the same reason it never did.
		sessionsDir: env.PI_SESSIONS_DIR || null,
		// Issue #645: where workspace checkpoints live. Resolved, defaulting INSIDE the session store and null when neither
		// is set; `checkpointsDirPath` says why. Read here so doctor and the (later) checkpointer cannot derive it twice.
		checkpointsDir: checkpointsStoreRefusingCollision(env),
		sessionsTtlDays: nonNegativeInt(env, "PI_SESSIONS_TTL_DAYS", 14), // 0 = keep forever
		// A bound on how large a transcript may be before it stops being resumed. Not disk hygiene: an
		// oversized transcript is a prefill an operator never sized PI_MAX_TOKENS for.
		sessionMaxBytes: nonNegativeInt(env, "PI_SESSION_MAX_BYTES", 8 * 1024 * 1024), // 0 = no cap
		// How old the CONVERSATION may be, which is a different clock from sessionsTtlDays above and not a
		// finer setting of it: the TTL reads the transcript's mtime, which the PROMOTE rename refreshes (the
		// resolve copy does not, measured -- copyFileSync stamps the destination), so it measures time since
		// the last COMPLETED run on this key. A key whose runs keep completing never expires however old its
		// first turn is. This one reads the session header's own timestamp.
		// OFF by default (0) rather than defaulted to a number: an age an operator did not choose is an
		// opinion about their lineages that this project has no basis for.
		sessionMaxAgeDays: nonNegativeInt(env, "PI_SESSION_MAX_AGE_DAYS", 0), // 0 = no age bound
		// How many times in a row one key may be resumed before the next job starts fresh. The bound a long
		// lineage actually needs: age and size both grow slowly while a chain grows once per run.
		sessionMaxResumeChain: nonNegativeInt(env, "PI_SESSION_MAX_RESUME_CHAIN", 0), // 0 = no chain bound
		// How full the saved context may be before a resume is refused, as a percentage of the model's own
		// window. A PERCENTAGE, so `optionalBoundedInt` on softHoldPct's precedent rather than the 0 = off
		// sentinel its two neighbours use: 0% would mean "never resume anything", which is a different
		// request from "no bound", and 101 is a typo rather than a ceiling.
		sessionMaxContextPct: optionalBoundedInt(env, "PI_SESSION_MAX_CONTEXT_PCT", 1, 100), // null = no context bound
		chainDepthMax: nonNegativeInt(env, "PI_CHAIN_DEPTH_MAX", CHAIN_DEPTH_MAX_DEFAULT), // DES-JOB-OUTBOX-CHAINING; 0 = chaining kill-switch (fail-closed)
		chainMaxPerJob: nonNegativeInt(env, "PI_CHAIN_MAX_PER_JOB", CHAIN_MAX_PER_JOB_DEFAULT), // INT-OUTBOX-CONTRACT: max request-<n>.json collected per parent
		dispatchRunPerHour: nonNegativeInt(env, "PI_DISPATCH_RUN_PER_HOUR", 3), // DES-ADMIN-VIA-PI-EXTENSION; 0 = disable dispatch_run
		dispatchRunRoots: delimitedList(env.PI_DISPATCH_RUN_ROOTS), // DES-AI-TRIGGER-FLOW-GATE: default [] fails closed — no folder passes, dispatch_run refuses everything
		// REQ-TRIGGER-SECRETS. The operator's declared resolvers, `name:absolute-path` pairs, comma separated.
		// Each entry splits on its FIRST colon so a Windows `C:\...` path survives -- the same drive-letter
		// hazard `delimitedList` above exists for, arriving from the other side. Unset = the feature is off and
		// any trigger naming secrets refuses pre-spend, which is why there is no default profile to fall into.
		secretProfiles: parseSecretProfiles(env.PI_SECRET_PROFILES),
		// Issue #704. The operator's declared BUNDLE resolvers, `name:absolute-path:format` (dotenv or json, required).
		// Its own variable, never a flag on PI_SECRET_PROFILES (secret-profiles.mjs says why). Unset = no bundle can
		// resolve on this host, so a project bound to one refuses pre-spend as secret-bundle-profile-unknown. Bounded by
		// the same PI_SECRET_RESOLVER_ROOTS below for its overlay half, and timed by PI_SECRET_RESOLVE_TIMEOUT_MS: one
		// call per job, so one timeout, never a multiple of it.
		secretBundleProfiles: parseSecretBundleProfiles(env.PI_SECRET_BUNDLES),
		// Issue #1136. A writer resident's renewable forge token resolvers, `name:absolute-path`, each printing
		// `{ token, expiresAt }` for the operator's own GitHub App (secret-profiles.mjs says why it is its own variable).
		// Env-only, never the overlay. Unset = a writer resident refuses its start as forge-profile-unknown.
		renewableProfiles: parseRenewableProfiles(env.PI_RENEWABLE_PROFILES),
		// The directories a resolver may live in. Default [] FAILS CLOSED exactly as dispatchRunRoots does, and
		// for a sharper version of its reason: this bounds paths that can arrive from the settings overlay,
		// which is not the reviewed artifact `triggers.json` is. Unset means the panel can declare no profile
		// at all and only PI_SECRET_PROFILES above is honoured. Env-only, never the overlay and never the
		// deployment pointer: `deployment-pointer.mjs` already refuses to carry PI_DISPATCH_RUN_ROOTS
		// "because a pointer that could widen the AI-run folder allowlist would be a second, unreviewed door",
		// and a bound that can be widened from the surface it bounds is not a bound.
		secretResolverRoots: delimitedList(env.PI_SECRET_RESOLVER_ROOTS),
		// Issue #1362: the folders the failure script and the wait checks may live in (script-roots.mjs). [] = no bound, and neither can be
		// chosen from another console. A relative folder refuses the boot, on the failure script's own reason.
		scriptRoots: scriptRootsOf(env.PI_SCRIPT_ROOTS),
		// Per-reference ceiling. Tighter than doctor's 30s on purpose: this runs before a paid container, is
		// multiplied by the reference count, and holds a PI_CONCURRENCY slot while it waits.
		secretResolveTimeoutMs: positiveInt(env, "PI_SECRET_RESOLVE_TIMEOUT_MS", 10000),
		// Issue #230, `run.waitFor`. The operator's declared wait checks, same `name:absolute-path` grammar as
		// the resolvers above and deliberately a SEPARATE variable: the two answer different questions (one
		// fetches a value, one says whether to go), they will grow different bounds, and one list would make a
		// resolver reachable as a gate and a gate reachable as a resolver. Unset = the feature is off and any
		// trigger naming a profile refuses pre-spend. There is no `PI_WAIT_RESOLVER_ROOTS` twin because there
		// is no overlay half to bound: the wait gate runs ABOVE the per-job settings read, so a wait profile
		// can only ever be declared here, beside the forge tokens.
		waitProfiles: parseWaitProfiles(env.PI_WAIT_PROFILES),
		// Issue #1316: the scripts a health target's `probe` measure names, the same grammar and a variable of its own for the
		// same reason: one prints a number for a page, the other lets a paid job go.
		healthProbes: parseHealthProbes(env.PI_HEALTH_PROBES),
		// Per-check ceiling, `secretResolveTimeoutMs`' twin and for its reason: this runs before a paid
		// container and holds a PI_CONCURRENCY slot while it waits.
		waitCheckTimeoutMs: positiveInt(env, "PI_WAIT_CHECK_TIMEOUT_MS", 10000),
		// The base re-check cadence, clamped UP to the floor rather than refused (wait-for.mjs states why, and
		// what the clamp does not cover). The backoff derives from elapsed time, so this is a base, not a period.
		waitIntervalMs: Math.max(WAIT_INTERVAL_FLOOR_MS, positiveInt(env, "PI_WAIT_INTERVAL_MS", 60_000)),
		// How long a PROFILE hold may last before it terminates with a named reason. A dependency, unlike a
		// pause window, is not self-terminating by construction, so this is the bound that makes it one.
		waitMaxMs: positiveInt(env, "PI_WAIT_MAX_MS", 24 * 3600 * 1000),
		// The separate, far larger ceiling on an `after` instant. Deliberately NOT waitMaxMs: an `after` is a
		// scheduled instant, not a poll -- one exact moveToDelayed, self-terminating, costing nothing while it
		// waits -- so bounding it by the polling budget would refuse "hold this until the maintenance window
		// next month" for a reason that is about subprocesses it never runs.
		waitAfterMaxMs: positiveInt(env, "PI_WAIT_AFTER_MAX_MS", WAIT_AFTER_MAX_DEFAULT_MS),
		// Issue #1126: how far out a DATED request (a `pi:after:` label, a dated comment, the console's "Run after",
		// `run --after`) may ask to start. Its own variable, not PI_WAIT_AFTER_MAX_MS: that one bounds what a reviewed
		// file may schedule, this one what a person with a label may, and the two are set for different people. Garbled
		// fails loud at boot, as its sibling does.
		deferredStartMaxMs: positiveInt(env, "PI_DEFERRED_START_MAX_MS", DEFERRED_START_MAX_DEFAULT_MS),
		// Issue #1394: how long a job may wait for a named lock (`run.locks`) before it ends `lock-wait-expired`, counted from
		// when it first met the lock. Two hours by default (the owner's answer, 10 Dec); per host, read per pickup.
		lockWaitMaxMs: positiveInt(env, "PI_LOCK_WAIT_MAX_MS", LOCK_WAIT_MAX_DEFAULT_MS),
		// Issue #1580: when stopped runs are one fault, and how often it is tried.
		faults: {
			runs: nonNegativeInt(env, "PI_FAULT_RUNS", FAULT_RUNS_DEFAULT),
			firstMs: positiveInt(env, "PI_FAULT_FIRST_TRY_MINUTES", FAULT_FIRST_TRY_MINUTES_DEFAULT) * 60_000,
			everyMs: positiveInt(env, "PI_FAULT_TRY_EVERY_MINUTES", FAULT_TRY_EVERY_MINUTES_DEFAULT) * 60_000,
		},
		// How many wait checks may run AT ONCE in this worker process. One by default, and the ceiling it
		// really pins is duty cycle: slots x timeout is the most wall-clock a worker can spend answering
		// questions instead of running paid jobs. Clamped below PI_CONCURRENCY at the gate so a check can
		// never take the last free slot.
		waitCheckSlots: positiveInt(env, "PI_WAIT_CHECK_SLOTS", 1),
		// Two bounds on ONE job's checks, both logged on overflow. The count bound is SECRETS_MAX's argument
		// applied over time rather than over a map, and it matters because nothing in the money system sees a
		// check at all: CONST-BUDGET-BEFORE-TOKENS counts container starts. The fault bound is what makes a
		// broken check loud in minutes instead of silent for a day (OQ-027: most CLIs exit 1 for everything).
		waitMaxChecks: positiveInt(env, "PI_WAIT_MAX_CHECKS", 96),
		waitMaxFaults: positiveInt(env, "PI_WAIT_MAX_FAULTS", 5),
		// Issue #288, the operator's failure hook: ONE command, exec'd with id-only argv when a paid job
		// reaches a terminal failure. Unset = off, byte-identically. Set = must be an ABSOLUTE path,
		// refused at boot otherwise (parseWaitProfiles' fail-loud posture, and sharper here: a silently
		// dropped hook is a notification the operator believes is wired, discovered at the failure it was
		// wired for). Existence/executability are probed at FIRE time, not boot, so a script installed
		// mid-day works and one deleted mid-day logs `unresolvable` rather than pretending.
		onFailure: parseOnFailure(env.PI_ON_FAILURE),
		// Bounds a LEAKED CHILD after the job, not a pre-spend wait -- which is why this differs from its
		// two 10s twins in what it protects: nothing here holds a slot or delays a container.
		onFailureTimeoutMs: positiveInt(env, "PI_ON_FAILURE_TIMEOUT_MS", 10000),
		// Issue #1326: the script for what waits for a person, `PI_ON_FAILURE`'s twin with its own deadline.
		onNeedsPerson: parseOnNeedsPerson(env.PI_ON_NEEDS_PERSON),
		antigravityBin: parseAntigravityBin(env.PI_ANTIGRAVITY_BIN),
		onNeedsPersonTimeoutMs: positiveInt(env, "PI_ON_NEEDS_PERSON_TIMEOUT_MS", 10000),
		github: { ...loadGitHubAuth(env, fileExists), allowGhResume: env.PI_SESSIONS_ALLOW_GH_SOURCE === "1" },
		// Issue #834: the merge identity, a second App only the worker holds; null when not set up.
		mergeIdentity: loadMergeIdentity(env, fileExists),
		gitlab: loadGitLabAuth(env),
		forgejo: loadForgejoAuth(env),
		// Issue #1231: Forgejo's merge identity, a second account's token only the worker holds; null when not set up.
		forgejoMergeIdentity: loadForgejoMergeIdentity(env),
		gitlabMergeIdentity: loadGitLabMergeIdentity(env),
		azure: loadAzureAuth(env),
		openshell: openshellFrom(env, backends), // issue #684: the openshell venue's engine and gateway
	};

	// #227, and it runs AFTER the object is built rather than inside it: the refusal reads `egress` as well
	// as the two backend fields, and a check woven between properties would depend on key order.
	refuseBackendShortfall(config);
	// Issue #501, after the object for the same reason: both rules read more than one key.
	refuseDollarSettings(config);

	return config;
}

// An optional dollar amount from env (issue #501): unset or empty is null, anything else must parse as money
// (`parseUsdMicros`) and is kept as the string the operator wrote. The refusal names the variable, never the
// value, which is `parseUsdMicros`' own rule.
export function usdSetting(env, name) {
	const raw = env[name];
	if (raw === undefined || raw === "") return null;
	optionalUsdMicros(raw, name);
	return raw;
}

/**
 * The env keys the worker's trigger loader (`loadSchedules`) judges a file by: the file, the host (`fleet` and an
 * owner's match come from a declared worker name) and the deployment's per-job cost cap (a trigger's `run.maxCostUsd`
 * above it refuses the file). `run --trigger` and `triggers check` resolve these from the deployment, and
 * `triggerLoaderConfig` reads exactly these: the list is held to `loadSchedules`' own reads by worker/test/cli.test.mjs,
 * and `triggerLoaderConfig`'s reads to the list by worker/test/triggers-check.test.mjs.
 */
export const TRIGGER_LOADER_ENV_KEYS = Object.freeze(["PI_TRIGGERS_FILE", "PI_WORKER_NAME", "PI_MAX_COST_USD"]);

/**
 * The config fields `loadSchedules` reads, built from `env` by `loadConfig`'s own helpers and nothing else (issue #970),
 * for a caller that judges a triggers file as the worker would without being a worker: `pi-dispatch triggers check`.
 * Not `loadConfig` itself, which refuses a whole deployment for any key it reads, so an unrelated typo (a bad
 * `PI_JOB_MEMORY`, say) would refuse a good triggers file. Throws the same configError `loadConfig` throws for a bad
 * `PI_MAX_COST_USD` or `PI_WORKER_NAME`. worker/test/triggers-check.test.mjs holds every field to `loadConfig`'s.
 */
export function triggerLoaderConfig(env = process.env) {
	return {
		triggersFile: env.PI_TRIGGERS_FILE ?? null,
		maxCostUsd: usdSetting(env, "PI_MAX_COST_USD"),
		workerName: workerName(env),
		workerNameDeclared: Boolean(env.PI_WORKER_NAME),
	};
}

/** The env keys `triggerJobPathConfig` reads: the job paths a triggers file does not name, and the envelope's file. */
export const TRIGGER_JOB_PATH_ENV_KEYS = Object.freeze(["PI_DISPATCH_RUN_ROOTS", "PI_GLOBAL_PI_DIR", "PI_ENVELOPE_FILE"]);

/**
 * The config fields the worker's boot judges a triggers file's job paths with (issue #970), `loadConfig`'s own reads:
 * `envelopeJobPaths` adds the run roots and the overlay to the file's cron folders and skills directories, and the boot
 * refuses to start when one of them holds the envelope file or the deployment's private endpoint folders. Throws the
 * same configError `loadConfig` throws for a relative or missing `PI_GLOBAL_PI_DIR`. Held to `loadConfig` by
 * worker/test/triggers-check.test.mjs, as `triggerLoaderConfig` is.
 */
export function triggerJobPathConfig(env = process.env, { fileExists = existsSync } = {}) {
	return {
		dispatchRunRoots: delimitedList(env.PI_DISPATCH_RUN_ROOTS),
		globalPiDir: resolveGlobalPiDir(env, fileExists),
		envelopeFile: envelopeFilePath(env),
	};
}

// The env half of the dollar rule (issue #501). The overlay half runs on MERGED values per job (start.mjs);
// this one runs on env alone at boot, where an operator is present to read the refusal: a window without a
// per-job cap (`checkDollarInvariant`), because a window reserves each job's per-job cap and without one there
// is no amount to reserve. The windows themselves are enforced (dollar-budget.mjs, processor.mjs).
function refuseDollarSettings(config) {
	const broken = checkDollarInvariant(config);
	if (broken) {
		const window = DOLLAR_WINDOW_KEYS.find((key) => config[key] !== null);
		throw configError(`${DOLLAR_ENV_NAMES[window]} needs PI_MAX_COST_USD: a dollar window reserves each job's per-job cost cap before it starts, so it cannot be set without one`);
	}
}

/**
 * Normalise an inline App private key, or refuse it. Returns `null` for absent/blank (an empty
 * `GITHUB_APP_PRIVATE_KEY=` line in a scaffolded .env means "unset", never "a key that is empty").
 *
 * ONE normalisation rule, and it is unambiguous rather than lenient: a PEM contains no backslash, so a
 * value carrying literal `\n` escapes and no real newline can only be a flattened key -- which is what a
 * .env line and most secrets-manager UIs produce, since neither can hold a multi-line value. Anything
 * else is passed through untouched.
 *
 * Then the shape is CHECKED, because the alternative is a deployment that boots clean and dies at its
 * first mint with a crypto error naming nothing. A truncated paste fails here instead.
 *
 * The value NEVER appears in a refusal message. That is the whole reason this is a function rather than
 * three lines inline: one place to get that right, and one place to test it.
 */
export function normalizeAppPrivateKey(raw) {
	const value = typeof raw === "string" ? raw.trim() : "";
	if (value === "") return null;
	const pem = value.includes("\\n") && !value.includes("\n") ? value.replace(/\\n/g, "\n") : value;
	const begins = /^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(pem);
	const ends = /-----END [A-Z0-9 ]*PRIVATE KEY-----$/.test(pem.trimEnd());
	if (!begins || !ends) {
		throw configError(
			"GITHUB_APP_PRIVATE_KEY is not a PEM private key -- expected it to begin `-----BEGIN ... PRIVATE KEY-----` and end `-----END ... PRIVATE KEY-----` (the value itself is deliberately not shown; check for a truncated paste, or use GITHUB_APP_PRIVATE_KEY_PATH)",
		);
	}
	return pem;
}

/**
 * Parse and validate the GitHub auth block consumed verbatim by `makeGitHubAuth(cfg)` in
 * get-token.mjs. Shape is fixed: `{ source, patVar, appId, installationId, privateKeyPath, privateKey }`.
 * Fails loud at load time so a misconfigured worker refuses to boot rather than failing per-job.
 *
 * `privateKey` carries KEY MATERIAL when the operator supplied it inline, so nothing may serialise this
 * block: its three consumers (start.mjs, cli.mjs, sandbox-cli.mjs) pass it along and never print it, and
 * that is a property to keep rather than a coincidence to rely on.
 */
export function loadGitHubAuth(env, fileExists) {
	const source = env.GITHUB_AUTH_SOURCE ?? "gh";
	if (source !== "pat" && source !== "gh" && source !== "app") {
		throw configError(`invalid GITHUB_AUTH_SOURCE: ${source} (expected pat|gh|app)`);
	}

	const patVar = env.GITHUB_PAT_VAR ?? "GITHUB_PAT";
	const appId = env.GITHUB_APP_ID;
	const installationId = env.GITHUB_APP_INSTALLATION_ID;
	const privateKeyPath = env.GITHUB_APP_PRIVATE_KEY_PATH;
	// Blank counts as unset on BOTH, so a scaffolded `.env` full of empty keys never shadows the one an
	// operator actually set.
	const inlineKey = (env.GITHUB_APP_PRIVATE_KEY ?? "").trim();
	const keyPathSet = (privateKeyPath ?? "").trim() !== "";
	let privateKey = null;

	if (source === "pat") {
		const pat = (env[patVar] ?? "").trim();
		if (!pat) {
			throw configError(`GITHUB_AUTH_SOURCE=pat requires a non-empty ${patVar}`);
		}
	}

	if (source === "app") {
		// Both set is a REFUSAL, not a precedence rule. A precedence rule means two places hold the App's
		// signing key, they disagree eventually, and the deployment keeps working with whichever one this
		// function happened to prefer -- which is exactly the class of surprise every other credential
		// decision in this file forecloses.
		if (inlineKey !== "" && keyPathSet) {
			throw configError(
				"GITHUB_APP_PRIVATE_KEY and GITHUB_APP_PRIVATE_KEY_PATH are both set -- supply the App key exactly once (the inline value for a secrets manager, the path for a key on disk)",
			);
		}
		const missing = [];
		if (!appId) missing.push("GITHUB_APP_ID");
		if (!installationId) missing.push("GITHUB_APP_INSTALLATION_ID");
		if (inlineKey === "" && !keyPathSet) missing.push("GITHUB_APP_PRIVATE_KEY_PATH (or GITHUB_APP_PRIVATE_KEY)");
		if (missing.length > 0) {
			throw configError(`GITHUB_AUTH_SOURCE=app requires ${missing.join(", ")}`);
		}
		if (inlineKey !== "") {
			privateKey = normalizeAppPrivateKey(inlineKey);
		} else if (!fileExists(privateKeyPath)) {
			// Only when the PATH is the chosen source: an inline deployment has no key file to check, which
			// is the entire point of the variable (docs/secrets.md).
			throw configError(`GITHUB_APP_PRIVATE_KEY_PATH does not exist: ${privateKeyPath}`);
		}
	}

	return { source, patVar, appId, installationId, privateKeyPath, privateKey };
}

/**
 * The merge identity (issue #834, `CONST-MERGE-NEVER-AUTOMATIC`'s delegated merge exception): a SECOND GitHub App, held by
 * the worker alone, that approves and merges a pull request a merge grant's gate decided, at its exact head. Null when
 * `MERGE_APP_ID` is unset, and every grant in `merge` mode is then left `merge-identity-missing`. Its key is never a
 * job's (`WORKER_ONLY_SECRET_VARS`), and it must be another App than the jobs' own: a job's App that could approve would
 * approve its own work.
 */
export function loadMergeIdentity(env, fileExists) {
	const appId = (env.MERGE_APP_ID ?? "").trim();
	if (appId === "") return null;
	const installationId = (env.MERGE_APP_INSTALLATION_ID ?? "").trim();
	const inlineKey = (env.MERGE_APP_PRIVATE_KEY ?? "").trim();
	const privateKeyPath = (env.MERGE_APP_PRIVATE_KEY_PATH ?? "").trim();
	if (!/^\d{1,12}$/.test(appId)) throw configError("MERGE_APP_ID must be the merge identity App's numeric id");
	if (!/^\d{1,15}$/.test(installationId)) throw configError("MERGE_APP_ID requires MERGE_APP_INSTALLATION_ID, the merge identity App's numeric installation id");
	if (inlineKey !== "" && privateKeyPath !== "") throw configError("MERGE_APP_PRIVATE_KEY and MERGE_APP_PRIVATE_KEY_PATH are both set -- supply the merge identity's key exactly once");
	if (inlineKey === "" && privateKeyPath === "") throw configError("MERGE_APP_ID requires MERGE_APP_PRIVATE_KEY_PATH (or MERGE_APP_PRIVATE_KEY)");
	if (privateKeyPath !== "" && !fileExists(privateKeyPath)) throw configError(`MERGE_APP_PRIVATE_KEY_PATH does not exist: ${privateKeyPath}`);
	if ((env.GITHUB_APP_ID ?? "").trim() === appId) throw configError("MERGE_APP_ID is the jobs' own App (GITHUB_APP_ID): the merge identity must be a second App, so no job's token can approve its own work");
	return { source: "app", appId, installationId, privateKeyPath: privateKeyPath === "" ? null : privateKeyPath, privateKey: inlineKey === "" ? null : normalizeAppPrivateKey(inlineKey) };
}

/** The three answers `GITHUB_INGEST` takes (issue #879). Exported so the console's display vocabulary is this list. */
export const GITHUB_INGEST_VALUES = Object.freeze(["webhook", "poll", "both"]);

/**
 * Which transport brings GitHub events to this deployment, from `GITHUB_INGEST` (issue #879): `"webhook"`, `"poll"`
 * or `"both"`, or `null` when the variable is unset or empty. Read by the receiver's commands (through its one loader)
 * and by doctor and the console, which say what those commands will do, so none of them can read the word differently.
 *
 * Why the setting exists at all: `serve` used to infer that it serves GitHub from the triggers file and from an
 * explicitly set `GITHUB_AUTH_SOURCE`, and both are shared with `poll` on purpose (docs/polling.md). So a deployment
 * that polls GitHub and takes webhooks for another forge could not start `serve` without a `WEBHOOK_SECRET` that no
 * GitHub App was given, and with one it mounted a GitHub route nothing should deliver to. Neither input can say which
 * transport carries GitHub; this one does. `null` keeps the inference (`decideServesGithub`, the #231 rule), so an
 * existing deployment that never sets it boots as before. A new scaffold does not: it no longer sets
 * GITHUB_AUTH_SOURCE, so its receiver serves GitHub only once a GitHub rule exists at its start (reloadTriggers).
 *
 * Empty is unset, as a blank scaffolded line is for most keys here: the receiver's own reading of an empty
 * `GITHUB_AUTH_SOURCE` as "not explicit" is the precedent. Anything else outside the three words refuses at boot
 * rather than falling back to the inference, because a typo'd `pol` that quietly kept a GitHub route armed is the
 * believed-off-while-on state this setting exists to end. The value is shown only when it is short and plain: a
 * token pasted into the wrong line must not reach a journal.
 */
export function githubIngestFrom(env) {
	const raw = env.GITHUB_INGEST;
	if (raw === undefined || raw === "") return null;
	if (!GITHUB_INGEST_VALUES.includes(raw)) {
		const shown = /^[A-Za-z0-9_-]{1,12}$/.test(raw) ? JSON.stringify(raw) : `a value of ${raw.length} characters, not shown`;
		throw configError(`GITHUB_INGEST must be webhook, poll or both (or unset, to infer it); got ${shown}`);
	}
	return raw;
}

/**
 * Whether `pi-dispatch-receiver serve` serves GitHub (mounts `/`, needs `WEBHOOK_SECRET`, resolves the GitHub identity)
 * given this env and whether the triggers file holds an unspent GitHub webhook rule (issue #879). The receiver decides
 * with it at boot (`decideServesGithub`, whose comment gives the reasons) and the console's trigger editor asks it of
 * the file as it stands, so the two cannot answer apart: `GITHUB_INGEST` when set (`poll` no, `webhook` and `both`
 * yes), else a GitHub rule or an explicitly set `GITHUB_AUTH_SOURCE` (read raw: the parsed source defaults to `gh` and
 * cannot tell a choice from a default). Throws on a refused `GITHUB_INGEST`, as the receiver does.
 */
export function githubServedByServe(env, hasGithubRules) {
	const ingest = githubIngestFrom(env);
	if (ingest === "poll") return false;
	if (ingest !== null) return true;
	return hasGithubRules === true || (env.GITHUB_AUTH_SOURCE !== undefined && env.GITHUB_AUTH_SOURCE !== "");
}

/**
 * The transports that would carry a GitHub trigger added to this deployment now (issue #879): `"webhook"` and `"poll"`,
 * in that order, or none. The console's trigger editor offers GitHub exactly when this is not empty, so a deployment
 * that polls GitHub can add a GitHub trigger, and one that has said nothing about GitHub is offered it as before.
 *
 * It answers a different question from the receiver's `servesGithub` (does `serve` mount `/` NOW), and that difference
 * is the point: with GITHUB_INGEST unset, a deployment's FIRST GitHub rule is what makes `serve` serve GitHub at its next
 * start, so asking "is GitHub served now" would never offer the first one. The webhook half is therefore "would `serve`
 * start serving GitHub once the rule is written": every word but `poll` mounts `/` for a GitHub rule, and `serve` starts
 * with `/` only beside a `WEBHOOK_SECRET` (the receiver's own nonblank test). The poll half is the operator's word:
 * `poll` or `both`, since `poll` refuses to start under `webhook` and an unset deployment has said nothing about a
 * poller. Both halves are held to the receiver's real loaders by a test (`admin/test/trigger-detail-read.test.mjs`) over
 * every word, every secret shape and an unset or `gh` source. A source the loaders refuse (an unknown word, `pat` without
 * its token, an incomplete App) refuses every receiver command whatever this says; doctor reports it, and this does not
 * read it, as the secret-only offer it replaced did not.
 * A refused GITHUB_INGEST throws, as the receiver's commands do, and nothing can carry a trigger then.
 */
export function githubTriggerTransports(env) {
	const ingest = githubIngestFrom(env);
	const raw = env.WEBHOOK_SECRET;
	const secret = typeof raw === "string" && raw.trim() !== "";
	// The poller never reads WEBHOOK_SECRET (issue #1006: it loads as a command that does not listen), so under `both` a
	// secret of spaces costs the webhook half alone; it used to refuse the poller too.
	return [...(ingest !== "poll" && secret ? ["webhook"] : []), ...(ingest === "poll" || ingest === "both" ? ["poll"] : [])];
}

/**
 * The variables that name each of `serve`'s other forge webhook blocks (issue #1006). Any one of them set, even to
 * spaces, makes `serve` arm that forge's route and judge the whole block; none set leaves the forge unserved, with no
 * route at all rather than one that answers 401, since an endpoint that responds is one an operator can believe is
 * armed. Only `serve` reads them: the poller polls GitHub and the watch collector pulls watch sources, so neither
 * judges them (they used to, through `serve`'s loader, and a deployment whose `.env` carried GITLAB_TOKEN for its
 * worker lost GitHub polling at the next restart). Moved here from the receiver's loader so doctor judges a block by
 * the code `serve` refuses it with.
 */
export const FORGE_WEBHOOK_NAMES = Object.freeze({
	gitlab: Object.freeze(["GITLAB_WEBHOOK_MODE", "GITLAB_WEBHOOK_SECRET", "GITLAB_TOKEN"]),
	forgejo: Object.freeze(["FORGEJO_WEBHOOK_SECRET", "FORGEJO_TOKEN", "FORGEJO_URL"]),
	azure: Object.freeze(["AZURE_WEBHOOK_MODE", "AZURE_WEBHOOK_SECRET", "AZURE_TOKEN", "AZURE_ORG_URL"]),
});

/** Whether `env` names `kind`'s webhook block: any of its `FORGE_WEBHOOK_NAMES` set to a non-empty value. */
export function forgeWebhookNamed(kind, env) {
	return FORGE_WEBHOOK_NAMES[kind].some((name) => Boolean(env[name]));
}

const blankSetting = (value) => typeof value !== "string" || value.trim() === "";

/**
 * Each forge's faults, in the order `serve` checks them, as `[{ name, message }]`: `name` the variable at fault,
 * `message` `serve`'s refusal for it. Every check is independent of the others, so the whole list is what a start
 * would meet one fault at a time.
 *
 *  - GitLab. `GITLAB_WEBHOOK_MODE` is REQUIRED once any GitLab variable is set, and is not defaulted. The two modes are
 *    not equally strong -- `signature` is an HMAC over the body, `token` is a shared-secret compare that proves nothing
 *    about the body's integrity -- so which one a deployment runs must be a thing somebody chose and can be asked
 *    about, never a thing it fell into. Defaulting to the weaker one would silently downgrade every operator who did
 *    not know the field existed; defaulting to the stronger one would break every instance below GitLab 19.0. The
 *    gate needs GITLAB_TOKEN BEFORE any job runs: the actor's access level is what authorises a GitLab trigger at all
 *    (CONST-TRIGGER-AUTHOR-GATE), and without a token every lookup is indeterminate and every delivery 503s, which
 *    GitLab never resends. After 4 in a row GitLab disables the hook for a while (on gitlab.com, and a group hook
 *    anywhere; a self-managed project hook only where the `auto_disabling_web_hooks` feature flag is on). Refusing at
 *    boot is the difference between one clear message and every delivery failing, and perhaps the hook switched off.
 *  - Forgejo. There is no MODE, and that absence is the good news: Forgejo signs the raw body with HMAC-SHA256 and
 *    sends GitHub's three headers verbatim, so there is exactly one verification mechanism and it is the strong one.
 *    No default instance URL, deliberately: Forgejo is self-hosted by nature and there is no forgejo.com to fall back
 *    to, so guessing one would send a token to a host the operator never named. FORGEJO_TOKEN is needed BEFORE any
 *    job runs for the same author-gate reason as GitLab's.
 *  - Azure DevOps. `AZURE_WEBHOOK_MODE` is REQUIRED once any AZURE_* variable is set and is deliberately not
 *    defaulted -- the same rule GitLab's mode gets, and for a sharper reason. Azure offers no HMAC at all, so BOTH
 *    modes are shared-secret compares that cover no bytes; which header carries the secret is a deployment fact
 *    somebody has to have decided. No default organization URL either: guessing one would send an operator's token to
 *    an organization they never named. AZURE_TOKEN is needed BEFORE any job runs: project membership is what
 *    authorises an azure trigger at all.
 */
const FORGE_WEBHOOK_FAULTS = {
	gitlab: (env) => [
		...(env.GITLAB_WEBHOOK_MODE !== "signature" && env.GITLAB_WEBHOOK_MODE !== "token" ? [{ name: "GITLAB_WEBHOOK_MODE", message: `GITLAB_WEBHOOK_MODE must be "signature" (HMAC, GitLab 19.0+) or "token" (X-Gitlab-Token, any version); got ${JSON.stringify(env.GITLAB_WEBHOOK_MODE)}` }] : []),
		...(blankSetting(env.GITLAB_WEBHOOK_SECRET) ? [{ name: "GITLAB_WEBHOOK_SECRET", message: "GITLAB_WEBHOOK_SECRET is required; refusing to start a gitlab endpoint that cannot verify deliveries" }] : []),
		...(blankSetting(env.GITLAB_TOKEN) ? [{ name: "GITLAB_TOKEN", message: "GITLAB_TOKEN is required for gitlab triggers -- the receiver resolves the actor's project access level before it may enqueue" }] : []),
	],
	forgejo: (env) => [
		...(blankSetting(env.FORGEJO_URL) ? [{ name: "FORGEJO_URL", message: "FORGEJO_URL is required for forgejo triggers -- there is no default instance to fall back to" }] : []),
		...(blankSetting(env.FORGEJO_WEBHOOK_SECRET) ? [{ name: "FORGEJO_WEBHOOK_SECRET", message: "FORGEJO_WEBHOOK_SECRET is required; refusing to start a forgejo endpoint that cannot verify deliveries" }] : []),
		...(blankSetting(env.FORGEJO_TOKEN) ? [{ name: "FORGEJO_TOKEN", message: "FORGEJO_TOKEN is required for forgejo triggers -- the receiver resolves the actor's repository permission before it may enqueue" }] : []),
	],
	azure: (env) => [
		...(env.AZURE_WEBHOOK_MODE !== "basic" && env.AZURE_WEBHOOK_MODE !== "header" ? [{ name: "AZURE_WEBHOOK_MODE", message: `AZURE_WEBHOOK_MODE must be "basic" (HTTP Basic on the subscription) or "header" (a custom header); got ${JSON.stringify(env.AZURE_WEBHOOK_MODE)}` }] : []),
		...(env.AZURE_WEBHOOK_MODE === "header" && blankSetting(env.AZURE_WEBHOOK_HEADER ?? null) ? [{ name: "AZURE_WEBHOOK_HEADER", message: "AZURE_WEBHOOK_HEADER is required when AZURE_WEBHOOK_MODE=header -- there is no default header name to guess" }] : []),
		...(blankSetting(env.AZURE_WEBHOOK_SECRET) ? [{ name: "AZURE_WEBHOOK_SECRET", message: "AZURE_WEBHOOK_SECRET is required; refusing to start an azure endpoint that cannot authenticate deliveries" }] : []),
		...(blankSetting(env.AZURE_ORG_URL) ? [{ name: "AZURE_ORG_URL", message: "AZURE_ORG_URL is required for azure triggers (e.g. https://dev.azure.com/your-org)" }] : []),
		...(blankSetting(env.AZURE_TOKEN) ? [{ name: "AZURE_TOKEN", message: "AZURE_TOKEN is required for azure triggers -- the receiver resolves the actor's project membership before it may enqueue" }] : []),
	],
};

/**
 * What `serve` would refuse `kind`'s webhook block on under `env`: `[{ name, message }]`, empty when the block is
 * complete or nothing names it (`forgeWebhookNamed`). Doctor's forge lines read this, so they say a refusal exactly
 * where `serve` makes one and name no other reader.
 */
export function forgeWebhookFaults(kind, env) {
	return forgeWebhookNamed(kind, env) ? FORGE_WEBHOOK_FAULTS[kind](env) : [];
}

/**
 * `serve`'s block for `kind`, or null when nothing names it; refuses with the first fault (`configError`, exit 2).
 *
 * Forgejo's block carries two optional settings. `FORGEJO_BOT_ID` exists for one reason: a repository-scoped token
 * cannot call `GET /user` (see forgejo-identity.mjs), so without it following the token-scoping advice would leave the
 * receiver unable to identify itself. `FORGEJO_PERMISSION_TOKEN` is the author gate's alone (OQ-043): Forgejo answers
 * a lookup of ANOTHER user's repository permission only to a site or repository admin, and FORGEJO_TOKEN is every
 * forgejo job's token, so making ITS account an admin hands each job a token that can lift branch protection. This
 * variable lets a DIFFERENT account, an admin of the repositories, answer that one GET with a `read:repository` token.
 * Read here and by `serve` alone: it never reaches the worker's job env, and the worker refuses it in PI_FORWARD_ENV
 * and run.secrets (WORKER_ONLY_SECRET_VARS). Unset (or blank), the lookup falls back to FORGEJO_TOKEN;
 * `lookupTokenVar` names which one is in use, so the boot line and a 403's reason can say so.
 */
export function loadForgeWebhook(kind, env) {
	if (!forgeWebhookNamed(kind, env)) return null;
	const faults = FORGE_WEBHOOK_FAULTS[kind](env);
	if (faults.length > 0) throw configError(faults[0].message);
	if (kind === "gitlab") return { mode: env.GITLAB_WEBHOOK_MODE, secret: env.GITLAB_WEBHOOK_SECRET, token: env.GITLAB_TOKEN, apiUrl: env.GITLAB_URL ?? "https://gitlab.com" };
	if (kind === "forgejo") {
		const permissionToken = typeof env.FORGEJO_PERMISSION_TOKEN === "string" ? env.FORGEJO_PERMISSION_TOKEN.trim() : "";
		return {
			secret: env.FORGEJO_WEBHOOK_SECRET,
			token: env.FORGEJO_TOKEN,
			apiUrl: env.FORGEJO_URL.trim(),
			botId: env.FORGEJO_BOT_ID ?? null,
			lookupToken: permissionToken !== "" ? permissionToken : env.FORGEJO_TOKEN,
			lookupTokenVar: permissionToken !== "" ? "FORGEJO_PERMISSION_TOKEN" : "FORGEJO_TOKEN",
		};
	}
	const headerName = env.AZURE_WEBHOOK_HEADER ?? null;
	return { mode: env.AZURE_WEBHOOK_MODE, secret: env.AZURE_WEBHOOK_SECRET, headerName: headerName?.trim() ?? null, token: env.AZURE_TOKEN, orgUrl: env.AZURE_ORG_URL.trim().replace(/\/+$/, "") };
}

// env-internal TMPDIR, TEMP: the OS temp dir, read to place the default job and sandbox paths
// below -- and, only on a host with no home directory to name, as the last-resort fallback for the
// durable state root. Not a variable of this project's and not a deployment knob: PI_JOBS_DIR,
// PI_LOGS_DIR and PI_SETTINGS_FILE are how an operator moves any of them, and .env.example says so.

/** This process's effective uid, the one its files are created as, or null where the platform has none (Windows). */
function currentUid() {
	return typeof process.geteuid === "function" ? process.geteuid() : null;
}

/**
 * The per-account root under the OS temp dir that the default jobs and sandbox paths live in (issue #464):
 * `<tmp>/pi-dispatch-<uid>`, or `<tmp>/pi-dispatch` where the platform has no uid (Windows, whose TEMP is per user).
 *
 * Per ACCOUNT because the OS temp dir is shared by every account on a host. The old `<tmp>/pi-dispatch` was created by
 * whichever account ran a job first (mode 775 or 755 under that account), and every other account's jobs then failed
 * `EACCES` at `mkdtemp`, their worker service included, while doctor said ready (measured on Fedora 44 and Ubuntu
 * 24.04). Not `$XDG_RUNTIME_DIR`: that is a small tmpfs (10% of RAM by default) that a retained sandbox, a whole repo
 * clone, would fill, it is removed at the account's last logout without linger, and a shell reached through `sudo -iu`
 * has none, so the worker and doctor could disagree about where the jobs are. `ensureAccountTempRoot` creates this
 * directory 0700 and refuses one this account does not own, since anyone can create a name under a sticky /tmp first.
 */
export function accountTempRoot(env = process.env, uid = currentUid()) {
	const suffix = Number.isInteger(uid) && uid >= 0 ? `-${uid}` : "";
	return `${tempRoot(env)}/pi-dispatch${suffix}`;
}

function defaultJobsDir(env = process.env, uid = currentUid()) {
	// Under the OS temp dir by default, and it STAYS there (issue #290 moved only the two durable
	// stores). Holds only the read-only /job inputs (prompt + .pi/), rebuilt from scratch every job; the
	// workspace for a local job is the operator's own folder, not here.
	//
	// Takes `env` because its caller `defaultSandboxDir` advertises one and could not honour it while
	// this function read `process.env` directly -- an injected TMPDIR was silently ignored one frame in.
	return `${accountTempRoot(env, uid)}/jobs`;
}

/**
 * The per-job directory root, ONE derivation (issue #278). `doctor --live` builds its fixture here, and a probe that
 * derived the path on its own could disagree with the worker about `PI_JOBS_DIR=""` (kept as given, `??` not `||`,
 * as `loadConfig` always has) or an injected `TMPDIR`, and read back a directory no job uses. `loadConfig` read
 * `defaultJobsDir()` without its `env` before this, which ignored an injected TMPDIR exactly as `defaultSandboxDir`'s
 * comment below records for itself; identical on the real path, where env is process.env.
 */
export function jobsDirPath(env = process.env, uid = currentUid()) {
	return env.PI_JOBS_DIR ?? defaultJobsDir(env, uid);
}

/**
 * The jobs dir, made ready for this account's jobs, or a thrown Error saying why it cannot be (issue #464). A jobs dir
 * inside the per-account root (`accountTempRoot`, where the default lives) secures that root first; then the jobs dir
 * is created (0700 where it is new) and must be a directory this account owns. A `PI_JOBS_DIR` elsewhere that another
 * account owns is refused too: the owner of the directory holding a job's inputs can rename them and put its own in
 * their place. `fs` is a seam; with no uid (Windows) nothing is checked and the dir is created as before. A refusal is a
 * `configError` (determinate: the next try meets the same owner); a failed mkdir is thrown as the fs error it is.
 */
export function ensureJobsDir(jobsDir, { env = process.env, uid = currentUid(), fs = { mkdirSync, lstatSync, statSync, chmodSync } } = {}) {
	ensureUnderAccountRoot(jobsDir, { env, uid, fs });
	fs.mkdirSync(jobsDir, { recursive: true, mode: 0o700 });
	if (!Number.isInteger(uid)) return;
	const st = fs.statSync(jobsDir);
	if (!st.isDirectory()) throw configError(`the jobs dir ${jobsDir} is not a directory`);
	if (st.uid !== uid) throw configError(`the jobs dir ${jobsDir} is owned by uid ${st.uid}, not by this account (uid ${uid}), and that account could replace a job's inputs: ${jobsDirOwnerFix(jobsDir, false)}`);
}

/**
 * The sandbox dir (retained workspaces), checked at boot as the jobs dir is (issue #464, gate round 1): inside the
 * per-account root that root is secured first; a sandbox dir that exists must be a directory this account owns. Not
 * created here: the retention step makes it 0700 when it first keeps a run (`retainJobDir`), and asks the owner again
 * then. The owner of the directory holding a retained workspace can rename it and plant a manifest of its own in its
 * place, which `pi-dispatch sandbox` then lists and opens (measured: an explicit PI_SANDBOX_DIR another account made
 * 0777 was used, and that account swapped the entry). A `configError`, since a restart meets the same owner.
 */
export function ensureSandboxDir(sandboxDir, { env = process.env, uid = currentUid(), fs = { mkdirSync, lstatSync, statSync, chmodSync } } = {}) {
	ensureUnderAccountRoot(sandboxDir, { env, uid, fs });
	if (!Number.isInteger(uid)) return;
	let st;
	try {
		st = fs.statSync(sandboxDir);
	} catch (err) {
		if (err?.code === "ENOENT") return;
		throw configError(`the sandbox dir ${sandboxDir} could not be read (${err?.code ?? err?.message}): point PI_SANDBOX_DIR at a directory this account owns`);
	}
	if (!st.isDirectory()) throw configError(`the sandbox dir ${sandboxDir} is not a directory: point PI_SANDBOX_DIR at a directory this account owns`);
	if (st.uid !== uid) throw configError(`the sandbox dir ${sandboxDir} is owned by uid ${st.uid}, not by this account (uid ${uid}), and that account could swap a retained workspace for one of its own: ${sandboxDirOwnerFix(sandboxDir)}`);
}

/** The remedy for a sandbox dir another account owns, shared with doctor. */
export function sandboxDirOwnerFix(dir) {
	return `point PI_SANDBOX_DIR at a directory this account owns (or remove the line for the default), or chown ${dir} to this account`;
}

/**
 * Secure the per-account root (`ensureAccountTempRoot`) when `path` lies in it, else do nothing (issue #464). The one
 * rule for every default that can live there: the jobs and sandbox dirs, and, on an account with no home, the
 * run history and the settings overlay (`defaultStateDir`). Returns whether it did.
 */
export function ensureUnderAccountRoot(path, { env = process.env, uid = currentUid(), fs = { mkdirSync, lstatSync, statSync, chmodSync } } = {}) {
	const root = accountTempRoot(env, uid);
	const p = String(path ?? "").replace(/\\/g, "/");
	if (p !== root && !p.startsWith(`${root}/`)) return false;
	ensureAccountTempRoot(root, { uid, fs });
	return true;
}

/** The remedy for a jobs dir (`inRoot` false) or a per-account root (`inRoot` true) another account owns, shared with doctor. */
export function jobsDirOwnerFix(dir, inRoot) {
	return inRoot
		? `another account created ${dir} before this one; remove it as its owner or as root (sudo rm -rf ${dir}), or set PI_JOBS_DIR in .env to a directory this account owns`
		: `point PI_JOBS_DIR at a directory this account owns, or chown ${dir} to this account`;
}

/**
 * Create `root` mode 0700 when it is absent, and refuse it unless it is a real directory (never a symlink, lstat) owned
 * by `uid`; one this account owns with group or other bits is tightened to 0700. Exported for its tests and for
 * doctor's reading of its refusals. Throws a `configError` naming the path and the remedy.
 *
 * lstat FIRST, never a recursive mkdir first (gate round 1, measured on Fedora 44): with fs.protected_symlinks on (the
 * default on Fedora and Ubuntu), following another account's symlink under the sticky /tmp fails EACCES, and the
 * recursive mkdir's own stat of the existing name did exactly that, so a symlink squat reached the worker as a raw
 * EACCES (exit 1, a systemd restart loop) and each job as a generic failure instead of this refusal. The root itself is
 * made with a plain mkdir, so a name another account creates between the lstat and the mkdir is EEXIST, judged again.
 */
export function ensureAccountTempRoot(root, { uid = currentUid(), fs = { mkdirSync, lstatSync, statSync, chmodSync } } = {}) {
	if (!Number.isInteger(uid)) {
		fs.mkdirSync(root, { recursive: true, mode: 0o700 });
		return;
	}
	const refuse = (why) => configError(`${root} ${why}: ${jobsDirOwnerFix(root, true)}`);
	const look = () => {
		try {
			return fs.lstatSync(root);
		} catch (err) {
			if (err?.code === "ENOENT") return null;
			throw refuse(`could not be read (${err?.code ?? err?.message})`);
		}
	};
	let st = look();
	if (st === null) {
		try {
			// The temp dir itself (a TMPDIR the operator named may not exist yet), then the root on its own.
			fs.mkdirSync(posix.dirname(root), { recursive: true });
			fs.mkdirSync(root, { mode: 0o700 });
		} catch (err) {
			if (err?.code !== "EEXIST") throw refuse(`could not be created (${err?.code ?? err?.message})`);
		}
		st = look();
		if (st === null) throw refuse("vanished as it was created");
	}
	if (st.isSymbolicLink() || !st.isDirectory()) throw refuse("is not a directory (a symlink or a file there is refused, since any account can create a name under the temp dir)");
	if (st.uid !== uid) throw refuse(`is owned by uid ${st.uid}, not by this account (uid ${uid})`);
	if ((st.mode & 0o077) !== 0) fs.chmodSync(root, 0o700);
}

/**
 * The residents' host folders' default (issue #1136, `INT-RESIDENT-RUNTIME-CONTRACT`, "Mounts"): `residents` under the
 * per-account root, beside the jobs dir and never inside it. A heartbeat, a copy of the lifecycle feed and a writer's
 * renewed token are rebuilt at each start, and the state a resident keeps is its own `folder`, never here. A swept temp dir
 * does cost what is only here: the pages it wrote, and the answers and messages in its `/inbox` that it has not read yet. The
 * numbers of those files go on, since Valkey keeps them too (issue #1761, resident-seq.mjs), and doctor says where the folder is.
 */
export function defaultResidentsDir(env = process.env, uid = currentUid()) {
	return `${accountTempRoot(env, uid)}/residents`;
}

/** `PI_RESIDENTS_DIR`, else the default. `||`, so an empty value falls back, as the sandbox dir's does. */
export function residentsDirPath(env = process.env, uid = currentUid()) {
	return env.PI_RESIDENTS_DIR || defaultResidentsDir(env, uid);
}

/**
 * Why a residents dir cannot sit where it is, or null: it is, contains or lies inside the jobs dir, the session store or
 * the run history. Each of those has a sweep of its own, and a resident's credential drop must never be a file a job's
 * inputs, a transcript or a log sits beside. Compared as resolved paths, as `checkpointStoreCollision` compares its two.
 */
export function residentsDirCollision(residentsDir, { jobsDir = null, sessionsDir = null, logsDir = null } = {}) {
	const mine = resolve(residentsDir);
	const overlaps = (other) => {
		const theirs = resolve(other);
		const inside = (child, parent) => {
			const rel = relative(parent, child);
			return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
		};
		return inside(mine, theirs) || inside(theirs, mine);
	};
	for (const [key, dir] of [["PI_JOBS_DIR", jobsDir], ["PI_SESSIONS_DIR", sessionsDir], ["PI_LOGS_DIR", logsDir]]) {
		if (typeof dir === "string" && dir !== "" && overlaps(dir)) return key;
	}
	return null;
}

/**
 * `residentsDirPath`, refused at load when the operator's `PI_RESIDENTS_DIR` is, contains or lies inside the jobs dir,
 * the session store or the run history (`residentsDirCollision`). Only a value the operator set is refused: the default
 * sits under the per-account root beside the jobs dir, and refusing it would stop a worker that runs no resident because
 * some other folder was pointed above that root.
 */
function residentsDirRefusingOverlap(env) {
	const dir = residentsDirPath(env);
	if (!env.PI_RESIDENTS_DIR) return dir;
	const key = residentsDirCollision(dir, { jobsDir: jobsDirPath(env), sessionsDir: env.PI_SESSIONS_DIR || null, logsDir: logsDirPath(env) });
	if (key) throw configError(`PI_RESIDENTS_DIR (${resolve(dir)}) is, contains or lies inside ${key}: the residents' folders hold a writer's credential drop, so they share no folder with another store and its sweep. Point PI_RESIDENTS_DIR at a folder of its own, or remove the line for the default`);
	return dir;
}

/** The largest size a resident's entry may ask for, when unset (`INT-RESIDENTS-BLOCK`). */
export const RESIDENT_MAX_MEMORY_DEFAULT = "4g";
export const RESIDENT_MAX_CPUS_DEFAULT = "2";

/**
 * `PI_RESIDENT_MAX_MEMORY` and `PI_RESIDENT_MAX_CPUS` as `{ memMiB, cpuCenti }` (issue #1136): an entry asking for more is
 * refused before its start (`size-above-max`). The job size grammar (`parseMemory`, `parseCpus`); unset or empty is the
 * default; anything else refuses to boot naming the key.
 */
export function residentMaxFrom(env = process.env) {
	const read = (key, fallback, parse) => {
		const raw = env[key];
		try {
			return parse(raw === undefined || raw === "" ? fallback : raw);
		} catch (error) {
			throw configError(`${key}: ${error.message}`);
		}
	};
	return { memMiB: read("PI_RESIDENT_MAX_MEMORY", RESIDENT_MAX_MEMORY_DEFAULT, parseMemory), cpuCenti: read("PI_RESIDENT_MAX_CPUS", RESIDENT_MAX_CPUS_DEFAULT, parseCpus) };
}

/**
 * The residents dir, made ready, `ensureJobsDir`'s rule (issue #1136): inside the per-account root that root is secured
 * first; then it is created 0700 where it is new and must be a directory this account owns, since the owner of the
 * folder holding a resident's credential drop could swap the token a writer is handed. A `configError` on a refusal.
 */
export function ensureResidentsDir(residentsDir, { env = process.env, uid = currentUid(), fs = { mkdirSync, lstatSync, statSync, chmodSync } } = {}) {
	ensureUnderAccountRoot(residentsDir, { env, uid, fs });
	fs.mkdirSync(residentsDir, { recursive: true, mode: 0o700 });
	if (!Number.isInteger(uid)) return;
	const st = fs.statSync(residentsDir);
	if (!st.isDirectory()) throw configError(`the residents dir ${residentsDir} is not a directory: point PI_RESIDENTS_DIR at a directory this account owns`);
	if (st.uid !== uid) throw configError(`the residents dir ${residentsDir} is owned by uid ${st.uid}, not by this account (uid ${uid}), and that account could swap a resident's credential drop: point PI_RESIDENTS_DIR at a directory this account owns, or chown ${residentsDir} to this account`);
}

export function defaultSandboxDir(env = process.env, uid = currentUid()) {
	// Beside the per-job dirs, because a retained directory IS a per-job dir -- `cleanup` renames it here
	// rather than copying, which only stays atomic while both live on one filesystem. Created mode 0700 by
	// the retention step, since the OS temp dir is 1777 on POSIX and a retained tree holds a repository
	// clone plus the run's prompt.md/event.json. Exported so the admin extension resolves the same default
	// without calling loadConfig, which throws on unrelated env problems.
	//
	// Under temp deliberately, and unmoved by issue #290: a retained workspace is bounded by
	// PI_SANDBOX_RETENTION_HOURS and is disposable by design, so a swept temp dir costs nothing that the
	// sweep was not already going to take.
	return `${jobsDirPath(env, uid)}/sandboxes`.replace(/\\/g, "/");
}

/**
 * The home directory, or "" when this host cannot name one.
 *
 * `homedir()` throws on a host with no passwd entry (a bare uid in a container) and returns "" when
 * HOME is set but empty -- both measured. This takes `defaultWorkerName`'s posture below: a path is
 * never worth refusing boot for, so an unanswerable home degrades to the temp fallback rather than
 * throwing, and `underOsTempDir` is what makes that degradation VISIBLE instead of silent.
 */
export function safeHomeDir() {
	try {
		return homeOrEmpty(homedir());
	} catch {
		return "";
	}
}

/**
 * Normalise anything offered as a home directory to a usable string, or "".
 *
 * Split out of `safeHomeDir` because `home` is also a SEAM (doctor injects one to exercise the no-home
 * case on a host that has one), and a seam that only the guarded path validates is a guard with a hole:
 * `defaultLogsDir({}, null)` threw a TypeError before this existed. Blank-but-present is "" for the same
 * reason `loadConfig` spells the durable paths with `||` -- an empty value can only mask a working
 * default, never express one.
 */
function homeOrEmpty(home) {
	return typeof home === "string" ? home.trim() : "";
}

/**
 * The root of the two DURABLE stores: the run history and the settings overlay (issue #290).
 *
 * Under the home directory, NOT the OS temp dir. Linux leaves TMPDIR unset so the old default was
 * literally `/tmp/pi-dispatch`, and on the distros where /tmp is tmpfs that is RAM: the run history
 * REQ-DURABLE-RUN-HISTORY promises and every cap the operator tuned from the panel were gone on the
 * next reboot, while the queue beside them survived on Valkey's AOF volume.
 *
 * `~/.pi-dispatch` rather than a per-platform state dir (XDG_STATE_HOME, ~/Library/Application
 * Support, LOCALAPPDATA), for four reasons. This project has exactly ONE home-dir pattern and it is
 * this shape (`PI_CODING_AGENT_DIR || ~/.pi/agent`). docs/sessions.md already teaches
 * `~/.pi-dispatch/sessions` as the place to put the session store, so these two land beside a
 * directory the docs already tell an operator to create, and docs/backup.md can name one target.
 * `~/Library/Application Support` contains a space, and doctor prints copy-pasteable fix lines. And a
 * per-platform trio would be three new ENV reads needing their own env-internal markers, where
 * `homedir()` is a node:os call that the env-docs scan does not see at all.
 *
 * WITH NO HOME, this falls back to a temp path, and that is load-bearing rather than a leak: the fallback
 * is exactly what `underOsTempDir` detects, so doctor prints one line naming the path that will not
 * survive a reboot. Since issue #464 that fallback is the PER-ACCOUNT root (`accountTempRoot`,
 * `<tmp>/pi-dispatch-<euid>`), secured by `ensureUnderAccountRoot` as the jobs dir is: the old shared
 * `<tmp>/pi-dispatch` was created by whichever homeless account wrote first, and every other account's
 * records then failed to write, or landed in a directory another account controls. `legacyTempStateDir`
 * still names that OLD shared address, for doctor's migration hint, and is spelled out on its own.
 *
 * The temp fallback reads a BLANK `TMPDIR`/`TEMP` as absent rather than using it.
 * The pre-#290 code spelled this `??`, so `TMPDIR=""` composed the bare `/pi-dispatch` -- a path at the
 * filesystem root that a non-root worker cannot create, and one `underOsTempDir` cannot recognise either,
 * because an empty root is not a prefix of anything. The detector would then have reported "survives a
 * reboot" over a directory that does not even exist. `||` in both places is what keeps the fallback and
 * the detector describing the same world; it is the same rule `loadConfig` applies to PI_LOGS_DIR itself.
 */
function defaultStateDir(env = process.env, home = safeHomeDir(), uid = currentUid()) {
	// Strip the home dir's own trailing separator BEFORE composing, not after: stripping the composed
	// string only reaches a slash at the END, and `${"/home/u/"}/.pi-dispatch` puts one in the MIDDLE.
	const h = homeOrEmpty(home);
	if (h !== "") return `${h.replace(/\\/g, "/").replace(/\/+$/, "")}/.pi-dispatch`;
	return accountTempRoot(env, uid);
}

/**
 * The OS temp dir as this project reads it, or "/tmp".
 *
 * TRIMMED and stripped of a trailing separator, which is not cosmetic on either count. A whitespace-only
 * `TMPDIR` composed a RELATIVE path ("   /pi-dispatch/logs") that would resolve against whatever cwd the
 * worker was started in, and macOS hands back a trailing slash that otherwise rides into the `//` doctor
 * prints in its copy-pasteable fix lines. Blank reads as absent for the reason `defaultStateDir` explains.
 */
function tempRoot(env = process.env) {
	for (const raw of [env.TMPDIR, env.TEMP]) {
		const v = typeof raw === "string" ? raw.trim() : "";
		if (v !== "") return v.replace(/\\/g, "/").replace(/(?!^)\/+$/, "");
	}
	return "/tmp";
}

/** The address the durable stores had before issue #290, so doctor's migration hint can name it. */
export function legacyTempStateDir(env = process.env) {
	// The SHARED address every account used before issues #290 and #464; not a path anything writes any more.
	return `${tempRoot(env)}/pi-dispatch`;
}

/**
 * `PI_CONSOLE_PUBLIC_URL` (issue #920, part 3): the console's origin as the people who read the forge reach it, for the
 * link the worker puts in a run's artifacts comment. Unset or empty is null (the comment then names the job and links
 * nowhere). An `https://` origin, or `http://` on a loopback host only, with no credentials, path, query or fragment; a
 * trailing slash is dropped. Anything else refuses to boot naming the key: a link to the wrong place in a public comment
 * is worse than none. Read from this host's environment only, never a trigger.
 */
export function consolePublicUrlOf(env = process.env) {
	const raw = env.PI_CONSOLE_PUBLIC_URL;
	if (raw === undefined || raw === "") return null;
	let u;
	try {
		u = new URL(raw);
	} catch {
		throw configError("PI_CONSOLE_PUBLIC_URL must be the console's address, such as https://console.example.org");
	}
	const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
	if (!(u.protocol === "https:" || (u.protocol === "http:" && loopback))) throw configError("PI_CONSOLE_PUBLIC_URL must be an https:// address (http:// only on a loopback host)");
	if (u.username !== "" || u.password !== "" || (u.pathname !== "/" && u.pathname !== "") || u.search !== "" || u.hash !== "") throw configError("PI_CONSOLE_PUBLIC_URL must be an origin alone: no user, path, query or fragment");
	return u.origin;
}

/** The artifacts store's default (issue #920): beside the run history, which is what a run's files belong to. Exported so
 * the console resolves the same folder without loadConfig. */
export function defaultArtifactsDir(env = process.env, home = safeHomeDir(), uid = currentUid()) {
	return `${defaultStateDir(env, home, uid)}/artifacts`;
}

/** The artifacts store this environment names: `PI_ARTIFACTS_DIR`, else the default. */
export function artifactsDirPath(env = process.env, home) {
	return env.PI_ARTIFACTS_DIR || defaultArtifactsDir(env, home);
}

export function defaultLogsDir(env = process.env, home = safeHomeDir(), uid = currentUid()) {
	// Durable by default (issue #290, REQ-DURABLE-RUN-HISTORY): holds the per-run history sidecars and,
	// when PI_CAPTURE_JOB_LOGS=1, the raw logs. A worker-owned path that never enters the container env
	// allowlist (no-broad-env-into-container). Exported so the admin extension resolves the same default
	// without calling loadConfig, which throws on unrelated env problems -- and the admin resolving the
	// SAME answer is the whole point: a panel reading a different directory shows an empty history and
	// says nothing about why.
	return `${defaultStateDir(env, home, uid)}/logs`;
}

export function defaultSettingsFile(env = process.env, home = safeHomeDir(), uid = currentUid()) {
	// Durable by default, beside the run history (issue #290). Holds the runtime-tunable settings overlay
	// shared with the admin extension (INT-CONFIG-OVERLAY-CONTRACT); a worker-owned path that never
	// enters the container env allowlist (no-broad-env-into-container).
	//
	// Losing this file is not neutral: readOverlay treats a missing file as an EMPTY overlay, so a swept
	// settings.json silently restores the wider env cap. That is the same fail-open
	// DES-RUNTIME-SETTINGS-FILE-OVERLAY already refuses on a bad parse, arriving through the filesystem
	// instead of through the parser.
	return `${defaultStateDir(env, home, uid)}/settings.json`;
}

/**
 * The resolved run-history directory. ONE derivation, so loadConfig, the admin and doctor cannot drift.
 *
 * `home` is forwarded rather than resolved here: doctor injects a home seam (it has to, to exercise the
 * no-home case on a host that has one), and a helper that read the real homedir behind that seam's back
 * would answer a different question than the one doctor is asking. Passing `undefined` is what keeps the
 * ordinary caller on `safeHomeDir()`, since an undefined argument activates a default parameter.
 */
/**
 * The two boot files' paths, `??` and not `||`, EXPORTED so doctor asks the same question the worker does.
 *
 * The distinction is the whole reason these exist (issue #384). `??` keeps an empty string, so a blank
 * `PI_PAUSE_WINDOWS_FILE=` survives into the config, `start.mjs` loads it unconditionally and the boot
 * refuses; `logsDirPath` below uses `||` and falls back instead. Doctor had a copy of the `??` rule written
 * out by hand, which is how it came to warn about a deployment its own sibling check failed.
 */
export function pauseWindowsFilePath(env = process.env) {
	return env.PI_PAUSE_WINDOWS_FILE ?? null;
}

export function scopedLimitsFilePath(env = process.env) {
	return env.PI_SCOPED_LIMITS_FILE ?? null;
}

/** Issue #499. `??` like the two above: an empty value is a value, so the boot load refuses it rather than reading it
 *  as "no projects". */
export function projectsFilePath(env = process.env) {
	return env.PI_PROJECTS_FILE ?? null;
}

/** Issue #504. `??` like the projects key: an empty value is a value, so the boot load refuses it rather than reading
 *  it as "no envelope". Unset turns delegation off everywhere. */
export function envelopeFilePath(env = process.env) {
	return env.PI_ENVELOPE_FILE ?? null;
}

/** Issue #503. `??` like the two above, so an empty value is a value, which the loader refuses rather than reading the
 *  default file in its place. Unlike them, null does not turn anything off: it means the deployment folder's file. */
export function modelEndpointsFilePath(env = process.env) {
	return env.PI_MODEL_ENDPOINTS_FILE ?? null;
}

/** Issue #918, read exactly as `modelEndpointsFilePath` is: an empty value is a value the loader refuses, and null means
 *  the deployment folder's `private-endpoints.json`. */
export function privateEndpointsFilePath(env = process.env) {
	return env.PI_PRIVATE_ENDPOINTS_FILE ?? null;
}

export function logsDirPath(env = process.env, home) {
	return env.PI_LOGS_DIR || defaultLogsDir(env, home);
}

/** The checkpoint store's directory name under PI_SESSIONS_DIR when PI_CHECKPOINTS_DIR does not name one (issue #645). */
export const CHECKPOINTS_SUBDIR = ".checkpoints";

/**
 * The checkpoint store (issue #645): `PI_CHECKPOINTS_DIR`, else `<PI_SESSIONS_DIR>/.checkpoints`, else `null`, resolved
 * against the working directory so doctor and the worker name the same absolute path.
 *
 * DEFAULTED INSIDE THE SESSION STORE, and only there, on `sessionsDir`'s own reasoning: a checkpoint holds a job's
 * workspace, which is as PII-bearing as a transcript, so it gets no default of its own on a path nobody chose (a temp
 * dir above all). Where the operator already chose a private host-only directory for transcripts, a sibling inside it
 * inherits that decision. The DOT name keeps it out of the session reaper, which judges only key-shaped names and skips
 * dot names silently (`reapSessions`), so the session TTL never removes a checkpoint. `null` means the feature has
 * nowhere to write, and whatever uses it says so rather than writing somewhere.
 */
export function checkpointsDirPath(env = process.env) {
	if (env.PI_CHECKPOINTS_DIR) return resolve(env.PI_CHECKPOINTS_DIR);
	if (env.PI_SESSIONS_DIR) return resolve(env.PI_SESSIONS_DIR, CHECKPOINTS_SUBDIR);
	return null;
}

/**
 * Why the checkpoint store and the session store cannot share this layout, or `null` when they can (issue #645). Both
 * stores name their entries by 32 lower-case hex characters and each sweeps its own, so a layout where one store's
 * entries are the other's makes each sweep delete the other's folders: the session reaper removes a key-shaped
 * directory once it ages, whatever is inside it. Three layouts collide:
 *
 *   - the same directory (`PI_CHECKPOINTS_DIR` equal to `PI_SESSIONS_DIR`);
 *   - the session store INSIDE the checkpoint store, where the checkpoint sweep judges the session store's folders;
 *   - the checkpoint store inside the session store BELOW a key-shaped name (`<sessions>/<32 hex>[/...]`), which the
 *     session reaper takes for a session key and removes whole.
 *
 * The default (`<sessions>/.checkpoints`) and any other non-key child are fine: the reaper judges only key-shaped names
 * and skips dot names silently. Compared as resolved paths, the way both stores open them; a link between the two is
 * not followed, which a later realpath-based check could add if a layout ever needs it.
 */
export function checkpointStoreCollision(sessionsDir, checkpointsDir) {
	if (!sessionsDir || !checkpointsDir) return null;
	const sessions = resolve(sessionsDir);
	const checkpoints = resolve(checkpointsDir);
	if (sessions === checkpoints) return "they are the same directory";
	const inside = (child, parent) => {
		const rel = relative(parent, child);
		// `..` as a whole first segment only: a child literally named `..notes` is inside.
		return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel : null;
	};
	if (inside(sessions, checkpoints) !== null) return "the session store is inside the checkpoint store";
	const below = inside(checkpoints, sessions);
	if (below !== null && SESSION_KEY_PATTERN.test(below.split(sep)[0])) return "the checkpoint store is inside a session key's directory, which the session reaper removes whole";
	return null;
}

/** `checkpointsDirPath`, refused at load where it collides with the session store (`checkpointStoreCollision`). */
function checkpointsStoreRefusingCollision(env) {
	const dir = checkpointsDirPath(env);
	const why = checkpointStoreCollision(env.PI_SESSIONS_DIR || null, dir);
	if (why) {
		throw configError(`PI_CHECKPOINTS_DIR (${dir}) and PI_SESSIONS_DIR (${resolve(env.PI_SESSIONS_DIR)}) collide: ${why}, so the session reaper and the checkpoint sweep would delete each other's folders. Unset PI_CHECKPOINTS_DIR (the default is <PI_SESSIONS_DIR>/.checkpoints) or point it at a directory outside PI_SESSIONS_DIR`);
	}
	return dir;
}

/**
 * The resolved settings-overlay path. Lives HERE, beside `logsDirPath`, so the pair of durable stores has
 * one derivation each and `loadConfig` does not open-code either. `runtime-settings.mjs` re-exports it, so
 * `@edgehero/pi-dispatch/runtime-settings` stays the import path the admin and the probe fixture already
 * use; the alternative (config importing runtime-settings) would be a cycle, since that module reads
 * `defaultSettingsFile` from here.
 */
export function settingsFilePath(env = process.env, home) {
	return env.PI_SETTINGS_FILE || defaultSettingsFile(env, home);
}

/** One path in the slash alphabet these defaults are written in, with any trailing separators dropped. */
function slashy(p) {
	const s = posix.normalize(String(p).replace(/\\/g, "/")).replace(/\/+$/, "");
	return s === "" ? "/" : s;
}

/** A root's spellings: as written, plus its realpath when one resolves. Both count, for a root. */
function spellings(p, realpath) {
	const out = new Set([slashy(p)]);
	try {
		out.add(slashy(realpath(p)));
	} catch {
		// ENOENT is the NORMAL case, not an error: doctor asks this question before these directories
		// exist. The lexical spelling always remains, and the ROOT usually resolves even when the
		// candidate does not, which is what still catches macOS's /var -> /private/var on a fresh host.
	}
	return out;
}

/**
 * WHERE THE CANDIDATE'S BYTES ACTUALLY LAND, as one spelling.
 *
 * Deliberately not `spellings()`: unioning the written and resolved forms and accepting any match makes a
 * symlink that points OUT of the temp dir a false positive, and this check's stated posture is that a
 * false alarm on a durable path is the worse error. A resolved path is the honest answer to "will the OS
 * sweep this", so it wins whenever it exists. The dirname retry covers the ordinary case where the leaf
 * has not been created yet but its parent is a symlink; when neither resolves, the written form is all
 * there is, which is doctor's situation on a fresh host.
 */
function landingSpelling(p, realpath) {
	try {
		return slashy(realpath(p));
	} catch {
		// fall through to the parent
	}
	const written = slashy(p);
	const cut = written.lastIndexOf("/");
	if (cut > 0) {
		try {
			return `${slashy(realpath(written.slice(0, cut)))}${written.slice(cut)}`;
		} catch {
			// fall through to the written form
		}
	}
	return written;
}

/**
 * Directories a POSIX host clears without being asked, beyond whatever TMPDIR names.
 *
 * `/tmp` is here because it is what the pre-#290 default resolved to on Linux, where TMPDIR is unset,
 * and it is tmpfs on several distributions. The other three are the ones an operator most plausibly
 * reaches for while looking for somewhere fast: `/dev/shm` and `/run` are tmpfs by definition, so they
 * are RAM and do not survive a reboot at all (`/run` does not survive a service restart on some
 * layouts), and `/var/tmp` is swept by systemd-tmpfiles on a 30 day timer, which is the same order as
 * the run history's own retention window. Each of these would otherwise have been reported as durable.
 */
const POSIX_VOLATILE_ROOTS = Object.freeze(["/tmp", "/var/tmp", "/dev/shm", "/run"]);

/**
 * Does this path sit under a directory the OS is entitled to sweep (issue #290)?
 *
 * ADVISORY, and therefore FAILS OPEN -- the opposite posture from `withinRoots` in
 * secret-profiles.mjs and `folderUnderRoots` in the admin's read-model, which are boundaries and fail
 * closed. Nothing is gated on this answer; it decides whether doctor prints one warning. A false
 * alarm on a durable path is the worse error, because a warning an operator learns to skim is a
 * warning that stops working.
 *
 * It reuses `withinRoots`' ALGORITHM -- normalize, strip trailing separators, then `===` or
 * `startsWith(base + separator)` so a sibling like `<tmp>-notmine` cannot match -- but deliberately
 * does not call it. `withinRoots` compares in the NATIVE alphabet (path.sep), while every default in
 * this file is stored slash-normalized, so its Windows branch would be untestable anywhere but
 * Windows. Comparing in the alphabet the values are written in makes this checkable on every platform.
 *
 * Four cases it has to get right, all measured on this project's own hosts:
 *   - macOS TMPDIR carries a TRAILING SLASH, so the old default composed `<tmp>//pi-dispatch/logs`;
 *   - macOS /var/folders/... realpaths to /private/var/folders/..., so an operator's /private path
 *     is a FALSE NEGATIVE unless both sides are expanded;
 *   - `<tmp>-notmine/logs` is a FALSE POSITIVE for a bare prefix test;
 *   - realpathSync THROWS on a path that does not exist yet, which is doctor's ordinary situation.
 *
 * os.tmpdir() is checked beside TMPDIR/TEMP because it consults TMP internally, which covers a third
 * variable without naming one here. The literal "/tmp" is checked because it is what the pre-#290
 * default resolved to on Linux, where TMPDIR is unset.
 */
export function underOsTempDir(candidate, env = process.env, { realpath = realpathSync, osTmpDir = tmpdir, platform = process.platform } = {}) {
	if (typeof candidate !== "string" || candidate.trim() === "") return false;
	let tmp = "";
	try {
		tmp = osTmpDir();
	} catch {
		// A host that cannot name its own temp dir is not one to throw over from an advisory check.
	}
	const target = landingSpelling(candidate, realpath);
	// TEMP is consulted on WINDOWS ONLY. On POSIX it is not an OS temp variable, and plenty of shells
	// export one for a ported toolchain -- honouring it there turns an ordinary durable subtree into a
	// false "swept" verdict, which is the direction this check says it cares about most.
	const win = platform === "win32";
	for (const root of [env.TMPDIR, win ? env.TEMP : "", tmp, ...(win ? [] : POSIX_VOLATILE_ROOTS)]) {
		if (typeof root !== "string" || root.trim() === "") continue;
		for (const base of spellings(root, realpath)) {
			// `base` is "/" only when the root IS the filesystem root, where `${base}/` would be "//" and
			// match nothing. Everything absolute is under it, which is the honest answer for TMPDIR=/.
			if (target === base || target.startsWith(base === "/" ? "/" : `${base}/`)) return true;
		}
	}
	return false;
}

// WORKER_NAME_RE lives in worker-name.mjs (a leaf, for the capacity report) and is re-exported above; its reasons are there.

/** True when the name would collide with the run-history filename namespace. See WORKER_NAME_RE. */
const RESERVED_NAME_TAIL = /\.(json|log)$/i;

/**
 * A hostname reduced to something `WORKER_NAME_RE` accepts, for use as a DEFAULT only.
 *
 * Lowercased because macOS reports `Host-A.local` where Linux reports `host-a`: two spellings
 * of one machine would be two rows in the registry and two values in the run records. The `.local`
 * suffix is deliberately NOT stripped -- an OS-specific suffix rule is a rule someone has to remember,
 * and it costs nothing to keep.
 */
export function sanitizeWorkerName(raw) {
	const cleaned = String(raw ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9._-]/g, "-")
		.replace(/-{2,}/g, "-")
		.replace(/^[-.]+|[-.]+$/g, "")
		.slice(0, 64)
		.replace(/[-.]+$/, ""); // the slice can leave a trailing separator behind
	if (cleaned === "" || !WORKER_NAME_RE.test(cleaned)) return "worker";
	// The reserved tail is repaired by REPLACING the dot, never by appending: a suffix on a name already at
	// the 64-character ceiling would push it past, and a default that the validator would reject is a
	// second, weaker alphabet arriving by the back door. `host.json` becomes `host-json`, which is the same
	// length, still readable, and cannot match the tail again.
	return cleaned.replace(RESERVED_NAME_TAIL, (m) => `-${m.slice(1)}`);
}

/** This machine's name, sanitized. Exported so doctor and the admin resolve it without `loadConfig`. */
export function defaultWorkerName() {
	try {
		return sanitizeWorkerName(hostname());
	} catch {
		return "worker"; // hostname() can throw on a locked-down host; a name is never worth refusing boot for
	}
}

/**
 * THE ASYMMETRY IS THE DESIGN. A value the operator did not choose is repaired silently; a value they
 * typed is refused loudly and never quietly altered. Defaulting is a convenience, so it must not be able
 * to fail; declaring is a statement, so a typo in it must not become a different machine's name.
 */
export function workerName(env) {
	const declared = env.PI_WORKER_NAME;
	if (declared === undefined || declared === "") return defaultWorkerName();
	if (!WORKER_NAME_RE.test(declared)) {
		throw configError(`PI_WORKER_NAME must match ${WORKER_NAME_RE.source} (letters, digits, dot, underscore, hyphen; first character alphanumeric; at most 64): ${JSON.stringify(declared)}`);
	}
	if (RESERVED_NAME_TAIL.test(declared)) {
		throw configError(`PI_WORKER_NAME must not end in .json or .log: ${JSON.stringify(declared)} would collide with the run-history filenames in PI_LOGS_DIR`);
	}
	return declared;
}

/**
 * The worker's Azure DevOps auth config, or `null` when none is configured -- same presence rule as the
 * other two optional forges.
 */
export function loadAzureAuth(env) {
	const token = env.AZURE_TOKEN;
	if (typeof token !== "string" || token.trim() === "") return null;
	const source = env.AZURE_AUTH_SOURCE ?? "pat";
	if (source !== "pat") {
		throw configError(`AZURE_AUTH_SOURCE must be "pat" (got ${JSON.stringify(source)}) -- Azure DevOps has no App or installation-token equivalent, so there is no other source`);
	}
	const orgUrl = env.AZURE_ORG_URL;
	if (typeof orgUrl !== "string" || orgUrl.trim() === "") {
		throw configError("AZURE_ORG_URL is required when AZURE_TOKEN is set (e.g. https://dev.azure.com/your-org)");
	}
	return { source, orgUrl: orgUrl.trim().replace(/\/+$/, ""), tokenVar: "AZURE_TOKEN" };
}

/**
 * The worker's Forgejo auth config, or `null` when none is configured -- same presence rule as GitLab's.
 *
 * `FORGEJO_BOT_ID` rides here because a repository-scoped Forgejo token cannot call `GET /user`, so the
 * identity the bot-loop guard needs may have to be supplied rather than asked for (forgejo-identity.mjs).
 */
export function loadForgejoAuth(env) {
	const token = env.FORGEJO_TOKEN;
	if (typeof token !== "string" || token.trim() === "") return null;
	const source = env.FORGEJO_AUTH_SOURCE ?? "pat";
	if (source !== "pat") {
		throw configError(`FORGEJO_AUTH_SOURCE must be "pat" (got ${JSON.stringify(source)}) -- Forgejo has no App or installation-token equivalent, so there is no other source`);
	}
	const apiUrl = env.FORGEJO_URL;
	// No default instance, deliberately: Forgejo is self-hosted by nature and there is no forgejo.com to
	// fall back to. Guessing one would send an operator's token to a host they never named.
	if (typeof apiUrl !== "string" || apiUrl.trim() === "") {
		throw configError("FORGEJO_URL is required when FORGEJO_TOKEN is set -- there is no default Forgejo instance to fall back to");
	}
	return { source, apiUrl: apiUrl.trim(), tokenVar: "FORGEJO_TOKEN", botId: env.FORGEJO_BOT_ID ?? null };
}

/**
 * Forgejo's merge identity (issue #1231, `CONST-MERGE-NEVER-AUTOMATIC`'s delegated merge exception): `FORGEJO_MERGE_TOKEN`,
 * the token of a SECOND Forgejo account, an admin of each repository whose grants merge, held by the worker alone
 * (`WORKER_ONLY_SECRET_VARS`). `{ token }`, or null when unset, and every Forgejo grant in `merge` mode is then left
 * `merge-identity-missing`. It must not be the jobs' own token: that account opened the pull request, and Forgejo refuses
 * an author's approval, so an identity that could approve would be one person approving their own work. Its account is
 * read at first use (`GET /user`, so the token needs `read:user` beside `write:repository`) and refused there when it is
 * the jobs' account.
 */
export function loadForgejoMergeIdentity(env) {
	const token = (env.FORGEJO_MERGE_TOKEN ?? "").trim();
	if (token === "") return null;
	if (token === (env.FORGEJO_TOKEN ?? "").trim()) throw configError("FORGEJO_MERGE_TOKEN is the jobs' own FORGEJO_TOKEN: the merge identity must be a second Forgejo account, so no job's token can approve its own pull request");
	return { token };
}

/**
 * GitLab's merge identity (issue #1250), held as Forgejo's is: `GITLAB_MERGE_TOKEN`, the token of a SECOND GitLab account that
 * may merge into the default branch of each project whose grants merge (a Maintainer, under the rule the gate asks for).
 * `{ token }`, or null when unset, and every GitLab grant in `merge` mode is then left `merge-identity-missing`. GitLab takes an
 * author's own approval on its Free tier, so only its being another account keeps a job from approving its own work: its
 * account is read at first use (`GET /user`) and refused there when it is the jobs' account.
 */
export function loadGitLabMergeIdentity(env) {
	const token = (env.GITLAB_MERGE_TOKEN ?? "").trim();
	if (token === "") return null;
	if (token === (env.GITLAB_TOKEN ?? "").trim()) throw configError("GITLAB_MERGE_TOKEN is the jobs' own GITLAB_TOKEN: the merge identity must be a second GitLab account, so no job's token can merge its own merge request");
	return { token };
}

/**
 * The worker's GitLab auth config, or `null` when no GitLab is configured -- in which case the forge is
 * simply absent from the map and a gitlab job refuses at mint time with a message naming what is missing.
 *
 * Only `pat` exists, and deliberately so: GitLab has no App equivalent, so there is no stronger source to
 * offer and no choice to make. The variable is still named `GITLAB_AUTH_SOURCE` for symmetry with
 * `GITHUB_AUTH_SOURCE`, so an operator reading .env.example finds the same shape on both sides.
 */
export function loadGitLabAuth(env) {
	const token = env.GITLAB_TOKEN;
	if (typeof token !== "string" || token.trim() === "") return null;
	const source = env.GITLAB_AUTH_SOURCE ?? "pat";
	if (source !== "pat") {
		throw configError(`GITLAB_AUTH_SOURCE must be "pat" (got ${JSON.stringify(source)}) -- GitLab has no App equivalent, so there is no other source`);
	}
	return { source, apiUrl: env.GITLAB_URL ?? "https://gitlab.com", tokenVar: "GITLAB_TOKEN" };
}
