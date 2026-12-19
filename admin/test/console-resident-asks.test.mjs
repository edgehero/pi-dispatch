import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { workDueKey, workDueMember, workFactsKey } from "@edgehero/pi-dispatch/work-record";
import { stateOf } from "../src/console/live.mjs";
import { PAGES, countNeeds, loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { homeFlow, offTaskText } from "../src/console/panels/home.mjs";
import { needsCountOf, needsItemsOf, needsOf, projectsByJob } from "../src/console/panels/overview.mjs";
import { needsYouRequestIds } from "../src/console/needs-you.mjs";
import { requestFull, requestOfRun } from "../src/console/panels/request.mjs";
import { itemStatuses } from "../src/console/roadmap-status.mjs";
import { needsOffTask, raisedCardsOf, requestsOf } from "../src/console/task-board.mjs";
import { createFleetReader, questionOpenSince, readOpenQuestions, readParkedRuns, residentAsksOf } from "../src/read-model.mjs";
import { agentWorkLanes, askedAgainAt, readWorkLanes, waitingSinceOf } from "../src/work-view.mjs";
import { keyedRedis } from "./helpers/fleet-reader-fakes.mjs";
import { TASKS_NOW, drawTasks, tasksFleet, tasksSnapshot } from "./helpers/task-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1461, found on a 5.7.0 deployment: Home said "Needs you: 3 questions and 4 to fix", its list led with four failed jobs
// days old, and its strip said Needs you 0. Two causes. A resident that rewords a question asks it again under its key, which
// moved the question's time to the rewording; and a resident's question that names an item put nothing in that item's lane, and
// an item with no work record had no task at all. Every instant here is the test's own: nothing reads the wall clock.

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = TASKS_NOW;
const ago = (ms) => NOW - ms;
const id = (c) => c.repeat(64);
const ASKS = id("1");
const NO_ITEM = id("2");
const ON_RECORD = id("3");

/** A resident's question record as the store holds it (`INT-QUESTION-STATE-CONTRACT`, "A resident's question"). */
const residentRaw = (qid, over = {}) => ({ version: 2, id: qid, state: "open", mode: "page", resident: "planner", key: `k${qid[0]}`, cue: "input", options: "free-text", generation: 1, askCount: 1, askedRunId: "d".repeat(64), askedAt: ago(10 * MIN), firstAskedAt: ago(10 * MIN), openedAt: ago(10 * MIN), expiresAt: NOW + 30 * DAY, runs: [], text: "PRIVATE: which release does this go in?", worker: "mini1", ...over });

/** The question store's reads over `records` (by id), each in the residents' index. */
const storeRedis = (records) => {
  const ids = Object.keys(records);
  return {
    async get() { return null; },
    async zrevrange(key) { return key.endsWith("open:resident") ? ids : ids; },
    async zcard(key) { return key.endsWith("open:resident") ? ids.length : ids.length; },
    async zmscore(_key, ...asked) { return asked.map(() => "1"); },
    async mget(...keys) { return keys.map((k) => { const hit = ids.find((q) => k.endsWith(q)); return hit === undefined ? null : JSON.stringify(records[hit]); }); },
  };
};

const view = (s, role = "operator", data = {}) => ({ role, now: NOW, pages: PAGES, data: { snapshot: s, ...data } });

// ---- 1. a re-asked question keeps its first time -----------------------------------------------------------------------------

test("a resident's question waits since it opened under its key, however often the resident reworded it since", () => {
  // Opened two days ago, reworded three times since, the last a minute ago.
  const reworded = { askedAt: ago(MIN), firstAskedAt: ago(2 * DAY), openedAt: ago(2 * DAY), generation: 4, askCount: 4 };
  assert.equal(questionOpenSince(reworded), ago(2 * DAY));
  // Answered and asked again under its key: it opened again, and did not wait for a person in between.
  assert.equal(questionOpenSince({ askedAt: ago(MIN), firstAskedAt: ago(2 * DAY), openedAt: ago(HOUR) }), ago(HOUR));
  // A record that names no opening keeps its first ask; one that names a time after its latest ask, or none at all, its latest.
  assert.equal(questionOpenSince({ askedAt: ago(MIN), firstAskedAt: ago(2 * DAY) }), ago(2 * DAY));
  assert.equal(questionOpenSince({ askedAt: ago(MIN), firstAskedAt: NOW + MIN, openedAt: NOW + MIN }), ago(MIN));
  assert.equal(questionOpenSince({ askedAt: ago(MIN), firstAskedAt: "yesterday", openedAt: 1.5 }), ago(MIN));
  assert.equal(questionOpenSince({ askedAt: ago(MIN) }), ago(MIN));
});

test("a re-asked resident question sorts by its first time in Needs you, before a failed job that failed after that first time, with its Asked time and its age", async () => {
  const questions = await readOpenQuestions({ redis: storeRedis({ [NO_ITEM]: residentRaw(NO_ITEM, { askedAt: ago(MIN), firstAskedAt: ago(2 * DAY), openedAt: ago(2 * DAY), generation: 4, askCount: 4 }) }) });
  assert.equal(questions.records.get(NO_ITEM).openedAt, ago(2 * DAY), "the public view carries the time it opened, and nothing of its words");
  assert.equal(JSON.stringify([...questions.records.values()]).includes("PRIVATE"), false);
  const parked = readParkedRuns({ runs: [], now: NOW, unansweredOnly: true, questions });
  assert.deepEqual([parked[0].parkedAt, parked[0].ageMs], [ago(2 * DAY), 2 * DAY]);
  // A failed job that failed a day ago, after the question was first asked and before it was last reworded.
  const s = { parked, failed: { rows: [{ jobId: "gh-f1", queue: "pi-jobs", endedAt: ago(DAY), target: "acme/web#7" }], more: 0 }, doctor: { hosts: [] }, hostBudgets: [], queue: {}, residents: { state: "none", rows: [] } };
  const items = needsItemsOf(needsOf(s, { now: NOW }), view(s), projectsByJob(s));
  assert.deepEqual(items.map((it) => [it.kind, it.at]), [["resident-question", ago(2 * DAY)], ["failed", ago(DAY)]], "the oldest first: the question waited longer");
  assert.match(String(items[0].checked[0][1]), /^<time [^>]*title="2026-10-06 15:39 UTC">6 Oct 15:39 UTC<\/time> on its page$/, "its Asked time is when it opened");
});

// ---- 2. a resident's question that names an item puts the item in Needs you --------------------------------------------------

const PROJECTS = [{ id: "web", members: ["github:Acme/Web"] }, { id: "api", members: ["github:acme/api"] }];

test("the store's read keeps each open resident's item apart from the public records, and the asks name a forge item alone, with its project", async () => {
  const questions = await readOpenQuestions({ redis: storeRedis({
    [ASKS]: residentRaw(ASKS, { item: "github:acme/WEB#900", askedAt: ago(MIN), firstAskedAt: ago(2 * DAY), openedAt: ago(2 * DAY) }),
    [NO_ITEM]: residentRaw(NO_ITEM),
    [id("4")]: residentRaw(id("4"), { item: "jira:acme/board#4" }),
    [id("5")]: residentRaw(id("5"), { item: "github:other/repo#5" }),
  }) });
  assert.equal(JSON.stringify([...questions.records.values()]).includes("#900"), false, "no record of the view names its item");
  assert.deepEqual([...questions.residentItems.entries()].sort(), [[ASKS, "github:acme/web#900"], [id("5"), "github:other/repo#5"]], "a forge's item, lower case; another tracker's is no task");
  const asks = residentAsksOf(questions, PROJECTS);
  assert.deepEqual(asks.sort((a, b) => a.id.localeCompare(b.id)), [
    { id: ASKS, item: "github:acme/web#900", since: ago(2 * DAY), project: "web" },
    { id: id("5"), item: "github:other/repo#5", since: ago(10 * MIN), project: null },
  ], "its repository's project, matched ignoring case; none where no project names it");
  // A store that did not answer names none, and the parked rows carry no item whichever it is.
  assert.deepEqual(residentAsksOf({ unreachable: "down", records: new Map(), open: [], residentItems: new Map() }), []);
  assert.equal(JSON.stringify(readParkedRuns({ runs: [], now: NOW, unansweredOnly: true, questions })).includes("acme/web#900"), false);
});

const factsOf = (item, over = {}) => ({ v: 1, item, type: "issue", project: "web", pr: { number: 30, state: "open", draft: false, ours: true, closedAt: null, movedAt: ago(5 * MIN) }, checks: { state: "failed", unit: "check", passed: 5, failed: 2, pending: 0 }, review: "none", mergeable: "clean", measured: true, gate: null, followUp: null, itemState: "open", closedAt: null, look: null, runs: 1, last: null, lastRunAt: ago(30 * MIN), spentMicros: 40_000, since: ago(HOUR), lookedAt: ago(MIN), ...over });
const laneRedis = (facts) => ({
  zrange: async (key) => (key === workDueKey("github") ? Object.keys(facts).map((item) => workDueMember(item, facts[item].project)) : []),
  mget: async (...keys) => keys.map((key) => { const f = Object.keys(facts).find((item) => workFactsKey(item) === key); return f === undefined ? null : JSON.stringify(facts[f]); }),
});
const whole = async () => ({ byKey: new Map(), complete: true });

test("an item with no work record and a resident's question is in Needs you, drawn from the question's own facts", async () => {
  const got = await readWorkLanes({ redis: laneRedis({}), now: NOW, pending: whole, questions: [{ id: ASKS, item: "github:acme/web#900", since: ago(2 * DAY), project: "web" }] });
  assert.equal(got.read, "whole");
  assert.deepEqual(got.lanes.you, { count: 1, refs: [{ item: "github:acme/web#900", since: ago(2 * DAY) }], oldestSince: ago(2 * DAY), spentMicros: null });
  assert.deepEqual(got.byItem, { "github:acme/web#900": "you" });
  assert.equal(got.projects, 1);
  const [card] = got.cards.you;
  assert.deepEqual([card.item, card.since, card.project, card.pr, card.asks, card.questions, card.jobs, card.waits], ["github:acme/web#900", ago(2 * DAY), "web", null, [], [ASKS], [], []]);
  // A question that is no item's, or a malformed one, is in no lane.
  const none = await readWorkLanes({ redis: laneRedis({}), now: NOW, pending: whole, questions: [{ id: NO_ITEM, item: null, since: ago(MIN) }, { id: "not an id", item: "github:acme/web#1", since: ago(MIN) }, { id: id("6"), item: "local:web#3", since: ago(MIN) }] });
  assert.deepEqual(Object.values(none.lanes).map((l) => l.count), [0, 0, 0, 0, 0, 0]);
});

test("an item with a work record and a resident's question is one task in Needs you, counted once beside a run's question on it, the oldest ask its time", async () => {
  const item = "github:acme/web#41";
  // Its checks failed with nothing going back to its job: it is in Needs you by itself too.
  const facts = { [item]: factsOf(item) };
  const got = await readWorkLanes({
    redis: laneRedis(facts), now: NOW, pending: whole,
    parked: [{ jobId: "gh-asked", kind: "github", target: "acme/web#41", reason: "awaiting-input", parkedAt: ago(20 * MIN) }],
    questions: [{ id: ON_RECORD, item, since: ago(3 * HOUR), project: null }, { id: id("7"), item, since: ago(HOUR), project: null }],
  });
  assert.equal(got.lanes.you.count, 1, "one task");
  assert.deepEqual([got.cards.you.length, got.cards.you[0].since, got.cards.you[0].asks, got.cards.you[0].questions, got.cards.you[0].project], [1, ago(3 * HOUR), ["gh-asked"], [ON_RECORD, id("7")], "web"]);
  // In Needs you's one number it stands for its task as a run's question does: the task is not counted again as one to fix.
  const lone = await readWorkLanes({ redis: laneRedis(facts), now: NOW, pending: whole, questions: [{ id: ON_RECORD, item, since: ago(3 * HOUR), project: null }] });
  const row = { target: null, kind: null, jobId: null, resident: "planner", questionId: ON_RECORD, project: null, parkedAt: ago(3 * HOUR), ageMs: 3 * HOUR, answered: false, chainCount: null, answering: false, question: { id: ON_RECORD, state: "open", mode: "page", resident: "planner", cue: "input", cueWords: "Awaiting input", options: "free-text", generation: 1, askCount: 1 } };
  const s = { work: lone, parked: [row], failed: { rows: [], more: 0 }, doctor: { hosts: [] }, hostBudgets: [], queue: {}, residents: { state: "none", rows: [] } };
  assert.deepEqual(raisedCardsOf(s, { questions: [row] }), []);
  assert.equal(needsCountOf(needsOf(s, { now: NOW })).count, 1, "the question alone");
  assert.equal(countNeeds(s, NOW).count, 1, "the badge's number too");
  // Without it, the same task is one to fix.
  const bare = await readWorkLanes({ redis: laneRedis(facts), now: NOW, pending: whole });
  assert.equal(raisedCardsOf({ ...s, work: bare, parked: [] }).length, 1);
});

test("/api/state counts a resident's item in Needs you for every role, counts alone, and an agent's lanes name its reference, never its words", async () => {
  const block = await readWorkLanes({ redis: laneRedis({}), now: NOW, pending: whole, questions: [{ id: ASKS, item: "github:acme/web#900", since: ago(2 * DAY), project: "web" }] });
  for (const role of ["operator", "viewer", "agent"]) {
    const state = stateOf({ work: block }, role, { now: NOW });
    assert.deepEqual(state.work, { read: "whole", lanes: { line: { count: 0 }, work: { count: 0 }, you: { count: 1 }, review: { count: 0 }, merge: { count: 0 }, done: { count: 0 } } }, role);
  }
  const agent = agentWorkLanes(block);
  assert.deepEqual(agent.lanes.you.refs, [{ item: "github:acme/web#900", since: ago(2 * DAY) }]);
  assert.deepEqual([agent.cards.you[0].item, agent.cards.you[0].questions], ["github:acme/web#900", [ASKS]]);
  assert.deepEqual(agentWorkLanes({ ...block, cards: { ...block.cards, you: [{ ...block.cards.you[0], questions: ["<b>x</b>", ASKS] }] } }).cards.you[0].questions, [ASKS], "an id held to its shape");
});

// ---- the strip, the board, and who reads what ------------------------------------------------------------------------------

const ASKED_ROW = { target: null, kind: null, jobId: null, resident: "planner", questionId: ASKS, project: null, parkedAt: ago(2 * DAY), ageMs: 2 * DAY, answered: false, chainCount: null, answering: false, question: { id: ASKS, state: "open", mode: "page", resident: "planner", cue: "input", cueWords: "Awaiting input", options: "free-text", generation: 4, askCount: 4 } };
const WORDS = "Which release does the export rewrite go in, 5.8 or 5.9?";
async function residentWorld() {
  const base = await tasksSnapshot();
  const parked = [...base.parked, ASKED_ROW];
  const s = await tasksSnapshot({ parked, questions: [{ id: ASKS, item: "github:acme/web#900", since: ago(2 * DAY), project: "web" }] });
  const fleet = tasksFleet(s);
  const choices = fleet.questionChoices;
  fleet.questionChoices = async (ids) => { const got = await choices(ids); return { ...got, words: { ...got.words, ...(ids.includes(ASKS) ? { [ASKS]: { text: WORDS, item: "github:acme/web#900" } } : {}) } }; };
  return { s, fleet };
}

test("the strip counts a resident's item in Needs you and says what the list holds beside its tasks", async () => {
  const { s } = await residentWorld();
  assert.equal(s.work.cards.you.some((c) => c.item === "github:acme/web#900"), true);
  const drawn = String(homeFlow(view(s)));
  const you = drawn.slice(drawn.indexOf("fl__s--you"), drawn.indexOf("</a>", drawn.indexOf("fl__s--you")));
  assert.match(you, /<span class="fl__refs"><i title="github:acme\/web#900">web#900<\/i>/, "its reference first among the lane's, the longest waiting");
  const need = needsOf(s, { now: NOW });
  const items = needsItemsOf(need, view(s), projectsByJob(s));
  const off = needsOffTask(s, items, needsCountOf(need).count);
  assert.equal(off, 1, "the fixture's question that names no item");
  assert.match(you, new RegExp(`<b>${s.work.lanes.you.count}</b><small>${s.work.lanes.you.count} tasks, and 1 request without a task</small>`));
  assert.equal(needsCountOf(need).count, s.work.lanes.you.count + off, "the strip and its line say the list's one number between them");
  // The words, one case each: none, one more, a floor, and beside a council.
  assert.deepEqual([offTaskText(0), offTaskText(2), offTaskText(3, true)], [null, "and 2 requests without a task", "and at least 3 requests without a task"]);
  // A failed job and a failing machine are no task either.
  const more = { ...s, failed: { rows: [{ jobId: "local-9", queue: "pi-jobs", endedAt: ago(HOUR), target: null }], more: 2 } };
  assert.match(String(homeFlow(view(more))), /<small>5 tasks, and 4 requests without a task<\/small>/, "the job read and the two past the rows");
});

test("on the board a resident's item is its own card in Needs you, with the question in its words for an operator, and Always on asks keeps the one that names no item", async () => {
  const { s, fleet } = await residentWorld();
  const page = await drawTasks({ snapshot: s, fleet });
  const lane = page.slice(page.indexOf('id="lane-you"'), page.indexOf("</section>", page.indexOf('id="lane-you"')));
  const cardAt = lane.indexOf("web#900");
  assert.ok(cardAt > 0, "the card names its reference");
  const hint = lane.indexOf("from an automation that is always on");
  assert.ok(hint > cardAt, "the item-less question stands apart, after the lane's cards");
  assert.ok(lane.includes(WORDS), "an operator reads the question in its words");
  assert.ok(lane.slice(hint).includes("inbox-desk"), "Always on asks keeps inbox-desk's");
  assert.equal(lane.slice(hint).includes("web#900"), false, "and not the one on its task");
  // Opened beside the board: the question, answered on its automation's page.
  const open = await drawTasks({ snapshot: s, fleet, query: `open=${encodeURIComponent("github:acme/web#900")}` });
  const side = open.slice(open.indexOf('id="p-wb-panel"'));
  assert.match(side, /An automation that is always on asks you a question/);
  assert.ok(side.includes(WORDS));
  assert.match(side, /planner asked a question/, "its story says who asked");
});

test("a viewer and an agent's copy of the board get the card's reference and counts, the question's kind and time, never its words", async () => {
  const { s, fleet } = await residentWorld();
  for (const [role, live] of [["viewer", false], ["agent", true]]) {
    const page = await drawTasks({ snapshot: s, fleet, role, live });
    const lane = page.slice(page.indexOf('id="lane-you"'), page.indexOf("</section>", page.indexOf('id="lane-you"')));
    assert.ok(lane.includes("web#900"), `${role}: the reference`);
    assert.equal(page.includes(WORDS), false, `${role}: never its words`);
    assert.equal(page.includes("Support issue 88"), false, `${role}: nor the item-less one's`);
    const open = await drawTasks({ snapshot: s, fleet, role, live, query: `open=${encodeURIComponent("github:acme/web#900")}` });
    assert.match(open, /An automation that is always on asks a person a question/, role);
    assert.equal(open.includes(WORDS), false, `${role}: the open task has none of its words`);
  }
});

test("the fleet reader puts a resident's item in Needs you with no work record, and its parked rows still name no item", async () => {
  const logsDir = tempDir("pd-1461-fold-");
  const projectsFile = join(logsDir, "projects.json");
  writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "web", name: "Web", members: ["github:acme/web"] }] }));
  const keys = { "run:question:open": { zset: [[ASKS, ago(MIN)]] }, [`run:question:q:${ASKS}`]: JSON.stringify(residentRaw(ASKS, { item: "github:acme/web#900", askedAt: ago(MIN), firstAskedAt: ago(2 * DAY), openedAt: ago(2 * DAY), generation: 4, askCount: 4 })) };
  const queue = () => ({ name: "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return {}; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed() { return []; }, async getJobs() { return []; }, async getWaiting() { return []; }, async getDelayed() { return []; }, async close() {} });
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir, projectsFile }, { countNeedsFn: countNeeds, makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => keyedRedis(keys), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => NOW, readOnly: true });
  try {
    const s = await fleet.snapshot({ work: "cards" });
    const row = s.parked.find((p) => p.question?.id === ASKS);
    assert.deepEqual([row.parkedAt, row.ageMs], [ago(2 * DAY), 2 * DAY]);
    assert.equal(JSON.stringify(s.parked).includes("acme/web#900"), false, "a row carries no item");
    assert.equal(JSON.stringify(s.parked).includes("PRIVATE"), false);
    assert.equal(s.work.byItem["github:acme/web#900"], "you");
    assert.deepEqual([s.work.cards.you[0].item, s.work.cards.you[0].project, s.work.cards.you[0].questions, s.work.cards.you[0].since], ["github:acme/web#900", "web", [ASKS], ago(2 * DAY)]);
    assert.equal(JSON.stringify(s.work).includes("PRIVATE"), false, "the lanes hold its reference, never its words");
  } finally {
    await fleet.dispose();
  }
});

