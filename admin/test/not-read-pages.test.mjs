import assert from "node:assert/strict";
import { test } from "node:test";
import { hostFacts } from "@edgehero/pi-dispatch/capacity-cli";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { doctorRow, drawFleetPage, fleetSnapshot, machineRow } from "./helpers/fleet-goldens.mjs";
import { BACKED_UP, drawSettings, settingsSnapshot } from "./helpers/settings-goldens.mjs";
import { backupPage } from "./helpers/updates-goldens.mjs";
import { buildHookRun } from "@edgehero/pi-dispatch/hook-runs";
import { drawLogins } from "./helpers/logins-goldens.mjs";
import { DISK } from "./helpers/machine-fixture.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";
import { noRow } from "../src/console/panels/machine-parts.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { firstRunState } from "../src/doctor-view.mjs";
import { SETUP_ACTIONS } from "../src/setup-view.mjs";
import { loadPageData, renderPage } from "../src/console/pages.mjs";
import { readConnections } from "../src/connections-view.mjs";

// Issues #1741 and #1753: what a page did not read, and what an agent's copy of it leaves out, is never drawn as an answer. Each row is one
// state: what its page may not say in it, and, so that a page that draws nothing cannot pass, what it does say. No row holds how it looks.

const textOf = (markup, id) => { const el = parseDocument(markup).getElementById(id); return el === null || el === undefined ? null : el.textContent.replace(/\s+/g, " ").trim(); };
async function holds(rows) {
  for (const [what, markup, id, never, says] of rows) {
    const text = textOf(await markup(), id);
    assert.ok(text, `${what}: the page draws ${id}`);
    for (const wrong of [never].flat()) assert.doesNotMatch(text, wrong, what);
    for (const right of [says].flat()) assert.match(text, right, what);
  }
}

const LEFT_OUT = /not in an agent's read/;
const degraded = (more = {}) => ({ hostsReadAt: NOW - 60_000, queue: { ...fleetSnapshot().queue, fleetDegraded: true, ...more } });
const one = (over = {}, more = {}) => fleetSnapshot({ hostBudgets: [machineRow(over)], doctorSelf: "build3", ...more });
const host = (snap, opts = {}) => () => drawFleetPage("host", { snap, ...opts });
const settings = (snap) => () => drawFleetPage("host-settings", { snap, machine: { self: "build3" } });
const doctor = (checks, more = 0) => ({ hosts: [doctorRow({ counts: { ok: 1, warn: 0, fail: checks.some((c) => c.level === "fail") ? 1 : 0 }, checks, more })], more: 0 });
const noDoctor = { hosts: [], unreachable: "timeout" };
const agent = { role: "agent" };
const calm = { jobs: [], jobsMore: 0 };

