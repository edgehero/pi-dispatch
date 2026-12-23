import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAIN_WORDS, chainCard, chainInput } from "../src/console/panels/task-chain.mjs";
import { CHAIN_DRAW, CHAIN_ITEM, FOUND, chainTask } from "./helpers/chain-goldens.mjs";
import { drawTodo, todoRecord, todoRow } from "./helpers/todo-acts-goldens.mjs";
import { ASK, TASK_DRAW, drawTask, gh, only } from "./helpers/task-page-goldens.mjs";
import { TASKS_NOW, tasksSnapshot } from "./helpers/task-goldens.mjs";

// Issue #1568 (the WorkChain card): where a task is, first on its page. The steps themselves are judged in task-chain.test.mjs.

const text = (markup) => String(markup).replace(/<svg.*?<\/svg>/gs, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const panel = (page, id) => { const from = page.indexOf(`id="${id}"`); const to = page.indexOf('id="p-w', from + 8); return from < 0 ? "" : page.slice(from, to < 0 ? undefined : to); };
const chain = (page) => panel(page, "p-wtc-chain");
const stepsOf = (page) => [...chain(page).matchAll(/<li class="tc__s tc__s--(\w+)[^>]*>.*?<b>(\w+)<\/b>.*?<small>(.*?)<\/small>/gs)].map(([, state, name, said]) => `${name} ${state}: ${text(said)}`);

test("the chain stands first on a task's page, in place of the line about its lane, and says the lane once", async () => {
  const page = await CHAIN_DRAW["task-chain.operator"]();
  assert.ok(page.indexOf('id="p-wtc-chain"') < page.indexOf('id="p-wt-states"') && page.indexOf('id="p-wt-states"') < page.indexOf('id="p-wt-ask"'));
  assert.deepEqual(stepsOf(page), ["Build done: twice", "Test done: 9 of 9 passed", "Review now: reads the change, 3m", "You skip: nothing to decide", "Merge later: yours, on GitHub"]);
  assert.equal((chain(page).match(/aria-current="step"/g) ?? []).length, 1);
  assert.doesNotMatch(panel(page, "p-wt-ask"), /wf-card/, "no second card for the same lane");
  assert.match(text(chain(page)), /It came back once\. The reviewer found 3 things, and pi went back for them in round 1 of 3\. \$1\.02 so far\. Why it came back 1 round/);
});

test("an operator reads in the fold what each review found; a viewer and an agent read the steps, the counts and the cost, and no finding", async () => {
  const page = await CHAIN_DRAW["task-chain.operator"]();
  for (const line of FOUND) assert.ok(text(chain(page)).includes(text(line.replaceAll("<", "&lt;")).replaceAll("&lt;", "<")) || chain(page).includes(line.replaceAll("<", "&lt;").replaceAll(">", "&gt;")), line);
  const viewer = await CHAIN_DRAW["task-chain.viewer"]();
  assert.match(text(chain(viewer)), /Round 1 The reviewer found 3 things\. \$0\.42/);
  assert.ok(stepsOf(viewer).includes("Merge later: a person's, on GitHub") && !chain(viewer).includes("PR #821"));
  for (const line of FOUND) assert.ok(!viewer.includes(line.slice(0, 30)), "no finding on a viewer's page");
  // Neither read for one, nor drawn where a load held them.
  const asked = [];
  for (const role of ["viewer", "operator"]) await CHAIN_DRAW["task-chain.operator"]({ role, findings: async (items) => (asked.push([role, ...items]), { byItem: {} }) });
  assert.deepEqual(asked, [["operator", CHAIN_ITEM]]);
  const record = { type: "issue", runs: [{ runId: "gh-1" }], rounds: [{ cause: "review", n: 1, at: 2, micros: 5 }], spentMicros: 5 };
  const card = (role) => String(chainCard({ s: {}, item: CHAIN_ITEM, card: null, record, requests: [] }, { role, now: TASKS_NOW, data: { boardFindings: { byItem: { [CHAIN_ITEM]: [{ at: 1, findings: [{ key: "k", line: "said by a second agent" }] }] } } } }, (_, __, body) => body));
  assert.ok(card("operator").includes("said by a second agent") && !card("viewer").includes("said by a second agent"));
});

test("a review is this task's only where its job reads the pull request's newest commit, and one in line says so", async () => {
  const id = (head) => `merge-review-${"5".repeat(32)}-${head}`;
  const job = (jobId) => ({ jobId, queue: "pi-jobs", startedAt: TASKS_NOW - 60_000, host: "mini1", project: "web", kind: "local", target: "acme/web", progress: null });
  const review = async (jobId) => stepsOf(await chainTask({}, { running: [job(jobId)] }))[2];
  assert.equal(await review(id("c".repeat(12))), "Review now: reads the change, 1m");
  assert.equal(await review(id("d".repeat(12))), "Review now: is next", "the one of an older commit");
  assert.equal(await review(`x${id("c".repeat(12))}`), "Review now: is next");
});

test("what is open stands at the step it came from: a set counts its questions, one answered or held until a day waits no more", async () => {
  const steps = async (p) => stepsOf(await drawTask(gh("api", 131), { snapshot: await tasksSnapshot(only(ASK, p)) }));
  assert.equal((await steps({}))[0], "Build you: 1 question");
  assert.equal((await steps({ request: { ...ASK.request, questions: 3 } }))[0], "Build you: 3 questions");
  assert.deepEqual(stepsOf(await TASK_DRAW["task-approval.operator"]()).slice(2, 4), ["Review later: ", "You you: an approval"]);
  const two = await tasksSnapshot({ parked: [ASK, { ...ASK, jobId: "gh-2f6b", answering: "gh-console-1" }] });
  assert.equal(stepsOf(await drawTask(gh("api", 131), { snapshot: two }))[0], "Build you: 1 question", "one answered beside one that waits");
  assert.match(text(chain(await TASK_DRAW["task-approval.viewer"]())), new RegExp(`${CHAIN_WORDS.theirs.replace(".", "\\.")} It uses no round\\.`));
  assert.equal(stepsOf(await TASK_DRAW["task-answered.operator"]())[0], "Build now: in line, 1m");
});

test("a review's test that a person holds until a day waits at Review, and pi's own To do at Build", async () => {
  const held = async (review) => stepsOf(await drawTodo(todoRecord({ hold: { kind: "ordered", until: TASKS_NOW + 9 * 86_400_000, at: TASKS_NOW - 60_000, by: "ops" } }), { row: review ? { question: { ...todoRow(todoRecord({ hold: { kind: "ordered", until: TASKS_NOW + 9 * 86_400_000, at: TASKS_NOW - 60_000, by: "ops" } })).question, review: true } } : {} }));
  assert.equal((await held(false))[0], "Build now: waits for a day");
  assert.equal((await held(true))[2], "Review now: waits for a day");
});

test("a folder's task and one nothing is known of have no steps", () => {
  const view = { role: "operator", now: TASKS_NOW, data: {} };
  assert.equal(chainInput({ s: {}, item: "local:ops#15", card: { lane: "review", jobs: [], waits: [], asks: [] }, record: null, requests: [] }, view), null);
  assert.equal(chainInput({ s: {}, item: CHAIN_ITEM, card: null, record: null, requests: [] }, view), null);
  assert.equal(chainInput({ s: {}, item: CHAIN_ITEM, card: null, record: { runs: [] }, requests: [] }, view), null);
});
