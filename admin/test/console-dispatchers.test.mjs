import assert from "node:assert/strict";
import { test } from "node:test";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { agentDispatchers } from "../src/dispatchers-view.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { needsCountOf, needsOf } from "../src/console/panels/overview.mjs";
import { drawDispatchers } from "./helpers/dispatcher-goldens.mjs";
import { dispatchersDocument, dispatchersFixture, startsDocument, startsFixture, WORKFLOW_ID } from "./helpers/dispatcher-fixture.mjs";
import { START_REASONS } from "@edgehero/pi-dispatch/dispatcher-start-store";
import { START_REASON_WORDS, START_WORDS, suggestionHref } from "../src/console/panels/dispatcher-starts.mjs";

// Issue #1359: Learning, the WorkWatchLearn card's dispatchers, drawn by the page's own loader over the console's own read of the
// card's day (`dispatcher-fixture.mjs`): what each role reads, what each button is, and what the page says where it read nothing.

const at = (hh, mm) => Date.UTC(2026, 9, 8, hh, mm);
/** The text of one panel of a page. */
function panel(page, id) {
  const start = page.indexOf(`<section id="${id}" data-panel>`);
  assert.ok(start >= 0, `the page draws ${id}`);
  return page.slice(start, page.indexOf("</section>", start));
}
/** A fragment's visible words, the spaces the text extraction leaves before punctuation taken out. */
const words = (fragment) => cardText(fragment).replace(/\s+/g, " ").replace(/ ([,.;:])/g, "$1");

