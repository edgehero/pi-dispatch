import assert from "node:assert/strict";
import { test } from "node:test";
import { renderPage } from "../src/console/pages.mjs";
import { automationAll, automationHeld, automationKinds, automationRows } from "../src/console/panels/automation.mjs";
import { projectsList, projectsStuck, projectWaiting } from "../src/console/panels/projects.mjs";
import { projectTabs, sectionTabs } from "../src/console/panels/section-tabs.mjs";
import { runsTableModel } from "../src/console/panels/runs.mjs";

// Issue #1259: the eight sections' tab rows, Projects and Automation's All.

const text = (h) => String(h ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const view = (snapshot, more = {}, role = "operator") => ({ role, page: more.page ?? "automation", data: { snapshot, ...(more.data ?? {}) }, query: more.query ?? {} });

test("a section's row leaves an operator's tab out of a viewer's, and a project's row names its project", () => {
  const settings = (role) => [...String(sectionTabs({ role, page: "secrets" }, "settings")).matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(settings("operator"), ["/settings/secrets", "/settings/connections", "/settings/access", "/settings/audit", "/settings/updates"]);
  assert.deepEqual(settings("viewer"), ["/settings/secrets", "/settings/connections", "/settings/access", "/settings/updates"]);
  assert.ok(!String(sectionTabs({ role: "viewer", page: "runs" }, "runs")).includes("/runs/sandboxes"), "Sandboxes is an operator's");
  assert.match(String(sectionTabs({ role: "operator", page: "watch-board" }, "automation")), /href="\/automation\/watch" aria-current="page"/, "a board counts as Watch");
  assert.match(String(projectTabs({ page: "project-runs", query: { id: "billing" } })), /href="\/projects\/billing\/runs" aria-current="page"/);
  assert.equal(projectTabs({ page: "project-home", query: {} }), null, "no project, no row");
});

test("Automation's All names a merge grant and a paused dispatcher as such, and counts what is in shadow and paused", () => {
  const v = view({ triggers: { triggers: [{ index: 0, type: "cron", id: "nightly", pattern: "0 3 * * *", flow: "fix", mergeGrant: { mode: "shadow" } }, { index: 1, type: "label", forge: "github", any: ["pi:fix"], flow: "fix" }] }, residents: { rows: [] } }, { data: { dispatchers: { list: { rows: [{ id: "d1", mode: "shadow", paused: { at: 1 } }, { id: "d2", mode: "shadow" }] } } } });
  assert.deepEqual(automationRows(v).rows.map((r) => [r.kind, r.state]), [["merge", "merges in shadow mode"], ["trigger", "on"], ["dispatcher", "paused"], ["dispatcher", "shadow mode"]]);
  assert.match(text(automationKinds(v)), /Merge grants 1 /);
  assert.match(text(automationHeld(v)), /2 in shadow .* 1 paused\./);
});

test("Automation's All says a one-shot that has run is spent, where it said on (#1359)", () => {
  const once = { type: "issue", forge: "github", action: ["closed"], number: 40, once: true, flow: "fix" };
  const v = view({ triggers: { triggers: [{ index: 0, ...once, disarmed: { at: "2026-12-01T00:00:00.000Z" } }, { index: 1, ...once }] }, residents: { rows: [] } });
  assert.deepEqual(automationRows(v).rows.map((r) => r.state), ["spent", "on"]);
});

test("Automation's All says what it could not read, never none", () => {
  const v = view({ triggers: { unreadable: "EACCES" }, residents: null }, { data: { dispatchers: { unavailable: true } } });
  assert.match(text(automationAll(v)), /Not known: the triggers and the residents and the dispatchers could not be read/);
  assert.doesNotMatch(text(automationAll(v)), /Nothing starts work on its own/);
  assert.match(text(automationKinds(v)), /Triggers not known Watch rules not known Merge grants not known Residents not known Dispatchers not known/);
  // A triggers file that does not exist holds no rule: that is none, and said as none.
  const none = view({ triggers: { missing: true }, residents: { state: "none", rows: [] } }, { data: { dispatchers: { list: { rows: [] } } } });
  assert.match(text(automationAll(none)), /Nothing starts work on its own/);
  assert.equal(automationAll(view(null)) !== null, true);
});

test("Projects says a parked read that failed and a waiting read cut short as such, never a bare count", () => {
  const s = { projects: { projects: [{ id: "billing", members: ["github:acme/billing"] }] }, parked: [], parkedUnreachable: "down", waiting: { rows: [{ project: "billing" }], truncated: true } };
  assert.match(text(projectsList(view(s))), /billing - 1 member not known at least 1/);
  assert.match(text(projectsStuck(view(s))), /Parked not known In line at least 1 Parked with no project not known/);
  assert.match(text(projectWaiting(view(s, { query: { id: "billing" } }))), /Not known: the parked runs could not be read/);
  const whole = { ...s, parkedUnreachable: undefined, parked: [{ jobId: "gh-1", project: "billing", reason: "awaiting-input" }], waiting: { rows: [{ project: "billing" }] } };
  assert.match(text(projectsList(view(whole))), /billing - 1 member 1 1/);
});

test("a project's runs page its runs on its own tab, and a project the file does not hold is the no-project 404", async () => {
  const page = { runs: [{ jobId: "gh-1", endedAt: "2026-10-08T10:00:00Z", outcome: "completed" }], next: 4 };
  const model = runsTableModel({ page: "project-runs", query: { id: "billing", filter: { project: "billing" }, before: 9 }, data: { runsPage: page } });
  assert.deepEqual(model.pager, { newer: "/projects/billing/runs", older: "/projects/billing/runs?before=4", newerLabel: "Newest" });
  const runs = runsTableModel({ page: "runs", query: { filter: { project: "billing" }, before: 9 }, data: { runsPage: page } });
  assert.equal(runs.pager.older, "/runs?project=billing&before=4", "the Runs page keeps its own");
  const absent = await renderPage("project-runs", { query: { id: "nope", filter: { project: "nope" }, before: null }, session: { name: "ops", role: "operator" }, data: { now: 0, snapshot: { projects: { projects: [{ id: "billing", members: [] }] } }, runsPage: page } });
  assert.equal(absent.status, 404);
  const unread = await renderPage("project-runs", { query: { id: "nope", filter: { project: "nope" }, before: null }, session: { name: "ops", role: "operator" }, data: { now: 0, snapshot: { projects: { unreadable: "EACCES" } }, runsPage: page } });
  assert.equal(unread.status, 200, "a file that could not be read says nothing of the project");
});

test("Reload on a project's older runs stays on that page", async () => {
  const { pageQueryString } = await import("../src/console/pages.mjs");
  assert.equal(pageQueryString("project-runs", { id: "billing", filter: { project: "billing" }, before: 4 }), "id=billing&before=4");
  assert.equal(pageQueryString("project-runs", { id: "billing", filter: { project: "billing" }, before: null }), "id=billing");
});
