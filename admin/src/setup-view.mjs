import { providerInventoryView } from "./provider-inventory.mjs";
/** #774: safe setup facts and evidence-derived progress. No host execution belongs in this reader. */
import { firstRunState, FIRST_RUN_STATES, doctorHostsOf, doctorStale } from "./doctor-view.mjs";
import { GITHUB_APP_REASONS, GITHUB_APP_SHAPES, GITHUB_APP_STEPS, SETUP_OPERATIONS, SETUP_REASONS, githubAppName } from "@edgehero/pi-dispatch/setup-contract";
import { looseSetupAdvice } from "@edgehero/pi-dispatch/setup-host-entry";

export const SETUP_ACTIONS = Object.freeze([...SETUP_OPERATIONS, "setup-viewer-add", "setup-viewer-withdraw", "setup-viewer-revoke"]);
export const SETUP_PROGRESS_STATES = Object.freeze({
  starting: ["running", "Starting"], applied: ["ok", "Applied"], failed: ["failed", "Failed"],
  partial: ["attention", "Partly applied"], unknown: ["attention", "Outcome unknown"], timeout: ["attention", "Timed out"], refused: ["attention", "Refused"],
});
export const SETUP_PROGRESS_STAGES = Object.freeze({
  planned: "The operation was planned.", dispatched: "The host accepted the operation.",
  "unit-written": "Wrote the service unit.", "start-accepted": "The service manager accepted the start.",
  "waiting-heartbeat": "Waiting for a fresh heartbeat.", complete: "The host operation finished. Published evidence decides readiness.",
});
export const SETUP_UNAVAILABLE = "Host setup is not granted to this console. Run pi-dispatch service install --console --host-setup on the deployment host, or use the terminal commands below.";
export const SETUP_REASON_TEXT = Object.freeze(Object.fromEntries(SETUP_REASONS.map(reason => [reason, ({
  unsupported: "This platform or service manager does not support browser setup. Use the host terminal.",
  "manager-unavailable": "The local user service manager is unavailable. Check the host user session, then use the terminal command.",
  "unsafe-entry": "The worker entry is not a verified durable installation. Install the exact packages in the deployment first.",
  "remote-runtime": "The runtime is not proven local. Use the worker host's terminal.",
  "foreign-service": "This service belongs to another deployment. Inspect its owner in the host terminal.",
  "process-timeout": "The host operation timed out. Inspect its effects before retrying.",
  "readback-unavailable": "The host outcome could not be confirmed. Inspect the host before retrying.",
  "provider-managed": "This provider has a managed subscription binding. Review Connections; an API key must not replace it.",
  "missing-receiver": "Install the receiver package on the host before starting its service.",
})[reason] ?? `Host setup reports ${reason}. Inspect the host with pi-dispatch doctor before retrying.`])));

/**
 * Issue #1371: `unsafe-entry` with what the check found loose, in #1354's words (`looseSetupAdvice`): the path, its mode,
 * why npm leaves it so and what to run on the host, then a console restart, since the console checks the entry when it
 * starts. Only an operator's, from an absolute path and a mode this console read itself; anything else keeps the
 * general sentence.
 */
const absolute = (value) => typeof value === "string" && value.length > 0 && value.length <= 4096 && /^(?:\/|[A-Za-z]:\\)/.test(value) && !/[\u0000-\u001f\u007f]/.test(value);
export function unsafeEntryText(loose, deployment) {
  if (!loose || !absolute(loose.path) || !Number.isSafeInteger(loose.mode) || loose.mode < 0 || loose.mode > 0o7777 || !absolute(deployment)) return SETUP_REASON_TEXT["unsafe-entry"];
  return `The worker entry is not one only this account can change: ${looseSetupAdvice({ path: loose.path, mode: loose.mode }, deployment, { then: "restart the console, which checks the entry when it starts" })}`;
}

/** Issue #1365: how a service this deployment can install stands, in Setup's table. */
export const SETUP_SERVICE_STATES = Object.freeze({ running: "running", stopped: "installed, not running", "not-installed": "not installed", refused: "cannot be changed from here" });
function servicesOf(raw, role) {
  if (raw === null || typeof raw !== "object") return null;
  const one = (v) => {
    if (!Object.hasOwn(SETUP_SERVICE_STATES, v?.state ?? "")) return null;
    return { state: v.state, reason: v.state === "refused" && role === "operator" && Object.hasOwn(SETUP_REASON_TEXT, v.reason ?? "") ? v.reason : null };
  };
  return { worker: one(raw.worker), receiver: one(raw.receiver) };
}
/** What Setup says of this console itself: its version, whether a service manager runs it, and whether it may set its machine up. */
function consoleOf(raw) {
  if (raw === null || typeof raw !== "object" || typeof raw.managed !== "boolean") return null;
  return { version: typeof raw.version === "string" && /^[0-9A-Za-z.+-]{1,64}$/.test(raw.version) ? raw.version : null, managed: raw.managed };
}

