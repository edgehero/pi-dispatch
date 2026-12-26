import assert from "node:assert/strict";
import { test } from "node:test";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { REASONS } from "@edgehero/pi-dispatch/reason-catalog";
import { PAGES, loadPageData, panelIds, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { SETUP_DOES_STEPS, SETUP_DOES_TEXT } from "../src/console/panels/overview.mjs";
import { html } from "../src/console/html.mjs";
import { hostDoctor, hostJobs, hostKept, orphanContainer } from "../src/console/panels/host.mjs";
import { fleetMachines, fleetState } from "../src/console/panels/fleet.mjs";
import { jobsPause } from "../src/console/panels/jobs.mjs";
import { connectionsPackages } from "../src/console/panels/connections.mjs";
import { REASON_FIXES } from "../src/console/panels/run.mjs";
import { runSaid } from "./helpers/run-said.mjs";
import { updatesHosts } from "../src/console/panels/updates.mjs";
import { modelsEditCanary } from "../src/console/panels/models-edit.mjs";
import { firstRunState } from "../src/doctor-view.mjs";
import { firstRun } from "./helpers/panel-goldens.mjs";

// Issue #849, part 6: where the console can do a step itself, a person is shown where, and the terminal command stays for whoever prefers it.

async function overview({ role = "operator", granted = true, readOnly = false } = {}) {
  const snapshot = firstRun();
  const parsed = parsePageQuery("overview", "");
  const data = await loadPageData("overview", parsed.query, { fleet: { snapshot: async () => snapshot }, now: () => NOW, deployment: { folder: "pi-dispatch" }, ...(granted === null ? {} : { setupGranted: () => granted }) }, { role, readOnly });
  const page = await renderPage("overview", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, flash: null, maxStreams: 4 });
  return { html: String(page.html), data, snapshot };
}

/** Each checklist step's markup, by its title. */
function steps(html) {
  return html.split('<li class="su-step').slice(1).map((chunk) => chunk.slice(0, chunk.indexOf("</li>")));
}

test("with the host-setup grant, an operator's checklist sends the steps /setup does there, and keeps their commands folded", async () => {
  const { html, data, snapshot } = await overview();
  assert.equal(data.setupGranted, true, "the overview reads the grant, one boolean");
  const state = firstRunState(snapshot, { session: { role: "operator" }, deployment: { folder: "pi-dispatch" } });
  const viaSetup = state.steps.filter((st) => SETUP_DOES_STEPS.includes(st.id) && st.state !== "ready" && st.commands.length > 0);
  assert.ok(viaSetup.length >= 2, "the fixture has steps /setup can do");
  const drawn = steps(html);
  for (const st of state.steps) {
    if (st.state === "ready" || st.commands.length === 0) continue;
    const mine = drawn.find((d) => d.includes(st.title));
    assert.ok(mine, st.id);
    if (viaSetup.includes(st)) {
      assert.match(mine, new RegExp(`<a class="link" href="/setup(?:#p-setup-github)?">${SETUP_DOES_TEXT}</a>`), `${st.id}: sent to /setup`);
      // Issue #1293: doctor is a button of its own with its command in the closed fallback fold; any other command folds
      // below the link the same way ("Or on the host").
      const others = st.commands.filter((argv) => argv.join(" ") !== "pi-dispatch doctor");
      if (others.length > 0) assert.match(mine, /<details class="fallback"><summary>[^]*?Or on the host<\/summary>/, `${st.id}: the command kept, folded`);
      if (others.length < st.commands.length) assert.match(mine, /<details class="fallback"><summary>[^]*?Or on the host<\/summary>[^]*?<span>pi-dispatch<\/span> <span>doctor<\/span>/, `${st.id}: doctor's command folded below its button`);
      for (const argv of st.commands) assert.ok(mine.includes(argv[0]), `${st.id}: ${argv.join(" ")} still there`);
    } else {
      assert.doesNotMatch(mine, new RegExp(SETUP_DOES_TEXT), `${st.id}: /setup does not do it`);
      // Issue #1293: its command folds below the way the step is done (Access for a viewer's invitation), never in view.
      assert.match(mine, /<details class="fallback"><summary>[^]*?Or on the host<\/summary>/, `${st.id}: its command folded`);
    }
  }
});

