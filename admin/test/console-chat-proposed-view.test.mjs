import assert from "node:assert/strict";
import { test } from "node:test";
import { projectViewDigest } from "@edgehero/pi-dispatch/project-view-store";
import { ACTION_AGENT_POLICIES } from "../src/action-policy.mjs";
import { CHAT_VIEW_WORDS, proposedViewAsk, proposedViewState } from "../src/console/chat-proposed-view.mjs";
import { partView, proposedViewOf } from "../src/console/chat-parts.mjs";
import { messageTree } from "../src/console/chat-view.mjs";
import { treeHtml } from "../src/console/chat-tree-html.mjs";
import { PAGE_UNASKABLE } from "../src/console/actions.mjs";
import { toolWriteResult } from "../src/tool-actions.mjs";
import { CHAT_VIEW_CONFIRMED_CONV, CHAT_VIEW_CONV } from "./helpers/chat-goldens.mjs";
import { CHAT_PROPOSAL, CHAT_VIEWS, chatViewCard } from "./helpers/chat-proposed-view-goldens.mjs";

// Issue #1328 (the WorkAssistantChanges card's p-wac-view): a view the Assistant proposed, in its answer: drawn by the console from what
// the project keeps, adopted by the person's own form, and never by anything the Assistant sends.

const textOf = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
const hidden = (html) => Object.fromEntries([...html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));