test("every dispatcher: their numbers today against the deployment's day, a lane each, a card each with an at-once Pause, and the event both took", async () => {
  const page = await drawDispatchers("");
  const count = words(panel(page, "p-wwl-count"));
  assert.match(count, /Dispatchers 2 1 decides in shadow, 1 follows in steps/);
  assert.match(count, /Now 1 waits 1 reads its rules, none paused/);
  assert.match(count, /Decided today 8 of 8 infra-dispatch, for \$0\.0038/);
  assert.match(count, /Steps today 2 release-watch, for \$0\.09/);
  assert.match(count, /All of it \$0\.0938 of the deployment's \$25\.00 today/);
  assert.match(count, /Proposals none/);
  const today = panel(page, "p-wwl-today");
  assert.match(today, /a lane each, 06:00 to 18:00 UTC/);
  assert.equal((today.match(/class="aw-next"/g) ?? []).length, 3, "three events it would have started something for");
  assert.equal((today.match(/class="aw-tick"/g) ?? []).length, 7, "seven that started nothing: three ignored, one under its threshold, one uncertain, one paused, one capped");
  assert.equal((today.match(/class="aw-step"/g) ?? []).length, 2, "release-watch's two steps");
  assert.match(today, /<title>wf-2c055a waits until 15:46, or for deploys<\/title>/);
  const each = panel(page, "p-wwl-each");
  assert.equal((each.match(/data-action="dispatcher-pause" data-at-once/g) ?? []).length, 2, "each Pause applies at once");
  // Issue #1359 row 6: Add one opens New automation's learning form.
  assert.match(words(each), /Add one It opens New automation with Learning chosen: what it reads, its model, its questions, what it would do, and its limits\. Add a learning automation/);
  assert.ok(String(each).includes('href="/automation/triggers/new?starts=learning"'));
  assert.match(words(each), /One in shadow has a day limit of its own; one in steps has a limit for each workflow\. Both count against the deployment's day\./);
  assert.match(words(panel(page, "p-wwl-meet")), /Events both acted on today: 1 .*deploys, service=api\. infra-dispatch chose ignore 0\.95; release-watch started wf-2c055a/);
  assert.match(panel(page, "p-wwl-meet"), /href="\/automation\/watch\/board\?rule=deploys&amp;finding=release-api-9c3e"/);
  // The other pages' panels are empty here.
  for (const id of ["p-wwl-journal", "p-wwl-learn", "p-wwl-workflows", "p-wwl-steps", "p-wwl-viewer"]) assert.equal(cardText(panel(page, id)).trim(), "", `${id} draws nothing on the overview`);
});

test("a viewer reads the counts and outcomes, never an event's fields, a response id, who paused it or a button; an agent token ids and counts alone", async () => {
  const paused = { over: { paused: { by: "ops", at: at(7, 10) } } };
  for (const qs of ["", "id=infra-dispatch", `id=release-watch&wf=${WORKFLOW_ID}`]) {
    const page = await drawDispatchers(qs, dispatchersFixture(NOW, paused), { role: "viewer" });
    assert.doesNotMatch(page, /data-action=/, `${qs}: no button`);
    assert.doesNotMatch(page, /service=|gen-…|by ops|What waits for its next step/, `${qs}: nothing of an operator's`);
    assert.match(words(panel(page, "p-wwl-viewer")), /As a viewer .* Held back its purpose and its file's words for each option, what the decision model saw, an event's fields, response ids, who paused it/);
    // #1359's "Automations as a viewer": a purpose and the file's words for an option are an operator's (the old card showed them).
    assert.doesNotMatch(page, /Decides each event|After a release, looks|start triage-incident/, `${qs}: no purpose and no option's words`);
  }
  const shadow = await drawDispatchers("id=infra-dispatch", dispatchersFixture(NOW, { ...paused, over: { ...paused.over, events: [["f-shop-1530", "shop-5xx", 15, 30, 2, "cart", { phase: "refused", reason: "dispatcher-backlog-full" }]] } }), { role: "viewer" });
  assert.match(words(panel(shadow, "p-wwl-journal")), /act: investigate 0\.81 what its file says for investigate answered/, "a viewer reads which option, never what the file says it does");
  // A reason is said in the catalog's words, never as its code.
  assert.match(words(panel(shadow, "p-wwl-journal")), /nothing: As many of the dispatcher's events wait for a decision as it may hold open/);
  assert.doesNotMatch(cardText(panel(shadow, "p-wwl-journal")), /dispatcher-backlog-full/);
  // The agent's copy keeps no event's fields even where two dispatchers took one finding: Where they meet is rebuilt from ids.
  const meetAgent = agentDispatchers({ list: { rows: [{ id: "a", mode: "shadow", journal: [{ findingId: "f-1", at: NOW - 60_000, phase: "answered", ruleId: "deploys", state: { service: "api" }, would: "ignore" }] }, { id: "b", mode: "shadow", journal: [{ findingId: "f-1", at: NOW - 30_000, phase: "answered", ruleId: "deploys", state: { service: "api" } }] }], meet: [{ findingId: "f-1", took: [{ event: { state: { service: "api" } } }] }], now: NOW } });
  assert.doesNotMatch(JSON.stringify(meetAgent), /service|api"/, "no field of an event in the agent's Where they meet");
  assert.equal(meetAgent.list.meet.length, 1, "rebuilt from the agent's own rows, the meeting still stands");
  // An agent token's page is drawn from its own copy: ids, numbers and closed words.
  const parsed = parsePageQuery("dispatchers", new URLSearchParams("id=infra-dispatch"));
  const data = await loadPageData("dispatchers", parsed.query, { dispatchers: dispatchersFixture(NOW, paused).service, now: () => NOW }, { role: "agent" });
  const agent = String((await renderPage("dispatchers", { query: parsed.query, session: { id: "s-agent", name: "bot", role: "agent" }, data })).html);
  assert.doesNotMatch(agent, /Decides each event|start triage-incident|service=|gen-…|by ops|data-action=/);
  assert.match(words(panel(agent, "p-wwl-journal")), /act: investigate 0\.81 what its file says for investigate answered/, "the option an answer chose is an id; what it would do is the file's words");
  assert.match(words(panel(agent, "p-wwl-journal")), /act: ignore 0\.95 nothing/, "an option the file gives no words does nothing");
  assert.match(words(panel(agent, "p-wwl-learn")), /Would have started 3 in shadow/);
  assert.match(words(panel(agent, "p-wwl-learn")), /6 of 8/);
  assert.match(words(panel(agent, "p-wwl-viewer")), /As an agent token .* ids and counts only/);
});

test("Pause, Resume and Cancel: a person's on a console that takes changes, at once or previewed as the card draws them, and nothing on a read-only one", async () => {
  const shadow = await drawDispatchers("id=infra-dispatch");
  assert.match(panel(shadow, "p-wwl-learn"), /data-action="dispatcher-pause" data-at-once/);
  const paused = await drawDispatchers("id=infra-dispatch", dispatchersFixture(NOW, { over: { paused: { by: "ops", at: at(7, 10) } } }));
  const learn = panel(paused, "p-wwl-learn");
  assert.match(learn, /data-action="dispatcher-resume"(?! data-at-once)/, "Resume is previewed, never at once");
  assert.match(words(learn), /Paused by ops at 2026-10-08 07:10 UTC\. New events are written down as paused/, "a banner holds a whole instant");
  assert.match(words(panel(paused, "p-wwl-limits")), /1 event while it was paused paused now, since 07:10 UTC, by ops/);
  const flow = await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`);
  const totals = panel(flow, "p-wwl-totals");
  assert.match(totals, /data-action="workflow-pause"(?! data-at-once)/, "a workflow's Pause previews too");
  assert.match(totals, /data-action="workflow-cancel"/);
  assert.match(panel(flow, "p-wwl-workflows"), /data-action="dispatcher-pause" data-at-once/);
  // Stopped for a person: its Needs you item (#1462), why in the catalog's words, that the events it waits for start nothing, and
  // Resume and Cancel there, once.
  const review = { over: { workflow: { phase: "review", reason: "workflow-steps-spent", wakeAt: null } } };
  const stopped = await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, review));
  const item = words(panel(stopped, "p-wwl-steps"));
  assert.match(item, /Workflow stopped .*Workflow wf-2c055a of release-watch stopped for you The workflow ran as many steps as workflow\.limits\.maxSteps allows, so it stopped for a person before another\. It stopped after step 2, with \$0\.09 spent\. Until you resume or cancel it, new events of deploys start nothing\./);
  assert.match(item, /Why you a workflow that stopped for a person starts no step until one resumes or cancels it/);
  assert.doesNotMatch(item, /\(workflow-steps-spent\)|\breview\b/, "no phase or reason code");
  assert.equal((stopped.match(/data-action="workflow-resume"/g) ?? []).length, 1);
  assert.equal((stopped.match(/data-action="workflow-cancel"/g) ?? []).length, 1);
  // A viewer's and a read-only console's copy of it: the same item, with no act.
  for (const who of [{ role: "viewer" }, { readOnly: true }]) {
    const page = await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, review), who);
    assert.doesNotMatch(page, /data-action=/, `${JSON.stringify(who)}: no Resume and no Cancel on a stopped workflow`);
    assert.match(words(panel(page, "p-wwl-steps")), who.role === "viewer" ? /Workflow wf-2c055a of release-watch stopped for a person .* a person resumes or cancels it on its page/ : /stopped for you .* resume or cancel it on a console that takes changes/);
  }
  // Paused: the card's row says that the events it waits for start nothing, beside Resume.
  const pausedFlow = await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, { over: { workflow: { phase: "paused", wakeAt: null } } }));
  assert.match(words(panel(pausedFlow, "p-wwl-steps")), /Paused No time and no event wakes it .* Until you resume or cancel it, new events of deploys start nothing\./);
  for (const qs of ["", "id=infra-dispatch", `id=release-watch&wf=${WORKFLOW_ID}`]) assert.doesNotMatch(await drawDispatchers(qs, dispatchersFixture(NOW), { readOnly: true }), /data-action=/, `${qs}: a read-only console offers no act`);
});

test("what the page says where it read nothing: the store, the file, none declared, a workflow gone, and a day cap not set or not known", async () => {
  const down = async () => { throw new Error("valkey did not answer"); };
  const unread = await drawDispatchers("", dispatchersFixture(NOW, { redis: { get: down, mget: down, hgetall: down, smembers: down, scard: down, zrevrange: down, strlen: down } }), { role: "viewer" });
  assert.match(words(panel(unread, "p-wwl-count")), /The store could not be read Valkey did not answer/);
  assert.match(words(panel(unread, "p-wwl-meet")), /Not known: what each did today could not be read\. This is not none\./);
  assert.doesNotMatch(unread, /None yet today/);
  assert.match(words(panel(unread, "p-wwl-each")), /Decisions today not known Paid today not known/);
  assert.match(words(await drawDispatchers("", dispatchersFixture(NOW, { document: () => "{ not json" }))), /The triggers file does not load/);
  assert.match(words(await drawDispatchers("", dispatchersFixture(NOW, { document: () => JSON.stringify({ ...dispatchersDocument(), dispatchers: {} }) }))), /No dispatcher yet None is declared/);
  assert.match(words(await drawDispatchers(`id=release-watch&wf=${"c".repeat(32)}`)), /A workflow that is gone It never started, or it ended more than 15 days ago/);
  assert.match(words(await drawDispatchers("id=billing")), /No such dispatcher The triggers file declares no dispatcher of that id/);
  assert.match(words(panel(await drawDispatchers("", dispatchersFixture(NOW, { dayCap: () => ({ unset: true }) })), "p-wwl-count")), /All of it \$0\.0938 today; the deployment sets no day cap/);
  assert.match(words(panel(await drawDispatchers("", dispatchersFixture(NOW, { dayCap: () => ({ unread: true }) })), "p-wwl-count")), /today; the deployment's day cap is not known here/);
});

test("a workflow's steps are the jobs they were: each its run, from the attempt its worker kept; a step an earlier worker wrote names none", async () => {
  const flow = await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`);
  const steps = panel(flow, "p-wwl-steps");
  assert.match(steps, new RegExp(`href="/run\\?id=dispatcher-step-${WORKFLOW_ID}-1-0">its run</a>`));
  assert.match(words(steps), /Step 1 · 15:14 UTC to 15:18 UTC its run, read-only, \$0\.05\. It chose to wait 10 minutes/);
  assert.match(words(steps), /Woke at 15:28 UTC/);
  // A woken workflow's wake is drawn once its step runs: while it is in line no gate has been passed, and its step is one row.
  const woken = panel(await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, { over: { workflow: { phase: "woken", wokenBy: "event", wakeAt: null, wakes: [at(15, 28), at(15, 50)] } } })), "p-wwl-steps");
  assert.doesNotMatch(words(woken), /Woke at 15:50 UTC/);
  assert.equal((words(woken).match(/Step 3\b/g) ?? []).length, 1, "one row for the step in line");
  assert.match(words(woken), /Step 3 in line An event woke it\./);
  assert.match(words(steps), /Waiting since 15:31 UTC Until 15:46 UTC, or an event of deploys, whichever comes first/);
  const older = await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, { over: { workflow: { steps: [{ n: 1, endedAt: at(15, 18), next: "wait", costMicros: 50_000, minutes: 10 }] } } }));
  assert.doesNotMatch(panel(older, "p-wwl-steps"), /its run/);
  assert.match(words(panel(older, "p-wwl-steps")), /Step 1 · ended 15:18 UTC read-only/);
  assert.match(words(panel(flow, "p-wwl-checkpoint")), /Written by step 2, at 15:31 UTC Size 1\.2 KB of 16 KB .* Its words not shown/);
});

