import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { CONFIRM_SLOT_ID } from "../src/console/confirm-view.mjs";
import { LIST_BOARD_PANELS, lookupRoute } from "../src/console/server.mjs";
import { agentListBoard, agentLists, agentReadProjection } from "../src/agent-read.mjs";
import { LISTS_EMPTY_WORDS, LISTS_WORDS, LIST_ADD_ID, LIST_ALL_ID, LIST_CHANGES_SHOWN, LIST_CHANGE_ID, LIST_GOALS_HIDDEN, LIST_LANE_SHOWN, LIST_PROJECT_EDITS_HINT, LIST_PROJECT_EDITS_LABEL, LIST_PROJECT_EDITS_OFF_NOTE, listRefs, loadListTitles } from "../src/console/panels/lists.mjs";
import { html } from "../src/console/html.mjs";
import { LAUNCH, LAUNCH_OFF, LISTS_BOARD_LANES, LISTS_NOW, LISTS_TITLES, drawLists, listsContext, listsData, listsLongData } from "./helpers/list-goldens.mjs";
import { PULSE_CSS } from "../src/console/pulse-css.mjs";
import { Event, runConsoleScript, shown, trapGlobalFetch } from "./helpers/script-dom.mjs";

// Central lists, the console half: Projects > Lists (`/projects/lists`) for each role, its empty state, the note of a
// project that left a list, the board moved through the console's own script, and the fleet Timeline's list rows.

const W = (n) => `github:acme/web#${n}`;
const A = (n) => `github:acme/api#${n}`;
const esc = (text) => String(html`${text}`);
/** One panel's own markup. */
const panelOf = (doc, id) => { const at = doc.indexOf(`<section id="${id}" data-panel>`); assert.ok(at > 0, id); const next = doc.indexOf('<section id="p-', at + 10); return doc.slice(at, next < 0 ? undefined : next); };
const ruleOf = (doc) => doc.slice(doc.indexOf('<main id="main"'), doc.indexOf("</main>"));

test("the Lists tab answers at /projects/lists, a tab of Projects, its query a list id or nothing", () => {
  assert.equal(lookupRoute("GET", "/projects/lists").route.page, "projects-lists");
  assert.deepEqual(parsePageQuery("projects-lists", new URLSearchParams("")).query, {});
  assert.deepEqual(parsePageQuery("projects-lists", new URLSearchParams("id=launch")).query, { id: "launch" });
  for (const bad of ["id=Launch", "id=a:b", `id=${"a".repeat(33)}`, "id=-x"]) assert.match(parsePageQuery("projects-lists", new URLSearchParams(bad)).refusal, /^id must be a list id/, bad);
  assert.match(parsePageQuery("projects-lists", new URLSearchParams("project=web")).refusal, /takes only id/);
});

