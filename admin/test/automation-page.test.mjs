// One automation's own page (issue #1359, the WorkAutomation card), drawn by the console's own load and renderer over the card's
// story (`helpers/automation-page-goldens.mjs`): what is its, who presses what, and what each role's copy keeps.
import assert from "node:assert/strict";
import { test } from "node:test";
import { lineOf } from "./helpers/edit-lines.mjs";
import { drawAutomation } from "./helpers/automation-page-goldens.mjs";
import { automationPageTabs } from "../src/console/panels/section-tabs.mjs";
import { readFileSync } from "node:fs";
import { automationState } from "../src/console/panels/automation-calm.mjs";
import { appliesBody, automationCardKeep } from "../src/console/panels/automation-page.mjs";
import { mergingDid, mergingRest, mergingStates } from "../src/console/panels/merging-calm.mjs";
import { AUTOMATION_SESSION_DAYS } from "../src/console/panels/automation-fields.mjs";
import { ruleSentence } from "../src/console/panels/automation.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { openedPart } from "./helpers/opened-part.mjs";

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
  const you = wordsOf(panelOf(await drawAutomation(), "p-wa1c-you"));
  assert.match(you, /Raise this task's limit from \$5\.00 to \$8\.00.*Approve \$8\.00/, "the approval its run gh-7b21 asked");
  for (const other of ["api#131", "docs#88", "billing#260"]) assert.ok(!you.includes(other), `${other} is another automation's`);
  assert.match(you, /^ Needs you/);
  // The comment rule has run nothing the history holds: it has no Needs you card at all.
  assert.equal(panelOf(await drawAutomation({ index: 2 }), "p-wa1c-you"), "");
});

