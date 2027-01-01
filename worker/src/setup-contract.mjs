/** Data-only wire vocabulary for the explicitly granted local setup child (#774). */
import { createHash } from "node:crypto";
import { automationNameProblem } from "./automation-name.mjs";
import { DISK_USES, DISK_VOLUMES, IMAGE_KEPT_REASONS, IMAGE_NAMED_BY } from "./disk-marks.mjs";
import { isForgeKind } from "./forges.mjs";
import { HOST_LOGIN_OPERATIONS, LOGIN_REASONS, loginInputOf as loginEditOf, loginPlanOk } from "./login-contract.mjs";
import { MACHINE_OPERATIONS, machineInputOf, machinePlanOk } from "./machine-contract.mjs";
import { MCP_SIGN_IN_STATES } from "./mcp-sign-in-view.mjs";
import { SEALED_VALUE_MAX, sealedShape } from "./seal-shape.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";
export * from "./machine-contract.mjs";
export { SEAL_VERSION, sealedShape } from "./seal-shape.mjs";
export { HOST_LOGIN_OPERATIONS } from "./login-contract.mjs";
export const SETUP_VERSION = 1;
export const SETUP_LIMITS = Object.freeze({ inputBytes: 64 * 1024, outputBytes: 256 * 1024, keyBytes: 4096, serviceMs: 60_000, doctorMs: 120_000, killGraceMs: 2000, readinessMs: 90_000 });
export const SETUP_OPERATIONS = Object.freeze(["setup-worker-install", "setup-worker-start", "setup-worker-stop", "setup-worker-restart", "setup-worker-uninstall", "setup-receiver-install", "setup-receiver-start", "setup-receiver-stop", "setup-receiver-restart", "setup-receiver-uninstall", "setup-egress-start", "setup-doctor", "setup-provider-key", "setup-provider-key-replace", "setup-env-set", "setup-env-unset"]);
export const SETUP_STATES = Object.freeze(["planned", "unchanged", "applied", "refused", "partial", "unknown"]);
export const SETUP_REASONS = Object.freeze(["ready", "invalid-request", "unsupported", "unavailable", "unsafe-deployment", "unsafe-entry", "foreign-service", "missing-service", "missing-receiver", "service-exists", "manager-unavailable", "unsafe-dependencies", "plan-stale", "setup-busy", "process-failed", "process-timeout", "readback-unavailable", "already-running", "egress-off", "gateway-egress", "remote-runtime", "unsafe-proxy", "proxy-refresh-required", "provider-unsupported", "provider-host-auth", "provider-shadowed", "provider-managed", "key-present", "key-missing", "key-invalid", "env-unsafe", "doctor-incomplete", "doctor-published", "expired", "wrong-host", "running", "restarting", "not-managed", "requests-full", "host-takes-no-requests", "host-not-live", "host-did-not-answer", "registry-unread", "key-unknown", "key-never", "key-local", "key-secret", "invalid-value", "settings-invalid", "seal-invalid", "key-not-secret", "no-seal-key", "seal-key-changed", "app-hook-failed", "leftover-gone", "leftover-held", "no-pi-setup", "pi-literal-secret", "no-overlay-dir", "auth-unconfigured", "auth-connection-unknown", "auth-other-host", "auth-connection-inactive", "auth-usage-unsupported", "usage-unavailable", "trial-not-needed", "login-busy", "login-gone", "login-not-asking", "mcp-auth-server-unknown", "mcp-auth-discovery-failed", "mcp-auth-address-refused", "agent-unknown", "agent-no-runtime", "agent-auth-exposed", "agent-auth-at-work", "worker-stopping", "not-npm-install", "not-published", "not-newer", "foreign-package", "upgrading", "npm-unavailable", "no-lockfile", "no-own-pi", "canary-venue", "canary-model", "canary-no-sources", "canary-busy", "canary-window", "canary-room", "canary-scope", "canary-sandbox", "no-backup-dir", "no-detached-run", "backup-running", "backup-unknown", "backup-newer", "backup-unreadable", "checksum-mismatch", "valkey-absent", "valkey-unknown", "writer-system-unit", "writer-unknown", "folder-in-store", "backup-dir-unsafe", "setup-lock-stale", "entry-unsafe", "key-path-refused", "tokens-unreadable", "manifest-changed", "cron-unknown", "cron-off", "cron-elsewhere", "cron-kind", "cron-entry-differs", "cron-fired-already", "folder-not-repo", "folder-dirty", "folder-unknown", "triggers-unset", "triggers-unreadable", "triggers-invalid", "triggers-newer", "triggers-locked", "triggers-changed", "resident-no-logs", "segment-unknown", "logs-unreadable", "run-roots", "run-allowance", "flow-not-allowed", "kept-missing", "egress-lists-unheld", "egress-mount-stale", "egress-rules-refused", "egress-file-unwritable", "egress-reload-failed", "nothing-to-remove", "image-gone", "image-pulled", "images-unread", "not-confirmed", "not-named", "holds-valkey", "machine-bound", "bound-unread", "name-taken", "name-shadowed", "valkey-shadowed", "machine-changing", "fleet-upgrading", "disk-held", "pull-failed", "proxy-not-running", "proxy-lines-unplaced", "proxy-rules-yours", "proxy-rules-unknown", "venue-unknown", "no-metrics-command", "valkey-by-hand", "valkey-no-password", "valkey-not-back", "valkey-closed", "script-outside", "script-not-runnable", "script-writable", "script-job-reach", "folder-missing", "folder-own-files", "bundle-unknown", "bundles-unread", "look-off", "global-unsafe", "global-secret", "global-invalid", "mcp-name-taken", "mcp-list-unread", "endpoints-unread", "endpoint-invalid", "endpoint-taken", "endpoint-not-rendered", "endpoint-no-rules", "skill-holds-more", "forge-refused", "forge-scope", "forge-bot-id", "forge-unreachable", "key-shared", ...LOGIN_REASONS]);
export const SETUP_EFFECTS = Object.freeze(["write-worker-unit", "write-receiver-unit", "start-worker", "start-receiver", "stop-worker", "stop-receiver", "restart-worker", "restart-receiver", "write-stack-files", "start-valkey", "start-proxy", "start-keeper", "write-provider-key", "publish-doctor", "start-doctor", "restart-scheduled", "write-env", "write-settings", "set-app-hook", "remove-leftover", "start-import", "start-login", "send-login-answer", "stop-login", "sign-out", "read-usage", "grant-trial", "start-upgrade", "start-pi-update", "start-canary", "start-backup", "start-restore", "queue-run", "write-triggers", "read-log", "count-start", "write-egress-list", "reload-egress", "start-disk-clean", "write-image-list", "start-image-pull", "replace-proxy-rules", "restart-proxy", "read-service-log", "start-venue-check", "start-agent-trial", "write-timer", "remove-timer", "start-rename", "start-retire", "restart-valkey", "read-settings", "try-bundle", "start-look", "read-global", "write-global", "write-mcp-list", "write-endpoints", "remove-worker-unit", "remove-receiver-unit", "write-logins"]);
/** Issue #1365: the longest service file a preview carries, whole. It holds paths and no credential (`renderLinuxUnit`, `renderPlist`). */
export const SETUP_UNIT_MAX = 48 * 1024;
const unitOk = (u) => keys(u, ["path", "text"]) && short(u.path, 4096) && /^\//.test(u.path) && typeof u.text === "string" && u.text.length > 0 && Buffer.byteLength(u.text, "utf8") <= SETUP_UNIT_MAX && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(u.text);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value, allowed) => object(value) && Object.keys(value).every((key) => allowed.includes(key));
const short = (value, max = 128) => typeof value === "string" && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
export function validSetupRequest(value) {
	if (!keys(value, ["version", "id", "phase", "operation", "expected", "input"]) || value.version !== SETUP_VERSION || !/^[a-f0-9]{32}$/.test(value.id ?? "") || !["plan", "apply", "status"].includes(value.phase) || !SETUP_OPERATIONS.includes(value.operation)) return false;
	if (value.expected !== undefined && !/^[a-f0-9]{64}$/.test(value.expected)) return false;
	if (value.phase === "apply" && value.expected === undefined) return false;
	if (value.input !== undefined && (!keys(value.input, ["provider", "key", "value"]) || Object.entries(value.input).some(([key, v]) => typeof v !== "string" || (key !== "value" && !short(v))))) return false;
	// Issue #1293: a `local` key's change on the console's own host (`INT-ENV-REGISTRY`), its name and, to set it, its value
	// from the plan on: never a secret (the registry refuses one), so the person sees the value the plan judged.
	if (SETUP_ENV_OPERATIONS.includes(value.operation)) {
		const input = value.input ?? {};
		if (!keys(input, ["key", "value"]) || !envKeyName(input.key) || (value.operation === "setup-env-set") !== (input.value !== undefined) || (input.value !== undefined && !envValueShape(input.value))) return false;
		return true;
	}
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
		if (!keys(p, ["digest", "component", "manager", "host", "workerName", "account", "effects", "key", "provider", "mode", "aliases", "source", "fallbackKey", "before", "after", "widens", "unit"]) || !/^[a-f0-9]{64}$/.test(p.digest ?? "") || !["worker", "receiver", "egress", "doctor", "provider", "env"].includes(p.component) || !["systemd", "launchd"].includes(p.manager) || !short(p.host, 64) || !short(p.account, 64) || !effects(p.effects)) return false;
		const component = value.operation.startsWith("setup-provider-key") ? "provider" : value.operation === "setup-doctor" ? "doctor" : value.operation.split("-")[1];
		if (p.component !== component) return false;
		// Issue #1365: the service file an install writes or an uninstall takes away, and with no other operation.
		if (p.unit !== undefined && (!/^setup-(?:worker|receiver)-(?:install|uninstall)$/.test(value.operation) || !unitOk(p.unit))) return false;
		if (p.workerName !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(p.workerName)) return false;
		if (p.key !== undefined && !/^[A-Z_][A-Z0-9_]{0,127}$/.test(p.key)) return false;
		if (p.provider !== undefined && !/^[a-z0-9][a-z0-9._-]{0,127}$/.test(p.provider)) return false;
		if (p.component !== "env" && (p.before !== undefined || p.after !== undefined || p.widens !== undefined)) return false;
		if (p.component === "env") {
			if (!envKeyName(p.key) || !envSide(p.before) || !envSide(p.after) || typeof p.widens !== "boolean" || p.provider !== undefined || p.mode !== undefined || p.aliases !== undefined || p.source !== undefined || p.fallbackKey !== undefined) return false;
		} else if (p.component === "provider") {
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
 * PR 8 added `upgrade`, its reasons `not-npm-install`, `not-published`, `not-newer`, `foreign-package`, `upgrading` and
 * `npm-unavailable` (and from its security review `no-lockfile`), and its effect `start-upgrade` (`host-upgrade.mjs`). A
 * worker restart is refused `upgrading` while an upgrade installs. It has no setup child operation: only a running
 * worker installs beside itself and then restarts.
 */
export const HOST_REQUESTS_VERSION = 1;
export const HOST_OPERATIONS = Object.freeze(["doctor", "worker-restart", "receiver-restart", "egress-start", "env-set", "env-unset", "overlay-set", "overlay-unset", "leftover-remove", "import-pi", "auth-login", "auth-logout", "auth-usage", "auth-trial", "mcp-login", "mcp-logout", "agent-login", "agent-logout", "upgrade", "pi-update", "canary", "backup", "restore", "cron-fire", "triggers-copy", "resident-log", "triggers-restore", "egress-lists", "disk-clean", "image-adopt", "counted-dollars", ...HOST_LOGIN_OPERATIONS, ...MACHINE_OPERATIONS]);
/**
 * Issue #1293 (PR 6c): updating the host's own pi, and a model canary run by the host's worker.
 *
 * `pi-update` takes nothing: its plan says which pi the worker's account runs (`installed`), the version pi-dispatch is
 * tested with (`tested`), what the host's last updates look found newest (`newest`, `checks` pi-dispatch's own checks on
 * it, `lookAt`), and how the last update asked here ended (`last`); its apply runs `pi update --all` as the worker's
 * bounded child under the deployment's setup lock, held until it ends. `no-own-pi`: the account has no pi of its own on
 * its PATH (pi-dispatch's own copy moves with a release, never by this).
 *
 * `canary` takes `{ role, model, flow, count, capUsd }`, `pi-dispatch canary`'s own options: its plan says how many
 * retained runs this host would replay (`sources`), each one's share of the cap, the bound, and how the last canary
 * asked here ended; its apply starts the canary as the worker's bounded child, which a worker that stops ends gracefully
 * (`CHILD_STOP_GRACE_MS`). `canary-venue` (not the local Docker venue alone), `canary-model` (not a pinned first-party
 * chat model), `canary-no-sources` (no completed run of the flow under the role kept here in seven days),
 * `canary-busy` (another canary holds the deployment lease now), and since issue #1650 `canary-window` (a pause window is
 * on for a run it would replay), `canary-room` (a replay does not fit on the machine) and `canary-scope` (the job of
 * every kept run is gone, so their limits are not known), and since issue #1662 `canary-sandbox` (no kept run has its
 * sandbox any more). Effects: `start-pi-update` and `start-canary`.
 */
export const PI_UPDATE_ENDINGS = Object.freeze(["updated", "unchanged", "failed", "timed-out", "stopped"]);
export const CANARY_ENDINGS = Object.freeze(["completed", "partial", "refused", "failed", "timed-out", "stopped"]);
/** Why a canary that refused ended, from its fixed error line; `other` for a line not in this list. */
export const CANARY_ENDING_REASONS = Object.freeze(["busy", "jobs-active", "paused", "no-sources", "stopped", "image", "credential", "venue", "source", "window", "room", "limit", "limits", "other"]);
/**
 * Issue #1293 (PR 6): a leftover job container's removal, and the import of the host's own pi setup into its overlay.
 * `leftover-remove` names one container (`{ name }`, a `pi-job-` name) or all of them (`{ all: true }`); its plan lists
 * what the host's runtime reports in this deployment's job namespace that no running job holds, at most
 * `HOST_LIMITS.leftoversMax` of them, each `{ name, venue }`, and its apply removes exactly those, re-checked, each with
 * its outcome. `import-pi` takes nothing: its plan says what the import would stage (counts and names, never a file's
 * text), and its apply starts `pi-dispatch import-pi --with-packages` as the worker's bounded child into the overlay its
 * `.env` names. Reasons: `leftover-gone` (the runtime lists no such leftover now), `leftover-held` (a running job holds
 * it), `no-pi-setup` (no pi setup on the host to import), `pi-literal-secret` (its models.json embeds a literal key, so
 * the import refuses), `no-overlay-dir` (the host names no overlay folder, so nothing a job loads would change).
 * Effects: `remove-leftover` and `start-import`.
 */
export const LEFTOVER_OUTCOMES = Object.freeze(["removed", "running", "held", "unknown"]);
/**
 * Issue #1293 (PR 6b): a subscription connection's sign-in, sign-out, usage read and quota trial, done by the worker of the
 * host that owns the connection (where its credentials file lives), never copied between hosts. Each names one
 * connection (`{ connection }`). `auth-login` is a bounded session on the host in three steps, each its own plan and apply:
 * `start` (the worker's own `auth login <connection> --frames` child, one at a time per host, killed at
 * `HOST_LIMITS.loginBoundMs`), `answer` (`{ session, ask }`, the person's answer to the session's open question, sealed to
 * the host's key at the apply alone, as a secret's `env-set` is: it may carry an authorization code) and `cancel`
 * (`{ session }`). The session's frames (the provider's link, a device code, the question, the outcome; never an answer)
 * are published at `host:login:<host>:<session>` (`hostLoginKey`, `host-auth.mjs`) for the console to read. Reasons:
 * `auth-unconfigured` (this host has no subscription connections), `auth-connection-unknown`, `auth-other-host` (another
 * host owns it), `auth-connection-inactive` (an earlier release's answer for a trial of a login that is no default),
 * `auth-usage-unsupported`, `usage-unavailable` (the provider's usage read gave nothing just now), `trial-not-needed` (the
 * quota is not exhausted with an unknown reset, or a trial waits already), `login-busy` (a sign-in is under way on this
 * host), `login-gone` (no such session runs here now), `login-not-asking` (the session asks nothing now, or another
 * question) and `worker-stopping` (the worker is stopping, so no sign-in starts: its child would outlive it). Effects: `start-login`, `send-login-answer`, `stop-login`, `sign-out`, `read-usage` and `grant-trial`.
 */
export const HOST_AUTH_OPERATIONS = Object.freeze(["auth-login", "auth-logout", "auth-usage", "auth-trial"]);
/**
 * Issue #1264: this host's sign-in to an MCP server (`signIn` in the overlay's mcp.json), and its end, done by the worker
 * the entry names. `mcp-login` is `auth-login`'s bounded session with the same three steps, limits and sealing, whose
 * child is `mcp login <server> --frames`; `connection` is the server's name. Its start plan reads who signs people in for
 * that server NOW: `site`, the one origin the session's link may have, `tokenSite`, and `client`, whether the vendor
 * registers pi-dispatch by itself (`automatic`), did before (`known`) or needs an app the person made (`own`). Reasons of
 * their own: `mcp-auth-server-unknown` (no such entry with a `signIn` here), `mcp-auth-discovery-failed` (the server did
 * not say where to sign in) and `mcp-auth-address-refused` (it named an address that is not a public https one);
 * `auth-other-host` as above. A console asks for them only of a host that publishes `mcpSignIns` on its row.
 */
export const HOST_MCP_OPERATIONS = Object.freeze(["mcp-login", "mcp-logout"]);
/**
 * Issue #1870: this host's sign-in to an agent that is not pi, for its jobs, and its end (`agent-auth.mjs`). `agent-login` is `auth-login`'s bounded session with the same three steps and sealing, whose child is `agent sign-in <agent> --frames`;
 * `connection` is the agent's name. It may take `HOST_LIMITS.agentLoginBoundMs`, since the first one on a host makes an image. `since` is when a person signed in, or null. Reasons of their own: `agent-unknown` (no agent of that name here),
 * `agent-no-runtime` (this host runs no jobs in Docker or Podman), `agent-auth-exposed` (its folder lies where every job can read) and `agent-auth-at-work` (what runs now has a folder above it; the plan's `above` names it). A console asks for them only of a
 * host that publishes `agentJobs` on its row.
 */
export const HOST_AGENT_OPERATIONS = Object.freeze(["agent-login", "agent-logout"]);
export const MCP_CLIENT_WAYS = Object.freeze(["automatic", "known", "own"]);
/** The three kinds of them, each `host-auth.mjs`'s. */
export const SIGN_IN_OPERATIONS = Object.freeze([...HOST_AUTH_OPERATIONS, ...HOST_MCP_OPERATIONS, ...HOST_AGENT_OPERATIONS]);
export const AUTH_LOGIN_STEPS = Object.freeze(["start", "answer", "cancel"]);
/** A connection's credential state as the host's safe status says it (`auth-connections.mjs` `safe`), `unknown` past it. */
export const AUTH_STATES = Object.freeze(["connected", "disconnected", "reauth-required", "refresh-uncertain", "adapter-unavailable", "unknown"]);
/** Whether a request is a sign-in's answer: the one auth request that carries a sealed value, at its apply alone. */
export const loginOp = (op) => op === "auth-login" || op === "mcp-login" || op === "agent-login";
/** How long one of them may take. */
export const loginBoundMsOf = (op) => (op === "agent-login" ? HOST_LIMITS.agentLoginBoundMs : HOST_LIMITS.loginBoundMs);
export const loginAnswerOp = (op, input) => loginOp(op) && input?.step === "answer";
/** Issue #1293 (PR 4): the operations that change a host's settings, the `.env` and the settings overlay. */
export const HOST_ENV_OPERATIONS = Object.freeze(["env-set", "env-unset"]);
export const HOST_OVERLAY_OPERATIONS = Object.freeze(["overlay-set", "overlay-unset"]);
/** When a `.env` change takes effect: a restart once the jobs finish (30 minutes at most), now, or later (the person's). */
export const HOST_ENV_RESTART_MODES = Object.freeze(["drained", "now", "later"]);
/** The setup child's own `.env` operations, for a `local` key on the console's own host. */
export const SETUP_ENV_OPERATIONS = Object.freeze(["setup-env-set", "setup-env-unset"]);
export const HOST_PHASES = Object.freeze(["plan", "apply"]);
export const HOST_RESTART_MODES = Object.freeze(["drained", "now"]);
/**
 * The bounds: a request lives two minutes (`requestTtlMs`, its pending slot's expiry too), the console waits ten seconds
 * for a plan and thirty for an apply, 32 pending per host, results kept 7 days and 1,000 jobs, a drained restart's
 * deadline 1 to 240 minutes, and a request stamped up to 30 seconds ahead of the host's clock still taken.
 */
export const HOST_LIMITS = Object.freeze({ requestTtlMs: 120_000, planWaitMs: 10_000, applyWaitMs: 30_000, pendingMax: 32, resultAgeSeconds: 7 * 86_400, resultCount: 1000, deadlineMinMinutes: 1, deadlineMaxMinutes: 240, aheadMs: 30_000, jobsListed: 20, envValueMax: 1024, overlayValueMax: 288, envDrainedMinutes: 30, secretValueMax: SEALED_VALUE_MAX, leftoversMax: 32, venuesMax: 8, importNamesListed: 20, importBoundMs: 600_000, loginBoundMs: 300_000, agentLoginBoundMs: 900_000, loginKeepMs: 120_000, loginAsksMax: 4, loginAnswerMax: 4096, loginFramesMax: 16, authCallMs: 20_000, usageWindowsMax: 8, piUpdateBoundMs: 600_000, canaryCountMax: 10, canaryReplayMs: 30 * 60_000, canaryMarginMs: 10 * 60_000 });
/**
 * Issue #1293 (PR 5, `INT-HOST-SEAL-KEY`): a secret's `env-set` is Add (the slot empty) or Replace (the slot holds a
 * value), as a provider key's is (`INT-CONSOLE-SETUP-HOST`), and carries its value only at the apply, sealed to the host's
 * key: `{ v: 1, keyId, epk, nonce, ct }`, never the value. `appHook` (WEBHOOK_SECRET alone) asks the host to set its
 * GitHub App's webhook secret to the same value. `seal-invalid` (the seal does not open for this request, nothing
 * written), `key-not-secret` (a sealed value for a key that is no secret), `no-seal-key` (the host's row publishes no
 * seal key: a worker from before sealed values, or one that refused its key file), `seal-key-changed` (the console's
 * own: the key a value would be sealed to is not the one the preview named) and `app-hook-failed` (the App's webhook
 * secret was not set, after the .env was written) join the reasons; `set-app-hook` the effects.
 */
export const HOST_SECRET_MODES = Object.freeze(["add", "replace"]);
/** The setup child's operation for a host operation, the transport on the console's own host when its worker cannot answer. */
export const HOST_CHILD_OPERATIONS = Object.freeze({ doctor: "setup-doctor", "worker-restart": "setup-worker-restart", "receiver-restart": "setup-receiver-restart", "egress-start": "setup-egress-start", "env-set": "setup-env-set", "env-unset": "setup-env-unset" });
const HOST_MANAGERS = Object.freeze(["systemd", "launchd", "nssm"]);
const count = (v, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v >= 0 && v <= max;
const at = (v) => v === null || count(v);
const bool = (v) => typeof v === "boolean";
/** A `.env` key's name, and a value a `.env` line carries: one line, no control character, bounded. */
const envKeyName = (v) => typeof v === "string" && /^[A-Z_][A-Z0-9_]{0,127}$/.test(v);
const envValueShape = (v, max = HOST_LIMITS.envValueMax) => typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
/** One side of a change: `{ set, value }`, the value null exactly where the key is not set. */
const envSide = (v, max) => keys(v, ["set", "value"]) && bool(v.set) && (v.set ? envValueShape(v.value, max) : v.value === null);
const overlayKeyName = (v) => typeof v === "string" && /^[a-z][A-Za-z0-9]{0,31}$/.test(v);
/** One side of a secret's change: `{ set, value: null }`, never a value. */
const secretSide = (v) => keys(v, ["set", "value"]) && bool(v.set) && v.value === null;
/** A job container's name as the runtimes list it: the job namespace (`JOB_NAME_PREFIX`), then the runtimes' own charset. */
export const leftoverName = (v) => typeof v === "string" && /^pi-job-[A-Za-z0-9._-]{1,121}$/.test(v);
/** A venue's name (`PI_BACKENDS`' words). */
const venueName = (v) => typeof v === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(v);
/** An entry an import copies by name (`ENTRY_NAME_RE`), and an npm package's name: a name, never a path or a file's text. */
const entryName = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);
const packageName = (v) => typeof v === "string" && v.length <= 214 && /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(v);
const names = (list, ok, max) => Array.isArray(list) && list.length <= max && new Set(list).size === list.length && list.every(ok);
/** A subscription connection's id (`INT-AUTH-CONNECTIONS-FILE-CONTRACT`), and a sign-in session's id, 32 hex. */
export const connectionName = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v);
const sessionId = (v) => typeof v === "string" && /^[a-f0-9]{32}$/.test(v);
/** A container's name, as a runtime lists it. */
const containerName = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);
/** A plan's provider: none, or one the subscription route table holds (subscription-routes.mjs, issue #1397). */
const authProvider = (v) => v === null || SUBSCRIPTION_ROUTE_PROVIDERS.includes(v);
const askNumber = (v) => count(v, HOST_LIMITS.loginAsksMax) && v >= 1;

