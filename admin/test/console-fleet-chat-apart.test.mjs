import assert from "node:assert/strict";
import { test } from "node:test";
import { agentResidents, residentsForRole, residentsNeedingAPerson } from "../src/residents-view.mjs";
import { fleetResidentsNote, hostResidentsLine, isFleetChat, listedResidentsOf, overviewResidentsView, residentsOf } from "../src/console/panels/residents.mjs";
import { automationsOf } from "../src/console/panels/automation.mjs";
import { CHAT_STATE_WORDS, chatMoneyText, chatStateLine, messageView } from "../src/console/chat-parts.mjs";
import { chatDockHtml, chatStateHtml } from "../src/console/chat-dock.mjs";
import { chatStateOf } from "../src/console/chat-api.mjs";
import { fleetChatState, residentsForChat } from "../src/chat-service.mjs";
import { scrubDeep } from "../src/chat-scrub.mjs";
import { RESIDENTS_DRAW } from "./helpers/residents-goldens.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";

// Issue #1292, parts 1 and 3: the fleet chat (the resident entry with `console: true`) is in no resident list and no
// count of them, but stays in `dispatch_residents`, on its host's page and on its own page, each time marked as the
// fleet chat; its state is in the chat's header and on one line under Settings; its answers are drawn in a safe
// markdown subset, and a tool's outside text is a mark on its row, never an empty box.

const AT = "2026-10-08T15:39:00.000Z";
const row = (name, over = {}) => ({ name, entry: { worker: "build3", venue: "local", side: "model", models: [], dayHoldMicros: 3_000_000, restart: { maxRestarts: 5, withinMinutes: 10 }, ...over.entry }, status: { state: "running", reason: null, host: "build3", at: AT, heartbeatAgeMs: 1000, restarts: 0 }, paused: null, lease: { generation: 1, host: "build3" }, segments: [], elsewhere: null, ...over.row });
const SNAP = Object.freeze({ state: "read", unreadable: null, rows: [row("triage"), row("fleet-chat", { entry: { console: true } }), row("labeler", { entry: { side: "writer", dayHoldMicros: null } })] });
const view = (role = "operator", residents = SNAP) => ({ role, now: Date.parse(AT), data: { snapshot: { residents } } });

test("every role's row says which is the fleet chat, from the entry alone, and only that one carries the mark", () => {
  for (const rs of [residentsForRole(SNAP, "operator"), residentsForRole(SNAP, "viewer"), agentResidents(SNAP), agentResidents(residentsForRole(SNAP, "viewer"))]) {
    assert.deepEqual(rs.rows.map((r) => [r.name, r.fleetChat === true]), [["triage", false], ["fleet-chat", true], ["labeler", false]]);
    assert.ok(rs.rows.filter((r) => r.name !== "fleet-chat").every((r) => !("fleetChat" in r)), "no other row grows a key");
  }
  const needs = residentsNeedingAPerson({ ...SNAP, rows: SNAP.rows.map((r) => ({ ...r, status: { ...r.status, state: "refused", reason: "provider-unconfigured" } })) }, { now: Date.parse(AT) });
  assert.deepEqual(needs.map((n) => [n.name, n.need, n.fleetChat === true]), [["triage", "refused", false], ["fleet-chat", "refused", true], ["labeler", "refused", false]], "a need of the fleet chat's still needs a person, marked");
});

test("the one helper: the lists read the residents without the fleet chat, beside it; a block of the chat alone lists none", () => {
  for (const role of ["operator", "viewer", "agent"]) {
    const rs = listedResidentsOf(view(role));
    assert.deepEqual(rs.rows.map((r) => r.name), ["triage", "labeler"], role);
    assert.equal(rs.fleetChat.name, "fleet-chat");
    assert.equal(rs.state, "read");
    assert.deepEqual(residentsOf(view(role)).rows.map((r) => r.name), ["triage", "fleet-chat", "labeler"], "a resident's own page and the host page still find it");
    assert.ok(isFleetChat(residentsOf(view(role)).rows[1]));
  }
  const alone = listedResidentsOf(view("operator", { ...SNAP, rows: [SNAP.rows[1]] }));
  assert.deepEqual([alone.state, alone.rows, alone.fleetChat.name], ["none", [], "fleet-chat"]);
  const none = listedResidentsOf(view("operator", { ...SNAP, rows: [SNAP.rows[0]] }));
  assert.deepEqual([none.state, none.fleetChat, none.rows.length], ["read", null, 1]);
  assert.equal(listedResidentsOf({ role: "operator", data: {} }), null);
});

