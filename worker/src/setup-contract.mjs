/** Data-only wire vocabulary for the explicitly granted local setup child (#774). */
export const SETUP_VERSION = 1;
export const SETUP_LIMITS = Object.freeze({ inputBytes: 64 * 1024, outputBytes: 256 * 1024, keyBytes: 4096, serviceMs: 60_000, doctorMs: 120_000, killGraceMs: 2000, readinessMs: 90_000 });
export const SETUP_OPERATIONS = Object.freeze(["setup-worker-install", "setup-worker-start", "setup-worker-stop", "setup-worker-restart", "setup-receiver-install", "setup-receiver-start", "setup-receiver-stop", "setup-receiver-restart", "setup-egress-start", "setup-doctor", "setup-provider-key", "setup-provider-key-replace"]);
export const SETUP_STATES = Object.freeze(["planned", "unchanged", "applied", "refused", "partial", "unknown"]);
export const SETUP_REASONS = Object.freeze(["ready", "invalid-request", "unsupported", "unavailable", "unsafe-deployment", "unsafe-entry", "foreign-service", "missing-service", "missing-receiver", "service-exists", "manager-unavailable", "unsafe-dependencies", "plan-stale", "setup-busy", "process-failed", "process-timeout", "readback-unavailable", "already-running", "egress-off", "gateway-egress", "remote-runtime", "unsafe-proxy", "proxy-refresh-required", "provider-unsupported", "provider-host-auth", "provider-shadowed", "provider-managed", "key-present", "key-missing", "key-invalid", "env-unsafe", "doctor-incomplete", "doctor-published", "expired", "wrong-host", "running", "restarting", "not-managed", "requests-full", "host-takes-no-requests", "host-not-live", "host-did-not-answer", "registry-unread"]);
export const SETUP_EFFECTS = Object.freeze(["write-worker-unit", "write-receiver-unit", "start-worker", "start-receiver", "stop-worker", "stop-receiver", "restart-worker", "restart-receiver", "write-stack-files", "start-valkey", "start-proxy", "start-keeper", "write-provider-key", "publish-doctor", "start-doctor", "restart-scheduled"]);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value, allowed) => object(value) && Object.keys(value).every((key) => allowed.includes(key));
const short = (value, max = 128) => typeof value === "string" && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
export function validSetupRequest(value) {
	if (!keys(value, ["version", "id", "phase", "operation", "expected", "input"]) || value.version !== SETUP_VERSION || !/^[a-f0-9]{32}$/.test(value.id ?? "") || !["plan", "apply", "status"].includes(value.phase) || !SETUP_OPERATIONS.includes(value.operation)) return false;
	if (value.expected !== undefined && !/^[a-f0-9]{64}$/.test(value.expected)) return false;
	if (value.phase === "apply" && value.expected === undefined) return false;
	if (value.input !== undefined && (!keys(value.input, ["provider", "key", "value"]) || Object.entries(value.input).some(([key, v]) => typeof v !== "string" || (key !== "value" && !short(v))))) return false;
	if (!["setup-provider-key", "setup-provider-key-replace"].includes(value.operation) && value.input !== undefined && Object.keys(value.input).length > 0) return false;
	if (value.phase !== "apply" && value.input?.value !== undefined) return false;
	return true;
}
export function validSetupResult(value) {
	if (!keys(value, ["version", "id", "operation", "state", "reason", "plan", "effects"]) || value.version !== SETUP_VERSION || !/^[a-f0-9]{32}$/.test(value.id ?? "") || !SETUP_OPERATIONS.includes(value.operation) || !SETUP_STATES.includes(value.state) || !SETUP_REASONS.includes(value.reason)) return false;
	const effects = (list) => Array.isArray(list) && list.length <= SETUP_EFFECTS.length && new Set(list).size === list.length && list.every((v) => SETUP_EFFECTS.includes(v));
	if (value.effects !== undefined && !effects(value.effects)) return false;
	if (value.plan !== undefined) {
		const p = value.plan;
		if (!keys(p, ["digest", "component", "manager", "host", "workerName", "account", "effects", "key", "provider", "mode", "aliases", "source", "fallbackKey"]) || !/^[a-f0-9]{64}$/.test(p.digest ?? "") || !["worker", "receiver", "egress", "doctor", "provider"].includes(p.component) || !["systemd", "launchd"].includes(p.manager) || !short(p.host, 64) || !short(p.account, 64) || !effects(p.effects)) return false;
		const component = value.operation.startsWith("setup-provider-key") ? "provider" : value.operation === "setup-doctor" ? "doctor" : value.operation.split("-")[1];
		if (p.component !== component) return false;
		if (p.workerName !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(p.workerName)) return false;
		if (p.key !== undefined && !/^[A-Z_][A-Z0-9_]{0,127}$/.test(p.key)) return false;
		if (p.provider !== undefined && !/^[a-z0-9][a-z0-9._-]{0,127}$/.test(p.provider)) return false;
		if (p.component === "provider") {
			if (!p.key || !p.provider || p.mode !== (value.operation === "setup-provider-key-replace" ? "replace" : "add") || !["deployment-env", "pi-api-key", "fallback-key", "none"].includes(p.source)) return false;
			if ((p.mode === "replace") !== (p.source === "deployment-env")) return false;
			// Issue #1125: `fallback-key` names the variable pi reads in the key's place (a name, never a value); no other source names one.
			if ((p.source === "fallback-key") !== (p.fallbackKey !== undefined) || p.fallbackKey !== undefined && (!/^[A-Z_][A-Z0-9_]{0,127}$/.test(p.fallbackKey) || p.fallbackKey === p.key)) return false;
			if (!Array.isArray(p.aliases) || p.aliases.length === 0 || p.aliases.length > 128 || new Set(p.aliases).size !== p.aliases.length || !p.aliases.includes(p.provider) || p.aliases.some((name) => !/^[a-z0-9][a-z0-9._-]{0,127}$/.test(name))) return false;
		} else if (p.mode !== undefined || p.aliases !== undefined || p.source !== undefined || p.fallbackKey !== undefined || p.key !== undefined || p.provider !== undefined) return false;
	}
	return value.state !== "planned" || value.plan !== undefined;
}
export { validSetupRequest as validateSetupRequest, validSetupResult as validateSetupResult };