/** A sign-in's input by its step, rebuilt from its closed fields, or null. */
function loginInputOf(input) {
	if (!object(input) || !connectionName(input.connection) || !AUTH_LOGIN_STEPS.includes(input.step)) return null;
	const base = { connection: input.connection, step: input.step };
	if (input.step === "start") return keys(input, ["connection", "step"]) ? base : null;
	if (input.step === "cancel") return keys(input, ["connection", "step", "session"]) && sessionId(input.session) ? { ...base, session: input.session } : null;
	if (!keys(input, ["connection", "step", "session", "ask", "sealed"]) || !sessionId(input.session) || !askNumber(input.ask)) return null;
	if (input.sealed !== undefined && !sealedShape(input.sealed)) return null;
	const s = input.sealed;
	return { ...base, session: input.session, ask: input.ask, ...(s !== undefined ? { sealed: { v: s.v, keyId: s.keyId, epk: s.epk, nonce: s.nonce, ct: s.ct } } : {}) };
}

/** One usage window as a usage read answers it: closed words, a whole percent, a reset time. */
/** The latest instant a `Date` holds (8.64e15 ms): past it `toISOString` throws, so no reset time is ever later. */
export const INSTANT_MAX_MS = 8_640_000_000_000_000;
const usageWindow = (w) => keys(w, ["window", "scope", "usedPercent", "resetAt", "state"]) && ["five-hour", "seven-day", "monthly", "other"].includes(w.window) && ["account", "scoped", "unknown"].includes(w.scope) && (w.usedPercent === null || count(w.usedPercent, 10_000)) && (w.resetAt === null || count(w.resetAt, INSTANT_MAX_MS)) && ["available", "exhausted", "unknown"].includes(w.state);

