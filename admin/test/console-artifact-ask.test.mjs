// Issue #1192: a kept page's buttons, as the browser script takes them: the messages a framed page posts, opened or
// dropped and counted, a preview that names the page and arms Confirm a second after it arrives, and what a viewer sees.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { CONFIRM_SLOT_ID, refusalHtml } from "../src/console/confirm-view.mjs";
import { barLike } from "./helpers/preview-bar.mjs";
import { ASKED_BY_HEADER } from "../src/console/page-ask.mjs";
import { ARTIFACT_ASK_VIEWER } from "../src/console/panels/artifact.mjs";
import { ARTIFACT_DRAW } from "./helpers/artifact-goldens.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";

const NOW = Date.UTC(2026, 9, 24, 12, 0, 0);
const ASKED = "resident=triage&name=decisions.html&host=mini2";
const text = (el) => String(el?.textContent ?? "").replace(/\s+/g, " ").trim();

/** The card's page (triage's decisions.html, scripts on) drawn for `role`, the script booted over it, its frame's window. */
async function boot(role = "operator") {
  const markup = await ARTIFACT_DRAW[role === "operator" ? "artifact.operator" : "artifact.viewer"]();
  const w = runConsoleScript(CONSOLE_SCRIPT, markup, { url: `/runs/kept?${ASKED}` });
  const frame = w.document.querySelector("iframe[data-artifact-frame]");
  const source = { frame: "decisions.html" };
  frame.contentWindow = source;
  const post = (data, from = source) => w.windowEvent("message", { source: from, data });
  const dropped = () => text(w.document.querySelector("[data-artifact-dropped]"));
  return { w, frame, post, dropped };
}

test("an open goes where it names, by the console's own routes; a page of the console's list; nothing is fetched (#1192)", async () => {
  const { w, post } = await boot();
  post({ open: "run", id: "gh-03a9:r2" });
  post({ open: "resident", id: "labeler" });
  post({ open: "trigger", id: 2 });
  post({ open: "host", id: "mini2" });
  post({ open: "page", id: "spend" });
  post({ id: "parked", open: "page" });
  assert.deepEqual(w.location.assigned, ["/run?id=gh-03a9%3Ar2", "/automation/residents/labeler", "/automation/triggers/3", "/fleet/host?name=mini2", "/spend", "/parked"]);
  assert.equal(w.fetch.calls.length, 0);
});

test("anything else is dropped and counted in the strip, never acted on; a message from a window that is not the page's frame is not the page's and is ignored (#1192)", async () => {
  const { w, post, dropped } = await boot();
  const strip = w.document.querySelector("[data-artifact-dropped]");
  assert.ok(strip.hidden, "nothing said before a message is dropped");
  const junk = [
    "rerun", 42, null, [1, 2], { open: "run" }, { open: "run", id: "gh 1" }, { open: "page", id: "audit" }, { open: "trigger", id: -1 }, { open: "trigger", id: 1.5 }, { open: "trigger", id: "2" },
    { open: "resident", id: "pi-x" }, { open: "host", id: "a b" }, { open: "run", id: "gh-1", extra: 1 }, { action: "rerun" }, { action: "rerun", body: [] }, { action: "rerun", body: "x" },
    { action: "setup-provider-key", body: {} }, { action: "no-such-action", body: {} }, { action: "rerun", body: { jobId: "x".repeat(5000) } }, { open: "run", id: "gh-1", action: "rerun" },
  ];
  for (const data of junk) post(data);
  assert.equal(dropped(), `${junk.length} messages from this page dropped, never acted on: no shape the console takes, an ask while another was open, or one that nobody pressed for.`);
  assert.ok(!strip.hidden);
  post({ open: "run", id: "gh-1" }, { someone: "else" });
  assert.equal(dropped(), `${junk.length} messages from this page dropped, never acted on: no shape the console takes, an ask while another was open, or one that nobody pressed for.`, "not counted: not the page's");
  assert.deepEqual([w.location.assigned, w.fetch.calls.length], [[], 0]);
});