/**
 * Issue #1293 (`INT-HOST-REQUESTS`): the console's requests a host's own worker answers, on `pi-host-requests@<host>`
 * (`host-requests.mjs`), or through the setup child above on the console's own host for what only the child can do (a
 * worker that is stopped answers no queue). One closed list of operations, each a `plan` and then an `apply` bound to
 * the plan's digest; the states and the reasons are `SETUP_STATES` and `SETUP_REASONS` above, one list for both
 * transports. The reasons this contract added: `expired` (a request older than its two minutes), `wrong-host` (a request
 * on another host's queue), `running` (a doctor run already going), `restarting` (a restart already under way),
 * `not-managed` (no service manager would start the worker again), `requests-full` (32 pending), and the console's own
 * four, said before anything is asked or once it stops waiting: `host-takes-no-requests`, `host-not-live`,
 * `host-did-not-answer` and `registry-unread` (the host's row was not read, which is not a row that is absent). Effects: `start-doctor` and `restart-scheduled`.
 */
export const HOST_REQUESTS_VERSION = 1;
export const HOST_OPERATIONS = Object.freeze(["doctor", "worker-restart", "receiver-restart", "egress-start"]);
export const HOST_PHASES = Object.freeze(["plan", "apply"]);
export const HOST_RESTART_MODES = Object.freeze(["drained", "now"]);
/**
 * The bounds: a request lives two minutes (`requestTtlMs`, its pending slot's expiry too), the console waits ten seconds
 * for a plan and thirty for an apply, 32 pending per host, results kept 7 days and 1,000 jobs, a drained restart's
 * deadline 1 to 240 minutes, and a request stamped up to 30 seconds ahead of the host's clock still taken.
 */