/** What an auth operation's plan says it saw: the connection, its provider and state, and each step's own facts. */
/** An https origin and nothing after it. */
const httpsSite = (v) => short(v, 300) && URL.canParse(v) && new URL(v).protocol === "https:" && new URL(v).origin === v;
function authPlanOk(op, plan) {
	if (!object(plan) || !connectionName(plan.connection)) return false;
	if (op === "mcp-login" && plan.step === "start") return keys(plan, ["step", "connection", "where", "state", "site", "tokenSite", "client", "revocable", "scopes", "boundSec", "busy", "session"]) && short(plan.where, 300) && MCP_SIGN_IN_STATES.includes(plan.state) && httpsSite(plan.site) && httpsSite(plan.tokenSite) && MCP_CLIENT_WAYS.includes(plan.client) && bool(plan.revocable) && (plan.scopes === null || count(plan.scopes, 32)) && count(plan.boundSec, 3600) && bool(plan.busy) && (plan.session === undefined || sessionId(plan.session));
	if (op === "mcp-logout") return keys(plan, ["connection", "where", "state", "revocable", "revoked"]) && short(plan.where, 300) && MCP_SIGN_IN_STATES.includes(plan.state) && (plan.revocable === null || bool(plan.revocable)) && (plan.revoked === undefined || plan.revoked === null || bool(plan.revoked));
	const since = (v) => v === null || count(v, INSTANT_MAX_MS);
	if (op === "agent-login" && plan.step === "start") return keys(plan, ["step", "connection", "since", "boundSec", "busy", "session", "above"]) && since(plan.since) && count(plan.boundSec, 3600) && bool(plan.busy) && (plan.session === undefined || sessionId(plan.session)) && (plan.above === undefined || names(plan.above, containerName, HOST_LIMITS.jobsListed));
	if (op === "agent-logout") return keys(plan, ["connection", "since"]) && since(plan.since);
	if (loginOp(op)) {
		if (plan.step === "start") return keys(plan, ["step", "connection", "provider", "state", "boundSec", "busy", "session"]) && authProvider(plan.provider) && AUTH_STATES.includes(plan.state) && count(plan.boundSec, 3600) && bool(plan.busy) && (plan.session === undefined || sessionId(plan.session));
		if (plan.step === "answer") return keys(plan, ["step", "connection", "session", "ask", "kind"]) && sessionId(plan.session) && askNumber(plan.ask) && ["text", "select"].includes(plan.kind);
		if (plan.step === "cancel") return keys(plan, ["step", "connection", "session", "running"]) && sessionId(plan.session) && bool(plan.running);
		return false;
	}
	if (op === "auth-logout") return keys(plan, ["connection", "provider", "state", "revoked"]) && authProvider(plan.provider) && AUTH_STATES.includes(plan.state) && (plan.revoked === undefined || bool(plan.revoked));
	if (op === "auth-usage") {
		return keys(plan, ["connection", "provider", "state", "observedAt", "quota", "windows"]) && authProvider(plan.provider) && AUTH_STATES.includes(plan.state)
			&& (plan.observedAt === undefined || plan.observedAt === null || count(plan.observedAt, INSTANT_MAX_MS)) && (plan.quota === undefined || ["available", "exhausted", "unknown"].includes(plan.quota))
			&& (plan.windows === undefined || (Array.isArray(plan.windows) && plan.windows.length <= HOST_LIMITS.usageWindowsMax && plan.windows.every(usageWindow)));
	}
	if (op === "auth-trial") return keys(plan, ["connection", "provider", "blocked", "trialAvailable"]) && authProvider(plan.provider) && bool(plan.blocked) && bool(plan.trialAvailable);
	return false;
}
/** Issue #1293 (PR 6c): a release's version, as `pi --version` and the registry write it. */
const versionText = (v) => typeof v === "string" && v.length <= 64 && /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z.-]{1,40})?$/.test(v);
const orNull = (ok) => (v) => v === null || ok(v);
/** A canary's options as `pi-dispatch canary` takes them: `MODEL_ROLE_RE`, a `provider/model` ref, `SKILL_NAME_RE`, a count of 1 to 10, a dollar cap. */
const canaryRole = (v) => typeof v === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(v) && v !== "inherit";
const canaryModel = (v) => typeof v === "string" && /^[a-z0-9][a-z0-9._-]{0,63}\/[\x21-\x2e\x30-\x7e]{1,128}$/.test(v);
const canaryFlow = (v) => typeof v === "string" && /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/.test(v);
const usdText = (v) => typeof v === "string" && /^(0|[1-9]\d{0,6})(\.\d{1,6})?$/.test(v) && Number(v) > 0 && Number(v) <= 1_000_000;
/** The canary's last ending as a plan says it: when, how, why (a closed word, or null), and for which role, model and flow. */
const canaryLast = (v) => v === null || (keys(v, ["at", "state", "reason", "role", "model", "flow"]) && count(v.at) && CANARY_ENDINGS.includes(v.state) && (v.reason === null || CANARY_ENDING_REASONS.includes(v.reason)) && canaryRole(v.role) && canaryModel(v.model) && canaryFlow(v.flow));
const piUpdateLast = (v) => v === null || (keys(v, ["at", "state", "before", "after"]) && count(v.at) && PI_UPDATE_ENDINGS.includes(v.state) && orNull(versionText)(v.before) && orNull(versionText)(v.after));

/**
 * A host operation's input, rebuilt from a closed set (null where it is not one): `worker-restart` takes `mode`, and
 * `deadlineMin` with `drained` alone; every other operation takes none.
 */
export function hostInputOf(op, input) {
	// `stores` (issue #1361) asks beside the plan which versions this machine's own files have now. Asked alone: an older worker does
	// not know the word and refuses it whole.
	if (op === "upgrade") return keys(input, ["version", "stores"]) && typeof input.version === "string" && UPGRADE_VERSION_RE.test(input.version) && (input.stores === undefined || input.stores === true) ? { version: input.version, ...(input.stores ? { stores: true } : {}) } : null;
	if (op === "worker-restart") {
		if (!keys(input, ["mode", "deadlineMin"]) || !HOST_RESTART_MODES.includes(input.mode)) return null;
		if (input.mode === "now") return input.deadlineMin === undefined ? { mode: "now" } : null;
		return count(input.deadlineMin, HOST_LIMITS.deadlineMaxMinutes) && input.deadlineMin >= HOST_LIMITS.deadlineMinMinutes ? { mode: "drained", deadlineMin: input.deadlineMin } : null;
	}
	// Issue #1293 (PR 5): a secret's set names its mode and no value; its sealed value rides the apply alone (`hostRequestOf`).
	if (op === "env-set" && object(input) && input.mode !== undefined) {
		if (!keys(input, ["key", "mode", "restart", "sealed", "appHook"]) || !envKeyName(input.key) || !HOST_SECRET_MODES.includes(input.mode) || !HOST_ENV_RESTART_MODES.includes(input.restart)) return null;
		if (input.sealed !== undefined && !sealedShape(input.sealed)) return null;
		if (input.appHook !== undefined && (typeof input.appHook !== "boolean" || input.key !== "WEBHOOK_SECRET")) return null;
		const s = input.sealed;
		return { key: input.key, mode: input.mode, restart: input.restart, ...(s !== undefined ? { sealed: { v: s.v, keyId: s.keyId, epk: s.epk, nonce: s.nonce, ct: s.ct } } : {}), ...(input.appHook !== undefined ? { appHook: input.appHook } : {}) };
	}
	if (op === "env-set") return keys(input, ["key", "value", "restart"]) && envKeyName(input.key) && envValueShape(input.value) && HOST_ENV_RESTART_MODES.includes(input.restart) ? { key: input.key, value: input.value, restart: input.restart } : null;
	if (op === "env-unset") return keys(input, ["key", "restart"]) && envKeyName(input.key) && HOST_ENV_RESTART_MODES.includes(input.restart) ? { key: input.key, restart: input.restart } : null;
	if (op === "overlay-set") return keys(input, ["key", "value"]) && overlayKeyName(input.key) && envValueShape(input.value, HOST_LIMITS.overlayValueMax) ? { key: input.key, value: input.value } : null;
	if (op === "overlay-unset") return keys(input, ["key"]) && overlayKeyName(input.key) ? { key: input.key } : null;
	// Issue #1293 (PR 6): one leftover by its name, or all of them; never both, never neither.
	if (op === "leftover-remove") {
		if (!object(input) || Object.keys(input).length !== 1) return null;
		if (Object.hasOwn(input, "name")) return leftoverName(input.name) ? { name: input.name } : null;
		return input.all === true ? { all: true } : null;
	}
	// Issue #1293 (PR 6b): one connection by its id; a sign-in by its step, its answer sealed at the apply alone.
	if (loginOp(op)) return loginInputOf(input);
	if (SIGN_IN_OPERATIONS.includes(op)) return keys(input, ["connection"]) && connectionName(input.connection) ? { connection: input.connection } : null;
	if (HOST_LOGIN_OPERATIONS.includes(op)) return loginEditOf(op, input);
	// Issue #1293 (PR 6c): a canary's five options, each its own closed shape; nothing else.
	if (op === "canary") {
		if (!keys(input, ["role", "model", "flow", "count", "capUsd"]) || !canaryRole(input.role) || !canaryModel(input.model) || !canaryFlow(input.flow) || !usdText(input.capUsd)) return null;
		if (!Number.isSafeInteger(input.count) || input.count < 1 || input.count > HOST_LIMITS.canaryCountMax) return null;
		return { role: input.role, model: input.model, flow: input.flow, count: input.count, capUsd: input.capUsd };
	}
	// Issue #1322 and #1293 (PR 11): what is done with the running jobs, and the sessions; a restore names a backup by its id
	// alone, never a path, which the host judges against its own list.
	if (op === "backup") return keys(input, ["jobs", "sessions"]) && BACKUP_JOB_MODES.includes(input.jobs) && typeof input.sessions === "boolean" ? { jobs: input.jobs, sessions: input.sessions } : null;
	if (op === "restore") return keys(input, ["backup", "jobs"]) && typeof input.backup === "string" && BACKUP_ID_RE.test(input.backup) && BACKUP_JOB_MODES.includes(input.jobs) ? { backup: input.backup, jobs: input.jobs } : null;
	// Issue #1422: the ticks of an adoption, by whole image ids alone; none asks only what there is to tick.
	if (op === "image-adopt") return keys(input, ["ids", "adopted"]) && typeof input.adopted === "boolean" && Array.isArray(input.ids) && input.ids.length <= DISK_LIMITS.idsMax && input.ids.every(imageId) && new Set(input.ids).size === input.ids.length ? { ids: [...input.ids], adopted: input.adopted } : null;
	// Issue #1359 (row 11): work on other machines.
	if (ELSEWHERE_OPERATIONS.includes(op)) return elsewhereInputOf(op, input);
	// Issue #1416: names for one of everyone's egress lists, each once, already lowercase.
	if (op === "egress-lists") return keys(input, ["list", "change", "names"]) && EGRESS_LISTS.includes(input.list) && ["add", "remove"].includes(input.change) && names(input.names, egressName, EGRESS_NAMES_MAX) && input.names.length > 0 ? { list: input.list, change: input.change, names: [...input.names] } : null;
	// Issue #1361: what a machine is asked to do about itself.
	if (MACHINE_OPERATIONS.includes(op)) return machineInputOf(op, input);
	return HOST_OPERATIONS.includes(op) && (input === undefined || keys(input, [])) ? {} : null;
}

