import assert from "node:assert/strict";
import { test } from "node:test";
import { dataQueryOf, pagePanels, pageQueryString, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { NEW_TASK_WORDS } from "../src/console/panels/new-task.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { needsCountOf, needsOf } from "../src/console/panels/overview.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { ASK, NEW_TASK_DRAW, NEW_TASK_GOALS, NEW_TASK_MANY, NEW_TASK_MERGES, drawNewTask, newTaskData } from "./helpers/new-task-goldens.mjs";
import { renderPanelStates } from "./helpers/panel-goldens.mjs";
import { Event, fakeStorage, runConsoleScript } from "./helpers/script-dom.mjs";
import { FOLLOWED, TASKS_NOW, tasksSnapshot } from "./helpers/task-goldens.mjs";

// New task's page and its part of the browser script (issue #1358, REQ-NEW-TASK): the address it takes, who is shown a way to
// it, the words kept in the tab, and that nothing it says was made unless a worker said so. The pictures are the goldens'.

const q = (qs) => parsePageQuery("task-new", new URLSearchParams(qs));
const settle = () => new Promise((resolve) => setImmediate(resolve));
/** A page as a tab has it: its script over it, at its address, with the tab's own storage. */
const open = (markup, url = "/tasks/new?project=web", opts = {}) => runConsoleScript(CONSOLE_SCRIPT, markup, { url, ...opts });
const typed = (world, name, value) => {
  const el = world.document.querySelector(`form[data-new-task] [name="${name}"]`);
  world.type(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const valueOf = (world, name) => world.document.querySelector(`form[data-new-task] [name="${name}"]`).value;
const key = (world, k, over = {}) => world.document.dispatchEvent(new Event("keydown", { key: k, bubbles: true, ...over }));

test("the address takes a project, a repository, an automation by its row, the goal tab and an ask, each by its own rule and never echoed", () => {
  const all = q("project=web&repository=github:acme/web&automation=2&goal=1&ask=0123456789abcdef");
  assert.deepEqual(all.query, { project: "web", repository: "github:acme/web", automation: 1, goal: true, ask: "0123456789abcdef" });
  assert.equal(pageQueryString("task-new", all.query), "project=web&repository=github%3Aacme%2Fweb&ask=0123456789abcdef&automation=2&goal=1");
  assert.deepEqual(q("").query, {});
  for (const bad of ["project=<b>", "repository=web", "automation=0", "automation=x", "goal=yes", "ask=1", "title=x", "project=a&project=b"]) {
    const r = q(bad);
    assert.ok(typeof r.refusal === "string" && !r.refusal.includes("<b>"), bad);
  }
  assert.equal(dataQueryOf("task-new", all.query), all.query, "each form is its own read");
});

test("the way to it is an operator's on a console that takes changes, and no one else's", async () => {
  const operator = await drawNewTask({ query: "project=web" });
  assert.equal([...operator.matchAll(/data-new-task-key/g)].length, 1);
  const states = await renderPanelStates();
  for (const [name, page] of Object.entries(states)) {
    // The read-only page's own Reload, in its live note, goes to itself.
    const ways = /href="\/tasks\/new[^>]*>(?!Reload<)|data-action="task-create"|data-new-task-from|data-new-task-key/.test(page);
    if (name.endsWith(".viewer") || /read-only/.test(name)) assert.equal(ways, false, `${name}: no way to New task is drawn`);
  }
  assert.ok((await drawNewTask({ readOnly: true })).includes(NEW_TASK_WORDS.readOnlyTitle));
});

test("the form names every thing it would make, and nothing on it is a place or an automation that is not there", async () => {
  const page = await drawNewTask({ query: "project=billing&automation=4", triggers: NEW_TASK_MANY });
  const form = /<form [^>]*data-new-task[^]*?<\/form>/.exec(page)[0];
  assert.match(form, /name="project" value="billing"/);
  assert.match(form, /name="repository" value="github:acme\/billing"/);
  assert.match(form, /name="automation" value="3" data-type="int"/);
  assert.match(form, /name="digest" value="[a-f0-9]{64}"/);
  // The two that are left out are named with why, and are no choice in the list.
  const list = /<select[^>]*data-new-task-go="automation"[^]*?<\/select>/.exec(form)[0];
  assert.deepEqual([...list.matchAll(/value="(\d+)"/g)].map((m) => m[1]), ["1", "3"]);
  for (const query of ["project=gone", "project=billing&repository=github%3Aacme%2Fgone"]) assert.ok(!(await drawNewTask({ query })).includes('data-action="task-create"'), `${query}: pick again, with no form`);
});

test("what became of it is said only as far as a worker said it", async () => {
  const of = async (over) => /id="p-wntc-steps" data-panel>([^]*?)<\/section>/.exec(await drawNewTask({ query: "ask=0123456789abcdef", asked: { ...ASK, ...over } }))[1];
  const old = (ms) => new Date(Date.parse(ASK.at) - ms).toISOString();
  assert.match(await of({ state: "pending" }), /or nothing is made/);
  // The read ends an ask that is over, by Valkey's clock: the page draws what it was read as, whatever this machine's own says.
  assert.match(await of({ state: "pending", at: old(10 * 60_000) }), /Waiting for a machine/);
  assert.match(await of({ state: "expired", at: old(10 * 60_000) }), /No machine took it[^]*Nothing was made/);
  const lost = await of({ state: "unknown", why: "host-stopped", host: "mini1", at: old(10 * 60_000), takenAt: old(9 * 60_000) });
  assert.match(lost, /Not known whether GitHub made it[^]*mini1 stopped before it said/);
  assert.ok(!/Nothing was made/.test(lost), "a worker that stopped while it asked may have made it");
  const hostile = await of({ state: "refused", why: "forge-refused", status: 403, host: "<img src=x>" });
  assert.ok(!hostile.includes("<img"), "a host's name is text");
});

test("the stream draws the same panel as the page: its load names no role, and a viewer's or an agent's reads nothing of it", async () => {
  const asked = { ...ASK, state: "started", ref: "github:acme/web#530", jobId: "gh-console-task-0123456789abcdef" };
  for (const opts of [{ query: "project=web" }, { query: "ask=0123456789abcdef", asked }]) {
    const panel = async (who) => {
      const { query, data } = await newTaskData({ ...opts, ...(who && { who }) });
      return { data, html: (await pagePanels("task-new", { query, session: { name: "ops", role: "operator" }, data, readOnly: false })).find((p) => p.id === "p-wntc-steps").html };
    };
    const page = await panel(null);
    assert.ok(page.html.length > 200);
    assert.equal((await panel({ readOnly: false, live: true })).html, page.html);
    for (const role of ["viewer", "agent"]) assert.equal((await panel({ role, readOnly: false, live: true })).data.newTask, null, role);
    // A read may write that an ask is over, so a read-only console makes none.
    assert.equal((await panel({ role: "operator", readOnly: true })).data.newTask.asked, undefined);
  }
});

test("a read that failed is said where it is missed, and the page is not live over it; the board it no longer draws is no part of that", async () => {
  const { query, data } = await newTaskData({ query: "project=web", goals: NEW_TASK_GOALS });
  assert.equal(dataUnread(data, "task-new", "operator"), false);
  const none = { ...data, goals: { unreadable: "timeout" } };
  assert.equal(dataUnread(none, "task-new", "operator"), true);
  const page = String((await renderPage("task-new", { query, session: { name: "ops", role: "operator" }, data: none, readOnly: false, theme: null, flash: null, maxStreams: 4 })).html);
  assert.ok(page.includes(NEW_TASK_WORDS.goalsUnread) && !page.includes('name="goal"'), "the line says so and offers nothing to pick");
  for (const over of [{ goal: { unread: true } }, { goal: { planUnread: true } }, { goal: { drafted: { unreadable: "timeout" } } }, { newTask: null }]) assert.equal(dataUnread({ ...data, ...over }, "task-new", "operator"), true, JSON.stringify(over));
  assert.equal(dataUnread({ ...data, needsUnread: true, snapshot: { ...data.snapshot, work: { read: "part" } } }, "task-new", "operator"), false);
  assert.equal(dataUnread({ ...none, newTask: null }, "task-new", "viewer"), false, "a viewer's page has none of it");
});

test("the words are kept in the tab while they are written, drawn back on the next page, and gone once the issue is there", async () => {
  const form = await drawNewTask({ query: "project=web" });
  const tab = fakeStorage();
  const one = open(form, undefined, { sessionStorage: tab });
  assert.equal(one.document.activeElement?.getAttribute("name"), "body", "the first thing to write");
  typed(one, "body", "The button\nis clicked twice");
  typed(one, "title", "Show it is busy");
  typed(one, "maxTurns", "12");
  const start = one.document.querySelector('[name="start"]');
  start.checked = false;
  start.dispatchEvent(new Event("input", { bubbles: true }));
  const two = open(form, undefined, { sessionStorage: tab });
  assert.deepEqual([valueOf(two, "body"), valueOf(two, "title"), valueOf(two, "maxTurns"), two.document.querySelector('[name="start"]').checked], ["The button\nis clicked twice", "Show it is busy", "12", false]);
  // Nothing of them is in an address, and another tab has none.
  assert.deepEqual(two.location.assigned, []);
  assert.equal(valueOf(open(form), "title"), "");
  for (const [state, kept] of [["refused", true], ["unknown", true], ["expired", true], ["pending", true], ["started", false], ["opened", false], ["unstarted", false]]) {
    const t = fakeStorage();
    t.setItem("pd-new-task", tab.getItem("pd-new-task"));
    open(await drawNewTask({ query: "ask=0123456789abcdef", asked: { ...ASK, state, ref: "github:acme/web#530", why: "no-answer", at: new Date(Date.parse(ASK.at)).toISOString(), settledAt: ASK.at } }), "/tasks/new?ask=0123456789abcdef", { sessionStorage: t });
    assert.equal(t.getItem("pd-new-task") !== null, kept, state);
  }
});

test("the words are the person's who wrote them: another who signs in on the tab never sees them, nor does anyone after a sign-out", async () => {
  const form = await drawNewTask({ query: "project=web" });
  const tab = fakeStorage();
  tab.setItem("pd-new-task", JSON.stringify({ person: "someone.operator", fields: { title: "Their words" } }));
  const world = open(form, undefined, { sessionStorage: tab });
  assert.deepEqual([valueOf(world, "title"), tab.getItem("pd-new-task")], ["", null]);
  for (const broken of ["{", "1", '{"person":"ops.operator"}', '{"person":"ops.operator","fields":{"title":{"x":1}}}']) {
    const t = fakeStorage();
    t.setItem("pd-new-task", broken);
    assert.equal(valueOf(open(form, undefined, { sessionStorage: t }), "title"), "", broken);
  }
  // A browser that keeps nothing for the tab still has a form that works.
  const none = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => { throw new Error("denied"); } };
  typed(open(form, undefined, { sessionStorage: none }), "title", "x");
});

test("another project or automation takes the words along and leaves the options, which were the automation's", async () => {
  const page = await drawNewTask({ query: "project=billing", triggers: NEW_TASK_MANY });
  const tab = fakeStorage();
  const world = open(page, "/tasks/new?project=billing", { sessionStorage: tab });
  typed(world, "title", "Same words");
  typed(world, "model", "openai/gpt-x");
  const pick = (go, value) => {
    const list = world.document.querySelector(`[data-new-task-go="${go}"]`);
    list.value = value;
    list.dispatchEvent(new Event("change", { bubbles: true }));
    return world.location.assigned.at(-1);
  };
  assert.equal(pick("automation", "3"), "/tasks/new?project=billing&repository=github%3Aacme%2Fbilling&automation=4");
  assert.equal(pick("repository", "gitlab:acme/billing-ui"), "/tasks/new?project=billing&repository=gitlab%3Aacme%2Fbilling-ui");
  assert.equal(pick("project", "web"), "/tasks/new?project=web");
  assert.deepEqual(JSON.parse(tab.getItem("pd-new-task")).fields, { title: "Same words" });
});

test("Create task and Only open the issue each send only what their own button says, and a kept ask is followed to its page", async () => {
  const form = await drawNewTask({ query: "project=web" });
  const sent = [];
  let answer = { status: 200, body: { ticket: "t".repeat(43), html: '<div class="confirm"><button type="button" data-confirm>Create task</button></div>', confirmLabel: "Create task for up to $2.00" } };
  const fetch = (url, opts) => {
    sent.push([String(url), JSON.parse(opts.body)]);
    const a = answer;
    return Promise.resolve({ status: a.status, ok: a.status === 200, json: () => Promise.resolve(a.body), headers: { get: () => null } });
  };
  const sessionStorage = fakeStorage();
  const world = open(form, undefined, { fetch, sessionStorage });
  typed(world, "title", "Show it is busy");
  const el = world.document.querySelector("form[data-new-task]");
  const [only, create] = ["Only open the issue", "Create task"].map((label) => el.querySelectorAll("button[type=submit]").find((b) => b.textContent.includes(label)));
  world.submit(el, create);
  await settle();
  assert.equal(sent[0][0], "/api/act/task-create/preview");
  assert.deepEqual([sent[0][1].project, sent[0][1].repository, sent[0][1].automation, sent[0][1].title, sent[0][1].start, sent[0][1].only], ["web", "github:acme/web", 1, "Show it is busy", true, undefined]);
  const second = open(form, undefined, { fetch });
  typed(second, "title", "Show it is busy");
  const again = second.document.querySelector("form[data-new-task]");
  second.submit(again, again.querySelectorAll("button[type=submit]").find((b) => b.textContent.includes("Only open the issue")));
  await settle();
  assert.equal(sent[1][1].only, "open");
  assert.ok(only);
  // The confirm's answer names the ask, and the browser goes to what became of it.
  answer = { status: 200, body: { ok: true, taskAsk: "0123456789abcdef", html: "", change: { summary: "x" } } };
  world.document.querySelector("[data-confirm]").dispatchEvent(new Event("click", { bubbles: true }));
  for (let i = 0; i < 4; i += 1) await settle();
  assert.equal(sent.at(-1)[0], "/api/act/task-create/confirm");
  assert.deepEqual(world.location.assigned, ["/tasks/new?ask=0123456789abcdef"]);
  // And lands there as a page read again does: what was done in view, its title holding the focus, once.
  const page = await NEW_TASK_DRAW["task-new-pending.operator"]();
  const focus = (w) => w.document.activeElement.classList?.contains("banner__t") === true;
  const landed = open(page, "/tasks/new?ask=0123456789abcdef", { sessionStorage });
  assert.deepEqual([focus(landed), landed.document.activeElement.textContent, landed.document.scrolls.length], [true, "Asked a machine to open an issue on github:acme/web and start its run", 1]);
  assert.equal(focus(open(page, "/tasks/new?ask=0123456789abcdef", { sessionStorage })), false, "not where a person reads it again themselves");
  sessionStorage.setItem("pd-lands-at", "/tasks/new?ask=0123456789abcdef");
  assert.equal(focus(open(page, "/tasks/new?ask=fedcba9876543210", { sessionStorage })), false, "nor at another address");
  assert.equal(sessionStorage.getItem("pd-lands-at"), null);
});

test("N opens it from any page, never while a person types or confirms; Escape closes a preview and leaves the page; Cancel gives the words up", async () => {
  const states = await renderPanelStates();
  const board = states["tasks-in-review.operator"] ?? Object.entries(states).find(([k]) => k.startsWith("tasks") && k.endsWith(".operator"))[1];
  const world = open(board, "/tasks");
  key(world, "n", { ctrlKey: true });
  key(world, "x");
  const search = world.document.querySelector("input");
  search.focus();
  key(world, "n");
  assert.deepEqual(world.location.assigned, []);
  search.blur?.();
  world.document.activeElement = null;
  key(world, "n");
  assert.deepEqual(world.location.assigned, ["/tasks/new"]);
  const viewer = open(states["tasks.viewer"] ?? Object.entries(states).find(([k]) => k.startsWith("tasks") && k.endsWith(".viewer"))[1], "/tasks");
  key(viewer, "n");
  assert.deepEqual(viewer.location.assigned, [], "a viewer's page has no such key");

  const form = await drawNewTask({ query: "project=web" });
  const tab = fakeStorage();
  const dlg = open(form, undefined, { sessionStorage: tab });
  typed(dlg, "title", "Kept");
  // An open preview is what Escape closes. New task is a page (issue #1707), so a second one goes nowhere and loses nothing.
  const slot = dlg.document.querySelector("#confirm-slot");
  dlg.submit(dlg.document.querySelector("form[data-new-task]"));
  assert.equal(slot.hidden, false);
  key(dlg, "Escape");
  assert.deepEqual([slot.hidden, dlg.location.assigned], [true, []]);
  key(dlg, "Escape");
  assert.deepEqual([dlg.location.assigned, JSON.parse(tab.getItem("pd-new-task")).fields.title], [[], "Kept"]);
  dlg.document.querySelector("[data-new-task-drop]").dispatchEvent(new Event("click", { bubbles: true }));
  assert.equal(tab.getItem("pd-new-task"), null);
});

test("Home's composer takes the sentence and its project to New task, and its chips start one", async () => {
  const states = await renderPanelStates();
  const [, home] = Object.entries(states).find(([k, page]) => k.endsWith(".operator") && page.includes("data-new-task-from"));
  const tab = fakeStorage();
  const world = open(home, "/", { sessionStorage: tab });
  const form = world.document.querySelector("form[data-new-task-from]");
  const box = form.querySelector("[data-nt-said]");
  world.document.querySelector("[data-new-task-words]").dispatchEvent(new Event("click", { bubbles: true }));
  assert.equal(box.value, "Fix a bug: ");
  box.value = "Fix a bug: the button";
  const project = form.querySelector('select[name="project"]');
  world.submit(form);
  assert.deepEqual(world.location.assigned, [`/tasks/new${project ? `?project=${project.value}` : ""}`]);
  assert.deepEqual(JSON.parse(tab.getItem("pd-new-task")).fields, { body: "Fix a bug: the button" }, "the sentence is in the tab, never in the address");
});

// ---- what the form says follows what is chosen on it --------------------------------------------------------------------------

/** The form's readings (`data-nt-when`) that a person sees, by the name of the choice each is for. */
const seen = (world) => [...new Set(world.document.querySelectorAll("form[data-new-task] [data-nt-when]").filter((el) => el.hidden !== true).map((el) => el.getAttribute("data-nt-when")))].sort();
const stepsSeen = (world) => world.document.querySelectorAll("#p-wntc-steps ol.nt-s").filter((el) => el.hidden !== true).map((el) => el.textContent).join(" ");

test("Let pi start right away taken off changes the steps and the cost at once, and stays so when the stream draws the steps anew", async () => {
  const form = await drawNewTask({ query: "project=web" });
  const world = open(form);
  assert.deepEqual(seen(world), ["start"]);
  assert.match(stepsSeen(world), /with the label pi:frontend[^]*frontend-fix \(Trigger 2\) starts/);
  const box = world.document.querySelector('[name="start"]');
  box.checked = false;
  box.dispatchEvent(new Event("input", { bubbles: true }));
  assert.deepEqual(seen(world), ["open"], "no cost line either: it is one of what start says");
  assert.match(stepsSeen(world), /with no label[^]*Nothing starts/);
  assert.ok(!/frontend-fix/.test(stepsSeen(world)));
  // A draft drawn back with the box off says the same from the start.
  const tab = fakeStorage();
  tab.setItem("pd-new-task", JSON.stringify({ person: "ops.operator", fields: { title: "x", start: false } }));
  assert.deepEqual(seen(open(form, undefined, { sessionStorage: tab })), ["open"]);
  // With no script the form is as it was drawn, and the other reading is said beside it.
  assert.match(/<noscript>([^]*?)<\/noscript>/.exec(form)[1], /With Let pi start right away taken off[^]*nothing starts/);
});

test("who merges is what the automation allows, until an option of the task's own takes it away", async () => {
  const of = (automation) => drawNewTask({ query: `project=web&automation=${automation}`, triggers: NEW_TASK_MERGES });
  const GATE = "pi-dispatch may merge itonce the checks and its merge grant allow it";
  const SELF = "pi may merge itthrough the forge's checks";
  for (const [automation, words, other] of [[1, GATE, SELF], [2, SELF, GATE]]) {
    const world = open(await of(automation));
    const text = () => world.document.querySelectorAll("#p-wntc-steps [data-nt-when=plain], #p-wntc-steps [data-nt-when=own]").filter((el) => el.hidden !== true).map((el) => el.querySelectorAll("li").at(-1).textContent).join(" ");
    assert.equal(text(), words, "what it allows, and not that merging stays yours");
    assert.ok(!text().includes(other));
    typed(world, "maxTurns", "40");
    assert.equal(text(), "You merge itit has a value of its own");
    // The automation's own value is no option, and an empty one is none.
    typed(world, "maxTurns", "");
    typed(world, "flow", automation === 1 ? "gate-fix" : "self-fix");
    assert.equal(text(), words);
  }
  assert.match(await of(1), /With a value of its own a task gets no follow-ups, and its merge is yours\./, "said beside each option, with no script too");
  const shadow = await of(3);
  assert.match(shadow, /<b>You merge it<\/b><\/span><\/li><\/ol>/, "a grant that only watches merges nothing");
  assert.ok(!/data-nt-when="own"/.test(shadow));
  // And the result says it of the ask as it was confirmed.
  const result = async (over) => /id="p-wntc-steps" data-panel>([^]*?)<\/section>/.exec(await drawNewTask({ query: "ask=0123456789abcdef", asked: { ...ASK, state: "started", ref: "github:acme/web#530", ...over } }))[1];
  const gate = { ...ASK.automation, merge: "gate" };
  assert.match(await result({ automation: gate }), /pi-dispatch may merge it<\/b><small>once/);
  assert.match(await result({ automation: gate, options: { maxTurns: 40 } }), /You merge it<\/b><small>it has a value of its own/);
  assert.match(await result({ automation: gate, options: { maxTurns: 40 }, theirs: true }), /pi-dispatch may merge it<\/b><small>once/, "a run someone's own label started has no option of this task");
  assert.match(await result({}), /<b>You merge it<\/b><\/span>/);
});

test("Enter in a field is Create task: the form's first submit button is one no one sees, read as the one the card fills", async () => {
  const form = await drawNewTask({ query: "project=web" });
  const sent = [];
  const fetch = (url, opts) => {
    sent.push([String(url), JSON.parse(opts.body)]);
    return Promise.resolve({ status: 400, ok: false, json: () => Promise.resolve({ error: "x" }), headers: { get: () => null } });
  };
  const world = open(form, undefined, { fetch });
  typed(world, "title", "Show it is busy");
  const el = world.document.querySelector("form[data-new-task]");
  // The draft's own button above it is another form's (`form="wn-ask"`), so a browser never names it for Enter here.
  const first = el.querySelectorAll("button[type=submit]").filter((b) => !b.hasAttribute("form"))[0];
  assert.equal(first.hidden, true, "a browser names the form's first submit button for Enter");
  world.submit(el, first);
  await settle();
  assert.deepEqual([sent.length, sent[0][1].start, sent[0][1].only], [1, true, undefined]);
  assert.match(world.document.querySelector("[data-slot-title]").textContent, /^(?:Previewing: )?Create task$/);
  // With no automation the one button there is sends the form, as any form's does.
  assert.ok(!/data-enter/.test(await drawNewTask({ query: "project=docs", triggers: [] })));
});

test("a number that is none is named as the form names it", async () => {
  const world = open(await drawNewTask({ query: "project=web" }));
  typed(world, "title", "x");
  typed(world, "maxTurns", "many");
  world.submit(world.document.querySelector("form[data-new-task]"));
  await settle();
  const said = world.document.querySelector("#confirm-slot").textContent;
  assert.match(said, /Turns at most must be a number/);
  assert.ok(!/maxTurns/.test(said));
  // Issue #1456: the one word that field takes goes as it is.
  const sent = [];
  const none = open(await drawNewTask({ query: "project=web" }), undefined, { fetch: async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: false, status: 400, headers: { get: () => "application/json" }, json: async () => ({ error: "no" }), text: async () => "" }; } });
  typed(none, "title", "x");
  typed(none, "maxTurns", " none ");
  none.submit(none.document.querySelector("form[data-new-task]"));
  await settle();
  assert.equal(sent[0]?.maxTurns, "none", JSON.stringify(sent));
});