test("a task a run and an always-on automation both ask on draws both, beside the board and on its own page, and is one task", async () => {
  // api#131's run asks per key or per account; planner asks about the same issue.
  const base = await tasksSnapshot();
  const row = { ...ASKED_ROW, parkedAt: ago(3 * HOUR), ageMs: 3 * HOUR };
  const s = await tasksSnapshot({ parked: [...base.parked, row], questions: [{ id: ASKS, item: "github:acme/api#131", since: ago(3 * HOUR), project: "api" }] });
  const cards = s.work.cards.you.filter((c) => c.item === "github:acme/api#131");
  assert.deepEqual(cards.map((c) => [c.asks, c.questions, c.since]), [[["gh-2f6a"], [ASKS], ago(3 * HOUR)]], "one card, the oldest ask its time");
  assert.equal(s.work.lanes.you.count, base.work.lanes.you.count, "no task more");
  const fleet = tasksFleet(s);
  const choices = fleet.questionChoices;
  fleet.questionChoices = async (ids) => { const got = await choices(ids); return { ...got, words: { ...got.words, ...(ids.includes(ASKS) ? { [ASKS]: { text: WORDS, item: "github:acme/api#131" } } : {}) } }; };
  const open = await drawTasks({ snapshot: s, fleet, query: `open=${encodeURIComponent("github:acme/api#131")}` });
  const side = open.slice(open.indexOf('id="p-wb-panel"'));
  assert.ok(side.includes("Per API key, or per account?") && side.includes(WORDS), "the run's question and the automation's, each whole");
  // Its own page, for an operator and a viewer.
  for (const role of ["operator", "viewer"]) {
    const parsed = parsePageQuery("task", new URLSearchParams(`item=${encodeURIComponent("github:acme/api#131")}`));
    const deps = { fleet, now: () => NOW, deployment: { folder: "pi-dispatch" }, work: { ofItem: async (item) => ({ none: true, item }) }, roadmap: { placeOf: async () => ({ lane: null }) } };
    const data = await loadPageData("task", parsed.query, deps, { role });
    const page = String((await renderPage("task", { query: parsed.query, session: { name: role, role }, data, readOnly: false, theme: null, flash: null, maxStreams: 4 })).html);
    assert.equal(page.includes(WORDS), role === "operator", `${role}: the automation's words are an operator's`);
    assert.ok(page.includes("planner asked on its page") === (role === "operator") && page.includes("/automation/residents/planner"), `${role}: the way to its page`);
  }
  const need = needsOf(s, { now: NOW });
  assert.equal(needsOffTask(s, needsItemsOf(need, view(s), projectsByJob(s)), needsCountOf(need).count), 1, "both stand on the task: only the item-less question is off it");
});

