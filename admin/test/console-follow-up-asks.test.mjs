import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { actionAgentPolicy } from "../src/action-policy.mjs";
import { PAGE_ASKABLE_ACTIONS, actionNamed } from "../src/console/actions.mjs";
import { FOLLOW_UP_ASK_ACTION_NAMES } from "../src/console/follow-up-ask-actions.mjs";
import { PAGES, countNeeds } from "../src/console/pages.mjs";
import { homeYou } from "../src/console/panels/home.mjs";
import { needsPageOf } from "../src/console/panels/needs.mjs";
import * as rm from "../src/read-model.mjs";
import * as plans from "../src/write-plans.mjs";
import { HEAD, ITEM, SIG, memoryAsks, sentOne, stopped } from "./helpers/follow-up-asks-fixture.mjs";
import { FOLLOW_ENTRY, followEntry } from "./helpers/follow-up-goldens.mjs";
import { drawNeeds, goneChecks, goneSnapshot, needsFleet, needsSnapshot, raisedSnapshot } from "./helpers/needs-goldens.mjs";
import { FOLLOWED, NEEDY, TASKS_NOW, drawTasks, tasksSnapshot } from "./helpers/task-goldens.mjs";
import { ASK, TASK_DRAW, followedTask } from "./helpers/task-page-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1309 part 3: what a person does about a task whose follow-ups stopped. Try once more is one paid run past the limit, so it
// is previewed with its cost, refused wherever a look would drop it, and starts nothing itself: a worker's next look does, with
// every check an ordinary follow-up passes. Stop following only stops new runs, so it applies at once.

/** The three actions over a record in memory, the worker's own operations on it, and real files. */
function world(record = stopped(), { entry = FOLLOW_ENTRY, projects = [{ id: "web", members: ["github:acme/web"] }], env = {}, read = null } = {}) {
  const dir = tempDir("console-follow-up-asks-");
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: join(dir, "settings.json") };
  const put = (e) => fs.writeFileSync(paths.triggersPath, triggersFileText([e], { triggers: [e] }));
  put(entry);
  fs.writeFileSync(paths.projectsFile, JSON.stringify({ version: projects.some((p) => p.followUps === false) ? 3 : 1, projects }));
  const { held, asks } = memoryAsks(record);
  const fleet = { followUpAsks: { ...asks, ...(read === null ? {} : { read }) }, snapshot: async () => ({ active: [] }) };
  const ctx = { a: { rm, plans, paths, env, fleet }, fs, session: { role: "operator", name: "ops" }, deps: {}, now: () => NOW };
  const preview = (name, item = ITEM) => actionNamed(name).preview({ item }, ctx);
  const confirm = (name, out) => actionNamed(name).apply({ payload: out.payload, target: out.target }, ctx);
  return { ctx, held, put, preview, confirm, button: (name, out) => actionNamed(name).confirmLabel(out) };
}
const text = (out) => out.summary.join("\n");

