import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { DRIVE_REASONS } from "@edgehero/pi-dispatch/roadmap-drive";
import { DRIVE_WORDS, GOAL_FORM_ID, GOALS_FIELD_ID, ROADMAP_NEVER } from "../src/console/panels/roadmap-tab.mjs";
import { ROADMAP_ALONE_DEFAULT } from "@edgehero/pi-dispatch/projects";

// Issue #1363: How this roadmap is kept (`p-wrm-keep`, the WorkRoadmap card's), its settings as controls (the old RoadmapSettings
// card's): the mode, the limits and what the flow may change alone in one form a narrowing of which applies at once; the goals in
// a form of their own; when and how it runs; drive's shadow record against its bar and its switches; what the fleet chat may do
// here and what never happens. A viewer reads the words and never the goals; a console that takes no changes draws no form.

const NOW = Date.UTC(2026, 9, 8, 12);
const R = (n) => `github:acme/web#${n}`;
const KEEPER = { index: 3, id: "roadmap-web", type: "cron", roadmap: "web", pattern: "0 6 * * *", flow: "roadmap-keeper", folder: "/srv/roadmaps/web", model: "openrouter/anthropic/claude-haiku-5-5" };
const DRIVER = { index: 5, id: "fix", type: "label", roadmapDrive: "web", flow: "fix" };
const compared = (same, other = 0) => [...Array.from({ length: same }, (_, i) => ({ started: R(30 + i), would: R(30 + i), same: true })), ...Array.from({ length: other }, (_, i) => ({ started: R(50 + i), would: R(60 + i), same: false }))];
function data({ mode = "keep", alone = ["reorder", "next-later"], goals = "Stable exports for the billing launch on 15 Jan.", drive = null, triggers = [KEEPER, DRIVER], block = true } = {}) {
  return {
    now: NOW,
    snapshot: { projects: { projects: [{ id: "web", members: ["github:acme/web"], ...(block ? { roadmap: { mode, goals, hour: 6, nowLimit: 2, movesPerUpdate: 3, alone } } : {}) }] }, triggers: { triggers }, parked: [] },
    roadmap: { current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap: { version: 1, project: "web", lanes: { now: [R(1)], next: [R(2)], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} } }, proposal: null, pins: {}, last: null, log: [{ at: "2026-10-08T10:00:00.000Z", outcome: "applied", applied: 0, writer: { kind: "roadmap-job", jobId: "manual:roadmap-web:1" } }], facts: null, ...(drive === null ? {} : { drive }) },
  };
}
async function keep(d, { role = "operator", readOnly = false, chat = false } = {}) {
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams("id=web"));
  const html = String((await renderPage("project-roadmap", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: d, readOnly, theme: null, maxStreams: 4, ...(chat ? { fleetChat: { declared: true } } : {}) })).html);
  const at = html.indexOf('<section id="p-wrm-keep" data-panel>');
  assert.ok(at > 0, "the panel is drawn");
  return { html, panel: html.slice(at, html.indexOf('<section id="p-wrm-timeline"') > at ? html.indexOf('<section id="p-wrm-timeline"') : undefined) };
}

