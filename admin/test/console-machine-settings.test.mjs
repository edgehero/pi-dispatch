import assert from "node:assert/strict";
import { test } from "node:test";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { makeMachineReads } from "../src/console/machine-read.mjs";
import { HOST_SETTING_ACTIONS } from "../src/console/host-settings.mjs";
import { REQUEST_WORDS } from "../src/console/panels/host-settings.mjs";
import { HOST_OPERATIONS } from "@edgehero/pi-dispatch/setup-contract";
import { LOGIN_REASONS } from "@edgehero/pi-dispatch/login-contract";
import { drawFleetPage, doctorRow, fleetSnapshot, machineRow } from "./helpers/fleet-goldens.mjs";
import { DISK, IMAGES, NO_IMAGE_DISK, OWN_ENV, machineReads } from "./helpers/machine-fixture.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";

// Issue #1361: a machine's Settings, the WorkHostSettings card, with its labels and description (issue #1321) and its disk (issue #1422).

const HOUR = 3_600_000;
const forms = (el) => [...el.querySelectorAll("form")].filter((f) => f.getAttribute("data-action")).map((f) => ({
  action: f.getAttribute("data-action"),
  fields: Object.fromEntries([...f.querySelectorAll("input"), ...f.querySelectorAll("select")].filter((i) => i.getAttribute("name") && i.getAttribute("type") !== "checkbox").map((i) => [i.getAttribute("name"), i.getAttribute("value") ?? ""])),
  html: f.outerHTML ?? "",
}));
async function card(id, opts = {}) {
  const el = parseDocument(await drawFleetPage(id.startsWith("p-wdkc-") ? "host-disk" : "host-settings", { machine: { self: "build3" }, snap: fleetSnapshot({ doctorSelf: "build3" }), ...opts })).getElementById(id);
  assert.ok(el, `${id} is on the page`);
  return { el, html: el.innerHTML.replace(/\s+/g, " "), text: el.textContent.replace(/\s+/g, " ").trim(), forms: forms(el) };
}
const one = (over = {}, more = {}) => fleetSnapshot({ hostBudgets: [machineRow(over)], doctorSelf: "build3", ...more });
const main = (markup) => parseDocument(markup).getElementById("main");

test("every setting is one form of its own, sent for this machine; one of its .env never restarts by itself", async () => {
  const markup = await drawFleetPage("host-settings", { machine: { self: "build3" }, snap: fleetSnapshot({ doctorSelf: "build3" }) });
  const all = forms(main(markup));
  const env = all.filter((f) => f.action === "host-env-set");
  assert.deepEqual(env.map((f) => f.fields.key), ["PI_HOST_MEMORY_BUDGET", "PI_HOST_CPU_BUDGET", "PI_BACKENDS", "PI_BACKEND_FLOOR", "PI_SANDBOX_RETENTION_HOURS", "PI_SANDBOX_IDLE_MINUTES", "PI_LOG_RETENTION_DAYS", "PI_EGRESS", "PI_MODEL_RELAY", "PI_GLOBAL_ALLOW_EXTENSIONS"]);
  assert.ok(env.every((f) => f.fields.restart === "later" && f.fields.host === "build3"));
  // Issue #1715: when its disk is cleaned is changed on the disk's own page.
  const disk = forms(main(await drawFleetPage("host-disk", { machine: { self: "build3" } }))).filter((f) => f.action === "host-env-set");
  assert.deepEqual(disk.map((f) => f.fields.key), ["PI_DISK_LOW_PERCENT", "PI_DISK_LOW_GB", "PI_DISK_CRITICAL_PERCENT", "PI_DISK_CRITICAL_GB", "PI_BUILD_CACHE_KEEP_HOURS"]);
  assert.ok(disk.every((f) => f.fields.restart === "later" && f.fields.host === "build3"));
  assert.deepEqual(all.filter((f) => f.action === "host-setting-set").map((f) => f.fields.key), ["hostDescription", "hostLabels", "concurrency"]);
  for (const f of all.filter((x) => !["valkey-listen", "console-restart"].includes(x.action))) assert.equal(f.fields.host, "build3", f.action);
  // Each act of the brief has its place, once.
  for (const action of ["host-venue-check", "sandbox-host-set", "host-image-list", "receiver-restart", "host-doctor", "host-leftover-remove", "host-log-read", "host-upgrade", "egress-start", "host-proxy-reload", "host-proxy-rules", "host-image-pull", "valkey-listen", "console-restart"]) assert.ok(all.some((f) => f.action === action), action);
  // Its name changes on the page that retires it (#1361), one link from here.
  assert.ok(!all.some((f) => f.action === "host-rename"));
  assert.match(markup, /<a [^>]*href="\/fleet\/host\/retire\?name=build3"[^>]*>Rename or retire it<\/a>/);
});

