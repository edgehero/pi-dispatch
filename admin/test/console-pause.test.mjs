import assert from "node:assert/strict";
import { test } from "node:test";
import { PAUSE_ASKS_MAX, PAUSE_LIVE_STATES, PAUSE_WHYS } from "@edgehero/pi-dispatch/question-pause";
import { publicQuestion } from "@edgehero/pi-dispatch/question-record";
import { agentReadProjection } from "../src/agent-read.mjs";
import { planQuestionAnswer } from "../src/job-actions.mjs";
import { readParkedRuns } from "../src/read-model.mjs";
import { CHAIN_WORDS } from "../src/console/panels/task-chain.mjs";
import { sideOf, slotsOf } from "../src/console/panels/overview.mjs";
import { resolveSearch } from "../src/console/search.mjs";
import { active } from "./helpers/task-goldens.mjs";
import { PAUSE_WHY_WORDS, PAUSE_WORDS, pauseLineHtml } from "../src/console/pause-part.mjs";
import { PAUSE_DRAW, PAUSE_Q, drawPause, ended, pauseReads, paused } from "./helpers/pause-goldens.mjs";
import { endTask } from "./helpers/end-goldens.mjs";
import { finishGot } from "./helpers/finish-goldens.mjs";
import { ASKS_BACK, SET } from "./helpers/question-set-goldens.mjs";
import { ANSWER_JOB, ASK, drawTask, gh, inLine, taskData, taskFleet } from "./helpers/task-page-goldens.mjs";
import { FRESH, TASKS_NOW, drawTasks, freshFleet, tasksSnapshot } from "./helpers/task-goldens.mjs";

// The line under a question whose sandbox waits paused (issue #1567, REQ-QUESTION-PAUSE, the WorkQuestions card's `p-wq-pause`): which
// step it is in, who may keep it longer or free it, what an answer does there, and what every other page says of a job that waits.

const text = (html) => String(html).replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const partOf = (page, id) => { const at = page.indexOf(`<section id="${id}"`); assert.ok(at >= 0, `the page has ${id}`); return page.slice(at, page.indexOf("</section>", at)); };
const lineOf = (page) => /<ul class="wq-lines">.*?<\/ul>/s.exec(page)?.[0] ?? null;
const actions = (html) => [...html.matchAll(/data-action="([^"]+)"/g)].map((m) => m[1]);
const drawn = async (state) => String(await PAUSE_DRAW[state]());

test("each step of a sandbox that waits says how long pi keeps its place and what holds it up, with the one thing a person may do about it", async () => {
  const cases = [
    ["task-pause.operator", /^Paused pi keeps its place for 23h 34m Its sandbox is paused: no CPU, no job slot, no model cost\. It wakes when you send\. Keep a day longer Free it now$/, ["question-keep", "question-free"]],
    ["task-pause-turn.operator", /^Gave its turn pi keeps its place for 23h 34m Another job has its turn, so that one goes first\. .* Keep a day longer Free it now$/, ["question-keep", "question-free"]],
    ["task-pause-fleet.operator", /^In line pi keeps its place for 23h 34m Every job is held: somebody paused pi-dispatch\. pi wakes when it is resumed\. Keep a day longer Free it now$/, ["question-keep", "question-free"]],
    ["task-pause-lock.operator", /^Holds a lock pi keeps its place for 12 minutes It holds staging-stack, and 2 jobs wait for it\. After 15 minutes the sandbox closes and the lock is free\. Your answer then starts a new run\. Free it now$/, ["question-free"]],
    ["task-pause-most.operator", /^Paused pi keeps its place for 3h 12m .* That is 48 hours in all, the longest a sandbox may wait\. After that your answer starts a new run\. Free it now$/, ["question-free"]],
    ["task-pause-asleep.operator", /^Asleep pi keeps its place for 19h Another job needed the memory, .* same files and conversation\. Keep a day longer Free it now$/, ["question-keep", "question-free"]],
    ["task-pause-over.operator", /^Time is over Your questions stay open The sandbox is closed\. Your answer starts a new run on the same branch, with every earlier answer\.$/, []],
    ["task-pause-stopped.operator", /^Closed Your question stays open The sandbox is closed\. Its run was cancelled, or its worker stopped or restarted\. .* Your answer starts a new run/, []],
    ["task-pause-none.operator", /^Not paused Its run ended as it asked Its job image is from before .* Your answer starts a new run/, []],
  ];
  for (const [state, says, acts] of cases) {
    const line = lineOf(partOf(await drawn(state), "p-wt-ask"));
    assert.match(text(line), says, state);
    assert.deepEqual(actions(line), acts, state);
  }
  const keep = lineOf(partOf(await drawn("task-pause.operator"), "p-wt-ask"));
  assert.match(keep, new RegExp(`name="questionId" value="${PAUSE_Q}"`));
  assert.match(keep, /name="generation" value="1"/);
});

