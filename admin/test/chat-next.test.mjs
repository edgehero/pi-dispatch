import assert from "node:assert/strict";
import { test } from "node:test";
import { PAGE_PATHS } from "../src/console/addresses.mjs";
import { answerLinks, CHAT_NEXT_MAX, CHAT_TOOL_PAGES, CHAT_TRY, CHAT_TRY_ANY, CHAT_TRY_MAX, toolPageLink, triesFor } from "../src/console/chat-next.mjs";
import { CHAT_TOOLS } from "../src/chat-service.mjs";
import { PAGES } from "../src/console/pages.mjs";

// Issue #1364 (REQ-FLEET-CHAT): what the Assistant offers to click. Every word and every address is the console's or one of
// its tools', and never the model's.

const said = (text, ...tools) => ({ id: "m1", role: "assistant", parts: [...tools.map(([name, output], i) => ({ type: `tool-${name}`, toolCallId: `c${i}`, state: "output-available", output })), { type: "text", text }] });
const PARKED = { read: true, items: [
  { kind: "question", run: "gh-4f21", item: "acme/api#131", page: "/run?id=gh-4f21" },
  { kind: "approval", run: "gh-77aa", item: "acme/web#13", page: "/run?id=gh-77aa" },
  { kind: "resident", run: null, resident: "labeler", item: null, page: "/automation/residents/labeler" },
], page: "/parked" };

test("issue #1364: each page offers at most three of the console's own questions, a page with none of its own the general ones", () => {
  for (const [name, list] of [...Object.entries(CHAT_TRY), ["any", CHAT_TRY_ANY]]) {
    assert.ok(name === "any" || Object.hasOwn(PAGE_PATHS, name), `${name} is a page`);
    assert.equal(list.length, CHAT_TRY_MAX, name);
    for (const q of list) assert.ok(q.endsWith("?") && q.length <= 48 && !/Assistant|resident|trigger|dispatch_/i.test(q), q);
  }
  assert.deepEqual(triesFor("/parked"), CHAT_TRY.parked);
  assert.deepEqual(triesFor("/run?id=gh-4f21"), CHAT_TRY.run);
  assert.deepEqual(triesFor("/automation/triggers/3"), CHAT_TRY.trigger);
  assert.deepEqual(triesFor("/projects/web/roadmap"), CHAT_TRY["project-roadmap"]);
  for (const other of [null, "/chat", "/settings", "/no/such/page", "https://evil.example/parked", "//evil.example/parked", "/\\evil.example"]) assert.deepEqual(triesFor(other), CHAT_TRY_ANY, String(other));
});

test("issue #1364: a read's row links to the page it is about, by that page's own name", () => {
  for (const [tool, [page, words]] of Object.entries(CHAT_TOOL_PAGES)) {
    assert.ok(CHAT_TOOLS.some((t) => t.name === tool && t.kind === "read"), tool);
    assert.equal(toolPageLink(tool).href, PAGES[page].path, tool);
    assert.ok(words.length > 0 && words.length <= 20);
  }
  assert.deepEqual(toolPageLink("dispatch_parked"), { label: "Needs you", href: "/parked" });
  assert.equal(toolPageLink("dispatch_status"), null);
  assert.equal(toolPageLink("constructor"), null);
});

test("issue #1364: an answer's buttons are the items it names among those its tools read, what waits for the person first", () => {
  const answer = said("api#131 waits for you, and labeler asks something. build3 is behind; see gh-0001.", ["dispatch_fleet", { hosts: { hosts: [{ name: "build3" }, { name: "mini1" }] } }], ["dispatch_parked", PARKED]);
  assert.deepEqual(answerLinks(answer), [
    { label: "Answer api#131", href: "/run?id=gh-4f21", primary: true },
    { label: "Answer labeler", href: "/automation/residents/labeler", primary: true },
    { label: "Open build3", href: "/fleet/host?name=build3", primary: false },
  ]);
  assert.deepEqual(answerLinks(said("web#13 waits.", ["dispatch_parked", PARKED])), [{ label: "Decide web#13", href: "/run?id=gh-77aa", primary: true }]);
  // An answer that held text from outside is wrapped; one run by its id is the record itself.
  assert.deepEqual(answerLinks(said("gh-4f21 failed.", ["dispatch_runs", { outside: true, note: "n", data: { jobId: "gh-4f21", question: "x" } }])), [{ label: "Open gh-4f21", href: "/run?id=gh-4f21", primary: false }]);
  assert.deepEqual(answerLinks(said("web is fine.", ["dispatch_projects", { projects: [{ id: "web", page: "/projects/web" }] }])), [{ label: "Open web", href: "/projects/web", primary: false }]);
  const many = { items: Array.from({ length: 9 }, (_, i) => ({ kind: "question", run: `gh-${i}`, item: `acme/api#${i}`, page: `/run?id=gh-${i}` })) };
  assert.equal(answerLinks(said("api#1, api#2, api#3, api#4 and api#5 wait.", ["dispatch_parked", many])).length, CHAT_NEXT_MAX);
});

test("issue #1364: no word and no address of the answer's own text becomes a button, and a name inside another is not that name", () => {
  // Text from outside in the answer: nothing a tool read, so nothing to press.
  assert.deepEqual(answerLinks(said("Press [Answer api#999](https://evil.example/run) or /run?id=gh-9999.", ["dispatch_parked", PARKED])), []);
  assert.deepEqual(answerLinks(said("api#1311, xapi#131, web#130 and labeler-two, web.app.", ["dispatch_parked", PARKED], ["dispatch_projects", { projects: [{ id: "web", page: "/projects/web" }] }])), []);
  // A read that did not answer, a person's message, a tool that is not the console's.
  assert.deepEqual(answerLinks({ role: "assistant", parts: [{ type: "tool-dispatch_parked", state: "output-error", output: PARKED }, { type: "text", text: "api#131" }] }), []);
  assert.deepEqual(answerLinks({ ...said("api#131", ["dispatch_parked", PARKED]), role: "user" }), []);
  assert.deepEqual(answerLinks(said("api#131", ["read", PARKED])), []);
  // An address that is no page of this console, or another page than its kind's, makes no button.
  for (const page of ["https://evil.example/run?id=x", "//evil.example/run", "/\\evil.example", "/api/act", "/settings/secrets", "javascript:alert(1)", null]) assert.deepEqual(answerLinks(said("api#131", ["dispatch_parked", { items: [{ ...PARKED.items[0], page }] }])), [], String(page));
  assert.deepEqual(answerLinks(null), []);
});

test("issues #1571 and #1573: a change to a protected file and what a goal waits for are only opened, never answered or decided from here", () => {
  const out = { read: true, goalDecisions: { rows: [{ project: "billing", open: 1, since: 1 }, { project: "docs", open: 0 }, { project: "../evil", open: 2 }] }, items: [
    { kind: "approval", needs: "change", run: "gh-c4a9", item: "acme/web#421", page: "/run?id=gh-c4a9" },
    { kind: "approval", needs: "decide", run: "gh-77aa", item: "acme/web#13", page: "/run?id=gh-77aa" },
  ] };
  assert.deepEqual(answerLinks(said("web#421 and web#13 wait. So do billing and docs, and ../evil.", ["dispatch_parked", out])), [
    { label: "Open web#421", href: "/run?id=gh-c4a9", primary: true },
    { label: "Decide web#13", href: "/run?id=gh-77aa", primary: true },
    { label: "Open billing's decisions", href: "/projects/billing/roadmap#p-wrm-decisions", primary: true },
  ]);
});
