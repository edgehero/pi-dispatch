import assert from "node:assert/strict";
import { test } from "node:test";
import { councilShadowTally } from "@edgehero/pi-dispatch/council-count";
import { PROJECT_VIEW_DEFAULT_ID } from "@edgehero/pi-dispatch/project-view";
import { agentReadProjection } from "../src/agent-read.mjs";
import { PROJECT_SETTINGS_PAGES, hrefOf } from "../src/console/addresses.mjs";
import { loadPageData, pagePanels, parsePageQuery } from "../src/console/pages.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { CHAINS_SHOWN, PROJECT_HOME_PANELS, PROJECT_OVERVIEW_WORDS } from "../src/console/panels/project-overview.mjs";
import { HEALTH_REASON_WORDS } from "../src/console/panels/project-health.mjs";
import { PROJECTS_SHOWN, PROJECTS_WORDS } from "../src/console/panels/projects.mjs";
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
import { API_ASKS, API_VIEWS, drawProjectPage, HEALTH, KNOWLEDGE, livePanels, MANY_PROJECTS, OUTCOMES, PAGES_NOW, paidRun, PROJECT_READ, projectDeps, PROJECTS, ROADMAPS, SPLIT } from "./helpers/project-page-goldens.mjs";

// Issue #1363: the Projects list and a project's Overview. The pages are drawn from what their own loader made of a deployment's reads.

const textOf = (markup) => String(markup).replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
const panel = (page, id) => { const at = page.indexOf(`id="${id}"`); assert.ok(at >= 0, `the page has ${id}`); return page.slice(at, page.indexOf("</section>", at)); };
/** Whether the page draws the panel: one with nothing to say is an empty section, which the stylesheet takes out. */
const has = (page, id) => page.includes(`<section id="${id}" data-panel>`) && !page.includes(`<section id="${id}" data-panel></section>`);
const said = async (id, opts, name = "project-home") => textOf(panel((await drawProjectPage(name, { ...(name === "project-home" ? { query: "id=api" } : {}), ...opts })).html, id));
const failing = async () => { throw new Error("secret of the driver"); };
/** The Overview's panels where nothing is chosen in their place, and the lines of its last one that open in place. */
const OVERVIEW = ["p-wprc-off", "p-wprc-you", "p-wprc-goal", "p-wprc-works", "p-wprc-next", "p-wprc-done", "p-wprc-rest"];
const wayOf = (page, id) => { const at = page.indexOf(`<details class="ways__d" id="${id}">`); assert.ok(at >= 0, `the page has a line that opens at ${id}`); return page.slice(at, page.indexOf("</div></details></li>", at)); };
const saidIn = async (id, opts = {}) => textOf(wayOf((await drawProjectPage("project-home", { query: "id=api", ...opts })).html, id));
const PARTS = [...OVERVIEW.filter((id) => id !== "p-wprc-rest"), "how-work-runs", "its-health", "its-council"];
const partOf = (page, id) => (id.startsWith("p-") ? panel(page, id) : wayOf(page, id));

// ---- the list ---------------------------------------------------------------------------------------------------------------------

/** The rows of the list, each its cells' words. */
const rowsOf = (html) => [...panel(html, "p-wpc-list").matchAll(/<tr><td[^]*?<\/tr>/g)].map(([row]) => [...row.matchAll(/<td[^>]*>([^]*?)<\/td>/g)].map((m) => textOf(m[1])));
const rowOf = async (opts, id = "api") => rowsOf((await drawProjectPage("projects", opts)).html).find(([name]) => name === id || name.startsWith(`${id} `));

test("a line for each project: what it works toward, what works and what needs you, and under its name the one thing that is off", async () => {
  const { html } = await drawProjectPage("projects");
  assert.deepEqual(rowsOf(html), [
    ["api CI of acme/api is red for 6h, its target is at most 4h", "Stable exports", "", "1"], ["web Web app", "Stable exports", "", "1"], ["billing", "Billing launch", "", "1"],
    ["docs", "Set one", "Name them", "1"], ["ops", "Set one", "Name them", ""],
  ]);
  const list = panel(html, "p-wpc-list");
  // The marks of its parts and the number say in words what they are.
  assert.match(list, /class="pcm" href="\/projects\/api\/progress" title="4 of 5 parts work"/);
  assert.match(list, /aria-label="1 question in api for you"/);
  assert.ok(list.includes(`href="${hrefOf("project-home", { id: "api" })}"`) && list.includes(`href="${hrefOf("parked", { project: "api" })}"`));
});

test("a viewer's list has no goal's name, no title and no form", async () => {
  const { html } = await drawProjectPage("projects", { role: "viewer" });
  assert.doesNotMatch(html, /Stable exports|Billing launch|data-action="project-add"|href="\/projects\/new"/);
  assert.deepEqual(rowsOf(html)[0].slice(1), ["A goal, 25 Oct", "", "1"]);
  assert.deepEqual(rowsOf(html)[4], ["ops", "no goal", "not named", ""]);
  assert.match(panel(html, "p-wpc-list"), /Needs a person/);
});

test("each read of the list that fails says so once, under the lines, and none is a zero", async () => {
  const whole = await said("p-wpc-list", {}, "projects");
  const W = PROJECTS_WORDS;
  for (const [over, words, id = "p-wpc-list"] of [
    [{ health: null }, W.healthUnread], [{ split: null }, W.splitUnread], [{ roadmaps: null }, W.goalsUnread], [{ over: { parked: [], parkedUnreachable: "timeout" } }, W.requestsUnread], [{ outcomes: null }, W.mergedUnread, "p-wpc-merged"],
  ]) {
    const got = await said(id, over, "projects");
    assert.ok(got.includes(words) && !whole.includes(words), `${words}: ${got}`);
  }
  assert.deepEqual((await rowOf({ over: { parked: [], parkedUnreachable: "timeout" } })).at(-1), "not known");
  assert.equal((await rowOf({ roadmaps: null }))[1], "not known");
});

