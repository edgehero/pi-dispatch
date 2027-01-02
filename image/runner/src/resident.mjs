import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { LAYOUTS } from "./layout.mjs";
import { configError, COST_CAP, EXIT_INFRA, EXIT_POLICY, MODEL_NOT_ALLOWED, OVER_CAP_CAUSE, SUBSCRIPTION_ALLOWANCE } from "./outcome.mjs";

/**
 * Resident mode (issue #1136, INT-RESIDENT-RUNTIME-CONTRACT): the runner hosting one long-running pi extension command
 * for a resident service, a container the worker starts, bounds and stops outside the job slots.
 *
 * What changes from a job, and nothing more:
 *   - the command (PI_COMMAND) is dispatched through the job's own command path (DES-COMMAND-ENTRY-POINT), so an
 *     unregistered one is still `command-unregistered` before anything is spent, a return is still `command-completed`
 *     and a thrown handler `command-error`. It is expected to run until the worker's SIGTERM, which keeps the job's
 *     path: the signed line, then 143;
 *   - a resident that lists no models pins none: PI_PROVIDER and PI_MODEL are both absent, and the model pin and the
 *     `no configured auth` refusal are skipped. Measured on the pinned pi 1.7.0 before relying on it: createAgentSession
 *     with no model and no provider auth gives the session pi's placeholder model (`unknown`), the command dispatches
 *     with its arguments verbatim, and a handler that asks for an agent turn (`sendUserMessage`) is refused by pi's own
 *     prompt check, which surfaces on the extension error channel as `send_user_message` and sends nothing;
 *   - only the extensions baked into the image load (loader.mjs `buildResidentResourceLoader`), and the resident takes
 *     no job input: every one that comes by environment is refused by name (RESIDENT_REFUSED_ENV), and the ones read
 *     from files find none, since a resident has no /job, workspace or overlay mount and each reader takes an absent
 *     file as no input;
 *   - no activity or time limit is armed: the worker's heartbeat stands in for them, so a resident handed one of their
 *     variables is refused rather than quietly stopped as idle a few minutes into its day;
 *   - the backstop (`createResidentBackstop`): the worker says when the segment ends, and if no SIGTERM came by a minute
 *     after that, the runner writes its signed line and exits by itself, so a container whose worker died ends then;
 *   - spend in segments (`residentExitFields`): the cap's own stop, a call on a model the entry does not list and the
 *     turn budget each END the segment, on the resident's own reason and code, rather than abort a turn the command
 *     outlives (run-job.mjs ends it itself, since a resident's command never returns to let the run decide);
 *   - the keyless rest of a spent day (PI_RESIDENT_KEYLESS, `createKeylessRefusals`): no key, no session model and a cap
 *     of 0, and a model call is answered with its refusal (the meter's hard stop, an error to the caller) WITHOUT ending
 *     the segment, so the resident's code that needs no model runs on until the worker stops it (its heartbeat, 00:00
 *     UTC). The refusals are counted on the exit line (`keylessRefused`) and said at most once a minute;
 *   - no session model chosen for it (`hideSessionModelChoice`): with no PI_PROVIDER, pi would pick the first model with
 *     a key, which on a classifier-only entry, or with a key a baked models.json carries, is a model the entry may not
 *     list. Hidden from that one choice, the session keeps pi's placeholder and a turn is refused by pi's own prompt
 *     check before anything is sent, as for a keyless resident.
 *
 * Every refusal here is a config error (exit 2, not retried): the worker built this environment, so a value it should
 * not hold is a defect that a retry would only meet again. The name and the beat file's path stay in the environment,
 * for the resident's own code; the runner never touches the beat file.
 */

