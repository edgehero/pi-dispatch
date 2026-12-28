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
  const inverse = { action: "roadmap-move", body: { project: "web", ref: R(2), lane: "next", position: 1, back: true } };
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

test("a move that changes a goal opens the slot's preview first; an Undo of it, of one item or of several, is made at once (#1674)", () => trapGlobalFetch(async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await pageOf([R(2), R(3)]), { url: "/projects/web/roadmap" });
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  const down = () => { const b = menuButton(w.document, R(2), "Down") ?? menuButton(w.document, R(2), "Up"); w.submit(b.closest("form"), b); };
  const last = (url) => w.fetch.calls.filter((c) => c.url.endsWith(url)).at(-1);
  const answer = async (inverse) => {
    down();
    await last("/roadmap-move/preview").answer(200, { ticket: "t-6", overNow: false, goals: false, summary: ["Move"] });
    await last("/roadmap-move/confirm").answer(200, { ok: true, change: { summary: "Moved", inverse } });
    await last("/api/roadmap/board?id=web").answer(200, await boardOf([R(2), R(3)]));
    w.document.querySelector("[data-board-undo]").dispatchEvent(new (await import("./helpers/script-dom.mjs")).Event("click", { bubbles: true }));
    assert.deepEqual(last("/roadmap-move/preview").body, inverse.body);
    const before = w.fetch.calls.filter((c) => c.url.endsWith("/confirm")).length;
    await last("/roadmap-move/preview").answer(200, { ticket: "t-7", overNow: false, goals: true, summary: ["Put back"], html: "<p>Exports are stable</p>" });
    assert.equal(w.fetch.calls.filter((c) => c.url.endsWith("/confirm")).length, before + 1, JSON.stringify(inverse.body));
    await last("/roadmap-move/confirm").answer(200, { ok: true, change: { summary: "Put back", inverse: null } });
    await last("/api/roadmap/board?id=web").answer(200, await boardOf([R(2), R(3)]));
    assert.equal(slot.hidden, true);
  };
  await answer({ action: "roadmap-move", body: { project: "web", ref: R(2), lane: "next", position: 1, back: true } });
  await answer({ action: "roadmap-move", body: { project: "web", places: [{ ref: R(2), lane: "next", position: 1 }, { ref: R(3), lane: "next", position: 2 }] } });
  down();
  const confirms = w.fetch.calls.filter((c) => c.url.endsWith("/confirm")).length;
  await last("/roadmap-move/preview").answer(200, { ticket: "t-8", overNow: false, goals: true, summary: ["Move"], html: "<div class=\"confirm\"><p class=\"confirm__h\">Exports are stable</p><button type=\"button\" data-confirm>Move</button></div>" });
  await last("/api/roadmap/board?id=web").answer(200, await boardOf([R(2), R(3)]));
  assert.equal(slot.hidden, false);
  assert.equal(w.fetch.calls.filter((c) => c.url.endsWith("/confirm")).length, confirms, "nothing confirmed by itself");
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

// Issue #1294, the add half: the Add box and Not on the roadmap's buttons add at once as a drop moves; what is asked of
// the host that keeps the roadmap shows until it settles, the board drawn again every few seconds meanwhile (never over
// a person's typing); a made issue's Undo says the issue stays open on the forge. Viewers get none of it.
const ASKED = (state, fields = {}) => ({ v: 1, id: "a".repeat(16), kind: "add", ref: R(5), member: "github:acme/web", lane: "next", position: null, above: null, below: null, by: "ops", role: "person", at: new Date(NOW - 60_000).toISOString(), state, ...fields });
const askedCtx = (asks, { role = "operator", readOnly = false, items = [] } = {}) => {
  const ctx = ctxOf([R(2), R(3)], role, readOnly);
  ctx.data.roadmap = { ...ctx.data.roadmap, facts: { ...FACTS, items: [...FACTS.items, ...items.map((n) => ({ ...FACTS.items[0], ref: R(n) }))] }, asks };
  return ctx;
};
const askedPage = async (asks, o) => String((await renderPage("project-roadmap", askedCtx(asks, o))).html);
const askedBoard = async (asks, o) => ({ panels: (await pagePanels("project-roadmap", askedCtx(asks, o))).filter((p) => ROADMAP_BOARD_PANELS.includes(p.id)) });

test("the Add box adds at once as a drop moves, the focus back in it; Not on the roadmap's button sends the item's move", () => trapGlobalFetch(async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await askedPage([], { items: [6] }), { url: "/projects/web/roadmap" });
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  const form = w.document.querySelector("[data-board-add] form[data-action=roadmap-add]");
  w.type(form.querySelector("input[name=item]"), "web#9");
  w.submit(form);
  const preview = w.fetch.open("/api/act/roadmap-add/preview");
  assert.deepEqual(preview.body, { project: "web", item: "web#9", lane: "next" }, "the lane chosen, no place for the end");
  assert.equal(slot.hidden, true, "no slot opens");
  await preview.answer(200, { ticket: "t-3", overNow: false, summary: [`Add ${R(9)} to Next on web's roadmap`] });
  const confirm = w.fetch.open("/api/act/roadmap-add/confirm");
  assert.deepEqual(confirm.body, { ticket: "t-3" });
  await confirm.answer(200, { ok: true, change: { summary: `Added ${R(9)} to Next`, inverse: { action: "roadmap-move", body: { project: "web", ref: R(9), lane: null, back: true } } } });
  await w.fetch.open("/api/roadmap/board?id=web").answer(200, await askedBoard([], { items: [6] }));
  assert.equal(w.document.querySelector("[data-board-said] .rm-moved__s").textContent, `Added ${R(9)} to Next.`);
  assert.equal(w.document.activeElement, w.document.querySelector("[data-board-add] input[name=item]"), "the focus back in the Add box, for the next item");
  assert.ok(shown(w.document.querySelector("[data-board-undo]")), "its Undo takes it off the lanes again");
  // Not on the roadmap: #6 is open and on no lane; its Add to Later is the item's move, at once.
  const notOn = w.document.querySelector("details[data-roadmap-noton]");
  assert.deepEqual(notOn.querySelectorAll("li .code").map((c) => c.getAttribute("title") ?? c.textContent), [R(6)]);
  const later = notOn.querySelectorAll("button[type=submit]").find((b) => b.textContent.trim() === "Add to Later");
  w.submit(later.closest("form"), later);
  assert.deepEqual(w.fetch.open("/api/act/roadmap-move/preview").body, { project: "web", ref: R(6), lane: "later" });
  assert.equal(slot.hidden, true);
  // Making one is not at once: its form previews in the slot, as every action does.
  await w.fetch.open("/api/act/roadmap-move/preview").answer(400, { error: "no" });
  await w.fetch.open("/api/roadmap/board?id=web").answer(200, await askedBoard([], { items: [6] }));
  const make = w.document.querySelector("form[data-action=roadmap-make]");
  w.type(make.querySelector("input[name=title]"), "Retry exports on 429");
  w.submit(make);
  assert.deepEqual(w.fetch.open("/api/act/roadmap-make/preview").body, { project: "web", title: "Retry exports on 429", repository: "github:acme/web", lane: "next" });
}));

