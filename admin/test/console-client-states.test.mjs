import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { CONFIRM_NO_ANSWER, CONFIRM_SIGNED_OUT, CONFIRM_SLOT_ID, HELD_NOTE_CHIP, HELD_NOTE_TEXT, HELD_SHOW_NOW, bulkResultsHtml, heldNoteHtml, refusalHtml, unchangedBarHtml } from "../src/console/confirm-view.mjs";
import { barLike } from "./helpers/preview-bar.mjs";
import { html, page } from "../src/console/html.mjs";
import { actForm, area, editor, field } from "../src/console/panels/common.mjs";
import { APPROVE_POLL_MS, CONSOLE_SCRIPT, RETRY_MS, SIGN_IN_GAVE_UP, SIGN_IN_RETRY_FOR_MS, SIGN_IN_TRIES_MAX, SIGN_OUT_TIMEOUT_MS, SIGN_OUT_UNCONFIRMED, STALE_DEVICE_BODY, STALE_TOKENS_BODY, TIMES_EVERY_MS } from "../src/console/script.mjs";
import { PERSON_CHANGED } from "../src/console/server.mjs";
import { ENDED_REASONS, NOTICE_OF_STATUS, PERSON_HEADER, PERSON_PARAM, SIGN_IN_NOTICES, STREAM_ENDS, STREAM_SHUTDOWN } from "../src/console/session-ends.mjs";
import { LIVE_NOTES, LIVE_STATES, SEARCH_HREF, loginCodePage, loginPage, shellHtml } from "../src/console/shell.mjs";
import { errorPage } from "../src/console/error-pages.mjs";
import * as ui from "../src/console/kit.mjs";
import { TRANSCRIPT_QUIET_MS, TRANSCRIPT_WORDS, runTranscriptSection } from "../src/console/transcript.mjs";
import * as configUi from "../src/console/panels/config-ui.mjs";
import { setupGolden } from "./helpers/setup-goldens.mjs";
import { CONFIGURATION_DRAW } from "./helpers/configuration-goldens.mjs";
import { SETTINGS_DRAW } from "./helpers/settings-goldens.mjs";
import { CLIENT_STATES, LEDGER_CARDS, SCRIPT_STATES_ONLY, T } from "./helpers/client-states.mjs";
import { GETS_ENTRY, triggerGetsPage } from "./helpers/trigger-gets-goldens.mjs";
import { Event, fakeTimers, parseDocument, runConsoleScript, shown, trapGlobalFetch } from "./helpers/script-dom.mjs";
import { planTriggerAdd } from "../src/write-plans.mjs";
import { DEVICES_DRAW } from "./helpers/devices-goldens.mjs";
import { drawTasks } from "./helpers/task-goldens.mjs";
import { drawTask } from "./helpers/task-page-goldens.mjs";
import { SAYS_NOTHING_CHANGED, refusalLine } from "../src/words.mjs";

// Issue #737, PR 2: the browser script in every state a card names, run over the server's OWN markup (the shell, the
// sign-in pages, the confirm slot and the bars confirm-view.mjs draws), so what is checked is that the script shows the
// state the server drew for it, and nothing it made up. The DOM, the stream, fetch and the clock are stubs
// (`helpers/script-dom.mjs`); every test runs with Node's own fetch trapped, so a stub left out fails instead of
// reaching the network. `helpers/client-states.mjs` lists each state with the test here that reaches it.

const NOW = Date.UTC(2026, 9, 24, 12, 0, 0);
const OPERATOR = Object.freeze({ name: "ops", role: "operator" });
const UNDO = "Cannot be undone from here: no console action removes a waiting job; once it runs, Cancel stops it.";

/** A test that fails if the script reached Node's own `fetch`. */
const stateTest = (name, fn) => test(name, () => trapGlobalFetch(fn));

/**
 * The fleet page as the shell draws it for an operator who can write, each legacy panel in its own wrapper: the
 * fleet's pause form, a table whose cell holds a retry form with the bulk editor under it, and a JSON field's form.
 * `flash` is the session's last write, which the shell draws as the done banner.
 */
function fleetPage({ flash = null, maxStreams = 4 } = {}) {
  const state = html`<section id="p-fleet-state" data-panel><h2>Fleet</h2>${actForm("fleet-pause", { label: "Pause everything" })}</section>`;
  const failed = html`<section id="p-fleet-failed" data-panel><h2>Failed jobs</h2><div class="scroll"><table class="grid"><tbody><tr><td>gh-1</td><td class="acts">${actForm("retry-failed", { hidden: [["jobId", "gh-1"], ["queue", "jobs"]], label: "Retry" })}</td></tr></tbody></table></div>${editor("Retry failed jobs in bulk", actForm("retry-all-failed", { fields: field("repo", "Repository"), label: "Preview retry of all" }))}</section>`;
  const windows = html`<section id="p-fleet-windows" data-panel><h2>Pause windows</h2>${actForm("pause-windows", { fields: area("windows", "Pause windows, as JSON", { type: "json" }), label: "Preview the windows" })}</section>`;
  const ctx = { session: OPERATOR, readOnly: false, data: { parkedCount: 3, now: NOW }, query: {}, theme: null, flash, maxStreams };
  const body = shellHtml("fleet", ctx, html`${state}${failed}${windows}`);
  return String(page({ title: "pi-dispatch console: Fleet", name: "fleet", body, live: "fleet", query: "" }));
}

/**
 * A page laid out as the overview is (issue #737), with no `.legacy` wrapper: a row of cards in a grid marked
 * `data-slot-after`, then two columns of stacked cards, which carry no mark; and, past the overview's own layout, a
 * marked grid inside another.
 */
function gridPage() {
  const card = (id, form) => html`<section id="${id}" data-panel><h2>${id}</h2>${form}</section>`;
  const retry = actForm("retry-failed", { hidden: [["jobId", "gh-1"], ["queue", "jobs"]], label: "Retry" });
  const cancel = actForm("cancel-queued", { hidden: [["jobId", "gh-2"], ["queue", "jobs"]], label: "Cancel" });
  const hostPause = actForm("queue-pause", { hidden: [["queue", "pi-jobs@build3"]], label: "Pause build3" });
  const row = html`<div class="cards-4" data-slot-after>${card("p-needs", retry)}${card("p-waiting", cancel)}${card("p-active", "")}${card("p-spend", "")}</div>`;
  const columns = html`<div class="cols"><div class="stack">${card("p-wrtc-chart", "")}</div><div class="stack">${card("p-hosts", hostPause)}</div></div>`;
  const nested = html`<div class="cols" data-slot-after><div class="cards-4" data-slot-after>${card("p-inner", actForm("fleet-pause", { label: "Pause everything" }))}</div></div>`;
  const ctx = { session: OPERATOR, readOnly: false, data: { parkedCount: 0, now: NOW }, query: {}, theme: null, maxStreams: 4 };
  return String(page({ title: "pi-dispatch console: Overview", name: "overview", body: shellHtml("overview", ctx, html`${row}${columns}${nested}`), live: "overview", query: "" }));
}

/** A run page with its live transcript section, as `renderPage` draws one for an operator. */
function runPage() {
  const view = { role: "operator", query: { id: "gh-1" }, data: { transcript: { exists: true, ended: false } } };
  const ctx = { session: OPERATOR, readOnly: false, data: { parkedCount: 0, now: NOW }, query: { id: "gh-1" }, theme: null, maxStreams: 4 };
  const inner = html`<section id="p-run" data-panel><h2>Run</h2></section><section id="p-transcript" data-panel><p data-transcript-status>waiting</p></section><section id="transcript">${runTranscriptSection(view)}</section>`;
  return String(page({ title: "pi-dispatch console: Run", name: "run", body: shellHtml("run", ctx, inner), live: "run", query: "id=gh-1" }));
}

// Elements are compared with `===` inside `assert.ok`, never handed to `assert.equal`: an assertion's message inspects its
// values with custom inspection off, and a node holds the whole page through its parent, so a failing compare of two
// elements spends minutes formatting.
const boot = (markup, opts = {}) => runConsoleScript(CONSOLE_SCRIPT, markup, opts);
/** What a page still waits for, past the timer that keeps its ages true (`keepTimes`), which every page has. */
const waiting = (w) => w.timers.pending() - w.timers.pending(TIMES_EVERY_MS);
const slotOf = (w) => w.document.getElementById(CONFIRM_SLOT_ID);
/** What the page was asked to scroll since `from`: "slot", "its buttons" (each by the least move), or the pixels. */
const scrolledSince = (w, from) => w.document.scrolls.slice(from).map((x) => {
  if (!x.el) return x.by;
  assert.deepEqual(x.options, { block: "nearest" }, "by the least move");
  return x.el === slotOf(w) ? "slot" : x.el.parentElement.parentElement === slotOf(w) && ["pv-b", "confirm__act"].includes(x.el.className) ? "its buttons" : "elsewhere";
});
/** The slot brought into view, then its buttons, for one taller than what it scrolls in. */
const IN_VIEW = ["slot", "its buttons"];
const formOf = (w, action) => w.document.querySelector(`form[data-action="${action}"]`);
const text = (el) => String(el?.textContent ?? "").replace(/\s+/g, " ").trim();
const pill = (w) => {
  const s = w.document.getElementById("live-status");
  return { cls: s.className, word: s.querySelector("[data-live-word]").textContent };
};
const notes = (w) => w.document.querySelectorAll("#live-note [data-live-note]").filter((n) => !n.hidden).map((n) => n.getAttribute("data-live-note"));
const notices = (w) => w.document.querySelectorAll("#notice [data-notice]").filter((n) => !n.hidden).map((n) => n.getAttribute("data-notice"));
/** The run page's transcript line, as a reader sees it. */
const tstatus = (w) => text(w.document.querySelector("[data-transcript-status]"));
const linkStates = (w) => w.document.querySelectorAll("[data-link-state]").filter((n) => !n.hidden).map((n) => n.getAttribute("data-link-state"));
const calls = (w, url) => w.fetch.calls.filter((c) => c.url === url);
const bar = (opts = {}) => String(barLike({ title: "Retry gh-1", lines: ["queue jobs"], undo: UNDO, expiresAt: NOW + 300_000, now: NOW, ...opts }));

/** The fleet page with the retry form previewed and its bar in the slot. */
async function previewed(barOpts = {}) {
  const w = boot(fleetPage());
  w.submit(formOf(w, "retry-failed"));
  await w.fetch.open("/api/act/retry-failed/preview").answer(200, { ok: true, ticket: "tk-1", action: "retry-failed", html: bar(barOpts) });
  return w;
}

// ---- what a trigger's jobs get (an automation's Edit tab) ---------------------------------------------------------------