export const RESIDENT_ENV = "PI_RESIDENT";
export const RESIDENT_NAME_ENV = "PI_RESIDENT_NAME";
export const RESIDENT_HEARTBEAT_ENV = "PI_RESIDENT_HEARTBEAT";
export const RESIDENT_SEGMENT_END_ENV = "PI_RESIDENT_SEGMENT_END_MS";
/** "1" on a keyless container, the rest of a UTC day whose hold was spent: a model call is refused, never the segment's end. */
export const RESIDENT_KEYLESS_ENV = "PI_RESIDENT_KEYLESS";
/** How often the keyless refusals are said in the log, at most: a resident's code may retry a refused call all day. */
export const RESIDENT_KEYLESS_SAY_MS = 60_000;
/** The heartbeat folder's mount (the worker's `<residentsDir>/<name>/heartbeat/`, read-write); the beat file is in it. */
export const RESIDENT_HEARTBEAT_DIR = "/run/pi-dispatch/heartbeat";
/** How long past the segment's end the runner waits for the worker's SIGTERM before it ends the segment itself. */
export const RESIDENT_BACKSTOP_GRACE_MS = 60_000;
/** The exit line's reason when the backstop ended the segment (code 0: a restart, if anyone is left to read it). */
export const RESIDENT_SEGMENT_BACKSTOP = "resident-segment-backstop";
/**
 * The resident's reasons for the three stops that end a segment (INT-RUNNER-EXIT-CODE-PROTOCOL, issue #1136), each read
 * by the supervisor (worker/src/resident-supervisor.mjs) on a verified line with its code:
 *   - `resident-hold-spent`, code 2: the cap had no room for the next call (the cost guard's `over-cap` or
 *     `final-payload` refusal, a child's, or the settled spend past the cap), a PLANNED end: the supervisor settles and,
 *     for the rest of the UTC day, starts the next container without the model key and with a cap of 0;
 *   - `resident-model-unlisted`, code 2: a call on a model the entry does not list, refused before it was sent, a stop
 *     a person resumes (`exit-2`);
 *   - `resident-turns-spent`, code 1: the segment's turn budget (PI_MAX_TURNS) ran out, a restart, counted toward a
 *     crash loop, never an `exit-2` pause.
 */
export const RESIDENT_HOLD_SPENT = "resident-hold-spent";
export const RESIDENT_MODEL_UNLISTED = "resident-model-unlisted";
export const RESIDENT_TURNS_SPENT = "resident-turns-spent";
/**
 * The cost guard's refusals that mean the cap had no room (outcome.mjs COST_REFUSALS): `over-cap`, and `final-payload`,
 * the same verdict on the request as finally built. The others keep `cost-cap` and its code 2: `unboundable` is a call
 * no bound can be put on, `external` a children's spend that could not be read, `turn` a call that fitted but met a
 * wait it could not take. None of them says the hold is spent, and each needs a person, as the cost-cap stop of a
 * displaced compat entry or an unmetered child does.
 */
export const RESIDENT_HOLD_SPENT_WHYS = Object.freeze(["over-cap", "final-payload"]);
/**
 * The resident's own mounts (INT-RESIDENT-RUNTIME-CONTRACT, "Mounts"). Each is data its code or the worker writes, so
 * no configuration may be read from under one: the agent dir pi reads its extensions, models and credentials from, and
 * every extension entry, must resolve outside them (`assertOutsideResidentMounts`). Its answers folder (issue #1166) is
 * at the path a job's inbox is, read from the job layout, since it holds files in the same discipline.
 */
// Issue #1193: `/starter`, a desk's starter folder, read-only: instructions the desk reads as data, never configuration.
export const RESIDENT_MOUNT_ROOTS = Object.freeze(["/state", "/feed", "/exchange", "/run/pi-dispatch", "/run/secrets", "/pages", LAYOUTS.mounts.inbox, "/starter"]);
/**
 * The job inputs a resident never carries. The worker writes a resident's environment from scratch, so any of these is
 * a defect, refused before anything loads rather than read: a session file or a staged package would load what a
 * resident must not, the activity and time limits would stop it as idle, and the rest name a feature a resident does
 * not have (a flow, a question, an approval, progress, recovery, steering, a fork, a role map, the job's MCP servers, a
 * copying venue's channels). Since issue #1218 a model side may run on a ChatGPT or Claude subscription, so
 * `PI_SUBSCRIPTION_AUTH` and `PI_SUBSCRIPTION_ALLOWANCE_MICROS` are read as a job reads them; `PI_PACKAGES` stays refused,
 * and a Claude adapter loads from its own verified root alone (loader.mjs `buildResidentResourceLoader`, `adapterRoots`).
 */