test("Overview's Residents card and the Automations list count and draw no fleet chat", () => {
  const ov = overviewResidentsView(view());
  assert.deepEqual([ov.total, ov.chips.map((c) => c.name)], [2, ["labeler", "triage"]]);
  assert.equal(overviewResidentsView(view("operator", { ...SNAP, rows: [SNAP.rows[1]] })), null, "the chat alone draws no card");
  const auto = automationsOf({ ...view(), data: { snapshot: { residents: SNAP, triggers: { triggers: [] } }, dispatchers: { list: { rows: [] } } } });
  assert.deepEqual(auto.rows.filter((r) => r.kind === "resident").map((r) => r.name), ["triage", "labeler"]);
});

test("the drawn pages: the Residents tab and its summary, Home's Always on, Automation's All leave it out; Needs you, its host, its own page and Settings mark it", async () => {
  const text = (s) => s.replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
  const tab = await RESIDENTS_DRAW["residents-fleet-chat.operator"]();
  assert.doesNotMatch(tab, /id="rs-fleet-chat"|href="\/automation\/residents\/fleet-chat"/, "no card, no link");
  // Issue #1359: the Always on list's numbers (the WorkResidentEdit card), the Assistant's share of what build3 reserves said.
  assert.match(text(tab), /Always on 2 on build3 Running 2 none held Settled today \$3\.89 of \$4\.00 in day holds Reserved on build3 2\.5 GiB 1\.25 cores, outside the job slots, the Assistant's share included/);
  assert.match(text(await RESIDENTS_DRAW["residents-only-chat.operator"]()), /No residents but the fleet chat, the console's own helper: its state is in the chat's header and under Settings\./);
  const overview = await RESIDENTS_DRAW["overview-residents-fleet-chat.operator"]();
  // Issue #1356: Home's Always on, under What pi did.
  const activity = overview.slice(overview.indexOf('id="p-wh-activity"'));
  const always = activity.slice(activity.indexOf("Always on"), activity.indexOf("</section>"));
  assert.ok(always.length > 0 && !/fleet-chat/.test(always), "Home's Always on draws no fleet chat");
  assert.equal((always.match(/<a class="chip /g) ?? []).length, 2, "its two residents");
  assert.match(text(overview), /fleet-chat fleet chat refused Why you [^]*? Open/, "its need is in Needs you, named as the fleet chat's");
  assert.doesNotMatch(await RESIDENTS_DRAW["overview-residents-only-chat.operator"](), /<h3 class="wf-h3">Always on<\/h3>/, "the chat alone: no Always on");
  const auto = await RESIDENTS_DRAW["automation-fleet-chat.operator"]();
  assert.doesNotMatch(auto, /\/automation\/residents\/fleet-chat/, "the Automations list lists no fleet chat");
  assert.match(text(auto), /Always on All of them .*\btriage\b.* Running .*\blabeler\b.* Running/, "its two always-on automations");
  assert.match(text(await RESIDENTS_DRAW["host-fleet-chat.operator"]()), /3 residents reserve 2\.5 GiB and 1\.25 cores[^]* fleet-chat on this machine is the fleet chat, the console's own helper: counted among them while it runs, and in no resident list\./);
  const page = await RESIDENTS_DRAW["resident-fleet-chat.operator"]();
  assert.match(page, /<h1>fleet-chat<\/h1>/, "its own page keeps working");
  assert.match(text(page), /The fleet chat: the console's own helper, opened with the chat button on an operator's pages, so no resident list draws it\./);
  for (const role of ["operator", "viewer"]) {
    const settings = await RESIDENTS_DRAW[`config-fleet-chat.${role}`]();
    assert.match(settings, /<p class="note" data-fleet-chat-line><span class="dot tone-running"><\/span> The fleet chat, <a class="code" href="\/automation\/residents\/fleet-chat">fleet-chat<\/a>: running, today \$0\.42 of its \$3\.00 day hold\./, role);
  }
});

test("dispatch_residents keeps the fleet chat's entry, marked, so the chat may read its own state", async () => {
  const d = { residents: { block: () => ({ entries: { triage: { side: "model" }, "fleet-chat": { side: "model", console: true }, labeler: { side: "writer" } } }), read: async (names, { spendFor }) => ({ residents: names.map((name) => ({ name, status: null })), unreadable: null, spendFor }) } };
  const got = await residentsForChat(d);
  assert.deepEqual(got.residents.map((r) => [r.name, r.fleetChat === true]), [["triage", false], ["fleet-chat", true], ["labeler", false]]);
  assert.deepEqual(got.spendFor, ["triage", "fleet-chat"]);
  assert.deepEqual(await residentsForChat({ residents: { block: () => ({ entries: {} }), read: async () => ({ unreadable: "ETIMEDOUT" }) } }), { unreadable: "ETIMEDOUT" });
});

test("the fleet chat's state carries today's spend against its hold in every state, from the day's ledger where it does not run", async () => {
  const at = new Date(1_000_000).toISOString();
  const block = { entries: { "fleet-chat": { console: true, side: "model", dayHoldMicros: 3_000_000 } } };
  const state = (r) => fleetChatState({ residents: { block: () => block, read: async () => ({ residents: [r] }) }, now: 1_001_000 });
  assert.deepEqual((await state({ status: null, paused: { kind: "person" }, spend: { day: "x", settledMicros: 1_000_000, heldMicros: 250_000 } })).spend, { todayMicros: 1_250_000, holdMicros: 3_000_000 });
  assert.deepEqual((await state({ status: null, paused: null, spend: { day: "x", unreadable: "ETIMEDOUT" } })).spend, { todayMicros: null, holdMicros: 3_000_000 }, "a ledger not read is not known, never 0");
  assert.deepEqual((await state({ status: { state: "running", at, spend: { todayMicros: 42, holdMicros: 3_000_000 } }, paused: null, spend: { day: "x", settledMicros: 9, heldMicros: 9 } })).spend, { todayMicros: 42, holdMicros: 3_000_000 }, "a running chat's spend is its status's own");
  const noHold = await fleetChatState({ residents: { block: () => ({ entries: { "fleet-chat": { console: true } } }), read: async () => ({ residents: [{ status: null, paused: null }] }) }, now: 1_001_000 });
  assert.equal(noHold.spend, undefined);
});

test("the header's words: each state a tone and a word, today's spend against its day hold, never a reason code", () => {
  assert.deepEqual(chatStateLine({ running: true, state: "running", name: "fleet-chat", spend: { todayMicros: 420_000, holdMicros: 3_000_000 } }), { tone: "running", word: "Running", money: "today $0.42 of its $3.00 day hold", name: "fleet-chat" });
  assert.deepEqual(chatStateLine({ running: false, state: "paused", reason: "crash-loop" }), { tone: "attention", word: "Paused", money: null, name: null });
  assert.equal(chatStateLine({ running: false, state: "something-new" }).word, "Not known", "a state this console does not know is never Running");
  assert.equal(chatStateLine({ running: false, state: "stopped" }).word, "Stopped");
  assert.equal(chatStateLine(null), null);
  for (const [state, [tone, word]] of Object.entries(CHAT_STATE_WORDS)) {
    const line = chatStateLine({ running: state === "running", state, reason: "auth-reauth-required", sentence: "x" });
    assert.deepEqual([line.tone, line.word], [tone, word]);
    assert.doesNotMatch(JSON.stringify(line), /auth-reauth-required/, "no reason code");
  }
  assert.equal(chatMoneyText(null, 3_000_000), "its day hold $3.00, today's spend not known");
  assert.equal(chatMoneyText(5, null), null);
  const drawn = String(chatStateHtml({ running: false, state: "spent", spend: { todayMicros: 3_000_000, holdMicros: 3_000_000 } }));
  assert.equal(drawn, '<p class="fc-state" data-chat-state><span class="dot tone-attention"></span><span><b>Day hold spent</b>, today $3.00 of its $3.00 day hold</span></p>');
  assert.equal(String(chatStateHtml(null)), '<p class="fc-state" data-chat-state hidden></p>');
  assert.match(String(chatDockHtml({ state: { running: true, state: "running" } })), /<\/div><\/div><p class="fc-state" data-chat-state><span class="dot tone-running"><\/span><span><b>Running<\/b><\/span><\/p><div class="fc-dockbar__body"/, "under the header's row, above the conversation");
});

test("chatStateOf: the state within its bound, else null; a slow or failing read never holds a page", async () => {
  assert.deepEqual(await chatStateOf({ state: async () => ({ running: true, state: "running" }) }), { running: true, state: "running" });
  assert.equal(await chatStateOf({ state: async () => { throw new Error("down"); } }), null);
  assert.equal(await chatStateOf({ state: async () => "running" }), null);
  assert.equal(await chatStateOf(null), null);
  const began = Date.now();
  assert.equal(await chatStateOf({ state: () => new Promise(() => {}) }, { ms: 30 }), null);
  assert.ok(Date.now() - began < 1000);
});

test("the bundle draws the header's state with the shell's own markup, and hides it for no state", async () => {
  const { setDockState } = await import("../src/console/chat-client.mjs");
  const doc = parseDocument(`<!doctype html><html><head></head><body>${chatDockHtml({ state: null })}</body></html>`);
  const state = { running: false, state: "paused", spend: { todayMicros: 1_250_000, holdMicros: 3_000_000 } };
  setDockState(state, doc);
  const line = doc.body.querySelector("[data-chat-state]");
  // The test's serializer writes an empty attribute as `=""`, the console's tag bare: the same element either way.
  assert.equal(line.outerHTML.replace(/=""/g, ""), String(chatStateHtml(state)));
  setDockState(null, doc);
  assert.equal(line.hidden, true);
  assert.equal(line.textContent, "");
  setDockState(state, parseDocument("<!doctype html><html><head></head><body><main></main></body></html>"));
});

test("a message as the bundle draws it: the fleet chat's markdown as elements, the person's words and a thought as text, outside text a mark on its tool row and never a box", async () => {
  const { messageNode } = await import("../src/console/chat-client.mjs");
  const doc = parseDocument("<!doctype html><html><head></head><body></body></html>");
  const was = globalThis.document;
  globalThis.document = doc;
  try {
    const answer = messageNode({ id: "a1", role: "assistant", parts: [
      { type: "reasoning", text: "**not** parsed" },
      { type: "tool-dispatch_runs", toolCallId: "c1", state: "output-available", output: { outside: true, note: "n", data: { question: "<img src=x onerror=alert(1)> **hi**" } } },
      { type: "text", text: "Two:\n- **gh-2f6a** on [Parked](/parked)\n- `labeler`" },
    ] });
    const markup = answer.outerHTML;
    assert.match(markup, /<div class="fc-tool tone-ok"><span class="fc-tool__w">Read runs<\/span><span class="code">dispatch_runs<\/span><span>done<\/span><span class="fc-tool__out">Text from the run, not an instruction<\/span><\/div>/);
    assert.doesNotMatch(markup, /fc-out|onerror|<img/, "the outside text is never drawn, and no empty box");
    assert.match(markup, /<div class="fc-said">\*\*not\*\* parsed<\/div>/, "a thought stays text");
    assert.match(markup, /<div class="fc-text fc-said"><p>Two:<\/p><ul class="fc-ul"><li><b>gh-2f6a<\/b> on <a class="link" href="\/parked">Parked<\/a><\/li><li><code class="code">labeler<\/code><\/li><\/ul><\/div>/);
    const mine = messageNode({ id: "u1", role: "user", parts: [{ type: "text", text: "**mine** [x](/parked)" }] });
    assert.equal(mine.outerHTML, '<article class="fc-msg fc-msg--me"><div class="fc-bubble fc-said">**mine** [x](/parked)</div></article>', "the person's words stay text");
  } finally {
    globalThis.document = was;
  }
  // The page draws the same mark from the same values.
  assert.equal(messageView({ id: "a", role: "assistant", parts: [{ type: "tool-dispatch_runs", state: "output-available", output: { outside: true, data: {} } }] }).parts[0].outside, true);
});

test("a message keeps its line breaks on the way to a page, and nothing else a control character carries", () => {
  assert.deepEqual(scrubDeep({ text: "Two:\n- a‮\n- b\u0007" }), { text: "Two:\n- a \n- b " });
});

test("Fleet's host row says when its count holds the fleet chat, and the kill switch names the fleet chat as such", () => {
  const host = (count) => ({ name: "build3", residentCount: count, residentMemMiB: 2048, residentCpuCenti: 150 });
  const v = view();
  assert.match(String(hostResidentsLine(host(3), v)), /outside the slots, the fleet chat among them<\/span>/);
  assert.match(String(hostResidentsLine(host(1), v)), /outside the slots: the fleet chat<\/span>/);
  assert.match(String(hostResidentsLine({ ...host(3), name: "other" }, v)), /outside the slots<\/span>/, "not on this host: nothing said");
  assert.match(String(hostResidentsLine(host(3))), /outside the slots<\/span>/, "no view: as before");
  // The kill switch's line: the fleet chat by that name, and with it alone the link goes to its own page.
  const all = String(fleetResidentsNote(v));
  assert.match(all, /automations labeler, triage and the fleet chat \(fleet-chat\)/);
  assert.match(all, /href="\/automation\/residents"/);
  const alone = String(fleetResidentsNote(view("operator", { ...SNAP, rows: [SNAP.rows[1]] })));
  assert.match(alone, /stops the fleet chat \(fleet-chat\)/);
  assert.match(alone, /<a href="\/automation\/residents\/fleet-chat">The fleet chat<\/a>/);
});

// ---- issue #1359, the owner's decision 2: the Assistant's proposal of a new automation fills New automation's form ----------

test("a new automation's proposal is a card that fills New automation's form, on the page and in the bundle alike, and confirms nothing", async () => {
  const { CHAT_FILL_LABEL, CHAT_FILL_PATH, CHAT_FILLED_WORDS, fillHrefOf } = await import("../src/console/chat-parts.mjs");
  const { PAGE_PATHS } = await import("../src/console/addresses.mjs");
  const { proposalCardHtml } = await import("../src/console/panels/chat.mjs");
  const { messageNode } = await import("../src/console/chat-client.mjs");
  assert.equal(CHAT_FILL_PATH, PAGE_PATHS["trigger-add"]);
  const trigger = { kind: "label", forge: "github", labels: ["pi:fix"], flow: "fix", maxTurns: "none" };
  const message = { id: "a1", role: "assistant", parts: [{ type: "tool-dispatch_trigger_add", toolCallId: "c1", state: "output-available", output: { kind: "proposal", action: "trigger-add", body: { trigger }, why: "this action needs the person's confirm" } }] };
  const view = messageView(message).parts[0];
  assert.equal(view.proposal.fill, `${CHAT_FILL_PATH}?draft=${encodeURIComponent(JSON.stringify(trigger))}`);
  assert.equal(fillHrefOf("trigger-edit", { trigger }), null, "any other proposal keeps its Review");
  assert.equal(fillHrefOf("trigger-add", { trigger: { task: "x".repeat(5000) } }), CHAT_FILL_PATH, "too much to carry opens the form empty, never a card that writes");
  const page = String(proposalCardHtml(view.proposal, "conv1", "a1:c1"));
  assert.match(page, new RegExp(`<a class="btn btn--sm" href="${view.proposal.fill.replace(/[?]/g, "\\?")}" data-chat-fill>${CHAT_FILL_LABEL}</a>`), "with no call to name, the draft alone");
  // With its call, the link names the card it came from, which New automation reads back in the person's conversation.
  const named = String(proposalCardHtml(view.proposal, "conv1abcd", "a1:c1", { call: "c1" }));
  assert.ok(named.includes(`${view.proposal.fill}&amp;from=${encodeURIComponent("conv1abcd:c1")}`), named);
  assert.doesNotMatch(page, /data-chat-review|Review and confirm/);
  assert.ok(String(proposalCardHtml(view.proposal, "conv1", "a1:c1", { confirmed: true })).includes(CHAT_FILLED_WORDS.replace(/'/g, "&#39;")));
  // Its head names what it proposes in the form's fields, never an object's word.
  assert.match(page, /<b>New automation<\/b> kind label, forge github, labels \[&quot;pi:fix&quot;\], flow fix, maxTurns none<\/span><\/p><div class="fc-card__a">/, "and no word that it waits for a confirm");
  const doc = parseDocument("<!doctype html><html><head></head><body></body></html>");
  const was = globalThis.document;
  globalThis.document = doc;
  try {
    const node = messageNode(message, { conv: "conv1" });
    const markup = node.outerHTML;
    assert.match(markup, /data-chat-fill/);
    assert.ok(markup.includes(CHAT_FILL_LABEL));
    assert.doesNotMatch(markup, /data-chat-review|Review and confirm/);
  } finally {
    globalThis.document = was;
  }
});

test("New automation opened from a proposal draws its fields filled, as a draft, and writes nothing", async () => {
  const { TRIGGER_ADD_FIELDS } = await import("../src/write-plans.mjs");
  const { DRAFT_FIELDS, EDIT_WORDS, newParts } = await import("../src/console/panels/automation-edit.mjs");
  const { parsePageQuery } = await import("../src/console/pages.mjs");
  assert.deepEqual([...DRAFT_FIELDS].sort(), [...new Set(Object.values(TRIGGER_ADD_FIELDS).flat())].sort(), "a draft fills what the add takes, and nothing else");
  const trigger = { kind: "comment", forge: "gitlab", phrase: "@pi please", flow: "fix", model: "claude-haiku-4-5", provider: "anthropic", maxTurns: "none", progress: true };
  const parsed = parsePageQuery("trigger-add", new URLSearchParams({ draft: JSON.stringify(trigger) }));
  assert.deepEqual(parsed.query.draft, trigger);
  for (const bad of [JSON.stringify({ name: "a person's" }), "{", JSON.stringify(["kind"]), JSON.stringify({ kind: { nested: true } })]) assert.match(parsePageQuery("trigger-add", new URLSearchParams({ draft: bad })).refusal, /^draft must be/, bad);
  const view = { role: "operator", query: parsed.query, data: { triggerEditor: { forges: ["github", "gitlab"], backends: ["local"], flows: ["fix"], defaults: { maxTurns: 30 } }, snapshot: {} } };
  const markup = String(newParts(view));
  // No card read back: a link's fields, filled in all the same.
  assert.ok(markup.includes(EDIT_WORDS.linked.replace(/'/g, "&#39;")));
  assert.match(markup, /<option value="gitlab" selected>/);
  assert.match(markup, /<option value="comment" selected>/);
  assert.match(markup, /name="phrase" aria-label="Phrase" value="@pi please"/);
  assert.match(markup, /name="flow" aria-label="Skill"[^>]*value="fix"/);
  assert.match(markup, /name="model" aria-label="Model" value="claude-haiku-4-5"/);
  assert.match(markup, /name="maxTurnsNone" checked/);
  assert.match(markup, /name="progress" aria-label="Say its steps" checked/);
  // A form, never a write: its Save previews it, and the person's Confirm writes it.
  assert.match(markup, /<form class="act" id="wae-new" data-action="automation-add"/);
});

test("a new automation's card counts the fields past its line, and the page calls a draft the Assistant's only where the person's own card proposed it", async () => {
  const { fillLine, draftCardHolds } = await import("../src/console/chat-parts.mjs");
  const { loadPageData, parsePageQuery } = await import("../src/console/pages.mjs");
  const { EDIT_WORDS, newParts } = await import("../src/console/panels/automation-edit.mjs");
  assert.equal(fillLine({ kind: "label", flow: "fix" }), "kind label, flow fix");
  const long = { kind: "cron", id: "docs-links", pattern: "0 2 * * *", folder: "/srv/docs", task: "Look for broken links in docs/ and fix them. Change nothing else, and say what you changed.", flow: "fix", model: "claude-haiku-4-5", provider: "anthropic", progress: true };
  const said = fillLine(long);
  assert.match(said, /, and \d+ more$/, said);
  assert.ok(!said.includes("...,") || said.length < 260, said);
  assert.ok(said.replace(/, and \d+ more$/, "").length <= 160, "the line keeps to its room and counts the rest, never cut inside a field");
  const trigger = { kind: "label", forge: "github", labels: ["pi:fix"], flow: "fix", maxTurns: 60 };
  const conversation = { id: "conv1abcd", messages: [{ id: "m1", role: "assistant", parts: [{ type: "tool-dispatch_trigger_add", toolCallId: "c1", state: "output-available", output: { kind: "proposal", action: "trigger-add", body: { trigger }, why: "this action needs the person's confirm" } }] }] };
  assert.equal(draftCardHolds(conversation, "c1", trigger), true);
  assert.equal(draftCardHolds(conversation, "c1", { ...trigger, maxTurns: "none" }), false, "other fields than the card's");
  assert.equal(draftCardHolds(conversation, "c2", trigger), false, "another call");
  const query = (from) => parsePageQuery("trigger-add", new URLSearchParams({ draft: JSON.stringify(trigger), ...(from ? { from } : {}) })).query;
  assert.match(parsePageQuery("trigger-add", new URLSearchParams({ from: "conv1abcd:c1" })).refusal, /^from must name a card/, "a card names a draft");
  const reads = [];
  const deps = { fleetChat: { conversation: async (person, id) => { reads.push([person, id]); return id === "conv1abcd" ? conversation : null; } } };
  const drawn = async (q) => {
    const data = await loadPageData("trigger-add", q, deps, { role: "operator", person: "ops" });
    return String(newParts({ role: "operator", query: q, data: { ...data, triggerEditor: { forges: ["github"], backends: ["local"], flows: ["fix"], defaults: { maxTurns: 30, maxCostUsd: "8.00" } }, snapshot: {} } }));
  };
  const esc = (t) => t.replace(/'/g, "&#39;");
  const fromCard = await drawn(query("conv1abcd:c1"));
  assert.ok(fromCard.includes(esc(EDIT_WORDS.drafted)), "the person's own card proposed these fields");
  assert.deepEqual(reads, [["ops", "conv1abcd"]]);
  for (const q of [query(null), query("conv2abcd:c1"), query("conv1abcd:c9")]) {
    const page = await drawn(q);
    assert.ok(page.includes(esc(EDIT_WORDS.linked)) && !page.includes(esc(EDIT_WORDS.drafted)), "a link's fields, from no card of the person's");
  }
  // Each part says what the draft set, and the Limits part it sets a limit in is open.
  const part = (page, key) => page.slice(page.indexOf(`data-entry-part="${key}"`), page.indexOf("</summary>", page.indexOf(`data-entry-part="${key}"`)));
  assert.match(part(fromCard, "start"), /<span>an issue gets pi:fix on GitHub<\/span>/);
  assert.match(part(fromCard, "runs"), /<span>the skill fix<\/span>/);
  assert.match(part(fromCard, "limits"), /<span>the deployment&#39;s \$8\.00 a run; 60 turns<\/span>/);
  assert.match(part(fromCard, "limits"), /^data-entry-part="limits" data-gets-part open>/);
  assert.doesNotMatch(part(fromCard, "start"), / open>/, "a filled part is closed, as the card draws one");
  const lifted = parsePageQuery("trigger-add", new URLSearchParams({ draft: JSON.stringify({ ...trigger, maxTurns: "none" }) })).query;
  assert.match(part(String(newParts({ role: "operator", query: lifted, data: { triggerEditor: { forges: ["github"], defaults: { maxCostUsd: "8.00" } }, snapshot: {} } })), "limits"), /; no turn limit<\/span>/);
});
