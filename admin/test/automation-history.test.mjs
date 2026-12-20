/**
 * An automation's History tab (issue #1359 row 4, the WorkAutomationHistory card): each state its card draws, through the
 * console's own load and render over the Tasks board's December story (`automation-page-goldens.mjs`), and what its jobs get on
 * each machine as `trigger-machines-view.mjs` says it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { HISTORY_DRAW, drawHistory, historyHostLoads } from "./helpers/automation-page-goldens.mjs";
import { MACHINES_WORDS, triggerMachinesOf } from "../src/trigger-machines-view.mjs";
import { HISTORY_WORDS } from "../src/console/panels/automation-history.mjs";

/** A panel's markup in a drawn page, by its id, and its words. */
const panelOf = (page, id) => { const at = page.indexOf(`<section id="${id}" data-panel>`); return at < 0 ? "" : page.slice(at, page.indexOf("</section>", at)); };
const wordsOf = (markup) => markup.replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

test("its day is the sum of the runs it lists: started, completed, still asking a person, and what they paid", async () => {
  const page = await HISTORY_DRAW["automation-history.operator"]();
  const runs = panelOf(page, "p-wah-runs");
  const rows = [...runs.matchAll(/<tr><td>/g)].length;
  const paid = [...wordsOf(runs).matchAll(/\$(\d+\.\d\d)/g)].reduce((sum, m) => sum + Math.round(Number(m[1]) * 100), 0);
  const day = wordsOf(panelOf(page, "p-wah-day"));
  assert.match(day, new RegExp(`Last 24 hours ${rows} runs started`));
  assert.match(day, new RegExp(`Paid \\$${(paid / 100).toFixed(2)} `), `${day} against ${paid}`);
  assert.match(day, /Completed 3 finished Still open 1 asks you/);
  assert.match(wordsOf(runs), /All 5 in Runs/);
});

test("a viewer reads its runs, their outcomes and costs and what its jobs get, with no reason code, no title and no button", async () => {
  const op = await HISTORY_DRAW["automation-history.operator"]();
  const viewer = await HISTORY_DRAW["automation-history.viewer"]();
  assert.match(wordsOf(panelOf(op, "p-wah-runs")), /Finish the browser tests/);
  assert.match(panelOf(op, "p-wah-runs"), /class="reason"/);
  const runs = panelOf(viewer, "p-wah-runs");
  assert.doesNotMatch(wordsOf(runs), /Finish the browser tests|Empty state when an export is empty/, "no title");
  assert.doesNotMatch(runs, /class="reason"/, "no reason's sentence");
  assert.match(wordsOf(runs), /\$4\.71/, "its cost");
  assert.match(wordsOf(panelOf(viewer, "p-wah-gets")), /mini2 differs/);
  assert.doesNotMatch(viewer, /data-action="automation-delete"|Change it|Ask each machine again|New task/, "no button");
  assert.equal(panelOf(viewer, "p-wah-delete").replace(/<section[^>]*>/, ""), "");
});

