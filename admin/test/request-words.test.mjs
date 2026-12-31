import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTION_AGENT_POLICIES, REQUEST_GRANT_POLICY, actionAgentPolicy, authorizeTransition } from "../src/action-policy.mjs";
import { REQUEST_OUTSIDE_NOTE, makeAgentRequests, rowRefusal } from "../src/agent-requests.mjs";
import { accessGrant, accessRequests } from "../src/console/panels/devices.mjs";
import { auditOf } from "../src/console/grant-actions.mjs";
import { handledHere, handledLine, handledPlace } from "../src/console/handled-part.mjs";
import { HANDLED_ITEM_MAX, HANDLED_KEEP_MS, handledKey, handledOf, makeHandledRequests } from "../src/handled-requests.mjs";
import { COUNCIL_STATES } from "@edgehero/pi-dispatch/council-record";
import { councilHas } from "../src/council-view.mjs";
import { escapeControls } from "@edgehero/pi-dispatch/projects";
import { TOOL_ACTIONS } from "../src/tool-names.mjs";
import { LINK_MAX, ON_WORD_OF_MAX, REQUEST_ACTS, REQUEST_GRANT_OF_ACTION, WHY_MAX, saidOfBody } from "../src/request-words.mjs";

// What a session's call about a request says, what no grant opens, and what the pages keep of it (issue #1736, REQ-AGENT-REQUESTS).
const ID = "a".repeat(64);
const agent = { name: "my-terminal", role: "agent" };
const GRANT = Object.freeze({ projects: ["web"], actions: ["withdraw"], answersADay: null, usdADay: null, ownerDecisions: false, until: "2027-01-20T00:00:00.000Z", by: "rob", at: "2026-12-30T00:00:00.000Z" });
const evidence = { action: "question-withdraw", by: "rob", until: "2027-01-30T00:00:00.000Z", project: "web" };

test("a session says on whose word and why; a person may leave both out", () => {
  assert.deepEqual(saidOfBody({ onWordOf: "yes, close it", why: "Done by hand", link: "acme/web#12" }, { session: true, act: "withdraw" }), { said: { onWordOf: "yes, close it", why: "Done by hand", link: "acme/web#12" } });
  for (const onWordOf of [undefined, null, "", "   ", "\u200b\u202e"]) assert.match(saidOfBody({ onWordOf, why: "x" }, { session: true, act: "withdraw" }).refusal, /quote what they said/, JSON.stringify(onWordOf));
  for (const why of [undefined, "", " \n "]) assert.match(saidOfBody({ onWordOf: "yes", why }, { session: true, act: "withdraw" }).refusal, /Say why/, JSON.stringify(why));
  assert.deepEqual(saidOfBody({}), { said: {} });
  for (const key of ["onWordOf", "why", "link"]) for (const bad of [1, true, ["x"], { a: 1 }]) assert.match(saidOfBody({ [key]: bad }).refusal, /must be text/, `${key} ${JSON.stringify(bad)}`);
});

test("words that are too long are refused and never cut, and hidden characters and secrets do not pass", () => {
  for (const [key, max] of [["onWordOf", ON_WORD_OF_MAX], ["why", WHY_MAX]]) {
    assert.equal(saidOfBody({ [key]: "x".repeat(max) }).said[key].length, max);
    assert.match(saidOfBody({ [key]: "x".repeat(max + 1) }).refusal, new RegExp(`longer than ${max} characters`));
  }
  const link = (n) => `https://example.com/${"a".repeat(n - 20)}`;
  assert.equal(saidOfBody({ link: link(LINK_MAX) }).said.link.length, LINK_MAX);
  assert.match(saidOfBody({ link: link(LINK_MAX + 1) }).refusal, /longer than 300/);
  assert.match(saidOfBody({ link: `https://example.com/${"é".repeat(100)}` }).refusal, /longer than 300/, "judged as it is kept, which is longer than it was typed");
  assert.equal(saidOfBody({ why: "a\u001b[31m\r\nb\u202ec" }).said.why, "a [31m b c");
  // What the audit log would write out in eight characters each, and so cut the end of what was said.
  for (const c of ["\u061c", "\u00ad", "\u2800", "\u3164", "\u00a0", "\u{e0041}", "\ufff1", "\u2065"]) {
    assert.match(saidOfBody({ onWordOf: c.repeat(9), why: "x" }, { session: true, act: "withdraw" }).refusal, /quote what they said/, c.codePointAt(0).toString(16));
    const { onWordOf } = saidOfBody({ onWordOf: `do NOT close it. ${c.repeat(480)} but later` }).said;
    assert.equal(escapeControls(onWordOf), "do NOT close it. but later");
  }
  assert.equal(saidOfBody({ why: "ok 👍🏽 é 漢字" }).said.why, "ok 👍🏽 é 漢字");
  const secret = `ghp_${"A1b2".repeat(9)}`;
  assert.ok(!JSON.stringify(saidOfBody({ onWordOf: `use ${secret}`, why: secret })).includes(secret));
});