test("an operator's page is the WorkListsCalm card's: the lanes by title, what changed beside who may move its tasks, and the rest of it (#1720)", async () => {
  const page = ruleOf(await drawLists());
  assert.match(page, /<h1>Lists<\/h1><p class="wf-sub">One plan over several projects\.<\/p>/);
  assert.match(page, /<nav class="wf-crumbs" aria-label="Where you are"><a href="\/projects">Projects<\/a> <span aria-hidden="true">\/<\/span> <span aria-current="page">Lists<\/span><\/nav>/);
  assert.match(page, /<a href="\/projects\/lists" aria-current="page">Lists<\/a>/, "Lists is the current tab of Projects");
  // Add a list is the page's button, one control: the summary of the fold that holds its form.
  assert.match(page, new RegExp(`<div id="p-wlc-head" data-panel><details class="hm" id="${LIST_ADD_ID}"><summary class="btn"><svg[^>]*><use href="#i-plus"></use></svg>Add a list</summary><div class="hm__b"><form class="act wf-cardform" data-action="list-add"`));
  assert.equal((page.match(/Add a list</g) ?? []).length, 1, "and no second control says it");
  // The card's panels, in its order, and nothing of the old card's.
  assert.match(page, /<section id="p-wlc-board" data-panel>[^]*<div class="nt nt--even"><div class="nt-l"><section id="p-wlc-changed" data-panel>[^]*<div class="nt-l"><section id="p-wlc-who" data-panel>[^]*<section id="p-wlc-rest" data-panel>/);
  assert.doesNotMatch(page, /id="p-(?:wl|lists?)-/);
  // The board: its name, the switch to the other lists, and the four lanes, each with how many it holds, named for the drag.
  assert.match(page, /<h2>Launch week<\/h2><span class="wf-card__end"><[^>]*class="seg"[^>]*aria-label="Which list"[^>]*><a[^>]*href="\/projects\/lists\?id=launch"[^>]*>Launch week<\/a><a[^>]*href="\/projects\/lists\?id=security"[^>]*>Security fixes<\/a>/);
  assert.match(page, /<div class="ll rm-lanes" data-list-board="launch">/, "the board names its list, for the drag");
  assert.deepEqual([...page.matchAll(/<section class="ll-c rm-lane" data-lane="([a-zA-Z]+)"><h3>([^<]+)<small>([^<]+)<\/small><\/h3>/g)].map((m) => m.slice(1)), [["now", "Now", "1 of 2"], ["next", "Next", "2"], ["later", "Later", "2"], ["notPlanned", "Not planned", "1"]]);
  // A task by its title, its reference whole in its title attribute, the way to its own page, and its project in its colour.
  assert.match(page, /<li class="rm-item" data-ref="github:acme\/api#3"><a class="ll-i" draggable="false" href="\/tasks\/github%3Aacme%2Fapi%233"><b title="github:acme\/api#3">Export limit per account<\/b><span><span class="wf-ptag wf-ptag--2">api<\/span>/);
  // A run of web#12 waits on a question: the card's mark, in an operator's words.
  assert.match(page, /<b title="github:acme\/web#12">Finish the browser tests<\/b><span><span class="wf-ptag wf-ptag--1">web<\/span><span class="mk mk--ask" role="img" aria-label="Asks you" title="Asks you">\?<\/span>/);
  assert.match(page, /pull request web#15<\/span>/, "web#21's open pull request, from web#15's closing link");
  // Move: the round button, its menu behind it, each button the list-move a drop sends.
  assert.match(page, /<details class="rm-move wl-move"><summary class="roundbtn" title="Move"><svg[^>]*><use href="#i-more"><\/use><\/svg><span class="sr">Move Export limit per account<\/span><\/summary><div class="tk__acts" data-board-menu>/);
  assert.match(page, /data-action="list-unpin"[^]*?value="github:acme\/api#3"/, "a pinned task's menu offers Unpin");
  // One no longer open is drawn fixed, with no Move: a move of it is refused. pi-dispatch keeps no title of it, so its reference stands.
  assert.match(page, /<li class="rm-item" data-ref="github:acme\/api#99" data-fixed><a class="ll-i"[^>]*><b title="github:acme\/api#99">api#99<\/b><span><span class="wf-ptag wf-ptag--2">api<\/span><span class="wf-tag">not open any more<\/span><\/span><\/a><\/li>/);
  // Not on the list: an open task no lane holds, with a button per lane, applied at once (data-board-menu).
  const rest = panelOf(page, "p-wlc-rest");
  assert.deepEqual([...rest.matchAll(/<summary>(?:<svg[^]*?<\/svg>)<span><b>([^<]+)<\/b><small>([^<]+)<\/small>/g)].map((m) => m.slice(1)), [["Not on the list", "2 tasks of these projects"], ["Every list", "2"], ["About this list", "its id, its goals, and Delete"]]);
  assert.match(rest, /<div data-board-menu data-list-noton>/);
  assert.match(rest, /value="github:acme\/web#30"><input type="hidden" name="lane" value="now">/);
  // About this list: its id and goals (an operator's), and Delete the list.
  assert.ok(rest.includes(`<p class="gps__goal">${esc(LAUNCH.goals.split("\n")[0])}</p>`), "an operator reads the goals, a line each");
  assert.match(rest, /<form class="act" data-action="list-delete" autocomplete="off"><input type="hidden" name="id" value="launch"><button class="btn btn--sm btn--danger"/);
  // Every list: a table, the one drawn whole marked, and how full each Now is.
  assert.match(rest, /<th scope="col">List<\/th><th scope="col">Projects<\/th><th scope="col" class="num">Now<\/th><th scope="col" aria-label="Notes"><\/th>/);
  assert.match(rest, /<td><a class="link" href="\/projects\/lists\?id=launch" aria-current="page"><b>Launch week<\/b><\/a> <span class="code">launch<\/span><\/td><td><span class="wf-ptag wf-ptag--1">web<\/span> <span class="wf-ptag wf-ptag--2">api<\/span><\/td><td class="num">1 of 2<\/td>/);
  assert.match(rest, /<b>Security fixes<\/b><\/a> <span class="code">security<\/span><\/td><td><span class="wf-ptag wf-ptag--2">api<\/span><\/td><td class="num">0<\/td>/, "a list of no limit says its count alone");
  // Who may move its tasks: the switch, the two settings, and one Change, which opens the list's form under it.
  const who = panelOf(page, "p-wlc-who");
  assert.match(who, new RegExp(`<details class="wl-open" id="${LIST_CHANGE_ID}"><summary class="link">Change<span class="sr"> the list</span></summary><form class="act wf-cardform" data-action="list-edit"`));
  assert.match(who, /<form class="act" data-action="list-edit" data-at-once autocomplete="off"><input type="hidden" name="id" value="launch"><input type="hidden" name="projectEdits" value="false" data-type="json"><button class="wf-sw wf-sw--on" type="submit" role="switch" aria-checked="true"/);
  assert.match(who, /<span>In Now at once<\/span><b>2<\/b>[^]*<span>Projects<\/span><b>web, api<\/b>/);
  // Its stored text, which holds the name and the goals, is never drawn as such.
  assert.ok(!page.includes(esc(JSON.stringify(LAUNCH))));
});

test("a task's title is read for an operator alone, and stands on no other reader's page (#1720)", async () => {
  const read = listsData().listBoard.read;
  assert.deepEqual([...listRefs(read)].sort(), [W(12), W(15), W(21), W(30), A(3), A(4), A(99)].concat(listRefs(read).filter((r) => ![W(12), W(15), W(21), W(30), A(3), A(4), A(99)].includes(r))).sort());
  const load = async (who, titles) => {
    const asked = [];
    const data = { listBoard: { id: "launch", read } };
    await loadListTitles({ fleet: { workTitles: async (items) => { asked.push(items); return titles; } } }, { data, who, askedOr: async (f) => f() });
    return { asked: asked.length, titles: data.listTitles };
  };
  const got = { titles: { [W(12)]: "Finish the browser tests", [A(3)]: "  " } };
  assert.deepEqual(await load({ role: "operator" }, got), { asked: 1, titles: { [W(12)]: "Finish the browser tests" } }, "an empty title is none");
  assert.deepEqual(await load({ role: "operator" }, { unreachable: true }), { asked: 1, titles: {} }, "a store that did not answer leaves the references");
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }]) assert.deepEqual(await load(who, got), { asked: 0, titles: undefined }, JSON.stringify(who));
  // Should a title be in the data all the same, no page but an operator's draws it, and an agent's copy does not carry it.
  for (const role of ["viewer", "agent"]) {
    const page = await drawLists({ role });
    for (const title of Object.values(LISTS_TITLES)) assert.ok(!page.includes(esc(title)), `${role}: ${title}`);
    assert.match(page, /<b title="github:acme\/web#12">web#12<\/b>/);
  }
  assert.equal(agentReadProjection(listsData()).listTitles, undefined);
});

test("a viewer's page: the same lists and lanes, no control, the goals shown to operators", async () => {
  const page = ruleOf(await drawLists({ role: "viewer" }));
  assert.match(page, /<h2>Launch week<\/h2>/, "a viewer reads a list's name");
  for (const control of [/data-action=/, /data-list-board/, /data-board-menu/, /data-ref=/, /data-lane=/]) assert.doesNotMatch(page, control);
  assert.ok(page.includes(esc(LIST_GOALS_HIDDEN)));
  assert.ok(!page.includes(esc(LAUNCH.goals.split("\n")[0])), "never the goals");
  assert.match(page, /pinned by a person/);
  // The mark of an item a run waits on, in the words of one who cannot answer it; no Move, no Not on the list, no Change.
  assert.match(page, /<span class="mk mk--ask" role="img" aria-label="Asks a person" title="Asks a person">\?<\/span>/);
  for (const part of ["wl-move", "data-list-noton", `id="${LIST_ADD_ID}"`, `href="#${LIST_ADD_ID}"`, `id="${LIST_CHANGE_ID}"`, `href="#${LIST_CHANGE_ID}"`, ">Delete the list<"]) assert.ok(!page.includes(part), part);
  assert.ok(panelOf(page, "p-wlc-who").includes(esc(LISTS_WORDS.whoOnElse)), "who may move its tasks is said to a viewer too");
  assert.match(page, /<span class="wf-sw wf-sw--on" role="img" aria-label="The projects&#39; own automations: on"><\/span>/, "its switch is no control of a viewer's");
});

test("an agent token's page: ids for names, no goals, no control, from its own copy of the data", async () => {
  const data = listsData();
  const copy = agentReadProjection(data);
  assert.equal(copy.centralLists.lists[0].list.name, null, "an agent's copy carries no list's name");
  assert.equal(copy.listBoard.read.list.goals, "", "nor its goals, only that it has some");
  assert.equal(copy.listBoard.read.text, undefined, "nor the declaration's stored text");
  assert.deepEqual(copy.listBoard.read.list.projects, ["web", "api"]);
  assert.deepEqual(copy.listBoard.read.current.roadmap.lanes.next, [A(3), W(15)]);
  assert.deepEqual(copy.listBoard.read.pins, { [A(3)]: "next" });
  assert.equal(copy.listBoard.read.facts.items.find((i) => i.ref === A(3)).project, "api");
  const page = ruleOf(await drawLists({ role: "agent" }));
  assert.ok(!page.includes("Launch week") && !page.includes("Security fixes"), "no name reaches the agent's page");
  assert.match(page, /<h2>launch<\/h2>/, "the list named by its id");
  assert.ok(!page.includes(esc(LAUNCH.goals.split("\n")[0])));
  assert.ok(page.includes(esc(LIST_GOALS_HIDDEN)));
  assert.doesNotMatch(page, /data-action=|data-list-board|data-board-menu/);
  // A read that did not answer is the unread word; a list that does not decode stays one.
  assert.deepEqual(agentLists({ unreadable: "timeout" }), { unreadable: "unread" });
  assert.deepEqual(agentLists({ lists: [{ id: "x", list: { corrupt: true } }] }).lists[0].list, { corrupt: true });
  assert.deepEqual(agentListBoard({ id: "x", read: { corrupt: "roadmap" } }), { id: "x", read: { corrupt: "roadmap" } });
});

test("a read-only console: an operator reads the goals and gets no control", async () => {
  const page = ruleOf(await drawLists({ readOnly: true }));
  assert.match(page, /This console takes no changes/);
  assert.doesNotMatch(page, /data-action=|data-list-board|data-board-menu/);
  assert.ok(page.includes(esc(LAUNCH.goals.split("\n")[0])));
});

test("no list yet: what a list is and how to declare one, in words for who reads it", async () => {
  const none = listsData({ lists: [], board: null });
  const operator = ruleOf(await drawLists({ data: none }));
  assert.match(operator, /No list yet/);
  assert.ok(operator.includes(esc(LISTS_EMPTY_WORDS.act)));
  assert.match(operator, /data-action="list-add"/, "and the form to declare one");
  assert.match(operator, /No list yet[^]*<section id="p-wlc-rest" data-panel><\/section>/, "and no rest of a list there is none of");
  assert.match(operator, /<section id="p-wlc-changed" data-panel><\/section>[^]*<section id="p-wlc-who" data-panel><\/section>/, "nor what changed or who may move items of no list");
  assert.ok(ruleOf(await drawLists({ data: none, readOnly: true })).includes(esc(LISTS_EMPTY_WORDS.readOnly)));
  const viewer = ruleOf(await drawLists({ data: none, role: "viewer" }));
  assert.ok(viewer.includes(esc(LISTS_EMPTY_WORDS.viewer)));
  assert.doesNotMatch(viewer, /data-action=/);
});

test("a project that left a list: noted on its row and over its lanes, with the day it went", async () => {
  const page = ruleOf(await drawLists());
  assert.match(page, /<td class="num">1 of 2<\/td><td>docs left it on 7 Oct<\/td>/);
  assert.match(page, /<p class="banner__t">docs left this list on 7 Oct<\/p><p class="banner__s">projects\.json no longer names it/);
  const kept = ruleOf(await drawLists({ data: listsData({ lists: [{ id: "launch", list: { ...LAUNCH, dropped: undefined } }], board: { ...listsContext().data.listBoard.read, list: { ...LAUNCH, dropped: undefined } } }) }));
  assert.doesNotMatch(kept, /docs left|left it|left this list/, "no note where no project went");
});

test("an address naming no list, a list that does not decode, and a Valkey that did not answer are said, never drawn empty", async () => {
  assert.match(ruleOf(await drawLists({ data: listsData({ board: { list: null }, id: "gone" }), query: "id=gone" })), /<h2>No such list<\/h2>[^]*<p class="wf-say"><span>No list <span class="code">gone<\/span> is declared\. <a class="link" href="\/projects\/lists">See every list<\/a>\./);
  const corrupt = ruleOf(await drawLists({ data: listsData({ lists: [{ id: "launch", list: { corrupt: true } }], board: { corrupt: "list" } }) }));
  assert.match(corrupt, /its stored declaration does not decode/);
  assert.match(corrupt, /data-action="list-delete"/, "an operator can delete it");
  const unread = ruleOf(await drawLists({ data: { snapshot: listsData().snapshot, now: LISTS_NOW, centralLists: { unreadable: "timeout" } } }));
  assert.match(unread, /did not answer the read of the lists; nothing is drawn rather than no list/);
  assert.doesNotMatch(unread, /No list yet/);
});

test("the change form holds what the list says, and an emptied goals or Now limit is sent as none", () => trapGlobalFetch(async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await drawLists(), { url: "/projects/lists" });
  const form = w.document.querySelector('form[data-action="list-edit"]');
  const goals = form.querySelector("textarea[name=goals]");
  assert.equal(goals.value, LAUNCH.goals, "prefilled with what the list says");
  assert.equal(form.querySelector("input[name=nowLimit][type=number]").value, "2");
  // Unchanged, it sends what the list says (its switch too: the box ticked, as the list lets its projects' jobs edit it).
  assert.equal(form.querySelector("input[name=projectEdits][type=checkbox]").checked, true);
  w.submit(form, form.querySelector("button[type=submit]"));
  assert.deepEqual(w.fetch.open("/api/act/list-edit/preview").body, { id: "launch", name: "Launch week", projects: "web, api", goals: LAUNCH.goals, nowLimit: "2", projectEdits: true });
  // Emptied, the hidden field before each sends "", which list-edit reads as none.
  const w2 = runConsoleScript(CONSOLE_SCRIPT, await drawLists(), { url: "/projects/lists" });
  const form2 = w2.document.querySelector('form[data-action="list-edit"]');
  form2.querySelector("textarea[name=goals]").value = "";
  form2.querySelector("input[name=nowLimit][type=number]").value = "";
  w2.submit(form2, form2.querySelector("button[type=submit]"));
  assert.deepEqual(w2.fetch.open("/api/act/list-edit/preview").body, { id: "launch", name: "Launch week", projects: "web, api", goals: "", nowLimit: "", projectEdits: true });
}));