test("its Tasks tab keeps the tasks its runs worked on, and a task whose last run had another flow at its row is another automation's", async () => {
  const tasks = wordsOf(panelOf(await drawAutomation({ page: "trigger-tasks" }), "p-wa1-tasks"));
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
  const clear = openedPart(await drawAutomation(), "wa1c-applies");
  assert.match(clear, /^<details class="cl-o" id="wa1c-applies"><summary>[^]*?nothing holds a job now[^]*?Nothing holds a job now\. 17 limits apply\./);
  assert.doesNotMatch(clear, /wt__hold|<details[^>]* open/);
  const held = openedPart(await drawAutomation({ state: { quiet: true } }), "wa1c-applies");
  assert.match(wordsOf(held), /What applies to its jobs Quiet hours hold a job/, "its line says so before it is opened");
  assert.equal([...held.matchAll(/class="wt__hold tone-attention"/g)].length, 1, "the one row that holds, marked");
  assert.match(wordsOf(held), /Quiet hours hold a job until 2026-10-08 18:00 UTC[^]*The other 14 not reached Checked again when this one lets a job through\./);
  assert.match(wordsOf(openedPart(await drawAutomation({ state: { proxy: "fail" } }), "wa1c-applies")), /May reach would refuse a job/);
  const unread = wordsOf(openedPart(await drawAutomation({ role: "viewer", state: { unread: true } }), "wa1c-applies"));
  assert.match(unread, /7 limits could not be read/);
  assert.doesNotMatch(unread, /[Nn]othing holds a job now/);
  // An agent token reads the same rows, in its groups, from its own copy of the page.
  assert.match(wordsOf(openedPart(await drawAutomation({ role: "agent" }), "wa1c-applies")), /Nothing holds a job now\. 17 limits apply\. .*When it may run/);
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
  assert.match(wordsOf(panelOf(agent, "p-wmgc-may")), /Mode In shadow Covers label/);
  assert.doesNotMatch(agent, /data-action="merge-grant-on"|data-action="merge-gate-stop"|data-action="merge-gate-resume"/);
  assert.doesNotMatch(panelOf(agent, "p-wmgc-did"), /<table/, "its copy keeps no reason and no person's verdict, so no row");
  const operator = await drawAutomation({ page: "trigger-merging" });
  // Turning shadow off stands on each class's own line, beside its record (issue #1315).
  assert.match(panelOf(operator, "p-wmgc-may"), /data-action="merge-grant-on"/);
  assert.doesNotMatch(panelOf(operator, "p-wmgc-rest"), /data-action="merge-grant-on"/);
  assert.match(panelOf(operator, "p-wmgc-floor"), /data-action="merge-floor-add"/);
  assert.match(headOf(operator), /data-action="merge-gate-stop"/);
  const stopped = await drawAutomation({ page: "trigger-merging", merging: { stopped: true } });
  assert.match(panelOf(stopped, "p-wmgc-states"), /data-action="merge-gate-resume"/);
  assert.doesNotMatch(headOf(stopped), /data-action="merge-gate-stop"/, "what is stopped is not offered to be stopped");
  assert.doesNotMatch(await drawAutomation({ page: "trigger-merging", role: "viewer" }), /data-action="merge-/);
});

test("an agent token reads which items and tasks are this automation's, judged before its copy was made, and never at a repository", async () => {
  // Its copy keeps no run record: the load hands it the ids of its runs and the tasks it keeps (`automationRunsOf`).
  const overview = await drawAutomation({ role: "agent" });
  assert.match(wordsOf(panelOf(overview, "p-wa1c-you")), /Needs a person .*Its tasks ! web .*Approval, web#415 Details/);
  const tasks = wordsOf(panelOf(await drawAutomation({ role: "agent", page: "trigger-tasks" }), "p-wa1-tasks"));
  assert.ok(tasks.includes("web#415") && tasks.includes("web#516") && !tasks.includes("api#165"), tasks.slice(0, 300));
  // What applies is judged for no repository: the copy names none a run worked in.
  assert.doesNotMatch(wordsOf(openedPart(overview, "wa1c-applies")), /acme\/web/);
  assert.match(wordsOf(openedPart(await drawAutomation(), "wa1c-applies")), /acme\/web on GitHub/, "a person's page judges it where it last ran");
});

test("What applies links a field of the automation's own to the card on its Edit or History tab that changes it, never to the page it is on", async () => {
  const links = [...openedPart(await drawAutomation(), "wa1c-applies").matchAll(/<a class="link" href="([^"]+)">Rule 2<\/a>/g)].map((m) => m[1]);
  assert.ok(links.length >= 4, links.join(" "));
  // Issue #1710: each field is a line of the Edit tab, which the address opens, and a one-shot's Arm again on History's `p-wahc-line`.
  for (const href of links) assert.match(href, /^\/automation\/triggers\/2\/(?:edit#(?:p-waec-top|wae-[a-z]+)|history#p-wahc-line)$/, href);
  assert.ok(["paid", "waits"].every((line) => links.includes(`/automation/triggers/2/edit#wae-${line}`)), links.join(" "));
});

test("the mark goes to the bound that holds a job, not to one that could not be read before it", () => {
  const row = (key, name, state, over = {}) => ({ key, group: "when", name, says: name, state, setIn: { label: "Fleet", page: "fleet" }, ...over });
  const applies = { rows: [row("queue", "Queue", "unknown"), row("windows", "Quiet hours", "holds", { until: Date.UTC(2026, 9, 8, 18) }), row("waits", "Waits for", "clear")], first: "windows", unread: ["queue"], depends: [], at: Date.UTC(2026, 9, 8, 15) };
  const card = String(appliesBody({ role: "operator", query: { index: 1 }, now: 0, data: { applies, triggerDetail: { trigger: { index: 1, type: "label" } } } }).body);
  assert.equal([...card.matchAll(/class="wt__hold tone-attention"><th scope="row">([^<]+)</g)].map((m) => m[1]).join(), "Quiet hours");
  assert.match(wordsOf(card), /Quiet hours hold a job until/);
});

test("Merging: the merge identity table is a GitHub grant's, an older doctor run is not in it, and its decisions not read are not none", () => {
  const grant = { mode: "shadow", from: ["label"], paths: ["docs/**"], maxFiles: 10, maxLines: 300 };
  const view = (forge, checks) => ({ role: "operator", readOnly: false, query: { index: 1 }, now: 0, data: { triggerGets: { pageDigest: "a".repeat(64) }, triggerDetail: { trigger: { index: 1, type: "label", forge, mergeGrant: grant } }, snapshot: { doctor: { hosts: [{ name: "mini1", checks }] } } } });
  const github = wordsOf(mergingRest(view("github", [])));
  assert.match(github, /Does each worker have a merge identity\? mini1 not in its last doctor run/);
  assert.match(wordsOf(mergingRest(view("github", [{ id: "merge.identity", level: "ok" }]))), /mini1 merge identity set/);
  assert.doesNotMatch(wordsOf(mergingRest(view("forgejo", [{ id: "merge.identity", level: "ok" }]))), /Does each worker have a merge identity|merge identity set/, "a Forgejo grant's token has no such line");
  // With no snapshot the gate's journal was not read: that is said, never that no run went through it.
  const unread = { role: "operator", query: { index: 1 }, now: 0, data: { snapshot: null, triggerGets: { trigger: { index: 1, type: "label", forge: "github", mergeGrant: grant } } } };
  assert.match(wordsOf(mergingDid(unread)), /could not be read/);
  assert.doesNotMatch(wordsOf(mergingDid(unread)), /No run of it has been through the gate yet/);
});

test("Resume merging is a person's: an agent token and a viewer read the stop and are offered nothing", () => {
  const stopped = (role) => String(mergingStates({ role, readOnly: false, query: { index: 1 }, now: 0, data: { mergeGateStop: { row: { by: "ops", at: 0 } }, triggerDetail: { trigger: { index: 1, type: "label" } }, snapshot: {} } }));
  assert.match(stopped("operator"), /data-action="merge-gate-resume"/);
  for (const role of ["agent", "viewer"]) {
    assert.doesNotMatch(stopped(role), /data-action=/, role);
    assert.match(wordsOf(stopped(role)), /All merging is stopped/, role);
  }
});

test("a schedule held by machines on other clocks says the clock, and offers no copy of a file that may not differ", () => {
  const t = { index: 0, type: "cron", id: "tidy-site", pattern: "0 4 * * *", folder: "/srv/site", flow: "tidy" };
  const view = (hosts) => ({ role: "operator", query: { index: 0 }, now: 0, data: { snapshot: { hostBudgets: hosts, doctorSelf: "mini1", schedulers: [{ key: "tidy-site" }], schedulersReadInPart: false }, triggerDetail: { trigger: t } } });
  // The worker's fingerprint takes in its clock: the same file on another clock is another fingerprint.
  const clock = wordsOf(automationState(view([{ name: "mini1", fpCron: "a", cronCount: 1, tz: "Europe/Amsterdam" }, { name: "mini2", fpCron: "b", cronCount: 1, tz: "UTC" }])));
  assert.match(clock, /mini2 reads it on another clock, UTC, where mini1 reads Europe\/Amsterdam/);
  assert.doesNotMatch(clock, /Copy the triggers file|triggers file has/);
  const file = wordsOf(automationState(view([{ name: "mini1", fpCron: "a", cronCount: 1, tz: "UTC" }, { name: "mini2", fpCron: "b", cronCount: 0, tz: "UTC" }])));
  assert.match(file, /mini2's triggers file has 0 schedules; mini1's has 1 schedule\.[^]*Copy the triggers file to mini2/);
});

test("No machine serves it is said only over a schedule list read whole", () => {
  const t = { index: 0, type: "cron", id: "tidy-site", pattern: "0 4 * * *", folder: "/srv/site", flow: "tidy" };
  const view = (snapshot) => ({ role: "operator", query: { index: 0 }, now: 0, data: { snapshot: { hostBudgets: [], schedulers: [], ...snapshot }, triggerDetail: { trigger: t, lastRuns: [] } } });
  assert.match(wordsOf(automationState(view({}))), /No machine serves it/);
  // One on a repository has no folder to name: it is said of it, word by word.
  const onRepo = { role: "operator", query: { index: 0 }, now: 0, data: { snapshot: { hostBudgets: [], schedulers: [] }, triggerDetail: { trigger: { index: 0, type: "cron", id: "docs", pattern: "0 4 * * *", repository: "acme/web", flow: "tidy" }, lastRuns: [] } } };
  assert.match(wordsOf(automationState(onRepo)), /No machine serves it It is on no machine that is up\. It never fires until one that serves it starts\./);
  for (const part of [{ schedulersReadInPart: true }, { schedulersUnread: true }]) assert.equal(automationState(view(part)), null, JSON.stringify(part));
});

test("a task whose last run the records hold as another automation's is not kept by its row", () => {
  const t = { index: 1, type: "label", forge: "github", flow: "frontend-fix", any: ["pi:frontend"] };
  const other = { jobId: "gh-other", kind: "github", target: "acme/web#9", flow: "frontend-fix", triggerIndex: 1, triggerType: "label", labels: ["pi:docs"] };
  const keep = automationCardKeep({ data: { snapshot: { recordDetails: new Map([["gh-other", other]]), runs: [] }, triggerDetail: { history: [], queued: [] } } }, { ...t, index: 3, flow: "frontend-fix" });
  assert.equal(keep({ item: "github:acme/web#9", last: { runId: "gh-other", flow: "frontend-fix", triggerIndex: 3 } }), false, "the record says whose it was; the row is not asked");
});

test("Came to you opens its Tasks tab kept to the tasks its follow-ups handed to a person, and the trust model names the session's days", async () => {
  assert.match(openedPart(await drawAutomation(), "wa1c-follow"), /<a class="link" href="\/automation\/triggers\/2\/tasks\?show=came">1<\/a>/);
  const came = wordsOf(panelOf(await drawAutomation({ page: "trigger-tasks", query: "show=came" }), "p-wa1-tasks"));
  assert.match(came, /None stands on the board now/, "none of its tasks on the board has its follow-ups stopped");
  // The worker's own default, which a test holds the page's words to.
  assert.match(readFileSync(new URL("../../worker/src/config.mjs", import.meta.url), "utf8"), new RegExp(`sessionsTtlDays: nonNegativeInt\\(env, "PI_SESSIONS_TTL_DAYS", ${AUTOMATION_SESSION_DAYS}\\)`));
  assert.match(wordsOf(await drawAutomation({ page: "trigger-edit" })), new RegExp(`It keeps its session the next run on the same issue goes on where the last one stopped, within ${AUTOMATION_SESSION_DAYS} days by default`));
});

test("a schedule's head says its time in its machines' zone on every tab of its page, not only on its Overview", async () => {
  for (const page of ["trigger", "trigger-tasks", "trigger-edit", "trigger-merging", "trigger-history"]) {
    const head = wordsOf(/<h1>[^]*?<\/nav>/.exec(await drawAutomation({ page, index: 0, state: { installed: true }, zone: { zone: "Europe/Amsterdam", hosts: ["mini2"] } }))?.[0]);
    assert.match(head, /Every night at 04:00 Europe\/Amsterdam , pi runs tidy in the folder/, page);
  }
});

test("an agent token's sentence says a command and a schedule as its copy keeps them: a command, never the deployment's flow, and a schedule, never unknown", () => {
  const copyOf = (entry) => agentReadProjection({ snapshot: { triggers: { triggers: [entry] } } }).snapshot.triggers.triggers[0];
  const label = copyOf({ index: 0, type: "label", any: ["pi:wf"], forge: "github", runKind: "github", command: "wf run" });
  assert.equal(label.hasCommand, true);
  assert.ok(!JSON.stringify(label).includes("wf run"), "never the command's words");
  assert.equal(wordsOf(ruleSentence(label)), "When an issue is labelled, pi runs a command.");
  const schedule = copyOf({ index: 1, type: "cron", id: "nightly", pattern: "0 3 * * *", runKind: "local", folder: "/srv/site", command: "tidy.sh" });
  assert.match(wordsOf(ruleSentence(schedule)), /^On a schedule, pi runs a command in the folder /);
  assert.doesNotMatch(wordsOf(ruleSentence(schedule)), /unknown|flow/);
  // A person's copy keeps both, and says them.
  assert.equal(wordsOf(ruleSentence({ index: 0, type: "label", any: ["pi:wf"], forge: "github", runKind: "github", command: "wf run" })), "When an issue is labelled pi:wf , pi runs the command wf run .");
});

test("a row past the file's end is said on every tab, History too, and nothing else of the trigger page is drawn there", async () => {
  for (const page of ["trigger", "trigger-tasks", "trigger-merging", "trigger-history"]) {
    const words = wordsOf(await drawAutomation({ page, index: 9 }));
    assert.match(words, /No such row Row 10 does not exist: the file has 4\./, page);
    assert.doesNotMatch(words, /Before you change it|What its jobs get/, page);
  }
});

test("issue #1456: the dollars line's list of what still stops a run counts the automation's own idle limit, and a line of its own says it", async () => {
  const page = String(await drawAutomation({ page: "trigger-edit", file: { run: { idleTimeoutMinutes: 7 } } }));
  assert.match(lineOf(page, "paid"), /<b>Idle for 7 minutes<\/b>/);
  assert.match(lineOf(page, "idle"), /<b data-setting-value>stops after 7m<\/b>[^]*run\.idleTimeoutMinutes/);
  const plain = String(await drawAutomation({ page: "trigger-edit" }));
  assert.match(lineOf(plain, "paid"), /<b>Idle for 15 minutes<\/b>/, "the deployment's where it sets none");
});