test("the keys that stay in it are said while it waits, and not once it is closed", async () => {
  assert.ok(text(await drawn("task-pause.operator")).includes(PAUSE_WORDS.keys));
  for (const [name, goes] of [["task-pause.operator", true], ["task-pause-asleep.operator", true], ["task-pause-over.operator", false], ["task-pause-none.operator", false]]) {
    const said = text(await drawn(name));
    assert.deepEqual([said.includes("Your answer goes to the run that waits for it."), said.includes("Your answer starts a new run. It is posted")], [goes, !goes], name);
  }
  for (const none of ["task-pause-over.operator", "task-pause-asleep.operator"]) assert.ok(!text(await drawn(none)).includes(PAUSE_WORDS.keys), "no container holds a key");
});

test("an answer is said to go to the sandbox that waits, and to a new run once it is closed", async () => {
  const [waits, over] = await Promise.all(["task-pause.operator", "task-pause-over.operator"].map(drawn));
  assert.match(text(partOf(waits, "p-wt-ask")), /pi goes on in the same sandbox, from where it stopped\. If that closes first, a new run starts\./);
  assert.match(text(partOf(over, "p-wt-ask")), /The answer starts a new run of the flow that asked/);
  assert.match(text(waits), /Its sandbox pauses\. It holds no slot and runs nothing while it waits\. .* In the same sandbox, from where it stopped\./);
  assert.match(text(over), /Its run ends and keeps no conversation\./);
});

test("the board says it too: an answer to a run that waits goes to that run, every other starts a new one, and a viewer's page asks nothing of the waits", async () => {
  const snapshot = await tasksSnapshot({ parked: FRESH });
  const board = async (role = "operator") => {
    const asked = [];
    const questionPause = { read: async (id) => (asked.push(id), { pause: id === FRESH[0].question.id ? paused({ generation: FRESH[0].question.generation }) : null }), ofRun: async () => ({ pause: null }) };
    const page = text(String(await drawTasks({ snapshot, role, query: `?open=${encodeURIComponent("github:acme/web#610")}`, fleet: { ...freshFleet(snapshot), questionPause } })));
    return [asked.sort(), page.includes("Your answer goes to the run that waits for it."), page.includes("Your answer starts a new run. It is posted")];
  };
  assert.deepEqual(await board(), [FRESH.map((p) => p.question.id).sort(), true, true]);
  assert.deepEqual(await board("viewer"), [[], false, false]);
});

test("a wait that cannot be kept longer can still be freed", () => {
  assert.deepEqual(actions(String(pauseLineHtml(paused({ keep: false }), { id: PAUSE_Q, now: TASKS_NOW, acts: true }))), ["question-free"]);
});

test("an answer sent while pi-dispatch is paused stands in line on its task's page, and one sent while it runs says nothing of that", async () => {
  const says = async (pausedState) => {
    const { snapshot } = await inLine({}, { ...ASK, question: { ...ASK.question, mode: "fresh" }, answering: ANSWER_JOB });
    snapshot.queue = { ...snapshot.queue, pausedState };
    return lineOf(String(await drawTask(gh("api", 131), { snapshot, fleet: (s) => taskFleet(s, { over: pauseReads(paused()) }) })));
  };
  assert.match(text(await says(true)), /^In line .* somebody paused pi-dispatch\./);
  assert.equal(await says(false), null);
});

