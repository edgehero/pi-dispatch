import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { html } from "../src/console/html.mjs";
import { SETTING_FORM, settingBar, settingEdits, settingField, settingSaid } from "../src/console/panels/setting-edit.mjs";
import { SETTING_UNKNOWN } from "../src/console/panels/setting-lines.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { SETTING_EDIT_CSS } from "../src/console/setting-edit-css.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";

// Issues #1712 and #1710: a setting's line opens its fields under it, and one bar says what changed, from the fields alone.

const box = (name, value, said = {}, more = null) => html`<input class="input" type="text" name="${name}" value="${value}"${settingSaid(said)}${more}>`;
const LINES = [
  { id: "p-x-paid", name: "A day at most", value: "$3.00", own: true, fields: settingField({ label: "Dollars a day", control: box("day", "3.00", { as: "$%" }), hint: "It runs without its keys after it.", error: "day" }) },
  { id: "p-x-turns", name: "Turns", value: "60", own: true, fields: settingField({ label: "Turns", control: box("turns", "60", { none: "no limit" }) }) },
  { id: "p-x-room", name: "Memory and CPUs", value: "8 GiB and 4", fields: html`<div class="ew-f">${settingField({ label: "Memory", unit: "GiB", control: box("memory", "8", { as: "% GiB" }) })}${settingField({ label: "CPUs", control: box("cpus", "", {}, html` placeholder="4"`) })}</div>` },
  { id: "p-x-hosts", name: "Hosts", value: "2", own: true, fields: settingField({ label: "Hosts", control: box("hosts", "a.dev, b.dev", {}, html` data-entry-type="list"`) }) },
  { id: "p-x-keys", name: "Keys", value: "2, by name", own: true, fields: settingField({ label: "Keys", control: box("keys", "", { hidden: true }) }) },
  { id: "p-x-asks", name: "May ask you", value: "no", fields: html`<label><input type="checkbox" name="asks"${settingSaid({ on: "it may", off: "never" })}>May ask</label>` },
  { id: "p-x-venue", name: "Runs in", value: "local", own: true, fields: html`<label><input type="radio" name="venue" value="local" checked>local</label><label><input type="radio" name="venue" value="podman">podman</label>` },
  { id: "p-x-login", name: "Signed in as", value: "sam", fields: html`<select name="login" aria-label="Login"><option value="a" selected>sam</option><option value="b">kim</option></select>` },
  { name: "Only in the file", value: null, own: true },
  null,
];
const draw = (over = {}) => String(html`<!doctype html><html><head></head><body><main><form class="act"${SETTING_FORM}>${settingEdits(LINES, { label: "What it may spend" })}${settingBar({ then: "It restarts.", ...over })}</form></main></body></html>`);
function open(url = "/x", markup = draw()) {
  const w = runConsoleScript(CONSOLE_SCRIPT, markup, { url });
  const form = w.document.querySelector("form");
  const field = (name) => form.querySelector(`[name="${name}"]`);
  const set = (el, value) => { if (typeof value === "boolean") el.checked = value; else el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); };
  const text = (sel) => (form.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();
  const line = (id) => { const el = w.document.getElementById(id); const now = el.querySelector("[data-setting-now]"); return { el, moved: el.hasAttribute("data-setting-moved"), was: el.querySelector("[data-setting-value]"), now: now.hidden ? null : now.textContent }; };
  return { w, form, field, set, text, line, bar: form.querySelector("[data-setting-bar]"), words: () => text("[data-setting-words]"), count: () => text("[data-setting-count]") };
}