test("without the grant, read-only or as a viewer, the checklist is what it was", async () => {
  for (const options of [{ granted: false }, { granted: null }, { readOnly: true }, { role: "viewer" }]) {
    const { html } = await overview(options);
    assert.ok(!html.includes(SETUP_DOES_TEXT), JSON.stringify(options));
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

test("a step another host's doctor judged keeps its command in view, since /setup works on this console's host", async () => {
  const { firstRun: build } = await import("./helpers/panel-goldens.mjs");
  const base = build();
  const snapshot = { ...base, doctorSelf: "mini1", doctor: { ...(base.doctor ?? {}), hosts: [{ name: "build3", ageMs: 1000, counts: { fail: 1, warn: 0, ok: 0 }, checks: [{ id: "egress-proxy", level: "fail", label: "the egress proxy is not running" }] }] } };
  const state = firstRunState(snapshot, { session: { role: "operator" }, deployment: { folder: "pi-dispatch" } });
  const egress = state.steps.find((st) => st.id === "egress");
  assert.equal(egress.host, "build3", "the step carries the host whose doctor judged it");
  const parsed = parsePageQuery("overview", "");
  const data = await loadPageData("overview", parsed.query, { fleet: { snapshot: async () => snapshot }, now: () => NOW, deployment: { folder: "pi-dispatch" }, setupGranted: () => true }, { role: "operator" });
  const html = String((await renderPage("overview", { query: parsed.query, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, flash: null, maxStreams: 4 })).html);
  const mine = steps(html).find((d) => d.includes(egress.title));
  assert.doesNotMatch(mine, /Do this on Set up/);
  assert.match(mine, /<span>pi-dispatch<\/span> <span>doctor<\/span>/, "its command in view");
});

// The spec audit's round 1 (issue #849, part 6).

// Issue #1265: the GitHub App is made on /setup now (OQ-054 resolved); a viewer's invitation is made on Access.
test("SETUP_DOES_STEPS is exactly the steps /setup does: the GitHub App among them, never pi's own setup or the viewer token", () => {
  assert.deepEqual([...SETUP_DOES_STEPS], ["worker", "egress", "provider", "forge"]);
});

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

test("Fleet offers Run doctor on every machine whose result is old and whose worker can be asked, each command folded; an older worker's card says why it has none", () => {
  const row = (name) => ({ name, ageMs: 72 * 3_600_000, every: 24, counts: { fail: 0, warn: 0, ok: 9 }, checks: [] });
  const hostRow = (name, hostRequests) => ({ name, hostRequests, version: "5.6.1", staleMs: 1000 });
  const html = String(fleetMachines({ role: "operator", readOnly: false, now: NOW, query: {}, data: { setupGranted: true, snapshot: { doctorSelf: "mini1", doctor: { hosts: [row("mini1"), row("mini2"), row("old")], more: 0 }, hostBudgets: [hostRow("mini1", null), hostRow("mini2", 1), hostRow("old", null)] } } }));
  const blocks = html.split('<article class="mc">').slice(1);
  const block = (name) => blocks.find((b) => b.includes(`>${name}<`));
  assert.match(block("mini1"), DOCTOR_FORM("mini1"), "this console's own host, whose worker takes no request, under the grant: the setup child does it");
  assert.match(block("mini2"), DOCTOR_FORM("mini2"), "a worker that takes requests");
  assert.doesNotMatch(block("old"), /data-action="host-doctor"/);
  assert.match(block("old"), /old&#39;s worker \(version 5\.6\.1\) takes no requests from the console, so this is done on the machine\./);
  for (const name of ["mini1", "mini2", "old"]) assert.match(block(name), DOCTOR_FOLDED, `${name}: the command folded`);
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
  const drawn = (v) => html`${hostJobs(v)}${hostKept(v)}`;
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