test("labels and the description: what it has stands in the field, what a machine says of itself does not, and an emptied field takes it away (#1321)", async () => {
  const got = await card("p-whsc-f1", { snap: one({ caps: ["l:gpu", "l:arch:arm64", "s:github"] }, { hostDescriptions: { build3: 'The <b>loud</b> one' } }) });
  const field = (id) => [...got.el.querySelectorAll("input")].find((i) => i.getAttribute("id") === id);
  assert.deepEqual(["whs-description", "whs-labels"].map((id) => [field(id).getAttribute("value"), field(id).getAttribute("data-sends-empty") !== null]), [["The <b>loud</b> one", true], ["gpu", true]]);
  assert.match(got.text, /Its own labelarch:arm64its container engine says it/);
  assert.match(got.text, /Only people read it\./);
  const older = await card("p-whsc-f1", { snap: one({ capsSeen: false, caps: [] }) });
  assert.match(older.text, /Its worker does not publish its labels, so what it has now is not known: what you send takes their place\./);
  // The empty value is the unset of these, and of no other setting: every other asks its worker for nothing.
  const asked = async (name, body) => { const sent = []; await HOST_SETTING_ACTIONS.find((a) => a.name === name).preview({ host: "build3", ...body }, { a: { hostRequests: { askHost: async (r) => { sent.push([r.op, r.phase, r.input]); return { state: "no-answer" }; } } }, session: { name: "ops", role: "operator" } }); return sent; };
  for (const key of ["hostDescription", "hostLabels"]) assert.deepEqual(await asked("host-setting-set", { key, value: "  " }), [["overlay-unset", "plan", { key }]]);
  assert.deepEqual(await asked("host-env-set", { key: "PI_BACKEND_FLOOR", value: "", restart: "later" }), [["env-unset", "plan", { key: "PI_BACKEND_FLOOR", restart: "later" }]]);
  assert.deepEqual(await asked("host-setting-set", { key: "hostLabels", value: "gpu, fast" }), [["overlay-set", "plan", { key: "hostLabels", value: "gpu, fast" }]]);
  for (const [name, body] of [["host-setting-set", { key: "concurrency", value: "" }], ["host-env-set", { key: "PI_HOST_MEMORY_BUDGET", value: "", restart: "later" }], ["host-env-set", { key: "PI_EGRESS", value: "", restart: "later" }]]) assert.deepEqual(await asked(name, body), [], body.key);
});

