import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PROJECT_VIEW_DEFAULT, PROJECT_VIEW_SOURCES } from "@edgehero/pi-dispatch/project-view";
import { agentReadProjection } from "../src/agent-read.mjs";
import { html } from "../src/console/html.mjs";
import { RUN_FILTER_FIELDS } from "../src/run-filter.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { DEFAULT_VIEW_ENTRY, VIEW_COLS_MAX, VIEW_LANES_MAX, VIEW_LANE_CARDS, madeText, projectViewBody, projectViewCard, projectViewFilesHtml, projectViewProposals, projectViewsSaid, viewName, viewShapeHtml } from "../src/console/project-view-draw.mjs";
import { NOT_KNOWN, PROJECT_VIEW_READERS, VIEW_KEEP_MS, VIEW_RUNS_MAX, projectViewModel, readProjectViews } from "../src/console/project-view-sources.mjs";
import { RUNS, VIEWS_NOW, VIEW_ROADMAP, VIEW_SPECS, VIEW_STATE, entry, run, spec, viewDeps, viewOf } from "./helpers/project-view-goldens.mjs";
import { residentFirstBlocks } from "../src/console/panels/resident-page.mjs";
import { CHAT_PROPOSAL, CHAT_VIEWS, chatViewCard } from "./helpers/chat-proposed-view-goldens.mjs";
import { RESIDENTS_DRAW } from "./helpers/residents-goldens.mjs";
import { FOLLOWED, tasksSnapshot } from "./helpers/task-goldens.mjs";

// Issue #1328, `INT-PROJECT-VIEW`: a project's views drawn from what their sources' own pages read: the same rows for each
// role, nothing a page keeps from it, and what was not read, or left out, said.

const ENTRIES = Object.values(VIEW_SPECS).flat();
const specs = ENTRIES.map((e) => e.spec);
const text = (h) => String(h).replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** A drawing as the live hub compares it: its times are the browser's to word (`panelDigest`). */
const still = (h) => String(h).replace(/(<time\b[^>]*>)[^<]*(<\/time>)/g, "$1$2");

test("every source the worker names has a reader, and every field of it a value, so no spec that passes meets a view that cannot draw it", async () => {
  assert.deepEqual(Object.keys(PROJECT_VIEW_READERS), Object.keys(PROJECT_VIEW_SOURCES));
  const view = await viewOf("operator", specs);
  for (const [source, row] of Object.entries(PROJECT_VIEW_SOURCES)) {
    if (source === "resident") continue;
    const base = VIEW_SPECS[source][0].spec;
    const m = projectViewModel(base, view);
    assert.ok(m.shown.length > 0, source);
    const fields = source === "spend" ? Object.keys(row.columns) : [...new Set([...Object.keys(row.columns), ...row.groupBy, ...row.sort])];
    for (const f of fields) { const v = m.shown[0].of(f); assert.ok(typeof v.words === "string" && v.words !== "" && "key" in v, `${source}.${f}`); }
  }
  // A runs view's filter is the Runs page's own, so its "all of them" opens the same rows.
  for (const f of Object.keys(PROJECT_VIEW_SOURCES.runs.filter)) assert.ok(RUN_FILTER_FIELDS.includes(f) && !["q", "project"].includes(f), f);
});

