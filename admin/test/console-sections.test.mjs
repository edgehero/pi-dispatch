import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { automationsOf } from "../src/console/panels/automation.mjs";
import { automationsList, automationsLook } from "../src/console/panels/automations-calm.mjs";
import { triggerListOf } from "../src/trigger-list.mjs";
import { overviewYou } from "../src/console/panels/project-overview.mjs";
import { projectsList, projectsRest } from "../src/console/panels/projects.mjs";
import { projectTabs, sectionTabs } from "../src/console/panels/section-tabs.mjs";
import { runsTableModel } from "../src/console/panels/runs.mjs";

// Issue #1259: the eight sections' tab rows, Projects and Automation's All; since issue #1359 the Automations list.

const text = (h) => String(h ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const view = (snapshot, more = {}, role = "operator") => ({ role, page: more.page ?? "automation", data: { snapshot, ...(more.data ?? {}) }, query: more.query ?? {} });
const NOW = Date.UTC(2026, 9, 8, 15, 39);
/** The Automations list's view of a snapshot: its rules through the Triggers list's own reader, as the page reads them. */
const listView = (snapshot, more = {}, role = "operator") => view(snapshot, { ...more, data: { triggerList: triggerListOf({ snapshot, now: NOW }), ...(more.data ?? {}) } }, role);

test("a section's row leaves an operator's tab out of a viewer's, and a project's row names its project", () => {
  const settings = (role) => [...String(sectionTabs({ role, page: "secrets" }, "settings")).matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(settings("operator"), ["/settings", "/settings/defaults", "/settings/notifications", "/settings/integrations", "/settings/connections", "/settings/secrets", "/settings/access", "/settings/credentials", "/settings/updates", "/settings/audit", "/settings/backup"]);
  assert.deepEqual(settings("viewer"), ["/settings", "/settings/defaults", "/settings/notifications", "/settings/integrations", "/settings/connections", "/settings/secrets", "/settings/access", "/settings/credentials", "/settings/updates", "/settings/backup"]);
  assert.ok(!String(sectionTabs({ role: "viewer", page: "runs" }, "runs")).includes("/runs/sandboxes"), "Sandboxes is an operator's");
  assert.match(String(sectionTabs({ role: "operator", page: "automation-map" }, "automation")), /href="\/automation\/map" aria-current="page"/);
  assert.match(String(projectTabs({ page: "project-runs", query: { id: "billing" } })), /href="\/projects\/billing\/runs" aria-current="page"/);
  assert.equal(projectTabs({ page: "project-home", query: {} }), null, "no project, no row");
});

test("the Automations list draws a merge grant and the dispatchers under Learning, folded with how they stand (#1359)", () => {
  const v = listView({ triggers: { triggers: [{ index: 0, type: "cron", id: "nightly", pattern: "0 3 * * *", flow: "fix", mergeGrant: { mode: "shadow" } }, { index: 1, type: "label", forge: "github", any: ["pi:fix"], flow: "fix" }] }, residents: { rows: [] } }, { data: { dispatchers: { list: { rows: [{ id: "d1", mode: "shadow", paused: { at: 1 } }, { id: "d2", mode: "shadow" }] } } } });
  assert.deepEqual(automationsOf(v).rows.map((r) => [r.kind, r.group]), [["rule", "schedule"], ["rule", "forge:github"], ["dispatcher", "learning"], ["dispatcher", "learning"], ["merge", "learning"]]);
  assert.match(text(automationsList(v)), /All 5 .*On the forge 1 On a schedule 1 Learning 3 /, "a kind with none has no filter");
  assert.match(text(automationsList(v)), /fix \(Trigger 1\), merging Once checks pass, the worker would merge its changes\. Mode shadow Open Merging .*Shadow/);
});

test("the Automations list strikes a one-shot that has run, says Spent and offers Arm again, where it said on (#1359)", () => {
  const once = { type: "issue", forge: "github", action: ["closed"], number: 40, once: true, flow: "fix" };
  const v = listView({ triggers: { triggers: [{ index: 0, ...once, disarmed: { at: "2026-12-01T00:00:00.000Z", jobId: "gh-40a1" } }, { index: 1, ...once }] }, residents: { rows: [] } }, { data: { triggerDigests: { 0: "a".repeat(64), 1: "b".repeat(64) } } });
  assert.deepEqual(automationsOf(v).rows.map((r) => r.state.word ?? (r.state.on ? "on" : "off")), ["Spent", "on"]);
  const list = String(automationsList(v));
  assert.equal([...list.matchAll(/<li class="au--off">/g)].length, 1);
  assert.equal([...list.matchAll(/aria-label="It ran once"/g)].length, 1, "a mark where its switch stood");
  assert.match(list, /data-action="trigger-arm"/, "an operator arms it again from the list");
});

test("the Automations list says what it could not read, never none, and a triggers file that does not exist holds no rule (#1359)", () => {
  const v = listView({ triggers: { unreadable: "EACCES" }, residents: null }, { data: { dispatchers: { unavailable: true } } });
  const said = text(automationsList(v));
  assert.match(text(automationsLook(v)), /The triggers file could not be read The rules on the forge, on a schedule and watching are not shown, and the counts say at least\. The triggers file cannot be read \(EACCES\)\. Each service goes on with its last good copy\./);
  assert.match(said, /The always-on automations could not be read\. Not known: the list may lack some of them, and their count says not known, never 0\./);
  assert.match(said, /The learning automations could not be read/);
  assert.doesNotMatch(said, /Nothing starts on its own/);
  assert.match(text(automationsList(v)), /All Needs you On the forge On a schedule Always on Watching Learning/, "a kind not read has no count, never 0, and All has none then");
  const refused = listView({ triggers: { invalid: "triggers file is not valid JSON" }, residents: { state: "none", rows: [] } }, { data: { dispatchers: { list: { rows: [] } } } });
  assert.match(text(automationsLook(refused)), /The triggers file does not load/);
  // A triggers file that does not exist holds no rule: that is none, and said as none.
  const none = listView({ triggers: { missing: true }, residents: { state: "none", rows: [] } }, { data: { dispatchers: { list: { rows: [] } } } });
  assert.match(text(automationsList(none)), /Nothing starts on its own\. No rule, no always-on automation and no dispatcher yet\./);
  assert.notEqual(automationsList(view(null)), null);
});

test("Projects says a parked read that failed and a waiting read cut short as such, never a bare count", () => {
  const s = { projects: { projects: [{ id: "billing", members: ["github:acme/billing"] }] }, parked: [], parkedUnreachable: "down", waiting: { rows: [{ project: "billing" }], truncated: true } };
  assert.match(text(projectsList(view(s))), /billing not known not known The requests that wait could not be read, so how many there are is not known\./);
  assert.match(text(projectsRest(view({ ...s, waiting: { rows: [{}], truncated: true } }))), /At least 1 job in line of no project/);
  assert.match(text(projectsRest(view({ ...s, waiting: null }))), /How many jobs are in line is not known/);
  assert.match(text(overviewYou({ ...view(s, { query: { id: "billing" } }), page: "project-home" })), /Nothing that could be read waits for a person\. The parked runs could not be read/);
  const whole = { ...s, parkedUnreachable: undefined, parked: [{ jobId: "gh-1", project: "billing", reason: "awaiting-input" }], waiting: { rows: [{ project: "billing" }] } };
  assert.match(text(projectsList(view(whole))), /Needs you billing not known 1 Not read/);
  assert.equal(projectsRest(view(whole)), null, "a job in line of a project is that project's own");
});

test("a project's runs page its runs on its own tab, and a project the file does not hold is the no-project 404", async () => {
  const page = { runs: [{ jobId: "gh-1", endedAt: "2026-10-08T10:00:00Z", outcome: "completed" }], next: 4 };
  const model = runsTableModel({ page: "project-runs", query: { id: "billing", filter: { project: "billing" }, before: 9 }, data: { runsPage: page } });
  assert.deepEqual(model.pager, { newer: "/projects/billing/runs#p-runs", older: "/projects/billing/runs?before=4#p-runs", newerLabel: "Newest" });
  // Issue #1792: narrowed by how they ended, it stays narrowed.
  const failed = { id: "billing", filter: { project: "billing", outcome: "failed" }, before: 9 };
  assert.deepEqual(runsTableModel({ page: "project-runs", query: failed, data: { runsPage: page } }).pager, { newer: "/projects/billing/runs?outcome=failed#p-runs", older: "/projects/billing/runs?outcome=failed&before=4#p-runs", newerLabel: "Newest" });
  assert.deepEqual({ ...parsePageQuery("project-runs", "id=billing&outcome=failed").query.filter }, { project: "billing", outcome: "failed" });
  assert.ok(parsePageQuery("project-runs", "id=billing&outcome=broken").refusal);
  const runs = runsTableModel({ page: "runs", query: { filter: { project: "billing" }, before: 9 }, data: { runsPage: page } });
  assert.equal(runs.pager.older, "/runs?project=billing&before=4#p-wrsn-all", "the Runs page keeps its own");
  const absent = await renderPage("project-runs", { query: { id: "nope", filter: { project: "nope" }, before: null }, session: { name: "ops", role: "operator" }, data: { now: 0, snapshot: { projects: { projects: [{ id: "billing", members: [] }] } }, runsPage: page } });
  assert.equal(absent.status, 404);
  const unread = await renderPage("project-runs", { query: { id: "nope", filter: { project: "nope" }, before: null }, session: { name: "ops", role: "operator" }, data: { now: 0, snapshot: { projects: { unreadable: "EACCES" } }, runsPage: page } });
  assert.equal(unread.status, 200, "a file that could not be read says nothing of the project");
});

test("Reload on a project's older runs stays on that page", async () => {
  const { pageQueryString } = await import("../src/console/pages.mjs");
  assert.equal(pageQueryString("project-runs", { id: "billing", filter: { project: "billing" }, before: 4 }), "id=billing&before=4");
  assert.equal(pageQueryString("project-runs", { id: "billing", filter: { project: "billing" }, before: null }), "id=billing");
  assert.equal(pageQueryString("project-runs", { id: "billing", filter: { project: "billing", outcome: "failed" }, before: null }), "id=billing&outcome=failed");
});