test("an agent token reads ids, outcomes, times and counts, and no row of what its jobs get", async () => {
  const page = await HISTORY_DRAW["automation-history-agent.viewer"]();
  const runs = wordsOf(panelOf(page, "p-wah-runs"));
  assert.match(runs, /gh-7b21 - awaiting-approval 33m ago -/);
  assert.doesNotMatch(runs, /web#415|Finish the browser tests|\$4\.71/);
  assert.match(wordsOf(panelOf(page, "p-wah-day")), /Last 24 hours 5 runs started .*Paid - not in an agent's read/);
  assert.equal(panelOf(page, "p-wah-gets").replace(/<section[^>]*>/, ""), "", "no table");
  assert.doesNotMatch(wordsOf(panelOf(page, "p-wah-line")), /web#433|New checkout tests/, "a job in line by its id");
});

test("a run history that was not read is not known, never none, and the jobs in line come from the queue and stay", async () => {
  const page = await HISTORY_DRAW["automation-history-unread.viewer"]();
  assert.match(wordsOf(panelOf(page, "p-wah-day")), /Last 24 hours Not known runs started/);
  assert.ok(wordsOf(panelOf(page, "p-wah-runs")).includes(HISTORY_WORDS.runsUnread));
  assert.doesNotMatch(wordsOf(page), /It never ran/);
  assert.match(wordsOf(panelOf(page, "p-wah-line")), /In line 1/);
});

test("a job in line a change already refuses is said with its word, and the card of the three words stands beside it", async () => {
  const page = await HISTORY_DRAW["automation-history-skew.operator"]();
  const line = wordsOf(panelOf(page, "p-wah-line"));
  assert.match(line, /would be refused now as trigger-skew \(run\.mcp\)/);
  assert.match(line, /would be refused now as wait-skew \(its wait conditions\)/);
  assert.match(line, /would be refused now as model-selection-policy-changed \(its model pool\)/);
  assert.match(wordsOf(panelOf(page, "p-wah-before")), /trigger-skew .* wait-skew .* model-selection-policy-changed .* 3 jobs are in line: gh-d4f0, gh-e1a2, gh-f3b4\./);
  // With nothing in line, a change refuses nothing, and the card is not drawn.
  assert.equal(panelOf(await HISTORY_DRAW["automation-history-never.operator"](), "p-wah-before").replace(/<section[^>]*>/, ""), "");
});

test("a schedule: its pattern in its machines' zone, the machine with its folder, its next fires, and Fire now with Run after", async () => {
  const page = await HISTORY_DRAW["automation-history-schedule.operator"]();
  const schedule = wordsOf(panelOf(page, "p-wah-schedule"));
  assert.match(schedule, /Pattern 0 4 \* \* \* , in the machines' time, Europe\/Amsterdam Runs on mini1, which has the folder \.\.\.\/site/);
  assert.match(schedule, /Then .*; .*Health On time/);
  assert.match(panelOf(page, "p-wah-fire-now"), /data-action="trigger-fire"[^]*name="after"/);
  assert.equal(panelOf(page, "p-wah-fire").replace(/<section[^>]*>/, ""), "", "a schedule has no Start it on an issue");
  // Served by another machine: no form here, and the tile names the work that brings it.
  const elsewhere = await HISTORY_DRAW["automation-history-elsewhere.operator"]();
  assert.doesNotMatch(elsewhere, /data-action="trigger-fire"/);
  assert.equal(panelOf(elsewhere, "p-wah-fire-now").replace(/<section[^>]*>/, ""), "", "Fire now is that machine's: no card of it here");
  assert.match(wordsOf(panelOf(elsewhere, "p-wah-elsewhere")), /With its folder on mini2 .*Start now on another machine's schedule .*#1359's part on other machines/);
  // Refused: the planner's own sentence, and no form.
  const refused = await HISTORY_DRAW["automation-history-fire-refused.operator"]();
  assert.match(wordsOf(panelOf(refused, "p-wah-fire-now")), /allowance of 6 starts an hour is used/);
  assert.doesNotMatch(panelOf(refused, "p-wah-fire-now"), /<form/);
});

test("a read-only console draws every row and no button", async () => {
  const page = await HISTORY_DRAW["automation-history-read-only.operator"]();
  assert.doesNotMatch(page, /data-action="(?:automation-delete|trigger-fire|trigger-arm)"/);
  assert.match(wordsOf(panelOf(page, "p-wah-gets")), /mini2 differs/);
  assert.match(wordsOf(panelOf(page, "p-wah-runs")), /gh-7b21/);
});

// ---- what its jobs get, on each machine -------------------------------------------------------------------------------------

const TRIGGER = Object.freeze({ index: 1, type: "label", forge: "github", runKind: "github", flow: "frontend-fix", mcp: ["sentry"], maxCostUsd: "5.00", flowBasis: null });
const HOSTS = Object.freeze([{ name: "mini1", backend: "local", blessed: true }, { name: "mini2", backend: "local", blessed: true }]);
const BUDGETS = Object.freeze([{ name: "mini1", credProviders: ["anthropic"] }, { name: "mini2", credProviders: ["anthropic"] }]);
const machines = (over = {}) => triggerMachinesOf({ trigger: TRIGGER, hosts: HOSTS, budgets: BUDGETS, hostLoads: historyHostLoads(), defaults: { provider: "anthropic", model: "claude-sonnet-5-5" }, ...over });
const rowOf = (m, key) => m.rows.find((r) => r.key === key);

test("a machine without a server the automation names would refuse its jobs, said first, with the worker's word", () => {
  const m = machines({ hostLoads: historyHostLoads({ sentryOnMini2: false }) });
  assert.deepEqual([m.line.kind, m.line.host, m.line.word], ["refuses", "mini2", "mcp-server-unknown"]);
  assert.equal(rowOf(m, "mcp").cells[1].mark, "refuses");
  assert.deepEqual(rowOf(m, "mcp").cells[1].says, ["not installed"]);
  // A machine that does not run its venue is refused the same way, by its own word.
  const venue = machines({ hosts: [HOSTS[0], { name: "mini2", backend: "local", blessed: false }] });
  assert.deepEqual([venue.line.kind, venue.line.word], ["refuses", "backend-unblessed"]);
});

test("a machine that differs is marked, a name one machine alone loads is only there, and the rest read the same", () => {
  const m = machines();
  assert.deepEqual([m.line.kind, m.line.host], ["differs", "mini2"]);
  assert.equal(rowOf(m, "image").cells[1].mark, "differs");
  assert.equal(rowOf(m, "image").cells[1].sub, MACHINES_WORDS.onlyHere);
  assert.equal(rowOf(m, "extensions").cells[0].sub, `git-guard: ${MACHINES_WORDS.onlyHere}`);
  assert.equal(rowOf(m, "mcp").cells[1].sub, MACHINES_WORDS.same);
  // The same everywhere: the line says so, with every machine named.
  const loads = historyHostLoads();
  const alike = { more: 0, hosts: loads.hosts.map((row) => ({ ...row, image: "pi-job:5.7.3", piVersion: "1.9.0", extensions: [] })) };
  assert.deepEqual([machines({ hostLoads: alike }).line.kind, machines({ hostLoads: alike }).line.says.join("")], ["same", `${MACHINES_WORDS.sameOn} mini1 and mini2`]);
});

test("a machine whose doctor run says nothing of these jobs is unknown in every row it would answer, and never the same", () => {
  const loads = historyHostLoads();
  const silent = { more: 0, hosts: [loads.hosts[0], { name: "mini2", state: "unknown", why: "absent", image: "pi-job:5.7.3" }] };
  const m = machines({ hostLoads: silent });
  for (const key of ["skill", "extensions", "mcp", "tools"]) assert.equal(rowOf(m, key).cells[1].unknown, true, key);
  // What doctor answers is never the same from a machine that said nothing; its venue and image are the registry's, which it beats.
  assert.ok(m.rows.filter((r) => ["skill", "extensions", "mcp", "tools"].includes(r.key)).every((r) => r.cells[1].sub !== MACHINES_WORDS.same), "never the same");
  assert.equal(m.line.kind, "one");
  assert.match(m.line.says.join(""), /mini1 is the only machine that says; not known on mini2/);
  // A flow doctor found nowhere is the line's, before a difference.
  const lacking = { more: 0, hosts: loads.hosts.map((row) => ({ ...row, image: "pi-job:5.7.3", piVersion: "1.9.0", flows: [{ trigger: 1, flow: "frontend-fix", tier: "none", package: null, repo: "absent" }] })) };
  assert.equal(machines({ hostLoads: lacking }).line.kind, "lacks");
});