test("what a machine publishes stands in the field, and what it does not is not known, with an empty field and nothing chosen", async () => {
  const room = await card("p-whsc-f2", { snap: one({ budgetFrom: { memMode: "value", cpuMode: "auto" }, budgetMemMiB: "24576" }) });
  assert.match(room.html, /value="24g"/);
  assert.match(room.html, /name="key" value="PI_HOST_CPU_BUDGET"[^]*?name="value" value="auto"/);
  assert.match((await card("p-whsc-f2", { snap: one({ budgetFrom: { memMode: "value" }, budgetMemMiB: "1536" }) })).html, /value="1536m"/);
  const own = await card("p-whsc-f7");
  assert.match(own.text, /Jobs go through iton/);
  assert.match(own.html, /<option value="1" selected="">on<\/option>/);
  // Another machine says them too (issue #1632); one with an older worker does not, and the page says what brings them.
  const other = { machine: { self: "mini1" }, snap: fleetSnapshot({ doctorSelf: "mini1" }) };
  const proxy = await card("p-whsc-f7", other);
  assert.match(proxy.text, /Jobs go through iton/);
  assert.match(proxy.html, /<option value="1" selected="">on<\/option>/);
  const older = { machine: { self: "mini1" }, snap: one({ plainSettings: undefined }, { doctorSelf: "mini1" }) };
  const unsaid = await card("p-whsc-f7", older);
  assert.match(unsaid.text, /Jobs go through itnot known/);
  assert.match(unsaid.html, /<option value="" selected="">choose<\/option>/);
  assert.match(unsaid.text, /Its worker is older and does not say it\. An upgrade of that machine brings it\./);
  assert.match((await card("p-whsc-f4", older)).text, /Idle shell closes afternot known/);
  const keeps = await card("p-whsc-f4", other);
  assert.match(keeps.text, /Idle shell closes after45 minutes/);
  assert.match(keeps.text, /Run records30 days, as shipped/);
  assert.match(keeps.text, /Not known here: no machine publishes a path\./);
  assert.doesNotMatch(keeps.text, /\/srv\//);
  // With an older worker the console's own machine is known by its file: a line that did not read is not known either, and one that is
  // not there has the shipped value. A worker that says what it runs with is believed before the file.
  const old = one({ plainSettings: undefined });
  assert.match((await card("p-whsc-f4", { snap: old, machine: { self: "build3", unread: ["PI_SANDBOX_IDLE_MINUTES"] } })).text, /Idle shell closes afternot known/);
  assert.match((await card("p-whsc-f4", { snap: old, machine: { self: "build3", env: {} } })).text, /Idle shell closes after30 minutes, as shipped/);
  assert.match((await card("p-whsc-f4", { machine: { self: "build3", env: {} } })).text, /Idle shell closes after45 minutes/);
});

test("the disk's marks in its own bytes, a mark that is off, and a release that publishes none (#1422)", async () => {
  const marks = await card("p-wdkc-xwhen");
  assert.match(marks.text, /Below 30 GBIt cleans up at once/);
  assert.match(marks.text, /Below 10 GBNo new job starts.*start again by themselves at 13 GB\./);
  const off = await card("p-wdkc-xwhen", { machine: { self: "build3", disk: DISK({ settings: { low: 0, critical: 0, lowGb: 30, criticalGb: 10, cacheHours: 72 } }) } });
  assert.match(off.text, /AlwaysThe daily sweep/);
  assert.match(off.text, /OffNo new job startsIt is off: the mark is set to 0\. A full disk then breaks running jobs\./);
  assert.match((await card("p-wdkc-xwhen", { machine: { self: "build3", disk: null } })).text, /Its worker does not publish it\./);
  assert.match((await card("p-wdkc-xwhen", { machine: { self: "build3", down: true } })).text, /could not be read/);
  assert.match((await card("p-wdkc-xwhen", { machine: { self: "build3", disk: NO_IMAGE_DISK() } })).text, /These bytes are those of the smallest that was measured\./);
});

test("the images to tick: asked for, one box an image with what was ticked, a long list that says so, and none (#1422)", async () => {
  const asked = await card("p-whsc-f9");
  assert.match(asked.text, /Show its images/);
  assert.equal(asked.el.querySelectorAll("input").filter?.((i) => i.getAttribute("type") === "checkbox").length ?? 0, 0);
  const got = await card("p-whsc-f9", { machine: { self: "build3", images: IMAGES() } });
  const boxes = [...got.el.querySelectorAll("input")].filter((i) => i.getAttribute("type") === "checkbox");
  assert.equal(boxes.length, IMAGES().images.length);
  const adopt = got.forms.find((f) => f.action === "host-image-adopt");
  assert.equal(adopt.fields.was, IMAGES().images.filter((i) => i.adopted).map((i) => i.id).join(","));
  assert.match((await card("p-whsc-f9", { machine: { self: "build3", images: { ...IMAGES(), more: 7 } } })).text, /7 more images, not listed here\./);
  const none = await card("p-whsc-f9", { machine: { self: "build3", images: { ...IMAGES(), images: [], more: 0 } } });
  assert.match(none.text, /There is no image here to choose/);
  assert.ok(!none.forms.some((f) => f.action === "host-image-adopt"));
});

test("the last requests: every operation has words, a preview that was answered is left out, and each end is said as it was", async () => {
  assert.deepEqual(HOST_OPERATIONS.filter((op) => !Object.hasOwn(REQUEST_WORDS, op)), []);
  const row = (over) => ({ id: "x", op: "worker-restart", phase: "apply", state: "done", result: "done", reason: null, by: "ops", at: NOW - 60_000, endedAt: NOW - 30_000, ...over });
  const got = await card("p-whsc-f12", { machine: { self: "build3", requests: { more: false, rows: [
    row({}), row({ op: "upgrade", phase: "plan" }), row({ op: "doctor", phase: "plan", state: "no-answer", endedAt: null }), row({ op: "rename", state: "taken", endedAt: null }), row({ op: "disk-clean", state: "sent", endedAt: null }),
    row({ op: "retire", state: "refused", reason: "plan-stale" }), row({ op: "image-pull", result: "unknown" }), row({ op: "a-later-release", result: "unchanged" }),
  ] } } });
  for (const words of [/Restart the worker ?done now, by ops/, /Run doctor, the preview ?no answer, sent .* Is the worker running\?/, /Rename it ?sent .*, its worker has it/, /Clean up its disk ?sent .*, not taken yet/, /Take it out of the fleet ?refused .*, asked by ops: /, /Pull the job image ?how it ended is not known/]) assert.match(got.text, words);
  assert.doesNotMatch(got.text, /Upgrade/, "a preview that was answered changed nothing");
  assert.doesNotMatch(got.text, /plan-stale/, "a reason is said in words");
  // What its runs spent is a look: asked by a console, never drawn as a preview, and each no it has reads as words.
  const spent = async (over) => (await card("p-whsc-f12", { machine: { self: "build3", requests: { more: false, rows: [row({ op: "counted-dollars", phase: "plan", by: "console", endedAt: null, ...over })] } } })).text;
  assert.match(await spent({ state: "no-answer" }), /What its runs spent ?no answer, sent .* by console/);
  for (const reason of ["logs-unreadable", "unavailable", "unsupported"]) assert.doesNotMatch(await spent({ phase: "apply", state: "refused", reason, endedAt: NOW }), new RegExp(reason));
  assert.match(await spent({ phase: "apply", state: "refused", reason: "logs-unreadable", endedAt: NOW }), /could not read its run records/);
  assert.match(await spent({ phase: "apply", state: "refused", reason: "unavailable", endedAt: NOW }), /could not add up what its runs spent just now/);
  assert.match(got.text, /a-later-release ?nothing to change/);
  // Issues #1605 and #1606: each no that a change of its logins has reads as words too, without the login's name.
  for (const reason of LOGIN_REASONS) {
    const said = (await card("p-whsc-f12", { machine: { self: "build3", requests: { more: false, rows: [row({ op: "auth-credit", state: "refused", reason })] } } })).text;
    assert.match(said, /A plan's included credit ?refused .*, asked by ops: (?:[A-Z]|build3 |build3's )/, reason);
    assert.doesNotMatch(said, new RegExp(reason));
  }
  assert.match((await card("p-whsc-f12", { machine: { self: "build3", requests: { rows: [], more: false } } })).text, /No change was asked of it lately\./);
  assert.match((await card("p-whsc-f12", { machine: { self: "build3", down: true } })).text, /Not known: the last requests could not be read\./);
});