test("a viewer reads the same line and no button, and nobody presses one on a read-only console", async () => {
  const viewer = lineOf(await drawn("task-pause.viewer"));
  assert.match(text(viewer), /^Paused pi keeps its place for 23h 34m .* It wakes when it is answered\.$/);
  assert.deepEqual([actions(viewer), actions(lineOf(await drawn("task-pause-read-only.operator")))], [[], []]);
});

test("a line stands for its own ask: asked again it says nothing of the wait before, and a wait that could not be read has none", async () => {
  assert.equal(lineOf(String(await drawPause(paused({ generation: 2 })))), null);
  assert.equal(lineOf(String(await drawPause(null))), null);
  assert.equal(lineOf(String(await drawPause(null, { over: { questionPause: { read: async () => ({ unread: true }), ofRun: async () => ({ unread: true }) } } }))), null);
});

test("the run that went on says so on its own card, with what changed while it waited, and a closed wait says nothing there", async () => {
  assert.match(text(lineOf(await drawn("task-pause-working.operator"))), /^Working pi goes on with your answer The default branch got 4 commits while it waited\. pi reads those first\.$/);
  const working = (pause) => pauseLineHtml(pause, { now: TASKS_NOW, working: true });
  assert.match(text(working(ended("woken", null, { moved: 0 }))), /In the same conversation, from where it stopped\.$/);
  assert.match(text(working(paused({ state: "waking" }))), /^Working/);
  // The answer is in line for it: what still holds it up is said, and nothing tells a person to send it again.
  const sent = (pause) => pauseLineHtml(pause, { now: TASKS_NOW, answered: true });
  assert.equal(sent(paused()), null);
  assert.match(text(pauseLineHtml(paused(), { now: TASKS_NOW, answered: true, held: true })), /^In line .* Every job is held: somebody paused pi-dispatch\. pi wakes when it is resumed\.$/, "a queue that is paused hands no worker the answer");
  assert.match(text(pauseLineHtml(paused(), { now: TASKS_NOW, held: true })), /^Paused/, "nobody answered yet");
  assert.match(text(sent(paused({ state: "turn" }))), /^Gave its turn/);
  assert.match(text(sent(paused({ state: "waking" }))), /^Working/);
  assert.match(text(sent(paused({ state: "turn", hold: "restart" }))), /^In line .* Its worker is about to restart, which closes the sandbox\. The answer then starts a new run\.$/);
  assert.deepEqual([working(ended("closed", "time")), working(paused()), pauseLineHtml(ended("woken", null), { now: TASKS_NOW })], [null, null, null]);
});

test("every way a wait ends is a sentence on the page but the To do, which is no wait of an answer", () => {
  for (const why of PAUSE_WHYS) if (why !== "todo" && why !== "lock") assert.equal(typeof PAUSE_WHY_WORDS[why], "string", why);
  assert.ok(PAUSE_WHY_WORDS.asks.includes(String(PAUSE_ASKS_MAX)));
  for (const state of PAUSE_LIVE_STATES) if (state !== "waking") assert.ok(pauseLineHtml(paused({ state }), { now: TASKS_NOW }) !== null, state);
  assert.match(text(pauseLineHtml(ended("closed", "lock"), { now: TASKS_NOW })), /It held something shared for 15 minutes/);
  assert.equal(pauseLineHtml(ended("none", "todo"), { now: TASKS_NOW }), null);
  assert.doesNotMatch(text(pauseLineHtml(ended("closed", "a newer word"), { now: TASKS_NOW })), /null|undefined/);
  assert.match(text(pauseLineHtml(paused({ until: TASKS_NOW - 1 }), { now: TASKS_NOW })), /for less than a minute/);
});

