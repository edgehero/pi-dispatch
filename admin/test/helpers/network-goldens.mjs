/**
 * A deployment whose egress proxies refused requests, for Fleet > Network and the other pages that draw a list or a refused host (issue
 * #1416): the rows as the worker's reader returns them, given to a role by the console's own `refusedFor` and `listsOf`, and each page
 * loaded by the console's own loader, so what a viewer's page holds is what it holds for real. One frozen clock, no network, no file.
 */
import { readerOf } from "./draw-as.mjs";
import assert from "node:assert/strict";
import { automationMark } from "@edgehero/pi-dispatch/trigger-identity";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { listsOf, refusedFloorOf, refusedFor } from "../../src/egress-view.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { FLEET_CARD_SNAPSHOT } from "./fleet-goldens.mjs";

const MIN = 60_000, HOUR = 60 * MIN;
const cron = (id, flow, name) => ({ name, on: { type: "cron", id, schedule: "0 3 * * *" }, run: { kind: "local", folder: "/srv/docs", flow, task: "check" } });
const label = (flow, name, egress = null) => ({ ...(name === null ? {} : { name }), on: { type: "label", any: ["pi"] }, run: { kind: "github", flow, ...(egress === null ? {} : { egress: { allow: egress } }) } });
export const NETWORK_ENTRIES = Object.freeze([
  label("frontend-fix", "Fix frontend issues", ["storybook.js.org"]), cron("pages", "check-pages", "Check the pages"), label("billing-fix", "billing's fix", ["api.stripe.com"]),
  { name: "Answer @pi in comments", on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } }, label("triage", "Triage new api issues"),
]);
export const NETWORK_PROJECTS = Object.freeze([
  { id: "web", members: ["github:acme/web"], egress: { allow: ["cdn.jsdelivr.net", "unpkg.com"] } }, { id: "billing", members: ["github:acme/billing"], egress: { block: ["hooks.slack.com"] } },
  { id: "api", members: ["github:acme/api"] }, { id: "docs", members: ["folder:/srv/docs"] }, { id: "infra", members: ["github:acme/infra"] },
]);
export const NETWORK_EVERYONE = Object.freeze({ allow: ["api.anthropic.com", ".github.com", "registry.npmjs.org", "openrouter.ai", "objects.githubusercontent.com"], block: ["gist.github.com"] });
const ENTRY = (index) => ({ mark: automationMark(NETWORK_ENTRIES[index]), type: NETWORK_ENTRIES[index].on.type, flow: NETWORK_ENTRIES[index].run.flow });
let made = 0;
const row = (host, over = {}) => ({ id: (made += 1).toString(16).padStart(16, "0"), host, hidden: false, reason: "unlisted", project: "web", automation: ENTRY(0), count: 14, runs: 6, first: NOW - 40 * HOUR, last: NOW - 3 * MIN, lastRun: "gh-77b1", machines: ["mini1"], ...over });
export const NETWORK_ROWS = Object.freeze([
  row("registry.yarnpkg.com"),
  row("fonts.googleapis.com", { automation: { id: "pages", flow: "check-pages" }, count: 31, runs: 12, last: NOW - 9 * MIN, machines: ["mini1", "mini2"], lastRun: "local-pages-1a" }),
  row("hooks.slack.com", { reason: "blocked-project", project: "billing", automation: ENTRY(2), count: 9, runs: 3, last: NOW - 26 * MIN, machines: ["build3"], lastRun: "gh-ba11" }),
  row("gist.github.com", { reason: "blocked-everyone", automation: ENTRY(3), count: 2, runs: 1, last: NOW - 41 * MIN, lastRun: "gh-ce11" }),
  row("pypi.org", { project: "docs", automation: null, count: 4, runs: 2, last: NOW - HOUR, machines: ["mini2"], lastRun: "local-py-22" }),
  row("[redacted].webhook.site", { hidden: true, project: "api", automation: ENTRY(4), count: 1, runs: 1, last: NOW - 2 * HOUR, lastRun: "gh-dada" }),
  // A list has it by now, one on another port, one that a list has and the proxy still refused, and one whose automation is gone.
  row("cdn.jsdelivr.net", { count: 3, runs: 2, last: NOW - 30 * HOUR, lastRun: "gh-0ld1" }),
  row("db.example.com", { reason: "port", count: 1, runs: 1, last: NOW - 31 * HOUR, lastRun: "gh-0ld2", machines: [] }),
  row("unpkg.com", { reason: "proxy", count: 1, runs: 1, last: NOW - 32 * HOUR, lastRun: "gh-0ld3" }),
  row("files.example.com", { automation: { mark: "90ae".padEnd(16, "0"), type: "label", flow: "gone" }, project: null, count: 5, runs: 4, last: NOW - 50 * HOUR, lastRun: "gh-0ld4" }),
]);
const got = (rows, over = {}) => ({ rows, more: 0, untied: 0, total: rows.reduce((sum, r) => sum + r.count, 0) + (over.more ?? 0), ...over });
const held = (runtime = "docker", word = "held") => ({ egressLists: [{ runtime, word }] });
export const NETWORK_MACHINES = Object.freeze([{ name: "mini1", ...held() }, { name: "mini2", ...held() }, { name: "build3", ...held("podman") }]);
/** Each word a machine can say, and each way it can say none. */
export const EVERY_MACHINE = Object.freeze([
  { name: "mini1", ...held() }, { name: "mini2", ...held("docker", "rules") }, { name: "build3" }, { name: "open1", egressLists: [] }, { name: "shell1", ...held("openshell") }, { name: "fresh1", ...held("docker", "not-loaded") },
  { name: "quiet1", ...held("podman", "unread") }, { name: "hand1", ...held("docker", "stale") }, { name: "older1", ...held("docker", "blocklist") }, { name: "folder1", ...held("docker", "unreadable") }, {},
]);
/** The fleet's two reads of refused hosts, as `read-model.mjs` answers them. */
/** What the jobs of `docs`, which reaches any site, reached (issue #1876): two sites that are new today, one that is blocked since, one with a secret taken out. */
const reached = (host, runs, first, over = {}) => ({ ...row(host, { reason: "any-site", project: "docs", automation: null, runs, count: runs, first, last: NOW - HOUR, machines: ["mini1"] }), ...over });
export const NETWORK_REACHED = Object.freeze([
  reached("registry.npmjs.org", 9, NOW - 120 * HOUR), reached("docs.example.org", 1, NOW - 2 * HOUR), reached("arxiv.org", 4, NOW - 90 * HOUR), reached("gist.github.com", 2, NOW - 100 * HOUR),
  reached("[redacted].webhook.site", 1, NOW - HOUR, { hidden: true }), reached("en.wikipedia.org", 6, NOW - 130 * HOUR), reached("stackoverflow.com", 3, NOW - 50 * HOUR), reached("news.ycombinator.com", 1, NOW - 60 * HOUR),
]);
const OPEN_DOCS = NETWORK_PROJECTS.map((p) => (p.id === "docs" ? { ...p, anySite: { since: new Date(NOW - 130 * HOUR).toISOString(), by: "ops" } } : p));
const able = (yes, runtime = "docker") => ({ egressAnySite: [{ runtime, able: yes }] });
const ABLE = NETWORK_MACHINES.map((m) => ({ ...m, ...able(true, m.egressLists[0].runtime) }));
export const networkReads = ({ refused = got(NETWORK_ROWS, { untied: 7 }), machines = NETWORK_MACHINES, entries = NETWORK_ENTRIES, projects = NETWORK_PROJECTS, everyone = NETWORK_EVERYONE, reachedRows = null } = {}) => ({
  refusedHosts: async (role) => {
    const out = refusedFor(role, refused, { machines, entries, projects, everyone });
    const said = machines === null ? null : machines.map((m) => ({ name: m.name ?? null, lists: m.egressLists ?? null, anySite: m.egressAnySite ?? null }));
    const open = (projects ?? []).filter((p) => p.anySite).map((p) => ({ id: p.id, ...p.anySite }));
    return { ...out, floor: refusedFloorOf(refused), machines: said, ...(open.length > 0 && { anySite: open }), ...(role === "operator" && reachedRows !== null && { reached: got(reachedRows) }), ...(role === "operator" ? { lists: listsOf({ everyone, projects, entries }) } : {}) };
  },
  runRefusals: async (id, role) => {
    const rows = refused.unreachable ? null : refused.rows.filter((r) => r.lastRun === id).map((r) => ({ ...r }));
    return rows === null ? null : role === "operator" ? { count: rows.length, rows } : { count: rows.length };
  },
});
const triggers = NETWORK_ENTRIES.map((e, index) => ({ index, name: e.name, type: e.on.type, id: e.on.id, flow: e.run.flow }));
/** Fleet > Network as `role` reads it. */
export async function drawNetwork(query = "", { role = "operator", readOnly = false, network = undefined, who = null, waits = null, ...world } = {}) {
  role = readerOf("network", role);
  const parsed = parsePageQuery("network", new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const snap = FLEET_CARD_SNAPSHOT();
  const snapshot = { ...snap, triggers: { ...snap.triggers, triggers }, ...(waits === null ? {} : { parked: waits.parked }) };
  const reads = networkReads(world);
  const data = await loadPageData("network", parsed.query, { now: () => NOW, fleet: { snapshot: async () => snapshot, parkedCount: async () => 0, ...(waits?.reads ?? {}), ...reads, ...(network === undefined ? {} : { refusedHosts: network }) } }, who ?? { role });
  const page = await renderPage("network", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, maxStreams: 4 });
  assert.equal(page.status, 200);
  return Object.assign(new String(page.html), { data });
}
/** An open To do of a task and a question of an always-on automation, each of which waits for a site (issue #1875). */
const ASK = (n) => n.repeat(64);
export const NETWORK_WAITS = Object.freeze({
  parked: [
    { target: "acme/web#12", jobId: "gh-ask1", kind: "github", reason: "awaiting-input", at: NOW - 2 * HOUR, question: { id: ASK("a"), state: "open", mode: "fresh" } },
    { resident: "page-watch", reason: "awaiting-input", at: NOW - HOUR, question: { id: ASK("b"), state: "open", mode: "page" } },
    { target: "acme/web#13", jobId: "gh-ask2", kind: "github", reason: "awaiting-input", at: NOW - HOUR, answered: true, question: { id: ASK("c"), state: "open", mode: "fresh" } },
  ],
  reads: {
    requestTexts: async ({ questions }) => ({ texts: Object.fromEntries(Object.entries({ [ASK("a")]: { todo: { closedSites: [{ host: "pypi.org", count: 2 }, { host: "fonts.googleapis.com", open: { level: "everyone", names: "fonts.googleapis.com" } }] } }, [ASK("b")]: { request: { egressHosts: ["registry.yarnpkg.com"] } }, [ASK("c")]: { todo: { closedSites: [{ host: "db.example.com", count: 1 }] } } }).filter(([id]) => questions.includes(id))) }),
    workTitles: async (items) => ({ titles: Object.fromEntries(items.map((item) => [item, "Show when a parcel arrives"])), openedBy: {} }),
  },
});
const LONG = `${"a-very-long-label-of-a-host-name-that-a-job-typed".padEnd(63, "x")}.${"another-very-long-label".padEnd(63, "y")}.example.com`;
const LONG_ID = "p".repeat(32);
const LONG_ENTRY = { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "x".repeat(64), egress: { allow: [LONG] } } };
const longWorld = {
  refused: got([row(LONG, { project: LONG_ID, automation: { mark: automationMark(LONG_ENTRY), type: "label", flow: "x".repeat(64) }, machines: ["m".repeat(64), "n".repeat(64)] }), row(`.${LONG}`.slice(1).replace("example", "other"), { project: LONG_ID, reason: "blocked-project" })]),
  entries: [LONG_ENTRY],
  projects: [{ id: LONG_ID, members: ["github:acme/web"], egress: { allow: [LONG, `b${LONG}`.slice(1)], block: [`.${LONG.slice(64)}`] } }],
  everyone: { allow: [LONG], block: [] },
};
const many = (n) => got(Array.from({ length: n }, (_, i) => row(`h${i}.example.com`, { last: NOW - i * MIN, runs: 1, count: 1 })), { more: 12, untied: 1 });
const nothing = got([]);

