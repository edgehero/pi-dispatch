import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { parkedForChat } from "../src/chat-reads.mjs";
import { stateOf } from "../src/console/live.mjs";
import { NEED_GROUPS, NEED_KINDS, groupedWordOf, needGroupOf, needTab } from "../src/console/needs-you.mjs";
import { countNeeds, loadPageData, parsePageQuery } from "../src/console/pages.mjs";
import { needsCountOf, needsItemsOf, needsOf, projectsByJob, waitingOf } from "../src/console/panels/overview.mjs";
import { navParkedCount } from "../src/console/shell.mjs";
import { decisionWorld, drawDecisions } from "./helpers/decision-goldens.mjs";
import { WORKFLOW_ID } from "./helpers/dispatcher-fixture.mjs";
import { ITEM, task } from "./helpers/folder-task-goldens.mjs";
import { NEEDS_NOW, drawNeeds, goneSnapshot, manySnapshot, needsData, needsFleet, needsSnapshot, raisedSnapshot } from "./helpers/needs-goldens.mjs";
import { CHANGE_ROW } from "./helpers/protected-change-goldens.mjs";
import { REVIEWED, TASKS_NOW, TESTS_MISSING, reviewedSnapshot, tasksSnapshot } from "./helpers/task-goldens.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";
import { todoRecord, todoSnapshot } from "./helpers/todo-acts-goldens.mjs";

// Issue #1573: what needs a person is one of three, Decide, Do or Approve a change, by one rule wherever it stands, and one count.

const SOURCE = new URL("../src/", import.meta.url);
const textOf = (node) => (node?.nodeType === 3 ? node.data ?? node.textContent : [...(node?.childNodes ?? [])].map(textOf).join(" "));
const text = (html, id) => textOf(parseDocument(html).getElementById(id)).replace(/\s+/g, " ").trim();
/** The three tabs a page draws: `[[kind, its number, open], …]`. */
const tabs = (html, page) => [...html.matchAll(new RegExp(`<a href="${page}\\?(?:[a-z0-9=]+&amp;)*kind=(\\w+)"([^>]*)>[^<]+<b>(\\d+)</b></a>`, "g"))].map((m) => [m[1], Number(m[3]), m[2].includes("aria-current")]);

test("every kind there is belongs to exactly one of the three, and one that is named nowhere fails here", () => {
  assert.deepEqual(Object.keys(NEED_GROUPS), ["decide", "do", "change"]);
  for (const [kind, k] of Object.entries(NEED_KINDS)) assert.ok(typeof k.of === "string" && Object.hasOwn(NEED_GROUPS, k.of), `${kind} says which of the three it is`);
  // As the issue sorts them. A kind that is new stands here by a decision, not by the rule's fallback.
  assert.deepEqual(Object.fromEntries(Object.entries(NEED_KINDS).map(([kind, k]) => [kind, k.of])), {
    question: "decide", approval: "decide", "resident-question": "decide", roadmap: "decide", "merge-left": "decide", "task-end": "decide", "task-ended": "decide", "workflow-stopped": "decide",
    failed: "do", fault: "do", doctor: "do", "subscription-sign-in": "do", "subscription-used": "do", "included-credit": "do", "wait-unclear": "do", resident: "do", "follow-ups-stopped": "do", "checks-failed": "do", conflict: "do", setup: "do", "folder-ended": "do",
  });
  // Every kind a list or a card is built with is one of them.
  const kindsOf = (file, re) => [...readFileSync(new URL(file, SOURCE), "utf8").matchAll(re)].map((m) => m[1]);
  // That no worker is online is said above the list and counted nowhere; the others are a tab's and a button's.
  const built = kindsOf("console/panels/overview.mjs", /\bkind: "([a-z-]+)"/g).filter((word) => !["worker", "do", "sm", "primary"].includes(word));
  const said = kindsOf("console/task-board.mjs", /return "([a-z]+(?:-[a-z]+)*)";/g).filter((word) => /-/.test(word));
  assert.ok(built.length >= 4 && said.includes("merge-left"), `${built} ${said}`);
  for (const kind of [...built, ...said]) assert.ok(Object.hasOwn(NEED_KINDS, kind), `${kind} is a kind of its own`);
});

