import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { makeQuestionStore, publicQuestion, residentQuestionId } from "@edgehero/pi-dispatch/question-record";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { notOfferedRefs } from "../src/held-models.mjs";
import { answerResidentQuestion, changeTodo, keepTodoPhoto, planQuestionAnswer, planTodoChange, planTodoReport, RESIDENT_TODO_NO_ANSWER, todoPhotoOf } from "../src/job-actions.mjs";
import { ACTIONS } from "../src/console/actions.mjs";
import { parsePageQuery } from "../src/console/pages.mjs";
import { RESIDENT_CHANGE_AT, RESIDENT_EDIT_GROUPS, RESIDENT_EDIT_WORDS, residentEditForm } from "../src/console/panels/resident-edit.mjs";
import { residentNeeds, stateSentence } from "../src/console/panels/residents.mjs";
import { questionViewOf } from "../src/read-model.mjs";
import { residentAsks, residentAsksText } from "../src/residents-view.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { createResidentEntryActions, RESIDENT_ENTRY_FIELDS, RESIDENT_NEW_NAME_REFUSAL, residentChanges, residentEntryDigestOf } from "../src/resident-plans.mjs";
import { RESIDENTS_DRAW, RESIDENT_TODO_ID } from "./helpers/residents-goldens.mjs";
import { Event, parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1359, the WorkResidentEditCalm card since #1712: an always-on automation's Edit tab as lines, New always-on automation and the Always
 * on list with Needs a look, each drawn by the production page table over the fixture (`residents-goldens.mjs`) and driven by the
 * console's own script; and #1462: an always-on automation's To do, ticked, held and reported on its page, its report on its record
 * alone, with no job.
 */

const runs = (node) => (node.nodeType === 3 ? [node.data] : node.childNodes.flatMap(runs));
const textOf = (el) => runs(el).join(" ").replace(/\s+/g, " ").trim();

// ---- its Edit tab ----------------------------------------------------------------------------------------------------------

test("its Edit tab draws every field of its entry as a line with its value in the card's five groups, each closed, who changes it said, and the digest of the entry it drew", async () => {
  const doc = parseDocument(String(await RESIDENTS_DRAW["resident-edit.operator"]()));
  const form = doc.querySelector('form[data-structured="resident-entry"]');
  assert.equal(form.getAttribute("data-action"), "resident-edit");
  assert.equal(form.getAttribute("data-slot-to"), RESIDENT_CHANGE_AT, "its preview opens under the bar");
  assert.ok(doc.getElementById(RESIDENT_CHANGE_AT));
  assert.deepEqual(form.querySelectorAll("section").map((s) => [s.getAttribute("id"), textOf(s.querySelector("h2"))]), [["p-wrec-what", "What it does"], ["p-wrec-money", "Models and money"], ["p-wrec-where", "Where it runs"], ["p-wrec-reach", "What it may reach"], ["p-wrec-hears", "What it hears"]]);
  const lines = form.querySelectorAll("details[data-setting]");
  assert.ok(lines.every((l) => !l.hasAttribute("open")), "only what a person opens is open");
  const said = Object.fromEntries(form.querySelectorAll(".sets > li").map((li) => [textOf(li.querySelector("span")), textOf(li.querySelector("[data-setting-value]"))]));
  assert.deepEqual(said, {
    Name: "triage", "Is for": "Reads new issues and decides which job to queue next", Runs: "/triage", For: "web", "Keeps a page": "yes, and may ask you", "May propose notes": "no",
    Models: "drex-max-v2, gpt-5.5", "A day at most": "$4.00", "Once it is spent": "it goes on without its keys until 00:00 UTC, also with a higher limit",
    Machine: "build3, local", Image: "by its digest", Size: "1 GiB, 0.5 cores", "No beat for": "2 minutes is missed", "Stops after": "5 restarts in 10m",
    Hosts: "none", Keys: "2, by name", "Private endpoints": "none", "Writes to a forge": "no",
    Repositories: "web, api", Folders: "none", "Rules it follows": "nightly-tidy", "Text of an issue": "not read", "Messages from": "people, labeler", "May message": "labeler", "Shares files with": "labeler",
  });
  for (const id of ["p-wrec-reach", "p-wrec-hears"]) assert.match(textOf(doc.getElementById(id)), /only a person changes this/);
  for (const id of ["p-wrec-machine", "p-wrec-image"]) assert.ok(textOf(doc.getElementById(id)).includes(RESIDENT_EDIT_WORDS.person), id);
  // Every field a person's form changes has a control, but the name (fixed), its logins (issue #1605, drawn where there is a choice), a writer's, and what other pages set.
  const drawn = new Set(form.querySelectorAll("[data-entry]").map((el) => el.getAttribute("data-entry").split(".")[0]));
  const offered = RESIDENT_ENTRY_FIELDS.filter((f) => !["name", "logins", "starter", "console", "forge", "secretFiles", "expectedDigest", "unset", "unpair", "partners"].includes(f));
  assert.deepEqual(offered.filter((f) => !drawn.has(f)), [], "a model side's every field");
  assert.ok(RESIDENT_EDIT_GROUPS.flatMap((g) => g.fields).every((f) => RESIDENT_ENTRY_FIELDS.includes(f)), "the groups hold the planner's own fields");
  for (const f of new Set([...drawn].filter((x) => x !== "venue"))) assert.ok(form.querySelector(`[data-field-error="${f}"]`), `${f}: a refusal is said on its line`);
  assert.match(form.querySelector('input[name="expectedDigest"]').getAttribute("value"), /^[0-9a-f]{64}$/);
  // A secret's reference is never drawn back: its names are.
  const page = String(await RESIDENTS_DRAW["resident-edit.operator"]());
  assert.ok(!page.includes("op://vault"), "no reference");
  assert.match(page, /OPENROUTER_API_KEY, OPENAI_API_KEY/);
  // A writer has a forge in place of models.
  const writer = parseDocument(String(await RESIDENTS_DRAW["resident-edit-writer.operator"]()));
  assert.match(textOf(writer.getElementById("p-wrec-models")), /none, it writes to a forge .*A token and a model key never stand in one entry/);
  assert.ok(writer.querySelector('[data-entry="forge.profile"]') && writer.querySelector('[data-entry="secretFiles"]') && !writer.querySelector('[data-entry="models"]') && !writer.querySelector('[data-entry="secrets"]'));
  // A read-only console opens each line to read, and has no form and no bar.
  const ro = String(await RESIDENTS_DRAW["resident-edit-read-only.operator"]());
  assert.ok(!ro.includes('data-action="resident-edit"') && !ro.includes("data-setting-bar") && ro.includes("This console is read-only"));
  assert.match(ro, /<fieldset class="set-ro" disabled>/);
});

/** The Edit tab with the console's script running over it, and its form. */
async function editPage(state = "resident-edit.operator") {
  const w = runConsoleScript(CONSOLE_SCRIPT, String(await RESIDENTS_DRAW[state]()), { url: "/automation/residents/triage/edit" });
  const form = w.document.querySelector('form[data-structured="resident-entry"]');
  const box = (field) => form.querySelector(`[data-entry="${field}"]`);
  const move = (field, value) => {
    const el = box(field);
    if (el.type === "checkbox") el.checked = value;
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return { w, form, box, move, bar: () => form.querySelector("[data-setting-bar]") };
}

test("the bar says what is changed and not written yet, each line by its own name and values, and that it restarts; Discard takes it all back", async () => {
  const { w, form, move, bar } = await editPage();
  const words = () => textOf(bar().querySelector("[data-setting-words]"));
  assert.equal(bar().hidden, true, "nothing changed, no bar");
  move("dayHoldUsd", "5.00");
  move("egress", "openrouter.ai api.github.com");
  assert.equal(bar().hidden, false);
  assert.equal(textOf(bar().querySelector("[data-setting-count]")), "2 changes.");
  assert.equal(words(), "A day at most: $4.00 to $5.00. Hosts: openrouter.ai, api.github.com added.");
  assert.equal(textOf(bar().querySelector("[data-setting-then]")), "It restarts.");
  assert.deepEqual(form.querySelectorAll("[data-setting-moved]").map((l) => l.getAttribute("id")), ["p-wrec-hold", "p-wrec-hosts"]);
  // A line's fields are one change, however many of them moved.
  move("exchange.with", "other");
  move("exchange.out", "/srv/exchange/elsewhere");
  assert.equal(textOf(bar().querySelector("[data-setting-count]")), "3 changes.");
  assert.match(words(), /Shares files with: With labeler to other, It writes in \/srv\/exchange\/triage to \/srv\/exchange\/elsewhere\.$/);
  // A secret is never said back.
  move("secrets", '{"KEY":{"ref":"op://vault/item"}}');
  assert.match(words(), /Keys: Written again, as JSON changed\./);
  assert.ok(!textOf(bar()).includes("op://"));
  form.reset();
  w.timers.tick(1);
  assert.equal(bar().hidden, true);
  assert.equal(form.querySelectorAll("[data-setting-moved]").length, 0);
});

test("Preview sends each moved field whole, an emptied one unset and a group's parts together, with the name and the digest the page drew; its preview opens under the bar", async () => {
  const { w, form, move } = await editPage();
  move("dayHoldUsd", "5.00");
  move("restart.withinMinutes", "30");
  move("folder", "");
  move("venue", "local");
  w.submit(form);
  const call = w.fetch.calls.at(-1);
  assert.match(call.url, /\/api\/act\/resident-edit\/preview$/);
  assert.deepEqual(Object.keys(call.body).sort(), ["dayHoldUsd", "expectedDigest", "name", "restart", "unset"]);
  assert.equal(call.body.name, "triage");
  assert.equal(call.body.dayHoldUsd, "5.00");
  assert.deepEqual(call.body.restart, { withinMinutes: 30 }, "the parts a person gave; one left empty is the default");
  assert.deepEqual(call.body.unset, ["folder"]);
  const slot = w.document.getElementById("confirm-slot");
  const anchor = w.document.getElementById(RESIDENT_CHANGE_AT);
  assert.equal(slot.parentNode, anchor.parentNode, "the slot stands in the change's own panel");
  assert.equal(anchor.parentNode.childNodes.indexOf(slot), anchor.parentNode.childNodes.indexOf(anchor) + 1, "right after its place");
  // Its page switched off is the field unset; a heartbeat of none is false; a list is its words.
  const second = await editPage();
  second.move("pages", false);
  second.move("heartbeat", "none");
  second.move("reads.repos", "github:acme/web, github:acme/api, github:acme/docs");
  second.w.submit(second.form);
  const body = second.w.fetch.calls.at(-1).body;
  assert.deepEqual(body.unset, ["pages"]);
  assert.equal(body.heartbeat, false);
  assert.deepEqual(body.reads.repos, ["github:acme/web", "github:acme/api", "github:acme/docs"]);
  assert.deepEqual(body.reads.triggers, ["nightly-tidy"], "a group's other parts as the page drew them");
});

// ---- New always-on automation ------------------------------------------------------------------------------------------------

test("New always-on automation sends every field a person gave, its page asking, and the planner refuses the name the page holds", async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, String(await RESIDENTS_DRAW["resident-new.operator"]()), { url: "/automation/residents/new" });
  const form = w.document.querySelector('form[data-structured="resident-entry"]');
  assert.equal(form.getAttribute("data-action"), "resident-add");
  const set = (field, value) => { form.querySelector(`[data-entry="${field}"]`).value = value; };
  set("name", "release-notes");
  set("purpose", "Keep the release notes up to date");
  set("models", "openrouter/deepseek/deepseek-v3.2");
  set("command", "/release-notes");
  set("dayHoldUsd", "2.00");
  w.submit(form);
  const call = w.fetch.calls.at(-1);
  assert.match(call.url, /\/api\/act\/resident-add\/preview$/);
  assert.deepEqual(call.body, { purpose: "Keep the release notes up to date", models: ["openrouter/deepseek/deepseek-v3.2"], name: "release-notes", command: "/release-notes", dayHoldUsd: "2.00", pages: { questions: true } });
  // Issue #1792: what is filled in stands in a part of its own, its fields of the form by their `form`, and one typed there is sent too.
  const part = w.document.getElementById("p-waon-change"), outside = part.querySelectorAll("[data-entry]");
  assert.deepEqual(outside.map((el) => el.getAttribute("data-entry")), ["worker", "venue", "image", "folder", "egress", "memory", "cpus"]);
  for (const el of outside) assert.equal(el.getAttribute("form"), form.getAttribute("id"));
  part.querySelector('[data-entry="egress"]').value = "a.example, b.example";
  part.querySelector('[data-entry="memory"]').value = "2g";
  w.submit(form);
  assert.deepEqual([w.fetch.calls.at(-1).body.egress, w.fetch.calls.at(-1).body.memory, Object.hasOwn(w.fetch.calls.at(-1).body, "venue")], [["a.example", "b.example"], "2g", false], "a venue left as it is says nothing");
  // The address `new` is this page's: an always-on automation added here never takes the name.
  assert.deepEqual(parsePageQuery("resident-new", new URLSearchParams("fill=1")).query, { fill: "1" });
  assert.match(parsePageQuery("resident-new", new URLSearchParams("from=nowhere")).refusal, /from must be starter/);
  const dir = tempDir("resident-edit-new-");
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, triggersFileText([], { triggers: [], residents: {} }));
  const plans = createResidentEntryActions({ paths: { triggersPath }, readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [`ghcr.io/edgehero/pi-job@sha256:${"a".repeat(64)}`] }] }), workerName: "mini1" });
  const ctx = { surface: "console", role: "operator" };
  assert.deepEqual(await plans.preview("resident-add", { ...call.body, name: "new" }, ctx), { refusal: RESIDENT_NEW_NAME_REFUSAL, status: 400 });
  const added = await plans.preview("resident-add", call.body, ctx);
  assert.ok(added.summary.includes("It reaches openrouter.ai only, with the keys its worker, mini1, holds for it, and reads no repository."), added.summary.join("\n"));
  assert.ok(added.summary.some((line) => /^Its folder .*release-notes is made now, 0700, and stays when it is deleted\.$/.test(line)));
});

