/**
 * Settings > What jobs hold (issue #1311, the WorkCredentialsCalm card): four machines, one with a relay that keeps to the cap, one that
 * counts, one whose relay is down and one of an earlier release, with the newest runs' tokens and what three automations' jobs would hold.
 */
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { relayRow } from "./relay-row.mjs";
import { drawSettings } from "./settings-goldens.mjs";

const MIN = 60_000;
const VENUES = Object.freeze({ blessed: ["local"], default: "local", floor: {}, openshellEngine: null, gateway: null });
const host = (name, over = {}) => ({ name, version: "5.9.0", staleMs: 4_000, routes: "true", backends: VENUES, capsSeen: true, caps: ["s:web-e2e"], modelRelay: relayRow(), githubLogin: "app", ...over });
export const relayHosts = () => [
  host("build3", { modelRelay: relayRow({ jobs: 1 }) }),
  host("mini1", { modelRelay: relayRow({ mode: "enforce", runs: 50, jobs: 2 }) }),
  host("mini2", { modelRelay: relayRow({ state: "down", release: null }), githubLogin: "gh" }),
  host("mini4", { version: "5.8.1", modelRelay: null, githubLogin: null }),
];
const run = (jobId, target, minutes, forge, end, over = {}) => ({
  jobId, kind: target.startsWith("acme/infra") ? "gitlab" : "github", target, host: "mini1", outcome: "completed", reason: null, startedAt: new Date(NOW - (minutes + 18) * MIN).toISOString(), endedAt: new Date(NOW - minutes * MIN).toISOString(),
  credentials: { model: [{ provider: "anthropic", held: "relay" }], forge, secrets: ["PORTAL_TOKEN"] }, forgeTokenEnd: end, ...over,
});
const relay = (over = {}) => ({ mode: "count", providers: ["anthropic"], calls: 6, failed: 0, unread: 0, unpriced: 0, costMicros: 505_000, meterCalls: 6, meterMicros: 505_000, unmetered: 0, ...over });
const RUNS = Object.freeze([
  run("gh-4c2e", "acme/web#516", 14, "app", "revoked", { relay: relay() }),
  run("gh-7b21", "acme/web#415", 95, "app", "revoked", { relay: relay({ outside: 1, outsideMicros: 12_000, unmetered: 1, meterCalls: 5, meterMicros: 493_000 }) }),
  run("gl-21a0", "acme/infra#7", 130, "pat", "not-revocable"),
  run("gh-90aa", "acme/billing#88", 400, "app", "revoke-failed"),
  run("gh-0001", "acme/web#401", 3_000, "app", "revoked"),
  { ...run("gh-0000", "acme/web#400", 9_000, "app", "revoked"), credentials: undefined, forgeTokenEnd: undefined },
]);
export const credentialsSnapshot = (over = {}) => ({
  parked: [], doctorSelf: "mini1", hostBudgets: relayHosts(), settings: { overlay: {} }, runs: RUNS, recordDetails: new Map(RUNS.map((r) => [r.jobId, r])), recordsWhole: true, runMirror: "ok",
  active: [{ jobId: "gh-8d14", kind: "github", target: "acme/web#517", host: "mini1", startedAt: NOW - 6 * MIN }],
  projects: { projects: [{ id: "api", members: ["github:acme/api"] }, { id: "web", members: ["github:acme/web"] }, { id: "ops", members: ["/srv/ops"], optOut: ["model-relay"] }] },
  triggers: { triggers: [
    { index: 0, type: "label", name: "Fix frontend issues", flow: "frontend-fix", secrets: 2, secretsProfile: "web-e2e", worker: "mini1", project: "web" },
    { index: 1, type: "issue", name: "Triage new api issues", flow: "triage", project: "api" },
    { index: 2, type: "cron", name: "Nightly tidy", id: "nightly-tidy", folder: "/srv/ops", project: "ops", worker: "mini1", runKind: "local" },
    { index: 3, type: "label", name: "Try the new linter", flow: "lint", off: true },
  ] },
  ...over,
});
const page = (over, snapshot) => () => drawSettings("settings-credentials", "", { snapshot, ...over });
export const CREDENTIAL_PAGE_GOLDENS = Object.freeze({
  "settings-credentials.operator": page({}, credentialsSnapshot()),
  "settings-credentials.viewer": page({ role: "viewer" }, credentialsSnapshot()),
  "settings-credentials-first.operator": page({}, credentialsSnapshot({ hostBudgets: [host("mini1", { modelRelay: relayRow({ state: "not-set-up", due: false, runs: 0, release: null, main: "anthropic" }), githubLogin: "gh" })], runs: [], recordDetails: new Map(), active: [], triggers: { triggers: [] } })),
  "settings-credentials-unread.operator": page({}, { parked: [], hostBudgets: [], queue: { fleetDegraded: "registry" }, hostsReadAt: null }),
});