export const RESIDENT_REFUSED_ENV = Object.freeze([
	"PI_FLOW",
	"PI_PACKAGES",
	"PI_PACKAGE_CANARY",
	"PI_SESSION_FILE",
	"PI_AWAIT_INPUT",
	"PI_QUESTION_CHOICE",
	"PI_REQUEST_FIELDS",
	"PI_REQUEST_SUMMARY",
	"PI_REQUEST_IMAGES",
	"PI_REQUEST_TODO",
	"PI_REQUEST_PHOTO",
	"PI_REQUEST_QUESTIONS",
	"PI_REQUEST_SETTLED",
	"PI_REQUEST_EGRESS",
	"PI_REQUEST_READ",
	"PI_REQUEST_STEPS",
	"PI_REQUEST_TRIED",
	"PI_REQUEST_TABLES",
	"PI_APPROVAL_GATES",
	"PI_PROTECTED_FLOOR",
	"PI_APPROVAL_DECISION",
	"PI_REPORT_PROGRESS",
	"PI_PROPOSE_NOTES",
	"PI_PROPOSE_VIEWS",
	"PI_DONE_MEANS",
	"PI_MAIN_CHECK",
	"PI_MAIN_PARTS",
	"PI_ROADMAP_EDIT",
	"PI_ROADMAP_BOARD",
	"PI_ROADMAP_LISTS",
	"PI_RECOVER",
	"PI_RECOVERING",
	"PI_STEER",
	"PI_FORK_ENTRY",
	"PI_FORK_POSITION",
	"PI_THINKING_LEVEL",
	"PI_RUN_THINKING_LEVEL",
	"PI_JOB_IDLE_MS",
	"PI_JOB_STALL_MS",
	"PI_JOB_MAX_MS",
	"PI_JOB_LEFT_MS",
	"PI_OPTIONAL_HELPERS",
	"PI_TRANSCRIPT",
	"PI_BUNDLE_ENV",
	"PI_JOB_LAYOUT",
	"PI_MCP_SERVERS",
	"PI_MODEL_ROLES_FILE",
	"PI_AGENTS_FILE",
]);

/**
 * A token the resident's name can be, and no more: the triggers loader holds the name to its own rule
 * (INT-RESIDENTS-BLOCK), and this only refuses what could not be such a name, since the runner logs it.
 */
const NAME_RE = /^[a-z][a-z0-9-]{0,23}$/;
const BEAT_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** An epoch in milliseconds: digits only, no sign, no leading zero, a safe integer. */
const EPOCH_MS_RE = /^[1-9][0-9]{0,15}$/;
/** The longest delay a Node timer keeps: past it, setTimeout fires at once. The backstop waits in pieces no longer. */
export const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Whether this runner hosts a resident, read from the worker's environment: null for a job (PI_RESIDENT unset or
 * empty), else `{ name, heartbeat, segmentEndMs, keyless, questions, messages, forgeRead, proposeNotes }`. Throws a config error for anything else.
 */