test("no agent reads where a sandbox waits, a console that cannot say it draws the page without, and a viewer's page may", async () => {
  const item = gh("api", 131);
  const row = { ...ASK, question: { ...ASK.question, mode: "fresh" } };
  const read = [];
  const fleet = (s) => taskFleet(s, { over: { questionPause: { read: async (id) => (read.push(id), { pause: paused() }), ofRun: async () => ({ pause: null }) } } });
  for (const [role, times] of [["operator", 1], ["viewer", 1], ["agent", 0]]) {
    read.length = 0;
    const { data } = await taskData(item, { role, parked: [row], fleet });
    assert.equal(read.length, times, role);
    if (times > 0) assert.equal(data.questionPauses.byQuestion[PAUSE_Q].state, "paused");
    else assert.equal(data.questionPauses, undefined);
  }
  assert.equal(agentReadProjection({ questionPauses: { byQuestion: { [PAUSE_Q]: paused() }, byRun: {} } }).questionPauses, undefined);
  assert.equal(agentReadProjection({ pausedSandboxes: { rows: [{ jobId: "gh-wait1" }], silent: [] } }).pausedSandboxes, undefined, "nor the list of them (issue #1360)");
  assert.equal((await taskData(item, { parked: [row], fleet: (s) => taskFleet(s) })).data.questionPauses, undefined);
});

test("a question whose run is not over yet has its item's project and its own counts, so a set is drawn as a set", () => {
  const QID = "d".repeat(64);
  const kept = { version: 2, id: QID, state: "open", mode: "fresh", kind: "github", repo: "acme/api", target: { type: "issue", number: 131 }, flow: "triage", key: "limit", cue: "decision", options: "free-text", generation: 1, askCount: 1, askedRunId: "gh-now", askedAt: TASKS_NOW, expiresAt: TASKS_NOW + 1, runs: ["gh-now"], text: "PRIVATE", request: { askedRunId: "gh-now", priority: "high", questions: SET, blocks: [{ ref: "api#140", kind: "issue", why: "PRIVATE" }] } };
  const shown = publicQuestion(kept);
  assert.deepEqual([shown.request.priority, shown.request.questions, shown.request.blocks], ["high", 3, 1]);
  assert.doesNotMatch(JSON.stringify(shown), /PRIVATE|Per API key/);
  assert.equal(publicQuestion({ ...kept, askedRunId: "gh-later" }).request, undefined, "an earlier ask's fields are not this one's");
  assert.equal(publicQuestion({ ...kept, mode: "resume" }).request, undefined, "a run that ended has them on its own record");
  const projects = [{ id: "api", links: { github: ["acme/api"] }, repos: ["acme/api"], items: [], folders: [] }];
  const rows = (runs) => readParkedRuns({ runs, now: TASKS_NOW, unansweredOnly: true, projects, questions: { unreachable: null, records: new Map([[QID, shown]]), open: [shown], more: 0 } });
  const [row] = rows([]);
  assert.deepEqual([row.jobId, row.request?.questions, row.answered], ["gh-now", 3, false]);
  assert.equal(rows([]).length, 1);
});

test("a job whose sandbox waits holds no slot on Home", () => {
  const host = (jobs) => ({ host: "mini1", concurrency: 3, jobs, staleMs: 0 });
  const slots = slotsOf(host([{ i: "a" }, { i: "b", w: true }, { i: "c", w: true }]));
  assert.deepEqual([slots.unknown, slots.run, slots.free, slots.total], [null, 1, 2, 3]);
});

test("the preview's plan says that the sandbox still waits only where it does, for this ask, and says nothing where that cannot be read", async () => {
  const QID = "c".repeat(64);
  const record = { version: 1, id: QID, state: "open", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "pull_request", number: 1360 }, flow: "review", key: "owner-decision", cue: "owner-decision", options: "free-text", generation: 2, askCount: 2, askedRunId: "gh-ask", askedAt: TASKS_NOW, expiresAt: TASKS_NOW + 1, runs: ["gh-ask"], text: "PRIVATE", request: null, continueJobJson: "{}" };
  const waits = async (pause) => {
    const redisFn = () => ({ on() {}, disconnect() {}, async eval() { throw new Error("no write"); }, async get(key) { if (String(key).startsWith("run:approval:")) return null; if (!String(key).includes(":pause:")) return JSON.stringify(record); if (pause === "down") throw new Error("down"); return pause === null ? null : JSON.stringify({ v: 1, at: TASKS_NOW, ...pause }); } });
    const got = await planQuestionAnswer({ url: "redis://unused", id: QID, generation: 2, by: "ops", text: "Yes", redisFn, random: () => Buffer.alloc(8, 1), now: () => TASKS_NOW });
    assert.equal(got.refusal, undefined, got.refusal);
    return got.plan.waits;
  };
  assert.equal(await waits({ generation: 2, state: "paused", runId: "gh-ask" }), true);
  for (const pause of [null, "down", { generation: 1, state: "paused" }, { generation: 2, state: "closed", why: "time" }, { generation: 2, state: "woken" }]) assert.equal(await waits(pause), undefined, JSON.stringify(pause));
  assert.equal(ASKS_BACK.length, 2);
});