test("issue #1346: the Add and Change forms send the switch as a ticked or unticked box, and a list whose switch is off says so on its row and in About this list", () => trapGlobalFetch(async () => {
  // The Add form: ticked by default, so a list is declared as it was before the switch; unticked sends false.
  const w = runConsoleScript(CONSOLE_SCRIPT, await drawLists(), { url: "/projects/lists" });
  const addForm = w.document.querySelector('form[data-action="list-add"]');
  const box = addForm.querySelector("input[name=projectEdits][type=checkbox]");
  assert.equal(box.checked, true);
  for (const [name, value] of [["id", "q1"], ["name", "Q1"], ["projects", "web"]]) addForm.querySelector(`input[name=${name}]`).value = value;
  box.checked = false;
  w.submit(addForm, addForm.querySelector("button[type=submit]"));
  assert.deepEqual(w.fetch.open("/api/act/list-add/preview").body, { id: "q1", name: "Q1", projects: "web", projectEdits: false });
  // A list whose switch is off: the Change form's box unticked, and ticking it sends true.
  const off = await drawLists({ data: listsData({ lists: [{ id: "launch", list: LAUNCH_OFF }], board: { ...listsContext().data.listBoard.read, list: LAUNCH_OFF, text: JSON.stringify(LAUNCH_OFF) } }) });
  const w2 = runConsoleScript(CONSOLE_SCRIPT, off, { url: "/projects/lists" });
  const edit = w2.document.querySelector('form[data-action="list-edit"]');
  const editBox = edit.querySelector("input[name=projectEdits][type=checkbox]");
  assert.equal(editBox.checked, false);
  w2.submit(edit, edit.querySelector("button[type=submit]"));
  assert.equal(w2.fetch.open("/api/act/list-edit/preview").body.projectEdits, false, "unchanged, it stays off");
  const page = ruleOf(off);
  assert.ok(page.includes(esc(LIST_PROJECT_EDITS_LABEL)) && page.includes(esc(LIST_PROJECT_EDITS_HINT)));
  assert.ok(page.includes(`<td>docs left it on 7 Oct; ${esc(LIST_PROJECT_EDITS_OFF_NOTE)}</td>`), "noted on its row, after the project that left");
  assert.ok(panelOf(page, "p-wlc-who").includes(esc(LISTS_WORDS.whoOff)), "Who may move its tasks says it");
  assert.match(panelOf(page, "p-wlc-who"), /name="projectEdits" value="true" data-type="json"><button class="wf-sw" type="submit" role="switch" aria-checked="false"/, "and its switch sends the other state");
  const on = ruleOf(await drawLists());
  assert.ok(!on.includes(esc(LIST_PROJECT_EDITS_OFF_NOTE)) && !on.includes(esc(LISTS_WORDS.whoOff)), "no note on a list whose switch is on");
  assert.ok(on.includes(`<small>${esc(LISTS_WORDS.whoOn)}</small>`));
  // A viewer and an agent's token read it too (a closed boolean, the agent's copy carries it), and get no box.
  const viewer = ruleOf(await drawLists({ role: "viewer", data: listsData({ lists: [{ id: "launch", list: LAUNCH_OFF }], board: { ...listsContext().data.listBoard.read, list: LAUNCH_OFF } }) }));
  assert.ok(viewer.includes(esc(LIST_PROJECT_EDITS_OFF_NOTE)));
  assert.doesNotMatch(viewer, /name="projectEdits"/);
  const copy = agentReadProjection(listsData({ lists: [{ id: "launch", list: LAUNCH_OFF }, { id: "q1", list: { id: "q1", name: "Q1", projects: ["web"], projectEdits: true } }], board: { ...listsContext().data.listBoard.read, list: LAUNCH_OFF } }));
  assert.equal(copy.centralLists.lists[0].list.projectEdits, false);
  assert.equal("projectEdits" in copy.centralLists.lists[1].list, false, "on is said by its absence, as stored");
  assert.equal(copy.listBoard.read.list.projectEdits, false);
  const agentPage = ruleOf(await drawLists({ role: "agent", data: listsData({ lists: [{ id: "launch", list: LAUNCH_OFF }], board: { ...listsContext().data.listBoard.read, list: LAUNCH_OFF } }) }));
  assert.ok(agentPage.includes(esc(LIST_PROJECT_EDITS_OFF_NOTE)));
}));

