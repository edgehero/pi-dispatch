import { readerOf } from "./draw-as.mjs";
import nodeFs from "node:fs";
import { readSandboxGateways } from "../../src/sandbox-gateways.mjs";
import { makeGatewayBroker } from "../../src/console/gateway-broker.mjs";
import { readSandboxHosts } from "@edgehero/pi-dispatch/sandbox-hosts";
import { flowBasisOf } from "@edgehero/pi-dispatch/host-loads";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
const HOUR = 3600000;
/** A disk on which no file may be opened, under the real readers: what they answer, never a fake that throws (issue #1360). */
const eacces = (code) => Object.assign(new Error(`${code}: permission denied`), { code });
const LOCKED = { ...nodeFs, lstatSync: () => ({ isSymbolicLink: () => false }), openSync: () => { throw eacces("EACCES"); } };
export const HOSTS_UNREAD = () => readSandboxHosts("/deployment/sandbox-hosts.json", { fs: LOCKED });
/** The console's own view of the browser terminals over an enrollment nobody can open. */
const gatewayUnread = () => makeGatewayBroker({ redis: {}, readRegistry: () => readSandboxGateways("/deployment/sandbox-gateways.json", { fs: LOCKED }), schedule: false }).view();
export const SANDBOX_HOSTS_FIXTURE = { version: 1, hosts: {
  mini1: { target: "ops@mini1", deployment: "/srv/pi", nodePath: "/usr/bin/node", cliPath: "/srv/pi/node_modules/@edgehero/pi-dispatch/src/cli.mjs" },
  build3: { target: "pdjob@build3", deployment: "/home/pdjob/pi", nodePath: "/usr/bin/node", cliPath: "/home/pdjob/pi/node_modules/@edgehero/pi-dispatch/src/cli.mjs" },
} };
export function sandboxFixture(now = NOW) {
  const settings = { image: "pi-job:4.3.1", defaultBackend: "local", backends: ["local"], egress: true, egressProxy: "pi-dispatch-egress-proxy", sandboxRetentionHours: 24, sandboxPinDays: 7 };
  return { hosts: [
    { name: "mini1", at: now, ageMs: 0, stale: false, unreadable: false, more: 0, retentionHours: 24, settings, rows: [
      { id: "gh-9575", v: "local", until: now + 23 * HOUR, pin: false, generation: "a".repeat(64), kind: "github", image: "pi-job:4.3.1", canOpen: true },
      { id: "sb-" + "c".repeat(32), v: "local", until: now + 24 * HOUR, pin: false, generation: "b".repeat(64), prepared: true, kind: "github", canOpen: true },
    ] },
    { name: "build3", at: now, ageMs: 0, stale: false, unreadable: false, more: 0, retentionHours: 72, settings: { ...settings, defaultBackend: "podman", backends: ["podman"], sandboxRetentionHours: 72, sandboxPinDays: 14 }, rows: [{ id: "gh-ebd7", v: "podman", until: now + 13 * 24 * HOUR, pin: true, generation: "d".repeat(64), kind: "github", canOpen: true }] },
  ], sessions: [{ host: "mini1", id: "gh-9575", nonce: "1".repeat(32), containerId: "2".repeat(64), venue: "local", by: "ops", since: now - 19 * 60000, at: now }], sessionsUnavailable: false,
    options: [{ index: 2, repository: null, label: "trigger 3, comment, github, flow fix" }, { index: 1, repository: null, label: "trigger 2, label, github, flow triage" }],
    selected: { repo: "acme/web", index: 2, ref: "HEAD", host: "mini1", pin: false },
    // Issue #847: the selected trigger's flow and the MCP servers it names, as `sandbox-data.mjs` hands them on, and (issue #869) the basis
    // of its entry as the loader parses it, which a doctor's flow row must carry to answer for it.
    flow: "fix",
    flowBasis: flowBasisOf({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } }),
    mcp: [],
    plan: { host: "mini1", repo: "acme/web", ref: "HEAD", triggerIndex: 2, image: "pi-job:4.3.1", backend: "local", size: { memMiB: 2048, cpuCenti: 100, source: "default" }, egress: { armed: true, proxy: "pi-dispatch-egress-proxy" }, retentionHours: 24, pin: false, pinDays: 7, project: "web" },
  };
}
async function draw({ role = "operator", readOnly = false, change = () => {}, unavailable = false, down = false, browser = false, query = "id=gh-9575&host=mini1", waits = null, hosts = { config: SANDBOX_HOSTS_FIXTURE }, record = null } = {}) {
  role = readerOf("sandboxes", role);
  const parsed = parsePageQuery("sandboxes", query);
  if (parsed.refusal) throw new Error(parsed.refusal);
  const report = sandboxFixture(); change(report);
  const deps = { now: () => NOW, fleet: { parkedCount: async () => 1, ...(record === null ? {} : { runById: async () => record }), ...(waits === null ? {} : waits) }, sandboxes: { hosts: () => hosts, read: async () => { if (down) throw new Error("Valkey does not answer"); if (unavailable) throw new Error("sandbox inventory unreadable"); return report; } } };
  // A Valkey that does not answer: the inventory read rejects, and so does the gateway's.
  if (down) deps.gatewayView = async () => { throw new Error("Valkey does not answer"); };
  if (browser) deps.gatewayView = async () => browser === "unavailable" ? gatewayUnread() : { enabledHosts: ["mini1"], sessions: report.sessions };
  if (typeof browser === "function") deps.gatewayView = async () => browser(report);
  const data = await loadPageData("sandboxes", parsed.query, deps, { role, readOnly });
  return String((await renderPage("sandboxes", { data, query: parsed.query, session: { role, name: role === "operator" ? "ops" : "watcher" }, readOnly })).html);
}
// ---- the sandboxes that wait for an answer (issue #1567) -------------------------------------------------------------------
const MIN = 60_000;