// Text a stranger, a person or a model wrote, each place it can enter, and one amount no other number is.
const TITLE = "CANARYTITLE<img src=x onerror=alert(1)>";
const WORDS = Object.freeze({ title: "CANARYTITLE", summary: "CANARYSUMMARY", cell: "CANARYCELL", why: "CANARYWHY", view: "CANARYVIEW", label: "CANARYLABEL", typed: "CANARYTYPED", person: "canaryperson" });
async function hostile() {
  const page = { v: 1, updatedAt: new Date(VIEWS_NOW - 60_000).toISOString(), tone: "ok", summary: `${WORDS.summary}<script>x</script>`, blocks: [{ type: "numbers", items: [{ label: WORDS.cell, value: 1, tone: "ok" }] }] };
  const roadmap = { ...VIEW_ROADMAP, current: { ...VIEW_ROADMAP.current, roadmap: { ...VIEW_ROADMAP.current.roadmap, why: { "github:acme/web#15": WORDS.why } } } };
  const items = ["github:acme/web#520", "github:acme/web#415", "github:acme/web#15", "github:acme/web#521"];
  const runs = [run(1, { jobId: "gh-v1", target: "acme/web#<b>bad", flow: "__proto__" }), run(2, { flow: "constructor", model: "<i>m</i>" }), run(3)];
  return viewDeps({ page, roadmap, runs, spend: runs, titles: Object.fromEntries(items.map((i) => [i, TITLE])) });
}
const hostileEntries = ENTRIES.map((e) => ({ ...e, by: { kind: "person", name: WORDS.person }, adoptedBy: undefined, spec: spec(e.id, { ...e.spec, title: `${WORDS.view} ${e.id}`, ...(e.spec.columns === undefined ? {} : { columns: e.spec.columns.map((c, i) => (i === 0 ? { field: typeof c === "string" ? c : c.field, label: WORDS.label } : c)) }) }) }));

test("each layout of each source shows a role no word its source's own page keeps from it: operator, viewer and agent, over hostile ids and titles", async () => {
  const deps = await hostile();
  const own = async (page, query, role) => {
    const q = parsePageQuery(page, new URLSearchParams(query));
    assert.ok(q.query, q.refusal);
    const data = await loadPageData(page, q.query, { ...deps, killSwitchPlan: () => null, selfHost: () => "mini1" }, { role, readOnly: false });
    const out = await renderPage(page, { query: q.query, session: { name: "x", role }, data, readOnly: false, theme: null, flash: null, maxStreams: 4 });
    assert.equal(out.status, 200, page);
    return String(out.html);
  };
  const ownPages = { work: ["tasks", ""], runs: ["runs", "project=web"], roadmap: ["project-roadmap", "id=web"] };
  // A live tick reads once for every role, so a viewer's drawing is made from data that holds an operator's words.
  for (const [role, live] of [["operator", false], ["viewer", false], ["agent", false], ["operator", true], ["viewer", true], ["agent", true]]) {
    const view = await viewOf(role, hostileEntries.map((e) => e.spec), { deps, live });
    // A roadmap's reasons are in what its own page's load holds for a viewer too; every other word is not even read.
    if (role === "agent" || (role === "viewer" && !live)) for (const word of Object.values(WORDS).filter((w) => role === "agent" || w !== WORDS.why)) assert.ok(!JSON.stringify(view.data.viewReads ?? {}).includes(word), `${role}: ${word} is not even in its data`);
    for (const e of hostileEntries) {
      const drawn = String(projectViewCard(e, view, { id: "v" }));
      const at = `${e.id} as ${role}${live ? ", live" : ""}`;
      assert.doesNotMatch(drawn, /<img src=x|<script|<b>bad|<i>m/, `${at}: escaped`);
      assert.doesNotMatch(drawn, /<(?:button|form|input)/, `${at}: no button stands in a view`);
      assert.equal(drawn.includes(WORDS.view), role === "operator", `${at}: the view's title`);
      if (e.spec.columns !== undefined) assert.equal(drawn.includes(WORDS.label), role === "operator", `${at}: a column's label`);
      assert.equal(drawn.includes(WORDS.person), role === "operator", `${at}: who made it`);
      if (role === "agent" || ownPages[e.spec.source] === undefined) { if (role !== "operator") for (const w of [WORDS.title, WORDS.summary, WORDS.cell, WORDS.why]) assert.ok(!drawn.includes(w), `${at}: ${w}`); continue; }
      const page = await own(...ownPages[e.spec.source], role);
      for (const w of [WORDS.title, WORDS.summary, WORDS.cell, WORDS.why]) if (drawn.includes(w)) assert.ok(page.includes(w), `${at}: ${w} is not on the source's own page`);
    }
  }
  // An always-on automation's page: what its own page draws of the design's example, by role.
  const example = JSON.parse(readFileSync(new URL("../../design/examples/resident-page.triage.json", import.meta.url), "utf8"));
  const words = [example.summary, ...example.blocks.filter((b) => b.type !== "question").flatMap((b) => [b.title, ...(b.type === "numbers" ? b.items.map((i) => i.label) : [])])].filter((w) => typeof w === "string").map((w) => String(html`${w}`));
  const its = VIEW_SPECS.resident[0];
  const exampleDeps = await viewDeps({ page: example });
  for (const role of ["operator", "viewer"]) {
    const drawn = String(projectViewCard(its, await viewOf(role, [its.spec], { deps: exampleDeps, live: true }), {}));
    const page = String(await RESIDENTS_DRAW[`resident-page.${role}`]());
    // Each says the words in marks of its own (the card sets the summary's first sentence bold), so the words alone are compared.
    for (const w of words) assert.equal(text(drawn).includes(w), text(page).includes(w), `${role}: ${w}`);
    assert.equal(words.some((w) => text(drawn).includes(w)), role === "operator");
  }
  // The rows themselves are the same for every role: a viewer reads each one by its reference.
  const [op, viewer, agent] = await Promise.all(["operator", "viewer", "agent"].map((r) => viewOf(r, specs, { deps })));
  for (const s of specs.filter((x) => x.source !== "resident")) {
    const keys = (v) => projectViewModel(s, v).shown.map((r) => r.key);
    assert.deepEqual(keys(viewer), keys(op), s.id);
    if (!["runs", "spend"].includes(s.source)) assert.deepEqual(keys(agent), keys(op), s.id);
    else assert.equal(keys(agent).length, keys(op).length, s.id);
  }
});