test("one thing that is off stands under a name, the worst first: main, a health target, a budget that is used up", async () => {
  const main = { state: "read", rows: [{ id: "deploy", index: 1, repo: "acme/api", key: "github:acme/api", forge: "github", branch: "main", off: false, word: "fails", since: PAGES_NOW - 6 * 3_600_000, fixes: true, fix: null }] };
  const used = { ...SPLIT, spend: { projects: { ...SPLIT.spend.projects, web: 90_000_000 } } };
  const opts = { split: used, data: (d) => ({ ...d, mainChecks: main }) };
  assert.match((await rowOf(opts))[0], /^api Main is red for 6 hours, and 1 more$/);
  assert.match((await rowOf(opts, "web"))[0], /^web Web app Its this week budget of \$[\d.]+ is used up$|^web Web app Its .* budget of \$[\d.]+ is used up$/);
  assert.equal((await rowOf(opts, "ops"))[0], "ops");
});

/** Two machines' runs, no budget: `mine` this one's files, `theirs` what the mirror has of the other. */
const twoHosts = ({ mine = [], theirs = [], fleet = {}, over = {} } = {}) => ({ split: { unset: true }, runs: { files: mine, fleet: { runs: [...mine, ...theirs], incomplete: false, ...fleet } }, ...over });
const spendAt = async (opts, id = "api") => {
  const drawn = await said("p-wprc-done", { ...opts, query: `id=${id}` });
  return new RegExp(`Paid this week (?:of \\$[\\d.]+ )?((?:at least )?\\$[\\d.]+|not known)`).exec(drawn)?.[1] ?? null;
};

test("a project's money on its Overview is over the runs of every machine", async () => {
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
    assert.deepEqual([await spendAt(opts), await spendAt(opts, "web")], [api, web]);
  }
  // One floor is that project's own, and a history read whole says $0.00 for one with no run.
  const unpriced = paidRun("gh-4", "web", 1, { tokens: undefined });
  const got = twoHosts({ mine: [paidRun("gh-5", "web", 2), unpriced] });
  assert.deepEqual([await spendAt(got), await spendAt(got, "web")], ["$0.00", "at least $2.00"]);
});

