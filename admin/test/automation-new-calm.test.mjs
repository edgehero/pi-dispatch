import assert from "node:assert/strict";
import { test } from "node:test";
import { NEW_KINDS } from "../src/console/panels/automation-edit.mjs";
import { NEW_FORM, NEW_WORDS } from "../src/console/panels/automation-new-calm.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { TRIGGER_ADD_FIELDS } from "../src/write-plans.mjs";
import { drawNew } from "./helpers/automation-page-goldens.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";

// Issue #1710: New automation, a sentence, what it will do, its settings and what saving does, each true of what the form holds.

const panel = (page, id) => { const at = page.indexOf(`<section id="${id}"`); return at < 0 ? "" : page.slice(at, page.indexOf("</section>", at)); };
const text = (markup) => markup.replace(/<option\b[^>]*>[^<]*<\/option>/g, " ").replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
/** What a person adding one here sets beside the add tool's own fields (`automation-add`). */
const PERSON = ["name", "maxCostUsd", "maxCostUsdNone", "maxSubscriptionUsd", "maxTurnsNone", "locks"];
const FORGE_PERSON = ["reviewOn", "reviewFlow", "reviewMaxCostUsd", "roundsOn", "rounds", "asksOn", "pauseHours", "giveBack"];

/** The page run by the console's own script, with a field set as a person sets it and the words that then stand. */
async function live(query = "", editor = undefined) {
  const w = runConsoleScript(CONSOLE_SCRIPT, await drawNew({ query, ...(editor === undefined ? {} : { editor }) }), { url: "/automation/triggers/new" });
  const form = w.document.getElementById(NEW_FORM);
  const field = (name) => [...form.querySelectorAll(`[name="${name}"]`)].find((el) => el.disabled !== true);
  const set = (name, value) => {
    const el = field(name);
    if (el.type === "checkbox") el.checked = value; else el.value = value;
    for (const kind of ["input", "change"]) el.dispatchEvent(new Event(kind, { bubbles: true }));
  };
  // What a person sees: the words of every piece that is not hidden.
  const seen = (el) => (el.hidden === true ? "" : el.childNodes === undefined || el.childNodes.length === 0 ? el.textContent ?? "" : [...el.childNodes].map(seen).join(" "));
  const says = (id) => seen(w.document.getElementById(id)).replace(/\s+/g, " ").trim();
  return { w, form, field, set, says, line: (id) => seen(w.document.getElementById(`wanc-${id}`).querySelector("summary")).replace(/\s+/g, " ").trim() };
}

test("every field the add takes has a box on its kind's page, and a person's own beside them", async () => {
  const forge = panel(await drawNew(), "p-wanc-set"), schedule = panel(await drawNew({ query: "starts=schedule" }), "p-wanc-set");
  const groupOf = (kind) => { const at = forge.indexOf(`data-trigger-kind="${kind}"`), next = forge.indexOf("data-trigger-kind=", at + 10); return forge.slice(at, next < 0 ? forge.length : next); };
  for (const [kind, fields] of Object.entries(TRIGGER_ADD_FIELDS)) {
    const page = kind === "cron" ? schedule : forge;
    // `any` is the older word for `labels`, which the box is named after; a schedule has no item to comment on and no checkpoint to go on from.
    for (const name of fields.filter((f) => f !== "any" && !(kind === "cron" && ["statusComment", "recover"].includes(f)) && !(kind === "pull_request" && ["number", "once", "repository"].includes(f)))) assert.ok(page.includes(` name="${name}"`), `${kind}: ${name}`);
  }
  for (const [kind, names] of Object.entries({ label: ["labels", "repository"], comment: ["phrase", "repository"], pull_request: ["action", "reviewState", "labels"], issue: ["number", "once"] })) for (const name of names) assert.ok(groupOf(kind).includes(` name="${name}"`), `${kind} asks for its ${name}`);
  for (const name of PERSON) assert.ok(forge.includes(` name="${name}"`) && schedule.includes(` name="${name}"`), name);
  for (const name of FORGE_PERSON) assert.ok(forge.includes(` name="${name}"`) && !schedule.includes(` name="${name}"`), `${name}: a schedule has no pull request to review, mend or wait on`);
});