export function readResidentMode(env = process.env) {
	// env-internal PI_RESIDENT, PI_RESIDENT_NAME, PI_RESIDENT_HEARTBEAT, PI_RESIDENT_SEGMENT_END_MS, PI_RESIDENT_KEYLESS, PI_RESIDENT_QUESTIONS, PI_RESIDENT_MESSAGES, PI_RESIDENT_FORGE_READ, PI_RESIDENT_PROPOSE_NOTES: written by the worker into a resident's closed env map (INT-RESIDENT-RUNTIME-CONTRACT), refused as a forwarded or secret name; never a deployment setting.
	const flag = env.PI_RESIDENT;
	if (flag === undefined || flag === "") return null;
	if (flag !== "1") throw configError(`invalid ${RESIDENT_ENV}: ${JSON.stringify(flag)} (want 1 or unset)`);
	const name = env.PI_RESIDENT_NAME;
	if (typeof name !== "string" || !NAME_RE.test(name)) throw configError(`invalid ${RESIDENT_NAME_ENV} (want the resident's name)`);
	const heartbeat = env.PI_RESIDENT_HEARTBEAT;
	if (heartbeat !== undefined && !(heartbeat.startsWith(`${RESIDENT_HEARTBEAT_DIR}/`) && BEAT_FILE_RE.test(heartbeat.slice(RESIDENT_HEARTBEAT_DIR.length + 1)))) {
		throw configError(`invalid ${RESIDENT_HEARTBEAT_ENV} (want a file directly in ${RESIDENT_HEARTBEAT_DIR})`);
	}
	const end = env.PI_RESIDENT_SEGMENT_END_MS;
	if (typeof end !== "string" || !EPOCH_MS_RE.test(end) || !Number.isSafeInteger(Number(end))) {
		throw configError(`invalid ${RESIDENT_SEGMENT_END_ENV} (want the segment's end in epoch milliseconds)`);
	}
	const keyless = env.PI_RESIDENT_KEYLESS;
	if (keyless !== undefined && keyless !== "1") throw configError(`invalid ${RESIDENT_KEYLESS_ENV}: ${JSON.stringify(keyless)} (want 1 or unset)`);
	// Issue #1193: whether its page may ask questions, which a starter's desk reads before it offers a question block.
	const questions = env.PI_RESIDENT_QUESTIONS;
	if (questions !== undefined && questions !== "1") throw configError(`invalid PI_RESIDENT_QUESTIONS: ${JSON.stringify(questions)} (want 1 or unset)`);
	// Issue #1266: whether its entry declares messages, so the message tools are offered and a desk reads its messages.
	const messages = env.PI_RESIDENT_MESSAGES;
	if (messages !== undefined && messages !== "1") throw configError(`invalid PI_RESIDENT_MESSAGES: ${JSON.stringify(messages)} (want 1 or unset)`);
	// Issue #1263: whether its worker reads an item's text for it, so item_text is offered and a desk may ask for items.
	const forgeRead = env.PI_RESIDENT_FORGE_READ;
	if (forgeRead !== undefined && forgeRead !== "1") throw configError(`invalid PI_RESIDENT_FORGE_READ: ${JSON.stringify(forgeRead)} (want 1 or unset)`);
	// Issue #1317: whether it may propose notes, so note_propose is offered and a desk may propose.
	const proposeNotes = env.PI_RESIDENT_PROPOSE_NOTES;
	if (proposeNotes !== undefined && proposeNotes !== "1") throw configError(`invalid PI_RESIDENT_PROPOSE_NOTES: ${JSON.stringify(proposeNotes)} (want 1 or unset)`);
	const refused = RESIDENT_REFUSED_ENV.filter((key) => env[key] !== undefined);
	if (refused.length > 0) throw configError(`a resident takes no job input, and this one was handed ${refused.join(", ")}`);
	return Object.freeze({ name, heartbeat: heartbeat ?? null, segmentEndMs: Number(end), keyless: keyless === "1", questions: questions === "1", messages: messages === "1", forgeRead: forgeRead === "1", proposeNotes: proposeNotes === "1" });
}

/**
 * The keyless rest of a spent day's count of refused model calls (issue #1136): `refused()` once per call the meter
 * answered with its hard stop, `count()` for the exit line's `keylessRefused`. The first refusal is said at once
 * (`resident_keyless_refused`, the count only) and later ones at most once every `sayMs`, by `now()`.
 */
export function createKeylessRefusals({ log = () => {}, now = Date.now, sayMs = RESIDENT_KEYLESS_SAY_MS } = {}) {
	let count = 0;
	let saidAt = null;
	return {
		refused() {
			count += 1;
			const t = now();
			if (saidAt !== null && t - saidAt < sayMs) return;
			saidAt = t;
			log("resident_keyless_refused", { refused: count });
		},
		count: () => count,
	};
}

/**
 * The backstop: once `start()` is called, `onFire()` runs at `segmentEndMs + graceMs` by `now()`, unless `stop()` came
 * first. The wait is taken in pieces of at most MAX_TIMER_MS and the clock is read again after each, so a deadline days
 * away never fires at once, and a clock that moved is read as it now stands. A deadline already past fires on the first
 * timer tick, never inside `start()`. The timer keeps the process alive on purpose: a resident's command is meant to run
 * until it is stopped, and this is the one wait that is sure to end.
 */