test("an action opens that action's own preview above the frame, naming the page in its request; Confirm is ready a second after the bar arrives; a second ask while one is open is dropped (#1192)", async () => {
  const { w, frame, post, dropped } = await boot();
  post({ action: "rerun", body: { jobId: "gh-03a9" } });
  const call = w.fetch.open("/api/act/rerun/preview");
  assert.deepEqual(call.body, { jobId: "gh-03a9" });
  assert.equal(call.init.headers[ASKED_BY_HEADER], ASKED);
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  assert.ok(!slot.hidden);
  const box = w.document.querySelector("[data-artifact-ask]");
  assert.ok(box.nextElementSibling === slot, "the slot sits right above the frame, after the page's own ask box");
  assert.ok(slot.closest("section[data-panel]") === frame.closest("section[data-panel]"), "inside the page's panel");
  assert.ok(w.document.activeElement === slot.querySelector("[data-slot-title]"), "the slot's title has the focus, the slot already in its place when focused");
  await call.answer(200, { ticket: "tk-1", action: "rerun", html: String(barLike({ title: "Re-run gh-03a9", lines: ["Asked by decisions.html"], expiresAt: NOW + 300_000, now: NOW, paid: true, confirmLabel: "Re-run" })) });
  const confirm = slot.querySelector("[data-confirm]");
  assert.equal(confirm.disabled, true, "not yet");
  w.tick(999);
  assert.equal(confirm.disabled, true, "still not");
  w.tick(1);
  assert.equal(confirm.disabled, false, "ready a second after the bar");
  post({ action: "fleet-pause", body: {} });
  assert.equal(w.fetch.calls.length, 1, "one ask at a time");
  assert.equal(dropped(), "1 message from this page dropped, never acted on: no shape the console takes, an ask while another was open, or one that nobody pressed for.");
  confirm.click();
  assert.deepEqual(w.fetch.open("/api/act/rerun/confirm").body, { ticket: "tk-1" });
});