test("a view of titles alone gives anyone but an operator the references, never an empty table", async () => {
  const s = spec("titles", { layout: "table", source: "work", columns: ["title"] });
  const drawn = String(projectViewBody(s, await viewOf("viewer", [s])));
  assert.match(drawn, /web#520/);
  assert.doesNotMatch(drawn, /Date format/);
});

test("the load asks for no title but for an operator's own load or a live one, and the fleet chat's holds none", async () => {
  const deps = await viewDeps();
  let asked = 0;
  const counted = { ...deps, fleet: { ...deps.fleet, workTitles: async (i) => { asked += 1; return deps.fleet.workTitles(i); } } };
  const load = (who) => readProjectViews({ ...counted, fleet: { ...counted.fleet } }, { project: "web", specs, who, now: VIEWS_NOW, snapshot: deps.snapshot });
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }]) { const got = await load(who); assert.equal(asked, 0, JSON.stringify(who)); assert.doesNotMatch(JSON.stringify(got), /Date format|Two support issues/, JSON.stringify(who)); }
  await load({ role: "operator" });
  await load({ live: true });
  assert.ok(asked >= 2);
});

test("an agent's copy of what a view reads is the same when it is copied again", async () => {
  const deps = await hostile();
  const reads = await readProjectViews(deps, { project: "web", specs, who: { role: "operator" }, now: VIEWS_NOW, snapshot: deps.snapshot });
  const once = agentReadProjection({ viewReads: reads, projectViews: VIEW_STATE });
  assert.deepEqual(agentReadProjection(once), once);
  assert.doesNotMatch(JSON.stringify(once), /CANARY|Which part of the migration|Exports migration|"sam"/);
  assert.equal(once.projectViews.views.length, VIEW_STATE.views.length);
  assert.equal(once.projectViews.proposals.length, VIEW_STATE.proposals.length);
});