test("an automation has one name on the form, the steps and the result: its skill and its row", async () => {
  const form = await drawNewTask({ query: "project=web" });
  assert.match(form, /<span>Done by<\/span><b data-set-now>frontend-fix \(Trigger 2\)<\/b>[^]*?Label <code[^>]*>pi:frontend<\/code>\. <a class="link" href="\/automation\/triggers\/2">/);
  assert.match(form, /<b>frontend-fix \(Trigger 2\) starts<\/b>/);
  const many = await drawNewTask({ query: "project=billing&automation=4", triggers: NEW_TASK_MANY });
  assert.deepEqual([.../<select[^>]*data-new-task-go="automation"[^]*?<\/select>/.exec(many)[0].matchAll(/<option[^>]*>([^<]*)/g)].map((m) => m[1]), ["frontend-fix (Trigger 2), label pi:frontend", "fix (Trigger 4), labels pi:fix, team and small"]);
  for (const state of ["made", "started"]) assert.match(await drawNewTask({ query: "ask=0123456789abcdef", asked: { ...ASK, state, ref: "github:acme/web#530" } }), /<b>frontend-fix \(Trigger 2\) (?:starts|is in line)<\/b>/);
});

test("each end has one thing to do, and one that started nothing shows no steps to a run", async () => {
  const of = async (over) => /id="p-wntc-steps" data-panel>([^]*?)<\/section>/.exec(await drawNewTask({ query: "ask=0123456789abcdef", asked: { ...ASK, ...over } }))[1];
  for (const over of [{ state: "refused", why: "forge-refused" }, { state: "refused", why: "automation-changed" }, { state: "expired" }]) {
    const page = await of(over);
    assert.match(page, /class="btn btn--sm btn--primary"[^>]*>[^]*?Edit it and try again/, JSON.stringify(over));
    assert.equal([...page.matchAll(/btn--primary/g)].length, 1);
  }
  const unknown = await of({ state: "unknown", why: "no-answer" });
  assert.match(unknown, /btn--primary"[^>]*>[^]*?Look on GitHub/, "where that is not known, looking comes first");
  assert.equal([...unknown.matchAll(/btn--primary/g)].length, 1);
  const unstarted = await of({ state: "unstarted", why: "not-finished", ref: "github:acme/web#530" });
  assert.match(unstarted, /its run was not started/);
  assert.ok(!/wf-flow|put in line:/.test(unstarted), "no step says a run is on its way");
});

test("no state says that a part of #1358 is still to come, and one with no automation on a label says so", async () => {
  for (const [name, draw] of Object.entries(NEW_TASK_DRAW)) if (name.endsWith(".operator")) assert.ok(!/part of #1358/.test(await draw()), name);
  assert.match(await drawNewTask({ query: "project=docs", triggers: [] }), /No automation takes it[^]*None of docs starts on a label\./);
  assert.match(await drawNewTask({ query: "project=web", triggers: NEW_TASK_MANY.filter((t) => t.run.command === "review") }), /None of web that starts on a label can be started from here\./);
});

test("a title is held to what its forge takes, and Azure DevOps names the permission a new label needs", async () => {
  const azure = await NEW_TASK_DRAW["task-new-azure.operator"]();
  assert.match(azure, /name="title"[^>]*maxlength="255"/);
  assert.match(azure, /A label the project does not have yet needs the Create tag definition permission/);
  assert.match(await drawNewTask({ query: "project=web" }), /name="title"[^>]*maxlength="256"/);
});

test("Home's hint names the label of the project chosen, and is not there for one no label starts", async () => {
  const states = await renderPanelStates();
  const [, home] = Object.entries(states).find(([k, page]) => k.endsWith(".operator") && page.includes("data-new-task-from"));
  // One project that a label starts, one that none does, and one of another forge, put in the composer's place.
  const { firstTaskForm } = await import("../src/console/panels/new-task.mjs");
  const projects = [{ id: "web", members: ["github:acme/web"] }, { id: "site", members: ["/srv/site"] }, { id: "ui", members: ["gitlab:acme/ui"] }];
  const triggers = [{ type: "label", flow: null, any: ["pi:command"], forge: "github" }, { type: "label", flow: "ui", any: ["pi:ui"], forge: "gitlab" }, { type: "label", flow: "fix", any: ["pi:fix"], forge: "github" }];
  const composer = String(firstTaskForm({ role: "operator", readOnly: false, data: { snapshot: { projects: { projects }, triggers: { triggers } } } }, { id: "t" }));
  const page = home.replace(/<form class="[^"]*" data-new-task-from[^]*?<\/form>/, composer);
  assert.ok(composer.includes("data-nt-of") && page.includes(composer));
  const world = open(page, "/");
  const said = () => world.document.querySelectorAll("[data-nt-of]").filter((el) => el.hidden !== true).map((el) => el.textContent);
  const choose = (id) => {
    const list = world.document.querySelector('form[data-new-task-from] select[name="project"]');
    list.value = id;
    list.dispatchEvent(new Event("change", { bubbles: true }));
    return said();
  };
  assert.deepEqual(said(), ["or add the label pi:fix on the forge"]);
  assert.deepEqual(choose("ui"), ["or add the label pi:ui on the forge"]);
  assert.deepEqual(choose("site"), []);
  assert.ok(!/<span class="wf-compose__hint" data-nt-of="[^"]*">/.test(composer), "with no script it could not follow the list, so none is shown");
});

test("a new task that waits for a machine or stands in line is nobody's to do: the one number and the badge leave it out, and its first question counts", async () => {
  const badge = (html) => /id="p-nav-parked"[^>]*>(.*?)<\/span>/.exec(html)?.[1];
  const form = badge(await NEW_TASK_DRAW["task-new.operator"]());
  assert.match(form, />5$/);
  for (const name of ["pending", "taken", "made", "started", "unstarted", "expired"]) assert.equal(badge(await NEW_TASK_DRAW[`task-new-${name}.operator`]()), form, `${name}: no other number than the board behind it`);
  const item = "github:acme/web#812";
  const { pr: _pr, checks: _checks, followUp: _followUp, ...rest } = FOLLOWED[0];
  const facts = { ...rest, item, project: "web", pr: null, checks: null, review: null, mergeable: null, gate: null, lastRunAt: null, last: null };
  const job = { jobId: "gh-console-task-0123456789abcdef", target: "acme/web#812", kind: "github", item, project: "web", queuedAt: TASKS_NOW - 60_000 };
  const asked = { jobId: "gh-asked", kind: "github", target: "acme/web#812", reason: "awaiting-input", parkedAt: TASKS_NOW - 60_000, answered: false };
  const of = async (over) => { const s = await tasksSnapshot({ list: [facts], running: [], waiting: [], parked: [], ...over }); return [s.work.byItem[item] ?? null, needsCountOf(needsOf(s, { now: TASKS_NOW })).count]; };
  assert.deepEqual(await of({ waiting: [job] }), ["line", 0], "its run waits");
  assert.deepEqual(await of({}), [null, 0], "its run was given up, or it was only opened");
  assert.deepEqual(await of({ parked: [asked] }), ["you", 1], "its run asked");
});

test("issue #1674: the goal that fits is chosen, another can be picked, and a person without goals is asked nothing", async () => {
  const list = async (opts) => /<select class="select" name="goal"[\s\S]*?<\/select>/.exec(await drawNewTask({ query: "project=web", ...opts }))?.[0] ?? null;
  const fits = await list({ goals: NEW_TASK_GOALS });
  assert.match(fits, new RegExp(`<option value="${NEW_TASK_GOALS[0].id}" selected>Exports are stable</option>`));
  assert.match(fits, /<option value="none">it needs none<\/option>/);
  assert.doesNotMatch(fits, /none yet/);
  assert.match(await list({ goals: NEW_TASK_GOALS.slice(1) }), /<option value="" selected>none yet<\/option>/);
  assert.equal(await list({}), null);
  assert.equal(await list({ goals: NEW_TASK_GOALS, readOnly: true }), null);
});

test("issue #1724: New task from an automation that takes none of the project's tasks says so, and picks no other", async () => {
  const page = String(await drawNewTask({ query: "automation=5", triggers: NEW_TASK_MANY }));
  assert.match(page, /The automation you came from takes no task of api\./);
  assert.doesNotMatch(String(await drawNewTask({ query: "project=web", triggers: NEW_TASK_MANY })), /The automation you came from/);
});
