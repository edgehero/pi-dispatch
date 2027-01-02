import assert from "node:assert/strict";
import { panelOf } from "./helpers/panel-of.mjs";
import { test } from "node:test";
import { goalEventOf } from "@edgehero/pi-dispatch/goal-story";
import { agentReadProjection } from "../src/agent-read.mjs";
import { holdsToAnswer } from "../src/console/panels/needs.mjs";
import { GOAL_SET_ACTION_NAMES } from "../src/console/goals-actions.mjs";
import { eventWords } from "../src/console/goals-draw.mjs";
import { loadPageData, PAGES, pageQueryString, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { GOAL_FILTERS, goalRows, goalsHolds, holdsOf } from "../src/console/panels/goals-page.mjs";
import { GOAL_FORMS } from "../src/console/panels/goal-page.mjs";
import { goalsData, goalsDeps } from "./helpers/goal-reads.mjs";
import { DECIDE, ago, askedOf, dayOn, drawGoals, EVENTS, gh, goalDepsOf, goalLink, GOALS, GOALS_DRAW, GOAL_PARKED, ID, LOOK, lookOf, road, SAMPLE, TITLES } from "./helpers/goals-goldens.mjs";
import { livePanels, PAGES_NOW } from "./helpers/project-page-goldens.mjs";
import { wentTo } from "./helpers/press.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { runConsoleScript } from "./helpers/script-dom.mjs";

// Issue #1674 (REQ-GOALS): the page Goals and the page of one goal. How a goal stands is the worker's to say and is tested there (`goals.test.mjs`, `goal-turn.test.mjs`); here is
// what a person reads of it, who reads whose words, and that a page of many goals costs as much as a page of few.

const DAY = 86_400_000;
const panel = (html, id) => { const from = html.indexOf(`<section id="${id}"`); return from < 0 ? "" : html.slice(from, html.indexOf("</section>", from)); };
const said = (html) => html.replace(/<title>[\s\S]*?<\/title>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").trim();
const page = async (name, query = "", more = {}) => (await drawGoals(name, { query, ...more })).html;
const rowNames = (html) => [...panel(html, "p-wgl-time").matchAll(/<b[^>]*>([^<]+)<\/b>/g)].map((m) => m[1]).filter((w) => !/^\d+ [A-Z][a-z]{2}$/.test(w));
const NAMES = Object.fromEntries(GOALS.map((g) => [g.id, g.name]));
const goalMany = (n) => Array.from({ length: n }, (_, i) => ({ v: 1, id: `g${String(i + 100).padStart(12, "0")}`, name: `Goal number ${i}`, day: dayOn(40 + i), helps: [], projects: [], parts: [], made: { at: PAGES_NOW - 30 * DAY, by: "sam", role: "person" } }));

test("a subgoal under two goals has a row under each, says so, and is one goal in every count", async () => {
  const html = await page("goals", `open=${ID.launch},${ID.self}`);
  const names = rowNames(html);
  for (const twice of [NAMES[ID.exports], NAMES[ID.signin]]) assert.equal(names.filter((n) => n === twice).length, 2, `${twice}: under both goals it helps`);
  assert.match(said(panel(html, "p-wgl-time")), /also helps 1 other goal/);
  assert.match(said(html), /9 goals: 3 need you, 1 is late\./);
  assert.match(said(panel(html, "p-wgl-time")), /All 9 Needs you 3 Late 1/, "each once, however many rows it has");
  const map = panel(await page("goals", "view=map"), "p-wgl-map");
  const [drawn, list] = [map.slice(0, map.indexOf("gm-list")), map.slice(map.indexOf("gm-list"))];
  const times = (html) => html.split(`href="/goals/${ID.signin}"`).length - 1;
  assert.deepEqual([times(drawn), times(list)], [1, 2], "the map has it once, and a phone's list under each goal it helps");
  assert.equal(map.match(/class="gm-l gm-l--/g).length, GOALS.filter((g) => !g.ended).flatMap((g) => g.helps).length, "a line for each help");
});

test("each filter shows its own goals and counts them, and a project's goals are the ones that work there", async () => {
  const goals = goalsData(SAMPLE);
  const view = (query) => ({ query, role: "operator", data: { now: PAGES_NOW, goals } });
  const shown = Object.fromEntries(GOAL_FILTERS.map((show) => [show, goalRows(view({ show })).map((r) => r.g.id).sort()]));
  assert.deepEqual(shown, {
    you: [ID.launch, ID.exports, ID.self].sort(), late: [ID.fast], ontime: [ID.launch, ID.exports, ID.invoices, ID.vat, ID.checkout, ID.signin].sort(), noday: [], unknown: [ID.self, ID.answers].sort(),
    completed: [ID.checkout], proven: [ID.signin], ended: [ID.old],
  });
  const chips = said(panel(await page("goals"), "p-wgl-time"));
  for (const [words, show] of [["Needs you", "you"], ["Late", "late"], ["On time", "ontime"], ["Not known", "unknown"], ["Completed", "completed"], ["Proven", "proven"], ["Ended", "ended"]]) assert.match(chips, new RegExp(`${words} ${shown[show].length}\\b`), show);
  assert.doesNotMatch(chips, /No day/, "a filter with nothing in it is not offered");
  assert.deepEqual(new Set(goalRows(view({ project: "docs" })).map((r) => r.g.id)), new Set([ID.self, ID.answers]));
  assert.match(said(await page("goals", "show=late")), /Pages load in a second/);
});

test("forty goals ask for as much as four, and what needs a person or is late stands on the first rows", async () => {
  const read = async (n) => {
    const asked = [];
    const own = await goalDepsOf({ goals: [...goalMany(n), ...GOALS] });
    const count = (of, at) => Object.fromEntries(Object.entries(of).map(([k, v]) => [k, typeof v === "function" ? (...args) => { asked.push(`${at}.${k}`); return v(...args); } : v]));
    const deps = { ...own, fleet: count(own.fleet, "fleet"), goals: count(own.goals, "goals") };
    for (const [name, query] of [["goals", ""], ["goal", `id=${ID.exports}`]]) await loadPageData(name, parsePageQuery(name, new URLSearchParams(query)).query, deps, { role: "operator" });
    return asked.sort();
  };
  assert.deepEqual(await read(40), await read(4));
  assert.ok((await read(4)).includes("goals.shown"));
  const rows = rowNames(await page("goals", "", { sample: { goals: [...goalMany(40), ...GOALS] } }));
  // The first goal is open, so its own subgoals stand between it and the next: nine rows are half a screen.
  const first = rows.filter((w) => !["Completed", "Proven"].includes(w)).slice(0, 9);
  for (const id of [ID.launch, ID.self, ID.fast]) assert.ok(first.includes(NAMES[id]), `${NAMES[id]} in ${first.join(", ")}`);
  const many = { sample: { goals: [...goalMany(40), ...GOALS] } };
  assert.match(said(panel(await page("goals", "", many), "p-wgl-time")), /35 more/, "8 of the 43 goals that help no other");
  const every = panel(await page("goals", "rows=all", many), "p-wgl-time");
  assert.match(said(every), /Goal number 39/);
  assert.doesNotMatch(said(every), /\d+ more/);
  assert.match(said(panel(await page("goals", "show=unknown", many), "p-wgl-time")), /Goal number 39/, "a filter leaves none out");
});

test("a viewer and an agent read days, states, slack, counts and references, and no word a person wrote, on any state of either page", async () => {
  const parts = ["Exports", "Rate limits", "Checkout"];
  const words = [...GOALS.flatMap((g) => [g.name, g.why, g.label]), ...Object.values(TITLES), ...EVENTS.map((e) => e.line), ...SAMPLE.holds.map((h) => h.line), "sam", "alice"].filter((w) => typeof w === "string");
  const states = [["goals", ""], ["goals", "view=map"], ["goals", "show=ended"], ["goals", "all=1"], ["goals", `open=${ID.launch},${ID.invoices}`], ...Object.values(ID).map((id) => ["goal", `id=${id}&all=1`])];
  for (const role of ["viewer", "agent"]) {
    for (const [name, query] of states) {
      const html = await page(name, query, { role });
      const text = html.slice(html.indexOf("<main"));
      for (const word of words) assert.ok(!new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text), `${role} ${name}?${query} says "${word}"`);
      for (const word of parts) assert.ok(!panel(html, "p-wgp-rest").includes(`the part ${word}`), `${role}: ${word}`);
      assert.doesNotMatch(text, /data-action="goal-|form=/, `${role} ${name}?${query}: nothing to change`);
    }
  }
  const text = said(await page("goal", `id=${ID.exports}`, { role: "viewer" }));
  assert.match(text, /By 24 Oct, 6 days of slack|24 Oct/);
  assert.match(text, /It waits for a person/);
  assert.match(text, /api#131/);
  assert.doesNotMatch(text, /\b(?:waits for|on) you\b/i, "nobody tells a viewer that it waits for them");
});

test("an agent token's copy of an operator's read holds no word a person wrote, keeps every fact, and draws the page a viewer reads", async () => {
  const deps = await goalDepsOf();
  const load = (name, query, who) => loadPageData(name, parsePageQuery(name, new URLSearchParams(query)).query, deps, who);
  for (const [name, query] of [["goals", ""], ["goal", `id=${ID.exports}`]]) {
    const full = await load(name, query, { role: "operator" });
    const copy = agentReadProjection(Object.fromEntries(["goals", "goalNews", "goalDetail", "goalStory", "goalTitles", "goalParts"].filter((k) => full[k] !== undefined).map((k) => [k, full[k]])));
    const text = JSON.stringify(copy);
    for (const word of ["Exports are stable", "Billing launch", "Export limit", "How many rows", "Pull request #171", "sam", "alice", "speed", "Every export finishes"]) assert.ok(!text.includes(word), `${name}: ${word}`);
    assert.deepEqual(copy.goals.goals.map((g) => [g.id, g.day, g.state, g.slack, g.helps, g.proof, g.steps?.completed.at, g.steps?.proven?.at]), full.goals.goals.map((g) => [g.id, g.day, g.state, g.slack, g.helps, g.proof, g.steps?.completed.at, g.steps?.proven?.at]));
    const events = full.goalNews?.events ?? full.goalStory.events;
    assert.deepEqual((copy.goalNews ?? copy.goalStory).events.map((e) => [e.at, e.goal, e.k, e.slack]), events.map((e) => [e.at, e.goal, e.k, e.slack]));
    const drawn = await drawGoals(name, { query, deps, role: "agent", live: true });
    assert.doesNotMatch(drawn.html, /Exports are stable|Billing launch|Export limit/);
    assert.match(said(drawn.html), /6 days of slack|24 Oct/);
  }
});

test("a name with markup in it is text on both pages, the map, the forms and the page's title", async () => {
  const evil = `<img src=x onerror=alert(1)>"'&`;
  const sample = { goals: GOALS.map((g) => (g.id === ID.exports ? { ...g, name: evil, why: evil } : g)) };
  for (const [name, query] of [["goals", ""], ["goals", "view=map"], ["goals", "form=new"], ["goal", `id=${ID.exports}`], ["goal", `id=${ID.exports}&form=change`], ["goal", `id=${ID.invoices}&form=help`]]) {
    const html = await page(name, query, { sample });
    assert.ok(!html.includes("<img src=x"), `${name}?${query}`);
    assert.ok(html.includes("&lt;img src=x"), `${name}?${query} says it`);
  }
});

test("an address keeps what it asks, and one that asks something else is refused without repeating it", () => {
  for (const [name, query] of [["goals", "view=map"], ["goals", "show=late"], ["goals", "project=api"], ["goals", `open=${ID.launch}`], ["goals", "open=none"], ["goals", "rows=all"], ["goals", "news=moved&all=1"], ["goals", "project=web&form=new"], ["goal", `id=${ID.exports}&form=help`], ["goal", `id=${ID.exports}&all=1`]]) {
    const parsed = parsePageQuery(name, new URLSearchParams(query));
    assert.ok(parsed.query, `${name}?${query}: ${parsed.refusal}`);
    const again = new URLSearchParams(pageQueryString(name, parsed.query));
    assert.deepEqual(parsePageQuery(name, again).query, parsed.query, `${name}?${query} came back as ${again}`);
  }
  for (const [name, query] of [["goals", "view=evil-word"], ["goals", "show=evil-word"], ["goals", "project=Evil%20word"], ["goals", "open=evil-word"], ["goals", "news=evil-word"], ["goals", "form=evil-word"], ["goal", ""], ["goal", "id=evil-word"], ["goal", `id=${ID.exports}&form=evil-word`], ["goals", "extra=evil-word"]]) {
    const { refusal, query: got } = parsePageQuery(name, new URLSearchParams(query));
    assert.ok(typeof refusal === "string" && got === undefined, `${name}?${query} is refused`);
    assert.doesNotMatch(refusal, /evil/i);
  }
});

test("each kind of event is said in one line: what, why, and what it did to the slack or to the goals above", () => {
  const goals = goalsData(SAMPLE).goals;
  const ctx = { by: new Map(goals.map((g) => [g.id, g])), parts: new Map([["api/exports", "Exports"]]), titles: { "github:acme/api#1": "Export limit" }, today: Math.floor(PAGES_NOW / DAY), operator: true };
  const base = { at: PAGES_NOW, goal: ID.exports };
  const sam = { by: "sam", role: "person" };
  const ref = "github:acme/api#1";
  const rows = [
    [{ k: "made", ...sam }, "sam made Exports are stable", null, null], [{ k: "ended", ...sam }, "sam ended Exports are stable", null, null], [{ k: "again", ...sam }, "sam went on with Exports are stable", null, null],
    [{ k: "completed", on: "api/exports" }, "Exports are stable is completed", "Exports works", null], [{ k: "completed", ref }, "Exports are stable is completed", "Export limit was the last", null], [{ k: "tested", on: "api/exports" }, "A test of main passed", "for Exports are stable", null], [{ k: "proven", on: "api/exports" }, "Exports are stable is proven", "it held for 7 days", null], [{ k: "proven", on: ID.checkout }, "Exports are stable is proven", "Checkout works was the last", null],
    [{ k: "back", to: "completed", on: ID.checkout }, "Exports are stable is not proven any more", "Checkout works is not", null], [{ k: "completed", ...sam }, "Exports are stable is completed", "sam said so", null], [{ k: "completed", on: ID.checkout }, "Exports are stable is completed", "Checkout works was the last", null],
    [{ k: "back", on: "api/exports", slack: ["completed", 3], above: [{ goal: ID.launch, count: [1, 4] }] }, "Exports are stable is not completed any more", "Exports broke", "Billing launch: 1 of 4 completed"],
    [{ k: "part", on: "api/exports", to: "broke" }, "Exports broke", "for Exports are stable", null], [{ k: "late", ref, slack: [2, -3] }, "Exports are stable is late", "Export limit", "2 days of slack, then 3 days late"],
    [{ k: "intime", ref, slack: [-1, 2] }, "Exports are stable is on time again", "Export limit", "1 day late, then 2 days of slack"], [{ k: "slack", ref, slack: [8, 1] }, "Export limit changed its forecast", null, "8 to 1 day"], [{ k: "slack", slack: ["later", 9] }, "Its work changed", null, "not in time, then 9 days of slack"], [{ k: "slack", slack: [6, "unknown"] }, "What is known of Exports are stable changed", null, "6 days of slack, then slack not known"],
    [{ k: "day", ...sam, from: dayOn(12), to: dayOn(16), slack: [1, 5] }, "sam moved Exports are stable", "from 20 Oct to 24 Oct", "1 to 5 days"], [{ k: "waits", ref, line: "How many?" }, "Exports are stable waits for you", "How many?", null],
    [{ k: "waited", ref, ms: 3 * 3_600_000 }, "Exports are stable has its answer", "after 3 hours", null], [{ k: "done", ref }, "Export limit is done", null, null],
    [{ k: "helps", on: ID.launch, ...sam }, "sam let Exports are stable help Billing launch", null, null], [{ k: "unhelps", on: ID.launch, ...sam }, "Exports are stable no longer helps Billing launch", null, null], [{ k: "words", ...sam }, "sam changed what Exports are stable says", null, null],
  ];
  for (const [event, title, text, effect] of rows) {
    const e = goalEventOf({ ...base, ...event });
    assert.ok(e !== null, `${event.k} is an event the store keeps`);
    assert.deepEqual(eventWords(e, ctx), { title, text, effect }, event.k);
    // Without the names nothing breaks, and nothing of them is said.
    const plain = eventWords(e, { ...ctx, by: new Map(), parts: new Map(), titles: {}, operator: false });
    assert.doesNotMatch(JSON.stringify(plain), /Exports|Billing|Checkout|Export limit|undefined|null of/, event.k);
  }
  assert.deepEqual(new Set(rows.map(([e]) => e.k)).size, 18, "every kind there is");
});

test("a request that holds up two goals stands before one that holds up one, and each is named once", async () => {
  const goals = goalsData(SAMPLE).goals;
  const holds = holdsOf(goals);
  assert.deepEqual(holds.map((h) => h.ref ?? h.h?.ref).sort(), ["github:acme/api#131", "github:acme/api#170"]);
  const only = [{ ...goals[0], id: "g1", holds: [{ id: "x", kind: "question", ref: "github:acme/web#1", at: 1, next: true }] }, ...["g2", "g3"].map((id) => ({ ...goals[0], id, holds: [{ id: "y", kind: "approval", ref: "github:acme/web#2", at: 2, next: true }] }))];
  assert.deepEqual(holdsOf(only).map((h) => h.ref ?? h.h?.ref), ["github:acme/web#2", "github:acme/web#1"]);
});

test("what a person can do is one form at a time, and a console that takes no changes, or a goal that is ended, offers what still can be done", async () => {
  const formOf = async (form, id = ID.exports, more = {}) => panel(await page("goal", `id=${id}&form=${form}`, more), "p-wgp-form");
  const actions = (html) => [...new Set([...html.matchAll(/data-action="([^"]+)"/g)].map((m) => m[1]))];
  // Close goes back to where the form was opened: under The rest of it, or the buttons on top.
  for (const form of ["belongs", "help", "task", "reached", "end"]) assert.match(await formOf(form), /href="[^"]*#p-wgp-rest"[^>]*>Close/, form);
  for (const form of ["change", "part"]) assert.doesNotMatch(await formOf(form), /#p-wgp-rest/, form);
  assert.match(panel(await page("goals", `form=new&helps=${ID.answers}`), "p-wgl-new"), new RegExp(`href="[^"]*${ID.answers}#p-wgd-rest"[^>]*>Close`), "Add a subgoal stands under The rest of it");
  // The fold of what belongs to it is open where it was asked for, also of a goal that has none of it.
  const bare = GOALS.find((g) => g.ended === undefined && g.parts.length === 0 && (g.projects ?? []).length === 0 && g.label === undefined)?.id;
  for (const [form, open] of [["belongs", true], ["part", true], ["change", false]]) assert.equal((await formOf(form, bare)).includes('<details class="wf-fold" open>'), open, `${form} of ${bare}`);
  assert.deepEqual(await Promise.all(["change", "help", "task", "end"].map(async (form) => actions(await formOf(form)))), [["goal-change"], ["goal-help"], ["goal-task"], ["goal-end"]]);
  assert.deepEqual(actions(await formOf("reached", ID.answers)), ["goal-reached"]);
  assert.equal(await formOf("reached", ID.launch).then(actions).then((a) => a.length), 0, "a goal with subgoals is completed by them alone");
  assert.deepEqual(actions(await formOf("end", ID.old)), ["goal-end"], "an ended goal can go on");
  assert.equal(actions(await formOf("change", ID.old)).length, 0);
  for (const form of GOAL_FORMS) assert.equal((await formOf(form, ID.exports, { readOnly: true })).includes("<form"), false, form);
  assert.deepEqual(actions(panel(await page("goals", "form=new"), "p-wgl-new")), ["goal-make"]);
  for (const name of ["goal-make", "goal-change", "goal-help", "goal-task", "goal-end", "goal-reached", "goal-place"]) assert.ok(GOAL_SET_ACTION_NAMES.includes(name));
});

test("a link fills in a new goal whole, its words are text, and no other address of the page has them (issue #1912)", async () => {
  const fields = { name: "Customers can pay by invoice", why: "A customer without a card can still buy.", day: dayOn(60), label: "invoices" };
  const html = panel(await page("goals", goalLink({ ...fields, helps: ID.launch, project: "api" })), "p-wgl-new");
  for (const [key, value] of Object.entries(fields)) assert.match(html, new RegExp(`<input id="wgn-${key}"[^>]* value="${value}"`), key);
  assert.match(html, new RegExp(`name="helps" value="${ID.launch}" checked`));
  assert.match(html, /name="projects" value="api" checked/);
  assert.match(html, /<details class="wf-fold" open>/, "the label stands in sight");
  assert.match(said(html), /A link filled this in\. Nothing is made before you confirm\./);
  assert.doesNotMatch(said(html), /gone by|is not there/);
  // Nothing says so where nobody filled anything in.
  assert.doesNotMatch(said(await page("goals", `form=new&helps=${ID.launch}&project=api`)), /A link filled/);
  for (const more of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.ok(!(await page("goals", goalLink(fields), more)).includes("<form class=\"act wf-cardform\""), JSON.stringify(more));
  const whole = await page("goals", goalLink({ ...fields, show: "late", project: "api" }));
  const links = [...whole.slice(whole.indexOf("<main")).matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(links.some((href) => href.includes("form=new")), "the tabs keep the form");
  // Reload alone is this very address again.
  const held = links.filter((href) => /invoice|card|why=|label=|name=/.test(href));
  assert.equal(held.length, 1, held.join(" "));
  assert.match(whole.slice(whole.indexOf(`href="${held[0]}"`)).split("</a>")[0], /Reload$/);
  const evil = `<img src=x onerror=alert(1)>"'&`;
  const marked = await page("goals", goalLink({ name: evil, why: evil, label: evil }));
  assert.ok(!marked.includes("<img src=x") && marked.includes("&lt;img src=x"));
});

test("a link with a day that went by, or a goal or project that is not there, says so beside the empty field (issue #1912)", async () => {
  const form = async (more) => { const html = panel(await page("goals", goalLink(more)), "p-wgl-new"); return [html, said(html)]; };
  const [late, words] = await form({ day: dayOn(-1) });
  assert.match(words, /Its day has gone by, so By is empty\. Pick another\./);
  assert.match(late, /<input id="wgn-day"[^>]* value=""/);
  assert.doesNotMatch((await form({ day: dayOn(0) }))[1], /gone by/, "today is a day");
  for (const helps of [ID.old, "g0000000000aa"]) assert.match((await form({ helps }))[1], /The goal it was to help is not there, or was ended\./, helps);
  assert.match((await form({ project: "gone" }))[1], /The project it names is not there\./);
  // A link that names these two alone holds no goal's words, and says the same of them.
  const two = said(panel(await page("goals", `form=new&helps=${ID.old}&project=gone`), "p-wgl-new"));
  assert.match(two, /The goal it was to help is not there, or was ended\. The project it names is not there\./);
  assert.doesNotMatch(two, /A link filled/);
  // What could not be read is not said to be gone.
  const unsure = said(panel(await page("goals", goalLink({ helps: "g0000000000aa", project: "api" }), { data: (d) => ({ ...d, goals: { ...d.goals, newer: 1 }, snapshot: { ...d.snapshot, projects: { problem: "x" } } }) }), "p-wgl-new"));
  assert.match(unsure, /or a newer release of pi-dispatch wrote it\. The projects could not be read, so the one it names is not ticked\./);
});

test("the Assistant beside a goal a link filled in is told the page and none of its words, in an address it takes (issue #1912)", async () => {
  const link = goalLink({ why: "A customer without a card can still buy. ".repeat(12).trim(), helps: ID.launch });
  const { data } = await drawGoals("goals", { query: link });
  const { html } = await renderPage("goals", { query: parsePageQuery("goals", new URLSearchParams(link)).query, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, flash: null, maxStreams: 4, fleetChat: { declared: true, dock: "open" } });
  const { path: about } = JSON.parse(decodeURIComponent(/data-chat-about="([^"]*)"/.exec(String(html))[1]));
  assert.ok(typeof about === "string" && about.startsWith("/goals?") && about.includes("form=new") && about.includes(ID.launch), String(about));
  assert.doesNotMatch(about, /invoice|card|why|name=|label/);
  assert.ok(about.length <= 300);
});

test("what a link fills in is held to what a goal may hold, goes with the form alone, and is never repeated (issue #1912)", () => {
  const long = (n) => "évil".repeat(Math.ceil(n / 4)).slice(0, n);
  const parse = (more) => parsePageQuery("goals", new URLSearchParams(goalLink(more)));
  for (const [more, why] of [
    [{ name: long(121) }, "name must be 1 to 120 characters"], [{ name: long(300) }, "name must be 1 to 120 characters"], [{ name: "évil\névil" }, "name must be on one line"], [{ name: "  " }, "name must be 1 to 120 characters"],
    [{ why: long(601) }, "why is longer than 600 characters"], [{ why: "évil\névil" }, "why must be on one line"], [{ why: "évil\u0000" }, "why holds a control character"],
    [{ day: "2027-02-30" }, "day must be a real day from 2000 to 2099, such as 2027-01-15"], [{ day: "évil" }, "day must be a real day from 2000 to 2099, such as 2027-01-15"], [{ label: long(101) }, "label must be 1 to 100 characters"], [{ label: "  " }, "label must be 1 to 100 characters"], [{ why: "évil\tévil" }, "why must be on one line"], [{ why: "évil\révil" }, "why must be on one line"],
  ]) assert.equal(parse(more).refusal, why);
  assert.match(parse({ name: "évil\u202e" }).refusal, /^name holds /);
  for (const key of ["name", "why", "day", "label"]) {
    const value = key === "day" ? "2027-01-15" : "évil";
    for (const form of ["", "&form=pi", "&form=proposed"]) assert.equal(parsePageQuery("goals", new URLSearchParams(`${key}=${encodeURIComponent(value)}${form}`)).refusal, `${key} goes with form=new`);
    assert.equal(parsePageQuery("goals", new URLSearchParams(`form=new&${key}=${value}&${key}=${value}`)).refusal, `${key} is given more than once`);
  }
  const full = { name: long(120), why: long(600), day: "2027-01-15", label: long(100), helps: ID.launch };
  const { query } = parse(full);
  assert.deepEqual({ ...query }, { form: "new", ...full });
  assert.deepEqual({ ...parse({ name: "  Pay by invoice ", why: " So they buy. ", label: " invoices " }).query }, { form: "new", name: "Pay by invoice", why: "So they buy.", label: "invoices" }, "without the spaces around it");
  // No other page gets the room of a sentence, also not for a key of the same name.
  const refusals = Object.keys(PAGES).filter((name) => name !== "goals").flatMap((name) => ["name", "label"].map((key) => parsePageQuery(name, new URLSearchParams({ [key]: "a".repeat(300) })).refusal)).filter((why) => !/ page takes /.test(why));
  assert.ok(refusals.length >= 10 && refusals.every((why) => /^(name|label) is longer than 256 characters$/.test(why)), refusals.join("; "));
  assert.deepEqual(parsePageQuery("goals", new URLSearchParams(pageQueryString("goals", query))).query, query);
});

test("a goal that was made opens on its own page, and one taken out again leads back to Goals (issue #1724)", async () => {
  const form = await page("goals", "form=new");
  assert.deepEqual(await wentTo("goal-make", form, "/goals?form=new", { goalMade: ID.exports }), [`/goals/${ID.exports}`]);
  assert.deepEqual(await wentTo("goal-make", form, "/goals?form=new", { goalMade: "//elsewhere" }), [], "only a goal's id is followed");
  const undo = form.replace('data-action="goal-make"', 'data-action="goal-unmake"');
  assert.deepEqual(await wentTo("goal-unmake", undo, `/goals/${ID.exports}`, {}), ["/goals"], "its own page is gone");
});

test("a goal of projects.json is a goal at once with its tasks, and once it was changed here the page says that the file has another day", async () => {
  const projects = SAMPLE.projects.map((p) => (p.id === "web" ? { ...p, goal: { name: "Autumn release", date: dayOn(20) } } : p));
  const sample = { projects, goals: [], set: {}, kept: {}, done: {} };
  const own = goalsData({ ...SAMPLE, ...sample }).goals;
  assert.deepEqual(own.map((g) => [g.name, g.from, g.day, g.path.map((t) => t.ref)]), [["Autumn release", "file", dayOn(20), ["github:acme/web#520", "github:acme/web#415"]]]);
  const id = own[0].id;
  assert.match(said(await page("goal", `id=${id}`, { sample })), /Autumn release/);
  const stored = { v: 1, id, name: "Autumn release", day: dayOn(25), helps: [], projects: ["web"], parts: [], made: { at: PAGES_NOW - DAY, by: "sam", role: "person" } };
  const html = said(await page("goal", `id=${id}`, { sample: { ...sample, goals: [stored] } }));
  assert.match(html, /projects\.json/, "says where the other day stands");
  assert.match(html, new RegExp(`${Number(dayOn(20).slice(8))} Oct`));
});

test("goals that could not be read are not none: both pages say so, offer no form, and one that is gone answers 404", async () => {
  const down = { ...(await goalDepsOf()), goals: { shown: async () => ({ unreadable: "timeout" }), news: async () => ({ unreadable: "timeout" }) } };
  const goals = await page("goals", "form=new", { deps: down });
  assert.match(said(goals), /could not be read/);
  assert.doesNotMatch(goals, /No goals yet|data-action="goal-make"/);
  const one = await drawGoals("goal", { query: `id=${ID.exports}`, deps: down });
  assert.equal(one.status, 200, "not known is not gone");
  assert.doesNotMatch(said(one.html), /There is no such goal/);
  assert.equal((await drawGoals("goal", { query: "id=g00000000beef" })).status, 404);
  assert.match(said(await page("goals", "", { sample: { unread: ["g0000000000ff"] } })), /1 goal[^.]*newer release/);
});

test("a task in Later counts once in what is to go, also where the goal's detail did not answer", async () => {
  const sample = { roadmaps: { ...SAMPLE.roadmaps, docs: road("docs", { later: [7] }) }, set: { ...SAMPLE.set, [gh("docs", 7)]: { goal: ID.answers, by: "sam", role: "person", at: ago(3) } } };
  for (const detail of [undefined, async () => ({ unreadable: "timeout" })]) {
    const deps = await goalDepsOf(sample);
    if (detail !== undefined) deps.goals.detail = detail;
    const { html } = await drawGoals("goal", { query: `id=${ID.answers}`, deps });
    assert.match(html.slice(html.indexOf('<section id="p-goal-track"')).replace(/<[^>]+>/g, " "), /\s1 task to go/);
  }
});

test("Projects, a project and the Timeline show the same goals, by the same slack", async () => {
  const deps = await goalDepsOf();
  const shown = goalsData(SAMPLE).goals.find((g) => g.id === ID.exports);
  assert.equal(shown.slack.days, 6);
  const panels = await livePanels("projects-timeline", "", deps);
  assert.match(said(Object.values(panels).join(" ")), /Exports are stable/);
  for (const [name, query] of [["projects", ""], ["project-home", "id=api"]]) {
    const html = said(Object.values(await livePanels(name, query, deps)).join(" "));
    assert.match(html, /Exports are stable/, name);
    if (name === "project-home") assert.match(html, /6 days of slack/, name);
  }
});

test("a part's name leaves in no id: an agent reads which project has the part, and its state", () => {
  const part = "acme-corp-buyout-page-e414fc";
  const goal = { ...{ id: ID.exports, state: "work", slack: { word: "none", days: null } }, parts: [{ project: "api", part, name: "Acme Corp buyout page", state: "broke", since: 5 }] };
  const copy = agentReadProjection({ goals: { at: 1, today: 1, newer: 0, goals: [goal], free: [{ ref: "github:acme/api#9", project: "api", two: [ID.exports, ID.launch] }] }, goalNews: { events: [{ at: 1, goal: ID.exports, k: "back", on: `api/${part}` }, { at: 1, goal: ID.exports, k: "back", on: ID.vat }] } });
  assert.doesNotMatch(JSON.stringify(copy), /buyout/i);
  assert.deepEqual(copy.goals.goals[0].parts, [{ project: "api", part: null, name: null, state: "broke", since: 5 }]);
  assert.deepEqual(copy.goalNews.events.map((e) => e.on), ["api/part", ID.vat]);
  assert.deepEqual(copy.goals.free, [{ ref: "github:acme/api#9", project: "api", two: [ID.exports, ID.launch] }]);
});

test("a task that fits two goals is said with both, and to a viewer with how many", () => {
  const free = [140, 141, 142, 143].map((n) => ({ ref: `github:acme/api#${n}`, project: "api", two: [ID.exports, ID.launch] }));
  const seen = (role, tasks = free) => said(String(goalsHolds({ query: {}, role, data: { now: PAGES_NOW, goals: { ...goalsData(SAMPLE, role === "operator"), free: tasks }, goalTitles: {}, snapshot: { projects: { projects: SAMPLE.projects } } } })));
  assert.match(seen("operator"), /api#140 fits Exports are stable and Billing launch, so it is for none of them\./);
  assert.match(seen("operator"), /1 more task fits two goals or more/);
  assert.doesNotMatch(seen("operator", free.slice(0, 3)), /more task/);
  assert.match(seen("viewer"), /api#140 fits 2 goals, so it is for none of them\./);
  assert.doesNotMatch(seen("viewer"), /Exports are stable|Billing launch/);
});

// ---- pi's part of the page (INT-GOALS-DRAFTS) ------------------------------------------------------------------------------------

const TIPS = "p-wgl-tips", PROPOSAL = "p-wgl-proposal", MAY = "p-wgl-may";
const pi = (looks, more = {}) => ({ told: { pi: { looks, ...more } } });
/** The words of a panel; "" where it is not drawn. */
const drawn = (html, id) => said(panel(html, id).replace(/^<section [^>]*>/, ""));

test("what pi suggests is an operator's on a console that takes changes: nobody else reads a name of it, and the page asks nothing for them", async () => {
  const own = said(panel(await page("goals", "", pi([lookOf()])), TIPS));
  assert.match(own, /Give 2 tasks without a goal a place api 1 web 1 Look at it Not now New subgoal: Refunds are right Invoices are right by/);
  for (const more of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) {
    const html = await page("goals", "form=proposed", { ...pi([lookOf()]), ...more });
    assert.equal(drawn(html, TIPS), "", JSON.stringify(more));
    assert.doesNotMatch(html, /Refunds are right|data-action="goals-/, JSON.stringify(more));
  }
  let asked = 0;
  const deps = await goalDepsOf({}, { pi: { looks: [lookOf()] } });
  deps.goalsDrafts = { ...deps.goalsDrafts, page: async () => { asked += 1; return { unreadable: "timeout" }; } };
  const query = parsePageQuery("goals", new URLSearchParams("")).query;
  for (const role of ["viewer", "agent"]) await loadPageData("goals", query, deps, { role });
  assert.equal(asked, 0);
  const data = await loadPageData("goals", query, deps, { role: "operator" });
  assert.equal(asked, 1);
  assert.equal(agentReadProjection(data).goalsPi, null);
  assert.match(said(panel((await drawGoals("goals", { deps })).html, TIPS)), /could not be read/);
});

test("what a session proposed is read for a person who changes things on the page alone: no viewer, agent or Assistant, and no agent's copy", async () => {
  let asked = 0;
  const deps = await goalDepsOf({}, { asked: [askedOf()] });
  const { page } = deps.goalsAsked;
  deps.goalsAsked = { ...deps.goalsAsked, page: async () => { asked += 1; return page(); } };
  const query = parsePageQuery("goals", new URLSearchParams("")).query;
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }]) {
    const data = await loadPageData("goals", query, deps, who);
    assert.ok(!JSON.stringify(data).includes("the launch needs them") && !("goalsAsked" in data), JSON.stringify(who));
  }
  assert.equal(asked, 0);
  const data = await loadPageData("goals", query, deps, { role: "operator" });
  assert.deepEqual([asked, data.goalsAsked.open.length, data.goalsAsked.open[0].fits], [1, 1, true]);
  assert.equal(agentReadProjection(data).goalsAsked, null);
});

test("four proposals of sessions are drawn whole, and the rest are counted", async () => {
  const asked = Array.from({ length: 6 }, (_, i) => askedOf({ id: `s${String(i).repeat(16)}`, session: `session-${i}`, proposed: [{ k: "new", goal: `g0000000000f${i}`, name: `Docs ${i}`, why: null }] }));
  const html = panel((await drawGoals("goals", { told: { asked } })).html, "p-wgl-asked");
  assert.equal(html.match(/data-action="goals-keep"/g).length, 4);
  assert.match(said(html), /2 more proposals after these\./);
});

test("Goals does not load again over a tick a person took out of a session's proposal", async () => {
  const { html } = await drawGoals("goals", { told: { asked: [askedOf()], pi: { looks: [lookOf({ state: "running", proposed: undefined, startedAt: new Date(PAGES_NOW).toISOString() })] } } });
  assert.match(html, /data-goals-draft-pending/);
  const w = await runConsoleScript(CONSOLE_SCRIPT, html, { url: "/goals" });
  const box = w.document.querySelector("#p-wgl-asked input[type=checkbox]");
  box.checked = false;
  w.tick(5_000);
  assert.equal(w.location.reloads, 0);
  box.checked = true;
  w.tick(5_000);
  assert.equal(w.location.reloads, 1);
});

test("the proposal has a box for each change, ticked, with its place, and a goal that is made stands once with what it helps", async () => {
  const html = panel(await page("goals", "form=proposed", pi([lookOf()])), PROPOSAL);
  assert.deepEqual([...html.matchAll(/<input class="bx" type="checkbox" id="[^"]+" name="keep" value="(\d+)" data-in-list="keep" checked>/g)].map((m) => m[1]), ["0", "2", "3", "4"], "the link of the new goal goes with it");
  assert.match(said(html), /New subgoal: Refunds are right Helps Billing launch\. Two tasks are about refunds\./);
  assert.match(said(html), /belongs to Exports are stable It had no goal\. It changes the same endpoint\./);
  assert.match(said(html), /Exports are stable 6 days of slack then 2 days of slack/);
  assert.match(html, new RegExp(`data-action="goals-keep"[\\s\\S]*name="draft" value="${LOOK}"`));
  assert.match(html, /<form class="act" data-action="goals-leave" data-at-once/);
  assert.match(said(html), /Nothing changes before you confirm, and one Undo takes all of it back\./);
  assert.match(said(panel(await GOALS_DRAW["goals-pi-words.operator"](), PROPOSAL)), /You asked: Put the refunds together\./);
  // Out of date: no change of it can be kept, and nothing of it is named.
  const old = panel(await GOALS_DRAW["goals-pi-old.operator"](), PROPOSAL);
  assert.match(said(old), /out of date The goals changed in the meantime\. pi makes it again, and nothing of the old one is saved\. Make it again/);
  assert.doesNotMatch(old, /goals-keep|Refunds/);
  assert.match(said(panel(await page("goals", "form=proposed", pi([lookOf({ answer: { at: "2026-10-01T00:00:00.000Z", by: "sam", no: true } })])), PROPOSAL)), /no proposal here any more/);
});

test("a reason and a new name are a model's words: nothing of them is markup", async () => {
  const look = lookOf({ proposed: [{ k: "new", goal: "g0000000000aa", name: "<img src=x>", why: "<script>alert(1)</script>" }, { k: "task", ref: gh("api", 97), goal: "g0000000000aa", why: null }] });
  for (const query of ["", "form=proposed"]) assert.doesNotMatch(await page("goals", query, pi([look])), /<img src=x>|<script>alert/);
});

test("what pi did stands a day with one Undo, a look that is under way draws the page again, and each end says what it cost", async () => {
  const did = panel(await GOALS_DRAW["goals-pi-did.operator"](), TIPS);
  assert.match(said(did), /pi gave 1 task a goal/);
  assert.match(did, new RegExp(`data-action="goals-undo"[\\s\\S]*name="draft" value="${LOOK}"[\\s\\S]*name="of" value="did"`));
  const doneAt = (hours) => lookOf({ proposed: [], did: [{ k: "task", ref: gh("api", 163), goal: ID.exports, why: null }], back: { goals: [], set: [[gh("api", 163), null, ID.exports]] }, at: new Date(PAGES_NOW - hours * 3_600_000).toISOString(), endedAt: new Date(PAGES_NOW - hours * 3_600_000).toISOString() });
  assert.notEqual(drawn(await page("goals", "", pi([doneAt(23)])), TIPS), "");
  assert.equal(drawn(await page("goals", "", pi([doneAt(25)])), TIPS), "");
  assert.equal(drawn(await page("goals", "", pi([{ ...doneAt(1), undone: new Date(PAGES_NOW).toISOString() }])), TIPS), "");
  const running = panel(await GOALS_DRAW["goals-pi-looks.operator"](), TIPS);
  assert.match(running, /data-goals-draft-pending/);
  assert.match(running, /data-action="goals-organise-stop"/);
  const end = async (more) => said(panel(await page("goals", "", pi([lookOf({ state: "failed", proposed: undefined, ...more })])), TIPS));
  assert.match(await end({ why: "budget", costMicros: 0 }), /No room for a look now A limit of the deployment is reached\. Nothing was spent\./);
  assert.match(await end({ why: "no-draft", costMicros: null }), /Its whole cap, \$0\.40, counts as spent\./);
  assert.match(await end({ state: "lost" }), /nothing asks again by itself/);
  // One that ended while it saved: what of it is so stands as what pi did, and where nothing is, that is said.
  const cut = (goal) => page("goals", "", pi([lookOf({ why: "stopped", costMicros: 12_000, proposed: [], did: [{ k: "task", ref: gh("api", 163), goal, why: null }], back: { goals: [], set: [[gh("api", 163), null, goal]] } })]));
  assert.match(said(panel(await cut(ID.fast), TIPS)), /The look did not finish It ended while it was saving, and nothing of that is in the goals\. It cost \$0\.01\./);
  assert.match(said(panel(await cut(ID.exports), TIPS)), /pi gave 1 task a goal/);
  assert.doesNotMatch(said(panel(await cut(ID.exports), TIPS)), /did not finish/);
  // One that found nothing to change says so to who asked, and to nobody where pi looked by itself: the panel is then gone.
  const empty = { proposed: [], did: [] };
  assert.match(said(panel(await page("goals", "", pi([lookOf({ ...empty, auto: false, by: "sam" })])), TIPS)), /Nothing to organise/);
  assert.equal(drawn(await page("goals", "", pi([lookOf(empty)])), TIPS), "");
});

test("what pi may do is a switch for each kind and none for completed, proven and ended, and the press is not offered where no look can be made", async () => {
  const html = panel(await GOALS_DRAW["goals-pi-may.operator"](), MAY);
  const knobs = [...html.matchAll(/<form class="act" data-action="goals-may"( data-at-once)? autocomplete="off"><input type="hidden" name="what" value="([a-z]+)"><input type="hidden" name="on" value="(true|false)">/g)].map((m) => [m[2], m[3], m[1] !== undefined]);
  assert.deepEqual(knobs, [["look", "false", true], ["task", "false", true], ["link", "true", false], ["shape", "true", false], ["words", "true", false]], "off is done at once, on is previewed");
  assert.match(said(html), /Say that a goal is completed or proven never: its tasks and parts show it End a goal only you/);
  assert.match(said(html), /At most \$0\.40 a time, and 4 a day by itself\./);
  assert.match(html, /data-action="goals-organise"/);
  const off = panel(await page("goals", "form=pi", pi([], { on: { look: false, task: false } })), MAY);
  assert.match(said(off), /pi does nothing by itself\. Organise with pi still works, and it asks you for everything\. It looks when you ask\./);
  assert.match(off, /data-action="goals-organise"/);
  for (const [terms, words] of [[{ capMicros: 0 }, /turned off here: PI_GOALS_LOOK_COST_USD is 0/], [{ capMicros: null }, /does not read here/], [{ needsMicros: 900_000 }, /One look with anthropic\/claude-x can cost up to \$0\.90, and a look may spend \$0\.40 here/]]) {
    const no = panel(await page("goals", "form=pi", pi([], { terms })), MAY);
    assert.match(said(no), words);
    assert.doesNotMatch(no, /data-action="goals-organise"/);
    // With every switch off too, it does not say that the press still works right under why it does not.
    const none = said(panel(await page("goals", "form=pi", pi([], { terms, on: { look: false, task: false } })), MAY));
    assert.match(none, /pi does nothing by itself\.$/);
    assert.doesNotMatch(none, /still works/);
  }
});

test("a goal's page has the decisions it waits for, to answer there: those that hold up a task it needs, and on a goal that helps no other those that hold up none (#1706)", async () => {
  const on = async (id, opts = {}) => /<section id="p-wgp-ask" data-panel>([^]*?)<\/section>\s*(?:<\/div>|<section)/.exec((await drawGoals("goal", { query: `id=${id}`, decide: DECIDE, ...opts })).html)?.[1] ?? "";
  const asked = (html) => [...html.matchAll(/name="decision" value="(D\d)"/g)].map((m) => m[1]);
  const launch = await on(ID.launch);
  assert.deepEqual(asked(launch), ["D1", "D3"], "D2 holds up a task that no goal needs");
  assert.deepEqual([...launch.matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]), ["parked-answer", "parked-answer", "decision-answer", "decision-answer"], "after the answers of its first request");
  assert.match(launch, /Suggested: Free until March/);
  assert.deepEqual(asked(await on(ID.invoices)), ["D1"], "a goal that helps another has the ones that hold up its own tasks");
  assert.deepEqual(asked(await on(ID.answers)), [], "a goal of another project has none");
  // A viewer reads how many, and a console that takes no change says what is asked and offers no answer.
  const viewer = await on(ID.launch, { role: "viewer" });
  assert.deepEqual(asked(viewer), []);
  assert.match(viewer, /billing&#39;s goal waits for 3 decisions|billing's goal waits for 3 decisions/);
  for (const d of DECIDE) assert.ok(!viewer.includes(d.question.slice(0, 20)), d.id);
  const readOnly = await on(ID.launch, { readOnly: true });
  assert.ok(readOnly.includes("Charge for exports at launch") && !readOnly.includes("data-action="));
});

test("issue #1792: a goal's first request is answered on the goal's own page, as Home has it", async () => {
  const ask = (page) => { const at = page.indexOf('id="p-wgp-ask"'); return page.slice(at, page.indexOf("</section>", at)); };
  const words = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const page = async (name) => ask(String(await GOALS_DRAW[name]()));
  const own = await page("goal.operator");
  assert.match(words(own), /It waits for you .*2 requests .*Holds up 3 goals .*How many rows may one export hold\? .*pi suggests 50,000 rows\. 98 of 100 exports are smaller than that\. .*50,000 rows .*A million rows .*Something else .*Details .*Pull request #171 changes the export format\./);
  assert.match(own, new RegExp(`data-action="parked-answer"[^]*?name="jobId" value="${GOAL_PARKED[0].jobId}"`));
  // Who looks along reads what kind it is and where; one who may change nothing has no button that answers; words that were not read are said so, and the task's title stands for them.
  const viewer = await page("goal.viewer");
  assert.ok(!/data-action|How many rows|50,000|98 of 100/.test(viewer), viewer);
  assert.ok(!(await page("goal-ask-read-only.operator")).includes("data-action"));
  assert.match(words(await page("goal-ask-unread.operator")), /Export limit .*Its words could not be read just now\./);
  // Its story does not say again what stands above in words: there it names the task. Where the words above were not read, or it is not asked there, the story has them.
  const told = async (name) => words(panelOf(String(await GOALS_DRAW[name]()), "p-wgp-story"));
  for (const name of ["goal.operator", "goal-ask-read-only.operator"]) assert.match(await told(name), /10:39 UTC It waits for you Export limit 5 Oct/, name);
  for (const name of ["goal-ask-unread.operator", "goal-ask-gone.operator", "goal-ask-answered.operator"]) assert.match(await told(name), /10:39 UTC It waits for you How many rows may one export hold\?/, name);
  // A question whose title is cut above keeps its whole words in the story, whichever length it has.
  for (const n of [60, 109, 110, 111, 126, 140, 200]) {
    const long = `${"How many rows may one export hold for each of the accounts that ask for it at once and ".repeat(3).slice(0, n - 5).trim().padEnd(n - 5, "x")} end?`;
    const html = String((await drawGoals("goal", { query: `id=${ID.exports}`, told: { words: { text: long }, events: EVENTS.map((e) => (e.k === "waits" && e.goal === ID.exports ? { ...e, line: long } : e)) } })).html);
    assert.ok(words(`${ask(html)} ${panelOf(html, "p-wgp-story")}`).includes(" end?"), `${n} characters`);
  }
  // Needs you has it no more: the goal still says what it waits for, with the way to it.
  const gone = await page("goal-ask-gone.operator");
  assert.match(words(gone), /How many rows may one export hold\? .*Answer it/);
  assert.ok(!gone.includes("data-action"));
  assert.ok(!(await page("goal-ask-gone.viewer")).includes("How many rows"));
  // Its first request has an answer in line, so the next is asked; with each answered it asks nothing at all.
  const next = words(await page("goal-ask-answered.operator"));
  assert.match(next, /It waits for you .*Pull request #171 changes the export format\. .*Approve/);
  assert.ok(!/How many rows|2 requests/.test(next), next);
  const none = words(await page("goal-ask-answered-all.operator"));
  assert.match(none, /Answered .*pi goes on with it next\./);
  assert.ok(!/waits for|Answer it/.test(none), none);
  const open = words(panelOf(String(await GOALS_DRAW["goal-ask-answered-all.operator"]()), "p-wgp-needs"));
  assert.match(open, /answered, pi goes on next/);
  assert.ok(!/waits for you/.test(open), open);
  // An agent's copy has no ids: a request is the one of its kind on its task there, and one of two on a task still asks.
  const seen = async (parked) => { const page = String((await drawGoals("goal", { query: `id=${ID.exports}`, role: "agent", told: { parked } })).html); return ["p-wgp-ask", "p-wgp-needs"].map((id) => words(panelOf(page, id))).join(" "); };
  const line = "gh-console-0123456789abcdef", [asked, approval] = GOAL_PARKED;
  const both = await seen([{ ...asked, answering: line }, { ...approval, answering: line }]);
  assert.match(both, /Answered .*pi goes on with it next\./);
  assert.ok(!/waits for a person/.test(both), both);
  assert.match(await seen(GOAL_PARKED), /It waits for a person .*2 requests/);
  assert.ok(!/2 requests/.test(await seen([{ ...asked, answering: line }, approval])));
  assert.match(await seen([{ ...asked, answering: line }, { ...asked, jobId: "gh-9a32", target: "Acme/API#131" }, { ...approval, answering: line }]), /It waits for a person/);
  const todo = { holds: [{ id: "a", kind: "todo", ref: "github:acme/api#131", at: 1, next: 0 }] };
  const left = (answering) => holdsToAnswer({ role: "agent", query: {}, data: { snapshot: { parked: [{ ...asked, question: { options: "todo" }, answering }] } } }, todo).length;
  assert.deepEqual([left(false), left(line)], [1, 0], "a To do too");
});
