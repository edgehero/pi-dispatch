import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CHAT_CHANGE_GROUPS, CHAT_MARKS, changeMarkOf, chatChanges } from "../src/chat-changes.mjs";
import { ACTION_AGENT_POLICIES } from "../src/action-policy.mjs";
import { CHAT_ALWAYS_ASKS, CHAT_TOOLS } from "../src/chat-service.mjs";
import { TOOL_ACTIONS } from "../src/tool-actions.mjs";
import { askStates, fillHrefOf, settledCards, waitingKeys } from "../src/console/chat-parts.mjs";
import { h, treeNode, TREE_TAGS } from "../src/console/chat-tree.mjs";
import { treeHtml } from "../src/console/chat-tree-html.mjs";
import { atWords, conversationTree, messageTree, stateTree, threadTree, tookWords } from "../src/console/chat-view.mjs";
import { cardsOf } from "../src/console/chat-client.mjs";
import { CHAT_PAGE_STATES, CHAT_PINS } from "../src/console/panels/chat.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import * as goldens from "./helpers/chat-goldens.mjs";
import { bundleDraws, drawBoth, drawMessage, guardedDoc } from "./helpers/chat-draw.mjs";

// Issue #1364: the Assistant as it is drawn. One structure, two small renderers: what a reload shows is what the stream drew; every
// string of a run, a model or a person is a text; and the rules its page states are the ones the console goes by.

const NOW = Date.UTC(2026, 11, 24, 15, 40, 0);
const text = (t) => ({ type: "text", text: t });
const tool = (name, output, more = {}) => ({ type: `tool-${name}`, toolCallId: "c1", state: "output-available", input: {}, output, ...more });
const proposal = (action, body, more = {}) => ({ kind: "proposal", action, body, why: "this action needs the person's confirm", ...more });

test("every kept conversation is drawn the same by the page and by the bundle, open, settled and on a console that takes no changes", () => {
  const convs = Object.values(goldens).filter((v) => v && Array.isArray(v.messages));
  assert.ok(convs.length >= 9, `${convs.length} conversations`);
  for (const conv of convs) for (const canConfirm of [true, false]) {
    const ctx = { conv: conv.id, person: "ops", now: NOW, canConfirm, settled: settledCards(conv.messages), asks: askStates(conv.messages) };
    const markup = drawBoth(threadTree(conv.messages, ctx), `${conv.title}, ${canConfirm ? "open" : "read-only"}`);
    if (!canConfirm) assert.doesNotMatch(markup, /data-chat-(?:review|undo|left|change|map-role)[ >]/, `${conv.title}: no button a read-only console would refuse`);
  }
});