/** What a plan says it saw, each operation's facts a closed set: names, integers, booleans and closed words alone. */
function hostPlanOk(op, plan) {
	if (op === "doctor") return keys(plan, ["boundSec", "running", "lastAt", "lastByWorker", "everyHours"]) && count(plan.boundSec, 3600) && bool(plan.running) && at(plan.lastAt) && (plan.lastByWorker === null || bool(plan.lastByWorker)) && (plan.everyHours === null || count(plan.everyHours, 168));
	if (op === "worker-restart") {
		return keys(plan, ["mode", "deadlineMin", "managed", "manager", "jobs", "jobsMore", "underWay", "exitCode"]) && HOST_RESTART_MODES.includes(plan.mode) && (plan.deadlineMin === null || count(plan.deadlineMin, HOST_LIMITS.deadlineMaxMinutes)) && bool(plan.managed) && (plan.manager === null || HOST_MANAGERS.includes(plan.manager)) && Array.isArray(plan.jobs) && plan.jobs.length <= HOST_LIMITS.jobsListed && plan.jobs.every((j) => keys(j, ["id", "ageSec"]) && typeof j.id === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(j.id) && count(j.ageSec)) && count(plan.jobsMore) && bool(plan.underWay) && count(plan.exitCode, 255);
	}
	if (op === "receiver-restart") return keys(plan, ["installed", "running", "manager"]) && bool(plan.installed) && bool(plan.running) && (plan.manager === null || HOST_MANAGERS.includes(plan.manager));
	if (HOST_ENV_OPERATIONS.includes(op)) {
		const r = plan?.restart;
		// Issue #1293 (PR 5): a secret's plan says set or not set and never a value, and Add or Replace with the slot it saw.
		const secret = op === "env-set" && plan?.secret === true;
		const sides = secret
			? secretSide(plan.before) && secretSide(plan.after) && plan.after.set === true && HOST_SECRET_MODES.includes(plan.mode) && (plan.mode === "replace") === plan.before.set && bool(plan.appHook)
			: envSide(plan.before) && envSide(plan.after);
		return keys(plan, ["key", "before", "after", "widens", "restart", "jobs", "jobsMore", ...(secret ? ["secret", "mode", "appHook"] : [])]) && envKeyName(plan.key) && sides && bool(plan.widens)
			&& keys(r, ["services", "mode", "deadlineMin", "managed", "manager"]) && Array.isArray(r.services) && r.services.length <= 2 && new Set(r.services).size === r.services.length && r.services.every((s) => s === "worker" || s === "receiver")
			&& [...HOST_ENV_RESTART_MODES, "live"].includes(r.mode) && (r.mode === "live") === (r.services.length === 0) && (r.deadlineMin === null || count(r.deadlineMin, HOST_LIMITS.deadlineMaxMinutes)) && bool(r.managed) && (r.manager === null || HOST_MANAGERS.includes(r.manager))
			&& Array.isArray(plan.jobs) && plan.jobs.length <= HOST_LIMITS.jobsListed && plan.jobs.every((j) => keys(j, ["id", "ageSec"]) && typeof j.id === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(j.id) && count(j.ageSec)) && count(plan.jobsMore);
	}
	if (HOST_OVERLAY_OPERATIONS.includes(op)) return keys(plan, ["key", "before", "after", "applies"]) && overlayKeyName(plan.key) && envSide(plan.before, HOST_LIMITS.overlayValueMax) && envSide(plan.after, HOST_LIMITS.overlayValueMax) && (plan.applies === undefined || (keys(plan.applies, ["before", "after"]) && [plan.applies.before, plan.applies.after].every((v) => v === null || envValueShape(v, HOST_LIMITS.overlayValueMax))));
	if (op === "leftover-remove") {
		return keys(plan, ["scope", "leftovers", "more", "held", "unread"]) && ["one", "all"].includes(plan.scope) && Array.isArray(plan.leftovers) && plan.leftovers.length <= HOST_LIMITS.leftoversMax && new Set(plan.leftovers.map((l) => l?.name)).size === plan.leftovers.length
			&& plan.leftovers.every((l) => keys(l, ["name", "venue", "outcome"]) && leftoverName(l.name) && venueName(l.venue) && (l.outcome === undefined || LEFTOVER_OUTCOMES.includes(l.outcome)))
			&& count(plan.more) && count(plan.held) && names(plan.unread, venueName, HOST_LIMITS.venuesMax);
	}
	if (op === "import-pi") {
		return keys(plan, ["boundSec", "running", "models", "skills", "append", "mcp", "extensions", "extensionsMore", "blocked", "disabled", "packages", "packagesMore"]) && count(plan.boundSec, 3600) && bool(plan.running) && bool(plan.models) && count(plan.skills) && bool(plan.append) && bool(plan.mcp)
			&& names(plan.extensions, entryName, HOST_LIMITS.importNamesListed) && count(plan.extensionsMore) && count(plan.blocked) && count(plan.disabled) && names(plan.packages, packageName, HOST_LIMITS.importNamesListed) && count(plan.packagesMore);
	}
	if (SIGN_IN_OPERATIONS.includes(op)) return authPlanOk(op, plan);
	if (HOST_LOGIN_OPERATIONS.includes(op)) return loginPlanOk(op, plan, AUTH_STATES);
	if (op === "pi-update") {
		return keys(plan, ["boundSec", "running", "installed", "tested", "newest", "checks", "lookAt", "last"]) && count(plan.boundSec, 3600) && bool(plan.running) && orNull(versionText)(plan.installed) && orNull(versionText)(plan.tested) && orNull(versionText)(plan.newest)
			&& (plan.checks === null || ["passing", "failing", "pending", "unknown"].includes(plan.checks)) && at(plan.lookAt) && piUpdateLast(plan.last);
	}
	if (op === "canary") {
		return keys(plan, ["role", "model", "flow", "count", "capMicros", "sources", "shareMicros", "boundMin", "running", "last"]) && canaryRole(plan.role) && canaryModel(plan.model) && canaryFlow(plan.flow) && count(plan.count, HOST_LIMITS.canaryCountMax) && plan.count >= 1
			&& count(plan.capMicros, 1_000_000_000_000) && plan.capMicros > 0 && count(plan.sources, HOST_LIMITS.canaryCountMax) && count(plan.shareMicros, plan.capMicros) && count(plan.boundMin, 24 * 60) && bool(plan.running) && canaryLast(plan.last);
	}
	if (op === "egress-start") return keys(plan, ["running", "engine", "effects"]) && bool(plan.running) && ["docker", "podman"].includes(plan.engine) && Array.isArray(plan.effects) && plan.effects.length <= SETUP_EFFECTS.length && plan.effects.every((e) => SETUP_EFFECTS.includes(e));
	if (op === "upgrade") return upgradePlanOk(plan);
	if (op === "backup" || op === "restore") return backupPlanOk(op, plan);
	if (ELSEWHERE_OPERATIONS.includes(op)) return elsewherePlanOk(op, plan);
	if (op === "egress-lists") {
		return keys(plan, ["list", "change", "names", "covered", "folded", "shut", "proxies"]) && EGRESS_LISTS.includes(plan.list) && ["add", "remove"].includes(plan.change) && [plan.names, plan.folded, plan.shut].every((list) => names(list, egressName, EGRESS_NAMES_MAX))
			&& Array.isArray(plan.covered) && plan.covered.length <= EGRESS_NAMES_MAX && plan.covered.every((c) => keys(c, ["name", "by"]) && egressName(c.name) && egressName(c.by)) && names(plan.proxies, (bin) => bin === "docker" || bin === "podman", 2);
	}
	if (DISK_OPERATIONS.includes(op)) return diskPlanOk(op, plan);
	if (MACHINE_OPERATIONS.includes(op)) return machinePlanOk(op, plan);
	if (op === "counted-dollars") return countedDollarsPlanOk(plan);
	return false;
}

/**
 * Issue #1361: `counted-dollars` takes nothing and has a plan alone, an apply is `unsupported`: what this machine's own runs put
 * into the deployment's dollar windows that are open now, read from its own files (`counted-dollars.mjs`). Per window its bucket,
 * the micro-dollars settled and held in it, the runs behind them, the runs with money whose record does not say they counted
 * there (`uncounted`), and `short`, why the sum is not whole: its files are removed sooner than the window began, some were not
 * read, what a try has in it is not known, runs of it are from before each try was written down, or a resident of this machine
 * may hold some of it. `hosts` are the other machines whose runs are in its folder.
 */