test("only the first thing that must be said is open; nothing filled in is", async () => {
  const open = (page) => [...page.matchAll(/<details id="wanc-([a-z]+)"[^>]* open>/g)].map((m) => m[1]);
  assert.deepEqual(open(await drawNew()), ["starts"]);
  assert.deepEqual(open(await drawNew({ query: "starts=schedule" })), ["starts"]);
  const draft = (over) => `draft=${encodeURIComponent(JSON.stringify({ kind: "label", forge: "github", labels: ["pi:x"], ...over }))}`;
  assert.deepEqual(open(await drawNew({ query: draft({}) })), ["does"], "its label is said, its skill is not");
  assert.deepEqual(open(await drawNew({ query: draft({ flow: "fix" }) })), []);
});

test("the steps, what saving does and each line follow the form as it is typed in", async () => {
  const p = await live();
  assert.match(p.says("p-wanc-does"), /An issue gets a label which one is not said yet , in any repository pi works on it its skill is not said yet The checks run/);
  p.set("labels", "pi:docs, pi:site");
  p.set("flow", "docs");
  assert.match(p.says("p-wanc-does"), /pi:docs or pi:site , in any repository pi works on it with the skill docs/);
  assert.match(p.line("does"), /^Does the skill docs$/, "a new one's line says what it holds, never what it was");
  assert.match(p.says("p-wanc-save"), /A run may pay \$8\.00 the deployment's limit for every run/);
  p.set("maxCostUsd", "2.50");
  assert.match(p.says("p-wanc-save"), /A run may pay \$2\.50 never more than the deployment's \$8\.00/);
  p.set("reviewOn", true);
  assert.match(p.says("p-wanc-does"), /A review after the checks/);
  assert.doesNotMatch(p.says("p-wanc-does"), /The checks run/);
  assert.match(p.says("p-wanc-save"), /never more than the deployment's \$8\.00 , and as much for its review/, "a review with no amount of its own may cost what a run may");
  p.set("reviewMaxCostUsd", "1");
  assert.match(p.says("p-wanc-save"), /and \$1 for its review/);
  // Another event leaves nothing of the last one's words.
  p.set("kind", "comment");
  assert.match(p.says("p-wanc-does"), /Someone writes a phrase which one is not said yet/);
  p.set("phrase", "@pi please");
  assert.match(p.says("p-wanc-does"), /@pi please , in any repository/);
  assert.doesNotMatch(p.says("p-wanc-does") + p.line("starts"), /pi:docs/);
  assert.match(p.says("p-wanc-save"), /The phrase starts it in every repository/);
  p.set("phrase", "");
  assert.match(p.says("p-wanc-does"), /which one is not said yet/, "emptied, it is not said again");
});

test("No limit is what is sent, so it is what the line and the save say, whatever number stands beside it", async () => {
  const p = await live();
  p.set("maxCostUsd", "2.50");
  p.set("maxCostUsdNone", true);
  assert.match(p.says("p-wanc-save"), /A run has no limit of its own/);
  assert.doesNotMatch(p.says("p-wanc-save") + p.line("paid"), /2\.50/);
  p.set("maxCostUsdNone", false);
  assert.match(p.line("paid"), /\$2\.50$/);
});

test("Save stands beside the form and is its own button; the change opens under it", async () => {
  const page = await drawNew(), save = panel(page, "p-wanc-save");
  assert.match(save, new RegExp(`<button class="btn btn--primary" type="submit" form="${NEW_FORM}">`));
  assert.match(save, /<div id="wae-new-at"><\/div>/);
  assert.equal([...page.matchAll(/class="btn btn--primary"/g)].length, 1, "one main button on the page");
  assert.match(text(save), /You read it first, with its lines in the file, and confirm it\./);
  assert.match(panel(await drawNew({ query: "starts=json" }), "p-wanc-json"), new RegExp(`<form class="act" id="${NEW_FORM}" data-action="automation-add"`), "pasted lines go the same way");
});

test("each way to start one is one press from every other, and never offers itself", async () => {
  const ways = { forge: "", phrase: "starts=phrase", schedule: "starts=schedule", merge: "starts=merge", always: "starts=always", watch: "starts=watch", learning: "starts=learning", json: "starts=json" };
  assert.deepEqual(Object.keys(ways).sort(), NEW_KINDS.map(([k]) => k).sort(), "every kind is walked");
  const hrefs = { forge: "/automation/triggers/new", always: null, ...Object.fromEntries(["phrase", "schedule", "merge", "watch", "learning", "json"].map((k) => [k, `/automation/triggers/new?starts=${k}`])) };
  for (const [now, query] of Object.entries(ways)) {
    const kinds = panel(await drawNew({ query }), "p-wanc-kinds"), to = [...new Set([...kinds.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]))];
    assert.equal(to.length, 7, now);
    for (const [kind, href] of Object.entries(hrefs)) if (href !== null) assert.equal(to.includes(href), kind !== now, `${now} to ${kind}`);
  }
});

test("a read-only console draws no form, no Save and no way to start one, and says why", async () => {
  const page = await drawNew({ readOnly: true });
  assert.doesNotMatch(page, /data-action="automation-add"|form="wae-new"/);
  for (const id of ["p-wanc-say", "p-wanc-does", "p-wanc-set", "p-wanc-json", "p-wanc-save", "p-wanc-kinds"]) assert.equal(text(panel(page, id)), "", id);
  assert.match(text(page), /This console is read-only, so New automation is not drawn\./);
  assert.equal(panel(await drawNew({ readOnly: true, query: "starts=json" }), "p-wanc-json").includes("<form"), false, "and none to paste lines in");
  assert.ok(!page.includes(NEW_WORDS.foot));
});

test("a line says all it holds, not only what was typed last, and a dollar sign is never doubled", async () => {
  const draft = encodeURIComponent(JSON.stringify({ kind: "label", forge: "github", labels: ["pi:x"], flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5", memory: "8g", cpus: 4 }));
  const p = await live(`draft=${draft}`);
  p.set("model", "claude-opus-5-5");
  assert.match(p.line("models"), /anthropic, claude-opus-5-5$/, "the provider is still sent, so it is still said");
  p.set("cpus", "2");
  assert.match(p.line("size"), /8g.*2/);
  p.set("labels", "pi:y");
  assert.match(p.line("starts"), /GitHub.*pi:y$/);
  p.set("maxCostUsd", "$2.50");
  assert.match(p.line("paid"), / \$2\.50$/);
  assert.match(p.says("p-wanc-save"), /A run may pay \$2\.50 /);
  p.set("maxCostUsd", "none");
  assert.doesNotMatch(p.line("paid") + p.says("p-wanc-save"), /\$none/);
});

test("a repository that is named is said, in its step and beside Save, and never as every repository", async () => {
  const p = await live("", { forges: ["github", "azure"] });
  p.set("repository", "acme/web/site");
  assert.match(p.says("p-wanc-save"), /A label starts it in every repository/, "GitHub starts it in all of them, whatever is written there");
  assert.doesNotMatch(p.says("p-wanc-does") + p.says("p-wanc-save"), /acme\/web\/site/);
  p.set("forge", "azure");
  p.set("labels", "pi:x");
  p.set("repository", "acme/web/site");
  assert.match(p.says("p-wanc-does"), /pi:x , in acme\/web\/site/);
  assert.match(p.says("p-wanc-save"), /A label starts it in acme\/web\/site/);
  assert.doesNotMatch(p.says("p-wanc-does") + p.says("p-wanc-save"), /any repository|every repository/);
});

test("beside Save stands what else costs: each repair, and turns with no end", async () => {
  const p = await live();
  p.set("roundsOn", true);
  p.set("maxTurnsNone", true);
  assert.match(p.says("p-wanc-save"), /the deployment's limit for every run , and as much again for each repair , with no limit on its turns/);
});

test("a deployment whose limits were not read is never said to have none", async () => {
  for (const editor of [null, {}]) {
    const page = await drawNew({ editor }), said = text(panel(page, "p-wanc-set") + panel(page, "p-wanc-save"));
    assert.match(said, /What a run may pay is not known .*the deployment's limit could not be read/);
    assert.match(said, /The deployment's limits could not be read, so what stops a run is not known here\./);
    assert.doesNotMatch(said, /has no dollar limit|sets none|none is set here|A run, paid no limit|Turns \d/);
  }
  // One that was read and sets none says so.
  assert.match(text(panel(await drawNew({ editor: { defaults: { maxTurns: 30, maxCostUsd: "none" }, limits: { capUsd: null } } }), "p-wanc-save")), /A run has no dollar limit .*the deployment sets none either/);
});
