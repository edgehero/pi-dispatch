import assert from "node:assert/strict";
import { test } from "node:test";
import { councilShadowTally } from "@edgehero/pi-dispatch/council-count";
import { PROJECT_VIEW_DEFAULT_ID } from "@edgehero/pi-dispatch/project-view";
import { agentReadProjection } from "../src/agent-read.mjs";
import { PROJECT_SETTINGS_PAGES, hrefOf } from "../src/console/addresses.mjs";
import { loadPageData, parsePageQuery } from "../src/console/pages.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { CHAINS_SHOWN, PROJECT_OVERVIEW_WORDS, VIEWS_SHOWN } from "../src/console/panels/project-overview.mjs";
import { HEALTH_REASON_WORDS } from "../src/console/panels/project-health.mjs";
import { PROJECTS_WORDS } from "../src/console/panels/projects.mjs";
import { VIEW_TABS_MAX } from "../src/console/panels/section-tabs.mjs";
import { PROJECT_TABS } from "../src/console/sections.mjs";
import { DELIVERED_NUMBERS, councilDayOf, councilFacts, deliveredFacts, healthFacts, knowledgeFacts, splitFacts } from "../src/project-facts.mjs";
import { outcomeCount, outcomesApi, outcomesView } from "../src/outcomes-view.mjs";
import { deliveredOf, outcomeRowsOf } from "../src/project-outcomes.mjs";
import { triggerMembers } from "../src/skills-view.mjs";
import { projectWindowStart, readProjectsSpend } from "../src/project-view.mjs";
import { makeOverviewReads, OVERVIEW_SCAN_KEEP_MS } from "../src/project-overview-reads.mjs";
import { outcomeReport, outcomeWorld } from "./helpers/outcome-goldens.mjs";
import { COUNCIL_RECORDS, COUNCIL_TRIGGERS, councilStoreOf, councilWho, countsOf } from "./helpers/council-settings-goldens.mjs";
import { API_VIEWS, drawProjectPage, HEALTH, KNOWLEDGE, livePanels, MANY_PROJECTS, OUTCOMES, PAGES_NOW, paidRun, PROJECT_READ, projectDeps, PROJECTS, ROADMAPS, SPLIT } from "./helpers/project-page-goldens.mjs";

// Issue #1363: the Projects list and a project's Overview. The pages are drawn from what their own loader made of a deployment's reads.

const textOf = (markup) => String(markup).replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
const panel = (page, id) => { const at = page.indexOf(`id="${id}"`); assert.ok(at >= 0, `the page has ${id}`); return page.slice(at, page.indexOf("</section>", at)); };
/** Whether the page draws the panel: one with nothing to say is an empty section, which the stylesheet takes out. */
const has = (page, id) => page.includes(`<section id="${id}" data-panel>`) && !page.includes(`<section id="${id}" data-panel></section>`);
const said = async (id, opts, name = "project-home") => textOf(panel((await drawProjectPage(name, { ...(name === "project-home" ? { query: "id=api" } : {}), ...opts })).html, id));
const failing = async () => { throw new Error("secret of the driver"); };
const OVERVIEW = ["p-wp-goal", "p-wp-progress", "p-wp-board", "p-wp-chains", "p-wp-delivered", "p-wp-views", "p-wp-you", "p-wp-health", "p-wp-knowledge", "p-wp-council", "p-wp-runs", "p-wp-spend", "p-wp-settings"];

// ---- the list ---------------------------------------------------------------------------------------------------------------------

