import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SETUP_RERUN_REASONS } from "@edgehero/pi-dispatch/work-lanes";
import { makeWorkStore, workAliasKey, workDueKey, workDueMember, workFactsKey, workTitleKey } from "@edgehero/pi-dispatch/work-record";
import { pageForChat } from "../src/chat-reads.mjs";
import { CHAT_TOOLS } from "../src/chat-service.mjs";
import { stateOf } from "../src/console/live.mjs";
import * as pages from "../src/console/pages.mjs";
import { NEED_WHY } from "../src/console/needs-you.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { blocksNamed, taskRest } from "../src/console/panels/task.mjs";
import { TASK_WORDS, closedWhileWorking, taskStepOf } from "../src/console/panels/tasks.mjs";
import { TASK_LANE_ALL, TASK_LANE_SHOWN, boardOf, boardRequestIds, cardOf, cardsToRead } from "../src/console/task-board.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { makeRoadmapService } from "../src/roadmap-view.mjs";
import { readWorkTool } from "../src/tool-reads.mjs";
import { agentWorkLanes, makeWorkService, readWorkLanes, workIsPeoples } from "../src/work-view.mjs";
import { keyedRedis } from "./helpers/fleet-reader-fakes.mjs";
import { FOLLOWED, MANY, MANY_TITLES, NEEDY, TASKS_NOW, TASK_IMAGES, drawTasks, followedSnapshot, tasksData, tasksFleet, tasksSnapshot } from "./helpers/task-goldens.mjs";
import { panelOf } from "./helpers/panel-of.mjs";

// Tasks (issue #1357, the WorkTasksCalm card): the lanes read that gives the board its cards, what the board makes of them, what
// each role is shown, and that a title, text a stranger wrote, reaches an operator's page escaped and nothing else.

const MIN = 60_000;
const ago = (ms) => TASKS_NOW - ms;
const whole = async () => ({ byKey: new Map(), complete: true });
const factsOf = (item, over = {}) => ({ v: 1, item, type: "issue", project: "web", pr: { number: 30, state: "open", draft: false, ours: true, closedAt: null, movedAt: ago(5 * MIN) }, checks: { state: "pending", failed: 0, pending: 1 }, review: "none", mergeable: "clean", measured: true, gate: null, itemState: "open", closedAt: null, look: null, runs: 1, spentMicros: 5, since: ago(60 * MIN), ...over });
const laneRedis = (facts, aliases = {}) => ({
  zrange: async (key) => (key === workDueKey("github") ? Object.keys(facts).map((item) => workDueMember(item, facts[item].project)) : []),
  mget: async (...keys) => keys.map((key) => { const f = Object.keys(facts).find((item) => workFactsKey(item) === key); const a = Object.keys(aliases).find((from) => workAliasKey(from) === key); return f !== undefined ? JSON.stringify(facts[f]) : a !== undefined ? aliases[a] : null; }),
});
const waits = (rows, over = {}) => ({ rows, truncated: false, ...over });
const panel = panelOf;
/** The request of `item`, open in Needs you above the board (issue #1706): the panel, as the reader who opened that task has it. */
const askOf = async (item, opts = {}) => panel(await drawTasks({ ...opts, query: `open=${encodeURIComponent(item)}` }), "p-wtc-you");
/** The row of the task `ref` in the list. */
const rowIn = (page, ref) => { const at = page.indexOf(`>${ref}</a>`, page.indexOf('id="p-wtc-board"')); return at < 0 ? "" : page.slice(page.lastIndexOf("<tr>", at), page.indexOf("</tr>", at)); };
const listOf = (opts = {}) => drawTasks({ ...opts, query: "view=list" });
const lane = (page, id) => { const at = page.indexOf(`id="lane-${id}"`); return page.slice(at, page.indexOf("</section>", at)); };

test("a first run that still waits is in line by its own job, the longest waiting first, with since when and its project", async () => {
  const known = "github:acme/web#1";
  const got = await readWorkLanes({ redis: laneRedis({ [known]: factsOf(known) }), now: TASKS_NOW, pending: whole, waiting: waits([
    { jobId: "gh-new", item: "github:acme/api#9", project: "api", queuedAt: ago(4 * MIN) },
    { jobId: "gh-old", item: "github:acme/api#8", project: "api", queuedAt: ago(90 * MIN) },
    { jobId: "gh-old-2", item: "github:acme/api#8", project: "api", queuedAt: ago(2 * MIN) },
    { jobId: "local-1", item: null, queuedAt: ago(MIN) },
    { jobId: "gh-odd", item: "not an item", queuedAt: ago(MIN) },
  ]) });
  assert.equal(got.read, "whole");
  assert.deepEqual(got.lanes.line, { count: 2, refs: [{ item: "github:acme/api#8", since: ago(90 * MIN) }, { item: "github:acme/api#9", since: ago(4 * MIN) }], oldestSince: ago(90 * MIN), spentMicros: null });
  assert.deepEqual(got.cards.line.map((c) => [c.item, c.project, c.waits, c.last]), [["github:acme/api#8", "api", ["gh-old", "gh-old-2"], null], ["github:acme/api#9", "api", ["gh-new"], null]]);
  assert.equal(got.projects, 2, "the first runs' project counts");
  // A job on an item's own pull request puts the issue in line, once, and an item a job of which runs stays in Working.
  const joined = await readWorkLanes({ redis: laneRedis({ [known]: factsOf(known) }, { "github:acme/web#30": known }), now: TASKS_NOW, pending: whole, active: [{ jobId: "gh-run", kind: "github", target: "acme/api#8", startedAt: ago(MIN) }], waiting: waits([{ jobId: "gh-r", item: "github:acme/web#30", queuedAt: ago(MIN) }, { jobId: "gh-next", item: "github:acme/api#8", queuedAt: ago(MIN) }]) });
  assert.deepEqual([joined.byItem[known], joined.byItem["github:acme/web#30"], joined.byItem["github:acme/api#8"]], ["line", undefined, "work"]);
  assert.deepEqual([joined.cards.work[0].jobs, joined.cards.work[0].waits], [["gh-run"], ["gh-next"]]);
});

test("a question that waits keeps its task on the board however long no look has followed it: a park puts its item there, as a job in line does", async () => {
  const item = "github:acme/api#131";
  // Its looks stopped 7 days after the item last moved, so no due set names it; its facts are still kept.
  const redis = { ...laneRedis({ [item]: factsOf(item, { project: "api", pr: null, look: "stopped" }) }), zrange: async () => [] };
  const parked = [{ jobId: "gh-asked", kind: "github", target: "Acme/api#131", reason: "awaiting-input", parkedAt: ago(9 * 24 * 60 * MIN) }, { jobId: "gh-answered", kind: "github", target: "acme/api#140", reason: "awaiting-input", answering: "gh-next", parkedAt: ago(MIN) }];
  const got = await readWorkLanes({ redis, now: TASKS_NOW, pending: whole, parked });
  assert.deepEqual([got.read, got.byItem], ["whole", { [item]: "you" }], "and one whose answer is being worked asks nobody");
  // Issue #1470: one that waits on its record, whose answer waits in a job that names no item, is in line by the request it answers.
  const late = await readWorkLanes({ redis, now: TASKS_NOW, pending: whole, parked: [{ ...parked[1], target: "acme/api#93", answering: "gh-console-93aa93aa93aa93aa", question: { mode: "resume", options: "todo" } }], waiting: waits([{ jobId: "gh-console-93aa93aa93aa93aa", item: null, queuedAt: ago(MIN) }]) });
  assert.deepEqual([late.byItem, late.cards.line.map((c) => [c.item, c.waits, c.since])], [{ "github:acme/api#93": "line" }, [["github:acme/api#93", ["gh-console-93aa93aa93aa93aa"], ago(MIN)]]]);
  assert.deepEqual(got.cards.you.map((c) => [c.since, c.project, c.asks]), [[ago(9 * 24 * 60 * MIN), "api", ["gh-asked"]]]);
});

test("waiting jobs not read whole leave the lanes partial: a first run may be in what was not read", async () => {
  for (const waiting of [null, { unreachable: true }, waits([], { truncated: true }), waits([], { queuesShort: true })]) assert.equal((await readWorkLanes({ redis: laneRedis({}), now: TASKS_NOW, pending: whole, waiting })).read, "partial", JSON.stringify(waiting));
  assert.equal((await readWorkLanes({ redis: laneRedis({}), now: TASKS_NOW, pending: whole, waiting: waits([]) })).read, "whole");
});

test("the snapshot hands the cards to the board's call alone, off one read kept fifteen seconds, and /api/state's block is what it was", async () => {
  const item = "github:acme/web#1";
  let lanesRead = 0;
  const base = keyedRedis({ [workDueKey("github")]: { zset: [[workDueMember(item, "web"), 1]] }, [workFactsKey(item)]: JSON.stringify(factsOf(item)), [workTitleKey(item)]: "Kept title" });
  const redis = { ...base, async zrange(key, ...rest) { if (key === workDueKey("github")) lanesRead += 1; return base.zrange(key, ...rest); }, async info() { return ""; }, async eval() { return null; } };
  const queue = () => ({ name: "pi-jobs", isPaused: async () => false, getJobCounts: async () => ({}), getWorkers: async () => [], getJobSchedulers: async () => [], getActive: async () => [], getFailed: async () => [], getJobs: async () => [], async close() {} });
  let clock = TASKS_NOW;
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-pd-1357" }, { makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => clock, readOnly: true });
  try {
    const board = (await fleet.snapshot({ waiting: true, work: "cards" })).work;
    assert.deepEqual(board.cards.review.map((c) => c.item), [item]);
    const home = (await fleet.snapshot({ waiting: true, work: true })).work;
    assert.deepEqual(Object.keys(home), ["read", "lanes", "items", "projects", "byItem"], "Home's and /api/state's block has no cards");
    assert.deepEqual(home, (({ cards: _cards, ...rest }) => rest)(board));
    assert.equal(lanesRead, 1, "one read for both, within fifteen seconds");
    assert.equal((await fleet.snapshot()).work, undefined);
    clock += 15_000;
    await fleet.snapshot({ work: true });
    assert.equal(lanesRead, 2);
    // Issue #1329: a page that draws a custom view asks for lanes of at most a second old, and only that page.
    clock += 1_000;
    await fleet.snapshot({ waiting: true, work: "cards" });
    assert.equal(lanesRead, 2);
    await fleet.snapshot({ waiting: true, work: "cards", workQuick: true });
    await fleet.snapshot({ waiting: true, work: "cards", workQuick: true });
    assert.equal(lanesRead, 3);
    assert.deepEqual(await fleet.workTitles([item, "github:acme/web#2"]), { titles: { [item]: "Kept title" }, openedBy: {} });
    // Issue #1309: an automation's follow-ups, summed over the items of the runs its page lists; a history cut short is a floor.
    const detail = { index: 0, history: [{ jobId: "gh-1", kind: "github", target: "acme/web#1", endedAt: new Date(clock).toISOString() }], historyIncomplete: false };
    assert.deepEqual([(await fleet.followUpTotals(detail, { whole: true })).partial, (await fleet.followUpTotals({ ...detail, historyIncomplete: true }, { whole: true })).partial], [undefined, true]);
    assert.deepEqual(await fleet.followUpTotals(null), { unread: true });
  } finally {
    await fleet.dispose();
  }
  const down = createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-pd-1357" }, { makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => ({ ...base, mget: async () => { throw new Error("ECONNREFUSED"); } }), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => clock, readOnly: true });
  const run = { jobId: "gh-1", kind: "github", target: "acme/web#1", endedAt: new Date(clock).toISOString() };
  try { assert.deepEqual([await down.workTitles([item]), await down.followUpTotals({ index: 0, history: [run] }, { whole: true })], [{ unreachable: true }, { unread: true }]); } finally { await down.dispose(); }
});