const qid = (n) => String(n).repeat(64);
/** One of the open questions, as the snapshot lists what waits for a person (`readParkedRuns`). */
export const waitingRow = (n, over = {}) => ({ target: `acme/web#${500 + n}`, kind: "github", jobId: `gh-wait${n}`, project: "web", parkedAt: NOW - 26 * MIN, waitingSince: NOW - 26 * MIN, answered: false, chainCount: null, question: { id: qid(n), state: "open", mode: "fresh", cue: "decision", options: "choice", generation: 1, askedRunId: `gh-wait${n}` }, ...over });
const wait = (n, over = {}) => ({ id: qid(n), generation: 1, state: "paused", live: true, runId: `gh-wait${n}`, host: "mini1", since: NOW - 26 * MIN, until: NOW + 23 * HOUR + 34 * MIN, most: NOW + 47 * HOUR, keep: true, lock: null, hold: null, why: null, moved: null, at: NOW, ...over });
export const hostRow = (name, jobs, over = {}) => ({ name, ttlAgeMs: 5_000, concurrency: 3, jobs, jobsMore: 0, jobsUnreadable: false, ...over });
const job = (n, m, over = {}) => ({ id: `gh-wait${n}`, p: "web", m, c: 200, at: NOW - 50 * MIN, w: true, ...over });
/** A deployment where five sandboxes wait: one paused, one that holds a lock, one asleep, one whose answer was sent, and one that goes on and that no list of questions holds any more. */
export function waitingDeployment({ pauses = {}, parked = null, hosts = null, questions = {}, snapshot = {} } = {}) {
  const held = { 1: wait(1), 2: wait(2, { state: "lock", keep: false, host: "build3", until: NOW + 12 * MIN, lock: { name: "staging-stack", waiting: 2 } }), 3: wait(3, { state: "asleep", until: NOW + 19 * HOUR }), 4: wait(4, { runId: "gh-wait4" }), 5: wait(5, { state: "turn", hold: null, host: "build3" }), ...pauses };
  const s = { queue: { fleetDegraded: null, pausedState: false }, parkedUnreachable: null, parked: parked ?? [waitingRow(1), waitingRow(2), waitingRow(3), waitingRow(4, { answering: "gh-answer4" })], hostBudgets: hosts ?? [hostRow("mini1", [job(1, 4096), job(3, null), job(4, 1536), { id: "gh-busy", p: "web", m: 2048, c: 100, at: NOW - MIN }]), hostRow("build3", [job(2, 8192), job(5, null)])], ...snapshot };
  const byId = (id) => Object.values(held).find((p) => p?.id === id) ?? null;
  return {
    snapshot: async () => s,
    questionPause: { read: async (id) => (byId(id)?.unread ? { unread: true } : { pause: byId(id) }), ofRun: async (run) => { const p = Object.values(held).find((one) => one?.runId === run) ?? null; return p?.unread ? { unread: true } : { pause: p }; } },
    question: async (id) => (Object.hasOwn(questions, id) ? questions[id] : { question: { id, state: "answered", mode: "fresh", generation: 1, kind: "github", target: "acme/api#131", flow: "fix" } }),
  };
}

