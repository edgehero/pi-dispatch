/**
 * The registry of keys (issue #1293, `INT-ENV-REGISTRY`, `DES-BROWSER-MANAGED-DEPLOYMENT`): every key of `.env.example`
 * classed once, so the console edits a host's `.env` by the same rules the host's own services read it by.
 *
 *   component  who reads it: worker, receiver, console, gateway, cli (the CLI and the /dispatch panel); several may.
 *   parse      the reader's own parse of one value (`loadConfig`'s helpers, never a copy of them): it throws on a value
 *              the service would refuse at boot. `exact` says the service refuses exactly what it refuses; a switch the
 *              service reads as "1 or anything else" is narrowed here to 0 or 1, which refuses more and never less
 *              (`worker/test/env-registry.test.mjs` holds both directions against `loadConfig`).
 *   sentence   one plain sentence of what it does, from its `.env.example` comment.
 *   restart    the services that read it only when they start, or "live" where its reader reads it at each use.
 *   widens     null, or `{ reason, when(before, after) }`: a change that can widen what jobs may do (egress turned off,
 *              the overlay's extensions turned on, a raised cap) gets its own line and a danger confirm.
 *   secret     write-only: its value is never shown, planned or answered; it reaches a host only sealed to that host's
 *              key (`INT-HOST-SEAL-KEY`, PR 5 of the round), as Add or Replace.
 *   class      where it may be edited from: `remote` (any host, through that host's worker), `local` (the console's own
 *              host only, through its setup child: a key that names a path, a script or an image the host would read,
 *              run or mount, or a key only the console reads), or `never` (no browser path, with its reason).
 *   scripts    null, or the scripts a value names (issue #1362): such a `local` key is taken from any console too once this
 *              machine's own `PI_SCRIPT_ROOTS` names folders, each script judged by the machine (`script-roots.mjs`).
 *
 * A value is a string here: what the file says (null for a key it does not set). Each parse takes the value and the key.
 */
import { MODEL_RELAY_SETTINGS } from "./model-relay-contract.mjs";
import {
	allowedModelsFrom, backendFloorOf, backendSet, boundedInt, consolePublicUrlOf, delimitedList, egressEnabled, optionalModelsFrom, forwardEnvList,
	githubIngestFrom, globalExtensionsEnabled, hostBudgetFrom, jobImageFrom, jobSizeFrom, lifecycleFeedEnabled, outcomesEnabled,
	liveTranscriptsEnabled, maxTurnsFrom, mergeGateSwitch, modelFrom, nonNegativeInt, optionalBoundedInt, parseAntigravityBin, parseOnFailure, parseOnNeedsPerson, positiveInt,
	providerFrom, receiptMirrorEnabled, residentMaxFrom, runProgressEnabled, usdSetting,
} from "./config.mjs";
import { parseRenewableProfiles, parseSecretBundleProfiles, parseSecretProfiles } from "./secret-profiles.mjs";
import { parseWaitProfiles } from "./wait-for.mjs";
import { SCRIPT_ROOTS_MAX } from "./script-roots.mjs";
import { BUILD_CACHE_KEEP_HOURS, BUILD_CACHE_KEEP_MAX_HOURS, DISK_CRITICAL_GB, DISK_CRITICAL_PERCENT, DISK_GB_MAX, DISK_LOW_GB, DISK_LOW_PERCENT, DISK_PERCENT_MAX } from "./disk-marks.mjs";
import { parseHealthProbes } from "./health-profiles.mjs";
import { SWEEP_INTERVAL_HOURS, SWEEP_INTERVAL_MAX_HOURS } from "./retention-sweep.mjs";
import { ARTIFACTS_RETENTION_DAYS_DEFAULT, RUN_MIRROR_MAX_RUNS_DEFAULT, RUN_MIRROR_MAX_RUNS_MAX, RUN_MIRROR_MAX_RUNS_MIN } from "./retention.mjs";
import { DOCTOR_INTERVAL_HOURS, DOCTOR_INTERVAL_MAX_HOURS } from "./doctor-spawner.mjs";
import { JOB_IDLE_MINUTES_DEFAULT, JOB_IDLE_MINUTES_MAX, JOB_MINUTES_MAX, JOB_STALL_MINUTES_DEFAULT } from "./job-limits.mjs";
import { WAIT_AFTER_MAX_DEFAULT_MS } from "./wait-for.mjs";
import { DEFERRED_START_MAX_DEFAULT_MS } from "./deferred-start.mjs";
import { FAULT_FIRST_TRY_MINUTES_DEFAULT, FAULT_RUNS_DEFAULT, FAULT_TRY_EVERY_MINUTES_DEFAULT } from "./fault-judge.mjs";
import { LOCK_WAIT_MAX_DEFAULT_MS } from "./named-locks.mjs";
import { HOST_LIMITS } from "./setup-contract.mjs";
import { PROVIDER_KEY_NAMES } from "./provider-key-names.mjs";
import { apiKeyVariable, needsHostAuthentication } from "./provider-key.mjs";
import { DEFAULT_MAX_TURNS, NO_LIMIT, isNoLimit } from "./no-limit.mjs";
import { isCreditKeyName } from "./plan-credit.mjs";
import { GOALS_LOOK_CAP_MICROS, TASK_DRAFT_CAP_MICROS, goalsLookCap, taskDraftCap } from "./task-draft-cap.mjs";

export const ENV_CLASSES = Object.freeze(["remote", "local", "never"]);
export const ENV_COMPONENTS = Object.freeze(["worker", "receiver", "console", "gateway", "cli"]);
/** The components a restart applies a key to; the cli reads its keys at each command, so it has none. */
export const ENV_RESTART_SERVICES = Object.freeze(["worker", "receiver", "console", "gateway"]);
/** The longest value the console sends for a key: a path or a list fits, a pasted file does not. */
export const ENV_VALUE_MAX = HOST_LIMITS.envValueMax;

const fail = (key) => { throw Object.assign(new Error(`invalid ${key}`), { piDispatchConfig: true }); };
/** One value through a reader that takes an environment: the key alone set to it. */
const on = (fn) => (value, key) => fn({ [key]: value });
/** Any single line; its shape is `envValueProblem`'s, and the host's boot check judges the rest. */
const text = (value) => value;
/** A switch the service reads as on for exactly "1": narrowed to 0 or 1 here. */
const switch01 = (value, key) => (value === "0" || value === "1" ? value === "1" : fail(key));
/** A word from a closed list; the words ride on the parser, for the console's choice. */
const oneOf = (...words) => Object.assign((value, key) => (words.includes(value) ? value : fail(key)), { choices: Object.freeze(words) });
/** A path: absolute, as every path key's reader wants it written from a browser. */
const path = (value, key) => (/^(?:\/|[A-Za-z]:[\\/])/.test(value) ? value : fail(key));
/** A list of folders, each a path, split as the service splits it. */
const folders = (value, key) => { const list = delimitedList(value); return list.length > 0 && list.length <= SCRIPT_ROOTS_MAX ? list.map((one) => path(one, key)) : fail(key); };
/** The folders runs may start in: each a path; what is in each, its own machine judges at the save (`run-roots.mjs`). */
const runFolders = (value, key) => { const list = delimitedList(value); return list.length > 0 && list.length <= 32 ? list.map((one) => path(one, key)) : fail(key); };
/** A name list (`PI_FORWARD_ENV`'s, read with egress off: the host's boot check adds the egress rule). */
const names = (value) => forwardEnvList(value, false);
/** The console's own switches (`consoleConfig`'s `flag`): 1, or 0 and unset for off. */
const consoleFlag = (value, key) => (value === "0" || value === "1" ? value === "1" : fail(key));
const consoleInt = (min, max) => (value, key) => (/^[0-9]{1,6}$/.test(value.trim()) && Number(value.trim()) >= min && Number(value.trim()) <= max ? Number(value.trim()) : fail(key));