// Fixes 1 and 2 of the review: a switch that keeps no page, and a group with nothing left, are no field (undefined), never
// null, which the planner refuses ("restart must be an object"), so New and Edit send what the planner takes.
test("a page switched off on New is left out, and a group emptied whole on its Edit tab is unset, never null: the planner takes both", async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, String(await RESIDENTS_DRAW["resident-new.operator"]()), { url: "/automation/residents/new" });
  const form = w.document.querySelector('form[data-structured="resident-entry"]');
  const set = (field, value) => { form.querySelector(`[data-entry="${field}"]`).value = value; };
  set("name", "release-notes");
  set("purpose", "Keep the release notes up to date");
  set("models", "openrouter/deepseek/deepseek-v3.2");
  set("command", "/release-notes");
  set("dayHoldUsd", "2.00");
  form.querySelector('[data-entry="pages"]').checked = false;
  w.submit(form);
  const body = w.fetch.calls.at(-1).body;
  assert.ok(!Object.hasOwn(body, "pages"), JSON.stringify(body));
  assert.ok(!Object.values(body).includes(null), JSON.stringify(body));
  // The deployment folder sits inside the test's own directory: an added resident's folder is made beside the
  // deployment folder (`defaultFolderOf`), and beside the temp directory itself it would outlive the test (#351).
  const dir = join(tempDir("resident-edit-empty-"), "deploy");
  mkdirSync(dir);
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, triggersFileText([], { triggers: [], residents: {} }));
  const plans = createResidentEntryActions({ paths: { triggersPath }, readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [`ghcr.io/edgehero/pi-job@sha256:${"a".repeat(64)}`] }] }), workerName: "mini1" });
  const ctx = { surface: "console", role: "operator" };
  const added = await plans.preview("resident-add", body, ctx);
  assert.equal(added.refusal, undefined, added.refusal);
  // Edit: Restarts, Reads and hears and Messages each emptied whole, from an entry that holds all three.
  const whole = { ...body, restart: { maxRestarts: 3, withinMinutes: 10 }, reads: { repos: ["github:acme/web"] }, messages: { people: true }, pages: {} };
  const added2 = await plans.preview("resident-add", whole, ctx);
  assert.equal(added2.refusal, undefined, added2.refusal);
  assert.equal((await plans.apply(added2, ctx)).ok, true);
  const entry = added2.payload.entry;
  const plain = String(await RESIDENTS_DRAW["resident-edit.operator"]());
  const html = plain.replace(/(data-entry="restart\.maxRestarts"[^>]* value=")"/, '$13"');
  assert.notEqual(html, plain, "an entry that holds its restarts");
  const e = runConsoleScript(CONSOLE_SCRIPT, html, { url: "/automation/residents/triage/edit" });
  const ef = e.document.querySelector('form[data-structured="resident-entry"]');
  const move = (field, value) => {
    const el = ef.querySelector(`[data-entry="${field}"]`);
    if (el.type === "checkbox") el.checked = value;
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  for (const f of ["restart.maxRestarts", "reads.triggers", "reads.repos", "messages.from", "messages.to"]) move(f, "");
  move("messages.people", false);
  e.submit(ef);
  const sent = e.fetch.calls.at(-1).body;
  assert.deepEqual([...sent.unset].sort(), ["messages", "reads", "restart"]);
  assert.ok(!Object.values(sent).includes(null), JSON.stringify(sent));
  const { unset } = sent;
  const changed = await plans.preview("resident-edit", { name: "release-notes", expectedDigest: residentEntryDigestOf(entry), unset }, ctx);
  assert.equal(changed.refusal, undefined, changed.refusal);
  for (const field of unset) assert.ok(!Object.hasOwn(changed.payload.entry, field), `${field} is taken out`);
  // What the script sent before: each group as null, which the planner refuses.
  for (const field of unset) assert.ok((await plans.preview("resident-edit", { name: "release-notes", expectedDigest: residentEntryDigestOf(entry), [field]: null }, ctx)).refusal, `${field}: null is refused`);
});

