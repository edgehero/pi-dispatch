import { test } from "node:test";
import assert from "node:assert/strict";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { newAddressOf, OLD_ADDRESSES } from "../src/console/addresses.mjs";
import { SECTIONS } from "../src/console/sections.mjs";
import { loadPageData, pageQueryString, PAGES, parsePageQuery } from "../src/console/pages.mjs";
import { normalizeModel } from "../src/graph-slice.mjs";
import { assembleInsightsView } from "../src/insights-assembly.mjs";
import { cronShort, lookPanel, mapPanel, mapSceneOf, paidText, startsOn } from "../src/console/panels/automation-map.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { MAP_DRAW, MAP_TRIGGERS, drawMap, mapModel, riskModel } from "./helpers/automation-map-goldens.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { buildGraphModel } from "../src/graph-model.mjs";

// Issue #1711: Automations > Map (the WorkFlowsMapCalm card), a line for each rule; the drawing of before is the whole map (`view=drawn`).

const view = (over = {}) => ({ page: "automation-map", role: "operator", now: NOW, query: {}, data: { insights: { nowMs: NOW, graph: mapModel() } }, ...over });
const words = (markup) => cardText(String(markup)).replace(/\s+/g, " ").trim();
/** The whole map, as `view=drawn` draws it. */
const drawn = (over = {}) => mapPanel(view({ ...over, query: { ...(over.query ?? {}), view: "drawn" } }));
/** Each line of the map: the rule its link opens (null on the one that is open, whose link closes it) and its words. */
const linesOf = (markup) => [...String(markup).matchAll(/<li><a href="([^"]*)"( aria-current="true")?>([\s\S]*?)<\/a>/g)].filter((m) => m[3].includes("fm-n")).map((m) => ({ index: /select=(\d+)/.exec(m[1]) ? +/select=(\d+)/.exec(m[1])[1] : null, href: m[1], on: m[2] !== undefined, words: words(m[3]) }));
/** The rule a line opened, as its facts by name. */
const openedOf = (markup) => { const at = String(markup).indexOf('id="p-wfmc-one"'); return at === -1 ? null : { html: String(markup).slice(at), facts: Object.fromEntries([...String(markup).slice(at).matchAll(/<dt>([^<]*)<\/dt><dd>([\s\S]*?)<\/dd>/g)].map((m) => [m[1], words(m[2])])) }; };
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
  // A rule's line says what it ran and paid in those 30 days, and the window is said once.
  const map = mapPanel(view());
  assert.match(words(map), /^What starts what 30 days /);
  assert.match(linesOf(map).find((l) => l.index === 1).words, /label pi:frontend frontend-fix 41 runs, \$7\.10/);
  // The days are the model's own (`caps.windowDays`), never a number the page writes for itself.
  const fortnight = mapModel({ caps: { chainDepthMax: 1, chainMaxPerJob: 2, windowDays: 14 } });
  const other = mapPanel(view({ query: { select: "5" }, data: { insights: { nowMs: NOW, graph: fortnight } } }));
  assert.match(words(other), /^What starts what 14 days /);
  assert.equal(openedOf(other).facts.Runs, "4 in 14 days");
  assert.ok(chipsOf(drawn()).some((c) => c.sub === "rule 2 · 41 runs · $7.10"));
});

