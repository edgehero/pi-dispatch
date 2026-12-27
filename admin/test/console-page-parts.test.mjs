// The parts every page is built from (issue #1325): the status slot with its mark, the ? of a card's head, and a list row's
// chips. Each is one kit helper, held to the WorkShell card; then what they promise is held over every golden.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { AGENT_MARKS, agentReadProjection } from "../src/agent-read.mjs";
import { html, page } from "../src/console/html.mjs";
import { triggerListOf } from "../src/trigger-list.mjs";
import * as ui from "../src/console/kit.mjs";
import { NEED_KINDS, markOfItem } from "../src/console/needs-you.mjs";
import { countNeeds } from "../src/console/pages.mjs";
import { jobsFailed, jobsHeld } from "../src/console/panels/jobs.mjs";
import { overviewYou } from "../src/console/panels/project-overview.mjs";
import { projectsGrid } from "../src/console/panels/projects.mjs";
import { automationsList } from "../src/console/panels/automation.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { shellHtml } from "../src/console/shell.mjs";
import { NEEDS_NOW, raisedSnapshot } from "./helpers/needs-goldens.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";

const REPO = new URL("../../", import.meta.url);
const GOLDENS = new URL("./fixtures/console/", import.meta.url);
const SOURCE = new URL("admin/src/console/", REPO);
const card = readFileSync(new URL("design/system/components/WorkShell/preview.html", REPO), "utf8");
const goldens = readdirSync(GOLDENS, { recursive: true }).filter((f) => f.endsWith(".html")).sort();

test("a mark is the WorkShell card's: its shape says the state, its word is its name and its tooltip, and an empty slot is hidden", () => {
  for (const [kind, word, inner] of [["ask", "Asks you", "\\?"], ["decide", "Yours to decide", "!"], ["fix", "Needs a fix", '<svg class="ic ic--sm" aria-hidden="true"><use href="#i-attention"></use></svg>'], ["ready", "Ready", '<svg class="ic ic--sm" aria-hidden="true"><use href="#i-done"></use></svg>']]) {
    const drawn = String(ui.mark(kind));
    assert.match(drawn, new RegExp(`^<span class="mk mk--${kind}" role="img" aria-label="${word}" title="${word}">${inner}</span>$`));
    assert.ok(card.includes(drawn.slice(0, drawn.indexOf(">") + 1)), `${kind}: as the card draws it`);
  }
  assert.equal(String(ui.mark()), '<span class="mk" aria-hidden="true"></span>');
  assert.equal(String(ui.mark("ask", { word: "Asks <a> person" })), '<span class="mk mk--ask" role="img" aria-label="Asks &lt;a&gt; person" title="Asks &lt;a&gt; person">?</span>');
  assert.match(String(ui.mark("fix", { beside: true })), /^<span class="mk mk--fix" aria-hidden="true">/, "its words stand beside it");
  for (const kind of ["done", "", 1, "__proto__", "constructor"]) assert.throws(() => ui.mark(kind), RangeError, String(kind));
  // Each shape is its own, so a reader who sees no colour still tells them apart.
  const shapes = Object.values(ui.MARKS).map((m) => m.glyph ?? m.icon);
  assert.equal(new Set(shapes).size, shapes.length);
});