test("an answer this console wrote drops the lanes kept, and a read begun before it is not kept after it", async () => {
  const item = "github:acme/web#1";
  let reads = 0;
  let clock = TASKS_NOW;
  let wait = null;
  const base = keyedRedis({ [workDueKey("github")]: { zset: [[workDueMember(item, "web"), 1]] }, [workFactsKey(item)]: JSON.stringify(factsOf(item)) });
  const redis = { ...base, async zrange(key, ...rest) { if (key === workDueKey("github")) { reads += 1; if (wait !== null) await wait; } return base.zrange(key, ...rest); }, async info() { return ""; }, async eval() { return null; } };
  const queue = () => ({ name: "pi-jobs", isPaused: async () => false, getJobCounts: async () => ({}), getWorkers: async () => [], getJobSchedulers: async () => [], getActive: async () => [], getFailed: async () => [], getJobs: async () => [], async close() {} });
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-pd-1357" }, { makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => clock, readOnly: true });
  try {
    await fleet.snapshot({ work: "cards" });
    await fleet.snapshot({ work: "cards" });
    assert.equal(reads, 1, "kept");
    fleet.forgetQuestions();
    await fleet.snapshot({ work: "cards" });
    assert.equal(reads, 2, "read again once an answer is written, so its card leaves Needs you with its question");
    let go;
    fleet.forgetQuestions();
    wait = new Promise((resolve) => { go = resolve; });
    const before = fleet.snapshot({ work: "cards" });
    while (reads < 3) await new Promise((resolve) => setImmediate(resolve));
    fleet.forgetQuestions();
    go();
    await before;
    wait = null;
    await fleet.snapshot({ work: "cards" });
    assert.equal(reads, 4, "what was read before the answer is handed to its caller and never kept");
    // The worker takes the answer a few seconds later: until the questions are kept their usual while, so are the lanes.
    clock += 1_000;
    await fleet.snapshot({ work: "cards" });
    assert.equal(reads, 5, "a second after an answer");
    clock += 14_000;
    await fleet.snapshot({ work: "cards" });
    clock += 1_000;
    await fleet.snapshot({ work: "cards" });
    assert.equal(reads, 6, "then every fifteen again");
  } finally {
    await fleet.dispose();
  }
});

test("a lane draws ten cards and says how many more; Show all draws forty; Done is folded and has what ended last first", async () => {
  const s = await tasksSnapshot({ list: [...MANY, ...Array.from({ length: 30 }, (_, i) => ({ ...MANY[1], item: `github:acme/web#${900 + i}`, pr: { ...MANY[1].pr, movedAt: ago(30 * 60 * MIN + i) } }))], running: [], waiting: [], parked: [] });
  const board = boardOf(s, {});
  assert.deepEqual([board.lanes.review.total, board.lanes.review.cards.length, board.lanes.review.more], [53, TASK_LANE_SHOWN, 53 - TASK_LANE_SHOWN]);
  const all = boardOf(s, { all: "review" });
  assert.deepEqual([all.lanes.review.cards.length, all.lanes.review.more], [TASK_LANE_ALL, 53 - TASK_LANE_ALL]);
  assert.match(await listOf({ snapshot: s }), /<a class="link" href="\/tasks\?view=list&amp;all=review">Show all 53<\/a>/);
  const review = lane(await drawTasks({ snapshot: s }), "review");
  assert.match(review, /<a class="cl-more" href="\/tasks\?all=review#lane-review">49 more<\/a>/, "the board shows the first four");
  assert.equal((review.match(/class="tc-c"/g) ?? []).length, 4);
  const whole = lane(await drawTasks({ snapshot: s, query: "all=review" }), "review");
  assert.equal((whole.match(/class="tc-c"/g) ?? []).length, 40);
  assert.match(whole, /13 more[^]*Show fewer/);
  const card = boardOf(await tasksSnapshot(), {});
  assert.deepEqual([card.lanes.done.total, card.lanes.done.cards], [6, []]);
  const done = boardOf(await tasksSnapshot(), { all: "done" }).lanes.done.cards.map((c) => c.since);
  assert.deepEqual(done, [...done].sort((a, b) => b - a));
});

test("Needs you keeps Needs you's order, the filters leave cards out and move none, and what a load reads is the cards drawn and the one open", async () => {
  const s = await tasksSnapshot();
  assert.deepEqual(boardOf(s, {}).lanes.you.cards.map((c) => c.item), ["github:acme/api#131", "github:acme/web#415", "github:acme/docs#88", "github:acme/billing#260"], "Blocking, High, then the oldest");
  const web = boardOf(s, { project: "web" });
  assert.ok(Object.values(web.lanes).flatMap((l) => l.cards).every((c) => c.project === "web"));
  assert.equal(web.of, boardOf(s, {}).total);
  const people = boardOf(s, { who: "people" });
  assert.deepEqual(Object.values(people.lanes).flatMap((l) => l.cards).map((c) => c.item), ["github:acme/api#158"], "the pull request pi-dispatch did not open");
  assert.equal(boardOf(s, { who: "pi" }).total + people.total, boardOf(s, {}).total);
  assert.equal(workIsPeoples({ pr: { ours: null } }), false, "a pull request not judged yet is no person's");
  assert.equal(workIsPeoples({ pr: null }), false);
  const drawn = cardsToRead(s, { project: "docs" }).map((c) => c.item);
  assert.deepEqual(drawn, ["github:acme/docs#88"]);
  assert.deepEqual(cardsToRead(s, { project: "docs", open: "github:acme/web#520" }).map((c) => c.item), [...drawn, "github:acme/web#520"]);
  assert.equal(cardOf(s, "github:acme/web#1"), null);
  assert.deepEqual(boardRequestIds(s, { project: "docs" }), { questions: ["c".repeat(64)], approvals: [] });
  assert.deepEqual(boardRequestIds({ ...s, parkedUnreachable: "down" }, {}), { questions: [], approvals: [] });
  assert.equal(boardOf({ work: { read: "unreadable", lanes: null, items: [] } }), null);
  assert.equal(boardOf(null), null);
});

test("the query: each parameter by its rule, refused without being echoed, an item folded to the case its record has", () => {
  const q = (text) => pages.parsePageQuery("tasks", new URLSearchParams(text));
  assert.deepEqual(q("").query, {});
  assert.deepEqual(q("view=board").query, {}, "the default leaves the address alone");
  assert.deepEqual(q("view=list&project=web&who=people&all=done&open=GitHub:Acme/Web%2312").query, { view: "list", project: "web", who: "people", all: "done", open: "github:acme/web#12" });
  assert.equal(pages.pageQueryString("tasks", q("view=list&open=github:acme/web%2312").query), "view=list&open=github%3Aacme%2Fweb%2312");
  for (const bad of ["view=<b>", "project=A!", "who=me", "all=x", "open=<script>", "open=acme/web%2312", "x=1", "open=github:acme/web%2312&open=github:acme/web%2313"]) {
    const got = q(bad);
    assert.ok(typeof got.refusal === "string", bad);
    assert.ok(!got.refusal.includes("<"), bad);
  }
});

// ---- a title ------------------------------------------------------------------------------------------------------------

const EVIL = '</b><img src=x onerror="alert(1)">TITLE-TEXT & "more"';
const ITEM = "github:acme/web#520";