const boardOf = async (lanes) => ({ panels: (await pagePanels("projects-lists", listsContext(lanes))).filter((p) => LIST_BOARD_PANELS.includes(p.id)) });
const boardScript = (w) => w.document.head.querySelectorAll("script").some((s) => s.src === "/static/board.js");
const laneOrder = (doc, lane) => doc.querySelectorAll(`.rm-items[data-lane="${lane}"] li.rm-item`).map((li) => li.getAttribute("data-ref"));
const menuButton = (doc, ref, label) => doc.querySelectorAll("li.rm-item[data-ref]").find((li) => li.getAttribute("data-ref") === ref).querySelectorAll("[data-board-menu] button[type=submit]").find((b) => b.textContent.trim() === label);

test("a list's board moves at once, as a project's: list-move previewed and confirmed without the slot, drawn again from /api/roadmap/list-board, said with its Undo", () => trapGlobalFetch(async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await drawLists(), { url: "/projects/lists" });
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  assert.ok(boardScript(w), "the board's drag is loaded for an operator's list board");
  assert.ok(w.document.querySelector("[data-board-live]"), "the live region is in the page before the first move");
  const down = menuButton(w.document, A(3), "Down");
  w.submit(down.closest("form"), down);
  const preview = w.fetch.open("/api/act/list-move/preview");
  assert.deepEqual(preview.body, { list: "launch", ref: A(3), lane: "next", below: W(15) });
  assert.equal(slot.hidden, true, "no slot opens");
  await preview.answer(200, { ticket: "t-1", overNow: false, summary: [`Move ${A(3)} within Next on the list Launch week (launch)`] });
  const confirm = w.fetch.open("/api/act/list-move/confirm");
  assert.deepEqual(confirm.body, { ticket: "t-1" });
  const inverse = { action: "list-move", body: { list: "launch", ref: A(3), lane: "next", position: 0 } };
  await confirm.answer(200, { ok: true, change: { summary: `Moved ${A(3)} to Next on the list's lanes`, inverse } });
  const board = w.fetch.open("/api/roadmap/list-board?id=launch");
  assert.equal(board.method, "GET");
  await board.answer(200, await boardOf({ ...LISTS_BOARD_LANES, next: [W(15), A(3)] }));
  assert.deepEqual(laneOrder(w.document, "next"), [W(15), A(3)], "the board drawn again from the server's panels");
  assert.equal(w.location.reloads, 0, "never by a reload");
  const said = w.document.querySelector("[data-board-said]");
  assert.ok(shown(said));
  assert.equal(said.querySelector(".rm-moved__s").textContent, `Moved ${A(3)} to Next on the list's lanes, 2 of 2.`);
  // One click on Undo sends the inverse, a list-move, the same way.
  const undo = said.querySelector("[data-board-undo]");
  assert.ok(shown(undo));
  undo.dispatchEvent(new Event("click", { bubbles: true }));
  assert.deepEqual(w.fetch.open("/api/act/list-move/preview").body, inverse.body);
}));

