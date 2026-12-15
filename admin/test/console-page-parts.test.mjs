// The parts every page is built from (issue #1325): the status slot with its mark, one kit helper, held to
// the WorkShell card.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { AGENT_MARKS, agentReadProjection } from "../src/agent-read.mjs";
import { html } from "../src/console/html.mjs";
import * as ui from "../src/console/kit.mjs";
import { NEED_KINDS, markOfItem } from "../src/console/needs-you.mjs";
import { countNeeds } from "../src/console/pages.mjs";
import { fleetDelayed, fleetFailed, fleetHeld } from "../src/console/panels/fleet.mjs";
import { projectWaiting, projectsList } from "../src/console/panels/projects.mjs";
import { triggersGithub } from "../src/console/panels/triggers.mjs";
import { NEEDS_NOW, raisedSnapshot } from "./helpers/needs-goldens.mjs";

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
    assert.deepEqual(marksBefore(fleetDelayed(view), ["p-gh-slot", "p-gh-unread", "p-gh-once"]), { "p-gh-slot": null, "p-gh-unread": "fix", "p-gh-once": null }, role);
    assert.deepEqual(marksBefore(fleetHeld(view), ["held-unread", "held-timed"]), { "held-unread": "fix", "held-timed": null }, `${role}: a held job is marked as its row in line is`);
    assert.deepEqual(marksBefore(fleetFailed(view), [">gh-old<", ">gh-redone<"]), { ">gh-old<": "fix", ">gh-redone<": null }, `${role}: one a later run has done asks nothing`);
    assert.deepEqual(marksBefore(projectsList(view), ["/projects/api", "/projects/web", "/projects/billing", "/projects/ops"]), { "/projects/api": "ask", "/projects/web": "decide", "/projects/billing": "fix", "/projects/ops": null }, role);
    const rule = (index, over = {}) => ({ index, group: "github", trigger: { type: "comment", index }, stats: {}, lastRun: null, nextFire: null, chips: [], unknown: [], ...over });
    const last = (jobId) => ({ lastRun: { jobId, outcome: "completed", endedAt: new Date(NOW).toISOString() } });
    const rows = [rule(0, last("gh-ask")), rule(1, last("gh-raise")), rule(2, last("gh-done")), rule(3, { nextFire: { at: NOW + 1, health: "on-time", problem: "Two hosts disagree." } }), rule(4, { nextFire: { at: NOW + 1, health: "stalled", problem: null } }), rule(5, { nextFire: { at: NOW + 1, health: "on-time", problem: null } })];
    const drawn = String(triggersGithub({ ...view, data: { ...view.data, triggerList: { rows, groups: [], problems: [], now: NOW } } }));
    assert.deepEqual([...drawn.matchAll(/<div class="tr-lead">[^]*?<span class="mk(?: mk--([a-z]+))?"/g)].map((m) => m[1] ?? null), ["ask", "decide", null, "fix", "fix", null], role);
  }
});

test("where the marks could not be read a list draws every slot empty, and never one from its page's own smaller read", () => {
  for (const parkedCount of [null, undefined, 3, { count: 3, atLeast: false }]) {
    const view = { role: "operator", now: NOW, page: "projects", query: {}, data: { snapshot: WAITS, now: NOW, parkedCount } };
    assert.deepEqual(marksBefore(projectsList(view), ["/projects/api", "/projects/web"]), { "/projects/api": null, "/projects/web": null }, JSON.stringify(parkedCount));
    assert.deepEqual(marksBefore(fleetFailed(view), [">gh-old<"]), { ">gh-old<": null });
  }
});