// Fix 5 of the review: an entry with no egress reaches no host, so the Edit tab, its box and the preview's line say so.
test("hosts left empty are said as no host: in the group's line, its box and the change in words", async () => {
  assert.deepEqual(residentChanges({ egress: ["openrouter.ai"] }, {}), ["Hosts it may reach: openrouter.ai to no host"]);
  const view = { query: { name: "solo" }, role: "operator", data: { residentLocal: { block: "read", entryForm: { command: "/solo", models: ["openrouter/deepseek/deepseek-v3.2"], dayHoldUsd: "1.00" }, entryDigest: "a".repeat(64) } } };
  const doc = parseDocument(`<!doctype html><html><body>${residentEditForm(view)}</body></html>`);
  const box = doc.querySelectorAll("[data-entry]").find((el) => el.getAttribute("data-entry") === "egress");
  assert.match(box.getAttribute("placeholder"), /^none: it reaches no host/);
  assert.equal(textOf(doc.querySelector("#p-wrec-hosts [data-setting-value]")), "none");
  assert.equal(textOf(doc.querySelector("#p-wrec-hosts [data-setting-name]")), "Hosts");
});

test("the change in words: one line a changed field, a secret by its names alone, before the widenings", () => {
  assert.deepEqual(residentChanges({ dayHoldUsd: "3.00", egress: ["a.example"], purpose: "x", secrets: { K: "op://v/k" }, memory: "1g" }, { dayHoldUsd: "4.00", egress: ["a.example", "b.example"], purpose: "y", secrets: { K: "op://v/other" } }), [
    "What it does: in new words",
    "A day at most: $3.00 to $4.00",
    "Memory: 1g to left to its default",
    "Hosts it may reach: a.example to a.example, b.example",
    "Secrets: written again, the same names",
  ]);
  assert.ok(!JSON.stringify(residentChanges({ secrets: { K: "op://v/k" } }, { secrets: { L: "op://v/l" } })).includes("op://"), "never a reference");
});