// ---- 3. a flow's question asked again waits since it opened -----------------------------------------------------------------

// The residual the first change left: a flow that asks a question its item already has open (another run, the same key) moved
// that question's time to its newest ask, since its row's time was also its asking run's. The row now has a time of its own,
// `waitingSince`, and `parkedAt` stays the run's, which the checks of that run read.

const ASKED_AGAIN = id("8");
const iso = (ms) => new Date(ms).toISOString();
/** A flow's question record as the store holds it (`INT-QUESTION-STATE-CONTRACT`): opened two days ago, asked four times, the last ten minutes ago. */
const flowRaw = (qid, over = {}) => ({ version: 1, id: qid, state: "open", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, flow: "triage", key: "owner-decision", cue: "owner-decision", options: "approve-decline", generation: 4, askCount: 4, askedRunId: "gh-ask4", askedAt: ago(10 * MIN), firstAskedAt: ago(2 * DAY), openedAt: ago(2 * DAY), expiresAt: NOW + 30 * DAY, runs: ["gh-ask4", "gh-ask3", "gh-ask2", "gh-ask1"], text: "PRIVATE: close it as a duplicate?", continueJobJson: "{}", ...over });
/** The question store's reads over `records`, every one in the skills' index. */
const flowRedis = (records) => {
  const ids = Object.keys(records);
  const skills = (key) => !key.endsWith("open:resident");
  return {
    async get() { return null; },
    async zrevrange(key) { return skills(key) ? ids : []; },
    async zcard(key) { return skills(key) ? ids.length : 0; },
    async zmscore(_key, ...asked) { return asked.map(() => "1"); },
    async mget(...keys) { return keys.map((k) => { const hit = ids.find((q) => k.endsWith(q)); return hit === undefined ? null : JSON.stringify(records[hit]); }); },
  };
};
/** A run record that ended at `endedAt`. */
const flowRun = (jobId, endedAt, over = {}) => ({ v: 1, jobId, kind: "github", target: "acme/web#7", project: "web", outcome: "completed", reason: null, startedAt: iso(endedAt - 5 * MIN), endedAt: iso(endedAt), ...over });
const failedDayAgo = { rows: [{ jobId: "gh-f1", queue: "pi-jobs", endedAt: ago(DAY), target: "acme/web#9" }], more: 0 };

