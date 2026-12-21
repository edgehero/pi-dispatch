import { test } from "node:test";
import assert from "node:assert/strict";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { CONFIRM_SLOT_ID } from "../src/console/confirm-view.mjs";
import { LIST_BOARD_PANELS, lookupRoute } from "../src/console/server.mjs";
import { agentListBoard, agentLists, agentReadProjection } from "../src/agent-read.mjs";
import { LISTS_EMPTY_WORDS, LIST_GOALS_HIDDEN, LIST_PROJECT_EDITS_HINT, LIST_PROJECT_EDITS_LABEL, LIST_PROJECT_EDITS_OFF_NOTE } from "../src/console/panels/lists.mjs";
import { html } from "../src/console/html.mjs";
import { LAUNCH, LAUNCH_OFF, LISTS_BOARD_LANES, LISTS_NOW, drawLists, listsContext, listsData } from "./helpers/list-goldens.mjs";
import { Event, runConsoleScript, shown, trapGlobalFetch } from "./helpers/script-dom.mjs";

// Central lists, the console half: Projects > Lists (`/projects/lists`) for each role, its empty state, the note of a
// project that left a list, the board moved through the console's own script, and the fleet Timeline's list rows.

const W = (n) => `github:acme/web#${n}`;
const A = (n) => `github:acme/api#${n}`;
const esc = (text) => String(html`${text}`);
const ruleOf = (doc) => doc.slice(doc.indexOf('<main id="main"'), doc.indexOf("</main>"));

test("the Lists tab answers at /projects/lists, a tab of Projects, its query a list id or nothing", () => {
  assert.equal(lookupRoute("GET", "/projects/lists").route.page, "projects-lists");
  assert.deepEqual(parsePageQuery("projects-lists", new URLSearchParams("")).query, {});
  assert.deepEqual(parsePageQuery("projects-lists", new URLSearchParams("id=launch")).query, { id: "launch" });
  for (const bad of ["id=Launch", "id=a:b", `id=${"a".repeat(33)}`, "id=-x"]) assert.match(parsePageQuery("projects-lists", new URLSearchParams(bad)).refusal, /^id must be a list id/, bad);
  assert.match(parsePageQuery("projects-lists", new URLSearchParams("project=web")).refusal, /takes only id/);
});