test("a link is an https address without a sign-in, or a forge's own reference", () => {
  for (const ok of ["https://example.com/a?b=1", "acme/web#12", "github:acme/web#12", "group/sub/project!7"]) assert.equal(saidOfBody({ link: ok }).said?.link, ok);
  for (const bad of ["http://example.com", "javascript:alert(1)", "https://rob:pw@example.com/", "file:///etc/passwd", "acme#1", "acme/web#0", "acme/web", "data:text/html,x", "//example.com"]) assert.match(saidOfBody({ link: bad }).refusal ?? "", /https address/, bad);
});

test("no grant opens an approval, a broken main's question, one that is settled, answered or a council's, nor an owner's decision without its tick", () => {
  const now = Date.UTC(2026, 11, 31), wide = { ownerDecisions: true };
  const row = (question = {}, more = {}) => ({ reason: "awaiting-input", project: "web", question: { id: ID, state: "open", cue: "blocked", ...question }, ...more });
  assert.equal(rowRefusal(row(), wide, now), null);
  assert.match(rowRefusal({ reason: "awaiting-approval", approval: { requestId: ID } }, wide, now), /approval/);
  assert.match(rowRefusal({ reason: "awaiting-input" }, wide, now), /approval/, "a row whose question is not there");
  assert.match(rowRefusal(row({ main: "github:acme/web" }), wide, now), /main branch that fails/);
  for (const state of ["answered", "withdrawn", "expired", undefined]) assert.match(rowRefusal(row({ state }), wide, now), /not open/, String(state));
  assert.match(rowRefusal(row({}, { answering: "gh-2" }), wide, now), /answered this request already/);
  assert.match(rowRefusal(row({}, { resident: "ops" }), wide, now), /always-on automation/);
  const council = { state: COUNCIL_STATES[0], at: now - 1000 };
  assert.equal(councilHas(council, now), true, "the shape the reader has");
  assert.match(rowRefusal(row({}, { council }), wide, now), /council still has/);
  assert.match(rowRefusal(row({ cue: "owner-decision" }), { ownerDecisions: false }, now), /owner's decision/);
  assert.match(rowRefusal(row({ cue: "owner-decision" }), {}, now), /owner's decision/, "a grant that does not say");
  assert.equal(rowRefusal(row({ cue: "owner-decision" }), wide, now), null);
});

test("the policy takes a grant for the one action it was judged for, on the console's own calls and for an agent alone", () => {
  const may = (extra) => authorizeTransition({ actor: agent, action: "question-withdraw", surface: "api", requestGrant: evidence, ...extra });
  assert.equal(may().ok, true);
  assert.match(may().policy.reason, /rob lets this session do it, until/);
  assert.equal(may({ requestGrant: null }).ok, false);
  for (const surface of ["tool", "page", "chat", "card"]) assert.equal(may({ surface, granted: true, interactive: true }).ok, false, surface);
  for (const role of ["viewer", "fleet-chat", "setup", undefined]) assert.equal(may({ actor: { name: "x", role } }).ok, false, String(role));
  // The widest evidence, for each other action the console has: it changes nothing about any.
  for (const name of Object.keys(ACTION_AGENT_POLICIES)) {
    if (REQUEST_GRANT_POLICY.includes(name)) continue;
    const without = authorizeTransition({ actor: agent, action: name, surface: "api" });
    assert.deepEqual(authorizeTransition({ actor: agent, action: name, surface: "api", requestGrant: evidence }), without, name);
    assert.deepEqual(authorizeTransition({ actor: agent, action: name, surface: "api", requestGrant: { ...evidence, action: name } }), without, `${name}, planted as the action`);
  }
  assert.deepEqual(Object.keys(REQUEST_GRANT_OF_ACTION).sort(), [...REQUEST_GRANT_POLICY].sort(), "the policy and the reader name the same actions");
  assert.deepEqual(Object.values(REQUEST_GRANT_OF_ACTION).sort(), [...REQUEST_ACTS].sort());
});

test("giving, changing and stopping a grant is a person's alone: no tool, no card and no token has it", () => {
  for (const name of ["agent-grant-set", "agent-grant-stop"]) {
    assert.deepEqual([actionAgentPolicy(name).mode, [...actionAgentPolicy(name).tools]], ["person", []], name);
    assert.ok(!Object.values(TOOL_ACTIONS).includes(name), name);
    assert.equal(authorizeTransition({ actor: { role: "operator" }, action: name, surface: "api" }).ok, true);
    for (const [actor, surface, extra] of [[{ role: "operator" }, "tool", { interactive: true }], [agent, "api", {}], [agent, "api", { requestGrant: evidence }], [agent, "tool", { granted: true }], [{ role: "viewer" }, "api", {}], [{ role: "fleet-chat" }, "api", {}]]) {
      assert.equal(authorizeTransition({ actor, action: name, surface, ...extra }).ok, false, `${name}: ${actor.role} on ${surface}`);
    }
  }
});

test("a session whose token, tokens file or list can't be read is let nothing", async () => {
  const session = { name: "my-terminal", role: "agent", tokenHash: "b".repeat(64) };
  const made = (readTokens, loadPageData = async () => { throw new Error("no"); }) => makeAgentRequests({ loadPageData, pageDeps: {}, readTokens, now: () => Date.UTC(2026, 11, 31) });
  for (const read of [null, {}, { file: null }]) assert.equal((await made(() => read).read(session)).status, 503);
  const at = "2026-12-30T00:00:00.000Z", until = "2027-01-20T00:00:00.000Z";
  const grant = { projects: ["web"], actions: ["withdraw"], answersADay: null, usdADay: null, ownerDecisions: false, until, by: "rob", at };
  const file = (sha256 = session.tokenHash) => ({ version: 1, tokens: [{ name: "rob", role: "operator", sha256: "c".repeat(64), createdAt: at }, { name: "my-terminal", role: "agent", sha256, createdAt: at }], carry: { extras: { "my-terminal": { requestGrant: grant } } } });
  assert.equal((await made(() => ({ file: file("d".repeat(64)) })).read(session)).status, 403, "a token made again under the name is another token");
  assert.equal((await made(() => ({ file: file() })).read(session)).status, 503, "a list that can't be read is no empty list");
  assert.equal((await made(() => ({ file: file() }), async () => ({ snapshot: { parked: [], parkedUnreachable: "ECONNREFUSED" } })).read(session)).status, 503);
  assert.equal((await made(() => ({ file: file() })).judge(session, "question-withdraw", { questionId: ID, onWordOf: "yes", why: "x" })).status, 503);
  assert.deepEqual(await made(() => ({ file: file() })).judge(session, "question-answer", { questionId: ID }), { none: true }, "an act no grant names is the policy's to refuse");
  for (const role of ["viewer", "fleet-chat"]) assert.equal((await made(() => ({ file: file() })).read({ ...session, role })).status, 403, role);
});

test("what became of a request is kept whole or not at all, and what a later release wrote is not read", async () => {
  const good = { v: 1, id: ID, action: "withdraw", by: "my-terminal", generation: 2, for: "rob", why: "Done", link: "acme/web#12", at: 5 };
  const { v, ...kept } = good;
  assert.deepEqual(handledOf(JSON.stringify(good)), kept);
  for (const bad of [null, "", "{", "[]", "1", ...[{ v: 2 }, { id: "x" }, { action: "answer" }, { by: "<b>" }, { by: undefined }, { at: "5" }, { for: "Rob Boerman" }, { generation: 0 }, { generation: undefined }].map((x) => JSON.stringify({ ...good, ...x }))]) assert.equal(handledOf(bad), null, String(bad));
  const calls = [];
  const chain = new Proxy({}, { get: (_, op) => (...args) => { calls.push([op, ...args]); return op === "exec" ? Promise.resolve([[null, "OK"]]) : chain; } });
  const store = makeHandledRequests({ redis: { multi: () => chain }, now: () => 5 });
  await store.keep({ id: ID, action: "withdraw", by: "my-terminal", generation: 2, forPerson: "rob", why: "Done", link: "acme/web#12", item: "github:acme/web#12" });
  assert.deepEqual(calls.map(([op]) => op), ["set", "lpush", "ltrim", "pexpire", "exec"]);
  assert.equal(calls[0][1], handledKey(ID, 2), "one an asking");
  assert.deepEqual(calls[0].slice(3), ["PX", HANDLED_KEEP_MS]);
  assert.deepEqual(calls[2].slice(2), [0, HANDLED_ITEM_MAX - 1]);
  calls.length = 0;
  await store.keep({ id: "not an id", action: "withdraw", by: "my-terminal" });
  assert.deepEqual(calls, [], "one that would not be read is not written");
  await assert.rejects(makeHandledRequests({ redis: { multi: () => ({ set() { return this; }, exec: async () => [[new Error("OOM"), null]] }) } }).keep({ id: ID, generation: 1, action: "withdraw", by: "rob", why: "x" }), /OOM/);
});

test("a page draws what somebody wrote as text, and only an https address as a link", () => {
  const line = String(handledLine({ id: ID, action: "withdraw", by: "my-terminal", for: "rob", why: "<img src=x onerror=alert(1)>", link: "https://example.com/a?b=\"><script>", at: Date.UTC(2026, 11, 31) }));
  assert.doesNotMatch(line, /<img|<script/);
  assert.match(line, /<b>my-terminal<\/b> withdrew it for <b>rob<\/b>/);
  const h = { id: ID, generation: 1, action: "withdraw", by: "my-terminal", at: 5 };
  assert.equal(handledHere(h, { id: ID, generation: 1, role: "ask" }), h);
  for (const asked of [{ id: ID, generation: 2 }, { id: "b".repeat(64), generation: 1 }, null, undefined, { id: ID }]) assert.equal(handledHere(h, asked), null, JSON.stringify(asked));
  assert.match(String(handledPlace("https://example.com/a")), /href="https:\/\/example\.com\/a"/);
  for (const link of ["acme/web#12", "javascript:alert(1)", "http://example.com", "https://"]) assert.doesNotMatch(String(handledPlace(link)), /href/, link);
  assert.equal(handledPlace(undefined), null);
});

test("every agent has its line on the page, and the form that gives it a grant or stops one, however many there are", () => {
  const people = [...Array(20).keys()].map((n) => ({ name: `idle-${n}`, role: "agent", known: true, grant: null }));
  const held = [...Array(14).keys()].map((n) => ({ name: `bot-${n}`, role: "agent", known: true, grant: n === 13 ? false : { ...GRANT, ended: false } }));
  const view = { role: "operator", name: "rob", data: { people: { people: [...people, ...held], projects: ["web"] } } };
  const lines = String(accessRequests(view)), forms = String(accessGrant(view));
  assert.ok(lines.indexOf("bot-13") < lines.indexOf("idle-0"), "those with a grant first");
  for (const { name } of [...people, ...held]) assert.match(forms, new RegExp(`name="name"\\s+value="${name}"`), name);
  for (const { name } of held) assert.match(lines, new RegExp(`name="name"\\s+value="${name}"`), name);
});

test("the audit log says every project of a grant, or how many more there are", () => {
  assert.equal(auditOf(GRANT), "may read the requests and withdraw a request until 2027-01-20, in web");
  const many = auditOf({ ...GRANT, projects: [...Array(50).keys()].map((n) => `customer-project-${n}`) });
  assert.ok(many.length <= 200, String(many.length));
  assert.match(many, /in customer-project-0, .*customer-project-\d+ and \d+ more$/);
  assert.equal(many.match(/customer-project-\d+/g).length + Number(/ and (\d+) more$/.exec(many)[1]), 50);
});

test("an answer that joined the line while the page was read keeps its request, and a line that can't be read lets nothing through", async () => {
  const row = { jobId: "gh-1", project: "web", kind: "github", target: "acme/web#1", parkedAt: 1, question: { id: ID, generation: 1, state: "open", cue: "decision", options: "free-text", mode: "fresh", askedAt: 1 } };
  const file = { tokens: [{ name: "mac", role: "agent", sha256: "h", createdAt: "2026-12-01T00:00:00.000Z" }, { name: "rob", role: "operator", sha256: "o", createdAt: "2026-12-01T00:00:00.000Z" }], carry: { extras: { mac: { requestGrant: GRANT } } } };
  const judged = (line) => makeAgentRequests({ readTokens: () => ({ file }), now: () => Date.parse("2026-12-31T00:00:00Z"), loadPageData: async () => ({ snapshot: { parked: [row] } }), pageDeps: { fleet: { forgetQuestions: () => {}, questionAnswering: line } } });
  const session = { name: "mac", role: "agent", tokenHash: "h" }, body = { questionId: ID, generation: 1, onWordOf: "close it", why: "Done" };
  const good = judged(async () => ({ jobId: null }));
  assert.equal((await good.judge(session, "question-withdraw", body)).evidence?.by, "rob");
  assert.match((await judged(async () => ({ jobId: "gh-2" })).judge(session, "question-withdraw", body)).refusal, /Somebody answered this request already/);
  for (const line of [async () => { throw new Error("no"); }, async () => ({ unread: true }), async () => null]) assert.equal((await judged(line).judge(session, "question-withdraw", body)).status, 503);
  // What it reads has no words here, which it says, beside what they would be.
  const { body: told } = await good.read(session, { id: ID.slice(0, 8) });
  assert.deepEqual([told.request.id, told.request.wordsUnread, told.request.words], [ID, true, undefined]);
  assert.equal(told.note, REQUEST_OUTSIDE_NOTE);
  // What the console does not reach is said, never that there is none.
  const short = makeAgentRequests({ readTokens: () => ({ file }), now: () => Date.parse("2026-12-31T00:00:00Z"), loadPageData: async () => ({ snapshot: { parked: [row], parkedQuestionsMore: 43 } }), pageDeps: {} });
  assert.match((await short.read(session, { id: "f".repeat(12) })).body.error, /43 older requests wait past what the console reads/);
  assert.equal((await short.read(session, { project: "web" })).body.more, 43);
});