test("the card draws the proposal the project keeps, with the ordinary form that adopts it, bound to what it drew", async () => {
  const html = await chatViewCard();
  assert.equal((html.match(/<form\b/g) ?? []).length, 1);
  assert.match(html, /<form class="act" data-action="project-view-adopt"/);
  assert.deepEqual(hidden(html), { project: "web", proposal: CHAT_PROPOSAL.key, digest: CHAT_PROPOSAL.digest });
  assert.match(html, /class="wt/, "the view itself, drawn");
  assert.match(textOf(html), /Made through the Assistant/);
  assert.ok(textOf(html).includes(CHAT_VIEW_WORDS.foot));
  assert.doesNotMatch(html, /data-asked-by|data-chat-ask/, "no conversation is named: a card of the Assistant's may adopt nothing");
  const over = await chatViewCard({ views: { ...CHAT_VIEWS, views: [{ ...CHAT_PROPOSAL, by: { kind: "person", name: "sam" }, digest: "f".repeat(16) }] } });
  assert.equal(hidden(over).replace, "yes");
  assert.match(textOf(over), new RegExp(`Replaces the view ${CHAT_PROPOSAL.id} the project has.*Replace ${CHAT_PROPOSAL.id}`));
  // Issue #1329: a page of its own is named, with whose it is, and drawn by the preview alone.
  const spec = { id: CHAT_PROPOSAL.id, layout: "custom", source: "work", limit: 20, page: { resident: "triage", name: "deps.html" } };
  const custom = await chatViewCard({ views: { ...CHAT_VIEWS, proposals: CHAT_VIEWS.proposals.map((p) => (p.key === CHAT_PROPOSAL.key ? { ...p, spec } : p)) } });
  assert.match(textOf(custom), /deps\.html, a page triage keeps\. Adopt shows it to you/);
  assert.doesNotMatch(custom, /<iframe/);
});

test("one that changed, was adopted, went away or could not be read says so, and offers nothing to press but a link", async () => {
  const own = CHAT_VIEWS.proposals.filter((p) => p.key !== CHAT_PROPOSAL.key);
  const cases = [
    ["later", { ask: { digest: "e".repeat(16) } }],
    ["gone", { views: { ...CHAT_VIEWS, proposals: own } }],
    ["adopted", { views: { ...CHAT_VIEWS, proposals: own, views: [CHAT_PROPOSAL] } }],
    ["unread", { views: null }],
    ["unread", { views: { ...CHAT_VIEWS, proposals: null } }],
    ["unread", { projects: null }],
    ["project", { projects: ["api"] }],
    ["broken", { views: { ...CHAT_VIEWS, proposals: [{ ...CHAT_PROPOSAL, spec: null, broken: { field: "layout", rule: "must be one of board" } }] } }],
    ["readOnly", { readOnly: true }],
  ];
  for (const [words, opts] of cases) {
    const html = await chatViewCard(opts);
    assert.ok(textOf(html).includes(CHAT_VIEW_WORDS[words]), `${words}: ${textOf(html)}`);
    assert.doesNotMatch(html, /<form\b|<button\b/, words);
  }
  // Another author's proposal of the same id is not the Assistant's: without a digest it is never taken for it.
  assert.equal(proposedViewState({ views: [], proposals: [{ ...CHAT_PROPOSAL, by: { kind: "job", name: "gh-1" } }] }, { view: CHAT_PROPOSAL.id, digest: null }).state, "gone");
});

test("the names a conversation gives are judged, and are all it gives", () => {
  assert.deepEqual(proposedViewAsk({ project: "web", view: "lag" }), { project: "web", view: "lag", digest: null });
  for (const bad of [{ project: "../x", view: "lag" }, { project: "web", view: "<b>" }, { project: "web", view: "lag", digest: "zz" }, { project: null, view: "lag" }]) assert.equal(proposedViewAsk(bad), null);
  const tree = (conv, opts = {}) => conv.messages.map((m) => { const t = messageTree(m, opts); return t === null ? "" : String(treeHtml(t)); }).join("");
  assert.match(tree(CHAT_VIEW_CONV), /data-chat-view="migration-lag" data-chat-view-of="web" data-chat-view-digest="0123456789abcdef" data-slot-here/);
  const part = CHAT_VIEW_CONFIRMED_CONV.messages[1].parts[0];
  assert.equal(proposedViewOf(partView(part), null), null, "one that waits for the person's Confirm is no proposal of the project's yet");
  assert.equal(proposedViewOf(partView(part), { at: 1, left: true }), null, "one the person left is none either");
  assert.deepEqual(proposedViewOf(partView(part), { at: 1, left: false }), { project: "web", view: "migration-lag", digest: null });
  // An answer of another tool, or with names that are none, has no place for a view.
  const done = CHAT_VIEW_CONV.messages[1].parts[1];
  for (const forged of [{ ...done, type: "tool-dispatch_pause" }, { ...done, input: { project: "web", spec: { id: "\"><img" } } }, { ...done, input: null }, { ...done, output: { ...done.output, action: "project-view-adopt" } }]) assert.equal(proposedViewOf(partView(forged), null), null);
});

test("a proposal made says which one it is, so the answer can carry that one", () => {
  const spec = { id: "lag", source: "work", layout: "board" };
  assert.equal(toolWriteResult({ ok: true }, { action: "project-view-propose", out: { payload: { project: "web", spec } } }).digest, projectViewDigest(spec));
  assert.equal(toolWriteResult({ ok: true }, { action: "project-view-default", out: { payload: { project: "web", view: "lag" } } }).digest, undefined);
});

test("adopting stays a person's: no tool, no agent and no kept page may ask for it", () => {
  assert.equal(ACTION_AGENT_POLICIES["project-view-adopt"].mode, "person");
  assert.ok(PAGE_UNASKABLE.includes("project-view-adopt"));
});

test("every time in it is said whole: the conversation is read aloud, where an age is never said again", async () => {
  const table = { ...CHAT_PROPOSAL, spec: { version: 1, id: CHAT_PROPOSAL.id, title: "When", source: "work", layout: "table", columns: ["item", "since"], limit: 50 } };
  const card = await chatViewCard({ views: { ...CHAT_VIEWS, proposals: [table] } });
  const forms = [...card.matchAll(/<time[^>]*>/g)].map(([tag]) => /data-time="(\w+)"/.exec(tag)?.[1] ?? "ago");
  assert.ok(forms.length > 3, `${forms.length} times`);
  assert.deepEqual([...new Set(forms)], ["exact"]);
});