test("a flow's question asked again under its key sorts by when it opened in Needs you, before a failed job that failed after that, with its Asked time and its age; parkedAt stays its newest run's", async () => {
  const questions = await readOpenQuestions({ redis: flowRedis({ [ASKED_AGAIN]: flowRaw(ASKED_AGAIN) }) });
  assert.equal(questions.records.get(ASKED_AGAIN).openedAt, ago(2 * DAY), "the public view carries the time it opened");
  assert.equal(JSON.stringify([...questions.records.values()]).includes("PRIVATE"), false, "and none of its words");
  const parked = readParkedRuns({ runs: [flowRun("gh-ask4", ago(10 * MIN))], now: NOW, unansweredOnly: true, questions });
  assert.deepEqual(parked.map((p) => [p.jobId, p.parkedAt, p.waitingSince, p.ageMs]), [["gh-ask4", ago(10 * MIN), ago(2 * DAY), 2 * DAY]]);
  assert.equal(waitingSinceOf(parked[0]), ago(2 * DAY));
  const s = { parked, failed: failedDayAgo, doctor: { hosts: [] }, hostBudgets: [], queue: {}, residents: { state: "none", rows: [] } };
  const items = needsItemsOf(needsOf(s, { now: NOW }), view(s), projectsByJob(s));
  assert.deepEqual(items.map((it) => [it.kind, it.at]), [["question", ago(2 * DAY)], ["failed", ago(DAY)]], "the oldest first: the question waited longer");
  assert.match(String(items[0].checked[0][1]), /^<time [^>]*>6 Oct 15:39 UTC<\/time>, again <time [^>]*>15:29 UTC<\/time> by <span class="code">gh-ask4<\/span>$/, "asked when it opened, and again by the run that asked it last, at that run's own time");
  assert.deepEqual(needsYouRequestIds(s, NOW).questions, [ASKED_AGAIN], "the words a load reads are of the rows it draws");
  for (const role of ["operator", "viewer", "agent"]) assert.equal(stateOf(s, role, { now: NOW }).parked[0].ageMs, 2 * DAY, `/api/state for ${role}`);
  // Its task's own page says the same.
  const full = String(requestFull({ ...parked[0], answering: false, pendingScan: { jobId: null } }, view(s), { id: "rq", at: () => "/tasks" }));
  assert.match(full, /6 Oct 15:39 UTC<\/time>, again <time [^>]*>15:29 UTC<\/time> by <span class="code">gh-ask4<\/span>/, "when it opened first, then the run that asked it last with that run's time");
});


