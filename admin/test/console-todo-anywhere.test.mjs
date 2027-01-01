import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePageQuery } from "../src/console/pages.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";
import { RUN_TODO, runCard } from "./helpers/panel-goldens.mjs";
import { ORDERED, TAKEN_TODO } from "./helpers/todo-acts-goldens.mjs";
import { A_RUNS, ABOUT, inNeeds, KEEPER, keyOf, MAIL, onItsTask, onTasks, PRINT } from "./helpers/todo-anywhere-goldens.mjs";

/**
 * Issue #1872: a To do of an always-on automation is finished where a person reads it. It was drawn in Needs you, on Tasks and on its
 * task's page with its steps and with no way to say that they were done: only the automation's own page had its form.
 */
const runs = (node) => (node.nodeType === 3 ? [node.data] : node.childNodes.flatMap(runs));
const textOf = (el) => runs(el).join(" ").replace(/\s+/g, " ").replace(/ ([.,:;?…])/g, "$1").trim();
const formOf = (page, record) => parseDocument(page).querySelector(`#todo-${record.id.slice(0, 12)}`);
/** Which answer's form stands at a To do's own place: done, no, or a day; and the request it is in. */
const opens = (form) => (form.hasAttribute("data-todo-end") ? "done" : form.getAttribute("data-action") === "todo-hold" ? form.querySelector('input[name="hold"]').getAttribute("value") : "no");
const around = (form) => { let at = form; while (at.querySelectorAll("a.op, [data-confirm-slot]").length === 0 && at.parentElement) at = at.parentElement; return at; };
const hrefs = (form) => around(form).querySelectorAll("a").map((a) => a.getAttribute("href"));
const TASK = `/tasks/${encodeURIComponent(ABOUT)}`;
const PLACES = [
  ["Needs you", inNeeds, (record) => `pick=${keyOf(record)}`, (record, what) => `/tasks?pick=${keyOf(record)}&do=${what}#todo-${record.id.slice(0, 12)}`],
  ["Tasks", onTasks, (record) => `pick=${keyOf(record)}`, (record, what) => `/tasks?pick=${keyOf(record)}&do=${what}#todo-${record.id.slice(0, 12)}`],
  ["its task", onItsTask, () => "", (record, what) => `${TASK}?do=${what}&question=${record.id}#todo-${record.id.slice(0, 12)}`],
];