test("a line is its name and its value, bold where it is set here, and opens its fields where it stands; one with no fields opens nothing", () => {
  const out = String(settingEdits(LINES, { label: "What it may spend" }));
  assert.match(out, /^<ul class="sets" aria-label="What it may spend">/);
  assert.match(out, /<li><details id="p-x-paid" data-setting><summary><span data-setting-name>A day at most<\/span><b data-setting-value>\$3\.00<\/b><b data-setting-now hidden><\/b><\/summary>/);
  assert.match(out, /<details id="p-x-room" data-setting><summary><span data-setting-name>Memory and CPUs<\/span><small data-setting-value>8 GiB and 4<\/small>/);
  assert.ok(out.includes(`<li><div><span>Only in the file</span><small data-setting-value>${SETTING_UNKNOWN}</small></div></li>`), "what was not read is never bold");
  assert.match(out, /<label class="field"><span class="field__label">Dollars a day<\/span>/, "a field's label is its control's name");
  assert.match(out, /<p class="field__err" data-field-error="day" hidden><\/p>/);
  assert.equal(settingEdits([null]), null);
  assert.ok(String(settingEdits([{ name: "<i>", value: "<b>" }])).includes("<span>&lt;i&gt;</span><small data-setting-value>&lt;b&gt;</small>"));
});

test("with the script the bar is gone until something changed, and says each change with its line's name and its field's value", () => {
  const p = open();
  assert.equal(p.bar.hidden, true, "nothing changed, no bar");
  p.set(p.field("day"), "4.00");
  assert.equal(p.bar.hidden, false);
  assert.equal(p.count(), "1 change.");
  assert.equal(p.words(), "A day at most: $3.00 to $4.00.");
  assert.equal(p.text("[data-setting-then]"), "It restarts.");
  assert.deepEqual([p.line("p-x-paid").moved, p.line("p-x-paid").now, p.line("p-x-paid").was.hidden], [true, "$4.00, was $3.00", true]);
  p.set(p.field("turns"), " ");
  assert.equal(p.count(), "2 changes.");
  assert.equal(p.words(), "A day at most: $3.00 to $4.00. Turns: 60 to no limit.");
  p.set(p.field("day"), "3.00");
  assert.equal(p.words(), "Turns: 60 to no limit.", "a value put back is no change");
  assert.deepEqual([p.line("p-x-paid").moved, p.line("p-x-paid").now, p.line("p-x-paid").was.hidden], [false, null, false]);
});

test("a line of two fields says which one changed, a list what came and went, a switch, a choice and a select their own words", () => {
  const p = open();
  p.set(p.field("cpus"), "2");
  assert.equal(p.words(), "Memory and CPUs: CPUs 4 to 2.", "an empty box is what its placeholder says");
  assert.equal(p.line("p-x-room").now, "CPUs 2, was 4");
  p.set(p.field("memory"), "4");
  assert.equal(p.words(), "Memory and CPUs: Memory 8 GiB to 4 GiB, CPUs 4 to 2.");
  assert.equal(p.line("p-x-room").now, "2 changes");
  assert.equal(p.count(), "1 change.", "one line is one change");
  p.form.reset();
  const q = open();
  q.set(q.field("hosts"), "b.dev c.dev");
  q.set(q.field("asks"), true);
  const [local, podman] = q.form.querySelectorAll('[name="venue"]');
  local.checked = false;
  q.set(podman, true);
  const login = q.field("login");
  login.options[0].selected = false;
  login.options[1].selected = true;
  login.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(q.words(), "Hosts: c.dev added, a.dev taken out. May ask you: never to it may. Runs in: local to podman. Signed in as: sam to kim.");
  q.set(q.field("day"), "9");
  assert.equal(q.count(), "5 changes.");
  assert.match(q.words(), / And 1 more\.$/, "a bar is a sentence or four, not a list");
});

test("a secret and a long text are never said back: that they changed is", () => {
  const p = open();
  p.set(p.field("keys"), '{"KEY":"op://vault/item"}');
  assert.equal(p.words(), "Keys: changed.");
  assert.equal(p.line("p-x-keys").now, "changed");
  assert.ok(!p.bar.textContent.includes("op://"));
  p.set(p.field("keys"), "");
  p.set(p.field("turns"), "x".repeat(60));
  assert.equal(p.words(), "Turns: changed.");
});

test("Discard puts each line back and takes the bar away; Done closes a line and leaves the keyboard on it", () => {
  const p = open();
  p.set(p.field("day"), "4.00");
  p.form.reset();
  p.w.timers.tick(1);
  assert.equal(p.bar.hidden, true);
  assert.equal(p.line("p-x-paid").now, null);
  const { el } = p.line("p-x-paid");
  el.open = true;
  const done = el.querySelector("[data-setting-done]");
  assert.equal(done.hidden, false);
  done.dispatchEvent(new Event("click", { bubbles: true }));
  assert.equal(el.open, false);
  assert.equal(p.w.document.activeElement, el.querySelector("summary"));
});