/** A workspace no shell stands on, on the host whose egress policy a state turns off, with a port typed (issue #1360). */
const portQuery = (publish, id = "gh-ebd7", host = "build3") => String(new URLSearchParams({ id, host, publish }));
const egressOff = (r) => { for (const h of r.hosts) h.settings = { ...h.settings, egress: false }; };
const withTarget = (over) => ({ config: { ...SANDBOX_HOSTS_FIXTURE, hosts: over } });

export const SANDBOX_DRAW = Object.freeze({
  "sandboxes-populated.operator": () => draw(),
  "sandboxes-browser-enabled.operator": () => draw({ browser: true }),
  "sandboxes-browser-readonly.operator": () => draw({ browser: true, readOnly: true }),
  "sandboxes-browser-unavailable.operator": () => draw({ browser: "unavailable" }),
  "sandboxes-denied.viewer": () => draw({ role: "viewer" }),
  "sandboxes-readonly.operator": () => draw({ readOnly: true }),
  "sandboxes-empty.operator": () => draw({ change: (r) => { r.hosts = []; r.sessions = []; r.plan = null; } }),
  "sandboxes-unavailable.operator": () => draw({ unavailable: true }),
  "sandboxes-no-snapshot.operator": () => draw({ down: true }),
  "sandboxes-stale.operator": () => draw({ change: (r) => { r.hosts[1].stale = true; r.hosts[1].ageMs = 3 * HOUR; r.hosts[1].more = 128; r.hosts[0].unreadable = true; r.hosts[0].rows = []; r.sessions = []; r.sessionsUnavailable = true; r.plan = null; } }),
  "sandboxes-cleanup-notices.operator": () => draw({ change: (r) => { r.notices = ["network-kept", "network-cleanup-failed", "runtime-unreadable"].map((reason, i) => ({ host: "mini1", id: `gh-cleanup-${i}`, at: NOW, reason })); r.noticesUnavailable = true; r.sessionsMore = 12; r.sessionsUnreadable = 2; r.more = 3; } }),
  // Issue #988: more cleanup notices than the list holds, and a notice that does not parse: each read, and said as that.
  "sandboxes-notices-full.operator": () => draw({ change: (r) => { r.notices = [{ host: "mini1", id: "gh-cleanup-0", at: NOW - 60_000, reason: "network-kept" }]; r.noticesUnavailable = true; r.noticesUnread = false; r.noticesMore = true; r.noticesUnreadable = false; } }),
  "sandboxes-notices-unparsed.operator": () => draw({ change: (r) => { r.notices = [{ host: "mini1", id: "gh-cleanup-0", at: NOW - 60_000, reason: "network-kept" }]; r.noticesUnavailable = true; r.noticesUnread = false; r.noticesMore = false; r.noticesUnreadable = true; } }),
  "sandboxes-unsupported.operator": () => draw({ change: (r) => { r.hosts[0].rows[0].v = "openshell-bind"; r.hosts[0].rows[0].canOpen = false; r.plan = null; r.refusal = "The trigger's venue has no sandbox shell. Choose a local or podman trigger."; } }),
  "sandboxes-past-window.operator": () => draw({ change: (r) => { r.hosts[0].rows[0].until = NOW - HOUR; r.sessions = []; } }),
  ...Object.fromEntries(["pending", "preparing", "ready", "refused", "failed", "unknown"].map((state) => [`sandboxes-request-${state}.operator`, () => draw({ query: `request=sb-${"c".repeat(32)}&host=mini1`, change: (r) => { r.request = { id: "sb-" + "c".repeat(32), host: "mini1", state, ...(state === "ready" ? { result: { id: "sb-" + "c".repeat(32), host: "mini1", backend: "local", until: NOW + 24 * HOUR, pinned: false } } : state === "refused" ? { message: "The host's image, size, venue, egress or retention changed; preview the sandbox again." } : {}) }; } })])),
  // Issue #1360: no workspace opened, one that two hosts keep, one no host keeps, and the run's record behind the Task.
  "sandboxes-waiting.operator": () => draw({ query: "", waits: waitingDeployment() }),
  "sandboxes-waiting-readonly.operator": () => draw({ query: "", waits: waitingDeployment(), readOnly: true }),
  "sandboxes-waiting-none.operator": () => draw({ query: "", waits: waitingDeployment({ parked: [], hosts: [hostRow("mini1", [])] }) }),
  "sandboxes-waiting-unread.operator": () => draw({ query: "", waits: { ...waitingDeployment(), snapshot: async () => { throw new Error("Valkey does not answer"); } } }),
  "sandboxes-waiting-part.operator": () => draw({ query: "", waits: waitingDeployment({ parked: [], hosts: [hostRow("mini1", [job(1, null), job(2, 8192)], { jobsMore: 2 }), hostRow("build3", [], { jobsUnreadable: true })], pauses: { 2: { runId: "gh-wait2", unread: true } }, snapshot: { parkedUnreachable: "the question store could not be read" } }) }),
  "sandboxes-none-opened.operator": () => draw({ query: "" }),
  "sandboxes-same-id.operator": () => draw({ query: "id=gh-9575", change: (r) => { r.hosts[1].rows[0].id = "gh-9575"; } }),
  "sandboxes-not-kept.operator": () => draw({ query: "id=gh-0000&host=mini1" }),
  "sandboxes-task.operator": () => draw({ query: "id=gh-ebd7&host=build3", record: { record: { jobId: "gh-ebd7", kind: "github", target: "acme/web#142", host: "build3" }, source: "local" } }),
  "sandboxes-prepared.operator": () => draw({ query: `id=sb-${"c".repeat(32)}&host=mini1` }),
  "sandboxes-targets-unread.operator": () => draw({ hosts: HOSTS_UNREAD() }),
  "sandboxes-port-targets-unread.operator": () => draw({ query: portQuery("3000"), change: egressOff, hosts: HOSTS_UNREAD() }),
  "sandboxes-port-shells-unread.operator": () => draw({ query: portQuery("3000"), change: (r) => { egressOff(r); r.sessions = []; r.sessionsUnavailable = true; } }),
  "sandboxes-record-elsewhere.operator": () => draw({ query: "id=gh-ebd7&host=build3", record: { record: { jobId: "gh-ebd7", kind: "github", target: "acme/web#142", host: "mini1" }, source: "mirror" } }),
  // Publish a port: its preview by whose 127.0.0.1 it is, and each reason it is refused.
  "sandboxes-port.operator": () => draw({ query: portQuery("8080:3000"), change: egressOff }),
  "sandboxes-port-here.operator": () => draw({ query: portQuery("3000"), change: egressOff, hosts: withTarget({ build3: { ...SANDBOX_HOSTS_FIXTURE.hosts.build3, target: null } }) }),
  "sandboxes-port-no-target.operator": () => draw({ query: portQuery("3000"), change: egressOff, hosts: withTarget({}) }),
  "sandboxes-port-prepared.operator": () => draw({ query: portQuery("3000", `sb-${"c".repeat(32)}`, "mini1"), change: egressOff }),
  "sandboxes-port-egress.operator": () => draw({ query: portQuery("3000") }),
  "sandboxes-port-unknown.operator": () => draw({ query: portQuery("3000"), change: (r) => { egressOff(r); r.hosts[1].stale = true; r.hosts[1].ageMs = 3 * HOUR; } }),
  "sandboxes-port-not-one.operator": () => draw({ query: portQuery("0.0.0.0:80"), change: egressOff }),
  "sandboxes-port-shell-open.operator": () => draw({ query: portQuery("3000", "gh-9575", "mini1"), change: egressOff }),
  // Who drives a shell in the browser and who watches it; and the page the gateway sends a person to, to choose a shell.
  "sandboxes-driven.operator": () => draw({ browser: (r) => ({ enabledHosts: ["mini1"], sessions: r.sessions, drivers: [{ ...r.sessions[0], by: "sam", watching: true, watchers: [{ name: "alex" }] }] }) }),
  "sandboxes-choose.operator": () => draw({ browser: true, query: "gatewaySelect=1&host=mini1" }),
  "sandboxes-choose-unread.operator": () => draw({ browser: "unavailable", query: "gatewaySelect=1&host=mini1" }),
  "sandboxes-choose-off.operator": () => draw({ query: "gatewaySelect=1&host=mini1" }),
  "sandboxes-long-names.operator": () => draw({ query: portQuery("3000", "gh-" + "a".repeat(190), "mini1"), change: (r) => { r.selected.repo = "owner/" + "repository-with-a-long-name-".repeat(5); r.options[0].label = "trigger 3, a long trigger description that should wrap without hiding the action"; r.hosts[0].rows[0].id = "gh-" + "a".repeat(190); egressOff(r); r.hosts[1].name = "build-host-with-a-long-name-in-the-second-rack"; } }),
});
export const SANDBOX_PANEL_STATES = Object.freeze(Object.keys(SANDBOX_DRAW));