test("Try once more is one paid run past the tries: its preview names the cost, the commit and what may still hold or drop it, and a Confirm only asks; a look sends it", async () => {
  const w = world();
  const out = await w.preview("follow-up-again");
  assert.equal(actionNamed("follow-up-again").paid, true);
  assert.notEqual(out.free, true);
  assert.equal(out.extra?.atOnce, undefined, "never applied at once");
  assert.equal(w.button("follow-up-again", out), "Try once more for up to $2.00");
  assert.equal(out.costNote, "It holds 1 job slot and up to $2.00 before its first token, in each dollar window that applies. A start lost to a crash may cost that again.");
  assert.match(text(out), /^Try once more on web#538\npi goes back to it once, in the same session, for 1 failed check on PR #540 at commit 4f2a1c000000\nIt had its 3 tries, so this is one past them\n/);
  assert.match(text(out), /with every check any follow-up passes read again/);
  assert.match(text(out), /dropped when anything else is pushed, when it cannot go, or after an hour/);
  assert.match(text(out), /The task cost \$3\.00 so far of the \$6\.00 it may cost in all/);
  assert.equal(w.held.record.followUps.again, null, "a preview writes nothing");
  assert.equal((await w.confirm("follow-up-again", out)).ok, true);
  assert.deepEqual(w.held.record.followUps.again, { pr: 540, head: HEAD, at: NOW });
  assert.equal(w.held.looks, 1, "the next look is asked for, and no job is");
  assert.equal(w.held.record.followUps.sent.length, 3);
  // Once, until that look: not a second one on top of it.
  assert.match((await w.preview("follow-up-again")).refusal, /asked for already/);
  assert.equal(actionNamed("follow-up-again").inverse(out), null);
});

test("past a failure sent before it says that; what one may cost is this deployment's limit where that is the smallest, and no limit is said", async () => {
  const repeat = stopped({}, { sent: [sentOne(1, { sig: SIG })], stopped: { why: "follow-up-repeat", pr: 540, at: NOW }, state: { word: "stopped", why: "follow-up-repeat", cause: "checks", try: 2, of: 3, at: NOW } });
  assert.match(text(await world(repeat).preview("follow-up-again")), /This same failure was sent before, so nothing sends it again by itself/);
  const capped = world(stopped(), { env: { PI_MAX_COST_USD: "1.25" } });
  assert.equal(capped.button("follow-up-again", await capped.preview("follow-up-again")), "Try once more for up to $1.25");
  const { maxCostUsd, followUp, ...run } = FOLLOW_ENTRY.run;
  const none = world(stopped(), { entry: { on: FOLLOW_ENTRY.on, run } });
  const out = await none.preview("follow-up-again");
  assert.equal(none.button("follow-up-again", out), "Try once more with no dollar limit");
  assert.match(out.costNote, /nothing limits what one may cost/);
  const unread = world(stopped(), { env: { PI_MAX_COST_USD: "two" } });
  assert.equal(unread.button("follow-up-again", await unread.preview("follow-up-again")), "Try once more at a cost not known");
});

test("it is refused, with its reason, wherever a look would drop it without a word: every gate an ordinary follow-up passes that the console can judge", async () => {
  const state = (why) => ({ stopped: { why, pr: 540, at: NOW }, state: { word: "stopped", why, cause: "checks", try: 3, of: 3, at: NOW } });
  const cases = [
    ["nobody stopped it", world(stopped({}, { stopped: null, state: null })), /Follow-ups have not stopped/],
    ["a person stopped following", world(stopped({}, { off: { at: NOW } })), /someone pressed Stop following\. Take that back first/],
    ["someone else pushed", world(stopped({}, state("follow-up-head-taken"))), /Someone else pushed to the branch/],
    ["and the head says so though the stop was the tries", world(stopped({}, { pushed: { head: "b".repeat(40), runId: "gh-1", at: NOW } })), /Someone else pushed to the branch/],
    ["the task's limit", world(stopped({ spentMicros: 4_500_000 })), /pass run\.followUp\.maxItemUsd/],
    ["20 were sent", world(stopped({}, { sent: Array.from({ length: 20 }, (_, i) => sentOne(1, { jobId: `gh-follow-up-${i}` })) })), /sent 20 follow-ups, the most one item ever gets/],
    ["its pull request merged", world(stopped({ pr: { number: 540, state: "merged", head: HEAD, ours: true } })), /not open, or is not a job's own/],
    ["a person's pull request", world(stopped({ pr: { number: 540, state: "open", head: HEAD, ours: false } })), /not open, or is not a job's own/],
    ["nothing is wrong any more", world(stopped({ checks: { state: "passed", passed: 8, failed: 0, pending: 0 } })), /Nothing is wrong with its pull request now/],
    ["its automation is another one now", world(stopped(), { entry: { on: FOLLOW_ENTRY.on, run: { ...FOLLOW_ENTRY.run, flow: "review" } } }), /no longer in the triggers file as it was/],
    ["its automation sends none", world(stopped(), { entry: followEntry({}, { mode: "off" }) }), /does not send follow-ups\. Turn them on under Follow-ups on its page first/],
    ["its automation is in shadow", world(stopped(), { entry: followEntry({}, { mode: "shadow" }) }), /in shadow, which records and sends nothing/],
    ["its project opted out", world(stopped(), { projects: [{ id: "web", members: ["github:acme/web"], followUps: false }] }), /turned follow-ups off in its Settings/],
  ];
  for (const [why, w, words] of cases) {
    const out = await w.preview("follow-up-again");
    assert.match(out.refusal ?? "", words, why);
    assert.equal(out.payload, undefined, why);
  }
  const broken = world();
  fs.writeFileSync(broken.ctx.a.paths.triggersPath, "{");
  assert.match((await broken.preview("follow-up-again")).refusal, /The triggers file does not load/);
});

test("a record nobody could read, a newer one and none are three answers, and no item's name is taken on trust", async () => {
  const of = (read) => world(stopped(), { read: async () => read });
  for (const name of FOLLOW_UP_ASK_ACTION_NAMES) {
    const unread = await of({ unread: true }).preview(name);
    assert.deepEqual([unread.status, unread.state], [503, "valkey"], name);
    assert.match((await of({ newer: true }).preview(name)).refusal, /newer release of pi-dispatch wrote/);
    assert.equal((await of({ record: null }).preview(name)).status, 404, name);
    for (const bad of ["acme/web#538", "github:acme/web", "", 5, null]) assert.equal((await world().preview(name, bad)).status, 400, `${name} ${bad}`);
  }
});

test("between the preview and the Confirm: another commit, a higher cost and a record that went each write nothing and say so", async () => {
  const moved = world();
  const out = await moved.preview("follow-up-again");
  moved.held.record = { ...moved.held.record, pr: { ...moved.held.record.pr, head: "c".repeat(40) } };
  assert.match((await moved.confirm("follow-up-again", out)).invalid, /The pull request moved since the preview/);
  assert.equal(moved.held.record.followUps.again, null);
  for (const name of ["follow-up-again", "follow-up-resume"]) {
    const w = world(stopped({}, name === "follow-up-resume" ? { off: { at: NOW } } : {}), { env: { PI_MAX_COST_USD: "1.25" } });
    const seen = await w.preview(name);
    const before = w.held.record;
    w.ctx.a.env = {};
    assert.match((await w.confirm(name, seen)).invalid, /what each follow-up may cost changed since this preview/, name);
    assert.equal(w.held.record, before, name);
    w.ctx.a.env = { PI_MAX_COST_USD: "1.00" };
    assert.equal((await w.confirm(name, seen)).ok, true, `${name}: a lower one is less than was agreed to`);
  }
  const gone = world();
  const last = await gone.preview("follow-up-again");
  gone.held.record = null;
  assert.match((await gone.confirm("follow-up-again", last)).invalid, /keeps no work record/);
});

test("Stop following applies at once and free, says what it leaves running, and its Undo is a paid preview again; the tries stay counted", async () => {
  const w = world();
  const out = await w.preview("follow-up-stop");
  assert.deepEqual([actionNamed("follow-up-stop").paid, out.extra.atOnce, out.costNote ?? null], [false, true, null]);
  assert.match(text(out), /^Stop following web#538\nNothing is sent back for this task until someone takes this back/);
  const done = await w.confirm("follow-up-stop", out);
  assert.deepEqual([done.ok, done.says], [true, null], "none runs");
  assert.deepEqual([w.held.record.followUps.off, w.held.record.followUps.state.why], [{ at: NOW }, "person"]);
  assert.match((await w.preview("follow-up-stop")).unchanged, /stopped for web#538 already/);
  const inverse = actionNamed("follow-up-stop").inverse(out);
  assert.deepEqual(inverse, { action: "follow-up-resume", body: { item: ITEM } });
  const back = await w.preview(inverse.action, inverse.body.item);
  assert.equal(w.button("follow-up-resume", back), "Follow it again for up to $2.00 each");
  assert.equal(back.free, false);
  assert.match(back.costNote, /at most \$6\.00 for 3 tries a pull request\. A start lost to a crash may cost that again\. One task stops at \$6\.00\./);
  assert.equal((await w.confirm("follow-up-resume", back)).ok, true);
  assert.deepEqual([w.held.record.followUps.off, w.held.record.followUps.sent.length], [null, 3]);
  assert.match((await w.preview("follow-up-resume")).unchanged, /not stopped for web#538/);
  // One that runs goes on, which the banner says, since the press showed no preview.
  const going = world(stopped({}, { stopped: null, state: { word: "held", why: "in-flight", cause: "checks", try: 2, of: 3, at: NOW } }));
  going.ctx.a.fleet.snapshot = async () => ({ active: [{ jobId: "gh-f", kind: "github", target: "acme/web#538", followUp: { cause: "checks", try: 2, of: 3 } }, { jobId: "gh-g", kind: "github", target: "acme/web#539", followUp: { cause: "checks", try: 1, of: 3 } }] });
  assert.equal((await going.confirm("follow-up-stop", await going.preview("follow-up-stop"))).says, "The 1 follow-up that runs now goes on.");
  // Taken back where the automation sends none, it starts nothing, so it is free and says why.
  const off = world(stopped({}, { off: { at: NOW } }), { entry: followEntry({}, { mode: "off" }) });
  const free = await off.preview("follow-up-resume");
  assert.deepEqual([free.free, free.costNote, off.button("follow-up-resume", free)], [true, null, "Follow it again"]);
  assert.match(text(free), /Nothing goes back by itself even so\. Its automation does not send follow-ups/);
});

test("all three are a person's alone: no tool has them, no page a job wrote and no fleet chat card asks for them", () => {
  assert.deepEqual([...FOLLOW_UP_ASK_ACTION_NAMES], ["follow-up-again", "follow-up-stop", "follow-up-resume"]);
  for (const name of FOLLOW_UP_ASK_ACTION_NAMES) {
    const policy = actionAgentPolicy(name);
    assert.deepEqual([policy.mode, [...policy.tools]], ["person", []], name);
    assert.equal(PAGE_ASKABLE_ACTIONS.includes(name), false, name);
    assert.equal(actionNamed(name).movesTask, true, `${name}: the board is read again after it`);
  }
});

// ---- the task's page, the card and Needs you -----------------------------------------------------------------------------------

const statesOf = (page) => { const from = page.indexOf('id="p-wt-states"'); return page.slice(from, page.indexOf('id="p-wt-ask"', from)); };
const askOf = (page) => { const from = page.indexOf('id="p-wt-ask"'); const to = page.indexOf('id="p-wt-', from + 20); return page.slice(from, to < 0 ? undefined : to); };
const ACTS = /data-action="(follow-up-(?:again|stop|resume))"/g;
const actsIn = (markup) => [...markup.matchAll(ACTS)].map((m) => m[1]);

test("a task's page says where its follow-ups stand, once, with a person's acts where one stopped; a viewer and a read-only console read the same and get none", async () => {
  const stoppedPage = await TASK_DRAW["task-follow-stopped.operator"]();
  assert.deepEqual(actsIn(stoppedPage), ["follow-up-again", "follow-up-stop"], "once on the page, in what the task needs");
  assert.match(textOf(askOf(stoppedPage)), /Follow-ups stopped .*Stopped: PR #804 is still red after 3 tries\. 2 of 9 checks failed on PR #804\./);
  assert.match(askOf(stoppedPage), /<form class="act" data-action="follow-up-stop" data-at-once/);
  assert.doesNotMatch(askOf(stoppedPage), /data-action="follow-up-again" data-at-once/, "a paid act is never applied at once");
  assert.equal(textOf(statesOf(stoppedPage)).includes("Follow-ups stopped"), false, "no second time over the card");
  for (const name of ["task-follow-stopped.viewer", "task-follow-read-only.operator"]) {
    const page = await TASK_DRAW[name]();
    assert.deepEqual(actsIn(page), [], name);
    assert.match(textOf(askOf(page)), /is still red after 3 tries/, name);
  }
  const viewer = textOf(askOf(await TASK_DRAW["task-follow-stopped.viewer"]()));
  assert.ok(viewer.includes("Stopped: its pull request is still red after 3 tries.") && !viewer.includes("#804"), "no pull request of a private repository by its number");
  const person = await TASK_DRAW["task-follow-person.operator"]();
  assert.deepEqual(actsIn(person), ["follow-up-resume"]);
  assert.match(textOf(askOf(person)), /A person stopped its follow-ups\..*Follow it again/);
  const taken = await TASK_DRAW["task-follow-taken.operator"]();
  assert.deepEqual(actsIn(taken), ["follow-up-stop"], "the branch is someone else's, so no one more is offered");
  const asked = await TASK_DRAW["task-follow-asked.operator"]();
  assert.deepEqual(actsIn(asked), ["follow-up-stop"]);
  assert.match(textOf(statesOf(asked)), /One more follow-up asked for .*The next look at its pull request sends it, unless something else is pushed first or an hour passes\./);
  assert.match(textOf(askOf(asked)), /In line Goes back to pi once more, as a person asked, in a few minutes/);
  assert.match(textOf(statesOf(await TASK_DRAW["task-follow-held.operator"]())), /Following up Its checks failed: it goes back to pi in the same session, try 2 of 3, within the task's limit\./);
  const shadow = await TASK_DRAW["task-follow-shadow.operator"]();
  assert.match(statesOf(shadow), /<a class="link" href="\/automation\/triggers\/\d+#p-trigger-follow">Turn on, on its automation's page<\/a>/);
  assert.equal(textOf(shadow).split("one would go back to pi now").length, 2, "said once");
});

test("what went wrong on a task's pull request while pi asks is said beside the question: failed checks, a conflict or both, on the card, the open task, Needs you and the page, for every role and by no check's name", async () => {
  const states = [
    [{ mergeable: "clean" }, "Failed checks while it waits", "2 of 9 checks failed on its pull request."],
    [{ mergeable: "conflict", checks: { state: "passed", unit: "check", passed: 9, failed: 0, pending: 0 } }, "A conflict while it waits", "Its pull request no longer merges cleanly."],
    [{ mergeable: "conflict" }, "Failed checks and a conflict while it waits", "2 of 9 checks failed on its pull request, and it no longer merges cleanly."],
  ];
  for (const [over, title, says] of states) {
    for (const role of ["operator", "viewer"]) {
      const page = await followedTask(704, { followUp: null, ...over }, { asked: ASK, role });
      const line = textOf(statesOf(page));
      assert.ok(line.includes(`${title} ${says} ${role === "operator" ? "Answer the question first; then pi goes on." : "A person answers the question first."}`), line);
      assert.equal(textOf(page).split(says.replace(/^Its/, "its").replace(/\.$/, "")).length <= 2, true, "once on the page");
    }
    const red = { ...FOLLOWED.find((f) => f.item === "github:acme/web#704"), followUp: null, ...over };
    const asked = { ...ASK, target: "acme/web#704", project: "web" };
    const snapshot = await tasksSnapshot({ list: [red], running: [], waiting: [], parked: [asked] });
    const meanwhile = `Meanwhile ${says.charAt(0).toLowerCase()}${says.slice(1)}`;
    const board = await drawTasks({ snapshot, query: `open=${encodeURIComponent("github:acme/web#704")}` });
    for (const [where, markup] of [["the card", panelOf(board, "p-wb-board")], ["the open task", panelOf(board, "p-wb-panel")], ["Needs you", panelOf(await drawNeeds({ snapshot }), "p-wrq-needs")], ["a viewer's", panelOf(await drawNeeds({ snapshot, role: "viewer" }), "p-wrq-needs")]]) assert.ok(textOf(markup).includes(meanwhile), `${where}: ${textOf(markup).slice(0, 400)}`);
  }
  // With nothing wrong, and once its pull request is over, nothing is said.
  for (const over of [{ checks: null, mergeable: "clean" }, { mergeable: "conflict", pr: { number: 804, state: "merged", head: "a", ours: true } }]) {
    const page = await followedTask(704, { followUp: null, ...over }, { asked: ASK });
    assert.deepEqual([textOf(statesOf(page)).includes("while it waits"), textOf(page).includes("Meanwhile")], [false, false]);
  }
});

test("a request whose run has left the run history has its row and its way on: an approval is ended, a question withdrawn, and no answer is offered that would be refused", async () => {
  const s = await goneSnapshot();
  const fleet = needsFleet(s, { checks: goneChecks(s) });
  const list = panelOf(await drawNeeds({ snapshot: s, fleet }), "p-wrq-needs");
  assert.match(list, /data-action="approval-end"/);
  assert.match(textOf(list), /The run that asked has left the run history: reply on its issue or pull request, or end it, and the task can run again\./);
  assert.doesNotMatch(list, /data-action="(?:parked-answer|question-answer)"/);
  const open = async (target) => panelOf(await drawTasks({ snapshot: s, fleet, query: `open=${encodeURIComponent(`github:${target}`)}` }), "p-wb-panel");
  const [approval, question] = s.parked;
  assert.match(await open(approval.target), /data-action="approval-end"/);
  const asks = await open(question.target);
  assert.match(asks, /data-action="question-withdraw"/);
  assert.doesNotMatch(asks, /data-action="(?:parked-answer|question-answer)"/);
  assert.match(textOf(asks), /the run that asked has left the run history/i);
  assert.doesNotMatch(await drawNeeds({ snapshot: s, role: "viewer" }), /data-action="(?:approval-end|question-withdraw)"/);
});

// ---- one number, in four places ----------------------------------------------------------------------------------------------

const textOf = (markup) => String(markup).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const panelOf = (page, id) => { const from = page.indexOf(`id="${id}"`); return page.slice(from, page.indexOf("data-panel", from + id.length + 30)); };

/** A fleet that holds every kind of thing that needs a person: what pi asks, what the lanes raise, and what is no task at all. */
async function everyKind(over = {}) {
  const [asks, raised] = [await needsSnapshot(), await raisedSnapshot()];
  const lanes = await tasksSnapshot({ list: [...NEEDY, ...FOLLOWED], running: [], waiting: [], parked: asks.parked });
  return { ...asks, work: lanes.work, doctor: raised.doctor, waiting: { ...asks.waiting, rows: [...asks.waiting.rows, ...raised.waiting.rows] }, subscriptionAuth: { state: "ok", connections: [...asks.subscriptionAuth.connections, ...raised.subscriptionAuth.connections] }, parkedQuestionsMore: 2, ...over };
}
/** What each of the four says, as a reader of `role` reads it on its own page. */
async function fourOf(snapshot, role = "operator") {
  const readable = { snapshot, role, fleet: { ...needsFleet(snapshot), parkedCount: async () => countNeeds(snapshot, TASKS_NOW) } };
  const [needs, board] = [await drawNeeds(readable), await drawTasks(readable)];
  const home = textOf(homeYou({ page: "overview", role, readOnly: false, query: {}, env: {}, now: TASKS_NOW, pages: PAGES, data: { now: TASKS_NOW, snapshot } }));
  const badge = (page) => textOf(panelOf(page, "p-nav-parked")).match(/(\S+) ((?:at least )?[\d,]+) needs? you/)?.slice(1) ?? null;
  return {
    home: home.match(/\d+ of ((?:at least )?[\d,]+), the most urgent first/)?.[1] ?? null,
    needs: textOf(panelOf(needs, "p-wrq-needs")).match(/most urgent first (at least [\d,]+|[\d,]+|not known) /)?.[1] ?? null,
    board: textOf(panelOf(board, "p-wb-board")).match(/((?:at least )?[\d,]+) in all/)?.[1] ?? null,
    // What the board says beside its total: its lane's tasks, the always-on questions drawn under them, and the rest.
    sum: [textOf(board.slice(board.indexOf('id="lane-you"'))).match(/Needs you (\d+) Only/)?.[1], textOf(panelOf(board, "p-wb-board")).match(/And (\d+) questions? from/)?.[1], textOf(panelOf(board, "p-wb-board")).match(/And (?:at least )?(\d+) more things? needs? you/)?.[1]].reduce((sum, x) => sum + Number(x ?? 0), 0),
    badges: [badge(needs), badge(board)],
    kept: await readable.fleet.parkedCount(),
  };
}

test("Home, the sidebar's badge, the board and Needs you say one number on a fleet that holds every kind, and a viewer reads the same", async () => {
  const snapshot = await everyKind();
  const items = needsPageOf({ role: "operator", readOnly: false, query: {}, now: TASKS_NOW, data: { snapshot } }).items;
  const kinds = new Set(items.map((it) => it.kind));
  for (const kind of ["question", "approval", "resident-question", "failed", "resident", "roadmap", "doctor", "subscription-sign-in", "subscription-used", "wait-unclear", "merge-left", "checks-failed", "conflict", "follow-ups-stopped"]) assert.ok(kinds.has(kind), `${kind} is on the fleet`);
  const n = String(items.length + 2);
  for (const role of ["operator", "viewer"]) {
    const said = await fourOf(snapshot, role);
    assert.deepEqual([said.home, said.needs, said.board], [n, n, n], role);
    assert.equal(said.sum, Number(n), `${role}: the board's own parts come to its total, the questions nobody read among them`);
    for (const badge of said.badges) assert.deepEqual(badge, [n, n], `${role}: the number, and the sentence a screen reader reads`);
    assert.deepEqual(said.kept, { count: Number(n), atLeast: false }, "what the fleet reader keeps for every other page");
  }
});

test("a part nobody read makes all four a floor with the same number, and without the questions none of them says one, never a 0", async () => {
  for (const over of [{ failed: { unreachable: "x" } }, { roadmapsWaiting: { rows: [], unreadable: "timeout" } }, { olderWorkers: ["mini2"] }, { work: { ...(await everyKind()).work, read: "partial" } }]) {
    const said = await fourOf(await everyKind(over));
    assert.match(said.needs, /^at least \d+$/, JSON.stringify(over).slice(0, 60));
    assert.deepEqual([said.home, said.board], [said.needs, said.needs], JSON.stringify(over).slice(0, 60));
    const n = said.needs.replace("at least ", "");
    for (const badge of said.badges) assert.deepEqual(badge, [`${n}+`, said.needs]);
    assert.deepEqual(said.kept, { count: Number(n), atLeast: true });
  }
  const none = await fourOf(await everyKind({ parkedUnreachable: "timeout" }));
  assert.deepEqual([none.home, none.needs, none.board, none.badges, none.kept], [null, "not known", null, [null, null], null]);
});

test("a request that is being answered waits for nobody, and a task pi asks about is one thing with what went wrong on it: neither is counted twice", async () => {
  const base = await everyKind();
  const before = countNeeds(base, TASKS_NOW).count;
  const [first, ...rest] = base.parked;
  assert.equal(countNeeds({ ...base, parked: [{ ...first, answering: "gh-answer" }, ...rest] }, TASKS_NOW).count, before - 1);
  // The same item asked about and red: its card is one need, and the request's row says the rest.
  const red = NEEDY.find((f) => f.checks?.state === "failed");
  const asked = { ...rest.find((p) => p.question && p.target) ?? first, jobId: "gh-asks", target: red.item.replace(/^github:/, ""), kind: "github", project: red.project };
  const lanes = await tasksSnapshot({ list: [red], running: [], waiting: [], parked: [asked] });
  const alone = { ...lanes, parked: [asked] };
  assert.equal(countNeeds(alone, TASKS_NOW).count, countNeeds({ ...alone, work: { ...alone.work, cards: { ...alone.work.cards, you: [] } } }, TASKS_NOW).count, "the card adds nothing to its request");
  // The lanes are kept a while and the requests are not: read before it was asked, the card is raised still, and one need all the same.
  const earlier = await tasksSnapshot({ list: [red], running: [], waiting: [], parked: [] });
  assert.equal(earlier.work.cards.you[0].asks.length, 0);
  assert.equal(countNeeds({ ...earlier, parked: [asked] }, TASKS_NOW).count, countNeeds(earlier, TASKS_NOW).count, "its question stands for it");
  // A run the setup refused that is a failed job too is one thing to fix: its Retry, with why.
  const refused = await tasksSnapshot({ list: FOLLOWED.filter((f) => f.item === "github:acme/web#710"), running: [], waiting: [], parked: [] });
  const failed = { rows: [{ ...base.failed.rows[0], jobId: refused.work.cards.you[0].last.runId }], more: 0 };
  assert.equal(countNeeds({ ...refused, failed }, TASKS_NOW).count, countNeeds({ ...refused, failed: { rows: [], more: 0 } }, TASKS_NOW).count);
  const [item] = needsPageOf({ role: "operator", readOnly: false, query: {}, now: TASKS_NOW, data: { snapshot: alone } }).items.filter((it) => it.jobId === "gh-asks");
  assert.match(item.beside, /^Meanwhile 2 of 9 checks failed on its pull request\.$/);
});

// ---- over a real Valkey ------------------------------------------------------------------------------------------------------

const url = process.env.VALKEY_TEST_URL;
test("the fleet reader's own path to a task's record: read, asked, stopped and followed again, each written once and looked at next", { skip: url ? false : "VALKEY_TEST_URL is not set" }, async () => {
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const { workDueKey, workDueMember, workRecordKey } = await import("@edgehero/pi-dispatch/work-record");
  const { createFleetReader } = await import("../src/read-model.mjs");
  const item = `github:acme/asks-${process.pid}-${Date.now()}#538`;
  const redis = makeRedisClient(url);
  redis.on("error", () => {});
  const queue = () => ({ name: "pi-jobs", async close() {} });
  const fleet = createFleetReader({ valkeyUrl: url, logsDir: "/nonexistent-pd-1309" }, { makeQueueFn: queue, redisFn: () => redis, nowFn: () => NOW });
  try {
    assert.equal((await fleet.followUpAsks.read(item)).record, null);
    await redis.set(workRecordKey(item), JSON.stringify({ ...stopped(), item, gen: 1 }), "PX", 60_000);
    const { record } = await fleet.followUpAsks.read(item);
    assert.equal(record.followUps.state.why, "follow-up-cap");
    assert.deepEqual(await fleet.followUpAsks.again({ item, pullRequest: 540, head: "0".repeat(40) }), { ok: false, why: "moved" });
    assert.deepEqual(await fleet.followUpAsks.again({ item, pullRequest: 540, head: HEAD }), { ok: true });
    assert.equal(await redis.zscore(workDueKey("github"), workDueMember(item, "web")), String(NOW), "its look comes now");
    assert.deepEqual((await fleet.followUpAsks.read(item)).record.followUps.again, { pr: 540, head: HEAD, at: NOW });
    assert.equal((await fleet.followUpAsks.stop({ item })).ok, true);
    const off = (await fleet.followUpAsks.read(item)).record.followUps;
    assert.deepEqual([off.off, off.again, off.sent.length], [{ at: NOW }, null, 3], "a stop drops the one asked for and keeps what was sent");
    assert.equal((await fleet.followUpAsks.resume({ item })).ok, true);
    assert.equal((await fleet.followUpAsks.read(item)).record.followUps.off, null);
  } finally {
    await redis.zrem(workDueKey("github"), workDueMember(item, "web"));
    const keys = await redis.keys(`*${item.slice("github:".length)}*`);
    if (keys.length > 0) await redis.del(...keys);
    await fleet.dispose();
  }
});