test("Not on the list's buttons apply at once; a move past the list's Now limit opens the slot's preview first", () => trapGlobalFetch(async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await drawLists(), { url: "/projects/lists" });
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  const add = w.document.querySelectorAll("[data-list-noton] form[data-action=list-move]").find((f) => f.querySelector("input[name=ref]").getAttribute("value") === W(30) && f.querySelector("input[name=lane]").getAttribute("value") === "now");
  w.submit(add, add.querySelector("button"));
  const preview = w.fetch.open("/api/act/list-move/preview");
  assert.deepEqual(preview.body, { list: "launch", ref: W(30), lane: "now" });
  await preview.answer(200, { ticket: "t-2", overNow: true, summary: ["Move"], html: "<div class=\"confirm\"><p class=\"confirm__h\">Move it past the limit</p><button type=\"button\" data-confirm>Move</button></div>" });
  await w.fetch.open("/api/roadmap/list-board?id=launch").answer(200, await boardOf(LISTS_BOARD_LANES));
  assert.equal(slot.hidden, false, "the slot's own preview, first");
  assert.match(slot.innerHTML, /Move it past the limit/);
  assert.equal(w.fetch.calls.filter((c) => c.url.endsWith("/confirm")).length, 0, "nothing confirmed by itself");
}));

test("a viewer's and a read-only console's list page load no board script and make no live line", async () => {
  for (const [role, readOnly] of [["viewer", false], ["operator", true]]) {
    await trapGlobalFetch(async () => {
      const w = runConsoleScript(CONSOLE_SCRIPT, await drawLists({ role, readOnly }), { url: "/projects/lists" });
      assert.equal(boardScript(w), false, `${role}${readOnly ? ", read-only" : ""}`);
      assert.equal(w.document.querySelector("[data-board-live]"), null);
    });
  }
});

// ---- the fleet's Timeline ------------------------------------------------------------------------------------------