test("a workflow stopped for a person is one Needs you item: on Home, the board, Needs you, its dispatcher's row and its own page, read from Valkey for every role (#1462)", async () => {
  const review = dispatchersFixture(NOW, { over: { workflow: { phase: "review", reason: "workflow-steps-spent", wakeAt: null } } });
  // The snapshot's read: the open workflows whose records say review, ids, numbers and the catalog's reason.
  const got = await review.service.stopped();
  assert.deepEqual(got, { rows: [{ dispatcher: "release-watch", wf: WORKFLOW_ID, reason: "workflow-steps-spent", step: 2, at: at(15, 31), spentMicros: 90_000, wakeEvents: ["deploys"] }] });
  assert.deepEqual(await dispatchersFixture(NOW).service.stopped(), { rows: [] }, "a waiting workflow needs no one");
  assert.deepEqual(await dispatchersFixture(NOW, { document: () => JSON.stringify({ ...dispatchersDocument(), dispatchers: { "infra-dispatch": dispatchersDocument().dispatchers["infra-dispatch"] } }) }).service.stopped(), { none: true });
  const down = async () => { throw new Error("valkey did not answer"); };
  assert.equal((await dispatchersFixture(NOW, { redis: { get: down, smembers: down } }).service.stopped()).unreadable, "valkey");
  // An agent's copy: ids, numbers and closed words.
  assert.deepEqual(agentReadProjection({ workflowsStopped: { rows: [{ ...got.rows[0], reason: "not a code we know!", extra: "x" }] } }).workflowsStopped, { rows: [{ dispatcher: "release-watch", wf: WORKFLOW_ID, reason: null, step: 2, at: at(15, 31), spentMicros: 90_000, wakeEvents: ["deploys"] }] });
  const snapshot = { queue: {}, parked: [], work: { read: "whole", cards: { you: [], now: [], next: [], done: [] } }, workflowsStopped: got };
  const need = needsOf(snapshot, { now: NOW });
  assert.equal(need.workflows.length, 1);
  assert.equal(needsCountOf(need).count, 1, "it counts in the one number");
  assert.equal(need.clear, false);
  const draw = async (name, role = "operator") => String((await renderPage(name, { query: {}, session: { name: role === "operator" ? "ops" : "watcher", role }, data: { page: name, now: NOW, snapshot } })).html);
  for (const name of ["overview", "tasks", "parked"]) {
    const page = await draw(name);
    assert.match(words(page), /release-watch wf-2c055a/, `${name} lists it`);
    assert.match(page, new RegExp(`data-action="workflow-resume"[^>]*>[\\s\\S]*?name="wf" value="${WORKFLOW_ID}"|name="wf" value="${WORKFLOW_ID}"[\\s\\S]*?data-action="workflow-resume"`), `${name}: Resume, previewed`);
    const viewer = await draw(name, "viewer");
    assert.match(words(viewer), /release-watch wf-2c055a/, `${name}: a viewer reads it`);
    assert.doesNotMatch(viewer, /data-action="workflow-/, `${name}: a viewer is offered no act`);
  }
  assert.match(words(await draw("tasks")), /And 1 workflow stopped for you/);
  assert.match(words(await draw("overview")), /Needs you: 1 workflow to decide|1 workflow to decide/);
  // Its dispatcher's row on Automations counts it, as a rule's row counts its runs' requests.
  const parsed = parsePageQuery("automation", new URLSearchParams(""));
  const data = await loadPageData("automation", parsed.query, { dispatchers: review.service, now: () => NOW }, { role: "operator" });
  const list = String((await renderPage("automation", { query: parsed.query, session: { name: "ops", role: "operator" }, data: { ...data, snapshot: { ...(data.snapshot ?? {}), ...snapshot } } })).html);
  assert.match(words(list), /! release-watch 1 needs you When a watch finds something/);
});

test("a workflow dispatcher's numbers of today are a floor where its last 50 workflows were read and all changed today", async () => {
  const more = Array.from({ length: 50 }, (_, i) => ({ v: 1, id: "release-watch", wfId: (i + 1).toString(16).padStart(32, "a"), gen: 2, phase: "finished", step: 1, attempt: 0, startedAt: at(1, i), updatedAt: at(2, i), configDigest: "0".repeat(64), pending: [], wakeEvents: [], wakes: [], heldMicros: 0, spentMicros: 10_000, startedBy: "deploys", steps: [{ n: 1, startedAt: at(1, i), endedAt: at(2, i), attempt: 0, next: "finish", costMicros: 10_000 }] }));
  const page = await drawDispatchers("", dispatchersFixture(NOW, { over: { more } }));
  assert.match(words(panel(page, "p-wwl-count")), /Steps today at least \d+ release-watch, for at least \$/);
  assert.match(words(panel(page, "p-wwl-each")), /Paid today at least \$/);
  assert.match(words(panel(page, "p-wwl-today")), /release-watch draws its last 50 workflows, all changed today: an older one may have run a step today too\./);
  // Under 50, or an oldest one of yesterday: the whole day, no floor.
  assert.doesNotMatch(words(await drawDispatchers("")), /at least/);
});

test("Where they meet over an event an earlier worker wrote, which names no finding: not known, never none", async () => {
  const f = dispatchersFixture(NOW);
  const eventId = "e".repeat(64);
  f.redis.kv.set(`dispatcher:event:infra-dispatch:${eventId}`, JSON.stringify({ v: 1, eventId, dispatcherId: "infra-dispatch", ruleId: "deploys", source: "release-hook", count: 1, at: at(15, 40), state: { severity: "info", count: 1, service: "api" }, phase: "answered", would: "ignore", probability: 0.9, proof: "answered", chargeMicros: 400 }));
  f.redis.zsets.get("dispatcher:journal:infra-dispatch").set(eventId, at(15, 40));
  const meet = words(panel(await drawDispatchers("", f), "p-wwl-meet"));
  assert.match(meet, /1 event of today names no finding \(a worker of an earlier release wrote it\), so whether another dispatcher took it too is not known\./);
});

test("a stopped workflow's item never offers a Resume its preview refuses: it says what to raise or do, and offers Cancel alone", async () => {
  // Each hold the preview refuses by (`workflowResumeHold`), as the snapshot's row reads it.
  const holdOf = async (workflow) => (await dispatchersFixture(NOW, { over: { workflow: { phase: "review", wakeAt: null, ...workflow } } }).service.stopped()).rows[0].hold?.hold ?? null;
  assert.equal(await holdOf({ reason: "workflow-steps-spent", step: 6 }), "steps");
  assert.equal(await holdOf({ reason: "workflow-spend-bound", spentMicros: 950_000 }), "spend");
  assert.equal(await holdOf({ reason: "workflow-step-failed", startedAt: NOW - 25 * 3_600_000 }), "age");
  assert.equal(await holdOf({ reason: "workflow-wakes-bound", wakes: [NOW - 50 * 60_000, NOW - 40 * 60_000, NOW - 30 * 60_000, NOW - 20 * 60_000] }), "wakes");
  assert.equal(await holdOf({ reason: "workflow-step-failed", configDigest: "0".repeat(64) }), "config");
  assert.equal(await holdOf({ reason: "workflow-steps-spent" }), null, "step 2 of 6: Resume runs step 3");
  // Steps spent, 6 of 6: on its page, on Home and on the board, what to raise, Cancel, and no Resume.
  const spent = dispatchersFixture(NOW, { over: { workflow: { phase: "review", reason: "workflow-steps-spent", step: 6, wakeAt: null } } });
  const page = await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, spent);
  const item = panel(page, "p-wwl-steps");
  assert.match(words(item), /What to do It has run 6 of its 6 steps, so its next step would stop it for a person again: raise maxSteps in its workflow block and resume it, or cancel it/);
  assert.doesNotMatch(item, /data-action="workflow-resume"|runs step 7/);
  assert.match(item, /data-action="workflow-cancel"/);
  assert.match(words(item), /Cancel opens a preview first\./);
  const snapshot = { queue: {}, parked: [], work: { read: "whole", cards: { you: [], now: [], next: [], done: [] } }, workflowsStopped: await spent.service.stopped() };
  for (const name of ["overview", "tasks"]) {
    const home = String((await renderPage(name, { query: {}, session: { name: "ops", role: "operator" }, data: { page: name, now: NOW, snapshot } })).html);
    assert.doesNotMatch(home, /data-action="workflow-resume"/, `${name}: no Resume that cannot run`);
    assert.match(home, /data-action="workflow-cancel"/, `${name}: Cancel`);
  }
  // The agent's copy keeps the hold's closed word, and its page says it in words of its own.
  assert.deepEqual(agentReadProjection({ workflowsStopped: snapshot.workflowsStopped }).workflowsStopped.rows[0].hold, { hold: "steps" });
  // A reason a later worker wrote, which this console's catalog does not know: said as that, never as a step that asked.
  const later = words(panel(await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, { over: { workflow: { phase: "review", reason: "workflow-something-new", wakeAt: null } } })), "p-wwl-steps"));
  assert.match(later, /It stopped for a person for a reason this console does not know: a worker of a later release wrote it\. It stopped after step 2/);
  assert.doesNotMatch(later, /asked for a person|workflow-something-new/);
});