test("what is past a limit is counted and leads to the source's own list: the view's own, a lane's cards, a board's lanes and a matrix's columns", async () => {
  const s = spec("few", { layout: "table", source: "runs", limit: 4 });
  const drawn = text(projectViewBody(s, await viewOf("operator", [s])));
  assert.match(drawn, new RegExp(`${RUNS.length - 4} more match this view`));
  const many = await tasksSnapshot({ list: Array.from({ length: VIEW_LANE_CARDS + 3 }, (_, i) => ({ ...FOLLOWED[0], item: `github:acme/web#${900 + i}`, project: "web" })), running: [], waiting: [], parked: [] });
  const work = spec("work", { layout: "board", source: "work", groupBy: "repository" });
  const board = String(projectViewBody(work, await viewOf("operator", [work], { deps: await viewDeps({ snapshot: { work: many.work, parked: [], active: [] } }) })));
  assert.equal((board.match(/<article class="tk"/g) ?? []).length, VIEW_LANE_CARDS);
  assert.match(text(board), /And 3 more/);
  const wide = Array.from({ length: VIEW_COLS_MAX + 2 }, (_, i) => run(i + 1, { flow: `flow-${i}`, endedAt: new Date(VIEWS_NOW - (i + 1) * 60_000).toISOString() }));
  const deps = await viewDeps({ runs: wide });
  const matrix = spec("wide", { layout: "matrix", source: "runs", rows: "outcome", cols: "flow" });
  assert.match(text(projectViewBody(matrix, await viewOf("operator", [matrix], { deps }))), /2 more columns past the 31 a matrix draws/);
  const lanes = spec("lanes", { layout: "board", source: "runs", groupBy: "flow" });
  const drawnLanes = String(projectViewBody(lanes, await viewOf("operator", [lanes], { deps })));
  assert.equal((drawnLanes.match(/<section class="ln"/g) ?? []).length, VIEW_LANES_MAX);
  assert.match(text(drawnLanes), new RegExp(`And ${VIEW_COLS_MAX + 2 - VIEW_LANES_MAX} more values of Skill`));
});

test("an always-on automation's page drawn short is whole entries from its top, a text cut at a word, and never nothing (issue #1720)", () => {
  const long = "word ".repeat(100).trim(), row = [{ item: "github:acme/web#1" }, "a", "b"];
  const of = (blocks, rows = 7, only = null) => { const got = residentFirstBlocks({ v: 1, blocks }, { rows, only }); return [got.page.blocks, got.left]; };
  const short = [{ type: "numbers", items: [{ label: "a", value: 1 }] }, { type: "text", text: "Fine." }];
  assert.deepEqual(of(short), [short, false], "a short page is all there");
  assert.deepEqual(of([]), [[], false]);
  const [table, cut] = of([{ type: "table", title: "t", columns: ["x", "y", "z"], rows: Array(20).fill(row) }]);
  assert.deepEqual([table[0].rows.length, cut], [3, true], "its title is a line, a row of three columns two");
  const [text, more] = of([{ type: "text", text: long }, short[0]]);
  assert.deepEqual([text.length, more], [1, true]);
  assert.match(text[0].text, /^word( word)+ …$/);
  assert.ok(text[0].text.length <= 4 * 45 + 2, "a text takes four lines at most");
  const breaks = of([{ type: "text", text: Array(44).fill("ab").join("\n") }]);
  assert.deepEqual([breaks[0][0].text, breaks[1]], ["ab\nab\nab\nab", true], "a break is a line");
  const [first, longer] = of([{ type: "list", title: "l", items: [long.repeat(4), "y"] }]);
  assert.deepEqual([first[0].items.length, longer], [1, true]);
  assert.match(first[0].items[0], /^word .{100,300} …$/, "its first line stands, cut where it is longer than there is room for");
  const [after] = of([{ type: "table", title: "none", columns: ["x"], rows: [] }, { type: "list", title: "l", items: [long, "y"] }]);
  assert.deepEqual(after.map((b) => [b.title, (b.rows ?? b.items).length]), [["none", 0], ["l", 1]], "an empty block is not the first line");
  const [titles, all] = of(Array.from({ length: 20 }, (_, i) => ({ type: "list", title: `t${i}`, items: [] })));
  assert.deepEqual([titles.length, all], [7, true], "a title takes a line, with nothing under it too");
  const cols = ["x", "y", "z", "p", "q", "r", "s", "t"], tall = { type: "table", title: "t", columns: cols, rows: [cols.map(() => long)] };
  assert.deepEqual(of([tall]), [[tall], false], "one row taller than the room stands whole, and then nothing is left out");
  assert.deepEqual(of([{ ...tall, rows: [tall.rows[0], tall.rows[0]] }]), [[tall], true]);
  assert.deepEqual(of([tall, short[1]]), [[tall], true]);
  assert.deepEqual(of([short[1], short[0]], 7, "numbers"), [[short[0]], false], "what another layout leaves out is not left out by this one");
  assert.deepEqual(of([{ type: "question", id: "q" }, short[1]]), [[short[1]], false], "a question is Needs you's");
});