test("a project narrows the map's runs and money, as it narrowed the Flows map, and the page says which, with the way back", async () => {
  const asked = [];
  await loadPageData("automation-map", parsePageQuery("automation-map", "project=web").query, { now: () => NOW, insights: async (window, { within, ...opts }) => (asked.push([window, opts]), {}), fleet: { parkedCount: async () => 0 } }, { role: "viewer" });
  assert.deepEqual(asked, [["30d", { view: "flows", fullPaths: false, project: "web", role: "viewer" }]]);
  const map = String(mapPanel(view({ query: { project: "web" } })));
  assert.match(map, /30 days, project web <a class="link" href="\/automation\/map">Every project<\/a>/);
  // Every link the page draws keeps it: a line, the list, full paths.
  assert.match(map, /href="\/automation\/map\?select=1&amp;project=web#p-wfmc-one"/);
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
  const chips = chipsOf(drawn());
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
    assert.equal(chipsOf(drawn({ data: { insights: { nowMs: NOW, graph } } })).find((c) => c.name === "week-mail").sub, `chained 2×, ${day}`, `${ago} days ago`);
  }
  assert.match(of("week-mail")[0].title, /weekly-report chained to it 4 times in 30 days, last .*Other runs may start it/);
  assert.deepEqual(of("week-chart").map((c) => c.sub), ["step 1; holds 2"]);
  assert.deepEqual(of("old-report").map((c) => [c.kind, c.sub]), [["s", "could not be read"]]);
  // No skill inside a skill is a chip of its own: its holder draws it.
  assert.deepEqual(chips.filter((c) => /^chart-/.test(c.name)), []);
  // A rule: what starts it, its number, runs and money; off and spent are faint, a one-shot says once.
  const rule = (n) => chips.find((c) => c.href === `/automation/map?view=drawn&amp;select=${n - 1}`);
  assert.deepEqual([rule(2).kind, rule(2).name, rule(2).sub], ["t", "label pi:frontend", "rule 2 · 41 runs · $7.10"]);
  assert.deepEqual([rule(4).kind, rule(4).name], ["t-spent", "opened or updated, off"]);
  assert.match(rule(4).title, /^Review merge requests, off\. 13 runs in 30 days, \$2\.60 paid\. A warning: it starts on opened and updated/);
  assert.deepEqual([rule(5).kind, rule(5).sub], ["t-spent", "once · spent by gh-40a1"]);
  assert.deepEqual([rule(7).name, rule(11).sub, rule(12).sub], ["label pi:triage, twice", "rule 11 · 12 runs, no skill", "rule 12 · 30 runs"]);
  // The drawing alone: what each mark means stands under it, drawn with the same marks.
  const map = String(mapSceneOf(normalizeModel(mapModel()), view()).svg);
  assert.equal((map.match(/class="fmap__dot"/g) ?? []).length, 2, "two warnings: the rule that can loop and the skill not read");
  assert.equal((map.match(/class="fmap__ring"/g) ?? []).length, 1, "one skill other runs may start");
  assert.equal((map.match(/class="fmap__in"/g) ?? []).length, 1, "one skill holds others");
  // Each of its other states.
  const risks = chipsOf(drawn({ data: { insights: { nowMs: NOW, graph: riskModel() } } }));
  assert.deepEqual(risks.filter((c) => ["docs-fix", "fix it now", "answer"].includes(c.name)).map((c) => [c.name, c.kind]), [["fix it now", "bad"], ["docs-fix", "bad"], ["answer", "own"]]);
  assert.match(risks.find((c) => c.name === "fix it now").title, /no skill can have this name/);
  assert.match(risks.find((c) => c.name === "answer").title, /A warning: its file lets other runs start it, which does nothing here/);
  assert.equal(risks.find((c) => c.href === "/automation/map?view=drawn&amp;select=0").sub, "once · rule 1, before it ran");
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

test("a line for each rule: what starts it, its skill, what it leads to, and its runs and money, under where it is", () => {
  const map = String(mapPanel(view()));
  const lines = linesOf(map);
  assert.equal(lines.length, 13, "every rule has its line");
  assert.equal(new Set(lines.map((l) => l.index)).size, 13);
  assert.doesNotMatch(map, /fmap__svg/, "the drawing is behind its link");
  const said = Object.fromEntries(lines.map((l) => [l.index + 1, l.words]));
  assert.equal(said[4], "opened or updated switched off review 13 runs, $2.60");
  assert.equal(said[5], "#40 closes was for one time release-notes 1 run, $0.30");
  assert.equal(said[6], "Mondays 06:00 weekly-report week-mail chained 4 times, leads to 2 notify not found here 4 runs, $1.60");
  assert.equal(said[7], "label pi:triage twice triage 44 runs, $1.75");
  assert.equal(said[11], "deploys a finding an issue no skill, no model 12 runs, nothing paid");
  assert.equal(said[12], "every night 05:00 docs-fix not found here 30 runs, the last refused");
  // The groups say where: each forge, what is watched, the folders.
  assert.deepEqual([...map.matchAll(/<li class="fm-g"><h3>([^<]*)</g)].map((m) => m[1]), ["GitHub", "GitLab", "What is watched", "Folders"]);
  assert.match(String(lookPanel(view())), /href="\/automation\/map\?view=drawn">The whole map, with every skill a folder has/);
});

test("a rule opens under its own line, by its address and with no script", () => {
  const map = mapPanel(view({ query: { select: "5" } }));
  assert.deepEqual(linesOf(map).filter((l) => l.on).map((l) => [l.words.slice(0, 13), l.href]), [["Mondays 06:00", "/automation/map"]], "its own line is marked, and closes it again");
  const one = openedOf(map);
  assert.match(one.html, /<h4 class="wf-h4">Weekly report<small>rule 6<\/small><\/h4>/);
  for (const [k, val] of [["Schedule", "0 6 * * 1"], ["Skill", "weekly-report, in the newest commit"], ["Folder", "pm, at 9d02b7c"], ["Runs", "4 in 30 days"], ["Paid", "$1.60 in 30 days"], ["Chained to", "week-mail, 4 times; last Mon 15:39 UTC"], ["May call", "week-chart: its text names it"]]) assert.equal(one.facts[k], val, k);
  assert.match(one.html, /<a class="btn btn--sm" href="\/automation\/triggers\/6">Open the automation<\/a>/);
  assert.match(one.html, /href="\/runs\?trigger=weekly-report"/);
  // With nothing selected nothing is open and no line is marked.
  assert.equal(openedOf(mapPanel(view())), null);
  assert.ok(linesOf(mapPanel(view())).every((l) => !l.on));
  // The whole map marks the same rule, in blue.
  const chips = chipsOf(drawn({ query: { select: "5" } }));
  assert.deepEqual(chips.filter((c) => c.kind.endsWith("-on")).map((c) => [c.kind, c.name]), [["t-on", "Mondays 06:00"], ["s-on", "weekly-report"]]);
  assert.doesNotMatch(String(drawn()), /is-on|aria-current="true"|--(?:t|s)-on/);
});

test("a spent one-shot links the run that spent it, and a schedule's id past the runs filter's bound falls back to its index", () => {
  const map = String(mapPanel(view({ role: "viewer", query: { select: "4" } })));
  assert.match(map, /<dt>Spent by<\/dt><dd><a class="link" href="\/run\?id=gh-40a1" aria-label="Run that spent this one-shot">gh-40a1<\/a><\/dd>/);
  const long = mapModel({ triggers: MAP_TRIGGERS.map((t) => (t.index === 5 ? { ...t, id: "a".repeat(129) } : t)) });
  assert.match(String(mapPanel(view({ query: { select: "5" }, data: { insights: { nowMs: NOW, graph: long } } }))), /href="\/runs\?trigger=5"/);
  // A schedule's own loop is never a target or a chain in its words.
  assert.doesNotMatch(map + String(mapPanel(view({ query: { view: "list" } }))), /cron-rearm|trigger:\d/);
});

test("the List view is the same in words with no script: a row a rule, and what nothing reaches", () => {
  const list = String(mapPanel(view({ query: { view: "list" } })));
  assert.doesNotMatch(list, /<svg class="fmap__svg"|<script/);
  const rows = [...list.matchAll(/<tr><td class="num">(\d+)<\/td><td><a class="link" href="([^"]+)">([^<]*)<\/a><\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><td class="num">([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/g)].map((m) => m.slice(1));
  assert.equal(rows.length, 13);
  assert.deepEqual(rows[0], ["1", "/automation/map?view=list&amp;select=0#p-wfmc-one", "every night 03:00", "tidy, of dev-light&#39;s own skills", "site", "30, completed", "$1.40", ""]);
  assert.deepEqual(rows[3].slice(2), ["opened or updated", "review, not read here", "GitLab", "13, completed", "$2.60", "off; can loop"]);
  assert.deepEqual(rows[4][7], "once, spent by gh-40a1");
  assert.deepEqual(rows[5][7], "chained to week-mail 4×; possible: week-chart");
  assert.deepEqual(rows[11].slice(3, 7), ["docs-fix, not in the newest commit", "docs", "30, refused", "nothing paid"]);
  assert.match(list, /What nothing reaches: lint-fix\./);
  assert.deepEqual(linesOf(list.replace(/<table[\s\S]*<\/table>/, "")), [], "the lines are not drawn beside its list");
});

test("whole folder paths are an operator's, while the address says so; a viewer reads a folder's last name", () => {
  const full = String(drawn({ query: { paths: "full" } }));
  assert.match(full, />\/srv\/work\/site<\/text>/);
  assert.match(full, />\/srv\/starters\/dev-light · only a rule starts these</);
  const lines = String(mapPanel(view({ query: { paths: "full" } })));
  assert.match(lines, /\/srv\/work\/site/);
  assert.match(lines, /href="\/automation\/map">Folder names<\/a>/);
  for (const role of ["viewer", "agent"]) {
    const pages = ["", "list", "drawn"].map((at) => mapPanel(view({ role, query: { paths: "full", select: "0", ...(at ? { view: at } : {}) } })));
    const page = [...pages, lookPanel(view({ role, query: { paths: "full" } }))].map(String).join("");
    assert.doesNotMatch(page, /\/srv\//, `${role}: no folder path`);
    assert.doesNotMatch(page, />Full paths|>Folder names/, `${role}: the opt-in is an operator's`);
  }
  assert.match(String(mapPanel(view())), /href="\/automation\/map\?paths=full">Full paths<\/a>/);
});

test("an agent token reads the numbers, runs, money, skills, warnings and lines its copy keeps, and no rule's labels or folder", async () => {
  const page = String(await MAP_DRAW["automation-map-agent.viewer"]());
  for (const kept of ["41 runs, $7.10", "frontend-fix"]) assert.ok(words(page).includes(kept), kept);
  for (const held of ["Fix frontend issues", "pi:frontend", "@pi", "/srv/", "dev-light", "Weekly report", "acme/web"]) assert.ok(!page.includes(held), `${held} reaches an agent`);
  // The graph's warnings reach it, each by its node and its flag alone, so its map says what is wrong as a person's does.
  const graph = mapModel();
  const copy = agentReadProjection({ insights: { graph } }).insights.graph;
  assert.deepEqual(copy.flags, graph.flags.map(({ nodeId, flag }) => ({ nodeId, flag })));
  assert.ok(copy.flags.length >= 4 && copy.flags.every((f) => Object.keys(f).join() === "nodeId,flag"));
  for (const said of ["Rule 4 can loop", "Nothing starts lint-fix", "old-report could not be read"]) assert.ok(words(page).includes(said), said);
  assert.doesNotMatch(words(page), /Every skill a rule starts was found/);
  // A file that does not load is one fixed word, never the loader's sentence, and its banner says the file does not load.
  const invalid = buildGraphModel({ triggers: { invalid: "Rule 7: run.flw at /srv/secret/triggers.json" }, nowMs: NOW });
  assert.equal(agentReadProjection({ insights: { graph: invalid } }).insights.graph.meta.triggersInvalid, "invalid");
  const refused = String(await drawMap({ role: "agent", graph: invalid }));
  assert.match(words(refused), /The triggers file does not load/);
  assert.doesNotMatch(refused, /No rule to draw|run\.flw|\/srv\//);
});

test("the map's banners: no triggers file, one that does not load, and a view that could not be assembled, each drawing nothing else", async () => {
  for (const [state, title] of [["automation-map-missing.viewer", "No triggers file found"], ["automation-map-invalid.viewer", "The triggers file does not load"], ["automation-map-unread.viewer", "The map could not be read"]]) {
    const page = String(await MAP_DRAW[state]());
    assert.ok(words(page).includes(title), state);
    assert.doesNotMatch(page, /class="fmap__svg"|class="fm-g"|id="p-wfmc-look" data-panel><div/, state);
  }
  assert.match(String(await MAP_DRAW["automation-map-empty.operator"]()), /No rule to draw/);
});

test("what the map found leads, three open and the rest behind their count, with what it does not draw and a read that did not answer", () => {
  const look = String(lookPanel(view()));
  const [first, rest] = [look.slice(0, look.indexOf("<details")), look.slice(look.indexOf("<details"))];
  assert.equal((first.match(/<li>/g) ?? []).length, 3);
  assert.match(words(first), /docs-fix is not found here Docs nightly starts it, and its last run was refused/);
  assert.match(rest, /id="wfmc-more"[\s\S]*<summary class="link">3 more</);
  for (const said of ["1 run with no rule", "2 chains refused", "by the gate, or by the limits: 1 deep, 2 a run, in the same folder", "The shared skills could not be read", "Always on, and learning"]) assert.ok(words(rest).includes(said), said);
  assert.doesNotMatch(look, /Part of what the map reads/);
  assert.match(words(lookPanel(view({ data: { insights: { nowMs: NOW, graph: mapModel(), partsUnread: true } } }))), /Part of what the map reads could not be read/);
  // Where the shared skills could not be read a skill is not found here, and never said to be missing.
  assert.doesNotMatch(words(look), /is not there/);
});

test("money that was not read is said so, and an agent token reads no folder's path in the whole map", async () => {
  assert.equal(paidText({ runs: 3, costUsd: 1.4 }, true), "paid not read");
  // The skills only a rule starts stand under their folder's name, which an agent's copy would give away.
  assert.match(String(drawn()), /dev-light(?:'|&#39;)s own skills/);
  const agent = String(drawn({ role: "agent" }));
  assert.match(agent, /A rule(?:'|&#39;)s own skills/);
  assert.doesNotMatch(agent, /dev-light/);
});

test("Escape closes the opened rule, and does nothing where none is open or another part took it", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { Event, runConsoleScript } = await import("./helpers/script-dom.mjs");
  const markup = '<!doctype html><html><body data-page="automation-map"><main></main></body></html>';
  const press = (url, key, over = {}) => { const w = runConsoleScript(CONSOLE_SCRIPT, markup, { url }); w.document.dispatchEvent(Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key, ...over })); return w.location.assigned; };
  assert.deepEqual(press("/automation/map?view=drawn&select=5", "Escape"), ["/automation/map?view=drawn"], "the rest of the address stays");
  assert.deepEqual(press("/automation/map?view=drawn", "Escape"), []);
  assert.deepEqual(press("/automation/map?select=5", "Enter"), []);
  assert.deepEqual(press("/automation/map?select=5", "Escape", { defaultPrevented: true }), []);
});

// Review of #1711: the map never says that all is well over something it did not read.
test("every skill was found is said only where every place was read: a forge's skills, a folder that failed and unread records each say so", () => {
  const graph = (over) => mapModel({ folderSkills: {}, injectedSkills: {}, overlaySkills: { skills: [], truncated: false, unreachable: null }, chainEdges: { edges: [], refusals: {}, truncated: false }, runJoin: { byIndex: {}, unattributed: 0 }, ...over });
  const look = (g, over = {}) => words(lookPanel(view({ data: { insights: { nowMs: NOW, graph: g, ...over } } })));
  const forge = [MAP_TRIGGERS[1]];
  const all = "Every skill a rule starts was found";
  assert.match(look(graph({ triggers: forge })), /Nothing is wrong in what was read here\. Not read: the skill of 1 rule, which a forge or another machine holds\./);
  assert.ok(!look(graph({ triggers: forge })).includes(all));
  const site = { ...MAP_TRIGGERS[5], packages: true };
  const lost = look(graph({ triggers: [site], folderSkills: { [site.folder]: { head: null, truncated: false, unreachable: "ls-tree-failed", skills: [] } } }));
  assert.ok(lost.includes("the folder pm") && !lost.includes(all), lost);
  // And over what was found: one line of another folder never hides that this one was not read.
  const good = { ...MAP_TRIGGERS[5], index: 7, id: "good", folder: "/srv/good", flow: "gone-0", packages: false };
  const both = look(graph({ triggers: [site, good], folderSkills: { [site.folder]: { head: null, truncated: false, unreachable: "ls-tree-failed", skills: [] }, "/srv/good": { head: "a".repeat(40), truncated: false, unreachable: null, skills: [] } } }));
  assert.match(both, /The map found Not read: the folder pm\. gone-0 is not there/);
  const whole = graph({ triggers: [site], folderSkills: { [site.folder]: { head: "9d02b7c5e1f0", truncated: false, unreachable: null, skills: [{ name: site.flow, aiTrigger: false, mentions: [], loops: [], steps: null }] } } });
  assert.ok(look(whole).includes(all), look(whole));
  const records = look(whole, { recordsUnread: true });
  assert.ok(records.startsWith("The map found The run records could not be read. No rule's runs"), records);
  assert.ok(!records.includes(all));
  // With findings too, what was not read stands over them, before the link to the rest.
  const parts = String(lookPanel(view({ data: { insights: { nowMs: NOW, graph: mapModel(), partsUnread: true } } })));
  assert.ok(parts.indexOf("Part of what the map reads could not be read") < parts.indexOf("<details"), "on top, never behind the link");
});

test("a rule whose run records were not read says so on its line, never that it had no run", () => {
  const unread = linesOf(mapPanel(view({ data: { insights: { nowMs: NOW, graph: mapModel(), recordsUnread: true } } })));
  assert.ok(unread.length > 0);
  for (const line of unread) assert.ok(/runs not read/.test(line.words) && !/no run\b/.test(line.words), line.words);
});

test("many rules fold behind their count, each group keeping some, and an opened rule is never behind it", () => {
  const label = (i, forge = "github") => ({ type: "label", index: i, name: `Rule ${i}`, any: [`pi:${i}`], forge, flow: `skill-${i}`, packages: true });
  const graph = mapModel({ triggers: [...Array.from({ length: 30 }, (_, i) => label(i)), label(30, "gitlab"), label(31, "gitlab")] });
  const draw = (query = {}) => String(mapPanel(view({ query, data: { insights: { nowMs: NOW, graph } } })));
  const closed = draw();
  assert.equal(linesOf(closed).length, 32, "every rule is on the page");
  assert.equal(linesOf(closed.replace(/<details[\s\S]*?<\/details>/g, "")).length, 12, "and twelve stand open");
  assert.match(words(closed), /20 more/);
  assert.match(words(closed.slice(closed.indexOf("GitLab"))), /pi:30 .*pi:31/, "the short group is whole");
  assert.doesNotMatch(closed, /<details class="cl-f" open/);
  assert.match(draw({ select: 29 }), /<details class="cl-f" open data-live-fold>/, "the opened rule's part of the group is open");
});

test("a group names its repositories whole where two owners have them, and says that there are more without a number it does not know", () => {
  const sub = (github) => words(mapPanel(view({ data: { insights: { nowMs: NOW, graph: mapModel({ forgeRepos: { github } }) } } })));
  assert.match(sub(["acme/web", "acme/api"]), /GitHub web, api/);
  assert.match(sub(["acme/web", "zeta/web"]), /GitHub acme\/web, zeta\/web/);
  assert.match(sub(Array.from({ length: 5 }, (_, i) => `acme/repo${i}`)), /repo0, repo1, repo2, repo3 and more/);
});

test("the whole map says its window and its project, and leads back to every project", () => {
  const card = drawn({ query: { project: "web" } });
  assert.match(words(card), /every skill a folder has; 30 days, project web Every project/);
});