test("an ask that waits shows until it settles: the board drawn again every few seconds, never over typing, then its answer and an Undo that says the issue stays open", () => trapGlobalFetch(async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await askedPage([ASKED("pending", { kind: "make", ref: undefined, title: "The person's own title" })]), { url: "/projects/web/roadmap" });
  const asks = w.document.querySelector("[data-roadmap-asks-pending]");
  assert.ok(asks, "a waiting ask marks the list");
  assert.match(asks.textContent, /Being made on web, then to Next/);
  assert.doesNotMatch(w.document.body.innerHTML, /The person's own title/, "a make's words are never drawn");
  // Someone types in the Add box: the redraw waits for them.
  const item = w.document.querySelector("[data-board-add] input[name=item]");
  w.type(item, "#1");
  w.tick(5_000);
  assert.equal(w.fetch.calls.filter((c) => c.url.startsWith("/api/roadmap/board")).length, 0, "not over a person's typing");
  // The Add box emptied but still holding the focus (as after an add): nothing is being typed, so the board is drawn
  // again, and the focus is back in the Add box after it.
  item.value = "";
  item.focus();
  w.tick(5_000);
  const made = ASKED("placed", { kind: "make", ref: undefined, made: R(77), settledAt: new Date(NOW).toISOString(), result: { ref: R(77), from: null, fromAt: null, to: "next", toAt: 3 } });
  await w.fetch.open("/api/roadmap/board?id=web").answer(200, await askedBoard([made]));
  assert.equal(w.document.activeElement, w.document.querySelector("[data-board-add] input[name=item]"), "the focus is back in the Add box");
  assert.equal(w.document.querySelector("[data-roadmap-asks-pending]"), null, "settled: nothing waits");
  assert.match(w.document.querySelector("[data-roadmap-asks]").textContent, /Made web#77 on web and put it in Next, 3 from the top/);
  w.tick(10_000);
  assert.equal(w.fetch.calls.filter((c) => c.url.startsWith("/api/roadmap/board")).length, 1, "no more redraws once nothing waits");
  // Its Undo: off the lanes again, at once, and the line says the issue stays open on the forge.
  const undo = w.document.querySelector("[data-roadmap-asks] button[type=submit]");
  w.submit(undo.closest("form"), undo);
  const preview = w.fetch.open("/api/act/roadmap-move/preview");
  assert.deepEqual(preview.body, { project: "web", ref: R(77), lane: null, back: true });
  await preview.answer(200, { ticket: "t-4", overNow: false, summary: ["Take it off"] });
  await w.fetch.open("/api/act/roadmap-move/confirm").answer(200, { ok: true, change: { summary: `Took ${R(77)} off the roadmap's lanes`, inverse: null } });
  await w.fetch.open("/api/roadmap/board?id=web").answer(200, await askedBoard([made]));
  assert.equal(w.document.querySelector("[data-board-said] .rm-moved__s").textContent, `Took ${R(77)} off the roadmap's lanes. The issue stays open on github:acme/web: nothing is deleted on a forge.`);
}));