test("a To do is done and a change to a protected file approved, whatever kind of request carries it; nothing else moves for its request", () => {
  const todo = { question: { options: "todo" } };
  assert.deepEqual([needGroupOf({ kind: "question", request: todo }), needGroupOf({ kind: "approval", request: CHANGE_ROW }), needGroupOf({ kind: "approval", request: { reason: "awaiting-approval", approval: { action: "budget-raise" } } }), needGroupOf({ kind: "question", request: { question: { options: "choice" } } })], ["do", "change", "decide", "decide"]);
  assert.equal(groupedWordOf({ kind: "question" }), "Decide · Question");
  assert.equal(groupedWordOf({ kind: "approval", request: CHANGE_ROW, word: "Approve a change" }), "Approve a change", "one word is not said twice");
  assert.deepEqual([needTab({ decide: 0, do: 2, change: 1 }, undefined), needTab({ decide: 0, do: 0, change: 1 }, undefined), needTab({ decide: 0, do: 0, change: 0 }, undefined), needTab({ decide: 3, do: 0, change: 0 }, "change")], ["do", "change", "decide", "change"], "the first that holds something, unless one is asked for");
});

/** A workflow that stopped for a person, a task whose end somebody said and whose last round left something, and a task on this computer that came to nothing. */
const endedSnapshot = () => tasksSnapshot({
  list: REVIEWED.map((f) => (f.followUp?.word === "stopped" ? { ...f, followUp: { ...f.followUp, why: "ended", end: { choice: "last", sent: true, at: TASKS_NOW - 240_000 } } } : f)),
  running: [], waiting: [], parked: [],
  folder: [{ item: ITEM, task: task({ change: null, said: undefined, run: { n: 1, state: "ended", at: task().at, by: "ops", on: "folder", jobId: "folder-task-ops-15-1", queuedAt: task().at, endedAt: task().at, outcome: "completed", reason: "stop", ran: true } }) }],
  over: { workflowsStopped: { rows: [{ dispatcher: "release-watch", wf: WORKFLOW_ID, reason: "workflow-steps-spent", step: 2, at: TASKS_NOW - 600_000, spentMicros: 90_000, wakeEvents: ["deploys"] }] } },
});
/** The kinds a world is here for. */
const HOLDS = { ended: ["workflow-stopped", "task-ended", "folder-ended"] };
const WORLDS = { ended: endedSnapshot, story: () => needsSnapshot(), raised: () => raisedSnapshot(), many: () => manySnapshot(), gone: () => goneSnapshot(), reviewed: () => reviewedSnapshot(), change: () => tasksSnapshot({ parked: [CHANGE_ROW] }), todo: () => todoSnapshot(todoRecord()) };