test("Services: what each is, a restart that waits, a receiver none reports, the log as text, and the timer of the metrics file", async () => {
  const got = await card("p-whsc-f6");
  assert.match(got.text, /Workerrunning 4\.3\.1Restart/);
  assert.match(got.text, /Metrics filea file for your own monitoring/);
  assert.deepEqual(got.forms.filter((f) => f.action === "host-metrics-timer").map((f) => f.fields.on), ["1", "0"]);
  const none = await card("p-whsc-f6", { machine: { self: "build3", metrics: false } });
  assert.match(none.text, /Metrics filenot known: this console found no metrics command in its own install/);
  assert.ok(!none.forms.some((f) => f.action === "host-metrics-timer"));
  assert.match((await card("p-whsc-f6", { machine: { self: "build3", receiver: null } })).text, /Receivernone reports from here/);
  assert.match((await card("p-whsc-f6", { machine: { self: "build3", down: true } })).text, /Receivercould not be read/);
  assert.match((await card("p-whsc-f6", { snap: one({ jobs: null, jobsUnreadable: true }) })).text, /Leftover containersnot known/);
  const log = await card("p-whsc-f6", { machine: { self: "build3", log: { at: NOW - 60_000, by: "ops", shown: { lines: ["one <script>x</script>", "two"], more: 40, cut: 1 } } } });
  assert.match(log.html, /one &lt;script&gt;x&lt;\/script&gt;/);
  assert.match((await card("p-whsc-f6", { snap: one({ restartNeeded: ["PI_EGRESS", "PI_BACKENDS"] }) })).text, /It runs with older settings: PI_EGRESS, PI_BACKENDS\. A restart takes the new ones\./);
});

