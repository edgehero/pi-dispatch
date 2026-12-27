import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { answeredStep, changeSetAside, changeStep, dropStep, endedStep, FOLDER_TASKS_KEY, folderTaskAsks, folderTaskCountKey, folderTaskJobId, makeFolderTasks, questionStep, queuedStep } from "@edgehero/pi-dispatch/folder-tasks";
import { loginPinKey, writeLoginPin } from "../../worker/src/login-pins.mjs";
import { makeFolderQuestionPolicy } from "../../worker/src/folder-task-runtime.mjs";
import { makeQuestionStore, publicQuestion, questionReturnedOf, questionTodoOf } from "@edgehero/pi-dispatch/question-record";
import { makeQuestionRuntime } from "../../worker/src/question-runtime.mjs";
import { ACTIONS } from "../src/console/actions.mjs";
import { getTodoPhoto, postTodoPhoto } from "../src/console/todo-photo-api.mjs";
import { nothingSoFar, startFold } from "../src/console/folder-question-part.mjs";
import { folderSoFar } from "../src/console/panels/folder-task.mjs";
import { folderAnswerRefusal } from "../src/folder-question.mjs";
import * as RM from "../src/read-model.mjs";

/**
 * Issues #1474 and #1475 from the console's side, over a real Valkey: what a preview says, what its Confirm writes, and what a photo needs before
 * it is kept. Stood in: the machine that has the folder, whose own side is folder-questions.integration.test.mjs in the worker. Database 3, where no
 * other file draws the lanes a task of it would stand in; the project's name is made at random, and its tasks are taken away again.
 */