test("a refused or unreachable preview says so in the slot, and Confirm never arms (#1192)", async () => {
  const { w, post } = await boot();
  post({ action: "rerun", body: { jobId: "gh-03a9" } });
  await w.fetch.open("/api/act/rerun/preview").answer(400, { error: "the page that asked is not named as a kept file's page" });
  w.tick(2000);
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  assert.match(text(slot), /the page that asked is not named as a kept file's page/);
  assert.ok(!slot.querySelector("[data-confirm]") || slot.querySelector("[data-confirm]").disabled);
});

test("a viewer's page asks nothing of the server: the box says what the page asked for and that only an operator can confirm; Close hides it (#1192)", async () => {
  const { w, post } = await boot("viewer");
  assert.equal(w.document.getElementById(CONFIRM_SLOT_ID), null, "a viewer's page has no slot");
  post({ action: "question-answer", body: { questionId: "q1", generation: 1, decision: "choice", choice: "fix" } });
  assert.equal(w.fetch.calls.length, 0, "nothing sent");
  const box = w.document.querySelector("[data-artifact-ask]");
  assert.ok(!box.hidden);
  assert.equal(text(box.querySelector("[data-artifact-ask-what]")), 'question-answer with {"questionId":"q1","generation":1,"decision":"choice","choice":"fix"}');
  assert.match(text(box), new RegExp(ARTIFACT_ASK_VIEWER.replace(/\./g, "\\.")));
  box.querySelector("[data-artifact-ask-close]").click();
  assert.ok(box.hidden);
});

test("Try again on a page's ask asks again as the page did, its page named, never as a form (#1192)", async () => {
  const { w, post } = await boot();
  post({ action: "rerun", body: { jobId: "gh-03a9" } });
  await w.fetch.open("/api/act/rerun/preview").answer(503, { error: "Valkey did not answer", html: String(refusalHtml({ where: "preview", sentence: "Valkey did not answer", status: 503, state: "valkey" })) });
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  const again = slot.querySelector("[data-again]");
  assert.ok(again, "the refusal offers Try again");
  again.click();
  const second = w.fetch.open("/api/act/rerun/preview");
  assert.deepEqual([second.body, second.init.headers[ASKED_BY_HEADER]], [{ jobId: "gh-03a9" }, ASKED]);
  assert.ok(slot.previousElementSibling === w.document.querySelector("[data-artifact-ask]"), "still above the frame");
});

/** An ask whose bar is up: Confirm, the frame, and a pointer, a finger or a key at them as this document hears of it. */
async function asked() {
  const { w, frame, post } = await boot();
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  frame.offsetHeight = 420;
  post({ action: "rerun", body: { jobId: "gh-03a9" } });
  const early = [frame.style.display, frame.parentNode.style.minHeight];
  await w.fetch.open("/api/act/rerun/preview").answer(200, { ticket: "tk-1", action: "rerun", html: String(barLike({ title: "Re-run gh-03a9", expiresAt: NOW + 300_000, now: NOW, paid: true, confirmLabel: "Re-run" })) });
  const confirm = slot.querySelector("[data-confirm]");
  const on = (type, more) => w.document.dispatchEvent(Object.assign(new Event(type), more));
  return {
    w, frame, slot, confirm, early,
    move: (screenX, screenY, pointerType = "mouse") => on("pointermove", { screenX, screenY, pointerType }),
    down: (pointerType = "mouse") => on("pointerdown", { pointerType }),
    // A press as a browser counts it: a key's has none.
    press: (detail = 1) => { if (!confirm.disabled) confirm.dispatchEvent(Object.assign(new Event("click", { bubbles: true }), { detail })); },
    sent: () => w.fetch.calls.filter((c) => /confirm$/.test(c.url)).length,
  };
}

test("a page is put away from the moment a bar opens until it closes, its room kept, and it is never loaded again (#1329)", async () => {
  const { w, frame, slot, early } = await asked();
  assert.deepEqual(early, ["none", "420px"], "before the preview is even back");
  assert.match(text(frame.parentNode), /This page is put away while a Confirm is open\./);
  const src = frame.getAttribute("src");
  slot.querySelector("[data-cancel]").click();
  assert.deepEqual([slot.hidden, frame.style.display, frame.parentNode.style.minHeight, w.document.querySelectorAll("[data-page-away]").length, frame.getAttribute("src")], [true, "", "", 0, src]);
});

test("a press where the page stood is not taken from a pointer that never went there, however long it waits (#1329)", async () => {
  const { w, slot, confirm, move, down, press, sent } = await asked();
  w.tick(5000);
  assert.equal(confirm.disabled, false);
  down(); press();
  assert.equal(sent(), 0);
  assert.match(text(slot), /Move the pointer, then press Confirm/);
  // The browser says a move for a pointer that stood still as what is under it changed, and a hand is never quite still.
  move(400, 500); move(400, 500); move(402, 501); move(900, 900, "touch");
  down(); press();
  assert.equal(sent(), 0);
  move(400, 540);
  down(); press();
  assert.equal(sent(), 1);
});

test("someone who keeps pressing as the page asked them to never comes to a Confirm that is ready (#1329)", async () => {
  const { w, confirm, down } = await asked();
  for (let i = 0; i < 6; i++) { w.tick(700); down(); assert.equal(confirm.disabled, true, String(i)); }
  w.tick(999);
  assert.equal(confirm.disabled, true);
  w.tick(1);
  assert.equal(confirm.disabled, false);
});

test("someone who types on after the page put itself aside never comes to a Confirm by Tab and Enter; once it is ready Tab and Enter work (#1329)", async () => {
  const { w, confirm } = await asked();
  const key = (k) => w.document.dispatchEvent(Object.assign(new Event("keydown"), { key: k }));
  for (const k of "Robert Smith") { w.tick(150); key(k); }
  w.tick(999); key("Tab");
  assert.equal(confirm.disabled, true, "Tab passes it, and begins the second again");
  w.tick(1000);
  assert.equal(confirm.disabled, false);
  key("Tab"); key("Enter");
  assert.equal(confirm.disabled, false);
  for (const k of ["CapsLock", "Insert", " ", "ArrowDown", "F5"]) key(k);
  assert.equal(confirm.disabled, false, "none of them types anything");
  confirm.focus();
  key("s");
  assert.equal(confirm.disabled, true, "typing on, slowly");
  // A browser takes the focus from a button that is shut.
  w.document.activeElement?.blur?.();
  w.tick(1000);
  assert.equal(confirm.disabled, false);
  assert.ok(w.document.activeElement === confirm, "and Confirm has it again when it is ready");
});

test("a finger, a pen or a tool that presses for someone, which nobody sees travel, presses Confirm twice; a key's press needs neither (#1329)", async () => {
  const finger = await asked();
  finger.w.tick(1000);
  finger.down("touch"); finger.press();
  assert.deepEqual([finger.sent(), finger.confirm.disabled], [0, true]);
  assert.match(text(finger.slot), /Press Confirm once more/);
  finger.w.tick(1000);
  finger.down("touch"); finger.press();
  assert.equal(finger.sent(), 1);
  for (const kind of ["pen", null]) {
    const other = await asked();
    other.w.tick(1000);
    if (kind !== null) other.down(kind);
    other.press();
    other.w.tick(1000);
    other.press();
    assert.equal(other.sent(), 1, String(kind));
  }
  const key = await asked();
  key.w.tick(1000);
  key.press(0);
  assert.equal(key.sent(), 1);
});

test("issue #1364: a card of the Assistant's arms Confirm at its second, also under the pointer: a person pressed its button", async () => {
  const { w } = await boot();
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  const matches = slot.matches.bind(slot);
  slot.matches = (sel) => (sel === ":hover" ? true : matches(sel));
  const card = w.document.createElement("div");
  for (const [k, v] of [["data-chat-ask", ""], ["data-chat-key", "a1:c1"], ["data-asked-by", ASKED]]) card.setAttribute(k, v);
  w.document.querySelector("[data-artifact-ask]").after(card);
  w.window.piDispatchAsk(card, "rerun", { jobId: "gh-03a9" });
  await w.fetch.open("/api/act/rerun/preview").answer(200, { ticket: "tk-1", action: "rerun", html: String(barLike({ title: "Re-run gh-03a9", expiresAt: NOW + 300_000, now: NOW, paid: true, confirmLabel: "Re-run" })) });
  const confirm = slot.querySelector("[data-confirm]");
  assert.equal(confirm.disabled, true, "not at once");
  w.tick(1000);
  assert.equal(confirm.disabled, false);
});

test("the frame is loaded by the script, after its message listener: drawn with its address in data-src and no src, so a page that posts as it loads is never ahead of the listener (#1192)", async () => {
  const markup = await ARTIFACT_DRAW["artifact.operator"]();
  assert.match(markup, /<iframe class="kp__if" data-src="\/api\/artifact\/frame\?resident=triage&amp;name=decisions\.html&amp;host=mini2"/);
  assert.doesNotMatch(markup, /<iframe[^>]* src=/, "no address the browser would load before the script");
  const { frame } = await boot();
  assert.equal(frame.getAttribute("src"), "/api/artifact/frame?resident=triage&name=decisions.html&host=mini2");
  const listener = CONSOLE_SCRIPT.indexOf('window.addEventListener("message"');
  const load = CONSOLE_SCRIPT.indexOf("try { loadFrames(document); }");
  assert.ok(listener > 0 && load > listener, "the frames are loaded after the listener is attached");
});