test("a machine whose budget has less room than its jobs may take: one press sets the number doctor said", async () => {
  const snap = one({}, { doctor: { hosts: [doctorRow({ checks: [{ id: "budget.1", level: "warn", label: "concurrency 3 is above this host's slot budget of 2", fix: null }] })], more: 0 } });
  const got = await card("p-whsc-f2", { snap });
  assert.match(got.text, /It may start 3 jobs at once, and its budget has room for 2\./);
  assert.ok(got.forms.some((f) => f.action === "host-setting-set" && f.fields.key === "concurrency" && f.fields.value === "2"));
});

test("Valkey's address: only on its own machine, by a console that may set it up, and a change that was cut short says that Valkey is closed", async () => {
  const has = async (machine, opts = {}) => main(await drawFleetPage("host-settings", { machine: { self: "build3", ...machine }, snap: fleetSnapshot({ doctorSelf: "build3" }), ...opts })).textContent.includes("Valkey's address");
  assert.equal(await has({}), true);
  assert.equal(await has({ hostSetup: false }), false);
  assert.equal(await has({ env: { ...OWN_ENV, VALKEY_URL: "redis://:secret@10.0.0.9:6379" } }), false, "Valkey is on another machine");
  assert.equal(await has({ unread: ["VALKEY_URL"] }), false, "a line that did not read does not say where it is");
  assert.equal(await has({ self: "mini1" }), false);
  const closed = await card("p-whsc-f10", { machine: { self: "build3", finished: "closed" } });
  assert.match(closed.text, /Valkey listens on 127\.0\.0\.1 alone\. The change did not finish, so it was closed again: Valkey did not come back on the address\./);
  assert.match(closed.text, /Now127\.0\.0\.1 alone/);
  assert.match((await card("p-whsc-f10", { machine: { self: "build3", finished: "unguarded" } })).text, /the password in \.env is no good\. Run pi-dispatch up here/);
  assert.match((await card("p-whsc-f10")).text, /Now127\.0\.0\.1 and 10\.0\.0\.5/);
  // The password never leaves the reader.
  const reads = makeMachineReads({ self: () => "build3", readEnv: () => ({ env: { VALKEY_URL: "redis://:CANARY@127.0.0.1:6379" }, unread: [] }), hostSetup: () => true });
  assert.doesNotMatch(JSON.stringify(await reads.settings("build3")), /CANARY/);
});