test("an operator's page: every list, the chosen one's board with its Move menus and drag, its forms, and its goals", async () => {
  const page = ruleOf(await drawLists());
  assert.match(page, /<a href="\/projects\/lists" aria-current="page">Lists<\/a>/, "Lists is the current tab of Projects");
  assert.match(page, /aria-current="page">Launch week<\/a>/, "the list drawn whole is marked in the index");
  assert.match(page, /<h2>Launch week<\/h2>/);
  assert.match(page, /data-list-board="launch"/, "the board names its list, for the drag");
  assert.match(page, /data-action="list-add"/);
  assert.match(page, /data-action="list-edit"/);
  assert.match(page, /<form class="act" data-action="list-delete" autocomplete="off"><input type="hidden" name="id" value="launch"><button class="btn btn--sm btn--danger"/);
  assert.match(page, /data-action="list-move"/);
  assert.match(page, /data-action="list-unpin"[^]*?value="github:acme\/api#3"/, "a pinned item's fold offers Unpin");
  assert.ok(page.includes(esc(LAUNCH.goals.split("\n")[0])), "an operator reads the goals");
  // Each item by its project and its short reference, whole in its title; no title of the issue.
  assert.match(page, /<span class="ptag">api<\/span><span class="code" title="github:acme\/api#3">api#3<\/span>/);
  assert.match(page, /blocked by web#12/);
  // An item no longer open is drawn fixed, with no Move: a move of it is refused.
  assert.match(page, /<li class="rm-item" data-ref="github:acme\/api#99" data-fixed>/);
  assert.doesNotMatch(page, /data-action="list-move"[^>]*><input type="hidden" name="list" value="launch"><input type="hidden" name="ref" value="github:acme\/api#99">/);
  // Not on the list: an open item no lane holds, with a button per lane, applied at once (data-board-menu).
  assert.match(page, /Not on the list <span class="muted">2<\/span>/);
  assert.match(page, /<div class="rm-add" data-board-menu>/);
  assert.match(page, /value="github:acme\/web#30"><input type="hidden" name="lane" value="now">/);
  // What changed, from the list's log: a person's move, a job's and an agent's.
  assert.match(page, /ops: <span class="code" title="github:acme\/web#12">web#12<\/span> Next to Now/);
  assert.match(page, /a job, run <a class="link code" href="\/run\?id=gh-5d1a2b">gh-5d1a2b<\/a>/);
  // Its stored text, which holds the name and the goals, is never drawn as such.
  assert.ok(!page.includes(esc(JSON.stringify(LAUNCH))));
});

test("a viewer's page: the same lists and lanes, no control, the goals shown to operators", async () => {
  const page = ruleOf(await drawLists({ role: "viewer" }));
  assert.match(page, /<h2>Launch week<\/h2>/, "a viewer reads a list's name");
  assert.match(page, /As a viewer/);
  for (const control of [/data-action=/, /data-list-board/, /data-board-menu/, /data-ref=/, /data-lane=/]) assert.doesNotMatch(page, control);
  assert.ok(page.includes(esc(LIST_GOALS_HIDDEN)));
  assert.ok(!page.includes(esc(LAUNCH.goals.split("\n")[0])), "never the goals");
  assert.match(page, /pinned by a person/);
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
  assert.doesNotMatch(operator, /id="p-list-lanes" data-panel><div/, "no board is drawn");
  assert.ok(ruleOf(await drawLists({ data: none, readOnly: true })).includes(esc(LISTS_EMPTY_WORDS.readOnly)));
  const viewer = ruleOf(await drawLists({ data: none, role: "viewer" }));
  assert.ok(viewer.includes(esc(LISTS_EMPTY_WORDS.viewer)));
  assert.doesNotMatch(viewer, /data-action=/);
});

test("a project that left a list: noted on its row and over its lanes, with the day it went", async () => {
  const page = ruleOf(await drawLists());
  assert.match(page, /<span class="chip tone-attention">docs left<\/span>/);
  assert.match(page, /<p class="banner__t">docs left on <time datetime="2026-10-07T[^"]+" data-time="exact">2026-10-07 \d\d:\d\d UTC<\/time><\/p><p class="banner__s">projects\.json no longer names docs/);
  const kept = ruleOf(await drawLists({ data: listsData({ lists: [{ id: "launch", list: { ...LAUNCH, dropped: undefined } }], board: { ...listsContext().data.listBoard.read, list: { ...LAUNCH, dropped: undefined } } }) }));
  assert.doesNotMatch(kept, /left on|docs left/, "no note where no project went");
});

test("an address naming no list, a list that does not decode, and a Valkey that did not answer are said, never drawn empty", async () => {
  assert.match(ruleOf(await drawLists({ data: listsData({ board: { list: null }, id: "gone" }), query: "id=gone" })), /No list gone is declared/);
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
  assert.ok(page.includes(`<span class="muted ls-note">${esc(LIST_PROJECT_EDITS_OFF_NOTE)}</span>`), "noted on its row");
  assert.match(page, /<dt>Its projects&#39;? jobs and residents<\/dt><dd><span class="muted">may not move or pin its items/);
  const on = ruleOf(await drawLists());
  assert.ok(!on.includes(esc(LIST_PROJECT_EDITS_OFF_NOTE)), "no note on a list whose switch is on");
  assert.match(on, /<dt>Its projects&#39;? jobs and residents<\/dt><dd>may move and pin its items<\/dd>/);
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
  const add = w.document.querySelectorAll(".rm-notin form[data-action=list-move]").find((f) => f.querySelector("input[name=ref]").getAttribute("value") === W(30) && f.querySelector("input[name=lane]").getAttribute("value") === "now");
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
 * Issue #1363: every project's timeline as the server draws it (the WorkTimeline card's chart): its bands in order, each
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

test("an item shows two chips, what holds it first, and the rest after them in words (#1325)", async () => {
  const data = listsData();
  const read = data.listBoard.read;
  const ref = "github:acme/api#3";
  const items = read.facts.items.map((item) => (item.ref === ref ? { ...item, kind: "pr", draft: true } : item));
  const page = await drawLists({ data: { ...data, listBoard: { ...data.listBoard, read: { ...read, facts: { ...read.facts, items } } } } });
  const row = new RegExp(`<li class="rm-item"[^>]* data-ref="${ref}"[^]*?</li>`).exec(page)[0];
  assert.equal((row.match(/class="chip\b/g) ?? []).length, 2);
  assert.match(row.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "), /blocked by #?\S*12 pinned by you pull request · draft/);
});