test("a markup-laden title reaches an operator's board escaped, and no viewer, agent, chat, /api/state, tool or shared load", async () => {
  // The real store over a Valkey holding the title, so what is walked is the reader a deployment has.
  const store = makeWorkStore({ redis: { mget: async (...keys) => keys.map((key) => (key === workTitleKey(ITEM) ? EVIL : null)) } });
  const s = await tasksSnapshot();
  const asked = [];
  const fleet = { ...tasksFleet(s), workTitles: async (items) => (asked.push(items), store.titlesOf(items)), work: makeWorkService({ redis: { get: async () => null } }), dispose: async () => {} };
  const open = `open=${encodeURIComponent(ITEM)}`;
  const opts = { snapshot: s, fleet, query: open };

  const operator = await drawTasks(opts);
  assert.equal(operator.split("TITLE-TEXT").length - 1, 2, "its card and the side panel");
  assert.ok(operator.includes("&lt;/b&gt;&lt;img src=x onerror=&quot;alert(1)&quot;&gt;TITLE-TEXT &amp; &quot;more&quot;"));
  assert.ok(!operator.includes("<img src=x"));
  assert.ok((await drawTasks({ ...opts, query: `view=list&${open}` })).includes("&lt;img src=x"), "the list too");
  assert.ok(asked.flat().includes(ITEM));

  // A viewer's and an agent's load never asks for one, and neither does the chat's, which reads the page as its operator.
  asked.length = 0;
  for (const role of ["viewer", "agent"]) {
    const { data } = await tasksData({ ...opts, role });
    assert.equal(data.workTitles, undefined, role);
    assert.ok(!(await drawTasks({ ...opts, role })).includes("TITLE-TEXT"), role);
  }
  const chat = await pageForChat({ path: `/tasks?${open}` }, { pages, pageDeps: { fleet, now: () => TASKS_NOW } }, { role: "operator", person: "ops" });
  assert.equal(chat.page, "tasks");
  assert.match(chat.text, /web#520/, "the chat reads the board");
  for (const word of ["TITLE-TEXT", "Changing the date formatter"]) assert.ok(!chat.text.includes(word), `the chat reads no ${word}`);
  // Issue #1358: nor from the board behind New task.
  const behind = await pageForChat({ path: "/tasks/new" }, { pages, pageDeps: { fleet, now: () => TASKS_NOW } }, { role: "operator", person: "ops" });
  for (const word of ["TITLE-TEXT", "Changing the date formatter"]) assert.ok(!String(behind.text ?? "").includes(word), `the chat reads no ${word} behind New task`);
  assert.deepEqual(asked, [], "none of them asked for a title");

  // One live load for every role's tab reads it for the operator's; the others' views of the same data draw none of it.
  const { query, data } = await tasksData({ ...opts, live: true });
  assert.equal(data.workTitles.titles[ITEM], EVIL);
  for (const role of ["viewer", "agent"]) {
    const drawn = await pages.pagePanels("tasks", { query, session: { name: "x", role }, data, readOnly: false });
    assert.ok(!JSON.stringify(drawn).includes("TITLE-TEXT"), `${role}, from a shared load`);
  }
  // Nor may a viewer find a task by the words of a title it cannot read: that would tell them.
  const found = async (role) => { const panels = await pages.pagePanels("tasks", { query: { ...query, open: null, q: "TITLE-TEXT" }, session: { name: "x", role }, data, readOnly: false }); return (String(panels.find((p) => p.id === "p-wtc-board").html).match(/class="tc-c"/g) ?? []).length; };
  assert.deepEqual([await found("operator"), await found("viewer")], [1, 0]);
  assert.ok(!JSON.stringify(data.snapshot).includes("TITLE-TEXT"), "the snapshot holds none");
  const { agentReadProjection } = await import("../src/agent-read.mjs");
  assert.ok(!JSON.stringify(agentReadProjection(data)).includes("TITLE-TEXT"), "nor an agent's copy of the data");

  for (const role of ["operator", "viewer", "agent"]) assert.ok(!JSON.stringify(stateOf(s, role, { now: TASKS_NOW })).includes("TITLE-TEXT"), `/api/state, ${role}`);
  const tool = CHAT_TOOLS.find((t) => t.name === "dispatch_work");
  for (const item of [undefined, ITEM]) {
    assert.ok(!JSON.stringify(await readWorkTool(item, { fleet })).includes("TITLE-TEXT"), "dispatch_work");
    assert.ok(!JSON.stringify(await tool.read(item === undefined ? {} : { item }, { fleet })).includes("TITLE-TEXT"), "the chat's dispatch_work");
  }
});

test("an agent's copy of the cards is rebuilt from references, ids, closed words, numbers and times", async () => {
  const s = await tasksSnapshot();
  const evil = "<b>evil</b>";
  const card = { ...s.work.cards.work[0], title: evil, project: evil, jobs: [evil, "gh-1"], last: { runId: evil, flow: evil, cause: evil, outcome: evil, reason: evil, triggerIndex: evil }, gate: { outcome: evil, reason: evil, mode: evil, at: evil }, checks: { state: evil, names: [evil] } };
  const block = agentWorkLanes({ ...s.work, cards: { ...s.work.cards, work: [card, { item: evil }] } });
  assert.ok(!JSON.stringify(block).includes("evil"));
  assert.equal(block.cards.work.length, 1);
  assert.deepEqual(block.cards.work[0].jobs, ["gh-1"]);
  assert.equal(agentWorkLanes({ ...s.work, cards: undefined }).cards, undefined, "a block without them gains none");
  const page = await drawTasks({ role: "agent", live: true, query: `open=${encodeURIComponent(ITEM)}` });
  assert.match(lane(page, "work"), /web#520/, "an agent's page draws the same cards");
  for (const word of ["Date format", "Changing the date formatter", "Per API key, or per account", "Support issue 88", "label pi:frontend"]) assert.ok(!page.includes(word), word);
});

// ---- what each card says ----------------------------------------------------------------------------------------------------

test("the operator's board is the card's: what pi does and how far, why a task waits, how a pull request stands in a few words; the list says the rest, and Merge is a link to the forge", async () => {
  const page = await drawTasks({});
  const work = lane(page, "work");
  assert.match(work, /<small>14m<\/small><\/span><b>Date format for exports<\/b><small class="tc__n">Changing the date formatter<\/small><svg class="tcp" height="5" role="img" aria-label="step 3 of 5">/);
  assert.match(work, /Fixing 2 failed checks on PR #167<\/small><svg class="tcp" height="5" role="img" aria-label="round 1 of 3">/, "a red pull request's job says what it went back for, and its round");
  const list = await listOf();
  assert.match(list, /Fixing 2 failed checks on PR #167<small>round 1 of 3<\/small>/, "and in the list");
  const s = await tasksSnapshot();
  const plain = await drawTasks({ snapshot: { ...s, active: s.active.map(({ followUp: _followUp, ...row }) => row) } });
  assert.match(lane(plain, "work"), /Reading what the tests say<\/small><svg [^>]*aria-label="phase 1 of 3"/, "any other run whose skill declares no steps: its phases");
  const line = lane(page, "line");
  assert.match(line, /Waits for a free machine/, "the card's words for the plainest wait");
  assert.match(line, /Starts after web#415, which needs you/);
  assert.match(line, /Dated: starts <time [^>]*>9 Oct 03:00 UTC<\/time>/);
  assert.match(line, /<form class="act" data-action="start-now"[^>]*><input type="hidden" name="jobId" value="gh-77c3"><input type="hidden" name="queue" value="pi-jobs">/);
  assert.match(rowIn(list, "ops#12"), /skips the date, not the limits/);
  assert.match(lane(page, "review"), /<small>checks running<\/small><\/span><b>Empty state when an export is empty/);
  assert.match(rowIn(list, "web#521"), /PR #529 · checks running, 4 of 9 done/);
  assert.match(rowIn(list, "api#158"), /PR #162 · a person(?:'|&#39;)s · 9 of 9 checks passed · waits for a review/);
  assert.match(rowIn(list, "web#516"), /PR #523 · approved · 9 of 9 checks passed/);
  assert.match(lane(page, "merge"), /<a class="btn btn--sm" href="https:\/\/github\.com\/acme\/web\/issues\/523" rel="noreferrer noopener" target="_blank">/);
  for (const html of [page, list]) assert.ok(!/data-action="[^"]*merge/.test(html) && !/<form[^>]*>(?:(?!<\/form>).)*Merge/s.test(html), "no form merges anything");
  assert.match(lane(page, "done"), /<a class="cl-more" href="\/tasks\?all=done#lane-done">2 more<\/a>/);
  assert.equal((page.match(/class="lns"/g) ?? []).length, 1);
});

test("every way a pull request needs a person, or says something else than usual", async () => {
  const s = await tasksSnapshot({ list: NEEDY, running: [], waiting: [], parked: [] });
  const fleet = () => tasksFleet(s, { titles: {} });
  const list = await listOf({ snapshot: s, fleet: fleet() });
  assert.match(rowIn(list, "web#601"), /Its merge gate left this merge to you\.<small>Decide · A merge left to you\. A change is on the floor/);
  assert.match(rowIn(list, "web#602"), /2 of 9 checks failed on PR #652\./);
  assert.match(rowIn(list, "api#603"), /PR #653 no longer merges cleanly\./);
  for (const words of ["PR #654 · a draft · no checks", "PR #655 · its checks are not known · its review is not known", "PR #656 · not looked at yet", "PR #657 · 3 of 3 checks passed · changes requested", "MR !77 · a person&#39;s · checks passed · its review is not known"]) assert.ok(list.includes(words), words);
  assert.match(rowIn(list, "billing#608"), /its merge gate waits to merge it · 9 of 9 checks passed/);
  assert.match(rowIn(list, "billing#608"), /class="btn btn--sm" href="https:\/\/github\.com\/acme\/billing\/issues\/658"[^>]*>(?:(?!<\/a>).)*Open on GitHub/, "a merge its gate will make is not asked of a person");
  assert.match(rowIn(list, "billing#609"), /its merge gate would merge it/);
  assert.ok(!list.includes("gitlab.com"), "a forge this deployment does not name has no link");
  // The board says each in a few words, and in Needs you is the whole of the ones a person has to move.
  const page = await drawTasks({ snapshot: s, fleet: fleet(), query: "all=review" });
  for (const words of ["a draft", "its review is not known", "review pending", "changes requested"]) assert.ok(lane(page, "review").includes(`<small>${words}</small>`), words);
  assert.match(lane(page, "merge"), /<small>merges by itself<\/small>/);
  assert.match(await askOf("github:acme/web#601", { snapshot: s, fleet: fleet() }), /A change is on the floor/);
  // Facts an older worker wrote hold no whole count and no last run: the words say what is there.
  const old = await tasksSnapshot({ list: [{ ...NEEDY[6], checks: { state: "passed", failed: 0, pending: 0 }, last: undefined }], running: [], waiting: [], parked: [] });
  assert.match(await listOf({ snapshot: old }), /PR #657 · checks passed · changes requested/);
});

test("a red pull request says where it goes: back to pi and until when, in line or running, or why to a person, for every role and with no check's name", async () => {
  const s = await followedSnapshot();
  assert.deepEqual(Object.fromEntries(Object.entries(s.work.byItem).map(([item, at]) => [item.slice(-3), at])), { 701: "line", 702: "line", 703: "line", 704: "you", 705: "you", 706: "you", 707: "you", 708: "you", 710: "you" });
  const page = await drawTasks({ snapshot: s, fleet: tasksFleet(s, { titles: {} }) });
  const line = lane(page, "line");
  for (const words of ["Goes back to pi for 2 failed checks on PR #801, once its other checks end", "Goes back to pi for 2 failed checks on PR #802, once a machine is free", "Goes back to pi for a conflict on PR #803, in a moment"]) assert.ok(line.includes(words), words);
  assert.match(line, /round 2 of 3/);
  const rows = await listOf({ snapshot: s, fleet: tasksFleet(s, { titles: {} }) });
  assert.match(rowIn(rows, "web#702"), /<small>round 2 of 3<\/small><\/td><td class="num">6m<\/td>/, "its own job's wait, found by the scan of the queues");
  const says = (ref, ...words) => { const card = rowIn(rows, ref); for (const w of words) assert.ok(card.includes(w), `${ref}: ${w}: ${card}`); };
  says("web#704", "2 of 9 checks failed on PR #804.", "Stopped: PR #804 is still red after 3 rounds.", "Choose how it ends", 'href="/tasks/github%3Aacme%2Fweb%23704#p-wkc-ask"');
  says("web#705", "2 of 9 checks failed on PR #805.", "Stopped: PR #805 failed the same checks again.", "Choose how it ends");
  assert.ok(!rowIn(rows, "web#705").includes("Merge on"), "a gate that left it for its failed checks asks nobody to merge it");
  says("web#706", "Stopped: someone else pushed to PR #806.", "Stop following");
  assert.ok(!rowIn(rows, "web#706").includes("Choose how it ends"), "the branch is theirs: a comment or the label hands it back");
  says("web#707", "Follow-ups are recorded on this forge and not sent yet");
  says("web#708", "may not write to the repository");
  says("web#710", "Its last run was refused for the setup", "The job image this job runs is not present");
  for (const role of [{ role: "viewer" }, { readOnly: true }]) assert.doesNotMatch(await drawTasks({ snapshot: s, ...role }), /data-action="(?:task-end|follow-up-)/, "a person's acts, on a console that takes changes");
  const viewer = await drawTasks({ snapshot: s, role: "viewer", query: openOf("github:acme/web#702") });
  assert.match(lane(viewer, "line"), /Goes back to pi for 2 failed checks, once a machine is free/);
  assert.ok(!panel(viewer, "p-wtc-board").includes("PR #8"));
  assert.match(panel(viewer, "p-wtc-one"), /<b>Goes back to pi for 2 failed checks, once a machine is free<\/b> · 6m in line/);
  // Facts an earlier worker wrote hold the two words alone.
  const old = await tasksSnapshot({ list: [{ ...FOLLOWED[0], followUp: { word: "held", why: "busy" } }], running: [], waiting: [], parked: [] });
  const oldLine = lane(await drawTasks({ snapshot: old }), "line");
  assert.ok(oldLine.includes("Goes back to pi for 2 failed checks on PR #801, in a few minutes") && !oldLine.includes("follow-up"), oldLine);
  // Nothing is said to hold it that the board can see is over: no job of it runs here, and the queue says whether it is paused.
  const paused = async (queue) => lane(await drawTasks({ snapshot: await tasksSnapshot({ list: [{ ...FOLLOWED[0], followUp: { word: "held", why: "paused" } }], running: [], waiting: [], parked: [], over: { queue } }) }), "line");
  assert.match(await paused({ pausedState: true, pausedPartial: true, counts: {} }), /once dispatch is resumed/);
  assert.match(await paused({ pausedState: null, pausedPartial: null, counts: {} }), /once dispatch is resumed/, "not known: as the last look found it");
  assert.match(await paused({ pausedState: false, pausedPartial: true, counts: {} }), /once dispatch is resumed/, "one queue is, and which the follow-up goes to is not said");
  assert.match(await paused({ pausedState: false, pausedPartial: false, counts: {} }), /PR #801, in a few minutes/);
  // Issue #1321: a machine that is gone is named, whether its queue holds the job or no queue does.
  const away = { ...FOLLOWED[0], followUp: { word: "held", why: "machine-away", cause: "checks", try: 1, of: 3, machine: "mini2" } };
  const gone = async (role, waiting = []) => lane(await drawTasks({ role, snapshot: await tasksSnapshot({ list: [away], running: [], waiting, parked: [] }) }), "line");
  assert.match(await gone("operator"), /Goes back to pi for 2 failed checks on PR #801, once mini2 runs again/);
  assert.match(await gone("operator", [{ jobId: `gh-follow-up-${"a".repeat(32)}`, queue: "pi-jobs@mini2", state: "waiting", bucket: "slot", why: null, known: false, item: away.item, project: "web", queuedAt: ago(MIN), attemptsMade: 0, stalled: 0 }]), /once mini2 runs again/);
  // A person's job in line ahead of it says its own wait.
  const ahead = await tasksSnapshot({ list: [FOLLOWED[1]], running: [], parked: [], waiting: [{ jobId: "gh-person", queue: "pi-jobs", state: "waiting", bucket: "slot", why: null, known: false, item: FOLLOWED[1].item, project: "web", queuedAt: ago(MIN), attemptsMade: 0, stalled: 0 }] });
  assert.match(lane(await drawTasks({ snapshot: ahead }), "line"), /Waits for a free machine/);
});

test("a setup refusal says what is so of it: refused or failed, met again by the next run or over once one is asked for, and nothing once its pull request merged", async () => {
  const item = "github:acme/web#8";
  const page2 = async (opts) => { const page = await drawTasks(opts); return panel(page, "p-wtc-you") + panel(page, "p-wtc-one"); };
  const sideFor = async (last, over = {}) => page2({ snapshot: await tasksSnapshot({ list: [factsOf(item, { pr: null, checks: null, lastRunAt: ago(9 * MIN), last: { runId: "gh-s8", flow: "fix", triggerIndex: 0, cause: "start", outcome: "policy", final: true, ran: false, ...last }, ...over })], running: [], waiting: [], parked: [] }), record: null, query: openOf(item) });
  const why = (side) => side.match(/<h3>Why you<\/h3><p>([^<]*)<\/p>/)?.[1];
  const missing = await sideFor({ reason: "job-image-missing" });
  assert.match(missing, /Its last run was refused for the setup, not for the task\./);
  assert.equal(why(missing), `${NEED_WHY.setup.charAt(0).toUpperCase()}${NEED_WHY.setup.slice(1)}.`);
  for (const reason of SETUP_RERUN_REASONS) assert.equal(why(await sideFor({ reason })), "Nothing runs on it until a person acts.", reason);
  const failed = await sideFor({ reason: "secret-resolver-unreachable", outcome: "failed" });
  assert.match(failed, /Its last run could not start: the setup, not the task\./);
  assert.match(failed, /Check that the secrets manager is reachable/);
  const merged = await sideFor({ reason: "job-image-missing" }, { pr: { number: 30, state: "merged", draft: false, ours: true, closedAt: ago(2 * MIN), movedAt: ago(2 * MIN) } });
  assert.ok(/#i-merged|merged/.test(merged) && !merged.includes("Setup problem"), "merged since: the work is done, though its issue is open");
  // Merged before the refusal, the run after it is what waits, and the card says that and not the pull request.
  const later = await sideFor({ reason: "job-image-missing" }, { pr: { number: 30, state: "merged", draft: false, ours: true, closedAt: ago(20 * MIN), movedAt: ago(20 * MIN) } });
  assert.match(later, /<span>Setup problem<\/span>[^]*>9m ago<\/time>/);
});

test("the open task says its follow-up: what it does, and in Needs you why it stopped", async () => {
  const side = await sideOf({ query: openOf("github:acme/api#165") });
  assert.match(side, /<b>Fixing 2 failed checks on PR #167<\/b> · 3m/);
  const s = await followedSnapshot();
  const record = { item: "github:acme/web#704", type: "issue", project: "web", runs: [], spentMicros: 0, followUps: { word: "stopped", why: "follow-up-cap", cause: "checks", try: 4, of: 3, since: ago(MIN), sent: 3, wouldSend: 0 } };
  assert.match(await askOf("github:acme/web#704", { snapshot: s, record }), /Stopped: PR #804 is still red after 3 rounds\./);
});

test("a running row carries its follow-up from the job's data in numbers alone, and an agent's board no more than that", async () => {
  const base = keyedRedis({});
  const job = { id: "gh-follow-up-0123456789abcdef0123456789abcdef", processedOn: ago(MIN), data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 7, title: "A title" }, followUp: { cause: "checks", try: 2, of: 3, pullRequest: 40, head: "a".repeat(40), checks: [{ name: "SECRET-CHECK", conclusion: "failure" }] } } };
  const queue = () => ({ name: "pi-jobs", isPaused: async () => false, getJobCounts: async () => ({}), getWorkers: async () => [], getJobSchedulers: async () => [], getActive: async () => [job], getFailed: async () => [], getJobs: async () => [], async close() {} });
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-pd-1357" }, { makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => ({ ...base, info: async () => "", eval: async () => null }), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => TASKS_NOW, readOnly: true });
  try {
    const snapshot = await fleet.snapshot({ work: "cards" });
    assert.deepEqual(snapshot.active[0].followUp, { cause: "checks", try: 2, of: 3, checks: 1 });
    assert.ok(!JSON.stringify(snapshot).includes("SECRET-CHECK") && !JSON.stringify(stateOf(snapshot, { role: "operator", now: TASKS_NOW })).includes("followUp"), "no check's name, and /api/state as it was");
  } finally {
    await fleet.dispose();
  }
  const card = agentWorkLanes((await followedSnapshot()).work).cards.line.find((c) => c.item === "github:acme/web#702");
  assert.deepEqual(card.followUp, { word: "held", why: "in-flight", cause: "checks", try: 2, of: 3, limit: 6_000_000, ran: 2 });
});

test("a running row carries when its job was asked for (a retry's first queue time, a recovery's base run's) and the closed word for one whose time cannot say it, and its card the earliest of them; /api/state and the agent's board no more than that (#1514)", async () => {
  const at = ago(30 * MIN);
  const closedAt = ago(10 * MIN);
  const target = (n) => ({ type: "issue", number: n, title: "PII-TITLE" });
  const data = (n, over = {}) => ({ kind: "github", repo: "acme/web", target: target(n), ...over });
  const jobs = [
    { id: "gh-fresh", timestamp: at, processedOn: at + 1000, attemptsMade: 0, data: data(11) },
    // A retry keeps its first queue time (BullMQ writes `timestamp` only when it stores the job): asked before the close here,
    // its second attempt begun after it.
    { id: "gh-retry", timestamp: at, processedOn: ago(MIN), attemptsMade: 1, data: data(12) },
    // A retry of a job asked after the close, such as an after-merge deploy test whose first attempt threw.
    { id: "gh-retry-late", timestamp: ago(2 * MIN), processedOn: ago(MIN), attemptsMade: 2, data: data(18) },
    // A recovery queued before #811 carries no base run's time; one after it carries the base run's queue time.
    { id: "gh-run.r1", timestamp: ago(2 * MIN), processedOn: ago(MIN), attemptsMade: 0, data: data(13, { recoveryOf: "gh-run" }) },
    { id: "gh-base.r1", timestamp: ago(2 * MIN), processedOn: ago(MIN), attemptsMade: 0, data: data(19, { recoveryOf: "gh-base", recoveryOfCreatedAt: ago(40 * MIN) }) },
    { id: "gh-answer", timestamp: ago(2 * MIN), processedOn: ago(MIN), attemptsMade: 0, data: data(14, { questionContinuation: { id: "q" } }) },
    { id: "gh-reply", timestamp: ago(2 * MIN), processedOn: ago(MIN), attemptsMade: 0, data: data(15, { replyReceivedAt: ago(3 * MIN) }) },
    { id: "gh-close", timestamp: ago(2 * MIN), processedOn: ago(MIN), attemptsMade: 0, data: data(16, { trigger: { matched: { type: "issue", action: "closed", index: 0 } } }) },
    { id: "gh-untimed", processedOn: ago(MIN), data: data(17, { trigger: { matched: { type: "Issue <b>", index: 0 } } }) },
  ];
  const base = keyedRedis({});
  const queue = () => ({ name: "pi-jobs", isPaused: async () => false, getJobCounts: async () => ({}), getWorkers: async () => [], getJobSchedulers: async () => [], getActive: async () => jobs, getFailed: async () => [], getJobs: async () => [], async close() {} });
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-pd-1514" }, { makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => ({ ...base, info: async () => "", eval: async () => null }), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => TASKS_NOW, readOnly: true });
  try {
    const snapshot = await fleet.snapshot({ work: "cards" });
    const rows = Object.fromEntries(snapshot.active.map((r) => [r.jobId, [r.askedAt, r.closeExempt ?? null]]));
    assert.deepEqual(rows, { "gh-fresh": [at, null], "gh-retry": [at, null], "gh-retry-late": [ago(2 * MIN), null], "gh-run.r1": [ago(2 * MIN), "started"], "gh-base.r1": [ago(40 * MIN), null], "gh-answer": [ago(2 * MIN), "answer"], "gh-reply": [ago(2 * MIN), "answer"], "gh-close": [ago(2 * MIN), "close"], "gh-untimed": [null, null] });
    // Issue #1710: the row that queued a job and that row's type, for its automation's page; a type that is no closed word is left out, with its row.
    const madeBy = Object.fromEntries(snapshot.active.filter((r) => "triggerIndex" in r || "triggerType" in r).map((r) => [r.jobId, [r.triggerIndex, r.triggerType]]));
    assert.deepEqual(madeBy, { "gh-close": [0, "issue"] });
    const cards = Object.fromEntries(snapshot.work.cards.work.map((c) => [c.item, c.runAsked]));
    const item = (n) => `github:acme/web#${n}`;
    assert.deepEqual(cards[item(11)], { at, resumed: false, forClose: false });
    assert.deepEqual(cards[item(12)], { at, resumed: false, forClose: false }, "a later attempt: asked when it was first queued");
    assert.deepEqual(cards[item(13)].resumed, true, "a recovery with no base run's time");
    assert.deepEqual(cards[item(19)], { at: ago(40 * MIN), resumed: false, forClose: false }, "a recovery: asked when its base run was");
    // The board's words on each, the item closed ten minutes ago, every attempt begun after that.
    const said = (n) => closedWhileWorking({ lane: "work", type: "issue", itemState: "closed", closedAt, since: ago(MIN), runAsked: cards[item(n)] });
    assert.equal(said(12), "Its issue closed while pi works", "a retry asked before the close");
    assert.equal(said(18), null, "a retry asked after the close: the after-merge deploy test whose first attempt threw");
    assert.equal(said(19), "Its issue closed while pi works", "a recovery whose base run was asked before the close");
    assert.equal(said(13), "Its issue closed while pi works", "a recovery with no base run's time");
    assert.equal(said(14), "Its issue closed while pi works", "a console answer's continuation");
    assert.deepEqual([cards[item(14)].resumed, cards[item(15)].resumed], [true, true], "an answer's continuation and a held reply");
    assert.deepEqual(cards[item(16)], { at: null, resumed: false, forClose: true }, "a close trigger's own job");
    assert.deepEqual(cards[item(17)], { at: null, resumed: false, forClose: false }, "no queue time: unknown");
    const agent = agentWorkLanes(snapshot.work).cards.work.find((c) => c.item === item(13));
    assert.deepEqual(agent.runAsked, { at: ago(2 * MIN), resumed: true, forClose: false }, "the agent's board rebuilds it field by field");
    const state = JSON.stringify(stateOf(snapshot, { role: "operator", now: TASKS_NOW }));
    assert.ok(!state.includes("askedAt") && !state.includes("closeExempt") && !state.includes("runAsked"), "/api/state as it was");
    assert.ok(!JSON.stringify(snapshot).includes("PII-TITLE"), "no title");
  } finally {
    await fleet.dispose();
  }
});

test("a job this console cancelled or started moves its task at once: the lanes and the waiting list kept are dropped, and read every second for a while", async () => {
  const item = "github:acme/web#4";
  let reads = 0;
  let clock = TASKS_NOW;
  const keys = { "bull:pi-jobs:wait": ["gh-q1"], "bull:pi-jobs:gh-q1": { name: "github", deid: "acme/web#4:fix", atm: "0", timestamp: String(ago(MIN)) } };
  const base = keyedRedis(keys);
  const redis = { ...base, async zrange(key, ...rest) { if (key === workDueKey("github")) reads += 1; return base.zrange(key, ...rest); }, async info() { return ""; }, async eval() { return null; } };
  const queue = () => ({ name: "pi-jobs", toKey: (type) => `bull:pi-jobs:${type}`, isPaused: async () => false, getJobCounts: async () => ({}), getWorkers: async () => [], getJobSchedulers: async () => [], getActive: async () => [], getFailed: async () => [], getJobs: async () => [], async close() {} });
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-pd-1357" }, { makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => clock, readOnly: true });
  const laneNow = async () => (await fleet.snapshot({ work: "cards", waiting: true })).work?.byItem?.[item] ?? null;
  try {
    assert.equal(await laneNow(), "line");
    delete keys["bull:pi-jobs:wait"];
    assert.deepEqual([await laneNow(), reads], ["line", 1], "kept, as any page's tick leaves it");
    fleet.forgetLanes();
    assert.equal(await laneNow(), null, "cancelled: on no lane, and not In line for fifteen seconds more");
    assert.equal(reads, 2);
    clock += 1_000;
    await laneNow();
    assert.equal(reads, 3, "and a second later again: a running job's worker stops it a few seconds after the cancel");
    clock += 20_000;
    await laneNow();
    clock += 1_000;
    await laneNow();
    assert.equal(reads, 4, "then kept their usual while");
  } finally {
    await fleet.dispose();
  }
});

test("a viewer's board: the same lanes and counts, references, facts and numbers; no title, no words, no check names, no buttons", async () => {
  const operator = await drawTasks({});
  const viewer = await drawTasks({ role: "viewer" });
  const counts = (page) => [...page.matchAll(/aria-label="([A-Z][a-z ]+, \d+)"><h3 class="tln__h/g)].map((m) => m[1]);
  assert.deepEqual(counts(viewer), counts(operator));
  assert.deepEqual(counts(viewer), ["In line, 3", "Working, 3", "In review, 3", "Ready to merge, 1", "Done, 6"]);
  const board = panel(viewer, "p-wtc-board");
  const you = panel(viewer, "p-wtc-you");
  const list = panel(await listOf({ role: "viewer" }), "p-wtc-board");
  for (const [where, html] of [["board", board], ["you", you], ["list", list]]) for (const word of ["<form", "<button", "Date format for exports", "Changing the date formatter", "Reading what the tests say", "PR #167", "Per API key", "pi suggests", "Raise this task", "Which site", "Support issue 88"]) assert.ok(!html.includes(word), `${where}: ${word}`);
  for (const html of [board, list]) assert.ok(!html.includes("btn"));
  assert.match(list, /step 3 of 5: Change the code/, "a declared step's name is the skill file's");
  assert.match(list, /Fixing 2 failed checks/, "a follow-up's facts are pi-dispatch's own, without the pull request's name");
  assert.match(list, /checks running, 4 of 9 done/);
  assert.equal((you.match(/class="qi(?: qi--on)?"/g) ?? []).length, 5, "every one that waits for a person, the automation's question with them");
  assert.match(you, /Only an operator sees/);
});

test("an always-on automation's question waits in Needs you with the tasks, in its own words and counted with them; so does a failed job", async () => {
  const you = panel(await drawTasks({}), "p-wtc-you");
  assert.match(you, /<h2>Needs you<\/h2>[^]*<b>5<\/b>/);
  const pick = /href="\/tasks\?(pick=[0-9a-f]{12})#need"(?:(?!<\/a>).)*Support issue 88 names two products\. Which team owns it\?/s.exec(you);
  const open = panel(await drawTasks({ query: pick[1] }), "p-wtc-you");
  assert.match(open, /<article class="rq[^>]*aria-label="Support issue 88 names two products\. Which team owns it\?"/);
  assert.match(open, />Its page<svg/, "its way on is the automation's page, which has no task");
  assert.match(open, /href="\/automation\/residents\/inbox-desk/);
  assert.ok(!panel(await drawTasks({ query: "project=web" }), "p-wtc-you").includes("Support issue 88"), "under a project's filter the page is that project's");
  const failed = await tasksSnapshot({ over: { failed: { rows: [{ jobId: "gh-5d10", attemptsMade: 3, queue: "pi-jobs", endedAt: ago(60 * MIN), reason: null }], more: 0 } } });
  assert.match(panel(await drawTasks({ snapshot: failed }), "p-wtc-you"), /<h2>Needs you<\/h2>[^]*<b>6<\/b>/, "a task's own failed job is one of them");
});

test("a wait only a person can clear is marked on its card, with the page where it is cleared", async () => {
  const s = await tasksSnapshot({ list: [], running: [], parked: [], waiting: [{ jobId: "gh-sub", queue: "pi-jobs", state: "delayed", bucket: "check", why: "subscription-auth", known: true, connection: "team-plan", item: "github:acme/web#7", project: "web", queuedAt: ago(8 * MIN), untilAt: TASKS_NOW + MIN, dueAt: TASKS_NOW + MIN, attemptsMade: 0, stalled: 0 }], over: { subscriptionAuth: { state: "ok", connections: [{ id: "team-plan", state: "reauth-required" }] } } });
  const line = lane(await drawTasks({ snapshot: s }), "line");
  assert.match(line, /mk--fix/);
  assert.match(line, /On a sign-in a person must renew/);
  assert.match(line, /href="\/settings\/connections\/subscriptions"/);
  assert.ok(!lane(await drawTasks({ snapshot: s, role: "viewer" }), "line").includes("btn"), "a viewer is offered nothing");
});

const openOf = (item, more = "") => `${more}open=${encodeURIComponent(item)}`;
const sideOf = async (opts) => panel(await drawTasks(opts), "p-wtc-one");

test("a run that could not start for its setup is in Needs you with the catalogue's own sentence, its next step and the run that has the buttons", async () => {
  const row = rowIn(await listOf(), "billing#260");
  assert.match(row, /mk--fix/);
  assert.match(row, /Its last run was refused for the setup, not for the task\./);
  const ask = await askOf("github:acme/billing#260");
  assert.match(ask, /<p class="ny__body">Its last run was refused for the setup, not for the task\.<\/p><p>This deployment runs jobs behind an egress policy, and its allowlist proxy is not running, so the job could not have reached its provider\.<\/p>/);
  assert.match(ask, /<h3>What you can do<\/h3><div class="ny__acts"><a class="btn btn--sm" href="\/run\?id=gh-e9a0">[^]*Open its run<\/a>/);
  assert.match(ask, /<p class="rq-do">Press Start the egress proxy on the host&#39;s page/);
  const viewer = await askOf("github:acme/billing#260", { role: "viewer" });
  assert.match(viewer, /its allowlist proxy is not running/, "pi-dispatch's own sentence is for every role");
  assert.ok(!viewer.slice(viewer.indexOf('class="rq"')).includes("btn"));
});

test("a question answered since the lanes were read is said as that, in the list and open, and never as a pull request that does not merge", async () => {
  const s = await tasksSnapshot();
  const states = [
    ["a run took its answer", { parked: s.parked.map((p) => (p.jobId === "gh-2f6a" ? { ...p, answering: "gh-2f6a.q1" } : p)) }, "Its answer is being worked on."],
    ["it was answered or withdrawn", { parked: s.parked.filter((p) => p.jobId !== "gh-2f6a") }, "It waits for no answer any more."],
    ["the questions were not read", { parked: [], parkedUnreachable: "Command timed out" }, "What it asks could not be read."],
  ];
  for (const [what, over, words] of states) {
    for (const role of ["operator", "viewer"]) {
      const snapshot = { ...s, ...over };
      const page = await drawTasks({ snapshot, role, query: openOf("github:acme/api#131") });
      const side = panel(page, "p-wtc-one");
      assert.ok(side.includes(words) && !side.includes("not looked at yet"), `${what}, ${role}, open: ${side}`);
      assert.ok(!side.includes("data-action"), `${what}, ${role}: nothing to press`);
      const list = await listOf({ snapshot, role });
      const row = rowIn(list, "api#131");
      assert.ok(row.includes(words) && !row.includes("btn"), `${what}, ${role}: ${row}`);
      for (const html of [page, list]) assert.ok(!html.includes("no longer merges") && !html.includes("undefined"), `${what}, ${role}`);
    }
  }
});

test("the choices are checked for the one request that is open, however many runs parked after it", async () => {
  const s = await tasksSnapshot();
  // Twenty-five newer parks that are on no card, ahead of the card's own in the snapshot's order (newest first).
  const newer = Array.from({ length: 25 }, (_, i) => ({ target: null, kind: "local", jobId: `local-${i}`, project: null, parkedAt: ago(1_000 + i), answered: false, pendingScan: { jobId: null }, question: { id: "e".repeat(64), state: "open", mode: "resume", options: "free-text", cueWords: "Asks" } }));
  const snapshot = { ...s, parked: [...newer, ...s.parked] };
  const asked = [];
  const fleet = { ...tasksFleet(snapshot), parkedAnswerCheck: async (id) => (asked.push(id), { ok: true }) };
  assert.match(await askOf("github:acme/api#131", { snapshot, fleet }), /data-action="parked-answer"/, "an older question keeps its choices");
  assert.ok(asked.includes("gh-2f6a") && new Set(asked).size <= 3, JSON.stringify(asked));
});

// ---- the side panel ------------------------------------------------------------------------------------------------------------

test("the side panel opens by the address alone, in the shell's third column, and stays an empty hidden section without it", async () => {
  const closed = await drawTasks({});
  assert.match(closed, /<div class="wf">/);
  assert.match(closed, /<section id="p-wtc-one" data-panel><\/section>/);
  assert.ok(!closed.includes("<aside"));
  const page = await drawTasks({ query: `project=web&open=${encodeURIComponent(ITEM)}` });
  assert.match(page, /<div class="wf wf--aside">/);
  assert.match(page, /<\/main>\n<aside class="wf-panel" aria-label="Task web#520"><section id="p-wtc-one" data-panel>/);
  const side = panel(page, "p-wtc-one");
  assert.match(side, /<a class="roundbtn wf-x" href="\/tasks\?project=web" aria-label="Close">/, "Close keeps the filter");
  assert.match(side, /<h2 class="wf-panel__t">Date format for exports<\/h2>/);
  assert.match(side, /<b>Changing the date formatter<\/b> · 14m/);
  assert.deepEqual([...side.matchAll(/<li class="sp__s(?: sp__s--(\w+))?"/g)].map((m) => m[1] ?? "done"), ["done", "done", "now", "to", "to"]);
  assert.equal((side.match(/aria-current="step"/g) ?? []).length, 1, "the step it is on, for a reader that sees no mark");
  assert.match(side, /href="\/run\?id=gh-8d14#p-chat"/, "Message pi is the run page's own form");
  assert.match(side, /data-action="cancel-active"[^>]*><input type="hidden" name="jobId" value="gh-8d14">/);
  assert.match(side, /The first run failed, <span title="[^"]+">\$0\.31<\/span>/);
  assert.match(side, /href="\/tasks\/github%3Aacme%2Fweb%23520">(?:(?!<\/a>).)*Open the task/s, "everything else of it is on its own page");
  assert.match(page, /<a class="tc-c tc-c--open"/);
});

test("the side panel's controls are an operator's where the console takes changes, and Message pi only where the run takes one now", async () => {
  const query = `open=${encodeURIComponent(ITEM)}`;
  for (const opts of [{ role: "viewer", query }, { readOnly: true, query }]) {
    const side = panel(await drawTasks(opts), "p-wtc-one");
    assert.ok(!side.includes("<form") && !side.includes("Message pi"), JSON.stringify(opts));
  }
  const s = await tasksSnapshot();
  for (const steer of [{ steer: true, steerOpen: false }, { steer: true, steerOpen: null }, { steer: undefined, steerOpen: undefined }]) {
    const held = { ...s, active: s.active.map((r) => (r.jobId === "gh-8d14" ? { ...r, ...steer } : r)) };
    const side = panel(await drawTasks({ snapshot: held, query }), "p-wtc-one");
    assert.ok(!side.includes("Message pi") && side.includes('data-action="cancel-active"'), JSON.stringify(steer));
  }
  const line = panel(await drawTasks({ query: `open=${encodeURIComponent("github:acme/ops#12")}` }), "p-wtc-one");
  assert.match(line, /data-action="start-now"/);
  assert.match(line, /data-action="cancel-queued"[^>]*><input type="hidden" name="jobId" value="gh-77c3"><input type="hidden" name="queue" value="pi-jobs">/);
});

test("a task that needs a person opens as what it needs, above the board: the question whole with every choice, the approval, the merge, or the pull request", async () => {
  const asks = await askOf("github:acme/api#131");
  assert.equal(await sideOf({ query: openOf("github:acme/api#131") }), '<section id="p-wtc-one" data-panel></section>', "once, and not a second time beside the board");
  assert.match(asks, /<a class="qi qi--on" [^>]*aria-current="true">(?:(?!<\/a>).)*Per API key, or per account\?/s, "its line in the queue is the one that is open");
  assert.match(asks, /<h2 class="rq-q"><a href="\/tasks\/github%3Aacme%2Fapi%23131">Per API key, or per account\?<\/a><\/h2>/);
  assert.match(asks, /The issue mentions both\./);
  assert.match(asks, /<b>Per API key<\/b><em>pi suggests<\/em>/);
  assert.match(asks, /<h3>Why pi suggests Per API key<\/h3><p>Billing meters per key\. pi calls it likely\.<\/p>/);
  assert.equal((asks.match(/data-action="parked-answer"/g) ?? []).length, 1, "one form: its two choices, and the person's own words (#1566)");
  assert.deepEqual([...asks.matchAll(/<input type="radio" name="ans-1" value="([^"]+)"/g)].map((m) => m[1]), ["per-key", "per-account", "_words"]);
  const approval = await askOf("github:acme/web#415");
  assert.match(approval, /Raise this task&#39;s limit from \$5\.00 to \$8\.00/, "what it approves, in money");
  assert.deepEqual([...approval.matchAll(/<input type="radio" name="ans-1" value="([^"]+)"/g)].map((m) => m[1]), ["approve", "decline", "ship-what-works", "_words"], "Approve, Decline, its named choice and a question back; a decline takes its reason");
  assert.match(approval, /<b>Approve <span title="\$8\.00">\$8\.00<\/span><\/b>/);
  // A question with no choices takes its words right here as on its own page (issue #1357), and one a console may not answer draws no button.
  assert.match(await askOf("github:acme/docs#88"), /<form class="act ny ny--full" data-action="parked-answer"[^]*<textarea[^>]*name="text"[^]*Send answer<\/button>/);
  const readOnly = await askOf("github:acme/api#131", { readOnly: true });
  assert.match(readOnly, /The issue mentions both/);
  assert.ok(!readOnly.includes("<form") && readOnly.includes("read-only"), readOnly);
  const ready = await sideOf({ query: openOf("github:acme/web#516") });
  assert.match(ready, /<a class="btn btn--sm(?: btn--primary)?" href="https:\/\/github\.com\/acme\/web\/issues\/523"[^>]*>(?:(?!<\/a>).)*Merge on GitHub/);
  const s = await tasksSnapshot({ list: NEEDY, running: [], waiting: [], parked: [] });
  const red = await askOf("github:acme/web#602", { snapshot: s, fleet: tasksFleet(s, { titles: {} }) });
  assert.match(red, /<span>Checks failed<\/span>[^]*2 of 9 checks failed on PR #652\.[^]*Open on GitHub/);
});

test("of the requests that wait, only the open one's images are drawn, so only its run's files are asked after (#1405)", async () => {
  const s = await tasksSnapshot();
  const calls = [];
  const fleet = { ...tasksFleet(s, { texts: TASK_IMAGES }), requestImages: async (runs, opts) => { calls.push([runs, opts.ask]); return {}; } };
  const load = (query, over = {}) => tasksData({ snapshot: s, fleet, query, ...over });
  await load(`open=${encodeURIComponent("github:acme/docs#88")}`);
  await load("view=list");
  assert.deepEqual(calls, [], "one whose request shows none, or the list, which has none open");
  await load(`open=${encodeURIComponent("github:acme/api#131")}`);
  assert.deepEqual(calls, [[[{ runId: "gh-2f6a", host: "mini2" }], true]], "and not web#415's, which is a line");
  await load("");
  assert.deepEqual(calls.splice(1), [calls[0]], "the first in the queue is open where nobody chose one");
  await load(`open=${encodeURIComponent("github:acme/api#131")}`, { live: true });
  assert.equal(calls[1][1], false, "a live tick asks no other host");
  // Where the lanes were not read the panel finds the request by its item (issue #1357), and so is its run asked after.
  const unread = { ...s, work: { read: "unreadable", lanes: null, items: [], cards: null } };
  const { data } = await load(`open=${encodeURIComponent("github:acme/api#131")}`, { snapshot: unread });
  assert.deepEqual(calls.splice(2), [[[{ runId: "gh-2f6a", host: "mini2" }], true]]);
  assert.ok(data.requestImages);
  await load(`open=${encodeURIComponent("github:acme/api#131")}`, { role: "viewer" });
  assert.equal(calls.length, 2);
  assert.doesNotMatch(panel(await drawTasks({ snapshot: s, fleet }), "p-wtc-board"), /<img\b/, "no lane draws one");
});

test("a viewer is never told to act: a question, an approval and a merge left over are a person's", async () => {
  const s = await tasksSnapshot({ list: NEEDY, running: [], waiting: [], parked: [] });
  const pages = [
    await drawTasks({ role: "viewer", query: openOf("github:acme/api#131") }),
    await drawTasks({ role: "viewer", query: openOf("github:acme/web#415") }),
    await drawTasks({ role: "viewer", query: openOf("github:acme/web#433") }),
    await drawTasks({ snapshot: s, role: "viewer", query: openOf("github:acme/web#601") }),
    await drawTasks({ snapshot: s, role: "viewer", query: openOf("github:acme/web#601", "view=list&") }),
  ];
  for (const words of [/A person decides or does it/, /Starts after web#415, which waits for a person/, /Its merge gate left this merge to a person\./, /A merge left to a person/, /<h3>Why a person<\/h3>/]) assert.ok(pages.some((page) => words.test(page)), String(words));
  for (const page of pages) for (const id of ["p-wtc-you", "p-wtc-board", "p-wtc-one"]) for (const words of [/asks you/i, /left this merge to you/, /left to you/, /your (?:approval|decision|answer|attention)/i, /needs you(?!,|<|:)/, /why you/i]) assert.doesNotMatch((panel(page, id) ?? "").replace(/<details class="wf-tip"[^]*?<\/details>/g, ""), words);
});

test("the list's row for a question or an approval opens it beside the list, as every other Needs you row has its way on", async () => {
  const row = (page, ref) => page.slice(page.indexOf(`>${ref}</a>`), page.indexOf("</tr>", page.indexOf(`>${ref}</a>`)));
  const page = await drawTasks({ query: "view=list" });
  assert.match(row(page, "api#131"), /<div class="tk__acts"><a class="btn btn--sm" href="\/tasks\?view=list&amp;open=github%3Aacme%2Fapi%23131#task-open">[^]*Answer<\/a>/);
  assert.match(row(page, "web#415"), /Decide<\/a>/);
  assert.match(row(page, "billing#260"), /Open its run<\/a>/);
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) for (const ref of ["api#131", "web#415"]) assert.ok(!row(await drawTasks({ ...opts, query: "view=list" }), ref).includes("btn"), `${JSON.stringify(opts)} ${ref}`);
});

test("two jobs of one task run: the panel says, messages and cancels the one it shows, the first that started", async () => {
  const s = await tasksSnapshot({ running: [
    { jobId: "gh-second", queue: "pi-jobs", startedAt: ago(2 * MIN), host: "mini2", project: "web", kind: "github", target: "acme/web#520", progress: null, steer: true, steerOpen: true, inbox: [] },
    { jobId: "gh-8d14", queue: "pi-jobs", startedAt: ago(14 * MIN), host: "mini1", project: "web", kind: "github", target: "acme/web#520", progress: null, steer: true, steerOpen: true, inbox: [] },
  ] });
  const side = await sideOf({ snapshot: s, query: openOf("github:acme/web#520") });
  assert.match(side, /<\/b> · 14m/);
  assert.match(side, /aria-current="step"><i>(?:(?!<\/li>).)*<b>Change the code<\/b>/s);
  assert.match(side, /data-action="cancel-active"[^>]*><input type="hidden" name="jobId" value="gh-8d14">/);
  assert.equal((side.match(/data-action="cancel-active"/g) ?? []).length, 1);
  assert.match(side, /href="\/run\?id=gh-8d14#p-chat"/);
});

test("an open task in line leads with its card's own line, then what a person can do", async () => {
  const lead = (side) => /<p class="wf-now tone-idle">(.*?)<\/p>/s.exec(side)[1];
  const dated = lead(await sideOf({ query: openOf("github:acme/ops#12") }));
  assert.match(dated, /<b>Dated: starts <time [^>]*>9 Oct 03:00 UTC<\/time><\/b> · scheduled/);
  assert.doesNotMatch(dated, /starts after|UTC\+/, "one wait, told one way");
  assert.match(lead(await sideOf({ query: openOf("github:acme/web#433") })), /^<svg[^]*<b>Starts after web#415, which needs you<\/b> · 1h 0m in line<\/span>$/, "what holds it is named once, by its task and not its run id too");
  const slot = await sideOf({ query: openOf("github:acme/api#163") });
  assert.match(lead(slot), /<b>Waits for a free machine<\/b> · 4m in line/);
  assert.match(slot, /<p class="wf-sys__l"><span class="wl__do"><a class="link" href="[^"]*">Open Fleet<\/a>/, "and what a person can do about it");
  const row = (over) => ({ jobId: "gh-x", queue: "pi-jobs", state: "delayed", bucket: "none", why: null, known: false, item: "github:acme/web#7", project: "web", queuedAt: ago(8 * MIN), dueAt: TASKS_NOW + MIN, untilAt: null, attemptsMade: 0, stalled: 0, ...over });
  const lineOf = async (over) => lane(await drawTasks({ snapshot: await tasksSnapshot({ list: [], running: [], parked: [], waiting: [row(over)] }) }), "line");
  assert.match(await lineOf({}), /In line, no reason recorded/);
  assert.match(await lineOf({ why: "host-slot", known: true, bucket: "slot", host: "mini1", untilAt: TASKS_NOW + MIN }), /Waits for a free machine/);
  assert.match(await lineOf({ why: "deferred-start", known: true, bucket: "check", untilAt: TASKS_NOW + 60 * MIN, dueAt: TASKS_NOW + 60 * MIN }), /Dated: starts at <time [^>]*>16:39 UTC<\/time>/, "a time today is at, a day is not");
});

test("where a task stands on its roadmap is read from whole lanes, and not said where the project keeps none or it was not read", async () => {
  const now = Array.from({ length: 14 }, (_, i) => `github:acme/web#${i + 1}`);
  const kept = (over = {}) => ({ hgetall: async () => ({}), get: async (key) => (key === "roadmap:web" ? JSON.stringify({ v: 1, id: "r1", at: "2026-10-08T10:00:00.000Z", roadmap: { goals: "", lanes: { now, next: ["github:acme/Web#90"], later: [], "not-planned": [] } } }) : null), ...over });
  let clock = TASKS_NOW;
  const service = (redis) => makeRoadmapService({ redis, now: () => clock });
  const web = service(kept());
  assert.deepEqual(await web.placeOf("web", "github:acme/web#13"), { lane: "now" }, "past the tenth, which Home's line stops at");
  assert.deepEqual(await web.placeOf("web", "github:acme/web#90"), { lane: "next" }, "whatever case the roadmap writes the repository in");
  assert.deepEqual(await web.placeOf("web", "github:acme/web#99"), { lane: null });
  assert.deepEqual(await web.placeOf("api", "github:acme/api#1"), { none: true });
  // Issue #1699: with the forecast the roadmap has for it, whatever case it is written in.
  const planned = service({ hgetall: async () => ({}), get: async (key) => (key === "roadmap:web" ? JSON.stringify({ v: 1, id: "r2", at: "2026-10-08T10:00:00.000Z", roadmap: { goals: "", lanes: { now: ["github:acme/Web#90"], next: [], later: [], "not-planned": [] }, forecast: { "github:acme/Web#90": { start: "2026-10-10", days: 3 } } } }) : null) });
  assert.deepEqual(await planned.placeOf("web", "github:acme/web#90"), { lane: "now", forecast: { start: "2026-10-10", days: 3 } });
  const down = service(kept({ get: async () => { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); } }));
  assert.ok(typeof (await down.placeOf("web", "github:acme/web#13")).unreadable === "string");
  // On the page: only what the read said.
  const place = async (answer) => { const { data } = await tasksData({ query: openOf("github:acme/web#520"), roadmap: { placeOf: async () => answer } }); return /<dt>On the roadmap<\/dt><dd>(.*?)<\/dd>/s.exec(String(taskRest({ role: "operator", now: TASKS_NOW, env: {}, readOnly: false, query: { item: "github:acme/web#520" }, data })))?.[1] ?? null; };
  assert.match(await place({ lane: "next" }), /Next, in web/);
  assert.equal(await place({ lane: null }), "not in Now or Next");
  assert.deepEqual([await place({ none: true }), await place({ unreadable: "timeout" })], [null, null]);
});

test("a task that left the board says so, one with a record and no lane still says its story, and one not read says that", async () => {
  const gone = panel(await drawTasks({ query: `open=${encodeURIComponent("github:acme/web#1")}` }), "p-wtc-one");
  assert.match(gone, /This task is not on the board/);
  const s = await tasksSnapshot({ running: [] });
  const ended = panel(await drawTasks({ snapshot: s, query: `open=${encodeURIComponent(ITEM)}` }), "p-wtc-one");
  assert.match(ended, /Not on the board/);
  assert.match(ended, /The first run failed/);
  const unread = panel(await drawTasks({ record: "unread", query: `open=${encodeURIComponent(ITEM)}` }), "p-wtc-one");
  assert.ok(unread.includes(TASK_WORDS.recordUnread.replace(/'/g, "&#39;")) || unread.includes(TASK_WORDS.recordUnread));
});

test("the step a run is on: the skill's declared ones by name for every role, else the phases pi named, whose names are an operator's", () => {
  const declared = { phase: { index: 1 }, phases: ["Read", "Fix"], skillSteps: { skill: "fix", steps: [{ id: "a", name: "Read" }, { id: "b", name: "Fix" }, { id: "c", name: "Ship" }], reported: true, reached: [0, 1], last: 1 }, stepNotes: [{ step: 1, note: "half way" }], ended: false };
  const viewer = taskStepOf(declared, false);
  assert.deepEqual([viewer.word, viewer.at, viewer.of, viewer.name, viewer.note, viewer.list.map((x) => x.state)], ["step", 2, 3, "Fix", null, ["done", "now", "next"]]);
  assert.equal(taskStepOf(declared, true).note, "half way");
  assert.equal(taskStepOf({ ...declared, skillSteps: { ...declared.skillSteps, reached: [], last: undefined } }, true).at, null, "asked for steps, none reported yet");
  const phases = { phase: { index: 1 }, phases: ["Read", "SECRET-PHASE"], ended: false };
  assert.deepEqual([taskStepOf(phases, false).name, taskStepOf(phases, false).list], [null, null]);
  assert.equal(taskStepOf(phases, true).name, "SECRET-PHASE");
  // The snapshot's own numbers, where the whole progress was not read.
  assert.deepEqual([taskStepOf({ phase: { index: 2, count: 5 }, ended: false }, true).at, taskStepOf({ phase: { index: 2, count: 5 }, ended: false }, true).of], [3, 5]);
  for (const none of [null, { ended: true, phase: { index: 0, count: 2 } }, { ended: false, phase: null }, { absent: true }]) assert.equal(taskStepOf(none, true), null);
  // Steps that could not be read, or that the run was not asked to report, fall back to its phases.
  assert.equal(taskStepOf({ ...declared, skillSteps: { skill: "fix", steps: declared.skillSteps.steps, reported: false } }, true).word, "phase");
});

// ---- above the board, and what was not read ---------------------------------------------------------------------------------------

test("the section's pages, the views and the filters are links that keep what the others chose, and Timeline is Projects'", async () => {
  const page = await drawTasks({ query: "view=list&project=web&who=pi" });
  assert.match(page, /<nav class="wf-views" aria-label="Task views"><a href="\/tasks\?project=web&amp;who=pi">(?:(?!<\/a>).)*Board<\/a><a href="\/parked\?project=web">Needs you<\/a><a href="\/tasks\?project=web&amp;who=pi&amp;view=list" aria-current="page">(?:(?!<\/a>).)*List<\/a><a href="\/projects\/timeline">/s, "each view keeps the filters");
  assert.match(page, /<a href="\/tasks\?view=list&amp;project=api&amp;who=pi">api<\/a>/);
  assert.match(page, /<a href="\/tasks\?view=list&amp;project=web&amp;who=people">People<\/a>/);
  assert.match(page, /<a href="\/tasks\?view=list&amp;who=pi">All projects<\/a>/);
});

test("Home leads to the board: each lane to itself, and Needs you to its own tab, for both roles", () => {
  for (const role of ["operator", "viewer"]) {
    const home = readFileSync(new URL(`./fixtures/console/overview.${role}.html`, import.meta.url), "utf8");
    const flow = home.slice(home.indexOf('id="p-whc-work"'), home.indexOf("</section>", home.indexOf('id="p-whc-work"')));
    assert.deepEqual([...flow.matchAll(/<a class="fl__s [^"]*" href="([^"]+)"/g)].map((m) => m[1]), ["/tasks#lane-line", "/tasks#lane-work", "/parked", "/tasks#lane-review", "/tasks#lane-merge", "/tasks?all=done#lane-done"], role);
  }
});

test("what was not read is said over the board and holds the pill at Not live; nothing in flight and a filter that leaves none are not the same", async () => {
  const { data } = await tasksData({});
  assert.equal(dataUnread(data, "tasks", "operator"), false);
  assert.equal(dataUnread({ ...data, workTitles: { unreachable: true } }, "tasks", "operator"), true);
  assert.equal(dataUnread({ ...data, workTitles: { unreachable: true } }, "tasks", "viewer"), false, "a viewer's page says nothing of titles");
  assert.equal(dataUnread({ ...data, task: { work: { unread: true } } }, "tasks", "viewer"), true);
  const partial = await tasksSnapshot({ partial: true });
  assert.equal(dataUnread((await tasksData({ snapshot: partial })).data, "tasks", "viewer"), true);
  const page = await drawTasks({ snapshot: partial, fleet: tasksFleet(partial, { titles: null }) });
  assert.ok(page.indexOf(TASK_WORDS.partial) < page.indexOf('class="lns"') && page.includes(TASK_WORDS.partial));
  assert.ok(page.includes(TASK_WORDS.titlesUnread));
  const none = { list: [], running: [], waiting: [], parked: [] };
  assert.match(await drawTasks({ snapshot: await tasksSnapshot(none) }), /No task is in flight/);
  const short = await tasksSnapshot(none);
  assert.ok(!(await drawTasks({ snapshot: { ...short, work: { ...short.work, read: "partial" } } })).includes("No task is in flight"), "not over a read in part");
  assert.match(await drawTasks({ query: "project=docs&who=people" }), /No task here<\/b><p>No task in flight matches this filter\. <a class="link" href="\/tasks">Show every task<\/a>/);
  const down = await tasksSnapshot({ over: { work: { read: "unreadable", lanes: null, items: [] } } });
  assert.ok((await drawTasks({ snapshot: down })).includes(TASK_WORDS.unread));
});

test("the longest title and names stay whole on the page: nothing is cut that the page does not say", async () => {
  const s = await tasksSnapshot({ list: MANY, running: [], waiting: [], parked: [] });
  const page = await drawTasks({ snapshot: s, fleet: tasksFleet(s, { titles: MANY_TITLES }), query: "all=review" });
  assert.ok(page.includes("W".repeat(200)));
  assert.ok(page.includes(`title="${MANY[0].item.replace(/^github:/, "")}"`), "a reference cut by its card is whole on hover");
});

test("a second request has its own link, question and target on the task", async () => {
  const { FRESH, freshFleet } = await import("./helpers/task-goldens.mjs");
  const { drawTask } = await import("./helpers/task-page-goldens.mjs");
  const snapshot = await tasksSnapshot({ parked: FRESH });
  const html = await drawTasks({ snapshot, fleet: freshFleet(snapshot) });
  const second = /href="\/tasks\?(pick=[0-9a-f]{12})#need"(?:(?!<\/a>).)*The test is flaky\. What should happen to it\?/s.exec(html)?.[1];
  assert.match(await drawTasks({ snapshot, fleet: freshFleet(snapshot), query: second }), /<article class="rq"[^>]*aria-label="The test is flaky\. What should happen to it\?"/, "a line of its own in the queue, which opens it");
  assert.doesNotMatch(await drawTasks({ snapshot, role: "viewer" }), /The test is flaky|Your answer starts/);
  const task = await drawTask("github:acme/web#610", { parked: FRESH, fleet: freshFleet });
  assert.match(task, /id="ask-gh-f611" tabindex="-1"[^]*The test is flaky/);
});

test("a page asked for one goal says that the goals were not read, and never that nothing needs a person", async () => {
  const goals = { shown: async () => ({ unreadable: "timeout" }) };
  const goal = "g000000000001";
  for (const page of ["tasks", "parked"]) for (const role of ["operator", "viewer"]) {
    const drawn = await drawTasks({ page, role, goals, query: `goal=${goal}` });
    assert.match(drawn, /The goals could not be read, so what stands for this one is not known\./, `${page}, ${role}`);
    assert.doesNotMatch(drawn, /Nothing here (?:needs you|waits for a person)|No task in flight matches|Nothing that could be read/, `${page}, ${role}`);
    assert.match(drawn, /<p class="tln__h tone-attention">(?:(?!<\/p>)[^])*<span>What waits for this goal is not known\./, `no green mark, ${page}, ${role}`);
    assert.match(panel(drawn, "p-wtc-you").replace(/<[^>]+>/g, " "), /not known/, "and no number");
  }
});

test("a task that one waits for is named by its title for an operator alone", async () => {
  const snapshot = await tasksSnapshot();
  const { data } = await tasksData({ snapshot, fleet: tasksFleet(snapshot) });
  const item = { blockRows: [{ ref: "web#520", text: "waits for it" }] };
  const titled = (role) => blocksNamed(item, { data, role, page: "tasks", query: {}, now: TASKS_NOW }, "github:acme/web#1");
  assert.equal(typeof titled("operator").blockRows[0].title, "string");
  assert.equal(titled("viewer"), item);
});
