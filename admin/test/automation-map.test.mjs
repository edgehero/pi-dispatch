import { test } from "node:test";
import assert from "node:assert/strict";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { hrefOf, newAddressOf, OLD_ADDRESSES } from "../src/console/addresses.mjs";
import { SECTIONS } from "../src/console/sections.mjs";
import { loadPageData, pageQueryString, PAGES, parsePageQuery } from "../src/console/pages.mjs";
import { normalizeModel } from "../src/graph-slice.mjs";
import { assembleInsightsView } from "../src/insights-assembly.mjs";
import { cronShort, listPanel, mapPanel, mapSceneOf, notPanel, paidText, selectedPanel, startsOn, viewerPanel } from "../src/console/panels/automation-map.mjs";
import { MAP_DRAW, MAP_TRIGGERS, drawMap, mapModel, riskModel } from "./helpers/automation-map-goldens.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { buildGraphModel } from "../src/graph-model.mjs";

// Issue #1359: Automations > Map (the WorkFlowsMap card), which was Spend's Flows map.

const view = (over = {}) => ({ page: "automation-map", role: "operator", now: NOW, query: {}, data: { insights: { nowMs: NOW, graph: mapModel() } }, ...over });
/** Each chip of a drawn map: its kind, its two lines of words and its title, in drawing order. */
const chipsOf = (svg) => [...String(svg).matchAll(/<(?:a|g) (?:href="([^"]*)" )?class="fmap__n fmap__n--([a-z-]+)"[^>]*><title>([^<]*)<\/title>[\s\S]*?<text class="b"[^>]*>([^<]*)<\/text><text class="s"[^>]*>([^<]*)<\/text>/g)].map((m) => ({ href: m[1] ?? null, kind: m[2], title: m[3], name: m[4], sub: m[5] }));
/** Each chip's box: `{ x, y, w }` by its name. */
const boxesOf = (svg) => [...String(svg).matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="38" rx="\d+"\/>(?:<path class="fmap__sp"[^>]*>)?(?:<circle class="fmap__ring"[^>]*>)?<text class="b" x="\d+" y="\d+">([^<]*)<\/text>/g)].map((m) => ({ x: +m[1], y: +m[2], w: +m[3], name: m[4] }));

test("the map is Automations > Map at /automation/map, after All, and Spend draws no map", () => {
  assert.equal(PAGES["automation-map"].path, "/automation/map");
  assert.deepEqual([PAGES["automation-map"].auth, PAGES["automation-map"].live, PAGES["automation-map"].section], ["viewer", false, "automation"]);
  const automation = SECTIONS.find((s) => s.id === "automation").tabs.map(([page]) => page);
  assert.deepEqual(automation.slice(0, 3), ["automation", "automation-map", "trigger-check"]);
  const spend = SECTIONS.find((s) => s.id === "spend").tabs.map(([page]) => page);
  assert.ok(!spend.some((page) => /flows|map/.test(page)), spend.join(", "));
  assert.equal(Object.hasOwn(PAGES, "insights-flows"), false);
});

test("/spend/flows and /insights/flows answer with the map, keeping its view, its selected rule, full paths and its project, and no Spend range", () => {
  assert.equal(OLD_ADDRESSES["/spend/flows"], "automation-map");
  assert.equal(OLD_ADDRESSES["/insights/flows"], "automation-map");
  assert.equal(newAddressOf("/spend/flows"), "/automation/map");
  assert.equal(newAddressOf("/spend/flows", new URLSearchParams("range=7d&project=web&view=list&select=3&paths=full")), "/automation/map?project=web&view=list&select=3&paths=full");
  assert.equal(newAddressOf("/insights/flows", new URLSearchParams("range=mtd&select=0")), "/automation/map?select=0");
  // What it answers with is an address the map takes, whatever the old one carried.
  for (const old of ["range=7d", "project=web&range=30d&select=12", "view=map&paths=full"]) {
    const to = new URL(newAddressOf("/spend/flows", new URLSearchParams(old)), "http://console.invalid");
    assert.equal(parsePageQuery("automation-map", to.searchParams).refusal, undefined, `${old} -> ${to}`);
  }
});

