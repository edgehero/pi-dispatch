import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { configError } from "./outcome.mjs";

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
 *     after that, the runner writes its signed line and exits by itself, so a container whose worker died ends then.
 *
 * Every refusal here is a config error (exit 2, not retried): the worker built this environment, so a value it should
 * not hold is a defect that a retry would only meet again. The name and the beat file's path stay in the environment,
 * for the resident's own code; the runner never touches the beat file.
 */

export const RESIDENT_ENV = "PI_RESIDENT";
export const RESIDENT_NAME_ENV = "PI_RESIDENT_NAME";
export const RESIDENT_HEARTBEAT_ENV = "PI_RESIDENT_HEARTBEAT";
export const RESIDENT_SEGMENT_END_ENV = "PI_RESIDENT_SEGMENT_END_MS";
/** The heartbeat folder's mount (the worker's `<residentsDir>/<name>/heartbeat/`, read-write); the beat file is in it. */
export const RESIDENT_HEARTBEAT_DIR = "/run/pi-dispatch/heartbeat";
/** How long past the segment's end the runner waits for the worker's SIGTERM before it ends the segment itself. */
export const RESIDENT_BACKSTOP_GRACE_MS = 60_000;
/** The exit line's reason when the backstop ended the segment (code 0: a restart, if anyone is left to read it). */
export const RESIDENT_SEGMENT_BACKSTOP = "resident-segment-backstop";
/**
 * The resident's own mounts (INT-RESIDENT-RUNTIME-CONTRACT, "Mounts"). Each is data its code or the worker writes, so
 * no configuration may be read from under one: the agent dir pi reads its extensions, models and credentials from, and
 * every extension entry, must resolve outside them (`assertOutsideResidentMounts`).
 */
export const RESIDENT_MOUNT_ROOTS = Object.freeze(["/state", "/feed", "/exchange", "/run/pi-dispatch", "/run/secrets"]);
/**
 * The job inputs a resident never carries. The worker writes a resident's environment from scratch, so any of these is
 * a defect, refused before anything loads rather than read: a session file or a staged package would load what a
 * resident must not, the activity and time limits would stop it as idle, and the rest name a feature a resident does
 * not have (a flow, a question, an approval, progress, recovery, steering, a fork, a subscription, a role map, the job's
 * MCP servers, a copying venue's channels).
 */
export const RESIDENT_REFUSED_ENV = Object.freeze([
	"PI_FLOW",
	"PI_PACKAGES",
	"PI_PACKAGE_CANARY",
	"PI_SESSION_FILE",
	"PI_AWAIT_INPUT",
	"PI_APPROVAL_GATES",
	"PI_APPROVAL_DECISION",
	"PI_REPORT_PROGRESS",
	"PI_RECOVER",
	"PI_RECOVERING",
	"PI_STEER",
	"PI_FORK_ENTRY",
	"PI_FORK_POSITION",
	"PI_THINKING_LEVEL",
	"PI_SUBSCRIPTION_AUTH",
	"PI_SUBSCRIPTION_ALLOWANCE_MICROS",
	"PI_JOB_IDLE_MS",
	"PI_JOB_STALL_MS",
	"PI_JOB_MAX_MS",
	"PI_JOB_LEFT_MS",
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
 * empty), else `{ name, heartbeat, segmentEndMs }`. Throws a config error for anything else.
 */
export function readResidentMode(env = process.env) {
	// env-internal PI_RESIDENT, PI_RESIDENT_NAME, PI_RESIDENT_HEARTBEAT, PI_RESIDENT_SEGMENT_END_MS: written by the worker into a resident's closed env map (INT-RESIDENT-RUNTIME-CONTRACT), refused as a forwarded or secret name; never a deployment setting.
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
	const refused = RESIDENT_REFUSED_ENV.filter((key) => env[key] !== undefined);
	if (refused.length > 0) throw configError(`a resident takes no job input, and this one was handed ${refused.join(", ")}`);
	return Object.freeze({ name, heartbeat: heartbeat ?? null, segmentEndMs: Number(end) });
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