export const COUNTED_WINDOWS = Object.freeze(["day", "week", "month"]);
export const COUNTED_SHORT = Object.freeze(["runs-removed", "runs-unread", "holds-unknown", "tries-unsaid", "residents"]);
export const COUNTED_HOSTS_MAX = 64;
const COUNTED_BUCKET = Object.freeze({ day: /^\d{4}-\d{2}-\d{2}$/, week: /^\d{4}-\d{2}-\d{2}$/, month: /^\d{4}-\d{2}$/ });
function countedDollarsPlanOk(plan) {
	const whole = (v, of) => keys(v, of) && Object.keys(v).length === of.length;
	return whole(plan, ["valkey", "windows", "hosts", "hostsMore"]) && typeof plan.valkey === "string" && /^[0-9a-f]{16}$/.test(plan.valkey) && whole(plan.windows, COUNTED_WINDOWS)
		&& COUNTED_WINDOWS.every((w) => {
			const v = plan.windows[w];
			return whole(v, ["bucket", "settledMicros", "runs", "heldMicros", "uncounted", "short"]) && typeof v.bucket === "string" && COUNTED_BUCKET[w].test(v.bucket) && [v.settledMicros, v.runs, v.heldMicros, v.uncounted].every((n) => count(n))
				&& names(v.short, (s) => COUNTED_SHORT.includes(s), COUNTED_SHORT.length);
		})
		&& Array.isArray(plan.hosts) && plan.hosts.length <= COUNTED_HOSTS_MAX && plan.hosts.every((h) => whole(h, ["name", "lastMs"]) && typeof h.name === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(h.name) && count(h.lastMs)) && count(plan.hostsMore);
}

/**
 * Issue #1422: a machine's own disk, cleaned when a person asks, and the images a person says pi-dispatch may remove.
 *
 * `disk-clean` takes nothing. Its plan names what would go: the images (`images`, with their family and release), how many
 * kept sandboxes, the split of what takes the room (`usage`) and why the other images stay (`kept`, counted by reason and
 * by what names them). Its digest binds exactly those images and sandboxes, and its apply starts the cleaning, which plans
 * again and removes no more than they are, never by force. `unread` names what could not be read: that part does not go.
 *
 * `image-adopt` takes `{ ids, adopted }`, whole image ids: a person's ticks, or their taking back. Its plan names each image
 * and the ones there are to tick (`candidates`). A tick is no removal: it lets a later cleaning judge the image by the same
 * rules as pi-dispatch's own. A PERSON's alone, whoever carries it (admin/src/action-policy.mjs).
 *
 * Reasons: `nothing-to-remove`, `images-unread` (Docker or the image list did not answer), `image-gone` (no such image here
 * now), `image-pulled` (one pi-dispatch pulled itself needs no tick and loses none). Effects: `start-disk-clean` and
 * `write-image-list`.
 */
export const DISK_OPERATIONS = Object.freeze(["disk-clean", "image-adopt"]);
export const DISK_LIMITS = Object.freeze({ idsMax: 32, imagesListed: 64, tagsListed: 5, keptListed: 32 });
/** What a plan could not read. */
export const DISK_UNREAD = Object.freeze(["image-record", "docker", "deployments", "triggers", "sandboxes", "queue", "questions", "tasks", "references"]);
const imageId = (v) => typeof v === "string" && /^sha256:[0-9a-f]{64}$/.test(v);
const imageWord = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._+/:@-]{0,254}$/.test(v);
const imageRow = (v, more = []) => keys(v, ["id", "tags", "family", ...more]) && imageId(v.id) && names(v.tags, imageWord, DISK_LIMITS.tagsListed) && orNull(imageWord)(v.family);
const bytesOrNull = (v) => v === null || count(v);
function diskPlanOk(op, plan) {
	if (op === "image-adopt") {
		return keys(plan, ["adopted", "images", "candidates", "more"]) && bool(plan.adopted) && Array.isArray(plan.images) && plan.images.length <= DISK_LIMITS.idsMax && plan.images.every((r) => imageRow(r))
			&& Array.isArray(plan.candidates) && plan.candidates.length <= DISK_LIMITS.imagesListed && plan.candidates.every((r) => imageRow(r, ["adopted"]) && bool(r.adopted)) && count(plan.more);
	}
	return keys(plan, ["running", "images", "more", "sandboxes", "kept", "unread", "usage", "volumes", "cacheHours"]) && bool(plan.running)
		&& Array.isArray(plan.images) && plan.images.length <= DISK_LIMITS.imagesListed && plan.images.every((r) => imageRow(r, ["release"]) && orNull(imageWord)(r.release)) && count(plan.more) && bytesOrNull(plan.sandboxes)
		&& Array.isArray(plan.kept) && plan.kept.length <= DISK_LIMITS.keptListed && plan.kept.every((r) => keys(r, ["reason", "by", "count"]) && IMAGE_KEPT_REASONS.includes(r.reason) && (r.by === null || IMAGE_NAMED_BY.includes(r.by)) && count(r.count))
		&& Array.isArray(plan.unread) && new Set(plan.unread).size === plan.unread.length && plan.unread.every((v) => DISK_UNREAD.includes(v))
		&& (plan.usage === null || (Array.isArray(plan.usage) && plan.usage.length <= DISK_USES.length && plan.usage.every((r) => keys(r, ["id", "bytes", "removable"]) && DISK_USES.includes(r.id) && bytesOrNull(r.bytes) && bytesOrNull(r.removable))))
		&& Array.isArray(plan.volumes) && plan.volumes.length <= DISK_VOLUMES.length && plan.volumes.every((r) => keys(r, ["id", "read", "free", "total", ...(r?.unmeasured === true ? ["unmeasured"] : [])]) && DISK_VOLUMES.includes(r.id) && bool(r.read) && bytesOrNull(r.free) && bytesOrNull(r.total)) && count(plan.cacheHours);
}

/**
 * Issue #1293, PR 8: `upgrade`, the one operation that changes the code a host runs. Its input is `{ version }`, an exact
 * release (`UPGRADE_VERSION_RE`: no range, no tag, no build metadata), and nothing else: the packages, the pi pin, the
 * registry and the argument vector are the host's own, read from its deployment folder and the registry, never sent.
 * `UPGRADE_PACKAGES` are the four packages one release shares a number across (docs/upgrading.md), and
 * `UPGRADE_PI_PACKAGE` the pi peer the admin needs beside them, moved to the release's own exact pin.
 */
export const UPGRADE_VERSION_RE = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(?:-[0-9A-Za-z.]{1,32})?$/;
export const UPGRADE_PACKAGES = Object.freeze(["@edgehero/pi-dispatch", "@edgehero/pi-dispatch-admin", "@edgehero/pi-dispatch-receiver", "@edgehero/pi-dispatch-sandbox-gateway"]);
export const UPGRADE_PI_PACKAGE = "@earendil-works/pi-coding-agent";
/**
 * The upgrade's bounds: the console waits 30 seconds for its plan (each registry read is one `npm view`, bounded at 20),
 * the install is bounded at ten minutes (`console-install.mjs`'s `INSTALL_TIMEOUT_MS`), a service restart at a minute,
 * and the worker's own restart drains for at most 30 minutes before it restarts anyway.
 */
/** The files with a version of their own that a release may not read as a newer one wrote them. */
export const UPGRADE_STORES = Object.freeze(["triggers", "settings", "pauseWindows", "projects"]);
export const UPGRADE_LIMITS = Object.freeze({ planWaitMs: 30_000, viewMs: 20_000, installMs: 600_000, restartMs: 60_000, drainMin: 30 });
/**
 * A path inside the deployment the entry check refused, as the plan names it: relative, its segments a package path's. No
 * segment starts with a dot, so `.` and `..` never match and the path cannot leave the folder.
 */
const LOOSE_REL_RE = /^(?:[A-Za-z0-9@_+-][A-Za-z0-9@._+-]{0,127})(?:\/[A-Za-z0-9@_+-][A-Za-z0-9@._+-]{0,127}){0,15}$/;
const version = (v) => typeof v === "string" && UPGRADE_VERSION_RE.test(v);
function upgradePlanOk(plan) {
	if (!keys(plan, ["packages", "pi", "undo", "manager", "receiver", "console", "deadlineMin", "jobs", "latest", "last", "loose", "stores"])) return false;
	if (plan.stores !== undefined && !(keys(plan.stores, UPGRADE_STORES) && UPGRADE_STORES.every((s) => plan.stores[s] === null || (count(plan.stores[s], 999_999) && plan.stores[s] > 0)))) return false;
	const names = [...UPGRADE_PACKAGES, UPGRADE_PI_PACKAGE];
	if (!Array.isArray(plan.packages) || plan.packages.length === 0 || plan.packages.length > names.length || new Set(plan.packages.map((p) => p?.name)).size !== plan.packages.length) return false;
	if (!plan.packages.every((p) => keys(p, ["name", "from", "to"]) && names.includes(p.name) && version(p.from) && version(p.to)) || !plan.packages.some((p) => p.name === UPGRADE_PACKAGES[0])) return false;
	if (!(plan.pi === null || version(plan.pi)) || !bool(plan.undo) || !(plan.manager === null || HOST_MANAGERS.includes(plan.manager)) || !["restart", "none", "not-ours"].includes(plan.receiver) || !bool(plan.console)) return false;
	if (!count(plan.deadlineMin, HOST_LIMITS.deadlineMaxMinutes) || !count(plan.jobs) || !(plan.latest === null || version(plan.latest))) return false;
	if (plan.last !== null && !(keys(plan.last, ["to", "state", "reason", "at"]) && version(plan.last.to) && SETUP_STATES.includes(plan.last.state) && SETUP_REASONS.includes(plan.last.reason) && count(plan.last.at))) return false;
	// The first path the entry check found its group or others may write (`looseSetupPath`), as the deployment-relative
	// path of a package file or folder, or `inside: false` alone for a folder above the deployment, never its host path.
	if (plan.loose !== null && !(keys(plan.loose, ["inside", "rel", "mode"]) && bool(plan.loose.inside) && count(plan.loose.mode, 0o7777) && (plan.loose.inside ? plan.loose.rel === "" || (typeof plan.loose.rel === "string" && LOOSE_REL_RE.test(plan.loose.rel)) : plan.loose.rel === null))) return false;
	return true;
}

/**
 * Issue #1322 and #1293 (PR 11): `backup` and `restore`, the console's Back up now and Restore for one host. Each is the
 * deployment's own `pi-dispatch backup` or `restore` (worker/src/backup.mjs), started by the host's worker as a DETACHED run
 * its service manager keeps (a transient `systemd-run --user` unit, or a launchd job of its own), since the command stops
 * the very worker that started it. A request never carries a path: `backup` takes `{ jobs, sessions }` (drain the running
 * jobs or interrupt them, and whether the session store and the checkpoints go too) and writes a new dated folder under
 * the host's `PI_BACKUP_DIR`; `restore` takes `{ backup, jobs }`, `backup` an id from the host's own list of backups
 * (`BACKUP_ID_RE`, a folder name under `PI_BACKUP_DIR` that holds a manifest), judged against that list on the host.
 *
 * Reasons: `no-backup-dir` (the host's `.env` names no `PI_BACKUP_DIR`), `no-detached-run` (no service manager here could
 * keep a run that outlives the worker: no `systemd-run`, or Windows), `backup-running` (a backup or restore runs on this
 * host now: every other operation but doctor is refused while it does, and a second one), `backup-unknown` (no backup of
 * that id in the host's list), and the refusals of the command's own `--check` that a preview meets: `backup-newer`,
 * `backup-unreadable`, `checksum-mismatch`, `valkey-absent`, `valkey-unknown`, `writer-system-unit`, `writer-unknown`,
 * `folder-in-store`. From the security review of PR 11: `backup-dir-unsafe` (the folder `PI_BACKUP_DIR` names, or a
 * folder above it, is not this account's own: another account owns it or can write it, or it is a link). From the lab:
 * `setup-lock-stale`, for every host operation that takes the deployment's setup lock, where a process that is gone holds
 * it (`acquireSetupLockNamingStale`), so the console names the file to remove. Effects: `start-backup` and
 * `start-restore`. After PR 10's command fixes, a restore's check meets four more of its own: `entry-unsafe`,
 * `key-path-refused`, `tokens-unreadable` and `manifest-changed`.
 */