// What a change widens, in four directions. A value that does not parse counts as widening: the safe side.
const read = (entry, key, value) => { try { return { ok: true, v: value === null ? undefined : entry(value, key) }; } catch { return { ok: false }; } };
/** A switch whose OFF widens (`PI_EGRESS`): on before, off after. */
const turnedOff = (reason, isOn) => ({ reason, when: (before, after, key) => isOn(before, key) !== false && isOn(after, key) === false });
/** A switch whose ON widens. */
const turnedOn = (reason, isOn) => ({ reason, when: (before, after, key) => isOn(before, key) !== true && isOn(after, key) !== false });
/**
 * A bound that is raised, or lifted (`unbounded`: unset means no bound at all; or the word `none`, issue #1456). A value that
 * is no number at all counts as no bound, the safe side: a comparison with NaN is false both ways, and "none" compared as a
 * number read as no widening.
 */
const raised = (reason, parse, { unbounded = false, fallback } = {}) => ({
	reason,
	when: (before, after, key) => {
		const n = (value) => {
			if (value === null) return unbounded ? Infinity : fallback;
			const got = read(parse, key, value);
			const bound = !got.ok || isNoLimit(got.v) ? Infinity : Number(got.v);
			return Number.isNaN(bound) ? Infinity : bound;
		};
		return n(after) > n(before);
	},
});
/** Any value set where it was not, or set to another. */
const anySet = (reason) => ({ reason, when: (before, after) => after !== null && after !== before });
/** A list that gains a member, or is lifted. */
const listGrows = (reason, list) => ({
	reason,
	when: (before, after, key) => {
		const of = (value) => { try { return value === null ? null : list(value, key); } catch { return undefined; } };
		const b = of(before), a = of(after);
		if (a === undefined || b === undefined) return true;
		if (a === null) return b !== null;
		if (b === null) return false;
		return a.some((x) => !b.map(String).includes(String(x)));
	},
});

const flagOn = (fn) => (value, key) => { if (value === null) return fn({}); try { return fn({ [key]: value }); } catch { return undefined; } };
const oneIsOn = (value) => (value === null ? false : value === "1");

const W = ["worker"], R = ["receiver"], WR = ["worker", "receiver"], C = ["console"], CLI = ["cli"];

/**
 * The control a form draws for a key, read off its own parser so the two cannot disagree: `switch` (it takes 1 and 0 and
 * nothing else of the digits), a closed list (`{ choices }`), `number` (a whole number, no word and no fraction), or
 * `text`.
 */
function inputOf(parse, name) {
	const takes = (v) => { try { parse(v, name); return true; } catch { return false; } };
	if (Array.isArray(parse.choices)) return Object.freeze({ choices: parse.choices });
	if (takes("1") && takes("0") && !takes("2") && !takes("x")) return "switch";
	if (takes("on") && takes("off") && !takes("x")) return Object.freeze({ choices: Object.freeze(["on", "off"]) });
	if (name === "GITHUB_INGEST") return Object.freeze({ choices: Object.freeze(["webhook", "poll", "both"]) });
	// A decimal (dollars, CPUs) stays text: a number field's whole-number step would refuse 2.50 in the browser. So does a key
	// that takes the word for no limit (issue #1456), which a number field can neither take nor show.
	if (takes(NO_LIMIT)) return "text";
	if ((takes("7") || takes("30") || takes("1000") || takes("10000")) && !takes("x") && !takes("1.5")) return "number";
	return "text";
}

function key(component, sentence, { parse = text, exact = false, secret = false, cls = "remote", reason = null, widens = null, scripts = null, restart } = {}) {
	const services = restart ?? component.filter((c) => ENV_RESTART_SERVICES.includes(c));
	return Object.freeze({ component: Object.freeze([...component]), parse, exact, sentence, restart: services.length > 0 ? Object.freeze([...services]) : "live", widens: widens ? Object.freeze(widens) : null, secret, class: cls, reason, scripts, input: null });
}
const local = (reason) => ({ cls: "local", reason });
const never = (reason) => ({ cls: "never", reason });
const PATH_READ = "a path this host reads or writes; chosen from another host it could point the service at any file there";
const SCRIPT_RUN = "names scripts this host runs; from another host it could make it run anything";
const CONSOLE_OWN = "only the console reads it, from its own host's .env";
const SECRET = { secret: true };

/** How much each setting of the model relay holds a job to (issue #1311). */
const RELAY_STRICTNESS = Object.freeze({ off: 0, count: 1, auto: 2, enforce: 3 });

const capRaised = "a higher cap lets jobs spend more";

