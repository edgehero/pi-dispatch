import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { parsePageQuery } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { CONSOLE_CSS } from "../src/console/style.mjs";
import { TODO_WORDS, todoDaysOf, todoRemindDay } from "../src/console/todo-part.mjs";
import { TODO_RULES } from "../src/console/todo-ways.mjs";
import { todoStepsInner } from "../src/console/todo-steps.mjs";
import { nextRunOf } from "../src/job-actions.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { questionTodoOf } from "@edgehero/pi-dispatch/question-record";
import { keyedRedis, quietQueue } from "./helpers/fleet-reader-fakes.mjs";
import { drawPanelState } from "./helpers/panel-goldens.mjs";
import { Event, parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";
import { TASKS_NOW, waitRow } from "./helpers/task-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { BARE, CARRIER, DOCS93, ORDERED, REPORT_PLAN, RETURNED, TAKEN_TODO, TICKED, TODO_ACTS_DRAW, TODO_ID, drawTodo, inList, onBoard, onHome, todoRecord } from "./helpers/todo-acts-goldens.mjs";
import { panelInner } from "./helpers/panel-of.mjs";

/**
 * Issue #1470, what a person does with a To do in the browser: the steps they tick in place, the three ways of its form with their
 * own fields, the day that takes it out of Needs you and brings it back, and what every role and state is offered. The pages are the
 * goldens' own (docs#93); the script is the console's, over the pages the server drew.
 */
const DAY = 86_400_000;
const HOUR = 3_600_000;
const URL_93 = `/tasks/${encodeURIComponent(DOCS93)}`;
const FORM = "todo-939393939393";
/** An element's words as a reader sees them: each run of text apart, and no space before what closes a sentence. */
const runs = (node) => (node.nodeType === 3 ? [node.data] : node.childNodes.flatMap(runs));
const textOf = (el) => runs(el).join(" ").replace(/\s+/g, " ").replace(/ ([.,:;?…])/g, "$1").trim();
const ask = (page) => parseDocument(page).getElementById("p-wkc-ask");
const formOf = (root) => root.querySelector(`#${FORM}`);
/** What stands under a title of the request, up to the next title, as text, or null. */
const factOf = (page, name) => { const h = ask(page).querySelectorAll("h3").find((el) => textOf(el) === name); if (!h) return null; const all = [...h.parentElement.children]; const rest = all.slice(all.indexOf(h) + 1); const end = rest.findIndex((el) => el.tagName.toLowerCase() === "h3"); return rest.slice(0, end < 0 ? undefined : end).map(textOf).join(" "); };
const buttons = (el) => el.querySelectorAll("a.btn, button").map(textOf);

// ---- what it says -------------------------------------------------------------------------------------------------------------

test("in full a To do says its steps, its day and when it becomes High, its cost outside in its own currency, for whom, and what each way leads to, in pi's words and each marked as the agent's", async () => {
  const page = await TODO_ACTS_DRAW["task-todo.operator"]();
  const record = todoRecord();
  assert.match(textOf(ask(page)), /Find out why the UPS beeps The UPS battery is worn out/);
  assert.equal(factOf(page, "Why it matters"), "Only a person can do it; pi-dispatch cannot check it, so it takes your word.");
  for (const step of record.todo.steps) assert.ok(factOf(page, "What to do").includes(step), step);
  assert.match(factOf(page, "What to do"), /0 of 3 done · the agent$/);
  assert.match(factOf(page, "Needed by"), /^Tue 13 Oct: .*\. High from Mon 12 Oct, one day before$/);
  const cost = factOf(page, "Costs outside");
  assert.match(cost, /^about €\d+(?:\.\d\d)?\b.*, paid by you, not by pi-dispatch: pi's estimate\. pi never buys or books$/);
  // Never beside what pi-dispatch pays: the number is in no other line of the page, and none of them reads it.
  const elsewhere = parseDocument(page).querySelectorAll("section[data-panel]").filter((s) => s.id !== "p-wkc-ask").map(textOf).join(" ");
  assert.ok(elsewhere.includes("$") && !elsewhere.includes("€"), "what pi-dispatch spends stands elsewhere, and this is in none of it");
  const form = formOf(ask(page));
  // Can't do this stands under I don't agree since #1745, with what pi says of it.
  const no = formOf(ask(await drawTodo(todoRecord(), { query: "do=no" })));
  for (const [where, words] of [[form, record.todo.effects.done], [no, record.todo.effects.cannot]]) assert.ok(textOf(where).includes(`${words} · the agent`), words);
  assert.match(textOf(form), /with a limit of \$1\.00/);
  const link = ask(page).querySelectorAll('a[target="_blank"]').map((a) => [`${textOf(a.parentElement)} ${/on GitHub$/.test(textOf(a)) ? "github.com" : ""}`.includes(new URL(a.getAttribute("href")).host), a.getAttribute("rel")]);
  assert.ok(link.length > 0 && link.every(([host, rel]) => host && /noopener/.test(rel)), `each names its host beside it and opens in a tab of its own: ${JSON.stringify(link)}`);
});

test("a cost outside in dollars is named by its code, on every size of it: a dollar sign is what pi-dispatch spends", async () => {
  const usd = (currency) => { const r = todoRecord(); return todoRecord({ todo: { ...r.todo, outsideCost: { ...r.todo.outsideCost, currency } } }); };
  assert.match(factOf(await drawTodo(usd("USD")), "Costs outside"), /^about 38 USD for both, /);
  assert.match(factOf(await drawTodo(usd("GBP")), "Costs outside"), /^about £38 for both, /);
  for (const draw of [inList, onBoard, onHome]) assert.ok(!textOf(parseDocument(await draw(usd("USD")))).includes("$38"), draw.name);
});

test("a day it is needed by that passed is said, on its task and in every list, and the To do stays High", async () => {
  const late = todoRecord({ todo: { ...todoRecord().todo, neededBy: { date: "2026-10-06", why: "until then mini1 has 4 minutes on battery" } } });
  assert.match(factOf(await drawTodo(late), "Needed by"), /^Tue 6 Oct: until then .*\. That day has passed$/);
  const list = textOf(parseDocument(await inList(late)).getElementById("p-wtc-you"));
  assert.match(list, /Find out why the UPS beeps docs 1h ago, by Tue 6 Oct/);
  // The day itself is not over.
  const today = todoRecord({ todo: { ...todoRecord().todo, neededBy: { date: "2026-10-08", why: "the power goes" } } });
  assert.ok(!factOf(await drawTodo(today), "Needed by").includes("passed"));
});

test("every role reads by its mark that it is a person's to do, and one that is held or reported has none", async () => {
  const marks = (page, id) => parseDocument(page).getElementById(id).querySelectorAll(".mk").map((m) => m.getAttribute("aria-label")).filter((x) => x !== null);
  for (const role of ["operator", "viewer"]) {
    const name = role === "viewer" ? "A person's to do" : "Yours to do";
    assert.ok(marks(await drawTodo(todoRecord(), { role }), "p-wkc-ask").includes(name), `${role}: its task`);
    assert.ok(marks(await inList(todoRecord(), { role }), "p-wtc-you").includes(name), `${role}: Needs you`);
    assert.ok(marks(await onHome(todoRecord(), { role }), "p-whc-you").includes(name), `${role}: Home`);
    assert.ok(marks(await onBoard(todoRecord(), { role }), "p-wtc-you").includes(name), `${role}: over the board`);
    for (const over of [{ hold: ORDERED }]) assert.ok(!marks(await drawTodo(todoRecord(over), { role }), "p-wkc-ask").includes(name), role);
    assert.ok(!marks(await inList(todoRecord(), { role, inLine: true }), "p-wtc-you").includes(name), `${role}: one that was reported asks nobody`);
  }
});

test("one that was reported asks nobody anywhere, every page says so, and an operator reads by whom", async () => {
  const r = todoRecord({ ticks: TICKED });
  // The marks, buttons and links of docs#93 that ask: none is left on a page that lists it.
  for (const [draw, id] of [[inList, "p-wtc-you"], [onBoard, "p-wtc-you"]]) {
    const leads = async (opts) => parseDocument(await draw(r, opts)).getElementById(id).querySelectorAll("a").filter((a) => /#need$/.test(a.getAttribute("href") ?? "") && /Find out why the UPS beeps/.test(textOf(a))).length;
    assert.ok(await leads({}) > 0 && await leads({ inLine: true }) === 0, id);
  }
  // Beside the board its Withdraw takes the report back; a Cancel of that job would end the To do, so there is none.
  const beside = parseDocument(await onBoard(r, { query: `open=${encodeURIComponent(DOCS93)}`, inLine: true })).getElementById("p-wtc-you");
  assert.deepEqual([beside.querySelectorAll('form[data-action="answer-withdraw"]').length, beside.querySelectorAll('form[data-action="cancel-queued"]').length], [1, 0]);
  const pages = async (role) => ({ list: textOf(parseDocument(await inList(r, { role, inLine: true })).getElementById("p-wtc-you")), board: textOf(parseDocument(await onBoard(r, { role, inLine: true })).getElementById("p-wtc-board")), task: textOf(ask(await TODO_ACTS_DRAW[`task-todo-reported.${role}`]())) });
  for (const role of ["operator", "viewer"]) {
    const said = await pages(role);
    const by = role === "operator" ? " by ops" : "";
    assert.ok(!/UPS|docs#93/.test(said.list), "it left the list");
    assert.match(said.board, new RegExp(`Reported${by}: its run is in line`));
    assert.equal(said.task.includes("BX-2207"), role === "operator", "what was sent is an operator's");
    if (role === "viewer") for (const text of Object.values(said)) assert.ok(!/\bops reported|by ops/.test(text), text);
  }
});

test("one whose report's run did not start says so and who reported it wherever it stands, and leads to Send it again", async () => {
  const r = todoRecord({ ticks: TICKED, returned: RETURNED });
  for (const draw of [inList, onBoard]) {
    const panel = parseDocument(await draw(r)).getElementById("p-wtc-you");
    assert.match(textOf(panel), /Find out why the UPS beeps docs 1h ago, its report's run did not start/, draw.name);
  }
  // Open beside the board it is the whole of it, with the button that sends the same report again.
  const open = parseDocument(await onBoard(r, { query: `open=${encodeURIComponent(DOCS93)}` })).getElementById("p-wtc-you");
  assert.match(textOf(open), /Reported by ops, [^:]+(?::\d\d[^:]*)?: its run did not start\..*Send it again/);
  // Its place is on the task, whatever the address says of the form.
  assert.ok(ask(await drawTodo(r)).querySelector("#todo-939393939393-back"));
});

test("a To do with none of its optional parts shows its text and Done, and no line for what pi left out", async () => {
  const page = await drawTodo(BARE, { request: null, check: { ok: true, limitMicros: null } });
  for (const name of ["What to do", "Needed by", "Costs outside"]) assert.equal(factOf(page, name), null, name);
  assert.equal(ask(page).querySelectorAll("[data-todo-steps]").length, 0);
  const form = ask(page).querySelector('form[data-action="todo-report"]');
  const names = form.querySelectorAll('[data-with="_done"]').flatMap((el) => el.querySelectorAll("[name]").map((f) => f.getAttribute("name")));
  assert.deepEqual(names, ["note"], "what pi asked to have back and nothing else, and a note that is always taken");
  assert.match(textOf(form), /Done pi goes on with your report\. One more run, with no dollar limit\./);
});

// ---- its form -------------------------------------------------------------------------------------------------------------------

test("the form picks nothing at first; each way shows its own fields alone, by the stylesheet where no script runs, and an address picks one", async () => {
  const picked = (page) => formOf(parseDocument(page)).querySelectorAll("input[type=radio]").filter((r) => r.hasAttribute("checked")).map((r) => r.value);
  const page = await TODO_ACTS_DRAW["task-todo.operator"]();
  assert.deepEqual(picked(page), []);
  const form = formOf(parseDocument(page));
  assert.deepEqual(form.querySelectorAll("input[type=radio]").map((r) => [r.value, r.getAttribute("data-action-is"), r.getAttribute("data-key"), r.getAttribute("data-posts")]), [["_wait", "todo-hold", "hold", "ordered"], ["_done", "todo-report", "outcome", "done"]]);
  assert.equal(form.querySelector("a.ny__opt--to").getAttribute("href"), `${URL_93}?do=no#${FORM}`, "I don't agree opens its own ways in the form's place");
  const css = CONSOLE_CSS;
  for (const row of ["_wait", "_done"]) {
    assert.ok(form.querySelectorAll(`[data-with="${row}"]`).length > 0, row);
    assert.ok(css.includes(`[data-with="${row}"]`) || css.includes(`[data-with=${row}]`), `${row}: the stylesheet shows it while its row is picked`);
  }
  for (const [what, value] of [["ordered", "_wait"], ["done", "_done"], ["no", null], ["cannot", "_cannot"]]) assert.deepEqual(picked(await drawTodo(todoRecord(), { query: `do=${what}` })), value === null ? [] : [value], what);
  // An address says one of five things, on a task and on the board, and anything else is no page.
  for (const [name, q] of [["task", { item: DOCS93 }], ["tasks", {}]]) {
    assert.equal(parsePageQuery(name, new URLSearchParams({ ...q, do: "done" })).query.do, "done");
    assert.match(parsePageQuery(name, new URLSearchParams({ ...q, do: "buy" })).refusal, /do must be one of ordered, done, no, cannot, remind, day/);
  }
});

test("a day is never today, never past 60 days or the saved conversation, and the one suggested is the last working day before it is needed", () => {
  const now = Date.parse("2026-10-08T15:39:00Z"); // a Thursday
  assert.deepEqual(todoDaysOf(now), { first: "2026-10-09", last: "2026-12-07", session: false });
  assert.deepEqual(todoDaysOf(now, now + 9 * DAY), { first: "2026-10-09", last: "2026-10-17", session: true });
  assert.deepEqual(todoDaysOf(now, now + 90 * DAY).session, false, "a conversation kept past 60 days bounds nothing");
  assert.equal(todoDaysOf(now, now + 2 * HOUR), null, "no day is left");
  const days = todoDaysOf(now);
  for (const [needed, day] of [["2026-10-14", "2026-10-13"], ["2026-10-12", "2026-10-09"], ["2026-10-13", "2026-10-12"], ["2026-10-09", "2026-10-09"], ["2026-10-08", "2026-10-09"], ["2026-10-01", "2026-10-09"], [null, "2026-10-09"], ["2027-05-03", days.last]]) assert.equal(todoRemindDay(now, needed, days), day, String(needed));
  assert.equal(todoRemindDay(now, "2026-10-30", todoDaysOf(now, now + 9 * DAY)), "2026-10-17", "no later than its conversation");
});

test("Remind me asks for a day with the near one in it and says its bounds; on the last day of a saved conversation there is none to give, and why is said", async () => {
  const remind = formOf(parseDocument(await TODO_ACTS_DRAW["task-todo-remind.operator"]()));
  const day = remind.querySelector('input[type="date"]');
  assert.deepEqual([day.getAttribute("min"), day.getAttribute("max")], ["2026-10-09", "2026-12-07"]);
  assert.ok(day.getAttribute("value") >= "2026-10-09", "never today");
  assert.match(textOf(remind), /at most 60 days away, and holds no slot\. Follow-ups on this task wait too\. That day it asks again\./);
  assert.equal(remind.querySelector('input[name="hold"]').getAttribute("value"), "remind");
  const session = formOf(parseDocument(await drawTodo(todoRecord({ mode: "resume", sessionUntil: TASKS_NOW + 9 * DAY }), { query: "do=remind" })));
  assert.equal(session.querySelector('input[type="date"]').getAttribute("max"), "2026-10-17");
  assert.match(textOf(session), /at most until Sat 17 Oct, when pi's saved conversation can no longer be resumed/);
  const last = await TODO_ACTS_DRAW["task-todo-last-day.operator"]();
  assert.match(textOf(ask(last)), /It cannot wait for a later day: pi goes on in the conversation it saved, which can be resumed until Thu 8 Oct\./);
  assert.deepEqual(formOf(parseDocument(last)).querySelectorAll("input[type=radio]").map((r) => r.value), ["_done"]);
  assert.ok(!buttons(ask(last)).some((b) => /Remind me/.test(b)));
});

// ---- while it waits, and when it comes back ------------------------------------------------------------------------------------

test("a held To do says who ordered it and until which day, and offers the three ways on; on its day it asks whether it arrived", async () => {
  const held = ask(await TODO_ACTS_DRAW["task-todo-held.operator"]());
  assert.match(textOf(held), /^In line /);
  assert.match(textOf(held), /Ordered by ops, [^.]*\. It asks again on Sat 10 Oct: Did it arrive\? Until then it waits in In line and holds no slot\. Follow-ups on this task wait too, until it is reported\. Note by ops: order BX-2207\./);
  assert.ok(formOf(held) === null, "no form until a person presses for one");
  const early = held.querySelectorAll("a.btn").find((a) => textOf(a) === "It came early");
  assert.equal(early.getAttribute("href"), `${URL_93}?do=done#${FORM}`);
  assert.deepEqual(buttons(held).filter((b) => /early|Another|back/.test(b)), ["It came early", "Another day", "Take it back"]);
  const open = formOf(parseDocument(await TODO_ACTS_DRAW["task-todo-early.operator"]()));
  // What came of it, and no second order: a later day has a button of its own beside it.
  assert.deepEqual(open.querySelectorAll("input[type=radio]").map((r) => [r.value, r.hasAttribute("checked")]), [["_done", true]], "It came early opens Done");
  assert.ok(!textOf(open).includes("It leaves Needs you"), "it is not in Needs you while it waits for its day");
  const another = formOf(parseDocument(await TODO_ACTS_DRAW["task-todo-another-day.operator"]()));
  assert.deepEqual([another.getAttribute("data-action"), another.querySelector('input[name="hold"]').getAttribute("value"), textOf(another.querySelector("button[type=submit]"))], ["todo-hold", "ordered", "Wait until that day"]);
  const back = ask(await TODO_ACTS_DRAW["task-todo-back.operator"]());
  assert.match(textOf(back), /^Needs you .*Did it arrive\? Ordered by ops, [^,]+, for Thu 8 Oct\. Note by ops: order BX-2207/);
  assert.ok(back.querySelectorAll("label").some((l) => textOf(l).startsWith("Not yet")), "and takes another day");
});

test("a report whose run did not start says why and goes again as it was, its lines whole; one that waits in line is shown with its Withdraw and no second form", async () => {
  const page = ask(await TODO_ACTS_DRAW["task-todo-returned.operator"]());
  assert.match(textOf(page), /The run of a report did not start Reported done by ops, [^:]*(?::\d\d)?[^:]*: order number BX-2207, /);
  const again = page.querySelectorAll('form[data-action="todo-report"]').find((f) => textOf(f) === "Send it again");
  const sent = Object.fromEntries(again.querySelectorAll("input").map((i) => [i.getAttribute("name"), i.getAttribute("data-type") === "json" ? JSON.parse(i.value) : i.value]));
  assert.deepEqual(sent, { questionId: TODO_ID, generation: "1", ...RETURNED.report, note: RETURNED.text });
  assert.ok(RETURNED.text.includes("\n"), "the note the golden sends has two lines");
  // In line its job names no item, past its item's window: the snapshot knows it by the question it carries, and the page by the snapshot.
  const job = "gh-console-93aa93aa93aa93aa";
  const asked = [];
  const reported = ask(await drawTodo(todoRecord({ ticks: TICKED }), { row: { answering: job, answeringBy: "ops" }, waiting: [{ ...waitRow({ jobId: job, item: null, project: "docs", state: "waiting", bucket: "slot", queuedAt: TASKS_NOW - 60_000 }), kind: "github", queue: "pi-jobs" }], over: { answerBackCheck: async (id) => (asked.push(id), { plan: { ...REPORT_PLAN, jobId: id } }) } }));
  assert.deepEqual(asked, [job]);
  assert.match(textOf(reported), /^Its answer /);
  // What was sent stands under it: the number, the day and the note, each by the name pi gave it.
  assert.deepEqual(reported.querySelectorAll("dl.wf-props > div, dl.pd > div").map((d) => [textOf(d.querySelector("dt")), textOf(d.querySelector("dd"))]), [["Order number", "BX-2207"], ["The day they went in", "Thu 8 Oct"], ["Note", "21 minutes on the test. The old ones went to the shop."]]);
  assert.ok(reported.querySelector('form[data-action="answer-withdraw"]'), "it can be taken back while its run has not started");
  assert.ok(formOf(reported) === null);
  assert.equal(reported.querySelectorAll('[data-action="todo-tick"]').length, 0, "and no step is ticked under it");
});

test("a note under an order is of who wrote it, whoever gave the day", async () => {
  const moved = { ...ORDERED, until: Date.parse("2026-10-14T00:00:00Z"), moved: { at: TASKS_NOW - 60_000, by: "sam" } };
  const note = async (hold) => /Note by [^.]*\./.exec(textOf(ask(await drawTodo(todoRecord({ hold })))))[0];
  assert.equal(await note({ ...moved, note: "the shop says Wednesday", noteBy: "sam" }), "Note by sam: the shop says Wednesday.");
  assert.equal(await note(moved), "Note by ops: order BX-2207.");
});

test("opened, a report whose run did not start is the first thing said, before what pi asked, on its task and beside the board", async () => {
  const r = todoRecord({ ticks: TICKED, returned: RETURNED });
  for (const [page, id] of [[await drawTodo(r), "p-wkc-ask"], [await onBoard(r, { query: `open=${encodeURIComponent(DOCS93)}` }), "p-wtc-you"]]) {
    const said = textOf(parseDocument(page).getElementById(id));
    const at = ["Reported by ops,", "The UPS battery is worn out", "The run of a report did not start"].map((words) => said.indexOf(words));
    assert.ok(at[0] >= 0 && at[0] < at[1] && at[1] < at[2], `${id}: ${JSON.stringify(at)}`);
    // When the person sent it, and not when it came back.
    assert.match(said, /Reported by ops, 12m ago: its run did not start\./, id);
  }
});

const storyOf = (page) => parseDocument(page).getElementById("p-wkc-way").querySelectorAll("li").map((li) => textOf(li.children.at(-1)));
test("the story keeps what happened to a To do after it happened: the order, the day it was moved, the report and that its run did not start, as far as its record keeps it", async () => {
  // Its day came: the order is still in it.
  assert.deepEqual(storyOf(await TODO_ACTS_DRAW["task-todo-back.operator"]()), ["ops ordered it, due Thu 8 Oct", "The first run asked a person, $0.06"]);
  assert.deepEqual(storyOf(await TODO_ACTS_DRAW["task-todo-moved.operator"]()), ["ops ordered it", "The first run asked a person, $0.06", "sam moved it to Wed 14 Oct"]);
  assert.deepEqual(storyOf(await TODO_ACTS_DRAW["task-todo-returned.operator"]()), ["The first run asked a person, $0.06", "ops reported it done", "The run of a report did not start"]);
  // A worker took the report: the To do is in no list any more, and its record still says all of it; a viewer reads no name.
  assert.deepEqual(storyOf(await TODO_ACTS_DRAW["task-todo-taken.operator"]()), ["ops ordered it", "The first run asked a person, $0.06", "sam moved it to Wed 14 Oct", "sam reported it done", "Put in line"]);
  assert.deepEqual(storyOf(await TODO_ACTS_DRAW["task-todo-taken.viewer"]()), ["The first run asked a person, $0.06", "A person reported it done", "Put in line"]);
  // An agent's page and the fleet chat's read no record for it.
  for (const opts of [{ role: "agent" }]) { let read = 0; await drawTodo(todoRecord({ ticks: TICKED, ...TAKEN_TODO }), { ...opts, parked: [], over: { question: async () => { read += 1; return { question: null }; } } }); assert.equal(read, 0); }
  // A report in line is in the same words on its task, beside the board and on its card.
  const line = "Reported by ops: its run is in line";
  assert.equal(storyOf(await TODO_ACTS_DRAW["task-todo-reported.operator"]()).at(-1), line);
  const board = parseDocument(await TODO_ACTS_DRAW["tasks-todo-reported.operator"]());
  const panel = board.getElementById("p-wtc-one");
  assert.deepEqual([panel.querySelectorAll("li").map((li) => textOf(li)).some((said) => said.endsWith(line)), textOf(panel).includes("Put in line"), textOf(board.getElementById("p-wtc-board")).includes(line)], [true, false, true]);
});

test("a report's note keeps its lines on the page, while it waits and once it came back", async () => {
  for (const state of ["task-todo-reported.operator", "task-todo-returned.operator", "run-todo-reported.operator"]) {
    const page = state.startsWith("run-") ? await drawPanelState(state) : await TODO_ACTS_DRAW[state]();
    const notes = parseDocument(page).querySelectorAll("span.ny__body").map((el) => el.textContent);
    assert.ok(notes.includes("21 minutes on the test.\nThe old ones went to the shop."), `${state}: ${JSON.stringify(notes)}`);
  }
});

test("while its day has not come the run's page says until when it waits, and not that it is open for a person to do", async () => {
  const head = (page) => textOf(parseDocument(page).getElementById("p-question").querySelector(".wf-card__h"));
  assert.match(head(await drawPanelState("run-todo-held.operator")), /^In line To do: waits until Sat 10 Oct/);
  assert.match(head(await drawPanelState("run-todo.operator")), /^Needs you To do: open, for a person to do and report/);
});

// ---- who reads it ----------------------------------------------------------------------------------------------------------------

test("a viewer and an agent read where it stands and get no control; a read-only console shows an operator all of it and takes nothing; an automation that is gone says so in place of the form", async () => {
  const record = todoRecord({ ticks: TICKED });
  for (const role of ["viewer", "agent"]) {
    const page = await drawTodo(record, { role });
    assert.ok(!page.includes("UPS battery") && !page.includes("Screw the plate") && !page.includes("€"), `${role}: none of its words`);
    assert.ok(!/data-action="todo-|data-tick/.test(page), `${role}: no control`);
  }
  assert.match(textOf(ask(await drawTodo(record, { role: "viewer" }))), /A person has something to do for this: 1 of 3 steps done, needed by \w{3} \d+ \w{3}\. Only an operator sees the rest\./);
  const readOnly = ask(await TODO_ACTS_DRAW["task-todo-read-only.operator"]());
  assert.ok(record.todo.steps.every((s) => textOf(readOnly).includes(s)) && !/data-action="todo-/.test(await TODO_ACTS_DRAW["task-todo-read-only.operator"]()));
  assert.equal(readOnly.querySelectorAll("[data-todo-steps] input[data-answerer-control]").length, 0, "its boxes are the state, and no script arms one");
  const refused = ask(await TODO_ACTS_DRAW["task-todo-refused.operator"]());
  // In the planner's own sentence, for a To do and not for a question.
  const said = nextRunOf(todoRecord(), join(tempDir("pd-1470-gone-"), "triggers.json"), { readFileSync: () => JSON.stringify({ version: 1, triggers: [] }) }).refusal.replace(/\. Nothing was queued$/, "");
  assert.ok(textOf(refused).includes(`This cannot be reported now ${said.charAt(0).toUpperCase()}${said.slice(1)}.`), said);
  assert.ok(formOf(refused) === null);
});

test("a To do whose words could not be read says how far it is and offers no way to report it blind; one on a pull request, and one whose run's limit is not known, are done with as any other", async () => {
  for (const requestTexts of [async () => ({ unreachable: true }), async () => ({ texts: {} })]) {
    const page = await drawTodo(todoRecord({ ticks: TICKED, hold: ORDERED }), { over: { requestTexts } });
    assert.deepEqual([factOf(page, "What to do"), factOf(page, "Needed by")], ["", "Tue 13 Oct"]);
    assert.match(textOf(ask(page)), /What to do 1 of 3 done .*It can be reported here once its words are read/);
    assert.ok(!/data-action="todo-/.test(page), "no tick, no report and no day");
  }
  const pr = await drawTodo(todoRecord({ target: { type: "pull_request", number: 93 } }));
  assert.equal(formOf(ask(pr)).querySelectorAll("input[type=radio]").length, 2);
  const limit = await drawTodo(todoRecord(), { check: { unreachable: true } });
  assert.match(textOf(formOf(ask(limit))), /opens a pull request · the agent\. One more run\./, "no limit is said where none was read");
});

test("on Home a To do is a line that opens it whole, where it is ticked and reported", async () => {
  const you = parseDocument(await TODO_ACTS_DRAW["overview-todo.operator"]()).getElementById("p-whc-you");
  assert.equal(you.querySelectorAll("form[data-tick]").length, 0);
  const line = you.querySelectorAll("a").find((a) => /Test payouts to the new bank/.test(textOf(a)));
  assert.match(line.getAttribute("href"), /^\/tasks\?pick=[0-9a-f]{12}#need$/);
  const open = parseDocument(await inList(todoRecord(), { query: undefined })).getElementById("p-wtc-you");
  assert.match(textOf(open), /by Tue 13 Oct/);
});

// ---- the script --------------------------------------------------------------------------------------------------------------------

const slotOf = (w) => w.document.querySelector("[data-confirm-slot]") ?? w.document.querySelector(".cslot");
const boxes = (w) => w.document.querySelectorAll("form[data-tick]").map((f) => f.querySelector("input[type=checkbox]"));
/** A box pressed as a browser does it: its state turned, then `change`, which bubbles. */
function press(w, box) {
  box.focus();
  box.checked = !box.checked;
  box.dispatchEvent(new Event("change", { bubbles: true }));
}
const stepsHtml = (ticks) => { const record = todoRecord({ ticks }); const of = (full) => String(todoStepsInner({ id: TODO_ID, generation: 1 }, questionTodoOf(record), { now: TASKS_NOW, act: true, full })); return { row: of(false), full: of(true) }; };
const TICK = "/api/act/todo-tick";
const ask2 = (w) => w.document.getElementById("p-wkc-ask");
/** What is said under the steps of a press that was not made, or "". */
const whyOf = (w) => { const why = w.document.querySelector("[data-todo-why]"); return why.hidden ? "" : textOf(why); };
const busy = (w) => boxes(w).map((b) => b.closest("li").getAttribute("aria-busy") === "true");
const task = async (state = "task-todo.operator", opts = {}) => runConsoleScript(CONSOLE_SCRIPT, await TODO_ACTS_DRAW[state](), { url: URL_93, ...opts });

test("a tick applies at once where it stands: previewed and confirmed by the page, its steps drawn as the server answers, the focus and what is typed kept, and no page read again", async () => {
  const w = await task();
  const form = formOf(w.document);
  w.type(form.querySelector('[data-with="_done"] [name="note"]'), "half typed");
  press(w, boxes(w)[1]);
  const asked = w.fetch.open(`${TICK}/preview`);
  assert.deepEqual(asked.body, { questionId: TODO_ID, generation: 1, steps: 2, done: true });
  assert.equal(slotOf(w).hidden, true, "nothing opens");
  await asked.answer(200, { ok: true, ticket: "tk-1", atOnce: true, paid: false, html: "<p>x</p>" });
  const confirmed = w.fetch.open(`${TICK}/confirm`);
  assert.deepEqual(confirmed.body, { ticket: "tk-1" });
  await confirmed.answer(200, { ok: true, stepsHtml: stepsHtml([{ step: 2, at: TASKS_NOW, by: "ops" }]) });
  const part = w.document.querySelector("[data-todo-steps]");
  assert.match(textOf(part), /ticked by ops/);
  assert.match(textOf(part), /1 of 3 done · the agent$/, "in full where the page draws it in full");
  assert.ok(w.document.activeElement === boxes(w)[1], "the focus is on the box that was pressed");
  assert.ok(boxes(w).every((b) => !b.disabled), "the new boxes can be pressed");
  assert.equal(formOf(w.document).querySelector('[data-with="_done"] [name="note"]').value, "half typed");
  assert.deepEqual([w.location.reloads, w.location.assigned, w.document.scrolls], [0, [], []]);
  w.tick(100);
  assert.equal(textOf(w.document.querySelector("[data-todo-live]")), "Ticked. 1 of 3 done · the agent.", "and is said to a screen reader");
  // The same box takes it back, and a press on a page that draws it twice draws both.
  press(w, boxes(w)[1]);
  assert.equal(w.fetch.open(`${TICK}/preview`).body.done, false);
});

test("ticks pressed fast are made one at a time, in their order, and none is lost or drawn back", async () => {
  const w = await task();
  for (const i of [0, 1, 2]) press(w, boxes(w)[i]);
  assert.equal(w.fetch.calls.length, 1, "one at a time");
  const done = [];
  for (const step of [1, 2, 3]) {
    const asked = w.fetch.open(`${TICK}/preview`);
    assert.equal(asked.body.steps, step);
    await asked.answer(200, { ticket: `tk-${step}`, atOnce: true, paid: false });
    done.push({ step, at: TASKS_NOW, by: "ops" });
    await w.fetch.open(`${TICK}/confirm`).answer(200, { ok: true, stepsHtml: stepsHtml(done) });
    assert.deepEqual(boxes(w).map((b) => b.checked), [true, true, true], `after ${step}: a press still on its way keeps its state`);
  }
  assert.equal(w.fetch.calls.length, 6);
});

test("a tick that is not made puts the box back and says why under the item: refused, not answered, or one whose preview waits for a person", async () => {
  const run = async (answer) => { const w = await task("task-todo-done.operator"); const box = boxes(w)[1]; press(w, box); await answer(w); return w; };
  const stale = await run((w) => w.fetch.open(`${TICK}/preview`).answer(409, { error: "pi asked for this again since the page was drawn" }));
  assert.equal(boxes(stale)[1].checked, false);
  assert.equal(whyOf(stale), "Step 2 was not ticked. Pi asked for this again since the page was drawn.");
  const lost = await run((w) => w.fetch.open(`${TICK}/preview`).fail());
  assert.deepEqual([boxes(lost)[1].checked, whyOf(lost)], [false, "The console could not be reached, so step 2 was not ticked. Press it again once it answers."]);
  const unsure = await run(async (w) => { await w.fetch.open(`${TICK}/preview`).answer(200, { ticket: "tk", atOnce: true, paid: false }); await w.fetch.open(`${TICK}/confirm`).fail(); });
  assert.deepEqual([boxes(unsure)[1].checked, /step 2 may or may not have changed\. Press it again/.test(whyOf(unsure))], [false, true]);
  // The server alone says what applies at once: an answer that does not is confirmed by nobody here.
  const waits = await run((w) => w.fetch.open(`${TICK}/preview`).answer(200, { ticket: "tk", atOnce: false, paid: false, html: "<div class=\"confirm\"><p>Tick step 2</p></div>" }));
  assert.deepEqual([waits.fetch.calls.length, /asks for a Confirm before step 2 is ticked/.test(whyOf(waits))], [1, true]);
  // Nothing of it is in the slot, where a report's preview may stand, and no Try again there could send the form as it was drawn.
  for (const w of [stale, lost, unsure, waits]) assert.equal(slotOf(w).hidden, true);
  // Pressing the box again asks for what is wanted, and what was said goes.
  press(lost, boxes(lost)[1]);
  assert.deepEqual([lost.fetch.open(`${TICK}/preview`).body.steps, lost.fetch.open(`${TICK}/preview`).body.done, whyOf(lost)], [2, true, ""]);
});

test("two presses in a row that are both refused are each said, until the next press", async () => {
  const w = await task();
  for (const i of [0, 1]) press(w, boxes(w)[i]);
  for (const i of [0, 1]) { assert.equal(w.fetch.calls.length, i + 1); await w.fetch.open(`${TICK}/preview`).answer(409, { error: "no" }); }
  assert.equal(whyOf(w), "Step 1 was not ticked. No. Step 2 was not ticked. No.");
  press(w, boxes(w)[2]);
  assert.equal(whyOf(w), "");
});

test("a step that is refused while a report's preview stands leaves that preview where it is", async () => {
  const w = await task("task-todo-done.operator");
  w.submit(formOf(w.document));
  await w.fetch.open("/api/act/todo-report/preview").answer(200, { ticket: "tk", paid: true, html: '<div class="confirm"><button data-confirm>Report it</button></div>' });
  press(w, boxes(w)[1]);
  await w.fetch.open(`${TICK}/preview`).answer(409, { error: "this step is not there any more" });
  assert.deepEqual([slotOf(w).hidden, slotOf(w).querySelectorAll("[data-confirm]").length, whyOf(w)], [false, 1, "Step 2 was not ticked. This step is not there any more."]);
  slotOf(w).querySelector("[data-confirm]").click();
  assert.deepEqual(w.fetch.open("/api/act/todo-report/confirm").body, { ticket: "tk" }, "and its Confirm still sends it");
});

test("a step somebody else ticked meanwhile shows as it stands, by whom, with nothing confirmed and nothing refused", async () => {
  const w = await task();
  press(w, boxes(w)[1]);
  await w.fetch.open(`${TICK}/preview`).answer(200, { ok: true, unchanged: true, stepsHtml: stepsHtml([{ step: 2, at: TASKS_NOW, by: "sam" }]) });
  assert.equal(w.fetch.calls.length, 1);
  assert.match(textOf(w.document.querySelector("[data-todo-steps]")), /ticked by sam/);
  assert.deepEqual([boxes(w)[1].checked, whyOf(w)], [true, ""]);
  w.tick(100);
  assert.equal(textOf(w.document.querySelector("[data-todo-live]")), "It was ticked already. 1 of 3 done · the agent.");
});

test("a panel with the focus on a step takes its next update, so the steps stay where they are and nothing says that updates wait", async () => {
  const w = await task();
  const inner = async (ticks) => panelInner(await drawTodo(todoRecord({ ticks })), "p-wkc-ask");
  press(w, boxes(w)[1]);
  await w.fetch.open(`${TICK}/preview`).answer(200, { ticket: "tk", atOnce: true, paid: false });
  await w.fetch.open(`${TICK}/confirm`).answer(200, { ok: true, stepsHtml: stepsHtml([{ step: 2, at: TASKS_NOW, by: "ops" }]) });
  w.streams[0].emit("panel", { id: "p-wkc-ask", html: await inner([{ step: 2, at: TASKS_NOW, by: "ops" }, { step: 3, at: TASKS_NOW, by: "sam" }]) });
  w.tick(1000);
  assert.deepEqual(boxes(w).map((b) => b.checked), [false, true, true], "another operator's step is in");
  assert.ok(!textOf(ask2(w)).includes("Updates paused"));
  assert.ok(w.document.activeElement === boxes(w)[1], "the focus is on the same step");
  // So the next press on that step takes back that step.
  press(w, boxes(w)[1]);
  assert.deepEqual([w.fetch.open(`${TICK}/preview`).body.steps, w.fetch.open(`${TICK}/preview`).body.done], [2, false]);
  // An update that comes while a press is on its way keeps the press, marked as on its way.
  w.streams[0].emit("panel", { id: "p-wkc-ask", html: await inner([{ step: 2, at: TASKS_NOW, by: "ops" }]) });
  w.tick(1000);
  assert.deepEqual([boxes(w)[1].checked, busy(w)], [false, [false, true, false]]);
});

test("a press is marked until its answer is in, its confirm outlives the page, and leaving before that asks first", async () => {
  const w = await task();
  const leaves = () => { let asks = false; w.windowEvent("beforeunload", { preventDefault: () => (asks = true) }); return !asks; };
  assert.equal(leaves(), true);
  for (const i of [0, 1]) press(w, boxes(w)[i]);
  assert.deepEqual([busy(w), w.document.querySelector("[data-todo-said]").getAttribute("aria-busy"), leaves()], [[true, true, false], "true", false]);
  await w.fetch.open(`${TICK}/preview`).answer(200, { ticket: "tk", atOnce: true, paid: false });
  assert.equal(w.fetch.open(`${TICK}/confirm`).init.keepalive, true, "a browser sends it although the page went");
  await w.fetch.open(`${TICK}/confirm`).answer(200, { ok: true, stepsHtml: stepsHtml([{ step: 1, at: TASKS_NOW, by: "ops" }]) });
  assert.deepEqual([busy(w), leaves()], [[false, true, false], false], "the second is still on its way");
  await w.fetch.open(`${TICK}/preview`).answer(409, { error: "no" });
  assert.deepEqual([busy(w), w.document.querySelector("[data-todo-said]").getAttribute("aria-busy"), leaves()], [[false, false, false], null, true]);
});

test("a session that ends with steps on their way goes to sign in without asking whether to leave, and sends none of them", async () => {
  const w = await task();
  const asks = () => { let asked = false; w.windowEvent("beforeunload", { preventDefault: () => (asked = true) }); return asked; };
  for (const i of [0, 1, 2]) press(w, boxes(w)[i]);
  await w.fetch.open(`${TICK}/preview`).answer(401, { error: "sign in again", ended: "idle" });
  assert.equal(w.fetch.calls.filter((c) => c.url.startsWith(TICK)).length, 1, "the two that waited are sent by nobody");
  await w.fetch.open("/api/whoami").answer(401, { ended: "idle" });
  assert.match(w.location.assigned.at(-1), /^\/login\?ended=idle/);
  assert.equal(asks(), false);
  // As when the page learns it another way, with a press still on its way.
  const other = await task();
  press(other, boxes(other)[0]);
  other.streams[0].readyState = 2;
  other.streams[0].emit("error");
  await other.fetch.open("/api/whoami").answer(401, { ended: "idle" });
  assert.match(other.location.assigned.at(-1), /^\/login\?ended=idle/);
  let asked = false;
  other.windowEvent("beforeunload", { preventDefault: () => (asked = true) });
  assert.equal(asked, false);
});

test("a step's form that a browser sends on Enter is that step's press, and opens no preview", async () => {
  const w = await task();
  const form = w.document.querySelectorAll("form[data-tick]")[2];
  w.submit(form, null);
  assert.deepEqual(w.fetch.open(`${TICK}/preview`).body, { questionId: TODO_ID, generation: 1, steps: 3, done: true });
  assert.equal(slotOf(w).hidden, true);
});

test("the way that is picked says which action is asked, with its own fields alone, and needs only its own; a confirmed one lands on the task without the choice in its address", async () => {
  const pick = (w, value) => { const row = formOf(w.document).querySelector(`input[value="${value}"]`); for (const r of formOf(w.document).querySelectorAll("input[type=radio]")) r.checked = r === row; row.dispatchEvent(new Event("change", { bubbles: true })); };
  const send = async (value, fill) => { const w = await task(); pick(w, value); fill(w); const needed = formOf(w.document).querySelectorAll("[data-needed]").filter((b) => b.required).map((b) => [b.getAttribute("name"), b.closest("[data-with]").getAttribute("data-with")]); w.submit(formOf(w.document)); const call = w.fetch.calls.at(-1); return { w, needed, url: call.url, body: call.body, call }; };
  const put = (w, row, name, value) => { formOf(w.document).querySelector(`[data-with="${row}"] [name="${name}"]`).value = value; };
  const at = { questionId: TODO_ID, generation: 1 };
  const ordered = await send("_wait", (w) => { put(w, "_wait", "day", "2026-10-10"); put(w, "_wait", "note", "order BX-2207"); put(w, "_done", "note", "typed and left"); });
  assert.deepEqual([ordered.url, ordered.body, ordered.needed], ["/api/act/todo-hold/preview", { ...at, hold: "ordered", day: "2026-10-10", note: "order BX-2207" }, [["day", "_wait"]]]);
  const done = await send("_done", (w) => { put(w, "_done", "reference", "BX-2207"); });
  assert.deepEqual([done.url, done.body, done.needed], ["/api/act/todo-report/preview", { ...at, outcome: "done", reference: "BX-2207" }, []]);
  // Words typed for a way pick it, so nothing typed is left out without a word.
  const typed = await task();
  const note = formOf(typed.document).querySelector('[data-with="_done"] [name="note"]');
  typed.type(note, "21 minutes");
  note.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(formOf(typed.document).querySelector('input[value="_done"]').checked, true);
  // Confirmed from an address that opened a way: that one is over, so the task itself is read.
  const w = await task("task-todo-done.operator", { url: `${URL_93}?do=done` });
  w.submit(formOf(w.document));
  await w.fetch.open("/api/act/todo-report/preview").answer(200, { ticket: "tk", paid: true, html: '<div class="confirm"><button data-confirm>Report it</button></div>' });
  slotOf(w).querySelector("[data-confirm]").click();
  await w.fetch.open("/api/act/todo-report/confirm").answer(200, { ok: true });
  assert.deepEqual([w.location.assigned, w.location.reloads], [[URL_93], 0]);
  // An address that is no path of this console goes nowhere: the page is read again where it is.
  for (const lands of ["//evil.example/x", "https://evil.example/x", "/\\evil.example", "tasks"]) {
    const other = await task("task-todo-done.operator", { url: `${URL_93}?do=done` });
    formOf(other.document).setAttribute("data-lands", lands);
    other.submit(formOf(other.document));
    await other.fetch.open("/api/act/todo-report/preview").answer(200, { ticket: "tk", paid: true, html: '<div class="confirm"><button data-confirm>Report it</button></div>' });
    slotOf(other).querySelector("[data-confirm]").click();
    await other.fetch.open("/api/act/todo-report/confirm").answer(200, { ok: true });
    assert.deepEqual([other.location.assigned, other.location.reloads], [[], 1], lands);
  }
});

test("under I don't agree each way sends its own answer, with the person's words, and the rule only once its box is ticked (#1745)", async () => {
  const at = { questionId: TODO_ID, generation: 1 };
  const open = async (state = "task-todo-no.operator") => { const w = await task(state, { url: `/tasks/${encodeURIComponent("github:acme/web#556")}?do=no` }); return { w, form: formOf(w.document) }; };
  const send = async (value, fill = () => {}) => {
    const { w, form } = await open();
    const row = form.querySelector(`input[value="${value}"]`);
    for (const r of form.querySelectorAll("input[type=radio]")) r.checked = r === row;
    row.dispatchEvent(new Event("change", { bubbles: true }));
    fill(form);
    w.submit(form);
    return [w.fetch.calls.at(-1).url, w.fetch.calls.at(-1).body];
  };
  const { form } = await open();
  assert.deepEqual(form.querySelectorAll("input[type=radio]").map((r) => [r.value, r.hasAttribute("checked")]), [["_lookup", true], ["_self", false], ["_another", false], ["_leave", false], ["_cannot", false]], "the site that is known stands first");
  assert.match(textOf(form), /What should pi do\?.*parcels\.example ?closed to it 4 times/);
  assert.equal(textOf(form.querySelector("button[type=submit]")), TODO_WORDS.see);
  assert.equal(form.querySelector('input[name="keep"]').hasAttribute("checked"), false, "a rule is kept only when a person asks for it");
  // The words of a rule go along and are read only beside its tick (`ruleAsked`).
  const bare = async (...a) => { const [url, { rule: _, ...body }] = await send(...a); return [url, body]; };
  assert.deepEqual(await bare("_lookup"), ["/api/act/todo-site/preview", { ...at, sites: ["parcels.example"] }]);
  assert.deepEqual(await bare("_lookup", (f) => { for (const box of f.querySelectorAll("[data-in-list]")) box.checked = false; f.querySelector('[name="site"]').value = "days.example"; }), ["/api/act/todo-site/preview", { ...at, sites: [], site: "days.example" }]);
  const words = (f) => { f.querySelector('[name="note"]').value = "Take the days we use now."; };
  for (const way of ["self", "another", "leave", "cannot"]) assert.deepEqual(await bare(`_${way}`, words), ["/api/act/todo-report/preview", { ...at, outcome: way, note: "Take the days we use now." }], way);
  const [, kept] = await send("_leave", (f) => { f.querySelector('input[name="keep"]').checked = true; });
  assert.deepEqual(kept, { ...at, outcome: "leave", keep: "web", rule: TODO_RULES.leave });
  assert.ok(CONSOLE_CSS.includes(".ny:has(.ak-keep input):not(:has(.ak-keep input:checked)) .field:has(> .td-rule)"), "and its words show only then");
});

test("the site that was closed to pi stands first, with what pi tried, and never one a stranger named, a block keeps or a viewer reads (#1745)", async () => {
  const own = ask(await TODO_ACTS_DRAW["task-todo-site.operator"]());
  const row = formOf(own).querySelector('input[value="_site"]');
  assert.ok(formOf(own).querySelectorAll("input[type=radio]")[0] === row, "before what a person would do");
  assert.match(textOf(row.closest("label")), /^Let pi read parcels\.example ?no work for you ?It looks there itself, and you do nothing\. One more run/);
  assert.deepEqual(own.querySelectorAll(".do-tr li").map(textOf), ["It could not open parcels.example It is on no list. 4 times, in 2 runs", "It searched the web The newest list it found is from 2024"], "what pi-dispatch counted first");
  const w = await task("task-todo-site.operator", { url: `/tasks/${encodeURIComponent("github:acme/web#556")}` });
  const form = formOf(w.document);
  form.querySelector('input[value="_site"]').checked = true;
  form.querySelector('input[value="_site"]').dispatchEvent(new Event("change", { bubbles: true }));
  w.submit(form);
  assert.deepEqual([w.fetch.calls.at(-1).url, w.fetch.calls.at(-1).body], ["/api/act/todo-site/preview", { questionId: TODO_ID, generation: 1, sites: ["parcels.example"] }]);
  const stranger = ask(await TODO_ACTS_DRAW["task-todo-stranger.operator"]());
  assert.ok(formOf(stranger).querySelector('input[value="_site"]') === null, "a person decides that one themselves, under I don't agree");
  assert.match(textOf(stranger), /It could not open evil\.example It is on no list\. 2 times/);
  assert.equal(stranger.querySelectorAll("a").find((a) => textOf(a) === "Everyone's block list has it").getAttribute("href"), "/fleet/network?list=everyone");
  const watched = await TODO_ACTS_DRAW["task-todo-site.viewer"]();
  for (const never of ["parcels.example", TODO_WORDS.tried, "What was closed to pi", "2024"]) assert.ok(!watched.includes(never), `a viewer reads no ${never}`);
});

test("the button of a reminder names the day that is in its field", async () => {
  const w = await task("task-todo-remind.operator");
  const form = formOf(w.document);
  const button = form.querySelector("button[type=submit]");
  assert.match(textOf(button), /^Remind me on \w{3} \d+ \w{3}$/);
  const day = form.querySelector('input[type="date"]');
  for (const [value, says] of [["2026-10-20", "Remind me on Tue 20 Oct"], ["", "Remind me on that day"]]) {
    w.type(day, value);
    day.dispatchEvent(new Event("input", { bubbles: true }));
    assert.equal(textOf(button), says);
  }
});

test("the form's button says what it does: pi is told of a report, and an order waits for the day in its field", async () => {
  const w = await task();
  const said = () => textOf(formOf(w.document).querySelector("button[type=submit]"));
  const pick = (value) => { const row = formOf(w.document).querySelector(`input[value="${value}"]`); for (const r of formOf(w.document).querySelectorAll("input[type=radio]")) r.checked = r === row; row.dispatchEvent(new Event("change", { bubbles: true })); };
  assert.equal(said(), "Tell pi");
  pick("_wait");
  assert.equal(said(), "Wait until that day");
  const day = formOf(w.document).querySelector('[data-with="_wait"] input[type="date"]');
  w.type(day, "2026-10-20");
  day.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(said(), "Wait until Tue 20 Oct");
  w.type(day, "");
  day.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(said(), "Wait until that day", "and one that is taken out again");
  pick("_done"); assert.equal(said(), "Tell pi");
});

test("another day sends its note when it was emptied, so that a note can go, and leaves it out of no body", async () => {
  const w = await task("task-todo-another-day.operator");
  const form = formOf(w.document);
  assert.equal(form.querySelector('[name="note"]').value, "order BX-2207", "the note is in its field");
  w.type(form.querySelector('[name="day"]'), "2026-10-12");
  w.submit(form);
  assert.deepEqual(w.fetch.open("/api/act/todo-hold/preview").body, { questionId: TODO_ID, generation: 1, hold: "ordered", day: "2026-10-12", note: "order BX-2207" });
  w.type(form.querySelector('[name="note"]'), "");
  w.submit(form);
  assert.equal(w.fetch.calls.at(-1).body.note, "");
});

test("an update that was held since before a tick is not drawn over it", async () => {
  const w = await task("task-todo-done.operator");
  const old = panelInner(await drawTodo(todoRecord()), "p-wkc-ask");
  const note = formOf(w.document).querySelector('[data-with="_done"] [name="note"]');
  w.type(note, "half typed");
  note.dispatchEvent(new Event("input", { bubbles: true }));
  w.streams[0].emit("panel", { id: "p-wkc-ask", html: old });
  w.tick(1000);
  assert.match(textOf(ask2(w)), /Updates paused/, "it waits while the note is typed");
  press(w, boxes(w)[1]);
  await w.fetch.open(`${TICK}/preview`).answer(200, { ticket: "tk", atOnce: true, paid: false });
  await w.fetch.open(`${TICK}/confirm`).answer(200, { ok: true, stepsHtml: stepsHtml([{ step: 2, at: TASKS_NOW, by: "ops" }]) });
  // The note is emptied, so nothing holds the panel any more.
  w.type(note, "");
  note.dispatchEvent(new Event("input", { bubbles: true }));
  w.document.activeElement.blur?.();
  w.tick(1000);
  assert.deepEqual(boxes(w).map((b) => b.checked), [false, true, false], "the step that was just ticked stays ticked");
});

test("a live update that comes while a To do is being filled in keeps every word typed", async () => {
  const w = await task("task-todo-done.operator");
  const fresh = await drawTodo(todoRecord({ ticks: TICKED }));
  const html = panelInner(fresh, "p-wkc-ask");
  const note = formOf(w.document).querySelector('[data-with="_done"] [name="note"]');
  w.type(note, "21 minutes on the test");
  note.dispatchEvent(new Event("input", { bubbles: true }));
  w.streams[0].emit("panel", { id: "p-wkc-ask", html });
  w.tick(1000);
  assert.equal(formOf(w.document).querySelector('[data-with="_done"] [name="note"]').value, "21 minutes on the test");
  assert.ok(formOf(w.document).querySelector('input[value="_done"]').checked);
});

// ---- what the reader keeps ----------------------------------------------------------------------------------------------------------

test("a change of a To do is read on the next load, though its words are kept for a while", async () => {
  const key = `run:question:q:${TODO_ID}`;
  const keys = { "run:question:open": { zset: [[TODO_ID, TASKS_NOW]] }, [key]: JSON.stringify(todoRecord()) };
  const fleet = createFleetReader({ valkeyUrl: "redis://unused", logsDir: tempDir("pd-1470-kept-") }, { nowFn: () => TASKS_NOW, makeQueueFn: quietQueue(), parseConnectionFn: () => ({}), redisFn: () => keyedRedis(keys), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [] });
  const ticked = async () => (await fleet.requestTexts({ questions: [TODO_ID] })).texts[TODO_ID].todo.steps.filter((s) => s.done).length;
  try {
    assert.equal(await ticked(), 0);
    keys[key] = JSON.stringify(todoRecord({ ticks: TICKED, rev: 2 }));
    assert.equal(await ticked(), 0, "kept, so that a live page's tick asks for nothing");
    fleet.forgetQuestions();
    assert.equal(await ticked(), 1, "and forgotten by the change itself");
  } finally {
    await fleet.dispose();
  }
  // A read that began before the change is handed to its page, and never kept for the next one.
  const slow = keyedRedis(keys);
  let hold = null;
  const held = new Proxy(slow, { get: (target, name) => { const own = target[name]; return typeof own !== "function" || !["get", "mget"].includes(name) ? own : async (...args) => { const got = await own.apply(target, args); if (hold !== null) await hold; return got; }; } });
  const again = createFleetReader({ valkeyUrl: "redis://unused", logsDir: tempDir("pd-1470-epoch-") }, { nowFn: () => TASKS_NOW, makeQueueFn: quietQueue(), parseConnectionFn: () => ({}), redisFn: () => held, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [] });
  const steps = async () => (await again.requestTexts({ questions: [TODO_ID] })).texts[TODO_ID].todo.steps.filter((s) => s.done).length;
  try {
    let go;
    hold = new Promise((resolve) => (go = resolve));
    const before = steps();
    await new Promise((resolve) => setImmediate(resolve));
    keys[key] = JSON.stringify(todoRecord({ ticks: [...TICKED, { step: 2, at: TASKS_NOW, by: "sam" }], rev: 3 }));
    again.forgetQuestions();
    hold = null;
    go();
    assert.equal(await before, 1, "as it was when it was read");
    assert.equal(await steps(), 2, "read again, not the one from before the change");
  } finally {
    await again.dispose();
  }
});