test("one count everywhere: the tabs' numbers add up to it, each is the rows of its tab, and the badge, the kept count, the fleet chat, the state and an agent's copy say the same", async () => {
  for (const [name, world] of Object.entries(WORLDS)) {
    const s = await world();
    const need = needsOf(s, { now: NEEDS_NOW });
    const got = needsCountOf(need);
    assert.ok(got.count > 0, name);
    assert.equal(got.kinds.decide + got.kinds.do + got.kinds.change, got.count, name);
    const { data, query } = await needsData({ snapshot: s });
    const items = needsItemsOf(need, { role: "operator", now: NEEDS_NOW, data, query }, projectsByJob(s, waitingOf(s)?.rows ?? []));
    assert.deepEqual(Object.fromEntries(Object.keys(NEED_GROUPS).map((g) => [g, items.filter((it) => needGroupOf(it) === g).length])), got.kinds, `${name}: each item of the list is in the tab that counts it`);
    for (const kind of HOLDS[name] ?? []) assert.equal(items.filter((it) => it.kind === kind).length, 1, `${name}: ${kind} is one of them, once`);
    const kept = countNeeds(s, NEEDS_NOW);
    assert.deepEqual([kept.count, kept.kinds], [got.count, got.kinds], `${name}: what the reader keeps for the sidebar and search`);
    assert.equal(navParkedCount(data).count, got.count, `${name}: the badge`);
    // Where the one search lands, on Tasks for its words, and on the page that refuses them, which draws the kept number alone.
    const found = await loadPageData("tasks", parsePageQuery("tasks", new URLSearchParams("view=list&q=520")).query, { fleet: { ...needsFleet(s), parkedCount: async () => kept }, now: () => NEEDS_NOW, deployment: { folder: "pi-dispatch" } }, { role: "viewer" });
    assert.deepEqual([navParkedCount(found), navParkedCount({ parkedCount: kept })].map((n) => [n.count, n.atLeast]), Array(2).fill([got.count, got.atLeast]), `${name}: the one search`);
    const state = stateOf(s, "agent", { now: NEEDS_NOW, needs: kept }).needsYou;
    assert.deepEqual(state, { count: got.count, atLeast: got.atLeast, ...got.kinds }, `${name}: /api/state`);
    for (const role of ["operator", "viewer", "agent"]) {
      const chat = await parkedForChat({}, { pages: { loadPageData, parsePageQuery }, pageDeps: { fleet: needsFleet(s), now: () => NEEDS_NOW, deployment: { folder: "pi-dispatch" } }, fleet: needsFleet(s), readOnly: () => false }, { role, name: role });
      assert.deepEqual(chat.needsYou, { count: got.count, atLeast: got.atLeast, ...got.kinds }, `${name}: the fleet chat, ${role}`);
      const asked = Object.keys(NEED_GROUPS).find((g) => got.kinds[g] > 0);
      const home = (await drawDecisions({ world: { snapshot: s, roadmap: (await decisionWorld()).roadmap }, role })).html;
      const list = await drawNeeds({ snapshot: s, role });
      const want = Object.keys(NEED_GROUPS).map((g) => [g, got.kinds[g], g === asked]);
      assert.deepEqual(tabs(home, "/"), want, `${name}: Home, ${role}`);
      assert.deepEqual(tabs(list, "/parked"), want, `${name}: Needs you, ${role}`);
    }
    const copy = (await needsData({ snapshot: s, role: "agent" })).data;
    assert.deepEqual([needsCountOf(needsOf(copy.snapshot, { now: NEEDS_NOW })).kinds, agentReadProjection({ parkedCount: kept }).parkedCount.kinds], [got.kinds, got.kinds], `${name}: an agent's own copy counts alike`);
  }
});

test("each tab lists its own and says what it holds; a page of a tab keeps the tab, and a kind there is not is refused", async () => {
  const s = await needsSnapshot();
  const rows = async (query) => (/<tbody>([^]*?)<\/tbody>/.exec(await drawNeeds({ snapshot: s, query }))?.[1].match(/<tr/g) ?? []).length;
  const { kinds } = needsCountOf(needsOf(s, { now: NEEDS_NOW }));
  assert.deepEqual([await rows("kind=decide"), await rows("kind=do"), await rows("kind=change")], [kinds.decide, kinds.do, 0]);
  assert.match(text(await drawNeeds({ snapshot: s, query: "kind=change" }), "p-wrq-needs"), /No change to approve\./);
  assert.match(text((await drawDecisions({ query: "kind=change" })).html, "p-wh-you"), /No change to approve\./);
  assert.match(await drawNeeds({ snapshot: await manySnapshot() }), /href="\/parked\?kind=decide&amp;part=2"/);
  for (const page of ["overview", "parked"]) {
    for (const bad of ["kind=all", "kind=Decide", "kind=done"]) assert.ok(parsePageQuery(page, new URLSearchParams(bad)).refusal, `${page}?${bad}`);
    assert.equal(parsePageQuery(page, new URLSearchParams("kind=do")).query.kind, "do");
  }
  assert.ok(parsePageQuery("tasks", new URLSearchParams("kind=do")).refusal, "and nowhere else");
});

test("a task whose review misses only a test the pipeline can run asks nobody, and one line beside the count says how many there are", async () => {
  const s = await tasksSnapshot({ list: TESTS_MISSING, running: [], waiting: [], parked: [] });
  const before = needsCountOf(needsOf(s, { now: NEEDS_NOW }));
  assert.deepEqual(s.work.cards.you.map((c) => c.item), [], "none stands with a person");
  assert.equal(before.count, 0);
  for (const html of [await drawNeeds({ snapshot: s }), (await drawDecisions({ world: { snapshot: s, roadmap: (await decisionWorld()).roadmap } })).html]) {
    assert.match(textOf(parseDocument(html)), /tasks? waits? for a test/, "said beside it");
    assert.match(textOf(parseDocument(html)), /not in your count/);
  }
  assert.ok(!/waits? for a test/.test(await drawNeeds()), "and not where none does");
});