const ENTRIES = {
	ANTHROPIC_API_KEY: key(W, "The provider key jobs use when the provider is Anthropic; pi names the variable for each provider.", SECRET),
	PI_AUTH_FROM_PI: key(W, "Whether a job may use the key in this host's pi login when the .env holds none; 0 turns that off.", { parse: switch01 }),
	PI_AUTH_CONNECTIONS_FILE: key(W, "The file of subscription bindings that own their providers, with no API key fallback.", { parse: path, ...local(PATH_READ) }),
	PI_AUTH_STORE_DIR: key(W, "Where this host keeps its subscription credentials, never under a job's folders.", { parse: path, ...local(PATH_READ) }),
	PI_ANTIGRAVITY_BIN: key(W, "Where Google's own agent is on this host, so its worker can say how full its limits are.", { parse: (value) => parseAntigravityBin(value), exact: true, ...local("names a program this host runs; from another host it could make it run anything") }),
	PI_QUOTA_RESERVE_PERCENT: key(W, "The share of a Claude subscription window above which only jobs of triggers with a quota reserve start.", { parse: on((env) => optionalBoundedInt(env, Object.keys(env)[0], 1, 99)), exact: true }),
	PI_OPTIONAL_MODELS: key(W, "The helper models a job may start and go on without while their plan is full or signed out.", { parse: on(optionalModelsFrom), exact: true }),
	PI_MERGE_GATE: key(W, "The merge gate's switch: on unless set to off.", { parse: (value) => mergeGateSwitch(value), exact: true, widens: turnedOn("a merge grant in merge mode may approve and merge again", (value) => { try { return mergeGateSwitch(value ?? undefined); } catch { return undefined; } }) }),
	PI_PROVIDER: key(W, "The provider a job runs on when its trigger names none.", { parse: on(providerFrom), exact: true }),
	PI_MODEL: key(W, "The exact model a job runs when its trigger names none.", { parse: on(modelFrom), exact: true }),
	PI_ALLOWED_MODELS: key(W, "The only models a job may call, as provider/model pairs; unset allows any.", { parse: on(allowedModelsFrom), exact: true, widens: listGrows("jobs may call models the list kept out", (value, k) => allowedModelsFrom({ [k]: value })) }),
	PI_MAX_TURNS: key(W, "The most turns one job may take, or none for no turn limit.", { parse: on(maxTurnsFrom), exact: true, widens: raised("more turns let one job spend more", (v, k) => maxTurnsFrom({ [k]: v }), { fallback: DEFAULT_MAX_TURNS }) }),
	PI_JOB_IDLE_MINUTES: key(W, "How many minutes a job may do nothing before it is stopped.", { parse: on((env) => boundedInt(env, "PI_JOB_IDLE_MINUTES", JOB_IDLE_MINUTES_DEFAULT, 1, "", JOB_IDLE_MINUTES_MAX)), exact: true }),
	PI_JOB_STALL_MINUTES: key(W, "How many minutes a job may take no AI step before it is stopped; 0 turns it off.", { parse: on((env) => nonNegativeInt(env, "PI_JOB_STALL_MINUTES", JOB_STALL_MINUTES_DEFAULT, JOB_MINUTES_MAX)), exact: true }),
	PI_JOB_MAX_MINUTES: key(W, "A wall clock ceiling in minutes for every job; unset is none.", { parse: on((env) => optionalBoundedInt(env, "PI_JOB_MAX_MINUTES", 1, JOB_MINUTES_MAX)), exact: true, widens: raised("a job may run longer", (v, k) => optionalBoundedInt({ [k]: v }, k, 1, JOB_MINUTES_MAX), { unbounded: true }) }),
	PI_DAILY_CAP: key(W, "The most job containers started in a day.", { parse: on((env) => positiveInt(env, "PI_DAILY_CAP", 25)), exact: true, widens: raised(capRaised, (v, k) => positiveInt({ [k]: v }, k, 25), { fallback: 25 }) }),
	PI_WEEKLY_CAP: key(W, "The most job containers started in a week; unset is no weekly window.", { parse: on((env) => optionalBoundedInt(env, "PI_WEEKLY_CAP", 1)), exact: true, widens: raised(capRaised, (v, k) => optionalBoundedInt({ [k]: v }, k, 1), { unbounded: true }) }),
	PI_MONTHLY_CAP: key(W, "The most job containers started in a month; unset is no monthly window.", { parse: on((env) => optionalBoundedInt(env, "PI_MONTHLY_CAP", 1)), exact: true, widens: raised(capRaised, (v, k) => optionalBoundedInt({ [k]: v }, k, 1), { unbounded: true }) }),
	PI_SOFT_HOLD_PCT: key(W, "The share of any window's cap at which new starts pause while running jobs finish.", { parse: on((env) => optionalBoundedInt(env, "PI_SOFT_HOLD_PCT", 1, 99)), exact: true }),
	PI_MAX_TOKENS: key(W, "The most tokens one job may use before its runner stops it; unset is no bound.", { parse: on((env) => optionalBoundedInt(env, "PI_MAX_TOKENS", 1)), exact: true, widens: raised(capRaised, (v, k) => optionalBoundedInt({ [k]: v }, k, 1), { unbounded: true }) }),
	PI_DAILY_TOKEN_CAP: key(W, "The most tokens this host's jobs may use in a day; unset is no bound.", { parse: on((env) => optionalBoundedInt(env, "PI_DAILY_TOKEN_CAP", 1)), exact: true, widens: raised(capRaised, (v, k) => optionalBoundedInt({ [k]: v }, k, 1), { unbounded: true }) }),
	PI_MAX_COST_USD: key(W, "The most dollars one job may spend.", { parse: on((env) => usdSetting(env, "PI_MAX_COST_USD")), exact: true, widens: raised(capRaised, (v) => Number(v), { unbounded: true }) }),
	PI_DAILY_COST_USD: key(W, "The most dollars jobs may spend in a day.", { parse: on((env) => usdSetting(env, "PI_DAILY_COST_USD")), exact: true, widens: raised(capRaised, (v) => Number(v), { unbounded: true }) }),
	PI_WEEKLY_COST_USD: key(W, "The most dollars jobs may spend in a week.", { parse: on((env) => usdSetting(env, "PI_WEEKLY_COST_USD")), exact: true, widens: raised(capRaised, (v) => Number(v), { unbounded: true }) }),
	PI_MONTHLY_COST_USD: key(W, "The most dollars jobs may spend in a month.", { parse: on((env) => usdSetting(env, "PI_MONTHLY_COST_USD")), exact: true, widens: raised(capRaised, (v) => Number(v), { unbounded: true }) }),
	PI_TASK_DRAFT_COST_USD: key([...W, "console"], "The most dollars one draft of a task may spend, with pictures or without, and one ask for a request's steps, at most 1.00; 0 turns both off.", { parse: on(taskDraftCap), exact: true, widens: raised(capRaised, (v, k) => taskDraftCap({ [k]: v }), { fallback: TASK_DRAFT_CAP_MICROS }), restart: W }),
	PI_GOALS_LOOK_COST_USD: key([...W, "console"], "The most dollars one look of pi at the goals may spend, at most 1.00; 0 turns every look off.", { parse: on(goalsLookCap), exact: true, widens: raised(capRaised, (v, k) => goalsLookCap({ [k]: v }), { fallback: GOALS_LOOK_CAP_MICROS }), restart: W }),
	PI_CONCURRENCY: key(W, "How many jobs this host runs at once.", { parse: on((env) => positiveInt(env, "PI_CONCURRENCY", 3)), exact: true, widens: raised("more jobs run at once, so more is spent at once", (v, k) => positiveInt({ [k]: v }, k, 3), { fallback: 3 }) }),
	VALKEY_URL: key([...WR, "console", "gateway", "cli"], "Where the queue is.", never("the way to the queue itself, which every request travels through; changed from a browser it could cut the host off")),
	VALKEY_PASSWORD: key([...WR, "console", "cli"], "The queue's password, sent by every client.", { ...SECRET, ...never("the key to the queue itself, the trust boundary every request crosses") }),
	PI_VALKEY_PORT: key(CLI, "The port the compose file publishes its Valkey on.", never("where the queue listens; changed from a browser it could cut every host off from it")),
	PI_MODEL_RELAY: key(W, "Whether jobs get a token of their own instead of the model key: auto, count, enforce or off.", { parse: oneOf(...MODEL_RELAY_SETTINGS), exact: true, widens: { reason: "jobs hold the model key itself again, or nothing outside a job stops it past its cap", when: (before, after) => (RELAY_STRICTNESS[after ?? "auto"] ?? 0) < (RELAY_STRICTNESS[before ?? "auto"] ?? 3) } }),
	PI_MODEL_RELAY_PORT: key([...W, "cli"], "The port the model relay listens on.", never("where every job hands in its model calls; changed from a browser, jobs could not reach it until the proxy's rules follow")),
	PI_VALKEY_LISTEN: key(CLI, "The one address of this machine's own that its Valkey listens on besides 127.0.0.1.", never("opens the queue to a network; only the console on Valkey's own machine, started with --host-setup, changes it")),
	PI_VALKEY_SHARED: key([...W, "cli"], "Whether a Valkey another account holds may be used on purpose.", never("lets other accounts read and drain this deployment's jobs, a decision made on the host")),
	PI_WORKER_NAME: key([...WR, "gateway", "console"], "What this machine calls itself in the fleet.", never("the name every host request is addressed by; changed from a browser the host would stop answering its own queue")),
	PI_JOB_IMAGE: key(W, "The image a job runs when its trigger names none.", { parse: on(jobImageFrom), exact: true, ...local("names the image every job runs with its credentials inside; from another host it could run anything") }),
	PI_JOB_MEMORY: key(W, "How much memory each job container gets unless its project sets its own.", { parse: on(jobSizeFrom), exact: true }),
	PI_JOB_CPUS: key(W, "How many CPUs each job container gets unless its project sets its own.", { parse: on(jobSizeFrom), exact: true }),
	PI_HOST_MEMORY_BUDGET: key(W, "How much memory this host's jobs may hold together: auto, a value or off.", { parse: on((env) => hostBudgetFrom(env)), exact: true }),
	PI_HOST_CPU_BUDGET: key(W, "How many CPUs this host's jobs may hold together: auto, a value or off.", { parse: on((env) => hostBudgetFrom(env)), exact: true }),
	PI_HOST_RESERVE_MEMORY: key(W, "How much memory auto leaves for the host itself.", { parse: on((env) => hostBudgetFrom(env)), exact: true }),
	PI_HOST_RESERVE_CPUS: key(W, "How many CPUs auto leaves for the host itself.", { parse: on((env) => hostBudgetFrom(env)), exact: true }),
	PI_JOBS_DIR: key([...W, "cli"], "Where each job's inputs live while it runs.", { parse: path, ...local(PATH_READ) }),
	PI_RESIDENTS_DIR: key(W, "Where each resident's host folders live.", { parse: path, ...local(PATH_READ) }),
	PI_RESIDENT_MAX_MEMORY: key(W, "The most memory a resident's entry may ask for.", { parse: on(residentMaxFrom), exact: true }),
	PI_RESIDENT_MAX_CPUS: key(W, "The most CPUs a resident's entry may ask for.", { parse: on(residentMaxFrom), exact: true }),
	PI_LOGS_DIR: key([...WR, "console"], "Where the run history and its records land.", { parse: path, ...local(PATH_READ) }),
	PI_CAPTURE_JOB_LOGS: key(W, "Whether raw container output is also written beside each run record; it carries issue text.", { parse: switch01 }),
	PI_LIVE_TRANSCRIPTS: key(W, "Whether each running job's transcript is published to Valkey for the console to show live.", { parse: on(liveTranscriptsEnabled), exact: true }),
	PI_RUN_PROGRESS: key(W, "Whether each running job's turns, steps and tool are published for the console to show.", { parse: on(runProgressEnabled), exact: true }),
	PI_LOG_RETENTION_DAYS: key(WR, "How many days run records are kept; 0 keeps them.", { parse: on((env) => nonNegativeInt(env, "PI_LOG_RETENTION_DAYS", 30)), exact: true }),
	PI_OUTCOMES: key(W, "Whether what became of each forge run's work is followed: its pull request, checks and merge.", { parse: on(outcomesEnabled), exact: true }),
	PI_LIFECYCLE_FEED: key(WR, "Whether the job lifecycle feed is written in the logs folder.", { parse: on(lifecycleFeedEnabled), exact: true }),
	PI_LIFECYCLE_RECEIPTS: key(W, "Whether the worker also records GitHub label receipts in the local lifecycle feed. Requires the feed to be enabled.", { parse: on(receiptMirrorEnabled), exact: true }),
	PI_CONSOLE_AUDIT_RETENTION_DAYS: key(W, "How many days the console's audit trail is kept; 0 keeps it.", { parse: on((env) => nonNegativeInt(env, "PI_CONSOLE_AUDIT_RETENTION_DAYS", 30)), exact: true }),
	PI_RUN_MIRROR_MAX_RUNS: key(W, "How many runs the shared run index keeps.", { parse: on((env) => boundedInt(env, "PI_RUN_MIRROR_MAX_RUNS", RUN_MIRROR_MAX_RUNS_DEFAULT, RUN_MIRROR_MAX_RUNS_MIN, "", RUN_MIRROR_MAX_RUNS_MAX)), exact: true }),
	PI_SWEEP_INTERVAL_HOURS: key(W, "How often the retention sweeps run again while the worker is up; 0 sweeps at start only.", { parse: on((env) => nonNegativeInt(env, "PI_SWEEP_INTERVAL_HOURS", SWEEP_INTERVAL_HOURS, SWEEP_INTERVAL_MAX_HOURS)), exact: true }),
	PI_DISK_LOW_PERCENT: key(W, "Below this percentage of a disk free, or below PI_DISK_LOW_GB where that is less, the machine cleans up what pi-dispatch may remove; 0 never does.", { parse: on((env) => nonNegativeInt(env, "PI_DISK_LOW_PERCENT", DISK_LOW_PERCENT, DISK_PERCENT_MAX)), exact: true }),
	PI_DISK_LOW_GB: key(W, "The most free GB of a disk the clean-up asks for, on a large disk less than its percentage; 0 is the percentage alone.", { parse: on((env) => nonNegativeInt(env, "PI_DISK_LOW_GB", DISK_LOW_GB, DISK_GB_MAX)), exact: true }),
	PI_DISK_CRITICAL_PERCENT: key(W, "Below this percentage of a disk free, or below PI_DISK_CRITICAL_GB where that is less, this worker starts no new job; 0 never holds one.", { parse: on((env) => nonNegativeInt(env, "PI_DISK_CRITICAL_PERCENT", DISK_CRITICAL_PERCENT, DISK_PERCENT_MAX)), exact: true }),
	PI_DISK_CRITICAL_GB: key(W, "The most free GB of a disk a new job asks for, on a large disk less than its percentage; 0 is the percentage alone.", { parse: on((env) => nonNegativeInt(env, "PI_DISK_CRITICAL_GB", DISK_CRITICAL_GB, DISK_GB_MAX)), exact: true }),
	PI_BUILD_CACHE_KEEP_HOURS: key(W, "Docker build cache used within this many hours is kept when the machine cleans up.", { parse: on((env) => boundedInt(env, "PI_BUILD_CACHE_KEEP_HOURS", BUILD_CACHE_KEEP_HOURS, 1, "", BUILD_CACHE_KEEP_MAX_HOURS)), exact: true }),
	PI_DOCTOR_INTERVAL_HOURS: key(W, "How often the worker runs doctor and publishes its checks; 0 runs none of its own.", { parse: on((env) => nonNegativeInt(env, "PI_DOCTOR_INTERVAL_HOURS", DOCTOR_INTERVAL_HOURS, DOCTOR_INTERVAL_MAX_HOURS)), exact: true }),
	PI_UPDATES_LOOK: key(W, "Whether this host looks once a day for a newer pi and newer staged extensions.", { parse: switch01 }),
	PI_HOST_REQUESTS: key(W, "Whether this host's worker takes requests from the console.", never("the host's own opt out of every browser request; a browser that could set it could also lift it")),
	PI_UPDATES_PROXY: key(W, "A proxy for the update look's requests.", { parse: text }),
	PI_UPDATES_REGISTRY: key(W, "A registry the update look asks instead of the public one.", local("a registry decides which code this host is offered as an update")),
	PI_SANDBOX_DIR: key([...W, "cli"], "Where a finished run's folder is kept so it can be opened again.", { parse: path, ...local(PATH_READ) }),
	PI_SANDBOX_HOSTS_FILE: key([...C, "cli"], "The file of terminal targets for opening a host's sandboxes.", { parse: path, ...local(PATH_READ) }),
	PI_SANDBOX_GATEWAYS_FILE: key(C, "The file that enrolls the browser terminal gateway.", { parse: path, ...local(PATH_READ) }),
	PI_SANDBOX_RETENTION_HOURS: key(W, "How many hours a finished run's workspace is kept to open again; 0 keeps none.", { parse: on((env) => nonNegativeInt(env, "PI_SANDBOX_RETENTION_HOURS", 24)), exact: true }),
	PI_SANDBOX_PIN_DAYS: key([...W, "cli"], "How many days a pinned workspace is kept.", { parse: on((env) => nonNegativeInt(env, "PI_SANDBOX_PIN_DAYS", 7)), exact: true }),
	// The gateway reads it too, at its own start: it is no service a host request restarts (the browser terminal is PR 6's).
	PI_SANDBOX_IDLE_MINUTES: key([...W, "gateway"], "How many idle minutes before a sandbox shell closes itself; 0 never.", { parse: on((env) => nonNegativeInt(env, "PI_SANDBOX_IDLE_MINUTES", 30)), exact: true, restart: ["worker"] }),
	PI_ARTIFACTS_DIR: key([...W, "console"], "Where the files a job leaves are kept after it.", { parse: path, ...local(PATH_READ) }),
	PI_ARTIFACTS_MAX_FILES: key(W, "How many files one run may keep; 0 keeps none.", { parse: on((env) => nonNegativeInt(env, "PI_ARTIFACTS_MAX_FILES", 20, 200)), exact: true }),
	PI_ARTIFACTS_MAX_FILE_MB: key(W, "The largest one kept file may be, in MiB.", { parse: on((env) => boundedInt(env, "PI_ARTIFACTS_MAX_FILE_MB", 10, 1, "", 1024)), exact: true }),
	PI_ARTIFACTS_MAX_RUN_MB: key(W, "The most one run may keep in all, in MiB.", { parse: on((env) => boundedInt(env, "PI_ARTIFACTS_MAX_RUN_MB", 25, 1, "", 4096)), exact: true }),
	PI_ARTIFACTS_RETENTION_DAYS: key(W, "How many days a run's files are kept; 0 keeps them.", { parse: on((env) => nonNegativeInt(env, "PI_ARTIFACTS_RETENTION_DAYS", ARTIFACTS_RETENTION_DAYS_DEFAULT)), exact: true }),
	PI_ARTIFACTS_RENDER_HTML: key(C, "Whether the console opens a kept HTML page as a page, in a frame that runs no script.", { parse: consoleFlag, ...local(CONSOLE_OWN) }),
	PI_ARTIFACTS_SCRIPTS: key(C, "Whether a kept page's own scripts run inside the console's sealed frame.", { parse: consoleFlag, ...local(CONSOLE_OWN), widens: turnedOn("a page a job wrote runs its own scripts in a person's browser", (value) => (value === null ? false : value === "1" ? true : value === "0" ? false : undefined)) }),
	PI_CUSTOM_VIEWS: key(C, "Whether this console draws a page somebody made as a view of a project, with that project's numbers.", { parse: consoleFlag, ...local(CONSOLE_OWN), widens: turnedOn("a page an agent or a job drew is given a project's numbers in a person's browser again", (value) => (value === null || value === "1" ? true : value === "0" ? false : undefined)) }),
	PI_CONSOLE_PUBLIC_URL: key(W, "The console's address as reviewers reach it, for the link in a run's comment.", { parse: on(consolePublicUrlOf), exact: true }),
	PI_SESSIONS_DIR: key(W, "Where saved agent sessions live, so a trigger can resume one.", { parse: path, ...local(PATH_READ) }),
	PI_SESSIONS_TTL_DAYS: key(W, "How many days a saved session may be resumed and is kept; 0 keeps it.", { parse: on((env) => nonNegativeInt(env, "PI_SESSIONS_TTL_DAYS", 14)), exact: true }),
	PI_SESSION_MAX_BYTES: key(W, "The largest saved session that is still resumed; 0 is no cap.", { parse: on((env) => nonNegativeInt(env, "PI_SESSION_MAX_BYTES", 8 * 1024 * 1024)), exact: true }),
	PI_SESSION_MAX_AGE_DAYS: key(W, "How old a conversation may be and still be resumed; 0 is no bound.", { parse: on((env) => nonNegativeInt(env, "PI_SESSION_MAX_AGE_DAYS", 0)), exact: true }),
	PI_SESSION_MAX_RESUME_CHAIN: key(W, "How many times in a row one session may be resumed; 0 is no bound.", { parse: on((env) => nonNegativeInt(env, "PI_SESSION_MAX_RESUME_CHAIN", 0)), exact: true }),
	PI_SESSION_MAX_CONTEXT_PCT: key(W, "How full a saved session's context may be and still be resumed.", { parse: on((env) => optionalBoundedInt(env, "PI_SESSION_MAX_CONTEXT_PCT", 1, 100)), exact: true }),
	PI_SESSIONS_ALLOW_GH_SOURCE: key(W, "Whether a resumed job may mint its token from the gh login.", { parse: switch01, widens: turnedOn("a resumed job may carry the whole gh login, saved in its session file", (value) => oneIsOn(value)) }),
	PI_CHECKPOINTS_DIR: key(W, "Where workspace checkpoints of durable runs live.", { parse: path, ...local(PATH_READ) }),
	// Issue #1322 (PR 11): read by the worker at each backup or restore request (so no restart), and `local` as every path
	// key is, with its own reason: a restore puts back the .env it finds under it.
	PI_BACKUP_DIR: key(W, "Where Back up now writes this host's backups, a new folder for each, and where Restore finds them.", { parse: path, restart: [], ...local("where this host writes copies of its secrets, and where a restore reads its .env back from; chosen from another host it could make a restore read a folder someone else wrote") }),
	PI_TRIGGERS_FILE: key([...WR, "console"], "The triggers file the worker and the receiver read.", { parse: path, ...local(PATH_READ) }),
	PI_PAUSE_WINDOWS_FILE: key([...W, "console"], "The file of quiet hours per folder or repository.", { parse: path, ...local(PATH_READ) }),
	PI_SCOPED_LIMITS_FILE: key(W, "The file of caps per repository, folder and project.", { parse: path, ...local(PATH_READ) }),
	PI_PROJECTS_FILE: key(W, "The file of named groups of repositories and folders.", { parse: path, ...local(PATH_READ) }),
	PI_ENVELOPE_FILE: key(W, "The allocation envelope's file.", { parse: path, ...local(PATH_READ) }),
	PI_SUBSCRIPTIONS_FILE: key([...W, ...CLI], "The file of subscription plan prices, for cost reports only.", { parse: path, ...local(PATH_READ) }),
	PI_SETTINGS_FILE: key([...W, "console"], "The runtime settings file the worker reads at each job.", { parse: path, ...local(PATH_READ) }),
	PI_DISPATCH_DEPLOYMENT_FILE: key(CLI, "The deployment pointer the /dispatch panel reads.", { parse: path, ...local(PATH_READ) }),
	PI_GLOBAL_PI_DIR: key(W, "The folder of this host's pi setup mounted into every job.", { parse: path, ...local("a folder mounted into every job; from another host it could hand jobs any folder there") }),
	PI_GLOBAL_ALLOW_EXTENSIONS: key(W, "Whether the overlay's staged extensions load in jobs; 0 keeps them staged but dormant.", { parse: on(globalExtensionsEnabled), exact: true, widens: turnedOn("the overlay's extensions run inside every job again", flagOn(globalExtensionsEnabled)) }),
	PI_CODING_AGENT_DIR: key([...W, "cli"], "Where this host's own pi setup lives.", { parse: path, ...local(PATH_READ) }),
	PI_PACKAGES_FILE: key(CLI, "The list of pi packages import stages.", { parse: path, ...local(PATH_READ) }),
	PI_FORWARD_ENV: key(W, "Extra variable names handed from this host into every job.", { parse: names, widens: listGrows("hands more of this host's environment to every job", (value) => forwardEnvList(value, false)) }),
	PI_SECRET_PROFILES: key(W, "The scripts that resolve a trigger's secret references.", { parse: (value) => parseSecretProfiles(value), ...local(SCRIPT_RUN) }),
	PI_SECRET_RESOLVER_ROOTS: key([...W, "console"], "The folders a resolver declared in the console may live in.", local("the bound on which scripts the console may declare; a bound widened from the surface it bounds is no bound")),
	PI_SECRET_RESOLVE_TIMEOUT_MS: key(W, "How long one secret reference may take to resolve.", { parse: on((env) => positiveInt(env, "PI_SECRET_RESOLVE_TIMEOUT_MS", 10000)), exact: true }),
	PI_SECRET_BUNDLES: key(W, "The scripts that print a project's whole environment.", { parse: (value) => parseSecretBundleProfiles(value), ...local(SCRIPT_RUN) }),
	PI_RENEWABLE_PROFILES: key(W, "The scripts that mint a writer resident's forge token.", { parse: (value) => parseRenewableProfiles(value), ...local(SCRIPT_RUN) }),
	PI_SCRIPT_ROOTS: key(W, "The folders the failure script, the wait checks and the health probes may live in, which lets a person choose them from any console.", { parse: folders, ...local("the bound on which scripts a person may choose from another console; a bound widened from the surface it bounds is no bound") }),
	PI_WAIT_PROFILES: key(W, "The scripts that say whether a held job may go.", { parse: (value) => parseWaitProfiles(value), scripts: (value) => Object.values(parseWaitProfiles(value)), ...local(SCRIPT_RUN) }),
	PI_HEALTH_PROBES: key(W, "The scripts that answer a health target's own number.", { parse: (value) => parseHealthProbes(value), scripts: (value) => Object.values(parseHealthProbes(value)), ...local(SCRIPT_RUN) }),
	PI_WAIT_CHECK_TIMEOUT_MS: key(W, "How long one wait check may take.", { parse: on((env) => positiveInt(env, "PI_WAIT_CHECK_TIMEOUT_MS", 10000)), exact: true }),
	PI_WAIT_INTERVAL_MS: key(W, "How often a held job is checked again, at first.", { parse: on((env) => positiveInt(env, "PI_WAIT_INTERVAL_MS", 60_000)), exact: true }),
	PI_WAIT_CHECK_SLOTS: key(W, "How many wait checks may run at once.", { parse: on((env) => positiveInt(env, "PI_WAIT_CHECK_SLOTS", 1)), exact: true }),
	PI_WAIT_MAX_MS: key(W, "How long a job may be held by a wait check.", { parse: on((env) => positiveInt(env, "PI_WAIT_MAX_MS", 24 * 3600 * 1000)), exact: true }),
	PI_WAIT_AFTER_MAX_MS: key(W, "How far out a trigger's wait for a time may reach.", { parse: on((env) => positiveInt(env, "PI_WAIT_AFTER_MAX_MS", WAIT_AFTER_MAX_DEFAULT_MS)), exact: true }),
	PI_DEFERRED_START_MAX_MS: key(W, "How far out a dated request may ask to start.", { parse: on((env) => positiveInt(env, "PI_DEFERRED_START_MAX_MS", DEFERRED_START_MAX_DEFAULT_MS)), exact: true }),
	PI_LOCK_WAIT_MAX_MS: key(W, "How long a job may wait for a named lock before it gives up.", { parse: on((env) => positiveInt(env, "PI_LOCK_WAIT_MAX_MS", LOCK_WAIT_MAX_DEFAULT_MS)), exact: true }),
	PI_FAULT_RUNS: key(W, "How many stopped runs in a row count as one fault. 0 switches it off.", { parse: on((env) => nonNegativeInt(env, "PI_FAULT_RUNS", FAULT_RUNS_DEFAULT)), exact: true }),
	PI_FAULT_FIRST_TRY_MINUTES: key(W, "How long after a fault was seen one job tries it again.", { parse: on((env) => positiveInt(env, "PI_FAULT_FIRST_TRY_MINUTES", FAULT_FIRST_TRY_MINUTES_DEFAULT)), exact: true }),
	PI_FAULT_TRY_EVERY_MINUTES: key(W, "How long until the next try of a fault.", { parse: on((env) => positiveInt(env, "PI_FAULT_TRY_EVERY_MINUTES", FAULT_TRY_EVERY_MINUTES_DEFAULT)), exact: true }),
	PI_WAIT_MAX_CHECKS: key(W, "How many wait checks one job may have.", { parse: on((env) => positiveInt(env, "PI_WAIT_MAX_CHECKS", 96)), exact: true }),
	PI_WAIT_MAX_FAULTS: key(W, "How many unclear answers in a row end a job's wait.", { parse: on((env) => positiveInt(env, "PI_WAIT_MAX_FAULTS", 5)), exact: true }),
	PI_ON_FAILURE: key(W, "The command run when a job that spent money ends wrong.", { parse: (value) => parseOnFailure(value), exact: true, scripts: (value) => [parseOnFailure(value)], ...local("names a program this host runs; from another host it could make it run anything") }),
	PI_ON_FAILURE_TIMEOUT_MS: key(W, "How long the failure hook may run.", { parse: on((env) => positiveInt(env, "PI_ON_FAILURE_TIMEOUT_MS", 10000)), exact: true }),
	PI_ON_NEEDS_PERSON: key(W, "The command run when something starts to wait for a person.", { parse: (value) => parseOnNeedsPerson(value), exact: true, scripts: (value) => [parseOnNeedsPerson(value)], ...local("names a program this host runs; from another host it could make it run anything") }),
	PI_ON_NEEDS_PERSON_TIMEOUT_MS: key(W, "How long that command may run.", { parse: on((env) => positiveInt(env, "PI_ON_NEEDS_PERSON_TIMEOUT_MS", 10000)), exact: true }),
	PI_SCHEDULER_STALL_MAX: key(W, "How many stalls in a row stop a schedule.", { parse: on((env) => positiveInt(env, "PI_SCHEDULER_STALL_MAX", 2)), exact: true }),
	PI_BACKENDS: key([...W, "cli"], "The venues this host runs jobs on, the first the default.", { parse: on(backendSet), exact: true }),
	PI_BACKEND_FLOOR: key(W, "The least isolation every venue must declare.", { parse: on(backendFloorOf), exact: true, widens: { reason: "a lower floor lets a venue run jobs with less isolation", when: (before, after) => before !== null && after !== before } }),
	PI_OPENSHELL_ENGINE: key(W, "The engine the openshell venue's gateway runs jobs with.", { parse: oneOf("docker", "podman") }),
	PI_OPENSHELL_GATEWAY: key(W, "The registered gateway the openshell venue uses.", { parse: (value, k) => (/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(value) ? value : fail(k)) }),
	PI_EGRESS: key([...W, "cli"], "Whether every job reaches out only through this host's allowlist proxy.", { parse: on(egressEnabled), exact: true, widens: turnedOff("jobs reach any address, not only the allowlist", flagOn(egressEnabled)) }),
	PI_EGRESS_PROXY: key(W, "The proxy container every job's network is built around.", local("names the container every job's traffic goes through")),
	PI_MODEL_ENDPOINTS_FILE: key(W, "The file of model servers jobs may reach through the proxy.", { parse: path, ...local(PATH_READ) }),
	PI_PRIVATE_ENDPOINTS_FILE: key(W, "The file of private hosts only the jobs granted them may reach.", { parse: path, ...local(PATH_READ) }),
	PI_DISPATCH_RUN_ROOTS: key([...W, "cli"], "The folders a run may start in from the console or the model's dispatch_run tool, a folder's tasks among them.", { parse: runFolders, widens: { reason: "an agent may start runs in more folders", when: (before, after) => delimitedList(after ?? "").some((folder) => !delimitedList(before ?? "").includes(folder)) } }),
	PI_DISPATCH_RUN_PER_HOUR: key([...W, "cli"], "How many runs may start in folders in an hour, from the console or the model's dispatch_run tool; 0 turns them off.", { parse: on((env) => nonNegativeInt(env, "PI_DISPATCH_RUN_PER_HOUR", 3)), exact: true, widens: raised("a model may start more runs", (v, k) => nonNegativeInt({ [k]: v }, k, 3), { fallback: 3 }) }),
	PI_DISPATCH_AGENT_WRITES: key(CLI, "Whether a pi session with nobody at it may make the changes an agent may make alone.", { parse: switch01, widens: turnedOn("a pi session with nobody at it may change things", oneIsOn) }),
	PI_DISPATCH_ASCII: key(CLI, "Whether the /dispatch panel draws with plain characters.", { parse: switch01 }),
	PI_CHAIN_DEPTH_MAX: key(W, "How deep a chain of follow up jobs may go; 0 turns chaining off.", { parse: on((env) => nonNegativeInt(env, "PI_CHAIN_DEPTH_MAX", 1)), exact: true, widens: raised("jobs may start more jobs", (v, k) => nonNegativeInt({ [k]: v }, k, 1), { fallback: 1 }) }),
	PI_CHAIN_MAX_PER_JOB: key(W, "How many follow up requests one job may leave.", { parse: on((env) => nonNegativeInt(env, "PI_CHAIN_MAX_PER_JOB", 2)), exact: true, widens: raised("jobs may start more jobs", (v, k) => nonNegativeInt({ [k]: v }, k, 2), { fallback: 2 }) }),
	WEBHOOK_SECRET: key(R, "The secret that proves a GitHub delivery came from GitHub.", SECRET),
	GITHUB_INGEST: key(R, "How GitHub events arrive: webhook, poll or both.", { parse: on(githubIngestFrom), exact: true }),
	RECEIVER_PORT: key(R, "The port the receiver listens on.", { parse: on((env) => positiveInt(env, "RECEIVER_PORT", 3000)) }),
	RECEIVER_BIND: key(R, "The address the receiver listens on.", { parse: (value, k) => (/^[0-9A-Fa-f.:[\]]{2,45}$/.test(value) ? value : fail(k)) }),
	RECEIVER_IDENTITY_RETRY_SECONDS: key(R, "How long a starting receiver retries a forge identity lookup that failed for a while.", { parse: on((env) => positiveInt(env, "RECEIVER_IDENTITY_RETRY_SECONDS", 600)), exact: true }),
	GITHUB_AUTH_SOURCE: key(WR, "Where jobs get their GitHub token: gh, pat or app.", { parse: oneOf("gh", "pat", "app"), widens: { reason: "jobs carry the whole gh login", when: (before, after) => (after ?? "gh") === "gh" && (before ?? "gh") !== "gh" } }),
	GITHUB_PAT: key(WR, "The repository scoped token for the pat source.", SECRET),
	GITHUB_PAT_VAR: key(WR, "Which variable holds the token for the pat source.", { parse: (value, k) => (/^[A-Z_][A-Z0-9_]{0,127}$/.test(value) ? value : fail(k)), widens: anySet("decides which variable is sent to GitHub as the token") }),
	GITHUB_APP_ID: key(WR, "The GitHub App's id, for the app source.", { parse: (value, k) => (/^[0-9]{1,20}$/.test(value) ? value : fail(k)) }),
	GITHUB_APP_INSTALLATION_ID: key(WR, "The GitHub App installation's id, for the app source.", { parse: (value, k) => (/^[0-9]{1,20}$/.test(value) ? value : fail(k)) }),
	GITHUB_APP_PRIVATE_KEY_PATH: key(WR, "The file of the GitHub App's private key.", { parse: path, ...local(PATH_READ) }),
	GITHUB_APP_PRIVATE_KEY: key(WR, "The GitHub App's private key itself, instead of its file.", SECRET),
	MERGE_APP_ID: key(W, "The merge identity's GitHub App id, held by the worker alone.", { parse: (value, k) => (/^[0-9]{1,20}$/.test(value) ? value : fail(k)), widens: anySet("gives the worker the identity that approves and merges") }),
	MERGE_APP_INSTALLATION_ID: key(W, "The merge identity's installation id.", { parse: (value, k) => (/^[0-9]{1,20}$/.test(value) ? value : fail(k)), widens: anySet("gives the worker the identity that approves and merges") }),
	MERGE_APP_PRIVATE_KEY_PATH: key(W, "The file of the merge identity's private key.", { parse: path, ...local(PATH_READ) }),
	MERGE_APP_PRIVATE_KEY: key(W, "The merge identity's private key itself.", { ...SECRET, widens: anySet("gives the worker the identity that approves and merges") }),
	FORGEJO_MERGE_TOKEN: key(W, "The token of Forgejo's merge identity, held by the worker alone.", { ...SECRET, widens: anySet("gives the worker the identity that approves and merges") }),
	GITLAB_MERGE_TOKEN: key(W, "The token of GitLab's merge identity, held by the worker alone.", { ...SECRET, widens: anySet("gives the worker the identity that approves and merges") }),
	POLL_REPOS: key(R, "The repositories the poller watches, as owner/name.", { parse: (value, k) => (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:,[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)*$/.test(value) ? value : fail(k)) }),
	POLL_WITH_RECEIVER: key(R, "Whether the receiver's service polls GitHub too: 1.", { parse: oneOf("1") }),
	POLL_INTERVAL_SECONDS: key(R, "How many seconds between the poller's cycles.", { parse: on((env) => positiveInt(env, "POLL_INTERVAL_SECONDS", 60)), exact: true }),
	POLL_CATCHUP_MINUTES: key(R, "How many minutes a poller may have been away and still catch up.", { parse: on((env) => nonNegativeInt(env, "POLL_CATCHUP_MINUTES", 60)), exact: true }),
	GITLAB_TOKEN: key(WR, "The GitLab project token jobs and the receiver use.", SECRET),
	GITLAB_AUTH_SOURCE: key(WR, "GitLab's token source, which is only pat.", { parse: oneOf("pat") }),
	GITLAB_URL: key(WR, "Your GitLab instance's root.", { parse: (value, k) => (/^https?:\/\/[^\s]+$/.test(value) ? value : fail(k)) }),
	GITLAB_WEBHOOK_MODE: key(R, "How the receiver verifies a GitLab delivery: signature or token.", { parse: oneOf("signature", "token") }),
	GITLAB_WEBHOOK_SECRET: key(R, "The secret GitLab's webhook sends.", SECRET),
	FORGEJO_URL: key(WR, "Your Forgejo instance's root.", { parse: (value, k) => (/^https?:\/\/[^\s]+$/.test(value) ? value : fail(k)) }),
	FORGEJO_TOKEN: key(WR, "The Forgejo token jobs and the receiver use.", SECRET),
	FORGEJO_PERMISSION_TOKEN: key(R, "The token the receiver looks up a Forgejo author's permission with.", SECRET),
	FORGEJO_AUTH_SOURCE: key(WR, "Forgejo's token source, which is only pat.", { parse: oneOf("pat") }),
	FORGEJO_BOT_ID: key(R, "The numeric id of the Forgejo account the harness runs as.", { parse: (value, k) => (/^[0-9]{1,20}$/.test(value) ? value : fail(k)) }),
	FORGEJO_WEBHOOK_SECRET: key(R, "The secret Forgejo's webhook signs with.", SECRET),
	AZURE_ORG_URL: key(WR, "Your Azure DevOps organization's address.", { parse: (value, k) => (/^https:\/\/[^\s]+$/.test(value) ? value : fail(k)) }),
	AZURE_TOKEN: key(WR, "The Azure DevOps token jobs and the receiver use.", SECRET),
	AZURE_AUTH_SOURCE: key(WR, "Azure DevOps' token source, which is only pat.", { parse: oneOf("pat") }),
	AZURE_WEBHOOK_MODE: key(R, "How the receiver checks an Azure DevOps delivery: basic or header.", { parse: oneOf("basic", "header") }),
	AZURE_WEBHOOK_SECRET: key(R, "The secret Azure DevOps sends with each delivery.", SECRET),
	AZURE_WEBHOOK_HEADER: key(R, "The header Azure DevOps sends its secret in, for the header mode.", { parse: (value, k) => (/^[A-Za-z0-9-]{1,64}$/.test(value) ? value : fail(k)) }),
	PI_CONSOLE_LISTEN: key([...C, "cli"], "The address the console listens on.", never("where the console answers; a browser that moved it could put the console where no person can reach it, or where anyone can")),
	PI_CONSOLE_TOKENS_FILE: key(C, "The file of who may sign in to the console.", never("who may sign in; changed from a browser it could let in a list nobody reviewed")),
	PI_CONSOLE_ALLOWED_HOSTS: key(C, "Extra host names the console answers to.", never("the guard against a page on another site reaching the console; lifted from a browser it guards nothing")),
	PI_CONSOLE_READ_ONLY: key(C, "Whether the console refuses every change.", never("a safety switch a browser must not lift")),
	PI_CONSOLE_BIND_PUBLIC: key([...C, "cli"], "Whether the console may listen beyond this host.", never("exposes the console, which has no TLS, beyond this host; decided on the host")),
	PI_CONSOLE_LAN: key(C, "Whether the console also answers on the local network.", never("exposes the sign in page to every device on the network; decided on the host")),
	PI_CONSOLE_LAN_PORT: key(C, "The port the console's local network listener binds.", never("where the console answers on the local network; decided on the host with its switch")),
	PI_CONSOLE_IDLE_MINUTES: key(C, "Minutes without a request before a console session ends.", { parse: consoleInt(5, 1440), ...local(CONSOLE_OWN) }),
	PI_CONSOLE_MAX_HOURS: key(C, "Hours after sign in before a console session ends however busy.", { parse: consoleInt(1, 168), ...local(CONSOLE_OWN) }),
	PI_CONSOLE_MAX_STREAMS: key(C, "How many live streams one token may hold.", { parse: consoleInt(1, 32), ...local(CONSOLE_OWN) }),
};