export const NETWORK_DRAW = Object.freeze({
  "network-refused.operator": () => drawNetwork("list=automation-0"),
  // What an open request waits for stands first, whatever missed more runs.
  "network-waits.operator": () => drawNetwork("", { waits: NETWORK_WAITS }),
  "network-waits.viewer": () => drawNetwork("", { role: "viewer", waits: NETWORK_WAITS }),
  "network-refused.viewer": () => drawNetwork("", { role: "viewer" }),
  "network-readonly.operator": () => drawNetwork("", { readOnly: true }),
  "network-by-project.operator": () => drawNetwork("by=project&list=project-billing"),
  "network-by-automation.operator": () => drawNetwork("by=automation&list=project-web"),
  // Every one counted, and none tied to a run: no host is known, which is not that there was none.
  "network-untied.operator": () => drawNetwork("", { refused: got([], { untied: 3 }) }),
  "network-untied.viewer": () => drawNetwork("", { refused: got([], { untied: 3 }), role: "viewer" }),
  "network-nothing.operator": () => drawNetwork("", { refused: nothing }),
  "network-nothing.viewer": () => drawNetwork("", { refused: nothing, role: "viewer" }),
  // Nothing is recorded, and what that says depends on what the machines say of their proxies.
  "network-not-recorded.operator": () => drawNetwork("", { refused: nothing, machines: [{ name: "mini1", ...held("docker", "rules") }] }),
  "network-not-recorded.viewer": () => drawNetwork("", { role: "viewer", refused: nothing, machines: [{ name: "mini1", ...held("docker", "rules") }] }),
  "network-not-everywhere.operator": () => drawNetwork("", { refused: nothing, machines: [{ name: "mini1", ...held() }, { name: "mini2", ...held("docker", "rules") }] }),
  "network-no-policy.operator": () => drawNetwork("", { refused: nothing, machines: [{ name: "mini1", egressLists: [] }] }),
  "network-machines-unread.operator": () => drawNetwork("", { refused: nothing, machines: null }),
  "network-no-machine.operator": () => drawNetwork("", { refused: nothing, machines: [] }),
  "network-every-machine.operator": () => drawNetwork("", { machines: EVERY_MACHINE }),
  "network-every-machine.viewer": () => drawNetwork("", { role: "viewer", machines: EVERY_MACHINE }),
  "network-unread.operator": () => drawNetwork("", { refused: { unreachable: true } }),
  "network-unread.viewer": () => drawNetwork("", { role: "viewer", refused: { unreachable: true } }),
  // The whole read failed, and each file that holds lists.
  "network-failed.operator": () => drawNetwork("", { network: async () => { throw new Error("down"); } }),
  "network-lists-unread.operator": () => drawNetwork("list=project-web", { projects: null, entries: null, everyone: { allow: null, block: null } }),
  "network-list-gone.operator": () => drawNetwork("list=project-nowhere"),
  // Issue #1876: a project that reaches any site, with what its runs reached; where a machine can't do it or does not say; with nothing reached; and to a viewer.
  "network-any-site.operator": () => drawNetwork("list=project-docs", { projects: OPEN_DOCS, machines: ABLE, reachedRows: NETWORK_REACHED }),
  "network-any-site.viewer": () => drawNetwork("list=project-docs", { role: "viewer", projects: OPEN_DOCS, machines: ABLE, reachedRows: NETWORK_REACHED }),
  "network-any-site-machines.operator": () => drawNetwork("list=project-docs", { projects: OPEN_DOCS, reachedRows: [], machines: [ABLE[0], { name: "mini2", ...held(), ...able(false) }, { name: "shell1", ...held("openshell") }, { name: "build3", ...held("podman") }] }),
  "network-any-site-unread.operator": () => drawNetwork("list=project-docs", { projects: OPEN_DOCS, machines: null, everyone: { allow: null, block: null } }),
  "network-many.operator": () => drawNetwork("", { refused: many(120) }),
  // Written down before a refusal kept its automation's own mark: its place in the file no longer says which it was.
  "network-unsure.operator": () => drawNetwork("", { refused: got([row("registry.yarnpkg.com", { automation: { index: 0, type: "label", flow: "frontend-fix" } })]) }),
  "network-long-names.operator": () => drawNetwork(`list=project-${LONG_ID}`, longWorld),
});
export const NETWORK_PANEL_STATES = Object.freeze(Object.keys(NETWORK_DRAW));
