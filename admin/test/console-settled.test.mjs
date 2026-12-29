import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { makeWorkStore } from "../../worker/src/work-record.mjs";
import { projectOfItem } from "../src/console/project-keep.mjs";
import { PROJECT_SECTION_WORDS } from "../src/console/panels/project-sections.mjs";
import { TASK_PAGE_WORDS } from "../src/console/panels/task.mjs";
import { PROJECT_SETTLED, SETTLED, SETTLED_DRAW, SETTLED_ITEM, drawProject } from "./helpers/settled-goldens.mjs";
import { QUESTION_SET_DRAW, SET, drawSet } from "./helpers/question-set-goldens.mjs";
import { ASK, drawTask, gh, only, taskData, taskFleet } from "./helpers/task-page-goldens.mjs";
import { panelOf } from "./helpers/panel-of.mjs";

// What is settled on a task (issue #1568, REQ-SETTLED-ANSWERS, the WorkQuestionsCalm card): who reads which part of it on the task's
// page, what its button posts, and what a person reads of a question that is asked again.

const part = (page, id) => { const cut = panelOf(page, id); assert.ok(cut !== "", `the page has ${id}`); return cut; };
const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
// What is settled is a line of The rest of it: from its own fold to the next.
const foldOf = (html) => { const at = html.indexOf('id="task-settled"'); assert.ok(at >= 0, "the page has the line"); const from = html.lastIndexOf("<li", at); const to = html.indexOf('id="task-facts"', at); return html.slice(from, to < 0 ? undefined : html.lastIndexOf("<li", to)); };
const listOf = (html) => html.slice(html.indexOf('<ul class="wq-check">'));
const settledOf = async (state) => foldOf(part(await SETTLED_DRAW[state](), "p-wkc-rest"));
const withSettled = (got) => (s) => taskFleet(s, { over: { settledAnswers: { read: async (item) => { assert.equal(item, SETTLED_ITEM); return got; } } } });