test("the kit alone draws a mark: no other file of the console writes the class", () => {
  const files = readdirSync(SOURCE, { recursive: true }).filter((f) => f.endsWith(".mjs") && !["kit.mjs", "pulse-css.mjs"].includes(f));
  const own = files.filter((f) => /class="mk\b|mk mk--/.test(readFileSync(new URL(f, SOURCE), "utf8")));
  assert.deepEqual(own, []);
  assert.ok(files.length > 100);
});

/** Each row's mark in drawn markup, by the text after it: `{ <word>: kind or null }`, for the given words. */
const marksBefore = (drawn, names) => Object.fromEntries(names.map((name) => {
  const at = String(drawn).indexOf(name);
  assert.ok(at > 0, `${name} is drawn`);
  const last = [...String(drawn).slice(0, at).matchAll(/<span class="mk(?: mk--([a-z]+))?"/g)].at(-1);
  return [name, last === undefined ? "no slot" : last[1] ?? null];
}));

const NOW = Date.UTC(2026, 9, 8, 15, 39);
const waitingRow = (jobId, over = {}) => ({ jobId, queue: "pi-jobs", project: `p-${jobId}`, why: "host-slot", bucket: "slot", known: true, ...over });
/** A deployment where each kind of thing waits once, as the whole read has it (`work`, its lanes with their cards) and as a page that reads no lane has it. */
const WAITS = Object.freeze({
  waiting: { rows: [waitingRow("gh-slot"), waitingRow("gh-unread", { why: "wait-unclear", bucket: "check", streak: 3, trigger: 1 }), waitingRow("gh-once", { why: "wait-unclear", bucket: "check", streak: 1, trigger: 1 })], floor: false },
  held: { rows: [{ jobId: "gh-unread", project: "held-unread", waitedMs: 2, answers: [] }, { jobId: "gh-timed", project: "held-timed", waitedMs: 1, answers: [] }], more: 0 },
  parked: [{ jobId: "gh-ask", project: "api", reason: "awaiting-input", target: "acme/api#1", kind: "github" }, { jobId: "gh-raise", project: "web", reason: "awaiting-approval", target: "acme/web#2", kind: "github" }],
  // A failed job's project is its own run record's.
  failed: { rows: [{ jobId: "gh-old", queue: "pi-jobs" }, { jobId: "gh-redone", queue: "pi-jobs", supersededBy: "gh-new" }], more: 0 },
  runs: [{ jobId: "gh-old", project: "billing" }, { jobId: "gh-redone", project: "ops" }],
  projects: { projects: ["api", "web", "billing", "ops"].map((id) => ({ id, members: [] })) },
  schedulers: [], hostBudgets: [], queue: {},
});
const WHOLE = Object.freeze({ ...WAITS, work: { read: "whole", lanes: {}, cards: { you: [] } } });
/** What the fleet reader keeps beside the sidebar's number, for a page that reads no lane. */
const KEPT = countNeeds(WHOLE, NOW);

test("today's lists mark a row by what waits for a person, for an operator, a viewer and an agent alike: Fleet's, the projects, the triggers", () => {
  for (const role of ["operator", "viewer", "agent"]) {
    const data = { snapshot: WAITS, now: NOW, parkedCount: KEPT };
    const view = { role, now: NOW, page: "fleet", query: {}, data: role === "agent" ? { ...data, parkedCount: agentReadProjection(data).parkedCount } : data };
    assert.deepEqual(marksBefore(jobsHeld(view), ["p-gh-slot", "p-gh-once"]), { "p-gh-slot": null, "p-gh-once": null }, role);
    assert.deepEqual(marksBefore(jobsHeld(view), ["held-unread", "held-timed"]), { "held-unread": "fix", "held-timed": null }, `${role}: a job that waits on a check is drawn once, as held, and marked there`);
    assert.deepEqual(marksBefore(jobsFailed(view), [">gh-old<", ">gh-redone<"]), { ">gh-old<": "fix", ">gh-redone<": null }, `${role}: one a later run has done asks nothing`);
    assert.deepEqual(marksBefore(projectsGrid(view), ["/projects/api", "/projects/web", "/projects/billing", "/projects/ops"]), { "/projects/api": "ask", "/projects/web": "decide", "/projects/billing": "fix", "/projects/ops": null }, role);
    const rule = (index, over = {}) => ({ index, group: "github", trigger: { type: "comment", index }, stats: {}, lastRun: null, nextFire: null, chips: [], unknown: [], ...over });
    const last = (jobId) => ({ lastRun: { jobId, outcome: "completed", endedAt: new Date(NOW).toISOString() } });
    const rows = [rule(0, last("gh-ask")), rule(1, last("gh-raise")), rule(2, last("gh-done")), rule(3, { nextFire: { at: NOW + 1, health: "on-time", problem: "Two hosts disagree." } }), rule(4, { nextFire: { at: NOW + 1, health: "stalled", problem: null } }), rule(5, { nextFire: { at: NOW + 1, health: "on-time", problem: null } })];
    // Issue #1359: on the Automations list, each rule by its row's link, whatever place its mark gives it in its group.
    const drawn = String(automationsList({ ...view, page: "automation", data: { ...view.data, triggerList: { rows, groups: [], problems: [], now: NOW } } }));
    const marked = Object.fromEntries([...drawn.matchAll(/<li class="wf-auto[^"]*" data-slot-here>\s*<span class="mk(?: mk--([a-z]+))?"[^]*?href="\/automation\/triggers\/(\d+)"/g)].map((m) => [Number(m[2]) - 1, m[1] ?? null]));
    assert.deepEqual(marked, { 0: "ask", 1: "decide", 2: null, 3: "fix", 4: "fix", 5: null }, role);
  }
});

test("where the marks could not be read a list draws every slot empty, and never one from its page's own smaller read", () => {
  for (const parkedCount of [null, undefined, 3, { count: 3, atLeast: false }]) {
    const view = { role: "operator", now: NOW, page: "projects", query: {}, data: { snapshot: WAITS, now: NOW, parkedCount } };
    assert.deepEqual(marksBefore(projectsGrid(view), ["/projects/api", "/projects/web"]), { "/projects/api": null, "/projects/web": null }, JSON.stringify(parkedCount));
    assert.deepEqual(marksBefore(jobsFailed(view), [">gh-old<"]), { ">gh-old<": null });
  }
});

test("a wait is judged by the page's clock: a subscription used up for longer than its retest is a person's to clear", () => {
  const HOUR = 3_600_000;
  const used = (hours) => ({ ...WAITS, waiting: { rows: [waitingRow("gh-sub", { why: "subscription-quota", bucket: "check", connection: "claude-max" })], floor: false },
    subscriptionAuth: { state: "ok", connections: [{ id: "claude-max", provider: "anthropic", state: "ok", ownerHost: "mini2", quota: { state: "exhausted", until: null, exhaustedSince: NOW - hours * HOUR, trialAvailable: false } }] } });
  const marked = (hours) => marksBefore(jobsHeld({ role: "operator", now: NOW, page: "jobs", query: {}, data: { snapshot: used(hours), now: NOW } }), ["p-gh-sub"])["p-gh-sub"];
  assert.deepEqual([marked(8), marked(1)], ["fix", null]);
});

test("a project's mark is of its most urgent thing, whichever was read first, and its own page names what that is", async () => {
  const ask = (jobId, priority, hours) => ({ jobId, project: "api", reason: "awaiting-input", target: `acme/api#${jobId.length}`, kind: "github", parkedAt: NOW - hours * 3_600_000, request: { priority } });
  const raise = (jobId, priority, hours) => ({ ...ask(jobId, priority, hours), reason: "awaiting-approval" });
  const mark = (parked) => countNeeds({ ...WHOLE, parked, failed: { rows: [], more: 0 } }, NOW).projects.api;
  const urgent = raise("gh-raise-now", "blocking", 1), later = ask("gh-ask", "normal", 9);
  assert.deepEqual([mark([urgent, later]), mark([later, urgent])], ["decide", "decide"]);
  assert.equal(mark([{ ...urgent, council: { outcomes: ["flagged"] } }, later]), "fix", "one a council flagged is marked as Needs you marks it");
  // The project's own card: the mark stands over words that say what it is for, also where nothing was asked.
  const s = await raisedSnapshot();
  const kinds = countNeeds(s, NEEDS_NOW).projects;
  assert.ok(Object.keys(kinds).length >= 2, "more than one project needs a person there");
  for (const [id, kind] of Object.entries(kinds)) for (const role of ["operator", "viewer"]) {
    const drawn = String(overviewYou({ role, now: NEEDS_NOW, page: "project-home", query: { id }, env: {}, data: { snapshot: s, now: NEEDS_NOW } }));
    assert.match(drawn, new RegExp(`<ul class="htl"><li><span class="mk mk--${kind}"`), `${id}, ${role}: the first of them is the project's own mark`);
    assert.match(drawn, /<span><b>[^<]+<\/b><small><a class="link"/, `${id}, ${role}: what it is, and the way to it`);
  }
  const quiet = String(overviewYou({ role: "operator", now: NOW, page: "project-home", query: { id: "ops" }, env: {}, data: { snapshot: WHOLE, now: NOW } }));
  assert.ok(quiet.includes("Nothing here waits for a person.") && !quiet.includes('class="mk'));
});

test("a To do has the mark of what only a person can do, wherever it stands, and one held until a day has none before it (#1470)", () => {
  const todo = (hold = null) => ({ jobId: "gh-todo", project: "ops", reason: "awaiting-input", target: "acme/ops#16", kind: "github", question: { id: "a".repeat(64), mode: "fresh", state: "open", options: "todo", cue: "action", cueWords: "To do", todo: { steps: 2, ticked: 1, neededBy: null, hold } } });
  const until = NOW + 3 * 86_400_000;
  const marks = (parked, now = NOW) => { const got = countNeeds({ ...WHOLE, waiting: { rows: [] }, parked, failed: { rows: [], more: 0 } }, now); return [got.runs["gh-todo"] ?? null, got.projects.ops ?? null, got.count]; };
  const held = todo({ kind: "ordered", until, at: NOW });
  assert.deepEqual([marks([todo()]), marks([held]), marks([held], until)], [["todo", "todo", 1], [null, null, 0], ["todo", "todo", 1]]);
  assert.deepEqual([markOfItem({ kind: "question", request: todo() }), markOfItem({ kind: "question", request: held, onHold: true }), markOfItem({ kind: "question", request: todo(), flagged: true })], ["todo", null, "fix"]);
  // As today's pages draw it: the list, the board and the task, and an empty slot on the held one's. The states a request can be in are
  // named below the list, a To do's with its mark.
  const marked = (f) => [...readFileSync(new URL(`panels/${f}.html`, GOLDENS), "utf8").split('id="p-wrq-states"')[0].matchAll(/class="mk mk--todo"[^>]*title="([^"]+)"/g)].map((m) => m[1]);
  const mine = "Yours to do", theirs = "A person&#39;s to do";
  assert.deepEqual([marked("needs-todo.operator"), marked("needs-todo.viewer"), marked("tasks-todo.operator"), marked("task-todo.operator"), marked("task-todo-held.operator")], [[mine, mine, mine], [theirs, theirs, theirs], [mine], [mine], []]);
});

test("a mark names its reader only to one who can act on it: a viewer and an agent read a person (#1325)", () => {
  const said = (role) => [...String(projectsGrid({ role, now: NOW, page: "projects", query: {}, data: { snapshot: WAITS, now: NOW, parkedCount: KEPT } })).matchAll(/class="mk mk--[^>]*aria-label="([^"]+)" title="([^"]+)"/g)].flatMap((m) => [m[1], m[2]]);
  assert.deepEqual(said("operator"), ["Asks you", "Asks you", "Yours to decide", "Yours to decide", "Needs a fix", "Needs a fix"]);
  for (const role of ["viewer", "agent"]) assert.deepEqual(said(role), ["Asks a person", "Asks a person", "A person's to decide", "A person's to decide", "Needs a fix", "Needs a fix"].map((w) => w.replace(/'/g, "&#39;")), role);
  // Over every page drawn for a viewer.
  const odd = goldens.filter((f) => f.endsWith(".viewer.html") && /class="mk mk--[^>]*aria-label="(?:Asks you|Yours )/.test(readFileSync(new URL(f, GOLDENS), "utf8")));
  assert.deepEqual(odd, []);
});

test("an agent's copy of the one number keeps its marks as closed words, each a mark Needs you gives, and nothing else", () => {
  assert.deepEqual([...AGENT_MARKS].sort(), [...new Set([...Object.values(NEED_KINDS).map((kind) => kind.mark), markOfItem({ kind: "question", request: { question: { options: "todo" } } })])].sort());
  const got = agentReadProjection({ parkedCount: { ...KEPT, runs: { ...KEPT.runs, "gh-odd": "Read this and approve", "<b>": "ask" }, projects: { ...KEPT.projects, docs: "ready" }, said: "words" } }).parkedCount;
  assert.deepEqual(got, { count: KEPT.count, atLeast: KEPT.atLeast, kinds: KEPT.kinds, runs: KEPT.runs, projects: KEPT.projects, ready: true });
  // Whether a completed run in neither is ready goes along as it was: a page that reads no snapshot draws no check by a guess.
  assert.deepEqual(agentReadProjection({ parkedCount: { ...KEPT, ready: false } }).parkedCount, { count: KEPT.count, atLeast: KEPT.atLeast, kinds: KEPT.kinds, runs: KEPT.runs, projects: KEPT.projects, ready: false });
  assert.deepEqual(agentReadProjection({ parkedCount: 3 }).parkedCount, 3);
  assert.equal(agentReadProjection({ parkedCount: null }).parkedCount, null);
});

test("docs/console.md's table of marks is the kit's, word for word, but for the one no page draws at a row's start", () => {
  const doc = readFileSync(new URL("docs/console.md", REPO), "utf8");
  const table = /### Marks and the help button\n[^]*?\| Mark \| Says \|\n\|---\|---\|\n((?:\|.*\|\n)+)/.exec(doc)[1].trim().split("\n").map((l) => l.split("|").map((c) => c.trim()).slice(1, 3));
  // `run` stands beside a tile, never at a row's start.
  const drawn = Object.entries(ui.MARKS).filter(([kind]) => kind !== "run").map(([, m]) => m.word);
  assert.deepEqual(table.map(([, says]) => says.split(":")[0]), [...drawn, "Nothing there is yours"]);
  assert.deepEqual(table.map(([mark]) => mark), ["**?** on a round ground", "**!** on a round ground", "A box on a round ground", "A triangle", "A check", "Nothing"]);
});

const HELP = { what: "Needs you", body: "What goes no further without a person.", docs: "docs/console.md#needs-you" };

test("the ? of a card head is a details with one name for all, so it opens without a script; its popover says what, then links the docs", () => {
  const drawn = String(ui.tip(HELP));
  assert.equal(drawn, '<details class="wf-tip" name="wf-tip"><summary class="wf-help" aria-label="Needs you: what it means" title="Needs you: what it means">?</summary><div class="wf-tip__b" role="note"><b>Needs you</b><p>What goes no further without a person.</p><a class="link" href="https://github.com/edgehero/pi-dispatch/blob/main/docs/console.md#needs-you" rel="noreferrer noopener" target="_blank">docs/console.md</a></div></details>');
  // The card's own, but for what it says and where its link goes.
  const shape = (s) => [...s.matchAll(/<(\/?[a-z]+)((?: (?:class|name|role)="[^"]*")*)/g)].map((m) => m[1] + m[2]);
  const closed = /<details class="wf-tip" name="wf-tip">.*?<\/details>/s.exec(card)[0];
  assert.deepEqual(shape(drawn), shape(closed));
  assert.doesNotMatch(drawn, /style=|<script|\son[a-z]+=/);
  assert.match(String(ui.tip({ ...HELP, body: "<img src=x>" })), /&lt;img src=x&gt;/);
  for (const bad of [{ ...HELP, what: "" }, { ...HELP, body: null }]) assert.throws(() => ui.tip(bad), TypeError);
  for (const docs of ["https://evil.example/", "docs/../x.md", "", undefined]) assert.throws(() => ui.tip({ ...HELP, docs }), RangeError);
  // In the head, after the title, so the stylesheet can place it under the head and no wider than the card.
  assert.match(String(ui.card({ title: "T", help: HELP, mark: "fix", sub: "s" })), /^<div class="card"><div class="card__head"><span class="mk mk--fix"[^]*?<h2>T<\/h2><details class="wf-tip"[^]*<\/details><span class="card__sub">s<\/span><\/div>/);
});

test("every ? links a docs page that is there, at a heading it has", () => {
  const slug = (heading) => heading.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").trim().replace(/ /g, "-");
  const links = readdirSync(SOURCE, { recursive: true }).filter((f) => f.endsWith(".mjs")).flatMap((f) => [...readFileSync(new URL(f, SOURCE), "utf8").matchAll(/\bdocs: "(docs\/[^"]+)"/g)].map((m) => m[1]));
  assert.ok(links.length >= 5, `${links}`);
  for (const link of new Set(links)) {
    const [path, anchor] = link.split("#");
    const file = new URL(path, REPO);
    assert.ok(existsSync(file), link);
    const heads = [...readFileSync(file, "utf8").matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]));
    assert.ok(anchor !== undefined && heads.includes(anchor), `${link}: no such heading`);
  }
});

/** A live page with two cards that have a ?, and something else to press. */
function tipsPage() {
  const ctx = { session: { name: "ops", role: "operator" }, readOnly: false, data: { parkedCount: 0, now: 0 }, query: {}, theme: null, maxStreams: 4 };
  const body = shellHtml("overview", ctx, html`<section id="p-a" data-panel>${ui.card({ title: "A", help: HELP })}</section><section id="p-b" data-panel>${ui.card({ title: "B", help: { ...HELP, what: "B" } })}<button id="other" type="button">x</button></section>`);
  const w = runConsoleScript(CONSOLE_SCRIPT, String(page({ title: "x", name: "overview", body, live: "overview", query: "" })));
  const [a, b] = w.document.querySelectorAll("details.wf-tip");
  // A browser hands a fold's toggle to the document's capture listener; this DOM has no capture phase, so it bubbles here.
  const toggled = (el) => { el.dispatchEvent(new Event("toggle", { bubbles: true })); w.tick(0); };
  const press = (key) => { const e = new Event("keydown", { bubbles: true, cancelable: true }); e.key = key; w.document.activeElement.dispatchEvent(e); return e; };
  return { w, a, b, toggled, press, open: () => w.document.querySelectorAll("details.wf-tip[open]") };
}

test("an open popover closes by Escape, which gives the focus back to its ?, and by a press or the focus elsewhere; a press in it keeps it", () => {
  const { w, a, b, press, open } = tipsPage();
  a.setAttribute("open", "");
  a.querySelector("summary").focus();
  a.querySelector("a").focus();
  const esc = press("Escape");
  assert.deepEqual([open().length, w.document.activeElement === a.querySelector("summary"), esc.defaultPrevented], [0, true, true], "shut, the focus on its ?, and no other Escape of the page runs");
  assert.equal(press("Escape").defaultPrevented, false, "with none open the key is the page's");
  a.setAttribute("open", "");
  a.querySelector("p").dispatchEvent(new Event("click", { bubbles: true }));
  assert.equal(open().length, 1, "a press in it keeps it open");
  w.document.getElementById("other").dispatchEvent(new Event("click", { bubbles: true }));
  assert.equal(open().length, 0, "a press elsewhere closes it");
  // One at a time also where a browser does not know the name all of them share: the press on another ? is one elsewhere.
  a.setAttribute("open", "");
  b.querySelector("summary").dispatchEvent(new Event("click", { bubbles: true }));
  assert.ok(!a.hasAttribute("open"));
  a.setAttribute("open", "");
  a.querySelector("a").focus();
  const out = new Event("focusout", { bubbles: true });
  out.relatedTarget = w.document.getElementById("other");
  a.querySelector("a").dispatchEvent(out);
  assert.equal(open().length, 0, "Tab past its link closes it");
  // A press on its own words takes the focus from its ? to <main>, which holds it (in WebKit a press on its link does too, before the
  // click is sent): the popover stays. `console-tasks-browser.mjs` does the same with a real press.
  a.setAttribute("open", "");
  const onText = new Event("focusout", { bubbles: true });
  onText.relatedTarget = w.document.getElementById("main");
  a.querySelector("summary").dispatchEvent(onText);
  assert.equal(open().length, 1, "what holds the popover is no place elsewhere");
  w.document.getElementById("main").focus();
  press("Escape");
  assert.deepEqual([open().length, w.document.activeElement === a.querySelector("summary")], [0, true], "and from there Escape gives the keyboard to its ? too");
  a.setAttribute("open", "");
  w.document.getElementById("other").focus();
  press("Escape");
  assert.ok(open().length === 0 && w.document.activeElement.id === "other", "a focus the reader put elsewhere stays there");
  a.setAttribute("open", "");
  w.document.getElementById("main").dispatchEvent(new Event("click", { bubbles: true }));
  assert.equal(open().length, 0, "a press on the page around it is one elsewhere");
});

test("a live update never redraws a card whose popover a person has open: it waits, and lands once it is closed; Show it now closes it", () => {
  const { w, a, toggled, press } = tipsPage();
  const fresh = (text) => w.streams[0].emit("panel", { id: "p-a", html: `<p>${text}</p>` });
  a.setAttribute("open", "");
  fresh("first");
  const panel = w.document.getElementById("p-a");
  assert.ok(panel.contains(a) && a.hasAttribute("open"), "the same popover, still open");
  a.querySelector("summary").focus();
  press("Escape");
  toggled(a);
  assert.equal(panel.innerHTML, "<p>first</p>", "and the update lands when it is shut");
  // Where the new markup has the same ?, the focus is on it and not on the panel: by its name, the second of two that share one.
  const kept = tipsPage();
  const twice = String(html`${ui.card({ title: "A", help: HELP })}${ui.card({ title: "A2", help: HELP })}`);
  const tips = () => kept.w.document.querySelectorAll("#p-a details.wf-tip");
  kept.w.streams[0].emit("panel", { id: "p-a", html: twice });
  tips()[1].setAttribute("open", "");
  tips()[1].querySelector("summary").focus();
  kept.w.streams[0].emit("panel", { id: "p-a", html: `${twice}<p>newer</p>` });
  kept.press("Escape");
  kept.toggled(tips()[1]);
  assert.match(kept.w.document.getElementById("p-a").innerHTML, /newer/);
  assert.ok(kept.w.document.activeElement === tips()[1].querySelector("summary"), "Escape leaves the keyboard on its ?, also when an update waited");
  const again = tipsPage();
  again.a.setAttribute("open", "");
  again.w.streams[0].emit("panel", { id: "p-a", html: "<p>now</p>" });
  again.w.document.querySelector("#p-a [data-held-show]").dispatchEvent(new Event("click", { bubbles: true }));
  assert.equal(again.w.document.getElementById("p-a").innerHTML, "<p>now</p>");
});

test("a row shows two chips at most, the first two it is given, and says the rest as words with the titles they had", () => {
  const three = [["blocked by api#1", { status: "attention", icon: "chain" }], null, ["pinned by you", { status: "idle", icon: "flag" }], ["draft"], ["pull request web#2 open", { title: "acme/web#2" }]];
  const drawn = String(ui.chips(three));
  assert.equal((drawn.match(/class="chip/g) ?? []).length, ui.ROW_CHIPS_MAX);
  assert.match(drawn, /blocked by api#1<\/span><span class="chip tone-idle">[^]*pinned by you<\/span><span class="wf-rest">draft · <span title="acme\/web#2">pull request web#2 open<\/span><\/span>$/);
  assert.equal(String(ui.chips([["draft"]])), String(ui.chip("draft")));
  assert.equal(String(ui.chips([])) + String(ui.chips(null)), "");
});

test("what a list shows as its two chips is what matters most: that a trigger's agent may land its change comes before its venue and image", () => {
  const trigger = { index: 0, type: "comment", runKind: "github", forge: "github", backend: "podman", image: "ghcr.io/acme/job:1", mcp: ["docs"], mayMerge: true, thinkingLevel: "max", awaitInput: true, secrets: 2 };
  const said = (over = {}) => triggerListOf({ snapshot: { triggers: { triggers: [{ ...trigger, ...over }] } }, now: NOW }).rows[0].chips;
  assert.deepEqual(said().map((c) => c.text), ["may merge", "thinks at max", "MCP: docs", "2 secret variables", "venue podman", "custom job image", "may wait for a person"]);
  assert.ok(said().every((c) => Object.keys(c).join() === "kind,text"), "a chip is its kind and its words");
  assert.equal(said({ disarmed: { at: "2026-10-08T00:00:00.000Z" } })[0].text, "spent one-shot", "one that will not fire again says so first");
  assert.deepEqual(said({ off: true }).slice(0, 2).map((c) => c.text), ["switched off", "may merge"], "and one that is switched off before all it would do");
});

// ---- what the parts promise, over every golden --------------------------------------------------------------------------------

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "wbr"]);
const ESCAPES = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&" };
/** Walk a golden's elements: `leave(node)` at each end, a node `{ tag, cls, id, up, text, chips }`, its text its own and below it. */
function walk(source, leave) {
  const root = { tag: "", cls: [], id: null, up: null, text: "", chips: 0 };
  let at = root;
  for (const [, close, tag, attrs, self, text] of source.matchAll(/<(\/?)([a-z][a-z0-9]*)((?:\s[^<>"]*(?:"[^"]*"[^<>"]*)*)?)(\/?)>|([^<]+)/g)) {
    if (text !== undefined) at.text += text;
    else if (close) {
      let end = at;
      while (end !== null && end.tag !== tag) end = end.up;
      if (end === null || end === root) continue;
      for (; at !== end; at = at.up) at.up.text += at.text;
      leave(end);
      end.up.text += end.text;
      at = end.up;
    } else if (!self && !VOID.has(tag)) at = { tag, cls: (/\sclass="([^"]*)"/.exec(attrs)?.[1] ?? "").split(" "), id: /\sid="([^"]*)"/.exec(attrs)?.[1] ?? null, up: at, text: "", chips: 0 };
  }
}
const upTo = (node, is) => { for (let n = node; n !== null; n = n.up) if (is(n)) return n; return null; };
const words = (text) => text.replace(/&(?:lt|gt|quot|#39|amp);/g, (e) => ESCAPES[e]).replace(/\s+/g, " ").trim();
const ROWS = new Set(["li", "tr"]);
/** The small line of a card: what stands beside its title or under it, in both layouts' frames and in New task's dialog. */
const SUBS = new Set(["card__sub", "wf-card__sub", "wf-sys__l", "wf-hint"]);

/** Tables where each chip is a column's own word, so a row is read across and not as a list of pills: none is left since the venues' (#1361). */
const CHIP_TABLES = new Map([]);

/**
 * A card's line may be longer than 160 characters only for one of these: what it is (by its words), and why it stands on the page
 * and not behind a ?. A sentence of a refusal or of a failed read stays where the refusal is (the owner's decision of 9 Dec).
 */
const LONG_SUBS = [
  [/^The last setup(?:, of \S+ \(id \d+\),)? ended: /, "why the last GitHub App setup ended, and what to do: a refusal's sentence"],
  [/^\S+'s worker publishes no seal key, so no secret is sent to it from here: /, "a refusal's sentence: why the App's key is not sent to that machine, and what to do there"],
  // Issue #1359: where what its jobs get is switched, on an automation's Edit tab, each machine's last doctor run by name and time.
  [/^What each host’s last doctor run published: /, "each machine's last doctor run, by name and its time, which the switches below are read from"],
  [/^\S+(?: and \S+)* (?:has|have) published none, so (?:it reads|they read) unknown, never the same\./, "which machines said nothing of what its jobs get, and why each reads unknown, beside the switches"],
  [/^Optional, each: a priority, what it blocks, an effect for each choice, /, "a question's own fields in the fold of how an always-on automation's page works, the WorkResident card's words"],
  [/^Valkey answered this page's read with [A-Z]+, /, "a failed read's sentence: what it was and what ends it"],
  [/^Whether a queue is paused could not be read: /, "a failed read's sentence: which queue, and what a waiting job there waits for"],
  [/^The machine registry was read in part\. /, "a failed read's sentence: which machine is missing, and what ends it"],
  [/^Agent writes today on .* The read is partial /, "a read that is short says so beside its count"],
  [/^What is not committed in the folder (?:could not be listed|is more than a copy takes)/, "a refusal's sentence: what cannot go along, and what to do"],
  [/^(?:assets\/generated\/a-rather-long-name-of-a-file-\d+\.json(?:, | and )?)+/, "the names of a person's own files"],
  [/^\S+ copied \d+ files? \(.*\) before the Apply that did not go in\./, "where a person's own files are kept"],
  [/^The triggers file does not load\. pi-dispatch doctor on this host \(/, "doctor's own named check of the file, quoted whole on a row's No such row card, which History now draws where it drew Before you change it (#1359 row 4)"],
  [/^Put them back makes the folder what it was before the Apply, /, "what a press does to a person's own files, beside that press"],
  [/^Without the first, pi starts from the folder's last commit\./, "what each of two boxes does to a person's own files, beside them"],
  [/^pi reads only these words and acme\/a-repository-whose-name-goes-on-/, "a repository's name as long as a forge allows"],
  [/^The steps s{40,} declares, read from /, "a skill's name as long as one may be, which the golden spells with one letter, and its file"],
  [/^Members read these as how you decide, so they go to each member's provider/, "a warning beside its box: where what a person writes there goes, and that no key goes in it"],
  [/^(?:Turning the council off applies at once|On for every project unless it opts out here)/, "what applies at once and what asks first, beside the press"],
  [/^Past any cap, the request comes to you/, "what happens past the caps, under the boxes that set them: one form with no head of its own for a ?; #1363 redraws the page"],
  [/^Put the public URL of this deployment's pi-dispatch-receiver, /, "what a person has to type; #1365 redraws the page"],
  [/^Preparing, pinning, ending a shell and saving terminal targets require JavaScript /, "what does not work here and what does; #1360 redraws the page"],
  // Issue #1363: a project's Settings, the WorkProjectSettings card's own lines, and what it says where a read failed.
  [/^From the records of its runs in the last 7 days\. A host’s pi, packages and overlay are from its newest run /, "the WorkProjectSettings card's words under what its runs load: which runs say it, and why hosts can differ"],
  [/ is measured every \d+ minutes?(?:,| and ).* A target that is off keeps one issue open where a rule reads it, /, "the WorkProjectSettings card's words under the targets: how often each source is measured, that no model is, and what an off target does"],
  [/^The host registry was read in part: this size is judged against the hosts whose rows answered, /, "a read that is short says so beside the size it was judged for, with the hosts that did not answer"],
  [/^Valkey could not be read, so this page offers no change\. What a change to the projects file would meet is not known: /, "a failed read's sentence where the forms would be: why none is offered"],
  // Issue #1310: the WorkGoal card's own lines, each beside what it is about.
  [/^(?:Or write|Write) them yourself, beside this: that is free\. /, "the WorkGoal card's words beside the goal: writing its tasks is free, and what the Assistant does with them"],
  [/^The first ones go into Now while it has room, up to /, "the WorkGoal card's words under where its tasks go: whose say-so each move is, beside the Confirm that gives it"],
  [/^They are made one after the other, in order, and each is claimed before its forge is asked/, "the WorkGoal card's words while a plan's issues are made: why a second press makes nothing twice"],
  [/^Close plan shows a preview first\. It moves nothing back/, "the WorkGoal card's words beside Close plan: what it does not undo"],
  // Issue #1363: the WorkTimeline card's own line under its legend.
  [/^A parked task stalls everything after it until it is answered: its arrows turn amber\. A central list's items are drawn again under the list/, "the WorkTimeline card's words under its legend: what an amber arrow and a list's band are"],
  // Issue #1310: the WorkRun card's own line under The review.
  [/^A second agent read the change, with no token and nothing it can write to\. /, "the WorkRun card's words under The review: what the reviewer could touch, who reads its words, and that none of it is on the pull request"],
  // Issue #1361: the WorkModels card's own lines under its two tables.
  [/^A run draws its model once, when it starts, by these shares among the models that can run then\. /, "the WorkModels card's words under the pools: when a model is drawn, and what a full plan never does"],
  [/^A pull request counts for the model that opened it, with every run on it, in the cost too\. /, "the WorkModels card's words under the comparison: what each number counts, without which it misleads"],
  [/^Not authorized for paid overage: its calls bill nothing, /, "what a plan's calls count against without a paid credit, in the fold of that plan: Connections says it in the same words"],
  // Issue #1360: the WorkRunActions card's parts.
  [/^The run is not accepting messages: /, "a refusal's sentence"],
  // Issue #1315: a grant with classes needs version 25 of the triggers file, on the WorkMerging card's pages.
  [/ reads? this file only below version \d+, so /, "which machines hold the file's jobs until they are upgraded, by name"],
  [/^One of openrouter\/a-model-with-a-long-name-/, "the names of the models a fork may take, as long as a deployment may give them"],
];

test("over every golden: no row of a list shows three chips, no card's line is longer than 160 characters but the listed ones, and a ? is shut as drawn, in its head", () => {
  const chips = [], long = [], tips = [];
  const used = new Set(), tables = new Set();
  let rows = 0, subs = 0, popovers = 0;
  for (const file of goldens) {
    walk(readFileSync(new URL(file, GOLDENS), "utf8"), (node) => {
      if (node.cls.includes("chip")) { const row = upTo(node.up, (n) => ROWS.has(n.tag)); if (row !== null) row.chips += 1; }
      if (ROWS.has(node.tag) && node.chips > 0) {
        rows += 1;
        if (node.chips > ui.ROW_CHIPS_MAX) {
          const panel = upTo(node, (n) => n.id !== null && n.id.startsWith("p-"))?.id ?? null;
          if (CHIP_TABLES.has(panel)) tables.add(panel);
          else chips.push(`${file}: ${panel}: ${node.chips} chips: ${words(node.text).slice(0, 80)}`);
        }
      }
      if (node.cls.some((c) => SUBS.has(c))) {
        subs += 1;
        const text = words(node.text);
        if (text.length > 160) {
          const why = LONG_SUBS.findIndex(([re]) => re.test(text));
          if (why === -1) long.push(`${file}: ${text.length}: ${text.slice(0, 120)}`);
          else used.add(why);
        }
      }
      if (node.cls.includes("wf-tip")) {
        popovers += 1;
        if (!["wf-card__h", "card__head"].includes(node.up.cls[0])) tips.push(`${file}: a ? outside a card's head`);
      }
    });
    if (/<details class="wf-tip"[^>]*\sopen/.test(readFileSync(new URL(file, GOLDENS), "utf8"))) tips.push(`${file}: a popover drawn open`);
  }
  assert.ok(rows > 100 && subs > 1000 && popovers > 100, `the walk sees them: ${rows} rows with a chip, ${subs} lines, ${popovers} popovers`);
  assert.deepEqual([...new Set(chips)], []);
  assert.deepEqual([...new Set(long)], []);
  assert.deepEqual(tips, []);
  assert.deepEqual(LONG_SUBS.filter((_, i) => !used.has(i)).map(([re, why]) => `${re}: ${why}`), [], "an exception no golden needs is taken out");
  assert.deepEqual([...tables].sort(), [...CHIP_TABLES.keys()].sort(), "nor a table");
});

/**
 * The lists where something can wait for a person, each by its panel: every row starts with the slot, also where it is empty. Not
 * among them, as their cards draw them: what waits in line on Fleet and on Models and a machine's jobs, whose rows hold a mark where a person is
 * needed and otherwise, in that same place, the icon of what the job waits for. The next test holds Fleet's.
 */
const SLOT_LISTS = Object.freeze({
  tr: ["p-wo-list", "p-wk-answers", "p-wrq-needs", "p-wn-next", "p-wj-failed", "p-wsk-list", "p-wha-checks", "p-wb-board", "p-wv-matrix", "p-wv-timeline", "p-wrm-decisions", "p-wru-changes", "p-wwl-findings", "p-wwl-rules", "p-wwl-sources", "p-wwl-workflows", "p-wah-runs"],
  li: ["p-wh-work", "p-wec-meet", "p-wec-never", "p-wf-state", "p-wau-never", "p-who-now", "p-who-probes", "p-who-week", "p-whs-requests", "p-wm2-plans", "p-wp-runs", "p-wp-you", "p-wrs2-messages", "p-wse-notify", "p-wup-after", "p-wv-proposed", "p-wa1-branch"],
});
const SLOT = /^(?:\s*<(?!span class="mk)[^>]*>)*\s*<span class="mk(?: mk--[a-z]+)?"/;
const panelsIn = (text) => [...text.matchAll(/<section id="(p-[a-z0-9-]+)" data-panel>([^]*?)(?=<section id="p-|<\/main>|$)/g)];

test("every row of a list where something can wait for a person starts with the status slot, over every golden", () => {
  const seen = new Set();
  const bare = [];
  let tables = 0;
  for (const file of goldens) {
    for (const [, id, body] of panelsIn(readFileSync(new URL(file, GOLDENS), "utf8"))) {
      for (const tag of ["tr", "li"]) {
        if (!SLOT_LISTS[tag].includes(id)) continue;
        const rows = (tag === "tr" ? [...body.matchAll(/<tbody>([^]*?)<\/tbody>/g)].map((m) => m[1]).join("") : body).matchAll(new RegExp(`<${tag}\\b[^>]*>([^]*?)</${tag}>`, "g"));
        for (const [, row] of rows) { seen.add(id); if (!(id === "p-wv-matrix" ? /<span class="mk/ : SLOT).test(row)) bare.push(`${file} ${id}: ${row.slice(0, 80)}`); } // A matrix's row is a group: the slot starts each item in its cells.
      }
      // Any other table that has the slot has it in each of its rows, or in its place the icon of what a job there does (Fleet, a machine).
      for (const [, table] of body.matchAll(/<table\b[^>]*>([^]*?)<\/table>/g)) {
        const rows = [...table.matchAll(/<tr\b[^>]*>(<td[^>]*>[^]*?)<\/tr>/g)].map((m) => m[1]);
        if (!rows.some((row) => /^<td[^>]*><span class="mk/.test(row))) continue;
        tables += 1;
        for (const row of rows) if (!/^<td[^>]*>(?:<span class="mk|<svg class="ic ic--sm)/.test(row) && !/^<td[^>]*colspan/.test(row)) bare.push(`${file} ${id}: ${row.slice(0, 80)}`);
      }
    }
  }
  assert.deepEqual(bare, []);
  assert.deepEqual([...SLOT_LISTS.tr, ...SLOT_LISTS.li].filter((id) => !seen.has(id)), [], "each of them is drawn with rows in some golden");
  assert.ok(tables > 20, String(tables));
});

test("a row of what waits in line starts with a mark where a person is needed, else with the icon of what it waits for, in the slot's place", () => {
  let marks = 0, icons = 0;
  for (const file of goldens) {
    for (const [, id, body] of panelsIn(readFileSync(new URL(file, GOLDENS), "utf8"))) {
      if (id !== "p-wf-line") continue;
      for (const [, row] of body.matchAll(/<li class="wl2">([^]*?)<\/li>/g)) {
        if (/^<span class="mk mk--[a-z]+"/.test(row)) marks += 1;
        else { assert.match(row, /^<svg class="ic ic--sm" aria-hidden="true">/, `${file}: ${row.slice(0, 80)}`); icons += 1; }
      }
    }
  }
  assert.ok(marks > 0 && icons > 0, `${marks} ${icons}`);
});
