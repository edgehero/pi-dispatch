/** #774 exceptional setup states, rendered through the production route and role projection. */
import { loadPageData, renderPage } from "../../src/console/pages.mjs";
import { SETUP_ACTIONS } from "../../src/setup-view.mjs";
import { noSnapshotFleet } from "./no-snapshot.mjs";
import { relayRow } from "./relay-row.mjs";
export const SETUP_AT = Date.UTC(2026, 10, 1, 12);
export function setupFixture() {
  return { readAt: SETUP_AT, runs: [], runsDay: { runs: [], partial: false }, hostBudgets: [], queue: { workers: 0 }, doctorSelf: "build3", triggers: { triggers: [] }, doctor: { hosts: [{ name: "build3", at: SETUP_AT - 60_000, ageMs: 60_000, every: 24, checks: [{ id: "egress.proxy", level: "fail" }, { id: "provider.key", level: "fail" }] }] } };
}
export function setupAvailable() {
  return { enabled: true, actions: [...SETUP_ACTIONS], providerKey: "ANTHROPIC_API_KEY", allowlistCount: 12, progress: [], services: { worker: { state: "not-installed" }, receiver: { state: "not-installed" } }, console: { version: "5.9.0", managed: true } };
}
/**
 * Issue #1265: the GitHub App's setup as the console reads it (`setup-github-app.mjs` `view`), by its step: the page draws
 * the step and its next button, and the share list over the snapshot's host rows (one with a seal key, one without).
 */
const GITHUB_APP = Object.freeze({ id: "c".repeat(32), running: true, step: "waiting", shape: "webhook", name: "pi-dispatch-build3", org: null, person: "ops", app: null, port: 41234, refusals: [], ended: null, startedAt: SETUP_AT - 90_000, endedAt: null });
const GITHUB_CREATED = Object.freeze({ id: 4242, slug: "pi-dispatch-build3", owner: "edgehero" });
export function githubAppFlow(step) {
  if (step === "waiting") return { ...GITHUB_APP, refusals: ["code-missing"] };
  if (step === "ended") return { ...GITHUB_APP, running: false, step: "ended", app: GITHUB_CREATED, ended: "callback-timeout", endedAt: SETUP_AT - 30_000 };
  if (step === "installed") return { ...GITHUB_APP, step, app: GITHUB_CREATED, refusals: ["code-missing", "code-missing"] };
  return { ...GITHUB_APP, step, app: GITHUB_CREATED };
}