test("this console: its service, its folder, its grant, and a machine where no worker runs", async () => {
  const got = await card("p-whsc-f11");
  assert.match(got.text, /Runs here4\.3\.1, for 3d 0h, as a service/);
  assert.match(got.text, /on: started with --host-setup/);
  assert.match(got.text, /A worker hereyes, build3/);
  assert.deepEqual(got.forms.map((f) => f.action), ["console-restart"]);
  const term = await card("p-whsc-f11", { machine: { self: "build3", managed: false, hostSetup: false } });
  assert.deepEqual(term.forms, []);
  assert.match(term.text, /in a terminal.*off: it was started without --host-setup/);
  const alone = await drawFleetPage("host-settings", { name: "laptop", machine: { self: "laptop", disk: null, requests: { rows: [], more: false } }, snap: fleetSnapshot({ doctorSelf: "laptop" }) });
  assert.match(main(alone).textContent, /A worker here\s*no: this console runs where no worker does/);
});

test("a read-only console, an older worker and a page that could not read the deployment draw every value, no button, and one line that says why", async () => {
  const machineForms = (markup) => forms(main(markup)).map((f) => f.action).filter((a) => a !== "sandbox-host-set");
  const readOnly = await drawFleetPage("host-settings", { readOnly: true, machine: { self: "build3", images: IMAGES() }, snap: fleetSnapshot({ doctorSelf: "build3" }) });
  assert.deepEqual(forms(main(readOnly)), []);
  assert.match(main(readOnly).textContent, /This console is read-only, so it changes nothing here\./);
  assert.match(main(readOnly).textContent, /Memory budget/);
  const older = await drawFleetPage("host-settings", { snap: fleetSnapshot({ hostBudgets: [machineRow({ hostRequests: null })] }) });
  assert.deepEqual(machineForms(older), []);
  assert.match(main(older).textContent, /takes no requests from the console/);
});

test("issue #1632: the running value stands there, and a line changed since waits for a restart", async () => {
  const other = { machine: { self: "mini1" } };
  const off = { PI_SANDBOX_IDLE_MINUTES: 0, PI_LOG_RETENTION_DAYS: 0, PI_EGRESS: false, PI_GLOBAL_ALLOW_EXTENSIONS: false };
  const draw = (id, over, more = other) => card(id, { ...more, snap: one({ plainSettings: off, ...over }, { doctorSelf: more.machine.self }) });
  const folders = await draw("p-whsc-f4");
  assert.match(folders.text, /Idle shell closes afternever/);
  assert.match(folders.text, /Run recordsfor ever/);
  assert.match((await draw("p-whsc-f7")).text, /Jobs go through itoff/);
  assert.match((await draw("p-whsc-f8")).text, /Its overlay may load themoff/);
  // Changed in another machine's file: what it says now is not known here, so the field holds nothing that would put the old one back.
  const changed = await draw("p-whsc-f7", { restartNeeded: ["PI_EGRESS"] });
  assert.match(changed.text, /Jobs go through itoff; its \.env has changed, a restart takes it/);
  assert.match(changed.html, /<option value="" selected="">choose<\/option>/);
  // On the console's own machine the file is known: it runs with off, and its field holds what the file says.
  const own = await draw("p-whsc-f7", { restartNeeded: ["PI_EGRESS"] }, { machine: { self: "build3" } });
  assert.match(own.text, /Jobs go through itoff; its \.env has changed/);
  assert.match(own.html, /<option value="1" selected="">on<\/option>/);
  // One of the four alone that the reader left out is not known by itself.
  const { PI_LOG_RETENTION_DAYS: _, ...three } = off;
  const part = await draw("p-whsc-f4", { plainSettings: three });
  assert.match(part.text, /Run recordsnot known/);
  assert.match(part.text, /Idle shell closes afternever/);
});