test("an operator's settings as controls: the mode, the limits and what the flow may change alone in one form that a narrowing confirms by itself", async () => {
  const { panel, html } = await keep(data());
  assert.match(panel, /<h2>How this roadmap is kept<\/h2><span class="wf-card__end"><a class="link" href="\/projects\/web\/roadmap\/update">Last update<\/a><\/span>/, "Last update opens the newest update's own page (#1363, WorkRoadmapRun)");
  const form = /<form class="act wf-cardform" data-action="roadmap-settings" data-at-once autocomplete="off">[\s\S]*?<\/form>/.exec(panel)?.[0] ?? "";
  assert.ok(form, "one form, marked to apply a narrowing at once");
  assert.match(form, /<input type="hidden" name="project" value="web"><input type="hidden" name="aloneSet" value="1">/);
  // The mode: the card's four, the roadmap's own picked.
  assert.deepEqual([...form.matchAll(/<label><input type="radio" name="wrm-mode" data-key="mode" value="(\w+)"( checked)?>(\w+)<\/label>/g)].map((m) => [m[1], m[2] === " checked", m[3]]), [["off", false, "Off"], ["advise", false, "Advise"], ["keep", true, "Keep"], ["drive", false, "Drive"]]);
  assert.match(form, /<p class="wf-sys__l">Keep: pi orders Next and Later, with a reason each, within what it may change alone; the rest waits for you\.<\/p>/);
  // The limits: a row each, its words and what it bounds beside its box, in the projects file's bounds.
  assert.match(form, /<h3 class="wf-h4">Limits<\/h3><ul class="setl"><li class="setr"><span><b>Now holds at most<\/b><small>items at once<\/small><\/span><input class="wf-box" type="number" name="nowLimit" value="2" min="1" max="10" data-type="int" aria-label="Now holds at most" autocomplete="off"><\/li><li class="setr"><span><b>Moves an update may make<\/b><small>from lane to lane, alone<\/small><\/span><input class="wf-box" type="number" name="movesPerUpdate" value="3" min="0" max="20"/);
  // What it may change alone, folded with how many are on: a switch for each a project may leave to it, ticked as the settings
  // say; the rest never alone.
  assert.match(form, /<b>What it may change alone<\/b><span>2 of 5 switched on<\/span>/);
  assert.match(form, /<b>Reorder Next and Later<\/b><\/span><label class="wf-sw"><input type="checkbox" name="alone-reorder" aria-label="Reorder Next and Later" checked><\/label>/);
  assert.match(form, /<b>Move items between Next and Later<\/b><small>up to 3 an update<\/small><\/span><label class="wf-sw"><input type="checkbox" name="alone-next-later" aria-label="Move items between Next and Later" checked><\/label>/);
  assert.match(form, /<b>Add new items to Later<\/b><\/span><label class="wf-sw"><input type="checkbox" name="alone-add-later" aria-label="Add new items to Later"><\/label>/, "unticked where the settings leave it out");
  // Issue #1363: into Now and out of it are one switch, and a drop another, both off until a person switches them on.
  assert.match(form, /<b>Move items into or out of Now<\/b><small>Now holds at most 2; one being worked stays, and drive starts none the flow put there<\/small><\/span><label class="wf-sw"><input type="checkbox" name="alone-now" aria-label="Move items into or out of Now"><\/label>/);
  assert.match(form, /<b>Drop an item to Not planned<\/b><small>with its reason, also one you placed; a pinned one and one being worked stay, and you can move it back<\/small><\/span><label class="wf-sw"><input type="checkbox" name="alone-drop" aria-label="Drop an item to Not planned"><\/label>/);
  assert.match(form, /<b>Change the goals<\/b><small>[^<]+<\/small><\/span><span class="wf-sys__l">never alone<\/span>/);
  assert.equal(form.split("never alone").length, 2, "the goals alone are never the flow's");
  const wide = (await keep(data({ alone: ["reorder", "into-now", "out-of-now", "drop"] }))).panel;
  assert.match(wide, /<b>What it may change alone<\/b><span>3 of 5 switched on<\/span>/);
  for (const box of ["now", "drop"]) assert.match(wide, new RegExp(`name="alone-${box}"[^>]* checked>`));
  assert.match(form, /<button class="btn btn--primary btn--sm" type="submit"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-eye"><\/use><\/svg>Preview changes<\/button>/);
  assert.match(form, /Narrowing \(a lower mode or limit, a box unticked\) applies at once, with its Undo; widening waits for your Confirm\./);
  // When and how it runs, folded after the form: its automation, its schedule, the daily hour and the events; its flow, folder
  // and model.
  assert.match(panel, /<\/form><details class="wf-fold"><summary><svg class="ic ic--sm" aria-hidden="true"><use href="#i-chev-r"><\/use><\/svg><b>When and how it runs<\/b><span>every day at 06:00 UTC<\/span>/);
  assert.match(panel, /<dt>Runs<\/dt><dd><span>by <a class="link" href="\/automation\/triggers\/4">[^<]+<\/a> \(<span class="code">0 6 \* \* \*<\/span>\); every day at 06:00 UTC, and 15 minutes after a failed or parked run of it, or an item on its lanes closed on the forge<\/span>/);
  assert.match(panel, /<dt>Flow<\/dt><dd><span><span class="code">roadmap-keeper<\/span> in <span class="code">\/srv\/roadmaps\/web<\/span>, on <span class="code">openrouter\/anthropic\/claude-haiku-5-5<\/span><\/span>/);
  assert.match(panel, /<dt>Pinned issue<\/dt>/);
  // The words the flow steers by: a form of their own in a fold, which the link under them opens by its id; saved with a Confirm,
  // never at once, or cleared. Edit goals, beside the goal's heading, opens the goal's own form.
  assert.match(html, new RegExp(`<a class="link" href="#${GOALS_FIELD_ID}">Change these words</a>`));
  assert.match(html, new RegExp(`<a class="link" href="#${GOAL_FORM_ID}">Edit goals</a>`));
  assert.match(html, new RegExp(`<details class="wf-fold" id="${GOAL_FORM_ID}">`));
  assert.match(panel, new RegExp(`<details class="wf-fold" id="${GOALS_FIELD_ID}"><summary><svg class="ic ic--sm" aria-hidden="true"><use href="#i-chev-r"></use></svg><b>Your goals</b><span>set: the flow steers by them</span></summary>`), "folded, the side column no longer than the lanes");
  const goals = /<form class="act wf-cardform" data-action="roadmap-settings" autocomplete="off"><input type="hidden" name="project" value="web"><div class="field"><label for="wrm-goals-box">Your goals<\/label>[\s\S]*?<\/form>/.exec(panel)?.[0] ?? "";
  assert.ok(goals.includes("Stable exports for the billing launch on 15 Jan.") && goals.includes("Save goals"), "the goals in their box, saved with a Confirm");
  assert.doesNotMatch(goals, /data-at-once/);
  assert.match(panel, /data-action="roadmap-settings" autocomplete="off"><input type="hidden" name="project" value="web"><input type="hidden" name="clearGoals" value="true" data-type="json"><button class="btn btn--sm btn--ghost" type="submit">Clear the goals<\/button>/);
  assert.doesNotMatch(panel, /Draft them with the Assistant/, "no Assistant is declared here");
  assert.match((await keep(data(), { chat: true })).panel, /data-chat-say="Draft the goals of web&#39;s roadmap\.[^"]*"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-comment"><\/use><\/svg>Draft them with the Assistant<\/a>/, "drafted with the Assistant where one is declared");
  // What the fleet chat may do here, as its tools do (a request into Now applied, real starts switched on at the bar), and what
  // never happens, folded.
  assert.match(panel, /<b>The Assistant<\/b><span>what it may do here<\/span>/);
  assert.match(panel, /Applies a request that waits, one into Now included, or the whole proposal, or keeps the roadmap as it is: at once, as you would/);
  assert.match(panel, /In drive mode, switches real starts on once the shadow record is at its bar, and off; or stops every project&#39;s drive, which only you resume/);
  for (const words of ROADMAP_NEVER) assert.ok(panel.includes(words.replace(/'/g, "&#39;")), words);
  assert.doesNotMatch(panel, /<h3 class="wf-h4">Drive<\/h3>/, "drive's part is drive mode's");
});

test("a viewer reads the settings as words and never the goals; a console that takes no changes draws no form", async () => {
  const viewer = (await keep(data(), { role: "viewer" })).panel;
  assert.doesNotMatch(viewer, /<form|<input|data-action/, "no control");
  assert.doesNotMatch(viewer, /Stable exports/, "the goals are an operator's");
  assert.match(viewer, /<dt>Mode<\/dt><dd><span>Keep: pi orders Next and Later/);
  assert.match(viewer, /<dt>Limits<\/dt><dd><span>Now holds at most 2; at most 3 moves an update<\/span>/);
  assert.match(viewer, /<dt>It may change alone<\/dt><dd><span>reorder Next and Later; move items between Next and Later, up to 3 an update<\/span>/);
  const readOnly = (await keep(data(), { readOnly: true })).panel;
  assert.doesNotMatch(readOnly, /<form|data-action/);
  assert.match(readOnly, /<dt>Goals<\/dt><dd><span>Stable exports for the billing launch on 15 Jan\.<\/span>/, "an operator reads them");
  assert.match((await keep(data({ alone: [] }), { role: "viewer" })).panel, /nothing: every change waits for a person/);
});

test("a project with no roadmap block draws the projects file's defaults, so a first save from the form keeps all three switches", async () => {
  const form = /<form class="act wf-cardform" data-action="roadmap-settings" data-at-once[\s\S]*?<\/form>/.exec((await keep(data({ block: false }))).panel)?.[0] ?? "";
  assert.ok(form, "the settings' form is drawn");
  assert.deepEqual([...form.matchAll(/<input type="checkbox" name="alone-([a-z-]+)"[^>]*?( checked)?>/g)].map((m) => [m[1], m[2] === " checked"]), [...ROADMAP_ALONE_DEFAULT.map((key) => [key, true]), ["now", false], ["drop", false]], "the three switches ticked, as projects.json's default, and no other");
  assert.match(form, /value="off"( checked)>Off/, "off, the default mode");
  assert.match(form, /name="nowLimit" value="2"/);
  assert.match(form, /name="movesPerUpdate" value="3"/);
});

test("drive, gated by its shadow bar: what it would start or why nothing, its record against ten starts with nine the same, and its switches", async () => {
  assert.deepEqual(Object.keys(DRIVE_WORDS).sort(), [...DRIVE_REASONS].sort(), "a sentence for each reason drive gives, and no other");
  const journal = (reason, extra = {}) => [{ at: "2026-10-08T10:00:00.000Z", jobId: "manual:roadmap-web:1", roadmap: "0123456789abcdef", would: reason === "next-in-now" ? R(1) : null, reason, ...extra }];
  // Below the bar: four compared, all the same: the press is shut, and how far there is to go is said.
  const below = (await keep(data({ mode: "drive", drive: { journal: journal("next-in-now"), compared: compared(4) } }))).panel;
  assert.match(below, /<h3 class="wf-h4">Drive<\/h3><div class="tk__prog"><svg class="pbar tone-running" height="8" role="img" aria-label="4 of 10 starts the same">/);
  assert.match(below, /<small>4 of 10<\/small>/);
  // The record behind the bar is folded, so the side column stays about as long as the lanes beside it.
  assert.match(below, /<details class="wf-fold"><summary><svg class="ic ic--sm" aria-hidden="true"><use href="#i-chev-r"><\/use><\/svg><b>Drive&#39;s record<\/b><span>4 of the last 4 the same<\/span><\/summary><div class="wf-fold__b"><dl class="wf-props"><div><dt>Shadow record<\/dt>/);
  assert.match(below, /<dt>Shadow record<\/dt><dd><span>4 of the last 4 the same; real starts open at 9 of the last 10 the same; 6 more starts to compare<\/span>/);
  assert.match(below, /<button class="btn btn--sm" type="button" disabled>Switch real starts on<\/button>/, "shut below the bar");
  assert.match(below, /<dt>Would start now<\/dt><dd><span><span class="code" title="github:acme\/web#1">web#1<\/span>, the next issue in Now that nothing works on<\/span>/);
  assert.match(below, /<dt>Starts with<\/dt><dd><span><a class="link" href="\/automation\/triggers\/6">fix \(Trigger 6\)<\/a>/, "the label automation that opts in");
  assert.match(below, /data-action="roadmap-drive-stop"[^]*?Stop every project&#39;s drive/);
  // At the bar: the press opens, in the danger tone, as its confirm is.
  const met = (await keep(data({ mode: "drive", drive: { journal: journal("now-empty"), compared: compared(9, 1) } }))).panel;
  assert.match(met, /<form class="act" data-action="roadmap-drive-on" autocomplete="off"><input type="hidden" name="project" value="web"><button class="btn btn--sm btn--danger" type="submit">Switch real starts on<\/button><\/form>/);
  assert.match(met, /<dt>Would start now<\/dt><dd><span>nothing: Now is empty<\/span>/, "why drive started nothing");
  assert.match(met, /9 of the last 10 the same; met: real starts may be switched on/);
  // On: its switch off; stopped: Resume.
  const on = (await keep(data({ mode: "drive", drive: { journal: journal("no-trigger"), compared: compared(9, 1), real: { on: true, by: "alice" } } }))).panel;
  assert.match(on, /data-action="roadmap-drive-off"[^]*?Switch real starts off/);
  assert.match(on, /<dt>Real starts<\/dt><dd><span>on, switched on by alice<\/span>/);
  assert.match(on, /nothing: no label trigger that is switched on opts in to this project&#39;s drive \(run\.roadmapDrive\)/);
  const stopped = (await keep(data({ mode: "drive", drive: { journal: journal("queue-unread"), compared: [], stopped: { by: "bob" } } }))).panel;
  assert.match(stopped, /data-action="roadmap-drive-resume"[^]*?Resume drive/);
  assert.match(stopped, /stopped for every project by bob; a person resumes it/);
  assert.match(stopped, /No start has been compared yet/);
  // Issue #1321: what was passed over for its machine is named beside what started instead, with how a person frees it.
  const passed = (await keep(data({ mode: "drive", drive: { journal: journal("next-in-now", { start: "started", passed: [{ ref: R(2), start: "machine-away" }, { ref: R(3), start: "machine-paused" }, { ref: R(4), start: "nonsense" }] }), compared: compared(9, 1) } }))).panel;
  assert.match(passed, /<dt>Passed over<\/dt><dd><span><span class="code" title="github:acme\/web#2">web#2<\/span>, not started: the machine it was placed on is not running\. It goes once that one is back; to start it on another, take it out of Now and put it back; <span class="code" title="github:acme\/web#3">web#3<\/span>, not started: the queue of the machine it was placed on is paused, and it goes once that is resumed<\/span>/);
  assert.match((await keep(data({ mode: "drive", drive: { journal: journal("waits-for-machine", { waits: { ref: R(2), on: [] } }), compared: [] } }))).panel, /nothing yet: the first item in Now it could start waits for the machine it was placed on: <span class="code" title="github:acme\/web#2">/);
  // No label automation opts in: said, and drive starts nothing.
  assert.match((await keep(data({ mode: "drive", drive: { journal: [], compared: [] }, triggers: [KEEPER] }))).panel, /no label automation opts in yet \(run\.roadmapDrive with this project\), so drive starts nothing/);
  // A viewer reads the record and has no switch.
  const viewer = (await keep(data({ mode: "drive", drive: { journal: journal("next-in-now"), compared: compared(9, 1) } }), { role: "viewer" })).panel;
  assert.match(viewer, /<small>9 of 10<\/small>/);
  assert.doesNotMatch(viewer, /roadmap-drive-/);
});
