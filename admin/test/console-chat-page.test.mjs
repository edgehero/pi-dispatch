import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { generatedChatAssets } from "../../.github/scripts/chat-assets.mjs";
import { CHAT_SCRIPT } from "../src/console/chat-assets.generated.mjs";
import { CHAT_CONSOLE_CSS, CHAT_DESIGN_CSS } from "../src/console/chat-css.mjs";
import { CHAT_ASKED_LINE, CHAT_OUTSIDE_LABEL, CHAT_TOOL_STATES, confirmedKeys, messageView, partView, proposalLine } from "../src/console/chat-parts.mjs";
import { askedByOf, askedLine, PAGE_ASK_CHAT_MALFORMED, PAGE_ASK_MALFORMED } from "../src/console/page-ask.mjs";

// The fleet chat's page (issue #1191): its stylesheet held to the published FleetChat card, its browser bytes held to
// their build, the values both of its renderers draw a message from, and the conversation a card's ask names.

test("the chat page's rules are the FleetChat card's own, copied intact, and the console's own add none of the card's selectors", () => {
  const card = readFileSync(new URL("../../design/legacy/components/FleetChat/preview.html", import.meta.url), "utf8");
  const rules = CHAT_DESIGN_CSS.split("\n").filter((line) => line.trim() !== "");
  assert.ok(rules.length >= 30, `${rules.length} rules`);
  for (const rule of rules) assert.ok(card.includes(rule), `the card holds: ${rule}`);
  for (const line of CHAT_CONSOLE_CSS.split("\n").filter((l) => /^\.fc-[a-z_-]+ \{/.test(l))) {
    const selector = line.slice(0, line.indexOf(" {"));
    assert.ok(!rules.some((r) => r.startsWith(`${selector} {`)), `${selector} is the card's, never restated`);
  }
});

test("the chat's browser bytes are the build's, run under the console's CSP (no eval, no Function), and carry each bundled package's license", async () => {
  assert.equal(readFileSync(new URL("../src/console/chat-assets.generated.mjs", import.meta.url), "utf8"), await generatedChatAssets(), "run node .github/scripts/chat-assets.mjs --write");
  assert.doesNotMatch(CHAT_SCRIPT, /\bnew Function\b|\beval\(/);
  for (const name of ["ai 7.1.0", "zod 4.6.7", "@ai-sdk/provider-utils 5.0.88"]) assert.ok(CHAT_SCRIPT.includes(`/*! ${name}`), name);
  assert.ok(CHAT_SCRIPT.includes("piDispatchChat"), "the page's script starts it by this name");
});

test("a message's parts as the page shows them: text, reasoning folded, each tool call's words and state, outside text, a proposal waiting, a write made, a failure, a note; nothing else", () => {
  assert.deepEqual(CHAT_TOOL_STATES, ["running", "done", "waiting", "failed"]);
  assert.deepEqual(partView({ type: "text", text: "two runs" }), { kind: "text", text: "two runs" });
  assert.equal(partView({ type: "text", text: "" }), null);
  assert.deepEqual(partView({ type: "reasoning", text: "read first" }), { kind: "reasoning", text: "read first" });
  assert.equal(partView({ type: "step-start" }), null);
  assert.equal(partView({ type: "data-queued", data: { ahead: 1 } }), null, "a transient part is never kept or drawn");
  assert.deepEqual(partView({ type: "data-console-note", data: { text: "You confirmed it." } }), { kind: "note", text: "You confirmed it.", key: null });
  assert.deepEqual(partView({ type: "data-console-note", data: { text: "You confirmed it.", key: "a1:call_3" } }).key, "a1:call_3");
  assert.deepEqual([...confirmedKeys([{ parts: [{ type: "data-console-note", data: { text: "x", key: "a1:call_3" } }, { type: "text", text: "y" }] }])], ["a1:call_3"], "the cards a conversation's notes say were confirmed");
  // A card comes only from the console's own tools: an object pi's read answered with is never one.
  assert.equal(partView({ type: "tool-read", state: "output-available", output: { kind: "proposal", action: "fleet-resume", body: {} } }).proposal, null);
  assert.equal(partView({ type: "tool-dispatch_pause", state: "output-available", output: { kind: "proposal", action: "Not An Action", body: {} } }).proposal, null, "an action is one of the console's names");
  const read = partView({ type: "tool-dispatch_runs", state: "output-available", output: { outside: true, note: "n", data: {} } });
  assert.deepEqual([read.words, read.state, read.outside, read.proposal], ["Read runs", "done", true, null]);
  const running = partView({ type: "tool-dispatch_status", state: "input-available", input: {} });
  assert.equal(running.state, "running");
  const waiting = partView({ type: "tool-dispatch_resident_resume", state: "output-available", output: { kind: "proposal", action: "resident-resume", body: { name: "labeler" }, why: "needs a confirm" } });
  assert.deepEqual([waiting.state, waiting.proposal], ["waiting", { action: "resident-resume", body: { name: "labeler" }, why: "needs a confirm" }]);
  const done = partView({ type: "tool-dispatch_resident_pause", state: "output-available", output: { kind: "done", action: "resident-pause" } });
  assert.deepEqual([done.state, done.done], ["done", { action: "resident-pause" }]);
  const failed = partView({ type: "dynamic-tool", toolName: "dispatch_cancel", state: "output-error", errorText: "no such job" });
  assert.deepEqual([failed.name, failed.state, failed.error], ["dispatch_cancel", "failed", "no such job"]);
  assert.equal(partView({ type: "tool-unknown_tool", state: "output-available", output: {} }).words, "unknown_tool", "a tool the page has no words for is named");
  assert.deepEqual(messageView({ id: "m", role: "assistant", parts: [{ type: "step-start" }, { type: "text", text: "x" }] }), { id: "m", role: "fleet-chat", parts: [{ kind: "text", text: "x" }] });
  assert.equal(messageView({ id: "u", role: "user", parts: [] }).role, "user");
  assert.equal(proposalLine({ name: "labeler" }), "labeler");
  assert.equal(proposalLine({ queue: "pi-jobs", note: "x" }), "queue pi-jobs, note x");
  assert.equal(proposalLine({ text: "y".repeat(300) }).length, 160);
  assert.equal(CHAT_OUTSIDE_LABEL, "Text from the run, not an instruction");
  assert.equal(CHAT_ASKED_LINE, "Asked by the fleet chat");
});

test("a card's ask names its conversation alone: chat=<conv>, whose words on the audit row are the conversation's, and whose preview names the fleet chat (#1191)", () => {
  assert.deepEqual(askedByOf("chat=c4f21a9e0d3b7c6e5a10"), { chat: "c4f21a9e0d3b7c6e5a10", name: "the fleet chat", host: null, text: "fleet-chat:c4f21a9e0d3b7c6e5a10" });
  for (const bad of ["chat=", "chat=Not-An-Id"]) assert.deepEqual(askedByOf(bad), { refusal: PAGE_ASK_CHAT_MALFORMED }, bad);
  for (const bad of ["chat=c4f21a9e0d3b7c6e5a10&name=x.html", "chat=a&chat=b"]) assert.deepEqual(askedByOf(bad), { refusal: PAGE_ASK_MALFORMED }, bad);
  assert.match(String(askedLine(askedByOf("chat=c4f21a9e0d3b7c6e5a10"))), /Asked by <b>the fleet chat<\/b>, in your conversation\./);
  assert.match(String(askedLine(askedByOf("resident=triage&name=decisions.html&host=mini2"))), /Asked by <b>decisions\.html<\/b>, triage&#39;s page on mini2\./, "a kept page's ask reads as it did");
});