test("issue #1632: an agent's copy of a machine has none of the four, by name or by number", () => {
  const plainSettings = { PI_SANDBOX_IDLE_MINUTES: 4711, PI_LOG_RETENTION_DAYS: 4712, PI_EGRESS: true, PI_GLOBAL_ALLOW_EXTENSIONS: true };
  const snapshot = one({ plainSettings });
  assert.ok(JSON.stringify(snapshot).includes("4711"));
  const got = JSON.stringify(agentReadProjection({ snapshot }));
  assert.ok(got.includes("build3"), "the machine itself is in it");
  assert.doesNotMatch(got, /4711|4712|plainSettings|PI_SANDBOX_IDLE_MINUTES|PI_LOG_RETENTION_DAYS|PI_GLOBAL_ALLOW_EXTENSIONS/);
});

test("issue #1632: a viewer's page of the machine draws none of the four", async () => {
  const markup = await drawFleetPage("host", { role: "viewer", snap: one({ plainSettings: { PI_SANDBOX_IDLE_MINUTES: 4711, PI_LOG_RETENTION_DAYS: 4712, PI_EGRESS: true, PI_GLOBAL_ALLOW_EXTENSIONS: true } }) });
  assert.doesNotMatch(markup, /4711|4712|plainSettings|PI_SANDBOX_IDLE_MINUTES/);
});

test("What runs on it: a green mark is for what was read just now, and leftovers that could not be counted are not none (#1715)", async () => {
  const rows = async (over = {}, more = {}) => { const page = parseDocument(await drawFleetPage("host-settings", { snap: one(over, more) })); return [...page.getElementById("p-whsc-run").querySelectorAll("li")].map((li) => ({ text: li.textContent.replace(/\s+/g, " ").trim(), html: li.outerHTML ?? li.innerHTML })); };
  const row = (all, name) => all.find((r) => r.text.includes(name));
  const good = await rows({ jobs: [] });
  const green = /Ready|mk--ready|mark--ready|#i-done|i-check/;
  assert.match(row(good, "Worker").html, green);
  const unread = await rows({ jobs: [], notRead: true }, { queue: { fleetDegraded: { failed: 1 }, registryReadInPart: true } });
  assert.match(row(unread, "Worker").text, /its row was not read/);
  assert.doesNotMatch(row(unread, "Worker").html, green);
  const whole = await rows({ jobs: [] }, { queue: { fleetDegraded: { failed: 1 } } });
  assert.match(row(whole, "Worker").text, /its row was not read/, "the registry was not read at all: every row is as it was last seen");
  const ok = (over) => ({ doctor: { hosts: [doctorRow({ checks: [{ id: "egress.proxy", level: "ok", label: "The proxy answers" }], ...over })], more: 0 } });
  const fresh = row(await rows({ jobs: [] }, ok({})), "Network proxy");
  assert.match(fresh.text, /answers, .* ago/);
  assert.match(fresh.html, green);
  const old = row(await rows({ jobs: [] }, ok({ at: NOW - 20 * 24 * HOUR, ageMs: 20 * 24 * HOUR, every: 24 })), "Network proxy");
  assert.match(old.text, /answered then, \d+ [A-Z][a-z]{2}/);
  assert.doesNotMatch(old.html, green);
  assert.match(row(await rows({ jobs: null, jobsUnreadable: true }), "Leftover containers").text, /not known/);
  assert.equal(row(good, "eftover container"), undefined);
});
