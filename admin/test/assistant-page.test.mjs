import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_CONVS_SHOWN, CHAT_FOOT_WORDS, conversationTree, convsTree, stateLineTree, todayTree } from "../src/console/chat-view.mjs";
import { chatMoneyOf } from "../src/console/chat-parts.mjs";
import { treeHtml } from "../src/console/chat-tree-html.mjs";
import { treeNode } from "../src/console/chat-tree.mjs";
import { CHAT_PANELS, CHAT_WAITS_WORDS, chatLayoutOf } from "../src/console/panels/chat.mjs";
import { CHAT_ALONE_CONV, CHAT_CONV } from "./helpers/chat-goldens.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";

// Issue #1717: Ask pi, calm. The talk is the page; how the Assistant is set and what it may do stand behind lines, and a viewer reads its rules alone.

const NOW = Date.UTC(2026, 9, 8, 15, 40);
const ENTRY = { worker: "mini1", models: ["anthropic/claude-sonnet-5-5", "openai/gpt-6-luna"], dayHoldUsd: 3 };
const state = (over = {}) => ({ running: true, state: "running", name: "fleet-chat", spend: { todayMicros: 420_000, holdMicros: 3_000_000 }, entry: ENTRY, ...over });
const view = (fleetChat, over = {}) => ({ role: "operator", name: "ops", readOnly: false, query: {}, data: { now: NOW, fleetChat }, ...over });
const chat = (over = {}) => ({ state: state(), conversations: [{ id: CHAT_CONV.id, title: CHAT_CONV.title, at: NOW, waiting: 1 }], conversation: CHAT_CONV, signedIn: "subscription", ...over });
const drawn = (v) => Object.fromEntries(CHAT_PANELS.map(([id, draw]) => [id, String(draw(v))]));
const idsOf = (layout) => layout.flatMap(function walk(item) { return typeof item === "string" ? [item] : item.items.flatMap(walk); });
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("every part has a place on the page of an operator and of a viewer, and only the talk, the list and the Assistant stand open beside it", () => {
  for (const v of [null, view(chat()), view(null, { role: "viewer" })]) assert.deepEqual([...idsOf(chatLayoutOf(v))].sort(), CHAT_PANELS.map(([id]) => id).sort());
  const [{ items }] = chatLayoutOf(view(chat()));
  assert.deepEqual(items[0].items, ["p-wapc-list", "p-wapc-chat", "p-wapc-about"]);
  assert.equal(items.at(-1).cls, "rg-part", "everything else is behind the line that names it");
  // Each of those is one press away from a part that is drawn.
  const parts = drawn(view(chat())), open = new Set(items[0].items), seen = new Set();
  for (let more = [...open]; more.length > 0;) { const id = more.pop(); if (seen.has(id)) continue; seen.add(id); more.push(...[...parts[id].matchAll(/href="\/chat#([a-z-]+)"/g)].map((m) => m[1])); }
  assert.deepEqual(items.at(-1).items.filter((id) => !seen.has(id)), []);
});