export function createResidentBackstop({ segmentEndMs, graceMs = RESIDENT_BACKSTOP_GRACE_MS, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, onFire }) {
	if (!Number.isSafeInteger(segmentEndMs) || !Number.isSafeInteger(graceMs) || graceMs < 0 || typeof onFire !== "function") throw new TypeError("createResidentBackstop: a segment end, a grace and onFire");
	const deadline = segmentEndMs + graceMs;
	let timer = null;
	let done = false;
	const delay = () => Math.max(0, Math.min(deadline - now(), MAX_TIMER_MS));
	const check = () => {
		timer = null;
		if (done) return;
		if (deadline - now() > 0) {
			timer = setTimer(check, delay());
			return;
		}
		done = true;
		onFire();
	};
	return {
		deadline,
		start() {
			if (!done && timer === null) timer = setTimer(check, delay());
		},
		stop() {
			done = true;
			if (timer !== null) clearTimer(timer);
			timer = null;
		},
	};
}

/**
 * Refuse (config error) when any of `paths` resolves under one of the resident's mounts. Resolved through symlinks
 * (`realpath`), since a link baked into the image could point into /state; a path that does not exist is judged as
 * written, since nothing is read from it.
 */
export function assertOutsideResidentMounts(paths, { realpath = realpathSync } = {}) {
	for (const path of paths) {
		let real;
		try {
			real = realpath(path);
		} catch {
			real = resolve(path);
		}
		const root = RESIDENT_MOUNT_ROOTS.find((mount) => real === mount || real.startsWith(`${mount}/`));
		if (root !== undefined) throw configError(`a resident reads its extensions and models only from its image, and one of them resolves under ${root}`);
	}
}

/**
 * The exit line's fields as a resident writes them (issue #1136): `fields` as the job's own paths decided them, with the
 * three stops that end a segment given the resident's reason and code (RESIDENT_HOLD_SPENT and its siblings above), and
 * everything else as it was, the cost guard's `why` and numbers included. `stopCause` is the meter stop's `cause`
 * (OVER_CAP_CAUSE: the settled spend passed the cap, a stop with no refusal of its own). The exit writer applies it to
 * every line it writes in resident mode (exit-line.mjs `shape`), so the decided line, the caught line and the segment's
 * own end agree, and the process exits with the line's code. Pure.
 */
export function residentExitFields(fields, { stopCause = null } = {}) {
	const reason = fields?.reason;
	if (reason === COST_CAP && (RESIDENT_HOLD_SPENT_WHYS.includes(fields.why) || (fields.why === undefined && stopCause === OVER_CAP_CAUSE))) return { ...fields, code: EXIT_POLICY, reason: RESIDENT_HOLD_SPENT };
	// Issue #1218: a subscription session's list-price allowance is its day hold's rest, so reaching it is the hold spent:
	// the segment ends, and the rest of the day is keyless, as a paid one's is.
	if (reason === SUBSCRIPTION_ALLOWANCE) return { ...fields, code: EXIT_POLICY, reason: RESIDENT_HOLD_SPENT };
	if (reason === MODEL_NOT_ALLOWED) return { ...fields, code: EXIT_POLICY, reason: RESIDENT_MODEL_UNLISTED };
	if (reason === "turn_budget") return { ...fields, code: EXIT_INFRA, reason: RESIDENT_TURNS_SPENT };
	return fields;
}

/**
 * Hide every model from pi's choice of a session model while `createAgentSession` runs, for a resident with no
 * PI_PROVIDER (issue #1136): pi's `findInitialModel` takes the first model whose provider has a key (`getAvailableSnapshot`),
 * which on a classifier-only entry, or with an `apiKey` in a baked models.json, is a model the entry may not list. An
 * own property shadows the runtime's method for that one call and the returned function takes it away, so the session
 * keeps pi's placeholder model and the runtime answers as before. Nothing else is touched: the meter wraps only the
 * five model-calling methods, and a call the resident's code makes on any model still meets the model list.
 */
export function hideSessionModelChoice(modelRuntime) {
	if (modelRuntime === null || typeof modelRuntime !== "object" || typeof modelRuntime.getAvailableSnapshot !== "function") throw new TypeError("hideSessionModelChoice: a model runtime");
	const had = Object.hasOwn(modelRuntime, "getAvailableSnapshot");
	const own = had ? modelRuntime.getAvailableSnapshot : undefined;
	Object.defineProperty(modelRuntime, "getAvailableSnapshot", { value: () => [], configurable: true, writable: true, enumerable: false });
	return () => {
		if (had) Object.defineProperty(modelRuntime, "getAvailableSnapshot", { value: own, configurable: true, writable: true, enumerable: false });
		else delete modelRuntime.getAvailableSnapshot;
	};
}