test("days stand newest first where a view lists its rows and stops at its limit, and in time where it is read across (issue #1720)", async () => {
  const runs = Array.from({ length: 60 }, (_, i) => run(i + 1, { startedAt: new Date(VIEWS_NOW - i * 12 * 3_600_000 - 60_000).toISOString(), endedAt: new Date(VIEWS_NOW - i * 12 * 3_600_000).toISOString() }));
  const deps = await viewDeps({ runs });
  const daysOf = async (over, opts) => { const s = spec("by-day", { source: "runs", ...over }); return [...String(projectViewBody(s, await viewOf("operator", [s], { deps }), opts)).matchAll(/<(?:h3|th|span)[^>]*>(2026-\d\d-\d\d) UTC/g)].map((m) => m[1]); };
  const today = new Date(VIEWS_NOW).toISOString().slice(0, 10);
  for (const limit of [null, 6]) {
    const board = await daysOf({ layout: "board", groupBy: "day" }, { limit });
    assert.equal(board[0], today); assert.deepEqual(board, [...board].sort().reverse());
    for (const over of [{ layout: "counts", groupBy: "day" }, { layout: "matrix", rows: "day", cols: "outcome" }, { layout: "matrix", rows: "outcome", cols: "day" }]) {
      const got = await daysOf(over, { limit });
      assert.equal(got.at(-1), today, JSON.stringify(over)); assert.deepEqual(got, [...got].sort());
      if (limit !== null) assert.equal(got.length, over.cols === "day" ? 5 : limit);
      // The view's own limit, under the number of days, keeps the newest too, drawn whole as drawn short.
      if (over.cols !== "day") { const few = await daysOf({ ...over, limit: 8 }, { limit }); assert.deepEqual([few.at(-1), few.length], [today, limit ?? 8]); }
    }
  }
});

