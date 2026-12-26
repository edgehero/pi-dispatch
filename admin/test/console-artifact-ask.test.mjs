// Issue #1192: a kept page's buttons, as the browser script takes them: the messages a framed page posts, opened or
// dropped and counted, a preview that names the page and arms Confirm a second after it arrives, and what a viewer sees.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { CONFIRM_SLOT_ID, previewBarHtml, refusalHtml } from "../src/console/confirm-view.mjs";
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
  await call.answer(200, { ticket: "tk-1", action: "rerun", html: String(previewBarHtml({ title: "Re-run gh-03a9", lines: ["Asked by decisions.html"], expiresAt: NOW + 300_000, now: NOW, paid: true, confirmLabel: "Re-run" })) });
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

test("a pointer resting over the bar when its second is up arms Confirm only once it leaves (#1192)", async () => {
  const { w, post } = await boot();
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  const matches = slot.matches.bind(slot);
  slot.matches = (sel) => (sel === ":hover" ? true : matches(sel));
  post({ action: "rerun", body: { jobId: "gh-03a9" } });
  await w.fetch.open("/api/act/rerun/preview").answer(200, { ticket: "tk-1", action: "rerun", html: String(previewBarHtml({ title: "Re-run gh-03a9", expiresAt: NOW + 300_000, now: NOW, paid: true, confirmLabel: "Re-run" })) });
  const confirm = slot.querySelector("[data-confirm]");
  w.tick(5000);
  assert.equal(confirm.disabled, true, "the pointer is over it: not armed");
  slot.dispatchEvent(new Event("pointerleave"));
  assert.equal(confirm.disabled, false, "armed once it left");
});

/** An ask whose bar stands at `at.top`, with the pointer over it while `at.over`. */
async function movable() {
  const { w, post } = await boot();
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  const matches = slot.matches.bind(slot), at = { top: 300, over: false };
  slot.getBoundingClientRect = () => ({ top: at.top, left: 0, bottom: at.top + 200, right: 700, width: 700, height: 200 });
  slot.matches = (sel) => (sel === ":hover" ? at.over : matches(sel));
  post({ action: "rerun", body: { jobId: "gh-03a9" } });
  await w.fetch.open("/api/act/rerun/preview").answer(200, { ticket: "tk-1", action: "rerun", html: String(previewBarHtml({ title: "Re-run gh-03a9", expiresAt: NOW + 300_000, now: NOW, paid: true, confirmLabel: "Re-run" })) });
  const move = (screenX, screenY) => slot.dispatchEvent(Object.assign(new Event("pointermove"), { screenX, screenY }));
  return { w, at, slot, confirm: slot.querySelector("[data-confirm]"), move, sent: () => w.fetch.calls.filter((c) => /confirm$/.test(c.url)).length };
}

test("a page that moves the bar under the pointer gets no Confirm: it is shut as the bar moves, and armed again only for a pointer that went there (#1329)", async () => {
  const { w, at, confirm, move, sent } = await movable();
  w.tick(1000);
  assert.equal(confirm.disabled, false, "it stood still, and the pointer is elsewhere");
  // The page shrinks, or scrolls the console: the bar is under the pointer now. The press it waits for comes at once, and seconds later.
  at.top = 120; at.over = true;
  confirm.click();
  assert.deepEqual([confirm.disabled, sent()], [true, 0], "a press in the same moment");
  w.tick(5000);
  assert.equal(confirm.disabled, true);
  // The browser says a move for a pointer that stood still as the page moved under it, and a hand is never quite still.
  move(400, 500); move(400, 500); move(402, 501);
  confirm.click();
  assert.deepEqual([confirm.disabled, sent()], [true, 0]);
  move(400, 540);
  assert.equal(confirm.disabled, false, "the pointer went there itself");
  confirm.click();
  assert.equal(sent(), 1);
});

test("a bar that goes away and comes back under the pointer is as shut as one that moved once (#1329)", async () => {
  const { w, at, confirm, sent } = await movable();
  at.over = true;
  w.tick(1000);
  at.top = 2000; at.over = false;
  w.tick(900);
  at.top = 300; at.over = true;
  w.tick(3000);
  confirm.click();
  assert.deepEqual([confirm.disabled, sent()], [true, 0]);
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
  await w.fetch.open("/api/act/rerun/preview").answer(200, { ticket: "tk-1", action: "rerun", html: String(previewBarHtml({ title: "Re-run gh-03a9", expiresAt: NOW + 300_000, now: NOW, paid: true, confirmLabel: "Re-run" })) });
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