test("an address that names a line opens it, and no other", () => {
  const p = open("/x#p-x-turns");
  assert.equal(p.line("p-x-turns").el.open, true);
  assert.notEqual(p.line("p-x-paid").el.open, true);
});

test("without the script the bar stands there with its Preview, and nothing offers what only the script does", () => {
  for (const foot of [false, true]) {
    const out = draw({ foot });
    assert.match(out, foot ? /<div class="nt-foot set-bar" role="status" data-setting-bar>/ : /<div class="ew-bar set-bar" role="status" data-setting-bar>/);
    assert.match(out, /<button class="btn btn--primary" type="submit">.*Preview the change<\/button>/);
    assert.match(out, /<button class="btn btn--ghost" type="reset">Discard<\/button>/);
    assert.equal((out.match(/data-setting-done hidden/g) ?? []).length, 8);
  }
});

test("a bar whose fields do nothing without the script starts hidden, and shows once something changed", () => {
  const out = draw({ hidden: true });
  assert.match(out, /<div class="ew-bar set-bar" role="status" data-setting-bar hidden>/);
  const p = open("/x", out);
  assert.equal(p.bar.hidden, true);
  p.set(p.field("day"), "4.00");
  assert.equal(p.bar.hidden, false);
});

/** One form in a bar, whose fields stand in a panel above it beside a line that is a form of its own (an automation's Edit tab). */
const APART = `<!doctype html><html><head></head><body><main id="main"><section data-panel>${settingEdits([
  { id: "a-turns", name: "Turns", value: "60", own: true, fields: html`<input type="text" name="turns" aria-label="Turns" value="60" form="one" data-gets-word="Turns">` },
  { id: "a-lock", name: "Shares a lock", value: "none", fields: html`<form class="act" id="two"><input type="text" name="value" aria-label="Locks" value=""></form>` },
], { label: "x" })}</section><form class="act" id="one" data-action="trigger-environment-edit" data-structured="trigger-gets" data-fields-in="main"${SETTING_FORM}>${settingBar({ hidden: true })}</form></main></body></html>`;
test("a form's bar counts its fields where they stand on the page, and never those of another form", () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, APART, { url: "/x" });
  const type = (sel, value) => { const el = w.document.querySelector(sel); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); };
  const bar = w.document.querySelector("[data-setting-bar]"), words = () => bar.querySelector("[data-setting-words]").textContent.trim();
  type("#two input", "web");
  assert.equal(bar.hidden, true, "the line with a form of its own is that form's");
  type('[name="turns"]', "40");
  assert.equal(bar.hidden, false);
  assert.equal(words(), "Turns: 60 to 40.");
  assert.equal(w.document.querySelector("#a-turns [data-setting-now]").textContent, "40, was 60");
  w.document.getElementById("one").reset();
  w.timers.tick(1);
  assert.equal(w.document.querySelector("#a-turns [data-setting-now]").hidden, true);
});

test("each class of the editor has a rule, and its rules are plain", () => {
  for (const name of ["ew-u", "ew-bar", "set-b", "set-bar", "field__label"]) assert.match(SETTING_EDIT_CSS, new RegExp(`\\.${name}[ >]`), name);
  assert.doesNotMatch(SETTING_EDIT_CSS, /url\(|@import|</);
});

test("no two functions of the page's script share a name: the later one would take the earlier one's place, unsaid (#1712)", () => {
  // At the depth of the script's own body, where a second one of the name replaces the first for every caller. Read from its source, since
  // the scripts it takes in from other files have a scope of their own.
  const source = readFileSync(new URL("../src/console/script.mjs", import.meta.url), "utf8");
  const names = [...source.slice(source.indexOf("export const CONSOLE_SCRIPT")).matchAll(/^  function ([A-Za-z0-9_$]+)\(/gm)].map(([, name]) => name);
  assert.ok(names.length > 100, `${names.length} functions`);
  assert.deepEqual(names.filter((name, i) => names.indexOf(name) !== i), []);
});
