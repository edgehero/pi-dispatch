import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_DOCK_COOKIE, chatButtonHtml, chatDockHtml, dockModeOf, fleetChatDeclared } from "../src/console/chat-dock.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";

// The fleet chat on every page (issue #1191, FleetChatSidebar and FleetChatOverlay): the person's dock mode from a
// cookie that names them, whether a fleet chat is declared, and what the shell draws for whom.

const cookie = (person, mode) => `theme=dark; ${CHAT_DOCK_COOKIE}=${encodeURIComponent(`${person}:${mode}`)}; other=1`;

test("the dock's mode: the person's own choice from the cookie that names them, else open; another person's or a mangled one is no choice (#1191)", () => {
  assert.equal(dockModeOf(undefined, "ops"), "open", "no cookie: open, as the card decides");
  assert.equal(dockModeOf(cookie("ops", "closed"), "ops"), "closed");
  assert.equal(dockModeOf(cookie("ops", "overlay"), "ops"), "overlay");
  assert.equal(dockModeOf(cookie("ana", "closed"), "ops"), "open", "another sign-in's choice in this browser is not this person's");
  assert.equal(dockModeOf(cookie("ops", "sideways"), "ops"), "open");
  assert.equal(dockModeOf(`${CHAT_DOCK_COOKIE}=%E0%A4%A`, "ops"), "open", "a cookie that does not decode");
  assert.equal(dockModeOf(cookie("ops", "closed"), "Not A Name"), "open");
});

test("a fleet chat is declared by a resident entry with console: true; a file not read or not loaded declares none (#1191)", () => {
  assert.equal(fleetChatDeclared({ block: () => ({ entries: { triage: { side: "writer" }, "fleet-chat": { console: true } } }) }), true);
  assert.equal(fleetChatDeclared({ block: () => ({ entries: { triage: { side: "writer" } } }) }), false);
  assert.equal(fleetChatDeclared({ block: () => ({ unreadable: "EACCES" }) }), false);
  assert.equal(fleetChatDeclared({ block: () => { throw new Error("x"); } }), false);
  assert.equal(fleetChatDeclared(null), false);
});

test("the button and the dock's frame: a link to the page where no script runs, the mode switch pressed for its mode, the page as context, and a read-only console's dock saying its cards cannot be confirmed (#1191)", () => {
  assert.match(String(chatButtonHtml({ mode: "closed" })), /href="\/chat" data-chat-dock-toggle[^>]*aria-expanded="false"/);
  assert.match(String(chatButtonHtml({ here: true })), /aria-current="page"/);
  const open = String(chatDockHtml({ mode: "overlay", about: { title: "Run gh-1", path: "/run?id=gh-1" } }));
  assert.match(open, /data-mode="overlay"/);
  assert.match(open, /data-chat-mode="overlay" aria-pressed="true">Overlay/);
  assert.match(open, /data-chat-mode="open" aria-pressed="false">Sidebar/);
  assert.deepEqual(JSON.parse(decodeURIComponent(/data-chat-about="([^"]*)"/.exec(open)[1])), { title: "Run gh-1", path: "/run?id=gh-1" });
  assert.doesNotMatch(open, /data-can-confirm/);
  assert.match(String(chatDockHtml({ canConfirm: false })), /data-can-confirm="false"/);
});

test("the shell draws the button and the dock for an operator where a fleet chat is declared, in the person's mode; never for a viewer, never where none is declared, and on the chat page the button alone (#1191)", async () => {
  const draw = async (name, { role = "operator", fleetChat = { declared: true, dock: "open" }, qs = "" } = {}) => {
    const parsed = parsePageQuery(name, new URLSearchParams(qs));
    const data = await loadPageData(name, parsed.query, { now: () => 1_800_000_000_000, env: {}, fleet: { parkedCount: async () => 0, snapshot: async () => ({}) }, residents: { block: () => ({ entries: {} }), read: async () => ({ residents: [] }) } }, { role, person: "ops" });
    return String((await renderPage(name, { session: { name: "ops", role }, query: parsed.query, data, fleetChat })).html);
  };
  const docked = await draw("residents");
  assert.match(docked, /<div class="page page--chat-open">/);
  assert.match(docked, /class="roundbtn top__chat"/);
  assert.match(docked, /<aside id="fc-dock"/);
  assert.match(await draw("residents", { fleetChat: { declared: true, dock: "closed" } }), /<div class="page page--chat-closed">[^]*data-mode="closed"/);
  const none = await draw("residents", { fleetChat: { declared: false, dock: "open" } });
  assert.doesNotMatch(none, /top__chat|fc-dock/, "no fleet chat declared: nothing drawn, nothing moves");
  assert.match(none, /<div class="page">/);
  assert.doesNotMatch(await draw("residents", { role: "viewer", fleetChat: null }), /top__chat|fc-dock/);
  const chatPage = await draw("chat");
  assert.match(chatPage, /top__chat" href="\/chat" data-chat-dock-toggle aria-label="Fleet chat" title="Fleet chat" aria-current="page"/);
  assert.doesNotMatch(chatPage, /fc-dock/, "the chat page is the chat; no dock beside it");
});