test("a project's card says its goal with the slack, its tasks by lane, what it merged and paid, its health, its council and its roadmap", async () => {
  const { html } = await drawProjectPage("projects");
  const grid = panel(html, "p-wps-grid");
  const cards = grid.split('<article class="pc">').slice(1).map((c) => textOf(c.replace(/<span class="mk[^>]*>.<\/span>/, "")));
  assert.equal(cards.length, PROJECTS.length);
  assert.match(cards[0], /^api acme\/api, acme\/api-docs Stable exports, 25 Oct · 13 days of slack · waits for 6 decisions 1 in line 1 working 1 needs you 2 in review 4 of 5 parts work Rate limits works since 6 Oct Merged, 30 days 23 Per merged change \$1\.40 This week of \$40\.00 \$11\.40 \/ \$40\.00 \$1\.00 more is held for its runs that are going\. CI of acme\/api is red for 6h, its target is at most 4h council in shadow, 9 of 10 its roadmap is kept, 1 blocked Now api#131 and api#158/);
  // A project with no goal, no council and no roadmap says so, and its zero is a count that was read.
  assert.match(cards[4], /^ops acme\/ops No goal date yet\. Set one 1 in line No parts named yet\. Name them Merged, 30 days none Per merged change none This week \$0\.00 No health targets no roadmap/);
  // The status slot is the one every list has: what waits for a person, from the page's own snapshot.
  assert.deepEqual([...grid.matchAll(/<div class="pc__top"><span class="mk(?: mk--([a-z]+))?"/g)].map((m) => m[1] ?? null), ["ask", "decide", "fix", "ask", null]);
  assert.match(grid, new RegExp(`href="${hrefOf("project-home", { id: "api" })}"`));
});

test("a viewer's list has no goal's name, no title and no form", async () => {
  const { html } = await drawProjectPage("projects", { role: "viewer" });
  assert.doesNotMatch(html, /Stable exports|Billing launch|data-action="project-add"|href="#p-wps-new"/);
  assert.match(textOf(panel(html, "p-wps-grid")), /Its goal, 25 Oct · 13 days of slack/);
  assert.match(textOf(panel(html, "p-wps-across")), /5 requests wait for a person, and hold up 1 item/);
  assert.equal(textOf(panel(html, "p-wps-new")), `id="p-wps-new" data-panel> New project ${PROJECTS_WORDS.newViewer}`);
});

test("each read of the list that fails says so on its own line, and none is a zero", async () => {
  const one = async (over) => textOf((await drawProjectPage("projects", over)).html);
  const whole = await one({});
  for (const [over, words, kept] of [
    [{ health: null }, "Its health could not be read", "$11.40"], [{ outcomes: null }, "Merged, 30 days not known", "$11.40"], [{ split: null }, "This week not known", "23"],
    [{ tally: null }, "council in shadow, its record not known", "23"], [{ roadmaps: null }, "its roadmap is kept, blocked not known", "23"],
    [{ over: { work: { read: "unreadable", lanes: null, items: [], cards: null } } }, PROJECTS_WORDS.tasksUnread, "23"],
  ]) {
    const got = await one(over);
    assert.ok(got.includes(words), `${words}: ${got.slice(400, 1200)}`);
    assert.ok(got.includes(kept) && !whole.includes(words), words);
  }
  const requests = await one({ over: { parked: [], parkedUnreachable: "timeout" } });
  assert.match(requests, /How many requests wait is not known/);
  assert.doesNotMatch(requests, /Nothing needs you/);
});

/** Two machines' runs, no budget: `mine` this one's files, `theirs` what the mirror has of the other. */
const twoHosts = ({ mine = [], theirs = [], fleet = {}, over = {} } = {}) => ({ split: { unset: true }, runs: { files: mine, fleet: { runs: [...mine, ...theirs], incomplete: false, ...fleet } }, ...over });
const spendOn = async (opts, id = "api") => {
  const card = panel((await drawProjectPage("projects", opts)).html, "p-wps-grid").split('<article class="pc">').find((c) => c.includes(hrefOf("project-home", { id })));
  return [/This week (?:of \$[\d.]+ )?((?:at least )?\$[\d.]+|not known)/, /((?:At least )?\$[\d.]+ (?:more is|of it is only) held for its runs that are going\.|What of it is only held[^.]*\.)/].map((re) => re.exec(textOf(card))?.[1] ?? null);
};
const spendAt = async (opts, id = "api") => {
  const drawn = await said("p-wp-spend", { ...opts, query: `id=${id}` });
  return new RegExp(`${id} (?:of \\$[\\d.]+ )?((?:at least )?\\$[\\d.]+|not known)`).exec(drawn)?.[1] ?? null;
};

test("a project's money on the list is the figure its Overview gives, over the runs of every machine", async () => {
  const mine = [paidRun("gh-1", "web", 3)];
  const theirs = [paidRun("gh-2", "api", 12, { host: "mini2" }), paidRun("gh-3", "web", 4, { host: "mini2" })];
  for (const [opts, api, web] of [
    [twoHosts({ mine, theirs }), "$12.00", "$7.00"],
    // The mirror did not answer: this machine's runs alone are a floor, and a project with none here is not known, never $0.00.
    [twoHosts({ mine, fleet: { incomplete: true } }), "not known", "at least $3.00"],
    // The pages of it were cut before the week's first day, and after it: the first says so, the second read all of the week.
    [twoHosts({ mine, theirs, fleet: { incomplete: true, reachedMs: PAGES_NOW - 60_000 } }), "at least $12.00", "at least $7.00"],
    [twoHosts({ mine, theirs, fleet: { incomplete: true, reachedMs: PAGES_NOW - 20 * 86_400_000 } }), "$12.00", "$7.00"],
    // This machine's own files could not be read.
    [{ ...twoHosts({ theirs }), runs: { files: null, fleet: { runs: theirs, incomplete: false } } }, "not known", "not known"],
  ]) {
    assert.deepEqual([(await spendOn(opts))[0], (await spendOn(opts, "web"))[0]], [api, web]);
    assert.deepEqual([await spendAt(opts), await spendAt(opts, "web")], [api, web]);
  }
  // One floor is that project's own, and a history read whole says $0.00 for one with no run.
  const unpriced = paidRun("gh-4", "web", 1, { tokens: undefined });
  const got = twoHosts({ mine: [paidRun("gh-5", "web", 2), unpriced] });
  assert.deepEqual([(await spendOn(got))[0], (await spendOn(got, "web"))[0]], ["$0.00", "at least $2.00"]);
  assert.equal(await spendAt(got), "$0.00");
});

test("under a budget both pages say what was paid and what is held apart, and what is not known of it", async () => {
  const same = async (opts, paid, held) => {
    assert.deepEqual(await spendOn(opts), [paid, held]);
    assert.equal(await spendAt(opts), paid);
    if (held !== null) assert.ok((await said("p-wp-spend", opts)).includes(held));
  };
  const split = { ...SPLIT, spend: { projects: { ...SPLIT.spend.projects, api: 12_400_000 } } };
  const holding = (h) => [{ name: "mini1", jobs: JSON.stringify([{ id: "gh-91c3", p: "api", at: PAGES_NOW - 60_000, h, ha: PAGES_NOW - 60_000 }]), jobsMore: "0" }];
  await same({ split, over: { hostBudgets: holding(5_000_000) } }, "$7.40", "$5.00 more is held for its runs that are going.");
  await same({ split, over: { hostBudgets: holding(0) } }, "$12.40", null);
  // A machine whose list was not read: the count still has what it holds in it, and says so.
  await same({ split, over: { hostBudgets: [{ name: "old" }] } }, "$12.40", "What of it is only held for its runs is not known.");
  assert.deepEqual((await spendOn({ split: null }))[0], "not known");
  // One machine said what it holds and another did not (#1363): that part is at least, and the Overview says why.
  const part = [...holding(5_000_000), { name: "old" }];
  await same({ split, over: { hostBudgets: part } }, "$12.40", "At least $5.00 of it is only held for its runs that are going.");
  assert.match(await said("p-wp-spend", { split, over: { hostBudgets: part } }), /that are going\. Not every machine said what its runs hold\./);
  assert.match(await said("p-wp-spend", { split, over: { hostBudgets: part, queue: { fleetDegraded: true } } }), /What of it is only held for its runs is not known\. The machines could not be read\./);
  assert.match(await said("p-wp-spend", { split, over: { hostBudgets: part, queue: { fleetDegraded: true, registryReadInPart: true } } }), /is not known\. The machines were read in part\./);
  assert.match(await said("p-wp-spend", { ...twoHosts({ mine: [paidRun("gh-1", "api", 3)] }), over: { hostBudgets: part } }), /\$3\.00 At least \$5\.00 more is held for its runs that are going\. Not every machine/);
  // The bar is what is gone of the share, paid or held, as the budget counts it: 12.40 of 40 is 31 percent.
  const bar = async (opts) => /<svg class="pbar[^>]*aria-valuenow="(\d+)"[^>]*aria-label="([^"]*)"/.exec(panel((await drawProjectPage("project-home", { query: "id=api", ...opts })).html, "p-wp-spend")).slice(1);
  assert.deepEqual(await bar({ split, over: { hostBudgets: holding(5_000_000) } }), ["31", "api: $12.40 of $40.00 paid or held"]);
  assert.deepEqual(await bar({ split, over: { hostBudgets: holding(0) } }), ["31", "api: $12.40 of $40.00"]);
  // Without a budget what is held is in no amount, so it is said once for the whole list.
  const list = await said("p-wps-grid", { ...twoHosts({ mine: [paidRun("gh-1", "api", 3)] }), over: { hostBudgets: [{ name: "old" }] } }, "projects");
  assert.equal(list.split(PROJECTS_WORDS.heldUnread).length, 2);
});

test("a week begins on Monday: a run that ended the Sunday before is in no project's week, on either page", async () => {
  const monday = projectWindowStart("week", PAGES_NOW);
  const at = (ms) => new Date(ms).toISOString();
  const opts = twoHosts({ mine: [paidRun("gh-1", "api", 5, { startedAt: at(monday - 90_000), endedAt: at(monday - 1_000) }), paidRun("gh-2", "api", 2, { startedAt: at(monday - 90_000), endedAt: at(monday) })] });
  assert.deepEqual([(await spendOn(opts))[0], await spendAt(opts)], ["$2.00", "$2.00"]);
});

test("the shared read asks each source once for thirty projects, and hands each one the runs of its own", async () => {
  const asked = { subscriptions: 0, scan: 0, fleetRuns: 0, allocation: 0 };
  const once = (key, value) => () => { asked[key] += 1; return value; };
  const ids = MANY_PROJECTS.map((p) => p.id);
  const got = await readProjectsSpend({ ids, snapshot: { hostBudgets: [] }, now: PAGES_NOW, reads: { subscriptions: once("subscriptions", null), scan: once("scan", ids.map((id, i) => paidRun(`gh-${i}`, id, i))), fleetRuns: once("fleetRuns", { runs: [], incomplete: false }), allocation: once("allocation", { unset: true }) } });
  assert.deepEqual(asked, { subscriptions: 1, scan: 1, fleetRuns: 1, allocation: 1 });
  assert.deepEqual(ids.map((id) => got.projects[id].settledMicros), ids.map((_, i) => i * 1_000_000));
  assert.deepEqual([got.state, got.window], ["no-envelope", "week"]);
});

test("a card says the requests and the jobs in line that are no task on its board, beside its lanes", async () => {
  const loose = (jobId, over = {}) => ({ project: "ops", jobId, kind: "local", target: "local:site", askedAt: PAGES_NOW - 60_000, question: { id: jobId, text: "Which one?" }, ...over });
  const inLine = { project: "ops", jobId: "gh-l1", state: "waiting", kind: "local", item: null, queuedAt: PAGES_NOW - 60_000 };
  const cards = async (opts, role) => textOf(panel((await drawProjectPage("projects", { role, ...opts })).html, "p-wps-grid").split('<article class="pc">').find((c) => c.includes(hrefOf("project-home", { id: "ops" }))));
  const none = { tasks: { list: [], running: [], waiting: [inLine], parked: [loose("gh-q1"), loose("gh-q2")] } };
  assert.match(await cards(none), /No open task\. Not on its board: 2 questions for you, 1 job in line\./);
  assert.match(await cards(none, "viewer"), /Not on its board: 2 questions for a person, 1 job in line\./);
  // One that is a task on the board is in its lane, and is not said twice.
  assert.match(await cards({ tasks: { parked: [loose("gh-q1"), { ...loose("gh-q2"), kind: "github", target: "acme/ops#16" }], waiting: [] } }), /1 needs you Not on its board: 1 question for you\./);
  assert.doesNotMatch(await cards({}), /Not on its board/);
});

test("what a council looks at first is no person's on the list, as on its project's page", async () => {
  const council = { id: "c1", state: "queued", at: PAGES_NOW - 20_000 };
  const ask = (jobId, n, over) => ({ project: "api", jobId, kind: "github", target: `acme/api#${n}`, askedAt: PAGES_NOW - 60_000, waitingSince: PAGES_NOW - 60_000, reason: "awaiting-input", question: { id: jobId, text: "Which one?" }, ...over });
  const pages = async (parked) => { const opts = { tasks: { running: [], waiting: [], parked } }; return [(await said("p-wps-grid", opts, "projects")).split("Web app")[0], await said("p-wps-across", opts, "projects"), await said("p-wp-you", opts), await said("p-wp-board", opts), await said("p-wp-goal", opts)]; };
  const held = await pages([ask("gh-c1", 131, { council })]);
  assert.match(held[0], /1 with a council/);
  assert.doesNotMatch(held[0], /1 needs you/);
  assert.doesNotMatch(held[1], /1 question\b/);
  assert.match(held[1], /1 request is with its council first/);
  assert.match(held[2], /Nothing here waits for a person.*1 request is with its council first/);
  assert.match(held[3], /Needs you 0/);
  assert.doesNotMatch(held[4], /api#131 \(waits for you/);
  const both = await pages([ask("gh-c1", 131, { council }), ask("gh-c2", 158)]);
  assert.match(both[0], /1 needs you and 1 with a council/);
  assert.match(both[1], / 1 question and 1 to fix\..*1 request is with its council first/);
  assert.match(both[1], /api#158 waits for you on its path/);
  assert.match(both[4], /api#158 \(waits for you/);
});

test("a list whose decisions could not be read says so on every card with a goal, and never that none waits", async () => {
  for (const decisions of [{ unreadable: "timeout" }, { rows: [{ project: "api", unread: true }] }]) {
    const { html, data } = await drawProjectPage("projects", { decisions });
    assert.match(textOf(panel(html, "p-wps-grid")), new RegExp(`Stable exports, 25 Oct · 13 days of slack · ${PROJECTS_WORDS.decisionsUnread}`));
    assert.equal(dataUnread(data, "projects", "operator"), true);
  }
  assert.doesNotMatch(textOf((await drawProjectPage("projects")).html), new RegExp(PROJECTS_WORDS.decisionsUnread));
});

test("New project's preview opens under its form, in the form's own column", async () => {
  const { html } = await drawProjectPage("projects");
  // The slot goes right after the form's panel, so its parent is the column's own stack and no cell of the row of two.
  assert.match(html, /<section id="p-wps-across" data-panel>[^]*?<\/section><div class="wf-stack"><section id="p-wps-new" data-panel>/);
});

test("work that belongs to no project is counted beside what spans projects, and an id the console keeps says where it opens", async () => {
  assert.match(await said("p-wps-across", {}, "projects"), /belongs? to no project/);
  assert.match(await said("p-wps-grid", { projects: [...PROJECTS, { id: "timeline", members: ["github:acme/tl"] }] }, "projects"), /timeline has an id the console keeps for its own pages \(\/projects\/timeline\), so its Overview opens at \/projects\/timeline\/overview/);
});

test("thirty projects are thirty cards, and a projects file with none is a sentence and the form", async () => {
  assert.equal((await drawProjectPage("projects", { projects: MANY_PROJECTS, roadmaps: {} })).html.split('<article class="pc">').length - 1, 30);
  const none = (await drawProjectPage("projects", { projects: [], triggers: [], tasks: { list: [], running: [], waiting: [], parked: [] } })).html;
  assert.match(textOf(panel(none, "p-wps-grid")), /No project yet A project groups repositories and folders.*Make the first one below\./);
  assert.match(panel(none, "p-wps-new"), /data-action="project-add"/);
});

// ---- the Overview -----------------------------------------------------------------------------------------------------------------

test("the Overview has the card's twelve panels, and each one's failed read costs that panel alone", async () => {
  const { html } = await drawProjectPage("project-home", { query: "id=api" });
  for (const id of OVERVIEW) assert.ok(has(html, id), id);
  const panels = Object.fromEntries(OVERVIEW.map((id) => [id, textOf(panel(html, id))]));
  for (const [over, lost] of [
    [{ health: null }, { "p-wp-health": PROJECT_OVERVIEW_WORDS.healthUnread }], [{ outcomes: null }, { "p-wp-delivered": PROJECT_OVERVIEW_WORDS.deliveredUnread }],
    [{ knowledge: null }, { "p-wp-knowledge": PROJECT_OVERVIEW_WORDS.knowledgeUnread }], [{ roadmaps: null }, { "p-wp-goal": PROJECT_OVERVIEW_WORDS.roadmapUnread }],
    [{ tally: null, day: null }, { "p-wp-council": "its record could not be read" }], [{ read: null }, { "p-wp-runs": PROJECT_OVERVIEW_WORDS.unread, "p-wp-spend": PROJECT_OVERVIEW_WORDS.unread, "p-wp-settings": PROJECT_OVERVIEW_WORDS.settingsPart }],
    [{ decisions: { unreadable: "timeout" } }, { "p-wp-goal": PROJECT_OVERVIEW_WORDS.decisionsUnread }],
  ]) {
    const got = (await drawProjectPage("project-home", { query: "id=api", ...over })).html;
    for (const [id, words] of Object.entries(lost)) assert.ok(textOf(panel(got, id)).includes(words), `${id}: ${textOf(panel(got, id))}`);
    for (const id of OVERVIEW) if (!Object.hasOwn(lost, id)) assert.equal(textOf(panel(got, id)), panels[id], `${id} stands, with ${Object.keys(over)}`);
  }
});

test("a project with nothing yet says in one line what each panel is, with the one way to start it, and a viewer has no such button", async () => {
  const empty = { triggers: [], tasks: { list: [], running: [], waiting: [], parked: [] }, projects: [{ id: "api", members: ["github:acme/api"] }], health: { sources: [], projects: {}, probes: [] }, roadmaps: {}, knowledge: { counts: [{ project: "api", answers: 0, reconfirm: 0, notes: 0 }], proposals: [] }, views: { ...API_VIEWS, views: [], proposals: [] }, decisions: { rows: [] }, outcomes: { ...OUTCOMES, groups: { project: [] } } };
  const W = PROJECT_OVERVIEW_WORDS;
  const starts = { "p-wp-goal": [W.roadmapNone, `${hrefOf("project-roadmap", { id: "api" })}#p-wrm-keep`], "p-wp-chains": [W.chainsNone, hrefOf("trigger-add")], "p-wp-health": [W.healthNone, "/projects/api/settings/health"], "p-wp-knowledge": [W.knowledgeNone, `${hrefOf("project-knowledge", { id: "api", open: "add" })}#p-wk-form`], "p-wp-council": [W.councilNone, "/projects/api/settings/council"], "p-wp-views": [W.viewsNote, `${hrefOf("project-views", { id: "api", form: "work.table" })}#p-wv-form`] };
  const op = (await drawProjectPage("project-home", { query: "id=api", ...empty })).html;
  const viewer = (await drawProjectPage("project-home", { query: "id=api", role: "viewer", ...empty })).html;
  for (const [id, [words, href]] of Object.entries(starts)) {
    assert.ok(textOf(panel(op, id)).includes(words), `${id}: ${textOf(panel(op, id))}`);
    assert.ok(panel(op, id).includes(`href="${href}"`), `${id} starts at ${href}`);
    assert.ok(textOf(panel(viewer, id)).includes(id === "p-wp-council" ? W.councilNoneViewer : words) && !/class="btn/.test(panel(viewer, id)), `${id}, viewer`);
  }
  assert.match(textOf(panel(op, "p-wp-delivered")), new RegExp(W.deliveredNone.replace(/[.()]/g, "\\$&")));
});

test("the goal waits for its open decisions beside the slack, and a viewer reads neither its name nor what its roadmap steers by", async () => {
  const goal = await said("p-wp-goal", {});
  assert.match(goal, /Stable exports, 25 Oct 3 of 7 closed in 14 days 13 days of slack\. On its path: api#131 \(waits for you\), api#158, web#520, then api#163 and 1 more\..*Its goal waits for 6 decisions Now, 2 of 3: api#131 \(waits for you\), api#158 ?\. Next: api#163 \(blocked by api#131\)\./);
  assert.ok(panel((await drawProjectPage("project-home", { query: "id=api" })).html, "p-wp-goal").includes(`${hrefOf("project-roadmap", { id: "api" })}#p-wrm-decisions`));
  const viewer = panel((await drawProjectPage("project-home", { query: "id=api", role: "viewer" })).html, "p-wp-goal");
  assert.match(textOf(viewer), /Its goal, 25 Oct/);
  assert.doesNotMatch(viewer, /Stable exports|data-action|<form/);
});

test("health says each target against its bound, off ones first; one not known says why, since when and what it last was, and a repair is only recorded", async () => {
  const health = await said("p-wp-health", {});
  assert.match(health, /Health Targets CI of acme\/api is red for 6h target: at most 4h · off since .* · filed as api#171, open · checked .* api-p95: not known now target: at most 400 · its script took too long, since .* · last 310, .* No open items labelled security in acme\/api target: 0 · checked .* Oldest of the open items labelled bug in acme\/api: 9 days target: at most 14 days/);
  assert.match(health, /What a repair would have started 4 of 5 the same/);
  assert.match(health, /Repairs are recorded and none is started\./);
  assert.equal(health.match(/It would have started the same/g).length, 4);
  assert.equal(health.match(/It would not have started the same/g).length, 1);
});

test("what it knows is counts to a viewer, and a note's words with its presses to an operator who may act", async () => {
  const op = panel((await drawProjectPage("project-home", { query: "id=api" })).html, "p-wp-knowledge");
  assert.match(textOf(op), /14 standing answers that jobs and the council read\. 2 are held back until you look at them again\. pi pi proposes a note: Export tests run on a fake exporter/);
  assert.deepEqual([...op.matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]), ["knowledge-adopt", "knowledge-dismiss"]);
  const viewer = panel((await drawProjectPage("project-home", { query: "id=api", role: "viewer" })).html, "p-wp-knowledge");
  assert.match(textOf(viewer), /2 are held back until a person looks at them again\. 2 notes pi proposed wait for a person\./);
  assert.doesNotMatch(viewer, /against the fake exporter|Export tests|data-action/);
  const readOnly = panel((await drawProjectPage("project-home", { query: "id=api", readOnly: true })).html, "p-wp-knowledge");
  assert.ok(readOnly.includes("against the fake exporter") && !readOnly.includes("data-action"));
});

test("a chain's boxes are the automation's own fields: its skill's steps, its review, and who merges", async () => {
  const chains = await said("p-wp-chains", {});
  assert.match(chains, /Fix api issues When an issue is labelled pi:fix fix: 3 steps → checks → review → you merge fix declares 3 steps: Reproduce it, Fix it, Run the tests Triage new api issues When an issue is labelled pi:triage triage triage declares no steps/);
  assert.match(chains, /api council a question pi parks 3 models vote → you, whatever they say api roadmap Every day at 06:00 UTC updates Now and Next/);
  assert.match(await said("p-wp-chains", { role: "viewer" }), /review → a person merges/);
  const many = Array.from({ length: CHAINS_SHOWN + 3 }, (_, i) => ({ index: i, type: "label", forge: "github", repository: "acme/api", any: [`l${i}`], flow: "fix" }));
  assert.match(await said("p-wp-chains", { triggers: many }), /And 3 more, on Automations ?\./);
});

test("the project's chosen view stands in the board's place, and each view has a tab and its own address", async () => {
  const chosen = { ...API_VIEWS, default: "exports-migration" };
  const { html } = await drawProjectPage("project-home", { query: "id=api", views: chosen });
  assert.match(panel(html, "p-wp-board"), /Exports migration/);
  assert.doesNotMatch(panel(html, "p-wp-board"), /class="minis"/);
  const tabs = html.slice(html.indexOf('aria-label="Project views"'), html.indexOf("</nav>", html.indexOf('aria-label="Project views"')));
  assert.match(tabs, /href="\/projects\/api\/views\?view=exports-migration"/);
  // On a view's own page (issue #1328) none of the Overview's panels stands.
  const view = await drawProjectPage("project-views", { query: "id=api&view=exports-migration" });
  for (const id of OVERVIEW) assert.ok(!has(view.html, id), `${id} is not on a view's own tab`);
  assert.match(view.html, /href="\/projects\/api\/views\?view=exports-migration" aria-current="page"/);
  // The board's own tab, whose id the leaf module spells out.
  assert.deepEqual(PROJECT_TABS.find(([, label]) => label === "Board")[3], { view: PROJECT_VIEW_DEFAULT_ID });
});

test("more views than have a tab are counted after them, and more than are listed under them", async () => {
  const kept = API_VIEWS.views[0];
  const views = { ...API_VIEWS, proposals: [], views: Array.from({ length: VIEWS_SHOWN + 2 }, (_, i) => ({ ...kept, id: `v-${i}`, spec: { ...kept.spec, id: `v-${i}`, title: `A view whose title goes on past what a tab has room for, ${i}` } })) };
  const { html } = await drawProjectPage("project-home", { query: "id=api", views });
  const tabs = textOf(html.slice(html.indexOf('aria-label="Project views"'), html.indexOf("</nav>", html.indexOf('aria-label="Project views"'))));
  assert.equal(tabs.match(/A view whose title goes on past…/g)?.length ?? tabs.match(/…/g).length, VIEW_TABS_MAX, tabs);
  assert.match(tabs, new RegExp(`${views.views.length - VIEW_TABS_MAX} more`));
  assert.match(textOf(panel(html, "p-wp-views")), /And 2 more views\./);
  // The last one is the default: it is among those named, and the count stays.
  const last = `v-${VIEWS_SHOWN + 1}`;
  const { html: chosen } = await drawProjectPage("project-home", { query: "id=api", views: { ...views, default: last } });
  const said = panel(chosen, "p-wp-views");
  assert.ok(said.includes(`view=${last}"`), "the view the project opens with is listed");
  assert.equal(textOf(said).match(/the default: /g)?.length, 1);
  assert.match(textOf(said), /And 2 more views\./);
});

test("the address takes one view or one proposal, and refuses what is neither", () => {
  const parse = (qs) => parsePageQuery("project-views", new URLSearchParams(qs));
  assert.deepEqual(parse("id=api&view=lag").query, { id: "api", view: "lag" });
  assert.deepEqual(parse(`id=api&proposal=${"a".repeat(16)}`).query, { id: "api", proposal: "a".repeat(16) });
  for (const qs of ["id=api&view=NOT%20ONE", "id=api&proposal=xyz", `id=api&view=lag&proposal=${"a".repeat(16)}`]) assert.ok(parse(qs).refusal, qs);
});

test("a project that is in no file is Not found, and with no projects file read the page answers that it cannot say", async () => {
  // Which automations start work in it stands on its members, so without the file that is not known, and never "nothing starts work here".
  const chains = await said("p-wp-chains", { over: { projects: { invalid: "x" } } });
  assert.match(chains, /The project's own numbers could not be read/);
  assert.doesNotMatch(chains, /Nothing starts work here/);
  assert.equal((await drawProjectPage("project-home", { query: "id=nope", read: () => null })).status, 404);
  assert.equal((await drawProjectPage("project-home", { query: "id=api", read: null, over: { projects: { unreadable: "EACCES" } } })).status, 503);
});

// ---- who reads what ---------------------------------------------------------------------------------------------------------------

test("no word a person or a model wrote is in a viewer's page data, the fleet chat's or an agent's copy of either page", async () => {
  const secrets = /against the fake exporter|Export tests run|exports\/README/;
  for (const [name, qs] of [["projects", ""], ["project-home", "id=api"]]) {
    const query = parsePageQuery(name, new URLSearchParams(qs)).query;
    for (const who of [{ role: "viewer" }, { role: "agent" }, { chat: true, role: "operator" }]) assert.doesNotMatch(JSON.stringify(await loadPageData(name, query, await projectDeps(), who)), secrets, `${name}, ${JSON.stringify(who)}`);
    const live = await loadPageData(name, query, await projectDeps(), { live: true });
    const copy = agentReadProjection(live);
    assert.doesNotMatch(JSON.stringify(copy), new RegExp(`${secrets.source}|Stable exports|Exports migration|Which part lags|smallest change`), `${name}: an agent's copy`);
    for (const key of ["projectsDelivered", "healthByProject", "councilTallies"]) assert.deepEqual(copy[key], live[key], `${name}: ${key} is facts alone, so the copy is the same`);
  }
});

test("an agent's Overview is drawn from its copy: references, counts and times, and no form", async () => {
  const { html, status } = await drawProjectPage("project-home", { role: "agent", query: "id=api" });
  assert.equal(status, 200);
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  assert.doesNotMatch(main, /data-action|Stable exports|against the fake exporter|Exports migration|Which part lags|Retry exports/);
  assert.match(textOf(panel(html, "p-wp-delivered")), /Merged 23 of 27 pull requests/);
  // What starts work here is said by the load, since an agent's copy of a trigger names neither its forge nor whose roadmap it keeps.
  assert.match(textOf(panel(html, "p-wp-chains")), /Fix api issues When an issue is labelled fix: 3 steps → checks → review → a person merges fix declares 3 steps Triage/);
  assert.match(textOf(panel(html, "p-wp-chains")), /api roadmap On a schedule updates Now and Next/);
  assert.match(textOf(panel(html, "p-wp-settings")), /4 can start work here/);
  assert.match(textOf(panel(html, "p-wp-council")), /Decision notes written by a person/);
  assert.match(textOf(panel(html, "p-wp-health")), /CI of acme\/api is red for 6h/);
});

// ---- live -------------------------------------------------------------------------------------------------------------------------

test("a live page keeps a panel whose words did not change, and a read that failed keeps what was drawn", async () => {
  const at = async (over = {}, now = PAGES_NOW) => livePanels("project-home", "id=api", await projectDeps({ ...over, now }));
  const before = await at();
  const later = await at({}, PAGES_NOW + 20_000);
  for (const [id, digest] of Object.entries(before)) if (OVERVIEW.includes(id)) assert.equal(later[id], digest, `${id}: twenty seconds change no word of it`);
  const changed = await at({ knowledge: { ...KNOWLEDGE, counts: [{ project: "api", answers: 15, reconfirm: 2, notes: 2 }] } });
  assert.deepEqual(OVERVIEW.filter((id) => changed[id] !== before[id]), ["p-wp-knowledge"]);
});

// ---- the readers ------------------------------------------------------------------------------------------------------------------

test("an Azure DevOps rule names its repository by the last part, and starts work in the project that has it", async () => {
  const members = ["azure:Shop/widgets"];
  const rule = (over) => ({ index: 0, type: "label", name: "Fix widgets", forge: "azure", repository: "widgets", any: ["fix"], flow: "fix", ...over });
  const page = async (triggers) => { const opts = { projects: [{ id: "api", members }], triggers }; return [await said("p-wp-chains", opts), await said("p-wp-settings", opts)]; };
  const [chains, settings] = await page([rule()]);
  assert.match(chains, /Fix widgets/);
  assert.match(settings, /1 can start work here/);
  assert.ok(!chains.includes(PROJECT_OVERVIEW_WORDS.chainsAny));
  assert.deepEqual([["widgets", true], ["Shop/Widgets", true], ["gadgets", false], ["Other/widgets", false]].map(([repository, is]) => triggerMembers(rule({ repository }), members).length === 1 === is), [true, true, true, true]);
  // No other forge's rule means a repository by its last part.
  assert.deepEqual(triggerMembers({ type: "label", forge: "gitlab", repository: "widgets" }, ["gitlab:shop/widgets"]), []);
});

test("an automation that names no repository says why it stands on the project, and one that names one does not", async () => {
  const [any, named] = [{ index: 0, type: "label", name: "Fix api issues", forge: "github", any: ["pi:fix"], flow: "fix" }, { index: 1, id: "nightly", type: "cron", pattern: "0 6 * * *", forge: "github", repository: "acme/api", flow: "fix" }];
  assert.ok((await said("p-wp-chains", { triggers: [any, named] })).includes(PROJECT_OVERVIEW_WORDS.chainsAny));
  assert.ok(!(await said("p-wp-chains", { triggers: [named] })).includes(PROJECT_OVERVIEW_WORDS.chainsAny));
  assert.ok((await said("p-wp-chains", { role: "agent", live: true, triggers: [any] })).includes(PROJECT_OVERVIEW_WORDS.chainsAny));
});

test("a run that failed or was refused has its badge and why among the recent runs, and one that completed is quiet", async () => {
  const html = panel((await drawProjectPage("project-home", { query: "id=api" })).html, "p-wp-runs");
  assert.match(html, /gh-99aa[^]*?<span class="badge[^"]*"[^>]*>[^]*?[Ff]ailed/);
  assert.equal((html.match(/class="badge/g) ?? []).length, 1);
  assert.match(html, /[Ff]ailed<\/span> <a [^>]*>Too little happened in this run/, "a space keeps the badge apart from why");
});

test("a triggers file that does not load says so, and never that nothing starts work here", async () => {
  for (const triggers of [{ triggers: [], invalid: "bad json" }, { triggers: [], unreadable: "EACCES" }]) {
    const drawn = await said("p-wp-chains", { over: { triggers } });
    assert.ok(drawn.includes(PROJECT_OVERVIEW_WORDS.chainsUnread), drawn);
    assert.ok(!drawn.includes(PROJECT_OVERVIEW_WORDS.chainsNone), drawn);
  }
});

test("a request the project's council looks at first is said apart, and is none of what waits for a person", async () => {
  const parked = [{ project: "api", jobId: "gh-5401", askedAt: PAGES_NOW - 60_000, council: { id: "c1", state: "queued", at: PAGES_NOW - 20_000 }, question: { id: "q1", text: "Which one?" } }];
  const drawn = await said("p-wp-you", { over: { parked } });
  assert.match(drawn, /1 request is with its council first: gh-5401/);
  assert.match(await said("p-wp-you", { over: { parked: [] } }), /Nothing here waits for a person/);
});

test("a report read in part says at least, and not known where it counted none", async () => {
  const short = { partial: true, reasons: ["runs-not-followed"] };
  const groups = { project: [{ ...OUTCOMES.groups.project[0], merged: 12, reverted: 0 }] };
  const drawn = await said("p-wp-delivered", { outcomes: { ...OUTCOMES, coverage: short, groups } });
  assert.match(drawn, /Merged at least 12 of at least 27 pull requests/);
  assert.match(drawn, /Reverted not known/);
  const nothing = { ...OUTCOMES, coverage: short, groups: { project: [{ ...OUTCOMES.groups.project[0], merged: 0, costPerMergedMicros: null }] } };
  const card = await said("p-wps-grid", { projects: [PROJECTS[0]], outcomes: nothing }, "projects");
  assert.match(card, /Merged, 30 days not known Per merged change not known/);
  // Records that begin inside these days are whole from there on, as Outcomes says it: when they begin, and no "at least".
  const cut = await said("p-wp-delivered", { outcomes: { ...OUTCOMES, coverage: { partial: true, reasons: ["window-cut"], fromMs: PAGES_NOW - 9 * 86_400_000 } } });
  assert.match(cut, /Merged 23 of 27 pull requests/);
  assert.match(cut, /These begin at .*what ran before is in none of them\./);
  // A merge nobody could follow makes the number of the reverted ones a floor, and nothing else.
  const after = await said("p-wp-delivered", { outcomes: { ...OUTCOMES, groups: { project: [{ ...OUTCOMES.groups.project[0], reverted: 1, afterUnknown: 2, costInDoubt: 1 }] } } });
  assert.match(after, /Merged 23 of 27 .*Reverted at least 1 .*What followed 2 merges is not known\./);
  assert.match(after, /The cost of 1 merged one may be more: a run nobody followed may have worked on it\./);
});

test("what a plan carried stands beside what a project paid, at list price and in no amount", async () => {
  const spend = { window: "week", settledMicros: 4_000_000, usedMicros: 4_000_000, heldMicros: 0, planListMicros: 2_500_000, shareMicros: null, floor: false };
  const run = (jobId, micros, planListMicros) => ({ jobId, target: "acme/api#1", outcome: "completed", at: PAGES_NOW - 60_000, micros, planListMicros, costFloor: false });
  const read = { ...PROJECT_READ, spend, recent: [run("gh-1", 0, 2_000_000), run("gh-2", 4_000_000, 500_000), run("gh-3", 0, 0)] };
  assert.match(await said("p-wp-spend", { read }), /\$4\.00 .*Its runs on a plan are \$2\.50 at list price, not paid\./);
  const runs = await said("p-wp-runs", { read });
  assert.match(runs, /, \$2\.00 at list price on a plan .*, \$4\.00, \$0\.50 at list price on a plan .*, on a plan/);
  assert.match(await said("p-wps-grid", { data: (d) => ({ ...d, projectSplit: splitFacts({ state: "no-envelope", window: "week", projects: { api: spend } }) }) }, "projects"), /Its runs on a plan are \$2\.50 at list price, not paid\./);
});

test("#1606 what the credit of a plan paid for a project is said beside what it paid, and such a run never reads $0.00", async () => {
  const spend = { window: "week", settledMicros: 4_000_000, usedMicros: 4_000_000, heldMicros: 0, planListMicros: 0, creditMicros: 1_250_000, shareMicros: null, floor: false };
  const read = { ...PROJECT_READ, spend, recent: [{ jobId: "gh-1", target: "acme/api#1", outcome: "completed", at: PAGES_NOW - 60_000, micros: 0, planListMicros: null, creditMicros: 1_250_000, costFloor: false }] };
  const SAYS = /The credit a plan includes paid \$1\.25 more, which is on no bill\./;
  assert.match(await said("p-wp-spend", { read }), SAYS);
  assert.match(await said("p-wp-runs", { read }), /, \$1\.25 of included credit/);
  assert.match(await said("p-wps-grid", { data: (d) => ({ ...d, projectSplit: splitFacts({ state: "no-envelope", window: "week", projects: { api: spend } }) }) }, "projects"), SAYS);
  assert.doesNotMatch(await said("p-wp-spend"), /credit/);
});

test("a project's delivered numbers are its own group's, null where the report does not know, and short by Outcomes' own rule", async () => {
  assert.deepEqual(deliveredOf(null), { state: "unread", partial: false, cutFromMs: null, projects: {} });
  assert.deepEqual(deliveredOf({ state: "off" }), { state: "off", partial: false, cutFromMs: null, projects: {} });
  const got = deliveredOf({ ...OUTCOMES, coverage: { partial: true, reasons: ["window-cut"], fromMs: 5 } });
  // #1606: what a plan's credit paid of a merged one stands beside what was billed, on both pages, and nowhere where none did.
  const credited = { ...OUTCOMES, groups: { project: OUTCOMES.groups.project.map((g) => (g.key === "api" ? { ...g, creditPerMergedMicros: 420_000 } : g)) } };
  assert.deepEqual([deliveredFacts(deliveredOf(credited)).projects.api.creditPerMergedMicros, Object.hasOwn(deliveredFacts(got).projects.api, "creditPerMergedMicros")], [420_000, false]);
  assert.match(await said("p-wp-delivered", { outcomes: credited }), /and \$0\.42 of included credit, all its runs/);
  assert.match(await said("p-wps-grid", { outcomes: credited }, "projects"), /\$\d+\.\d\d and \$0\.42 of included credit/);
  assert.deepEqual([got.partial, got.cutFromMs, got.projects.api.merged, got.projects.billing.costPerMergedMicros], [false, 5, 23, null]);
  assert.equal(deliveredOf({ ...OUTCOMES, coverage: { partial: true, reasons: ["window-cut", "run-history-partial"], fromMs: 5 } }).partial, true);
  assert.deepEqual(deliveredFacts(deliveredFacts(got)), deliveredFacts(got), "put through it twice is the same");
  const report = { ...OUTCOMES, rows: [{ runId: "a", project: "api", endedAt: 1, pull: "p", delivery: "open" }, { runId: "b", project: "web", endedAt: 2, pull: null }, { runId: "c", project: "api", endedAt: 3, pull: null, delivery: "none" }], pulls: [{ key: "p", delivery: "merged", after: "stable", firstPass: true }] };
  assert.deepEqual(outcomeRowsOf(report, "api").rows.map((r) => [r.runId, r.delivery, r.after]), [["c", "none", null], ["a", "merged", "stable"]]);
});

test("the same work has the same numbers on the Projects list, a project's Overview, its own view, Outcomes and /api/outcomes", async () => {
  const world = outcomeWorld(), whole = outcomeReport(world, { days: 30 });
  const members = ["github:acme/web"];
  for (const id of ["web", "api", "docs"]) {
    const page = outcomesView(outcomeReport(world, { days: 30, filters: { project: id } }), { query: { days: 30, project: id }, role: "operator" });
    const own = deliveredOf(whole).projects[id];
    for (const key of DELIVERED_NUMBERS) assert.equal(own[key], page.totals[key], `${id}: ${key}`);
    const row = outcomesApi(outcomesView(whole, { query: { days: 30 }, role: "viewer", dashboard: true }), { nowMs: PAGES_NOW }).byProject.find((r) => r.project === id);
    assert.deepEqual([row.merged.n, row.pullRequests.n, row.costPerMerged.paidMicros, row.reverted.n], [own.merged, own.pullRequests, own.costPerMergedMicros, outcomeCount(own.reverted, own.afterUnknown > 0).n], id);
    const rows = outcomeRowsOf(whole, id).rows;
    assert.deepEqual([rows.length, new Set(rows.filter((r) => r.delivery === "merged").map((r) => r.pull.number)).size], [page.totals.runs, page.totals.merged], id);
    assert.match(await said("p-wp-delivered", { query: `id=${id}`, projects: [{ id, members }], outcomes: whole }), new RegExp(`Merged ${page.totals.merged} of ${page.totals.pullRequests} pull request.* Reverted ${own.reverted === 0 && own.afterUnknown > 0 ? "not known" : own.reverted}`));
    assert.match(await said("p-wps-grid", { projects: [{ id, members }], outcomes: whole }, "projects"), new RegExp(`Merged, 30 days ${page.totals.merged} `));
  }
});

test("facts keep null for what is not known, drop what is no project's id, and never pass a word on", () => {
  assert.deepEqual(splitFacts({ state: "unread", window: "week", projects: { api: { settledMicros: "12", floor: 1 }, "not a project": { usedMicros: 1 } } }), { state: "unread", window: "week", projects: { api: { settledMicros: null, usedMicros: null, heldMicros: null, heldKnownMicros: null, planListMicros: null, shareMicros: null, floor: false } } });
  assert.equal(splitFacts({ state: "made up" }).state, "unread");
  assert.deepEqual(Object.keys(healthFacts({ state: "read", projects: { api: {}, "../x": {}, __proto__x: {} } }).projects), ["api"]);
  assert.deepEqual(healthFacts(HEALTH).projects.api.targets.map((t) => t.state), ["off", "met", "met", "unknown"]);
  assert.deepEqual(healthFacts({ unread: "store-unreadable" }), { state: "unread", projects: {} });
  assert.deepEqual(knowledgeFacts(KNOWLEDGE, { project: "api" }), { state: "read", answers: 14, reconfirm: 2, notes: 2, unreadable: 0 });
  assert.deepEqual(knowledgeFacts(null), { state: "unread", answers: null, reconfirm: null, notes: null, unreadable: null });
  assert.equal(councilFacts({ api: null }).api, null);
  const day = Date.UTC(2026, 9, 8, 15);
  assert.deepEqual(councilDayOf([{ endedAt: day, outcomes: ["would-settle"] }, { endedAt: day - 86_400_000, outcomes: ["split"] }, { startedAt: day, outcomes: ["split"] }], day), { councils: 2, settled: 1, split: 1 });
});

test("the run history is walked once for every Overview open, and again after its time or a failure", async () => {
  let at = 0, calls = 0, give = () => [];
  const reads = makeOverviewReads({ now: () => at, scanFn: async () => { calls += 1; return give(); } });
  await Promise.all([reads.scan({}), reads.scan({})]);
  at = OVERVIEW_SCAN_KEEP_MS - 1; await reads.scan({}); assert.equal(calls, 1);
  at += 1; give = () => { throw new Error("gone"); }; await assert.rejects(reads.scan({})); assert.equal(calls, 2);
  give = () => []; await reads.scan({}); assert.equal(calls, 3);
  assert.equal(await reads.sizing(), null);
});

test("the pages ask for each read once, and one view's own tab for nothing but the view", async () => {
  const count = async (name, qs) => {
    const deps = await projectDeps();
    const calls = {};
    const wrap = (over, key, label) => { const fn = over[key]; over[key] = (...args) => { calls[label] = (calls[label] ?? 0) + 1; return fn(...args); }; };
    for (const key of ["projectOutcomes", "projectsSpend", "projectOverview"]) wrap(deps, key, key);
    wrap(deps.fleet, "health", "health"); wrap(deps.knowledge, "read", "knowledge"); wrap(deps.projectViews, "read", "views"); wrap(deps.fleet.councils, "tallyOf", "tally");
    await loadPageData(name, parsePageQuery(name, new URLSearchParams(qs)).query, deps, { role: "operator" });
    return calls;
  };
  assert.deepEqual(await count("projects", ""), { projectOutcomes: 1, projectsSpend: 1, health: 1, tally: 2 });
  assert.deepEqual(await count("project-home", "id=api"), { projectOutcomes: 1, projectOverview: 1, health: 1, knowledge: 1, views: 1, tally: 1 });
  assert.deepEqual(await count("project-views", "id=api&view=exports-migration"), { views: 1 });
  assert.ok(Object.keys(ROADMAPS).length === 3);
});

// ---- the Overview and the Settings page of one project ------------------------------------------------------------------------------

/** The pages of a project's settings (issue #1709), and its Runs with what they load: the one long page they were, read as one. */
const SETTINGS_PAGES = Object.freeze([...PROJECT_SETTINGS_PAGES, "project-runs"]);
/** One project's Settings pages over the deployment its Overview reads: the same view of the project, the same health, and one council's kept records. */
const settingsPage = async ({ role = "operator", ...opts }) => {
  const deps = await projectDeps(opts);
  const councilRecord = opts.tally === null ? async () => ({ unread: true }) : async (id, who, options) => countsOf(councilStoreOf(), who, options);
  const pages = SETTINGS_PAGES.map(async (name) => (await drawProjectPage(name, { role, query: "id=api", deps: { ...deps, projectView: deps.projectOverview, paths: { triggersPath: COUNCIL_TRIGGERS }, fleet: { ...deps.fleet, councilRecord } } })).html);
  return (await Promise.all(pages)).join("\n");
};
const bothPages = async (opts) => ({ overview: (await drawProjectPage("project-home", { query: "id=api", ...opts })).html, settings: await settingsPage(opts) });
/** A project as its reader has it whole: what the Settings page needs beside what the Overview does. */
const wholeRead = (over = {}) => ({ ...PROJECT_READ, council: PROJECTS[0].council, memberInput: "", bundleResolvers: [], deleteRefusal: null, editRefusal: null, ...over });

test("the Overview's settings in short say what the Settings page says of the same project: members, loads, bundle, limits, council and health", async () => {
  for (const role of ["operator", "viewer"]) {
    const { would, agreed } = councilShadowTally(COUNCIL_RECORDS, councilWho(), null);
    const { overview, settings } = await bothPages({ role, read: wholeRead({ councilWho: councilWho() }), tally: { would, agreed } });
    const short = textOf(panel(overview, "p-wp-settings"));
    for (const member of ["acme/api", "acme/api-docs"]) { assert.ok(short.includes(member), member); assert.ok(textOf(panel(settings, "p-wpsc-repos")).includes(member), member); }
    assert.ok(short.includes(PROJECT_READ.loads.top) && textOf(panel(settings, "p-wps-loads")).includes(PROJECT_READ.loads.top), "one line for what its runs load");
    assert.match(short, /Secrets bundle api, 3 names/);
    assert.match(textOf(panel(settings, "p-wpsc-secret")), /Bundle api .*DB_URL , EXPORT_KEY , SENTRY_DSN/);
    assert.match(short, /Limits 1 of its own/);
    assert.match(textOf(panel(settings, "p-wpsc-money")), /From scoped-limits row 1, project:api/);
    const council = [textOf(panel(overview, "p-wp-council")), textOf(panel(settings, "p-wpcc-record"))];
    assert.deepEqual([would, agreed], [9, 8]);
    assert.match(council[0], /Mode shadow mode: 8 of 9 toward its bar/);
    assert.match(council[1], /It chose as (?:you|the person) did 8 of 9 times/);
    // Each target with one state, one bound and, where it is not known, one reason.
    const [short_, whole] = [panel(overview, "p-wp-health"), textOf(panel(settings, "p-wpsc-health"))];
    assert.deepEqual([...short_.matchAll(/<li class="tone-([a-z]+)">/g)].map((m) => m[1]), ["attention", "idle", "ok", "ok"]);
    assert.match(whole, /CI red on the default branch .* at most 4 hours 6\.2 hours off since/);
    assert.match(textOf(short_), /target: at most 4h · off since/);
    for (const words of [textOf(short_), whole]) assert.ok(words.includes(HEALTH_REASON_WORDS["probe-timeout"]), words);
  }
});

test("why a health target is not known is one table, for the Overview and the Settings page", async () => {
  for (const [reason, words] of Object.entries(HEALTH_REASON_WORDS)) {
    const health = { ...HEALTH, sources: [{ ...HEALTH.sources[0], targets: [{ ...HEALTH.sources[0].targets[3], unknown: { reason, since: PAGES_NOW - 60_000 } }] }] };
    const { overview, settings } = await bothPages({ read: wholeRead(), health });
    assert.ok(textOf(panel(overview, "p-wp-health")).includes(words), `${reason} on the Overview`);
    assert.ok(textOf(panel(settings, "p-wpsc-health")).includes(words), `${reason} on the Settings page`);
  }
});

test("what neither page could read is not known on both, and a triggers file that is not there binds no bundle on both", async () => {
  const gone = await bothPages({ read: wholeRead({ bundle: null, bundleKnown: false, triggersFile: "does not exist", triggersKnown: false }) });
  assert.match(textOf(panel(gone.overview, "p-wp-settings")), /Secrets no bundle/);
  assert.match(textOf(panel(gone.settings, "p-wpsc-secret")), /no secret bundle is bound to this project/);
  const lost = await bothPages({ read: wholeRead({ bundle: null, bundleKnown: false, triggersFile: "could not be read", triggersKnown: false, loads: null, limits: [], limitsUnreadable: true }), health: null, tally: null, day: null });
  const short = textOf(panel(lost.overview, "p-wp-settings"));
  assert.match(short, /Its runs load not known Secrets not known Limits not known/);
  assert.match(textOf(panel(lost.settings, "p-wps-loads")), /could not be read/);
  assert.match(textOf(panel(lost.settings, "p-wpsc-secret")), /whether this project has a secret bundle is unknown/);
  assert.match(textOf(panel(lost.settings, "p-wpsc-money")), /Its limits are not known/);
  assert.match(textOf(panel(lost.overview, "p-wp-health")), /could not be read/);
  assert.match(textOf(panel(lost.settings, "p-wpsc-health")), /could not be read/);
  assert.match(textOf(panel(lost.overview, "p-wp-council")), /its record could not be read/);
  assert.match(textOf(panel(lost.settings, "p-wpcc-record")), /could not be read/);
  // A reader who gets no names gets how many (`agent-policy.mjs`): the same number on both.
  const { variables, ...last } = PROJECT_READ.bundle.last;
  const counted = await bothPages({ read: wholeRead({ bundle: { ...PROJECT_READ.bundle, last: { ...last, variablesCount: variables.length } } }) });
  assert.match(textOf(panel(counted.overview, "p-wp-settings")), /Secrets bundle api, 3 names/);
  assert.match(textOf(panel(counted.settings, "p-wpsc-secret")), /Newest run got 3 variables/);
  const none = await bothPages({ read: wholeRead({ bundle: null, limits: [], council: null }), projects: [{ ...PROJECTS[0], council: null }], health: { sources: [], projects: {}, probes: [] } });
  assert.match(textOf(panel(none.overview, "p-wp-settings")), /Secrets no bundle Limits none of its own/);
  assert.match(textOf(panel(none.settings, "p-wpsc-secret")), /A job gets no secret bundle/);
  assert.match(textOf(panel(none.settings, "p-wpsc-money")), /A day, at most no limit/);
  assert.match(textOf(panel(none.settings, "p-wpcc-mode")), /No council yet/);
  assert.ok(textOf(panel(none.overview, "p-wp-council")).includes(PROJECT_OVERVIEW_WORDS.councilNone));
});

test("every link from the list and the Overview into a project's Settings lands on a page that draws what it says, the first target and the first council too", async () => {
  const none = { projects: [{ ...PROJECTS[0], council: null }], health: { sources: [], projects: {}, probes: [] }, read: wholeRead({ council: null }) };
  const paths = new Map(PROJECT_SETTINGS_PAGES.map((name) => [hrefOf(name, { id: "api" }), name]));
  const seen = new Set();
  for (const role of ["operator", "viewer"]) for (const opts of [{ read: wholeRead() }, none]) {
    const settings = await settingsPage({ role, ...opts });
    for (const name of ["projects", "project-home"]) {
      const { html } = await drawProjectPage(name, { role, ...(name === "projects" ? {} : { query: "id=api" }), ...opts });
      for (const [, path, id] of html.matchAll(/href="(\/projects\/api\/settings(?:\/[a-z-]+)?)(?:#([^"]+))?"/g)) {
        assert.ok(paths.has(path), `${name}, ${role}: ${path}`);
        seen.add(paths.get(path));
        if (id !== undefined) assert.ok(has(settings, id), `${name}, ${role}: ${path}#${id}`);
      }
    }
  }
  assert.deepEqual([...seen].sort(), ["project", "project-council", "project-health"]);
});