test("a roadmap's wait, a task's requests and the words Needs you reads first all take a question's open time, so a question asked again keeps its place before a newer one (#1461)", async () => {
  // Two questions on one issue: one open two days, asked again by gh-ask4 ten minutes ago; one asked once, an hour ago.
  const NEWER = id("9");
  const questions = await readOpenQuestions({ redis: flowRedis({ [ASKED_AGAIN]: flowRaw(ASKED_AGAIN), [NEWER]: flowRaw(NEWER, { generation: 1, askCount: 1, askedRunId: "gh-new", askedAt: ago(HOUR), firstAskedAt: ago(HOUR), openedAt: ago(HOUR), runs: ["gh-new"] }) }) });
  const parked = readParkedRuns({ runs: [flowRun("gh-ask4", ago(10 * MIN)), flowRun("gh-new", ago(HOUR))], now: NOW, unansweredOnly: true, questions });
  assert.deepEqual(parked.map((p) => [p.jobId, p.parkedAt]).sort(), [["gh-ask4", ago(10 * MIN)], ["gh-new", ago(HOUR)]], "by their runs' own times the newer one would come first");
  const s = { parked, failed: { rows: [], more: 0 }, doctor: { hosts: [] }, hostBudgets: [], queue: {}, residents: { state: "none", rows: [] } };
  assert.deepEqual(needsYouRequestIds(s, NOW).questions, [ASKED_AGAIN, NEWER], "Needs you reads the words of the longest waiting first");
  assert.deepEqual(requestsOf(s, "github:acme/web#7").map((p) => p.jobId), ["gh-ask4", "gh-new"], "a task lists its requests the longest waiting first");
  const waits = itemStatuses(s).get("github:acme/web#7")?.parked ?? [];
  assert.deepEqual(waits.map((w) => [w.jobId, w.since]).sort(), [["gh-ask4", ago(2 * DAY)], ["gh-new", ago(HOUR)]], "a roadmap's wait is since the question opened");
});

