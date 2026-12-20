// One automation's own page (issue #1359, the WorkAutomation card), drawn by the console's own load and renderer over the card's
// story (`helpers/automation-page-goldens.mjs`): what is its, who presses what, and what each role's copy keeps.
import assert from "node:assert/strict";
import { test } from "node:test";
import { drawAutomation } from "./helpers/automation-page-goldens.mjs";
import { automationPageTabs } from "../src/console/panels/section-tabs.mjs";
import { automationCardKeep } from "../src/console/panels/automation-page.mjs";

/** The markup of the section `id`, its own nested sections kept whole. */
function panelOf(page, id) {
  const open = `<section id="${id}" data-panel>`;
  const at = page.indexOf(open);
  if (at < 0) return null;
  let depth = 1;
  const re = /<section\b|<\/section>/g;
  re.lastIndex = at + open.length;
  for (let m = re.exec(page); m !== null; m = re.exec(page)) {
    depth += m[0] === "</section>" ? -1 : 1;
    if (depth === 0) return page.slice(at + open.length, m.index);
  }
  return null;
}
const wordsOf = (markup) => String(markup ?? "").replace(/<details class="wf-tip"[^]*?<\/details>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
const headOf = (page) => /<div class="wf-head__end">([^]*?)<\/div><\/div>/.exec(page)?.[1] ?? "";

test("the head's switch is a person's: On applies at once with an Undo, Off previews switching it on; a viewer, an agent token and a read-only console read the word", async () => {
  const on = headOf(await drawAutomation());
  assert.match(on, /<form class="act" data-action="trigger-off" data-at-once autocomplete="off">/);
  assert.match(on, /role="switch" aria-checked="true" aria-label="On: Fix frontend issues"/);
  const off = headOf(await drawAutomation({ file: { off: true } }));
  assert.match(off, /<form class="act" data-action="trigger-on" autocomplete="off">/, "turning it on is a preview: what came meanwhile, and what a run may cost");
  assert.doesNotMatch(off, /data-at-once/);
  for (const [who, page] of [["a viewer", await drawAutomation({ role: "viewer" })], ["an agent token", await drawAutomation({ role: "agent" })], ["a read-only console", await drawAutomation({ readOnly: true })]]) {
    const head = headOf(page);
    assert.doesNotMatch(head, /data-action=/, `${who}: no switch`);
    assert.match(wordsOf(head), /\bOn\b/, `${who}: reads On`);
  }
});

test("Needs you on an automation's page is its own: the requests of its runs, never another automation's (#1462)", async () => {
  const you = wordsOf(panelOf(await drawAutomation(), "p-wat-you"));
  assert.match(you, /web#415/, "the approval its run gh-7b21 asked");
  for (const other of ["api#131", "docs#88", "billing#260"]) assert.ok(!you.includes(other), `${other} is another automation's`);
  assert.match(you, /^ Needs you 1, from its tasks/);
  // The comment rule has run nothing the history holds: it has no Needs you card at all.
  assert.equal(panelOf(await drawAutomation({ index: 2 }), "p-wat-you"), "");
});

test("its Tasks tab keeps the tasks its runs worked on, and a task whose last run had another flow at its row is another automation's", async () => {
  const tasks = wordsOf(panelOf(await drawAutomation({ page: "trigger-tasks" }), "p-wat-tasks"));
  for (const mine of ["web#415", "web#516"]) assert.ok(tasks.includes(mine), mine);
  // Every task of the board story ran at row 2 with the flow fix; Fix frontend issues runs frontend-fix.
  for (const other of ["api#165", "api#131", "api#168", "web#521"]) assert.ok(!tasks.includes(other), `${other}: its last run was fix, not frontend-fix`);
  // The rule itself, on a card whose last run the history no longer holds.
  const t = { index: 1, type: "label", forge: "github", flow: "frontend-fix" };
  const keep = automationCardKeep({ data: { snapshot: { recordDetails: new Map(), runs: [] }, triggerDetail: { history: [], queued: [] } } }, t);
  const card = (flow, forge = "github") => ({ item: `${forge}:acme/web#1`, last: { runId: "gh-gone", flow, triggerIndex: 1 } });
  assert.deepEqual([keep(card("frontend-fix")), keep(card("fix")), keep(card("frontend-fix", "gitlab")), keep({ item: "github:acme/web#2", last: null })], [true, false, false, false]);
});

test("What applies is one closed line while nothing holds a job, and opens at the bound that holds or refuses one; a bound not read is never free", async () => {
  const clear = panelOf(await drawAutomation(), "p-wat-applies");
  assert.match(clear, /<details class="wf-fold"><summary>[^]*?Nothing holds a job now[^]*?<span>17 limits apply<\/span>/);
  assert.doesNotMatch(clear, /wt__hold|<details class="wf-fold" open/);
  const held = panelOf(await drawAutomation({ state: { quiet: true } }), "p-wat-applies");
  assert.match(held, /<details class="wf-fold" open>/);
  assert.equal([...held.matchAll(/class="wt__hold tone-attention"/g)].length, 1, "the one row that holds, marked");
  assert.match(wordsOf(held), /Quiet hours hold a job until 2026-10-08 18:00 UTC[^]*The other 14 not reached Checked again when this one lets a job through\./);
  assert.match(wordsOf(panelOf(await drawAutomation({ state: { proxy: "fail" } }), "p-wat-applies")), /May reach would refuse a job/);
  const unread = wordsOf(panelOf(await drawAutomation({ role: "viewer", state: { unread: true } }), "p-wat-applies"));
  assert.match(unread, /7 limits could not be read/);
  assert.doesNotMatch(unread, /Nothing holds a job now/);
  // An agent token reads the same rows, in its groups, from its own copy of the page.
  assert.match(wordsOf(panelOf(await drawAutomation({ role: "agent" }), "p-wat-applies")), /Nothing holds a job now 17 limits apply When it may run/);
});

test("every tab keeps the run that sent a person here, and Edit is Settings to whoever cannot change it", () => {
  const tabs = (role, readOnly = false) => String(automationPageTabs({ page: "trigger-merging", role, readOnly, query: { index: 1, becauseRun: "gh-7b21" } }));
  const operator = tabs("operator");
  for (const path of ["/automation/triggers/2?becauseRun=gh-7b21", "/automation/triggers/2/tasks?becauseRun=gh-7b21", "/automation/triggers/2/edit?becauseRun=gh-7b21", "/automation/triggers/2/merging?becauseRun=gh-7b21", "/automation/triggers/2/history?becauseRun=gh-7b21"]) assert.ok(operator.includes(`href="${path}"`), path);
  assert.match(wordsOf(operator), /Overview Tasks Edit Merging History/);
  for (const [role, readOnly] of [["viewer", false], ["agent", false], ["operator", true]]) assert.match(wordsOf(tabs(role, readOnly)), /Overview Tasks Settings Merging History/, `${role}${readOnly ? " on a read-only console" : ""}`);
});

test("the Merging tab: an agent token reads the grant's mode and the gate's counts and sets nothing; a person is offered Turn shadow off, and the stop", async () => {
  const agent = await drawAutomation({ page: "trigger-merging", role: "agent" });
  assert.match(wordsOf(panelOf(agent, "p-wat-grant")), /Mode In shadow Covers label/);
  assert.doesNotMatch(agent, /data-action="merge-grant-on"|data-action="merge-gate-stop"|data-action="merge-gate-resume"/);
  assert.doesNotMatch(panelOf(agent, "p-wat-decisions"), /<table/, "its copy keeps no reason and no person's verdict, so no row");
  const operator = await drawAutomation({ page: "trigger-merging" });
  assert.match(panelOf(operator, "p-wat-grant"), /data-action="merge-grant-on"/);
  assert.match(panelOf(operator, "p-wat-stop"), /data-action="merge-gate-stop"/);
  const stopped = await drawAutomation({ page: "trigger-merging", merging: { stopped: true } });
  assert.match(panelOf(stopped, "p-wat-stop"), /data-action="merge-gate-resume"/);
  assert.doesNotMatch(await drawAutomation({ page: "trigger-merging", role: "viewer" }), /data-action="merge-/);
});