/** Rebuild known fields, rather than trusting an executor result or copying its diagnostics into a page. */
export function setupFacts(raw, { role = "viewer" } = {}) {
  const enabled = raw?.enabled === true;
  const suppliedReason = raw?.reasonCode ?? raw?.reason;
  const reasonCode = SETUP_REASONS.includes(suppliedReason) ? suppliedReason : null;
  const actions = role === "operator" && enabled && Array.isArray(raw?.actions) ? raw.actions.filter(action => SETUP_ACTIONS.includes(action)) : [];
  const progress = (Array.isArray(raw?.progress) ? raw.progress : []).slice(-16).flatMap(item => {
    if (!Object.hasOwn(SETUP_PROGRESS_STATES, item?.state) || !["worker", "receiver", "egress", "provider", "token", "forge", "doctor"].includes(item?.step)) return [];
    return [{ step: item.step, state: item.state, stage: Object.hasOwn(SETUP_PROGRESS_STAGES, item.stage) ? item.stage : null,
      atMs: Number.isSafeInteger(item.atMs) && item.atMs >= 0 ? item.atMs : null,
      reason: Object.hasOwn(SETUP_REASON_TEXT, item.reason) ? item.reason : null }];
  });
  return {
    enabled, reasonCode, reason: enabled ? null : reasonCode === null ? SETUP_UNAVAILABLE : reasonCode === "unsafe-entry" && role === "operator" && raw?.entryLoose ? unsafeEntryText(raw.entryLoose, raw.deployment) : SETUP_REASON_TEXT[reasonCode], actions,
    providerKey: role === "operator" && /^[A-Z][A-Z0-9_]{0,79}$/.test(raw?.providerKey ?? "") ? raw.providerKey : null,
    allowlistCount: Number.isSafeInteger(raw?.allowlistCount) && raw.allowlistCount >= 0 ? raw.allowlistCount : null,
    progress, providerKeys: providerInventoryView(raw?.providerKeys),
    githubApp: githubAppFacts(raw?.githubApp, { role }),
    services: role === "agent" ? null : servicesOf(raw?.services, role), console: role === "agent" ? null : consoleOf(raw?.console),
  };
}

/**
 * Issue #1265: the GitHub App's setup as a page may show it, rebuilt field by field: whether this console can run one
 * (`available`), and the one running or ended in the last ten minutes (`flow`): its step, shape, name, who started it,
 * the App's id, slug and owner once GitHub created it, the listener's port (a paste is judged against it), the refusals
 * its listener said, and how it ended. Never its form's address, which only the confirm's own answer carries. A viewer
 * reads the step and the App alone; an agent nothing.
 */
export function githubAppFacts(raw, { role = "viewer" } = {}) {
  if (role !== "operator" && role !== "viewer") return { available: false, flow: null };
  const available = role === "operator" && raw?.available === true;
  const f = raw?.flow;
  const login = (v) => v === null || (typeof v === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(v));
  const time = (v) => v === null || (Number.isSafeInteger(v) && v >= 0);
  const app = f?.app === null || f?.app === undefined ? null : Number.isSafeInteger(f.app.id) && f.app.id > 0 && typeof f.app.slug === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(f.app.slug) && login(f.app.owner ?? null) ? { id: f.app.id, slug: f.app.slug, owner: f.app.owner ?? null } : undefined;
  const ok = f && typeof f.id === "string" && /^[a-f0-9]{32}$/.test(f.id) && typeof f.running === "boolean" && GITHUB_APP_STEPS.includes(f.step) && GITHUB_APP_SHAPES.includes(f.shape)
    && typeof f.name === "string" && githubAppName(f.name) === f.name && login(f.org ?? null) && typeof f.person === "string" && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(f.person)
    && app !== undefined && (f.port === null || (Number.isSafeInteger(f.port) && f.port > 0 && f.port <= 65_535)) && Array.isArray(f.refusals) && f.refusals.every((r) => GITHUB_APP_REASONS.includes(r))
    && (f.ended === null || GITHUB_APP_REASONS.includes(f.ended)) && time(f.startedAt) && time(f.endedAt ?? null);
  if (!ok) return { available, flow: null };
  const shared = { running: f.running, step: f.step, shape: f.shape, name: f.name, app };
  return { available, flow: role === "operator" ? { ...shared, id: f.id, org: f.org ?? null, person: f.person, port: f.port, refusals: f.refusals.slice(-8), ended: f.ended, startedAt: f.startedAt, endedAt: f.endedAt ?? null } : shared };
}

/** A direct setup page survives the overview's first-run predicate and refuses to promote uncertain observations. */
export function setupState(snapshot, { role = "viewer", deployment = null, facts = null, now = 0, files = null } = {}) {
  const safe = setupFacts(facts, { role });
  const state = firstRunState(snapshot, { session: { role }, deployment, files });
  const doctorRows = doctorHostsOf(snapshot);
  const incomplete = snapshot?.doctor?.unreachable || snapshot?.doctor?.partial || (snapshot?.doctor?.more ?? 0) > 0 || doctorRows.some(row => row.unreadable || doctorStale(row) || !Number.isSafeInteger(row.ageMs));
  const steps = state.steps.map(step => {
    let next = { ...step };
    if (incomplete && ["egress", "provider", "forge"].includes(step.id) && step.state === "ready") next = { ...step, state: "check", sentence: ["Published doctor observations are incomplete or stale. Run doctor on the host before treating this step as ready."] };
    const progress = safe.progress.filter(item => item.step === step.id).at(-1);
    if (progress && progress.state === "starting") {
      const timedOut = progress.atMs !== null && now - progress.atMs > 90_000;
      next = { ...next, unread: false, state: timedOut ? "check" : "starting", sentence: [timedOut ? "The readiness wait timed out. Inspect the service and run doctor; a successful start alone does not prove readiness." : SETUP_PROGRESS_STAGES[progress.stage] ?? "The host operation is starting. Waiting for published readiness evidence."] };
    }
    if (progress?.state === "timeout") next = { ...next, unread: false, state: "check", sentence: ["The readiness wait timed out. Inspect the host and run doctor before treating this step as ready."] };
    return { ...next, progress };
  });
  // `unknown` (issue #844): the steps that could not be read, which a host operation's own words no longer are.
  return { ...state, ready: steps.filter(step => step.state === "ready").length, unknown: steps.filter(step => step.unread === true).length, steps, facts: safe };
}

export const SETUP_STATES = Object.freeze({ ...FIRST_RUN_STATES, starting: Object.freeze({ word: "Starting", status: "running" }) });