test("a viewer reads what waits for a person as a person's, and a shadow card's options by their ids in words", async () => {
  const review = dispatchersFixture(NOW, { over: { workflow: { phase: "review", reason: "workflow-steps-spent", wakeAt: null } } });
  const viewer = words(panel(await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, review, { role: "viewer" }), "p-wwl-steps"));
  assert.match(viewer, /Until a person resumes or cancels it, new events of deploys start nothing\./);
  assert.doesNotMatch(viewer, /Until you/);
  const paused = words(panel(await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, { over: { workflow: { phase: "paused", wakeAt: null } } }), { role: "viewer" }), "p-wwl-steps"));
  assert.match(paused, /Until a person resumes or cancels it/);
  const card = words(panel(await drawDispatchers("id=infra-dispatch", dispatchersFixture(NOW), { role: "viewer" }), "p-wwl-learn"));
  assert.match(card, /May start nothing yet\. Later, only what its file says to do on an answer of investigate/);
  assert.match(words(panel(await drawDispatchers("id=infra-dispatch"), "p-wwl-learn")), /May start nothing yet\. Later, only what its file says: start triage-incident, read-only/);
});

// ---- issue #1268: what its steps may start, started and suggest -----------------------------------------------------------------

const startsAt = (options, who) => drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, startsFixture(NOW, options), who);
const actionsIn = (html) => [...html.matchAll(/data-action="([^"]+)"/g)].map((m) => m[1]);