test("a source that was not read says so and draws no zero; one read in part says at least; a rows' field nobody knows is not known", async () => {
  const deps = await viewDeps({ runs: null, roadmap: null, page: null, spend: null, outcomes: null, snapshot: { work: { read: "unreadable", lanes: null, items: [], cards: null } } });
  for (const role of ["operator", "viewer", "agent"]) {
    const view = await viewOf(role, specs, { deps });
    for (const s of specs) { const d = text(projectViewBody(s, view)); assert.match(d, /could not be read|operator's to read|not in an agent/, `${s.id} as ${role}`); assert.doesNotMatch(d, /Nothing to show|\b0\b/, `${s.id} as ${role}`); }
  }
  const part = await tasksSnapshot({ partial: true, waiting: [], parked: [] });
  const counts = spec("lanes", { layout: "counts", source: "work" });
  const matrix = spec("lag", { layout: "matrix", source: "work", rows: "repository", cols: "lane" });
  const view = await viewOf("operator", [counts, matrix], { deps: await viewDeps({ snapshot: { work: { ...part.work, read: "partial" } } }) });
  assert.match(text(projectViewBody(counts, view)), /at least/);
  assert.match(text(projectViewBody(matrix, view)), /none read/);
  assert.equal(NOT_KNOWN.key, null);
  assert.match(text(projectViewBody(spec("t", { layout: "table", source: "work" }), await viewOf("operator", specs))), /not known/);
});

test("rows a filter cannot judge are counted, not dropped in silence", async () => {
  const s = spec("spent", { layout: "table", source: "runs", filter: { model: "claude-sonnet-5-5" } });
  const runs = [run(1), run(2, { model: undefined, provider: undefined, usage: undefined })];
  const d = text(projectViewBody(s, await viewOf("operator", [s], { deps: await viewDeps({ runs }) })));
  assert.match(d, /1 run is left out because its model is not known/);
});

test("a view's drawing changes only when what it draws changes", async () => {
  const deps = await viewDeps();
  const at = async (now, d = deps) => { const reads = await readProjectViews(d, { project: "web", specs, who: { live: true }, now, snapshot: d.snapshot }); return { role: "operator", data: { snapshot: d.snapshot, viewReads: reads, now }, now, query: { id: "web" }, pages: (await viewOf("operator", [])).pages, readOnly: false, env: {} }; };
  const [first, later] = [await at(VIEWS_NOW), await at(VIEWS_NOW + 25_000)];
  for (const e of ENTRIES) assert.equal(still(projectViewCard(e, first, { id: "v" })), still(projectViewCard(e, later, { id: "v" })), e.id);
  // A chart stands on the day, not on the moment: hours later on the same day it is the same drawing.
  const evening = await at(VIEWS_NOW + 6 * 3_600_000);
  for (const e of ENTRIES.filter((x) => x.spec.layout === "timeline")) assert.equal(still(projectViewCard(e, first, { id: "v" })), still(projectViewCard(e, evening, { id: "v" })), e.id);
  const moved = await at(VIEWS_NOW, await viewDeps({ runs: [...RUNS, run(11)], spend: [...RUNS, run(11)] }));
  for (const e of [...VIEW_SPECS.runs.filter((x) => x.id !== "runs-table"), ...VIEW_SPECS.spend]) assert.notEqual(still(projectViewCard(e, first, { id: "v" })), still(projectViewCard(e, moved, { id: "v" })), e.id);
});

test("redraws within fifteen seconds read a project's runs once and fold its spend once, whoever reads and however many views there are; a failed read is tried again", async () => {
  const deps = await viewDeps();
  const n = { runs: 0, spend: 0 };
  const asked = [];
  let fail = false;
  const held = await deps.projectSpend("web");
  // The read of the spend is its reader's to keep (project-view-spend.test.mjs); what is kept here is the figures folded from it.
  const parts = new Proxy(held.parts, { get: (t, k) => { if (k === Symbol.iterator) n.spend += 1; return Reflect.get(t, k); } });
  const kept = { ...held, parts };
  const own = { ...deps, projectSpend: async () => kept, fleet: { ...deps.fleet, runsPage: async (q) => { n.runs += 1; asked.push(q); return fail ? { runs: [], unreachable: "down", mirror: "unreachable" } : deps.fleet.runsPage(q); } } };
  const load = (now, who = { live: true }) => readProjectViews(own, { project: "web", specs, who, now, snapshot: deps.snapshot });
  for (let i = 0; i < 7; i += 1) await load(VIEWS_NOW + i * 2000, i % 2 ? { live: true } : { role: "viewer" });
  assert.deepEqual(n, { runs: 1, spend: VIEW_SPECS.spend.length });
  assert.ok(asked[0].limit <= VIEW_RUNS_MAX, "and the runs asked for are bounded");
  fail = true;
  await load(VIEWS_NOW + VIEW_KEEP_MS + 1000);
  await load(VIEWS_NOW + VIEW_KEEP_MS + 2000);
  assert.equal(n.runs, 3, "a read that failed is not kept");
});

test("another project's automation is neither read nor drawn by a view that names it, and one that is gone is said", async () => {
  const deps = await viewDeps();
  const read = [];
  const other = spec("x", { layout: "table", source: "resident", filter: { resident: "elsewhere" } });
  await readProjectViews({ ...deps, fleet: { ...deps.fleet, residentLivingPage: async (n) => { read.push(n); return null; } } }, { project: "web", specs: [other, VIEW_SPECS.resident[0].spec], who: { role: "operator" }, now: VIEWS_NOW, snapshot: deps.snapshot });
  assert.deepEqual(read, ["triage"]);
  for (const name of ["elsewhere", "no-such", "constructor"]) {
    const s = spec("x", { layout: "table", source: "resident", filter: { resident: name } });
    const d = text(projectViewBody(s, await viewOf("operator", [s])));
    assert.doesNotMatch(d, /Two support issues|Its own page/, name);
    assert.match(d, /no always-on automation|not one of this project/i, name);
  }
});

test("who made a view, its agent's mark and the way back: a person's name is an operator's to read, a run's id everyone's", async () => {
  const [op, viewer] = [await viewOf("operator", []), await viewOf("viewer", [])];
  const byJob = VIEW_SPECS.runs[1];
  assert.deepEqual([madeText(byJob, op), madeText(byJob, viewer)], ["made by run gh-77c1, adopted by sam", "made by run gh-77c1, adopted by a person"]);
  assert.match(String(projectViewCard(byJob, viewer, { back: "/projects/web" })), /Made by an agent<\/span>[\s\S]*href="\/projects\/web">Back to the default view/);
  assert.doesNotMatch(String(projectViewCard(VIEW_SPECS.work[0], op, {})), /Made by an agent|Back to/);
  assert.equal(viewName(DEFAULT_VIEW_ENTRY, viewer), "The work board");
  assert.equal(DEFAULT_VIEW_ENTRY.spec, PROJECT_VIEW_DEFAULT);
  assert.match(text(projectViewCard({ id: "old", spec: null, broken: { field: "layout", rule: "must be one of the five" }, by: null, at: null }, op)), /This release cannot draw this view: its layout must be one of the five/);
});

test("the proposals are drawn from their specs with two acts for an operator alone, and one over a view that stands says it replaces it", async () => {
  const all = VIEW_STATE.proposals.map((p) => p.spec);
  const draw = async (role, over = {}) => String(projectViewProposals(VIEW_STATE, await viewOf(role, all, { state: VIEW_STATE, ...over })));
  const op = await draw("operator");
  assert.equal((op.match(/value="[a-c]{16}"/g) ?? []).length, 6, "a form each to adopt and to dismiss");
  assert.match(op, /name="replace" value="yes"/);
  assert.match(text(op), /The project has a view called lag: adopting this one replaces it/);
  assert.match(op, /Which part of the migration lags/);
  for (const other of [await draw("viewer"), await draw("agent"), await draw("operator", { readOnly: true })]) assert.doesNotMatch(other, /<form|<button/);
  assert.doesNotMatch(await draw("viewer"), /Which part of the migration lags/);
  for (const unread of [null, undefined, { unread: true }, { proposals: null }]) assert.match(text(projectViewProposals(unread, await viewOf("operator", []))), /not known/);
});

test("a repository's files are said by commit, with each that is no view and why; a name nobody checked is an operator's to read", async () => {
  const state = { ...VIEW_STATE, files: { ...VIEW_STATE.files, refused: [{ file: "Say <b>hello</b>.json", why: "name" }, { file: "team.json", why: "not-utf8" }], more: 2 } };
  const say = async (role) => String(projectViewFilesHtml(state, await viewOf(role, [])));
  const [op, viewer] = [await say("operator"), await say("viewer")];
  assert.match(op, /Say &lt;b&gt;hello/);
  assert.doesNotMatch(viewer, /hello/);
  assert.match(text(viewer), /4e1a9c2[\s\S]*2 more files there are not read[\s\S]*team\.json is no view it is not UTF-8 text/);
  for (const unread of [undefined, { unread: true }, { wrong: "corrupt" }]) assert.match(text(projectViewFilesHtml(unread, await viewOf("operator", []))), /not known/);
  assert.match(String(projectViewFilesHtml(state, await viewOf("viewer", []), { href: (id) => `/projects/web/${id}` })), /href="\/projects\/web\/runs-by-outcome"/);
  assert.match(text(projectViewFilesHtml({ ...state, files: { ...state.files, state: "unread", why: "refused" } }, await viewOf("viewer", []))), /Whether it holds a view is not known/);
  assert.match(text(projectViewsSaid({ wrong: "newer" })), /newer pi-dispatch/);
  assert.match(text(projectViewsSaid({ missingDefault: "lag" })), /lag, is no longer there/);
  assert.equal(projectViewsSaid(VIEW_STATE), null);
});

test("a filter somebody typed is repeated to anyone but an operator only where an automation has that name", async () => {
  const s = spec("by-typed", { layout: "table", source: "runs", filter: { trigger: `${WORDS.typed}-do-evil` } });
  assert.match(String(viewShapeHtml(s, await viewOf("operator", []))), /CANARYTYPED-do-evil/);
  assert.doesNotMatch(String(viewShapeHtml(s, await viewOf("viewer", []))), /CANARYTYPED/);
});

test("a project with no roadmap is told so in every layout, and is drawn no empty lanes", async () => {
  const deps = await viewDeps({ roadmap: { current: null } });
  for (const e of VIEW_SPECS.roadmap) {
    const body = String(projectViewBody(e.spec, await viewOf("operator", [e.spec], { deps })));
    assert.ok(body.includes("The project has no roadmap yet."), e.id);
    assert.ok(!body.includes("ln__n") && !body.includes("<table") && !body.includes("Nothing to show"), e.id);
  }
});

test("no cell is itself one of the kit's blocks: a table cell drawn as a block leaves its column, and the row falls apart", async () => {
  for (const e of ENTRIES) assert.doesNotMatch(String(projectViewBody(e.spec, await viewOf("operator", [e.spec]))), /<t[dh][^>]*class="[^"]*wt__/, e.id);
});

test("runs of which one side did not answer are a part, never the whole: the fleet's mirror unread or cut, or this machine's own files", async () => {
  const s = spec("r", { layout: "counts", source: "runs" });
  const deps = await viewDeps();
  const drawn = async (over) => { const own = { ...deps, fleet: { ...deps.fleet, runsPage: async () => ({ runs: [...RUNS], next: null, mirror: "ok", ...over }) } }; return text(projectViewBody(s, await viewOf("operator", [s], { deps: own }))); };
  assert.doesNotMatch(await drawn({}), /at least|Not every machine/);
  assert.doesNotMatch(await drawn({ mirror: "off" }), /at least|Not every machine/, "one machine has no mirror, and is whole");
  for (const over of [{ mirror: "unreachable (no answer in time)" }, { mirror: "truncated" }, { unreachable: "the logs folder could not be read" }]) assert.match(await drawn(over), /Not every machine&#39;s runs could be read, so there may be more than these\.[\s\S]*at least \d/, JSON.stringify(over));
});

test("the timeline writes the end of a run in the done green for a completed one alone, and a failed one in its own red, never in the legend's colour of a blocked item", async () => {
  const s = spec("t", { layout: "timeline", source: "runs" });
  const ends = [["completed", "completed", "fin"], ["failed", "timeout", "failed"], ["policy", "budget-exceeded", "plan"], ["completed", "awaiting-input", "parked"]];
  const runs = ends.map(([outcome, reason], i) => run(i + 1, { outcome, reason }));
  const drawn = String(projectViewBody(s, await viewOf("operator", [s], { deps: await viewDeps({ runs }) })));
  const notes = [...drawn.matchAll(/gt-note--([a-z]+)"[^>]*>([^<]*)</g)].map((m) => [m[2].replace(/ \d.*$/, ""), m[1]]);
  assert.deepEqual(notes.sort(), [["awaiting input", "parked"], ["completed", "fin"], ["failed", "failed"], ["refused", "plan"]]);
});

test("a table without its reference reads its first column in words, a time among them, never as a machine writes it", async () => {
  const body = await chatViewCard({ views: { ...CHAT_VIEWS, proposals: [{ ...CHAT_PROPOSAL, spec: { version: 1, id: CHAT_PROPOSAL.id, layout: "table", source: "work", columns: ["since"], limit: 50 } }] } });
  assert.match(body, /<a [^>]*>\d{4}-\d\d-\d\d \d\d:\d\d UTC<\/a>/);
  assert.doesNotMatch(body.replace(/<[^>]*>/g, " "), /\d{4}-\d\d-\d\dT/);
});

// Outcomes' own rule for an agent's token: the runs and what became of them, and no repository, task or pull request of theirs.
test("an agent's view of what was delivered says what its copy leaves out, and one of a single repository has nothing to show", async () => {
  const bodyOf = async (one, role) => String(projectViewBody(one, await viewOf(role, [one])));
  const all = { v: 1, id: "o", title: "o", source: "outcomes", layout: "table", columns: ["run", "item", "pull", "repository", "delivery"], sort: "-ended", limit: 50 };
  const drawn = await bodyOf(all, "agent");
  assert.ok(drawn.includes("not in an agent&#39;s read"), drawn.slice(0, 900));
  assert.ok(!/acme\/|>none</.test(drawn), "no repository, and nothing it was not shown is called none");
  assert.match(drawn, /gh-v1/);
  assert.match(await bodyOf(all, "viewer"), /acme\/web/);
  const one = { ...all, filter: { repository: "acme/web" } };
  assert.match(await bodyOf(one, "agent"), /An agent&#39;s token reads no repository on what was delivered, so a view of one repository has nothing to show\./);
  assert.match(await bodyOf(one, "viewer"), /gh-v1/);
});
