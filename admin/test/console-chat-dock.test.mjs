import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_DOCK_COOKIE, CHAT_WAITING_ID, chatButtonHtml, chatDockHtml, dockModeOf, dockWaitingHtml, fleetChatDeclared } from "../src/console/chat-dock.mjs";
import { waitingKeys, waitingWords } from "../src/console/chat-parts.mjs";
import { chatWaitingOf } from "../src/console/chat-api.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";

// The fleet chat on every page (issue #1191, the WorkAssistant card): the person's dock mode from a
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

test("an Assistant is declared by a resident entry with console: true; a file not read or not loaded declares none (#1191)", () => {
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

test("the shell draws the button and the dock for an operator where an Assistant is declared, in the person's mode; never for a viewer, never where none is declared, and on the chat page the button alone (#1191)", async () => {
  const draw = async (name, { role = "operator", fleetChat = { declared: true, dock: "open" }, qs = "" } = {}) => {
    const parsed = parsePageQuery(name, new URLSearchParams(qs));
    const data = await loadPageData(name, parsed.query, { now: () => 1_800_000_000_000, env: {}, fleet: { parkedCount: async () => 0, snapshot: async () => ({}) }, residents: { block: () => ({ entries: {} }), read: async () => ({ residents: [] }) } }, { role, person: "ops" });
    return String((await renderPage(name, { session: { name: "ops", role }, query: parsed.query, data, fleetChat })).html);
  };
  const docked = await draw("residents");
  assert.match(docked, /<div class="wf page--chat-open">/);
  assert.match(docked, /<a class="btn btn--sm wf-askbtn" href="\/chat" data-chat-dock-toggle aria-expanded="true">/, "the top line's button");
  assert.match(docked, /<div class="wf-foot"><a class="wf-ask" href="\/chat" data-chat-dock-toggle aria-expanded="true">/, "and the sidebar's, first at its foot");
  assert.match(docked, /<aside id="fc-dock"/);
  assert.match(await draw("residents", { fleetChat: { declared: true, dock: "closed" } }), /<div class="wf page--chat-closed">[^]*data-mode="closed"/);
  const none = await draw("residents", { fleetChat: { declared: false, dock: "open" } });
  assert.doesNotMatch(none, /wf-askbtn|wf-ask"|fc-dock/, "no Assistant declared: nothing drawn, nothing moves");
  assert.match(none, /<div class="wf">/);
  assert.doesNotMatch(await draw("residents", { role: "viewer", fleetChat: null }), /wf-askbtn|wf-ask"|fc-dock/);
  const chatPage = await draw("chat");
  assert.match(chatPage, /<a class="btn btn--sm wf-askbtn" href="\/chat" data-chat-dock-toggle aria-current="page">/);
  assert.match(chatPage, /<a class="wf-ask" href="\/chat" data-chat-dock-toggle aria-current="page">/);
  // The phone's tab bar holds Ask pi too, current on the chat page.
  assert.match(chatPage, /<nav class="wf-tabbar"[^>]*>[^]*<a href="\/chat" aria-current="page">[^]*?<span>Ask pi<\/span><\/a>/);
  assert.doesNotMatch(chatPage, /fc-dock/, "the chat page is the chat; no dock beside it");
});

test("the rail's count: the person's cards waiting, with words for a screen reader the button names, nothing at zero, for an unread count or on a console that takes no changes (#1221)", () => {
  const two = String(chatDockHtml({ mode: "closed", waiting: 2 }));
  assert.match(two, new RegExp(`<button type="button" class="roundbtn" data-chat-mode="open" aria-label="Open the Assistant" title="Open the Assistant \\(⌘K or Ctrl K\\)" aria-describedby="${CHAT_WAITING_ID}">`));
  assert.match(two, /<span id="fc-dock-waiting" class="fc-dockbar__waiting" data-chat-waiting><span class="count tone-attention"><span aria-hidden="true">2<\/span><span class="sr">2 approvals waiting<\/span><\/span><\/span><\/div>/);
  assert.match(String(dockWaitingHtml(1)), /<span class="sr">1 approval waiting<\/span>/);
  for (const none of [0, null, undefined, -1, 1.5, Number.NaN]) {
    const drawn = String(chatDockHtml({ mode: "closed", waiting: none }));
    assert.doesNotMatch(drawn, /data-chat-waiting|aria-describedby/, `nothing for ${none}`);
    assert.equal(drawn, String(chatDockHtml({ mode: "closed" })), "byte for byte the rail it was");
  }
  assert.doesNotMatch(String(chatDockHtml({ mode: "closed", waiting: 3, canConfirm: false })), /data-chat-waiting/, "a read-only console's cards cannot be confirmed, so it counts none");
  assert.equal(waitingWords(1), "1 approval waiting");
  assert.equal(waitingWords(12), "12 approvals waiting");
});

test("waitingKeys: the proposals the console's own tools answered with, by card, minus those a keyed note settles; never a pi tool's or a person's message (#1221)", () => {
  const card = (id, call, tool = "dispatch_resident_resume") => ({ id, role: "assistant", parts: [{ type: `tool-${tool}`, toolCallId: call, state: "output-available", output: { kind: "proposal", action: "resident-resume", body: { name: "labeler" } } }] });
  const messages = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "resume it" }] },
    card("m1", "c1"),
    card("m2", "c2"),
    card("m3", "c3", "read"),
    { id: "m4", role: "assistant", parts: [{ type: "tool-dispatch_pause", toolCallId: "c4", state: "output-available", output: { kind: "done", action: "fleet-pause" } }] },
    { id: "n1", role: "assistant", parts: [{ type: "data-console-note", data: { text: "You confirmed it.", key: "m1:c1" } }] },
    { id: "n2", role: "assistant", parts: [{ type: "data-console-note", data: { text: "A line with no card." } }] },
  ];
  assert.deepEqual(waitingKeys(messages), ["m2:c2"]);
  assert.deepEqual(waitingKeys([]), []);
  assert.deepEqual(waitingKeys(null), []);
  assert.deepEqual(waitingKeys([card("m1", "c1"), card("m1", "c1")]), ["m1:c1"], "a card counts once");
});

test("chatWaitingOf: the count within its bound, else null; a slow or failing read never holds a page (#1221)", async () => {
  assert.equal(await chatWaitingOf({ waiting: async () => 3 }, "ops"), 3);
  assert.equal(await chatWaitingOf({ waiting: async () => { throw new Error("down"); } }, "ops"), null);
  assert.equal(await chatWaitingOf({ waiting: async () => -1 }, "ops"), null);
  assert.equal(await chatWaitingOf(null, "ops"), null);
  const started = Date.now();
  assert.equal(await chatWaitingOf({ waiting: () => new Promise(() => {}) }, "ops", { ms: 30 }), null, "a read that never answers");
  assert.ok(Date.now() - started < 1000);
});