export const BACKUP_JOB_MODES = Object.freeze(["drain", "interrupt"]);
/** A backup's id: a folder name under `PI_BACKUP_DIR` (a dated one for each Back up now), never a path. */
export const BACKUP_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** The writers a backup or a restore stops, by the controller's id (`defaultWriters` in backup.mjs). */
export const BACKUP_WRITERS = Object.freeze(["worker", "receiver", "receiver-container", "console", "sandbox-gateway"]);
/** The stores whose entries hold secrets (`BACKUP_STORES`' `secret`), by id: a preview names these, never a path. */
export const BACKUP_SECRET_STORES = Object.freeze(["env", "subscription-auth", "mcp-auth", "agent-auth", "host-seal-key", "console-tokens", "forge-keys", "valkey-env"]);
/** Where a detached run is: asked (its record written, its run not seen yet), running, or how it ended. */
export const BACKUP_RUN_STATES = Object.freeze(["starting", "running", "completed", "refused", "failed", "unknown"]);
/**
 * Why a run ended as it did, each a refusal or failure of the command, closed so no message, path or job id is ever in a
 * record or the key the console reads: the command's own words stay in its log (the unit's journal, or the run's log file).
 * `not-started` is a run whose record was written and whose command never said it began; `interrupted` one whose process
 * went away before it wrote how it ended, or that ran past its deadline; `doctor-failed` a restore that put everything
 * back and whose doctor did not pass. From the security review of PR 11: `folder-exists`, a backup's target folder that
 * is there already, empty or not (each Back up now names a new one); `manifest-changed`, a restore whose `manifest.json`
 * no longer reads as the one the person confirmed (`--expect-manifest`), refused before its first write. And PR 10's
 * other safety refusals (its `BACKUP_SAFETY_REASONS`, held to this list by worker/test/backup.test.mjs): `folder-unsafe`
 * (another account could change the folder or one above it), `entry-unsafe` (a source in the backup is a link, not a
 * regular file or folder, or another account's), `entry-changed` (a file copied otherwise than the manifest says),
 * `key-path-refused` (a forge key where no `.env` names a key path) and `tokens-unreadable` (a tokens file whose
 * revocations cannot be told).
 */
export const BACKUP_ENDING_REASONS = Object.freeze(["usage", "cancelled", "folder-not-empty", "folder-unusable", "folder-in-store", "env-unsafe", "setup-busy", "unsafe-deployment", "valkey-unknown", "valkey-absent", "jobs-unread", "jobs-running", "drain-failed", "drain-timeout", "writer-system-unit", "writer-unknown", "writer-did-not-stop", "writers-running", "valkey-did-not-stop", "valkey-volume-busy", "archive-failed", "copy-failed", "start-failed", "backup-unreadable", "backup-newer", "backup-unsafe", "checksum-mismatch", "restore-failed", "doctor-failed", "not-started", "interrupted", "folder-exists", "manifest-changed", "folder-unsafe", "entry-unsafe", "entry-changed", "key-path-refused", "tokens-unreadable"]);
/** What a restore's check could not judge: the backup recorded no counters, or the wait list now could not be read. */
export const BACKUP_NOTES = Object.freeze(["no-counters", "wait-list-unread"]);
/** The deployment dollar windows a restore's check judges (`DEPLOYMENT_WINDOWS`). */
export const BACKUP_WINDOWS = Object.freeze(["day", "week", "month"]);
/**
 * The bounds: the console waits 60 seconds for a plan (the plan runs the command's own `--check`, which reads every file of
 * a restore's backup for its checksum) and 90 for an apply (which checks again), the check is bounded at 50 seconds and its
 * output at 256 KiB, the start of the detached run at 15 seconds; a run not seen begun two minutes after it was asked is
 * `not-started`. A run's deadline is the command's own (`--deadline-ms`, 5 hours 45 minutes, `deadlineMs`): at it the
 * command starts everything again and records `interrupted`, and it is given `stopGraceMs` (5 minutes) to do so after a
 * SIGTERM. A reader judges a run past its deadline and `handlerGraceMs` (10 minutes) `interrupted`, and the worker boots a
 * launchd run out then; systemd's `RuntimeMaxSec` (`runMaxMs`, 6 hours) is the last resort above both. A list names at
 * most 20 backups, the key the console reads is published every minute and lives 15, and a manifest larger than 64 MiB
 * is not read.
 */
export const BACKUP_LIMITS = Object.freeze({ planWaitMs: 60_000, applyWaitMs: 90_000, checkMs: 50_000, checkOutputBytes: 256 * 1024, launchMs: 15_000, startGraceMs: 120_000, deadlineMs: 5 * 3_600_000 + 45 * 60_000, handlerGraceMs: 10 * 60_000, stopGraceMs: 5 * 60_000, runMaxMs: 6 * 3_600_000, listed: 20, publishEveryMs: 60_000, publishTtlMs: 15 * 60_000, manifestBytes: 64 * 1024 * 1024 });
const backupId = (v) => typeof v === "string" && BACKUP_ID_RE.test(v);
const jobRow = (j) => keys(j, ["id", "ageSec"]) && typeof j.id === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(j.id) && count(j.ageSec);
const jobRows = (list) => Array.isArray(list) && list.length <= HOST_LIMITS.jobsListed && list.every(jobRow);
/** A published job id (`publishedJobId`): itself where its charset allows, else `sha256:` and 16 hex. */
const jobIdText = (v) => typeof v === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(v);
/** The last run asked of a host, as a plan and the published key say it: names, counts and closed words. */
export function backupLastOk(v) {
	return v === null || (keys(v, ["op", "backup", "state", "reason", "at", "endedAt", "stoppedSec", "entries"]) && ["backup", "restore"].includes(v.op) && (v.backup === null || backupId(v.backup)) && BACKUP_RUN_STATES.includes(v.state)
		&& (v.reason === null || BACKUP_ENDING_REASONS.includes(v.reason)) && count(v.at) && at(v.endedAt) && (v.stoppedSec === null || count(v.stoppedSec, 7 * 86_400)) && (v.entries === null || count(v.entries)));
}
/** What the two plans share: what stops, the jobs and what is done with them, the manager that keeps the run, the last run. */
const backupCommonOk = (p) => names(p.writers, (w) => BACKUP_WRITERS.includes(w), BACKUP_WRITERS.length) && jobRows(p.jobs) && count(p.jobsMore) && BACKUP_JOB_MODES.includes(p.mode)
	&& count(p.drainMin, HOST_LIMITS.deadlineMaxMinutes) && ["systemd", "launchd"].includes(p.manager) && backupLastOk(p.last);
/** A list of automations by row, flow and name with the count of the ones past it, both absent where there is none. */
const automationRowsOk = (rows, more) => (rows === undefined ? more === undefined : Array.isArray(rows) && rows.length > 0 && rows.length <= HOST_LIMITS.jobsListed && rows.every((f) => keys(f, ["row", "flow", "name"]) && count(f.row) && f.row >= 1 && (f.flow === null || canaryFlow(f.flow)) && (f.name === null || automationNameProblem(f.name) === null)) && count(more));
export function backupPlanOk(op, p) {
	if (op === "backup") {
		return keys(p, ["mode", "sessions", "scope", "valkey", "writers", "entries", "bytes", "secret", "jobs", "jobsMore", "drainMin", "manager", "last", "backups"]) && backupCommonOk(p) && bool(p.sessions) && ["full", "files-only"].includes(p.scope)
			&& (p.valkey === null || ["docker", "podman"].includes(p.valkey)) && count(p.entries) && count(p.bytes) && names(p.secret, (s) => BACKUP_SECRET_STORES.includes(s), BACKUP_SECRET_STORES.length) && count(p.backups);
	}
	return keys(p, ["backup", "at", "release", "from", "sameHost", "scope", "entries", "bytes", "secret", "withSessions", "volume", "valkey", "oneShots", "oneShotsMore", "staysOff", "staysOffMore", "offUnmatched", "offUnmatchedMore", "followUps", "followUpsMore", "planCredits", "windows", "held", "heldMore", "newer", "notes", "revoked", "revokedMore", "writers", "jobs", "jobsMore", "mode", "drainMin", "manager", "last"]) && backupCommonOk(p)
		// The console's sign-in tokens the backup holds and the tokens file now lacks, which stay revoked: a name and a role.
		&& Array.isArray(p.revoked) && p.revoked.length <= HOST_LIMITS.jobsListed && new Set(p.revoked.map((t) => t?.name)).size === p.revoked.length && p.revoked.every((t) => keys(t, ["name", "role"]) && typeof t.name === "string" && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(t.name) && typeof t.role === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(t.role)) && count(p.revokedMore)
		&& backupId(p.backup) && count(p.at, INSTANT_MAX_MS) && (p.release === null || versionText(p.release)) && (p.from === null || (typeof p.from === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(p.from))) && bool(p.sameHost)
		&& ["full", "files-only"].includes(p.scope) && count(p.entries) && count(p.bytes) && count(p.secret) && bool(p.withSessions) && bool(p.volume) && (p.valkey === null || ["docker", "podman"].includes(p.valkey))
		&& Array.isArray(p.oneShots) && p.oneShots.length <= HOST_LIMITS.jobsListed && p.oneShots.every((o) => keys(o, ["type", "number", "flow"]) && ["cron", "label", "comment", "pull_request", "issue", "watch", "after_merge", null].includes(o.type) && (o.number === null || count(o.number)) && (o.flow === null || canaryFlow(o.flow))) && count(p.oneShotsMore)
		// Issue #1359: the automations that stay switched off though the backup has them on, each by its row, its flow and its name;
		// absent where there is none.
		&& automationRowsOk(p.staysOff, p.staysOffMore)
		// And the ones that are off there and could not be told for certain in the backup, by their row on that machine, the same way.
		&& automationRowsOk(p.offUnmatched, p.offUnmatchedMore)
		// Issue #1606: how many logins' included credit closes until a person sets its count; absent where there is none.
		&& (p.planCredits === undefined || (count(p.planCredits) && p.planCredits > 0))
		// Issue #1309: the automations that start follow-ups again, each by its row, its flow and its forge; absent where there is none.
		&& (p.followUps === undefined ? p.followUpsMore === undefined : Array.isArray(p.followUps) && p.followUps.length > 0 && p.followUps.length <= HOST_LIMITS.jobsListed && p.followUps.every((f) => keys(f, ["row", "flow", "forge", "name"]) && (f.name === undefined || automationNameProblem(f.name) === null) && count(f.row) && f.row >= 1 && (f.flow === null || canaryFlow(f.flow)) && isForgeKind(f.forge)) && count(p.followUpsMore))
		&& Array.isArray(p.windows) && p.windows.length <= BACKUP_WINDOWS.length && new Set(p.windows.map((w) => w?.window)).size === p.windows.length && p.windows.every((w) => keys(w, ["window", "shortMicros"]) && BACKUP_WINDOWS.includes(w.window) && count(w.shortMicros))
		&& Array.isArray(p.held) && p.held.length <= HOST_LIMITS.jobsListed && p.held.every(jobIdText) && count(p.heldMore) && count(p.newer) && names(p.notes, (n) => BACKUP_NOTES.includes(n), BACKUP_NOTES.length);
}

/**
 * Issue #1416 (`INT-HOST-REQUESTS`): `egress-lists`, names added to or taken out of one of everyone's egress lists on this host,
 * `{ list, change, names }`, at most `EGRESS_NAMES_MAX` names a request so that one Confirm is one read of the proxy
 * (`egress-everyone.mjs`). Its plan answers the names that change something, the ones a wider entry `covered` with it, the entries
 * a wider name takes the place of (`folded`), the allowed names a block keeps `shut`, and the runtimes whose proxy reads again.
 * Reasons: `egress-lists-unheld` (a proxy that runs there is from before the blocklist), `egress-mount-stale` (it does not see the
 * file the host wrote), `egress-rules-refused` (squid does not take the rules with the change), each with the file as it was;
 * `egress-file-unwritable`, `partial` where the file may be left empty; and `egress-reload-failed`, written and not read yet.
 * Effects: `write-egress-list` and `reload-egress`. The name's own rule is `egressNameProblem`, judged on the host.
 */
export const EGRESS_LISTS = Object.freeze(["allow", "block"]);
export const EGRESS_NAMES_MAX = 32;
const egressName = (v) => typeof v === "string" && v.length <= 254 && /^\.?[a-z0-9_](?:[a-z0-9_-]{0,62})(?:\.[a-z0-9_][a-z0-9_-]{0,62})*$/.test(v);