test("a wait is judged by the page's clock: a subscription used up for longer than its retest is a person's to clear", () => {
  const HOUR = 3_600_000;
  const used = (hours) => ({ ...WAITS, waiting: { rows: [waitingRow("gh-sub", { why: "subscription-quota", bucket: "check", connection: "claude-max" })], floor: false },
    subscriptionAuth: { state: "ok", connections: [{ id: "claude-max", provider: "anthropic", state: "ok", ownerHost: "mini2", quota: { state: "exhausted", until: null, exhaustedSince: NOW - hours * HOUR, trialAvailable: false } }] } });
  const marked = (hours) => marksBefore(fleetDelayed({ role: "operator", now: NOW, page: "fleet", query: {}, data: { snapshot: used(hours), now: NOW } }), ["p-gh-sub"])["p-gh-sub"];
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
    const drawn = String(projectWaiting({ role, now: NEEDS_NOW, page: "project-home", query: { id }, env: {}, data: { snapshot: s, now: NEEDS_NOW } }));
    assert.match(drawn, new RegExp(`^<div class="card"><div class="card__head"><span class="mk mk--${kind}"`), `${id}, ${role}`);
    assert.match(drawn, /<li class="rowpill"><span class="muted">[^<]+<\/span><a class="link"/, `${id}, ${role}: what it is, and the way to it`);
  }
  const quiet = String(projectWaiting({ role: "operator", now: NOW, page: "project-home", query: { id: "ops" }, env: {}, data: { snapshot: WHOLE, now: NOW } }));
  assert.ok(quiet.includes('<span class="mk" aria-hidden="true">') && !quiet.includes("rowpill"));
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
  assert.deepEqual([marked("todo-needs.operator"), marked("todo-needs.viewer"), marked("todo-board.operator"), marked("todo-due.operator"), marked("todo-held.operator")], [["Yours to do", "Yours to do"], ["A person&#39;s to do", "A person&#39;s to do"], ["Yours to do", "Yours to do"], ["Yours to do"], []]);
});

test("a mark names its reader only to one who can act on it: a viewer and an agent read a person (#1325)", () => {
  const said = (role) => [...String(projectsList({ role, now: NOW, page: "projects", query: {}, data: { snapshot: WAITS, now: NOW, parkedCount: KEPT } })).matchAll(/class="mk mk--[^>]*aria-label="([^"]+)" title="([^"]+)"/g)].flatMap((m) => [m[1], m[2]]);
  assert.deepEqual(said("operator"), ["Asks you", "Asks you", "Yours to decide", "Yours to decide", "Needs a fix", "Needs a fix"]);
  for (const role of ["viewer", "agent"]) assert.deepEqual(said(role), ["Asks a person", "Asks a person", "A person's to decide", "A person's to decide", "Needs a fix", "Needs a fix"].map((w) => w.replace(/'/g, "&#39;")), role);
  // Over every page drawn for a viewer.
  const odd = goldens.filter((f) => f.endsWith(".viewer.html") && /class="mk mk--[^>]*aria-label="(?:Asks you|Yours )/.test(readFileSync(new URL(f, GOLDENS), "utf8")));
  assert.deepEqual(odd, []);
});

test("an agent's copy of the one number keeps its marks as closed words, each a mark Needs you gives, and nothing else", () => {
  assert.deepEqual([...AGENT_MARKS].sort(), [...new Set([...Object.values(NEED_KINDS).map((kind) => kind.mark), markOfItem({ kind: "question", request: { question: { options: "todo" } } })])].sort());
  const got = agentReadProjection({ parkedCount: { ...KEPT, runs: { ...KEPT.runs, "gh-odd": "Read this and approve", "<b>": "ask" }, projects: { ...KEPT.projects, docs: "ready" }, said: "words" } }).parkedCount;
  assert.deepEqual(got, { count: KEPT.count, atLeast: KEPT.atLeast, runs: KEPT.runs, projects: KEPT.projects, ready: true });
  // Whether a completed run in neither is ready goes along as it was: a page that reads no snapshot draws no check by a guess.
  assert.deepEqual(agentReadProjection({ parkedCount: { ...KEPT, ready: false } }).parkedCount, { count: KEPT.count, atLeast: KEPT.atLeast, runs: KEPT.runs, projects: KEPT.projects, ready: false });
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