const BASE = process.env.VALKEY_TEST_URL;
if (!BASE && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the folder question tests REQUIRE VALKEY_TEST_URL");
const skip = BASE ? false : "needs VALKEY_TEST_URL";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const DIGEST = "a".repeat(64);
const SET = { key: "which", cue: "input", options: "choice", question: "Which battery is in it?", choices: [{ key: "left", label: "The left one" }, { key: "right", label: "The right one" }] };
const TODO = { key: "battery", cue: "action", options: "todo", question: "Buy the battery and put it in.", request: { todo: { steps: ["Order it", "Put it in"], report: { reference: true, photo: "the label on the old battery" } } } };

async function world(t) {
  const url = Object.assign(new URL(BASE), { pathname: "/3" }).toString();
  const redis = makeRedisClient(url);
  redis.on("error", () => {});
  const project = `q${randomBytes(6).toString("hex")}`;
  const tasks = makeFolderTasks({ redis });
  const store = makeQuestionStore({ redis });
  const w = { url, redis, project, tasks, store, ids: [], items: [], audited: [], pins: [] };
  t.after(async () => {
    for (const id of w.ids) await store.withdraw({ id, cause: "operator", by: "test" }).catch(() => {});
    if (w.items.length > 0) await redis.hdel(FOLDER_TASKS_KEY, ...w.items);
    await redis.hdel(folderTaskCountKey(), project);
    if (w.pins.length > 0) await redis.del(...w.pins);
    await redis.quit();
  });
  const runtime = makeQuestionRuntime({ store, host: "mini1", checkPolicy: makeFolderQuestionPolicy({ tasks }), log: () => {}, enqueueContinuation: async () => assert.fail("no queue"), readItem: async () => assert.fail("no forge"), comment: async () => assert.fail("no forge"),
    onAsked: ({ runId, question }) => tasks.step(w.items.at(-1), (task) => questionStep(task, task.run.n, question ?? runId)) });
  w.runtime = runtime;
  /** A task whose first run changed a page and asked `ask`. */
  w.asked = async (ask, { change = true, ended = true } = {}) => {
    const { item } = await tasks.add({ project, folder: "/srv/site", by: "ops", title: `Swap ${randomBytes(4).toString("hex")}`, flow: "tidy" });
    w.items.push(item);
    const jobId = `ft-${randomBytes(6).toString("hex")}`;
    await tasks.step(item, (task, at) => queuedStep(task, { host: "mini1", jobId, queue: "pi-jobs", at }));
    const runId = folderTaskJobId(item, 1);
    const facts = await runtime.afterRun({ job: { kind: "local", folder: "/srv/site", flow: "tidy", folderTask: { item, n: 1 }, awaitInput: true }, runId, startedAt: Date.now() - 1000, handoff: { ask, withdraw: [] }, parked: true, verified: true, waits: !ended, queue: "pi-jobs" });
    if (!ended) change = false;
    assert.equal(facts.failed, null);
    w.ids.push(facts.question.id);
    if (change) await tasks.step(item, (task, at) => changeStep(task, 1, { change: { n: 1, host: "mini1", digest: DIGEST, files: 1, added: 1, removed: 1, bytes: 10, was: 12, list: [{ path: "index.html", how: "changed" }], at: new Date(at).toISOString(), state: "waiting", blocked: [] } }));
    if (ended) await tasks.step(item, (task, at) => endedStep(task, 1, { at, outcome: "completed", ran: true }));
    await tasks.step(item, (task) => questionStep(task, 1, facts.question));
    return { item, id: facts.question.id, generation: facts.question.generation };
  };
  const folderTasks = {
    read: async (item) => ({ task: await tasks.read(item) }),
    look: async () => ({ host: "mini1", git: "ok", work: { count: 1, files: [{ path: "notes.md" }], filesMore: 0, left: [], leftMore: 0, digest: DIGEST } }),
    change: async () => ({ change: { digest: DIGEST, misfits: w.misfits ?? [], misfitsMore: 0, files: [] } }),
    drop: async (item, { n, question, by }) => ({ task: await tasks.step(item, (task, at) => dropStep(task, { n, question, by, at })) }),
  };
  w.ctx = { a: { rm: RM, folderTasks, paths: { valkeyUrl: url, projectsFile: null }, env: {} }, session: { name: "kim", role: "operator" }, now: () => Date.now(), reserveInputs: () => ({}), asked: null, fs: null };
  w.act = (name) => ACTIONS.find((a) => a.name === name);
  w.preview = (name, body) => w.act(name).preview(body, w.ctx);
  w.confirm = (name, out) => w.act(name).apply({ payload: out.payload, target: out.target }, w.ctx);
  /** One request to the photo's address, as the server hands it over once its own guards are through. */
  w.photo = async (handler, { body = null, query = {} } = {}) => {
    const sent = { status: null, body: null, headers: null, bytes: null };
    await handler({ body, searchParams: new URLSearchParams(query), session: w.ctx.session, deps: { actionDeps: w.ctx.a }, req: { method: "GET" }, actor: () => ({ name: "kim" }), record: (row) => w.audited.push(row),
      json: (status, value) => Object.assign(sent, { status, body: value }), res: { writeHead: (status, headers) => Object.assign(sent, { status, headers }), end: (bytes) => Object.assign(sent, { bytes }) } });
    return sent;
  };
  return w;
}

test("a person answers a folder's task: the preview says where pi goes on and what clashes, the answer is on its record alone, and the second of two is told", { skip }, async (t) => {
  const w = await world(t);
  const { item, id, generation } = await w.asked(SET);
  w.misfits = [{ path: "index.html", why: "changed" }];
  const body = { questionId: id, generation, choice: "left" };
  const out = await w.preview("question-answer", body);
  assert.equal(out.refusal, undefined, out.refusal);
  const said = out.summary.join("\n");
  assert.match(said, /: The left one/);
  assert.match(said, /A new run starts on a new copy of the folder, with what pi changed so far on top/);
  assert.match(said, /index\.html changed in the folder/);
  assert.match(said, /nothing is posted anywhere/);
  const again = await w.preview("question-answer", { ...body, choice: "right", fromFolder: true, uncommitted: true });
  assert.match(again.summary.join("\n"), /without what pi changed so far[^]*notes\.md/);
  assert.equal((await w.store.read(id)).record.state, "open", "a preview writes nothing");

  assert.equal((await w.confirm("question-answer", out)).ok, true);
  const { record } = await w.store.read(id);
  assert.deepEqual([record.state, record.answer.choice, record.answer.by, record.answer.base], ["answered", "left", "kim", { on: "change", of: 1, uncommitted: false }]);
  assert.match((await w.confirm("question-answer", again)).invalid, /answered already/);
  assert.equal((await w.store.read(id)).record.answer.choice, "left");
  assert.equal((await w.tasks.read(item)).run.n, 1, "its machine makes the run, never the console");
});

test("an answer and a report hold what the run that asked was paid by: nothing in the dollar windows where that was a plan's credit", { skip }, async (t) => {
  const w = await world(t);
  for (const [ask, name, body] of [[SET, "question-answer", { choice: "left" }], [TODO, "todo-report", { outcome: "done", reference: "4711" }]]) {
    const { item, id, generation } = await w.asked(ask);
    const runId = folderTaskJobId(item, 1);
    w.pins.push(loginPinKey(runId));
    const held = async (payers) => {
      await writeLoginPin(w.redis, { runId, queuedAt: 1, logins: { openai: "gpt-b" }, payers });
      return (await w.preview(name, { questionId: id, generation, ...body })).reserve;
    };
    assert.deepEqual((({ onCredit, dollarsMicros }) => [onCredit, dollarsMicros])(await held({ openai: "credit" })), ["gpt-b", 0], name);
    assert.equal((await held({ openai: "plan" })).onCredit, undefined, name);
    await w.redis.set(loginPinKey(runId), "{");
    assert.equal((await w.preview(name, { questionId: id, generation, ...body })).reserve.unknown, true, `${name}: a note that cannot be read is not a plan`);
  }
});

test("while pi asks, neither another run nor an Apply is taken; a drop is, and withdraws the question with the task", { skip }, async (t) => {
  const w = await world(t);
  const { item, id } = await w.asked(SET);
  assert.match((await w.preview("folder-task-again", { item, n: 1 })).refusal, /pi asks something on this task/);
  assert.match((await w.preview("folder-task-apply", { item })).refusal, /pi asks something on this task/);
  const drop = await w.preview("folder-task-drop", { item });
  assert.match(drop.summary.join("\n"), /What pi asked is withdrawn with it/);
  assert.equal((await w.confirm("folder-task-drop", drop)).ok, true);
  assert.equal((await w.store.read(id)).record.state, "withdrawn");
  assert.equal(folderTaskAsks(await w.tasks.read(item)), null);
});

test("a machine that is away holds up no answer: its look runs out its own time, and the preview says what is not known", { skip }, async (t) => {
  const w = await world(t);
  const { id, generation } = await w.asked(SET);
  const change = async () => { await new Promise((r) => setTimeout(r, 150)); return { error: "host-unavailable" }; };
  const plan = (folder) => RM.planQuestionAnswer({ url: w.url, id, generation, decision: "choice", choice: "left", by: "kim", folder, planTimeoutMs: 100 });
  const got = await plan({ tasks: { ...w.ctx.a.folderTasks, change } });
  assert.equal(got.refusal, undefined, got.refusal);
  assert.deepEqual([got.folder.seen, got.plan.base], [{ error: "host-unavailable" }, { on: "change", of: 1, uncommitted: false }]);
});

test("an answer whose run never started comes back and is sent again, from the same change: a question's and a To do's", { skip }, async (t) => {
  for (const [ask, name, body] of [[SET, "question-answer", { choice: "left" }], [TODO, "todo-report", { outcome: "done", reference: "4711" }]]) {
    const w = await world(t);
    const { item, id, generation } = await w.asked(ask);
    const first = await w.preview(name, { questionId: id, generation, ...body });
    assert.equal((await w.confirm(name, first)).ok, true, first.refusal);
    const { record } = await w.store.read(id);
    const question = { id, generation: record.generation };
    assert.ok(await w.tasks.step(item, (task, at) => answeredStep(task, 1, { question, base: record.answer.base, by: "kim", at })));
    assert.ok(await w.tasks.step(item, (task, at) => endedStep(task, 2, { at, why: "allowance" })));
    assert.equal((await w.runtime.giveBack({ questionContinuation: question }, folderTaskJobId(item, 2), "allowance")).ok, true);
    const back = (await w.store.read(id)).record;
    assert.equal(back.state, "open");
    assert.ok(folderTaskAsks(await w.tasks.read(item)));
    const again = await w.preview(name, { questionId: id, generation: back.generation, ...body });
    assert.equal(again.refusal, undefined, again.refusal);
    assert.equal((await w.confirm(name, again)).ok, true);
    const sent = (await w.store.read(id)).record;
    assert.deepEqual([sent.state, sent.answer.base, sent.answer.continuation], ["answered", { on: "change", of: 1, uncommitted: false }, folderTaskJobId(item, 3)]);
    assert.ok(await w.tasks.step(item, (task, at) => answeredStep(task, 2, { question, base: sent.answer.base, by: "kim", at })), "and its machine makes the run");
  }
});

test("an answer and a report are sent again as they were: from the folder, and with the uncommitted work", { skip }, async (t) => {
  for (const [ask, name, body] of [[SET, "question-answer", { choice: "left" }], [TODO, "todo-report", { outcome: "done", reference: "4711" }]]) {
    const w = await world(t);
    const { item, id, generation } = await w.asked(ask);
    const first = await w.preview(name, { questionId: id, generation, ...body, fromFolder: true, uncommitted: true });
    assert.equal((await w.confirm(name, first)).ok, true, first.refusal);
    const { base } = (await w.store.read(id)).record.answer;
    assert.deepEqual(base, { on: "folder", uncommitted: true, work: DIGEST });
    assert.ok(await w.tasks.step(item, (task, at) => answeredStep(task, 1, { question: { id, generation }, base, by: "kim", at })));
    assert.ok(await w.tasks.step(item, (task, at) => endedStep(task, 2, { at, why: "allowance" })));
    assert.equal((await w.runtime.giveBack({ questionContinuation: { id, generation } }, folderTaskJobId(item, 2), "allowance")).ok, true);
    const { record } = await w.store.read(id);
    const start = { folder: true, earlier: false, uncommitted: true };
    assert.deepEqual(name === "question-answer" ? questionReturnedOf(record).start : questionTodoOf(record).returned.start, start);
    // What its button sends: of a question that it is the same one, of a report every field of it.
    const again = await w.preview(name, { questionId: id, generation: record.generation, ...(name === "question-answer" ? { again: true } : { ...body, fromFolder: true, uncommitted: true }) });
    assert.equal(again.refusal, undefined, again.refusal);
    assert.deepEqual(again.payload.plan.base, base);
    assert.doesNotMatch(JSON.stringify(publicQuestion(record)), /start|uncommitted/);
  }
});

test("a task whose sandbox waits is dropped with its question, and never under a run that took the answer in between", { skip }, async (t) => {
  for (const taken of [false, true]) {
    const w = await world(t);
    const { item, id, generation } = await w.asked(SET, { ended: false });
    const drop = await w.preview("folder-task-drop", { item });
    assert.equal(drop.refusal, undefined, drop.refusal);
    if (taken) {
      assert.equal((await w.store.answer({ id, generation, decisionId: "console-1", actor: { kind: "operator", id: "h" }, by: "ada", base: { on: "change", uncommitted: false }, continuation: folderTaskJobId(item, 2), choice: "left", text: "" })).ok, true);
      assert.equal((await w.store.wake({ id, generation, runId: folderTaskJobId(item, 1) })).ok, true);
    }
    const got = await w.confirm("folder-task-drop", drop);
    const task = await w.tasks.read(item);
    if (taken) { assert.match(got.invalid, /its run may be at work[^]*Nothing was dropped/); assert.equal(task.closed, null); }
    else assert.deepEqual([got.ok, task.closed.how, (await w.store.read(id)).record.state], [true, "dropped", "withdrawn"]);
  }
});

test("a Drop does what its preview said or nothing: not an answer given since away, not a later run, and one whose question ended by itself goes through", { skip }, async (t) => {
  for (const since of ["answered", "again", "expired"]) {
    const w = await world(t);
    const { item, id, generation } = await w.asked(SET);
    const drop = await w.preview("folder-task-drop", { item });
    const base = { on: "change", of: 1, uncommitted: false };
    if (since === "expired") assert.equal((await w.store.close({ id, cause: "gone" })).ok, true);
    else assert.equal((await w.store.answer({ id, generation, decisionId: "console-1", actor: { kind: "operator", id: "h" }, by: "ada", base, continuation: folderTaskJobId(item, 2), choice: "left", text: "" })).ok, true);
    if (since === "again") {
      const question = { id, generation };
      assert.ok(await w.tasks.step(item, (task, at) => answeredStep(task, 1, { question, base, by: "ada", at })));
      assert.ok(await w.tasks.step(item, (task, at) => endedStep(task, 2, { at, outcome: "completed", ran: true })));
    }
    const got = await w.confirm("folder-task-drop", drop);
    const [task, record] = [await w.tasks.read(item), (await w.store.read(id)).record];
    if (since === "expired") assert.deepEqual([got.ok, task.closed.how], [true, "dropped"]);
    else assert.deepEqual([/pi was answered since the preview[^]*Nothing was dropped/.test(got.invalid), task.closed, record.state], [true, null, "answered"], since);
  }
});

test("an answer whose machine never came for it holds up no Drop: its preview says that the answer goes too, and nothing is dropped where a run was made since", { skip }, async (t) => {
  for (const made of [false, true]) {
    const w = await world(t);
    const { item, id, generation } = await w.asked(SET);
    const base = { on: "change", of: 1, uncommitted: false };
    assert.equal((await w.store.answer({ id, generation, decisionId: "console-1", actor: { kind: "operator", id: "h" }, by: "ada", base, continuation: folderTaskJobId(item, 2), choice: "left", text: "" })).ok, true);
    const drop = await w.preview("folder-task-drop", { item });
    assert.match(drop.summary.join("\n"), /was answered, and no run has begun with that yet: the answer is thrown away/);
    if (made) assert.ok(await w.tasks.step(item, (task, at) => answeredStep(task, 1, { question: { id, generation }, base, by: "ada", at })));
    const got = await w.confirm("folder-task-drop", drop);
    const [task, record] = [await w.tasks.read(item), (await w.store.read(id)).record];
    if (made) assert.deepEqual([/moved on since the preview/.test(got.invalid), task.closed, record.state], [true, null, "answered"]);
    else assert.deepEqual([got.ok, task.closed.how, record.state], [true, "dropped", "withdrawn"]);
  }
});

test("an answer says that what pi changed is lost where its worker died before it could say so, and not of a run that never started", { skip }, async (t) => {
  const w = await world(t);
  const { item, id, generation } = await w.asked(SET, { ended: false });
  assert.ok(await w.tasks.step(item, (task, at) => endedStep(task, 1, { at, why: "gone", outcome: "failed" })));
  const out = await w.preview("question-answer", { questionId: id, generation, choice: "left" });
  assert.match(out.summary.join("\n"), /as it is[^]*whether it changed anything is not known/);
});

test("a change a person left out once is not taken up again: a run that began from the folder, changed nothing and asks again goes on from the folder", { skip }, async (t) => {
  const w = await world(t);
  const { item, id, generation } = await w.asked(SET);
  const card = async (task) => String(folderSoFar({ page: "task", role: "operator", person: "kim", now: Date.now(), query: {}, data: { folderTask: { task } } }).body);
  assert.ok(await w.tasks.step(item, (task, at) => answeredStep(task, 1, { question: { id, generation }, base: { on: "folder", uncommitted: false }, by: "kim", at })));
  // One of these that never starts leaves the choice as it was: the run that asked made the change, whatever stands last on the task.
  const never = endedStep(await w.tasks.read(item), 2, { at: Date.now(), why: "allowance" });
  assert.equal(changeSetAside(never), false);
  assert.doesNotMatch(await card(never), /nothing it changed|Run 1/);
  await w.tasks.step(item, (task) => changeStep(task, 2, { change: null }));
  await w.tasks.step(item, (task, at) => endedStep(task, 2, { at, outcome: "completed", ran: true }));
  const asked = await w.runtime.afterRun({ job: { kind: "local", folder: "/srv/site", flow: "tidy", folderTask: { item, n: 2 }, awaitInput: true }, runId: folderTaskJobId(item, 2), startedAt: Date.now() - 1000, handoff: { ask: { ...SET, key: "again" }, withdraw: [] }, parked: true, verified: true });
  assert.equal(asked.failed, null);
  w.ids.push(asked.question.id);
  await w.tasks.step(item, (task) => questionStep(task, 2, asked.question));
  const task = await w.tasks.read(item);
  assert.equal(task.change.n, 1, "the change is the task's still, to look at and to apply");
  // The same where its worker could not tell the task of the question yet, which the Confirm does.
  await w.tasks.step(item, ({ question: _untold, ...rest }) => rest);
  const untold = await w.preview("question-answer", { questionId: asked.question.id, generation: asked.question.generation, choice: "left" });
  assert.deepEqual(untold.payload.plan.base, { on: "folder", uncommitted: false });
  await w.tasks.step(item, (untoldTask) => questionStep(untoldTask, 2, asked.question));
  const out = await w.preview("question-answer", { questionId: asked.question.id, generation: asked.question.generation, choice: "left" });
  assert.equal(out.refusal, undefined, out.refusal);
  assert.match(out.summary.join("\n"), /as it is, without what run 1 changed[^]*What run 1 changed stays kept until this one has something in its place/);
  const picked = await w.preview("question-answer", { questionId: asked.question.id, generation: asked.question.generation, choice: "left", fromEarlier: true });
  assert.match(picked.summary.join("\n"), /with what run 1 changed on top/);
  assert.deepEqual(picked.payload.plan.base, { on: "change", of: 1, uncommitted: false });
  assert.equal((await w.confirm("question-answer", out)).ok, true);
  assert.deepEqual((await w.store.read(asked.question.id)).record.answer.base, { on: "folder", uncommitted: false });
  const view = { page: "task", role: "operator", person: "kim", now: Date.now(), query: {}, data: { folderTask: { task } } };
  assert.equal(nothingSoFar(view), true);
  assert.match(await card(task), /began from the folder as it is, and nothing it changed is kept\. The next one begins there too, unless you pick another start[^]*Run 1 changed 1 file\.[^]*To apply it, withdraw the question first/);
  assert.match(String(startFold(view, false)), /name="fromEarlier"> Start from what run 1 changed/);
  // The answer's own run never starts either: what was left out stays left out, and stays to be picked.
  const { record } = await w.store.read(asked.question.id);
  await w.tasks.step(item, (now, at) => answeredStep(now, 2, { question: { id: record.id, generation: record.generation }, base: record.answer.base, by: "kim", at }));
  await w.tasks.step(item, (now, at) => endedStep(now, 3, { at, why: "allowance" }));
  const back = await w.tasks.read(item);
  assert.deepEqual([back.run.n, changeSetAside(back), nothingSoFar({ data: { folderTask: { task: back } } })], [3, true, true]);
  // While the sandbox of the run that asked waits, the change that is here is still the earlier one's.
  const waits = { ...task, run: { ...task.run, state: "queued" } };
  assert.match(await card(waits), /Its sandbox waits with what it did[^]*Run 1 changed 1 file/);
  const fold = String(startFold({ data: { folderTask: { task: waits } } }, true));
  assert.match(fold, /from what this run changed, or the folder where it changed nothing[^]*What run 1 changed was left out, and can be picked again once the sandbox has closed/);
  assert.doesNotMatch(fold, /<span>from what pi changed so far/);
});

test("an answer needs the task to wait on this very question and its change to lie still", { skip }, async (t) => {
  const w = await world(t);
  const { item, id } = await w.asked(SET);
  const { record } = await w.store.read(id);
  const task = await w.tasks.read(item);
  assert.equal(folderAnswerRefusal(record, task), null);
  const { question: _asks, ...later } = task;
  assert.match(folderAnswerRefusal(record, { ...later, run: { ...task.run, n: 2 } }), /has run again since pi asked this/);
  assert.match(folderAnswerRefusal(record, { ...task, change: { ...task.change, state: "applying" } }), /is being applied to the folder/);
  // A worker that asked and died before it told the task: the console tells it with the answer, or the folder's machine never finds that.
  await w.tasks.step(item, (now) => { const { question: _told, ...rest } = now; return rest; });
  const out = await w.preview("question-answer", { questionId: id, generation: record.generation, choice: "left" });
  assert.equal((await w.confirm("question-answer", out)).ok, true, out.refusal);
  assert.deepEqual((await w.tasks.read(item)).question, { id, generation: record.generation });
});

test("the question is a row with its project, its task as the item and nothing of its words, and an answer to a task that is over is refused", { skip }, async (t) => {
  const w = await world(t);
  const { item, id, generation } = await w.asked(SET);
  const questions = await RM.readOpenQuestions({ redis: w.redis });
  const row = RM.readParkedRuns({ runs: [], now: Date.now(), unansweredOnly: true, questions }).find((r) => r.question?.id === id);
  assert.deepEqual([row.target, row.kind, row.project], [item, "local", w.project]);
  assert.doesNotMatch(JSON.stringify(row), /battery is in it|left one/);
  await w.tasks.step(item, (task, at) => dropStep(task, { by: "ops", at }));
  assert.match((await w.preview("question-answer", { questionId: id, generation, choice: "left" })).refusal, /is over: its change was dropped/);
});

test("a To do's photo: kept once it is judged, shown to the one who asks by its digest, named by the report; a file that is no photo, too large, unasked or gone leaves nothing", { skip }, async (t) => {
  const w = await world(t);
  const { id, generation } = await w.asked(TODO);
  const send = (bytes, over = {}) => w.photo(postTodoPhoto, { body: { questionId: id, generation, data: Buffer.from(bytes).toString("base64"), ...over } });
  for (const [bytes, status, says] of [["just words, named label.jpg", 409, /no photo the console takes/], [PNG.subarray(0, 40), 409, /damaged or cut off/], [Buffer.alloc(2 * 1024 * 1024 + 1, 1), 413, /larger than 2 MB/], ["<svg xmlns='http://www.w3.org/2000/svg'/>", 409, /no photo/]]) {
    const got = await send(bytes);
    assert.equal(got.status, status);
    assert.match(got.body.error, says);
    assert.equal((await w.store.photo(id)).photo, null, "nothing is kept");
  }
  assert.equal((await send(PNG, { generation: generation + 1 })).status, 409);
  assert.equal((await send(PNG, { name: "label.png" })).status, 400);
  assert.match((await w.preview("todo-report", { questionId: id, generation, outcome: "done", photo: DIGEST })).refusal, /not kept any more/);

  const kept = await send(PNG);
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  const { digest } = kept.body.photo;
  const seen = await w.photo(getTodoPhoto, { query: { id, digest } });
  assert.deepEqual([seen.status, seen.headers["content-type"], seen.headers["x-content-type-options"], seen.headers["cache-control"]], [200, "image/png", "nosniff", "no-store"]);
  assert.match(seen.headers["content-security-policy"], /^sandbox; default-src 'none'/);
  assert.equal((await w.photo(getTodoPhoto, { query: { id, digest: DIGEST } })).status, 404);
  assert.deepEqual(w.audited.filter((r) => r.outcome === "ok").map((r) => [r.action, r.kind, r.target, r.afterDigest]), [["write", "todo-photo", id, digest]]);
  assert.equal(JSON.stringify(w.audited).includes(PNG.toString("base64").slice(0, 24)), false);

  const out = await w.preview("todo-report", { questionId: id, generation, outcome: "done", note: "Fits", photo: digest });
  assert.equal(out.refusal, undefined, out.refusal);
  assert.match(out.summary.join("\n"), /pi asked to have back: a reference\. Your report has none/);
  assert.equal((await w.confirm("todo-report", out)).ok, true);
  const { record } = await w.store.read(id);
  assert.deepEqual([record.state, record.answer.report.photo, record.answer.text], ["answered", digest, "Fits"]);
  assert.equal((await send(PNG)).status, 409, "a To do that is reported takes no other photo");

  const plain = await w.asked({ ...TODO, key: "other", request: { todo: { steps: ["Order it"], report: { reference: true } } } });
  const unasked = await w.photo(postTodoPhoto, { body: { questionId: plain.id, generation: plain.generation, data: PNG.toString("base64") } });
  assert.deepEqual([unasked.status, /asks for no photo/.test(unasked.body.error)], [409, true]);
});
