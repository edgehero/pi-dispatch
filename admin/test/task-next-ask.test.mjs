import assert from "node:assert/strict";
import { test } from "node:test";
import { hrefOf } from "../src/console/addresses.mjs";
import { ANSWER_JOB, ASK, DRAFTED, GATE, PLAN, drawTask, gh, taskFleet } from "./helpers/task-page-goldens.mjs";
import { TASKS_NOW, tasksSnapshot, waitRow } from "./helpers/task-goldens.mjs";

// Issue #1724, After Send: a task whose request a person just answered names the next one that waits, and how many more.

const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const when = (html) => { const i = html.indexOf('id="p-wkc-done"'); return html.slice(i, html.indexOf("</section>", i)); };
const answered = async (others) => tasksSnapshot({ parked: [{ ...ASK, answering: ANSWER_JOB }, ...others], waiting: [waitRow({ jobId: ANSWER_JOB, queue: "pi-jobs@mini1", item: gh("api", 131), project: "api", state: "waiting", bucket: "slot", queuedAt: TASKS_NOW - 60_000 })] });
const over = { over: { answerBackCheck: async () => ({ plan: PLAN }) } };

test("after an answer the page names the next request in its own words, links to it alone and counts the rest", async () => {
  const snapshot = await answered([GATE, DRAFTED]);
  const read = [];
  const fleet = (s) => { const f = taskFleet(s, over); return { ...f, requestTexts: async (ids, ...more) => { read.push(ids); return f.requestTexts(ids, ...more); } }; };
  const html = when(await drawTask(gh("api", 131), { snapshot, fleet }));
  assert.match(text(html), /Next: Raise this task's limit from \$5\.00 to \$8\.00 to finish 14 flaky tests\? web \d+ more/);
  assert.match(html, /href="\/tasks\?pick=[a-f0-9]{12}#need"/);
  assert.ok(read.length > 0 && read.every((ids) => JSON.stringify(ids).split(GATE.approval.requestId).length <= 2), "the words of one more request, and of no other");
  assert.ok(!JSON.stringify(read).includes(DRAFTED.question.id));
});

test("it is not there while the task itself asks, on a task nobody was asked on, nor for a reader who answers nothing", async () => {
  assert.doesNotMatch(text(when(await drawTask(gh("api", 131), { snapshot: await tasksSnapshot({ parked: [ASK, GATE] }) }))), /Next:/);
  assert.doesNotMatch(text(when(await drawTask(gh("web", 516), { snapshot: await tasksSnapshot({ parked: [GATE] }) }))), /Next:/);
  for (const role of ["viewer", "agent"]) assert.doesNotMatch(await drawTask(gh("api", 131), { snapshot: await answered([GATE]), fleet: (s) => taskFleet(s, over), role }), /Next:/, role);
});

test("a task that is done names the goal it was for and what that goal still needs, to an operator", async () => {
  const goal = (over) => ({ id: "0123456789abcdef", name: "Exports are stable", state: "work", subgoals: [], path: [{ ref: gh("api", 131) }, { ref: gh("api", 152) }], later: [gh("api", 90)], parts: [], done: 2, tasks: [], helps: [], ...over });
  const asked = [];
  const opts = (over, role = "operator") => ({ role, snapshot: null, beside: { goals: { shown: async (o) => { asked.push(o); return { at: TASKS_NOW, today: 0, goals: [goal(over)], finished: "0123456789abcdef", held: {}, tasks: {} }; } } } });
  const done = gh("api", 157);
  const html = when(await drawTask(done, opts({})));
  assert.match(text(html), /Its goal Exports are stable 3 tasks to go/);
  assert.ok(html.includes(`href="${hrefOf("goal", { id: "0123456789abcdef" })}"`));
  assert.equal(asked[0].task, done);
  assert.match(text(when(await drawTask(done, opts({ state: "proven", path: [], later: [] })))), /Its goal Exports are stable Proven/);
  assert.doesNotMatch(await drawTask(done, opts({}, "viewer")), /Its goal|Exports are stable/);
});