/** Every key, each with the control its parser implies (`input`, `inputOf`). */
export const ENV_REGISTRY = Object.freeze(Object.fromEntries(Object.entries(ENTRIES).map(([name, entry]) => [name, Object.freeze({ ...entry, input: entry.secret || entry.class === "never" ? null : inputOf(entry.parse, name) })])));

/** The keys classed `never`, by name: what no browser path may write. */
export const ENV_NEVER_KEYS = Object.freeze(Object.keys(ENV_REGISTRY).filter((k) => ENV_REGISTRY[k].class === "never").sort());

/** A key's entry, or null for a key the registry does not class. */
export const envKeyOf = (name) => (typeof name === "string" && Object.hasOwn(ENV_REGISTRY, name) ? ENV_REGISTRY[name] : null);

/**
 * Issue #1293 (PR 5): a provider's API key slot pi reads (its canonical variable, `apiKeyVariable` of the generated table,
 * never an OAuth or bearer slot and never a provider that signs in on its host) as a `remote` secret of the worker, so
 * the Provider API keys card can set one on any host through a sealed `env-set`. Null for any other name. The registry's
 * own entry wins where a key is in both (ANTHROPIC_API_KEY).
 */
const PROVIDER_SLOTS = (() => {
	const slots = new Map();
	for (const provider of Object.keys(PROVIDER_KEY_NAMES).sort()) {
		if (needsHostAuthentication(provider)) continue;
		const slot = apiKeyVariable(PROVIDER_KEY_NAMES[provider]);
		if (typeof slot !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(slot) || Object.hasOwn(ENTRIES, slot)) continue;
		slots.set(slot, [...(slots.get(slot) ?? []), provider]);
	}
	return new Map([...slots].map(([slot, providers]) => [slot, Object.freeze({ ...key(W, `The API key pi reads for ${providers.join(", ")}.`, SECRET), providers: Object.freeze(providers), input: null })]));
})();
export const providerSlotOf = (name) => (typeof name === "string" && PROVIDER_SLOTS.has(name) ? PROVIDER_SLOTS.get(name) : null);
/** Issue #1606: the slot of the key a login's included credit is on, read at each use, so a new one needs no restart. */
const CREDIT_SLOT = Object.freeze({ ...key(W, "The API key a provider plan's included credit is on.", { ...SECRET, restart: [] }), input: null });
export const creditSlotOf = (name) => (isCreditKeyName(name) ? CREDIT_SLOT : null);
/** A key a sealed value may name: the registry's entry, a provider's API key slot, a login's credit slot, or null. */
export const envKeyOrSlotOf = (name) => envKeyOf(name) ?? providerSlotOf(name) ?? creditSlotOf(name);