test("the map's query: its view, a rule by its index, full paths and a project, each judged, and no Spend range", () => {
  for (const search of ["", "view=list", "view=map&select=12&paths=full", "select=0", "project=web&view=list"]) {
    const got = parsePageQuery("automation-map", new URLSearchParams(search));
    assert.ok(got.query, `${search}: ${got.refusal}`);
    assert.deepEqual(parsePageQuery("automation-map", new URLSearchParams(pageQueryString("automation-map", got.query))), got, search);
  }
  for (const search of ["range=7d", "project=../web", "project=Web", "view=board", "select=-1", "select=1e9", "select=0012", "paths=all"]) assert.ok(parsePageQuery("automation-map", new URLSearchParams(search)).refusal, search);
});

test("runs and money are one window: the page asks the flows view for 30 days, and that view folds no Spend window", async () => {
  const asked = [];
  await loadPageData("automation-map", parsePageQuery("automation-map", "paths=full").query, { now: () => NOW, insights: async (window, { within, ...opts }) => (asked.push([window, opts]), {}), fleet: { parkedCount: async () => 0 } }, { role: "operator" });
  assert.deepEqual(asked, [["30d", { view: "flows", fullPaths: true, project: null, role: "operator" }]]);
  const calls = [];
  const reads = { graph: async () => (calls.push("graph"), mapModel()), costs: () => (calls.push("costs"), { fold: null, records: [] }), projects: () => (calls.push("projects"), { projects: [] }), subscriptions: () => (calls.push("subscriptions"), { subscriptions: [] }) };
  const pricing = { listPricedModels: () => [], piAiVersion: () => "test", getPricedModel: () => null, isZeroRated: () => false, reprice: () => ({ usd: 0 }) };
  const out = await assembleInsightsView({}, "30d", { view: "flows", pricing, nowMs: NOW, envFn: () => ({}), reads });
  assert.deepEqual(calls, ["graph"], "the map's money is the graph's own, of its 30 days of records");
  assert.equal(Object.hasOwn(out, "costByTrigger"), false);
  // A rule's chip says what it paid in those 30 days, and the window is said in words beside the map.
  const map = String(mapPanel(view()));
  assert.match(map, /Runs and money of the last 30 days/);
  // The days are the model's own (`caps.windowDays`), never a number the page writes for itself.
  const fortnight = mapModel({ caps: { chainDepthMax: 1, chainMaxPerJob: 2, windowDays: 14 } });
  const other = view({ query: { select: "5" }, data: { insights: { nowMs: NOW, graph: fortnight } } });
  assert.match(String(mapPanel(other)), /Runs and money of the last 14 days/);
  assert.match(String(selectedPanel(other)), /<dt>Runs<\/dt><dd>4 in 14 days<\/dd>/);
  assert.ok(chipsOf(map).some((c) => c.sub === "rule 2 · 41 runs · $7.10"));
});

test("a project narrows the map's runs and money, as it narrowed the Flows map, and the page says which, with the way back", async () => {
  const asked = [];
  await loadPageData("automation-map", parsePageQuery("automation-map", "project=web").query, { now: () => NOW, insights: async (window, { within, ...opts }) => (asked.push([window, opts]), {}), fleet: { parkedCount: async () => 0 } }, { role: "viewer" });
  assert.deepEqual(asked, [["30d", { view: "flows", fullPaths: false, project: "web", role: "viewer" }]]);
  const map = String(mapPanel(view({ query: { project: "web" } })));
  assert.match(map, /Runs and money of the last 30 days, of the project web <a class="link" href="\/automation\/map">Every project<\/a>/);
  // Every link the page draws keeps it: a chip, the list, full paths.
  assert.match(map, /href="\/automation\/map\?select=1&amp;project=web"/);
  assert.match(map, /href="\/automation\/map\?view=list&amp;project=web"/);
  assert.match(map, /href="\/automation\/map\?paths=full&amp;project=web"/);
  assert.doesNotMatch(String(mapPanel(view())), /Every project/);
});

