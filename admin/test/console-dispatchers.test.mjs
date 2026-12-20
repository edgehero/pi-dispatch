import assert from "node:assert/strict";
import { test } from "node:test";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { drawDispatchers } from "./helpers/dispatcher-goldens.mjs";
import { dispatchersDocument, dispatchersFixture, WORKFLOW_ID } from "./helpers/dispatcher-fixture.mjs";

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
  assert.match(count, /Proposals none yet they wait for #1268/);
  const today = panel(page, "p-wwl-today");
  assert.match(today, /a lane each, 06:00 to 18:00 UTC/);
  assert.equal((today.match(/class="aw-next"/g) ?? []).length, 3, "three events it would have started something for");
  assert.equal((today.match(/class="aw-tick"/g) ?? []).length, 7, "seven that started nothing: three ignored, one under its threshold, one uncertain, one paused, one capped");
  assert.equal((today.match(/class="aw-step"/g) ?? []).length, 2, "release-watch's two steps");
  assert.match(today, /<title>wf-2c055a waits until 15:46, or for deploys<\/title>/);
  const each = panel(page, "p-wwl-each");
  assert.equal((each.match(/data-action="dispatcher-pause" data-at-once/g) ?? []).length, 2, "each Pause applies at once");
  assert.match(words(each), /How to add one A person declares one with what it reads \(its watch rules\), its model, its questions, what it would do, and its limits\./);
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
    assert.match(words(panel(page, "p-wwl-viewer")), /As a viewer .* Held back what the decision model saw, an event's fields, response ids, who paused it/);
  }
  const shadow = await drawDispatchers("id=infra-dispatch", dispatchersFixture(NOW, paused), { role: "viewer" });
  assert.match(words(panel(shadow, "p-wwl-journal")), /act: investigate 0\.81 start triage-incident, read-only answered/);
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
  // Stopped for a person: why, that the events it waits for start nothing, and Resume and Cancel there, once.
  const stopped = await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, { over: { workflow: { phase: "review", wakeAt: null } } }));
  assert.match(words(panel(stopped, "p-wwl-steps")), /stopped for a person wf-2c055a stopped at 15:31 UTC\. Until you resume or cancel it, new events of deploys start nothing\./);
  assert.equal((stopped.match(/data-action="workflow-resume"/g) ?? []).length, 1);
  assert.equal((stopped.match(/data-action="workflow-cancel"/g) ?? []).length, 1);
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
  assert.match(words(steps), /Waiting since 15:31 UTC Until 15:46 UTC, or an event of deploys, whichever comes first/);
  const older = await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, { over: { workflow: { steps: [{ n: 1, endedAt: at(15, 18), next: "wait", costMicros: 50_000, minutes: 10 }] } } }));
  assert.doesNotMatch(panel(older, "p-wwl-steps"), /its run/);
  assert.match(words(panel(older, "p-wwl-steps")), /Step 1 · ended 15:18 UTC read-only/);
  assert.match(words(panel(flow, "p-wwl-checkpoint")), /Written by step 2, at 15:31 UTC Size 1\.2 KB of 16 KB .* Its words not shown/);
});