test("what it may start: each entry as it stands, its record in shadow, and a button only where one would be taken", async () => {
  const may = panel(await startsAt(), "p-wwl-may");
  const said = words(may);
  assert.match(said, /3 listed/);
  assert.match(said, /triage-incident reads only starts it \d+ this week a read-only job, inside this workflow's own \$1\.00/);
  assert.match(said, /upgrade changes code, by the label pi:upgrade in shadow 9 of the last 10 right the issue deploys keeps, and no other Let it start/);
  assert.match(said, /fix changes code, by the label pi:fix in shadow 2 of 3 right the issue deploys keeps, and no other needs 9 right of its last 10/);
  assert.deepEqual(actionsIn(may), ["dispatcher-start-on", "dispatcher-starts-stop"]);
  // Let start by a person, then every start stopped by another: its state says stopped, and turning on again is the one act on them all.
  const stopped = panel(await startsAt({ starts: { on: { name: "upgrade", by: "sam", at: NOW }, stopped: { by: "ops", role: "person", at: NOW } } }), "p-wwl-may");
  assert.match(words(stopped), /Every start is stopped Stopped by ops/);
  assert.deepEqual(actionsIn(stopped), ["dispatcher-start-off", "dispatcher-starts-resume"]);
});

test("what it started: right and wrong for a person on a shadow start alone, and every reason a start did not happen in words", async () => {
  const list = panel(await startsAt(), "p-wwl-started");
  assert.ok(actionsIn(list).length >= 2 && actionsIn(list).every((a) => a === "dispatcher-start-mark"));
  assert.match(words(list), /a pull request was open on it/);
  assert.deepEqual(Object.keys(START_REASON_WORDS).sort(), [...START_REASONS].sort());
});

test("a viewer reads the list, the counts and what became of each, no name, no words of a model and no button; nor does a read-only console offer one", async () => {
  const viewer = await startsAt({ starts: { on: { name: "upgrade", by: "sam", at: NOW }, stopped: { by: "ops", role: "person", at: NOW } } }, { role: "viewer" });
  for (const id of ["p-wwl-may", "p-wwl-started", "p-wwl-suggests"]) assert.doesNotMatch(panel(viewer, id), /data-action=|\bops\b|\bsam\b/, id);
  assert.match(words(panel(viewer, "p-wwl-may")), /upgrade changes code/);
  assert.ok(words(panel(viewer, "p-wwl-suggests")).includes(START_WORDS.suggestsHeld));
  const [proposal] = (await startsFixture(NOW).service.proposed("operator")).rows;
  assert.ok(!viewer.includes(proposal.title) && !viewer.includes(proposal.why));
  const readOnly = await startsAt({}, { readOnly: true });
  for (const id of ["p-wwl-may", "p-wwl-started", "p-wwl-suggests"]) assert.doesNotMatch(panel(readOnly, id), /data-action=/, id);
});

test("a read that failed is said and is no empty list, and one that starts nothing says so", async () => {
  const f = startsFixture(NOW);
  const read = f.redis.hgetall;
  f.redis.hgetall = async (k) => { if (k.startsWith("dispatcher:start:")) throw new Error("no answer"); return read(k); };
  const unread = await drawDispatchers("id=release-watch", f);
  assert.ok(words(panel(unread, "p-wwl-may")).includes(START_WORDS.unread) && !unread.includes(START_WORDS.none));
  assert.match(words(panel(unread, "p-wwl-how")), /not known: Valkey did not answer/);
  const none = await startsAt({ document: startsDocument(({ starts, proposes, ...rest }) => rest), starts: { none: true } });
  assert.ok(words(panel(none, "p-wwl-may")).includes(START_WORDS.none));
  assert.match(words(panel(none, "p-wwl-how")), /none: a step only reads/);
});

test("Look at it opens New automation with the suggestion's own fields, by an address that page takes, and makes nothing", async () => {
  const [p] = (await startsFixture(NOW).service.proposed("operator")).rows;
  const url = new URL(suggestionHref(p), "http://console");
  const { query, refusal } = parsePageQuery("trigger-add", url.searchParams);
  assert.equal(refusal, undefined);
  const trigger = typeof query.draft === "string" ? JSON.parse(query.draft) : query.draft;
  assert.deepEqual([trigger.kind, trigger.pattern, trigger.task], ["cron", p.pattern, p.task]);
});
