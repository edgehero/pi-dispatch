import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { after, test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { RESIDENT_MESSAGE_RECORD_REASONS, RESIDENT_MESSAGE_REFUSALS, makeResidentMessages } from "@edgehero/pi-dispatch/resident-messages";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { RESIDENT_MESSAGES_SEED, SEED_NAMES, dumpResidentThreads, readResidentMessagesSeed, seedKeys, seedResidentThreads, seededThread } from "./helpers/resident-messages-seed.mjs";
import { MESSAGES_FILE, MESSAGES_OLDER_READ, MESSAGES_PAUSED_READ, drawMessages, messagesPageDeps } from "./helpers/residents-goldens.mjs";
import { ACTION_AGENT_POLICIES } from "../src/action-policy.mjs";
import { CHAT_TOOLS, residentsForChat } from "../src/chat-service.mjs";
import { pageForChat } from "../src/chat-reads.mjs";
import { html } from "../src/console/html.mjs";
import { makeLiveHub } from "../src/console/live.mjs";
import { PAGES, loadPageData, pageOfPath, pagePanels, pageQueryString, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { MESSAGE_REFUSED_WORDS, MESSAGES_UNKNOWN_TEXT, MESSAGES_VIEWER_TEXT, messagesFileUnreadText, messagesNoPeopleText, messagesOlderWorkerText, messagesWaitText } from "../src/console/panels/resident-page.mjs";
import { RESIDENT_ACTIONS, RESIDENT_MESSAGE_REFUSAL_WORDS } from "../src/console/resident-actions.mjs";
import { makeResidentsService } from "../src/residents-view.mjs";
import { TOOL_ACTIONS } from "../src/tool-actions.mjs";

// Issue #1266: a resident's Messages on its console page (the WorkResidentMessagesCalm card), its two actions (`resident-message`,
// `resident-message-withdraw`), who reads what of them, and the seed its goldens are drawn from.

const url = process.env.VALKEY_TEST_URL;
const live = url ? {} : { skip: "needs VALKEY_TEST_URL" };
let redis = null;
/** Database 0, the suite's shared never-flushed database: every name and id here is fresh and its keys removed after. */
function client() {
  if (redis === null) {
    const u = new URL(url);
    u.pathname = "/0";
    redis = makeRedisClient(u.toString());
    redis.on("error", () => {});
  }
  return redis;
}
const cleanups = [];
after(async () => {
  for (const keys of cleanups) if (keys.length > 0) await client().del(...keys);
  if (redis !== null) await redis.quit();
});
const freshName = (lead) => `${lead}${randomBytes(5).toString("hex")}`;

test("the goldens' threads are what the worker's own store writes for their story, on a real Valkey; UPDATE_CONSOLE_FIXTURES=1 writes them again (#1266)", live, async () => {
  const names = { self: freshName("s"), partner: freshName("p"), stranger: freshName("x") };
  const idPrefix = randomBytes(4).toString("hex");
  const keys = seedKeys(names, Array.from({ length: 12 }, (_, i) => `${idPrefix}${(i + 1).toString(16).padStart(24, "0")}`));
  cleanups.push(keys);
  const { ids } = await seedResidentThreads(client(), names, { idPrefix });
  assert.equal(ids.length, 10, "ten records: eight a person or a resident sent, one refused, one answer");
  const dumped = await dumpResidentThreads(client(), names, { idPrefix });
  if (process.env.UPDATE_CONSOLE_FIXTURES === "1") writeFileSync(RESIDENT_MESSAGES_SEED, `${JSON.stringify(dumped, null, 2)}\n`);
  assert.deepEqual(dumped, readResidentMessagesSeed(), "the seed the goldens read is the store's own writes; write it again and read the goldens' diff");
  assert.deepEqual(Object.keys(dumped.threads), [SEED_NAMES.self, SEED_NAMES.partner]);
});

// ---- the panel, by role ------------------------------------------------------------------------------------------------

const seed = readResidentMessagesSeed();
/** Every seeded record's words, and the people who sent them: none of them may reach a viewer's page. */
const WORDS = Object.values(seed.records).map((r) => r.text).filter((t) => t !== "");
const PEOPLE = [...new Set(Object.values(seed.records).filter((r) => r.from.kind === "person").map((r) => r.from.by))];
/** Its Messages tab's panels, all of them, or one by its id. */
const panelOf = (doc, id = null) => [...doc.matchAll(/<section id="([^"]+)" data-panel>[^]*?<\/section>/g)].filter((m) => (id === null ? m[1].startsWith("p-wrmc-") : m[1] === id)).map((m) => m[0]).join("\n");
/** The same of the panels a live tick sends. */
const drawnOf = (panels) => panels.filter((p) => p.id.startsWith("p-wrmc-")).map((p) => p.html).join("\n");
/** A sentence as the page's markup escapes it. */
const esc = (s) => String(html`${s}`);

test("a viewer's page holds no message's words, no person's name and no box, only counts and states; an operator's holds them all (#1266)", async () => {
  const op = await drawMessages();
  for (const words of WORDS) assert.ok(op.includes(esc(words)), `an operator reads: ${words}`);
  assert.match(panelOf(op), /data-action="resident-message"/);
  assert.match(panelOf(op, "p-wrmc-talk"), /data-action="resident-message-withdraw"/, "in the talk");
  assert.match(panelOf(op, "p-wrmc-all"), /data-action="resident-message-withdraw"/, "and in the thread behind it");
  const viewer = await drawMessages({ role: "viewer" });
  for (const words of WORDS) for (const piece of words.split(/[ :.,?]+/).filter((w) => w.length > 9)) assert.ok(!viewer.includes(piece), `a viewer's page holds no word of a message: ${piece}`);
  // "nightly" and "flaky-test" are words of two messages and of nothing else on the page.
  for (const word of ["nightly tidy", "flaky-test", "weekly sort report", "failing endpoint"]) assert.ok(!viewer.includes(word), word);
  const panel = panelOf(viewer);
  for (const by of PEOPLE) assert.ok(!new RegExp(`(?:<b>|<small>|<span>)${by}(?:</b>|, )`).test(panel), `no person's name: ${by}`);
  assert.doesNotMatch(panel, /<form|<textarea|lp-m-/, "no box, no Withdraw, no anchor that names a message");
  assert.ok(panel.includes(esc(MESSAGES_VIEWER_TEXT)));
  assert.match(panel, /2 wait for an answer/, "the count, as an operator reads it");
  assert.match(panel, /Withdrawn before it was delivered/, "and each state");
  // An answer: what a viewer may know, in words under its message, and no box holding a name and a time alone.
  assert.match(panel, /<small>Answered <time datetime="[^"]+"[^>]*>[^<]+<\/time> by triage\. Its words are operators&#39;\.<\/small>/);
  assert.doesNotMatch(panel, /rs-re/, "no answer box");
  assert.match(panelOf(op), /<p class="rs-re"><b>triage<\/b> · <time/, "an operator's answer box");
  assert.match(panelOf(op), /<small>Answered <time datetime="[^"]+"[^>]*>[^<]+<\/time><\/small>/, "its message's line, the box naming who");
});

test("a live tick's load is an operator's, drawn for every role: a viewer's panel from it still holds no word and no name (#1266)", async () => {
  const { deps, query } = await messagesPageDeps({ thread: (name) => seededThread(name) });
  const data = await loadPageData("resident-messages", query, deps, { live: true });
  assert.equal(data.residentThread.words, true, "the shared load keeps the words");
  const panels = await pagePanels("resident-messages", { query, session: { name: "vic", role: "viewer" }, data, readOnly: false });
  const panel = drawnOf(panels);
  for (const words of WORDS) assert.ok(!panel.includes(words.slice(0, 20)), `drawn for a viewer, no word: ${words}`);
  for (const by of PEOPLE) assert.ok(!panel.includes(`<b>${by}</b>`) && !panel.includes(`>${by}, `), by);
  // The refused record's word and why, an operator's, as the first render of a viewer's page draws it: refused alone.
  assert.match(panel, /Refused: nothing was delivered\./);
  for (const word of Object.keys(MESSAGE_REFUSED_WORDS)) assert.ok(!panel.includes(`<span class="code">${word}</span>`), `no refused word for a viewer: ${word}`);
  assert.ok(!panel.includes(esc(MESSAGE_REFUSED_WORDS["not-declared"]({ from: { kind: "resident" } }))));
  const first = await loadPageData("resident-messages", query, deps, { role: "viewer" });
  assert.equal(panel, drawnOf(await pagePanels("resident-messages", { query, session: { name: "vic", role: "viewer" }, data: first, readOnly: false })), "a live tick draws a viewer's panel as its first render does");
  const forOperator = drawnOf(await pagePanels("resident-messages", { query, session: { name: "ops", role: "operator" }, data, readOnly: false }));
  assert.ok(forOperator.includes("Check acme/web#88 before the nightly tidy."));
  assert.ok(forOperator.includes(`Refused: ${esc(MESSAGE_REFUSED_WORDS["not-declared"]({ from: { kind: "resident" } }))}. Nothing was delivered (<span class="code">not-declared</span>).`), "an operator reads why");
});

test("an entry the page could not read (the triggers file unreadable, or not loading here): its thread is still read and drawn, the file is said to be what was not read, and there is no box, no Message it and no Withdraw (#1266)", async () => {
  for (const local of [{ block: "unreadable", code: "EACCES" }, { block: "invalid", newer: true }, { block: "invalid", newer: false }]) {
    let asked = 0;
    const { deps, query } = await messagesPageDeps({ thread: (name) => (asked++, seededThread(name)), local });
    const data = await loadPageData("resident-messages", query, deps, { role: "operator" });
    assert.equal(asked, 1, `the thread is read: ${JSON.stringify(local)}`);
    assert.equal(data.residentThread.state, "read");
    const doc = String((await renderPage("resident-messages", { query, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, maxStreams: 4 })).html);
    const panel = panelOf(doc);
    const unread = local.block === "invalid" ? { why: "invalid", newer: local.newer } : { why: "unreadable" };
    assert.ok(panel.includes(esc(messagesFileUnreadText("triage", unread))), panel.slice(0, 600));
    assert.doesNotMatch(panel, /<form/, "no box, no Withdraw: both actions read the entry first");
    const overview = String((await renderPage("resident", { query, session: { name: "ops", role: "operator" }, data: await loadPageData("resident", query, deps, { role: "operator" }), readOnly: false, theme: null, maxStreams: 4 })).html);
    assert.doesNotMatch(overview, /Message it/, "no Message it");
    assert.ok(!panel.includes(esc(MESSAGES_UNKNOWN_TEXT)), "Valkey answered: the thread is no unknown");
    assert.ok(panel.includes(esc("Check acme/web#88 before the nightly tidy.")), "the thread, with its words");
    assert.doesNotMatch(panel, /in the triggers file/, "the host-pointers guard's phrase");
  }
  assert.match(messagesFileUnreadText("triage", { why: "invalid", newer: true }), /does not load here \(a newer pi-dispatch wrote it\)/);
  // An entry read without `messages`, or a name the file does not hold: no thread is read.
  let asked = 0;
  const { deps, query } = await messagesPageDeps({ thread: (name) => (asked++, seededThread(name)), local: { block: "read", known: true, host: "build3", here: true, selfHost: "build3", entryPages: null, entryMessages: null } });
  await loadPageData("resident-messages", query, deps, { role: "operator" });
  const unknown = await messagesPageDeps({ thread: (name) => (asked++, seededThread(name)), local: { block: "read", known: false } });
  await loadPageData("resident-messages", unknown.query, unknown.deps, { role: "operator" });
  // Issue #1359: its History reads no thread at all, and its Overview only where its entry takes messages (issue #1712).
  for (const page of ["resident", "resident-history"]) await loadPageData(page, query, deps, { role: "operator" });
  assert.equal(asked, 0);
});

test("Withdraw stays on a person's open message wherever the box is not drawn but its action is allowed: people turned off, its state not known, a worker of an earlier release; never read-only, never a viewer's (#1266)", async () => {
  const withdraws = (doc) => (panelOf(doc, "p-wrmc-all").match(/data-action="resident-message-withdraw"/g) ?? []).length;
  const box = (doc) => /data-action="resident-message"/.test(panelOf(doc));
  const peopleOff = { ...MESSAGES_FILE, residents: { ...MESSAGES_FILE.residents, triage: { ...MESSAGES_FILE.residents.triage, messages: { to: ["labeler"], from: ["labeler"] } } } };
  const unknownState = { residents: MESSAGES_OLDER_READ.residents.map((r) => ({ ...r, status: null, lease: null, segments: [] })), unreadable: "ETIMEDOUT" };
  for (const [label, opts] of [["people turned off", { file: peopleOff }], ["its state not known", { read: unknownState }], ["a worker of an earlier release", { read: MESSAGES_OLDER_READ }]]) {
    const doc = await drawMessages(opts);
    assert.ok(!box(doc), `${label}: no box`);
    assert.equal(withdraws(doc), 2, `${label}: Withdraw on its queued and its delivered message from a person`);
    assert.equal(withdraws(await drawMessages({ ...opts, readOnly: true })), 0, `${label}: read-only`);
    assert.equal(withdraws(await drawMessages({ ...opts, role: "viewer" })), 0, `${label}: a viewer`);
  }
});

test("resident-message's preview sends as the session's name alone: a session whose name is no token's is refused before any read (#1266)", async () => {
  const action = RESIDENT_ACTIONS.find((a) => a.name === "resident-message");
  let reads = 0;
  const ctx = (session) => ({ session, now: () => NOW, a: { residents: { block: () => ({ entries: { triage: { worker: "build3", side: "model", dayHoldMicros: 4_000_000, messages: { people: true } } } }), read: async () => (reads++, { residents: [], unreadable: "ETIMEDOUT" }), openFromPeople: async () => (reads++, { error: "ETIMEDOUT" }) } } });
  const refusal = "a message is sent from a person's console session, whose name is a token's; this session's is not one; nothing was sent";
  for (const session of [{ name: "Ops Team", role: "operator" }, { name: "", role: "operator" }, { role: "operator" }, undefined]) {
    assert.equal((await action.preview({ name: "triage", text: "hello" }, ctx(session))).refusal, refusal, JSON.stringify(session));
  }
  assert.equal(reads, 0, "refused before any read of Valkey");
  // A token's name passes that rule and goes on to read its status.
  assert.notEqual((await action.preview({ name: "triage", text: "hello" }, ctx({ name: "ops", role: "operator" }))).refusal, refusal);
  assert.equal(reads, 1);
});

test("an agent's load reads its thread as counts and states and its page draws Messages with them, never a word, a name or a box (the owner's decision of 15 Dec, #1359); a load for the Assistant keeps counts and states, so dispatch_page reads no message's words (#1266)", async () => {
  let asked = 0;
  const { deps, query } = await messagesPageDeps({ thread: (name) => (asked++, seededThread(name)) });
  const agent = await loadPageData("resident-messages", query, deps, { role: "agent" });
  assert.equal(asked, 1, "read for an agent token, as counts");
  assert.deepEqual(Object.keys(agent.residentThread).sort(), ["counts", "state", "total", "waits"]);
  assert.ok(!JSON.stringify(agent.residentThread).includes("nightly") && !PEOPLE.some((by) => JSON.stringify(agent.residentThread).includes(by)), "no word and no name in its load");
  const drawn = drawnOf(await pagePanels("resident-messages", { query, session: { name: "automation", role: "agent" }, data: agent, readOnly: false }));
  assert.match(drawn, /2 not answered/);
  assert.match(drawn, /10 messages: 2 queued, 3 delivered, 1 answered, 1 refused, 2 withdrawn, 1 expired\./, "its counts by state");
  for (const words of WORDS) assert.ok(!drawn.includes(words.slice(0, 20)), `no word: ${words}`);
  for (const by of PEOPLE) assert.ok(!drawn.includes(by), `no name: ${by}`);
  assert.doesNotMatch(drawn, /<form|<textarea|lp-m-/);
  // A live tick's load is an operator's: an agent's panel drawn from it counts the records and draws no word either.
  const tick = await loadPageData("resident-messages", query, deps, { live: true });
  const fromTick = drawnOf(await pagePanels("resident-messages", { query, session: { name: "automation", role: "agent" }, data: tick, readOnly: false }));
  assert.equal(fromTick, drawn, "the same counts and states");
  const chat = await loadPageData("resident-messages", query, deps, { role: "operator", chat: true });
  assert.equal(chat.residentThread.words, false);
  assert.ok(!JSON.stringify(chat.residentThread).includes("nightly"), "no text in the load");
  const read = await pageForChat({ path: "/automation/residents/triage/messages" }, { pages: { loadPageData, renderPage, PAGES, pageOfPath, parsePageQuery }, pageDeps: deps, readOnly: () => false }, { role: "operator", person: "ops" });
  assert.equal(read.page, "resident-messages", JSON.stringify(read).slice(0, 300));
  assert.match(read.text, /Messages/);
  for (const words of WORDS) assert.ok(!read.text.includes(words.slice(0, 24)), `the Assistant reads no message's words: ${words}`);
  assert.match(read.text, /2 wait for an answer/, "counts and states only");
  assert.match(read.text, /Answered [^.]+ by triage\. Its words are not in this read\./, "an answer, in words, for the operator's own chat");
});

test("Message it: an operator's, on a console that takes changes, only where the box is drawn, leading to the box on its Messages tab (#1266, #1359)", async () => {
  const has = (doc) => /<a class="btn btn--sm" href="\/automation\/residents\/triage\/messages#lp-message-text">(?:<svg[^]*?<\/svg>)?Message it<\/a>/.test(doc);
  const overview = (opts = {}) => drawMessages({ ...opts, page: "resident" });
  const op = await drawMessages();
  assert.ok(has(await overview()), "an operator, people may message it, its worker delivers");
  assert.ok(has(await drawMessages({ page: "resident-history" })), "on History too");
  assert.ok(!has(op), "not on the tab that holds the box");
  assert.match(panelOf(op), /<form class="act" data-action="resident-message"[^]*<textarea id="lp-message-text" class="textarea"/, "and the box it links to");
  assert.ok(!has(await overview({ readOnly: true })), "a read-only console");
  assert.ok(!has(await overview({ role: "viewer" })), "a viewer");
  const older = await drawMessages({ read: MESSAGES_OLDER_READ });
  assert.ok(!has(await overview({ read: MESSAGES_OLDER_READ })), "a worker of an earlier release");
  assert.doesNotMatch(panelOf(older), /<textarea|data-action="resident-message"/, "no box (Withdraw stays, below)");
  assert.ok(panelOf(older).includes(esc(messagesOlderWorkerText("build3"))));
  // Paused: the box stays, and the wait is said.
  const paused = await drawMessages({ read: MESSAGES_PAUSED_READ });
  assert.ok(has(await overview({ read: MESSAGES_PAUSED_READ })));
  assert.ok(panelOf(paused).includes(esc(messagesWaitText("triage", "paused"))));
  assert.match(panelOf(paused), /Queued: triage is paused\. It waits for its next start\./);
});

test("the panel's states: not known is never none, none yet, no people (no box, its pair still drawn), and an entry without messages draws none (#1266)", async () => {
  const unknown = panelOf(await drawMessages({ thread: async () => ({ error: "ETIMEDOUT" }) }));
  assert.ok(unknown.includes(esc(MESSAGES_UNKNOWN_TEXT)));
    assert.doesNotMatch(unknown, /none waits|No message yet/);
  const none = panelOf(await drawMessages({ thread: async () => ({ ok: true, records: [], unreadable: 0 }) }));
  assert.match(none, /No message yet\./);
  assert.match(none, /none waits for an answer/);
  const { RESIDENTS_DRAW } = await import("./helpers/residents-goldens.mjs");
  const off = panelOf(await RESIDENTS_DRAW["resident-messages-off.operator"]());
  assert.ok(off.includes(esc(messagesNoPeopleText("labeler"))));
  assert.doesNotMatch(off, /<form/);
  assert.match(off, /From triage/);
  // No `messages` in its entry: the tab says so, and its Overview has no Message it.
  const { PAGES_FILE } = await import("./helpers/residents-goldens.mjs");
  assert.match(panelOf(await drawMessages({ file: PAGES_FILE })), /Nobody may message it: its entry has no messages\. A person switches them on, on Edit\./);
  assert.doesNotMatch(await RESIDENTS_DRAW["resident-page.operator"](), /Message it/, "and no Message it");
});

test("every closed word a message carries says itself in a sentence: the record's reasons on the page, the store's refusals in the actions, both ways (#1266)", () => {
  assert.deepEqual(Object.keys(MESSAGE_REFUSED_WORDS).sort(), [...RESIDENT_MESSAGE_RECORD_REASONS].sort());
  for (const [word, say] of Object.entries(MESSAGE_REFUSED_WORDS)) assert.match(say({ from: { kind: "person" } }), /^[a-z][^.]*[A-Za-z0-9]$/, word);
  assert.deepEqual(Object.keys(RESIDENT_MESSAGE_REFUSAL_WORDS).sort(), [...RESIDENT_MESSAGE_REFUSALS].sort());
  for (const [word, say] of Object.entries(RESIDENT_MESSAGE_REFUSAL_WORDS)) assert.match(say("triage"), /(nothing was (sent|changed)|preview it again|shorten it)$/, word);
});

test("the Assistant has no messaging tool: no tool reaches either action, both are a person's, and its resident read carries no message's words (#1266)", live, async () => {
  for (const name of ["resident-message", "resident-message-withdraw"]) {
    assert.equal(ACTION_AGENT_POLICIES[name].mode, "person", name);
    assert.deepEqual(ACTION_AGENT_POLICIES[name].tools, [], `${name}: no tool`);
    assert.ok(!Object.values(TOOL_ACTIONS).includes(name), `${name}: no dispatch_* maps to it`);
  }
  assert.ok(CHAT_TOOLS.every((t) => !/message/i.test(t.name) && !["resident-message", "resident-message-withdraw"].includes(TOOL_ACTIONS[t.name])), "no chat tool sends or withdraws one");
  // dispatch_residents over a resident whose thread holds a person's message: its status, never a word of the message.
  const { writeFileSync: write } = await import("node:fs");
  const { join } = await import("node:path");
  const { tempDir } = await import("./helpers/temp-dir.mjs");
  const { residentStatusKey, residentStatusRow } = await import("../../worker/src/resident-state.mjs");
  const name = freshName("c");
  const dir = tempDir("resident-messages-chat-");
  const triggersPath = join(dir, "triggers.json");
  write(triggersPath, `${JSON.stringify({ version: 18, triggers: [], residents: { [name]: { purpose: "Sorts", image: `ghcr.io/acme/r@sha256:${"d".repeat(64)}`, command: "/sort", folder: `/srv/${name}`, worker: "build3", venue: "local", pages: {}, messages: { people: true } } } }, null, 2)}\n`);
  const r = client();
  await r.set(residentStatusKey(name), JSON.stringify(residentStatusRow({ state: "running", host: "build3", at: new Date(NOW).toISOString(), messages: { people: true } })), "PX", 60_000);
  const pushed = await makeResidentMessages({ redis: r, now: () => NOW }).push({ to: name, by: "rob", text: "chat-canary-9b2e never for a model" });
  assert.equal(pushed.ok, true);
  cleanups.push([residentStatusKey(name), `resident:msgs:order:${name}`, `resident:msgs:v:${name}`, `resident:msg:${pushed.record.id}`]);
  const read = await residentsForChat({ residents: makeResidentsService({ triggersPath, redis: r, now: () => NOW }) });
  const said = JSON.stringify(read);
  assert.ok(said.includes(name), "the resident is read");
  assert.ok(!said.includes("chat-canary"), "and no word of its message");
  assert.ok(!said.includes(pushed.record.id), "nor which message it holds");
});

test("live: the resident page reads its thread again on a tick and a new message is pushed into its open page without a reload (#1266)", live, async () => {
  const name = freshName("l");
  const r = client();
  const store = makeResidentMessages({ redis: r, now: () => NOW });
  cleanups.push([`resident:msgs:order:${name}`, `resident:msgs:v:${name}`]);
  // The page is triage's; the store's thread is the fresh name's, read back as triage's.
  const asTriage = (out) => (out.ok ? { ...out, records: out.records.map((m) => ({ ...m, to: m.to === name ? "triage" : m.to })) } : out);
  const { deps, query } = await messagesPageDeps({ thread: async () => asTriage(await store.thread(name, { now: NOW })) });
  const timers = { setInterval: () => ({}), clearInterval: () => {} };
  let t = NOW;
  const FILE = { version: 1, generation: 0, tokens: [] };
  const hub = makeLiveHub({ loadPageData: (p, q, who) => loadPageData(p, q, deps, who), pagePanels, queryKeyOf: pageQueryString, peekSession: (id) => ({ id }), readTokens: () => ({ file: FILE }), endedReason: () => null, now: () => t, timers, log: () => {}, random: () => Buffer.from("cafebabe", "hex"), pageMinMs: {} });
  const chunks = [];
  const res = { writableLength: 0, write: (text) => (chunks.push(text), true), end() {}, destroy() {} };
  try {
    hub.subscribe({ res, sessionId: "s1", session: { name: "ops", role: "operator" }, page: "resident-messages", query });
    await hub.tick();
    const panelsOf = (text) => [...text.matchAll(/event: panel\ndata: (.+)\n\n/g)].map(([, d]) => JSON.parse(d));
    const first = panelsOf(chunks.splice(0).join("")).filter((p) => p.id.startsWith("p-wrmc-"));
    assert.match(first.find((p) => p.id === "p-wrmc-all").html, /No message yet\./);
    assert.match(first.find((p) => p.id === "p-wrmc-talk").html, /Nobody wrote to it yet\./);
    const pushed = await store.push({ to: name, by: "rob", text: "live-canary-4c7a reached the open page" });
    cleanups.push([`resident:msg:${pushed.record.id}`]);
    t += 2000;
    await hub.tick();
    const moved = panelsOf(chunks.splice(0).join(""));
    assert.deepEqual(moved.map((p) => p.id), ["p-wrmc-talk", "p-wrmc-all"], "only the two panels that changed are pushed");
    for (const panel of moved) assert.ok(panel.html.includes("live-canary-4c7a reached the open page"), panel.id);
    assert.match(moved[1].html, /1 waits for an answer/);
    t += 2000;
    await hub.tick();
    assert.deepEqual(panelsOf(chunks.splice(0).join("")), [], "nothing moved: nothing pushed");
  } finally {
    hub.close();
  }
});

test("words past the panel's share are cut with a link to the message whole, and ?message=<id> draws that one whole (#1266)", async () => {
  // Twenty messages of 8 KiB each, past RESIDENT_WORDS_BUDGET: the newest whole, the rest cut at RESIDENT_WORDS_SHOWN.
  const { RESIDENT_WORDS_BUDGET, RESIDENT_WORDS_SHOWN } = await import("../src/console/panels/common.mjs");
  const id = (i) => `${"ab".repeat(15)}${String(i).padStart(2, "0")}`;
  const records = Array.from({ length: 20 }, (_, i) => ({ v: 1, id: id(i), to: "triage", from: { kind: "person", by: "ops" }, replyTo: null, at: NOW - i * 60_000, state: "delivered", deliveredAt: NOW - i * 60_000 + 4000, text: `m${i} ${"w".repeat(8000)}`, digest: "0".repeat(64) }));
  const thread = async () => ({ ok: true, records, unreadable: 0 });
  const { deps, query } = await messagesPageDeps({ thread });
  const draw = async (q) => String((await renderPage("resident-messages", { query: q, session: { name: "ops", role: "operator" }, data: await loadPageData("resident-messages", q, deps, { role: "operator" }), readOnly: false, theme: null, maxStreams: 4 })).html);
  const page = panelOf(await draw(query), "p-wrmc-all");
  const whole = records.filter((m) => page.includes(m.text)).length;
  assert.ok(whole > 0 && whole < 20 && whole * 8000 <= RESIDENT_WORDS_BUDGET, `${whole} drawn whole within the share`);
  const last = records.at(-1);
  assert.ok(!page.includes(last.text), "the oldest is cut");
  assert.ok(page.includes(`${last.text.slice(0, RESIDENT_WORDS_SHOWN - 1)}`), "at its first characters");
  assert.ok(page.includes(`href="/automation/residents/triage/messages?message=${last.id}#lp-m-${last.id}"`), "with a link to it whole, on its Messages tab");
  assert.ok(panelOf(await draw({ ...query, message: last.id })).includes(last.text), "?message= draws it whole");
  assert.equal(parsePageQuery("resident-messages", new URLSearchParams({ name: "triage", message: "nope" })).refusal, "message must be a message's id");
  // Issue #1359: its Overview takes no message; an address drawn before the move is the server's to send on.
  assert.match(parsePageQuery("resident", new URLSearchParams({ name: "triage", message: last.id })).refusal, /takes only name, question/);
});