/**
 * Why `value` cannot be written to `name`, or null: `"invalid-value"` for one its reader refuses, or that no `.env`
 * line can carry (empty, too long, a control character or a line break), never naming the value. Unset is its own
 * operation, so an empty value is refused here. A secret (`secret: true`, a sealed value) may be up to
 * `HOST_LIMITS.secretValueMax` UTF-8 bytes, a provider key's bound, and may name a provider's slot.
 */
export function envValueProblem(name, value, { secret = false } = {}) {
	const entry = secret ? envKeyOrSlotOf(name) : envKeyOf(name);
	if (!entry) return "key-unknown";
	const long = typeof value === "string" && (secret ? Buffer.byteLength(value, "utf8") > HOST_LIMITS.secretValueMax : value.length > ENV_VALUE_MAX);
	if (typeof value !== "string" || value === "" || value.trim() !== value || long || /[\u0000-\u001f\u007f]/.test(value)) return "invalid-value";
	try {
		entry.parse(value, name);
	} catch {
		return "invalid-value";
	}
	return null;
}

/** Whether changing `name` from `before` to `after` (each a string, or null for unset) widens what jobs may do. */
export function envChangeWidens(name, before, after) {
	const entry = envKeyOf(name);
	if (!entry?.widens) return false;
	try {
		return entry.widens.when(before ?? null, after ?? null, name) === true;
	} catch {
		return true;
	}
}

/** The PEM as one `.env` line: its newlines written `\n`, the form `normalizeAppPrivateKey` reads back (config.mjs). */
export function flattenPem(pem) {
	return String(pem).trim().replace(/\r?\n/g, "\\n");
}
