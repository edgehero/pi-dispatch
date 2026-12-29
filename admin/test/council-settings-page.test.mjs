// Issue #1242: a project's council on its Settings page, and the switch of an automation's page, as the server draws them: each role's
// part, each state, and a form that sends back what it shows through the browser script's own reading of it.
import assert from "node:assert/strict";
import { barLike } from "./helpers/preview-bar.mjs";
import { html } from "../src/console/html.mjs";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import * as nodeFs from "node:fs";
import { storedCouncil } from "@edgehero/pi-dispatch/council-settings";
import { ACTIONS, actionNamed } from "../src/console/actions.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { councilRecord as recordPanel, COUNCIL_SETTINGS_PANELS } from "../src/console/panels/council-settings.mjs";
import { triggerCouncil, triggerCouncilPart } from "../src/console/panels/trigger-council.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { councilModelChoices, councilSettingsView, standingAnswersOf } from "../src/council-settings-view.mjs";
import { COUNCIL_KINDS } from "../src/council-words.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import * as RM from "../src/read-model.mjs";
import * as WP from "../src/write-plans.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { COUNCIL_FIXTURE, COUNCIL_RECORDS, COUNCIL_SETTINGS_DRAW, MET, councilOf, councilRecord, councilSettingsPage, councilStoreOf, councilWho, countsOf, switchOf } from "./helpers/council-settings-goldens.mjs";
import { Event, parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** The council's own panels on its page (issue #1709): the form stands in the last, and its fields in the others name it. */
const panelOf = (page) => [...page.matchAll(/<section id="p-wpcc-[a-z]+"[^>]*>([^]*?)<\/section>/g)].map((m) => m[1]).join("");
const textOf = (markup) => markup.replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** The browser script's own `bodyOf`, over the form as the page holds it. */
const bodyOf = (() => {
  const own = (name) => { const at = CONSOLE_SCRIPT.indexOf(`function ${name}(`); return CONSOLE_SCRIPT.slice(at, CONSOLE_SCRIPT.indexOf("\n  }", at) + 4); };
  return new Function(`${own("withPicked")}; ${own("bodyOf")}; return bodyOf;`)();
})();
function formIn(markup) {
  const doc = parseDocument(`<html><body>${markup}</body></html>`);
  const form = doc.querySelector("form#cst") ?? doc.querySelector("form");
  if (!form.elements) Object.defineProperty(form, "elements", { value: [...form.querySelectorAll("input"), ...form.querySelectorAll("select"), ...form.querySelectorAll("textarea"), ...form.querySelectorAll("button")] });
  return form;
}

test("the form holds every setting and sends back what it shows: an untouched one changes nothing", async () => {
  const dir = tempDir("council-page-");
  const projectsFile = join(dir, "projects.json");
  const council = councilOf();
  writeFileSync(projectsFile, JSON.stringify({ version: 5, projects: [{ id: "billing", members: ["github:acme/billing"], council: storedCouncil(council) }] }));
  const ctx = { a: { rm: RM, plans: WP, paths: { projectsFile, scopedLimitsPath: join(dir, "l.json"), triggersPath: null, settingsFile: join(dir, "s.json"), globalPiDir: null }, env: {} }, fs: nodeFs, session: { role: "operator", name: "ops" }, config: {} };
  const panel = panelOf(await councilSettingsPage());
  const form = formIn(panel);
  assert.equal(form.getAttribute("data-action"), "council-settings");
  assert.ok(form.hasAttribute("data-at-once"), "what only narrows goes without a Confirm");
  const body = bodyOf(form);
  const strange = Object.keys(body).filter((key) => !actionNamed("council-settings").fields.includes(key));
  assert.deepEqual(strange, []);
  assert.deepEqual([body.mode, body.rounds, body["role-2"], body["model-2"], body["may-scope"], body["may-product"], body.decisionModel], ["shadow", "2", "maintainer", "openai/gpt-5.2", true, undefined, COUNCIL_FIXTURE.decisionModel]);
  const same = await actionNamed("council-settings").preview(body, ctx);
  assert.match(same.unchanged ?? JSON.stringify(same.refusal), /says this already/);
  // Moved as a person moves it: one switch off, a member taken out, a cap lowered.
  const moved = await actionNamed("council-settings").preview({ ...body, "leave-3": true, maxCostUsd: "0.10" }, ctx);
  assert.deepEqual(moved.plan.after.members.map((m) => m.role), ["risk", "maintainer"]);
  // Every field the form names is one the script reads, and every field the action takes by place or box has its control.
  const names = new Set([...panel.matchAll(/\sname="([^"]+)"/g)].map((m) => m[1]));
  for (const { word } of COUNCIL_KINDS) assert.ok(names.has(`may-${word}`), word);
  assert.ok([1, 2, 3, 4].every((n) => ["role", "model", "looks"].every((key) => names.has(`${key}-${n}`)) && names.has(`leave-${n}`) === (n < 4)), "the three members, each with the box that takes it out, and one place to add a fourth");
});

test("each role reads its part: no note and nothing a member looks for reaches a viewer, and no console without changes draws a control", async () => {
  const secretWords = [COUNCIL_FIXTURE.notes, COUNCIL_FIXTURE.members[0].looksFor, "Keep the v1 client", "Drop it"];
  const operator = await councilSettingsPage();
  for (const words of secretWords) assert.ok(operator.includes(words), `an operator reads ${words}`);
  const viewer = await councilSettingsPage({ role: "viewer" });
  for (const words of secretWords) assert.ok(!viewer.includes(words), `a viewer never reads ${words}`);
  const given = councilSettingsView({ project: "billing", council: councilOf(), role: "viewer", acts: false });
  assert.ok(given.members.length === 3 && given.members.every((m) => !("looksFor" in m)) && given.notes === undefined && given.hasNotes === true, "nor is any handed to its page");
  const said = textOf(panelOf(viewer));
  for (const words of ["Risk on anthropic claude-opus-5-5", "$0.80", "$3.00", "5 minutes", "Security, and money over a cap a person's", "Its decision notes are set. An operator reads them.", "It chose as the person did 8 of 9 times", "Not as a person chose billing#122"]) assert.ok(said.includes(words), `${words} in ${said}`);
  const readOnly = panelOf(await councilSettingsPage({ readOnly: true }));
  assert.ok(textOf(readOnly).includes(COUNCIL_FIXTURE.notes), "an operator reads the notes where nothing can be changed");
  assert.ok(textOf(readOnly).includes(COUNCIL_FIXTURE.members[0].looksFor), "and what each member looks for, which a viewer is not given");
  for (const [name, markup] of [["viewer", panelOf(viewer)], ["read-only", readOnly]]) assert.doesNotMatch(markup, /<form|<input|<button|<textarea|type="checkbox"/, name);
  // A miss opens the council it is of, for each role that may read that page.
  for (const html of [operator, viewer]) assert.ok(panelOf(html).includes(`href="/projects/billing/council?run=${COUNCIL_RECORDS[8].id}"`));
  // An agent's copy of a project has no council in it, so its page says that alone, and the copy itself holds none of the words.
  for (const [id, draw] of COUNCIL_SETTINGS_PANELS) {
    const drawn = draw({ role: "agent", data: { projectView: { id: "billing", state: "ready", council: councilOf() } } });
    if (id === "p-wpcc-mode") assert.match(textOf(String(drawn)), /^Not in an agent's copy This page is a person's, so it shows an agent token nothing\.$/);
    else assert.equal(drawn, null, id);
  }
  const copy = JSON.stringify(agentReadProjection({ projectView: { id: "billing", state: "ready", council: councilOf() }, councilRecord: { tally: { misses: [{ would: "Keep the v1 client" }] } } }));
  for (const words of secretWords) assert.ok(!copy.includes(words), words);
});

test("a project without a council is offered three roles, no model and nothing it may decide; while Valkey does not answer the settings still are the file's", async () => {
  const none = panelOf(await councilSettingsPage({ council: null, give: "1", store: councilStoreOf([], { decisions: 0 }) }));
  const body = bodyOf(formIn(none));
  assert.deepEqual([body.drawn, body.mode, body["role-1"], body["role-2"], body["role-3"], body["model-1"]], ["none", "shadow", "risk", "maintainer", "cost", undefined]);
  assert.ok(!COUNCIL_KINDS.some(({ word }) => body[`may-${word}`] !== undefined));
  assert.doesNotMatch(none, /It chose as|has not been compared/, "nothing it never did is counted");
  const unread = textOf(panelOf(await councilSettingsPage({ store: null })));
  assert.match(unread, /How it did is not known/);
  assert.match(unread, /could not be read \(is Valkey reachable\?\), so nothing is settled\. The settings here are the file's, and hold\./);
  assert.match(unread, /earlier decisions, which could not be counted/);
  assert.doesNotMatch(unread, /\b0 of 0|it would have settled, 0 agreed/);
});

test("the counts are counts of records: thirty days of councils and their cost, what came to a person and why, and one council's agreement alone", async () => {
  const read = (records, over = {}, held = null) => countsOf(councilStoreOf(records, over), councilWho(), { texts: true, held });
  const got = await read(COUNCIL_RECORDS);
  assert.deepEqual([got.councils, got.sent, got.tally.would, got.tally.agreed, got.decisions], [16, 7, 9, 8, 23]);
  assert.deepEqual(got.why, ["outside-mandate", "split", "thin-context"]);
  assert.deepEqual([got.bar, got.running], [{ requests: 9, agreed: 8, met: false }, 0]);
  assert.equal(got.costMicros, COUNCIL_RECORDS.reduce((sum, r) => sum + (r.costMicros ?? 0), 0));
  assert.deepEqual(got.tally.misses, [{ id: COUNCIL_RECORDS[8].id, kind: "question", item: "github:acme/billing#122", runId: COUNCIL_RECORDS[8].request.runId, ask: "Keep the v1 client?", would: "Keep the v1 client", chose: "Drop it", ended: null }]);
  assert.deepEqual(got.newest, [true, true, false, true, true, true, true, true, true], "each of the newest, as its mark stands");
  // Past thirty days a council is no part of the counts; another council's is counted as a council and never as agreement.
  const old = councilRecord(40, { outcome: "would-settle", agreed: true, hours: 31 * 24 });
  const other = councilRecord(41, { outcome: "would-settle", agreed: true, hours: 5, setup: councilWho(councilOf({ rounds: 1 })).setup });
  const more = await read([...COUNCIL_RECORDS, old, other]);
  assert.deepEqual([more.councils, more.tally.would], [17, 10], "the tally is over all that is kept of this council");
  // One that still votes is a council and not yet a request sent on, and one nobody decided counts neither way.
  const open = await read([councilRecord(50, { outcome: "would-settle", hours: 1 }), councilRecord(51, { outcome: "split", hours: 1, state: "voting" })]);
  assert.deepEqual([open.councils, open.sent, open.tally.would, open.running], [2, 0, 0, 1]);
  // What the switch of decide mode keeps counts in the same list, so the page says what a settle is judged by (issue #1241): here two
  // misses whose records are gone, one that stands in both, and nothing of a switch that other judges were given.
  const gone = (n, agreed) => ({ id: String(n).repeat(64), at: NOW - n * 1000, agreed });
  const held = { ...councilWho(), on: true, proof: [gone(1, false), gone(2, false), { id: COUNCIL_RECORDS[8].id, at: COUNCIL_RECORDS[8].at, agreed: false }] };
  const kept = await read(COUNCIL_RECORDS, {}, held);
  assert.deepEqual([kept.bar, kept.tally.would, kept.tally.agreed, kept.tally.misses.length, kept.tally.more], [{ requests: 10, agreed: 7, met: false }, 11, 8, 1, 2]);
  for (const odd of [{ ...held, setup: "f".repeat(64) }, { ...held, older: true }, { newer: true }]) assert.equal((await read(COUNCIL_RECORDS, {}, odd)).tally.would, 9);
  const taken = councilRecord(52, { outcome: "taken-over", hours: 1 });
  assert.equal((await read([taken])).sent, 0, "a person was first: the council sent nothing on");
});

test("a council that decides says since when, by whom, how much of what it may it settled, and the way back; one that is back says why, and a file that says decide alone is told from both (issue #1241)", async () => {
  const flat = (html) => textOf(html).replace(/ ([.,:;])/g, "$1");
  const draw = async (name) => { const html = panelOf(await COUNCIL_SETTINGS_DRAW[name]()); return { html, said: flat(html) }; };
  const on = await draw("project-council-deciding.operator");
  assert.match(on.said, /It chose as you did 9 of 10 times It decides since 4 Oct 11:39 UTC, by ops\. It settled 4 requests in the last 24 hours, of the 10 it may, and sent you 3 this week\. At 8 of 10 it is back in shadow by itself\. Back to shadow/);
  assert.match(on.html, /<form class="act" data-action="council-decide-off" data-at-once autocomplete="off"><input type="hidden" name="project" value="billing">/);
  assert.ok(!on.html.includes('data-action="council-decide-on"') && /value="decide" form="cst" checked>/.test(on.html), "the mode shows it");
  const viewer = await draw("project-council-deciding.viewer");
  assert.ok(viewer.said.includes("since 4 Oct 11:39 UTC. It settled 4 requests") && !viewer.said.includes("by ops") && !viewer.html.includes("council-decide"), viewer.said);
  const back = await draw("project-council-back.operator");
  assert.match(back.said, /It may decide at 9 of 10: 8 of its newest 10 agreed, and 9 have to\. Back in shadow by itself\. 7 Oct 19:39 UTC: 8 of its newest 10 agreed, and 9 have to\. Every request comes to you again\./);
  const page = async (over) => flat(panelOf(await councilSettingsPage({ council: councilOf({ mode: "decide" }), store: councilStoreOf([]), ...over })));
  assert.match(await page({ held: switchOf({ ended: "changed" }) }), /it became another council: its members, their models, the rounds, the notes, the project's repositories or the release's rules changed, or it may decide more/);
  assert.match(await page({ held: switchOf({ ended: "restored" }) }), /Valkey's data was put back, which does not know what you said since/);
  // Nobody's switch: never opened, or a person's own way back. Neither is the council's own doing.
  for (const [held, words] of [[null, "Decide in the file, without your switch. projects.json says decide, and you have not let it decide here, so it works as shadow."], [switchOf({ ended: "person" }), "Its switch is off. 4 Oct 11:39 UTC: projects.json says decide, and its switch was turned off, so it works as shadow."]]) { const said = await page({ held }); assert.ok(said.includes(words) && !said.includes("by itself"), said.slice(-900)); }
  assert.ok((await page({ held: null, role: "viewer" })).includes("projects.json says decide, and nobody has let it decide here"));
  // The switch still on, and nothing that a worker looked at yet: changed by hand, below its bar, or an older copy. A person did let it decide, so nobody says they did not.
  const changed = await draw("project-council-changed.operator");
  assert.match(changed.said, /Another council by now\. It changed since you let it decide, so it is another council now: its members, their models, the rounds, .* are others, or it may decide more\. Every request comes to you again\./);
  assert.ok(!changed.said.includes("not let it decide") && !changed.said.includes("It decides"), changed.said);
  assert.match(await page({ held: switchOf({ agreed: 8 }) }), /Back in shadow by itself\. 8 of its newest 10 agreed, and 9 have to\./);
  assert.match(await page({ held: { ...switchOf(), older: true } }), /Back in shadow by itself\. Valkey's data was put back, which does not know what you said since\./);
  // A request it settled itself and a person said no to: what it had chosen, and how they said it, in the same list as the others.
  assert.match(back.said, /It settled it as "Keep the v1 client", and you stopped its run\. billing#261 .*It settled it as "Keep the v1 client", and you answered otherwise on the issue\. billing#262/);
  assert.match(await page({ store: councilStoreOf([{ ...councilRecord(70, { outcome: "settled", hours: 2 }), mode: "decide", would: "keep", settled: { at: NOW, runId: "gh-x" }, person: { choice: null, by: "person", at: NOW, ended: "steered", agreed: false } }]), role: "viewer" }), /It settled this one itself It settled it, and a person steered its run\. billing#270/);
  // A switch beside another council, or with a later release's word in it, opens nothing and decides nothing.
  assert.doesNotMatch(await page({ held: { ...switchOf(), setup: "0".repeat(64) } }), /It decides since/);
  assert.match(await page({ held: { newer: true } }), /A later pi-dispatch wrote its switch, so this console does not change it/);
  const way = await draw("project-council-in-the-way.operator");
  assert.match(way.said, /It chose as you did 9 of 10 times Something has to change first\. A machine runs an older release build3 runs 5\.7\.0, which would take the run that goes on for one a person answered\. Upgrade every machine to this release first\. Upgrade/);
  assert.match(way.html, /href="\/[a-z\/]+">Upgrade<\/a>/, "and the way to it");
  assert.ok(!way.said.includes("It may decide:"), "nothing is offered while something is in the way");
  assert.match(way.said, /An automation has no dollar cap fix asks questions a council could answer, and its runs have no dollar cap at all\. Give it one, or the deployment, or leave the council out of it\. Open fix/);
  assert.ok(!way.html.includes("Let the council decide"), "and no press until then");
});

test("how far the record is from its bar is said over the newest ten, whether the next one may differ with it, and the press opens there alone", async () => {
  const page = async (records, over = {}) => textOf(panelOf(await councilSettingsPage({ store: councilStoreOf(records), ...over })));
  const runs = (...of) => of.flatMap(([agreed, n]) => Array.from({ length: n }, () => agreed)).map((agreed, n) => councilRecord(60 + n, { outcome: "would-settle", agreed, hours: 1 + n }));
  for (const [records, small, closed] of [
    [COUNCIL_RECORDS, "It chose as you did 8 of 9 times", "It may decide at 9 of 10: 1 more request to go. The next one has to agree."],
    [runs([true, 9]), "It chose as you did 9 of 9 times", "It may decide at 9 of 10: 1 more request to go."],
    [runs([true, 4], [false, 1]), "It chose as you did 4 of 5 times", "It may decide at 9 of 10: 5 more requests to go. All of them have to agree."],
    [runs([true, 4], [false, 2]), "It chose as you did 4 of 6 times", "It may decide at 9 of 10: 4 more requests to go. Too many differed, so it takes newer ones."],
    [runs([true, 9], [false, 1]), "It chose as you did 9 of 10 times", "It may decide: "],
    [runs([true, 8], [false, 2]), "It chose as you did 8 of 10 times", "It may decide at 9 of 10: 8 of its newest 10 agreed, and 9 have to."],
    // Eleven wrong since nine right is no record that meets a bar, however many are counted; and a bad start is left behind.
    [runs([false, 11], [true, 9]), "It chose as you did 0 of 10 times", "It may decide at 9 of 10: 0 of its newest 10 agreed, and 9 have to."],
    [runs([true, 10], [false, 11]), "It chose as you did 10 of 10 times", "It may decide: "],
  ]) {
    const said = await page(records);
    assert.ok(said.includes(small) && said.includes(closed), `${small} / ${closed} in ${said.slice(said.indexOf("It chose as"), said.indexOf("Its members"))}`);
    assert.doesNotMatch(said, /\b(?:1[1-9]|[2-9]\d) of 10\b/);
    assert.equal(said.includes("Let the council decide"), !closed.includes(" at "), "the press stands where it may");
  }
  // The press is there where nothing is in the way, for an operator whose console takes changes, and not there for every reason else.
  const press = async (over) => { const html = panelOf(await councilSettingsPage({ store: councilStoreOf(MET), ...over })); return [html.includes('data-action="council-decide-on"'), />Let the council decide</.test(html.replace(/<svg.*?<\/svg>/gs, ""))]; };
  assert.deepEqual(await press({}), [true, true]);
  for (const [what, over] of [["a viewer", { role: "viewer" }], ["a read-only console", { readOnly: true }]]) assert.deepEqual(await press(over), [false, false], what);
  for (const [what, over] of [["an older worker", { hosts: [{ name: "old", jobDataVersion: "21" }] }], ["hosts unread", { hosts: null }], ["no automations read", { triggersPath: "/nowhere.json" }], ["below the bar", { store: councilStoreOf(COUNCIL_RECORDS) }]]) assert.deepEqual(await press(over), [false, false], what);
  assert.match(await page(MET, { store: null }), /Its record could not be read \(is Valkey reachable\?\), so nothing is settled\./);
  const all = await page(runs([false, 11], [true, 9]));
  assert.match(all, /Those are its newest 10\. Of all 20 it would have settled, 9 were what you chose\..*\$[\d.]+ in 30 days/, "all of them, and what they cost");
  assert.match(await page(COUNCIL_RECORDS, { council: councilOf({ mode: "advise" }) }), /Only a council in shadow notes what it would have settled\./);
});

// ---- the form in the browser ------------------------------------------------------------------------------------------------

const COUNCIL_URL = "/api/act/council-settings";
/** The page in the script's stand-in, its form sent, and the previews asked so far. */
const typed = (w, field, value) => { w.type(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); };
async function sendForm(change = (page, f) => typed(page, f.elements["looks-2"], "what was decided")) {
  const w = runConsoleScript(CONSOLE_SCRIPT, await councilSettingsPage(), { url: "/projects/billing/settings/council" });
  const form = w.document.querySelector('form[data-action="council-settings"]');
  change(w, form);
  w.submit(form);
  const bar = (lines) => String(barLike({ title: "Change billing's council", lines, confirmLabel: "Change the council", expiresAt: NOW + 300_000, now: NOW }));
  return { w, form, asked: () => w.fetch.calls.filter((c) => c.url === `${COUNCIL_URL}/preview`).map((c) => JSON.parse(c.init.body)), confirms: () => w.fetch.calls.filter((c) => c.url === `${COUNCIL_URL}/confirm`).length, answer: (lines, over = {}) => w.fetch.open(`${COUNCIL_URL}/preview`).answer(200, { ticket: "tk-1", action: "council-settings", html: bar(lines), ...over }) };
}
const enough = (value) => html`$${value} holds every vote <button class="btn btn--sm" type="button" data-put="maxCostUsd" data-put-value="${value}">Put $${value} in the form</button>`;

test("one press puts the cap that holds every vote in the form and asks its preview again, where it waits for a Confirm; what else is typed stays", async () => {
  const { w, form, asked, confirms, answer } = await sendForm((page, f) => typed(page, f.elements["looks-1"], "what breaks"));
  const slot = w.document.getElementById("confirm-slot");
  await answer([enough("0.91")]);
  assert.deepEqual([asked().length, asked()[0].maxCostUsd, asked()[0]["looks-1"]], [1, "0.80", "what breaks"]);
  slot.querySelector("[data-put]").click();
  assert.equal(form.elements.maxCostUsd.value, "0.91", "in the field, where the person sees it");
  assert.deepEqual([asked().length, asked()[1].maxCostUsd, asked()[1]["looks-1"], confirms()], [2, "0.91", "what breaks", 0], "previewed as any change is, and nothing written");
  // Even an answer that calls it one to apply at once waits: the person has not read this preview yet.
  await answer(["x"], { atOnce: true });
  assert.deepEqual([confirms(), slot.hidden], [0, false]);
  // A name that is no field of the form puts nothing anywhere and asks nothing.
  const odd = await sendForm();
  await odd.answer([html`<button type="button" data-put="project" data-put-value="web">x</button><button type="button" data-put="nope" data-put-value="1">y</button>`]);
  odd.w.document.getElementById("confirm-slot").querySelector('[data-put="nope"]').click();
  assert.equal(odd.asked().length, 1);
});

test("the form goes the one way for a press that applies at once: confirmed by the page where the server says so, shown where it does not", async () => {
  const quiet = await sendForm();
  await quiet.answer(["x"], { atOnce: true });
  assert.deepEqual([quiet.confirms(), quiet.w.document.getElementById("confirm-slot").hidden], [1, true]);
  const loud = await sendForm();
  await loud.answer(["Its shadow record starts again"], { atOnce: false });
  assert.deepEqual([loud.confirms(), loud.w.document.getElementById("confirm-slot").hidden], [0, false]);
});

test("issue #1709: a council with every switch off says that each request still comes to its reader, and one that may decide something does not say it", async () => {
  const said = (who) => new RegExp(`With every switch off, each request still comes to ${who}\\.`);
  const none = { council: councilOf({ mandate: { classes: [], gates: [] } }) };
  assert.match(panelOf(await councilSettingsPage(none)), said("you"));
  assert.match(panelOf(await councilSettingsPage({ ...none, role: "viewer" })), said("a person"));
  assert.doesNotMatch(panelOf(await councilSettingsPage()), said("(?:you|a person)"));
});

test("that no council starts on these settings stands on the card as long as it is true, with what is short, in words for who reads it", async () => {
  const said = async (over, page = {}) => { const text = textOf(panelOf(await councilSettingsPage({ council: councilOf(over), ...page }))); return /No council starts yet: .*? comes to (?:you|a person)\./.exec(text)?.[0] ?? null; };
  assert.equal(await said({}), null);
  assert.equal(await said({ notes: undefined }), "No council starts yet: it has none of your decision notes. Until then every request comes to you.");
  assert.match(await said({ maxCostUsd: "0.01" }), /^No council starts yet: \$0\.01 is too little to start one on these models, which takes \$0\.\d\d\. Until then every request comes to you\.$/);
  assert.match(await said({ maxCostUsd: "0.01", notes: undefined }), /none of your decision notes, and \$0\.01 is too little to start one on these models/);
  assert.equal(await said({ notes: undefined }, { role: "viewer" }), "No council starts yet: it has none of a person's decision notes. Until then every request comes to a person.");
  assert.equal(await said({ mode: "off", notes: undefined }), null, "one that is off is not waiting for anything");
});

test("the chat's line offers an Undo only for the act the console keeps one for, from the tool that makes that change, whatever a stream says", async () => {
  const { partView } = await import("../src/console/chat-parts.mjs");
  const { drawMessage } = await import("./helpers/chat-draw.mjs");
  const raw = (over = {}, tool = "dispatch_council_narrow") => ({ type: `tool-${tool}`, toolCallId: "k1", state: "output-available", input: {}, output: { kind: "done", action: "council-narrow", said: ["web's council: done"], undo: { action: "council-undo", body: { project: "web", add: ["scope"] }, note: "Undo." }, ...over } });
  const part = (...args) => partView(raw(...args)).done;
  assert.deepEqual(part().undo, { action: "council-undo", body: { project: "web", add: ["scope"] }, note: "Undo." });
  for (const undo of [{ action: "council-settings", body: { project: "web" } }, { action: "setting-set", body: { key: "maxTurns", value: "99" } }, { action: "council-undo", body: "x" }, { action: "council-undo" }, null, "council-undo"]) assert.equal(part({ undo }).undo, null, JSON.stringify(undo));
  for (const tool of ["dispatch_set", "dispatch_council_notes", "read"]) assert.equal(part({}, tool).undo, null, tool);
  assert.match(drawMessage({ id: "m", role: "assistant", parts: [raw()] }, { conv: "c1d2e3f4" }), /data-asked-by="chat=c1d2e3f4&(?:amp;)?card=k1"[^]*data-chat-undo>(?:<svg[^]*?<\/svg>)?Undo</);
  assert.doesNotMatch(drawMessage({ id: "m", role: "assistant", parts: [raw()] }), /data-chat-undo>/, "a line whose call cannot be named offers no press");
});

test("the automations that leave it out are named, and what cannot be read is said so", async () => {
  const dir = tempDir("council-page-");
  const path = join(dir, "triggers.json");
  const trigger = (council, flow) => ({ on: { type: "label", any: [flow] }, run: { kind: "github", flow, ...(council === undefined ? {} : { council }) } });
  const page = async (doc) => { writeFileSync(path, typeof doc === "string" ? doc : JSON.stringify(doc)); return textOf(panelOf(await councilSettingsPage({ triggersPath: path }))); };
  assert.match(await page({ triggers: [trigger(undefined, "fix"), trigger(true, "docs")] }), /Who uses it: every automation of billing\. docs/);
  assert.match(await page({ triggers: [trigger(false, "fix")] }), /every automation of billing\. fix turns it off\./);
  assert.match(await page({ triggers: [trigger(false, "fix"), { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv", flow: "docs", task: "x", council: false } }] }), /every automation of billing\. fix and nightly turn it off/);
  assert.match(await page("{"), /Who uses it: not known: the automations could not be read/);
  const answer = { id: "style", title: "Style", text: "Tabs.", projects: ["billing"], repo: "github:acme/billing" };
  assert.equal(await standingAnswersOf("billing", { triggersPath: null, fs: nodeFs }), null);
  writeFileSync(path, "{");
  assert.equal(await standingAnswersOf("billing", { triggersPath: path, fs: nodeFs }), null);
  // Issue #1317: an answer that is held back is one no council reads. What only the looks can say is asked, and not known where they do not answer.
  const held = (answers, counts) => { writeFileSync(path, JSON.stringify({ version: 24, triggers: [], standingAnswers: answers })); return standingAnswersOf("billing", { triggersPath: path, fs: nodeFs, ...(counts && { counts }) }); };
  const never = async () => assert.fail("nothing to ask");
  assert.deepEqual(await held([answer, { ...answer, id: "other", projects: ["shop"] }], never), { read: 1, held: 0 });
  assert.deepEqual(await held([answer, { ...answer, id: "unseen", text: "Tabs.\u{e0041}" }], never), { read: 1, held: 1 });
  const rests = { ...answer, id: "rests", sources: [{ repo: "github:acme/billing", path: "a.md", sha: "a".repeat(40) }] };
  assert.deepEqual(await held([answer, rests], async () => ({ answers: 2, reconfirm: 1 })), { read: 1, held: 1 });
  for (const counts of [async () => ({ answers: 2, reconfirm: null }), async () => null, async () => { throw new Error("down"); }]) assert.equal(await held([answer, rests], counts), null);
  // And the page says both numbers, the held back ones to each reader in their own words, and none where none is.
  const says = async (answers, row, role = "operator") => {
    writeFileSync(path, JSON.stringify({ version: 24, triggers: [], standingAnswers: answers }));
    const asked = [];
    const knowledge = { read: async (ask) => { asked.push([ask.role, ask.project]); return { state: "ok", counts: row === null ? [] : [{ project: "billing", ...row }] }; } };
    return [textOf(panelOf(await councilSettingsPage({ triggersPath: path, role, knowledge }))), asked];
  };
  assert.match((await says([answer], null))[0], /of billing, 1 standing answer, 23/);
  const [two, asked] = await says([answer, rests], { answers: 3, reconfirm: 1 });
  assert.match(two, /2 standing answers \(1 more held back until you agree again\), /);
  assert.deepEqual(asked, [["viewer", "billing"]], "the counts alone, of this project");
  assert.match((await says([rests], { answers: 3, reconfirm: 3 }, "viewer"))[0], /0 standing answers \(3 more held back until a person agrees again\), /);
  assert.match((await says([rests], null))[0], /its standing answers, which could not be counted/);
  // The models offered are those of the providers the deployment already uses, the council's own included.
  assert.deepEqual(councilModelChoices({ council: councilOf(), triggers: [{ provider: "google", model: "g" }], priced: ["anthropic/a", "google/g", "mistral/m", "openai/o"] }), ["anthropic/a", "google/g", "openai/o"]);
  assert.deepEqual(councilModelChoices({ council: null, triggers: null, priced: ["anthropic/a"] }), []);
});

// ---- the automation's own switch ------------------------------------------------------------------------------------------

const triggerView = (trigger, over = {}) => ({ role: "operator", readOnly: false, query: { index: 0 }, data: { triggerDetail: { trigger: { index: 0, type: "label", forge: "github", flow: "fix", ...trigger } }, triggerGets: { pageDigest: "a".repeat(64) }, snapshot: { projects: { projects: [{ id: "api", members: [], council: councilOf() }, { id: "web", members: [] }] } } }, ...over });

test("an automation's page says whether a council looks first, with a person's switch, and says nothing where there is no council to leave out", () => {
  const on = String(triggerCouncil(triggerView({})));
  assert.match(textOf(on), /^When it asks api's council looks first it votes on this automation's requests with named choices before they reach you Off: every request/);
  assert.match(on, /<form class="act" data-action="trigger-run-set" data-at-once[^>]*>/);
  assert.match(on, /role="switch" aria-checked="true"/);
  assert.deepEqual(bodyOf(formIn(on)), { index: 0, pageDigest: "a".repeat(64), key: "council", value: false });
  const off = String(triggerCouncil(triggerView({ council: false })));
  assert.match(off, /aria-checked="false"/);
  assert.equal(bodyOf(formIn(off)).value, true);
  const two = triggerView({});
  two.data.snapshot.projects.projects[1].council = councilOf();
  assert.match(textOf(String(triggerCouncil(two))), /api's and web's councils look first/);
  // Issue #1363: the Edit tab's closed line says it in the same words, one council that looks and two that look.
  assert.deepEqual([triggerView({}), two, triggerView({ council: false })].map((view) => triggerCouncilPart(view).line), ["api's council looks first", "api's and web's councils look first", "every request comes straight to you"]);
  const bare = triggerView({}, {});
  bare.data.snapshot.projects.projects = [{ id: "web", members: [], council: councilOf({ mode: "off" }) }];
  assert.equal(triggerCouncil(bare), null, "no council looks at anything here");
  bare.data.triggerDetail.trigger.council = false;
  assert.match(textOf(String(triggerCouncil(bare))), /Its project's council looks first/, "but one that is left out is said");
  for (const view of [triggerView({ type: "watch" }), triggerView({ command: "sync", flow: null }), triggerView({}, { role: "agent" })]) assert.equal(triggerCouncil(view), null);
  for (const view of [triggerView({}, { role: "viewer" }), triggerView({}, { readOnly: true })]) { const markup = String(triggerCouncil(view)); assert.doesNotMatch(markup, /<form|<button/); assert.match(markup, /aria-label="The council looks first: on"/); }
});

test("the switch off applies at once and comes back by a preview that says who reads the requests again, through the file's own funnel", async () => {
  const dir = tempDir("council-switch-page-");
  const triggersPath = join(dir, "triggers.json");
  const entry = { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix" } };
  writeFileSync(triggersPath, `${JSON.stringify({ triggers: [entry] }, null, 2)}\n`);
  const fileForms = createFileFormActions({ paths: { triggersPath }, env: {}, fs: nodeFs });
  const ctx = { a: { rm: RM, plans: WP, paths: { triggersPath }, env: {}, fileForms }, fs: nodeFs, session: { role: "operator", name: "ops" }, config: {} };
  const action = ACTIONS.find((a) => a.name === "trigger-run-set");
  const now = () => JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")).triggers[0];
  const off = await action.preview({ index: 0, pageDigest: triggerEntryDigest(entry), key: "council", value: false }, ctx);
  assert.equal(off.refusal, undefined, off.refusal);
  assert.equal(off.extra?.atOnce, true);
  assert.deepEqual([off.summary[0], action.done(off), action.confirmLabel(off)], ["Take the council off fix (Trigger 1)", "fix (Trigger 1): its requests come to you without the council", "Confirm: take the council off fix (Trigger 1)"], "it says what it does, of which automation");
  assert.ok(off.summary.includes("Its requests come to you without the council, and so do those of runs they start"), off.summary.join("\n"));
  assert.equal((await action.apply(off, ctx)).ok, true);
  assert.equal(now().run.council, false);
  const back = action.inverse(off);
  const on = await action.preview(back.body, ctx);
  assert.equal(on.refusal, undefined, on.refusal);
  assert.notEqual(on.extra?.atOnce, true, "on is never at once");
  assert.deepEqual([on.summary[0], action.done(on)], ["Let the council look first at fix (Trigger 1)", "fix (Trigger 1): the council looks first"]);
  assert.ok(on.summary.includes("Each member's provider reads the request, and each council may cost up to its cap"), on.summary.join("\n"));
  assert.match(String(action.undo(off)), /^Let the council look first at fix \(Trigger 1\) again/);
  assert.match(String(action.undo(on)), /^Take the council off fix \(Trigger 1\) again/);
  for (const line of [...off.summary, ...on.summary]) assert.doesNotMatch(line, /widens what its jobs may do|run\.council/, "the switch is no right of its jobs, and no field of a file");
  assert.equal((await action.apply(on, ctx)).ok, true);
  assert.deepEqual(now(), entry, "the Undo leaves the entry as it was");
  // An automation is named as everywhere (issue #1359): its own name, else its skill and its row.
  for (const [named, on, run, name] of [[{ name: "Nightly docs" }, { type: "cron", id: "docs-nightly", pattern: "0 3 * * *" }, { kind: "local", folder: "/srv/docs", flow: "docs", task: "x" }, "Nightly docs"], [{}, { type: "comment", phrase: "@pi" }, { kind: "github", flow: "fix" }, "fix (Trigger 1)"], [{}, { type: "pull_request", action: ["opened"] }, { kind: "github", flow: "review" }, "review (Trigger 1)"]]) {
    writeFileSync(triggersPath, `${JSON.stringify({ triggers: [{ ...named, on, run }] }, null, 2)}\n`);
    const got = await action.preview({ index: 0, pageDigest: triggerEntryDigest({ ...named, on, run }), key: "council", value: false }, ctx);
    assert.equal(got.summary?.[0], `Take the council off ${name}`, got.refusal);
  }
  writeFileSync(triggersPath, `${JSON.stringify({ triggers: [entry] }, null, 2)}\n`);
  // Another key of the same form is never at once, whatever its value.
  const other = await action.preview({ index: 0, pageDigest: triggerEntryDigest(entry), key: "retainSandbox", value: false }, ctx);
  assert.notEqual(other.extra?.atOnce, true);
});

test("the switch off applies at once while a council of any project waits or votes too, and its banner says that one may have ended", async () => {
  const dir = tempDir("council-switch-live-");
  const [triggersPath, projectsFile] = [join(dir, "triggers.json"), join(dir, "projects.json")];
  const entry = { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix" } };
  writeFileSync(triggersPath, `${JSON.stringify({ triggers: [entry] }, null, 2)}\n`);
  const council = storedCouncil(councilOf());
  writeFileSync(projectsFile, JSON.stringify({ version: 5, projects: [{ id: "api", members: ["github:acme/api"], council }, { id: "web", members: ["github:acme/web"], council }, { id: "docs", members: ["github:acme/docs"] }] }));
  const asked = [];
  const ask = async (of, paths = { triggersPath, projectsFile }) => {
    const fleet = of === undefined ? undefined : { councilRecord: async (id) => { asked.push(id); return of[id] ?? { running: 0, tally: { would: 0, agreed: 0 } }; } };
    const ctx = { a: { rm: RM, plans: WP, paths, env: {}, fleet, fileForms: createFileFormActions({ paths, env: {}, fs: nodeFs }) }, fs: nodeFs, session: { role: "operator", name: "ops" }, config: {} };
    const out = await ACTIONS.find((a) => a.name === "trigger-run-set").preview({ index: 0, pageDigest: triggerEntryDigest(entry), key: "council", value: false }, ctx);
    assert.equal(out.refusal, undefined, out.refusal);
    const said = out.summary.filter((line) => /waits? or votes?/.test(line));
    assert.deepEqual(actionNamed("trigger-run-set").bannerLines(out), said, "nobody read the preview, so the banner says the same");
    return [out.extra.atOnce, said];
  };
  const where = "where its request is this automation's, and that request comes to you";
  const tally = { would: 0, agreed: 0 };
  assert.deepEqual(await ask({}), [true, []]);
  assert.deepEqual(asked, ["api", "web"], "every project with a council, and no other");
  assert.deepEqual(await ask({ web: { running: 1, tally } }), [true, [`One council waits or votes now. It ends ${where}`]]);
  assert.deepEqual(await ask({ api: { running: 1, tally }, web: { running: 1, tally } }), [true, [`2 councils wait or vote now. Each ends ${where}`]]);
  assert.deepEqual(await ask({ web: { unread: true } }), [true, [`A council that waits or votes now ends ${where}`]]);
  assert.deepEqual(await ask(undefined), [true, [`A council that waits or votes now ends ${where}`]]);
  writeFileSync(projectsFile, "{");
  assert.deepEqual(await ask({}), [true, [`A council that waits or votes now ends ${where}`]], "a projects file nobody can read says nothing of its councils");
  assert.deepEqual(await ask(undefined, { triggersPath, projectsFile: join(dir, "none.json") }), [true, []], "no projects file, no council");
});

test("the press at the foot stands there once something is not saved, and goes when all is as it was; Enter before that sends nothing (#1709)", async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await councilSettingsPage(), { url: "/projects/billing/settings/council" });
  const form = w.document.querySelector('form[data-action="council-settings"]');
  const asked = () => w.fetch.calls.filter((c) => c.url === `${COUNCIL_URL}/preview`).length;
  assert.equal(form.hidden, true);
  w.submit(form);
  assert.equal(asked(), 0, "nothing changed, so there is nothing to preview");
  const was = form.elements.notes.value;
  typed(w, form.elements.notes, "Ask me about prices.");
  assert.equal(form.hidden, false);
  w.submit(form);
  assert.equal(asked(), 1);
  // Put back while the preview is open: the form stays under it, and goes with it.
  await w.fetch.open(`${COUNCIL_URL}/preview`).answer(200, { ticket: "tk-1", action: "council-settings", bar: String(barLike({ title: "Change billing's council", lines: ["x"], confirmLabel: "Change the council", expiresAt: NOW + 300_000, now: NOW })) });
  typed(w, form.elements.notes, was);
  assert.equal(form.hidden, false, "its preview is open");
  w.document.getElementById("confirm-slot").querySelector("[data-cancel]").click();
  assert.equal(form.hidden, true, "and nothing waits to be saved");
});

test("a miss is named by the start of what was asked, and a council that decides keeps its way back while its record cannot be read (#1709)", async () => {
  const long = await COUNCIL_SETTINGS_DRAW["project-council-long.operator"]();
  const record = textOf(panelOf(long));
  assert.match(record, /Keep the v1 client of the export, or drop it\? .{40,80}…/);
  assert.ok(record.length < 6000, `${record.length}: not the whole request`);
  const one = { page: "project-council", role: "operator", readOnly: false, now: NOW, data: { projectView: { id: "billing", state: "ready", editRefusal: null, council: councilOf({ mode: "decide" }) }, councilRecord: { unread: true }, councilStands: { mode: "decide" }, councilChoices: { models: [] } } };
  const back = String(recordPanel(one));
  assert.match(textOf(back), /how often it chose otherwise is not known\. It decides, by its switch\./);
  assert.match(back, /data-action="council-decide-off"/);
  const shadow = String(recordPanel({ ...one, data: { ...one.data, councilStands: null } }));
  assert.match(textOf(shadow), /so nothing is settled\./);
  assert.doesNotMatch(shadow, /council-decide-off/);
});