const GETS = "trigger-environment-edit";
/** Its fields stand in the lines of the page (#1710), and name the form that sends them. */
const at = (form) => form.closest("main");
const moved = (el) => el.dispatchEvent(new Event("change", { bubbles: true }));
const tick = (form, key, value, on) => {
  const el = at(form).querySelector(`[data-gets-list="${key}"][data-gets-value="${value}"]`);
  assert.ok(el, `${key} ${value} is drawn`);
  el.checked = on;
  moved(el);
};
const typeIn = (w, el, value) => {
  w.type(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
/** The body the one submit handler posts for this form, as it stands. */
function sentBy(w, form) {
  const before = w.fetch.calls.length;
  w.submit(form);
  const call = w.fetch.calls[before];
  assert.equal(call.url, `/api/act/${GETS}/preview`);
  return call.body;
}

stateTest(T.getsBar, async () => {
  const w = boot(await triggerGetsPage());
  const form = formOf(w, GETS);
  const bar = at(form).querySelector("[data-setting-bar]");
  assert.equal(shown(bar), false, "nothing changed, no bar");
  tick(form, "mcp", "linear", true);
  assert.equal(shown(bar), true);
  assert.equal(text(bar.querySelector("[data-setting-count]")), "1 change.");
  assert.equal(text(bar.querySelector("[data-setting-words]")), "MCP servers: linear on.");
  const mark = at(form).querySelector('[data-gets-value="linear"]').closest("[data-setting]").querySelector("[data-setting-now]");
  assert.deepEqual([shown(mark), text(mark)], [true, "linear on"], "its line says so");
  tick(form, "excludeTools", "bash", false);
  assert.equal(text(bar.querySelector("[data-setting-count]")), "2 changes.");
  assert.equal(text(bar.querySelector("[data-setting-words]")), "MCP servers: linear on. Tools: bash off.");
  typeIn(w, at(form).querySelector('input[name="flow"]'), "review");
  assert.equal(text(bar.querySelector("[data-setting-words]")), "Does: fix to review. MCP servers: linear on. Tools: bash off.", "a text box says what it was and what it is");
  // Set back as drawn, each is no change, and the bar goes: the browser compares with what the server drew, and judges nothing else.
  typeIn(w, at(form).querySelector('input[name="flow"]'), "fix");
  tick(form, "excludeTools", "bash", true);
  tick(form, "mcp", "linear", false);
  assert.equal(shown(bar), false);
  assert.equal(shown(mark), false);
});

stateTest(T.getsBody, async () => {
  const w = boot(await triggerGetsPage());
  const form = formOf(w, GETS);
  const digest = at(form).querySelector('input[name="pageDigest"]').value;
  assert.match(digest, /^[a-f0-9]{64}$/);
  const base = { index: 2, pageDigest: digest };
  assert.deepEqual(sentBy(w, form), base, "nothing moved, so no field is sent, and the server says so");
  tick(form, "mcp", "linear", true);
  assert.deepEqual(sentBy(w, form), { ...base, mcp: ["linear"] }, "only the changed key");
  tick(form, "excludeTools", "bash", false);
  tick(form, "excludeTools", "edit", false);
  assert.deepEqual(sentBy(w, form), { ...base, mcp: ["linear"], excludeTools: ["bash", "edit"] }, "a chip off is a name on the list");
  tick(form, "mcp", "linear", false);
  tick(form, "excludeTools", "bash", true);
  tick(form, "excludeTools", "edit", true);
  const packages = at(form).querySelector('[data-gets-flag="packages"]');
  packages.checked = false;
  moved(packages);
  assert.deepEqual(sentBy(w, form), { ...base, packages: false }, "off is written: it is the one value of the key that is not the default");
  packages.checked = true;
  moved(packages);
  typeIn(w, at(form).querySelector('input[name="maxCostUsd"]'), " 1.50 ");
  typeIn(w, at(form).querySelector("[data-gets-add=models]"), "anthropic/claude-haiku-4-5, kimi-coding/kimi-for-coding");
  assert.deepEqual(sentBy(w, form), { ...base, maxCostUsd: "1.50", models: ["anthropic/claude-haiku-4-5", "kimi-coding/kimi-for-coding"] }, "typed, trimmed, and split as the file's list");
  typeIn(w, at(form).querySelector("[data-gets-add=models]"), "anthropic/claude-haiku-4-5 anthropic/claude-haiku-4-5");
  assert.deepEqual(sentBy(w, form).models, ["anthropic/claude-haiku-4-5"], "a name typed twice is one entry: the file refuses a list that repeats one");
  assert.equal(text(at(form).querySelector("[data-setting-words]")), "A run, paid: the deployment's $2 to $1.50. Draws from: anthropic/claude-haiku-4-5 added to the allowed list.", "typing in an add box is a change, and says which list");

  // What a key the file holds does when it is taken away: null, which is the one way to delete a key.
  const set = boot(await triggerGetsPage({ entry: { ...GETS_ENTRY, run: { ...GETS_ENTRY.run, provider: "anthropic", model: "claude-sonnet-5-5", maxCostUsd: "1.5", models: ["anthropic/claude-sonnet-5-5"], fallbackModels: ["anthropic/claude-sonnet-5-5"], mcp: ["linear"], excludeTools: ["bash"], packages: false } } }));
  const held = formOf(set, GETS);
  const heldBase = { index: 2, pageDigest: at(held).querySelector('input[name="pageDigest"]').value };
  tick(held, "excludeTools", "edit", false);
  assert.deepEqual(sentBy(set, held), { ...heldBase, excludeTools: ["bash", "edit"] }, "a key the file holds is not sent while its control stands as drawn");
  tick(held, "excludeTools", "edit", true);
  typeIn(set, at(held).querySelector('input[name="provider"]'), "");
  typeIn(set, at(held).querySelector('input[name="model"]'), "   ");
  typeIn(set, at(held).querySelector('input[name="maxCostUsd"]'), "");
  tick(held, "models", "anthropic/claude-sonnet-5-5", false);
  tick(held, "fallbackModels", "anthropic/claude-sonnet-5-5", false);
  tick(held, "mcp", "linear", false);
  tick(held, "excludeTools", "bash", true);
  const off = at(held).querySelector('[data-gets-flag="packages"]');
  off.checked = true;
  moved(off);
  assert.deepEqual(sentBy(set, held), { ...heldBase, provider: null, model: null, maxCostUsd: null, models: null, fallbackModels: null, mcp: null, excludeTools: null, packages: null }, "the file's false goes by removing the key, not by writing the default over it");

  // A file that says true draws the switch on. Standing as drawn sends nothing, and only off is a change.
  const said = boot(await triggerGetsPage({ entry: { ...GETS_ENTRY, run: { ...GETS_ENTRY.run, packages: true } } }));
  const saidForm = formOf(said, GETS);
  const saidBase = { index: 2, pageDigest: at(saidForm).querySelector('input[name="pageDigest"]').value };
  const on = at(saidForm).querySelector('[data-gets-flag="packages"]');
  on.checked = true;
  moved(on);
  assert.deepEqual(sentBy(said, saidForm), saidBase, "turning on what the file has on is no change");
  on.checked = false;
  moved(on);
  assert.deepEqual(sentBy(said, saidForm), { ...saidBase, packages: false });
  on.checked = true;
  moved(on);
  assert.deepEqual(sentBy(said, saidForm), saidBase, "and back, nothing");

  // The cap is one amount however it is written, and only the cap: the bar and the body each ask the same question, so they cannot disagree.
  const capped = boot(await triggerGetsPage({ entry: { ...GETS_ENTRY, run: { ...GETS_ENTRY.run, maxCostUsd: "1.50" } } }));
  const cappedForm = formOf(capped, GETS);
  const cappedBase = { index: 2, pageDigest: at(cappedForm).querySelector('input[name="pageDigest"]').value };
  const cap = at(cappedForm).querySelector('input[name="maxCostUsd"]');
  const collected = at(cappedForm).querySelector("[data-setting-bar]");
  for (const same of ["1.5", " 1.5 ", "1.500", "01.50", "1.50"]) {
    typeIn(capped, cap, same);
    assert.equal(shown(collected), false, `${JSON.stringify(same)} is what the file says, so nothing is collected`);
    assert.deepEqual(sentBy(capped, cappedForm), cappedBase, `${JSON.stringify(same)} is what the file says, so nothing is sent`);
  }
  // What a person typed goes as they typed it: the server judges it, and this says only whether it moved.
  for (const moves of ["1.6", "1.5000001", "2", "abc", "1.5e0", "-1.5", ".5", "0x1"]) {
    typeIn(capped, cap, moves);
    assert.equal(shown(collected), true, `${JSON.stringify(moves)} moved`);
    assert.equal(text(collected.querySelector("[data-setting-words]")), `A run, paid: $1.50 to ${/^[0-9.,]+$/.test(moves) ? "$" : ""}${moves}.`, moves);
    assert.deepEqual(sentBy(capped, cappedForm), { ...cappedBase, maxCostUsd: moves }, moves);
  }
  typeIn(capped, cap, "");
  assert.deepEqual(sentBy(capped, cappedForm), { ...cappedBase, maxCostUsd: null }, "a blank box still takes the key away");
  // A file's value that is no plain amount has nothing to be equal to by value.
  const written = boot(await triggerGetsPage({ entry: { ...GETS_ENTRY, run: { ...GETS_ENTRY.run, maxCostUsd: "1.5e0" } } }));
  const writtenForm = formOf(written, GETS);
  typeIn(written, at(writtenForm).querySelector('input[name="maxCostUsd"]'), "1.5");
  assert.equal(sentBy(written, writtenForm).maxCostUsd, "1.5");
  const typedOver = boot(await triggerGetsPage({ entry: { ...GETS_ENTRY, run: { ...GETS_ENTRY.run, flow: "1.50" } } }));
  const typedForm = formOf(typedOver, GETS);
  typeIn(typedOver, at(typedForm).querySelector('input[name="flow"]'), "1.5");
  assert.equal(sentBy(typedOver, typedForm).flow, "1.5", "another field's text is text, whatever it looks like");
  const none = boot(await triggerGetsPage());
  const noneForm = formOf(none, GETS);
  typeIn(none, at(noneForm).querySelector('input[name="maxCostUsd"]'), "0");
  assert.equal(sentBy(none, noneForm).maxCostUsd, "0", "where the file sets no cap, any amount is a change");
});

stateTest(T.getsDiscard, async () => {
  const w = boot(await triggerGetsPage());
  const form = formOf(w, GETS);
  const collected = at(form).querySelector("[data-setting-bar]");
  tick(form, "mcp", "linear", true);
  typeIn(w, at(form).querySelector('input[name="flow"]'), "review");
  w.submit(form);
  await w.fetch.open(`/api/act/${GETS}/preview`).answer(200, { ok: true, ticket: "tk-1", action: GETS, html: bar(), kind: "trigger-edit" });
  assert.equal(shown(slotOf(w)), true, "the preview is open");
  at(form).querySelector('button[type="reset"]').click();
  assert.equal(shown(slotOf(w)), false, "a preview of what was discarded closes: its Confirm would write a change the page no longer shows");
  assert.equal(shown(collected), true, "the browser resets the controls after the event, so the bar is read a tick later");
  w.tick(1);
  assert.equal(at(form).querySelector('[data-gets-value="linear"]').checked, false);
  assert.equal(at(form).querySelector('input[name="flow"]').value, "fix");
  assert.equal(shown(collected), false);
  assert.deepEqual(sentBy(w, form), { index: 2, pageDigest: at(form).querySelector('input[name="pageDigest"]').value });
});

stateTest(T.getsMoveCloses, async () => {
  const w = boot(await triggerGetsPage());
  const form = formOf(w, GETS);
  const open = async () => {
    w.submit(form);
    await w.fetch.open(`/api/act/${GETS}/preview`).answer(200, { ok: true, ticket: "tk-1", action: GETS, html: bar(), kind: "trigger-edit" });
    assert.equal(shown(slotOf(w)), true, "the preview is open");
  };
  // The change is taken back: the Confirm must not stay to write it.
  tick(form, "mcp", "linear", true);
  await open();
  tick(form, "mcp", "linear", false);
  assert.equal(shown(slotOf(w)), false, "linear back off: the preview said on");
  assert.equal(shown(at(form).querySelector("[data-setting-bar]")), false);
  // Another control moved: its Confirm would drop that one.
  tick(form, "mcp", "linear", true);
  await open();
  tick(form, "excludeTools", "bash", false);
  assert.equal(shown(slotOf(w)), false, "a second control moved: the preview did not hold it");
  assert.equal(w.fetch.calls.filter((call) => call.url.endsWith("/confirm")).length, 0, "and nothing was sent");
  // A switch per extension and a chip per extension tool are the same controls to it, open and late.
  await open();
  tick(form, "excludeExtensions", "pi-lint", false);
  assert.equal(shown(slotOf(w)), false, "a switch per extension moved");
  await open();
  tick(form, "excludeExtensionTools", "lint_file", false);
  assert.equal(shown(slotOf(w)), false, "a chip per extension tool moved");
  w.submit(form);
  tick(form, "excludeExtensions", "pi-lint", true);
  await w.fetch.open(`/api/act/${GETS}/preview`).answer(200, { ok: true, ticket: "tk-2", action: GETS, html: bar(), kind: "trigger-edit" });
  assert.equal(shown(slotOf(w)), false, "a late answer is about the form as it was");
  // A text box, on its first keystroke.
  await open();
  typeIn(w, at(form).querySelector('input[name="flow"]'), "r");
  assert.equal(shown(slotOf(w)), false, "typing");
  // An answer that arrives after the move does not reopen it.
  w.submit(form);
  typeIn(w, at(form).querySelector('input[name="flow"]'), "re");
  await w.fetch.open(`/api/act/${GETS}/preview`).answer(200, { ok: true, ticket: "tk-2", action: GETS, html: bar(), kind: "trigger-edit" });
  assert.equal(shown(slotOf(w)), false, "a late answer is about the form as it was");
  // A move in another form's preview's way is not this form's: another form's slot stays. On the Edit tab a line of
  // a person's own field keeps a form of its own (`trigger-run-set`).
  const other = formOf(w, "trigger-run-set");
  w.submit(other);
  await w.fetch.open("/api/act/trigger-run-set/preview").answer(200, { ok: true, ticket: "tk-3", action: "trigger-run-set", html: bar(), kind: "trigger-edit" });
  assert.equal(shown(slotOf(w)), true);
  tick(form, "excludeTools", "edit", false);
  assert.equal(shown(slotOf(w)), true, "that form's preview does not say what this form says");
  w.document.querySelector("[data-cancel]").click();
  // A Confirm already sent is not abandoned: its answer has to reach the person.
  await open();
  w.document.querySelector("[data-confirm]").click();
  tick(form, "excludeTools", "write", false);
  assert.equal(shown(slotOf(w)), true, "it was sent, so the slot waits for its answer");
  assert.equal(w.fetch.calls.filter((call) => call.url === `/api/act/${GETS}/confirm`).length, 1);
  await w.fetch.open(`/api/act/${GETS}/confirm`).answer(200, { ok: true, action: GETS, change: { summary: "Changed" } });
  assert.equal(w.location.reloads, 1, "and its answer lands");
});

stateTest(T.getsNothing, async () => {
  const held = { ...GETS_ENTRY, run: { ...GETS_ENTRY.run, models: ["anthropic/claude-haiku-4-5"] } };
  const w = boot(await triggerGetsPage({ entry: held }));
  const form = formOf(w, GETS);
  const collected = at(form).querySelector("[data-setting-bar]");
  const add = at(form).querySelector("[data-gets-add=models]");
  // Already on the list: the file would not change, so the bar does not say it would.
  typeIn(w, add, "anthropic/claude-haiku-4-5");
  assert.equal(shown(collected), false, "a name already on the list is no change");
  // Enter with nothing changed: the form sends what it holds, which is no field, and the server's own answer says so.
  const base = { index: 2, pageDigest: at(form).querySelector('input[name="pageDigest"]').value };
  assert.deepEqual(sentBy(w, form), base);
  const already = "trigger row 3 already says this.";
  await w.fetch.open(`/api/act/${GETS}/preview`).answer(200, { ok: true, unchanged: true, action: GETS, summary: already, html: String(unchangedBarHtml({ summary: already })) });
  assert.equal(shown(slotOf(w)), true);
  assert.ok(text(slotOf(w)).includes("Trigger row 3 already says this."), text(slotOf(w)));
  assert.equal(slotOf(w).querySelector("[data-confirm]"), null, "with nothing to confirm");
  // A new name is a change.
  typeIn(w, add, "anthropic/claude-haiku-4-5 anthropic/claude-sonnet-5-5");
  assert.equal(shown(collected), true);
  assert.equal(shown(slotOf(w)), false, "and the answer was about the form as it was");
  // A refusal goes in the slot alone: its words can name another row, or a word like flow in passing.
  w.submit(form);
  const refused = "trigger row 11: run.flow must be a skill name; run.model is not one. Nothing was changed.";
  await w.fetch.open(`/api/act/${GETS}/preview`).answer(400, { error: refused, html: String(refusalHtml({ where: "preview", sentence: refused, status: 400 })) });
  assert.equal(shown(slotOf(w)), true, "the bar says it");
  for (const name of ["flow", "provider", "model", "maxCostUsd"]) assert.equal(at(form).querySelector(`input[name="${name}"]`).getAttribute("aria-invalid"), null, name);
  assert.equal(at(form).querySelectorAll(".field--err").length, 0);
});

// ---- the confirm slot (ConfirmStates) ------------------------------------------------------------------------------

stateTest(T.previewing, async () => {
  const w = boot(fleetPage());
  const slot = slotOf(w);
  assert.ok(slot, "an operator's page carries the slot");
  assert.equal(slot.hidden, true, "drawn hidden");
  const skeleton = slot.innerHTML;
  w.submit(formOf(w, "fleet-pause"));
  const panel = w.document.getElementById("p-fleet-state");
  assert.ok(panel.nextElementSibling === slot, "the slot goes right after the panel that asked");
  assert.equal(slot.parentElement.id, "main");
  assert.deepEqual(["[data-panel]", "td"].map((q) => slot.closest(q) === null), [true, true], "never inside a panel or a table cell");
  assert.ok(shown(slot));
  assert.equal(text(slot.querySelector("[data-slot-title]")), "Previewing: Pause everything");
  assert.equal(slot.querySelector("[data-confirm]").disabled, true, "Confirm waits for a ticket");
  assert.equal(slot.querySelector(".confirm").getAttribute("aria-busy"), "true");
  assert.ok(shown(slot.querySelector(".confirm__ghost")), "the grey lines");
  assert.equal(shown(slot.querySelector("[data-slot-message]")), false);
  assert.deepEqual(w.fetch.calls.map((c) => [c.method, c.url, c.body]), [["POST", "/api/act/fleet-pause/preview", {}]]);
  // The page's person rides every preview (issue #737): the header the server holds to the cookie's session.
  assert.equal(w.fetch.calls[0].init.headers[PERSON_HEADER], "ops.operator");
  // A form in a table cell: the slot goes after its panel, out of the cell and the scroll box.
  w.submit(formOf(w, "retry-failed"));
  assert.ok(w.document.getElementById("p-fleet-failed").nextElementSibling === slot);
  assert.ok(slot.closest("td") === null);
  assert.equal(text(slot.querySelector("[data-slot-title]")), "Previewing: Retry");
  assert.deepEqual(w.fetch.calls[1].body, { jobId: "gh-1", queue: "jobs" }, "the form's own fields, typed as drawn");
  // A run in a folder waits for a look at it, which the title says; no other action does.
  const run = boot(fleetPage());
  const inFolder = formOf(run, "fleet-pause");
  inFolder.setAttribute("data-action", "run-enqueue");
  run.submit(inFolder);
  assert.equal(text(slotOf(run).querySelector("[data-slot-title]")), "Previewing: Pause everything. It looks for changes in the folder first, which may take half a minute");
  // The first preview's answer arrives after the slot moved on: it is dropped.
  await w.fetch.calls[0].answer(200, { ok: true, ticket: "tk-0", html: bar({ title: "Pause everything" }) });
  assert.equal(text(slot.querySelector("[data-slot-title]")), "Previewing: Retry");
  assert.equal(slot.querySelector("[data-confirm]").disabled, true);
  assert.ok(skeleton.includes("data-slot-title"), "the skeleton was read as the server drew it");

  // A layout grid (issue #737): the slot is never one of its cells. A card in the overview's row of cards puts it after
  // the row; a card in a column, which is no grid, keeps it right under the card; marked grids one inside another put
  // it after the outermost.
  const g = boot(gridPage());
  const gslot = slotOf(g);
  const el = (id) => g.document.getElementById(id);
  g.submit(formOf(g, "cancel-queued"));
  const row = el("p-waiting").parentElement;
  assert.ok(row.hasAttribute("data-slot-after") && row.classList.contains("cards-4"));
  assert.ok(row.nextElementSibling === gslot, "the slot goes after the row of cards, not in it after the card");
  assert.equal(gslot.parentElement.id, "main");
  assert.deepEqual(["[data-panel]", ".cards-4", "[data-slot-after]"].map((q) => gslot.closest(q) === null), [true, true, true], "never inside a panel or a marked grid");
  assert.equal(text(gslot.querySelector("[data-slot-title]")), "Previewing: Cancel");
  assert.ok(shown(gslot));
  g.submit(formOf(g, "retry-failed"));
  assert.ok(row.nextElementSibling === gslot, "any card of the row: the same place");
  g.submit(formOf(g, "queue-pause"));
  assert.ok(el("p-hosts").nextElementSibling === gslot, "a column keeps the slot right after its card");
  assert.ok(gslot.parentElement === el("p-hosts").parentElement);
  assert.equal(gslot.parentElement.className, "stack");
  g.submit(formOf(g, "fleet-pause"));
  assert.ok(el("p-inner").parentElement.parentElement.nextElementSibling === gslot, "nested marked grids: after the outermost");
  assert.equal(gslot.parentElement.id, "main");
  assert.deepEqual(g.fetch.calls.map((c) => c.url), ["/api/act/cancel-queued/preview", "/api/act/retry-failed/preview", "/api/act/queue-pause/preview", "/api/act/fleet-pause/preview"]);
  // A round button is its icon: the slot names its preview by the button's aria-label, never the action's machine name.
  const round = formOf(g, "fleet-pause");
  const icon = round.querySelector("button[type=submit]");
  icon.textContent = "";
  icon.setAttribute("aria-label", "Pause queue pi-jobs@build3");
  g.submit(round);
  assert.equal(text(gslot.querySelector("[data-slot-title]")), "Previewing: Pause queue pi-jobs@build3");
});

test("a preview brings the slot into view and gives its title the focus, wherever the slot was put; an answer keeps the focus in the slot, and never takes it from elsewhere", () => trapGlobalFetch(async () => {
  // The overview's row of cards puts the slot after the whole row, which on a phone is a screen or more below the button
  // that asked: without the scroll and the focus the bar opens out of sight and the keyboard stays on the button.
  const g = boot(gridPage());
  const gslot = slotOf(g);
  const title = () => gslot.querySelector("[data-slot-title]");
  for (const action of ["cancel-queued", "queue-pause", "fleet-pause"]) {
    const from = g.document.scrolls.length;
    const button = formOf(g, action).querySelector("button[type=submit]");
    button.focus();
    g.submit(formOf(g, action), button);
    assert.deepEqual(scrolledSince(g, from), IN_VIEW, `${action}: the slot is scrolled into view, by the least move`);
    assert.ok(g.document.activeElement === title(), `${action}: the focus is on the slot's title`);
    assert.equal(title().getAttribute("tabindex"), "-1", `${action}: focusable by script, never in the tab order`);
  }
  // The answer replaces the title that held the focus: the focus goes to the bar's heading, never to the page's body.
  await g.fetch.open("/api/act/fleet-pause/preview").answer(200, { ok: true, ticket: "tk-1", action: "fleet-pause", html: bar({ title: "Pause everything" }) });
  const heading = gslot.querySelector(".pv > h2");
  assert.equal(text(heading), "Pause everything?");
  assert.ok(g.document.activeElement === heading, "the bar's heading holds the focus");
  assert.equal(heading.getAttribute("tabindex"), "-1");
  // A reader who moved on before the answer keeps their place: an answer takes no focus it did not have.
  g.submit(formOf(g, "retry-failed"));
  const elsewhere = formOf(g, "cancel-queued").querySelector("button[type=submit]");
  elsewhere.focus();
  await g.fetch.open("/api/act/retry-failed/preview").answer(200, { ok: true, ticket: "tk-2", action: "retry-failed", html: bar() });
  assert.equal(text(gslot.querySelector(".pv > h2")), "Retry gh-1?");
  assert.ok(g.document.activeElement === elsewhere, "the focus stays where the reader put it");
  // The legacy pages' slot (after a panel's wrapper) is brought into view the same way.
  const w = boot(fleetPage());
  w.submit(formOf(w, "retry-failed"));
  assert.deepEqual(scrolledSince(w, 0), IN_VIEW);
  assert.ok(w.document.activeElement === slotOf(w).querySelector("[data-slot-title]"));
}));

test("every fill while the slot is open brings it into view again (the answer, a refusal, the script's own sentence), and a closed slot is never scrolled", () => trapGlobalFetch(async () => {
  // The scroll at open measured the skeleton; the answer is taller, and with the slot near the fold its Confirm landed
  // below it. Each fill asks for the least scroll again, after the new markup is in, so its size is the answer's.
  const g = boot(gridPage());
  const gslot = slotOf(g);
  let from = g.document.scrolls.length;
  g.submit(formOf(g, "retry-failed"));
  assert.deepEqual(scrolledSince(g, from), IN_VIEW, "at open");
  from = g.document.scrolls.length;
  await g.fetch.open("/api/act/retry-failed/preview").answer(200, { ok: true, ticket: "tk-1", action: "retry-failed", html: bar({ lines: ["queue jobs", "attempt 2 of 3", "its trigger's model"], reserve: "The job holds up to $2.00 of the budget while it runs.", paid: true }) });
  assert.ok(gslot.querySelector("[data-confirm]") && gslot.querySelector(".pv-d"), "the answer is in");
  assert.deepEqual(scrolledSince(g, from), IN_VIEW, "after the answer, once its size is known");
  // A refused confirm's bar replaces the answer: in view again.
  gslot.querySelector("[data-confirm]").click();
  from = g.document.scrolls.length;
  const moved = "the job changed since the preview, so nothing was changed";
  await g.fetch.open("/api/act/retry-failed/confirm").answer(409, { error: moved, html: String(refusalHtml({ where: "confirm", sentence: moved, status: 409 })) });
  assert.deepEqual(scrolledSince(g, from), ["slot"], "after a refusal, a banner with its button in it");
  // The script's own sentence in the skeleton (an answer with no html), and a field it cannot read: in view again.
  g.submit(formOf(g, "cancel-queued"));
  from = g.document.scrolls.length;
  await g.fetch.open("/api/act/cancel-queued/preview").answer(502, "<html>Bad gateway</html>");
  assert.equal(text(gslot.querySelector("[data-slot-message]")), "The console refused the request (502).");
  assert.deepEqual(scrolledSince(g, from), IN_VIEW, "after the script's own sentence, with the sentence in");
  // Closed: no fill scrolls it, and an answer for a slot since closed is dropped unscrolled.
  g.submit(formOf(g, "queue-pause"));
  gslot.querySelector("[data-cancel]").click();
  assert.equal(gslot.hidden, true);
  from = g.document.scrolls.length;
  await g.fetch.open("/api/act/queue-pause/preview").answer(200, { ok: true, ticket: "tk-2", action: "queue-pause", html: bar({ title: "Pause queue pi-jobs@build3" }) });
  assert.deepEqual(scrolledSince(g, from), [], "a closed slot is never scrolled");
  // With a layout: an answer whose foot is under the window's edge after that is moved up by what is under it.
  const h = boot(gridPage(), { innerHeight: 800 });
  for (const [bottom, by] of [[800, []], [816, [16]]]) {
    slotOf(h).getBoundingClientRect = () => ({ top: bottom - 900, bottom, height: 900 });
    from = h.document.scrolls.length;
    h.submit(formOf(h, "queue-pause"));
    assert.deepEqual(scrolledSince(h, from), [...IN_VIEW, ...by], `its foot at ${bottom} of 800 px`);
  }
}));

test("closing the slot gives the focus back to the button that opened it, else to the card that asked, only when the focus was in the slot", () => trapGlobalFetch(async () => {
  // Close and Cancel put the skeleton back, which removes the control that held the focus: the browser then gave it to
  // the page's body, and the next Tab started from the top of the page, in another panel.
  const g = boot(gridPage());
  const gslot = slotOf(g);
  const el = (id) => g.document.getElementById(id);
  const opener = (action) => formOf(g, action).querySelector("button[type=submit]");
  // Cancel on the preview's bar: the button that opened the slot.
  opener("cancel-queued").focus();
  g.submit(formOf(g, "cancel-queued"), opener("cancel-queued"));
  await g.fetch.open("/api/act/cancel-queued/preview").answer(200, { ok: true, ticket: "tk-1", action: "cancel-queued", html: bar({ title: "Cancel gh-2" }) });
  assert.ok(gslot.contains(g.document.activeElement), "the focus is in the slot");
  gslot.querySelector("[data-cancel]").click();
  assert.equal(gslot.hidden, true);
  assert.ok(g.document.activeElement === opener("cancel-queued"), "Cancel: back on the button that opened it");
  // Close on a no-change bar, from a column's card: the same.
  g.submit(formOf(g, "queue-pause"));
  await g.fetch.open("/api/act/queue-pause/preview").answer(200, { ok: true, unchanged: true, action: "queue-pause", summary: ["pi-jobs@build3 is already paused"], html: String(unchangedBarHtml({ summary: ["pi-jobs@build3 is already paused"] })) });
  gslot.querySelector("[data-close]").click();
  assert.ok(g.document.activeElement === opener("queue-pause"), "Close: back on the button that opened it");
  // Close after an answer, when Preview again opened it a second time: still the button the reader pressed.
  g.submit(formOf(g, "retry-failed"));
  await g.fetch.open("/api/act/retry-failed/preview").answer(200, { ok: true, ticket: "tk-2", action: "retry-failed", html: bar() });
  gslot.querySelector("[data-confirm]").click();
  const expired = "this confirmation has expired. Preview the change again and confirm the new preview";
  await g.fetch.open("/api/act/retry-failed/confirm").answer(409, { error: expired, html: String(refusalHtml({ where: "confirm", sentence: expired, status: 409 })) });
  gslot.querySelector("[data-again]").click();
  await g.fetch.open("/api/act/retry-failed/preview").answer(400, { error: "it is no longer failed", html: String(refusalHtml({ where: "preview", sentence: "it is no longer failed", status: 400 })) });
  gslot.querySelector("[data-close]").click();
  assert.ok(g.document.activeElement === opener("retry-failed"), "after an answer: back on the button that opened it");
  // A browser that does not focus a button on a click leaves the body focused when Cancel is pressed: given back too.
  g.submit(formOf(g, "fleet-pause"));
  g.document.activeElement.blur();
  assert.ok(g.document.activeElement === g.document.body);
  gslot.querySelector("[data-cancel]").click();
  assert.ok(g.document.activeElement === opener("fleet-pause"), "from the body: back on the button");
  // The reader moved on before closing: the focus stays where they put it.
  g.submit(formOf(g, "cancel-queued"));
  opener("retry-failed").focus();
  gslot.querySelector("[data-cancel]").click();
  assert.ok(g.document.activeElement === opener("retry-failed"), "focus elsewhere is never taken");
  assert.equal(el("p-waiting").hasAttribute("tabindex"), false, "and no card was made focusable");
  // The stream swapped the button's panel while the slot held it: Cancel lands the update, the button is gone, and the
  // focus goes to the card that asked, focusable by script alone.
  const w = boot(fleetPage());
  const wslot = slotOf(w);
  const panel = w.document.getElementById("p-fleet-state");
  w.submit(formOf(w, "fleet-pause"));
  w.streams[0].emit("panel", { id: "p-fleet-state", html: "<h2>Fleet</h2><p>paused</p>" });
  wslot.querySelector("[data-cancel]").click();
  assert.equal(panel.innerHTML, "<h2>Fleet</h2><p>paused</p>", "the update landed");
  assert.ok(w.document.activeElement === panel, "the card that asked");
  assert.equal(panel.getAttribute("tabindex"), "-1", "focusable by script, never in the tab order");
  // The done banner's Undo: back on the Undo button.
  const change = { summary: "Paused everything", by: "ops", auditSeq: 44, count: 1, undo: "Resume it with the button here.", inverse: { action: "fleet-resume", body: {} }, kind: "fleet", at: NOW };
  const b = boot(fleetPage({ flash: change }));
  const undo = b.document.querySelector('main > .banner form[data-action="fleet-resume"] button');
  undo.click();
  slotOf(b).querySelector("[data-cancel]").click();
  assert.ok(b.document.activeElement === undo, "the Undo button");
}));

test("where a swap replaced the button that opened the slot, closing it gives the focus to the same form's button in the swapped card, else to the card", () => trapGlobalFetch(async () => {
  // On the overview the Hosts card is drawn anew on every tick, so while the slot held it its button was always
  // replaced, and the focus always fell to the card.
  const g = boot(gridPage());
  const gslot = slotOf(g);
  const panel = g.document.getElementById("p-hosts");
  const opener = formOf(g, "queue-pause").querySelector("button[type=submit]");
  opener.focus();
  g.submit(formOf(g, "queue-pause"), opener);
  await g.fetch.open("/api/act/queue-pause/preview").answer(200, { ok: true, ticket: "tk-1", action: "queue-pause", html: bar({ title: "Pause queue pi-jobs@build3" }) });
  // The card drawn again while the slot held it: a form of the same action for another queue first, then the opener's.
  const pause = (queue, label) => actForm("queue-pause", { hidden: [["queue", queue]], label });
  g.streams[0].emit("panel", { id: "p-hosts", html: String(html`<h2>p-hosts</h2>${pause("pi-jobs@mini2", "Pause mini2")}${pause("pi-jobs@build3", "Pause build3")}`) });
  gslot.querySelector("[data-cancel]").click();
  assert.equal(panel.querySelectorAll(".held").length, 0, "the update landed");
  assert.equal(g.document.contains(opener), false, "the opener is gone");
  const forms = panel.querySelectorAll('form[data-action="queue-pause"]');
  assert.ok(g.document.activeElement === forms[1].querySelector("button[type=submit]"), "the swapped card's button that does what the opener did");
  assert.equal(panel.hasAttribute("tabindex"), false, "and the card was not made focusable");
  // A swapped card with no form of that action and those hidden fields: the card.
  forms[1].querySelector("button[type=submit]").focus();
  g.submit(forms[1], forms[1].querySelector("button[type=submit]"));
  g.streams[0].emit("panel", { id: "p-hosts", html: String(html`<h2>p-hosts</h2>${pause("pi-jobs@mini2", "Pause mini2")}`) });
  gslot.querySelector("[data-cancel]").click();
  assert.ok(g.document.activeElement === panel, "the card that asked");
  assert.equal(panel.getAttribute("tabindex"), "-1");
}));

test("a press holds its panel's update until the release, with no note that would move what is being pressed", () => trapGlobalFetch(async () => {
  // Measured: the Sandboxes page's first live update landed between a press and its release, so the browser sent no click
  // and Open in browser silently did nothing. A panel redrawn on every tick could lose a person's click the same way.
  const w = boot(gridPage());
  const panel = w.document.getElementById("p-waiting");
  const button = formOf(w, "cancel-queued").querySelector("button[type=submit]");
  const before = panel.innerHTML;
  button.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  w.streams[0].emit("panel", { id: "p-waiting", html: "<h2>p-waiting</h2><p>NEW</p>" });
  assert.equal(panel.innerHTML, before, "the pressed element is still there for the release");
  assert.ok(panel.contains(button));
  assert.equal(panel.querySelector("[data-held-note]"), null);
  w.streams[0].emit("panel", { id: "p-waiting", html: "<h2>p-waiting</h2><p>NEWER</p>" });
  button.dispatchEvent(new Event("pointerup", { bubbles: true }));
  assert.equal(panel.innerHTML, before, "the click comes after the release, so the swap still waits this turn");
  w.tick(0);
  assert.equal(panel.innerHTML, "<h2>p-waiting</h2><p>NEWER</p>", "then the newest update lands");

  // A press somewhere else holds nothing, and a cancelled press lets go too.
  const other = boot(gridPage());
  const otherPanel = other.document.getElementById("p-waiting");
  other.document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  other.streams[0].emit("panel", { id: "p-waiting", html: "<h2>p-waiting</h2><p>SWAPPED</p>" });
  assert.equal(otherPanel.innerHTML, "<h2>p-waiting</h2><p>SWAPPED</p>", "an unrelated press holds no panel");
  const dropped = boot(gridPage());
  const droppedPanel = dropped.document.getElementById("p-waiting");
  formOf(dropped, "cancel-queued").querySelector("button[type=submit]").dispatchEvent(new Event("pointerdown", { bubbles: true }));
  dropped.streams[0].emit("panel", { id: "p-waiting", html: "<h2>p-waiting</h2><p>AFTER</p>" });
  dropped.document.body.dispatchEvent(new Event("pointercancel", { bubbles: true }));
  dropped.tick(0);
  assert.equal(droppedPanel.innerHTML, "<h2>p-waiting</h2><p>AFTER</p>");
}));

test("a focused button never holds its panel: after Cancel gives the focus back to the button that opened the slot, the panel's next update lands", () => trapGlobalFetch(async () => {
  const g = boot(gridPage());
  const gslot = slotOf(g);
  const panel = g.document.getElementById("p-waiting");
  const opener = formOf(g, "cancel-queued").querySelector("button[type=submit]");
  opener.focus();
  g.submit(formOf(g, "cancel-queued"), opener);
  await g.fetch.open("/api/act/cancel-queued/preview").answer(200, { ok: true, ticket: "tk-1", action: "cancel-queued", html: bar({ title: "Cancel gh-2" }) });
  gslot.querySelector("[data-cancel]").click();
  assert.ok(g.document.activeElement === opener, "the focus is back on the opener");
  g.streams[0].emit("panel", { id: "p-waiting", html: "<h2>p-waiting</h2><p>NEW</p>" });
  assert.equal(panel.innerHTML, "<h2>p-waiting</h2><p>NEW</p>", "the update landed, with no kept-still note");
  // A button focused with no slot open holds nothing either; a field focused in the same panel's form still does.
  const f = boot(fleetPage());
  const failed = f.document.getElementById("p-fleet-failed");
  formOf(f, "retry-failed").querySelector("button[type=submit]").focus();
  f.streams[0].emit("panel", { id: "p-fleet-failed", html: String(html`<h2>Failed jobs</h2>${editor("Retry failed jobs in bulk", actForm("retry-all-failed", { fields: field("repo", "Repository"), label: "Preview retry of all" }))}`) });
  assert.equal(failed.querySelectorAll(".held").length, 0, "a button: the update landed");
  f.document.querySelector('input[name="repo"]').focus();
  f.streams[0].emit("panel", { id: "p-fleet-failed", html: "<p>fresh</p>" });
  assert.equal(failed.firstElementChild.className, "held", "a field: held");
}));

test("a swap never drops the focus: a focused button goes to the same form's button in the new markup, a link to the same link, else to the panel", () => trapGlobalFetch(async () => {
  // On the overview the Hosts card is drawn anew on every tick; a swap that let the focus fall to the page's body sent
  // a keyboard reader back to the card's first control each tick, so its later rows could not be reached.
  const g = boot(gridPage());
  const panel = g.document.getElementById("p-hosts");
  const pause = (queue, label) => actForm("queue-pause", { hidden: [["queue", queue]], label });
  const tick = (markup) => g.streams[0].emit("panel", { id: "p-hosts", html: String(markup) });
  formOf(g, "queue-pause").querySelector("button[type=submit]").focus();
  tick(html`<h2>p-hosts</h2>${pause("pi-jobs@mini2", "Pause mini2")}${pause("pi-jobs@build3", "Pause build3")}<a href="/fleet">Open Fleet</a>`);
  const forms = panel.querySelectorAll('form[data-action="queue-pause"]');
  assert.ok(g.document.activeElement === forms[1].querySelector("button[type=submit]"), "the same form's button");
  assert.equal(panel.querySelectorAll(".held").length, 0, "and nothing was held");
  assert.equal(panel.hasAttribute("tabindex"), false);
  panel.querySelector("a[href]").focus();
  tick(html`<h2>p-hosts</h2>${pause("pi-jobs@mini2", "Pause mini2")}<a href="/fleet">Open Fleet</a>`);
  assert.ok(g.document.activeElement === panel.querySelector('a[href="/fleet"]'), "the same link");
  tick(html`<h2>p-hosts</h2><p>No host beats.</p>`);
  assert.ok(g.document.activeElement === panel, "else the panel");
  assert.equal(panel.getAttribute("tabindex"), "-1");
  tick(html`<h2>p-hosts</h2>${pause("pi-jobs@mini2", "Pause mini2")}`);
  assert.ok(g.document.activeElement === panel, "a focused panel keeps it");
  // Focus outside the swapped panel is never taken.
  const elsewhere = formOf(g, "retry-failed").querySelector("button[type=submit]");
  elsewhere.focus();
  tick(html`<h2>p-hosts</h2>${pause("pi-jobs@build3", "Pause build3")}`);
  assert.ok(g.document.activeElement === elsewhere, "the focus stays where the reader put it");
}));

test("issue #1357: a swap keeps where the reader scrolled a panel's regions, and the focus on one, each found again by its name", () => trapGlobalFetch(async () => {
  const board = await drawTasks({ query: "view=list" });
  const g = boot(board);
  const panel = g.document.getElementById("p-wtc-board");
  const region = () => panel.querySelector("[role=region][aria-label]");
  const markup = panel.innerHTML;
  Object.assign(region(), { scrollLeft: 520, scrollTop: 0 });
  region().focus();
  const before = region();
  g.streams[0].emit("panel", { id: "p-wtc-board", html: markup });
  assert.notEqual(region(), before, "drawn anew");
  assert.deepEqual([region().scrollLeft, region().scrollTop], [520, 0]);
  assert.ok(g.document.activeElement === region(), "the arrow keys still scroll the list");
  // A region the update no longer draws, or one drawn under another name, is left at its start.
  g.streams[0].emit("panel", { id: "p-wtc-board", html: markup.replace('aria-label="Every task, lane by lane"', 'aria-label="Another"') });
  assert.equal(region().scrollLeft ?? 0, 0);
  assert.ok(g.document.activeElement === panel, "and the focus falls to the panel, as before");
}));

test("issues #1357 and #1706: a line that opens and a head's menu stay as the reader left them over an update on any page; another fold does on the pages of one task alone", () => trapGlobalFetch(async () => {
  const g = boot(await drawTasks({}));
  const page = (cls, open = "") => `<ul class="ways"><li><details class="${cls}"${open}><summary><b>What was checked</b></summary>26m</details></li></ul>`;
  const emit = (id, html) => g.streams[0].emit("panel", { id, html });
  const panel = g.document.getElementById("p-wtc-board");
  const fold = () => panel.querySelector("details");
  for (const cls of ["ways__d", "hm", "wf-fold"]) {
    emit("p-wtc-board", page(cls));
    fold().setAttribute("open", "");
    emit("p-wtc-board", page(cls).replace("26m", "27m"));
    assert.ok(panel.innerHTML.includes("27m"), "the update landed");
    assert.equal(fold().hasAttribute("open"), true, `${cls}: opened by the reader`);
    emit("p-wtc-board", page(cls, " open"));
    fold().removeAttribute("open");
    emit("p-wtc-board", page(cls, " open"));
    assert.equal(fold().hasAttribute("open"), false, `${cls}: closed by the reader`);
  }
  // On a page that is no task's, a fold of the old kind is the server's to say, and a line is still the reader's.
  const other = boot(gridPage());
  const hosts = other.document.getElementById("p-hosts");
  for (const [cls, stays] of [["wf-fold", false], ["ways__d", true]]) {
    other.streams[0].emit("panel", { id: "p-hosts", html: page(cls) });
    hosts.querySelector("details").setAttribute("open", "");
    other.streams[0].emit("panel", { id: "p-hosts", html: page(cls) });
    assert.equal(hosts.querySelector("details").hasAttribute("open"), stays, cls);
  }
}));

test("issues #1357 and #1706: on Tasks the slot opens above what asked, the list and its request or the lanes, and the panel holds still; its next update takes the slot out first", () => trapGlobalFetch(async () => {
  const g = boot(await drawTasks({ query: `open=${encodeURIComponent("github:acme/web#415")}` }));
  const gslot = slotOf(g);
  const panel = g.document.getElementById("p-wtc-you");
  const form = panel.querySelector('form[data-action="parked-answer"]');
  const opener = form.querySelector("button[type=submit]");
  const drawn = panel.innerHTML;
  opener.focus();
  g.submit(form, opener);
  const list = panel.querySelector(".nq");
  assert.ok(list.previousElementSibling === gslot && panel.contains(gslot), "above the list and the request it opened, as wide as both");
  // Start now on a card of the board: the one slot, over the lanes now.
  const board = g.document.getElementById("p-wtc-board");
  const start = board.querySelector('form[data-action="start-now"]');
  g.submit(start, start.querySelector("button[type=submit]"));
  assert.ok(board.querySelector(".lns").previousElementSibling === gslot && !panel.contains(gslot));
  assert.ok(g.document.querySelectorAll(".tk--asked").length === 1 && g.document.querySelector(".tk--asked") === start.closest("[data-slot-here]"), "one ring, on the card that asked");
  gslot.querySelector("[data-cancel]").click();
  assert.equal(g.document.querySelectorAll(".tk--asked").length, 0, "none once it is closed");
  opener.focus();
  g.submit(form, opener);
  await g.fetch.open("/api/act/parked-answer/preview").answer(200, { ok: true, ticket: "tk-1", action: "parked-answer", html: bar({ title: "Send this answer" }) });
  g.streams[0].emit("panel", { id: "p-wtc-you", html: drawn.replaceAll("Your attention", "Your attention now") });
  assert.equal(panel.firstElementChild.className, "held", "its update waits");
  gslot.querySelector("[data-cancel]").click();
  assert.ok(!panel.contains(gslot) && panel.nextElementSibling === gslot && gslot.hidden, "out of the panel, hidden, and still the page's");
  assert.ok(panel.innerHTML.includes("Your attention now"), "then the update lands");
  assert.equal(g.document.querySelectorAll(`#${CONFIRM_SLOT_ID}`).length, 1);
  assert.ok(g.document.activeElement === panel.querySelector('form[data-action="parked-answer"] button[type=submit]'), "and the focus is back on the same button");
}));

test("issue #1357: on a task's own page the slot opens right under what asked", () => trapGlobalFetch(async () => {
  const g = boot(await drawTask("github:acme/web#415", {}));
  const form = g.document.getElementById("p-wkc-ask").querySelector('form[data-action="parked-answer"]');
  g.submit(form, form.querySelector("button[type=submit]"));
  assert.ok(slotOf(g).previousElementSibling.contains(form.querySelector("button[type=submit]")), "under the form, not under the page");
}));

test("no change the script makes while the slot shows moves it in the window, nor scrolls for a slot scrolled away or closed", () => trapGlobalFetch(async () => {
  // At 1440 px the Hosts card took its kept-still note about 200 ms after the answer and pushed Pause's Confirm below
  // the fold; a panel swapped above the slot, a live note shown or hidden and the sign-out banner move it the same way.
  // The page is scrolled by what the slot moved, and the slot is never brought into view again: a reader at the lines of
  // one taller than the window (issue #1357) was pulled back to its foot on every tick.
  const g = boot(gridPage(), { innerHeight: 800 });
  const gslot = slotOf(g);
  // What stands above the slot pushes it down, each thing by its own height, and the page's own scroll takes it up.
  const tall = { "#p-hosts > .held": 64, "#p-needs > p": 30, '[data-signout="unconfirmed"]': 80 };
  const above = () => Object.entries(tall).reduce((sum, [q, high]) => sum + high * g.document.querySelectorAll(q).length, 50 * notes(g).length);
  const pageScroll = () => g.document.scrolls.reduce((sum, x) => sum + (x.by ?? 0), 0);
  let place = -100;
  gslot.getBoundingClientRect = () => {
    const top = place + above() - pageScroll();
    return { top, bottom: top + 900, height: 900 };
  };
  g.submit(formOf(g, "queue-pause"));
  await g.fetch.open("/api/act/queue-pause/preview").answer(200, { ok: true, ticket: "tk-1", action: "queue-pause", html: bar({ title: "Pause queue pi-jobs@build3" }) });
  const es = g.streams[0];
  const moves = async (by, what, change) => {
    const from = g.document.scrolls.length;
    const { top } = gslot.getBoundingClientRect();
    await change();
    assert.deepEqual(scrolledSince(g, from), by, what);
    assert.equal(gslot.getBoundingClientRect().top, top, `${what}: the slot stays where it was`);
  };
  await moves([64], "the kept-still note", () => es.emit("panel", { id: "p-hosts", html: "<h2>p-hosts</h2><p>one</p>" }));
  assert.equal(g.document.getElementById("p-hosts").firstElementChild.className, "held");
  await moves([], "an update that waits changes nothing on the page", () => es.emit("panel", { id: "p-hosts", html: "<h2>p-hosts</h2><p>two</p>" }));
  await moves([30], "a panel swapped", () => es.emit("panel", { id: "p-needs", html: "<h2>p-needs</h2><p>a row more</p>" }));
  await moves([], "a panel swapped, as high as it was", () => es.emit("panel", { id: "p-needs", html: "<h2>p-needs</h2><p>another</p>" }));
  await moves([50], "the stale note, once for its words and its showing", () => es.emit("stale", { since: NOW }));
  assert.deepEqual(notes(g), ["stale"]);
  await moves([-50], "the stale note hidden", () => es.emit("fresh"));
  await moves([80], "the sign-out banner", async () => {
    g.document.getElementById("logout").click();
    await g.fetch.open("/logout").answer(500, {});
  });
  assert.ok(g.document.querySelector('[data-signout="unconfirmed"]'));
  // The reader scrolled the slot wholly out of view to read another card: their place there is the browser's to keep.
  for (const [where, top] of [["below the window", 900], ["above the window", -980]]) {
    place += top - gslot.getBoundingClientRect().top;
    const from = g.document.scrolls.length;
    es.emit("panel", { id: "p-needs", html: `<p>${where}</p><p>x</p>` });
    es.emit("panel", { id: "p-needs", html: "<p>y</p>" });
    assert.deepEqual(scrolledSince(g, from), [], where);
  }
  // Closed, by the reader or by the change itself: no change scrolls it.
  place += 100 - gslot.getBoundingClientRect().top;
  gslot.querySelector("[data-cancel]").click();
  const from = g.document.scrolls.length;
  es.emit("panel", { id: "p-needs", html: "<p>w</p><p>z</p>" });
  es.emit("stale", { since: NOW });
  assert.deepEqual(scrolledSince(g, from), [], "a closed slot is never scrolled");
}));

test("a bar's times are shown as the page's are: each <time> the answer drew gets the reader's zone and the UTC title", async () => {
  const w = boot(fleetPage());
  const slot = slotOf(w);
  w.submit(formOf(w, "fleet-pause"));
  const at = '<time datetime="2026-10-08T15:39:08.000Z">2026-10-08 15:39 UTC</time>';
  await w.fetch.open("/api/act/fleet-pause/preview").answer(200, { ok: true, ticket: "tk-1", html: `${bar({ title: "Pause everything" })}<p>In a pause window until ${at}</p>` });
  const time = slot.querySelector("time[datetime]");
  assert.ok(time, "the answer's time is in the slot");
  assert.equal(time.getAttribute("title"), "2026-10-08 15:39 UTC", "rewritten as the page's own times are");
});

stateTest(T.unchanged, async () => {
  const w = boot(fleetPage());
  const slot = slotOf(w);
  const skeleton = slot.innerHTML;
  w.submit(formOf(w, "fleet-pause"));
  const summary = ["the fleet is already paused"];
  await w.fetch.open("/api/act/fleet-pause/preview").answer(200, { ok: true, unchanged: true, action: "fleet-pause", summary, html: String(unchangedBarHtml({ summary })) });
  assert.ok(shown(slot.querySelector(".confirm--none")));
  assert.deepEqual([".confirm__h", ".confirm__note", "[data-close]"].map((q) => text(slot.querySelector(q))), ["No change", "The fleet is already paused.", "Close"]);
  assert.ok(slot.querySelector("[data-confirm]") === null, "nothing to confirm");
  slot.querySelector("[data-close]").click();
  assert.equal(slot.hidden, true);
  assert.equal(slot.innerHTML, skeleton, "the skeleton is back for the next preview");
  w.tick(10 * 60_000);
  assert.equal(w.fetch.calls.length, 1, "Close sends nothing");
});

stateTest(T.paid, async () => {
  const w = await previewed({ reserve: "The job holds up to $2.00 of the budget while it runs.", confirmLabel: "Retry for up to $2.00", paid: true });
  const slot = slotOf(w);
  const yes = slot.querySelector("[data-confirm]");
  assert.equal(yes.disabled, false, "the ticket arrived");
  assert.equal(text(yes), "Retry for up to $2.00");
  assert.ok(yes.classList.contains("btn--primary"), "in the fill of a change");
  assert.ok(slot.querySelector(".pv").classList.contains("pv--pay"), "and the bar has the strong line of one that pays");
  assert.equal(text(slot.querySelector(".confirm__note")), "The job holds up to $2.00 of the budget while it runs.");
  assert.equal(text(slot.querySelector(".confirm__undo")), `Undo: ${UNDO}`);
  yes.click();
  assert.deepEqual(calls(w, "/api/act/retry-failed/confirm").map((c) => c.body), [{ ticket: "tk-1" }]);
  assert.equal(calls(w, "/api/act/retry-failed/confirm")[0].init.headers[PERSON_HEADER], "ops.operator", "and every confirm");
  assert.deepEqual([yes.disabled, slot.querySelector("[data-cancel]").disabled], [true, true], "nothing to press while it is out");
  yes.disabled = false;
  yes.click();
  assert.equal(calls(w, "/api/act/retry-failed/confirm").length, 1, "the ticket left with the first press: a second sends nothing");
  await w.fetch.open("/api/act/retry-failed/confirm").answer(200, { ok: true, action: "retry-failed", change: { summary: "Retried gh-1" } });
  assert.equal(w.location.reloads, 1, "the page reloads; its banner names the change");
});

stateTest(T.bulk, async () => {
  const w = boot(fleetPage());
  const slot = slotOf(w);
  w.document.querySelector("details.editor").setAttribute("open", "");
  w.type(w.document.querySelector('input[name="repo"]'), "acme/web");
  w.submit(formOf(w, "retry-all-failed"));
  assert.deepEqual(calls(w, "/api/act/retry-all-failed/preview")[0].body, { repo: "acme/web" });
  const lines = ["gh-1: up to $2.00", "gh-2: up to $1.50", "3 more match but are not in this action"];
  await w.fetch.open("/api/act/retry-all-failed/preview").answer(200, { ok: true, ticket: "tk-b", html: bar({ title: "Retry 2 failed jobs", lines, reserve: "Together they hold up to $3.50.", confirmLabel: "Retry 2 for up to $3.50", paid: true }) });
  assert.deepEqual(slot.querySelectorAll(".confirm__list li").map(text), lines, "each job with its own reserve, and how many more match");
  assert.equal(text(slot.querySelector(".confirm__note")), "Together they hold up to $3.50.");
  slot.querySelector("[data-confirm]").click();
  const results = [{ jobId: "gh-1", ok: true }, { jobId: "gh-2", ok: false, reason: "it is no longer failed" }];
  await w.fetch.open("/api/act/retry-all-failed/confirm").answer(200, { ok: true, action: "retry-all-failed", count: 2, done: 1, results, html: String(bulkResultsHtml({ kind: "failed-retry-all", results, count: 2, done: 1, auditSeq: 41 })) });
  assert.equal(w.location.reloads, 0, "a job was refused: the results first");
  assert.equal(text(slot.querySelector(".banner__t")), "1 of 2 retried");
  assert.deepEqual(slot.querySelectorAll(".confirm__results li").map(text), ["gh-1: done", "gh-2: not done, it is no longer failed"]);
  const audit = slot.querySelector("a.link");
  assert.deepEqual([text(audit), audit.getAttribute("href")], ["2 audit rows, from row 41", "/settings/audit?seq=41#seq-41"]);
  const reload = slot.querySelector("[data-reload]");
  assert.ok(reload.classList.contains("btn--primary"), "Reload is the one step forward");
  reload.click();
  assert.equal(w.location.reloads, 1);
});

stateTest(T.expiry, async () => {
  const w = await previewed();
  const slot = slotOf(w);
  const left = () => text(slot.querySelector("[data-expires]"));
  assert.equal(left(), "5:00");
  w.tick(1000);
  assert.equal(left(), "4:59");
  w.tick(59_000);
  assert.equal(left(), "4:00");
  assert.equal(slot.querySelector("[data-confirm]").disabled, false);
  w.tick(240_000);
  assert.equal(left(), "0:00");
  const yes = slot.querySelector("[data-confirm]");
  assert.equal(yes.disabled, true, "at 0:00 Confirm is disabled");
  yes.disabled = false;
  yes.click();
  assert.equal(calls(w, "/api/act/retry-failed/confirm").length, 0, "and an expired ticket is never sent");
  // The span is the bar's own: a bar drawn with 90 s left counts from 1:30, whatever this browser's clock says.
  const late = await previewed({ expiresAt: NOW + 90_000 });
  assert.equal(text(slotOf(late).querySelector("[data-expires]")), "1:30");
  late.tick(90_000);
  assert.equal(slotOf(late).querySelector("[data-confirm]").disabled, true);
});

stateTest(T.refusedPreview, async () => {
  // A refusal the server drew: its sentence, "Nothing was changed.", and Close.
  const w = boot(fleetPage());
  const slot = slotOf(w);
  w.submit(formOf(w, "fleet-pause"));
  const sentence = "fleet-pause takes no fields; colour is not one of them, so nothing was changed";
  await w.fetch.open("/api/act/fleet-pause/preview").answer(400, { error: sentence, html: String(refusalHtml({ where: "preview", sentence, status: 400 })) });
  assert.equal(text(slot.querySelector(".banner__t")), "The change was refused");
  assert.match(text(slot.querySelector(".banner__s")), /^fleet-pause takes no fields; colour is not one of them, so nothing was changed\.$/);
  assert.ok(slot.querySelector("[data-confirm]") === null);
  slot.querySelector("[data-close]").click();
  assert.equal(slot.hidden, true);
  // An answer with no html (a proxy's error page): the skeleton's message line, as text, and nothing else to press.
  w.submit(formOf(w, "fleet-pause"));
  await w.fetch.open("/api/act/fleet-pause/preview").answer(502, "<html>Bad gateway</html>");
  const line = slot.querySelector("[data-slot-message]");
  assert.deepEqual([shown(line), text(line)], [true, "The console refused the request (502)."]);
  assert.equal(text(slot.querySelector("[data-slot-title]")), "Pause everything", "titled for what was asked, no longer previewing");
  assert.deepEqual([shown(slot.querySelector(".confirm__ghost")), slot.querySelector(".confirm").hasAttribute("aria-busy"), slot.querySelector(".confirm").classList.contains("confirm--busy")], [false, false, false]);
  assert.equal(slot.querySelector("[data-confirm]").disabled, true);
  slot.querySelector("[data-cancel]").click();
  assert.equal(slot.hidden, true);
  // An answer of JSON with no html: its error, as text.
  w.submit(formOf(w, "fleet-pause"));
  await w.fetch.open("/api/act/fleet-pause/preview").answer(503, { error: "the deployment's Valkey could not be reached" });
  assert.equal(text(slot.querySelector("[data-slot-message]")), "the deployment's Valkey could not be reached");
  // No answer at all.
  w.submit(formOf(w, "fleet-pause"));
  await w.fetch.open("/api/act/fleet-pause/preview").fail();
  assert.equal(text(slot.querySelector("[data-slot-message]")), "The console could not be reached, so nothing was previewed or changed.");
  // A field the form cannot read: said, and nothing sent.
  const before = w.fetch.calls.length;
  const json = w.document.querySelector('textarea[name="windows"]');
  w.type(json, "[{ not json");
  w.submit(formOf(w, "pause-windows"));
  assert.equal(w.fetch.calls.length, before, "nothing was sent");
  assert.equal(text(slot.querySelector("[data-slot-message]")), "windows is not valid JSON; nothing was sent.");
  assert.ok(w.document.getElementById("p-fleet-windows").nextElementSibling === slot);
});

stateTest(T.refusedConfirm, async () => {
  // Expired, used, another sign-in or action: the ticket store's sentence, and Preview again asks for a new ticket.
  const ticket = await previewed();
  const slot = slotOf(ticket);
  slot.querySelector("[data-confirm]").click();
  const expired = "this confirmation has expired. Preview the change again and confirm the new preview";
  await ticket.fetch.open("/api/act/retry-failed/confirm").answer(409, { error: expired, html: String(refusalHtml({ where: "confirm", sentence: expired, status: 409 })) });
  assert.equal(text(slot.querySelector(".banner__t")), "This confirmation cannot be used");
  slot.querySelector("[data-again]").click();
  assert.deepEqual(calls(ticket, "/api/act/retry-failed/preview").map((c) => c.body), [{ jobId: "gh-1", queue: "jobs" }, { jobId: "gh-1", queue: "jobs" }], "the same form, previewed again");
  assert.equal(text(slot.querySelector("[data-slot-title]")), "Previewing: Retry");
  // Changed since the preview: Look again reloads, since the page is what moved.
  const changed = await previewed();
  slotOf(changed).querySelector("[data-confirm]").click();
  const moved = "the job changed since the preview, so nothing was changed";
  await changed.fetch.open("/api/act/retry-failed/confirm").answer(409, { error: moved, html: String(refusalHtml({ where: "confirm", sentence: moved, status: 409 })) });
  slotOf(changed).querySelector("[data-reload]").click();
  assert.equal(changed.location.reloads, 1);
  // Valkey: Try again previews again.
  const valkey = await previewed();
  slotOf(valkey).querySelector("[data-confirm]").click();
  const down = "the deployment's Valkey could not be reached";
  await valkey.fetch.open("/api/act/retry-failed/confirm").answer(503, { error: down, html: String(refusalHtml({ where: "confirm", sentence: down, status: 503 })) });
  assert.equal(text(slotOf(valkey).querySelector("[data-again]")), "Try again");
  slotOf(valkey).querySelector("[data-again]").click();
  assert.equal(calls(valkey, "/api/act/retry-failed/preview").length, 2);
  // The audit log: nothing on the page fixes it, so nothing retries; Close puts the bar away (a bar with no step left its
  // panel held until a reload).
  const audit = await previewed();
  slotOf(audit).querySelector("[data-confirm]").click();
  const log = "the audit log could not be written, so nothing was changed";
  await audit.fetch.open("/api/act/retry-failed/confirm").answer(500, { error: log, html: String(refusalHtml({ where: "confirm", sentence: log, status: 500 })) });
  assert.equal(text(slotOf(audit).querySelector(".banner__t")), "The audit log could not be written");
  assert.ok(slotOf(audit).querySelector("[data-again], [data-reload], [data-confirm]") === null, "nothing that retries");
  slotOf(audit).querySelector("[data-close]").click();
  assert.equal(slotOf(audit).hidden, true, "Close puts the slot away");
  // No answer: said, and the spent ticket is never sent again.
  const silent = await previewed();
  slotOf(silent).querySelector("[data-confirm]").click();
  await silent.fetch.open("/api/act/retry-failed/confirm").fail();
  assert.equal(text(slotOf(silent).querySelector("[data-slot-message]")), CONFIRM_NO_ANSWER);
  assert.equal(slotOf(silent).querySelector("[data-confirm]").disabled, true);
  silent.tick(10 * 60_000);
  assert.equal(calls(silent, "/api/act/retry-failed/confirm").length, 1, "never retried: the change may have been made");
  assert.equal(silent.location.reloads, 0);
  // This browser signed in as someone else meanwhile: the server's 409 bar, which names why (ended "switched"), and its
  // Look again goes to sign-in saying so, never a reload into the other person's console; nothing retried.
  const person = { error: PERSON_CHANGED, ended: "switched", html: String(refusalHtml({ sentence: PERSON_CHANGED, status: 409, state: "changed" })) };
  const swapped = await previewed();
  slotOf(swapped).querySelector("[data-confirm]").click();
  await swapped.fetch.open("/api/act/retry-failed/confirm").answer(409, person);
  assert.equal(text(slotOf(swapped).querySelector(".banner__s")), "This browser is now signed in as someone else, so nothing was changed; sign in again.");
  slotOf(swapped).querySelector("[data-reload]").click();
  assert.deepEqual([swapped.location.reloads, swapped.location.assigned, calls(swapped, "/api/act/retry-failed/confirm").length], [0, ["/login?ended=switched"], 1]);
  // The same at preview; and the next preview's own bar is its own again: a Look again there reloads.
  const early = boot(fleetPage());
  early.submit(formOf(early, "fleet-pause"));
  await early.fetch.open("/api/act/fleet-pause/preview").answer(409, person);
  slotOf(early).querySelector("[data-reload]").click();
  assert.deepEqual(early.location.assigned, ["/login?ended=switched"]);
  early.submit(formOf(early, "fleet-pause"));
  await early.fetch.open("/api/act/fleet-pause/preview").answer(409, { error: "the fleet changed", html: String(refusalHtml({ where: "confirm", sentence: "the fleet changed", status: 409 })) });
  slotOf(early).querySelector("[data-reload]").click();
  assert.deepEqual([early.location.reloads, early.location.assigned], [1, ["/login?ended=switched"]]);
  // A refusal with no html (a proxy's page): its status, as text.
  const proxied = await previewed();
  slotOf(proxied).querySelector("[data-confirm]").click();
  await proxied.fetch.open("/api/act/retry-failed/confirm").answer(504, "<html>Gateway Timeout</html>");
  assert.equal(text(slotOf(proxied).querySelector("[data-slot-message]")), "The console refused the request (504).");
});

stateTest(T.done, async () => {
  const change = { summary: "Paused everything", by: "ops", auditSeq: 44, count: 1, undo: "Resume it with the button here.", inverse: { action: "fleet-resume", body: {} }, kind: "fleet", at: NOW };
  const w = boot(fleetPage({ flash: change }));
  const banner = w.document.querySelector("main > .banner");
  assert.equal(text(banner.querySelector(".banner__t")), "Paused everything");
  assert.match(text(banner.querySelector(".banner__s")), /^Changed by ops\. Audit row 44\. Undo: Resume it with the button here\.$/);
  assert.equal(banner.querySelector("a.link").getAttribute("href"), "/settings/audit?seq=44#seq-44");
  const undo = banner.querySelector('form[data-action="fleet-resume"]');
  undo.querySelector("button[type=submit]").click();
  assert.deepEqual(calls(w, "/api/act/fleet-resume/preview").map((c) => c.body), [{}], "Undo previews the inverse, never writes it");
  const slot = slotOf(w);
  assert.ok(banner.nextElementSibling === slot, "the slot opens after the banner that asked");
  assert.equal(text(slot.querySelector("[data-slot-title]")), "Previewing: Undo");
  // The slot is no panel's: a panel update still lands.
  w.streams[0].emit("panel", { id: "p-fleet-state", html: "<h2>Fleet</h2><p>paused</p>" });
  assert.equal(w.document.getElementById("p-fleet-state").innerHTML, "<h2>Fleet</h2><p>paused</p>");
  // An inverse's body comes back exactly as it was given: text, a whole number, an object.
  const typed = boot(fleetPage({ flash: { ...change, inverse: { action: "limit-edit", body: { index: 2, limit: { per: "day", usd: 5 }, note: "x" } } } }));
  typed.document.querySelector('main > .banner form[data-action="limit-edit"] button').click();
  assert.deepEqual(calls(typed, "/api/act/limit-edit/preview")[0].body, { index: 2, limit: { per: "day", usd: 5 }, note: "x" });
});

// ---- held panels (LiveStates "A panel in use is not swapped", "Newer data is waiting") ------------------------------

stateTest(T.held, async () => {
  // The slot open for a panel holds it.
  const w = boot(fleetPage());
  const es = w.streams[0];
  const panel = w.document.getElementById("p-fleet-state");
  w.submit(formOf(w, "fleet-pause"));
  es.emit("panel", { id: "p-fleet-state", html: "<h2>Fleet</h2><p>one</p>" });
  assert.ok(formOf(w, "fleet-pause"), "not swapped while its preview is open");
  assert.equal(panel.firstElementChild.className, "held", "the kept-still note, first in the panel");
  assert.deepEqual([text(panel.querySelector(".held .wf-say b")), text(panel.querySelector(".held .wf-say"))], [`${HELD_NOTE_CHIP}.`, `${HELD_NOTE_CHIP}. ${HELD_NOTE_TEXT}`]);
  es.emit("panel", { id: "p-fleet-state", html: "<h2>Fleet</h2><p>two</p>" });
  assert.equal(panel.querySelectorAll(".held").length, 1, "the note once, however many updates wait");
  es.emit("panel", { id: "p-fleet-failed", html: "<h2>Failed jobs</h2><p>none</p>" });
  assert.equal(w.document.getElementById("p-fleet-failed").innerHTML, "<h2>Failed jobs</h2><p>none</p>", "a panel not in use takes its update");
  slotOf(w).querySelector("[data-cancel]").click();
  assert.equal(panel.innerHTML, "<h2>Fleet</h2><p>two</p>", "Cancel lands the newest update, and the note goes with the old content");
  // A field focused holds its panel; focus leaving it lands the update a tick later.
  const f = boot(fleetPage());
  const repo = f.document.querySelector('input[name="repo"]');
  repo.focus();
  f.streams[0].emit("panel", { id: "p-fleet-failed", html: "<p>fresh</p>" });
  assert.ok(f.document.querySelector('input[name="repo"]'), "held while focused");
  repo.blur();
  assert.ok(f.document.querySelector('input[name="repo"]'), "not during focusout: focus has not landed yet");
  f.tick(0);
  assert.equal(f.document.getElementById("p-fleet-failed").innerHTML, "<p>fresh</p>");
  // A field typed into stays held after focus leaves: the half-made change is the reader's.
  const e = boot(fleetPage());
  const typed = e.document.querySelector('input[name="repo"]');
  e.type(typed, "acme/web");
  e.streams[0].emit("panel", { id: "p-fleet-failed", html: "<p>fresh</p>" });
  typed.blur();
  e.tick(0);
  assert.equal(e.document.querySelector('input[name="repo"]').value, "acme/web");
  // An open editor holds its panel.
  const d = boot(fleetPage());
  d.document.querySelector("details.editor").setAttribute("open", "");
  d.streams[0].emit("panel", { id: "p-fleet-failed", html: "<p>fresh</p>" });
  assert.ok(d.document.querySelector("details.editor"));
  assert.equal(d.document.getElementById("p-fleet-failed").firstElementChild.className, "held");
});

// Issue #1356 (the WorkLive card): the note's Show it now.
stateTest(T.heldShow, async () => {
  // A preview holds the panel: Show it now closes it and shows the newest update.
  const w = boot(fleetPage());
  const panel = w.document.getElementById("p-fleet-state");
  w.submit(formOf(w, "fleet-pause"));
  await w.fetch.open("/api/act/fleet-pause/preview").answer(200, { ok: true, ticket: "tk-1", action: "fleet-pause", html: bar({ title: "Pause everything" }) });
  w.streams[0].emit("panel", { id: "p-fleet-state", html: "<h2>Fleet</h2><p>one</p>" });
  const show = panel.querySelector(".held [data-held-show]");
  assert.ok(show, "the note carries Show it now");
  assert.equal(text(show), HELD_SHOW_NOW);
  show.click();
  assert.equal(slotOf(w).hidden, true, "the preview it held is closed");
  assert.equal(panel.innerHTML, "<h2>Fleet</h2><p>one</p>", "and the waiting update shown");
  // An open editor no one changed, and a field focused and not changed: both closed, the update shown.
  const d = boot(fleetPage());
  d.document.querySelector("details.editor").setAttribute("open", "");
  d.document.querySelector('input[name="repo"]').focus();
  d.streams[0].emit("panel", { id: "p-fleet-failed", html: "<p>fresh</p>" });
  d.document.querySelector("#p-fleet-failed [data-held-show]").click();
  assert.equal(d.document.getElementById("p-fleet-failed").innerHTML, "<p>fresh</p>");
  // A changed field is never dropped: the panel keeps still, its note stays, and the field takes the focus.
  const e = boot(fleetPage());
  const typed = e.document.querySelector('input[name="repo"]');
  e.type(typed, "acme/web");
  e.streams[0].emit("panel", { id: "p-fleet-failed", html: "<p>fresh</p>" });
  typed.blur();
  e.tick(0);
  e.document.querySelector("#p-fleet-failed [data-held-show]").click();
  assert.equal(e.document.querySelector('input[name="repo"]').value, "acme/web", "the change is kept");
  assert.ok(e.document.activeElement === e.document.querySelector('input[name="repo"]'), "the changed field takes the focus");
  assert.equal(e.document.getElementById("p-fleet-failed").firstElementChild.className, "held", "the note stays");
  // Set back as it was drawn, the same button shows the update.
  e.type(e.document.querySelector('input[name="repo"]'), "");
  e.document.querySelector("#p-fleet-failed [data-held-show]").click();
  assert.equal(e.document.getElementById("p-fleet-failed").innerHTML, "<p>fresh</p>");
  // The keyboard stays in the panel: pressed from the keyboard, the button holds the focus, and after the swap the
  // panel does (swapPanel's rule), never the page's body.
  const k = boot(fleetPage());
  k.document.querySelector('input[name="repo"]').focus();
  k.streams[0].emit("panel", { id: "p-fleet-failed", html: "<p>fresh</p>" });
  const keyed = k.document.querySelector("#p-fleet-failed [data-held-show]");
  keyed.focus();
  keyed.click();
  const failed = k.document.getElementById("p-fleet-failed");
  assert.equal(failed.innerHTML, "<p>fresh</p>");
  assert.ok(k.document.activeElement === failed, "the focus is on the panel the update landed in");
  // From the preview: closing it lands the update; the focus is kept in the panel.
  const pv = boot(fleetPage());
  pv.submit(formOf(pv, "fleet-pause"));
  await pv.fetch.open("/api/act/fleet-pause/preview").answer(200, { ok: true, ticket: "tk-1", action: "fleet-pause", html: bar({ title: "Pause everything" }) });
  pv.streams[0].emit("panel", { id: "p-fleet-state", html: "<h2>Fleet</h2><p>one</p>" });
  const fromPreview = pv.document.querySelector("#p-fleet-state [data-held-show]");
  fromPreview.focus();
  fromPreview.click();
  assert.equal(slotOf(pv).hidden, true, "the preview is closed");
  assert.equal(pv.document.getElementById("p-fleet-state").innerHTML, "<h2>Fleet</h2><p>one</p>");
  assert.ok(pv.document.activeElement === pv.document.getElementById("p-fleet-state"), "the focus is on the panel, not the top of the page");
  // A Confirm already sent stays: only its answer can say what happened, so the panel waits for it.
  const c = boot(fleetPage());
  c.submit(formOf(c, "fleet-pause"));
  await c.fetch.open("/api/act/fleet-pause/preview").answer(200, { ok: true, ticket: "tk-1", action: "fleet-pause", html: bar({ title: "Pause everything" }) });
  slotOf(c).querySelector("[data-confirm]").click();
  c.streams[0].emit("panel", { id: "p-fleet-state", html: "<h2>Fleet</h2><p>paused</p>" });
  c.document.querySelector("#p-fleet-state [data-held-show]").click();
  assert.equal(slotOf(c).hidden, false, "the slot waits for the Confirm's answer");
  assert.ok(formOf(c, "fleet-pause"), "and so does the panel");
  // An answer the slot shows is the person's to close (a secret shown once, a refusal, a bar with nothing to confirm).
  const answered = boot(fleetPage());
  answered.submit(formOf(answered, "fleet-pause"));
  await answered.fetch.open("/api/act/fleet-pause/preview").answer(200, { ok: true, unchanged: true, action: "fleet-pause", summary: ["the fleet is already paused"], html: String(unchangedBarHtml({ summary: ["the fleet is already paused"] })) });
  answered.streams[0].emit("panel", { id: "p-fleet-state", html: "<h2>Fleet</h2><p>paused</p>" });
  answered.document.querySelector("#p-fleet-state [data-held-show]").click();
  assert.equal(slotOf(answered).hidden, false, "the slot's answer stays");
  // A choice made is a change: a radio checked and a write's list picked keep the panel still.
  const r = boot(fleetPage());
  const failedPanel = r.document.getElementById("p-fleet-failed");
  failedPanel.querySelector("form[data-action]").insertAdjacentHTML("beforeend", '<input type="radio" name="mode" value="a" checked><input type="radio" name="mode" value="b"><select name="pick"><option value="x" selected>x</option><option value="y">y</option></select>');
  const radios = failedPanel.querySelectorAll('input[name="mode"]');
  radios[0].checked = false;
  radios[1].checked = true;
  r.streams[0].emit("panel", { id: "p-fleet-failed", html: "<p>fresh</p>" });
  r.document.querySelector("#p-fleet-failed [data-held-show]").click();
  assert.ok(r.document.activeElement === radios[1] || r.document.activeElement === radios[0], "the changed radio takes the focus");
  assert.ok(r.document.querySelector('input[name="mode"]'), "the choice is kept");
  radios[0].checked = true;
  radios[1].checked = false;
  const picks = failedPanel.querySelectorAll('select[name="pick"] option');
  picks[0].liveSelected = false;
  picks[1].liveSelected = true;
  r.document.querySelector("#p-fleet-failed [data-held-show]").click();
  assert.ok(r.document.activeElement === failedPanel.querySelector('select[name="pick"]'), "a write's list picked takes the focus");
  // A change made in an editor that was then folded: the fold opens, so the focus lands on something shown.
  const folded = boot(fleetPage());
  const editor = folded.document.querySelector("details.editor");
  const inEditor = editor.querySelector("input:not([type=hidden]), textarea");
  editor.setAttribute("open", "");
  folded.type(inEditor, "changed");
  editor.removeAttribute("open");
  inEditor.blur();
  folded.streams[0].emit("panel", { id: editor.closest("[data-panel]").id, html: "<p>fresh</p>" });
  folded.tick(0);
  folded.document.querySelector(`#${editor.closest("[data-panel]").id} [data-held-show]`).click();
  assert.ok(editor.hasAttribute("open"), "its fold opened");
  assert.ok(folded.document.activeElement === inEditor, "and the changed field has the focus");
});

// Issue #1356 (the WorkLive card's transcript): scrolled up, the bar counts what arrived; quiet, it says so.
const entryOf = (n, kind = "assistant", extra = "") => ({ html: `<article class="tx__entry" data-kind="${kind}" data-tool=""${extra} data-ts="${NOW}"><header></header><div class="tx__body"><pre>entry ${n}</pre></div></article>` });
const runOn = () => {
  const w = boot(runPage(), { url: "/run?id=gh-1" });
  w.streams[0].emit("open");
  const box = w.document.querySelector("[data-transcript]");
  box.scrollHeight = 2000;
  box.clientHeight = 400;
  box.scrollTop = 1600;
  return { w, box, chip: () => text(w.document.querySelector("[data-transcript-following]")), newest: () => w.document.querySelector("[data-transcript-newest]") };
};

stateTest(T.following, async () => {
  const { w, box, chip, newest } = runOn();
  assert.equal(chip(), TRANSCRIPT_WORDS.following);
  assert.equal(text(newest()), "Jump to newest");
  // The reader scrolls up: the transcript stops following, and says so before anything arrives.
  box.scrollTop = 200;
  box.dispatchEvent({ type: "scroll" });
  assert.deepEqual([chip(), newest().hidden], ["Stopped following", false]);
  w.streams[0].emit("entry", entryOf(1));
  assert.equal(chip(), "1 new entry below");
  w.streams[0].emit("entry", entryOf(2));
  w.streams[0].emit("entry", entryOf(3));
  assert.equal(chip(), "3 new entries below");
  assert.equal(box.scrollTop, 200, "the reader's place is kept");
  // Jump to newest: following again, the count gone, and the next entry counts nothing.
  newest().click();
  assert.deepEqual([chip(), newest().hidden], [TRANSCRIPT_WORDS.following, true]);
  w.streams[0].emit("entry", entryOf(4));
  assert.equal(chip(), TRANSCRIPT_WORDS.following);
  // Scrolled up again later, the count starts afresh.
  box.scrollTop = 100;
  box.dispatchEvent({ type: "scroll" });
  w.streams[0].emit("entry", entryOf(5));
  assert.equal(chip(), "1 new entry below");
  // Only what shows below counts: an entry the filter hides adds nothing.
  w.document.querySelector('[data-transcript-filter="messages"]').click();
  w.streams[0].emit("entry", entryOf(6, "tool-call", ' data-call="c9"'));
  assert.equal(chip(), "1 new entry below", "a tool call under Messages is hidden, so not below");
});

stateTest(T.quiet, async () => {
  const quiet = (w) => w.document.querySelector("[data-transcript-quiet]");
  const words = (w) => text(quiet(w).querySelector("[data-quiet-words]"));
  const said = (minutes, host = "its host") => `No update for ${minutes} minutes: the worker may be gone. Fleet shows whether ${host} still beats.`;
  const { w } = runOn();
  // Armed by the run's first entry: before it, however long, a run has nothing to be quiet about.
  w.tick(10 * 60_000);
  assert.equal(quiet(w).hidden, true, "no entry yet: a queued run, an expired transcript or one with none");
  // The entry is the fake clock's start, written 10 minutes ago: its own time counts, not when it reached the page.
  w.streams[0].emit("entry", entryOf(1));
  assert.equal(quiet(w).hidden, false, "a page opened on a run quiet for 10 minutes says so at once");
  assert.equal(words(w), said(10));
  assert.equal(quiet(w).querySelector("a").getAttribute("href"), "/fleet");
  assert.equal(text(quiet(w).querySelector("a")), "Open Fleet");
  assert.equal(text(quiet(w).querySelector("b")), TRANSCRIPT_WORDS.quiet);
  // An entry written now takes it away; 3 minutes later it is back, and the minutes count on.
  const fresh = (n, kind, extra) => ({ html: entryOf(n, kind, extra).html.replace(`data-ts="${NOW}"`, `data-ts="${w.timers.now()}"`) });
  w.streams[0].emit("entry", fresh(2));
  assert.equal(quiet(w).hidden, true);
  w.tick(TRANSCRIPT_QUIET_MS - 15_000);
  assert.equal(quiet(w).hidden, true, "not before 3 minutes");
  w.tick(15_000);
  assert.equal(words(w), said(3));
  w.tick(60_000);
  assert.equal(words(w), said(4), "the minutes count on");
  // A tool call open writes nothing until it ends: no quiet line however long it runs.
  w.streams[0].emit("entry", fresh(3, "tool-call", ' data-call="c1"'));
  w.tick(10 * 60_000);
  assert.equal(quiet(w).hidden, true, "a call open is not quiet");
  // The run's progress, written every 30 s while a model takes minutes over one answer, is a sign of life too.
  const thinking = runOn().w;
  thinking.streams[0].emit("entry", { html: entryOf(1).html });
  const beat = (at) => thinking.streams[0].emit("panel", { id: "p-run", html: `<h2>Run</h2><div class="run-prog" data-progress-at="${at}"></div>` });
  for (let i = 0; i < 12; i++) { beat(thinking.timers.now()); thinking.tick(30_000); }
  assert.equal(quiet(thinking).hidden, true, "progress written 30 s ago: not quiet");
  thinking.tick(TRANSCRIPT_QUIET_MS);
  assert.equal(quiet(thinking).hidden, false, "progress stopped too");
  assert.equal(words(thinking), said(3));
  // A page shown as last seen blames what it could not read, not the worker.
  thinking.document.getElementById("main").classList.add("stale");
  thinking.tick(15_000);
  assert.equal(quiet(thinking).hidden, true, "under the stale note");
  // The run's end takes it away for good; a resumed attempt's entry arms it again.
  const end = runOn().w;
  end.streams[0].emit("entry", entryOf(1));
  end.tick(TRANSCRIPT_QUIET_MS);
  assert.equal(quiet(end).hidden, false);
  end.streams[0].emit("tdone", { outcome: "completed" });
  assert.equal(quiet(end).hidden, true);
  end.tick(10 * 60_000);
  assert.equal(quiet(end).hidden, true);
  end.streams[0].emit("entry", { html: entryOf(2).html.replace(`data-ts="${NOW}"`, `data-ts="${end.timers.now()}"`) });
  end.tick(TRANSCRIPT_QUIET_MS);
  assert.equal(quiet(end).hidden, false, "a resumed attempt that goes quiet says so");
  // The streams closing (a sign-out, the console stopping) take a shown line with them.
  end.streams[0].emit("end", { ended: STREAM_SHUTDOWN });
  assert.equal(quiet(end).hidden, true);
  // A finished run's entries replay before the stream says it ended: its end entry already says so.
  const replayed = runOn().w;
  replayed.streams[0].emit("entry", entryOf(1));
  replayed.streams[0].emit("entry", entryOf(2, "end"));
  replayed.tick(TRANSCRIPT_QUIET_MS);
  assert.equal(quiet(replayed).hidden, true, "the newest entry is the run's end");
  // A screen reader is told once, as the line appears, and not again each minute; told nothing as it goes.
  const told = runOn().w;
  const region = () => text(told.document.querySelector("[data-quiet-said]"));
  told.tick(10 * 60_000);
  told.streams[0].emit("entry", entryOf(1));
  assert.equal(region(), said(10));
  told.tick(60_000);
  assert.equal(words(told), said(11), "the tile counts on");
  assert.equal(region(), said(10), "the live region is not told again");
  told.streams[0].emit("entry", { html: entryOf(2).html.replace(`data-ts="${NOW}"`, `data-ts="${told.timers.now()}"`) });
  assert.equal(region(), "");
  // A run known to be over draws no tile: one with a record, and a job the queue holds as failed (a worker that crashed
  // writes no end entry).
  for (const data of [{ run: { record: { jobId: "gh-1", outcome: "completed" } } }, { chat: { jobState: "failed" } }]) {
    const over = String(runTranscriptSection({ role: "operator", query: { id: "gh-1" }, data: { transcript: { exists: true, ended: false }, ...data } }));
    assert.ok(!over.includes("data-transcript-quiet") && !over.includes("data-quiet-said"), JSON.stringify(data));
  }
  // The host the run's live jobs name, as the progress panel's Stale line says it.
  const view = { role: "operator", query: { id: "gh-1" }, data: { transcript: { exists: true, ended: false }, activeRun: { host: "mini1" } } };
  const named = boot(String(page({ title: "x", name: "run", body: shellHtml("run", { session: OPERATOR, readOnly: false, data: { parkedCount: 0, now: NOW }, query: { id: "gh-1" }, theme: null, maxStreams: 4 }, html`<section id="p-transcript" data-panel><p data-transcript-status>waiting</p></section><section id="transcript">${runTranscriptSection(view)}</section>`), live: "run", query: "id=gh-1" })), { url: "/run?id=gh-1" });
  named.streams[0].emit("open");
  named.streams[0].emit("entry", entryOf(1));
  named.tick(TRANSCRIPT_QUIET_MS + 60_000);
  assert.equal(words(named), said(4, "mini1"));
  // A stream not open says so on its own line, not as a quiet run.
  const lost = runOn().w;
  lost.streams[0].emit("entry", entryOf(1));
  lost.streams[0].readyState = 0;
  lost.streams[0].emit("error");
  lost.tick(TRANSCRIPT_QUIET_MS);
  assert.equal(quiet(lost).hidden, true);
});

// ---- the live stream (LiveStates) ---------------------------------------------------------------------------------

stateTest(T.pill, async () => {
  const w = boot(fleetPage());
  const es = w.streams[0];
  assert.equal(es.url, `/api/events?page=fleet&${PERSON_PARAM}=ops.operator`, "the page's stream, saying the page's person");
  assert.deepEqual(pill(w), { cls: LIVE_STATES.start.cls, word: LIVE_STATES.start.word }, "as the server drew it");
  assert.deepEqual(notes(w), [], "every note drawn hidden");
  assert.deepEqual(w.document.querySelectorAll("#live-note [data-live-note]").map((n) => n.getAttribute("data-live-note")), Object.keys(LIVE_NOTES));
  es.emit("open");
  assert.deepEqual(pill(w), { cls: LIVE_STATES.on.cls, word: "Live" });
  es.readyState = 0;
  es.emit("error");
  assert.deepEqual(pill(w), { cls: LIVE_STATES.retry.cls, word: "Reconnecting" }, "a dropped stream the browser reopens");
  assert.deepEqual(notes(w), [], "the pill alone: the browser is already retrying");
  es.emit("open");
  // Refused with the session holding (a 200 from whoami): the stream limit.
  es.readyState = 2;
  es.emit("error");
  assert.equal(pill(w).word, "Reconnecting", "not Live while the console is asked");
  await w.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator", readOnly: false });
  assert.deepEqual(pill(w), { cls: LIVE_STATES.off.cls, word: "Not live" });
  assert.deepEqual(notes(w), ["limit"]);
  const limit = w.document.querySelector('[data-live-note="limit"]');
  assert.match(text(limit), /One token may hold 4 live tabs/);
  assert.equal(limit.querySelector("a.btn").getAttribute("href"), "/fleet", "Reload is the page's own address");
  // Signed out.
  const out = boot(fleetPage());
  out.streams[0].emit("open");
  out.streams[0].emit("end", { ended: "idle" });
  assert.deepEqual(pill(out), { cls: LIVE_STATES.out.cls, word: "Signed out" });
  assert.deepEqual(notes(out), ["out"]);
  // The transcript's line the same way: a stream the browser reconnects by itself (CONNECTING, 0) is "reconnecting",
  // never "live", and nothing is asked; it is live again when it opens.
  const run = boot(runPage(), { url: "/run?id=gh-1" });
  const transcript = run.streams[0];
  transcript.emit("entry", { html: "<article data-kind=\"assistant\"><pre>hello</pre></article>" });
  assert.equal(tstatus(run), "live");
  transcript.readyState = 0;
  transcript.emit("error");
  assert.deepEqual([tstatus(run), calls(run, "/api/whoami").length], ["reconnecting", 0], "the browser is already retrying");
  transcript.emit("open");
  assert.equal(tstatus(run), "live");
});

stateTest(T.unreachable, async () => {
  const w = boot(fleetPage());
  const es = w.streams[0];
  es.emit("open");
  const before = w.document.getElementById("p-fleet-state").innerHTML;
  es.readyState = 2;
  es.emit("error");
  await w.fetch.open("/api/whoami").fail();
  assert.deepEqual([pill(w).word, notes(w)], ["Reconnecting", ["retry"]], "Console not reachable, retrying");
  assert.equal(text(w.document.querySelector('[data-live-note="retry"] .banner__t')), LIVE_NOTES.retry.title);
  assert.equal(w.document.getElementById("p-fleet-state").innerHTML, before, "the page stays as it was");
  w.tick(RETRY_MS - 1);
  assert.equal(calls(w, "/api/whoami").length, 1);
  w.tick(1);
  assert.equal(calls(w, "/api/whoami").length, 2, "asked again 2 s later");
  await w.fetch.open("/api/whoami").answer(503, { error: "the console's tokens file cannot be used right now" });
  assert.deepEqual(notes(w), ["retry"], "a 503 is the console unable to say: the same");
  w.tick(RETRY_MS);
  await w.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator" });
  assert.equal(w.location.reloads, 1, "the console is back: the page reloads to reopen its stream");
  assert.deepEqual(w.location.assigned, []);
  // A browser with no fetch at all: it cannot ask, so it says what it knows and stops. A stream it closed is
  // Not live (no note: the stream limit is a guess it cannot check); a session's end it cannot confirm keeps the page
  // under the retry note. Either way nothing loops.
  const mute = boot(fleetPage(), { fetch: null });
  mute.streams[0].emit("open");
  mute.streams[0].readyState = 2;
  mute.streams[0].emit("error");
  assert.deepEqual([pill(mute).word, notes(mute)], ["Not live", []]);
  // Nothing waits or queues where nothing can be asked: a stream's end, which waits before it asks where fetch exists,
  // says what is known as it comes, with no timer left behind it.
  const muteEnd = boot(fleetPage(), { fetch: null });
  muteEnd.streams[0].emit("end", { ended: "elsewhere" });
  assert.deepEqual([pill(muteEnd).word, notes(muteEnd), muteEnd.location.reloads, muteEnd.location.assigned, waiting(muteEnd)], ["Reconnecting", ["retry"], 0, [], 0]);
  muteEnd.tick(10 * RETRY_MS);
  assert.deepEqual([pill(muteEnd).word, notes(muteEnd), muteEnd.location.reloads, muteEnd.location.assigned, waiting(muteEnd)], ["Reconnecting", ["retry"], 0, [], 0], "and nothing later");
  // The console stopping, on a run page: the page under the retry note and the transcript's line reconnecting, at once.
  const muteStop = boot(runPage(), { url: "/run?id=gh-1", fetch: null });
  muteStop.streams[0].emit("open");
  muteStop.streams[0].emit("open");
  muteStop.streams[0].emit("end", { ended: STREAM_SHUTDOWN });
  assert.ok(muteStop.streams[0].closed && muteStop.streams[0].closed, "both streams closed by the script");
  assert.deepEqual([pill(muteStop).word, notes(muteStop), tstatus(muteStop), waiting(muteStop)], ["Reconnecting", ["retry"], "reconnecting", 0]);
  // On a run page with no fetch, a transcript the browser closed says so on its own line and leaves the page's pill as
  // it was: what it knows is said by the stream that asked. The page's stream closed after it says its own, not dropped.
  const muteRun = boot(runPage(), { url: "/run?id=gh-1", fetch: null });
  muteRun.streams[0].emit("open");
  muteRun.streams[0].emit("open");
  muteRun.streams[0].readyState = 2;
  muteRun.streams[0].emit("error");
  assert.deepEqual([pill(muteRun).word, notes(muteRun), tstatus(muteRun)], ["Not live", [], "reconnecting"]);
  muteRun.streams[0].readyState = 2;
  muteRun.streams[0].emit("error");
  assert.deepEqual([pill(muteRun).word, notes(muteRun), tstatus(muteRun), waiting(muteRun)], ["Not live", [], "reconnecting", 0]);
});

stateTest(T.shutdown, async () => {
  const w = boot(fleetPage());
  const es = w.streams[0];
  es.emit("open");
  es.emit("end", { ended: STREAM_SHUTDOWN });
  assert.equal(es.closed, true);
  assert.deepEqual([pill(w).word, notes(w)], ["Reconnecting", ["retry"]]);
  assert.equal(calls(w, "/api/whoami").length, 0, "nothing asked while the console is going");
  w.tick(RETRY_MS);
  await w.fetch.open("/api/whoami").fail();
  w.tick(RETRY_MS);
  await w.fetch.open("/api/whoami").answer(401, { error: "sign in first" });
  assert.deepEqual(w.location.assigned, ["/login?ended=restart"], "a sign-in it no longer knows: it may have restarted");
  assert.deepEqual([pill(w).word, notes(w)], ["Signed out", ["out"]]);
  // The new process's own reason wins; a 200 is a console that never went.
  const told = boot(fleetPage());
  told.streams[0].emit("end", { ended: STREAM_SHUTDOWN });
  told.tick(RETRY_MS);
  await told.fetch.open("/api/whoami").answer(401, { error: "sign in first", ended: "revoked" });
  assert.deepEqual(told.location.assigned, ["/login?ended=revoked"]);
  const stayed = boot(fleetPage());
  stayed.streams[0].emit("end", { ended: STREAM_SHUTDOWN });
  stayed.tick(RETRY_MS);
  await stayed.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator" });
  assert.equal(stayed.location.reloads, 1);
  // A 200 naming someone else (this browser signed in as another meanwhile) is never reloaded into (issue #737): sign-in,
  // saying the browser is someone else's now.
  const swapped = boot(fleetPage());
  swapped.streams[0].emit("end", { ended: STREAM_SHUTDOWN });
  swapped.tick(RETRY_MS);
  await swapped.fetch.open("/api/whoami").answer(200, { name: "mallory", role: "operator" });
  assert.deepEqual([swapped.location.reloads, swapped.location.assigned, pill(swapped).word], [0, ["/login?ended=switched"], "Signed out"]);
});

stateTest(T.ended, async () => {
  for (const r of STREAM_ENDS.filter((x) => x !== STREAM_SHUTDOWN && x !== "elsewhere")) {
    const w = boot(fleetPage());
    w.streams[0].emit("end", { ended: r });
    assert.deepEqual([w.location.assigned, pill(w).word, notes(w), w.streams[0].closed], [[`/login?ended=${r}`], "Signed out", ["out"], true], r);
    assert.equal(w.fetch.calls.length, 0, `${r}: nothing to ask`);
  }
  // No reason, or one a stream never sends: plain sign-in, never the bytes it was given.
  for (const data of ["", "{}", "not json", JSON.stringify({ ended: "restart" }), JSON.stringify({ ended: "IDLE" }), JSON.stringify({ ended: "idle&x=1" })]) {
    const w = boot(fleetPage());
    w.streams[0].emit("end", data);
    assert.deepEqual(w.location.assigned, ["/login"], data);
  }
  // Elsewhere: this browser may already hold a newer sign-in, so it asks first, after a wait (issue #737): the sign-in
  // in another tab ends this stream as its answer goes out, and the browser may still be storing its cookie.
  const again = boot(fleetPage());
  again.streams[0].emit("end", { ended: "elsewhere" });
  assert.equal(pill(again).word, "Reconnecting");
  again.tick(RETRY_MS - 1);
  assert.equal(calls(again, "/api/whoami").length, 0, "not at once");
  again.tick(1);
  await again.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator" });
  assert.deepEqual([again.location.reloads, again.location.assigned], [1, []], "the same person: reloaded");
  // Anyone else, or an answer that does not say who: sign-in with "switched", never a reload into another person's
  // console, and never the "signed out in another tab" the browser was not (it is signed in, as someone else).
  for (const body of [{ name: "mallory", role: "operator" }, { name: "ops", role: "viewer" }, { name: "ops" }, {}, "not json"]) {
    const w = boot(fleetPage());
    w.streams[0].emit("end", { ended: "elsewhere" });
    w.tick(RETRY_MS);
    await w.fetch.open("/api/whoami").answer(200, body);
    assert.deepEqual([w.location.reloads, w.location.assigned, pill(w).word, notes(w)], [0, ["/login?ended=switched"], "Signed out", ["out"]], JSON.stringify(body));
  }
  // A page whose bar does not say who it is never reloads either, and says no person on its requests.
  const anonymous = boot(fleetPage().replace(/ data-name="ops" data-role="operator"/, ""));
  assert.equal(anonymous.streams[0].url, "/api/events?page=fleet", "no person to say");
  anonymous.submit(formOf(anonymous, "fleet-pause"));
  assert.equal(Object.hasOwn(calls(anonymous, "/api/act/fleet-pause/preview")[0].init.headers, PERSON_HEADER), false);
  anonymous.streams[0].emit("end", { ended: "elsewhere" });
  anonymous.tick(RETRY_MS);
  await anonymous.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator" });
  assert.deepEqual([anonymous.location.reloads, anonymous.location.assigned], [0, ["/login?ended=switched"]]);
  for (const [body, to] of [[{ error: "sign in first", ended: "elsewhere" }, "/login?ended=elsewhere"], [{ error: "sign in first" }, "/login?ended=elsewhere"], [{ error: "sign in first", ended: "all" }, "/login?ended=all"], [{ ended: "<b>" }, "/login?ended=elsewhere"]]) {
    const w = boot(fleetPage());
    w.streams[0].emit("end", { ended: "elsewhere" });
    w.tick(RETRY_MS);
    await w.fetch.open("/api/whoami").answer(401, body);
    assert.deepEqual(w.location.assigned, [to], JSON.stringify(body));
  }
  // The tab signing out ignores the end its own sign-out sends, and goes to sign-in on the console's 200 alone.
  const leaving = boot(fleetPage());
  leaving.document.getElementById("logout").click();
  assert.deepEqual(calls(leaving, "/logout").map((c) => c.method), ["POST"]);
  assert.equal(Object.hasOwn(calls(leaving, "/logout")[0].init.headers, PERSON_HEADER), false, "a sign-out acts for the browser, not a person: it says none");
  leaving.streams[0].emit("end", { ended: "elsewhere" });
  leaving.tick(RETRY_MS * 3);
  assert.equal(calls(leaving, "/api/whoami").length, 0);
  assert.notEqual(pill(leaving).word, "Signed out");
  await leaving.fetch.open("/logout").answer(200, { ok: true });
  assert.deepEqual(leaving.location.assigned, ["/login"]);
  // A sign-out the console did not confirm (any other answer, or none) keeps the page, and says so once, as an alert
  // after the title bar (issue #737): going to sign-in would show a browser signed out that may not be.
  for (const answer of [(c) => c.answer(500, { error: "the console failed on this request; see its log" }), (c) => c.answer(403, { error: "cross-site" }), (c) => c.answer(503, "<html>proxy</html>"), (c) => c.fail()]) {
    const w = boot(fleetPage());
    const logout = w.document.getElementById("logout");
    logout.click();
    await answer(w.fetch.open("/logout"));
    assert.deepEqual(w.location.assigned, [], "the page stays");
    const said = w.document.querySelectorAll('[data-signout="unconfirmed"]');
    assert.equal(said.length, 1);
    assert.deepEqual([said[0].getAttribute("role"), text(said[0].querySelector(".banner__t")), text(said[0].querySelector(".banner__s"))], ["alert", SIGN_OUT_UNCONFIRMED.title, SIGN_OUT_UNCONFIRMED.body]);
    assert.ok(said[0].previousElementSibling.classList.contains("wf-head") && said[0].parentElement.id === "main", "right after the head");
    // The tile every server banner has, first, holding the sign-out button's own icon.
    const tile = said[0].firstElementChild;
    assert.deepEqual([tile.tagName.toLowerCase(), tile.className], ["span", "tile"]);
    assert.equal(tile.querySelector("svg use").getAttribute("href"), logout.querySelector("svg use").getAttribute("href"));
    // It is no longer signing out: a real end from now on is read as one.
    w.streams[0].emit("end", { ended: "revoked" });
    assert.deepEqual(w.location.assigned, ["/login?ended=revoked"]);
    // Pressed again and refused again: one note still, never a second.
    logout.click();
    await answer(w.fetch.open("/logout"));
    w.tick(SIGN_OUT_TIMEOUT_MS);
    assert.equal(w.document.querySelectorAll('[data-signout="unconfirmed"]').length, 1, "pressed twice, refused twice: one note");
    // Pressed again: one note still, and a 200 goes to sign-in.
    logout.click();
    await w.fetch.open("/logout").answer(200, { ok: true });
    assert.equal(w.document.querySelectorAll('[data-signout="unconfirmed"]').length, 1);
    assert.deepEqual(w.location.assigned, ["/login?ended=revoked", "/login"]);
  }
  // A console that takes the sign-out and never answers: after SIGN_OUT_TIMEOUT_MS the page says it was not
  // confirmed, once, however often Sign out is pressed; an answer that comes later still counts.
  assert.equal(SIGN_OUT_TIMEOUT_MS, 10_000);
  const wedged = boot(fleetPage());
  const button = wedged.document.getElementById("logout");
  button.click();
  wedged.tick(SIGN_OUT_TIMEOUT_MS - 1);
  assert.equal(wedged.document.querySelectorAll('[data-signout="unconfirmed"]').length, 0, "not before the timeout");
  wedged.tick(1);
  assert.equal(wedged.document.querySelectorAll('[data-signout="unconfirmed"]').length, 1, "said at the timeout");
  wedged.streams[0].emit("end", { ended: "elsewhere" });
  wedged.tick(RETRY_MS);
  assert.equal(calls(wedged, "/api/whoami").length, 1, "no longer signing out: another tab's end is asked about");
  button.click();
  wedged.tick(SIGN_OUT_TIMEOUT_MS);
  await calls(wedged, "/logout")[0].answer(500, { error: "late" });
  assert.equal(wedged.document.querySelectorAll('[data-signout="unconfirmed"]').length, 1, "a second timeout and a late refusal draw no second note");
  await calls(wedged, "/logout")[1].answer(200, { ok: true });
  assert.deepEqual(wedged.location.assigned, ["/login"], "a 200 after the timeout is the sign-out, and goes to sign-in");
  // One handler for the page's stream and the transcript's: either end closes both, once.
  const run = boot(runPage(), { url: "/run?id=gh-1" });
  const [page] = run.streams;
  const transcript = page;
  assert.equal(run.streams.length, 1, "one page stream carries the transcript");
  assert.equal(page.url, "/api/events?page=run&id=gh-1&as=ops.operator", "the stream says the page's person");
  transcript.emit("end", { ended: "max" });
  page.emit("end", { ended: "max" });
  assert.deepEqual([page.closed, transcript.closed, run.location.assigned], [true, true, ["/login?ended=max&next=%2Frun%3Fid%3Dgh-1"]]);
  assert.equal(text(run.document.querySelector("[data-transcript-status]")), "signed out");
  assert.ok(ENDED_REASONS.includes("max"));
  // The end on the transcript stream alone: it is the page's end too, closing both.
  const alone = boot(runPage(), { url: "/run?id=gh-1" });
  alone.streams[0].emit("end", { ended: "revoked" });
  assert.deepEqual([alone.streams[0].closed, alone.streams[0].closed, alone.location.assigned, pill(alone).word], [true, true, ["/login?ended=revoked&next=%2Frun%3Fid%3Dgh-1"], "Signed out"]);
  // A transcript stream the browser closed (a 401, a 429 or a 503: it cannot tell) is asked about as the page's own is,
  // saying "reconnecting" on its line meanwhile and leaving the page's pill alone: a session that ended goes to sign-in
  // with its reason, another person to sign-in as switched, and only a 200 for the page's person is the stream limit.
  for (const [answer, to] of [[[401, { error: "sign in first", ended: "idle" }], "/login?ended=idle&next=%2Frun%3Fid%3Dgh-1"], [[200, { name: "mallory", role: "operator" }], "/login?ended=switched"]]) {
    const w = boot(runPage(), { url: "/run?id=gh-1" });
    w.streams[0].emit("open");
    w.streams[0].emit("open");
    w.streams[0].readyState = 2;
    w.streams[0].emit("error");
    assert.deepEqual([tstatus(w), pill(w).word], ["reconnecting", "Reconnecting"], "the shared stream updates both statuses");
    await w.fetch.open("/api/whoami").answer(...answer);
    assert.deepEqual(w.location.assigned, [to], JSON.stringify(answer));
  }
  const limited = boot(runPage(), { url: "/run?id=gh-1" });
  limited.streams[0].emit("open");
  limited.streams[0].readyState = 2;
  limited.streams[0].emit("error");
  await limited.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator" });
  assert.deepEqual([tstatus(limited), pill(limited).word, notes(limited), limited.location.assigned], ["not live: reload after closing another console tab", "Not live", ["limit"], []], "the shared stream limit");
  // A preview or a confirm answered 401 is the session behind the page ending, not the write's refusal: the slot says
  // nothing was changed and the console is being asked (never the 401's own text), then sign-in with the reason (the
  // console's answer's, else the write's).
  for (const [where, answer, to] of [["preview", { error: "sign in first", ended: "idle" }, "/login?ended=idle"], ["confirm", { error: "sign in first", ended: "max" }, "/login?ended=max"], ["preview", { error: "sign in first", ended: null }, "/login"]]) {
    const w = where === "preview" ? boot(fleetPage()) : await previewed();
    const slot = slotOf(w);
    if (where === "preview") w.submit(formOf(w, "fleet-pause"));
    else slot.querySelector("[data-confirm]").click();
    await w.fetch.open(where === "preview" ? "/api/act/fleet-pause/preview" : "/api/act/retry-failed/confirm").answer(401, answer);
    const line = slot.querySelector("[data-slot-message]");
    assert.deepEqual([shown(line), text(line), slot.querySelector("[data-confirm]").disabled], [true, CONFIRM_SIGNED_OUT, true], `${where}: the slot says so, and nothing can be confirmed`);
    assert.ok(!text(slot).includes("sign in first"), where);
    await w.fetch.open("/api/whoami").answer(401, { error: "sign in first" });
    assert.deepEqual([w.location.assigned, pill(w).word, notes(w)], [[to], "Signed out", ["out"]], `${where} ${JSON.stringify(answer)}`);
  }
  const back = boot(fleetPage());
  back.submit(formOf(back, "fleet-pause"));
  await back.fetch.open("/api/act/fleet-pause/preview").answer(401, { error: "sign in first", ended: "elsewhere" });
  await back.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator" });
  assert.deepEqual([back.location.reloads, back.location.assigned], [1, []], "signed in again as the page's person meanwhile: reloaded");
  const other = boot(fleetPage());
  other.submit(formOf(other, "fleet-pause"));
  await other.fetch.open("/api/act/fleet-pause/preview").answer(401, { error: "sign in first", ended: "elsewhere" });
  await other.fetch.open("/api/whoami").answer(200, { name: "mallory", role: "operator" });
  assert.deepEqual([other.location.reloads, other.location.assigned], [0, ["/login?ended=switched"]], "someone else: switched");
  // Two sign-out presses: the first press's timer and late answer belong to it, and never end the second's signing out.
  const twice = boot(fleetPage());
  const signOut = twice.document.getElementById("logout");
  signOut.click();
  twice.tick(SIGN_OUT_TIMEOUT_MS / 2);
  signOut.click();
  twice.tick(SIGN_OUT_TIMEOUT_MS / 2);
  assert.equal(twice.document.querySelectorAll('[data-signout="unconfirmed"]').length, 0, "the first press's timer was cleared by the second");
  await calls(twice, "/logout")[0].answer(500, { error: "late" });
  assert.equal(twice.document.querySelectorAll('[data-signout="unconfirmed"]').length, 0, "and its late refusal says nothing for the second");
  twice.streams[0].emit("end", { ended: "elsewhere" });
  twice.tick(RETRY_MS);
  assert.equal(calls(twice, "/api/whoami").length, 0, "still signing out: its own sign-out's end is ignored");
  twice.tick(SIGN_OUT_TIMEOUT_MS / 2);
  assert.equal(twice.document.querySelectorAll('[data-signout="unconfirmed"]').length, 1, "the second press's own timeout says it");
  await calls(twice, "/logout")[1].answer(200, { ok: true });
  assert.deepEqual(twice.location.assigned, ["/login"]);
});

test("a console back from a restart that cannot read this browser's remembered sign-in holds the page under the device note, never 'not reachable', and reloads once it reads (#849)", async () => {
  const w = boot(fleetPage());
  w.streams[0].emit("open");
  w.streams[0].emit("end", { ended: STREAM_SHUTDOWN });
  w.tick(RETRY_MS);
  await w.fetch.open("/api/whoami").answer(503, { error: "this browser's remembered sign-in could not be checked; sign in with a link or a token", ended: "device-store" });
  assert.deepEqual([notes(w), w.location.assigned], [["stale"], []]);
  assert.equal(w.document.getElementById("main").classList.contains("stale"), true);
  assert.equal(text(w.document.querySelector('[data-live-note="stale"] .banner__s')), STALE_DEVICE_BODY.replaceAll("`", ""));
  w.tick(RETRY_MS);
  await w.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator" });
  assert.equal(w.location.reloads, 1, "back once the record reads");
  // Any other 503 is still a console that cannot answer this, as before.
  const other = boot(fleetPage());
  other.streams[0].emit("end", { ended: STREAM_SHUTDOWN });
  other.tick(RETRY_MS);
  await other.fetch.open("/api/whoami").answer(503, { error: "the console's tokens file cannot be used right now" });
  assert.deepEqual(notes(other), ["retry"]);
});

stateTest(T.unread, async () => {
  const held = { cls: LIVE_STATES.held.cls, word: "Not live", title: LIVE_STATES.held.title };
  const live = { cls: LIVE_STATES.on.cls, word: "Live", title: null };
  const pillOf = (w) => ({ ...pill(w), title: w.document.getElementById("live-status").getAttribute("title") });
  const count = (w) => w.document.getElementById("p-nav-parked");
  // Issue #1449: the health dot goes with it, and the projects stay without their numbers (`[data-stale]`, the shell's stylesheet).
  const side = (w) => [w.document.getElementById("p-nav-health").hidden, w.document.getElementById("p-nav-projects").getAttribute("data-stale"), w.document.getElementById("p-nav-projects").hidden];
  // Stale: the hub could not read the page's data and the browser keeps its panels.
  const w = boot(fleetPage());
  const es = w.streams[0];
  es.emit("open");
  assert.deepEqual([pillOf(w), count(w).hidden, text(count(w))], [live, false, "33 need you"], "a page read whole: Live, Tasks' badge shown");
  es.emit("stale", { since: NOW - 90_000, what: "data" });
  assert.deepEqual(pillOf(w), held, "stale gives Not live, with the sentence that says why");
  assert.equal(count(w).hidden, true, "the Parked count last seen is not shown as the count now");
  assert.deepEqual(side(w), [true, "", false], "nor the problems, nor a project's number, while the projects stay");
  // A panel that arrives meanwhile, and a stream that drops and opens again, say nothing about the data.
  es.emit("panel", { id: "p-fleet-state", html: "<p>as last seen</p>" });
  assert.deepEqual(pillOf(w), held, "a panel while stale stays Not live");
  es.readyState = 0;
  es.emit("error");
  assert.equal(pill(w).word, "Reconnecting");
  es.emit("open");
  assert.deepEqual([pillOf(w), count(w).hidden], [held, true], "a reconnect while stale stays Not live");
  // Fresh, and nothing else, gives Live; the count the page holds is shown again, as the hub last drew it.
  es.emit("panel", { id: "p-nav-parked", html: '<b class="count">5</b>' });
  assert.equal(count(w).hidden, true, "its panel is swapped, still hidden");
  es.emit("fresh", {});
  assert.deepEqual([pillOf(w), count(w).hidden, text(count(w))], [live, false, "5"], "fresh gives Live");
  assert.deepEqual(side(w), [false, null, false], "and they are shown again");
  es.emit("panel", { id: "p-fleet-state", html: "<p>now</p>" });
  assert.deepEqual(pillOf(w), live);
  // The tokens file and a held device are a page that is not being read either.
  es.emit("stale", { since: null, what: "tokens" });
  assert.deepEqual(pillOf(w), held);
  es.emit("fresh", {});
  // Unread: the hub drew this stream the panels of a failed read. No dimming, no note, the pill alone.
  const u = boot(fleetPage());
  u.streams[0].emit("open");
  u.streams[0].emit("unread", {});
  assert.deepEqual([pillOf(u), u.document.getElementById("main").classList.contains("stale"), notes(u), count(u).hidden], [held, false, [], false], "no dimming, no note, and the count is this read's own");
  // Unread after a stale (the read came back with a part missing): the panels are drawn now, so the dimming and its
  // note go and the count shows again, while the pill stays Not live.
  u.streams[0].emit("stale", { since: NOW - 1000, what: "data" });
  assert.deepEqual([u.document.getElementById("main").classList.contains("stale"), notes(u), count(u).hidden], [true, ["stale"], true]);
  u.streams[0].emit("unread", {});
  assert.deepEqual([pillOf(u), u.document.getElementById("main").classList.contains("stale"), notes(u), count(u).hidden], [held, false, [], false]);
  u.streams[0].emit("panel", { id: "p-fleet-state", html: "<p>could not be read</p>" });
  assert.deepEqual(pillOf(u), held, "its degraded panels arrive under Not live");
  u.streams[0].emit("fresh", {});
  assert.deepEqual([pillOf(u), count(u).hidden], [live, false]);
  // A page the server drew over a failed read says so on its pill, so the stream opening is never Live for the seconds
  // the hub's first load takes on a Valkey that does not answer.
  const ctx = { session: OPERATOR, readOnly: false, data: { snapshot: null, readFailed: true, now: NOW }, query: {}, theme: null, maxStreams: 4 };
  const drawn = String(page({ title: "pi-dispatch console: Fleet", name: "fleet", body: shellHtml("fleet", ctx, html`<section id="p-fleet-state" data-panel><p>could not be read</p></section>`), live: "fleet", query: "" }));
  assert.match(drawn, /<span id="live-status" [^>]* data-unread>/);
  assert.doesNotMatch(fleetPage(), /data-unread/, "only on a failed read");
  // A snapshot that was read with a part missing is drawn so too, each part alone; a snapshot read whole is not.
  const pillAttr = (snapshot) => / data-unread>/.test(String(shellHtml("fleet", { ...ctx, data: { snapshot, now: NOW } }, html``)));
  // Each part A PAGE DRAWS (issue #988: the three parts are held page by page). Fleet's Machines draws the registry, and
  // since issue #1361 its running jobs are on Jobs, which holds both. The
  // parked runs are none of its cards', so they do not mark it; the overview draws them, and they mark it.
  assert.deepEqual([{ activeUnreachable: true }, { parkedUnreachable: "timeout" }, { queue: { fleetDegraded: "registry" }, hostsReadAt: NOW - 1000 }, { queue: { fleetDegraded: "registry" }, hostsReadAt: null }].map(pillAttr), [false, false, true, true]);
  assert.match(String(shellHtml("jobs", { ...ctx, data: { snapshot: { activeUnreachable: true }, now: NOW } }, html``)), / data-unread>/);
  assert.match(String(shellHtml("overview", { ...ctx, data: { snapshot: { parkedUnreachable: "timeout" }, now: NOW } }, html``)), / data-unread>/);
  assert.deepEqual([{}, { activeUnreachable: false, parkedUnreachable: null, parked: [], active: [], queue: { fleetDegraded: null } }].map(pillAttr), [false, false]);
  const d = boot(drawn);
  assert.equal(pill(d).word, "Not live", "as the server drew it");
  d.streams[0].emit("open");
  assert.deepEqual(pillOf(d), held, "open is not Live on a page drawn unread");
  d.streams[0].emit("fresh", {});
  assert.deepEqual(pillOf(d), live);
  // A closed stream's own states still win: the limit's Not live keeps its own sentence.
  const lim = boot(fleetPage());
  lim.streams[0].emit("open");
  lim.streams[0].emit("stale", { since: null });
  lim.streams[0].readyState = 2;
  lim.streams[0].emit("error");
  await lim.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator", readOnly: false });
  assert.equal(lim.document.getElementById("live-status").getAttribute("title"), LIVE_STATES.off.title);
});

stateTest(T.stale, async () => {
  const w = boot(fleetPage());
  const es = w.streams[0];
  const main = w.document.getElementById("main");
  es.emit("open");
  es.emit("stale", { since: NOW - 90_000 });
  assert.equal(main.classList.contains("stale"), true, "the panels dimmed (main.stale)");
  assert.deepEqual(notes(w), ["stale"]);
  const at = w.document.querySelector("#live-note time[data-since]");
  assert.deepEqual([at.getAttribute("datetime"), at.getAttribute("title"), text(at)], ["2026-10-24T11:58:30.000Z", "2026-10-24 11:58 UTC", "2026-10-24 11:58 UTC"], "the time last seen, its day named, in the reader's zone (UTC here) with UTC in its title");
  const body = w.document.querySelector('[data-live-note="stale"] .banner__s');
  assert.equal(text(body), LIVE_NOTES.stale.body, "the deployment's data, in the server's words");
  es.emit("fresh", {});
  assert.deepEqual([main.classList.contains("stale"), notes(w)], [false, []]);
  // No good render to keep: no time.
  es.emit("stale", { since: null });
  assert.deepEqual([at.hasAttribute("datetime"), text(at)], [false, ""]);
  es.emit("stale", "not json");
  assert.deepEqual([main.classList.contains("stale"), notes(w)], [true, ["stale"]]);
  es.emit("fresh", {});
  // A reconnect is a new stream (issue #737): its OPENING says nothing about the page's data, so
  // it takes nothing back; the hub's first message on it is its state, and only fresh undims.
  es.emit("stale", { since: NOW - 60_000, what: "data" });
  es.readyState = 0;
  es.emit("error");
  es.emit("open");
  assert.deepEqual([main.classList.contains("stale"), notes(w), pill(w).word], [true, ["stale"], "Not live"], "open again, still dimmed under its note, and not Live over it (issue #962)");
  // The lone tab's reconnect: the hub let the view go, so its stale has no time; the page keeps the one it was told.
  es.emit("stale", { since: null, what: "data" });
  assert.deepEqual([at.getAttribute("datetime"), main.classList.contains("stale")], ["2026-10-24T11:59:00.000Z", true], "the time the panels it holds were last seen");
  es.emit("fresh", {});
  assert.deepEqual([main.classList.contains("stale"), notes(w)], [false, []], "fresh, and nothing else, takes it back");
  es.emit("stale", { since: NOW - 1000, what: "data" });
  assert.deepEqual([main.classList.contains("stale"), notes(w)], [true, ["stale"]], "still failing: dimmed again");
  // The tokens file (what: tokens) is not the deployment's data: the note says which, its command in the code face (a
  // plain one broke as "pi-/dispatch" at 375 px), and the data's words come back.
  es.emit("stale", { since: NOW - 1000, what: "tokens" });
  assert.equal(text(body), STALE_TOKENS_BODY.replaceAll("`", ""));
  assert.deepEqual(body.querySelectorAll("span.code").map(text), ["pi-dispatch doctor"]);
  assert.equal(STALE_TOKENS_BODY, "The console could not read its tokens file, so it shows nothing newer; this is the page as it was last seen. An operator should run `pi-dispatch doctor`.");
  // A stream held because its remembered device's record cannot be read (issue #849) names that store, not the tokens file.
  es.emit("stale", { since: NOW - 1000, what: "device" });
  assert.equal(text(body), STALE_DEVICE_BODY.replaceAll("`", ""));
  assert.deepEqual([main.classList.contains("stale"), body.querySelectorAll("span.code").map(text)], [true, ["pi-dispatch doctor"]]);
  es.emit("stale", { since: NOW - 1000, what: "data" });
  assert.equal(text(body), LIVE_NOTES.stale.body);
  assert.equal(body.querySelectorAll("span.code").length, 0);
  for (const odd of [{ since: 1, what: "Tokens" }, { since: 1, what: ["tokens"] }, { since: 1 }]) {
    es.emit("stale", odd);
    assert.equal(text(body), LIVE_NOTES.stale.body, JSON.stringify(odd));
  }
  // A stale the server drew (a golden's) is not this script's to take back: neither an open nor a fresh takes it.
  const drawn = boot(fleetPage().replace('<main id="main" class="wf-main"', '<main id="main" class="wf-main stale"'));
  drawn.streams[0].emit("open");
  drawn.streams[0].emit("fresh", {});
  assert.equal(drawn.document.getElementById("main").classList.contains("stale"), true);
});

stateTest(T.bothClosed, async () => {
  // The browser closes both of a run page's streams together (a 429 over the stream limit refuses each), in either
  // order, whether they had opened or were refused at their first connect. Each says "asking" on its own line, one
  // question goes out, and its answer is said by both: the stream limit on the pill (with its note) AND on the
  // transcript's line. A guard that dropped the second asker left it as it was: the pill Live over a closed page stream,
  // or the line "reconnecting" for good.
  const run = () => boot(runPage(), { url: "/run?id=gh-1" });
  const closeBoth = (w, order) => {
    const streams = { page: w.streams[0], transcript: w.streams[0] };
    assert.equal(w.streams.length, 1, "the transcript has no second connection");
    for (const name of order) {
      streams[name].readyState = 2;
      streams[name].emit("error");
    }
  };
  for (const order of [["transcript", "page"], ["page", "transcript"]]) {
    for (const opened of [true, false]) {
      const label = `${order.join(" then ")}${opened ? ", both open first" : ""}`;
      const w = run();
      if (opened) for (const s of w.streams) s.emit("open");
      closeBoth(w, order);
      assert.deepEqual([pill(w).word, tstatus(w), calls(w, "/api/whoami").length], ["Reconnecting", "reconnecting", 1], `${label}: both asking, one question`);
      await w.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator" });
      assert.deepEqual([pill(w), notes(w), tstatus(w)], [{ cls: LIVE_STATES.off.cls, word: "Not live" }, ["limit"], "not live: reload after closing another console tab"], label);
      assert.deepEqual([w.location.reloads, w.location.assigned, calls(w, "/api/whoami").length], [0, [], 1], `${label}: nothing more`);
    }
  }
  // One after the other: an answer that settled the transcript's question frees the queue, so the page's stream the
  // browser closes later asks a question of its own and is said the stream limit, never left Reconnecting.
  const apart = run();
  for (const s of apart.streams) s.emit("open");
  apart.streams[0].readyState = 2;
  apart.streams[0].emit("error");
  await apart.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator" });
  assert.deepEqual([tstatus(apart), pill(apart).word], ["not live: reload after closing another console tab", "Not live"], "the shared stream");
  apart.streams[0].readyState = 2;
  apart.streams[0].emit("error");
  assert.equal(calls(apart, "/api/whoami").length, 2, "the page's stream asks again");
  await apart.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator" });
  assert.deepEqual([pill(apart), notes(apart), apart.location.reloads], [{ cls: LIVE_STATES.off.cls, word: "Not live" }, ["limit"], 0], "and is said the stream limit");
  // Every other answer settles both at once, once: a sign-in that ended, another person, and the console back after a
  // failed question (a reload, one).
  for (const [answers, reloads, assigned] of [[[[401, { error: "sign in first", ended: "idle" }]], 0, ["/login?ended=idle&next=%2Frun%3Fid%3Dgh-1"]], [[[200, { name: "mallory", role: "operator" }]], 0, ["/login?ended=switched"]], [[null, [200, { name: "ops", role: "operator" }]], 1, []]]) {
    const w = run();
    closeBoth(w, ["transcript", "page"]);
    for (const a of answers) {
      if (a === null) {
        await w.fetch.open("/api/whoami").fail();
        w.tick(RETRY_MS);
      } else await w.fetch.open("/api/whoami").answer(...a);
    }
    assert.deepEqual([w.location.reloads, w.location.assigned, calls(w, "/api/whoami").length], [reloads, assigned, answers.length], JSON.stringify(answers));
  }
  // A write's 401 while a stream's question is out joins it: the slot says at once that the session ended before the
  // change was sent (never left on its previewing skeleton), and the page goes where that one answer says, with the
  // write's reason when the answer names none.
  for (const [answer, reloads, assigned] of [[[401, { error: "sign in first" }], 0, ["/login?ended=idle"]], [[200, { name: "ops", role: "operator" }], 1, []]]) {
    const w = boot(fleetPage());
    w.streams[0].emit("open");
    w.streams[0].readyState = 2;
    w.streams[0].emit("error");
    w.submit(formOf(w, "fleet-pause"));
    await w.fetch.open("/api/act/fleet-pause/preview").answer(401, { error: "sign in first", ended: "idle" });
    const slot = slotOf(w);
    const line = slot.querySelector("[data-slot-message]");
    assert.deepEqual([shown(slot), shown(line), text(line), text(slot.querySelector("[data-slot-title]")), slot.querySelector("[data-confirm]").disabled], [true, true, CONFIRM_SIGNED_OUT, "Pause everything", true]);
    assert.equal(calls(w, "/api/whoami").length, 1, "the write joins the question already out");
    await w.fetch.open("/api/whoami").answer(...answer);
    assert.deepEqual([w.location.reloads, w.location.assigned], [reloads, assigned], `${JSON.stringify(answer)}: the write asked for a reload, so the stream limit is not the answer`);
  }
});

// ---- the sign-in pages (WorkSignIn) ----------------------------------------------------------------------

stateTest(T.signIn, async () => {
  const w = boot(String(loginPage({ notice: "idle" })), { url: "/login?ended=idle" });
  assert.deepEqual(notices(w), ["ended-idle"], "the server's choice, alone");
  const input = w.document.getElementById("token");
  const form = w.document.getElementById("login-form");
  const signIn = (token) => {
    input.value = token;
    w.submit(form);
    assert.equal(input.value, "", "out of the field at once");
  };
  signIn("tok-1");
  assert.deepEqual(calls(w, "/login").map((c) => c.body), [{ token: "tok-1" }]);
  assert.deepEqual(notices(w), ["ended-idle"], "nothing changes until the answer");
  // Literal pairs, not NOTICE_OF_STATUS read back: a table that swapped two notices would pass a test built from it.
  for (const [status, kind] of [[401, "wrong"], [429, "rate"], [503, "tokens"], [500, "audit"]]) {
    if (calls(w, "/login").every((c) => c.done)) signIn("tok-1");
    await w.fetch.open("/login").answer(status, { error: "the console's own sentence" });
    assert.deepEqual(notices(w), [kind], `${status}: one notice`);
    assert.equal(text(w.document.querySelector(`[data-notice="${kind}"] .banner__t`)), SIGN_IN_NOTICES[kind].title);
  }
  assert.deepEqual(Object.keys(NOTICE_OF_STATUS["/login"]).sort(), ["401", "429", "500", "503"], "and the table holds no other");
  signIn("tok-1");
  await w.fetch.open("/login").answer(418, { error: "a teapot refused it" });
  assert.deepEqual(notices(w), ["other"]);
  assert.equal(text(w.document.querySelector('[data-notice="other"] [data-notice-text]')), "a teapot refused it", "the server's sentence, as text");
  // No answer: the page stays and posts the same token again every 2 s.
  signIn("tok-2");
  await w.fetch.open("/login").fail();
  assert.deepEqual(notices(w), ["unreachable"]);
  assert.equal(w.location.assigned.length, 0, "the page stays");
  w.tick(RETRY_MS);
  assert.deepEqual(calls(w, "/login").at(-1).body, { token: "tok-2" }, "the attempt's own token, from the closure");
  await w.fetch.open("/login").fail();
  // A new submit ends the old loop.
  signIn("tok-3");
  w.tick(RETRY_MS * 3);
  assert.deepEqual(calls(w, "/login").slice(-1).map((c) => c.body), [{ token: "tok-3" }], "only the new attempt is out");
  assert.equal(calls(w, "/login").filter((c) => c.body.token === "tok-2").length, 2, "the old token was posted twice and not again");
  await w.fetch.open("/login").answer(200, { ok: true });
  assert.deepEqual(w.location.assigned, ["/"]);
  // Two attempts out at once: the older one's answer, arriving after a newer submit, does nothing, whether it
  // signs in, refuses or reaches nothing; only the newest attempt's answer acts.
  const two = boot(String(loginPage()), { url: "/login" });
  const field = two.document.getElementById("token");
  field.value = "tok-a";
  two.submit(two.document.getElementById("login-form"));
  field.value = "tok-b";
  two.submit(two.document.getElementById("login-form"));
  const [older, newer] = calls(two, "/login");
  assert.deepEqual([older.body, newer.body], [{ token: "tok-a" }, { token: "tok-b" }]);
  await older.answer(200, { ok: true });
  assert.deepEqual([two.location.assigned, notices(two)], [[], []], "the older sign-in's 200 navigates nowhere");
  await newer.answer(401, { error: "that token is not valid for this console" });
  assert.deepEqual(notices(two), ["wrong"]);
  field.value = "tok-c";
  two.submit(two.document.getElementById("login-form"));
  field.value = "tok-d";
  two.submit(two.document.getElementById("login-form"));
  await calls(two, "/login")[2].fail();
  two.tick(RETRY_MS * 5);
  assert.equal(calls(two, "/login").length, 4, "the older attempt reaching nothing schedules no retry");
  await calls(two, "/login")[3].answer(429, { error: "too many" });
  assert.deepEqual(notices(two), ["rate"]);
  // Without the script nothing here works, so the server draws what does hidden with data-reveal, and
  // the script shows it first; an element only hidden stays as it was.
  const marked = String(loginPage()).replace('<form id="login-form"', '<p id="rv" hidden data-reveal>shown by the script</p><p id="kept" hidden>not mine</p><form hidden data-reveal id="login-form"');
  const r = boot(marked, { url: "/login" });
  assert.deepEqual([shown(r.document.getElementById("rv")), shown(r.document.getElementById("login-form")), shown(r.document.getElementById("kept"))], [true, true, false]);
});

stateTest(T.signInStops, async () => {
  // Nothing answers, quickly: 30 posts, RETRY_MS apart, then the attempt stops.
  const w = boot(String(loginPage()), { url: "/login" });
  const input = w.document.getElementById("token");
  input.value = "tok-1";
  w.submit(w.document.getElementById("login-form"));
  for (let i = 1; i < SIGN_IN_TRIES_MAX; i++) {
    await w.fetch.open("/login").fail();
    assert.deepEqual(notices(w), ["unreachable"], `try ${i}`);
    w.tick(RETRY_MS);
  }
  assert.equal(calls(w, "/login").length, SIGN_IN_TRIES_MAX);
  input.value = "typed while it retried";
  await w.fetch.open("/login").fail();
  assert.deepEqual(notices(w), ["gaveup"], "the attempt stopped, and says so alone");
  const box = w.document.querySelector('[data-notice="gaveup"]');
  assert.deepEqual([text(box.querySelector(".banner__t")), text(box.querySelector(".banner__s"))], [SIGN_IN_GAVE_UP.title, SIGN_IN_GAVE_UP.login]);
  assert.ok(box.querySelector(".tile svg"), "the server's notice, copied: its tile and tone");
  assert.equal(box.querySelector(".banner").className, w.document.querySelector('[data-notice="unreachable"] .banner').className);
  assert.equal(input.value, "", "the field cleared");
  w.tick(10 * 60_000);
  assert.equal(calls(w, "/login").length, SIGN_IN_TRIES_MAX, "and nothing more is sent: the token is no longer held");
  assert.equal(w.location.assigned.length, 0);
  // Pressing Sign in again starts afresh, with the new token alone; a second stop shows the same notice, once.
  input.value = "tok-2";
  w.submit(w.document.getElementById("login-form"));
  assert.deepEqual(calls(w, "/login").at(-1).body, { token: "tok-2" });
  await w.fetch.open("/login").answer(200, { ok: true });
  assert.deepEqual(w.location.assigned, ["/"]);
  assert.equal(w.document.querySelectorAll('[data-notice="gaveup"]').length, 1);
  // Slow failures (a connection that hangs before it fails): 60 s from the first post comes first.
  const slow = boot(String(loginPage()), { url: "/login" });
  slow.document.getElementById("token").value = "tok-s";
  slow.submit(slow.document.getElementById("login-form"));
  for (let i = 0; i < 3; i++) {
    slow.tick(25_000);
    await slow.fetch.open("/login").fail();
    slow.tick(RETRY_MS);
  }
  assert.equal(calls(slow, "/login").length, 3, "three posts: the third failed past 60 s from the first");
  assert.deepEqual(notices(slow), ["gaveup"]);
  // Issue #882 (review): a stopped code and then a stopped token on one page each say their own sentence, the notice made once.
  const both = boot(String(loginPage()), { url: "/login" });
  const stop = async (route, tries = SIGN_IN_TRIES_MAX) => {
    for (let i = 0; i < tries; i++) {
      await both.fetch.open(route).fail();
      both.tick(RETRY_MS);
    }
  };
  both.document.getElementById("signin-code").value = "K7QX-9M2D";
  both.submit(both.document.getElementById("code-form"));
  await stop("/login/typed-code");
  const said = () => text(both.document.querySelector('[data-notice="gaveup"] .banner__s'));
  assert.deepEqual([notices(both), said()], [["gaveup"], SIGN_IN_GAVE_UP.code]);
  both.document.getElementById("token").value = "tok-b";
  both.submit(both.document.getElementById("login-form"));
  await stop("/login");
  assert.deepEqual([notices(both), said()], [["gaveup"], SIGN_IN_GAVE_UP.login], "the token's own sentence, not the code's");
  assert.equal(both.document.querySelectorAll('[data-notice="gaveup"]').length, 1);
  assert.equal(SIGN_IN_TRIES_MAX * RETRY_MS, SIGN_IN_RETRY_FOR_MS, "the two caps agree at the retry pace");
  // The boundary, judged before each post goes out: a retry due 59,999 ms after the first post goes out; one
  // due at 60,000 ms is never sent, and the stop is said at the failure that would have scheduled it.
  const edge = (failAt, page = "login") => {
    const e = page === "login" ? boot(String(loginPage()), { url: "/login" }) : boot(String(loginCodePage()), { url: `/login/code#${"k".repeat(43)}` });
    if (page === "login") {
      e.document.getElementById("token").value = "tok-e";
      e.submit(e.document.getElementById("login-form"));
    }
    e.tick(failAt);
    return e;
  };
  const inside = edge(SIGN_IN_RETRY_FOR_MS - RETRY_MS - 1);
  await inside.fetch.open("/login").fail();
  assert.deepEqual(notices(inside), ["unreachable"]);
  inside.tick(RETRY_MS);
  assert.equal(calls(inside, "/login").length, 2, "the second post leaves at 59,999 ms");
  await inside.fetch.open("/login").fail();
  assert.deepEqual([calls(inside, "/login").length, notices(inside)], [2, ["gaveup"]]);
  const outside = edge(SIGN_IN_RETRY_FOR_MS - RETRY_MS);
  await outside.fetch.open("/login").fail();
  assert.deepEqual(notices(outside), ["gaveup"], "a post due at 60,000 ms is never sent: stopped at once");
  outside.tick(10 * RETRY_MS);
  assert.equal(calls(outside, "/login").length, 1);
  // A timer that runs late (a tab asleep) is judged again as it fires, so the post it was due to send stays unsent.
  const late = edge(1000);
  await late.fetch.open("/login").fail();
  late.timers.jump(SIGN_IN_RETRY_FOR_MS);
  late.tick(RETRY_MS);
  assert.deepEqual([calls(late, "/login").length, notices(late)], [1, ["gaveup"]]);
  // The link page's posts are held to the same boundary.
  const linkEdge = edge(SIGN_IN_RETRY_FOR_MS - RETRY_MS, "link");
  await linkEdge.fetch.open("/login/code").fail();
  assert.deepEqual([calls(linkEdge, "/login/code").length, linkStates(linkEdge), notices(linkEdge)], [1, ["used"], ["gaveup"]]);
  const linkLate = edge(1000, "link");
  await linkLate.fetch.open("/login/code").fail();
  linkLate.timers.jump(SIGN_IN_RETRY_FOR_MS);
  linkLate.tick(RETRY_MS);
  assert.deepEqual([calls(linkLate, "/login/code").length, linkStates(linkLate), notices(linkLate)], [1, ["used"], ["gaveup"]]);
  // The one-time link: the same cap; by then the link has expired, so the page shows used and the stop notice.
  const code = "k".repeat(43);
  const link = boot(String(loginCodePage()), { url: `/login/code#${code}` });
  for (let i = 1; i < SIGN_IN_TRIES_MAX; i++) {
    await link.fetch.open("/login/code").fail();
    link.tick(RETRY_MS);
  }
  assert.deepEqual([linkStates(link), notices(link)], [["wait"], ["unreachable"]]);
  await link.fetch.open("/login/code").fail();
  assert.deepEqual([linkStates(link), notices(link)], [["used"], ["gaveup"]]);
  assert.equal(text(link.document.querySelector('[data-notice="gaveup"] .banner__s')), SIGN_IN_GAVE_UP.link);
  link.tick(10 * 60_000);
  assert.equal(calls(link, "/login/code").length, SIGN_IN_TRIES_MAX, "the code is not sent again");
});

stateTest(T.link, async () => {
  const none = boot(String(loginCodePage()), { url: "/login/code" });
  assert.deepEqual([linkStates(none), notices(none), calls(none, "/login/code").length, calls(none, "/api/whoami").length], [["nocode"], [], 0, 1], "a link with no code: said, no code sent, and it asks whether this browser is already in");
  const code = "k".repeat(43);
  const open = (hash = `#${code}`) => boot(String(loginCodePage()), { url: `/login/code${hash}` });
  const w = open();
  assert.deepEqual(w.history.states, ["/login/code"], "the code is out of the history first");
  assert.deepEqual([linkStates(w), calls(w, "/login/code").map((c) => c.body)], [["wait"], [{ code }]]);
  await w.fetch.open("/login/code").answer(401, { error: "this sign-in link is used, expired or unknown" });
  assert.deepEqual([linkStates(w), notices(w)], [["used"], []], "the link's own refusal: the used state says it all");
  // Literal pairs, not NOTICE_OF_STATUS read back. A 429 is the limiter's, answered before the code is read: the link
  // was not tried, so it is not shown used. A 503 or a 500 comes after the server took the code: used.
  for (const [status, kind, state] of [[429, "rate", "wait"], [503, "tokens", "used"], [500, "audit", "used"]]) {
    const r = open();
    await r.fetch.open("/login/code").answer(status, { error: "the console's own sentence" });
    assert.deepEqual([linkStates(r), notices(r)], [[state], [kind]], String(status));
  }
  // A new link pasted into the same tab changes only the fragment: the page is loaded again for it, so it is posted.
  const pasted = open();
  await pasted.fetch.open("/login/code").answer(429, { error: "too many" });
  pasted.hash(`#${"m".repeat(43)}`);
  assert.equal(pasted.location.reloads, 1);
  // The link's own 401 is its used state alone (asserted above), whatever the table holds for it; these three are the
  // only notices a link page shows for a status.
  assert.deepEqual(["429", "500", "503"].map((st) => NOTICE_OF_STATUS["/login/code"][st]), ["rate", "audit", "tokens"]);
  const odd = open();
  await odd.fetch.open("/login/code").answer(400, { error: "a sentence of its own" });
  assert.deepEqual([linkStates(odd), notices(odd)], [["used"], ["other"]]);
  assert.equal(text(odd.document.querySelector('[data-notice="other"] [data-notice-text]')), "a sentence of its own");
  // No answer: still signing in, and the same code posted again every 2 s.
  const far = open(`#${code}&next=/runs`);
  await far.fetch.open("/login/code").fail();
  assert.deepEqual([linkStates(far), notices(far)], [["wait"], ["unreachable"]]);
  far.tick(RETRY_MS);
  assert.deepEqual(calls(far, "/login/code").map((c) => c.body), [{ code, next: "/runs" }, { code, next: "/runs" }]);
  await far.fetch.open("/login/code").answer(200, { ok: true, next: "/runs" });
  assert.deepEqual(far.location.replaced, ["/runs"]);
  // The state the server drew stands: data-reveal shows it, and the script moves off it only
  // for a missing code or an answer, never by forcing "wait". So each link golden, loaded with a code and its post held
  // (the width check's way), is measured in the state it draws; with no code it says so.
  for (const state of ["wait", "used", "nocode"]) {
    const markup = String(loginCodePage({ state }));
    assert.equal((markup.match(/hidden data-reveal/g) ?? []).length, 1, `${state}: the drawn state alone is the script's to reveal`);
    const held = boot(markup, { url: `/login/code#${code}` });
    assert.deepEqual([linkStates(held), calls(held, "/login/code").length], [[state], 1], `${state}: as drawn while its post is out`);
    assert.deepEqual(linkStates(boot(markup, { url: "/login/code" })), ["nocode"], `${state}: no code`);
  }
});

// ---- the runs page: the search field and the filter bar (WorkRunsCalm, Shell's Search) -----------------------

/**
 * A filter bar as the runs page and the audit log draw theirs, in little: the search pill, a list in a field and Apply, in a GET
 * form. `runsFind` (`panels/runs.mjs`) builds the runs page's own, which the fold's test below draws.
 */
function filterBar({ q = null, outcome = "" } = {}) {
  const list = ui.field({ label: "Outcome", id: "f-outcome", control: ui.select({ id: "f-outcome", name: "outcome", value: outcome, options: [{ value: "", label: "Any" }, { value: "failed", label: "failed" }] }) });
  return html`<form class="filterbar" method="get" action="/runs">${ui.searchPill({ id: ui.SEARCH_ID, name: "q", value: q })}${list}${ui.btn({ label: "Apply", type: "submit" })}</form>`;
}

/** The runs page in the shell, its filters a live panel above the table's, for `role`, on a read-only console or not. */
function runsPage({ role = "operator", readOnly = false, bar = filterBar() } = {}) {
  const session = role === "operator" ? OPERATOR : { name: "watcher", role: "viewer" };
  const ctx = { session, readOnly, data: { parkedCount: 0, now: NOW }, query: {}, theme: null, maxStreams: 4 };
  const inner = html`<section id="p-wrsn-find" data-panel>${bar}</section><section id="p-runs" data-panel><p>runs</p></section>`;
  return String(page({ title: "pi-dispatch console: Runs", name: "runs", body: shellHtml("runs", ctx, inner), live: "runs", query: "" }));
}

stateTest("the runs page puts the focus in its search field when it opens at #q and when its address changes to #q", async () => {
  const w = boot(runsPage(), { url: `/runs#${ui.SEARCH_ID}` });
  assert.ok(w.document.activeElement === w.document.getElementById("q"), "opened at the field's address: the field has the focus");
  // Opened plainly nothing moves; a link to #q on the runs page itself only changes the fragment (no page loads).
  const p = boot(runsPage(), { url: "/runs" });
  const field = p.document.getElementById("q");
  assert.ok(p.document.activeElement === p.document.body, "a page that opens focuses nothing of its own accord");
  p.hash(`#${ui.SEARCH_ID}`);
  assert.ok(p.document.activeElement === field, "the fragment changed to #q");
  // Any other fragment, any link, and another page holding the field (the run-id 404) leave it alone. The top line's
  // search (issue #1356) is a form that opens the runs page with its words, not a link to the field.
  p.hash("#p-runs");
  field.blur();
  p.document.querySelector('a[href="/runs"]').click();
  assert.ok(p.document.activeElement !== field, "another link or fragment moves nothing");
  const e = boot(String(errorPage({ kind: "no-run", session: OPERATOR, runId: "gh-1" }).html), { url: `/run?id=gh-1#${ui.SEARCH_ID}` });
  assert.ok(e.document.getElementById("q") && e.document.activeElement !== e.document.getElementById("q"), "the 404's field is not the runs page's to focus");
});

stateTest("the runs page's More filters fold opens with no script, stays as the person left it when a live update swaps the panel, and holds the panel while one of its fields is changed (issue #1360)", async () => {
  const { runsFind } = await import("../src/console/panels/runs.mjs");
  const find = (over = {}, filter = {}) => runsFind({ page: "runs", role: "viewer", readOnly: false, query: { filter, before: null }, env: {}, now: NOW, data: { subscriptions: [], runsWindow: { byOutcome: { completed: 3 }, byProject: [], values: { host: ["mini1", "mini2"] }, ...over } } });
  // A details element of the server's own: no script opens it, and none is needed.
  const drawn = parseDocument(runsPage({ bar: find() })).querySelector("details.wr-more");
  assert.ok(drawn && !drawn.hasAttribute("open"), "closed as it is drawn");
  const w = boot(runsPage({ bar: find() }));
  const fold = () => w.document.querySelector("details.wr-more");
  assert.equal(fold().hasAttribute("open"), false, "the script opens nothing by itself");
  fold().setAttribute("open", "");
  const before = fold();
  w.streams[0].emit("panel", { id: "p-wrsn-find", html: String(find({ byOutcome: { completed: 4 } })) });
  assert.ok(fold() !== before, "swapped: its counts changed");
  assert.ok(fold().hasAttribute("open"), "still open");
  // A list chosen inside the fold and not applied is the reader's: the update waits.
  const options = w.document.getElementById("rf-host").querySelectorAll("option");
  options[0].liveSelected = false;
  options[1].liveSelected = true;
  const held = fold();
  w.streams[0].emit("panel", { id: "p-wrsn-find", html: String(find({ byOutcome: { completed: 5 } })) });
  assert.ok(fold() === held && w.document.getElementById("rf-host").value === "mini1", "not swapped under a chosen host");
  // Closed again, it stays closed.
  const c = boot(runsPage({ bar: find() }));
  c.streams[0].emit("panel", { id: "p-wrsn-find", html: String(find({ byOutcome: { completed: 4 } })) });
  assert.ok(!c.document.querySelector("details.wr-more").hasAttribute("open"));
});

stateTest("a filter bar in use keeps its live panel still and says so, a viewer's and a read-only console's too: a field focused, a search half typed, a list chosen and not applied", async () => {
  const fresh = String(filterBar({ outcome: "failed" }));
  for (const [role, readOnly] of [["operator", false], ["viewer", false], ["operator", true]]) {
    // Focused: held, saying so with the server's note, and taken once the focus has left (a tick later).
    const f = boot(runsPage({ role, readOnly }));
    const q = f.document.getElementById("q");
    q.focus();
    f.streams[0].emit("panel", { id: "p-wrsn-find", html: fresh });
    assert.ok(f.document.getElementById("q") === q, `${role}: not swapped under the focused field`);
    const note = f.document.getElementById("p-wrsn-find").firstElementChild;
    assert.equal(note.className, "held", `${role} ${readOnly}: the kept-still note, first in the panel`);
    assert.equal(text(note), String(heldNoteHtml()).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim(), `${role} ${readOnly}: the server's own note`);
    q.blur();
    f.tick(0);
    assert.ok(f.document.getElementById("q") !== q && f.document.getElementById("f-outcome").value === "failed", `${role}: the update lands once the field is left`);
    // Typed into: the half typed search is the reader's, after the focus leaves too.
    const t = boot(runsPage({ role, readOnly }));
    t.type(t.document.getElementById("q"), "gh-2f");
    t.streams[0].emit("panel", { id: "p-wrsn-find", html: fresh });
    t.document.getElementById("q").blur();
    t.tick(0);
    assert.equal(t.document.getElementById("q").value, "gh-2f", `${role}: the typed search kept`);
    // A list chosen and not applied.
    const s = boot(runsPage({ role, readOnly }));
    const options = s.document.getElementById("f-outcome").querySelectorAll("option");
    options[0].liveSelected = false;
    options[1].liveSelected = true;
    s.streams[0].emit("panel", { id: "p-wrsn-find", html: String(filterBar()) });
    assert.equal(s.document.getElementById("f-outcome").value, "failed", `${role}: the chosen list kept`);
    // Nothing in use: the update lands at once.
    const n = boot(runsPage({ role, readOnly }));
    n.streams[0].emit("panel", { id: "p-wrsn-find", html: fresh });
    assert.equal(n.document.getElementById("f-outcome").value, "failed", `${role}: swapped`);
  }
  // A list whose markup marks no option chosen shows the browser's first: choosing another is a change, and holds.
  const bare = (attr = "") => html`<form class="filterbar" method="get" action="/runs"><select id="f-kind" name="kind"><option value="">Any</option><option value="github"${attr ? html` selected` : null}>github</option></select></form>`;
  const b = boot(runsPage({ bar: bare() }));
  const kinds = b.document.getElementById("f-kind").querySelectorAll("option");
  kinds[0].liveSelected = false;
  kinds[1].liveSelected = true;
  b.streams[0].emit("panel", { id: "p-wrsn-find", html: String(bare()) });
  assert.equal(b.document.getElementById("f-kind").value, "github", "the chosen list kept");
  // Left at the browser's first option, it is not in use, and the update lands.
  const a = boot(runsPage({ bar: bare() }));
  a.streams[0].emit("panel", { id: "p-wrsn-find", html: String(bare("on")) });
  assert.equal(a.document.getElementById("f-kind").value, "github", "swapped: the server's new choice");
});

stateTest("an explicitly held native GET picker keeps focused text, dirty text and changed selects through live panels, then releases reverted fields", () => {
  const pickers = (fresh = false) => html`<form method="get" data-live-hold><input id="draft-ref" name="ref" value="HEAD"><textarea id="draft-note" name="note"></textarea><select id="draft-host" name="host"><option value="mini1" selected>mini1</option><option value="build3">build3</option></select>${ui.btn({ label: "Review", type: "submit" })}</form><p>${fresh ? "new host publication" : "old host publication"}</p>`;
  for (const type of ["focused", "text", "textarea", "select"]) {
    const w = boot(runsPage({ bar: pickers() })), ref = w.document.getElementById("draft-ref");
    if (type === "focused") ref.focus();
    if (type === "text") w.type(ref, "feature/draft");
    if (type === "textarea") w.type(w.document.getElementById("draft-note"), "unfinished");
    if (type === "select") {
      const options = w.document.getElementById("draft-host").querySelectorAll("option");
      options[0].liveSelected = false; options[1].liveSelected = true;
    }
    w.streams[0].emit("panel", { id: "p-wrsn-find", html: String(pickers(true)) });
    assert.ok(w.document.getElementById("draft-ref") === ref, `${type}: original form survives the update`);
    assert.match(text(w.document.getElementById("p-wrsn-find")), /old host publication/);
    if (type === "text") assert.equal(ref.value, "feature/draft");
    if (type === "textarea") assert.equal(w.document.getElementById("draft-note").value, "unfinished");
    if (type === "select") assert.equal(w.document.getElementById("draft-host").value, "build3");
    ref.value = "HEAD"; w.document.getElementById("draft-note").value = "";
    const options = w.document.getElementById("draft-host").querySelectorAll("option");
    options[0].liveSelected = true; options[1].liveSelected = false;
    ref.focus(); ref.blur(); w.tick(0);
    assert.ok(w.document.getElementById("draft-ref") !== ref, `${type}: reverted and unfocused form releases the newest update`);
    assert.match(text(w.document.getElementById("p-wrsn-find")), /new host publication/);
  }
});

stateTest("a filter bar's GET carries only the fields in use: its empty fields are left out as the form is sent, and enabled again a tick later", async () => {
  for (const [page, bar] of [["runs", filterBar({ q: "acme/web" })], ["audit", html`<form class="filterbar" method="get" action="/settings/audit"><input type="search" name="q" value=""><select name="who"><option value="" selected>Who: all</option><option value="ops">Who: ops</option></select><select name="action"><option value="">Action: all</option><option value="fleet-pause" selected>Action: fleet-pause</option></select>${ui.btn({ label: "Filter", type: "submit" })}</form>`]]) {
    const w = boot(runsPage({ bar }), { url: `/${page}` });
    const form = w.document.querySelector("form.filterbar");
    const named = () => [...form.elements].filter((el) => el.name);
    // As the browser reads the form once every submit listener has run (this one is added after the script's, on the
    // same document): a disabled control is not sent.
    let sent = null;
    w.document.addEventListener("submit", () => { sent = named().filter((el) => !el.disabled).map((el) => [el.name, el.value]); });
    w.submit(form);
    assert.deepEqual(sent, page === "runs" ? [["q", "acme/web"]] : [["action", "fleet-pause"]], `${page}: only what is set`);
    assert.ok(named().filter((el) => el.value === "").every((el) => el.disabled), `${page}: each empty field disabled while the form is read`);
    w.tick(0);
    assert.ok(named().every((el) => !el.disabled), `${page}: and enabled again, so a page brought back by Back works as it was`);
  }
  // A write's form is the confirm slot's, untouched: its fields are the preview's to read.
  const f = boot(fleetPage());
  const repo = f.document.querySelector('input[name="repo"]');
  f.submit(formOf(f, "retry-all-failed"));
  assert.equal(repo.disabled, false, "a write's empty field is never disabled");
});

// ---- what the script is made of ------------------------------------------------------------------------------------

stateTest(T.arrival, async () => {
  const arrived = boot(String(loginPage({ arrival: true, next: "/runs" })), { url: "/login?next=%2Fruns" });
  assert.equal(calls(arrived, "/api/whoami")[0].init?.credentials, "same-origin", "without the cookie this recovery does nothing");
  await arrived.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator", readOnly: false });
  assert.deepEqual(arrived.location.replaced, ["/runs"]);
  const out = boot(String(loginPage({ arrival: true, next: "/runs" })), { url: "/login?next=%2Fruns" });
  await out.fetch.open("/api/whoami").answer(401, { error: "sign in first" });
  assert.deepEqual(out.location.replaced ?? [], [], "not signed in: the form stays");
  const unavailable = boot(String(loginPage({ arrival: true, next: "/runs" })), { url: "/login?next=%2Fruns" });
  await unavailable.fetch.open("/api/whoami").answer(503, { error: "x" });
  assert.deepEqual(unavailable.location.replaced ?? [], [], "only a 200 means signed in");
  const plain = boot(String(loginPage({ arrival: true })), { url: "/login" });
  await plain.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator", readOnly: false });
  assert.deepEqual(plain.location.replaced, ["/"], "with no page asked for, the overview");
  const chosen = boot(String(loginPage({ next: "/runs" })), { url: "/login" });
  assert.equal(calls(chosen, "/api/whoami").length, 0, "came here on purpose: nothing is asked and nothing moves");
  chosen.document.getElementById("token").value = "tok-1";
  chosen.submit(chosen.document.getElementById("login-form"));
  assert.deepEqual(calls(chosen, "/login").map((c) => c.body), [{ token: "tok-1", next: "/runs" }], "the page asked for goes with the token");
  await chosen.fetch.open("/login").answer(200, { next: "/runs" });
  assert.deepEqual(chosen.location.assigned, ["/runs"]);
});

test("a sign-in from a run's short link lands on it, by a token, an arrival that kept its cookie and a one-time link (#882)", async () => {
  const link = "/run/acme/web/12";
  const mr = "/run/group/sub/project/!7";
  // A token typed on the sign-in page that the short link's redirect drew (`/login?next=...`).
  const typed = boot(String(loginPage({ next: link })), { url: `/login?next=${encodeURIComponent(link)}` });
  typed.document.getElementById("token").value = "tok-1";
  typed.submit(typed.document.getElementById("login-form"));
  assert.deepEqual(calls(typed, "/login").map((c) => c.body), [{ token: "tok-1", next: link }]);
  await typed.fetch.open("/login").answer(200, { next: link });
  assert.deepEqual(typed.location.assigned, [link]);
  // A link clicked in a chat or a mail: SameSite=Strict kept the cookie off that navigation, and the page's own fetch finds it.
  const arrived = boot(String(loginPage({ arrival: true, next: mr })), { url: `/login?next=${encodeURIComponent(mr)}` });
  await arrived.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator", readOnly: false });
  assert.deepEqual(arrived.location.replaced, [mr]);
  // A one-time link that names the short link.
  const code = "k".repeat(43);
  const once = boot(String(loginCodePage()), { url: `/login/code#${code}&next=${encodeURIComponent(link)}` });
  assert.deepEqual(calls(once, "/login/code").map((c) => c.body), [{ code, next: link }]);
  await once.fetch.open("/login/code").answer(200, { ok: true, next: link });
  assert.deepEqual(once.location.replaced, [link]);
  // The script's own check still lands anything else on the overview, whatever the server answered.
  for (const evil of ["/run/acme/web/12?x=1", "/run/acme/12", "/run//acme/web/12", "/run/acme/web/12#x", "/run/acme/web/x12", "/runs/acme/web/12", "//evil.example/run/acme/web/12", "/run/acme/web/12/../../../evil"]) {
    const w = boot(String(loginPage({ next: "/runs" })), { url: "/login" });
    w.document.getElementById("token").value = "tok-1";
    w.submit(w.document.getElementById("login-form"));
    await w.fetch.open("/login").answer(200, { next: evil });
    assert.deepEqual(w.location.assigned, ["/"], evil);
  }
});

test("a session that ends in an open tab keeps its page for the sign-in (#849)", async () => {
  const ended = boot(fleetPage(), { url: "/runs?outcome=failed" });
  ended.streams[0].emit("end", { ended: "idle" });
  assert.deepEqual(ended.location.assigned, [`/login?ended=idle&next=${encodeURIComponent("/runs?outcome=failed")}`]);
  const unknown = boot(fleetPage(), { url: "/nowhere" });
  unknown.streams[0].emit("end", { ended: "idle" });
  assert.deepEqual(unknown.location.assigned, ["/login?ended=idle"], "only one of the console's own pages goes along");
});

stateTest(T.linkEnds, async () => {
  const code = "k".repeat(43);
  const open = () => boot(String(loginCodePage()), { url: `/login/code#${code}` });
  const expired = open();
  await expired.fetch.open("/login/code").answer(401, { error: "x", link: "expired" });
  assert.deepEqual(linkStates(expired), ["expired"]);
  await expired.fetch.open("/api/whoami").answer(401, { error: "sign in first" });
  assert.deepEqual(linkStates(expired), ["expired"], "not signed in: it stays");
  const inAlready = open();
  await inAlready.fetch.open("/login/code").answer(401, { error: "x", link: "used" });
  assert.equal(calls(inAlready, "/api/whoami")[0].init?.credentials ?? "same-origin", "same-origin", "the question has to carry the cookie");
  await inAlready.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator", readOnly: false });
  assert.deepEqual(linkStates(inAlready), ["signed-in"]);
  for (const status of [500, 503]) {
    const spent = open();
    await spent.fetch.open("/login/code").answer(status, { error: "x", link: "expired" });
    assert.equal(calls(spent, "/api/whoami").length, 0, `${status}: the server took the code, and says why itself`);
    assert.deepEqual(linkStates(spent), ["used"], String(status));
  }
  const unsure = open();
  await unsure.fetch.open("/login/code").answer(401, { error: "x", link: "used" });
  await unsure.fetch.open("/api/whoami").answer(503, { error: "x" });
  assert.deepEqual(linkStates(unsure), ["used"], "only a 200 means signed in");
});

test("the script's closed lists are written in from their one source each, never copied", () => {
  for (const [name, value] of Object.entries({ ENDED_REASONS, STREAM_ENDS, STREAM_SHUTDOWN, PERSON_PARAM, PERSON_HEADER, NOTICE_OF_STATUS, CONFIRM_SLOT_ID, CONFIRM_NO_ANSWER, CONFIRM_SIGNED_OUT, RETRY_MS, SIGN_IN_TRIES_MAX, SIGN_IN_RETRY_FOR_MS, SIGN_IN_GAVE_UP, SIGN_OUT_TIMEOUT_MS, SIGN_OUT_UNCONFIRMED, STALE_TOKENS_BODY })) {
    assert.ok(CONSOLE_SCRIPT.includes(`var ${name} = ${JSON.stringify(value)};`), name);
  }
  assert.ok(CONSOLE_SCRIPT.includes(`var LIVE_NOTE_KEYS = ${JSON.stringify(Object.keys(LIVE_NOTES))};`));
  // Every note and pill state the script names is one the server draws.
  const named = (fn) => [...new Set(Array.from(CONSOLE_SCRIPT.matchAll(new RegExp(`\\b${fn}\\("([^"]*)"\\)`, "g")), (m) => m[1]))].sort();
  assert.deepEqual(named("note"), Object.keys(LIVE_NOTES).sort(), "each live note shown somewhere, and no other");
  assert.deepEqual(named("unnote"), ["retry", "stale"]);
  assert.deepEqual(named("mark"), Object.keys(LIVE_STATES).filter((k) => k !== "start").sort());
  // The sign-in page goes where a reason is the console's own, and nowhere else. Issue #1192: and a kept page's open,
  // to a route the script builds itself from a closed list (`askOpenOf`), never one the page wrote.
  // Sign-out's only one is its 200's (issue #737): an unconfirmed sign-out stays on the page.
  assert.deepEqual(CONSOLE_SCRIPT.match(/location\.assign\(.*?\);/g), ['location.assign(query.length ? "/login?" + query.join("&") : "/login");', 'location.assign(ownPage(r.body && r.body.next));', 'location.assign(ownPage(a.body && a.body.next));', 'location.assign(r.body && r.body.device === "unerased" ? "/login?ended=device-kept" : "/login");', 'location.assign(to);', 'location.assign(shape.open);', 'location.assign(base + destination.search);',
    // Issue #1364: Sidebar or Overlay on the Assistant's page goes back to the page it was opened from, this console's own alone.
    'location.assign(from && from.origin === location.origin && from.pathname !== "/chat" && from.pathname !== "/login" ? from.pathname + from.search : "/");',
    // Issue #1358: New task's, each to its own page with a choice of the page's own lists or an ask's checked id, and the two
    // links the server drew (Close's, and the sidebar's that N follows). Issue #1860: and New task as it opens by itself, for the words that were put by.
    'location.assign("/tasks/new?" + to.toString());', 'location.assign("/tasks/new" + (of && of.value !== "" ? "?project=" + encodeURIComponent(of.value) : ""));', 'location.assign("/tasks/new");', 'location.assign(link.getAttribute("href"));',
    // Issue #1710: the project pick of the Automations list, one of the addresses the server drew on it, read only as a path of this console.
    'location.assign(pick.value);',
    // Issue #1762: a sign-in on Set up that is done, to Set up again, which draws it as signed in.
    'location.assign("/setup");',
    // Issue #1711: the map's one, to itself: Escape, to its own address with no rule selected.
    'location.assign(url.pathname + url.search);',
    // Issue #1310: a goal's project pick, to the goal's own page with a project of the page's own list.
    'location.assign("/tasks/new?goal=1&project=" + encodeURIComponent(list.value) + (at === null ? "" : "&draft=" + encodeURIComponent(at)) + (list.getAttribute("data-goal-of") ? "&of=" + encodeURIComponent(list.getAttribute("data-goal-of")) : ""));'].toSorted((a, b) => CONSOLE_SCRIPT.indexOf(a) - CONSOLE_SCRIPT.indexOf(b)));
  // `to` is the own page of a change that has one, an ask's checked id in it (`reloadDone`, issue #1358), or the address the server
  // drew on the form (`landsOn`, issue #1470), read only as a path of this console (`console-todo-acts.test.mjs`).
  assert.deepEqual(CONSOLE_SCRIPT.match(/reloadDone\([^)].*?\);/g), ['reloadDone("/tasks/new?ask=" + b.taskAsk);', 'reloadDone("/tasks/" + encodeURIComponent(b.folderTask));', 'reloadDone("/tasks/new?goal=1&project=" + b.planDraft.project + "&draft=" + b.planDraft.id);', 'reloadDone("/tasks/new?draft=" + b.taskDraft + (newTaskTodo ? "&todo=" + newTaskAsking() : "") + newTaskSet("&"));', 'reloadDone("/runs/sandboxes?request=" + encodeURIComponent(b.requestId) + "&host=" + encodeURIComponent(b.host));', "reloadDone(landsOn(slotForm));",
    // Issue #1724: a goal that was made, at its own page, which says how to begin; taken out again it has none.
    'reloadDone("/goals/" + b.goalMade);', 'reloadDone("/goals");', 'reloadDone("/automation/triggers/" + b.automationRow);', 'reloadDone("/automation");',
    // Issue #1310: a goal's plan at its own address, its project and its id as the confirm answered them, checked in shape first.
    'reloadDone("/tasks/new?goal=1&project=" + b.goalPlan.split(":")[0] + "&plan=" + b.goalPlan.split(":")[1]);'].toSorted((a, b) => CONSOLE_SCRIPT.indexOf(a) - CONSOLE_SCRIPT.indexOf(b)));
  assert.match(CONSOLE_SCRIPT, /if \(r\.status === 200\) location\.assign\(r\.body && r\.body\.device === "unerased" \? "\/login\?ended=device-kept" : "\/login"\);\n\s+else unconfirmed\(\);\n\s+\}, unconfirmed\);/);
  // The signed-out sentence is said as text, in the slot's message line (slotSays), never as markup.
  assert.match(CONSOLE_SCRIPT, /function signedOut\(r\) \{[^]*?slotSays\(CONFIRM_SIGNED_OUT\);/);
  // The three sentences the script owns are set as text, in their elements, never as markup.
  for (const name of ["SIGN_IN_GAVE_UP.title", "SIGN_IN_GAVE_UP[kind]", "SIGN_OUT_UNCONFIRMED.title", "SIGN_OUT_UNCONFIRMED.body"]) assert.ok(CONSOLE_SCRIPT.includes(`.textContent = ${name};`), name);
  assert.ok(CONSOLE_SCRIPT.includes('sayWithCode(staleBody, tokens === "device" ? STALE_DEVICE_BODY : tokens ? STALE_TOKENS_BODY : staleData);'));
  assert.match(CONSOLE_SCRIPT, /function sayWithCode\(el, sentence\) \{[^]*?code\.textContent = parts\[i\];[^]*?\n {2}\}/, "the code run set as text, never markup");
});