test("the Asked line says again only of a question asked more than once since it opened, at the time its last run asked, never when that run ended (#1461)", () => {
  // A run's row is timed by when the run ended, a moment after it asked: by that, every question would read as asked again.
  const q = (over) => ({ id: id("7"), state: "open", mode: "resume", askCount: 1, askedRunId: "gh-once", askedAt: ago(10 * MIN + 30_000), ...over });
  const once = { jobId: "gh-once", kind: "github", target: "acme/web#8", parkedAt: ago(10 * MIN), waitingSince: ago(10 * MIN + 30_000), ageMs: 10 * MIN + 30_000, answered: false, question: q({}) };
  assert.equal(askedAgainAt(once), null, "asked once");
  assert.equal(askedAgainAt({ ...once, waitingSince: ago(DAY), question: q({ askCount: 3, askedAt: ago(HOUR) }), parkedAt: ago(HOUR - 20_000) }), ago(HOUR), "asked again: when its last run asked");
  assert.equal(askedAgainAt({ ...once, waitingSince: ago(DAY), question: q({ askCount: 3, askedRunId: "gh-later", askedAt: ago(MIN) }) }), ago(10 * MIN), "a row whose run did not ask last: its run's own time");
  assert.equal(askedAgainAt({ ...once, waitingSince: undefined, question: q({ askCount: 3 }) }), null, "no time it opened, nothing to set beside it");
  const s = { parked: [once], failed: { rows: [], more: 0 }, doctor: { hosts: [] }, hostBudgets: [], queue: {}, residents: { state: "none", rows: [] } };
  const [item] = needsItemsOf(needsOf(s, { now: NOW }), view(s), projectsByJob(s));
  assert.equal(String(item.checked[0][1]).includes("again"), false, "Needs you: one time for a question asked once");
  // The run page: a fresh question asked once, two seconds before its run ended, and one asked again.
  const record = flowRun("gh-once", ago(10 * MIN), { question: { id: id("7"), generation: 1, role: "ask", mode: "fresh", cue: "owner-decision" } });
  const fresh = { ...flowRaw(id("7"), { generation: 1, askCount: 1, askedRunId: "gh-once", askedAt: ago(10 * MIN + 2000), firstAskedAt: ago(10 * MIN + 2000), openedAt: ago(10 * MIN + 2000), runs: ["gh-once"] }), text: undefined };
  const page = (question) => String(requestFull({ ...requestOfRun({ run: { record }, question: { question } }), answering: false, pendingScan: { jobId: null } }, view(s), { id: "rq", at: () => "/run" }));
  assert.equal(page(fresh).includes(", again"), false, "the run page: one time for a question asked once");
  assert.match(page({ ...fresh, askCount: 4, generation: 4, askedAt: ago(10 * MIN + 20_000), openedAt: ago(2 * DAY), firstAskedAt: ago(2 * DAY) }), /6 Oct 15:39 UTC<\/time>, again <time [^>]*>15:28 UTC<\/time> by/, "asked again: when the run asked, not when it ended");
});
test("a resume park's row waits since its question opened, never after its own run parked; a question opened again since, one with no opening and one whose record was not read fall back as the record says", () => {
  // Run B asked what run A's question already had open; A's row is no longer waiting, B's is.
  const asks = (jobId, endedAt, generation) => flowRun(jobId, endedAt, { reason: "awaiting-input", question: { id: ASKED_AGAIN, generation, role: "ask", mode: "resume", cue: "input" } });
  const runs = [asks("gh-B", ago(5 * MIN), 2), asks("gh-A", ago(3 * HOUR), 1)];
  const view = (over) => ({ id: ASKED_AGAIN, state: "open", mode: "resume", kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, flow: "triage", cue: "input", options: "free-text", generation: 2, askCount: 2, askedRunId: "gh-B", askedAt: ago(6 * MIN), firstAskedAt: ago(3 * HOUR), openedAt: ago(3 * HOUR), expiresAt: NOW + 30 * DAY, runs: ["gh-B", "gh-A"], ...over });
  const rows = (over, store = null) => readParkedRuns({ runs, now: NOW, unansweredOnly: true, questions: store ?? { unreachable: null, records: new Map([[ASKED_AGAIN, view(over)]]), open: [view(over)], more: 0 } });
  assert.deepEqual(rows({}).map((p) => [p.jobId, p.parkedAt, p.waitingSince, p.ageMs]), [["gh-B", ago(5 * MIN), ago(3 * HOUR), 3 * HOUR]], "A opened it three hours ago; B's run is still B's");
  // Answered and asked again under its key: it opened again, and nobody was waited on in between.
  assert.equal(rows({ askCount: 1, openedAt: ago(6 * MIN) })[0].waitingSince, ago(6 * MIN));
  // A record that names no opening falls back to its first ask, one with neither to its latest, as `questionOpenSince` does.
  assert.equal(rows({ openedAt: undefined })[0].waitingSince, ago(3 * HOUR));
  assert.equal(rows({ openedAt: undefined, firstAskedAt: undefined })[0].waitingSince, ago(6 * MIN));
  assert.equal(questionOpenSince(view({ openedAt: undefined, firstAskedAt: undefined })), ago(6 * MIN));
  // A time after its run parked (another worker's clock) is never one it waited since.
  assert.equal(rows({ askedAt: ago(MIN), openedAt: ago(2 * MIN), firstAskedAt: ago(2 * MIN) })[0].waitingSince, ago(5 * MIN));
  // No record read: both runs may still wait, each since its own run parked, and nothing is said of when the question opened.
  const blind = rows({}, { unreachable: "the question store could not be read", records: new Map(), open: [] });
  assert.deepEqual(blind.map((p) => [p.jobId, p.parkedAt, Object.hasOwn(p, "waitingSince"), p.ageMs, waitingSinceOf(p)]), [["gh-B", ago(5 * MIN), false, 5 * MIN, ago(5 * MIN)], ["gh-A", ago(3 * HOUR), false, 3 * HOUR, ago(3 * HOUR)]]);
  // An approval waits since its run parked, and has no time of its own.
  const [approval] = readParkedRuns({ runs: [flowRun("gh-ap", ago(HOUR), { reason: "awaiting-approval", approval: { requestId: id("9"), action: "deploy" } })], now: NOW, unansweredOnly: true });
  assert.deepEqual([approval.parkedAt, Object.hasOwn(approval, "waitingSince"), approval.ageMs, waitingSinceOf(approval)], [ago(HOUR), false, HOUR, ago(HOUR)]);
});