export const HOST_LIMITS = Object.freeze({ requestTtlMs: 120_000, planWaitMs: 10_000, applyWaitMs: 30_000, pendingMax: 32, resultAgeSeconds: 7 * 86_400, resultCount: 1000, deadlineMinMinutes: 1, deadlineMaxMinutes: 240, aheadMs: 30_000, jobsListed: 20 });
/** The setup child's operation for a host operation, the transport on the console's own host when its worker cannot answer. */
export const HOST_CHILD_OPERATIONS = Object.freeze({ doctor: "setup-doctor", "worker-restart": "setup-worker-restart", "receiver-restart": "setup-receiver-restart", "egress-start": "setup-egress-start" });
const HOST_MANAGERS = Object.freeze(["systemd", "launchd", "nssm"]);
const count = (v, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v >= 0 && v <= max;
const at = (v) => v === null || count(v);
const bool = (v) => typeof v === "boolean";

/**
 * A host operation's input, rebuilt from a closed set (null where it is not one): `worker-restart` takes `mode`, and
 * `deadlineMin` with `drained` alone; every other operation takes none.
 */
export function hostInputOf(op, input) {
	if (op === "worker-restart") {
		if (!keys(input, ["mode", "deadlineMin"]) || !HOST_RESTART_MODES.includes(input.mode)) return null;
		if (input.mode === "now") return input.deadlineMin === undefined ? { mode: "now" } : null;
		return count(input.deadlineMin, HOST_LIMITS.deadlineMaxMinutes) && input.deadlineMin >= HOST_LIMITS.deadlineMinMinutes ? { mode: "drained", deadlineMin: input.deadlineMin } : null;
	}
	return HOST_OPERATIONS.includes(op) && (input === undefined || keys(input, [])) ? {} : null;
}

/** What a plan says it saw, each operation's facts a closed set: names, integers, booleans and closed words alone. */
function hostPlanOk(op, plan) {
	if (op === "doctor") return keys(plan, ["boundSec", "running", "lastAt", "lastByWorker", "everyHours"]) && count(plan.boundSec, 3600) && bool(plan.running) && at(plan.lastAt) && (plan.lastByWorker === null || bool(plan.lastByWorker)) && (plan.everyHours === null || count(plan.everyHours, 168));
	if (op === "worker-restart") {
		return keys(plan, ["mode", "deadlineMin", "managed", "manager", "jobs", "jobsMore", "underWay", "exitCode"]) && HOST_RESTART_MODES.includes(plan.mode) && (plan.deadlineMin === null || count(plan.deadlineMin, HOST_LIMITS.deadlineMaxMinutes)) && bool(plan.managed) && (plan.manager === null || HOST_MANAGERS.includes(plan.manager)) && Array.isArray(plan.jobs) && plan.jobs.length <= HOST_LIMITS.jobsListed && plan.jobs.every((j) => keys(j, ["id", "ageSec"]) && typeof j.id === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(j.id) && count(j.ageSec)) && count(plan.jobsMore) && bool(plan.underWay) && count(plan.exitCode, 255);
	}
	if (op === "receiver-restart") return keys(plan, ["installed", "running", "manager"]) && bool(plan.installed) && bool(plan.running) && (plan.manager === null || HOST_MANAGERS.includes(plan.manager));
	if (op === "egress-start") return keys(plan, ["running", "engine", "effects"]) && bool(plan.running) && ["docker", "podman"].includes(plan.engine) && Array.isArray(plan.effects) && plan.effects.length <= SETUP_EFFECTS.length && plan.effects.every((e) => SETUP_EFFECTS.includes(e));
	return false;
}

/**
 * A host's answer, `{ version, id, op, phase, state, reason, digest?, effects?, plan? }`, read back through this allowlist:
 * a plan's digest is 64 hex and a planned answer carries both; never a raw output, a value, a path or an error's text.
 * `op` and `phase` are null only on the refusal of a request the host could not read.
 */
export function validHostResult(value) {
	if (!keys(value, ["version", "id", "op", "phase", "state", "reason", "digest", "effects", "plan"]) || value.version !== HOST_REQUESTS_VERSION || typeof value.id !== "string" || !/^[a-f0-9]{32}$/.test(value.id) || !SETUP_STATES.includes(value.state) || !SETUP_REASONS.includes(value.reason)) return false;
	// A request the host could not read names no operation or phase back: a refusal, `unsupported` or `invalid-request`, alone.
	if ((value.op !== null && !HOST_OPERATIONS.includes(value.op)) || (value.phase !== null && !HOST_PHASES.includes(value.phase))) return false;
	if ((value.op === null || value.phase === null) && (value.state !== "refused" || !["unsupported", "invalid-request"].includes(value.reason) || value.digest !== undefined || value.plan !== undefined || value.effects !== undefined)) return false;
	// A string alone: `RegExp.test` coerces, so a one-element array passed as a digest (security review of #1293).
	if (value.digest !== undefined && (typeof value.digest !== "string" || !/^[a-f0-9]{64}$/.test(value.digest))) return false;
	if (value.effects !== undefined && !(Array.isArray(value.effects) && value.effects.length <= SETUP_EFFECTS.length && new Set(value.effects).size === value.effects.length && value.effects.every((e) => SETUP_EFFECTS.includes(e)))) return false;
	if (value.plan !== undefined && !hostPlanOk(value.op, value.plan)) return false;
	if (value.state === "planned") return value.phase === "plan" && value.digest !== undefined && value.plan !== undefined;
	return true;
}
