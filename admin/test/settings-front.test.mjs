import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildHookRun, buildNeedsRun } from "@edgehero/pi-dispatch/hook-runs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { defaultsAddressOf, hrefOf, PAGE_PATHS } from "../src/console/addresses.mjs";
import { newerWords, settingsTell } from "../src/console/panels/settings-front.mjs";
import { SETTINGS_FOUND_MAX, settingsFind } from "../src/console/panels/settings-search.mjs";
import { pageQueryString, parsePageQuery, returnPathOf } from "../src/console/pages.mjs";
import { auditLog, BACKED_UP, drawSettings, OWN_SETTINGS, settingsSnapshot, settingsWhole } from "./helpers/settings-goldens.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";

// Issue #1717: Settings, calm. What it says is connected and kept safe, which machines tell a person, and what its search finds for whom.

const words = (el) => {
  const out = [];
  const walk = (n) => { if (n.nodeType === 3) out.push(n.data); else if (n.nodeType === 1 && n.localName !== "svg") for (const c of n.childNodes) walk(c); };
  walk(el);
  return out.join(" ").replace(/\s+/g, " ").trim();
};
const panel = (html, id) => { const el = parseDocument(html).getElementById(id); assert.ok(el, `the page draws ${id}`); return el; };
const said = (html, id) => words(panel(html, id));
const forms = (el) => el.querySelectorAll("form[data-action]").map((f) => [f.getAttribute("data-action"), Object.fromEntries(f.querySelectorAll('input[type="hidden"]').map((i) => [i.getAttribute("name"), i.getAttribute("value")]))]);
const HOUR = 3_600_000;
const order = (html) => ["p-wsec-con", "p-wsec-safe"].sort((a, b) => html.indexOf(`id="${a}"`) - html.indexOf(`id="${b}"`));