test("no string of a run, a model or a person becomes an element, an attribute or an address, wherever it stands", () => {
  const evil = "<img src=x onerror=\"alert(1)\"> ${x} [x](javascript:alert(1))";
  const messages = [
    { id: "u1", role: "user", parts: [text(evil)] },
    { id: "a1", role: "assistant", parts: [
      text(evil), { type: "reasoning", text: evil }, tool("dispatch_runs", { outside: true, note: evil, data: { jobId: evil } }),
      { ...tool("dispatch_cancel", null), toolCallId: "c2", state: "output-error", errorText: evil },
      { ...tool("dispatch_limit_add", proposal("limit-add", { limit: { scope: evil } }, { card: { title: evil, rows: [[evil, evil]], foot: evil } })), toolCallId: "c3" },
      { ...tool("dispatch_answer", { ...proposal("parked-answer", { jobId: "gh-1", text: evil }), answer: { kind: "question", run: "gh-1", item: evil, cue: evil, page: "javascript:alert(1)", why: evil } }), toolCallId: "c4" },
      { ...tool("dispatch_ask_choice", { kind: "ask-choice", question: evil, choices: [{ key: "a", label: evil, detail: evil }, { key: "b", label: "b" }] }), toolCallId: "c5" },
      { type: "data-console-note", data: { text: evil } },
    ] },
  ];
  const trees = threadTree(messages, { conv: "c1364cards0a1b2c3d4e", person: evil, now: NOW, asks: askStates(messages) });
  const markup = drawBoth(trees);
  assert.doesNotMatch(markup, /<(?:img|script|iframe|style)\b/i);
  assert.doesNotMatch(markup, /<[a-z][^>]*\s(?:on[a-z]+|src|style|srcdoc)=/i);
  assert.doesNotMatch(markup, /href="(?!\/|#i-)/, "every address is a page of this console, or one of its own glyphs");
  assert.ok(bundleDraws(trees).made.every((tag) => TREE_TAGS.includes(tag)));
  assert.ok(markup.split("&lt;img src=x").length > 9, "and every one is there to read, as text");
});

test("the tree refuses a tag and an attribute that are not its own, from its maker and from a node made elsewhere", () => {
  assert.throws(() => h("script", null, "x"), /no such tag/);
  for (const bad of ["onclick", "style", "src", "data-x", "srcdoc", "data-chat-\"x"]) assert.throws(() => h("p", { [bad]: "x" }), /no such attribute/, bad);
  assert.equal(h("a", { href: "//evil.example" }, "x").attrs.length, 0, "an address off the console is no address");
  assert.equal(h("use", { href: "https://evil.example/x.svg#i-x" }).attrs.length, 0);
  const made = { tag: "script", attrs: [], kids: ["alert(1)"] };
  assert.throws(() => treeHtml(made), /no such tag/);
  assert.throws(() => treeNode(made, guardedDoc().doc), /no such tag/);
  assert.throws(() => treeHtml({ tag: "p", attrs: [["onclick", "x"]], kids: [] }), /no such attribute/);
});

test("the line under an answer: what it read by page, what it changed and what failed, its cost and its time; an older image's names no amount", () => {
  const spent = (data) => ({ type: "data-console-spent", data });
  const parts = [tool("dispatch_parked", { data: {} }), { ...tool("dispatch_fleet", { data: {} }), toolCallId: "c2" }, { ...tool("dispatch_resident_pause", { kind: "done", action: "resident-pause" }), toolCallId: "c3" }, { ...tool("dispatch_cancel", null), toolCallId: "c4", state: "output-error", errorText: "no such job" }];
  const at = Date.UTC(2026, 11, 24, 15, 38, 0);
  const said = (more) => drawMessage({ id: "a", role: "assistant", metadata: { at }, parts: [...parts, ...more] }, { now: NOW }).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  assert.match(said([spent({ micros: 4100, planMicros: 0, floor: false, ms: 4200, tools: 4 })]), /pi · 15:38 .*read Needs you and Fleet · made 1 change · 1 failed · \$0\.0041 · 4s/);
  assert.match(said([spent({ micros: 4100, planMicros: 4100, floor: true, ms: 72_000, tools: 4 })]), /about \$0\.0041 of your plan or more · 1m 12s/);
  const old = said([]);
  assert.match(old, /1 failed/);
  assert.doesNotMatch(old, /\$/, "never $0 for an answer that was not counted");
  assert.deepEqual([atWords(at, NOW), atWords(at - 86_400_000, NOW), atWords(undefined, NOW), tookWords(400), tookWords(-1)], ["15:38", "23 Dec 15:38", null, "1s", null]);
});

test("a card says how it ended: confirmed and when, left as it is in one line, and neither has a button or waits any longer", () => {
  const card = (id, key) => ({ ...tool("dispatch_rerun", proposal("rerun", { jobId: id }, { card: { title: `Run ${id} again`, rows: [["Task", id]] } })), toolCallId: key });
  const note = (key, more = {}) => ({ id: `n${key}`, role: "assistant", metadata: { at: NOW }, parts: [{ type: "data-console-note", data: { text: "x", key: `a:${key}`, ...more } }] });
  const messages = [{ id: "a", role: "assistant", parts: [card("gh-1", "k1"), card("gh-2", "k2"), card("gh-3", "k3")] }, note("k1"), note("k2", { left: true })];
  assert.deepEqual(waitingKeys(messages), ["a:k3"], "one still waits");
  const [first] = threadTree(messages, { conv: "c1364cards0a1b2c3d4e", now: NOW });
  const cards = drawBoth(first).split(/class="as-card(?: as-card--waits)?"/).slice(1);
  assert.deepEqual(drawBoth(first).match(/as-card--waits/g)?.length, 1, "only the one that waits has its colour");
  assert.match(cards[0], /confirmed<\/span>.*Confirmed by you at 15:40\./);
  assert.match(cards[1], /not now<\/span><\/div><\/div>/, "one line, no rows");
  assert.doesNotMatch(cards[0] + cards[1], /<button/);
  assert.match(cards[2], /data-chat-review>Review and confirm<\/button><button[^>]*data-chat-left>Not now/);
  assert.equal(threadTree(messages, { now: NOW }).length, 1, "a note that settles a card is said on the card alone");
});

test("a button's change is read from the kept message, by its card's key: the page's own elements never say what is sent", () => {
  const conv = goldens.CHAT_CARDS_CONV;
  const cards = cardsOf(conv.messages);
  const markup = drawBoth(threadTree(conv.messages, { conv: conv.id, now: NOW }));
  const keys = [...markup.matchAll(/data-chat-key="([^"]*)"/g)].map((m) => m[1]);
  assert.equal(keys.length, 7);
  for (const key of keys) assert.ok(cards.get(key)?.proposal, `${key} is a proposal the console kept`);
  assert.deepEqual(cards.get("a1:call_3").proposal.body, { limit: { scope: "acme/web", dayUsd: "5" } });
  assert.doesNotMatch(markup, /data-chat-(?:action|body)/);
});

test("where it does not run: each state says what is so and where it is put right, above a box that waits", () => {
  for (const state of CHAT_PAGE_STATES.filter((s) => s !== "running")) {
    const drawn = drawBoth(conversationTree({ state: { running: false, state, name: "fleet-chat", sentence: "it is so" }, id: "x", ctx: {} }));
    assert.match(drawn, /data-chat-stands="[a-z-]+"/, state);
    assert.match(drawn, /<textarea[^>]* disabled/, state);
    assert.doesNotMatch(drawn, /data-chat-try/, `${state}: no question it would not take`);
  }
  assert.equal(stateTree({ running: true, state: "running" }), null);
  assert.match(drawBoth([stateTree({ running: false, state: "spent", name: "fleet-chat" })]), /href="\/automation\/residents\/fleet-chat\/edit">Change its limit/);
});

test("every change it can bring is listed once, with the mark the console itself goes by", () => {
  const listed = CHAT_CHANGE_GROUPS.flatMap(([, items]) => items.map(([name]) => name));
  // A tool listed twice does two things, one of which the console always asks for: that one says so with a mark of its own.
  const twice = CHAT_CHANGE_GROUPS.flatMap(([, items]) => items).filter(([, , mark]) => mark !== undefined);
  assert.deepEqual(twice.map(([name, , mark]) => [name, mark]), [["dispatch_pause", "you"], ["dispatch_council_narrow", "you"]]);
  assert.equal(listed.length, new Set(listed).size + twice.length);
  assert.deepEqual([...new Set(listed)].sort(), CHAT_TOOLS.filter((t) => t.kind === "write").map((t) => t.name).sort(), "every write tool, and nothing else");
  for (const { items } of chatChanges()) for (const { tool: name, words, mark } of items) {
    if (twice.some(([, said]) => said === words)) { assert.equal(mark, "you", words); continue; }
    const { mode } = ACTION_AGENT_POLICIES[TOOL_ACTIONS[name]];
    assert.ok(Object.hasOwn(CHAT_MARKS, mark), name);
    assert.equal(mark === "alone", mode === "unattended" && !CHAT_ALWAYS_ASKS.includes(name), `${name}: ${mark} where its action is ${mode}`);
  }
  for (const name of CHAT_ALWAYS_ASKS) assert.equal(changeMarkOf(name), "you", name);
  assert.equal(changeMarkOf("dispatch_runs"), null, "a read has no mark");
  assert.equal(changeMarkOf("dispatch_nope"), null);
});

test("the versions its page names are the ones the packages pin", () => {
  const pkg = (p) => JSON.parse(readFileSync(new URL(`../../${p}/package.json`, import.meta.url), "utf8"));
  const image = pkg("image/runner").dependencies;
  const names = { pi: "@earendil-works/pi-coding-agent" };
  for (const [name, version] of CHAT_PINS) assert.equal(image[names[name] ?? name], version, name);
  assert.equal(pkg("admin").devDependencies?.ai ?? pkg("admin").dependencies?.ai, Object.fromEntries(CHAT_PINS).ai, "the browser's own is the same");
});

test("a viewer's page is its rules: no conversation is read or drawn, and an agent is refused the page", async () => {
  const asked = [];
  const chat = { state: async () => (asked.push("state"), { running: true, state: "running" }), conversations: async () => (asked.push("list"), [{ id: "c4f21a9e0d3b7c6e5a10", title: "the operator's own words", at: NOW }]), conversation: async () => (asked.push("one"), goldens.CHAT_CONV) };
  const draw = async (role) => {
    const { query } = parsePageQuery("chat", new URLSearchParams(`conv=${goldens.CHAT_CONV.id}`));
    const data = await loadPageData("chat", query, { now: () => NOW, env: {}, fleet: { parkedCount: async () => 0 }, fleetChat: chat }, { role, person: "ops" });
    return renderPage("chat", { session: { name: "ops", role }, query, data, fleetChat: null });
  };
  const viewer = await draw("viewer");
  assert.equal(viewer.status, 200);
  assert.deepEqual(asked, [], "nothing of the chat is read for a viewer");
  for (const said of ["What it never does", "Who may use it", "Every change it can bring", "How it is built", "you confirm its words"]) assert.ok(String(viewer.html).includes(said), said);
  assert.doesNotMatch(String(viewer.html), /data-chat-seed|data-chat-form|operator&#39;s own words|as-conv/);
  // Handed an operator's data by mistake, its panels still draw none of it.
  const handed = await renderPage("chat", { session: { name: "watcher", role: "viewer" }, query: {}, data: { now: NOW, fleetChat: { state: { running: true, state: "running" }, conversations: [{ id: "c4f21a9e0d3b7c6e5a10", title: "secret words", at: NOW }], conversation: goldens.CHAT_CONV } }, fleetChat: null });
  assert.doesNotMatch(String(handed.html), /secret words|gh-2f6a/);
  assert.equal((await draw("agent")).status, 403);
});

test("the console's Assistant is drawn by the cards' own rules, each copied whole", () => {
  const cards = ["WorkAssistant", "WorkAssistantCalm", "WorkAssistantChanges"].map((c) => readFileSync(new URL(`../../design/system/components/${c}/preview.html`, import.meta.url), "utf8")).join("\n");
  const bundle = readFileSync(new URL("../../design/system/components/bundle.css", import.meta.url), "utf8");
  const part = bundle.slice(bundle.indexOf("/* ============ the Assistant (issue #1364)"), bundle.indexOf("/* The console's own, for what the cards do not draw. */"));
  const rules = part.split("\n").slice(1).filter((l) => l.trim() !== "");
  assert.ok(rules.length > 60, `${rules.length} rules`);
  for (const rule of rules) assert.ok(cards.includes(rule), `a card holds: ${rule}`);
});

test("issue #1364: a card the console refused says so and offers a new one; no other card changes, and one already settled stays as it ended", () => {
  const card = (id) => ({ ...tool("dispatch_limit_add", proposal("limit-add", { limit: { scope: "project:web", day: 4 } })), toolCallId: id });
  const messages = [{ id: "a1", role: "assistant", parts: [card("c1"), card("c2")] }];
  const draw = (more) => drawBoth(threadTree(messages, { conv: "c1364cards0a1b2c3d4e", person: "ops", now: NOW, ...more }));
  assert.equal(draw({}).split("data-chat-review").length, 3, "both open");
  const one = draw({ refused: new Set(["a1:c1"]) });
  assert.equal(one.split("data-chat-review").length, 2, "the refused one has no Review");
  assert.equal(one.split("data-chat-again").length, 2);
  assert.match(one, /refused/);
  assert.doesNotMatch(draw({ refused: new Set(["a1:c1"]), settled: new Map([["a1:c1", { at: NOW, left: true }], ["a1:c2", { at: NOW, left: true }]]) }), /data-chat-again|refused/);
  assert.doesNotMatch(draw({ refused: new Set(["a1:c1"]), canConfirm: false }), /data-chat-again/);
});

test("issue #1364: an address of the console's own may be as long as a whole draft; a link in an answer may not", () => {
  const long = `/automation/triggers/new?draft=${"a".repeat(9000)}`;
  assert.match(drawBoth([h("a", { href: long }, "Open")]), /href="\/automation/);
  // A draft in a script whose letters take nine characters each in an address: what fits goes along, what does not opens the form empty, never no address.
  for (const n of [500, 1700]) {
    const href = fillHrefOf("trigger-add", { trigger: { kind: "cron", task: "\u65e5".repeat(n) } });
    assert.equal(href.includes("?draft="), n === 500);
    assert.match(drawBoth([h("a", { href }, "Fill")]), /href="\/automation/);
  }
  assert.doesNotMatch(drawBoth([h("a", { href: `/x?${"a".repeat(20_000)}` }, "Open")]), /href=/);
  const answer = threadTree([{ id: "a1", role: "assistant", parts: [text(`[Open](${long})`)] }], { conv: "c1364cards0a1b2c3d4e", person: "ops", now: NOW });
  assert.doesNotMatch(drawBoth(answer), /href="\/automation/);
});

test("issue #1364: why a pause waits is said the same for a card an earlier release kept", () => {
  for (const name of ["the Assistant", "the fleet chat"]) {
    const messages = [{ id: "a1", role: "assistant", parts: [tool("dispatch_pause", proposal("fleet-pause", {}, { why: `this pause would also stop ${name}, which is answering you` }))] }];
    assert.match(drawBoth(threadTree(messages, { conv: "c1364cards0a1b2c3d4e", person: "ops", now: NOW })), /This would stop the Assistant too, so it waits for you\./, name);
  }
});