test("the 2 s the script waits is the stream's own retry and what the sentences promise", () => {
  assert.equal(RETRY_MS, 2000);
  assert.ok(readFileSync(new URL("../src/console/server.mjs", import.meta.url), "utf8").includes(`res.write("retry: ${RETRY_MS}\\n\\n");`), "the stream's retry: line");
  const said = `every ${RETRY_MS / 1000} seconds`;
  assert.ok(LIVE_STATES.retry.title.includes(said), LIVE_STATES.retry.title);
  assert.ok(SIGN_IN_NOTICES.unreachable.body.includes(said), SIGN_IN_NOTICES.unreachable.body);
});

test("the script writes markup in exactly ten places: the slot's answer or skeleton, the panel swap, a To do's steps after a tick, the tasks that look the same (issue #1698), a view the Assistant proposed, Check an event's parts, the checker result, a whole file's answer, the tabs and filters over a narrowed list (issue #1706), and the transcript append", () => {
  const writes = CONSOLE_SCRIPT.match(/[\w.]+\.(?:innerHTML|outerHTML)\s*=(?!=)|[\w.]*insertAdjacentHTML|document\.write/g) ?? [];
  assert.deepEqual(writes.map((x) => x.replace(/\s+/g, "")), ["slot.innerHTML=", "el.innerHTML=", "part.innerHTML=", "lines.innerHTML=", "place.innerHTML=", "partNode.innerHTML=", "checkResult.innerHTML=", "fileAnswer.innerHTML=", "row.innerHTML=", "tbox.insertAdjacentHTML"]);
  // Issue #1359: and a Copy the bar holds (an automation's Delete holds the lines it deletes) is shown where the browser can copy.
  assert.match(CONSOLE_SCRIPT, /function fillSlot\(markup\) \{\n\s+slot\.innerHTML = markup;\n\s+try \{ localTimes\(slot\); \} catch \(e\) \{ \/\* the times stay UTC \*\/ \}\n\s+try \{ copyButtons\(slot\); \} catch \(e\) \{ \/\* the bar's Copy stays hidden \*\/ \}\n\s+\}/, "the slot's one write, in one function, its times shown as the page's");
  assert.match(CONSOLE_SCRIPT, /var slot = document\.getElementById\(CONFIRM_SLOT_ID\);/);
  assert.deepEqual(CONSOLE_SCRIPT.match(/\bslot\s*=(?!=)/g), ["slot ="], "bound once, to the server's slot");
  // The ninth takes the same row of the console's own page under the narrowed address, never a redirect's, parsed by a parser that runs nothing.
  assert.match(CONSOLE_SCRIPT, /var row = document\.querySelector\("\[data-narrow\]"\);\n\s+var rowNow = next\.querySelector\("\[data-narrow\]"\);\n\s+if \(row && rowNow\) row\.innerHTML = rowNow\.innerHTML;/);
  assert.match(CONSOLE_SCRIPT, /var path = to\.pathname \+ to\.search;\n\s+var turn = \+\+narrowTurn;\n\s+fetch\(path, \{ cache: "no-store", credentials: "same-origin"[^}]*\} \}\)\.then\(function \(res\) \{\n\s+return res\.ok && !res\.redirected \? res\.text\(\) : null;/);
  assert.match(CONSOLE_SCRIPT, /var checkResult = document\.querySelector\("\[data-trigger-check-result\]"\);/);
  assert.deepEqual(CONSOLE_SCRIPT.match(/\bcheckResult\s*=(?!=)/g), ["checkResult ="], "the checker sink is bound once to its server-marked region");
  assert.match(CONSOLE_SCRIPT, /if \(\(r\.status === 200 \|\| r\.status === 400\) && r\.body && typeof r\.body\.html === "string"\) \{\n\s+checkResult\.innerHTML = r\.body\.html;/);
  assert.match(CONSOLE_SCRIPT, /function swapPanel\(el, markup\) \{\n[^]*?el\.innerHTML = markup;/, "the panel's one write, in one function");
  assert.match(CONSOLE_SCRIPT, /if \(!el \|\| !el\.hasAttribute\("data-panel"\)\) return;\n[^]*?if \(inUse\(el\)\) hold\(el, msg\.html\);\n\s+else if \(waitsForAsked\(el\)\) pending\[el\.id\] = msg\.html;\n\s+else swapPanel\(el, msg\.html\);/, "only an element the server marked data-panel, and not while it is in use");
  assert.match(CONSOLE_SCRIPT, /if \(!el \|\| !el\.hasAttribute\("data-panel"\)\) delete pending\[id\];\n\s+else if \(!inUse\(el\) && !waitsForAsked\(el\)\) swapPanel\(el, pending\[id\]\);/, "a held update lands only in a panel, once it is free");
  // Issue #1359: Check an event's parts and the whole-file answer. `partNode` is only ever an element the server marked
  // `data-event-check-part`, and `fileAnswer` is bound once, to the form's `[data-triggers-file-answer]`; each takes the server's
  // answer (a string, checked) or, for a part, the markup the page drew in it.
  assert.equal((CONSOLE_SCRIPT.match(/\bpartNode\.innerHTML/g) ?? []).length, 1);
  assert.match(CONSOLE_SCRIPT, /var checkPartNodes = checkResult \? \[\] : document\.querySelectorAll\("\[data-event-check-part\]"\);/);
  assert.deepEqual(CONSOLE_SCRIPT.match(/setPart\([^)]*\)/g), ["setPart(partNode, markup)", "setPart(checkParts[name].node, checkParts[name].first)", "setPart(checkParts[named].node, given[named])"]);
  assert.deepEqual(CONSOLE_SCRIPT.match(/\bfileAnswer\s*=(?!=)/g), ["fileAnswer ="]);
  assert.match(CONSOLE_SCRIPT, /var fileAnswer = fileForm\.querySelector\("\[data-triggers-file-answer\]"\);/);
  assert.match(CONSOLE_SCRIPT, /else if \(\(r\.status === 200 \|\| r\.status === 400\) && r\.body && typeof r\.body\.html === "string"\) \{\n\s+fileAnswer\.innerHTML = r\.body\.html;/);
});

// ---- the table ------------------------------------------------------------------------------------------------------

test("the client-state table: every row's test is in this file, each state once", () => {
  const source = readFileSync(new URL(import.meta.url), "utf8");
  const names = new Set(Object.values(T));
  for (const row of CLIENT_STATES) {
    assert.ok(names.has(row.reached), `${row.card} ${row.state}: reached by a test this file names`);
    assert.ok(LEDGER_CARDS.includes(row.card), row.card);
  }
  for (const [key, name] of Object.entries(T)) assert.ok(source.includes(`stateTest(T.${key},`), `${name}: a test here`);
  const keys = CLIENT_STATES.map((r) => `${r.card} ${r.state}`);
  assert.equal(new Set(keys).size, keys.length, "each state listed once");
  assert.ok(Object.values(T).every((name) => CLIENT_STATES.some((r) => r.reached === name)), "and every test reaches a listed state");
});

test("the client-state table holds every state element of the ConfirmStates, LiveStates and WorkSignIn ledgers", () => {
  const dir = new URL("./fixtures/console-ledger/", import.meta.url);
  for (const card of LEDGER_CARDS) {
    const file = new URL(`${card}.json`, dir);
    assert.ok(existsSync(file), `admin/test/fixtures/console-ledger/${card}.json exists (one ledger per design card)`);
    const ledger = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(ledger.card, card);
    const script = (e) => e.source === "admin/src/console/script.mjs#CONSOLE_SCRIPT";
    for (const el of ledger.elements.filter((e) => e.kind === "state" && (!SCRIPT_STATES_ONLY.includes(card) || script(e)))) {
      assert.ok(CLIENT_STATES.some((r) => r.card === card && r.state === el.el), `${card}: the state "${el.el}" is in helpers/client-states.mjs with the test that reaches it`);
    }
    // A card whose ledger also files server-drawn states: each of its rows here is one of its script's states, never a golden's.
    if (SCRIPT_STATES_ONLY.includes(card)) for (const row of CLIENT_STATES.filter((r) => r.card === card)) assert.ok(ledger.elements.some((e) => e.kind === "state" && e.el === row.state && script(e)), `${card}: ${row.state} is a state of its script`);
  }
});

test("a refusal reads properly under its field and in the bar: one stop, and nothing changed said once", async () => {
  const real = planTriggerAdd({ params: { kind: "label", flow: "triage", labels: ["pi"], maxCostUsd: "1" }, paths: { triggersPath: "triggers.json" }, env: { PI_BACKENDS: "local" }, tool: "this form", surface: "console" }).refusal;
  assert.ok(real.endsWith("never by a tool."), real);
  const form = configUi.actForm("trigger-add", { fields: configUi.area("trigger", "Add tool fields (JSON)", { type: "json", required: true }), label: "Preview the JSON add" });
  const w = boot(String(page({ title: "Configuration", name: "config", body: shellHtml("config", { session: OPERATOR, data: { now: NOW }, query: {}, theme: null }, html`<section id="p-trigger-add" data-panel>${form}</section>`) })));
  const drawn = w.document.querySelector('form[data-action="trigger-add"]');
  const box = drawn.querySelector('[name="trigger"]');
  const line = async (refusal) => {
    box.value = '{"kind":"label"}';
    w.submit(drawn);
    await w.fetch.open("/api/act/trigger-add/preview").answer(400, { refusal });
    return drawn.querySelector('[data-field-error="trigger"]').textContent;
  };
  for (const [what, refusal, reads] of [
    ["its own stop", real, `${real} Nothing was changed.`],
    ["a loader's sentence, which has none", "trigger row 2: run.maxTurns must be at least 1 in triggers.json", "trigger row 2: run.maxTurns must be at least 1 in triggers.json. Nothing was changed."],
    ["its own stop and its own saying", "this trigger does not take x. Nothing was changed.", "this trigger does not take x. Nothing was changed."],
    ["its own saying and no stop", "trigger row 1 is not one this can change; nothing was changed", "trigger row 1 is not one this can change; nothing was changed."],
    ["another way of saying it", "trigger row 1: nothing was written", "trigger row 1: nothing was written."],
  ]) {
    assert.equal(await line(refusal), reads, what);
    assert.equal(refusalLine(refusal), reads, `${what}: the server's copy of the rule, which the Refusals card draws`);
  }
  // A refusal that names no field goes on the form's own line, and reads as the field line does.
  const formLine = async (refusal) => {
    box.value = '{"kind":"label"}';
    w.submit(drawn);
    await w.fetch.open("/api/act/trigger-add/preview").answer(400, { refusal });
    const under = drawn.querySelector("[data-form-error]");
    assert.equal(under.hidden, false, refusal);
    return under.textContent;
  };
  for (const refusal of ["that will not do", "that will not do. Nothing was changed.", "that will not do; nothing was written"]) assert.equal(await formLine(refusal), refusalLine(refusal), refusal);
  // The script takes the bar's own expression, so the two cannot come to disagree on what says nothing changed.
  assert.ok(CONSOLE_SCRIPT.includes(SAYS_NOTHING_CHANGED.source));
  const bar = String(refusalHtml({ where: "preview", sentence: real, status: 400 })).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
  assert.ok(bar.includes(`${real[0].toUpperCase()}${real.slice(1)} Nothing was changed.`), bar);
  assert.doesNotMatch(bar, /\.\./);
});

stateTest("inline configuration errors keep unique stable associations across two row forms", async () => {
  const forms = [0,1].map(index => configUi.actForm("pause-window-edit", {hidden:[["index",index,"int"]],fields:configUi.field("scope","Scope"),label:`Preview row ${index+1}`}));
  const markup = String(page({title:"Configuration",name:"config",body:shellHtml("config",{session:OPERATOR,data:{now:NOW},query:{},theme:null},html`<section id="p-wdfc-xwin" data-panel>${forms}</section>`)}));
  const w=boot(markup);
  const rowForms=w.document.querySelectorAll('form[data-action="pause-window-edit"]');
  const controls=rowForms.map(f=>f.querySelector('[name="scope"]'));
  const ids=[];
  for(let i=0;i<2;i++) {
    w.submit(rowForms[i]);
    await w.fetch.open("/api/act/pause-window-edit/preview").answer(400,{refusal:`scope is invalid on row ${i+1}`});
    ids.push(controls[i].getAttribute("aria-describedby"));
    assert.equal(controls[i].getAttribute("aria-invalid"),"true");
    assert.ok(controls[i].closest(".field").classList.contains("field--err"),"the refused control gets the kit error treatment");
    assert.match(w.document.getElementById(ids[i]).textContent,new RegExp(`row ${i+1}`));
    assert.ok(rowForms[i].contains(w.document.getElementById(ids[i])),"the association stays in its own form");
  }
  assert.notEqual(ids[0],ids[1],"two failed forms never share an error id");
  w.submit(rowForms[0]);
  await w.fetch.open("/api/act/pause-window-edit/preview").answer(400,{refusal:"scope is still invalid on row 1"});
  assert.equal(controls[0].getAttribute("aria-describedby"),ids[0],"the same slot keeps its id on a later refusal");
  assert.match(w.document.getElementById(ids[1]).textContent,/row 2/,"another form's retained error stays associated");
  controls[0].value = "github:acme/web";
  w.submit(rowForms[0]);
  await w.fetch.open("/api/act/pause-window-edit/preview").answer(200,{unchanged:true,html:String(unchangedBarHtml({summary:"The scope is already set"}))});
  assert.ok(!controls[0].closest(".field").classList.contains("field--err"),"a corrected preview clears the old error treatment");
  assert.equal(controls[0].getAttribute("aria-invalid"),null);
  assert.equal(controls[0].getAttribute("aria-describedby"),null);
  assert.ok(controls[1].closest(".field").classList.contains("field--err"),"another form retains its own error treatment");

});

stateTest("a provider refusal marks and focuses the active provider, never the hidden cron id", async () => {
  const { triggerAdd } = await import("../src/console/panels/trigger.mjs");
  const { planTriggerAdd } = await import("../src/write-plans.mjs");
  const view={role:"operator",readOnly:false,data:{triggerEditor:{forges:["github"],backends:[{name:"local",serves:{liveTranscript:"yes",steering:"yes",recovery:"yes",sandboxShell:"yes"}}],defaults:{backend:"local"}}}};
  const markup=String(page({title:"Add a trigger",name:"trigger-add",body:shellHtml("trigger-add",{session:OPERATOR,data:{now:NOW},query:{},theme:null},html`<section id="p-trigger-add" data-panel>${triggerAdd(view)}</section>`)}));
  const w=boot(markup),form=w.document.querySelector('form[data-structured="trigger"]');
  const provider=form.querySelector('[name="provider"]'),hiddenId=form.querySelector('[data-trigger-kind="cron"] [name="id"]');
  form.querySelector('[name="flow"]').value="triage";
  provider.value="bad provider";
  assert.equal(form.querySelector('[name="kind"]').value,"label");
  assert.ok(hiddenId.closest("fieldset").disabled,"the cron fields are inactive for a label trigger");
  const refusal=planTriggerAdd({params:{kind:"label",flow:"triage",labels:["pi"],provider:provider.value},paths:{triggersPath:"triggers.json"},env:{PI_BACKENDS:"local"}}).refusal;
  assert.match(refusal,/provider/);
  w.submit(form);
  await w.fetch.open("/api/act/trigger-add/preview").answer(400,{refusal});
  assert.ok(w.document.activeElement===provider,"keyboard focus reaches the active invalid provider");
  assert.equal(provider.getAttribute("aria-invalid"),"true");
  assert.ok(provider.closest(".field").classList.contains("field--err"));
  assert.equal(hiddenId.getAttribute("aria-invalid"),null);
  assert.ok(!hiddenId.closest(".field").classList.contains("field--err"));
  assert.equal(hiddenId.closest(".field").querySelector("[data-field-error]").hidden,true);
  provider.value="anthropic";
  w.submit(form);
  await w.fetch.open("/api/act/trigger-add/preview").answer(200,{unchanged:true,html:String(unchangedBarHtml({summary:"The trigger is already configured"}))});
  assert.equal(provider.getAttribute("aria-invalid"),null);
  assert.equal(provider.getAttribute("aria-describedby"),null);
  assert.ok(!provider.closest(".field").classList.contains("field--err"));
  assert.equal(hiddenId.getAttribute("aria-invalid"),null,"correcting provider never marks the inactive id");
  const { Event } = await import("./helpers/script-dom.mjs");
  const kind=form.querySelector('[name="kind"]');
  for (const option of kind.querySelectorAll("option")) option.liveSelected = option.value === "cron";
  kind.dispatchEvent(new Event("change",{bubbles:true}));
  assert.ok(!hiddenId.closest("fieldset").disabled,"the scheduler id is now active and visible");
  hiddenId.value="nightly";
  provider.value="bad provider";
  const cronRefusal=planTriggerAdd({params:{kind:"cron",id:"nightly",pattern:"0 3 * * *",folder:"repository",flow:"triage",task:"Review",provider:provider.value},paths:{triggersPath:"triggers.json"},env:{PI_BACKENDS:"local"}}).refusal;
  assert.match(cronRefusal,/run\.provider/);assert.match(cronRefusal,/provider id/);
  w.submit(form);
  await w.fetch.open("/api/act/trigger-add/preview").answer(400,{refusal:cronRefusal});
  assert.ok(w.document.activeElement===provider,"an explicit run.provider address wins over the generic id noun");
  assert.equal(provider.getAttribute("aria-invalid"),"true");
  assert.ok(provider.closest(".field").classList.contains("field--err"));
  assert.equal(hiddenId.getAttribute("aria-invalid"),null,"the active scheduler id is not the invalid provider id");
  assert.ok(!hiddenId.closest(".field").classList.contains("field--err"));
  assert.equal(hiddenId.closest(".field").querySelector("[data-field-error]").hidden,true);

});


const bootSetup = async () => boot(await setupGolden({ state: "idle" }), { url: "/setup", timers: fakeTimers(NOW) });
const bootProviderKeys = async ({ live = false } = {}) => {
  let markup = await CONFIGURATION_DRAW["connections-provider-multiple.operator"]();
  // Connections is non-live. This opt-in drives the shared stream-end cleanup over the real editor markup,
  // independently of navigation/sign-out, which use that same cleanup on its actual route.
  if (live) markup = markup.replace(/(<body\b[^>]*)(>)/, '$1 data-live="connections"$2');
  return boot(markup, { url: "/settings/connections", timers: fakeTimers(NOW) });
};
function pickProviderControl(control, value) {
  const options = control.querySelectorAll("option");
  assert.ok(options.some(option => option.value === value && !option.disabled), `a selectable option names ${value}`);
  for (const option of options) option.liveSelected = option.value === value;
  control.dispatchEvent(new Event("change", { bubbles: true }));
}
function keyMode(w, mode) {
  const form = w.document.querySelector("form[data-provider-key-form]");
  pickProviderControl(form.querySelector("[data-provider-key-mode]"), mode);
  return form;
}
async function setupPreview(w, action) {
  w.submit(formOf(w, action));
  await w.fetch.open(`/api/act/${action}/preview`).answer(200, { ok: true, ticket: "private-ticket", action, html: bar({ title: "Host setup", expiresAt: NOW + 60000 }) });
}

stateTest("setup live refresh arms the replaced controls so a real preview can reach Confirm", async () => {
  const w = await bootSetup();
  const original = w.document.getElementById("p-wsuc-rest").innerHTML;
  w.streams[0].emit("panel", { id: "p-wsuc-rest", html: original });
  const form = formOf(w, "setup-worker-install");
  assert.ok(form);
  assert.equal(form.querySelector("button").disabled, false);
  // A form to fill in is drawn disabled for a browser without the script, and armed again in every panel the stream replaces.
  const filled = w.document.getElementById("p-wsuc-rest");
  w.streams[0].emit("panel", { id: "p-wsuc-rest", html: filled.innerHTML.replace("<fieldset data-config-controls>", "<fieldset data-config-controls disabled>") });
  const fields = w.document.getElementById("p-wsuc-rest").querySelectorAll("[data-config-controls]");
  assert.ok(fields.length > 0);
  for (const set of fields) assert.equal(set.disabled, false);
  await setupPreview(w, "setup-worker-install");
  slotOf(w).querySelector("[data-confirm]").click();
  assert.equal(calls(w, "/api/act/setup-worker-install/confirm").length, 1);
});

stateTest("provider key input clears before preview and neither Preview again nor cancellation replays it", async () => {
  const w = await bootProviderKeys();
  const form = formOf(w, "setup-provider-key");
  const key = form.querySelector('[name="value"]');
  key.value = "synthetic-test-private-key";
  w.submit(form);
  assert.equal(key.value, "");
  const sent = w.fetch.open("/api/act/setup-provider-key/preview");
  assert.equal(sent.body.value, "synthetic-test-private-key");
  await sent.answer(200, { ok: true, ticket: "key-ticket", action: "setup-provider-key", html: bar({ expiresAt: NOW + 60000 }) });
  slotOf(w).querySelector("[data-cancel]").click();
  assert.deepEqual(w.fetch.open("/api/act/setup-provider-key/cancel").body, { ticket: "key-ticket" });
  assert.equal(slotOf(w).innerHTML.includes("synthetic-test-private-key"), false);
  w.submit(form);
  assert.equal(calls(w, "/api/act/setup-provider-key/preview")[1].body.value, undefined);
});

stateTest("a late private preview is cancelled after its slot closes, and a key ticket expires proactively", async () => {
  const late = await bootProviderKeys();
  late.submit(formOf(late, "setup-provider-key"));
  const pending = late.fetch.open("/api/act/setup-provider-key/preview");
  assert.equal(pending.init.signal.aborted, false);
  slotOf(late).querySelector("[data-cancel]").click();
  assert.equal(pending.init.signal.aborted, true, "Cancel interrupts the host planner even before a ticket exists");
  await pending.answer(200, { ok: true, ticket: "late-key", html: bar() });
  assert.deepEqual(late.fetch.open("/api/act/setup-provider-key/cancel").body, { ticket: "late-key" });
  const expiry = await bootProviderKeys();
  await setupPreview(expiry, "setup-provider-key");
  expiry.tick(60000);
  assert.deepEqual(expiry.fetch.open("/api/act/setup-provider-key/cancel").body, { ticket: "private-ticket" });
  assert.equal(slotOf(expiry).querySelector("[data-confirm]").disabled, true);
});

stateTest("unsubmitted provider key input is discarded on provider and mode changes without sending it", async () => {
  const w = await bootProviderKeys(), form = w.document.querySelector("form[data-provider-key-form]");
  const provider = form.querySelector('[name="provider"]'), key = form.querySelector('[name="value"]');
  w.type(key, "synthetic-unsent-provider-key");
  pickProviderControl(provider, "openai");
  assert.equal(key.value, "");
  assert.equal(provider.value, "openai");
  assert.equal(form.querySelector('[data-provider-context="openai"]').hidden, false);
  assert.equal(form.querySelector('[data-provider-context="anthropic"]').hidden, true);
  w.type(key, "synthetic-unsent-replacement-key");
  keyMode(w, "replace");
  assert.equal(key.value, "");
  assert.equal(form.getAttribute("data-action"), "setup-provider-key-replace");
  assert.equal(text(form.querySelector("[data-provider-key-submit]")), "Preview replacing key");
  assert.equal(form.querySelector("[data-provider-key-mode]").getAttribute("name"), null);
  assert.equal(w.fetch.calls.length, 0, "changing either selector never previews or sends an unsubmitted secret");
});

for (const mode of ["add", "replace"]) for (const ending of ["pagehide", "session", "signout"]) stateTest(`${mode} key: ${ending} invalidates an in-flight preview and cancels its late ticket`, async () => {
  const w = await bootProviderKeys({ live: ending === "session" }), form = keyMode(w, mode);
  const action = mode === "replace" ? "setup-provider-key-replace" : "setup-provider-key";
  const key = form.querySelector('[name="value"]');
  w.type(key, "synthetic-ending-private-key");
  w.submit(form);
  const pending = w.fetch.open(`/api/act/${action}/preview`);
  assert.equal(pending.body.value, "synthetic-ending-private-key");
  assert.equal(pending.init.signal.aborted, false);
  if (ending === "pagehide") w.windowEvent("pagehide", { persisted: true });
  if (ending === "session") w.streams[0].emit("end", { ended: "revoked" });
  if (ending === "signout") w.document.getElementById("logout").click();
  assert.equal(pending.init.signal.aborted, true, "leaving interrupts the in-flight private planner");
  // Delivering despite abort is deliberate: a racing server reply must still be cancelled, never resurrected.
  await pending.answer(200, { ok: true, ticket: "late-ending-ticket", action, html: bar({ expiresAt: NOW + 60000 }) });
  assert.deepEqual(w.fetch.open(`/api/act/${action}/cancel`).body, { ticket: "late-ending-ticket" });
  assert.equal(slotOf(w).hidden, true);
  assert.equal(slotOf(w).querySelector("[data-confirm]").disabled, true);
  assert.equal(key.value, "");
  assert.equal(slotOf(w).innerHTML.includes("synthetic-ending-private-key"), false);
  assert.equal(calls(w, `/api/act/${action}/confirm`).length, 0);
});

for (const mode of ["add", "replace"]) for (const selection of ["provider", "mode"]) stateTest(`${mode} key: changing ${selection} aborts pending planning and disposes even an adversarial late ticket`, async () => {
  const w = await bootProviderKeys(), form = keyMode(w, mode);
  const action = mode === "replace" ? "setup-provider-key-replace" : "setup-provider-key";
  w.type(form.querySelector('[name="value"]'), "synthetic-selection-private-key");
  w.submit(form);
  const pending = w.fetch.open(`/api/act/${action}/preview`);
  assert.equal(pending.init.signal.aborted, false);
  if (selection === "provider") pickProviderControl(form.querySelector('[name="provider"]'), "openai");
  else keyMode(w, mode === "replace" ? "add" : "replace");
  assert.equal(pending.init.signal.aborted, true);
  await pending.answer(200, { ok: true, ticket: "late-selection-ticket", action, html: bar({ expiresAt: NOW + 60000 }) });
  assert.deepEqual(w.fetch.open(`/api/act/${action}/cancel`).body, { ticket: "late-selection-ticket" });
  assert.equal(slotOf(w).hidden, true);
  assert.equal(slotOf(w).querySelector("[data-confirm]").disabled, true);
  assert.equal(form.querySelector('[name="value"]').value, "");
  assert.equal(calls(w, `/api/act/${action}/confirm`).length, 0);
});

stateTest("back-forward cache restoration reloads after private input was discarded, ordinary pageshow does not", async () => {
  const w = await bootProviderKeys(), form = keyMode(w, "replace"), key = form.querySelector('[name="value"]');
  w.type(key, "synthetic-bfcache-private-key");
  w.windowEvent("pageshow", { persisted: false });
  assert.equal(w.location.reloads, 0);
  assert.equal(key.value, "synthetic-bfcache-private-key");
  w.windowEvent("pagehide", { persisted: true });
  assert.equal(key.value, "");
  w.windowEvent("pageshow", { persisted: true });
  assert.equal(w.location.reloads, 1);
  assert.equal(w.fetch.calls.length, 0, "a discarded, unsubmitted key never becomes a request");
});

stateTest("a page leaving for the back-forward cache closes its live stream, so its slot is free again; a restore still reloads (#1188)", () => {
  // Chrome keeps a page it may restore, and a stream request still in flight as it left stayed open on the server,
  // holding one of the token's live-stream slots (4) until the browser let the page go: a quick reader met 429 on the
  // next page, and so did the sandbox browser check. The page closes its stream as it leaves, cached or not.
  for (const persisted of [true, false]) {
    const w = boot(fleetPage());
    const [es] = w.streams;
    assert.equal(es.closed, false);
    w.windowEvent("pagehide", { persisted });
    assert.equal(es.closed, true, `persisted: ${persisted}`);
    w.windowEvent("pageshow", { persisted });
    assert.equal(w.location.reloads, persisted ? 1 : 0, "a restored page loads again, with a stream of its own");
    assert.equal(w.streams.length, 1, "nothing reopens the closed one");
  }
});

stateTest("Replace key requires fresh input after Preview again and proactively disposes an expired private ticket", async () => {
  const w = await bootProviderKeys(), form = keyMode(w, "replace"), key = form.querySelector('[name="value"]');
  w.type(key, "synthetic-replace-replay-key");
  w.submit(form);
  await w.fetch.open("/api/act/setup-provider-key-replace/preview").answer(200, { ok: true, ticket: "replace-ticket", html: bar({ expiresAt: NOW + 60000 }) });
  assert.equal(key.value, "");
  slotOf(w).querySelector("[data-confirm]").click();
  const expired = "this confirmation has expired. Preview the change again and confirm the new preview";
  await w.fetch.open("/api/act/setup-provider-key-replace/confirm").answer(409, { error: expired, html: String(refusalHtml({ where: "confirm", sentence: expired, status: 409 })) });
  slotOf(w).querySelector("[data-again]").click();
  const attempts = calls(w, "/api/act/setup-provider-key-replace/preview");
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].body.value, "synthetic-replace-replay-key");
  assert.equal(attempts[1].body.value, undefined, "Preview again cannot retrieve the old private value");
  assert.equal(slotOf(w).innerHTML.includes("synthetic-replace-replay-key"), false);
  const expiry = await bootProviderKeys();
  keyMode(expiry, "replace");
  await setupPreview(expiry, "setup-provider-key-replace");
  expiry.tick(60000);
  assert.deepEqual(expiry.fetch.open("/api/act/setup-provider-key-replace/cancel").body, { ticket: "private-ticket" });
  assert.equal(slotOf(expiry).querySelector("[data-confirm]").disabled, true);
});

// Issue #1293: a viewer's invitation is made on Access, which is not a live page: the marker drives the shared
// stream-end cleanup over its real markup, as Connections' provider keys do.
const bootAccess = async () => boot((await DEVICES_DRAW["devices-invite.operator"]()).replace(/(<body\b[^>]*)(>)/, '$1 data-live="devices"$2'), { url: "/settings/access", timers: fakeTimers(NOW) });

stateTest("viewer invitation stays in the initiating slot, disappears on expiry or session end, and rejects external addresses", async () => {
  const href = `/login/code#${"v".repeat(43)}&invite=1`;
  for (const ending of ["expiry", "session", "close", "back"]) {
    const w = await bootAccess();
    await setupPreview(w, "setup-viewer-add");
    slotOf(w).querySelector("[data-confirm]").click();
    await w.fetch.open("/api/act/setup-viewer-add/confirm").answer(200, { ok: true, invitation: { href, expiresAt: NOW + 24 * 3600000, name: "guest" } });
    const privateBox = w.document.querySelector("[data-setup-invitation]");
    assert.ok(privateBox);
    assert.equal(text(privateBox.querySelector("code")), `http://127.0.0.1:4790${href}`);
    assert.equal(w.location.reloads, 0);
    assert.match(text(slotOf(w).querySelector("[data-slot-message]")), /^Send this link to guest yourself. It works once, until \d/);
    assert.equal(text(slotOf(w).querySelector("[data-slot-title]")), "The link for guest");
    assert.equal(slotOf(w).querySelector("[data-confirm]").hidden, true, "there is nothing left to confirm");
    assert.equal(text(slotOf(w).querySelector("[data-cancel]")), "Done");
    if (ending === "expiry") { w.tick(60000); assert.ok(w.document.querySelector("[data-setup-invitation]"), "a minute later it still works"); w.tick(24 * 3600000); }
    if (ending === "session") w.streams[0].emit("end", { reason: "revoked" });
    if (ending === "close") { slotOf(w).querySelector("[data-cancel]").click(); assert.equal(w.location.reloads, 1, "and Access names the invitation now"); }
    if (ending === "back") {
      const revoke = w.document.querySelector("[data-setup-revoke]");
      assert.ok(revoke);
      w.submit(revoke);
      assert.deepEqual(w.fetch.open("/api/act/setup-viewer-withdraw/preview").body, { name: "guest" });
      await w.fetch.open("/api/act/setup-viewer-withdraw/preview").answer(200, { ok: true, ticket: "revoke-ticket", html: bar({ title: "Take back the invitation of guest" }) });
      slotOf(w).querySelector("[data-confirm]").click();
      assert.deepEqual(w.fetch.open("/api/act/setup-viewer-withdraw/confirm").body, { ticket: "revoke-ticket" });
    }
    assert.equal(w.document.body.textContent.includes(href), false, ending);
  }
  const w = await bootAccess();
  await setupPreview(w, "setup-viewer-add");
  slotOf(w).querySelector("[data-confirm]").click();
  await w.fetch.open("/api/act/setup-viewer-add/confirm").answer(200, { ok: true, invitation: { href: `https://foreign.invalid${href}` } });
  assert.equal(w.document.querySelector("[data-setup-invitation]"), null);
  assert.equal(w.document.body.textContent.includes("foreign.invalid"), false);
});

// Issue #1734: a chat app that opens a link to draw a preview of it must use nothing up, so the page looks and its button alone signs in.
stateTest("an invitation's page says who invites, keeps its address until the button, and only the button uses the link", async () => {
  const code = "v".repeat(43);
  const open = () => boot(String(loginCodePage()), { url: `/login/code#${code}&invite=1`, timers: fakeTimers(NOW) });
  const state = (w) => [...w.document.querySelectorAll("[data-link-state]")].filter((el) => !el.hidden).map((el) => el.getAttribute("data-link-state"));
  const w = open();
  assert.deepEqual(calls(w, "/login/look").map((c) => c.body), [{ code }]);
  assert.equal(calls(w, "/login/code").length, 0);
  await w.fetch.open("/login/look").answer(200, { name: "lee", by: "<b>ops</b>", until: "2026-10-15T12:00:00.000Z" });
  assert.deepEqual(state(w), ["invited"]);
  assert.match(text(w.document.querySelector('[data-link-state="invited"]')), /<b>ops<\/b> invites you to look along.*Come in as lee/);
  w.tick(3600000);
  assert.equal(calls(w, "/login/code").length, 0, "nothing is used while nobody presses");
  const come = w.document.querySelector("[data-invite-in]");
  come.click();
  come.click();
  assert.deepEqual(calls(w, "/login/code").map((c) => c.body), [{ code }], "once");
  await w.fetch.open("/login/code").answer(401, { error: "used", link: "used" });
  assert.deepEqual(state(w), ["invite-late"]);
  assert.doesNotMatch(text(w.document.querySelector('[data-link-state="invite-late"]')), /pi-dispatch|60 seconds/, "no command of a host they have never seen");
  // Held back by the limiter: the link was not tried, so the button works again.
  const held = open();
  await held.fetch.open("/login/look").answer(200, { name: "lee", by: null, until: "2026-10-15T12:00:00.000Z" });
  assert.match(text(held.document.querySelector('[data-link-state="invited"]')), /Someone invites you/);
  held.document.querySelector("[data-invite-in]").click();
  await held.fetch.open("/login/code").answer(429, { error: "wait" });
  assert.deepEqual([state(held), held.document.querySelector("[data-invite-in]").disabled], [["invited"], false]);
  const late = open();
  await late.fetch.open("/login/look").answer(401, { error: "used", link: "used" });
  assert.deepEqual(state(late), ["invite-late"]);
  // No answer: it looks again by itself, and still uses nothing.
  const dark = open();
  await dark.fetch.open("/login/look").fail();
  dark.tick(2000);
  await dark.fetch.open("/login/look").answer(200, { name: "lee", by: "ops", until: "2026-10-15T12:00:00.000Z" });
  assert.deepEqual([state(dark), calls(dark, "/login/code").length], [["invited"], 0]);
});

// Issue #1265: Create on GitHub's answer carries the address of GitHub's form, for the confirming person alone.
stateTest("Create on GitHub: the form's address becomes a link in the slot that opens a new tab, with no opener or referrer; any other address shows none", async () => {
  const open = `http://127.0.0.1:41234/start/${"D".repeat(43)}`;
  const w = await boot(await setupGolden({ state: "github-none" }), { url: "/setup", timers: fakeTimers(NOW) });
  w.submit(formOf(w, "github-app-create"));
  await w.fetch.open("/api/act/github-app-create/preview").answer(200, { ok: true, ticket: "gh-ticket", action: "github-app-create", html: bar({ title: "Create the GitHub App" }) });
  slotOf(w).querySelector("[data-confirm]").click();
  await w.fetch.open("/api/act/github-app-create/confirm").answer(200, { ok: true, state: "applied", githubApp: { id: "c".repeat(32), open, expiresAt: NOW + 600000 } });
  const link = w.document.querySelector("[data-github-app-open] a");
  assert.ok(link, "the link is in the slot");
  assert.equal(link.getAttribute("href"), open);
  assert.equal(link.getAttribute("target"), "_blank");
  assert.equal(link.getAttribute("rel"), "noopener noreferrer");
  assert.equal(text(link), "Open GitHub's form");
  assert.equal(w.location.reloads, 0, "a reload would lose the only copy of the address");
  for (const bad of ["https://evil.example/start/x", `http://127.0.0.1:41234/start/${"D".repeat(42)}`, `javascript:alert(1)//http://127.0.0.1:1/start/${"D".repeat(43)}`]) {
    const v = await boot(await setupGolden({ state: "github-none" }), { url: "/setup", timers: fakeTimers(NOW) });
    v.submit(formOf(v, "github-app-create"));
    await v.fetch.open("/api/act/github-app-create/preview").answer(200, { ok: true, ticket: "gh-ticket", action: "github-app-create", html: bar({ title: "Create the GitHub App" }) });
    slotOf(v).querySelector("[data-confirm]").click();
    await v.fetch.open("/api/act/github-app-create/confirm").answer(200, { ok: true, state: "applied", githubApp: { id: "c".repeat(32), open: bad, expiresAt: NOW + 600000 } });
    assert.equal(v.document.querySelector("[data-github-app-open]"), null, bad);
  }
});

// Issue #1293 (PR 5, INT-HOST-SEAL-KEY): a host's secret under Settings (issue #1362), write-only, as a provider key is.
const bootSecret = async () => boot(await SETTINGS_DRAW["settings-defaults-secret.operator"](), { url: "/settings/defaults?change=WEBHOOK_SECRET", timers: fakeTimers(NOW) });
// Issue #1362: a scoped limit and a pause window as the one row their actions take.
test("a limit's and a window's boxes are sent as one row: an emptied one takes that limit off, a blank one of a new row is not sent", async () => {
  const sent = async (state, action, change) => {
    const w = boot(await SETTINGS_DRAW[state](), { url: "/settings", timers: fakeTimers(NOW) });
    const form = w.document.querySelector(`form[data-action="${action}"]`);
    assert.ok(form, state);
    change((name, value) => w.type(form.querySelector(`[name="${name}"]`), value));
    w.submit(form);
    return calls(w, `/api/act/${action}/preview`)[0].body;
  };
  const edit = await sent("settings-defaults-limit.operator", "limit-edit", (type) => { type("day", "7"); type("week", ""); type("dayUsd", "12.50"); });
  assert.deepEqual([edit.index, edit.limit.day, edit.limit.week, edit.limit.dayUsd], [0, 7, null, "12.50"]);
  assert.deepEqual(Object.keys(edit).sort(), ["index", "limit"]);
  const added = await sent("settings-defaults-window-add.operator", "pause-window-add", (type) => { type("scope", "acme/web"); type("from", "22:00"); type("to", "06:00"); });
  assert.equal(added.scope, "acme/web");
  assert.deepEqual([added.from, added.to, "index" in added], ["22:00", "06:00", false]);
  for (const value of Object.values(added)) assert.ok(value !== "" && value !== null, JSON.stringify(added));
  const window = await sent("settings-defaults-window.operator", "pause-window-edit", (type) => type("to", "07:00"));
  assert.deepEqual([window.index, window.to], [0, "07:00"]);
});

const secretForm = (w, key = "WEBHOOK_SECRET") => w.document.querySelectorAll("form[data-secret-form]").find((f) => f.querySelector('input[name="key"]')?.getAttribute("value") === key);

stateTest("a host's secret: its field is cleared as it is sent, Preview again cannot send it twice, a mode change drops it, and an expired ticket is cancelled", async () => {
  const w = await bootSecret();
  const form = secretForm(w);
  assert.ok(form, "the WEBHOOK_SECRET row has its write-only form");
  const action = form.getAttribute("data-action");
  assert.ok(["host-secret-add", "host-secret-replace"].includes(action));
  const value = form.querySelector('[name="value"]');
  assert.equal(value.getAttribute("type"), "password");
  w.type(value, "synthetic-webhook-secret");
  w.submit(form);
  const first = w.fetch.open(`/api/act/${action}/preview`);
  assert.equal(first.body.value, "synthetic-webhook-secret");
  assert.equal(value.value, "", "cleared as it is sent");
  await first.answer(200, { ok: true, ticket: "secret-ticket", html: bar({ title: "Set the secret", expiresAt: NOW + 60000 }) });
  slotOf(w).querySelector("[data-confirm]").click();
  const expired = "this confirmation has expired. Preview the change again and confirm the new preview";
  await w.fetch.open(`/api/act/${action}/confirm`).answer(409, { error: expired, html: String(refusalHtml({ where: "confirm", sentence: expired, status: 409 })) });
  slotOf(w).querySelector("[data-again]").click();
  const attempts = calls(w, `/api/act/${action}/preview`);
  assert.equal(attempts.length, 2);
  assert.equal(attempts[1].body.value, undefined, "Preview again never has the value");
  assert.equal(slotOf(w).innerHTML.includes("synthetic-webhook-secret"), false);
  // Add and Replace are two actions: changing the mode retargets the form and drops what was typed.
  const other = action === "host-secret-add" ? "replace" : "add";
  w.type(value, "typed-then-dropped");
  pickProviderControl(form.querySelector("[data-secret-mode]"), other);
  assert.equal(form.getAttribute("data-action"), `host-secret-${other}`);
  assert.equal(value.value, "");
  assert.equal(text(form.querySelector("[data-secret-label]")), other === "replace" ? "Preview replacing it" : "Preview adding it");
  // A ticket left to expire is cancelled at the server, so its private input goes at once.
  const expiry = await bootSecret();
  const f = secretForm(expiry);
  expiry.type(f.querySelector('[name="value"]'), "expiring-secret");
  expiry.submit(f);
  await expiry.fetch.open(`/api/act/${f.getAttribute("data-action")}/preview`).answer(200, { ok: true, ticket: "expiring-ticket", html: bar({ expiresAt: NOW + 60000 }) });
  expiry.tick(60000);
  assert.deepEqual(expiry.fetch.open(`/api/act/${f.getAttribute("data-action")}/cancel`).body, { ticket: "expiring-ticket" });
  // Leaving the page clears a value typed and not sent.
  const away = await bootSecret();
  const typed = secretForm(away).querySelector('[name="value"]');
  away.type(typed, "never-sent");
  away.windowEvent("pagehide", { persisted: false });
  assert.equal(typed.value, "");
});

stateTest("Generate secret: the value the confirm answers is shown once in the slot with Copy, never reloaded away, and gone on expiry, close and leaving the page", async () => {
  const value = "9f".repeat(32);
  for (const ending of ["expiry", "close", "pagehide"]) {
    const w = await bootSecret();
    const form = w.document.querySelectorAll('form[data-action="host-webhook-secret"]').find((f) => f.querySelector('input[name="key"]')?.getAttribute("value") === "WEBHOOK_SECRET");
    assert.ok(form);
    w.submit(form);
    await w.fetch.open("/api/act/host-webhook-secret/preview").answer(200, { ok: true, ticket: "gen-ticket", html: bar({ title: "Generate WEBHOOK_SECRET on mini1" }) });
    slotOf(w).querySelector("[data-confirm]").click();
    await w.fetch.open("/api/act/host-webhook-secret/confirm").answer(200, { ok: true, secretShown: { host: "mini1", key: "WEBHOOK_SECRET", forge: "GitHub", value } });
    const box = w.document.querySelector("[data-secret-shown]");
    assert.ok(box, ending);
    assert.equal(text(box.querySelector("code")), value);
    assert.ok(box.querySelector("[data-copy]"), "with Copy");
    assert.match(text(slotOf(w)), /WEBHOOK_SECRET is written\. Copy it now and paste it into GitHub's webhook form for this receiver: it is shown only here, once, and never again\./);
    assert.equal(w.location.reloads, 0, "never reloaded away");
    if (ending === "expiry") w.tick(5 * 60 * 1000);
    if (ending === "close") slotOf(w).querySelector("[data-cancel]").click();
    if (ending === "pagehide") w.windowEvent("pagehide", { persisted: false });
    assert.equal(w.document.body.textContent.includes(value), false, ending);
  }
  // A partial or unknown answer that may have written it: its words of what is known lead, then the value once; a refusal
  // without one draws its bar as any refusal does (#1293 PR 5 review).
  const said = "Whether mini1 wrote WEBHOOK_SECRET is not known: mini1's worker did not answer in time; the request expires two minutes after it was asked.";
  const partial = await bootSecret();
  partial.submit(partial.document.querySelector('form[data-action="host-webhook-secret"]'));
  await partial.fetch.open("/api/act/host-webhook-secret/preview").answer(200, { ok: true, ticket: "gen-ticket", html: bar() });
  slotOf(partial).querySelector("[data-confirm]").click();
  await partial.fetch.open("/api/act/host-webhook-secret/confirm").answer(409, { error: said, html: String(refusalHtml({ where: "confirm", sentence: said, status: 409, state: "partial" })), secretShown: { host: "mini1", key: "WEBHOOK_SECRET", forge: "GitHub", value, written: "maybe" } });
  assert.equal(text(partial.document.querySelector("[data-secret-shown] code")), value);
  assert.ok(text(slotOf(partial)).includes(`${said} Copy it now: it is shown only here, once, and never again.`), text(slotOf(partial)));
  partial.windowEvent("pagehide", { persisted: false });
  assert.equal(partial.document.body.textContent.includes(value), false);
  // A value of another shape is never drawn.
  const w = await bootSecret();
  w.submit(w.document.querySelector('form[data-action="host-webhook-secret"]'));
  await w.fetch.open("/api/act/host-webhook-secret/preview").answer(200, { ok: true, ticket: "gen-ticket", html: bar() });
  slotOf(w).querySelector("[data-confirm]").click();
  await w.fetch.open("/api/act/host-webhook-secret/confirm").answer(200, { ok: true, secretShown: { value: "<img src=x>" } });
  assert.equal(w.document.querySelector("[data-secret-shown]"), null);
  assert.equal(w.document.body.textContent.includes("<img"), false);
});

// Issue #849, part 5: the Remember choice on the sign-in form, and the offer a fresh sign-in sees once.

test("the Remember choice starts ticked (issue #882), and is posted only while it is ticked", async () => {
  const page = String(loginPage({ remember: true }));
  assert.match(page, /<input type="checkbox" name="remember" checked>/, "drawn ticked");
  assert.doesNotMatch(String(loginPage()), /name="remember"/, "drawn only where the console would remember");
  const w = boot(page, { url: "/login" });
  const input = w.document.getElementById("token");
  input.value = "tok-1";
  w.submit(w.document.getElementById("login-form"));
  assert.deepEqual(calls(w, "/login").at(-1).body, { token: "tok-1", remember: true });
  await w.fetch.open("/login").answer(401, { error: "that token is not valid for this console" });
  w.document.querySelector('input[name="remember"]').checked = false;
  input.value = "tok-2";
  w.submit(w.document.getElementById("login-form"));
  assert.deepEqual(calls(w, "/login").at(-1).body, { token: "tok-2" }, "unticked by the person: an ordinary sign-in");
});

// Issue #882: Sign in on this computer, approved in a window on the host.

test("sign in on this computer: one request, its match code shown, a wait on its id until the window answers, then the page it came for (#882)", async () => {
  const w = boot(String(loginPage({ approve: true, next: "/runs" })), { url: "/login?next=%2Fruns" });
  const form = w.document.getElementById("approve-form");
  const wait = w.document.getElementById("approve-wait");
  assert.ok(form && wait, "drawn where the console can show a window");
  assert.equal(wait.hidden, true, "nothing to wait for yet");
  w.submit(form);
  assert.deepEqual(calls(w, "/login/approve").at(-1).body, {}, "nothing is sent but the ask");
  await w.fetch.open("/login/approve").answer(202, { request: "r".repeat(43), match: "AB2C", waitSec: 60 });
  assert.equal(wait.hidden, false);
  assert.equal(wait.querySelector("[data-approve-match]").textContent, "AB2C", "the code the window shows too");
  w.timers.tick(APPROVE_POLL_MS);
  assert.deepEqual(calls(w, "/login/approve/wait").at(-1).body, { request: "r".repeat(43), next: "/runs" });
  await w.fetch.open("/login/approve/wait").answer(202, { state: "pending" });
  assert.equal(calls(w, "/login/approve/wait").length, 1, "asked again only after the poll interval");
  w.timers.tick(APPROVE_POLL_MS);
  assert.equal(calls(w, "/login/approve/wait").length, 2);
  await w.fetch.open("/login/approve/wait").answer(200, { ok: true, name: "alice", role: "operator", next: "/runs", remembered: true });
  assert.deepEqual(w.location.assigned, ["/runs"]);
});

test("sign in on this computer, refused: a denied or unanswered window, one already waiting, and no window here each show their own notice (#882)", async () => {
  const denied = boot(String(loginPage({ approve: true })), { url: "/login" });
  denied.submit(denied.document.getElementById("approve-form"));
  await denied.fetch.open("/login/approve").answer(202, { request: "r".repeat(43), match: "AB2C" });
  denied.timers.tick(APPROVE_POLL_MS);
  await denied.fetch.open("/login/approve/wait").answer(401, { error: "this computer denied the sign-in", state: "deny" });
  assert.deepEqual(notices(denied), ["denied"]);
  assert.equal(denied.document.getElementById("approve-wait").hidden, true, "no longer waiting");
  assert.deepEqual(denied.location.assigned, []);
  for (const [status, notice] of [[409, "busy"], [404, "nodialog"], [429, "rate"]]) {
    const w = boot(String(loginPage({ approve: true })), { url: "/login" });
    w.submit(w.document.getElementById("approve-form"));
    await w.fetch.open("/login/approve").answer(status, { error: "refused" });
    assert.deepEqual(notices(w), [notice], String(status));
  }
  // Where the console cannot show a window, the page draws no button at all.
  assert.equal(boot(String(loginPage({})), { url: "/login" }).document.getElementById("approve-form"), null);
});

// Issue #882: the Sign-in code field.

stateTest(T.code, async () => {
  const w = boot(String(loginPage({ remember: true, next: "/runs" })), { url: "/login?next=%2Fruns" });
  const field = w.document.getElementById("signin-code");
  field.value = "k7qx-9m2d";
  w.submit(w.document.getElementById("code-form"));
  assert.deepEqual(calls(w, "/login/typed-code").at(-1).body, { code: "k7qx-9m2d", next: "/runs" }, "as typed: the server reads it the forgiving way, and no Remember box: a code remembers by itself");
  assert.equal(field.value, "", "out of the field at once");
  assert.equal(calls(w, "/login").length, 0, "the token's route is not asked");
  await w.fetch.open("/login/typed-code").answer(200, { ok: true, next: "/runs", remembered: true });
  assert.deepEqual(w.location.assigned, ["/runs"]);
});

stateTest(T.codeRefused, async () => {
  const w = boot(String(loginPage({ remember: true })), { url: "/login" });
  w.document.getElementById("signin-code").value = "AAAA-AAAA";
  w.submit(w.document.getElementById("code-form"));
  await w.fetch.open("/login/typed-code").answer(401, { error: "that sign-in code is used, expired or unknown", link: "used" });
  assert.deepEqual(notices(w), ["code"]);
  assert.equal(text(w.document.querySelector('[data-notice="code"] .banner__t')), SIGN_IN_NOTICES.code.title);
  w.document.getElementById("signin-code").value = "BBBB-BBBB";
  w.submit(w.document.getElementById("code-form"));
  await w.fetch.open("/login/typed-code").answer(429, { error: "too many sign-in attempts; wait a minute and try again" });
  assert.deepEqual(notices(w), ["rate"]);
  // Literal, not the table read back.
  assert.deepEqual(NOTICE_OF_STATUS["/login/typed-code"], { 401: "code", 429: "rate", 503: "tokens", 500: "audit" });
  assert.equal(w.location.assigned.length, 0);
});

function offerPage() {
  const ctx = { session: OPERATOR, readOnly: false, data: { parkedCount: 0, now: NOW }, query: {}, theme: null, flash: null, maxStreams: 4, offer: true };
  const body = shellHtml("fleet", ctx, html`<section id="p-fleet-state" data-panel><h2>Fleet</h2></section>`);
  return String(page({ title: "pi-dispatch console: Fleet", name: "fleet", body, live: null, query: "" }));
}

test("the offer: hidden until the script shows it, Not now hides it, and Remember asks as this page's person and reloads on 200", async () => {
  const markup = offerPage();
  assert.match(markup, /<div data-remember-offer hidden>/, "drawn hidden: only the script can act on it");
  assert.doesNotMatch(markup.slice(markup.indexOf("data-remember-offer") - 200, markup.indexOf("data-remember-offer")), /data-panel/, "never inside a panel");
  const dismissed = boot(markup, { url: "/fleet" });
  const offer = dismissed.document.querySelector("[data-remember-offer]");
  assert.equal(offer.hasAttribute("hidden"), false, "shown");
  offer.querySelector("[data-remember-no]").click();
  assert.equal(offer.hasAttribute("hidden"), true, "Not now hides it");
  assert.equal(calls(dismissed, "/api/device/remember").length, 0);
  const yes = boot(markup, { url: "/fleet" });
  yes.document.querySelector("[data-remember-yes]").click();
  const sent = calls(yes, "/api/device/remember");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.headers[PERSON_HEADER], "ops.operator", "as the page's person");
  await yes.fetch.open("/api/device/remember").answer(200, { ok: true, remembered: true });
  assert.equal(yes.location.reloads, 1);
  const refused = boot(markup, { url: "/fleet" });
  const box = refused.document.querySelector("[data-remember-offer]");
  box.querySelector("[data-remember-yes]").click();
  await refused.fetch.open("/api/device/remember").answer(403, { error: "this sign-in is too old to be remembered; sign in again and remember it then" });
  assert.equal(text(box.querySelector(".banner__s")), "This sign-in is too old to be remembered; sign in again and remember it then.", "the console's reason, as a sentence");
  assert.equal(text(box.querySelector(".banner__t")), "This browser was not remembered");
  assert.equal(box.querySelector("[data-remember-yes]").hasAttribute("hidden"), true, "nothing left to press");
  assert.equal(refused.location.reloads ?? 0, 0);
});

test("a notice flash is drawn as its own banner, never a done banner's Changed by", () => {
  const ctx = { session: OPERATOR, readOnly: false, data: { parkedCount: 0, now: NOW }, query: {}, theme: null, maxStreams: 4, flash: { notice: true, status: "attention", summary: "This browser was not remembered", body: "You are signed in for this session only." } };
  const drawn = String(shellHtml("fleet", ctx, html`<section id="p-fleet-state" data-panel></section>`));
  assert.match(drawn, /class="banner tone-attention"[^]*This browser was not remembered[^]*You are signed in for this session only\./);
  assert.doesNotMatch(drawn, /Changed by/);
  const quiet = String(shellHtml("fleet", { ...ctx, flash: { ...ctx.flash, status: "idle", summary: "This browser no longer remembers rob" } }, html``));
  assert.match(quiet, /class="banner tone-idle"/);
});

test("the offer: one press sends one request, and an answer that never comes says so", async () => {
  const markup = offerPage();
  const w = boot(markup, { url: "/fleet" });
  const yes = w.document.querySelector("[data-remember-yes]");
  yes.click();
  yes.click();
  assert.equal(calls(w, "/api/device/remember").length, 1, "a second press while the first is out sends nothing");
  await w.fetch.open("/api/device/remember").fail();
  assert.equal(text(w.document.querySelector("[data-remember-offer] .banner__s")), "The console did not answer, so this browser is not remembered. Try again.");
});

test("a sign-in retried after the network failed keeps the Remember choice it was sent with", async () => {
  const w = boot(String(loginPage({ remember: true })), { url: "/login" });
  w.document.querySelector('input[name="remember"]').checked = true;
  w.document.getElementById("token").value = "tok-1";
  w.submit(w.document.getElementById("login-form"));
  await w.fetch.open("/login").fail();
  w.document.querySelector('input[name="remember"]').checked = false;
  w.tick(RETRY_MS);
  assert.deepEqual(calls(w, "/login").map((c) => c.body), [{ token: "tok-1", remember: true }, { token: "tok-1", remember: true }]);
});

test("unticking the box before trying again sends the next attempt without remember", async () => {
  const w = boot(String(loginPage({ remember: true })), { url: "/login" });
  const box = w.document.querySelector('input[name="remember"]');
  box.checked = true;
  w.document.getElementById("token").value = "tok-1";
  w.submit(w.document.getElementById("login-form"));
  await w.fetch.open("/login").answer(401, { error: "that token is not valid for this console" });
  box.checked = false;
  w.document.getElementById("token").value = "tok-2";
  w.submit(w.document.getElementById("login-form"));
  assert.deepEqual(calls(w, "/login").map((c) => c.body), [{ token: "tok-1", remember: true }, { token: "tok-2" }]);
});

// Issue #1293 (PR 6b): a subscription's sign-in on the host that owns it, followed in the connection's box.
stateTest("a sign-in on its owner host: the confirm's session followed in the connection's box, its link opened in a new tab, its answer posted once and cleared, its cancel posted", async () => {
  const SESSION = "5e".repeat(16);
  const markup = readFileSync(new URL("./fixtures/console/panels/connections-sign-in-soon.operator.html", import.meta.url), "utf8");
  const w = await boot(markup, { url: "/settings/connections/subscriptions/sign-in?host=mini2&connection=claude-own", timers: fakeTimers(NOW) });
  // On load the box asks whether this person already runs a sign-in of the connection (a reload picks it up again).
  await w.fetch.open("/api/host/login?host=mini2&connection=claude-own").answer(200, { none: true });
  w.submit(formOf(w, "host-auth-login"));
  assert.deepEqual(w.fetch.open("/api/act/host-auth-login/preview").body, { host: "mini2", connection: "claude-own" });
  await w.fetch.open("/api/act/host-auth-login/preview").answer(200, { ok: true, ticket: "login-ticket", action: "host-auth-login", html: bar({ title: "Sign in claude-own on mini2" }) });
  slotOf(w).querySelector("[data-confirm]").click();
  await w.fetch.open("/api/act/host-auth-login/confirm").answer(200, { ok: true, action: "host-auth-login", host: "mini2", connection: "claude-own", loginSession: SESSION, change: { summary: "Started" } });
  assert.equal(w.reloads ?? 0, 0, "never reloaded away from the session");
  const live = w.document.querySelector("[data-host-login-live]"), box = w.document.querySelector("[data-host-login-box]");
  assert.equal(live.hidden, false);
  await w.fetch.open(`/api/host/login?host=mini2&session=${SESSION}`).answer(200, { session: SESSION, host: "mini2", connection: "claude-own", state: "running", frames: [{ t: "link", url: "https://claude.ai/oauth/authorize?x=1" }, { t: "code", code: "ABCD-1234" }], ask: { n: 1, t: "ask", kind: "text", hint: "callback-url" }, outcome: null });
  const link = live.querySelector("a");
  assert.equal(text(link), "Open the provider's sign-in page");
  assert.equal(link.href ?? link.getAttribute("href"), "https://claude.ai/oauth/authorize?x=1");
  assert.equal(link.target ?? link.getAttribute("target"), "_blank", "in a new tab");
  assert.match(text(live), /Type this code there: ABCD-1234/);
  assert.match(text(box), /Paste the whole address the browser ended on, the page on 127\.0\.0\.1 that did not load/);
  const input = box.querySelector("input[data-host-login-answer]");
  w.type(input, "http://localhost:1455/auth/callback?code=client-canary");
  w.submit(box.querySelector("form.lgn-in__ask"));
  const answer = w.fetch.open("/api/host/login/answer");
  assert.deepEqual(answer.body, { host: "mini2", session: SESSION, ask: 1, text: "http://localhost:1455/auth/callback?code=client-canary" });
  assert.equal(input.value, "", "cleared as it is sent");
  await answer.answer(200, { ok: true });
  await w.fetch.open(`/api/host/login?host=mini2&session=${SESSION}`).answer(200, { session: SESSION, state: "running", frames: [{ t: "link", url: "https://claude.ai/oauth/authorize?x=1" }], ask: null, outcome: null });
  assert.equal(text(box).includes("client-canary"), false, "the answer is never shown back");
  box.querySelectorAll("button").find((b) => text(b) === "Cancel the sign-in").click();
  assert.deepEqual(w.fetch.open("/api/host/login/cancel").body, { host: "mini2", session: SESSION });
  await w.fetch.open("/api/host/login/cancel").answer(200, { ok: true });
  await w.fetch.open(`/api/host/login?host=mini2&session=${SESSION}`).answer(200, { session: SESSION, state: "failed", frames: [], ask: null, outcome: { t: "failed", code: "auth-login-cancelled" } });
  assert.match(text(box), /Not signed in: You stopped it\. ?Nothing changed: the sign-in it had stays until it ends\./);
});

stateTest("a usage read says the windows it read in the slot", async () => {
  const markup = readFileSync(new URL("./fixtures/console/panels/connections-subscription.operator.html", import.meta.url), "utf8");
  const w = await boot(markup, { url: "/settings/connections/subscriptions", timers: fakeTimers(NOW) });
  // A usage read says the windows it read in the slot.
  w.submit(formOf(w, "host-auth-usage"));
  await w.fetch.open("/api/act/host-auth-usage/preview").answer(200, { ok: true, ticket: "usage-ticket", action: "host-auth-usage", html: bar({ title: "Read claude-work's usage on mini1" }) });
  slotOf(w).querySelector("[data-confirm]").click();
  await w.fetch.open("/api/act/host-auth-usage/confirm").answer(200, { ok: true, action: "host-auth-usage", usageLine: "mini1 read claude-work's usage: five-hour window 42% used. Its quota is available.", change: { summary: "Read" } });
  assert.match(text(slotOf(w)), /mini1 read claude-work's usage: five-hour window 42% used\./);
});

stateTest("issue #1264: a sign-in to an MCP server in its own box: the site in the link, the vendor's app asked for, its secret hidden and cleared, and a failure in words", async () => {
  const SESSION = "7a".repeat(16);
  const markup = readFileSync(new URL("./fixtures/console/panels/connections-mcp-sign-in.operator.html", import.meta.url), "utf8");
  const w = await boot(markup, { url: "/settings/connections/mcp", timers: fakeTimers(NOW) });
  await w.fetch.open("/api/host/login?host=mini1&connection=notion&op=mcp-login").answer(200, { none: true });
  // The servers that wait for a person have their button on top, and this one, signed in, has its own behind a line (issue #1717).
  const again = w.document.querySelectorAll('form[data-action="host-mcp-login"]').find((f) => f.querySelector('input[name="server"]').value === "notion");
  w.submit(again);
  assert.deepEqual(w.fetch.open("/api/act/host-mcp-login/preview").body, { host: "mini1", server: "notion" });
  await w.fetch.open("/api/act/host-mcp-login/preview").answer(200, { ok: true, ticket: "login-ticket", action: "host-mcp-login", html: bar({ title: "Sign in to notion on mini1" }) });
  slotOf(w).querySelector("[data-confirm]").click();
  await w.fetch.open("/api/act/host-mcp-login/confirm").answer(200, { ok: true, action: "host-mcp-login", host: "mini1", connection: "notion", loginOp: "mcp-login", loginSession: SESSION, change: { summary: "Started" } });
  const live = w.document.querySelector('[data-mcp-server="notion"] [data-host-login-live]');
  assert.equal(live.hidden, false, "followed in its own server's box");
  assert.ok(w.document.getElementById("p-wmcc-each").hasAttribute("data-part-open"), "and the part it stands in opens");
  const at = `/api/host/login?host=mini1&session=${SESSION}`;
  const running = (more) => ({ session: SESSION, host: "mini1", connection: "notion", state: "running", frames: [], ask: null, outcome: null, ...more });
  await w.fetch.open(at).answer(200, running({ frames: [{ t: "notice", id: "mcp-own-client" }], ask: { n: 1, t: "ask", kind: "text", hint: "client-id" } }));
  assert.match(text(live), /takes only an OAuth app you create there\. Give it the return address http:\/\/127\.0\.0\.1:47264\/callback/);
  assert.match(text(live), /Client id of the app you made/);
  assert.notEqual(live.querySelector("input").getAttribute("type"), "password");
  const focused = () => { const el = w.document.activeElement; return el ? [el.tagName, live.contains(el)] : null; };
  assert.deepEqual(focused(), ["INPUT", true], "the person goes on where they are asked");
  w.type(live.querySelector("input"), "client-1");
  w.submit(live.querySelector("form"));
  await w.fetch.open("/api/host/login/answer").answer(409, { error: "refused-canary" });
  const asking = running({ frames: [{ t: "notice", id: "mcp-own-client" }], ask: { n: 1, t: "ask", kind: "text", hint: "client-id" } });
  await w.fetch.open(at).answer(200, asking);
  assert.match(text(live), /refused-canary/);
  w.timers.tick(2000);
  await w.fetch.open(at).answer(200, asking);
  assert.match(text(live), /refused-canary/, "still there at the next read");
  w.type(live.querySelector("input"), "client-1");
  w.submit(live.querySelector("form"));
  await w.fetch.open("/api/host/login/answer").answer(200, { ok: true });
  await w.fetch.open(at).answer(200, running({ ask: { n: 2, t: "ask", kind: "text", hint: "client-secret" } }));
  const secret = live.querySelector("input");
  assert.equal(secret.getAttribute("type"), "password", "never shown as it is typed");
  assert.deepEqual(focused(), ["INPUT", true]);
  assert.doesNotMatch(text(live), /refused-canary/, "gone once an answer went through");
  assert.match(text(live), /Client secret of that app, or a single - if it has none/);
  w.type(secret, "secret-client-canary");
  w.submit(live.querySelector("form"));
  assert.equal(secret.value, "", "cleared as it is sent");
  await w.fetch.open("/api/host/login/answer").answer(200, { ok: true });
  await w.fetch.open(at).answer(200, running({ frames: [{ t: "link", url: "https://mcp.notion.com/authorize?x=1" }], ask: { n: 3, t: "ask", kind: "text", hint: "callback-url" } }));
  assert.equal(text(live.querySelector("a")), "Open the sign-in page at mcp.notion.com");
  assert.deepEqual(focused(), ["A", true], "the page to open comes before the address to paste");
  const pasting = running({ frames: [{ t: "link", url: "https://mcp.notion.com/authorize?x=1" }], ask: { n: 3, t: "ask", kind: "text", hint: "callback-url" } });
  w.type(live.querySelector("input"), "not an address");
  w.submit(live.querySelector("form"));
  await w.fetch.open("/api/host/login/answer").answer(409, { error: "paste-refused" });
  await w.fetch.open(at).answer(200, pasting);
  assert.match(text(live), /paste-refused/);
  assert.deepEqual(focused(), ["INPUT", true], "a refused address is pasted again, the page needs no second opening");
  assert.match(text(live), /In a browser on mini1 itself nothing needs pasting: this page finishes by itself\./);
  assert.equal(text(live).includes("secret-client-canary"), false);
  live.querySelectorAll("button").find((b) => text(b) === "Cancel the sign-in").click();
  await w.fetch.open("/api/host/login/cancel").answer(200, { ok: true });
  await w.fetch.open(at).answer(200, running({ state: "failed", outcome: { t: "failed", code: "mcp-auth-token-too-short" } }));
  assert.match(text(live), /Not signed in: the vendor's tokens last under 10 minutes, too short to keep a job on\./);
});

stateTest("issue #1397: Google's notice in a sign-in box is the worker's fixed words and terms link, before the provider's page, and an unreviewed notice shows nothing", async () => {
  const { LOGIN_NOTICES } = await import("@edgehero/pi-dispatch/auth-login-frames");
  const SESSION = "6f".repeat(16);
  const markup = readFileSync(new URL("./fixtures/console/panels/connections-sign-in-soon.operator.html", import.meta.url), "utf8");
  const w = await boot(markup, { url: "/settings/connections/subscriptions/sign-in?host=mini2&connection=claude-own", timers: fakeTimers(NOW) });
  await w.fetch.open("/api/host/login?host=mini2&connection=claude-own").answer(200, { none: true });
  w.submit(formOf(w, "host-auth-login"));
  await w.fetch.open("/api/act/host-auth-login/preview").answer(200, { ok: true, ticket: "login-ticket", action: "host-auth-login", html: bar({ title: "Sign in claude-own on mini2" }) });
  slotOf(w).querySelector("[data-confirm]").click();
  await w.fetch.open("/api/act/host-auth-login/confirm").answer(200, { ok: true, action: "host-auth-login", host: "mini2", connection: "claude-own", loginSession: SESSION, change: { summary: "Started" } });
  const live = w.document.querySelector("[data-host-login-live]"), box = w.document.querySelector("[data-host-login-box]");
  await w.fetch.open(`/api/host/login?host=mini2&session=${SESSION}`).answer(200, { session: SESSION, host: "mini2", connection: "claude-own", state: "running", frames: [{ t: "notice", id: "google-unpaid-services", text: "frame-text-canary" }, { t: "notice", id: "unreviewed" }, { t: "link", url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=x" }], ask: null, outcome: null });
  const notice = LOGIN_NOTICES["google-unpaid-services"];
  const links = live.querySelectorAll("a");
  assert.equal(links.length, 2, "the terms and the sign-in page, nothing for the unreviewed notice");
  assert.equal(text(links[0]), notice.label);
  assert.equal(links[0].href ?? links[0].getAttribute("href"), "https://ai.google.dev/gemini-api/terms#unpaid-services");
  assert.equal(links[0].target ?? links[0].getAttribute("target"), "_blank");
  assert.equal(links[0].rel ?? links[0].getAttribute("rel"), "noopener noreferrer");
  assert.equal(links[1].href ?? links[1].getAttribute("href"), "https://accounts.google.com/o/oauth2/v2/auth?client_id=x");
  assert.ok(text(live).indexOf(notice.text) >= 0 && text(live).indexOf(notice.text) < text(live).indexOf("Open the provider's sign-in page"), "the notice first");
  assert.equal(text(live).includes("frame-text-canary"), false, "never the frame's own words");
});

stateTest("issue #1756: Start begins a sign-in at the press where nothing is lost by it, its steps fill as it goes, and what it ended as is said with what to do next", async () => {
  const SESSION = "5f".repeat(16), at = `/api/host/login?host=mini2&session=${SESSION}`;
  const markup = readFileSync(new URL("./fixtures/console/panels/connections-sign-in-soon.operator.html", import.meta.url), "utf8");
  const begun = async (page = markup) => {
    const w = await boot(page, { url: "/settings/connections/subscriptions/sign-in?host=mini2&connection=claude-own", timers: fakeTimers(NOW) });
    await w.fetch.open("/api/host/login?host=mini2&connection=claude-own").answer(200, { none: true });
    w.submit(formOf(w, "host-auth-login"));
    await w.fetch.open("/api/act/host-auth-login/preview").answer(200, { ok: true, ticket: "t", action: "host-auth-login", atOnce: true, html: bar({ title: "Sign in" }) });
    await w.fetch.open("/api/act/host-auth-login/confirm").answer(200, { ok: true, action: "host-auth-login", host: "mini2", connection: "claude-own", loginSession: SESSION, change: { summary: "Started" } });
    return { w, of: (part) => w.document.querySelector(`[data-host-login-${part}]`) };
  };
  const ask = { n: 1, t: "ask", kind: "text", hint: "code" }, running = { session: SESSION, state: "running", frames: [{ t: "link", url: "https://claude.ai/oauth/authorize?x=1" }], ask, outcome: null };
  const good = await begun();
  assert.equal(good.of("start").hidden, false, "until it runs");
  await good.w.fetch.open(at).answer(200, running);
  assert.equal(good.of("start").hidden, true, "nothing to start twice");
  assert.match(text(good.of("live")), /Open the provider's sign-in page/); assert.match(text(good.of("ask")), /Paste the code the provider shows/); assert.match(text(good.of("end")), /Cancel the sign-in/);
  assert.equal(good.of("done").hidden, true);
  good.w.type(good.of("ask").querySelector("input"), "the-code"); good.w.submit(good.of("ask").querySelector("form"));
  await good.w.fetch.open("/api/host/login/answer").answer(200, { ok: true });
  await good.w.fetch.open(at).answer(200, { ...running, state: "done", ask: null, outcome: { t: "done", state: "connected" }, until: "signed in until 8 Jan, expected" });
  assert.equal(text(good.of("live")).trim(), "", "an address of a sign-in that ended opens nothing");
  assert.equal(good.of("done").hidden, false); assert.equal(good.of("start").hidden, true); assert.match(text(good.of("done")), /Claude, own is signed in until 8 Jan, expected.*went on the whole time/);
  assert.ok(good.w.document.activeElement === good.of("done").querySelector("[tabindex]"), "and is read out");
  for (const [code, words, add] of [["auth-account-changed", /Not signed in: That is another account\. ?Nothing changed: the sign-in it had stays until it ends\./, true], ["auth-login-timeout", /It took too long\. Start again/, false], ["auth-binding-changed", /^\s*Not signed in: The login was taken out, signed out or changed while you signed in\.\s*$/, false], ["auth-of-a-later-release", /The sign-in on mini2 ended: auth-of-a-later-release\. ?Nothing changed/, false]]) {
    const bad = await begun();
    await bad.w.fetch.open(at).answer(200, { ...running, state: "failed", ask: null, outcome: { t: "failed", code } });
    assert.equal(text(bad.of("live")).trim(), "", code);
    assert.match(text(bad.of("end")), words, code); assert.equal(bad.of("start").hidden, false, "it can be started again"); assert.equal(bad.of("done").hidden, true);
    const link = bad.of("end").querySelector("a");
    assert.equal(link === null ? null : link.href ?? link.getAttribute("href"), add ? "/settings/connections/subscriptions#p-wlgc-add" : null, code);
  }
  // A machine of an earlier release logs the login out first, so there nothing says that it kept what it had.
  const older = markup.replace(/ data-keeps(?:="[^"]*")?/, ""); assert.notEqual(older, markup);
  const gone = await begun(older);
  await gone.w.fetch.open(at).answer(200, { ...running, state: "failed", ask: null, outcome: { t: "failed", code: "auth-login-timeout" } });
  assert.match(text(gone.of("end")), /It took too long/); assert.doesNotMatch(text(gone.of("end")), /Nothing changed/);
});

stateTest("issue #1870: a machine's sign-in to an agent starts at the press, asks for the code and then the plan, and says what came of it in words", async () => {
  const SESSION = "6e".repeat(16), at = `/api/host/login?host=mini2&session=${SESSION}`, mine = "/api/host/login?host=mini2&connection=antigravity&op=agent-login";
  const markup = readFileSync(new URL("./fixtures/console/panels/connections-sign-in-antigravity.operator.html", import.meta.url), "utf8");
  const begun = async () => {
    const w = await boot(markup, { url: "/settings/connections/subscriptions/sign-in?host=mini2&agent=antigravity", timers: fakeTimers(NOW) });
    await w.fetch.open(mine).answer(200, { none: true });
    w.submit(formOf(w, "host-agent-login"));
    assert.deepEqual(w.fetch.open("/api/act/host-agent-login/preview").body, { host: "mini2", agent: "antigravity" });
    await w.fetch.open("/api/act/host-agent-login/preview").answer(200, { ok: true, ticket: "t", action: "host-agent-login", atOnce: true, html: bar({ title: "Sign in" }) });
    await w.fetch.open("/api/act/host-agent-login/confirm").answer(200, { ok: true, action: "host-agent-login", host: "mini2", connection: "antigravity", loginOp: "agent-login", loginSession: SESSION, change: { summary: "Started" } });
    return { w, of: (part) => w.document.querySelector(`[data-host-login-${part}]`) };
  };
  const running = (more) => ({ session: SESSION, host: "mini2", connection: "antigravity", state: "running", frames: [], ask: null, outcome: null, ...more }), link = { t: "link", url: "https://accounts.google.com/o/oauth2/auth?x=1" };
  const good = await begun();
  await good.w.fetch.open(at).answer(200, running({ frames: [{ t: "notice", id: "agent-image" }] }));
  assert.match(text(good.of("live")), /makes? .*image/i, "why nothing is asked yet"); assert.equal(good.of("start").hidden, true);
  await good.w.timers.tick(2_000);
  await good.w.fetch.open(at).answer(200, running({ frames: [{ t: "notice", id: "agent-image" }, link], ask: { n: 1, t: "ask", kind: "text", hint: "code" } }));
  assert.match(text(good.of("ask")), /Paste the code the provider shows/);
  good.w.type(good.of("ask").querySelector("input"), "4/the-code"); good.w.submit(good.of("ask").querySelector("form"));
  assert.deepEqual(good.w.fetch.open("/api/host/login/answer").body, { host: "mini2", session: SESSION, ask: 1, text: "4/the-code" });
  await good.w.fetch.open("/api/host/login/answer").answer(200, { ok: true });
  await good.w.fetch.open(at).answer(200, running({ frames: [link], ask: { n: 2, t: "ask", kind: "select", options: [{ n: 1, label: "Google AI Ultra" }, { n: 2, label: "Acme Workspace" }] } }));
  assert.match(text(good.of("ask")), /Which plan do the jobs use\?.*Google AI Ultra.*Acme Workspace/); assert.ok(!text(good.w.document.body).includes("the-code"));
  good.w.submit(good.of("ask").querySelector("form"));
  await good.w.fetch.open("/api/host/login/answer").answer(200, { ok: true });
  await good.w.fetch.open(at).answer(200, running({ state: "done", outcome: { t: "done", state: "connected" } }));
  assert.match(text(good.of("end")), /^\s*Signed in to Antigravity for the jobs of mini2\.\s*$/); assert.equal(good.of("done").hidden, false); assert.match(text(good.of("done")), /mini2 can run jobs with Antigravity/);
  for (const [code, words] of [["agent-auth-refused", /^\s*Not signed in: Google did not take the code\. Start again for a new one\.\s*$/], ["auth-login-cancelled", /Not signed in: You stopped it\./], ["agent-auth-image-older", /Pull the newer one first, on Updates/]]) {
    const bad = await begun();
    await bad.w.fetch.open(at).answer(200, running({ state: "failed", outcome: { t: "failed", code } }));
    assert.match(text(bad.of("end")), words, code); assert.equal(bad.of("start").hidden, false, "it can be started again"); assert.equal(bad.of("done").hidden, true);
  }
});

stateTest("issue #1756: a refused answer is read out beside its box, and a sign-in the console no longer keeps can be started again", async () => {
  const SESSION = "4f".repeat(16), at = `/api/host/login?host=mini2&session=${SESSION}`;
  const markup = readFileSync(new URL("./fixtures/console/panels/connections-sign-in-soon.operator.html", import.meta.url), "utf8");
  for (const status of [401, 404, 409]) {
    const w = await boot(markup, { url: "/settings/connections/subscriptions/sign-in?host=mini2&connection=claude-own", timers: fakeTimers(NOW) }), of = (part) => w.document.querySelector(`[data-host-login-${part}]`);
    const running = { session: SESSION, state: "running", frames: [], ask: { n: 1, t: "ask", kind: "text", hint: "code" }, outcome: null };
    await w.fetch.open("/api/host/login?host=mini2&connection=claude-own").answer(200, running);
    const input = of("ask").querySelector("input"); w.type(input, "x"); w.submit(of("ask").querySelector("form"));
    await w.fetch.open("/api/host/login/answer").answer(409, { error: "It asks that no more." });
    await w.fetch.open(at).answer(200, running);
    const refused = of("ask").querySelector("[role=alert]"); assert.equal(text(refused), "It asks that no more."); assert.equal(of("ask").querySelector("input").getAttribute("aria-describedby"), refused.id);
    assert.equal(of("start").hidden, true);
    of("ask").querySelector("input").focus();
    w.tick(2000); await w.fetch.open(at).answer(status, { error: "No sign-in of yours has that id on that host." });
    assert.ok(w.document.activeElement === of("live"), "who was typing is told, where the words are");
    assert.equal(of("start").hidden, false, String(status)); assert.match(text(of("live")), /No sign-in of yours/); assert.equal(text(of("ask")).trim() + text(of("end")).trim(), "", "nothing left to send or cancel");
  }
});

stateTest("a sign-in under way is picked up again after a reload, and leaving the page clears an answer typed and not sent", async () => {
  const SESSION = "6f".repeat(16);
  const markup = readFileSync(new URL("./fixtures/console/panels/connections-sign-in-soon.operator.html", import.meta.url), "utf8");
  const w = await boot(markup, { url: "/settings/connections/subscriptions/sign-in?host=mini2&connection=claude-own", timers: fakeTimers(NOW) });
  await w.fetch.open("/api/host/login?host=mini2&connection=claude-own").answer(200, { session: SESSION, state: "running", frames: [], ask: { n: 2, t: "ask", kind: "text", hint: "code" }, outcome: null });
  const live = w.document.querySelector("[data-host-login-live]"), box = w.document.querySelector("[data-host-login-box]");
  assert.match(text(box), /Paste the code the provider shows/);
  const input = box.querySelector("input[data-host-login-answer]");
  w.type(input, "typed-not-sent");
  w.windowEvent("pagehide", { persisted: false });
  assert.equal(input.value, "");
  w.tick(2000);
  assert.ok(calls(w, `/api/host/login?host=mini2&session=${SESSION}`).length >= 1, "it goes on reading the session");
});