test("a viewer reads which connections work and the last backup, and no key's name, path, address or person; an agent reads less", async () => {
  const [ops, viewer, agent] = await Promise.all(["operator", "viewer", "agent"].map((role) => settingsWhole({ role })));
  assert.match(said(ops, "p-wsec-con"), /GitHub .*works.* Model keys Anthropic .*work/);
  assert.match(said(viewer, "p-wsec-con"), /GitHub .*works.* Model keys 1 provider work/);
  for (const html of [viewer, agent]) for (const id of ["p-wsec-con", "p-wsec-safe", "p-wsec-tell", "p-wsec-gen", "p-wsec-tools", "p-wsec-rest"]) {
    const text = said(html, id);
    assert.doesNotMatch(text, /Anthropic|\/srv\/|\/opt\/|10\.0\.0\.7|Who may sign in|Audit log|Restart it/, id);
    assert.deepEqual(forms(panel(html, id)), [], `${id}: nothing to press`);
  }
  assert.match(said(viewer, "p-wsec-safe"), /Backup .*412 entries, on mini1/);
  assert.equal(said(agent, "p-wsec-safe"), "", "what keeps it safe is not in an agent's read");
  assert.doesNotMatch(said(agent, "p-wsec-con"), /GitHub [^.]*\bworks (?:GitLab|Folders)|started before/, "nor whether a forge's events arrive");
  assert.match(said(agent, "p-wsec-con"), /GitHub whether it works is not in an agent's read/);
  assert.match(said(agent, "p-wsec-tell"), /not in an agent's read/);
});

test("what is wrong is red, says what, and stands first; with Connected wrong too, Connected does", async () => {
  assert.deepEqual(order(await settingsWhole()), ["p-wsec-con", "p-wsec-safe"]);
  const broken = await settingsWhole({}, { broken: true });
  assert.deepEqual(order(broken), ["p-wsec-safe", "p-wsec-con"]);
  assert.match(said(broken, "p-wsec-safe"), /a row is damaged/); assert.doesNotMatch(said(broken, "p-wsec-safe"), /chain holds/);
  assert.equal(panel(broken, "p-wsec-safe").querySelectorAll(".stv--bad").length, 1);
  const out = { logins: (v) => { v.connections[0].state = "reauth-required"; } };
  const signedOut = await settingsWhole({}, out);
  assert.match(said(signedOut, "p-wsec-con"), /Subscriptions .* 1 signed out .*Sign in/);
  assert.deepEqual(order(await settingsWhole({}, { ...out, broken: true })), ["p-wsec-con", "p-wsec-safe"]);
  assert.doesNotMatch(said(await settingsWhole({ role: "viewer" }, out), "p-wsec-con"), /Sign in/, "a viewer signs nobody in");
});

test("the newest backup of any machine, one that went wrong after it, none at all, and one that could not be read", async () => {
  const safe = async (backups) => said(await settingsWhole({}, { backups }), "p-wsec-safe");
  const last = (state, at, op = "backup") => ({ op, backup: "2026-10-08T140000Z", state, reason: null, at, endedAt: at, stoppedSec: null, entries: null });
  assert.doesNotMatch(await safe(BACKED_UP), /did not end well/);
  for (const state of ["failed", "refused", "unknown"]) assert.match(await safe({ ...BACKED_UP, build3: { dir: true, backups: [], last: last(state, NOW - HOUR) } }), /412 entries, on mini1 the last on build3 did not end well/, state);
  assert.match(await safe({ ...BACKED_UP, build3: { dir: true, backups: [], last: last("failed", NOW - HOUR, "restore") } }), /the restore on build3 did not end well/);
  assert.doesNotMatch(await safe({ ...BACKED_UP, build3: { dir: true, backups: [], last: last("failed", NOW - 20 * HOUR) } }), /did not end well/, "a whole one has been made since");
  const empty = { dir: true, backups: [], last: null };
  assert.match(await safe({ mini1: empty, build3: empty }), /Backup none yet/);
  assert.match(await safe({ mini1: empty }), /Backup none that is known; not every machine says which it has/);
  assert.match(await safe({}), /Backup no machine says which it has/);
  assert.match(await safe(null), /Backup which there are could not be read/);
});

test("what was not read is said as that: never a dash, a none, or fine", async () => {
  const bare = await drawSettings("config", "", { deps: { connections: async () => { throw new Error("down"); }, secretsView: async () => { throw new Error("down"); }, people: () => { throw new Error("down"); }, updates: async () => { throw new Error("down"); }, ...auditLog(3), auditVerify: async () => { throw new Error("down"); } } });
  assert.match(said(bare, "p-wsec-con"), /What is connected could not be read/);
  assert.match(said(bare, "p-wsec-safe"), /Backup which there are could not be read .*Who may sign in could not be read .*Secrets could not be read .*Audit log could not be checked/);
  assert.match(said(bare, "p-wsec-tell"), /When something needs you .*not known When a job fails .*not known .*Which machines have a script could not be read/);
  for (const id of ["p-wsec-con", "p-wsec-safe", "p-wsec-tell"]) { assert.doesNotMatch(said(bare, id).replace("Other finished work sends nothing.", "").replace("When a machine with work goes away", ""), /\bnone\b|\bworks?\b|chain holds/, id); assert.deepEqual(forms(panel(bare, id)), [], id); }
  assert.match(newerWords({ data: { updates: null } }), /not known/);
  const files = async (over) => said(await settingsWhole({ snapshot: { ...settingsSnapshot(), ...over } }), "p-wsec-rest");
  assert.match(await files({ scopedLimits: { invalid: "x" }, settings: { invalid: "x" } }), /Defaults for every job its file does not load .*Limits its file does not load/);
  assert.match(await files({ scopedLimits: { unreadable: "EACCES" } }), /Limits could not be read/);
  assert.match(await files({ scopedLimits: { missing: true } }), /Limits none/);
});

test("the switches are the deployment's: each sends its kind, on or off, and the page names every machine that tells nobody or does not listen", async () => {
  const on = await settingsWhole();
  assert.deepEqual(forms(panel(on, "p-wsec-tell")), [["notify-off", { kind: "needs" }], ["notify-off", { kind: "failure" }], ["notify-off", { kind: "machine" }], ["notify-off", { kind: "late" }], ["notify-off", { kind: "done" }]]);
  const off = await settingsWhole({}, { off: { failure: { by: "ops", at: NOW - 26 * HOUR } }, older: ["build3"] });
  assert.deepEqual(forms(panel(off, "p-wsec-tell")), [["notify-off", { kind: "needs" }], ["notify-on", { kind: "failure" }], ["notify-off", { kind: "machine" }], ["notify-off", { kind: "late" }], ["notify-off", { kind: "done" }]]);
  assert.match(said(off, "p-wsec-tell"), /When a job fails off since .*build3 runs an older release and does not listen to these switches/);
  assert.doesNotMatch(said(on, "p-wsec-tell"), /older release/);
  for (const over of [{ readOnly: true }, { role: "viewer" }]) assert.deepEqual(forms(panel(await settingsWhole(over), "p-wsec-tell")), [], JSON.stringify(over));
  // A switch nobody could read is not drawn as on.
  const unread = await settingsWhole({ fleet: { notifySwitch: { read: async () => ({ unread: true }) } } });
  assert.deepEqual(forms(panel(unread, "p-wsec-tell")), []); assert.match(said(unread, "p-wsec-tell"), /not known .*not known/);
  // No script on either: nothing is told there whatever the switch says, and its release does not matter.
  const { PI_ON_FAILURE: _f, PI_ON_NEEDS_PERSON: _n, ...env } = OWN_SETTINGS.env;
  const none = said(await settingsWhole({ ownSettings: { ...OWN_SETTINGS, env } }, { older: ["mini1"] }), "p-wsec-tell");
  assert.match(none, /mini1 has no script, so it tells nobody/); assert.doesNotMatch(none, /mini1 runs an older/);
  // Notifications says it too, above the scripts it is about.
  const page = await drawSettings("settings-notifications", "", { fleet: { notifySwitch: { read: async () => ({ failure: { by: "ops", at: NOW }, needs: null }) } } });
  assert.match(said(page, "p-wntf-work"), /^Does it work\? Switched off for every machine ?a job that fails/);
});

test("a switch of this machine sends the value that turns it the other way, and one that was not read is not drawn as either", async () => {
  const gen = async (over) => panel(await settingsWhole(over), "p-wsec-gen");
  const of = (el) => Object.fromEntries(forms(el).map(([action, body]) => { assert.equal(action, "host-env-set"); assert.equal(body.host, "mini1"); assert.equal(body.restart, "drained"); return [body.key, body.value]; }));
  assert.deepEqual(of(await gen()), { PI_LIVE_TRANSCRIPTS: "1", PI_UPDATES_LOOK: "1", PI_FAULT_RUNS: "0" });
  assert.deepEqual(of(await gen({ ownSettings: { ...OWN_SETTINGS, env: { ...OWN_SETTINGS.env, PI_LIVE_TRANSCRIPTS: "1", PI_UPDATES_LOOK: "1", PI_FAULT_RUNS: "0" } } })), { PI_LIVE_TRANSCRIPTS: "0", PI_UPDATES_LOOK: "0", PI_FAULT_RUNS: "3" });
  assert.match(words(await gen({ ownSettings: { ...OWN_SETTINGS, env: { ...OWN_SETTINGS.env, PI_FAULT_RUNS: "5" } } })), /after 5 in a row/);
  const unread = await gen({ ownSettings: { ...OWN_SETTINGS, unread: ["PI_LIVE_TRANSCRIPTS"] } });
  assert.deepEqual(Object.keys(of(unread)), ["PI_UPDATES_LOOK", "PI_FAULT_RUNS"]); assert.match(words(unread), /Live transcripts what pi writes while it works not known/);
  const still = await gen({ readOnly: true });
  assert.deepEqual(forms(still), []); assert.match(words(still), /This console is read-only/);
});

test("the audit line counts what people changed this week, and says so where there may be more than it read", async () => {
  const line = async (changes) => said(await settingsWhole({}, { changes }), "p-wsec-safe");
  assert.match(await line(43), /Audit log 43 changes this week chain holds/);
  assert.match(await line(1), /Audit log 1 change this week/);
  assert.match(await line(60), /Audit log 50 or more changes this week/);
  assert.match(await line(0), /Audit log no change this week/);
});

const rows = (html) => panel(html, "p-wsec-find").querySelectorAll("li").map(words);
const projects = { projects: [{ id: "web", name: "web", members: ["github:acme/web"], optOut: ["fix-drafts"] }] };
const snapshot = () => ({ ...settingsSnapshot(), projects, triggers: { triggers: [{ index: 0, type: "label", name: "Fix frontend issues", flow: "frontend-fix", maxTurns: 60, mcp: ["linear"], instructions: true }] }, scopedLimits: { limits: [{ scope: "github:acme/web", concurrent: 2 }, { scope: "/srv/work/site", day: 3 }] } });

test("the search finds a setting by its name and by its key, wherever it is set, with its value and the way to change it", async () => {
  const find = async (q, over = {}) => settingsWhole({ snapshot: snapshot(), ...over }, { query: `q=${encodeURIComponent(q)}` });
  const turns = await find("turns");
  assert.match(rows(turns)[0], /^Turns a run at most Defaults for every job 60$/);
  const its = (html) => rows(html).filter((r) => / on the automation /.test(r));
  assert.deepEqual(its(turns), ["Turns a run at most, Fix frontend issues on the automation 60"]); assert.deepEqual(its(await find("run.maxTurns")), its(turns)); assert.deepEqual(its(await find("maxTurns")), its(turns));
  assert.match(rows(await find("maxTurns"))[0], /^Turns a run at most/); assert.match(rows(await find("PI_MAX_TURNS"))[0], /^Turns a run at most/);
  assert.match(rows(await find("fix drafts")).join("|") + rows(await find("draft a fix")).join("|"), /Draft a fix, web on the project off/);
  assert.match(rows(await find("at once acme/web"))[0], /acme\/web a limit of its own 2/);
  assert.match(rows(await find("backup")).join("|"), /^Backup/);
  // A secret says only that it is set, and a folder is named by its last part.
  assert.match(rows(await find("WEBHOOK_SECRET"))[0], /^WEBHOOK_SECRET .* set, not shown$/);
  assert.doesNotMatch(said(await find("site"), "p-wsec-find"), /\/srv\/work\/site/);
  assert.match(rows(await find("PI_JOB_MEMORY"))[0], / not known$/, "a key its file did not answer for is not one that is not set");
  // Every link opens the one form; a console that only reads is led to the value.
  const hrefs = (html) => panel(html, "p-wsec-find").querySelectorAll("li a").map((a) => a.getAttribute("href"));
  assert.equal(hrefs(turns)[0], "/settings/defaults?change=maxTurns#p-wdfc-xchange");
  assert.ok(hrefs(turns).includes("/automation/triggers/1/edit#wae-turns"), "and an automation's opens its own line");
  assert.deepEqual(its(await find("run.instructions")), ["Instructions, Fix frontend issues on the automation set"], "this page reads no text of the file, and does not call it unread");
  assert.ok(!hrefs(await find("turns", { readOnly: true })).some((h) => /[?&](?:change|limit|window)=/.test(h)));
  assert.equal(panel(turns, "p-wsec-con").childNodes.length, 0, "the page itself gives way to what was found");
});

test("an automation's result says only what its own row sets, and opens the part of its Edit tab that holds it", async () => {
  const row = (over) => ({ index: 0, type: "label", name: "Mine", flow: "fix", ...over });
  const found = (over, { role = "operator", q = "mine", readOnly = false } = {}) => settingsFind({ role, readOnly, query: {}, now: Date.UTC(2026, 11, 29), data: { snapshot: { ...snapshot(), projects: { projects: [{ id: "web", cpus: 2, members: [] }] }, defaultSize: { memMiB: 4096, cpuCenti: 400 }, triggers: { triggers: [row(over)] } } } }, q).filter((r) => r.where === "on the automation");
  const said = (over, o) => Object.fromEntries(found(over, o).map((r) => [r.title.split(",")[0], r.value]));
  // What its project or the deployment adds is not said: Settings does not know which project its runs are in.
  assert.deepEqual(said({ memory: "8g" }), { Skill: "fix", "Memory a job": "8g" });
  assert.deepEqual(said({ secrets: 3, secretFiles: 1 }), { Skill: "fix", Secrets: "2 by name", "Secret files": "1 by name" }, "a key it gets as a file is counted once");
  assert.deepEqual(said({ secrets: 1, secretFiles: 1 }), { Skill: "fix", "Secret files": "1 by name" });
  // Each field by itself, so one that is set is never not known for another that was not read.
  assert.deepEqual(said({ progress: false, image: "ghcr.io/x/z:2", maxMinutes: 0, maxCostUsd: "none" }), { Skill: "fix", "Run progress": "no", "Job image": "ghcr.io/x/z:2", "Minutes a run at most": "off", "Dollars a run at most": "no limit" });
  assert.deepEqual(said({ replicas: 1, mayMerge: false, packages: true, models: [] }), { Skill: "fix" }, "what the row says of a field that is not set is no result");
  assert.deepEqual(said({ mergeGrant: { mode: "shadow" }, review: { flow: "check" }, waitFor: [{ profile: "jira" }] }), { Skill: "fix", Merging: "in shadow", "Review after it": "set", "Waits for": "1 condition" });
  assert.deepEqual(said({ proposeNotes: true, proposeViews: true, healthRepair: "web", pauseHours: 4 }), { Skill: "fix", "May propose notes": "yes", "May propose a view": "yes", "Repairs the health of": "web", "Hours it waits for an answer": "4" }, "two fields of one line are told apart");
  assert.equal(found({ type: "watch", mode: "pi", packages: false }, { q: "packages" }).length, 0, "a watch rule's file has no such field");
  // A watch rule is one form for who may change it, and lines for everybody else. A kind without a line for a field opens the top.
  const watch = { type: "watch", mode: "pi", packages: false, maxCostUsd: "2", maxTurns: 9 }, hrefs = (over, o) => [...new Set(found(over, o).map((r) => r.href.split("#")[1]))];
  assert.deepEqual(hrefs(watch), ["p-wae-watch"]);
  assert.deepEqual(hrefs(watch, { role: "viewer" }), ["wae-does", "wae-paid", "p-waec-top"]); assert.deepEqual(hrefs(watch, { readOnly: true }), ["wae-does", "wae-paid", "p-waec-top"]);
  assert.deepEqual(hrefs({ maxTurns: 60, logins: { anthropic: "own" } }), ["wae-does", "wae-turns", "wae-login"]);
});

test("a search finds for each role what it may open, says what it could not read, and says when nothing has the words", async () => {
  const find = async (q, role, over = {}) => settingsWhole({ snapshot: snapshot(), role, ...over }, { query: `q=${encodeURIComponent(q)}` });
  const viewer = await find("PI_ON_FAILURE", "viewer");
  assert.doesNotMatch(said(viewer, "p-wsec-find"), /\/srv\//);
  assert.ok(rows(await find("audit", "operator")).some((r) => r.startsWith("Audit log")));
  assert.ok(!rows(await find("audit", "viewer")).some((r) => r.startsWith("Audit log")), "its page is an operator's");
  const agent = await find("turns", "agent");
  assert.ok(rows(agent).every((r) => /on the automation/.test(r)), "an agent's read holds no setting of the deployment");
  const none = await find("zebra", "operator");
  assert.match(said(none, "p-wsec-find"), /No setting has those words .*Search tasks, projects and runs for it/);
  assert.match(none, /href="\/search\?q=zebra"/);
  // The words are drawn as words.
  assert.ok(!(await find('"><img src=x>', "operator")).includes("<img src=x"));
  const many = settingsFind({ role: "operator", query: {}, data: { snapshot: snapshot(), ownSettings: OWN_SETTINGS } }, "PI");
  assert.ok(many.length > SETTINGS_FOUND_MAX);
  assert.equal(rows(await find("PI", "operator")).length, SETTINGS_FOUND_MAX); assert.match(said(await find("PI", "operator"), "p-wsec-find"), /The first 20\. A word more finds fewer/);
});

test("a saved address of a setting's form opens it on its own page, also after a sign-in", () => {
  assert.equal(defaultsAddressOf(new URLSearchParams("change=maxTurns&host=build3")), "/settings/defaults?change=maxTurns&host=build3");
  for (const query of ["", "q=turns"]) assert.equal(defaultsAddressOf(new URLSearchParams(query)), null, query);
  assert.equal(returnPathOf("/settings?window=add"), "/settings/defaults?window=add");
  assert.equal(returnPathOf("/settings?q=turns"), "/settings?q=turns");
});

test("a login that signing in would not help is not said to be signed out, and has no Sign in", async () => {
  const con = async (...states) => said(await settingsWhole({}, { logins: (v) => { const [first] = v.connections; v.connections = states.map((state, i) => ({ ...structuredClone(first), id: `claude-${i}`, active: i === 0, state })); } }), "p-wsec-con");
  for (const state of ["disconnected", "reauth-required"]) assert.match(await con(state), /1 signed out Sign in/, state);
  assert.match(await con("refresh-uncertain"), /1 needs a sign-in Sign in/);
  for (const state of ["other-host", "adapter-unavailable", "unknown"]) { const line = await con(state); assert.doesNotMatch(line, /signed out|Sign in|login of 1 provider work/, state); }
  assert.match(await con("adapter-unavailable"), /adapter unavailable/);
  const agent = await settingsWhole({ role: "agent" }, { logins: (v) => { v.connections[0].state = "other-host"; } });
  assert.match(said(agent, "p-wsec-con"), /no word from its machine/, "the same words as on Connections");
  assert.match(await con("disconnected", "unknown", "connected"), /1 signed out, 1 needs a look/);
});

test("the limits a run and a day are named, and none is said only where neither is set", async () => {
  const rest = async (overlay) => said(await settingsWhole({ snapshot: { ...settingsSnapshot(), settings: { path: "/srv/deployment/settings.json", overlay: { maxTurns: 60, ...overlay } } } }), "p-wsec-rest");
  assert.match(await rest({ dailyCostUsd: 40 }), /60 turns, \$40(?:\.00)? a day/); assert.doesNotMatch(await rest({ dailyCostUsd: 40 }), /no dollar limit/);
  assert.match(await rest({ dailyCostUsd: 40, maxCostUsd: 3 }), /60 turns, \$3(?:\.00)? a run, \$40(?:\.00)? a day/);
  assert.match(await rest({ weeklyCostUsd: 100, monthlyCostUsd: 400 }), /60 turns, \$100(?:\.00)? a week, \$400(?:\.00)? a month/);
  assert.match(await rest({}), /60 turns, no dollar limit/);
});

test("everything is the newest only where each was looked at and compared", () => {
  const of = (pi, packages) => newerWords({ data: { updates: { state: "looking", pi, packages: packages?.map((state) => ({ state })) } } });
  assert.equal(of({ state: "current" }, ["current", "adopted"]), "all is the newest"); assert.equal(of({ state: "current" }, []), "all is the newest");
  assert.equal(of({ state: "unknown" }, ["unknown"]), "what is newer is not known"); assert.equal(of({ state: "current" }, ["unknown"]), "what is newer is not known"); assert.equal(of({ state: "current" }), "what is newer is not known");
  assert.equal(newerWords({ data: { updates: { state: "looking", pi: { state: "current" }, packages: [], stagedUnreadable: true } } }), "what is newer is not known", "the staged list could not be read");
  assert.equal(of({ state: "current" }, ["adopting"]), "1 package on the way");
  assert.equal(of({ state: "unknown" }, ["newer"]), "1 package can move, the rest is not known");
  assert.equal(of({ state: "checks-passed", newest: "1.13.0" }, ["current"]), "pi 1.13.0 is out");
});

test("machines that were not read, or not all, are said on what is connected and on who is told", async () => {
  const page = async (over) => settingsWhole({ snapshot: { ...settingsSnapshot(), ...over } });
  for (const [over, words] of [[{ queue: { fleetDegraded: "registry" }, hostsReadAt: null, hostBudgets: [] }, /The machines could not be read, so/], [{ queue: { fleetDegraded: "registry" }, hostsReadAt: NOW - HOUR }, /The machines are as they were last read, so/], [{ queue: { fleetDegraded: "registry", registryReadInPart: true }, hostsReadAt: NOW }, /Some machines could not be read, so/]]) {
    const html = await page(over);
    for (const id of ["p-wsec-con", "p-wsec-tell"]) assert.match(said(html, id), words, id);
  }
  const whole = await page({});
  for (const id of ["p-wsec-con", "p-wsec-tell"]) assert.doesNotMatch(said(whole, id), /machines (?:could not be|are as they were last) read/, id);
});

test("each machine whose worker does not hear the switches is named, on Settings and in its row of Notifications", async () => {
  const hosts = ["mini1", "build3", "build4", "build5", "build6"], snapshot = { ...settingsSnapshot(), hostBudgets: hosts.map((name) => ({ name, hostRequests: 1, startedAt: NOW - HOUR })) };
  const answers = Object.fromEntries(hosts.slice(1).map((name) => [name, { env: { PI_ON_FAILURE: "/opt/hooks/page.sh" }, set: [], unread: [], pending: [], overlay: {} }]));
  assert.match(said(await settingsWhole({ snapshot, answers }, { older: hosts }), "p-wsec-tell"), /mini1, build3, build4, build5 and build6 run an older release and do not listen to these switches/);
  const rowsOf = async (older) => panel(await drawSettings("settings-notifications", "", { answers, snapshot: { ...snapshot, hostBudgets: snapshot.hostBudgets.map((h) => ({ ...h, notifySwitch: !older.includes(h.name) })) } }), "p-wntf-work").querySelectorAll("li").map(words).filter((r) => /does not listen to the switches/.test(r)).map((r) => r.split(" ")[0]);
  assert.deepEqual(await rowsOf(["build4"]), ["build4"]); assert.deepEqual(await rowsOf([]), []);
});

test("a machine nobody read has a script where one ran there, and an agent's page asks for no switch", async () => {
  const view = (runs, needs) => ({ role: "operator", now: NOW, query: {}, data: { snapshot: { doctorSelf: "mini1", hostBudgets: [{ name: "mini1", notifySwitch: true }, { name: "build3", notifySwitch: true }] }, ownSettings: OWN_SETTINGS, notifySwitch: { failure: null, needs: null }, connections: { environment: [], notify: { history: { partial: false, more: 0, hosts: runs }, needsHistory: { partial: false, more: 0, hosts: needs } } } } });
  const drawn = (runs, needs = []) => String(settingsTell(view(runs, needs))).replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(drawn([]), /Whether build3 has a script is not read/);
  const ran = drawn([{ name: "build3", runs: [buildHookRun({ jobId: "gh-1", outcome: "failed", reason: "infra", detail: "exit", code: 0 }, NOW - HOUR)] }], [{ name: "build3", runs: [buildNeedsRun({ jobId: "gh-2", event: "question", cue: "decision", priority: "high", detail: "exit", code: 0 }, NOW - HOUR)] }]);
  assert.doesNotMatch(ran, /Whether build3 has a script/, "one ran there, so it has one");
  let asked = 0;
  const fleet = { notifySwitch: { read: async () => { asked += 1; return { failure: null, needs: null }; } } };
  await settingsWhole({ role: "agent", fleet }); assert.equal(asked, 0);
  await settingsWhole({ role: "viewer", fleet }); assert.equal(asked, 1);
});

test("secrets that were read in part are not counted as all there are", async () => {
  const safe = async (over) => { const { consoleSecretsFixture } = await import("./helpers/configuration-goldens.mjs"); const all = await consoleSecretsFixture(NOW); return said(await settingsWhole({ deps: { secretsView: async () => ({ ...all, ...over }) } }), "p-wsec-safe"); };
  assert.doesNotMatch(await safe({}), /not read whole/);
  for (const over of [{ settingsKnown: false }, { triggersKnown: false }]) assert.match(await safe(over), /Secrets not read whole/, JSON.stringify(over));
});

test("the search finds each setting a project has, with its value and its place, and an agent finds none of it", async () => {
  const web = { id: "web", name: "web", members: ["github:acme/web", "/srv/secret-place/site"], council: { mode: "advise", members: [] }, logins: { anthropic: "claude-work" }, egress: { allow: ["a.example.com"] }, goal: { name: "Ship" } };
  const read = { ...snapshot(), projects: { projects: [web, { id: "api", name: "api", members: ["github:acme/api"] }] } };
  const find = async (q, role = "operator") => { const html = await settingsWhole({ snapshot: read, role }, { query: `q=${encodeURIComponent(q)}` }); return { rows: rows(html), hrefs: panel(html, "p-wsec-find").querySelectorAll("li a").map((a) => a.getAttribute("href")) }; };
  const council = await find("council web");
  assert.match(council.rows[0], /^Council, web on the project advises$/); assert.equal(council.hrefs[0], `${hrefOf("project-council", { id: "web" })}#p-wpcc-mode`);
  assert.match((await find("login web")).rows[0], /^Login, web on the project claude-work$/); assert.match((await find("login api")).rows[0], /^Login, api on the project as everyone$/);
  assert.match((await find("members web")).rows[0], /2 members$/); assert.match((await find("budget api")).rows.join("|"), /Share of the budget, api/);
  assert.match((await find("hosts reach web")).rows.join("|"), /Hosts its jobs may reach, web on the project 1 allowed/); assert.match((await find("goal web")).rows.join("|"), /Goal, web on the project set/);
  for (const role of ["operator", "viewer"]) assert.deepEqual((await find("secret-place", role)).rows, [], `${role}: a folder's path is in no search`);
  assert.deepEqual((await find("council", "agent")).rows, []); assert.ok(!settingsFind({ role: "agent", query: {}, data: { snapshot: read } }, "web").some((r) => r.where === "on the project"));
});

test("a search's results open a part that is on the page they open, without the page's script to forward them", () => {
  const web = { id: "web", name: "web", members: ["github:acme/web"], council: { mode: "advise", members: [] } };
  const read = { ...snapshot(), projects: { projects: [web] } };
  const page = (path) => Object.entries(PAGE_PATHS).find(([name, at]) => typeof at === "string" && (at === path || (hrefOf(name, { id: "web" }) ?? "").split("?")[0] === path))?.[0];
  for (const [role, q] of [["operator", "web"], ["operator", "settings"], ["viewer", "web"], ["agent", "a"], ["agent", "e"]]) {
    const hrefs = settingsFind({ role, query: {}, data: { snapshot: read } }, q).map((r) => r.href).filter((href) => href.includes("#") && !href.startsWith("/automation"));
    assert.ok(hrefs.length > 0, `${role} ${q}`);
    for (const href of hrefs) {
      const [path, id] = [href.split(/[?#]/)[0], href.split("#")[1]], name = page(path); assert.ok(name, `${href} is a page`); const golden = new URL(`./fixtures/console/${name}.operator.html`, import.meta.url);
      assert.ok(readFileSync(golden, "utf8").includes(` id="${id}"`), `${role}: ${href} is on ${name}`);
      if (role === "agent") assert.ok(!["p-wcc-keys", "p-wcc-forge"].includes(id), `${href} is empty for an agent`);
    }
  }
});

test("Settings keeps its search in the address it is read again by, and a viewer has a way to their own browsers", async () => {
  assert.equal(pageQueryString("config", parsePageQuery("config", new URLSearchParams("q=turns")).query), "q=turns");
  const safe = panel(await settingsWhole({ role: "viewer" }), "p-wsec-safe");
  const access = safe.querySelectorAll("a").find((a) => a.getAttribute("href") === hrefOf("devices"));
  assert.ok(access); assert.doesNotMatch(said(await settingsWhole({ role: "viewer" }), "p-wsec-safe"), /Who may sign in|operator/);
});

test("a search over a deployment that was not read says that a setting may be missing", async () => {
  const deps = { fleet: { snapshot: async () => { throw new Error("down"); }, parkedCount: async () => 0 } };
  const html = await drawSettings("config", "q=turns", { deps });
  assert.match(said(html, "p-wsec-find"), /could not be read whole, so a setting may be missing here/);
  assert.doesNotMatch(said(await settingsWhole({}, { query: "q=turns" }), "p-wsec-find"), /may be missing here/);
});

test("an agent reads what its copy leaves out as left out: a missing key, the hosts for all and what a search cannot find", async () => {
  const agent = await settingsWhole({ role: "agent" }), viewer = await settingsWhole({ role: "viewer" });
  assert.ok(viewer.includes("#p-wcc-keys") && !agent.includes("#p-wcc-keys"), "no line of an agent's opens a part that is empty for it");
  assert.match(said(viewer, "p-wsec-rest"), /Reach per machine \d+ hosts? for all/); assert.match(said(agent, "p-wsec-rest"), /Reach per machine not in an agent's read/);
  const keys = async (role) => said(await settingsWhole({ role, change: (_, reads) => { const read = reads.environment; reads.environment = (options) => { const got = read(options); return { ...got, env: { ...got.env, PI_PROVIDER: "openai" } }; }; } }), "p-wsec-con");
  assert.match(await keys("viewer"), /Model keys 1 provider 1 missing/);
  assert.match(await keys("agent"), /Model keys 1 provider; whether one is missing is not in an agent's read/); assert.doesNotMatch(await keys("agent"), /Model keys 1 provider work/);
  const find = async (q, role) => said(await settingsWhole({ snapshot: snapshot(), role }, { query: `q=${q}` }), "p-wsec-find");
  assert.match(await find("council", "agent"), /This search found nothing .*looks in the names of the parts of Settings and in part of the automations' settings\. It leaves out the deployment's, the projects', limits and quiet hours\./);
  assert.match(await find("turns", "agent"), /found .*It leaves out the deployment's/, "also where it found some");
  assert.doesNotMatch(await find("council", "viewer"), /an agent/);
});

test("a file that was not read is named under a search, for whoever looks in it: nothing found there is not that there is none", async () => {
  const find = async (q, role, over) => said(await settingsWhole({ snapshot: { ...snapshot(), ...over }, role }, { query: `q=${encodeURIComponent(q)}` }), "p-wsec-find");
  for (const bad of [{ unreadable: "EACCES" }, { invalid: "line 3" }, null]) for (const [key, q, kind] of [["triggers", "skill", "automations"], ["projects", "council", "projects"], ["scopedLimits", "at once", "limits"], ["pauseWindows", "quiet hours, everything", "quiet hours"]]) for (const role of ["operator", "viewer"]) {
    const text = await find(q, role, { [key]: bad });
    assert.match(text, new RegExp(`The ${kind} could not be read, so a setting may be missing here\\.`), `${key} ${role}`); assert.doesNotMatch(text, /No setting has those words/);
  }
  assert.match(await find("skill", "agent", { triggers: { unreadable: "EACCES" } }), /This search found nothing .*The automations could not be read.*For an agent/);
  assert.doesNotMatch(await find("skill", "agent", { projects: { unreadable: "EACCES" } }), /projects could not be read/, "an agent's search does not look there");
  assert.match(await find("zebra", "operator", { projects: { missing: true }, scopedLimits: { unset: true } }), /No setting has those words/, "a file that is not there holds none");
});

test("one file or one machine that was not read is said on its line of Settings, never drawn as none", async () => {
  const con = async (over) => said(await settingsWhole(over), "p-wsec-con");
  assert.match(await con({ snapshot: { ...snapshot(), triggers: { unreadable: "EACCES" } }, change: (d) => { d.triggers = { unreadable: "EACCES" }; } }), /which automations listen could not be read/);
  assert.doesNotMatch(await con({ snapshot: { ...snapshot(), triggers: { unreadable: "EACCES" } }, change: (d) => { d.triggers = { unreadable: "EACCES" }; } }), /no automation listens/);
  const part = async (rows) => con({ change: (c) => { c.subscriptionAuth = { ...c.subscriptionAuth, state: "partial", partial: true, missing: true, connections: c.subscriptionAuth.connections.slice(0, rows) }; } });
  assert.match(await part(0), /Subscriptions not every machine's logins could be read/); assert.doesNotMatch(await part(0), /no login yet/);
  assert.match(await part(1), /Subscriptions 1 login of 1 provider, and not all could be read/); assert.doesNotMatch(await part(1), /not all could be read works/);
});

test("a search says that a project has no bundle where the automations were read and hold none", async () => {
  const find = async (triggers) => rows(await settingsWhole({ snapshot: { ...snapshot(), triggers } }, { query: "q=secret%20bundle" })).join(" ");
  assert.match(await find({ triggers: [] }), /Secret bundle, web .*none/); assert.match(await find({ unreadable: "EACCES" }), /Secret bundle, web .*not known/);
});

test("no backup is said of every machine only where every machine was read, and which automations listen is a file's to say", async () => {
  const empty = { dir: true, backups: [], last: null }, safe = async (over) => said(await settingsWhole({ snapshot: { ...snapshot(), ...over } }, { backups: { mini1: empty, build3: empty } }), "p-wsec-safe");
  assert.match(await safe({}), /Backup none yet/);
  for (const over of [{ hostBudgets: [], queue: { fleetDegraded: "registry" }, hostsReadAt: null }, { queue: { registryReadInPart: true } }]) assert.match(await safe(over), /Backup none that is known; not every machine could be read/);
});

test("the rest of Settings and the audit line say what was read, and that alone", async () => {
  const rest = async (over) => said(await settingsWhole(over), "p-wsec-rest"), asked = (read) => ({ change: (_, reads) => { const env = reads.environment; reads.environment = (o) => read(env(o)); } });
  assert.match(await rest({}), /9 hosts for all/);
  assert.match(await rest(asked(() => ({ unreadable: true }))), /Reach per machine whether jobs are held to the list could not be read/);
  const safe = async (audit) => said(await settingsWhole({ deps: { audit: audit.audit, auditVerify: audit.auditVerify } }), "p-wsec-safe"), log = auditLog(43);
  assert.match(await safe(log), /Audit log 43 changes this week/);
  const lost = await safe({ ...log, audit: async () => { throw new Error("EACCES"); } }); assert.doesNotMatch(lost, /no change this week/); assert.match(lost, /Audit log .*could not be/);
  const damaged = await safe({ audit: async () => ({ rows: [], positions: [], next: null, unreadable: "EACCES" }), auditVerify: auditLog(3, { broken: true }).auditVerify });
  assert.match(damaged, /what changed could not be read a row is damaged/, "and the worse fact is not hidden");
});