/**
 * Issue #1359 (row 11, `INT-HOST-REQUESTS`): work on other machines. What a person asks from the console of a machine that
 * holds something another machine runs, asked of that machine's own worker, each a person's preview and Confirm on the
 * console (never an agent token's, a tool's, the fleet chat's or a kept page's):
 *
 *   cron-fire      Fire now on a schedule this host serves: `{ id, entry }`, the cron trigger's id and the sha256 of its
 *                  entry as the console's file holds it (`JSON.stringify` of the entry). The plan reads this host's own
 *                  triggers file through the worker's loader: the schedule must be this host's (`cron-elsewhere`), on
 *                  (`cron-off`), the same entry (`cron-entry-differs`), a flow on a local folder (`cron-kind`: a cron run on
 *                  a repository, a command, a portfolio or a roadmap is fired as Fire now refuses it); then every gate of a
 *                  Fire now on this host's own console: its folder under this host's `PI_DISPATCH_RUN_ROOTS` (`run-roots`),
 *                  a repository with a commit (`folder-not-repo`) and no uncommitted change (`folder-dirty`), its flow's
 *                  `ai-trigger: allow` at that commit (`flow-not-allowed`), and a start left in this hour's dispatch_run
 *                  allowance (`run-allowance`, read and never taken). Its digest binds the file, the entry and the commit.
 *                  The apply takes one of this hour's starts (an answer after it says `count-start`), then the minute's
 *                  latch every Fire now takes (`cron-fired-already`), and queues the schedule's own job on this host's queue
 *                  as `pi-dispatch run --trigger` does (`manual:<id>:<minute>`).
 *   triggers-copy  Copy a triggers file over this host's. The plan takes the copy's `{ digest, bytes, version }` and never its
 *                  text: it answers this host's own file as rows (each row's key, type, cron id and name, never a field's
 *                  value), the other blocks' keys, its cron fingerprint and its clock, so the console says the change, and
 *                  refuses a copy of a version this host does not read (`triggers-newer`). The apply carries the text: it
 *                  is written only while this host's file still has the digest the plan bound (`triggers-changed`), only
 *                  where this host's loader takes it (`triggers-invalid`), under the triggers file's lock
 *                  (`triggers-locked`), and never where this host schedules no cron (`triggers-unset`).
 *   triggers-restore  Put this host's own file back after a copy: `{ before, copy }`, the file's sha256 before the copy and
 *                  the copy's. Refused unless the file is still the copy (`triggers-changed`) and the kept file is there with
 *                  that digest (`kept-missing`); written as a copy is. Its plan answers the kept file as a copy's plan does.
 *   resident-log   An always-on automation's log on this host: `{ name, segment }` (`segment` null for its newest). The
 *                  plan lists its segment logs here, each with its size; the apply reads the end of one through the one
 *                  reader of a segment log's end (`readResidentLogTail`: a regular file alone, never a link or a FIFO, a
 *                  cut first line dropped and said), its last 100 lines kept to `logAnswerBytes`.
 *
 * A request that carries the copy's text, or an answer that carries a log's lines, is removed from Valkey when it is
 * answered, its answer kept apart for two minutes (`keptApart` in host-requests.mjs), as a sealed value's is. A worker of a
 * release before these answers each plan `unsupported`, which the console says in words; the apply follows a plan alone.
 */
export const ELSEWHERE_OPERATIONS = Object.freeze(["cron-fire", "triggers-copy", "resident-log", "triggers-restore"]);
/**
 * The bounds: a copy of at most 512 KiB, a file's rows listed up to 400 with their count past it, 16 other blocks, a
 * log's last 100 lines within 192 KiB of answer, 12 segment logs listed, and an answer kept apart read up to 512 KiB.
 */
export const ELSEWHERE_LIMITS = Object.freeze({ triggersBytes: 512 * 1024, rowsListed: 400, blocksListed: 16, logLines: 100, logSegmentsListed: 12, logAnswerBytes: 192 * 1024, answerKeptBytes: 512 * 1024 });
/** A cron trigger's id as the loader takes it (`[A-Za-z0-9._-]`, at most `CRON_ID_MAX`, 176; pinned by the contract test). */
const cronIdShape = (v) => typeof v === "string" && /^[A-Za-z0-9._-]{1,176}$/.test(v);
const hex64 = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const hex16 = (v) => typeof v === "string" && /^[a-f0-9]{16}$/.test(v);
/** A host queue's name, `pi-jobs` or `pi-jobs@<worker name>`. */
const jobQueueName = (v) => typeof v === "string" && /^pi-jobs(?:@[A-Za-z0-9][A-Za-z0-9._-]{0,63})?$/.test(v);
/** A job id as a hand fire makes it (`manual:<id>:<millis>`), or any id the published job ids take. */
const queuedJobId = (v) => typeof v === "string" && /^[A-Za-z0-9._:-]{1,220}$/.test(v);
/** A resident's name (`RESIDENT_NAME_RE`, pinned by the contract test against `residentNameProblem`). */
const residentName = (v) => typeof v === "string" && /^[a-z][a-z0-9-]{0,22}[a-z0-9]$/.test(v) && !v.includes("--") && !v.includes("pi-");
/** A time zone as a host publishes it: an IANA name, never a path. */
const zoneName = (v) => typeof v === "string" && /^[A-Za-z0-9_+-]{1,32}(?:\/[A-Za-z0-9_+-]{1,32}){0,2}$/.test(v);
const TRIGGER_TYPES = Object.freeze(["cron", "label", "comment", "pull_request", "issue", "watch", "after_merge"]);
/** One row of a triggers file as a copy's plan names it: its number, its key (16 hex of its text), its type, cron id and name. */
const fileRow = (r) => keys(r, ["row", "key", "type", "id", "name"]) && count(r.row) && r.row >= 1 && hex16(r.key) && (r.type === null || TRIGGER_TYPES.includes(r.type)) && (r.id === null || cronIdShape(r.id)) && (r.name === null || automationNameProblem(r.name) === null);
/** A top-level block of a triggers file other than `triggers`, by its key and the key of its text. */
const fileBlock = (b) => keys(b, ["name", "key"]) && typeof b.name === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(b.name) && hex16(b.key);
/** A triggers file as a copy's plan says it: none, or its digest, its version, its rows and blocks, and its cron fingerprint. */
const fileFacts = (f) => f === null || (keys(f, ["digest", "version", "rows", "rowsMore", "cron", "blocks", "blocksMore", "fp"]) && hex64(f.digest) && count(f.version, 1_000_000) && Array.isArray(f.rows) && f.rows.length <= ELSEWHERE_LIMITS.rowsListed && f.rows.every(fileRow) && new Set(f.rows.map((r) => r.row)).size === f.rows.length && count(f.rowsMore) && count(f.cron) && Array.isArray(f.blocks) && f.blocks.length <= ELSEWHERE_LIMITS.blocksListed && f.blocks.every(fileBlock) && new Set(f.blocks.map((b) => b.name)).size === f.blocks.length && count(f.blocksMore) && (f.fp === null || hex16(f.fp)));
/** A segment log's listing: its number and its size in bytes. */
const logRow = (l) => keys(l, ["segment", "size"]) && count(l.segment) && l.segment >= 1 && count(l.size);
/** The end of a log as its host read it: whole lines, at most `logLines`, within `logAnswerBytes`. */
const shownLog = (v) => v === null || (keys(v, ["segment", "lines", "size", "cut", "dropped", "long"]) && count(v.segment) && v.segment >= 1 && Array.isArray(v.lines) && v.lines.length <= ELSEWHERE_LIMITS.logLines && v.lines.every((l) => typeof l === "string" && !l.includes("\n")) && Buffer.byteLength(JSON.stringify(v.lines), "utf8") <= ELSEWHERE_LIMITS.logAnswerBytes && count(v.size) && bool(v.cut) && count(v.dropped, ELSEWHERE_LIMITS.logLines) && (v.long === undefined || count(v.long, ELSEWHERE_LIMITS.logLines)));

/** An operation of work on other machines' input, rebuilt from its closed fields, or null. */
function elsewhereInputOf(op, input) {
	if (op === "cron-fire") return keys(input, ["id", "entry"]) && cronIdShape(input.id) && hex64(input.entry) ? { id: input.id, entry: input.entry } : null;
	if (op === "triggers-copy") {
		// The plan takes the copy's facts; the apply its text too, which must be them.
		if (!keys(input, ["digest", "bytes", "version", "text"]) || !hex64(input.digest) || !count(input.bytes, ELSEWHERE_LIMITS.triggersBytes) || input.bytes < 2 || !count(input.version, 1_000_000)) return null;
		if (input.text === undefined) return { digest: input.digest, bytes: input.bytes, version: input.version };
		if (typeof input.text !== "string" || Buffer.byteLength(input.text, "utf8") !== input.bytes || createHash("sha256").update(input.text).digest("hex") !== input.digest) return null;
		return { digest: input.digest, bytes: input.bytes, version: input.version, text: input.text };
	}
	if (op === "triggers-restore") return keys(input, ["before", "copy"]) && hex64(input.before) && hex64(input.copy) && input.before !== input.copy ? { before: input.before, copy: input.copy } : null;
	if (op === "resident-log") return keys(input, ["name", "segment"]) && residentName(input.name) && (input.segment === undefined || input.segment === null || (count(input.segment) && input.segment >= 1)) ? { name: input.name, segment: Number.isSafeInteger(input.segment) ? input.segment : null } : null;
	return null;
}