test("what starts a rule, as its chip says it", () => {
  const by = Object.fromEntries(normalizeModel(mapModel()).nodes.filter((n) => n.kind === "trigger").map((n) => [n.index + 1, startsOn(n)]));
  assert.deepEqual(by, { 1: "every night 03:00", 2: "label pi:frontend", 3: "@pi in a comment", 4: "opened or updated", 5: "#40 closes", 6: "Mondays 06:00", 7: "label pi:triage", 8: "label pi:fix", 9: "label pi:fix-billing", 10: "watch shop-5xx", 11: "watch deploys", 12: "every night 05:00", 13: "every day 06:00" });
  // Labels, a phrase, a pull request's actions in a forge's words, and a numbered item, as each kind says them.
  const said = (type, match) => startsOn({ onType: type, match });
  assert.deepEqual([said("label", { any: ["pi:fix", "pi:bug"] }), said("label", { any: ["a", "b", "c"] }), said("label", { all: ["pi", "web"] }), said("label", { none: ["wip"] }), said("pull_request", { action: ["opened", "open", "synchronize"] }), said("pull_request", { number: 7, action: ["closed"] }), said("issue", {}), said("watch", {})], ["label pi:fix or pi:bug", "label a, b or c", "labels pi and web", "a label, not wip", "opened or updated", "#7 closed", "an issue closes", "a watch rule"]);
  assert.deepEqual(["0 3 * * *", "0 14 * * *", "30 9 * * 1-5", "0 0 6 * * 2", "*/5 * * * *", "0 3 1 * *"].map(cronShort), ["every night 03:00", "every day 14:00", "weekdays 09:30", "Tuesdays 06:00", "*/5 * * * *", "0 3 1 * *"]);
  assert.deepEqual([paidText({ cost: null, runs: 0 }), paidText({ cost: null, runs: 2 }), paidText({ cost: { class: "unknown" }, runs: 2 }), paidText({ cost: { class: "metered", usd: 0 }, runs: 2 }), paidText({ cost: { class: "metered", usd: 1.5 }, runs: 2 })], ["nothing paid", "paid not known", "paid not known", "nothing paid", "$1.50"]);
});