test("an operator reads each question with its answer and when it was given, the newest first and a set's in its own order, with a button for each", async () => {
  const html = await settledOf("task-settled.operator");
  assert.match(text(html), /^What is settled 4 answers Later runs and reviews of this task work by these answers\./);
  const rows = [...listOf(html).matchAll(/<li>([^]*?)<\/li>/g)].map((m) => m[1]);
  assert.deepEqual(rows.map((r) => /<b>([^]*?)<\/b>/.exec(r)[1]), ["Per API key (per-key)", "Refuse and say when (refuse)", "On 1 Feb, with a mail to customers first", "Replace it. An empty table says nothing."]);
  assert.deepEqual(rows.map((r) => [/data-action="([^"]+)"/.exec(r)[1], /name="item" value="([^"]+)"/.exec(r)[1], /name="id" value="([^"]+)"/.exec(r)[1]]), [SETTLED[1], SETTLED[2], SETTLED[3], SETTLED[0]].map((e) => ["settled-drop", SETTLED_ITEM, e.id]));
  const many = await settledOf("task-settled-long.operator");
  assert.match(text(many), /11 answers/);
  assert.equal((listOf(many).split("<details")[0].match(/<li>/g) ?? []).length, 1, "the newest is long, and its whole answer is folded under it");
  assert.match(many, new RegExp(`W{279}…</b>[^]*The whole answer[^]*W{900}`));
  assert.match(many, /Earlier answers<\/b><span>3<\/span>/);
});

test("a viewer reads how many and no word of them, a read-only console has no button, and one that could not be read says so", async () => {
  const words = SETTLED.flatMap((e) => [e.question, e.answer]);
  const viewer = await settledOf("task-settled.viewer");
  assert.equal(text(viewer), `What is settled 4 answers ${TASK_PAGE_WORDS.settledViewer}`);
  const readOnly = await settledOf("task-settled-read-only.operator");
  assert.ok(words.every((w) => text(readOnly).includes(w)));
  assert.doesNotMatch(readOnly, /data-action/);
  assert.match(text(await settledOf("task-settled-unread.operator")), /could not be read/);
  // Nothing settled, nothing drawn; and so on a deployment whose fleet does not read it.
  for (const fleet of [withSettled({ settled: [] }), undefined]) assert.doesNotMatch(await drawTask(SETTLED_ITEM, { fleet }), /What is settled/);
  for (const [who, holds] of [[{ role: "operator" }, true], [{ role: "viewer" }, false], [{ live: true }, true]]) {
    const { data } = await taskData(SETTLED_ITEM, { fleet: withSettled({ settled: SETTLED }), ...who });
    assert.equal(data.settled.count, 4);
    assert.equal("answers" in data.settled, holds, JSON.stringify(who));
  }
  const agent = await taskData(SETTLED_ITEM, { fleet: withSettled({ settled: SETTLED }), role: "agent" });
  assert.equal(agent.data.settled, undefined);
  assert.equal(agentReadProjection({ settled: { count: 1, answers: SETTLED } }).settled, undefined, "nor out of a copy that held them");
});

test("a person's words and pi's are escaped wherever they stand", async () => {
  const hostile = "<img src=x onerror=1>\"'";
  const page = await drawTask(SETTLED_ITEM, { fleet: withSettled({ settled: [{ ...SETTLED[0], question: hostile, answer: hostile }, { ...SETTLED[1], answer: `${hostile}${"z".repeat(400)}` }] }) });
  assert.doesNotMatch(page, /<img src=x/);
  assert.ok(!(await drawSet([{ ...SET[0], changed: hostile }, SET[2]])).includes("<img src=x"));
});

test("a question asked again says what changed since, first of its facts and beside the question of a set, and a viewer reads neither", async () => {
  const again = part(await SETTLED_DRAW["task-asked-again.operator"](), "p-wkc-ask");
  assert.match(again, /<b>What changed:?<\/b>:? sam wrote on the issue/);
  assert.match(part(await SETTLED_DRAW["task-set-changed.operator"](), "p-wkc-ask"), /What does the export limit count\?<\/h2>[^]*<b>What changed<\/b> sam wrote on the issue[^]*data-set-q="start"/);
  assert.doesNotMatch(await SETTLED_DRAW["task-asked-again.viewer"](), /sam wrote on the issue/);
});

test("Check and send says that the answers stay settled, and a set of one question has no such step", async () => {
  assert.match(text(part(await QUESTION_SET_DRAW["task-set.operator"](), "p-wkc-ask")), /Check and send What does the export limit count\? Not answered yet .*Send 3 answers pi goes on with them\. It can't ask one of these again, unless it says what changed\./);
  assert.doesNotMatch(await QUESTION_SET_DRAW["task-set-one.operator"](), /It can't ask one of these again/);
});

test("the box that keeps the answers for the whole project is on Check and send and on a single question, never ticked, names its project, and is not drawn for a task in none, for a decision, for a viewer or on a read-only console", async () => {
  const box = (words) => new RegExp(`<label class="wq-keep"><input type="checkbox" name="keep" data-sends="api"> ${words}</label>`);
  const ask = async (state) => part(await QUESTION_SET_DRAW[state](), "p-wkc-ask");
  assert.match(await ask("task-set.operator"), new RegExp(`Check and send</h2>[^]*${box("Use them for other api tasks too").source}`));
  assert.match(await ask("task-set-one.operator"), box("Use it for other api tasks too"));
  assert.match(part(await drawTask(gh("api", 131)), "p-wkc-ask"), box("Use it for other api tasks too"));
  assert.match(part(await SETTLED_DRAW["task-asked-again.operator"](), "p-wkc-ask"), box("Use it for other api tasks too"));
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) assert.doesNotMatch(await drawTask(gh("api", 131), opts), /name="keep"/, JSON.stringify(opts));
  assert.doesNotMatch(await drawTask(gh("web", 415)), /name="keep"/, "an approval is about one thing");
  const yes = await drawTask(gh("api", 131), only(ASK, { question: { ...ASK.question, options: "approve-decline", choiceKeys: undefined } }));
  assert.match(part(yes, "p-wkc-ask"), /Your answer/);
  assert.doesNotMatch(yes, /name="keep"/, "and so is an approve or a decline");
  const main = await drawTask(gh("api", 131), only(ASK, { question: { ...ASK.question, main: "works" } }));
  assert.match(part(main, "p-wkc-ask"), /Your answer/);
  assert.doesNotMatch(main, /name="keep"/, "and what to do about main, which holds for this one time (#1581)");
  assert.doesNotMatch(await drawTask(gh("api", 131), only(ASK, { project: null })), /name="keep"/);
});

test("a project's Settings list what is kept for all its tasks, with the task each came from and a button; a viewer reads how many, and an agent nothing", async () => {
  const card = (page) => part(page, "p-wpsc-kept-open");
  const html = card(await SETTLED_DRAW["project-settled.operator"]());
  assert.match(text(html), /^What pi does not ask again 3 answers What does the export limit count\?/);
  const rows = [...html.matchAll(/<li>([^]*?)<\/li>/g)].map((m) => m[1]);
  assert.deepEqual(rows.map((r) => [/data-action="([^"]+)"/.exec(r)[1], /name="project" value="([^"]+)"/.exec(r)[1], /name="id" value="([^"]+)"/.exec(r)[1], /href="\/tasks\/([^"]+)"/.exec(r)[1]]), [PROJECT_SETTLED[1], PROJECT_SETTLED[2], PROJECT_SETTLED[0]].map((e) => ["settled-project-drop", "billing", e.id, encodeURIComponent(e.item)]));
  assert.equal(text(card(await SETTLED_DRAW["project-settled.viewer"]())), `${PROJECT_SECTION_WORDS.kept} 3 answers ${PROJECT_SECTION_WORDS.keptViewer}`);
  assert.match(text(card(await SETTLED_DRAW["project-settled-none.operator"]())), /Nothing yet\./);
  assert.match(text(card(await SETTLED_DRAW["project-settled-unread.operator"]())), /could not be read/);
  assert.doesNotMatch(card(await drawProject({ settled: PROJECT_SETTLED }, { readOnly: true })), /data-action/);
  const hostile = "<img src=x onerror=1>";
  assert.doesNotMatch(await drawProject({ settled: [{ ...PROJECT_SETTLED[0], question: hostile, answer: hostile }] }), /<img src=x/);
  assert.equal(agentReadProjection({ projectSettled: { count: 3, answers: PROJECT_SETTLED } }).projectSettled, undefined);
  // On a task: how many more hold there, for a viewer too, leading to that list.
  assert.match(part(await SETTLED_DRAW["task-settled-project.operator"](), "p-wkc-rest"), /3 answers for <a class="link" href="\/projects\/web\/settings"|3 answers for <a class="link" href="[^"]*web[^"]*">the whole project web<\/a> hold here too\./);
  assert.equal(text(await settledOf("task-settled-project-only.viewer")), "What is settled 1 answer of its project 1 answer for the whole project web holds here too.");
  assert.deepEqual([projectOfItem("github:acme/api#1", [{ id: "api", members: ["github:Acme/API"] }]), projectOfItem("gitlab:a/b!2", [{ id: "x", members: ["gitlab:a/b"] }]), projectOfItem("local:ops#1", [{ id: "ops", members: ["/srv/ops"] }]), projectOfItem("local:gone#1", [{ id: "ops", members: ["/srv/ops"] }]), projectOfItem("github:acme/ap#1", undefined)], ["api", "x", "ops", null, null]);
});

const url = process.env.VALKEY_TEST_URL;
test("on Valkey: the console's own read model reads what a worker kept, and takes one off", { skip: url ? false : "VALKEY_TEST_URL not set" }, async () => {
  const { makeRedisClient } = await import("../../worker/src/connection.mjs");
  const { createFleetReader } = await import("../src/read-model.mjs");
  const redis = makeRedisClient(url);
  redis.on("error", () => {});
  const reader = (client) => createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-pd-1568" }, { makeQueueFn: () => ({ name: "pi-jobs", async close() {} }), parseConnectionFn: () => ({}), redisFn: () => client, readOnly: true });
  const item = `github:acme/settled-${randomBytes(4).toString("hex")}#1`;
  try {
    const store = makeWorkStore({ redis });
    assert.equal((await store.settle(item, SETTLED)).settled.length, 4);
    const fleet = reader(redis);
    assert.deepEqual((await fleet.settledAnswers.read(item)).settled, SETTLED);
    assert.equal((await fleet.settledAnswers.drop(item, SETTLED[1].id)).dropped.id, SETTLED[1].id);
    assert.equal((await store.settledOn(item)).settled.length, 3);
    const project = `settled-${randomBytes(4).toString("hex")}`;
    assert.deepEqual((await fleet.settledAnswers.keepForProject(project, SETTLED.slice(0, 1), item, [], "gh-7c21")).settled, [{ ...SETTLED[0], source: "answer", item, run: "gh-7c21" }]);
    assert.deepEqual((await fleet.settledAnswers.project(project)).settled, (await store.settledForProject(project)).settled);
    assert.equal((await fleet.settledAnswers.dropForProject(project, [SETTLED[0].id])).dropped.length, 1);
    assert.deepEqual(await fleet.settledAnswers.project(project), { settled: [] });
    const down = reader({ get: async () => { throw new Error("down"); }, on() {}, disconnect() {} });
    assert.deepEqual([await down.settledAnswers.read(item), await down.settledAnswers.project(project), (await down.settledAnswers.drop(item, SETTLED[0].id)).error], [{ unread: true }, { unread: true }, "valkey"]);
  } finally {
    await redis.del(`work:s:${item}`);
    await redis.quit();
  }
});