test("a viewer reads the rules and nothing of anyone's talk, its state or its money", () => {
  const parts = drawn(view(chat(), { role: "viewer" }));
  for (const id of ["p-wapc-list", "p-wapc-chat", "p-wapc-about", "p-wapc-on", "p-wapc-conv", "p-wapc-rail", "p-wapc-state"]) assert.equal(parts[id], "", id);
  const all = Object.values(parts).join("");
  assert.doesNotMatch(all, /labeler is|gh-2f6a|mini1|\$0\.42|claude-sonnet|resident-edit|data-action/);
  const open = idsOf([{ items: chatLayoutOf(view(null, { role: "viewer" }))[0].items.filter((i) => i.cls !== "rg-part") }]);
  for (const id of ["p-wac-marks", "p-wapc-never", "p-wapc-who"]) assert.ok(open.includes(id) && parts[id] !== "", id);
  assert.match(parts["p-wac-marks"], /href="\/chat#p-wac-all".*href="\/chat#p-wapc-built"/s);
  assert.doesNotMatch(parts["p-wac-marks"], /#p-wapc-never|#p-wapc-who/, "those two stand beside it");
});

test("the Assistant's card: its state, today's money, and a line for its model, its machine, how it is shown and this conversation", () => {
  const about = drawn(view(chat()))["p-wapc-about"];
  assert.match(text(about), /^The Assistant Its settings Ready \$0\.42 of its \$3\.00 today Answers with claude-sonnet-5-5 Runs on mini1 Shown as a page This conversation \$0\.013, 3 tool calls /);
  for (const href of ["/automation/residents/fleet-chat/edit", "/chat#p-wapc-state", "/fleet/host?name=mini1", "/chat#p-wapc-rail", "/chat#p-wapc-conv", "/chat#p-wac-marks"]) assert.ok(about.includes(`href="${href}"`), href);
  // What it may do at once is the console's rule, and it changes with words from outside: never "it changes nothing by itself".
  assert.ok(about.includes(CHAT_WAITS_WORDS) && !about.includes(CHAT_FOOT_WORDS));
  const alone = drawn(view(chat({ conversation: CHAT_ALONE_CONV })))["p-wapc-about"];
  assert.ok(alone.includes(CHAT_FOOT_WORDS) && !alone.includes(CHAT_WAITS_WORDS));
  assert.match(text(alone), /This conversation not known, 3 tool calls/, "answers that say no cost leave it not known, never $0");
  assert.doesNotMatch(text(drawn(view(chat({ conversation: null })))["p-wapc-about"]), /This conversation/);
  // Off, or no Valkey: nothing that is not so.
  const none = drawn(view(chat({ state: { running: false, state: "none" }, conversations: [], conversation: null })));
  assert.doesNotMatch(none["p-wapc-about"], /Shown as|Runs on|Answers with|data-chat-go/); assert.equal(none["p-wapc-rail"], ""); assert.match(none["p-wapc-on"], /data-action="fleet-chat-declare"/);
  assert.match(none["p-wapc-chat"], /href="\/chat#p-wapc-on"/);
  assert.match(drawn(view(null))["p-wapc-about"], /no Valkey client/);
});

test("today's money says what is known: an amount with a bar, at least where some is only held, and no bar where it was not read", () => {
  const today = (spend) => treeHtml(todayTree(state({ spend })));
  const of = (spend) => ({ words: text(String(today(spend))), bar: /<progress max="(\d+)" value="(\d+)"/.exec(String(today(spend)))?.slice(1) ?? null, tone: /tone-([a-z]+)/.exec(String(today(spend)))?.[1] });
  assert.deepEqual(of({ todayMicros: 420_000, holdMicros: 3_000_000 }), { words: "$0.42 of its $3.00 today", bar: ["3000000", "420000"], tone: "ok" });
  assert.deepEqual(of({ todayMicros: 3_000_000, heldMicros: 2_580_000, holdMicros: 3_000_000 }), { words: "At least $0.42 of its $3.00 today", bar: ["3000000", "420000"], tone: "ok" });
  assert.deepEqual(of({ todayMicros: 2_400_000, holdMicros: 3_000_000 }).tone, "attention");
  assert.deepEqual(of({ todayMicros: 3_200_000, holdMicros: 3_000_000 }), { words: "$3.20 of its $3.00 today", bar: ["3000000", "3000000"], tone: "failed" });
  for (const unknown of [{ holdMicros: 3_000_000 }, { todayMicros: 500_000, heldMicros: 500_000, holdMicros: 3_000_000 }]) assert.deepEqual([of(unknown).bar, of(unknown).tone], [null, "idle"], "no bar at nothing");
  assert.match(String(today({})), /^<div data-chat-today hidden><\/div>$/);
  assert.deepEqual(chatMoneyOf(null), { hold: null, spent: null });
  assert.equal(text(String(treeHtml(stateLineTree(state(), { money: false })))), "Ready");
  assert.match(text(String(treeHtml(stateLineTree(state())))), /^Ready · \$0\.42 of its \$3\.00 today$/, "the dock's line keeps the amounts");
});

test("a long list of conversations shows the newest and keeps the rest behind a line, which stands open for the one on the page", () => {
  const convs = Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, title: `talk ${i}`, at: NOW - i * 60_000, waiting: i === 0 ? 1 : i === 1 ? 2 : 0 }));
  const html = String(treeHtml(convsTree(convs, { here: "c1", now: NOW })));
  assert.equal(html.split("<details")[0].match(/<li>/g).length, CHAT_CONVS_SHOWN); assert.equal(html.match(/<li>/g).length, 50, "none is lost");
  assert.match(html, /<summary>42 more<\/summary>/); assert.doesNotMatch(html, /<details[^>]* open/);
  assert.match(html, /talk 0<\/span><small>15:40, 1 waits for you<.*talk 1<\/span><small>15:39, 2 wait for you<.*talk 2<\/span><small>15:38</);
  assert.match(String(treeHtml(convsTree(convs, { here: "c30", now: NOW }))), /<details class="as-more" open>/);
  // One behind the line that waits for the person is said on it.
  const waiting = (...at) => String(treeHtml(convsTree(convs.map((c, i) => ({ ...c, waiting: at.includes(i) ? 1 : 0 })), { now: NOW })));
  assert.match(waiting(20), /<summary>42 more, one waits for you<\/summary>/); assert.match(waiting(9, 20), /<summary>42 more, 2 wait for you<\/summary>/);
  assert.equal(String(treeHtml(convsTree([], {}))), "");
  // The browser draws the list again from the same tree.
  const doc = parseDocument("<!doctype html><html><head></head><body></body></html>");
  assert.equal(convsTree(convs, { now: NOW }).map((n) => treeNode(n, doc)).map((n) => n.localName).join(), "ul,details");
});

test("on its own page the talk has no foot and no questions to try once something was said; beside a page it keeps both", () => {
  const parts = (over) => String(treeHtml(conversationTree({ messages: CHAT_CONV.messages, state: state(), id: "t", ctx: { now: NOW }, ...over })));
  assert.doesNotMatch(parts({ calm: true }), /as-foot|data-chat-try/); assert.match(parts({ calm: true, messages: [] }), /data-chat-try/);
  assert.match(parts({}), /data-chat-try.*as-foot/s);
  assert.doesNotMatch(parts({ calm: true, messages: [], state: { running: false, state: "paused", name: "fleet-chat" } }), /data-chat-try/);
});