test("every chip's outline is its state, said in words under its name too, and its marks are in its title", () => {
  const chips = chipsOf(mapPanel(view()));
  const of = (name) => chips.filter((c) => c.name === name);
  assert.deepEqual(of("frontend-fix").map((c) => [c.kind, c.sub]), [["unv", "not read here"]]);
  assert.deepEqual(of("docs-fix").map((c) => [c.kind, c.sub]), [["far", "not in that commit"]]);
  assert.deepEqual(of("notify").map((c) => [c.kind, c.sub]), [["far", "not found here"]], "a step's call to a skill not found here is drawn, as not found here");
  assert.deepEqual(of("lint-fix").map((c) => [c.kind, c.sub]), [["orphan", "nothing reaches it"]]);
  assert.deepEqual(of("release-notes").map((c) => c.kind), ["spent"], "the skill only a spent one-shot starts is faint");
  assert.deepEqual(of("tidy").map((c) => [c.kind, c.sub]), [["own", "read in its folder"]]);
  assert.deepEqual(of("week-mail").map((c) => c.sub), ["chained 4×, Monday"]);
  // The day a chain was last is today, yesterday, a weekday in the last week, and then a date.
  for (const [ago, day] of [[0, "today"], [1, "yesterday"], [3, "Monday"], [9, "29 Sep"]]) {
    const graph = mapModel({ chainEdges: { edges: [{ parentFlow: "weekly-report", childFlow: "week-mail", target: "local:pm", count: 2, lastEndedAt: new Date(NOW - ago * 86_400_000).toISOString() }], refusals: {}, truncated: false } });
    assert.equal(chipsOf(mapPanel(view({ data: { insights: { nowMs: NOW, graph } } }))).find((c) => c.name === "week-mail").sub, `chained 2×, ${day}`, `${ago} days ago`);
  }
  assert.match(of("week-mail")[0].title, /weekly-report chained to it 4 times in 30 days, last .*Other runs may start it/);
  assert.deepEqual(of("week-chart").map((c) => c.sub), ["step 1; holds 2"]);
  assert.deepEqual(of("old-report").map((c) => [c.kind, c.sub]), [["s", "could not be read"]]);
  // No skill inside a skill is a chip of its own: its holder draws it.
  assert.deepEqual(chips.filter((c) => /^chart-/.test(c.name)), []);
  // A rule: what starts it, its number, runs and money; off and spent are faint, a one-shot says once.
  const rule = (n) => chips.find((c) => c.href === hrefOf("automation-map", { select: n - 1 }));
  assert.deepEqual([rule(2).kind, rule(2).name, rule(2).sub], ["t", "label pi:frontend", "rule 2 · 41 runs · $7.10"]);
  assert.deepEqual([rule(4).kind, rule(4).name], ["t-spent", "opened or updated, off"]);
  assert.match(rule(4).title, /^Review merge requests, off\. 13 runs in 30 days, \$2\.60 paid\. A warning: it starts on opened and updated/);
  assert.deepEqual([rule(5).kind, rule(5).sub], ["t-spent", "once · spent by gh-40a1"]);
  assert.deepEqual([rule(7).name, rule(11).sub, rule(12).sub], ["label pi:triage, twice", "rule 11 · 12 runs, no skill", "rule 12 · 30 runs"]);
  const map = String(mapPanel(view()));
  assert.equal((map.match(/class="fmap__dot"/g) ?? []).length, 2, "two warnings: the rule that can loop and the skill not read");
  assert.equal((map.match(/class="fmap__ring"/g) ?? []).length, 1, "one skill other runs may start");
  assert.equal((map.match(/class="fmap__in"/g) ?? []).length, 1, "one skill holds others");
  // Each of its other states.
  const risks = chipsOf(mapPanel(view({ data: { insights: { nowMs: NOW, graph: riskModel() } } })));
  assert.deepEqual(risks.filter((c) => ["docs-fix", "fix it now", "answer"].includes(c.name)).map((c) => [c.name, c.kind]), [["fix it now", "bad"], ["docs-fix", "bad"], ["answer", "own"]]);
  assert.match(risks.find((c) => c.name === "fix it now").title, /no skill can have this name/);
  assert.match(risks.find((c) => c.name === "answer").title, /A warning: its file lets other runs start it, which does nothing here/);
  assert.equal(risks.find((c) => c.href === hrefOf("automation-map", { select: 0 })).sub, "once · rule 1, before it ran");
});

