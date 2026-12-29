import assert from "node:assert/strict";
import { test } from "node:test";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { REASONS } from "@edgehero/pi-dispatch/reason-catalog";
import { PAGES, loadPageData, panelIds, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { SETUP_ACTIONS } from "../src/setup-view.mjs";
import { html } from "../src/console/html.mjs";
import { hostDoctor, hostJobsList, hostKept, hostLook, orphanContainer } from "../src/console/panels/host.mjs";
import { fleetMachines, fleetState } from "../src/console/panels/fleet.mjs";
import { jobsPause } from "../src/console/panels/jobs.mjs";
import { connectionsPackages } from "../src/console/panels/connections.mjs";
import { REASON_FIXES } from "../src/console/panels/run.mjs";
import { runSaid } from "./helpers/run-said.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";
import { updatesHosts } from "../src/console/panels/updates.mjs";
import { modelsEditCanary } from "../src/console/panels/models-edit.mjs";
import { firstRunState } from "../src/doctor-view.mjs";
import { firstRun } from "./helpers/panel-goldens.mjs";

// Issue #849, part 6: where the console can do a step itself, a person is shown where, and the terminal command stays for whoever prefers it.

const SETUP_FACTS = { enabled: true, actions: [...SETUP_ACTIONS], progress: [], services: { worker: { state: "not-installed" }, receiver: { state: "not-installed" } } };
/** Set up over a first run (since issue #1721 the next step, what is left and what is ready), each step's markup by its id, and the terminal's line. */
async function setupSteps({ role = "operator", granted = true, readOnly = false, snapshot = { ...firstRun(), doctorSelf: "mini1" } } = {}) {
  const data = await loadPageData("setup", {}, { fleet: { snapshot: async () => snapshot }, now: () => NOW, deployment: { folder: "pi-dispatch" }, setup: () => (granted ? SETUP_FACTS : { ...SETUP_FACTS, enabled: false, actions: [] }) }, { role, readOnly });
  const html = String((await renderPage("setup", { query: {}, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, flash: null, maxStreams: 4 })).html);
  const steps = [...parseDocument(html).querySelectorAll("[data-setup-step]")].map((el) => [el.getAttribute("data-setup-step"), el.innerHTML]);
  return { html, step: Object.fromEntries(steps), terminal: parseDocument(html).querySelector("#su-terminal")?.innerHTML ?? "" };
}

test("with the host-setup grant, each step this console can do has its button, and every command stays folded under Or in a terminal", async () => {
  const { step, terminal } = await setupSteps();
  assert.match(step.worker, /data-action="setup-worker-install"/);
  assert.match(step.egress, /data-action="setup-egress-start"/);
  assert.match(step.provider, /href="#p-wsuc-model"/);
  assert.match(step.forge, /href="#su-github"/);
  assert.match(step.trigger, /href="#su-first"/);
  for (const said of ["Start the worker", "Connect GitHub", "The services"]) assert.ok(terminal.includes(`<b>${said}</b>`), said);
  assert.ok((terminal.match(/<details class="fallback"/g) ?? []).length >= 3);
  assert.ok(!terminal.replace(/<details class="fallback"[^>]*>[^]*?<\/details>/g, "").includes('class="cmd"'), "no copy line outside a fold");
  assert.ok(!Object.values(step).join("").includes('class="cmd"'), "and none beside a button");
});

test("without the grant, read-only or as a viewer no step starts anything; the commands stay an operator's", async () => {
  for (const options of [{ granted: false }, { readOnly: true }, { role: "viewer" }, { role: "agent" }]) {
    const { step, html } = await setupSteps(options);
    assert.ok(!Object.values(step).join("").includes("data-action="), JSON.stringify(options));
    assert.equal(html.includes('class="cmd"'), options.role === undefined, JSON.stringify(options));
  }
});

// Issue #1293: "Run doctor from Set up" on this console's own host gave way to a Run doctor button on every host, the
// host request `doctor`; the command folds below it.
const DOCTOR_FORM = (name) => new RegExp(`<form class="act" data-action="host-doctor" autocomplete="off"><input type="hidden" name="host" value="${name}">`);
const DOCTOR_FOLDED = /<details class="fallback"><summary>[^]*?Or on the host<\/summary><div class="fallback__b"><div class="cmd"><code><span>pi-dispatch<\/span> <span>doctor<\/span>/;

test("the Doctor card's Run doctor is an operator's on a console that acts, its command folded; a viewer and a read-only console get no button", () => {
  const view = (fields = {}) => ({ role: "operator", readOnly: false, query: { name: "mini1" }, data: { setupGranted: true, snapshot: { doctorSelf: "mini1" } }, ...fields });
  const host = String(hostDoctor(view()));
  assert.match(host, DOCTOR_FORM("mini1"));
  assert.match(host, DOCTOR_FOLDED);
  assert.doesNotMatch(host, /Run doctor from Set up/);
  assert.doesNotMatch(String(hostDoctor(view({ role: "viewer" }))), /data-action="host-doctor"|<span>doctor<\/span>/);
  const ro = String(hostDoctor(view({ readOnly: true })));
  assert.doesNotMatch(ro, /data-action="host-doctor"/);
  assert.match(ro, /This console is read-only, so it changes nothing here\./);
  assert.match(ro, DOCTOR_FOLDED, "a person on that host still has the command");
});

test("every reason the run page links is a catalog token, and every link is a page's own panel", () => {
  for (const [token, fix] of Object.entries(REASON_FIXES)) {
    assert.ok(Object.hasOwn(REASONS, token), `${token}: a catalog token`);
    const [path, fragment] = fix.href.split("#");
    const page = Object.keys(PAGES).find((name) => PAGES[name].path === path);
    assert.ok(page, `${token}: ${path} is a page`);
    if (fragment) assert.ok(panelIds(page).includes(fragment), `${token}: #${fragment} is a panel of ${page}`);
  }
  // Only pages that hold what fixes it: never one that only shows the problem.
  assert.deepEqual(Object.keys(REASON_FIXES).sort(), ["automation-gone", "secret-bundle-profile-ambiguous", "secret-bundle-profile-unknown", "secret-profile-unknown"]);
});

test("a refusal this console can fix, on its own host, shows an operator where, beside the catalog's own words, which stay", () => {
  const view = ({ role = "operator", host = "mini1", self = "mini1", readOnly = false } = {}) => ({ role, readOnly, env: {}, query: { id: "gh-1" }, data: { selfHost: self, run: { record: { v: 1, jobId: "gh-1", outcome: "refused", reason: "secret-profile-unknown", host, startedAt: "2026-10-24T11:00:00.000Z", endedAt: "2026-10-24T11:00:01.000Z" } } } });
  const operator = String(runSaid(view()));
  assert.match(operator, /href="\/settings\/secrets#p-secret-add"[^>]*>[^]*Declare it on Secrets/);
  assert.ok(operator.includes("to see which profiles it has"), "the catalog's next step is still there, word for word");
  for (const [what, v] of [["a viewer", view({ role: "viewer" })], ["another host's run", view({ host: "build3" })], ["no host of its own", view({ self: null })], ["a read-only console", view({ readOnly: true })]]) {
    assert.doesNotMatch(String(runSaid(v)), /Declare it on Secrets/, what);
  }
});

test("a step another machine's doctor judged is never done on this console's: its proxy is asked of that machine, the rest is said to be done there", async () => {
  const doctor = { hosts: [{ name: "build3", ageMs: 1000, counts: { fail: 2, warn: 0, ok: 0 }, checks: [{ id: "egress.proxy", level: "fail", label: "the egress proxy is not running" }, { id: "provider.key", level: "fail", label: "no provider key" }] }], more: 0 };
  const snapshot = { ...firstRun(), doctorSelf: "mini1", doctor, hostBudgets: [{ name: "build3", staleMs: 1000, ttlAgeMs: 1000, hostRequests: 1 }] };
  const { step } = await setupSteps({ snapshot });
  assert.doesNotMatch(step.egress, /setup-egress-start/);
  assert.match(step.egress, /data-action="egress-start" autocomplete="off"><input type="hidden" name="host" value="build3">/);
  assert.match(step.provider, /That is build3, not this console's machine, so this step is done there\./);
  assert.doesNotMatch(step.provider, /p-wsuc-model/);
  // The same results from this console's own machine have this page's buttons.
  const own = await setupSteps({ snapshot: { ...snapshot, doctorSelf: "build3" } });
  assert.match(own.step.egress, /setup-egress-start/);
  assert.match(own.step.provider, /p-wsuc-model/);
});

// The spec audit's round 1 (issue #849, part 6).

test("each first-run step another host's doctor judged carries that host, on every branch that can", () => {
  const row = (name, checks) => ({ name, ageMs: 1000, counts: {}, checks });
  const base = firstRun();
  const judged = (rows, extra = {}) => firstRunState({ ...base, doctorSelf: "mini1", doctor: { hosts: rows, more: 0 }, ...extra }, { session: { role: "operator" }, deployment: { folder: "x" } });
  const st = judged([row("build3", [{ id: "egress.proxy", level: "fail", label: "the egress proxy is not running" }, { id: "provider.key", level: "fail", label: "no provider key" }])]);
  assert.equal(st.steps.find((x) => x.id === "egress").host, "build3", "a failing egress check");
  assert.equal(st.steps.find((x) => x.id === "provider").host, "build3", "a failing provider check");
  const stale = firstRunState({ ...base, doctorSelf: "mini1", hostBudgets: [{ name: "build3", staleMs: 3600000 }] }, { session: { role: "operator" }, deployment: { folder: "x" } });
  const worker = stale.steps.find((x) => x.id === "worker");
  assert.deepEqual([worker.state, worker.host], ["check", "build3"], "a stale worker");
});

test("Fleet offers Run doctor on every machine whose result is old and whose worker can be asked; each machine's own page folds the command, and an older worker's says why it has no button", () => {
  const row = (name) => ({ name, ageMs: 72 * 3_600_000, every: 24, counts: { fail: 0, warn: 0, ok: 9 }, checks: [] });
  const hostRow = (name, hostRequests) => ({ name, hostRequests, version: "5.6.1", staleMs: 1000 });
  const v = ({ role: "operator", readOnly: false, now: NOW, query: {}, data: { setupGranted: true, snapshot: { doctorSelf: "mini1", doctor: { hosts: [row("mini1"), row("mini2"), row("old")], more: 0 }, hostBudgets: [hostRow("mini1", null), hostRow("mini2", 1), hostRow("old", null)] } } });
  const page = (name) => { const at = { ...v, query: { name } }; return `${hostLook(at)}${hostDoctor(at)}`; };
  // Each on its own: a page of several draws some of them as a line, which has no button.
  const block = (name) => String(fleetMachines({ ...v, data: { ...v.data, snapshot: { ...v.data.snapshot, hostBudgets: v.data.snapshot.hostBudgets.filter((h) => h.name === name) } } }));
  assert.match(block("mini1"), DOCTOR_FORM("mini1"), "this console's own host, whose worker takes no request, under the grant: the setup child does it");
  assert.match(block("mini2"), DOCTOR_FORM("mini2"), "a worker that takes requests");
  assert.doesNotMatch(block("old"), /data-action="host-doctor"/);
  assert.match(page("old"), /old&#39;s worker \(version 5\.6\.1\) takes no requests from the console, so this is done on the machine\./);
  for (const name of ["mini1", "mini2", "old"]) assert.match(page(name), DOCTOR_FOLDED, `${name}: the command folded`);
});

test("the host page offers Run doctor for any host, and the preview asks the host", () => {
  const view = (name) => ({ role: "operator", readOnly: false, query: { name }, data: { setupGranted: true, snapshot: { doctorSelf: "mini1", hostBudgets: [{ name: "mini2", hostRequests: 1 }] } } });
  assert.match(String(hostDoctor(view("mini1"))), DOCTOR_FORM("mini1"), "this console's own, through its setup child");
  assert.match(String(hostDoctor(view("mini2"))), DOCTOR_FORM("mini2"));
  assert.match(String(hostDoctor(view("mini3"))), /No worker runs on mini3, so nothing there can be asked\./, "a request nobody would take is not offered");
});

test("the overview, Fleet and host pages read the grant, and the run page its host, from the deps serve gives them", async () => {
  for (const name of ["overview", "fleet", "host"]) {
    const parsed = parsePageQuery(name, name === "host" ? "name=mini1" : "");
    const data = await loadPageData(name, parsed.query, { fleet: { snapshot: async () => firstRun() }, now: () => NOW, setupGranted: () => true }, { role: "operator" });
    assert.equal(data.setupGranted, true, name);
  }
  const parsed = parsePageQuery("run", "id=gh-1");
  const run = await loadPageData("run", parsed.query, { fleet: { snapshot: async () => ({}), runById: async () => null, runsPage: async () => ({ rows: [] }), parkedCount: async () => 0 }, now: () => NOW, selfHost: () => "mini1" }, { role: "operator" });
  assert.equal(run.selfHost, "mini1");
});

// ---- issue #1293 PR 6: leftovers, Pin, Import pi packages and the deployment's resume as buttons, their commands folded ----

const FOLDED = (words) => new RegExp(`<details class="fallback"><summary>[^]*?Or on the host</summary><div class="fallback__b">[^]*?${words}`);

test("a leftover's Remove names its container as its runtime lists it, Remove all is beside them, and each command is folded; a viewer and a read-only console get no button", () => {
  const orphan = (fields) => ({ id: "gh-4a7e", o: 1, m: 8192, c: 400, s: NOW - 60_000, v: "local", ...fields });
  assert.deepEqual(orphanContainer(orphan({})), { name: "pi-job-gh-4a7e", venue: "local" });
  assert.deepEqual(orphanContainer(orphan({ v: "openshell" })).venue, "openshell");
  assert.match(orphanContainer(orphan({ v: "openshell" })).name, /^pi-job-s[0-9a-f]{11}$/, "OpenShell lists a job's sandbox by its own name");
  assert.deepEqual(orphanContainer(orphan({ id: "container:pi-job-old", v: "podman" })), { name: "pi-job-old", venue: "podman" });
  assert.equal(orphanContainer(orphan({ id: "sha256:0123" })), null, "a digest names no container: Remove all reaches it");
  assert.equal(orphanContainer(orphan({ v: undefined })), null);
  const view = (fields = {}, jobs = [orphan({})]) => ({ role: "operator", readOnly: false, now: NOW, query: { name: "build3" }, data: { snapshot: { hostBudgets: [{ name: "build3", hostRequests: 1, jobs, sandboxes: [{ id: "gh-pinned", v: "local", until: NOW - 1000 }] }] } }, ...fields });
  // Issue #1361: the leftovers stand among the machine's jobs, the pins in its kept sandboxes.
  const drawn = (v) => html`${hostJobsList(v)}${hostKept(v)}`;
  const page = String(drawn(view()));
  assert.match(page, /<form class="act" data-action="host-leftover-remove" autocomplete="off"><input type="hidden" name="host" value="build3"><input type="hidden" name="name" value="pi-job-gh-4a7e">/);
  assert.doesNotMatch(page, /name="all"/, "one leftover, one button");
  assert.match(String(drawn(view({}, [orphan({}), orphan({ id: "gh-5b8f" })]))), /<input type="hidden" name="all" value="1">/, "Remove all beside two");
  assert.match(page, FOLDED("<span>docker</span> <span>rm</span> <span>-f</span> <span>pi-job-gh-4a7e</span>"));
  assert.match(page, /<form class="act" data-action="sandbox-pin" autocomplete="off"><input type="hidden" name="host" value="build3"><input type="hidden" name="id" value="gh-pinned">/, "Pin where the page showed --pin");
  assert.match(page, FOLDED("<span>--pin</span>"));
  const digest = String(drawn(view({}, [orphan({ id: "sha256:0123", v: "podman" })])));
  assert.doesNotMatch(digest, /name="name"/, "no name, no per-container Remove");
  assert.match(digest, /name="all" value="1"/);
  const viewer = String(drawn(view({ role: "viewer" })));
  assert.doesNotMatch(viewer, /data-action=|<span>docker<\/span>|<span>--pin<\/span>/);
  const ro = String(drawn(view({ readOnly: true })));
  assert.doesNotMatch(ro, /data-action=/);
  assert.match(ro, /This console is read-only, so it changes nothing here\./);
  assert.match(ro, FOLDED("<span>pi-job-gh-4a7e</span>"), "a person on that host still has the command");
});

test("Import pi packages is a button on Connections for this console's own host, its command folded, and an import asked is said until its staging shows", () => {
  const view = (fields = {}, asks = []) => ({ role: "operator", readOnly: false, now: NOW, data: { hostAsks: asks, snapshot: { doctorSelf: "mini1", hostBudgets: [{ name: "mini1", hostRequests: 1 }] }, connections: { packages: { stagedAt: new Date(NOW - 3_600_000).toISOString(), packages: ["pi-web@1.0.0"] }, packageOptOuts: 0 } }, ...fields });
  const html = String(connectionsPackages(view()));
  assert.match(html, /<form class="act" data-action="host-import-pi" autocomplete="off"><input type="hidden" name="host" value="mini1">/);
  assert.match(html, FOLDED("<span>import-pi</span> <span>--with-packages</span>"));
  assert.doesNotMatch(html, /An import was asked/);
  const asked = String(connectionsPackages(view({}, [{ host: "mini1", op: "import-pi", at: NOW - 60_000 }])));
  assert.match(asked, /An import was asked at/);
  assert.doesNotMatch(String(connectionsPackages(view({}, [{ host: "mini1", op: "import-pi", at: NOW - 7_200_000 }]))), /An import was asked/, "staged since it was asked");
  assert.doesNotMatch(String(connectionsPackages(view({ role: "viewer" }))), /data-action=|<span>import-pi<\/span>/);
});

test("where this console and the .env name two Valkeys, Fleet and its Jobs offer Resume the deployment's Valkey, naming it, its command folded; a read-only console and a viewer get no button", () => {
  const plan = { disagreement: "VALKEY_URL is redis://shell:6379 in this shell and redis://env:6379 in /srv/pd/.env (what the service uses)", refused: "resumes neither", resumeArgv: ["pi-dispatch", "resume", "--valkey-url", "redis://env:6379"], deploymentShown: "redis://env:6379", otherShown: "redis://shell:6379" };
  const view = (fields = {}) => ({ role: "operator", readOnly: false, now: NOW, data: { killSwitch: plan, snapshot: { queueCounts: [], hostBudgets: [], at: NOW } }, ...fields });
  for (const card of [fleetState, jobsPause]) {
    const html = String(card(view()));
    assert.match(html, /<form class="act" data-action="fleet-resume-deployment" autocomplete="off">/);
    assert.match(html, /read their jobs from <span class="code">redis:\/\/env:6379<\/span>, the one its \.env names/);
    assert.match(html, FOLDED("<span>resume</span> <span>--valkey-url</span>"));
    const ro = String(card(view({ readOnly: true })));
    assert.doesNotMatch(ro, /data-action="fleet-resume-deployment"/);
    assert.match(ro, FOLDED("<span>resume</span>"));
    assert.doesNotMatch(String(card(view({ role: "viewer" }))), /fleet-resume-deployment|<span>resume<\/span>/);
  }
});

// Issue #1293 (PR 6c): Update pi on a host and Run canary on Models are buttons a host's worker carries out, each command
// folded below its own.

test("Update pi is a button on each host of Updates' pi on each host, its command folded, and what the last update changed said; a viewer and a read-only console get no button", () => {
  const hosts = [
    { name: "mini2", version: "1.7.0", tested: "1.8.0", state: "older", needles: "ok", extension: "ok", at: NOW - 60_000, stale: false, update: { at: NOW - 120_000, state: "updated", before: "1.6.0", after: "1.7.0" } },
    { name: "bare", version: null, tested: "1.8.0", state: "absent", needles: "unknown", extension: "unknown", at: NOW - 60_000, stale: false, update: null },
  ];
  const view = (fields = {}) => ({ role: "operator", readOnly: false, now: NOW, data: { now: NOW, updates: { state: "looking", hosts, moreHosts: 0 }, snapshot: { hostBudgets: [{ name: "mini2", hostRequests: 1 }] } }, ...fields });
  const html = String(updatesHosts(view()));
  assert.match(html, /<form class="act" data-action="host-pi-update" autocomplete="off"><input type="hidden" name="host" value="mini2">/);
  assert.match(html, /Update pi on mini2/);
  assert.match(html, FOLDED("<span>pi</span> <span>update</span> <span>--all</span>"));
  assert.doesNotMatch(html, /name="host" value="bare"/, "a host with no pi of its own has nothing to update");
  assert.match(html, /Updated from 1\.6\.0 to 1\.7\.0, <time datetime="[^"]+" title="[^"]+">2m ago<\/time>\./);
  assert.doesNotMatch(html, /yours to update/);
  const ro = String(updatesHosts(view({ readOnly: true })));
  assert.doesNotMatch(ro, /data-action="host-pi-update"/);
  assert.match(ro, /This console is read-only, so it asks no machine for this\./);
  assert.match(ro, FOLDED("<span>update</span>"), "a person on that host still has the command");
  const viewer = String(updatesHosts(view({ role: "viewer" })));
  assert.doesNotMatch(viewer, /data-action=|<span>update<\/span>/);
  assert.match(viewer, /Updated from 1\.6\.0 to 1\.7\.0/, "what changed is a fact a viewer reads too");
});

test("Run canary is a form on Change models, on a machine a person picks, with the dollars and the runs, its command folded; a viewer and a read-only console get neither", () => {
  const digest = "a".repeat(64);
  const canary = { digest, role: "editor", candidate: "anthropic/claude-sonnet-4-5", flow: "edit", rows: [{ jobId: "gh-1", sourceJobId: "gh-0" }], candidateStats: {}, sourceStats: {}, partial: false, scopes: [] };
  const view = (fields = {}) => ({ role: "operator", readOnly: false, now: NOW, query: { try: digest }, data: { models: { state: "ok", roles: [{ role: "editor", scope: "default", triggers: [{ flow: "edit" }] }], models: [], proposals: [], canaries: [canary], coverage: { days: 30, records: 4 } }, snapshot: { doctorSelf: "mini1", hostBudgets: [{ name: "mini1" }, { name: "build3" }] } }, ...fields });
  const html = String(modelsEditCanary(view()));
  const form = /<form class="[^"]*" data-action="host-canary"[^]*?<\/form>/.exec(html)?.[0] ?? "";
  for (const [name, value] of [["host", "mini1"], ["role", "editor"], ["flow", "edit"]]) assert.match(form, new RegExp(`<select[^>]* name="${name}"[^>]*><option[^>]*selected[^>]*>${value}</option>`), name);
  assert.match(form, /<option[^>]*>build3<\/option>/);
  for (const [name, value] of [["model", "anthropic/claude-sonnet-4-5"], ["count", "1"], ["capUsd", ""]]) assert.ok([...form.matchAll(/<input[^>]*>/g)].some(([x]) => x.includes(`name="${name}"`) && (value === "" || x.includes(`value="${value}"`))), name);
  assert.match(html, FOLDED("<span>canary</span> <span>--role</span> <span>editor</span>"));
  for (const who of [{ readOnly: true }, { role: "viewer" }]) assert.doesNotMatch(String(modelsEditCanary(view(who))), /data-action="host-canary"|<span>canary<\/span>/);
  const lonely = String(modelsEditCanary(view({ data: { ...view().data, snapshot: { hostBudgets: [] } } })));
  assert.doesNotMatch(lonely, /data-action="host-canary"/);
  assert.match(lonely, /No machine/);
  assert.match(lonely, FOLDED("<span>canary</span>"));
});
