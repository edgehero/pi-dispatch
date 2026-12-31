import assert from "node:assert/strict";
import { test } from "node:test";
import { taskOver, taskWhen } from "../src/console/panels/task.mjs";
import { finishGot } from "./helpers/finish-goldens.mjs";
import { API_ROW } from "./helpers/main-check-goldens.mjs";
import { mainCheckOver } from "./helpers/main-check-states.mjs";
import { JUDGED, OVER_AT, OVER_HEAD, OVER_PR, PROOF, drawOver, drawOverMain, mainWorked, overFinish, overRecord } from "./helpers/over-goldens.mjs";
import { TASKS_NOW, active, waitRow } from "./helpers/task-goldens.mjs";
import { ASK, gh, run, taskData, taskFleet } from "./helpers/task-page-goldens.mjs";

// Issue #1699: a task that is done leads with when, then what proved each line, who merged it and what it took.

const MIN = 60_000, HOUR = 60 * MIN;
const part = (page) => /<section id="p-wkc-done"[^>]*>([\s\S]*?)<\/section>/.exec(page)[1];
const text = (html) => html.replace(/<details class="wf-tip"[\s\S]*?<\/details>/g, "").replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").trim();
const said = async (opts) => text(part(await drawOver(opts)));

test("a task that is done leads with its day and time, then how long that was after the last answer, who merged it, and each line with its proof", async () => {
  const page = await drawOver();
  assert.match(text(part(page)), /^Done yesterday, at 13:39 UTC 3 hours after your answer\. Merged by ops in #534\. true: A key gets 60 exports a minute limits\.test\.ts, 4 tests, at 3fa91c2 true: At the limit it says when to try again the reviewer read it in the answer the server gives true: A test covers two keys of one account limits\.test\.ts, two keys of one account Rounds 1 of 3 It took \$1\.02 at list price Found later, a task of its own api#179/);
  assert.match(part(page), new RegExp(`<h2>Done <time datetime="${new Date(OVER_AT).toISOString()}" data-time="done"`), "the reader's own day and time");
  assert.match(part(page), /href="https:\/\/github\.com\/acme\/api\/issues\/534"[^>]*>#534</);
  assert.doesNotMatch(part(page), /class="tc"|When is it done|Change these lines/, "no steps and nothing to change on a task that is over");
});

test("a viewer reads when, how long after what, and how many lines were true; no name, no line, no proof and no other task", async () => {
  const page = await drawOver({ role: "viewer" }), says = text(part(page));
  assert.match(says, /^Done yesterday, at 13:39 UTC 3 hours after a person's answer\. Merged\. 3 of 3 lines of Done means were true at its last review, 7 Oct 13:19 UTC\. An operator reads them\./);
  assert.doesNotMatch(page, /by ops|limits\.test|exports a minute|api#179/, "on the whole page");
  assert.doesNotMatch(part(page), /#534/);
  const { data } = await taskData(gh("api", 131), { role: "viewer", records: { [gh("api", 131)]: overRecord() }, fleet: (s) => taskFleet(s, { over: { finishLine: { read: async () => finishGot(overFinish()) }, settledAnswers: { read: async () => ({ settled: [{ id: "a", at: OVER_AT - HOUR, by: "operator", question: "q", answer: "x" }] }) }, itemMerger: async () => assert.fail("nobody else is asked who merged it") } }) });
  assert.deepEqual([data.taskMerger, data.taskSaid, data.settled, Number.isSafeInteger(data.taskOpened)], [undefined, undefined, { count: 1, last: OVER_AT - HOUR, lastBy: "operator" }, true]);
  assert.ok(!JSON.stringify(data.finishLine).includes("limits"), "nor in what the page was given");
  // Each reader's load, and what the part draws of a load that held more than it should.
  const loads = async (who) => (await taskData(gh("api", 131), { ...who, records: { [gh("api", 131)]: overRecord() }, fleet: (s) => taskFleet(s, { over: { itemMerger: async () => ({ pr: 534, by: "ops" }) } }) })).data;
  assert.deepEqual((await loads({ role: "operator" })).taskMerger, { pr: 534, by: "ops" });
  for (const who of [{ role: "agent" }, { chat: true }]) { const got = await loads(who); assert.deepEqual([got.taskMerger, got.taskOpened, got.taskSaid], [undefined, undefined, undefined], JSON.stringify(who)); }
  const over = { at: OVER_AT, pr: OVER_PR, main: false }, view = (role) => ({ now: TASKS_NOW, role, data: { taskMerger: { pr: 534, by: "ops" }, env: {} } });
  const task = { item: gh("api", 131), card: null, record: overRecord(), requests: [] };
  assert.match(text(String(taskOver(over, null, view("operator"), task))), /Merged by ops in/);
  assert.match(text(String(taskOver(over, null, view("viewer"), task))), /Merged\./);
});

test("a line that no review looked at says so and is never drawn as true, and one an older job image judged is true without a proof", async () => {
  const none = await drawOver({ judged: null });
  assert.match(text(part(none)), /no review: A key gets 60 exports a minute no review: .* No review looked at these lines\./);
  assert.doesNotMatch(part(none), /dm--yes/);
  assert.match(text(part(await drawOver({ judged: null, role: "viewer" }))), /No review looked at its 3 lines of Done means\./);
  const older = part(await drawOver({ judged: { ...JUDGED, proof: undefined } }));
  assert.equal(older.match(/dm--yes/g).length, 3);
  assert.doesNotMatch(older, /<small>limits|, at 3fa91c2/);
  // One that a person merged with a line open: it says that it was not true, and at which commit.
  const open = await drawOver({ judged: { ...JUDGED, verdict: "reject", open: [3], proof: PROOF.slice(0, 2) } });
  assert.match(text(part(open)), /not true: A test covers two keys of one account not true at 3fa91c2/);
  assert.deepEqual([part(open).match(/dm--yes/g).length, part(open).match(/dm--no/g).length], [2, 1]);
  const both = text(part(await drawOver({ judged: { ...JUDGED, verdict: "reject", open: [3], proof: PROOF } })));
  assert.match(both, /covers two keys of one account not true at 3fa91c2/, "whatever else is kept of that line");
});

test("the commit is the one the proof is of, also where a later one was the same change, and what a review wrote is drawn as text", async () => {
  const later = await said({ judged: { ...JUDGED, head: "b".repeat(40), proofHead: OVER_HEAD } });
  assert.match(later, /limits\.test\.ts, 4 tests, at 3fa91c2/);
  assert.doesNotMatch(later, /bbbbbbb/);
  const page = part(await drawOver({ judged: { ...JUDGED, proof: [{ line: 1, how: "check", what: "<img src=x onerror=alert(1)>" }, { line: 2, how: "read", what: "the file limits.ts." }, PROOF[2]] } }));
  assert.match(page, /&lt;img src=x/);
  assert.doesNotMatch(page, /<img src=x/);
  assert.match(text(page), /the reviewer read it in the file limits\.ts /, "one full stop is not two");
});

test("who merged it: its merge grant, a person, or nobody where that is not known", async () => {
  const merged = async (opts) => /Merged[^.]*\./.exec(await said(opts))[0];
  assert.equal(await merged({ record: { gate: { runId: "r", outcome: "merged", reason: null, mode: "merge", at: OVER_AT } }, merger: { pr: 534, by: "pibot" } }), "Merged by its merge grant in #534.");
  for (const merger of [null, { unread: true }, { pr: 534, by: null }, { pr: 533, by: "sam" }]) assert.equal(await merged({ merger }), "Merged in #534.", JSON.stringify(merger));
  // The grant's word stays on the task when somebody else merges a later pull request of it.
  const gate = { runId: "r", outcome: "merged", reason: null, mode: "merge", at: OVER_AT - 48 * HOUR };
  assert.equal(await merged({ record: { prs: [500], gate: { ...gate, pr: 500 } } }), "Merged by ops in #534.");
  assert.equal(await merged({ record: { prs: [500], gate } }), "Merged by ops in #534.", "one from before it named which");
  assert.equal(await merged({ record: { prs: [500], gate: { ...gate, pr: 534 } } }), "Merged by its merge grant in #534.");
  assert.equal(await merged({ merger: { pr: 534, by: "renovate[bot]" } }), "Merged by renovate[bot] in #534.");
  // Its forge has an address nobody gave the console: the number all the same, and no link.
  const item = "forgejo:acme/api#131", away = part(await drawOver({ item, merger: { pr: 534, by: "sam" } }));
  assert.match(text(away), /Merged by sam in #534\./);
  assert.doesNotMatch(away, /href="[^"]*534"/);
});

test("how long after what: the last answer, else when it was opened, else nothing; one that came after it was done is not counted from", async () => {
  const lead = async (opts) => /UTC (.*?)Merged/.exec(await said(opts))[1].trim();
  const answer = (at, by = "operator") => ({ settled: [{ id: "a", at, by, question: "q", answer: "x" }] });
  const opened = { openedAt: OVER_AT - 5 * HOUR, by: "lee", say: "Limit it", kind: "issue", replies: [] };
  assert.equal(await lead({ answers: { settled: [] }, said: opened }), "5 hours after it was opened.");
  assert.equal(await lead({ answers: answer(OVER_AT + HOUR), said: opened }), "5 hours after it was opened.");
  for (const answers of [{ unread: true }, { settled: [] }]) assert.equal(await lead({ answers, said: null }), "");
  assert.equal(await lead({ answers: { settled: [...answer(OVER_AT - 2 * HOUR).settled, ...answer(OVER_AT - 30 * MIN).settled] } }), "30 minutes after your answer.");
  // Given on the forge, by somebody nobody kept.
  assert.equal(await lead({ answers: answer(OVER_AT - HOUR, "forge") }), "1 hour after the last answer.");
  assert.match(text(part(await drawOver({ role: "viewer", answers: answer(OVER_AT - HOUR, "forge") }))), /1 hour after a person's answer\./);
  // A run asked after it, and what a person said then is not among what is kept (an approval on a pull request, a To do that was done).
  const asked = { runs: [run("gh-131-3", { reason: "awaiting-approval", endedAt: OVER_AT - HOUR })] };
  assert.equal(await lead({ record: asked, answers: answer(OVER_AT - 2 * HOUR), said: opened }), "5 hours after it was opened.");
  assert.equal(await lead({ record: asked, answers: answer(OVER_AT - 30 * MIN), said: opened }), "30 minutes after your answer.");
});

test("where main is tested it is done once main works with it, and until then it says that it is merged and not done yet", async () => {
  const done = text(part(await drawOverMain(mainWorked())));
  assert.match(done, /^Done yesterday, at 13:57 UTC .*Merged by ops in #534, and main works with it\./, "18 minutes after the merge");
  const notNeeded = text(part(await drawOverMain(mainWorked({ test: "not-needed", worksAt: undefined }))));
  assert.match(notNeeded, /^Done yesterday, at 13:39 UTC .*in #534\. true/);
  for (const [over, want] of [[{ test: "waiting", worksAt: undefined }, /^When is it done\?.*On main now: is next/], [{ test: "failed", worksAt: undefined }, /^When is it done\?/], [{ worksAt: undefined }, /^When is it done\?.*works with it/]]) assert.match(text(part(await drawOverMain(mainWorked(over)))), want, JSON.stringify(over));
});

test("where main's word is not known, or was bad when it was last asked, a merged task keeps its steps", async () => {
  const s = mainWorked(), later = (n) => Array.from({ length: 40 }, (_, i) => ({ ...s.merges[0], number: 600 + i, test: n, at: TASKS_NOW - (i + 1) * MIN }));
  const lead = async (page) => text(part(await page)).slice(0, 40), KEEPS = /^When is it done\?/;
  const failed = { number: 534, at: OVER_AT, test: "failed" }, left = { ...s, seen: { ...s.seen, at: TASKS_NOW - MIN }, merges: later("passed") };
  assert.match(await lead(drawOverMain({ ...left, past: [failed] })), KEEPS, "it failed with it, and 40 merges came since");
  assert.match(await lead(drawOverMain({ ...left, past: [{ ...failed, test: "mended", worksAt: OVER_AT + 18 * MIN }] })), /^Done yesterday, at 13:57 UTC/);
  const { past: _, ...before } = left;
  assert.match(await lead(drawOverMain(before)), KEEPS, "a full list of the release before says nothing of what it dropped");
  for (const main of [mainCheckOver(null), { read: async () => { throw new Error("x"); } }]) assert.match(await lead(drawOver({ main, triggers: { triggers: [API_ROW] } })), KEEPS, "main was not read");
  assert.match(await lead(drawOver({ triggers: null })), KEEPS, "nor which automations there are");
  assert.match(await lead(drawOverMain(mainWorked({ test: "failed", worksAt: undefined }), { triggers: { triggers: [{ ...API_ROW, off: true }] } })), KEEPS, "switched off after it failed");
  assert.match(await lead(drawOverMain(mainWorked({ worksAt: OVER_AT - 5 * MIN }))), /^Done yesterday, at 13:39 UTC/, "never before its merge");
});

test("a task that goes on, or asks, is not said to be done, whatever was merged of it", async () => {
  const lead = async (opts) => text(part(await drawOver(opts))).slice(0, 60);
  const item = gh("api", 131);
  assert.match(await lead({ board: { waiting: [waitRow({ jobId: "gh-131-4", item, project: "api", state: "waiting", bucket: "slot" })] } }), /^When is it done\?/, "a run of it is in line");
  assert.match(await lead({ board: { running: [active("gh-131-4", "acme/api#131", "api", TASKS_NOW - MIN)] } }), /^When is it done\?/, "or at work");
  // The lane alone says so where its facts are of an issue that is closed.
  const list = [{ v: 1, item, project: "api", runs: 1, itemState: "closed", closedAt: OVER_AT, closedAs: "completed", pr: { ...overRecord().pr } }];
  assert.match(await lead({ board: { list } }), /^Done yesterday/);
  assert.match(await lead({ board: { list, running: [active("gh-131-4", "acme/api#131", "api", TASKS_NOW - MIN)] } }), /^When is it done\?/);
  // What is asked stands on no lane where the lanes were read before it.
  const { query, data } = await taskData(item, { records: { [item]: overRecord() }, parked: [{ ...ASK, target: "acme/api#131" }] });
  data.snapshot.work.cards = {};
  assert.doesNotMatch(text(String(taskWhen({ now: TASKS_NOW, role: "operator", query, data }))), /^Done (yesterday|today|on)/);
  data.snapshot.parked = [];
  assert.match(text(String(taskWhen({ now: TASKS_NOW, role: "operator", query, data }))), /^Done yesterday/);
});

test("a merge whose issue is open, or was opened again, is not done: it keeps its steps, its lines and Tell me when it is done", async () => {
  const beside = { doneAsks: { of: async () => null, ready: async () => true } };
  const page = part(await drawOver({ record: { itemState: "open", closedAt: null, closedAs: null }, beside }));
  assert.match(text(page), /^When is it done\?.*Merged, and not done yet\. Its issue is still open\..*Tell me when it is done/);
  assert.match(text(page), /Change these lines/);
  // Its step says whose merge it was, by the same rule.
  const step = async (gate) => /Merge done: (.*?), 7 Oct/.exec(text(part(await drawOver({ record: { itemState: "open", closedAt: null, closedAs: null, prs: [500], gate: { runId: "r", outcome: "merged", reason: null, mode: "merge", at: OVER_AT, ...gate } } }))))[1];
  assert.deepEqual([await step({ pr: 534 }), await step({ pr: 500 }), await step({})], ["by its merge grant", "merged", "merged"]);
  assert.doesNotMatch(text(part(await drawOver({ beside }))), /Tell me/);
});

test("done is a merge, or an issue that closed as done: one that was dropped, or that closed and nobody read how, is not said to be", async () => {
  const none = { pr: null, checks: null, review: null, rounds: [] };
  const lead = async (record) => (await said({ record, judged: null, finish: { found: [] }, answers: { settled: [] }, said: null })).slice(0, 110);
  assert.match(await lead({ ...none }), /^Done yesterday, at 13:39 UTC Its issue was closed as completed\. /);
  assert.match(await lead({ ...none, closedAs: "closed" }), /^Done yesterday, at 13:39 UTC Its issue was closed, and GitHub keeps no reason\. /);
  for (const record of [{ ...none, closedAs: "not-planned" }, { ...none, closedAs: null }, { ...none, itemState: "open", closedAt: null, closedAs: null }, { pr: { ...OVER_PR, state: "closed" } }, { pr: { ...OVER_PR, state: "open", closedAt: null }, itemState: "open", closedAt: null, closedAs: null }]) {
    assert.doesNotMatch(await lead(record), /^Done (yesterday|today|on)/, JSON.stringify(record));
  }
});

test("what its reviews left that still needs a person stays on the page; what became an issue is a fact with its link", async () => {
  const f = (key, state, over = {}) => ({ key, line: `Finding ${key}.`, runId: "gh-review-2", at: TASKS_NOW - HOUR, state, ...over });
  const page = part(await drawOver({ finish: { found: [f("a", "made", { ref: gh("api", 179) }), f("b", "made", { ref: gh("api", 180) }), f("c", "refused", { status: 403 })] } }));
  assert.match(text(page), /Found later, tasks of their own api#179, api#180/);
  // Issue #1835: one that was open already is no task of its own, two findings on it are one link, and where nobody knows whether it was added it is in neither.
  const at90 = { ref: gh("api", 90), joined: true };
  const beside = part(await drawOver({ finish: { found: [f("a", "made", { ref: gh("api", 179) }), f("b", "made", at90), f("c", "made", at90), f("d", "made", { ref: gh("api", 91), joined: true, unsaid: true })] } }));
  assert.match(text(beside), /Found later, a task of its own api#179 Found later, added to api#90(?!,)/);
  assert.match(text(beside), /Finding d: api#91 was open already, and whether it was added there is not known, so look there first\./);
  assert.match(text(page), /Finding c: the forge did not/);
  assert.doesNotMatch(text(page), /Finding a/);
});