test("the map's geometry is the card's: rows of 48 in four columns, every chip inside its group, and a schedule's loop under its chip", () => {
  const scene = mapSceneOf(normalizeModel(mapModel()), view());
  const svg = String(scene.svg);
  assert.equal(scene.width, 716);
  assert.match(svg, new RegExp(`^<svg class="fmap__svg" viewBox="0 0 716 ${scene.height}" width="716" height="${scene.height}"`));
  const groups = [...svg.matchAll(/<rect class="fmap__g" x="0.75" y="([\d.]+)" width="714.5" height="(\d+)" rx="14"\/><text class="g" x="14" y="\d+">([^<]*)<\/text>/g)].map((m) => ({ top: +m[1] - 0.75, bottom: +m[1] - 0.75 + +m[2], title: m[3] }));
  assert.deepEqual(groups.map((g) => g.title), ["GitHub", "GitLab", "shop", "no folder", "site", "dev-light&#39;s own skills", "pm", "docs"], "what this machine cannot read first, then each folder here, a starter's own after the one that starts it");
  for (let i = 1; i < groups.length; i++) assert.equal(groups[i].top, groups[i - 1].bottom + 12, `${groups[i].title}: 12 under the group above`);
  const boxes = boxesOf(svg);
  assert.ok(boxes.length >= 30, `${boxes.length} chips`);
  for (const b of boxes) {
    assert.ok([12, 214, 394, 570].includes(b.x), `${b.name} at x ${b.x}: one of the four columns`);
    assert.ok(groups.some((g) => b.y >= g.top + 40 && b.y + 38 <= g.bottom), `${b.name}: inside a group, under its head`);
  }
  for (const a of boxes) for (const b of boxes) if (a !== b) assert.ok(a.x !== b.x || a.y !== b.y, `${a.name} and ${b.name} overlap`);
  // A rule's config line runs from its chip's right to its skill's left; a skill no rule starts never stands beside a rule.
  const ruleRows = new Set(boxes.filter((b) => b.x === 12).map((b) => b.y));
  assert.equal(boxes.find((b) => b.name === "lint-fix").x, 394, "lint-fix, which nothing reaches, stands past the column of what a rule starts");
  // What a skill calls stands in the next column, all of it before what those call: week-chart, weekly-report's guess, under
  // week-mail, its chain, and notify, which week-mail calls, after them.
  const box = (name) => boxes.find((b) => b.name === name);
  assert.deepEqual([box("weekly-report").x, box("week-mail").x, box("week-chart").x, box("notify").x], [214, 394, 394, 570]);
  assert.deepEqual([box("week-chart").y - box("week-mail").y, box("notify").y - box("week-mail").y], [48, 0]);
  assert.ok(!boxes.some((b) => b.x === 214 && ruleRows.has(b.y) && b.name === "old-report"));
  const loops = [...svg.matchAll(/<path class="fmap__w fmap__w--arm(?: is-on)?" d="M(\d+) (\d+) v7/g)].map((m) => [+m[1], +m[2]]);
  const crons = boxes.filter((b) => ["every night 03:00", "Mondays 06:00", "every day 06:00", "every night 05:00"].includes(b.name));
  assert.deepEqual(loops.sort(), crons.map((b) => [b.x + 30, b.y + 38]).sort(), "each schedule, and only a schedule, starts itself again under its chip");
  // A schedule's loop has room under its chip where the next row is another rule's: that row starts 16 lower.
  const two = mapModel({ triggers: [MAP_TRIGGERS[11], { ...MAP_TRIGGERS[12], folder: "/srv/work/docs" }] });
  const pair = boxesOf(mapSceneOf(normalizeModel(two), view()).svg).filter((b) => b.x === 12);
  assert.deepEqual(pair.map((b) => b.name), ["every night 05:00", "every day 06:00"]);
  assert.equal(pair[1].y - pair[0].y, 48 + 16);
  // A whole map is the same bytes however the model's lists are ordered.
  const shuffled = mapModel();
  for (const key of ["nodes", "edges", "flags", "folders"]) shuffled[key].reverse();
  assert.equal(String(mapSceneOf(normalizeModel(shuffled), view()).svg), svg);
});

test("selecting a rule fills its chip and its skill, puts its lines in blue, and opens its side card with no script", () => {
  const v = view({ query: { select: "5" } });
  const map = String(mapPanel(v));
  const chips = chipsOf(map);
  assert.deepEqual(chips.filter((c) => c.kind.endsWith("-on")).map((c) => [c.kind, c.name]), [["t-on", "Mondays 06:00"], ["s-on", "weekly-report"]]);
  assert.match(map, /<a href="\/automation\/map\?select=5" class="fmap__n fmap__n--t-on" aria-current="true">/);
  const on = [...map.matchAll(/class="fmap__w fmap__w--([a-z]+) is-on"/g)].map((m) => m[1]).sort();
  assert.deepEqual(on, ["arm", "config", "maybe", "seen"], "its start, its loop, and what its skill chained to and may call; week-mail's own call is week-mail's");
  const side = String(selectedPanel(v));
  assert.match(side, /<h2>Weekly report<\/h2><span class="wf-card__sub">rule 6, selected<\/span>/);
  for (const [k, val] of [["Schedule", '<span class="code">0 6 * * 1</span>'], ["Skill", "weekly-report, in the newest commit"], ["Folder", "pm, at 9d02b7c"], ["Runs", "4 in 30 days"], ["Paid", "$1.60 in 30 days"], ["Chained to", '<span>week-mail, 4 times; last <time datetime="2026-10-05T15:39:08.000Z" title="2026-10-05 15:39 UTC">Mon 15:39 UTC</time></span>'], ["May call", "week-chart: its text names it"], ["May be chained to", "no"], ["Loops in its text", "one: for each project"]]) assert.ok(side.includes(`<dt>${k}</dt><dd>${val}</dd>`), `${k}: ${side}`);
  assert.match(side, /<a class="btn btn--sm" href="\/automation\/triggers\/6">Open the automation<\/a>/);
  assert.match(side, /href="\/runs\?trigger=weekly-report"/);
  // With nothing selected, no line is blue.
  assert.doesNotMatch(String(mapPanel(view())), /is-on|aria-current="true"|--(?:t|s)-on/);
  assert.match(String(selectedPanel(view())), /<h2>Nothing selected<\/h2>/);
});

test("a spent one-shot's side card links the run that spent it, and a schedule's id past the runs filter's bound falls back to its index", () => {
  const side = String(selectedPanel(view({ role: "viewer", query: { select: "4" } })));
  assert.match(side, /<dt>Spent by<\/dt><dd><a class="link" href="\/run\?id=gh-40a1" aria-label="Run that spent this one-shot">gh-40a1<\/a><\/dd>/);
  const long = mapModel({ triggers: MAP_TRIGGERS.map((t) => (t.index === 5 ? { ...t, id: "a".repeat(129) } : t)) });
  assert.match(String(selectedPanel(view({ query: { select: "5" }, data: { insights: { nowMs: NOW, graph: long } } }))), /href="\/runs\?trigger=5"/);
  // A schedule's own loop is never a target or a chain in its words.
  assert.doesNotMatch(side + String(listPanel(view({ query: { view: "list" } }))), /cron-rearm|trigger:\d/);
});

test("the List view is the same in words with no script: a row a rule, and what nothing reaches", () => {
  const list = String(listPanel(view({ query: { view: "list" } })));
  assert.doesNotMatch(list, /<svg class="fmap__svg"|data-fmap-zoom|<script/);
  const rows = [...list.matchAll(/<tr><td class="num">(\d+)<\/td><td><a class="link" href="([^"]+)">([^<]*)<\/a><\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><td class="num">([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/g)].map((m) => m.slice(1));
  assert.equal(rows.length, 13);
  assert.deepEqual(rows[0], ["1", "/automation/map?view=list&amp;select=0", "every night 03:00", "tidy, of dev-light&#39;s own skills", "site", "30, completed", "$1.40", ""]);
  assert.deepEqual(rows[3].slice(2), ["opened or updated", "review, not read here", "GitLab", "13, completed", "$2.60", "off; can loop"]);
  assert.deepEqual(rows[4][7], "once, spent by gh-40a1");
  assert.deepEqual(rows[5][7], "chained to week-mail 4×; possible: week-chart");
  assert.deepEqual(rows[11].slice(3, 7), ["docs-fix, not in the newest commit", "docs", "30, refused", "nothing paid"]);
  assert.match(list, /What nothing reaches: lint-fix\./);
  assert.equal(mapPanel(view({ query: { view: "list" } })), null, "the map is not drawn beside its list");
});

test("whole folder paths are an operator's, while the address says so; a viewer reads a folder's last name", () => {
  const full = String(mapPanel(view({ query: { paths: "full" } })));
  assert.match(full, />\/srv\/work\/site<\/text>/);
  assert.match(full, />\/srv\/starters\/dev-light · only a rule starts these</);
  assert.match(full, /<a class="link" href="\/automation\/map">Show folder names<\/a>/);
  for (const role of ["viewer", "agent"]) {
    const v = view({ role, query: { paths: "full", view: "list", select: "0" } });
    const page = [mapPanel({ ...v, query: { paths: "full", select: "0" } }), listPanel(v), selectedPanel(v), notPanel(v)].map(String).join("");
    assert.doesNotMatch(page, /\/srv\//, `${role}: no folder path`);
    assert.doesNotMatch(page, /Show full paths|Show folder names/, `${role}: the opt-in is an operator's`);
  }
  assert.match(String(mapPanel(view())), /<a class="link" href="\/automation\/map\?paths=full">Show full paths<\/a>/);
});

test("an agent token reads the numbers, runs, money, skills, warnings and lines its copy keeps, and no rule's labels or folder", async () => {
  const page = String(await MAP_DRAW["automation-map-agent.viewer"]());
  for (const kept of ["rule 2 · 41 runs · $7.10", "frontend-fix", "Where is not said", "The map is drawn from what an agent token may read."]) assert.ok(page.includes(kept), kept);
  for (const held of ["Fix frontend issues", "pi:frontend", "@pi", "/srv/", "dev-light", "Weekly report", "acme/web"]) assert.ok(!page.includes(held), `${held} reaches an agent`);
  // The graph's warnings reach it, each by its node and its flag alone, so its map says what is wrong as a person's does.
  const graph = mapModel();
  const copy = agentReadProjection({ insights: { graph } }).insights.graph;
  assert.deepEqual(copy.flags, graph.flags.map(({ nodeId, flag }) => ({ nodeId, flag })));
  assert.ok(copy.flags.length >= 4 && copy.flags.every((f) => Object.keys(f).join() === "nodeId,flag"));
  for (const said of ["could not be read", "nothing reaches it", "class=\"fmap__dot\"", "Review merge requests can loop", "lint-fix is reached by nothing", "old-report could not be read"].map((x) => x.replace("Review merge requests", "Rule 4"))) assert.ok(page.includes(said), said);
  assert.doesNotMatch(page, /Every skill read here is reached/);
  // A file that does not load is one fixed word, never the loader's sentence, and its banner says the file does not load.
  const invalid = buildGraphModel({ triggers: { invalid: "Rule 7: run.flw at /srv/secret/triggers.json" }, nowMs: NOW });
  assert.equal(agentReadProjection({ insights: { graph: invalid } }).insights.graph.meta.triggersInvalid, "invalid");
  const refused = String(await drawMap({ role: "agent", graph: invalid }));
  assert.ok(refused.includes('<p class="banner__t">The triggers file does not load</p>'));
  assert.doesNotMatch(refused, /No rule to draw|run\.flw|\/srv\//);
  assert.match(String(viewerPanel(view({ role: "viewer" }))), /<b>Viewer\.<\/b> The map is the same for you\./);
  assert.equal(viewerPanel(view()), null, "an operator's page has no viewer card");
});

test("the map's banners: no triggers file, one that does not load, and a view that could not be assembled, each drawing nothing else", async () => {
  for (const [state, title] of [["automation-map-missing.viewer", "No triggers file found"], ["automation-map-invalid.viewer", "The triggers file does not load"], ["automation-map-unread.viewer", "The map could not be read"]]) {
    const page = String(await MAP_DRAW[state]());
    assert.ok(page.includes(`<p class="banner__t">${title}</p>`), state);
    assert.doesNotMatch(page, /class="fmap__svg"|id="p-wfm-find" data-panel><div|id="p-wfm-key" data-panel><div/, state);
  }
  assert.match(String(await MAP_DRAW["automation-map-empty.operator"]()), /<b>No rule to draw<\/b>/);
});

test("what the map does not draw is counted, and a part of the read that did not answer is said", () => {
  const not = String(notPanel(view()));
  for (const said of ["1 run with no rule", "2 chains refused", "by the gate, or by the limits: 1 deep, 2 a run, in the same folder", "The shared skills could not be read", "Always on, and learning"]) assert.ok(not.includes(said), said);
  assert.doesNotMatch(not, /Part of what the map reads/);
  assert.match(String(notPanel(view({ data: { insights: { nowMs: NOW, graph: mapModel(), partsUnread: true } } }))), /Part of what the map reads could not be read/);
});