test("issue #1753: a machine's page says what was not read of it, and never none, not checked or the only one", async () => {
  await holds([
    ["the others, over a read in part", host(one({}, degraded({ registryReadInPart: true }))), "p-whc-labels", /the only machine/, /the others were not read/],
    ["the others, over a failed read", host(one({}, degraded())), "p-whc-labels", /the only machine/, /the others were not read/],
    ["limits, its jobs not read", host(one({ jobs: null, jobsUnreadable: true })), "p-whc-room-open", /no project with a job here/, /not every job on it was read/],
    ["limits, the line not read", host(one(calm, { waiting: { unreachable: true } })), "p-whc-room-open", /no project with a job here/, /not every waiting job was read/],
    ["a venue, doctor not read", host(one({}, { doctor: noDoctor })), "p-whc-venues", /not checked/, /doctor's result was not read/],
    ["a venue, doctor's list cut short", host(one({}, { doctor: doctor([], 4) })), "p-whc-venues", /not checked/, /doctor's list was cut short/],
    ["limits, more jobs than its row lists", host(one({ jobsMore: 3 })), "p-whc-room-open", /no project with a job here/, /there may be more: not every job on it was read/],
    ["kept sandboxes, an old row", host(one({ sandboxes: [], sandboxesMore: 0 }, degraded())), "p-whc-rest", /none now/, /none when its row was last read/],
    ["kept sandboxes in full, an old row", host(one({ sandboxes: [], sandboxesMore: 0 }, degraded())), "p-whc-kept", /None is kept now/, /None was kept when its row was last read/],
  ]);
  const image = { imageDigest: "sha256:ab" }, two = { hostBudgets: [machineRow(image), machineRow({ ...image, name: "mini2" })] };
  const labels = async (more) => textOf(await host(fleetSnapshot({ ...two, doctorSelf: "build3", ...more }))(), "p-whc-labels");
  assert.match(await labels({}), /the same as mini2's/); assert.match(await labels(degraded({ registryReadInPart: true })), /the same where it was read/);
  const nobody = (snap, machine = {}) => drawFleetPage("host", { name: "nobody", snap: fleetSnapshot({ hostBudgets: [], waiting: { rows: [], byQueue: [] }, ...snap }), machine });
  assert.match(await nobody({ doctor: { hosts: [], more: 0 } }), /No machine of that name/, "where all of it was read, none has the name");
  for (const [what, snap, machine] of [["doctor", { doctor: noDoctor }, {}], ["its disk and its retirement", { doctor: { hosts: [], more: 0 } }, { down: true }]]) {
    const page = await nobody(snap, machine);
    assert.doesNotMatch(page, /No machine of that name/, what);
    assert.match(page, /Not read either: /, what);
  }
  for (const [part, says] of [["disk", /Not read either: its disk\./], ["retired", /Not read either: whether it retired\./]]) {
    const got = noRow({ role: "operator", now: NOW, query: { name: "nobody" }, data: { snapshot: fleetSnapshot({ hostBudgets: [], waiting: { rows: [], byQueue: [] }, doctor: { hosts: [], more: 0 } }), machine: { disk: null, retired: null, renamed: null, [part]: { unread: true } } } });
    assert.equal(got.title, "Not known here", part); assert.match(String(got.body), says, `${part} alone`);
  }
});

test("issue #1753: the same page tells an agent what its copy leaves out, and never that there is none of it or that it passed", async () => {
  const fails = doctor([{ id: "docker.daemon", level: "fail", label: "It does not answer", fix: "Start it" }]);
  const live = doctor([{ id: "live.podman", level: "fail", label: "It can be left" }]);
  const alone = { backends: { blessed: ["podman"], default: "podman", floor: { nonRoot: "enforced" } } };
  await holds([
    ["what it asks of a venue", host(one({}, { doctor: fails }), agent), "p-whc-venues", /nothing/, LEFT_OUT],
    ["how a real check ended", host(one(alone, { doctor: live }), agent), "p-whc-venues", /passed/, /how it ended is not in an agent's read/],
    ["a failing part", host(one({}, { doctor: fails }), agent), "p-whc-doctor", /docker: passing/, /docker: how it ended is not in an agent's read/],
    ["the line of a check it cannot judge", host(one(alone, { doctor: live }), agent), "main", /, checked/, LEFT_OUT],
    ["one project's share, which its copy has", host(one({}, { waiting: { rows: [{ jobId: "gh-w", queue: "pi-jobs@build3", state: "delayed", why: "host-budget", known: true, project: "web", host: "build3" }], byQueue: [] } }), agent), "p-whc-room-open", /share ?not in an agent's read/, [/web at most 50% of it, keeps room for 1 job/, /whose jobs run on it is not in an agent's read/]],
    ["leftovers", host(one({}), agent), "p-whc-list", /did not publish which container/, /Which containers they are is not in an agent's read/],
  ]);
  const passing = doctor([{ id: "docker.daemon", level: "ok", label: "It answers" }]);
  assert.match(textOf(await host(one({}, { doctor: passing }), agent)(), "p-whc-doctor"), /docker: passing/, "where doctor counted nothing wrong, its copy knows it");
});

test("issue #1801: an agent reads the same average, peak and full hours of a machine's week as a person does, and only what its copy lacks is left out", async () => {
  // The words a person reads are the worker's own over these hours, so the two cannot agree by a made up sample.
  const HOUR = 3_600_000, from = NOW - 7 * 24 * HOUR;
  const buckets = Array.from({ length: 168 }, (_, i) => ({ fromMs: from + i * HOUR, coveredMs: i < 24 ? 0 : HOUR, busyMs: i < 24 ? 0 : 35 * 60_000, fullMs: i < 24 || i % 9 ? 0 : 10 * 60_000, peak: i < 24 ? 0 : 1 + (i % 3), avgMilli: i < 24 ? 0 : (1 + (i % 3)) * 430 }));
  const sum = (key) => buckets.reduce((n, b) => n + b[key], 0), coveredMs = sum("coveredMs");
  const facts = hostFacts({ capacity: { slots: 3, basis: "recorded", memMiB: 24 * 1024, cpus: 13, cpuCenti: 1200 }, busyMs: sum("busyMs"), coveredMs, missingMs: 24 * HOUR, avgMilli: Math.round(buckets.reduce((n, b) => n + b.avgMilli * b.coveredMs, 0) / coveredMs), peak: 3, fullMs: sum("fullMs"), promisedMemPerMille: 600, promisedCpuPerMille: 580, usedCpuPerMille: 420, waits: { n: 12, p50Ms: 9000, p95Ms: 60_000 }, projects: [{ project: "web", runMs: 32 * HOUR }], otherProjects: null });
  const cap = (over = {}) => ({ window: { fromMs: from, toMs: NOW, bucketMs: HOUR }, truncated: false, coverage: [], hosts: [{ name: "build3", slots: 3, fromMs: from, truncated: false, facts, projectMs: [{ project: "web", runMs: 32 * HOUR }], caveats: [], notes: "", buckets, ...over }] });
  const read = async (role, over) => { const page = await drawFleetPage("host", { role, cap: cap(over) }); return [textOf(page, "p-whc-week"), textOf(page, "p-whc-week-open")]; };
  const [person, forAgent] = [await read("viewer"), await read("agent")];
  assert.ok(facts.avg && facts.full, JSON.stringify(facts));
  for (const [who, [short, whole]] of [["a person", person], ["an agent", forAgent]]) {
    assert.ok(short.includes(`${facts.avg} of 3 slots in use`), `${who}: ${short}`);
    assert.ok(whole.includes(`In use on average${facts.avg} of 3`) && whole.includes("Most at once3") && whole.includes(`full for ${facts.full} of the time known`), `${who}: ${whole}`);
    assert.ok(whole.includes(facts.projects[0]) || whole.includes(facts.projects[0].replace(" ", "")), `${who}: ${facts.projects[0]} in ${whole}`);
  }
  assert.match(person[1], /Memory ?60% of the 24g budget promised/);
  assert.match(forAgent[1], /Wait for a slotNot knownnot in an agent's read[^]*Memory ?not in an agent's read ?CPU ?not in an agent's read/);
  // Slots known in some hours: the share is of the time known, as the worker counts it (issue #1801). In none: not known, for both.
  assert.ok((await read("agent", { buckets: buckets.map((b, i) => (i % 9 ? { ...b, fullMs: null } : b)) }))[1].includes(`full for ${facts.full} of the time known`));
  const noSlots = { slots: null, facts: { ...facts, slots: null, full: null }, buckets: buckets.map((b) => ({ ...b, fullMs: null })) };
  for (const role of ["viewer", "agent"]) assert.match((await read(role, noSlots))[1], /Most at once ?3 ?how long it was full is not known/, role);
  // A week with no covered hour, and a machine that keeps none, stay without numbers.
  for (const over of [{ buckets: buckets.map((b) => ({ ...b, coveredMs: 0, busyMs: 0 })) }, { facts: null, empty: true, buckets: [] }]) assert.doesNotMatch((await read("agent", over)).join(" "), /\d of 3 slots in use|full for/);
});

test("issue #1753: a machine's settings and its disk say what was not read, and one thing at a time", async () => {
  const fence = { plainSettings: { PI_EGRESS: true } };
  await holds([
    ["always-on, not read", settings(one({}, { residents: { state: "unread", rows: [] } })), "p-whsc-f8", /Always-on herenone/, /always-on automations were not read/],
    ["always-on, a read that failed", settings(one({}, { residents: { state: "read", rows: [], unreadable: "error" } })), "p-whsc-f8", /Always-on herenone/, /always-on automations were not read/],
    ["always-on, an old row", settings(one({}, { ...degraded(), residents: { state: "none", rows: [] } })), "p-whsc-f8", /Always-on herenone(?! when)/, /Always-on herenone when its row was last read/],
    ["leftovers, not every job listed", settings(one({ jobs: [], jobsMore: 3 })), "p-whsc-f6", /Leftover containersnone/, /its row does not list every job/],
    ["leftovers, some and more", settings(one({ jobs: [{ id: "gh-l", m: 1024, c: 100, at: NOW - 60_000, o: true }], jobsMore: 3 })), "p-whsc-f6", /Leftover containers1,/, /at least 1, from a job that ended/],
    ["leftovers in What runs on it", settings(one({ jobs: [], jobsMore: 3 })), "p-whsc-run", /no leftover/i, /Leftover containers ?not known: its row does not list every job/],
    ["leftovers, an old row", settings(one(calm, degraded())), "p-whsc-f6", /Leftover containersnone/, /Leftover containersnot known: its row was not read/],
    ["its worker, on a late beat", settings(one({ ttlAgeMs: 80_000, staleMs: 80_000 })), "p-whsc-f6", [/Workerrunning/, /not known 4\./], /Worker4\.3\.1, its last heartbeat is late/],
    ["the proxy, doctor cut short", settings(one(fence, { doctor: doctor([], 4) })), "p-whsc-f7", /had nothing to check/, /doctor's list was cut short/],
    ["the proxy in What runs on it", settings(one(fence, { doctor: doctor([], 4) })), "p-whsc-run", /had nothing to check/, /doctor's list was cut short/],
  ]);
  assert.match(textOf(await settings(one(calm, { residents: { state: "none", rows: [] } }))(), "p-whsc-f8"), /Always-on herenone/, "where it was read, none is none");
  assert.match(textOf(await settings(one(calm))(), "p-whsc-f6"), /Workerrunning.*Leftover containersnone/);
});

const fleetOf = (snapshot) => ({ snapshot: async () => structuredClone(snapshot), parkedCount: async () => 0 });
async function setup(role) {
  const snapshot = fleetSnapshot({ hostBudgets: [machineRow()], doctorSelf: "build3", triggers: { triggers: [] }, doctor: doctor([{ id: "egress.proxy", level: "ok", label: "It answers" }]) });
  const facts = { enabled: true, actions: [...SETUP_ACTIONS], providerKey: "ANTHROPIC_API_KEY", allowlistCount: 12, progress: [], services: { worker: { state: "stopped" }, receiver: { state: "not-installed" } } };
  const data = await loadPageData("setup", {}, { now: () => NOW, deployment: { folder: "pi-dispatch" }, fleet: fleetOf(snapshot), setup: () => facts }, { role });
  return String((await renderPage("setup", { data, session: { name: "s", role }, readOnly: false, query: {} })).html);
}
test("issue #1753: an upgrade says what the machines ran when their rows were last read, and a disk that makes no room still cleans", async () => {
  const upgrade = (more) => () => drawFleetPage("upgrade", { snap: one({ version: "5.9.0" }, more), changes: { upgrade: { version: "5.9.0", self: "build3", managed: true, record: null } } });
  const off = () => drawFleetPage("host-disk", { machine: { disk: { ...DISK(), state: "off", settings: { low: 0, critical: 0, lowGb: 0, criticalGb: 0, cacheHours: 72 } } } });
  await holds([
    ["the form", upgrade(degraded()), "p-wupc-start", /No machine runs an older release/, /No machine ran an older release than 5\.9\.0, as their rows were last read/],
    ["how it stands", upgrade(degraded()), "p-wupc-stop", /Every machine runs/, /Every machine ran 5\.9\.0 or newer when their rows were last read/],
    ["a disk with every mark at 0", off, "main", /does not clean up by itself/, [/does not clean up to make room/, /It cleans once a day/]],
  ]);
  assert.match(textOf(await upgrade({})(), "p-wupc-stop"), /Every machine runs 5\.9\.0 or newer/);
  const marks = async (more) => (parseDocument(await upgrade(more)()).getElementById("p-wupc-start").innerHTML.match(/#i-ok|ready/g) ?? []).length;
  assert.ok(await marks({}) > await marks(degraded()), "rows of a last read get no mark that it is right");
});

const agentSettings = (name, over = {}) => () => drawSettings(name, over.query ?? "", { ...agent, ...over });
const everything = { ...settingsSnapshot(), pauseWindows: { windows: [{ scope: "*", from: "22:00", to: "06:00", tz: "UTC", days: ["mon", "tue"] }, { scope: "project:web", from: "00:00", to: "23:59", tz: "UTC", days: ["sat", "sun"], dateFrom: "2026-12-01", dateTo: "2026-12-31" }] }, scopedLimits: { limits: [{ scope: "*", maxJobs: 3 }] } };
const noMachines = { ...settingsSnapshot(), hostBudgets: [], hostsReadAt: null, queue: { ...settingsSnapshot().queue, fleetDegraded: true } };

test("issue #1741: the settings pages tell an agent what its copy leaves out, and never every day, a wrong machine or none", async () => {
  await holds([
    ["pause windows", agentSettings("settings-defaults", { snapshot: everything }), "main", [/every day/, /not named/], /on which days is not in an agent's read/],
    ["folders, the machines not read", agentSettings("connections", { snapshot: noMachines }), "main", /No machine is known here yet/, /could not be read/],
    ["scripts, one just timed out", agentSettings("settings-notifications", { change: (_, reads) => { reads.hookRuns = () => ({ partial: false, more: 0, hosts: [{ name: "mini1", runs: [buildHookRun({ jobId: "gh-1", outcome: "failed", reason: "infra", detail: "timeout", code: null }, NOW - 60_000)] }] }); } }), "main", [/in 7 days/, /script is not (read|known)/, /could not be read/], /whether it has a script is not in an agent's read/],
    ["scripts, the machines not read", agentSettings("settings-notifications", { snapshot: noMachines, change: (s, reads) => { s.hostBudgets = []; reads.hookRuns = () => ({ partial: false, more: 0, hosts: [] }); reads.needsRuns = reads.hookRuns; } }), "main", /No machine is known here yet/, /could not be read/],
    ["backups", () => backupPage({ ...agent, facts: { redis: { backups: BACKED_UP } }, fleet: fleetOf({ ...settingsSnapshot(), doctorSelf: "mini1" }) }), "main", [/Folder on/, /undefined/, /The last backup/, /a release not known/], [/its number of files and its release are not in an agent's read/, /Whether it was a backup or a restore is not in an agent's read/]],
    ["backups, the machines not read", () => backupPage({ ...agent, facts: { redis: { backups: {} } }, fleet: fleetOf(noMachines) }), "main", [/No machine is known here/, /No copy yet/, /None was asked/, /none asked/], [/The machines could not be read/, /not known of every machine/]],
    ["the proxy on Set up, after doctor ran", () => setup("agent"), "main", [/not known until doctor runs/, /names no egress proxy/, /doctor names none here/], [/Egress proxy ?not in an agent's read/, /How doctor's check of the egress proxy ended is not in an agent's read/, /Network keeper ?not in an agent's read/]],
    ["folders of a machine this console does not name", agentSettings("connections", { snapshot: { ...settingsSnapshot(), doctorSelf: null } }), "main", /undefined/, /mini1/],
  ]);
  assert.match(textOf(await drawSettings("settings-defaults", "", { role: "viewer", snapshot: everything }), "main"), /Mon, Tue/, "a viewer reads its days");
});

test("issue #1741: a first-run step tells an agent that how doctor's check ended is left out, and that doctor never ran where it did not", () => {
  const stepsOf = (checks, role) => {
    const snapshot = fleetSnapshot({ hostBudgets: [machineRow()], triggers: { triggers: [{ index: 0, type: "label", name: "Fix", flow: "fix", forge: "github" }] }, doctor: checks === null ? { hosts: [], more: 0 } : doctor(checks.map((id) => ({ id, level: "ok", label: "It answers" }))) });
    const state = firstRunState(role === "agent" ? agentReadProjection({ snapshot }, NOW).snapshot : snapshot, { session: { role } });
    return Object.fromEntries(state.steps.map((s) => [s.id, [s.state, s.held === true, s.sentence.map((x) => (typeof x === "string" ? x : x?.b ?? x?.code ?? "")).join("")]]));
  };
  const ids = ["egress.proxy", "provider.key", "github.token"];
  const [agent, person, never] = [stepsOf(ids, "agent"), stepsOf(ids, "viewer"), stepsOf(null, "agent")];
  for (const id of ["egress", "provider", "forge"]) {
    assert.deepEqual(agent[id].slice(0, 2), ["check", true], id); assert.match(agent[id][2], /ended is not in an agent's read\./, id);
    assert.deepEqual(person[id].slice(0, 2), ["ready", false], `${id}: a viewer reads how it ended`);
    assert.deepEqual(never[id].slice(0, 2), ["to-do", false], `${id}: doctor never ran, which an agent may know`);
  }
});

test("issue #1741: a list of conversations that could not be read is not one that is empty", async () => {
  const chatPage = async (conversations) => {
    const chat = { state: async () => ({ running: true, state: "running", name: "fleet-chat" }), conversations, conversation: async () => null };
    const data = await loadPageData("chat", {}, { now: () => NOW, env: {}, fleet: { parkedCount: async () => 0 }, fleetChat: chat }, { role: "operator", person: "ops" });
    return textOf(String((await renderPage("chat", { data, query: {}, session: { name: "ops", role: "operator" } })).html), "main");
  };
  const failed = await chatPage(async () => { throw new Error("ECONNREFUSED"); });
  assert.doesNotMatch(failed, /None yet/);
  assert.match(failed, /Your conversations could not be read/);
  assert.match(await chatPage(async () => []), /None yet/);
});

test("issue #1741: a triggers file that is not there holds no automation, which is known", async () => {
  const overlayMcp = { servers: [{ name: "docs", transport: "http", where: "x.dev", exposure: "codemode", enabled: true, refs: [], signIn: { host: "mini1", scopes: null } }], refused: [], problems: [] };
  const of = async (triggers) => {
    const v = await readConnections({ deploymentDir: "/nowhere", snapshot: { hostBudgets: [], queue: {}, runs: [], triggers, overlayMcp }, publications: false, now: NOW });
    return [v.packageOptOuts, v.mcpSignIns.servers[0].triggers];
  };
  assert.deepEqual(await of({ missing: true }), [0, []]);
  assert.deepEqual(await of({ unreadable: "EACCES" }), [null, null]);
  const credit = async (triggers) => textOf(await drawLogins({ role: "viewer", work: (s) => { s.triggers = triggers; } }), "p-wlgc-credit");
  assert.match(await credit({ missing: true }), /none is marked/);
  assert.match(await credit({ unreadable: "EACCES" }), /how many are marked could not be read/);
  // The same for a login that every automation may use: nobody turned it off, or that is not known.
  const every = async (triggers) => textOf(await drawLogins({ role: "viewer", work: (s) => { s.triggers = triggers; for (const h of s.hostBudgets) for (const l of h.subscriptions ?? []) if (l.planCredit) l.planCredit.usedBy = "every"; } }), "p-wlgc-credit");
  assert.match(await every({ missing: true }), /every automation on it/);
  assert.doesNotMatch(await every({ missing: true }), /could not be read/);
  assert.match(await every({ unreadable: "EACCES" }), /Whether one turned it off could not be read/);
});