test("under a budget the Overview says what was paid, and what of what is held is not known", async () => {
  const split = { ...SPLIT, spend: { projects: { ...SPLIT.spend.projects, api: 12_400_000 } } };
  const holding = (h) => [{ name: "mini1", jobs: JSON.stringify([{ id: "gh-91c3", p: "api", at: PAGES_NOW - 60_000, h, ha: PAGES_NOW - 60_000 }]), jobsMore: "0" }];
  assert.equal(await spendAt({ split, over: { hostBudgets: holding(5_000_000) } }), "$7.40");
  assert.equal(await spendAt({ split, over: { hostBudgets: holding(0) } }), "$12.40");
  assert.match(await said("p-wprc-done", { split, over: { hostBudgets: holding(5_000_000) } }), /\$5\.00 more is held for its runs that are going\./);
  // A machine whose list was not read: the count still has what it holds in it, and says so.
  const old = await said("p-wprc-done", { split, over: { hostBudgets: [{ name: "old" }] } });
  assert.match(old, /\$12\.40 .*What of it is only held for its runs is not known\./);
  // One machine said what it holds and another did not (#1363): that part is at least, and it says why.
  const part = [...holding(5_000_000), { name: "old" }];
  assert.match(await said("p-wprc-done", { split, over: { hostBudgets: part } }), /At least \$5\.00 of it is only held for its runs that are going\. Not every machine said what its runs hold\./);
  assert.match(await said("p-wprc-done", { split, over: { hostBudgets: part, queue: { fleetDegraded: true } } }), /What of it is only held for its runs is not known\. The machines could not be read\./);
  assert.match(await said("p-wprc-done", { split, over: { hostBudgets: part, queue: { fleetDegraded: true, registryReadInPart: true } } }), /is not known\. The machines were read in part\./);
  assert.match(await said("p-wprc-done", { ...twoHosts({ mine: [paidRun("gh-1", "api", 3)] }), over: { hostBudgets: part } }), /\$3\.00 At least \$5\.00 more is held for its runs that are going\. Not every machine/);
  // The bar is what is gone of the share, paid or held, as the budget counts it: 12.40 of 40 is 31 percent.
  const bar = async (opts) => /<svg class="pbar[^>]*aria-valuenow="(\d+)"[^>]*aria-label="([^"]*)"/.exec(panel((await drawProjectPage("project-home", { query: "id=api", ...opts })).html, "p-wprc-done")).slice(1);
  assert.deepEqual(await bar({ split, over: { hostBudgets: holding(5_000_000) } }), ["31", "Paid this week: $12.40 of $40.00 paid or held"]);
  assert.deepEqual(await bar({ split, over: { hostBudgets: holding(0) } }), ["31", "Paid this week: $12.40 of $40.00"]);
});

test("a week begins on Monday: a run that ended the Sunday before is in no project's week", async () => {
  const monday = projectWindowStart("week", PAGES_NOW);
  const at = (ms) => new Date(ms).toISOString();
  const opts = twoHosts({ mine: [paidRun("gh-1", "api", 5, { startedAt: at(monday - 90_000), endedAt: at(monday - 1_000) }), paidRun("gh-2", "api", 2, { startedAt: at(monday - 90_000), endedAt: at(monday) })] });
  assert.equal(await spendAt(opts), "$2.00");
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

test("what is of no project is a line of its own, and one that waits on a machine that is gone leads to Fleet", async () => {
  const inLine = (over) => ({ jobId: "gh-l1", state: "waiting", kind: "local", item: null, queuedAt: PAGES_NOW - 60_000, ...over });
  const rest = async (opts) => said("p-wpc-rest", opts, "projects");
  assert.match(await rest({ tasks: { list: [], running: [], waiting: [inLine()], parked: [] } }), /The rest of it 1 job in line of no project/);
  assert.match(await rest({ tasks: { list: [], running: [], waiting: [inLine({ goneHost: "mini9" })], parked: [] } }), /1 job in line for a machine that is gone Fleet says what to do/);
});

test("what a council looks at first is no person's on the list, as on its project's page", async () => {
  const council = { id: "c1", state: "queued", at: PAGES_NOW - 20_000 };
  const ask = (jobId, n, over) => ({ project: "api", jobId, kind: "github", target: `acme/api#${n}`, askedAt: PAGES_NOW - 60_000, waitingSince: PAGES_NOW - 60_000, reason: "awaiting-input", question: { id: jobId, text: "Which one?" }, ...over });
  const pages = async (parked) => { const opts = { tasks: { running: [], waiting: [], parked } }; return [(await rowOf(opts)).at(-1), await said("p-wprc-you", opts), await said("p-wprc-goal", opts)]; };
  const held = await pages([ask("gh-c1", 131, { council })]);
  assert.equal(held[0], "");
  assert.match(held[1], /1 request is with its council first/);
  assert.doesNotMatch(held[2], /Export limit.*waits for you/);
  const both = await pages([ask("gh-c1", 131, { council }), ask("gh-c2", 158)]);
  assert.equal(both[0], "1");
  assert.match(both[1], /Rotate the staging key Answer .*1 request is with its council first/);
  assert.match(both[2], /waits for you/);
});


test("New project is a page of its own, which the list's button opens, and goes back to the list after its Confirm", async () => {
  const list = (await drawProjectPage("projects")).html;
  assert.match(list, /href="\/projects\/new"/);
  const { html } = await drawProjectPage("project-new");
  assert.match(panel(html, "p-wpc-new"), /data-action="project-add" data-lands="\/projects"/);
  for (const [opts, words] of [[{ readOnly: true }, PROJECTS_WORDS.newReadOnly], [{ over: { projects: { unreadable: "EACCES" } } }, PROJECTS_WORDS.whichUnknown]]) {
    const other = panel((await drawProjectPage("project-new", opts)).html, "p-wpc-new");
    assert.ok(textOf(other).includes(words) && !other.includes("<form"), words);
  }
});

test("a request that belongs to no project is said, and an id the console keeps says where it opens", async () => {
  assert.match(await said("p-wpc-rest", {}, "projects"), /1 request of no project/);
  for (const id of ["timeline", "new"]) assert.match(await said("p-wpc-rest", { projects: [...PROJECTS, { id, members: ["github:acme/tl"] }] }, "projects"), new RegExp(`${id} has an id the console keeps for its own pages its Overview opens at /projects/${id}/overview`));
});

test("of thirty projects twelve stand on the page, those that need a person first, with the way to all, and a file with none is a sentence and its button", async () => {
  const many = { projects: MANY_PROJECTS, roadmaps: {} };
  const first = (await drawProjectPage("projects", many)).html;
  assert.equal(rowsOf(first).length, PROJECTS_SHOWN);
  const needs = rowsOf(first).map((cells) => cells.at(-1) !== "");
  assert.deepEqual(needs, [...needs].sort((a, b) => b - a), "those that need a person stand first");
  assert.match(textOf(panel(first, "p-wpc-list")), /All 30 projects/);
  assert.equal(rowsOf((await drawProjectPage("projects", { ...many, query: "all=1" })).html).length, 30);
  // One where main fails comes before the rest, and what the link still hides of such is counted on it.
  const red = (n) => ({ ...many, data: (d) => ({ ...d, mainChecks: { state: "read", rows: MANY_PROJECTS.slice(-n).map((p, index) => ({ id: "deploy", index, repo: p.members[0].slice(7), key: p.members[0], forge: "github", branch: "main", off: false, word: "fails", since: PAGES_NOW - 6 * 3_600_000, fixes: false, fix: null })) } }) });
  const one = (await drawProjectPage("projects", red(1))).html;
  assert.ok(rowsOf(one).some(([name]) => name.startsWith(MANY_PROJECTS.at(-1).id) && /Main is red/.test(name)), "in sight though its name is the last");
  assert.match(textOf(panel((await drawProjectPage("projects", red(20))).html, "p-wpc-list")), /All 30 projects, \d+ more with something for you or off/);
  const none = (await drawProjectPage("projects", { projects: [], triggers: [], tasks: { list: [], running: [], waiting: [], parked: [] } })).html;
  assert.match(textOf(panel(none, "p-wpc-list")), /No project yet A project groups repositories and folders/);
  assert.match(panel(none, "p-wpc-list"), /href="\/projects\/new"/);
});

// ---- the Overview -----------------------------------------------------------------------------------------------------------------

test("the Overview has its card's panels, and each one's failed read costs that part alone", async () => {
  const { html } = await drawProjectPage("project-home", { query: "id=api" });
  assert.deepEqual(PROJECT_HOME_PANELS.map(([id]) => id).filter((id) => has(html, id)), OVERVIEW);
  const parts = Object.fromEntries(PARTS.map((id) => [id, textOf(partOf(html, id))]));
  const W = PROJECT_OVERVIEW_WORDS;
  for (const [over, lost] of [
    [{ health: null }, { "its-health": W.healthUnread, "p-wprc-off": "" }], [{ outcomes: null }, { "p-wprc-done": W.deliveredUnread }],
    [{ roadmaps: null }, { "p-wprc-goal": "The goals could not be read just now", "p-wprc-next": W.roadmapUnread }],
    [{ tally: null, day: null }, { "its-council": "its record could not be read" }], [{ read: null }, { "p-wprc-done": W.unread }],
  ]) {
    const got = (await drawProjectPage("project-home", { query: "id=api", ...over })).html;
    for (const [id, words] of Object.entries(lost)) assert.ok(textOf(partOf(got, id)).includes(words), `${id}: ${textOf(partOf(got, id))}`);
    for (const id of PARTS) if (!Object.hasOwn(lost, id)) assert.equal(textOf(partOf(got, id)), parts[id], `${id} stands, with ${Object.keys(over)}`);
  }
  assert.match(await said("p-wprc-rest", { knowledge: null }), /What api knows could not be read/);
  assert.match(await said("p-wprc-you", { decisions: { unreadable: "timeout" } }), /The decisions the goals wait for could not be read/);
});

test("a project with nothing yet says in one line what each part is, with the one way to start it, and a viewer has no such button", async () => {
  const empty = { triggers: [], tasks: { list: [], running: [], waiting: [], parked: [] }, projects: [{ id: "api", members: ["github:acme/api"] }], health: { sources: [], projects: {}, probes: [] }, roadmaps: {}, knowledge: { counts: [{ project: "api", answers: 0, reconfirm: 0, notes: 0 }], proposals: [] }, views: { ...API_VIEWS, views: [], proposals: [] }, decisions: { rows: [] }, outcomes: { ...OUTCOMES, groups: { project: [] } } };
  const W = PROJECT_OVERVIEW_WORDS;
  const starts = {
    "p-wprc-goal": [W.goalNone, "/goals?project=api&amp;form=new#p-wgl-new", W.goalNoneViewer], "p-wprc-next": [W.roadmapNone, `${hrefOf("project-roadmap", { id: "api" })}#p-wrm-keep`],
    "how-work-runs": [W.chainsNone, hrefOf("trigger-add")], "its-health": [W.healthNone, "/projects/api/settings/health"], "its-council": [W.councilNone, "/projects/api/settings/council", W.councilNoneViewer],
  };
  const op = (await drawProjectPage("project-home", { query: "id=api", ...empty })).html;
  const viewer = (await drawProjectPage("project-home", { query: "id=api", role: "viewer", ...empty })).html;
  for (const [id, [words, href, forViewer = words]] of Object.entries(starts)) {
    assert.ok(textOf(partOf(op, id)).includes(words), `${id}: ${textOf(partOf(op, id))}`);
    assert.ok(partOf(op, id).includes(`href="${href}"`), `${id} starts at ${href}`);
    assert.ok(textOf(partOf(viewer, id)).includes(forViewer) && !/class="btn/.test(partOf(viewer, id)), `${id}, viewer`);
  }
  // Nothing is off and nothing waits: the line on top is gone, and one line says that nothing needs you.
  assert.ok(!has(op, "p-wprc-off"));
  assert.match(textOf(panel(op, "p-wprc-you")), /Nothing needs you$/);
  assert.match(textOf(panel(op, "p-wprc-done")), new RegExp(W.deliveredNone.replace(/[.()]/g, "\\$&")));
  assert.ok(wayOf(op, "new-view").includes(`href="${hrefOf("project-views", { id: "api", form: "work.table" })}#p-wvc-form"`));
  assert.ok(!viewer.includes(W.viewsNew));
});

test("the goal says its day and its open tasks, whom each waits for, and what is next names the goal it is for", async () => {
  const { html } = await drawProjectPage("project-home", { query: "id=api", decisions: { rows: [{ project: "api", open: 2 }] }, asks: API_ASKS });
  assert.match(textOf(panel(html, "p-wprc-goal")), /Stable exports by 25 Oct, 13 days of slack Change the goal Export limit: per API key or per account\? waits for you Rotate the staging key in review Retry exports on HTTP 429 in line/);
  assert.match(textOf(panel(html, "p-wprc-next")), /Next Roadmap Retry exports on HTTP 429 Stable exports/);
  // What the goal waits for a person to decide stands with the rest that waits, and opens there.
  assert.match(textOf(panel(html, "p-wprc-you")), /Per API key, or per account\?.* api's goal waits for 2 decisions/);
  const viewer = (await drawProjectPage("project-home", { query: "id=api", role: "viewer" })).html;
  assert.match(textOf(panel(viewer, "p-wprc-goal")), /A goal by 25 Oct, 13 days of slack api#131 waits for a person api#158 in review api#163 in line/);
  assert.match(textOf(panel(viewer, "p-wprc-next")), /api#163 for a goal/);
  assert.match(textOf(panel(viewer, "p-wprc-you")), /api's goal waits for 6 decisions/);
  for (const id of OVERVIEW) assert.doesNotMatch(panel(viewer, id), /Stable exports|data-action|<form/);
});

test("the first request of the project is answered on its Overview, and one of another project is not on it", async () => {
  const { html } = await drawProjectPage("project-home", { query: "id=api" });
  const you = panel(html, "p-wprc-you");
  assert.match(you, /data-ask/);
  assert.match(textOf(you), /Per API key, or per account\?.*pi suggests Per API key\. Billing meters per key\. Per API key Per account Something else Details/);
  assert.match(you, /href="\/tasks\/needs-you\?project=api"|href="\/[a-z-]+\?project=api"/);
  assert.doesNotMatch(you, /acme\/web|web#/);
});

test("main that fails is the line on top, before a health target that is off, with who has it", async () => {
  const at = (over) => ({ state: "read", rows: [{ id: "deploy", index: 1, repo: "acme/api", key: "github:acme/api", forge: "github", branch: "main", off: false, word: "fails", since: PAGES_NOW - 6 * 3_600_000, fixes: true, fix: null, ...over }] });
  const drawn = async (mainChecks) => said("p-wprc-off", { data: (d) => ({ ...d, mainChecks }) });
  // The project has two repositories and one of them is tested, so the line names it; with one repository there is nothing to tell apart.
  assert.match(await drawn(at({})), /Main of acme\/api is red for 6 hours\. pi fixes it\. Open/);
  const alone = (d) => ({ ...d, mainChecks: at({}), snapshot: { ...d.snapshot, projects: { ...d.snapshot.projects, projects: d.snapshot.projects.projects.map((p) => (p.id === "api" ? { ...p, members: ["github:acme/api"] } : p)) } } });
  assert.match(await said("p-wprc-off", { data: alone }), /Main is red for 6 hours\. pi fixes it\. Open/);
  assert.match(await drawn(at({ fix: { word: "asks" } })), /It waits for you\./);
  assert.match(await drawn(at({ word: "works" })), /A health target is off\. CI of acme\/api is red for 6h\. Its target is at most 4h\./);
  assert.match(await drawn(at({ word: "unread" })), /A health target is off\..* Whether main works could not be read\./);
  // Alone, with no target off beside it.
  assert.match(await said("p-wprc-off", { health: null, data: (d) => ({ ...d, mainChecks: at({ word: "unread" }) }) }), /^[^A-Z]*Whether main works could not be read\./);
});

test("health says each target against its bound, off ones first; one not known says why, since when and what it last was, and a repair is only recorded", async () => {
  const health = await saidIn("its-health");
  assert.match(health, /Health 1 of 4 targets is off CI of acme\/api is red for 6h target: at most 4h · off since .* · filed as api#171, open · checked .* api-p95: not known now target: at most 400 · its script took too long, since .* · last 310, .* No open items labelled security in acme\/api target: 0 · checked .* Oldest of the open items labelled bug in acme\/api: 9 days target: at most 14 days/);
  assert.match(health, /What a repair would have started 4 of 5 the same/);
  assert.match(health, /Repairs are recorded and none is started\./);
  assert.equal(health.match(/It would have started the same/g).length, 4);
  assert.equal(health.match(/It would not have started the same/g).length, 1);
});

test("a live page's load is one for every reader: a viewer's panels hold no word an operator's load brought", async () => {
  const deps = await projectDeps({ decisions: { rows: [{ project: "api", open: 2 }] }, asks: API_ASKS });
  const shown = deps.goals.shown;
  deps.goals = { ...deps.goals, shown: async (opts) => { const got = await shown(opts); return opts.operator && Array.isArray(got.goals) ? { ...got, goals: got.goals.map((g) => ({ ...g, why: "Customers pay for this one" })) } : got; } };
  for (const [name, search] of [["projects", ""], ["project-home", "id=api"], ["project-skills", "id=api"], ["project-progress", "id=api"], ["project-knowledge", "id=api"]]) {
    const { query } = parsePageQuery(name, new URLSearchParams(search));
    const draw = async (who, role) => Object.fromEntries((await pagePanels(name, { query, session: { name: "w", role }, data: await loadPageData(name, query, deps, who), readOnly: false })).map((p) => [p.id, textOf(p.html)]));
    const [own, live] = [await draw({ role: "viewer", readOnly: false }, "viewer"), await draw({ live: true, readOnly: false }, "viewer")];
    assert.deepEqual(live, own, name);
    assert.doesNotMatch(JSON.stringify(live), /Stable exports|Billing launch|Customers pay/, name);
    if (name === "project-home") assert.match((await draw({ live: true, readOnly: false }, "operator"))["p-wprc-goal"], /Stable exports.*Customers pay for this one/, "an operator's has them");
  }
});

test("what it knows is a number to a viewer, and a note's words with its presses to an operator who may act", async () => {
  const op = wayOf((await drawProjectPage("project-home", { query: "id=api" })).html, "what-it-knows");
  assert.match(textOf(op), /What api knows pi proposes 2 notes pi Export tests run on a fake exporter .*1 more note waits\. 14 answers, 2 to look at again\. All it knows/);
  assert.deepEqual([...op.matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]), ["knowledge-adopt", "knowledge-dismiss"]);
  const viewer = panel((await drawProjectPage("project-home", { query: "id=api", role: "viewer" })).html, "p-wprc-rest");
  assert.match(textOf(viewer), /What api knows 2 notes wait for a person/);
  assert.doesNotMatch(viewer, /against the fake exporter|Export tests|data-action/);
  const unread = panel((await drawProjectPage("project-home", { query: "id=api", data: (d) => ({ ...d, projectKnowledge: { ...d.projectKnowledge, notes: 0, proposals: [], reconfirm: null } }) })).html, "p-wprc-rest");
  assert.match(textOf(unread), /What api knows 14 answers, whether one is to look at again is not known/);
  const readOnly = wayOf((await drawProjectPage("project-home", { query: "id=api", readOnly: true })).html, "what-it-knows");
  assert.ok(readOnly.includes("against the fake exporter") && !readOnly.includes("data-action"));
});

test("a chain's boxes are the automation's own fields: its skill's steps, its review, and who merges", async () => {
  const chains = await saidIn("how-work-runs", {});
  assert.match(chains, /Fix api issues When an issue is labelled pi:fix fix: 3 steps → checks → review → you merge fix declares 3 steps: Reproduce it, Fix it, Run the tests Triage new api issues When an issue is labelled pi:triage triage triage declares no steps/);
  assert.match(chains, /api council a question pi parks 3 models vote → you, whatever they say api roadmap Every day at 06:00 UTC updates Now and Next/);
  assert.match(await saidIn("how-work-runs", { role: "viewer" }), /review → a person merges/);
  const many = Array.from({ length: CHAINS_SHOWN + 3 }, (_, i) => ({ index: i, type: "label", forge: "github", repository: "acme/api", any: [`l${i}`], flow: "fix" }));
  assert.match(await saidIn("how-work-runs", { triggers: many }), /And 3 more, on Automations ?\./);
});

test("the project's chosen view stands on its Overview, and each view has a tab and its own address", async () => {
  const chosen = { ...API_VIEWS, default: "exports-migration" };
  const { html } = await drawProjectPage("project-home", { query: "id=api", views: chosen });
  assert.match(panel(html, "p-wprc-view"), /Exports migration/);
  assert.match(textOf(panel(html, "p-wprc-rest")), /Opens with Exports migration/);
  const plain = (await drawProjectPage("project-home", { query: "id=api" })).html;
  assert.ok(!has(plain, "p-wprc-view") && !panel(plain, "p-wprc-rest").includes("Opens with"));
  const tabs = html.slice(html.indexOf('aria-label="Project views"'), html.indexOf("</nav>", html.indexOf('aria-label="Project views"')));
  assert.match(tabs, /href="\/projects\/api\/views\?view=exports-migration"/);
  // On a view's own page (issue #1328) none of the Overview's panels stands.
  const view = await drawProjectPage("project-views", { query: "id=api&view=exports-migration" });
  for (const id of OVERVIEW) assert.ok(!has(view.html, id), `${id} is not on a view's own tab`);
  assert.match(view.html, /href="\/projects\/api\/views\?view=exports-migration" aria-current="page"/);
  // The board's own tab, whose id the leaf module spells out.
  assert.deepEqual(PROJECT_TABS.find(([, label]) => label === "Board")[3], { view: PROJECT_VIEW_DEFAULT_ID });
});

test("more views than have a tab are counted after them", async () => {
  const kept = API_VIEWS.views[0];
  const views = { ...API_VIEWS, proposals: [], views: Array.from({ length: 8 + 2 }, (_, i) => ({ ...kept, id: `v-${i}`, spec: { ...kept.spec, id: `v-${i}`, title: `A view whose title goes on past what a tab has room for, ${i}` } })) };
  const { html } = await drawProjectPage("project-home", { query: "id=api", views });
  const tabs = textOf(html.slice(html.indexOf('aria-label="Project views"'), html.indexOf("</nav>", html.indexOf('aria-label="Project views"'))));
  assert.equal(tabs.match(/A view whose title goes on past…/g)?.length ?? tabs.match(/…/g).length, VIEW_TABS_MAX, tabs);
  assert.match(tabs, new RegExp(`${views.views.length - VIEW_TABS_MAX} more`));
});

test("the address takes one view or one proposal, and refuses what is neither", () => {
  const parse = (qs) => parsePageQuery("project-views", new URLSearchParams(qs));
  assert.deepEqual(parse("id=api&view=lag").query, { id: "api", view: "lag" });
  assert.deepEqual(parse(`id=api&proposal=${"a".repeat(16)}`).query, { id: "api", proposal: "a".repeat(16) });
  for (const qs of ["id=api&view=NOT%20ONE", "id=api&proposal=xyz", `id=api&view=lag&proposal=${"a".repeat(16)}`]) assert.ok(parse(qs).refusal, qs);
});

test("a project that is in no file is Not found, and with no projects file read the page answers that it cannot say", async () => {
  // Which automations start work in it stands on its members, so without the file that is not known, and never "nothing starts work here".
  const chains = await saidIn("how-work-runs", { over: { projects: { invalid: "x" } } });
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
  assert.match(textOf(panel(html, "p-wprc-done")), /23 merged \$1\.40 each 0 reverted/);
  // What starts work here is said by the load, since an agent's copy of a trigger names neither its forge nor whose roadmap it keeps.
  assert.match(textOf(wayOf(html, "how-work-runs")), /Fix api issues When an issue is labelled fix: 3 steps → checks → review → a person merges fix declares 3 steps Triage/);
  assert.match(textOf(wayOf(html, "how-work-runs")), /api roadmap On a schedule updates Now and Next/);
  assert.match(textOf(wayOf(html, "its-council")), /Decision notes written by a person/);
  assert.match(textOf(wayOf(html, "its-health")), /CI of acme\/api is red for 6h/);
});

// ---- live -------------------------------------------------------------------------------------------------------------------------

test("a live page keeps a panel whose words did not change, and a read that failed keeps what was drawn", async () => {
  const at = async (over = {}, now = PAGES_NOW) => livePanels("project-home", "id=api", await projectDeps({ ...over, now }));
  const before = await at();
  const later = await at({}, PAGES_NOW + 20_000);
  for (const [id, digest] of Object.entries(before)) if (OVERVIEW.includes(id)) assert.equal(later[id], digest, `${id}: twenty seconds change no word of it`);
  const changed = await at({ knowledge: { ...KNOWLEDGE, counts: [{ project: "api", answers: 15, reconfirm: 2, notes: 2 }] } });
  assert.deepEqual(OVERVIEW.filter((id) => changed[id] !== before[id]), ["p-wprc-rest"]);
});

// ---- the readers ------------------------------------------------------------------------------------------------------------------

test("an Azure DevOps rule names its repository by the last part, and starts work in the project that has it", async () => {
  const members = ["azure:Shop/widgets"];
  const rule = (over) => ({ index: 0, type: "label", name: "Fix widgets", forge: "azure", repository: "widgets", any: ["fix"], flow: "fix", ...over });
  const page = async (triggers) => { const opts = { projects: [{ id: "api", members }], triggers }; return saidIn("how-work-runs", opts); };
  const chains = await page([rule()]);
  assert.match(chains, /Fix widgets/);
  assert.match(chains, /How work runs in api 1 automation /);
  assert.ok(!chains.includes(PROJECT_OVERVIEW_WORDS.chainsAny));
  assert.deepEqual([["widgets", true], ["Shop/Widgets", true], ["gadgets", false], ["Other/widgets", false]].map(([repository, is]) => triggerMembers(rule({ repository }), members).length === 1 === is), [true, true, true, true]);
  // Issue #1865: one for comments takes those of every repository there, and says so in words of its own.
  const comments = await page([rule({ type: "comment", repository: "gadgets", any: undefined, phrase: "@pi" })]);
  assert.match(comments, /How work runs in api 1 automation /);
  assert.deepEqual([comments.includes(PROJECT_OVERVIEW_WORDS.chainsComments), comments.includes(PROJECT_OVERVIEW_WORDS.chainsAny), chains.includes(PROJECT_OVERVIEW_WORDS.chainsComments)], [true, false, false]);
  // No other forge's rule means a repository by its last part.
  assert.deepEqual(triggerMembers({ type: "label", forge: "gitlab", repository: "widgets" }, ["gitlab:shop/widgets"]), []);
});

test("an automation that names no repository says why it stands on the project, and one that names one does not", async () => {
  const [any, named] = [{ index: 0, type: "label", name: "Fix api issues", forge: "github", any: ["pi:fix"], flow: "fix" }, { index: 1, id: "nightly", type: "cron", pattern: "0 6 * * *", forge: "github", repository: "acme/api", flow: "fix" }];
  assert.ok((await saidIn("how-work-runs", { triggers: [any, named] })).includes(PROJECT_OVERVIEW_WORDS.chainsAny));
  assert.ok(!(await saidIn("how-work-runs", { triggers: [named] })).includes(PROJECT_OVERVIEW_WORDS.chainsAny));
  assert.ok((await saidIn("how-work-runs", { role: "agent", live: true, triggers: [any] })).includes(PROJECT_OVERVIEW_WORDS.chainsAny));
});


test("a triggers file that does not load says so, and never that nothing starts work here", async () => {
  for (const triggers of [{ triggers: [], invalid: "bad json" }, { triggers: [], unreadable: "EACCES" }]) {
    const drawn = await saidIn("how-work-runs", { over: { triggers } });
    assert.ok(drawn.includes(PROJECT_OVERVIEW_WORDS.chainsUnread), drawn);
    assert.ok(!drawn.includes(PROJECT_OVERVIEW_WORDS.chainsNone), drawn);
  }
});

test("a request the project's council looks at first is said apart, and is none of what waits for a person", async () => {
  const parked = [{ project: "api", jobId: "gh-5401", askedAt: PAGES_NOW - 60_000, council: { id: "c1", state: "queued", at: PAGES_NOW - 20_000 }, question: { id: "q1", text: "Which one?" } }];
  const drawn = await said("p-wprc-you", { over: { parked } });
  assert.match(drawn, /1 request is with its council first: gh-5401/);
  assert.match(drawn, /Nothing needs you/);
});

test("a report read in part says at least, and not known where it counted none", async () => {
  const short = { partial: true, reasons: ["runs-not-followed"] };
  const groups = { project: [{ ...OUTCOMES.groups.project[0], merged: 12, reverted: 0 }] };
  const drawn = await said("p-wprc-done", { outcomes: { ...OUTCOMES, coverage: short, groups } });
  assert.match(drawn, /at least 12 merged/);
  assert.match(drawn, /not known reverted/);
  const nothing = { ...OUTCOMES, coverage: short, groups: { project: [{ ...OUTCOMES.groups.project[0], merged: 0, costPerMergedMicros: null }] } };
  assert.match(await said("p-wprc-done", { outcomes: nothing }), /not known merged/);
  assert.match(await said("p-wpc-merged", { projects: [PROJECTS[0]], outcomes: nothing }, "projects"), new RegExp(PROJECTS_WORDS.mergedUnread));
  // Records that begin inside these days are whole from there on, as Outcomes says it: when they begin, and no "at least".
  const cut = await said("p-wprc-done", { outcomes: { ...OUTCOMES, coverage: { partial: true, reasons: ["window-cut"], fromMs: PAGES_NOW - 9 * 86_400_000 } } });
  assert.match(cut, / 23 merged /);
  assert.match(cut, /These begin at .*what ran before is in none of them\./);
  // A merge nobody could follow makes the number of the reverted ones a floor, and nothing else.
  const after = await said("p-wprc-done", { outcomes: { ...OUTCOMES, groups: { project: [{ ...OUTCOMES.groups.project[0], reverted: 1, afterUnknown: 2, costInDoubt: 1 }] } } });
  assert.match(after, / 23 merged .* at least 1 reverted /);
  assert.match(after, /What some of them cost is not known, or may be more\./);
});

test("what a plan carried stands beside what a project paid, at list price and in no amount", async () => {
  const spend = { window: "week", settledMicros: 4_000_000, usedMicros: 4_000_000, heldMicros: 0, planListMicros: 2_500_000, shareMicros: null, floor: false };
  const run = (jobId, micros, planListMicros) => ({ jobId, target: "acme/api#1", outcome: "completed", at: PAGES_NOW - 60_000, micros, planListMicros, costFloor: false });
  const read = { ...PROJECT_READ, spend, recent: [run("gh-1", 0, 2_000_000), run("gh-2", 4_000_000, 500_000), run("gh-3", 0, 0)] };
  assert.match(await said("p-wprc-done", { read }), /\$4\.00 .*Its runs on a plan are \$2\.50 at list price, not paid\./);
});

test("#1606 what the credit of a plan paid for a project is said beside what it paid, and such a run never reads $0.00", async () => {
  const spend = { window: "week", settledMicros: 4_000_000, usedMicros: 4_000_000, heldMicros: 0, planListMicros: 0, creditMicros: 1_250_000, shareMicros: null, floor: false };
  const read = { ...PROJECT_READ, spend, recent: [{ jobId: "gh-1", target: "acme/api#1", outcome: "completed", at: PAGES_NOW - 60_000, micros: 0, planListMicros: null, creditMicros: 1_250_000, costFloor: false }] };
  const SAYS = /The credit a plan includes paid \$1\.25 more, which is on no bill\./;
  assert.match(await said("p-wprc-done", { read }), SAYS);
  assert.doesNotMatch(await said("p-wprc-done"), /credit/);
});

test("a project's delivered numbers are its own group's, null where the report does not know, and short by Outcomes' own rule", async () => {
  assert.deepEqual(deliveredOf(null), { state: "unread", partial: false, cutFromMs: null, projects: {} });
  assert.deepEqual(deliveredOf({ state: "off" }), { state: "off", partial: false, cutFromMs: null, projects: {} });
  const got = deliveredOf({ ...OUTCOMES, coverage: { partial: true, reasons: ["window-cut"], fromMs: 5 } });
  // #1606: what a plan's credit paid of a merged one stands beside what was billed, and nowhere where none did.
  const credited = { ...OUTCOMES, groups: { project: OUTCOMES.groups.project.map((g) => (g.key === "api" ? { ...g, creditPerMergedMicros: 420_000 } : g)) } };
  assert.deepEqual([deliveredFacts(deliveredOf(credited)).projects.api.creditPerMergedMicros, Object.hasOwn(deliveredFacts(got).projects.api, "creditPerMergedMicros")], [420_000, false]);
  assert.match(await said("p-wprc-done", { outcomes: credited }), / each, and \$0\.42 of included credit/);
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
    assert.match(await said("p-wprc-done", { query: `id=${id}`, projects: [{ id, members }], outcomes: whole }), new RegExp(` ${page.totals.merged} merged .* ${own.reverted === 0 && own.afterUnknown > 0 ? "not known" : own.reverted} reverted`));
    assert.match(await said("p-wpc-merged", { projects: [{ id, members }], outcomes: whole }, "projects"), page.totals.merged === 0 ? /not known|Nothing was merged/ : new RegExp(`${id} ${page.totals.merged}$`));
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
  assert.deepEqual(await count("projects", ""), { projectOutcomes: 1, projectsSpend: 1, health: 1 });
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

test("the Overview and the Settings page say the same of one project's council and health", async () => {
  for (const role of ["operator", "viewer"]) {
    const { would, agreed } = councilShadowTally(COUNCIL_RECORDS, councilWho(), null);
    const { overview, settings } = await bothPages({ role, read: wholeRead({ councilWho: councilWho() }), tally: { would, agreed } });
    for (const member of ["acme/api", "acme/api-docs"]) assert.ok(textOf(panel(settings, "p-wpsc-repos")).includes(member), member);
    assert.ok(textOf(panel(settings, "p-wps-loads")).includes(PROJECT_READ.loads.top), "one line for what its runs load");
    assert.match(textOf(panel(settings, "p-wpsc-secret")), /Bundle api .*DB_URL , EXPORT_KEY , SENTRY_DSN/);
    assert.match(textOf(panel(settings, "p-wpsc-money")), /From scoped-limits row 1, project:api/);
    const council = [textOf(wayOf(overview, "its-council")), textOf(panel(settings, "p-wpcc-record"))];
    assert.deepEqual([would, agreed], [9, 8]);
    assert.match(council[0], /Mode shadow mode: 8 of 9 toward its bar/);
    assert.match(council[1], /It chose as (?:you|the person) did 8 of 9 times/);
    // Each target with one state, one bound and, where it is not known, one reason.
    const [short_, whole] = [wayOf(overview, "its-health"), textOf(panel(settings, "p-wpsc-health"))];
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
    assert.ok(textOf(wayOf(overview, "its-health")).includes(words), `${reason} on the Overview`);
    assert.ok(textOf(panel(settings, "p-wpsc-health")).includes(words), `${reason} on the Settings page`);
  }
});

test("what neither page could read is not known on both, and a triggers file that is not there binds no bundle on both", async () => {
  const gone = await bothPages({ read: wholeRead({ bundle: null, bundleKnown: false, triggersFile: "does not exist", triggersKnown: false }) });
  assert.match(textOf(panel(gone.settings, "p-wpsc-secret")), /no secret bundle is bound to this project/);
  const lost = await bothPages({ read: wholeRead({ bundle: null, bundleKnown: false, triggersFile: "could not be read", triggersKnown: false, loads: null, limits: [], limitsUnreadable: true }), health: null, tally: null, day: null });
  assert.match(textOf(panel(lost.settings, "p-wps-loads")), /could not be read/);
  assert.match(textOf(panel(lost.settings, "p-wpsc-secret")), /whether this project has a secret bundle is unknown/);
  assert.match(textOf(panel(lost.settings, "p-wpsc-money")), /Its limits are not known/);
  assert.match(textOf(wayOf(lost.overview, "its-health")), /could not be read/);
  assert.match(textOf(panel(lost.settings, "p-wpsc-health")), /could not be read/);
  assert.match(textOf(wayOf(lost.overview, "its-council")), /its record could not be read/);
  assert.match(textOf(panel(lost.settings, "p-wpcc-record")), /could not be read/);
  // A reader who gets no names gets how many (`agent-policy.mjs`): the same number on both.
  const { variables, ...last } = PROJECT_READ.bundle.last;
  const counted = await bothPages({ read: wholeRead({ bundle: { ...PROJECT_READ.bundle, last: { ...last, variablesCount: variables.length } } }) });
  assert.match(textOf(panel(counted.settings, "p-wpsc-secret")), /Newest run got 3 variables/);
  const none = await bothPages({ read: wholeRead({ bundle: null, limits: [], council: null }), projects: [{ ...PROJECTS[0], council: null }], health: { sources: [], projects: {}, probes: [] } });
  assert.match(textOf(panel(none.settings, "p-wpsc-secret")), /A job gets no secret bundle/);
  assert.match(textOf(panel(none.settings, "p-wpsc-money")), /A day, at most no limit/);
  assert.match(textOf(panel(none.settings, "p-wpcc-mode")), /No council yet/);
  assert.ok(textOf(wayOf(none.overview, "its-council")).includes(PROJECT_OVERVIEW_WORDS.councilNone));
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

test("issue #1723: what a project delivered ends in its goals that were completed or proven last, each with its day, and leaves out one that is not", async () => {
  const day = 86_400_000;
  const goals = (data) => {
    const row = data.goals.goals.find((g) => g.projects.includes("web"));
    const at = data.goals.today * day;
    const made = (id, name, state, steps) => ({ ...row, id, name, state, ended: undefined, projects: ["web"], subgoals: [], proof: null, day: null, steps });
    const completed = (n) => ({ at: at - n * day, on: "web/checkout" });
    return { ...data, goals: { ...data.goals, goals: [
      made("aaaaaaaa", "Older", "proven", { completed: completed(40), from: at, tested: at, proven: { at: at - 33 * day } }),
      made("bbbbbbbb", "Checkout", "proven", { completed: completed(9), from: at, tested: at, proven: { at: at - 2 * day } }),
      made("cccccccc", "Sign-in", "completed", { completed: completed(1), from: at, tested: null, proven: null }), made("dddddddd", "Still open", "work", null),
      { ...made("eeeeeeee", "Ended", "completed", { completed: completed(0), from: at, tested: null, proven: null }), ended: { at } },
      { ...made("ffffffff", "Of another", "completed", { completed: completed(0), from: at, tested: null, proven: null }), projects: ["api"] },
      made("abababab", "Between", "completed", { completed: completed(5), from: at, tested: null, proven: null })] } };
  };
  for (const role of ["operator", "viewer"]) {
    const { html } = await drawProjectPage("project-home", { role, query: "id=web", data: goals });
    const said = panel(html, "p-wprc-done");
    const words = textOf(said);
    assert.match(words, / completed on 7 Oct .* proven since 6 Oct/, `${role}: the newest first: ${words}`);
    assert.equal((said.match(/class="gl-m /g) ?? []).length, 2, `${role}: two at most`);
    for (const name of ["Still open", "Older", "Ended", "Of another", "Between"]) assert.ok(!words.includes(name), `${role}: ${name}`);
  }
});

test("issue #1723: Coming up has the day a completed goal is proven between the days of the others, and no day for one that only waits for a test", async () => {
  const goals = (data) => {
    const row = data.goals.goals.find((g) => g.projects.includes("web"));
    const { now } = data;
    const day = 86_400_000;
    const date = (n) => new Date(now + n * day).toISOString().slice(0, 10);
    const { own: _o, days: _d, ...bare } = row;
    const made = (id, name, over) => ({ ...bare, id, name, state: "work", ended: undefined, projects: ["web"], subgoals: [], proof: null, day: null, ...over });
    const proof = (n) => ({ state: "completed", proof: { days: 3, of: 7, due: now + n * day, tested: null } });
    return { ...data, goals: { ...data.goals, goals: [
      made("aaaaaaaa", "Last", { own: date(9), day: date(9) }), made("bbbbbbbb", "Checkout", proof(4)), made("cccccccc", "First", { own: date(2), day: date(2) }),
      made("dddddddd", "Days are over", proof(-1)), made("eeeeeeee", "Nothing tests it", { state: "completed" }), made("ffffffff", "Ended", { ...proof(3), ended: { at: now } })] } };
  };
  for (const [role, names] of [["operator", ["First", "Checkout", "Last"]], ["viewer", null]]) {
    const { html } = await drawProjectPage("projects", { role, data: goals });
    const said = panel(html, "p-wpc-soon");
    assert.deepEqual([...said.matchAll(/href="\/goals\/([a-f]{8})/g)].map((m) => m[1]), ["cccccccc", "bbbbbbbb", "aaaaaaaa"], role);
    assert.equal((textOf(said).match(/proven from \d+ \w{3}/g) ?? []).length, 1, textOf(said));
    if (names === null) assert.ok(!textOf(said).includes("Checkout")); else for (const name of names) assert.ok(textOf(said).includes(name), name);
  }
});