// ---- the list ----------------------------------------------------------------------------------------------------------------

test("the Always on list: what needs a look first and a pair together, each with its machine, its day and its one action; Needs a look with Resume and Open; a viewer's without a button", async () => {
  const doc = parseDocument(String(await RESIDENTS_DRAW["residents-needs.operator"]()));
  const rows = doc.getElementById("p-waoc-all").querySelectorAll("li[data-resident]");
  assert.deepEqual(rows.map((r) => r.getAttribute("data-resident")), ["triage", "labeler"]);
  assert.match(textOf(rows[0]), /^triage .*stopped at .* build3 \$2\.04 of \$4\.00$/);
  assert.equal(rows[0].querySelector("form").getAttribute("data-action"), "resident-resume");
  const look = doc.getElementById("p-waoc-look");
  assert.deepEqual(look.querySelectorAll("form").map((f) => f.getAttribute("data-action")), ["resident-resume"]);
  assert.match(textOf(look), /triage stopped at .* 6 failures in 10 minutes\. It starts again when you resume it Resume triage labeler can't start image-capability ?: its page says what to fix Open it ?: labeler/);
  assert.match(textOf(doc.getElementById("p-waoc-room")), /build3 .*1\.5 of 25\.5 GiB/);
  const viewer = String(await RESIDENTS_DRAW["residents.viewer"]());
  assert.ok(!viewer.includes('data-action="resident-') && !viewer.includes("New always-on automation"), "a viewer reads it without a button");
});

// ---- a model its sign-in does not offer --------------------------------------------------------------------------------------

// Fix 3 of the review: a To do a person ordered until a day asks nobody until then, as Home's Needs you leaves it out; and a
// To do is called a To do. The parked row is the read model's own of a version 4 record as the store hands it out
// (`publicQuestion`, then `questionViewOf`).
test("issue #1462: a To do held until a day asks nobody on the list or on Home, and one that asks is called a To do", () => {
  const now = Date.UTC(2026, 11, 1, 9);
  const todo = (over = {}) => ({ id: RESIDENT_TODO_ID, version: 4, state: "open", mode: "page", resident: "triage", key: "web-app-access", cue: "action", options: "todo", text: "Add acme/web to labeler's App?", todo: { steps: ["Open the Apps", "Add acme/web"] }, asked: { at: now - 3_600_000 }, ...over });
  const rowOf = (record) => ({ target: null, kind: null, jobId: null, resident: "triage", questionId: record.id, project: null, parkedAt: now - 3_600_000, answered: false, question: questionViewOf(publicQuestion(record)) });
  const held = todo({ hold: { kind: "ordered", until: now + 2 * 86_400_000, at: now - 60_000, by: "ops", note: "" } });
  const asksNone = residentAsks({ parked: [rowOf(held)] }, { now });
  assert.equal(asksNone.counts.get("triage") ?? 0, 0, "held until a day that has not come");
  const rows = [{ name: "triage" }];
  assert.deepEqual(residentNeeds(rows, asksNone).filter((n) => n.question), []);
  // Its day come, it asks again; and beside a question, each is said as what it is.
  const come = residentAsks({ parked: [rowOf(held)] }, { now: now + 3 * 86_400_000 });
  assert.equal(residentAsksText(come, "triage"), "a To do");
  const both = residentAsks({ parked: [rowOf(todo()), { resident: "triage", answered: false, question: { id: "e".repeat(64), state: "open", options: "approve-decline" } }] }, { now });
  assert.equal(residentAsksText(both, "triage"), "a question and a To do");
  assert.match(residentNeeds(rows, both).find((n) => n.question).said, /^asks a question and a To do on its page/);
});

test("a refused start names each of its models no sign-in's catalog offers", () => {
  assert.deepEqual(notOfferedRefs(["openai/gpt-5-nano", "openai/gpt-5.6-luna", "openrouter/openai/gpt-5-nano", "anthropic/claude-haiku-4-5"]), ["openai/gpt-5-nano"], "one its sign-in offers is no refusal's");
  const r = { name: "lint-desk", state: "refused", reason: "auth-model-not-offered", models: [{ ref: "openai/gpt-5-nano" }, { ref: "openrouter/deepseek/deepseek-v3.2" }] };
  const said = String(stateSentence(r, { role: "operator", now: 0 }, false).text);
  assert.match(said, /its sign-in does not offer <span class="code">openai\/gpt-5-nano<\/span>\. Change its entry's models/);
  assert.doesNotMatch(said, /deepseek/);
  assert.doesNotMatch(String(stateSentence(r, { role: "viewer", now: 0 }, false).text), /gpt-5-nano/, "a viewer reads no reason");
});

// ---- #1462: its To do ---------------------------------------------------------------------------------------------------------

test("issue #1462: a To do on its page is drawn as a task's, its steps to tick and its form, and its report reaches its inbox with no run", async () => {
  const doc = parseDocument(String(await RESIDENTS_DRAW["resident-page-todo.operator"]()));
  const you = doc.getElementById("p-wrsc-ask");
  assert.match(textOf(you), /triage has something for you/);
  const form = you.querySelector(`#todo-${RESIDENT_TODO_ID.slice(0, 12)}`) ?? you.querySelectorAll("form").find((f) => f.getAttribute("data-action") === "todo-report");
  assert.ok(form, "its report's form is on its page, its home");
  assert.equal(you.querySelectorAll('form[data-action="todo-tick"]').length, 2, "a box a step");
  assert.match(textOf(you), /No run starts\./);
  // Fix 4 of the review: its report is told to triage, by name, and its own words are credited to it, never to "the agent" or pi.
  assert.equal(textOf(form.querySelector("button[type=submit]")), "Done, tell triage");
  assert.ok(you.querySelectorAll(".ny__who").every((el) => textOf(el).replace(/^.*· /, "") === "triage"));
  assert.doesNotMatch(textOf(you), /\bpi (?:goes on|doesn't know)|tell pi|the agent/);
  assert.match(textOf(you), /Remind me on another day/, "it may wait for a day");
  assert.doesNotMatch(textOf(you), /Ordered, not in yet/, "nothing of it is bought");
  assert.doesNotMatch(textOf(you), /One more run|pi-dispatch chat/, "no run goes on with it");
  // A step ticked: its end still stands right under the steps, with the parts it wants back as their own fields.
  const ticked = parseDocument(String(await RESIDENTS_DRAW["resident-page-todo-ticked.operator"]()));
  const end = ticked.getElementById("p-wrsc-ask").querySelector("[data-todo-steps]").nextElementSibling;
  assert.equal(end.getAttribute("data-todo-end"), RESIDENT_TODO_ID);
  assert.match(textOf(ticked.getElementById("p-wrsc-ask")), /1 of 2 done/);
  assert.deepEqual(parsePageQuery("resident", new URLSearchParams(`name=triage&question=${RESIDENT_TODO_ID}&do=done`)).query, { name: "triage", question: RESIDENT_TODO_ID, do: "done" });
  assert.match(parsePageQuery("resident", new URLSearchParams("name=triage&do=buy")).refusal, /do must be one of/);
  const reported = textOf(parseDocument(String(await RESIDENTS_DRAW["resident-page-todo-reported.operator"]())).getElementById("p-wrsc-answered"));
  assert.match(reported, /reported done, acme-labeler: added it for web only, by ops/);
});

const BASE = process.env.VALKEY_TEST_URL;
if (!BASE && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("a resident's To do's planners REQUIRE VALKEY_TEST_URL");
const skip = BASE ? false : "needs VALKEY_TEST_URL";

test("issue #1462: a resident's To do is ticked, held and reported on its record alone: no queue is read, no job is planned, and its report is free", { skip }, async (t) => {
  // Database 2, which no test flushes; the resident's name is drawn at random, and its records are withdrawn at the end.
  const url = new URL(BASE);
  url.pathname = "/2";
  const valkeyUrl = url.toString();
  const redis = makeRedisClient(valkeyUrl);
  redis.on("error", () => {});
  const name = `r${randomBytes(5).toString("hex")}`;
  const lease = `run:question-edit-test:lease:${name}`;
  await redis.set(lease, "1:mini2:u");
  const fence = { key: lease, value: "1:mini2:u" };
  let at = Date.UTC(2026, 11, 1, 9);
  const now = () => at;
  const store = makeQuestionStore({ redis, now });
  t.after(async () => {
    await store.withdraw({ id: residentQuestionId(name, "web-access"), cause: "policy", fence }).catch(() => {});
    await redis.del(lease);
    await redis.quit();
  });
  const opened = await store.publish({ resident: name, key: "web-access", cue: "action", options: "todo", mode: "page", text: "Add acme/web to labeler's App?", runId: "d".repeat(64), at, worker: "mini2", request: { todo: { steps: ["Open the Apps", "Add acme/web"], report: { reference: "the App's name" } } } }, { fence });
  assert.equal(opened.role, "opened", JSON.stringify(opened));
  const id = opened.record.id;
  // No queue: a resident's To do's planners read none (a stub that throws would say so).
  const queueFn = () => { throw new Error("no queue for a resident's To do"); };
  const tick = await planTodoChange({ url: valkeyUrl, id, generation: 1, change: "tick", steps: [1], queueFn, now });
  assert.deepEqual([tick.plan.resident, tick.plan.target], [name, null]);
  assert.deepEqual((await changeTodo(tick.plan, { url: valkeyUrl, by: "rob", queueFn, now })).changed, [1]);
  const hold = await planTodoChange({ url: valkeyUrl, id, generation: 1, change: "hold", holdKind: "ordered", day: "2026-12-03", note: "on its way", queueFn, now });
  assert.equal(hold.plan.resident, name, JSON.stringify(hold));
  assert.equal((await changeTodo(hold.plan, { url: valkeyUrl, by: "rob", queueFn, now })).ok, true);
  // Issue #1743: steps pi wrote anew have other numbers, so a tick from a page drawn before is refused, and the report of that page is not.
  const anew = await store.restep({ id, generation: 1, steps: ["Open the Apps", { do: "Add acme/web", where: { kind: "page", name: "github.com" }, open: { url: "https://github.com/organizations/acme/settings/installations", label: "Open the Apps" } }], from: [1, 2] });
  assert.equal(anew.ok, true, JSON.stringify(anew));
  assert.match((await planTodoChange({ url: valkeyUrl, id, generation: 1, change: "tick", steps: [2], queueFn, now })).refusal, /pi wrote its steps anew/);
  assert.equal((await planTodoChange({ url: valkeyUrl, id, generation: 2, change: "tick", steps: [2], queueFn, now })).refusal, undefined);
  // A question's answer is refused: a To do is reported.
  assert.deepEqual(await planQuestionAnswer({ url: valkeyUrl, id, generation: 1, text: "done", by: "rob", now }), { refusal: RESIDENT_TODO_NO_ANSWER });
  at += 60_000;
  const report = await planTodoReport({ url: valkeyUrl, id, generation: 1, outcome: "done", note: "added it", by: "rob", queueFn, now });
  assert.equal(report.refusal, undefined, JSON.stringify(report));
  assert.deepEqual([report.plan.free, report.plan.resident, report.plan.job, report.plan.leftOut, report.plan.ticked, report.plan.steps], [true, name, undefined, ["the App's name"], 1, 2]);
  assert.deepEqual(await answerResidentQuestion(report.plan, { url: valkeyUrl, now }), { ok: true, jobIds: [] });
  const { record } = await store.read(id);
  assert.deepEqual([record.state, record.answer.report, record.answer.text, record.answer.by], ["answered", { outcome: "done" }, "added it", "rob"]);
  assert.match((await planTodoReport({ url: valkeyUrl, id, generation: 1, outcome: "done", by: "rob", queueFn, now })).refusal, /reported already/);
});

test("issue #1653: a photo is kept for a resident's To do as for a task's, its report names it, and the preview says where it goes and never its digest", { skip }, async (t) => {
  const url = new URL(BASE);
  url.pathname = "/2";
  const valkeyUrl = url.toString();
  const redis = makeRedisClient(valkeyUrl);
  redis.on("error", () => {});
  const name = `r${randomBytes(5).toString("hex")}`;
  const lease = `run:question-photo-edit-test:lease:${name}`;
  await redis.set(lease, "1:mini2:u");
  const fence = { key: lease, value: "1:mini2:u" };
  const store = makeQuestionStore({ redis });
  const ids = ["meter", "plain"].map((key) => residentQuestionId(name, key));
  t.after(async () => {
    for (const id of ids) await store.withdraw({ id, cause: "policy", fence }).catch(() => {});
    await redis.del(lease);
    await redis.quit();
  });
  for (const [i, key] of ["meter", "plain"].entries()) {
    const opened = await store.publish({ resident: name, key, cue: "action", options: "todo", mode: "page", text: "Read the meter in the hall", runId: String(i + 1).repeat(64), at: Date.now(), worker: "mini2", request: { todo: { report: key === "meter" ? { photo: "The meter", note: true } : { note: true } } } }, { fence });
    assert.equal(opened.role, "opened", JSON.stringify(opened));
  }
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAEXRFWHRBdXRob3IAU0VDUkVUVEVYVDbCnVUAAAAyZVhJZk1NACoAAAAIAAIBEAACAAAADAAAACYBEgADAAAAAQAGAAAAAAAAU0VDUkVUTU9ERUwAiNkGBQAAACFJREFUeJxjPCEnx4ANMIpEnYBzthwJQ0jg0sGEVZQsCQBbcQUWEbi2JAAAAABJRU5ErkJggg==", "base64");
  const kept = await keepTodoPhoto({ url: valkeyUrl, id: ids[0], generation: 1, bytes: PNG, by: "rob" });
  assert.equal(kept.photo?.type, "image/png", JSON.stringify(kept));
  assert.match((await keepTodoPhoto({ url: valkeyUrl, id: ids[1], generation: 1, bytes: PNG, by: "rob" })).refusal, /asks for no photo/);
  // It is the automation that asked again, not pi.
  assert.equal((await keepTodoPhoto({ url: valkeyUrl, id: ids[0], generation: 7, bytes: PNG, by: "rob" })).refusal, "It was asked again since this page was drawn, so the photo was not kept. Reload the page.");
  const { digest } = kept.photo;
  const ctx = { session: { name: "rob", role: "operator" }, now: () => Date.now(), a: { env: {}, paths: { valkeyUrl }, rm: { planTodoReport } } };
  const report = ACTIONS.find((a) => a.name === "todo-report");
  const previewed = await report.preview({ questionId: ids[0], generation: "1", outcome: "done", photo: digest, note: "It reads 4711." }, ctx);
  assert.equal(previewed.free, true, JSON.stringify(previewed));
  assert.ok(previewed.summary.includes(`Your photo goes with it, as a file beside it in /inbox. It is removed there when the To do leaves ${name}'s page.`), previewed.summary.join("\n"));
  assert.match(String(previewed.diff), /Photo: the one you added/);
  assert.equal(JSON.stringify([previewed.summary, String(previewed.diff)]).includes(digest), false);
  // One that takes none, and one that is not the photo kept for it, are refused before anything is written.
  assert.match((await report.preview({ questionId: ids[1], generation: "1", outcome: "done", photo: digest }, ctx)).refusal, /asks for no photo/);
  assert.match((await report.preview({ questionId: ids[0], generation: "1", outcome: "done", photo: "0".repeat(64) }, ctx)).refusal, /not kept any more/);
  // One that lapsed after the preview is said as that, and nothing is reported.
  await redis.del(`run:question:photo:${ids[0]}`);
  assert.match((await answerResidentQuestion(previewed.payload.plan, { url: valkeyUrl, now: () => Date.now() })).invalid, /the photo is not kept any more.*Add it again\. Nothing was sent/);
  assert.equal((await keepTodoPhoto({ url: valkeyUrl, id: ids[0], generation: 1, bytes: PNG, by: "rob" })).photo.digest, digest);
  assert.deepEqual(await answerResidentQuestion(previewed.payload.plan, { url: valkeyUrl, now: () => Date.now() }), { ok: true, jobIds: [] });
  assert.deepEqual((await store.read(ids[0])).record.answer.report, { outcome: "done", photo: digest });
  assert.equal((await todoPhotoOf({ url: valkeyUrl, id: ids[0] })).photo.digest, digest);
});

test("issue #1462: Home's row and the board's card of a resident's To do lead to its form on its page, with the press named, and say no run starts", async () => {
  const { needsItemsOf, needsOf } = await import("../src/console/panels/overview.mjs");
  const { PAGES } = await import("../src/console/pages.mjs");
  const id = RESIDENT_TODO_ID;
  const question = { id, state: "open", resident: "triage", runs: [], mode: "page", cue: "action", cueWords: "To do", options: "todo", todo: { steps: 2, ticked: 0, neededBy: "2026-10-10" }, askCount: 1, generation: 1, askedRunId: "d".repeat(64), askedAt: 1, firstAskedAt: 1, expiresAt: 9e12 };
  const snapshot = { parked: [{ target: null, kind: null, jobId: null, resident: "triage", project: null, parkedAt: 1, ageMs: 1, answered: false, chainCount: null, question }] };
  const view = { role: "operator", now: Date.UTC(2026, 9, 8), pages: PAGES, data: { snapshot, questionChoices: { choices: {}, words: { [id]: { text: "Add acme/web?", item: null, todo: { steps: [{ text: "Open the Apps", done: false }, { text: "Add acme/web", done: false }], report: {} } } } } } };
  const [item] = needsItemsOf(needsOf(snapshot, { now: view.now, held: true }), view, new Map());
  assert.equal(item.kind, "resident-question");
  assert.equal(item.todoOf.resident, "triage");
  assert.equal(item.todoOf.href("done"), `/automation/residents/triage?question=${id}&do=done#todo-${id.slice(0, 12)}`);
  assert.equal(item.result, "Your report goes to triage. No run starts.");
  assert.equal(item.answerHref ?? null, null, "a To do is reported, not answered");
});

test("a refusal that names a part of a field is said on the line that holds that part, and opens it (#1712)", async () => {
  const cases = [
    ["resident \"triage\": reads.folders must be a list of absolute paths", "p-wrec-folders"], ["resident \"triage\": reads.triggers must be a trigger id", "p-wrec-rules"], ["resident \"triage\": reads.repos must be a list", "p-wrec-repos"], ["reads names nothing; leave it out for an empty feed", "p-wrec-repos"],
    ["resident \"triage\": messages.to names \"ops\", whose messages.from does not name \"triage\"", "p-wrec-to"], ["resident \"triage\": messages.from names \"ops\", whose messages.to does not name \"triage\"", "p-wrec-from"], ["resident \"triage\": exchange.with must name another resident of this block", "p-wrec-shares"],
  ];
  for (const [error, line] of cases) for (const field of [undefined, /\b(reads|messages|exchange)\b/.exec(error)[1]]) {
    const { w, form, move } = await editPage();
    move("dayHoldUsd", "5.00");
    w.submit(form);
    await w.fetch.open("/api/act/resident-edit/preview").answer(400, { error, ...(field === undefined ? {} : { field }) });
    const said = form.querySelectorAll("[data-field-error]").filter((el) => !el.hidden);
    assert.deepEqual(said.map((el) => el.closest("details")?.getAttribute("id")), [line], `${error} (${field})`);
    assert.equal(w.document.getElementById(line).open, true, `${line} is open`);
  }
});

test("a day's money that is emptied is never said as no limit: with a model it needs one (#1712)", async () => {
  const { form, move, bar } = await editPage();
  move("dayHoldUsd", "");
  assert.match(textOf(bar()), /A day at most: \$4\.00 to nothing filled in\./);
  assert.doesNotMatch(textOf(form), /no limit/);
});