test("the pages read a wait through the fleet's own service, by question and by run", async () => {
  const { questionPause } = pauseReads(paused());
  assert.deepEqual([(await questionPause.read("x")).pause, (await questionPause.read(PAUSE_Q)).pause.state], [null, "paused"]);
});

/** The snapshot of a task whose run waits in its sandbox: its job is still an active one, and its question is open. */
const waitingRun = async (over = {}) => {
  const run = active("gh-2f6a", "acme/api#131", "api", TASKS_NOW - 40 * 60_000);
  return tasksSnapshot({ running: [run], waiting: [], parked: [{ ...ASK, question: { ...ASK.question, mode: "fresh" } }], ...over });
};

test("a run that waits is at work for nobody: its task stands with its person, in the lanes, the sidebar's number and the list, and its own id opens it", async () => {
  const s = await waitingRun();
  const lanes = Object.entries(s.work.cards).filter(([, cards]) => cards.some((c) => c.item === gh("api", 131))).map(([lane]) => lane);
  assert.deepEqual(lanes, ["you"], "one lane, and not Working");
  const alone = await waitingRun({ running: [] });
  assert.equal(sideOf(s, TASKS_NOW).projects.find((p) => p.id === "api").open, sideOf(alone, TASKS_NOW).projects.find((p) => p.id === "api").open, "its job adds no second task");
  const fleet = { snapshot: async () => s, runById: async () => ({ missing: true }) };
  assert.deepEqual(await resolveSearch(fleet, "gh-2f6a", "operator"), { page: "run", query: { id: "gh-2f6a" } });
  assert.deepEqual(await resolveSearch(fleet, "api#131", "operator"), { page: "task", query: { item: gh("api", 131) } });
});

test("the chain says that the task is with its person and the line under the question what its sandbox does: each once", async () => {
  const page = String(await drawTask(gh("api", 131), { snapshot: await waitingRun(), fleet: (s) => taskFleet(s, { over: pauseReads(paused()) }) }));
  const chain = partOf(page, "p-wtc-chain");
  const now = [...chain.matchAll(/<li class="tc__s tc__s--(\w+)[^>]*>.*?<b>(\w+)<\/b>/gs)].filter(([, state]) => state === "now" || state === "you").map(([, state, name]) => [name, state]);
  assert.equal((chain.match(/aria-current="step"/g) ?? []).length, 1, JSON.stringify(now));
  assert.doesNotMatch(text(chain), /sandbox|Paused|keeps its place/);
  assert.equal((text(page).match(/pi keeps its place for/g) ?? []).length, 1);
  assert.match(text(lineOf(partOf(page, "p-wt-ask"))), /^Paused pi keeps its place/);
});

test("how a task should end is asked with no run behind it, so its page looks for no sandbox and says nothing of one", async () => {
  const asked = [];
  const page = String(await endTask({}, { fleet: (s) => taskFleet(s, { over: { finishLine: { read: async () => finishGot(null) }, questionPause: { read: async (id) => (asked.push(id), { pause: paused() }), ofRun: async (id) => (asked.push(id), { pause: paused() }) } } }) }));
  assert.match(text(partOf(page, "p-wt-ask")), /How should this task end\?/);
  assert.deepEqual([asked, lineOf(partOf(page, "p-wt-ask")), /keeps its place|its sandbox/i.test(text(page))], [[], null, false]);
});