test("what checks a question's run reads the run's own time: a run gone from the history is looked up by when it asked, and the run page's request keeps its run's time beside when it opened", async () => {
  // The run that asked last left the run history: the question is a row of its own (`unlisted`), off its record.
  const gone = flowRaw(ASKED_AGAIN, { mode: "resume", cue: "input", options: "free-text", askedRunId: "gh-gone", runs: ["gh-gone"], continueJobJson: undefined, sessionKey: "s".repeat(64), host: "mini1" });
  const questions = await readOpenQuestions({ redis: flowRedis({ [ASKED_AGAIN]: gone }) });
  const [row] = readParkedRuns({ runs: [], now: NOW, unansweredOnly: true, questions });
  assert.deepEqual([row.jobId, row.unlisted, row.parkedAt, row.waitingSince, row.ageMs], ["gh-gone", true, ago(10 * MIN), ago(2 * DAY), 2 * DAY]);
  // Needs you's load asks the planner whether it can be answered here, naming the run by when it asked.
  const s = await tasksSnapshot({ parked: [{ ...row, answering: false, pendingScan: { jobId: null } }] });
  const fleet = tasksFleet(s);
  const asked = [];
  fleet.parkedAnswerCheck = async (jobId, lookup) => { asked.push([jobId, lookup.unlisted, lookup.askedAt]); return { ok: true }; };
  const parsed = parsePageQuery("parked", new URLSearchParams(""));
  await loadPageData("parked", parsed.query, { fleet, now: () => NOW, deployment: { folder: "pi-dispatch" }, work: { ofItem: async (item) => ({ none: true, item }) }, roadmap: { placeOf: async () => ({ lane: null }) } }, { role: "operator" });
  assert.deepEqual(asked, [["gh-gone", true, ago(10 * MIN)]], "the run's ask, never the two days the question waited");
  // The run page's own request: its run's time, and since when its question waited.
  const record = flowRun("gh-ask4", ago(10 * MIN), { question: { id: ASKED_AGAIN, generation: 4, role: "ask", mode: "fresh", cue: "owner-decision" } });
  const open = { ...flowRaw(ASKED_AGAIN), text: undefined };
  const own = requestOfRun({ run: { record }, question: { question: open } });
  assert.deepEqual([own.parkedAt, own.waitingSince], [ago(10 * MIN), ago(2 * DAY)]);
  assert.equal(Object.hasOwn(requestOfRun({ run: { record }, question: { question: { ...open, askedRunId: "gh-ask5" } } }) ?? {}, "waitingSince"), false, "an ask that is no longer this run's says nothing of it");
});