export async function setupGolden({ role = "operator", readOnly = false, state = "starting", talk = false } = {}) {
  // `unreadable`: a snapshot that is null and no file views; `no-snapshot`: one that rejects, over a reader that still has the files.
  const snapshot = ["unreadable", "no-snapshot"].includes(state) ? null : setupFixture();
  const facts = setupAvailable();
  if (["starting", "timeout", "unknown"].includes(state)) facts.progress = [{ step: "worker", state: state === "timeout" ? "timeout" : state, stage: state === "starting" ? "waiting-heartbeat" : "complete", atMs: SETUP_AT - 8000, ...(state === "unknown" ? { reason: "readback-unavailable" } : {}) }];
  if (state === "no-grant") { facts.enabled = false; facts.reason = "unsafe-entry"; facts.services = null; }
  // Issue #1365: a console started without --host-setup, whose services nobody read.
  if (state === "not-granted") { facts.enabled = false; facts.reason = "Host setup is not enabled on this console; use the terminal commands."; facts.actions = []; facts.services = null; facts.console = { version: "5.9.0", managed: false }; }
  // Issue #1365: a service of another deployment, which nothing here may change, beside one that runs.
  if (state === "foreign") facts.services = { worker: { state: "refused", reason: "foreign-service" }, receiver: { state: "running" } };
  if (state === "partial-doctor") { snapshot.doctor.partial = true; snapshot.doctor.hosts[0].checks.forEach(check => { check.level = "ok"; }); }
  if (state.startsWith("github-")) {
    facts.githubApp = { available: true, flow: state === "github-none" ? null : githubAppFlow(state.slice("github-".length)) };
    snapshot.doctorSelf = "build3";
    snapshot.hostBudgets = [{ name: "build3", ttlAgeMs: 1000, hostRequests: 1, sealKeyId: "0123456789abcdef" }, { name: "mini2", ttlAgeMs: 1000, hostRequests: 1, sealKeyId: "fedcba9876543210" }, { name: "old1", ttlAgeMs: 1000, hostRequests: 1, sealKeyId: null }];
  }
  if (state === "ready") {
    snapshot.doctorSelf = "build3";
    facts.services = { worker: { state: "running" }, receiver: { state: "stopped" } };
    snapshot.hostBudgets = [{ name: "build3", ttlAgeMs: 1000, modelRelay: relayRow({ state: "not-set-up", due: false, release: null }) }];
    snapshot.triggers.triggers = [{ type: "cron", id: "nightly-tidy", index: 0 }, { type: "label", name: "Fix what is labelled", index: 1 }];
    snapshot.schedulers = [{ key: "nightly-tidy", next: SETUP_AT + 14 * 3_600_000 }];
    snapshot.doctor.hosts[0].checks.forEach(check => { check.level = "ok"; });
  }
  const data = await loadPageData("setup", {}, { now: () => SETUP_AT, deployment: { folder: "pi-dispatch" }, ...(talk ? { fleetChat: { state: async () => ({ state: "running" }) } } : {}), fleet: state === "no-snapshot" ? noSnapshotFleet() : { snapshot: async () => snapshot }, setup: () => (state === "no-snapshot" ? { ...facts, allowlistCount: null } : facts), intake: async () => (state === "ready" ? { receivers: { hosts: [], complete: true }, pollers: { hosts: [{ name: "build3", ageMs: 4000 }], complete: true } } : state === "unreadable" ? null : { receivers: { hosts: [], complete: true }, pollers: { hosts: [], complete: true } }) }, { role });
  return (await renderPage("setup", { data, query: {}, session: { name: role === "operator" ? "ops" : "watcher", role }, readOnly })).html;
}
export const SETUP_DRAW = Object.freeze({
  "setup-starting.operator": () => setupGolden(),
  "setup-starting.viewer": () => setupGolden({ role: "viewer" }),
  "setup-no-grant.operator": () => setupGolden({ state: "no-grant" }),
  "setup-timeout.operator": () => setupGolden({ state: "timeout" }),
  "setup-unknown.operator": () => setupGolden({ state: "unknown" }),
  "setup-partial-doctor.viewer": () => setupGolden({ role: "viewer", state: "partial-doctor" }),
  "setup-unreadable.viewer": () => setupGolden({ role: "viewer", state: "unreadable" }),
  "setup-no-snapshot.operator": () => setupGolden({ state: "no-snapshot" }),
  "setup-readonly.operator": () => setupGolden({ readOnly: true }),
  "setup-ready.operator": () => setupGolden({ state: "ready" }),
  "setup-ready.viewer": () => setupGolden({ role: "viewer", state: "ready" }),
  "setup-not-granted.operator": () => setupGolden({ state: "not-granted" }),
  "setup-foreign.operator": () => setupGolden({ state: "foreign" }),
  // Issue #1265: the GitHub App made on this page, by its step.
  "setup-github.operator": () => setupGolden({ state: "github-none" }),
  "setup-github-waiting.operator": () => setupGolden({ state: "github-waiting" }),
  "setup-github-waiting.viewer": () => setupGolden({ role: "viewer", state: "github-waiting" }),
  "setup-github-created.operator": () => setupGolden({ state: "github-created" }),
  "setup-github-written.operator": () => setupGolden({ state: "github-written" }),
  // Issue #1721: with an Assistant that runs, the page also offers to talk it through.
  "setup-talk.operator": () => setupGolden({ talk: true }),
  "setup-github-installed.operator": () => setupGolden({ state: "github-installed" }),
  "setup-github-ended.operator": () => setupGolden({ state: "github-ended" }),
});
export const SETUP_PANEL_STATES = Object.freeze(Object.keys(SETUP_DRAW));