const DAY = 86_400_000;
const facts = (refs) => ({ at: "2026-10-08T14:00:00.000Z", cut: false, repos: [], items: refs.map((ref) => ({ ref, member: ref.slice(0, ref.indexOf("#")), kind: "issue", draft: false, updatedAt: LISTS_NOW - DAY, blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) });
const roadmapRead = (project, lanes, dependsOn = {}) => ({ current: { id: "0123456789abcdef", at: "2026-10-08T14:00:00.000Z", roadmap: { version: 1, project, lanes: { notPlanned: [], ...lanes }, why: {}, forecast: {}, dependsOn } }, proposal: null, pins: {}, last: null, log: [], facts: facts([...lanes.now, ...lanes.next, ...lanes.later]) });
const timelineData = (lists) => ({
  now: LISTS_NOW,
  snapshot: { projects: { projects: ["web", "api"].map((id) => ({ id, members: [`github:acme/${id}`], roadmap: { mode: "keep", nowLimit: 2, movesPerUpdate: 3, alone: [] } })) }, triggers: { triggers: [] }, parked: [] },
  roadmaps: { rows: [{ project: "web", read: roadmapRead("web", { now: [W(1)], next: [W(2)], later: [] }, { [W(2)]: [W(1)] }) }, { project: "api", read: roadmapRead("api", { now: [A(5)], next: [], later: [A(6)] }) }] },
  centralLists: { lists },
});
const LIST_LANES = { now: [A(5)], next: [W(2), W(1)], later: [W(77)], notPlanned: [{ ref: A(6), why: "x" }] };
const listRow = (name = "Launch week") => ({ id: "launch", list: { id: "launch", name, projects: ["web", "api"] }, current: { id: "fedcba9876543210", roadmap: { version: 1, list: "launch", lanes: LIST_LANES, why: {}, forecast: {}, dependsOn: {} } } });
const timelineOf = async (data, role = "operator") => {
  const parsed = parsePageQuery("projects-timeline", new URLSearchParams(""));
  return String((await renderPage("projects-timeline", { query: parsed.query, session: { name: "ops", role }, data: role === "agent" ? agentReadProjection(data) : data, readOnly: false, theme: null, maxStreams: 4 })).html);
};
/**
 * Issue #1363: every project's timeline as the server draws it (the WorkTimelineCalm card's chart): its bands in order, each
 * `{ words, list, y, rows }`, each row `{ ref, y, bar: [x, width], note }` in the band above it.
 */
function bandsOf(page) {
  const svg = /<svg class="gt" id="wtl-gt"[\s\S]*?<\/svg>/.exec(page)?.[0] ?? "";
  const bands = [...svg.matchAll(/<rect class="(gt-band(?: gt-band--list)?)" x="0" y="([\d.]+)"[^>]*\/><text class="gt-grp" x="10" y="[\d.]+">([^<]+)<\/text>(<text class="gt-kind"[^>]*>list<\/text>)?/g)].map((m) => ({ words: m[3], list: m[1].endsWith("--list") && m[4] !== undefined, y: Number(m[2]), rows: [] }));
  for (const m of svg.matchAll(/<g class="gt-row"><text class="gt-ref" x="10" y="([\d.]+)"><title>([^<]+)<\/title>[\s\S]*?<\/g>/g)) {
    const y = Number(m[1]);
    const bar = /<rect class="gt-b [^"]+" x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/.exec(m[0]);
    bands.filter((b) => b.y < y).at(-1).rows.push({ ref: m[2], y, bar: bar ? [Number(bar[1]), Number(bar[2])] : null, note: /<text class="gt-note[^"]*"[^>]*>([^<]+)<\/text>/.exec(m[0])?.[1] ?? null });
  }
  return { svg, bands };
}

test("the fleet's Timeline: each list a band of its own, its items as their projects' bars in the list's order, its arrows to its own items", async () => {
  const page = await timelineOf(timelineData([listRow()]));
  const { svg, bands } = bandsOf(page);
  assert.deepEqual(bands.map((b) => [b.words, b.list]), [["web", false], ["api", false], ["Launch week", true]], "the list's band under the projects', marked as a list");
  const list = bands[2].rows;
  assert.deepEqual(list.map((r) => r.ref), [A(5), W(2), W(1)], "Now, Next and Later in the list's order; Not planned is no bar");
  assert.deepEqual(list.map((r) => r.note), ["api, Now on the list", "web, Next on the list", "web, Next on the list"]);
  // Each is its project's bar: the same dates.
  for (const r of list) {
    const own = bands.find((b) => b.words === (r.ref.includes("/api#") ? "api" : "web")).rows.find((x) => x.ref === r.ref);
    assert.deepEqual(r.bar, own.bar, r.ref);
  }
  // What it waits on is an arrow within the list's band too: #2 waits on #1 in web's band and again in the list's.
  const ends = [...svg.matchAll(/<path class="gt-dep gt-dep--flow" d="M[\d.]+,[\d.]+ H[\d.]+ V([\d.]+) H[\d.]+"/g)].map((m) => Number(m[1]));
  const at = (band, ref) => band.rows.find((r) => r.ref === ref).y - 4;
  assert.deepEqual(ends.sort((a, b) => a - b), [at(bands[0], W(2)), at(bands[2], W(2))], "one arrow in web's band and one in the list's, each to its own row");
  // The table names each, and the item with no bar says why.
  assert.match(page, /aria-label="Every central list"/);
  assert.match(page, /<a class="link" href="\/projects\/lists\?id=launch">Launch week<\/a><\/td><td data-l="Item"><span class="code">github:acme\/web#77<\/span><\/td><td data-l="Project">-<\/td><td data-l="Lane on the list">Later<\/td><td data-l="Now">no bar: not on its project&#39;s Now, Next or Later<\/td>/);
  assert.match(page, /<b>The central lists, as a table<\/b><span>4 items<\/span>/);
  // An agent's copy of the lists names each by its id (`agentLists`), and so does the chart drawn from it.
  const data = timelineData([listRow()]);
  assert.equal(bandsOf(await timelineOf({ ...data, centralLists: agentLists(data.centralLists) })).bands[2].words, "launch");
});

test("the fleet's Timeline draws no list band for a list with no bar, one that does not decode, or none at all", async () => {
  assert.deepEqual(bandsOf(await timelineOf(timelineData([]))).bands.map((b) => b.words), ["web", "api"]);
  const empty = { ...listRow(), current: { id: null, roadmap: { version: 1, list: "launch", lanes: { now: [], next: [], later: [], notPlanned: [] } } } };
  const page = await timelineOf(timelineData([empty, { id: "bad", list: { corrupt: true } }]));
  assert.deepEqual(bandsOf(page).bands.map((b) => b.words), ["web", "api"]);
  assert.doesNotMatch(page, /Every central list/);
  assert.match(page, /The list bad did not decode, so it is not drawn\./, "a list that does not decode is named, never drawn as empty");
  // Lists that could not be read are said, never drawn as none.
  assert.match(await timelineOf({ ...timelineData([]), centralLists: { unreadable: "timeout" } }), /The central lists could not be read, so none is drawn\./);
});

test("with no project's bar drawn, the Timeline's empty state still names each list's items in its table", async () => {
  const page = await timelineOf({ ...timelineData([listRow()]), roadmaps: { rows: [] } });
  assert.match(page, /Nothing on a roadmap yet/);
  assert.match(page, /aria-label="Every central list"/, "an item with no bar is named, never left out");
  for (const ref of [A(5), W(2), W(1), W(77)]) assert.ok(page.includes(ref), ref);
});

test("a list's board drawn again asks for its list alone, whatever query the page's address carries", () => trapGlobalFetch(async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await drawLists(), { url: "/projects/lists?id=launch&view=x" });
  const down = menuButton(w.document, A(3), "Down");
  w.submit(down.closest("form"), down);
  await w.fetch.open("/api/act/list-move/preview").answer(200, { ticket: "t-1", overNow: false, summary: ["Move"] });
  await w.fetch.open("/api/act/list-move/confirm").answer(200, { ok: true, change: { summary: "Moved", inverse: { action: "list-move", body: { list: "launch", ref: A(3), lane: "next", position: 0 } } } });
  const board = w.fetch.open("/api/roadmap/list-board?id=launch");
  assert.equal(board.method, "GET", "the list's own id, never the page's query added to it");
}));

test("an item's marks stand under it as the lanes' tags, what holds it first: what it waits for, not open, pinned, its open pull request, a pull request (#1363)", async () => {
  const data = listsData();
  const read = data.listBoard.read;
  const ref = "github:acme/api#3";
  const items = read.facts.items.map((item) => (item.ref === ref ? { ...item, kind: "pr", draft: true } : item));
  const page = await drawLists({ data: { ...data, listBoard: { ...data.listBoard, read: { ...read, facts: { ...read.facts, items } } } } });
  const row = new RegExp(`<li class="rm-item"[^>]* data-ref="${ref}"[^]*?</li>`).exec(page)[0];
  assert.equal((row.match(/class="chip\b/g) ?? []).length, 0, "no chip: the card's lanes mark an item with tags");
  const tags = [...row.matchAll(/<span class="wf-tag"[^>]*>(?:<svg[^]*?<\/svg>)?([^<]+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(tags, ["after Finish the browser tests", "pinned by you", "draft pull request"]);
});

test("What changed: Undo on the newest line of an item that still stands where that change put it, a list-move back (#1363)", async () => {
  const panel = (doc) => panelOf(doc, "p-wlc-changed");
  const undos = (doc) => [...panel(doc).matchAll(/<form class="act" data-action="list-move" autocomplete="off">((?:<input [^>]+>)+)<button[^>]*>(?:<svg[^]*?<\/svg>)?Undo<\/button>/g)].map((m) => Object.fromEntries([...m[1].matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((f) => [f[1], f[2]])));
  // web#12 went Next to Now and stands in Now; web#21 was added to Later by a job and stands there: each newest line has its Undo,
  // the move back (off the lanes for an add). api#3 and web#15 were moved into Next together, one line whose row names api#3
  // alone: an Undo there would put api#3 back and leave web#15, so that line has none.
  const doc = await drawLists();
  assert.deepEqual(undos(doc), [
    { list: "launch", ref: W(12), lane: "next" },
    { list: "launch", ref: W(21), lane: "null" },
  ]);
  assert.match(panel(doc), /<span>2 tasks moved: Export limit per account into Next, Filter controls for exports into Next<small>by agent ops, <time[^]*?<\/time><\/small><\/span><\/a><\/li><\/ul>/, "the line of several tasks, and no Undo after it");
  // A job's change opens the run that made it, a person's the task: one way a line, and none inside another.
  assert.match(panel(doc), /<li><a href="\/run\?id=gh-5d1a2b"><svg[^]*?<\/svg><span>Exports page for the launch, into Later<small>by a job, <time/);
  assert.match(panel(doc), /<li><a href="\/tasks\/github%3Aacme%2Fweb%2312"><svg[^]*?<\/svg><span>Finish the browser tests, into Now<small>from Next, by ops, <time/);
  assert.doesNotMatch(panel(doc), /<a [^>]*>(?:(?!<\/a>)[^])*<a /, "no link inside a link");
  // web#12 moved again since (it stands in Next now): its line keeps no Undo, which would move it from where it is.
  const moved = listsData({ board: { ...listsContext({ ...LISTS_BOARD_LANES, now: [], next: [W(12), A(3), W(15)] }).data.listBoard.read } });
  assert.deepEqual(undos(await drawLists({ data: moved })).map((u) => u.ref), [W(21)]);
  // A viewer and a read-only console read the lines and no Undo.
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) {
    const doc = await drawLists(opts);
    assert.match(panel(doc), opts.role === "viewer" ? /web#12, into Now/ : /Finish the browser tests, into Now/);
    assert.deepEqual(undos(doc), [], JSON.stringify(opts));
  }
});

test("What changed: the lane a task left, and a change that did not happen told as none (#1720)", async () => {
  const row = (outcome, from = "next") => ({ at: "2026-10-08T14:00:00.000Z", outcome: "applied", kind: "agent-move", writer: { kind: "job", jobId: "gh-5d1a2b" }, changes: [{ ref: W(21), from, to: "now", kind: "into-now", outcome }] });
  const words = async (log) => {
    const board = listsContext().data.listBoard.read;
    return panelOf(await drawLists({ data: listsData({ board: { ...board, log } }) }), "p-wlc-changed").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  };
  assert.match(await words([row("applied")]), /Exports page for the launch, into Now from Next, by a job/);
  assert.match(await words([row("pinned")]), /Exports page for the launch, not moved into Now it is pinned, by a job/);
  assert.match(await words([row("clamped", null)]), /Exports page for the launch, not added to Now the update had moved as many as it may, by a job/);
  assert.match(await words([row("request")]), /Exports page for the launch, asked for Now waits for you, by a job/);
  // An older line says nothing of where the task is now: a person may have moved it since.
  const since = await words([{ at: "2026-10-08T15:00:00.000Z", outcome: "applied", kind: "person-move", ref: W(21), from: "next", to: "now", writer: { kind: "person", by: "ops" } }, row("pinned")]);
  assert.match(since, /into Now from Next, by ops[^]*not moved into Now it is pinned/);
  assert.doesNotMatch(since, /still in/);
  const to = (lane, from, outcome) => [{ ...row(outcome, from), changes: [{ ref: W(21), from, to: lane, kind: "next-later", outcome }] }];
  assert.match(await words(to("next", "next", "clamped")), /not moved within Next/);
  assert.match(await words(to(null, "next", "pinned")), /not taken off the list/);
  assert.match(await words(to(null, "next", "request")), /asked to leave the list/);
  for (const outcome of ["pinned", "clamped", "request", "proposed", "refused"]) assert.doesNotMatch(await words([row(outcome)]), /launch, into Now/, outcome);
});

test("only a reader who can move a task is told how (#1720)", async () => {
  const how = /Drag a task to move it/;
  assert.match(await drawLists(), how);
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) assert.doesNotMatch(await drawLists(opts), how, JSON.stringify(opts));
});

test("a move draws again the board, the table of every list and what changed: each a panel of the page (#1363)", async () => {
  assert.deepEqual(LIST_BOARD_PANELS, ["p-wlc-board", "p-wlc-changed", "p-wlc-rest"]);
  const page = await drawLists();
  for (const id of LIST_BOARD_PANELS) assert.ok(page.includes(`<section id="${id}" data-panel><div class="wf-card">`), id);
  // The table's Now is drawn from the board's lanes for the list drawn whole, so a move into Now is counted at once.
  const after = (await boardOf({ ...LISTS_BOARD_LANES, now: [W(12), A(3)], next: [W(15)] })).panels.find((p) => p.id === "p-wlc-rest").html;
  assert.match(after, /<td class="num">2 of 2<\/td>/);
});

test("a list of many long names keeps its page short: four tasks a lane, three changes, and its projects as a count (#1720)", async () => {
  const page = ruleOf(await drawLists({ data: listsLongData() }));
  assert.match(page, /<h2>The northwind checkout launch[^<]*<\/h2><span class="wf-card__end"><a class="link" href="#wl-all">All 12<\/a>/, "too many lists for a switch: the way to Every list");
  assert.ok(page.includes(`<details class="ways__d" id="${LIST_ALL_ID}"`));
  assert.match(panelOf(page, "p-wlc-who"), /<span>Projects<\/span><b>10<\/b>/);
  for (let n = 1; n <= 10; n += 1) assert.ok(panelOf(page, "p-wlc-rest").includes(`>northwind-checkout-platform-service-${n}</span>`), String(n));
  // The lane holds every row, so a drop names the row it lands above; the stylesheet shows the first four until the line is opened.
  const now = page.slice(page.indexOf('data-lane="now"'), page.indexOf('data-lane="next"'));
  assert.equal((now.match(/<li class="rm-item"/g) ?? []).length, 14);
  assert.match(now, new RegExp(`<details class="ll-more" data-keep="now"><summary class="cl-more"><span>${14 - LIST_LANE_SHOWN} more</span><span>Show fewer</span></summary></details>`));
  assert.ok(PULSE_CSS.includes(`.ll-c:not(:has(> .ll-more[open])) .rm-items > li:nth-child(n+${LIST_LANE_SHOWN + 1}) { display: none; }`), "the stylesheet hides from the row after the last one shown");
  const changed = panelOf(page, "p-wlc-changed");
  assert.equal((changed.slice(0, changed.indexOf('<details class="ll-older"')).match(/<li>/g) ?? []).length, LIST_CHANGES_SHOWN);
  assert.match(changed, new RegExp(`<summary class="cl-more">${10 - LIST_CHANGES_SHOWN} more</summary>`));
});

test("Pin and Unpin open their preview in the slot and wait for its Confirm: neither applies at once, as a move does (#1363)", () => trapGlobalFetch(async () => {
  const doc = await drawLists();
  for (const action of ["list-pin", "list-unpin"]) assert.doesNotMatch(doc, new RegExp(`data-action="${action}" data-at-once`), `${action} is no press that applies at once`);
  const w = runConsoleScript(CONSOLE_SCRIPT, doc, { url: "/projects/lists" });
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  for (const [ref, label, action] of [[W(12), "Pin", "list-pin"], [A(3), "Unpin", "list-unpin"]]) {
    const pin = menuButton(w.document, ref, label);
    w.submit(pin.closest("form"), pin);
    const preview = w.fetch.open(`/api/act/${action}/preview`);
    assert.deepEqual(preview.body, { list: "launch", ref });
    await preview.answer(200, { ticket: `t-${label}`, summary: [`${label} ${ref}`], html: `<div class="confirm"><p class="confirm__h">${label} ${ref}</p><button type="button" data-confirm>${label}</button></div>` });
    assert.equal(slot.hidden, false, `${label}: the slot's preview opens`);
    assert.ok(slot.innerHTML.includes(`${label} ${ref}`));
    assert.equal(w.fetch.calls.filter((c) => c.url.endsWith("/confirm")).length, 0, `${label}: nothing is confirmed until a person presses Confirm`);
    assert.equal(w.fetch.calls.filter((c) => c.url.includes("/api/roadmap/list-board")).length, 0, `${label}: and the board is not drawn again, as after a move`);
  }
}));