test("a task's Needs you lane counts a flow's question asked again from when it opened, and its asks the oldest first by the same time", async () => {
  const item = "github:acme/web#7";
  const row = (jobId, parkedAt, waitingSince) => ({ jobId, kind: "github", target: "acme/web#7", project: "web", reason: undefined, parkedAt, ...(waitingSince === undefined ? {} : { waitingSince }), ageMs: NOW - (waitingSince ?? parkedAt), answered: false, question: { id: ASKED_AGAIN, state: "open", mode: "fresh" } });
  const got = await readWorkLanes({ redis: laneRedis({ [item]: factsOf(item) }), now: NOW, pending: whole, parked: [row("gh-ask4", ago(10 * MIN), ago(2 * DAY)), row("gh-other", ago(HOUR))] });
  const [card] = got.cards.you;
  assert.deepEqual([card.item, card.since, card.asks], [item, ago(2 * DAY), ["gh-ask4", "gh-other"]], "the question that waited two days first, though its run asked last");
  assert.equal(got.lanes.you.oldestSince, ago(2 * DAY));
});

test("issue #1495: a task that ten automation questions of 4,000 characters ask on draws every one on its page and beside the board, each whole only within the panel's share, the rest cut with the way to read them on its page", async () => {
  const LONG = '"'.repeat(4000);
  const ids = Array.from({ length: 10 }, (_, i) => String.fromCharCode(97 + i).repeat(64));
  const rows = ids.map((qid, i) => ({ ...ASKED_ROW, questionId: qid, parkedAt: ago((i + 1) * MIN), ageMs: (i + 1) * MIN, question: { ...ASKED_ROW.question, id: qid } }));
  const base = await tasksSnapshot();
  const s = await tasksSnapshot({ parked: [...base.parked.filter((p) => p.target !== "acme/api#131"), ...rows], questions: ids.map((qid, i) => ({ id: qid, item: "github:acme/docs#77", since: ago((i + 1) * MIN), project: "docs" })) });
  const fleet = tasksFleet(s);
  const choices = fleet.questionChoices;
  fleet.questionChoices = async (asked) => { const got = await choices(asked); return { ...got, words: { ...got.words, ...Object.fromEntries(asked.filter((q) => ids.includes(q)).map((q) => [q, { text: LONG, item: "github:acme/docs#77" }])) } }; };
  const whole = "&quot;".repeat(4000);
  const count = (h) => ({ items: h.split('class="ny ny--full"').length - 1, whole: h.split(whole).length - 1, cut: h.split(`${"&quot;".repeat(300)}…`).length - 1, more: h.split("Read all of it on its page").length - 1 });
  // Beside the board.
  const open = await drawTasks({ snapshot: s, fleet, query: `open=${encodeURIComponent("github:acme/docs#77")}` });
  const side = count(open.slice(open.indexOf('id="p-wb-panel"')));
  // Every question the card keeps is an item; the first are whole while 128 KiB lasts (5 of 24 KiB each), the rest cut with the link.
  assert.ok(side.items >= 6 && side.whole === 5 && side.cut >= 1 && side.more === side.cut, JSON.stringify(side));
  // Its own page: every question, not the first alone, within the same share.
  const parsed = parsePageQuery("task", new URLSearchParams(`item=${encodeURIComponent("github:acme/docs#77")}`));
  const deps = { fleet, now: () => NOW, deployment: { folder: "pi-dispatch" }, work: { ofItem: async (item) => ({ none: true, item }) }, roadmap: { placeOf: async () => ({ lane: null }) } };
  const data = await loadPageData("task", parsed.query, deps, { role: "operator" });
  const page = String((await renderPage("task", { query: parsed.query, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, flash: null, maxStreams: 4 })).html);
  const own = count(page);
  // The card keeps six of the ten (the board's own cap); its page draws them all, five whole within the share.
  assert.ok(own.items >= 6 && own.whole === 5 && own.cut >= 1 && own.more === own.cut, JSON.stringify(own));
});

test("issue #1495: the store's reads carry an automation's request: its priority and counts on its parked row for every role, its fields beside its words for an operator's read", async () => {
  const REQ = { summary: "Two reports.", priority: "high", blocks: [{ ref: "#141", why: "waits", kind: "item" }], details: [{ title: "T", body: "B" }], links: [{ label: "L", url: "https://example.org/x" }], askedRunId: "d".repeat(64) };
  const questions = await readOpenQuestions({ redis: storeRedis({ [ASKS]: residentRaw(ASKS, { request: REQ }) }) });
  const [row] = readParkedRuns({ runs: [], now: NOW, unansweredOnly: true, questions });
  assert.deepEqual(row.request, { priority: "high", blocks: 1, choices: 0, details: 1, links: 1 }, "the row's request: a priority and counts");
  assert.equal(JSON.stringify(row).includes("Two reports"), false, "never its words");
  const store = storeRedis({ [ASKS]: residentRaw(ASKS, { request: REQ }) });
  const reader = createFleetReader({ valkeyUrl: "redis://unused" }, { parseConnectionFn: () => ({}), redisFn: () => store, makeQueueFn: () => ({ getJobCounts: async () => ({}), close: async () => {} }) });
  const got = await reader.questionChoices([ASKS]);
  assert.deepEqual([got.words[ASKS].request.summary, got.words[ASKS].request.priority], ["Two reports.", "high"], "an operator's read of its words carries its request");
});