test("the asks' words, the Add box, Not on the roadmap and Make a new item are an operator's on a console that takes changes", async () => {
  const asks = [ASKED("pending"), ASKED("expired", { id: "b".repeat(16), result: { sentence: "no host took it within 15 minutes" } }), ASKED("refused", { id: "c".repeat(16), ref: R(45), result: { sentence: `${R(45)} is closed on the forge` } }), ASKED("pending", { id: "d".repeat(16), ref: R(46), at: new Date(NOW - 16 * 60_000).toISOString() })];
  const html = await askedPage(asks, { items: [6] });
  assert.match(html, /Being added: <span class="code" title="github:acme\/web#5">web#5<\/span> to Next/);
  assert.match(html, /not added<\/span><span>Add <span class="code" title="github:acme\/web#46">web#46<\/span>: no host took it within 15 minutes/, "pending past its window reads as no host took it, as the host would tidy it");
  assert.match(html, /github:acme\/web#45 is closed on the forge\./);
  for (const [role, readOnly] of [["viewer", false], ["operator", true]]) {
    const other = await askedPage(asks, { role, readOnly, items: [6] });
    assert.doesNotMatch(other, /data-board-add|data-roadmap-asks|Not on the roadmap|data-action="roadmap-make"|data-action="roadmap-add"/, `${role}${readOnly ? ", read-only" : ""}`);
  }
});