for (const [where, draw, query, address] of PLACES) {
  test(`in ${where}, a To do of an always-on automation is reported, held until a day and refused where it stands`, async () => {
    const form = formOf(await draw([MAIL, PRINT], { query: query(PRINT) }), PRINT);
    assert.ok(form, "its form stands there");
    assert.equal(form.getAttribute("data-action"), "todo-report");
    assert.equal(form.getAttribute("data-todo-end"), PRINT.id);
    assert.match(textOf(form), new RegExp(`Done, tell ${KEEPER}`), "told to the one that asked, by its name");
    assert.match(textOf(form), /No run starts\./);
    for (const what of ["no", "remind"]) assert.ok(hrefs(form).includes(address(PRINT, what)), `${what}: ${hrefs(form)}`);
  });

  test(`in ${where}, the site that was closed to its runs is opened where the To do stands`, async () => {
    const page = parseDocument(await draw([MAIL, PRINT], { query: query(MAIL) }));
    const site = page.querySelector(`[data-todo-sites="${MAIL.id}"] form[data-action="todo-site"]`);
    assert.ok(site, "the way that takes no work");
    assert.match(textOf(site.closest("li")), /^It could not open parcels\.example no work for you .* Let pi read it$/);
    assert.deepEqual(site.querySelectorAll("input").map((i) => [i.getAttribute("name"), i.getAttribute("value")]).slice(0, 2), [["questionId", MAIL.id], ["generation", String(MAIL.generation)]]);
  });

  test(`in ${where}, nobody but an operator gets a control, and one whose words could not be read says so`, async () => {
    for (const opts of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.equal(formOf(await draw([PRINT], { query: query(PRINT), ...opts }), PRINT), null, JSON.stringify(opts));
    const unread = await draw([PRINT], { query: query(PRINT), unread: true });
    assert.equal(formOf(unread, PRINT), null);
    assert.match(textOf(parseDocument(unread)), /could not be read/);
  });
}

test("a press on one of two To dos opens that one's form alone, and the other stays as it was", async () => {
  const at = (query) => onItsTask([MAIL, PRINT], { query });
  const of = async (query) => { const page = await at(query); return [MAIL, PRINT].map((record) => opens(formOf(page, record))); };
  assert.deepEqual(await of(""), ["done", "done"], "each has its own end");
  assert.deepEqual(await of(`do=no&question=${PRINT.id}`), ["done", "no"]);
  assert.match(textOf(formOf(await at(`do=no&question=${PRINT.id}`), PRINT)), /Back/);
  assert.deepEqual(await of(`do=ordered&question=${PRINT.id}`), ["done", "ordered"]);
  // An address of before names no To do: where there is one it is that one, and where there are two it is nobody's.
  assert.equal(opens(formOf(await onItsTask([PRINT], { query: "do=no" }), PRINT)), "no");
  assert.deepEqual(await of("do=no"), ["done", "done"]);
});

test("a run's To do and an always-on automation's on one task are each done with by themselves, and every link says which", async () => {
  const both = [A_RUNS, PRINT];
  const page = await onItsTask(both);
  for (const record of both) assert.ok(hrefs(formOf(page, record)).includes(`${TASK}?do=no&question=${record.id}#todo-${record.id.slice(0, 12)}`), `${record.id}: ${hrefs(formOf(page, record))}`);
  const no = await onItsTask(both, { query: `do=no&question=${A_RUNS.id}` });
  assert.deepEqual(both.map((r) => opens(formOf(no, r))), ["no", "done"]);
});

/** What a choice opens where its link leads: the page of that address, with the same To dos, and the form it was pressed on. */
async function opened(href, records, record) {
  const at = new URL(href, "http://console"), query = at.searchParams.toString();
  const page = at.pathname === "/tasks" ? await onTasks(records, { query }) : await onItsTask(records, { query });
  assert.equal(at.hash, `#todo-${record.id.slice(0, 12)}`, href);
  const forms = parseDocument(page).querySelectorAll(at.hash);
  assert.ok(forms.length > 0, `${href}: no form stands there`);
  const what = at.searchParams.get("do");
  return forms.every((form) => opens(form) === (what === "cannot" ? "no" : what === "day" ? opens(form) : what) && (what !== "day" || ["ordered", "remind"].includes(opens(form))));
}
const choices = (page) => [...new Set(parseDocument(page).querySelectorAll("a").map((a) => a.getAttribute("href")).filter((href) => /[?&]do=/.test(href ?? "")))];

test("every choice leads to the form it was pressed on, beside an open To do, a held one or one that is being answered, from the board, the list, Needs you and the task", async () => {
  const other = (over) => ({ ...A_RUNS, id: "c3".repeat(32), key: "other", askedRunId: "gh-other", runs: ["gh-other"], closedSites: undefined, ...over });
  for (const [beside, records] of [
    ["an automation's", [A_RUNS, PRINT]],
    ["nobody's", [A_RUNS]],
    ["nobody's, an automation's own", [PRINT]],
    ["a run's that is open", [A_RUNS, other({})]],
    ["a run's that is held", [A_RUNS, other({ hold: ORDERED })]],
    ["a run's that is being answered", [A_RUNS, other(TAKEN_TODO)]],
  ]) {
    for (const [where, page] of [["board", await onTasks(records)], ["list", await onTasks(records, { query: "view=list" })], ["needs", await inNeeds(records)], ["task", await onItsTask(records)]]) {
      const links = choices(page);
      for (const href of links) assert.match(href, /[?&](?:pick|question)=/, `${where}: ${href}`);
      if (where !== "task" || records[0] === A_RUNS) assert.ok(links.length > 0, `${where} beside ${beside}`);
      for (const href of links) {
        const record = records.find((r) => href.endsWith(`#todo-${r.id.slice(0, 12)}`));
        assert.ok(record && await opened(href, records, record), `${where} beside ${beside}: ${href}`);
      }
    }
  }
});

test("a choice on the run's own page names its To do, so that its task opens that one", async () => {
  const links = choices(await runCard(RUN_TODO()));
  assert.ok(links.length > 0);
  for (const href of links) assert.match(href, /[?&]question=[a-f0-9]{64}(?:#|&)/, href);
});

test("another day for an always-on automation's To do is set where it stands, and not on the automation's page", async () => {
  // Beside the moments of a day, which stand there while a step needs a computer.
  const SEND = { ...PRINT, todo: { ...PRINT.todo, steps: [{ do: "Print the label again.", done: false, where: { kind: "computer", name: "Terminal" }, command: "lp label.pdf" }] } };
  for (const [draw, query] of [[inNeeds, `pick=${keyOf(SEND)}`], [inNeeds, ""], [onTasks, `pick=${keyOf(SEND)}`], [onItsTask, ""]]) {
    const page = parseDocument(await draw([SEND], { query }));
    const days = page.querySelectorAll("a").filter((a) => /^Another time/.test(textOf(a)));
    assert.ok(days.length > 0, "the part for another day is drawn");
    for (const a of days) assert.match(a.getAttribute("href"), /^\/tasks[/?].*[?&]do=(?:day|remind)/, a.getAttribute("href"));
  }
});

test("in Needs you a choice in the address is that of the To do it was pressed on, and of no other that stands there once it is gone", async () => {
  assert.equal(opens(formOf(await onTasks([MAIL, PRINT], { query: `pick=${keyOf(PRINT)}&do=no` }), PRINT)), "no");
  const gone = await onTasks([MAIL], { query: `pick=${keyOf(PRINT)}&do=no` });
  assert.equal(opens(formOf(gone, MAIL)), "done");
  const run = await onTasks([A_RUNS], { query: `pick=${keyOf(PRINT)}&do=no` });
  assert.ok(formOf(run, A_RUNS), "a run's To do stands there now");
  assert.equal(opens(formOf(run, A_RUNS)), "done", "and nothing of it was pressed");
});

test("the task's address takes the To do it is about, by its record's id alone", () => {
  const of = (query) => parsePageQuery("task", new URLSearchParams(`item=${encodeURIComponent(ABOUT)}&${query}`));
  assert.deepEqual(of(`do=done&question=${PRINT.id}`).query, { item: ABOUT, do: "done", question: PRINT.id });
  assert.match(of("question=buy").refusal, /^question must be/);
});
