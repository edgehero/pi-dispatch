import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { CONFIRM_SLOT_ID } from "../src/console/confirm-view.mjs";
import { ROADMAP_BOARD_PANELS } from "../src/console/server.mjs";
import { runConsoleScript, shown, trapGlobalFetch } from "./helpers/script-dom.mjs";

// Issue #1294: a person's move on the Roadmap tab applies at once with a one-click Undo (the owner's decision of 7 Dec):
// a Move menu's button, like a drop, previews and confirms itself without the slot, the board is drawn again in place
// from `/api/roadmap/board` (no reload), one line says what moved with its Undo, and a live region says it; a move past
// the Now limit opens the slot's preview first. Run here on the real console script over the page the server draws.

const NOW = Date.UTC(2026, 11, 8, 9, 0, 0);
const R = (n) => `github:acme/web#${n}`;
const FACTS = { at: "2026-12-08T08:00:00.000Z", cut: false, repos: [{ member: "github:acme/web", state: "read" }], items: [1, 2, 3, 4].map((n) => ({ ref: R(n), member: "github:acme/web", kind: "issue", draft: false, updatedAt: NOW, blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) };
const roadmapOf = (next) => ({ version: 1, project: "web", lanes: { now: [R(1)], next, later: [R(4)], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} });
const readOf = (next) => ({ current: { id: "0123456789abcdef", at: "2026-12-08T08:00:00.000Z", roadmap: roadmapOf(next) }, proposal: null, pins: {}, last: null, log: [], facts: FACTS });
const snapshot = { projects: { projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep", nowLimit: 2, movesPerUpdate: 3, alone: [] } }] }, triggers: { triggers: [] }, parked: [] };
const ctxOf = (next, role = "operator", readOnly = false) => ({ query: parsePageQuery("project-roadmap", new URLSearchParams("id=web")).query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: { snapshot, roadmap: readOf(next), now: NOW }, readOnly, theme: null, maxStreams: 4 });
const pageOf = async (next, role, readOnly) => String((await renderPage("project-roadmap", ctxOf(next, role, readOnly))).html);
const boardOf = async (next) => ({ panels: (await pagePanels("project-roadmap", ctxOf(next))).filter((p) => ROADMAP_BOARD_PANELS.includes(p.id)) });
const menuButton = (doc, ref, label) => {
  const item = doc.querySelectorAll("li.rm-item[data-ref]").find((li) => li.getAttribute("data-ref") === ref);
  return item.querySelectorAll("[data-board-menu] button[type=submit]").find((b) => b.textContent.trim() === label);
};
const boardScript = (w) => w.document.head.querySelectorAll("script").some((s) => s.src === "/static/board.js");
const nextOrder = (doc) => doc.querySelectorAll('.rm-items[data-lane="next"] li.rm-item').map((li) => li.getAttribute("data-ref"));

test("a Move menu's button moves at once: preview and confirm without the slot, the board drawn again in place, the move said with its Undo", () => trapGlobalFetch(async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await pageOf([R(2), R(3)]), { url: "/projects/web/roadmap" });
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  assert.ok(boardScript(w), "the board's drag is loaded for an operator's board");
  const live = w.document.querySelector("[data-board-live]");
  assert.ok(live, "the live region is in the page before the first move");
  assert.equal(live.getAttribute("role"), "status");
  const down = menuButton(w.document, R(2), "Down");
  w.submit(down.closest("form"), down);
  const preview = w.fetch.open("/api/act/roadmap-move/preview");
  assert.deepEqual(preview.body, { project: "web", ref: R(2), lane: "next", below: R(3) });
  assert.equal(slot.hidden, true, "no slot opens");
  await preview.answer(200, { ticket: "t-1", overNow: false, summary: [`Move ${R(2)} within Next on web's roadmap`] });
  const confirm = w.fetch.open("/api/act/roadmap-move/confirm");
  assert.deepEqual(confirm.body, { ticket: "t-1" });
  const inverse = { action: "roadmap-move", body: { project: "web", ref: R(2), lane: "next", position: 1 } };
  await confirm.answer(200, { ok: true, change: { summary: `Moved ${R(2)} to Next`, inverse } });
  const board = w.fetch.open("/api/roadmap/board?id=web");
  assert.equal(board.method, "GET");
  await board.answer(200, await boardOf([R(3), R(2)]));
  assert.deepEqual(nextOrder(w.document), [R(3), R(2)], "the board drawn again from the server's panels");
  assert.equal(w.location.reloads, 0, "never by a reload");
  assert.equal(slot.hidden, true);
  const said = w.document.querySelector("[data-board-said]");
  assert.ok(shown(said));
  assert.equal(said.querySelector(".rm-moved__s").textContent, `Moved ${R(2)} to Next, 2 of 2.`);
  w.tick(100);
  assert.equal(live.textContent, `Moved ${R(2)} to Next, 2 of 2.`, "and said to a screen reader");
  // The keyboard's place: the item's fold open again, the focus on it (Down is gone at the bottom: its Move).
  const moved = w.document.querySelectorAll("li.rm-item[data-ref]").find((li) => li.getAttribute("data-ref") === R(2));
  assert.equal(moved.querySelector("details.rm-move").open, true);
  assert.equal(w.document.activeElement, moved.querySelector("details.rm-move > summary"));
  // One click on Undo sends the inverse the same way.
  const undo = said.querySelector("[data-board-undo]");
  assert.ok(shown(undo));
  undo.dispatchEvent(new (await import("./helpers/script-dom.mjs")).Event("click", { bubbles: true }));
  assert.deepEqual(w.fetch.open("/api/act/roadmap-move/preview").body, inverse.body);
}));

test("a move the preview says fills Now past its limit opens the slot's preview; a refused one draws the board again and says why", () => trapGlobalFetch(async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await pageOf([R(2), R(3)]), { url: "/projects/web/roadmap" });
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  const toNow = menuButton(w.document, R(3), "To Now");
  w.submit(toNow.closest("form"), toNow);
  await w.fetch.open("/api/act/roadmap-move/preview").answer(200, { ticket: "t-2", overNow: true, summary: ["Move"], html: "<div class=\"confirm\"><p class=\"confirm__h\">Move it past the limit</p><button type=\"button\" data-confirm>Move</button></div>" });
  await w.fetch.open("/api/roadmap/board?id=web").answer(200, await boardOf([R(2), R(3)]));
  assert.equal(slot.hidden, false, "the slot's own preview, first");
  assert.match(slot.innerHTML, /Move it past the limit/);
  assert.equal(w.fetch.calls.filter((c) => c.url.endsWith("/confirm")).length, 0, "nothing confirmed by itself");
  // Refused: the board drawn as the server holds it, the refusal said, no Undo.
  const w2 = runConsoleScript(CONSOLE_SCRIPT, await pageOf([R(2), R(3)]), { url: "/projects/web/roadmap" });
  const up = menuButton(w2.document, R(3), "Up");
  w2.submit(up.closest("form"), up);
  await w2.fetch.open("/api/act/roadmap-move/preview").answer(400, { error: `${R(3)} is not an open item of web as last read; nothing was changed` });
  await w2.fetch.open("/api/roadmap/board?id=web").answer(200, await boardOf([R(2), R(3)]));
  const said = w2.document.querySelector("[data-board-said]");
  assert.equal(said.querySelector(".rm-moved__s").textContent, `${R(3)} is not an open item of web as last read; nothing was changed`);
  assert.equal(said.querySelector("[data-board-undo]").hidden, true);
  assert.equal(w2.document.getElementById(CONFIRM_SLOT_ID).hidden, true);
}));

test("a viewer's board and a read-only console's load no board script and draw no Move menu", async () => {
  for (const [role, readOnly] of [["viewer", false], ["operator", true]]) {
    const html = await pageOf([R(2), R(3)], role, readOnly);
    assert.doesNotMatch(html, /data-board-menu|data-roadmap-board|data-action="roadmap-move"/, `${role}${readOnly ? ", read-only" : ""}`);
    await trapGlobalFetch(async () => {
      const w = runConsoleScript(CONSOLE_SCRIPT, html, { url: "/projects/web/roadmap" });
      assert.equal(boardScript(w), false);
      assert.equal(w.document.querySelector("[data-board-live]"), null);
    });
  }
});