/** What a plan of work on other machines says it saw. */
function elsewherePlanOk(op, plan) {
	if (op === "cron-fire") return keys(plan, ["id", "flow", "queue", "already", "jobId", "existing"]) && cronIdShape(plan.id) && (plan.flow === null || canaryFlow(plan.flow)) && jobQueueName(plan.queue) && bool(plan.already) && (plan.jobId === undefined || queuedJobId(plan.jobId)) && (plan.existing === undefined || bool(plan.existing));
	if (op === "triggers-copy" || op === "triggers-restore") return keys(plan, ["file", "tz", "written", "inLine"]) && fileFacts(plan.file) && (plan.tz === null || zoneName(plan.tz)) && (plan.written === undefined || hex64(plan.written)) && (plan.inLine === undefined || plan.inLine === null || count(plan.inLine));
	if (op === "resident-log") return keys(plan, ["name", "segments", "more", "current", "shown"]) && residentName(plan.name) && Array.isArray(plan.segments) && plan.segments.length <= ELSEWHERE_LIMITS.logSegmentsListed && plan.segments.every(logRow) && new Set(plan.segments.map((l) => l.segment)).size === plan.segments.length && count(plan.more) && (plan.current === null || (count(plan.current) && plan.current >= 1)) && shownLog(plan.shown);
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

/**
 * Issue #1265 (`INT-CONSOLE-SETUP-HOST`, "The GitHub App"; closes `OQ-054`): the GitHub App made from the console's
 * browser. The console starts `pi-dispatch setup github --frames` on its own host (the worker's checked entry, argv and
 * cwd fixed by the host wiring, as the subscription sign-in starts `auth login --frames`), and the child runs `setup
 * github`'s manifest flow with its loopback listener, bound to a fresh random `state` that never leaves the child but in
 * the form it posts to GitHub. One JSON line per command on stdin, each with its `ref`, answered by one `answer` frame
 * with that `ref` on stdout; `created` and `refused` frames say what GitHub's way back did, on their own:
 *
 *   in   {"ref":0,"start":{shape,webhookUrl?,org?,name,lan?}}   the first line, alone: answered with `open`
 *        {"ref":n,"callback":"<address>"}                         the address a person pasted (a console whose browser is
 *                                                                  not on this host); judged by `githubCallbackOf`
 *        {"ref":n,"plan":"write"|"installation"}                  what the write would do, bound by its digest
 *        {"ref":n,"write":{"expected"}}                           the App's id, key and webhook secret written here
 *        {"ref":n,"installation":{"id","expected"}}               the installation id written here
 *        {"ref":n,"seal":{"sealKey","sealKeyId","binding"}}       the App's key sealed to another host's key (`INT-HOST-SEAL-KEY`)
 *        {"ref":n,"end":true}                                     the setup ends: the listener closes, the key held is dropped
 *   out  {"t":"answer","ref":n,"state","reason",...}              `state` one of `SETUP_STATES`, `reason` one of `GITHUB_APP_REASONS`
 *        {"t":"created","app":{id,slug,owner,htmlUrl}}           GitHub converted the code: never the key, a secret or the code
 *        {"t":"refused","reason"}                                 a callback with this setup's state the listener refused,
 *                                                                  at most `refusalsKept` of them (never a stray state)
 *        {"t":"ended","reason"}                                   the child's last line
 *
 * The App's private key, its webhook and client secrets, GitHub's code and the `state` never reach a frame: only a sealed
 * copy of the key does, to the one host and request it was sealed for.
 */
export const GITHUB_APP_SHAPES = Object.freeze(["webhook", "no-webhook", "merge-identity"]);
export const GITHUB_APP_STEPS = Object.freeze(["waiting", "created", "written", "installed", "ended"]);
export const GITHUB_APP_REASONS = Object.freeze(["ready", "invalid-request", "state-missing", "state-mismatch", "code-missing", "code-used", "callback-not-listener", "session-ended", "conversion-failed", "conversion-unreachable", "not-created", "not-written", "key-file-exists", "env-unsafe", "unsafe-deployment", "plan-stale", "setup-busy", "installations-unreachable", "installations-none", "installation-unknown", "seal-refused", "listen-failed", "callback-timeout", "session-timeout", "cancelled", "process-failed"]);
/**
 * The bounds: GitHub's way back is waited for 10 minutes (`setup github`'s own), the whole setup lives 30, a command's
 * answer comes within 30 seconds (a read of GitHub within 10 of them), at most 8 refused callbacks are said, 20
 * installations listed, and the child's output is cut at 64 KiB.
 */
export const GITHUB_APP_LIMITS = Object.freeze({ callbackMs: 600_000, sessionMs: 1_800_000, answerMs: 30_000, githubMs: 10_000, refusalsKept: 8, installationsListed: 20, outputBytes: 64 * 1024, nameMax: 34 });
/** The `.env` keys each shape writes: the jobs' App's, or the merge identity's (issue #834). */
export const GITHUB_APP_KEYS = Object.freeze({
	app: Object.freeze({ id: "GITHUB_APP_ID", path: "GITHUB_APP_PRIVATE_KEY_PATH", inline: "GITHUB_APP_PRIVATE_KEY", inst: "GITHUB_APP_INSTALLATION_ID" }),
	merge: Object.freeze({ id: "MERGE_APP_ID", path: "MERGE_APP_PRIVATE_KEY_PATH", inline: "MERGE_APP_PRIVATE_KEY", inst: "MERGE_APP_INSTALLATION_ID" }),
});
export const githubAppKeysOf = (shape) => (shape === "merge-identity" ? GITHUB_APP_KEYS.merge : GITHUB_APP_KEYS.app);

/**
 * An App's name as GitHub will take it: at most 34 characters of lowercase letters, digits and hyphens, so the slug GitHub
 * makes of it (the install address, the key file's name) is predictable. Anything else collapses to a hyphen.
 */
export function githubAppName(raw) {
	const cleaned = String(raw ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "")
		.slice(0, GITHUB_APP_LIMITS.nameMax)
		.replace(/-$/, "");
	return cleaned || "pi-dispatch";
}

const GITHUB_ORG_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const IPV4_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
/** A receiver's public address for GitHub's deliveries: http or https, a host, one line, at most 512 characters. */
export function githubWebhookUrlOf(v) {
	if (typeof v !== "string" || v.length === 0 || v.length > 512 || /[\s\u0000-\u001f\u007f]/.test(v) || !URL.canParse(v)) return null;
	const url = new URL(v);
	return (url.protocol === "https:" || url.protocol === "http:") && url.hostname !== "" && url.username === "" && url.password === "" ? v : null;
}

/**
 * The start's input rebuilt from a closed set, or null: a shape; a webhook address with `webhook` alone; an
 * organization's login; the App's name as `githubAppName` leaves it; and `lan`, the console's own address on its local
 * network where the person's browser reached it there, on which the child serves GitHub's form too (never its way back).
 */
export function githubAppStartOf(v) {
	if (!keys(v, ["shape", "webhookUrl", "org", "name", "lan"]) || !GITHUB_APP_SHAPES.includes(v.shape)) return null;
	if ((v.shape === "webhook") !== (v.webhookUrl !== undefined)) return null;
	if (v.webhookUrl !== undefined && githubWebhookUrlOf(v.webhookUrl) === null) return null;
	if (v.org !== undefined && (typeof v.org !== "string" || !GITHUB_ORG_RE.test(v.org))) return null;
	if (typeof v.name !== "string" || githubAppName(v.name) !== v.name) return null;
	if (v.lan !== undefined && (typeof v.lan !== "string" || !IPV4_RE.test(v.lan) || v.lan.startsWith("127."))) return null;
	return { shape: v.shape, ...(v.webhookUrl !== undefined ? { webhookUrl: v.webhookUrl } : {}), ...(v.org !== undefined ? { org: v.org } : {}), name: v.name, ...(v.lan !== undefined ? { lan: v.lan } : {}) };
}

/**
 * GitHub's one-time code and the `state` as a callback carries them: a short token of letters, digits, `_` and `-`
 * (GitHub's codes are hex, the state base64url). No dot: a code of `..` would turn the conversion's path into another
 * endpoint (security review of #1265), so a dot is no part of a token here.
 */
const CALLBACK_TOKEN_RE = /^[A-Za-z0-9_-]{1,256}$/;

/**
 * A callback's query judged (issue #1265): `{ code, state }`, or `{ refusal }`, `code-missing` for a code that is absent,
 * given twice or not a token, `state-missing` the same for the state. One rule for the pasted address and for the
 * browser's own way back to the listener, so neither hands GitHub a code the other would refuse.
 */
export function githubCallbackQueryOf(searchParams) {
	const code = searchParams.getAll("code");
	const state = searchParams.getAll("state");
	if (code.length !== 1 || !CALLBACK_TOKEN_RE.test(code[0])) return { refusal: "code-missing" };
	if (state.length !== 1 || !CALLBACK_TOKEN_RE.test(state[0])) return { refusal: "state-missing" };
	return { code: code[0], state: state[0] };
}
/**
 * A pasted address judged against the listener's port (issue #1265, `REQ-CONSOLE-SECURITY`): `{ code, state }`, or
 * `{ refusal }`: `callback-not-listener` for anything but `http://127.0.0.1:<port>/callback` with no user, password or
 * fragment (another host, port, path or scheme, `localhost` included: GitHub sends the browser to exactly the address the
 * manifest named), `code-missing` and `state-missing` for a code or a state that is absent or not a token. The console
 * judges the shape before it holds the address; only the child, which holds the `state`, judges the state.
 */
export function githubCallbackOf(address, port) {
	if (typeof address !== "string" || address.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(address) || !URL.canParse(address)) return { refusal: "callback-not-listener" };
	const url = new URL(address);
	if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username !== "" || url.password !== "" || url.hash !== "" || !Number.isSafeInteger(port) || url.port !== String(port) || url.pathname !== "/callback") return { refusal: "callback-not-listener" };
	return githubCallbackQueryOf(url.searchParams);
}

const appFacts = (a) => keys(a, ["id", "slug", "owner", "htmlUrl"]) && Number.isSafeInteger(a.id) && a.id > 0 && typeof a.slug === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(a.slug) && (a.owner === null || (typeof a.owner === "string" && GITHUB_ORG_RE.test(a.owner))) && typeof a.htmlUrl === "string" && a.htmlUrl.length <= 256 && a.htmlUrl.startsWith("https://github.com/") && URL.canParse(a.htmlUrl);
const envSideOrNull = (v) => keys(v, ["set", "value"]) && bool(v.set) && (v.set ? typeof v.value === "string" && v.value.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(v.value) : v.value === null);
const installationOk = (i) => keys(i, ["id", "account"]) && Number.isSafeInteger(i.id) && i.id > 0 && (i.account === null || (typeof i.account === "string" && GITHUB_ORG_RE.test(i.account)));
const writePlanOk = (p) => keys(p, ["pemFile", "lines", "ingest", "webhookSecret"]) && typeof p.pemFile === "string" && /^(?:github|merge)-app-[a-z0-9][a-z0-9-]{0,63}\.pem$/.test(p.pemFile)
	&& Array.isArray(p.lines) && p.lines.length <= 8 && p.lines.every((l) => keys(l, ["key", "before", "after"]) && envKeyName(l.key) && envSideOrNull(l.before) && envSideOrNull(l.after))
	&& (p.ingest === null || ["poll", "both"].includes(p.ingest)) && ["write", "kept", "none"].includes(p.webhookSecret);
const installationPlanOk = (p) => keys(p, ["installations", "more", "current"]) && Array.isArray(p.installations) && p.installations.length >= 1 && p.installations.length <= GITHUB_APP_LIMITS.installationsListed && p.installations.every(installationOk) && count(p.more) && envSideOrNull(p.current);

/**
 * A frame the child wrote, held to its shape again (the console reads every one through this), or null. An answer names
 * only what its command asked for: an `open` (the start), an `app` (a callback), a plan and its digest, or a sealed value.
 */
export function githubAppFrameOf(f) {
	if (!object(f)) return null;
	if (f.t === "created") return keys(f, ["t", "app"]) && appFacts(f.app) ? { t: "created", app: { ...f.app } } : null;
	if (f.t === "refused" || f.t === "ended") return keys(f, ["t", "reason"]) && GITHUB_APP_REASONS.includes(f.reason) ? { t: f.t, reason: f.reason } : null;
	if (f.t !== "answer" || !keys(f, ["t", "ref", "state", "reason", "open", "app", "digest", "plan", "sealed", "written"]) || !count(f.ref, 1_000_000) || !SETUP_STATES.includes(f.state) || !GITHUB_APP_REASONS.includes(f.reason)) return null;
	const out = { t: "answer", ref: f.ref, state: f.state, reason: f.reason };
	if (f.open !== undefined) {
		const o = f.open;
		if (!keys(o, ["url", "port", "expiresAt"]) || !count(o.port, 65_535) || o.port === 0 || !count(o.expiresAt) || typeof o.url !== "string" || !/^http:\/\/(?:127\.0\.0\.1|(?:\d{1,3}\.){3}\d{1,3}):\d{1,5}\/start\/[A-Za-z0-9_-]{43}$/.test(o.url)) return null;
		out.open = { url: o.url, port: o.port, expiresAt: o.expiresAt };
	}
	if (f.app !== undefined) {
		if (!appFacts(f.app)) return null;
		out.app = { ...f.app };
	}
	if (f.digest !== undefined) {
		if (typeof f.digest !== "string" || !/^[a-f0-9]{64}$/.test(f.digest)) return null;
		out.digest = f.digest;
	}
	if (f.plan !== undefined) {
		if (!(writePlanOk(f.plan) || installationPlanOk(f.plan))) return null;
		out.plan = JSON.parse(JSON.stringify(f.plan));
	}
	if (f.sealed !== undefined) {
		if (!sealedShape(f.sealed)) return null;
		out.sealed = { v: f.sealed.v, keyId: f.sealed.keyId, epk: f.sealed.epk, nonce: f.sealed.nonce, ct: f.sealed.ct };
	}
	// A write's answer names the `.env` lines it wrote, by name alone, where it wrote some and not all (`partial`).
	if (f.written !== undefined) {
		if (!Array.isArray(f.written) || f.written.length > 8 || new Set(f.written).size !== f.written.length || !f.written.every(envKeyName)) return null;
		out.written = [...f.written];
	}
	if (f.state === "planned" && (out.digest === undefined || out.plan === undefined)) return null;
	return out;
}
