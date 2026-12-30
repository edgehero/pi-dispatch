import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPageData, pageQueryString, parsePageQuery } from "../src/console/pages.mjs";
import { CELL_DRAWN, ROADMAP_GOALS_WORDS, ROWS_DRAWN, roadRows, roadmapTipPanel } from "../src/console/panels/roadmap-goals.mjs";
import { moveEffects } from "../src/console/goal-moves.mjs";
import { TIPS_WEIGHED, roadmapTip } from "../src/console/roadmap-tip.mjs";
import { GOALS, ID, MAIN, SAMPLE, ago, dayOn, drawGoals, gh, goalDepsOf } from "./helpers/goals-goldens.mjs";
import { BROKE, FULL, FULL_SET, PLACED, PROPOSAL, UNTESTED, extra, sampleOf } from "./helpers/roadmap-by-goal-goldens.mjs";

// Issue #1674 (REQ-GOALS), the WorkRoadmapCalm card: a project's Roadmap by goal. Which goal an item is for, and each goal's slack, are the worker's rules (`goals.test.mjs`); here is what
// a row holds, who reads whose words, and which move pi suggests.

const R = (n) => gh("api", n);
const FLAGGED = { outcomes: ["flagged"] };
const LANES = [["now", "Now"], ["next", "Next"], ["later", "Later"]];
const panel = (html, id) => { const from = html.indexOf(`<section id="${id}"`); return from < 0 ? "" : html.slice(from, html.indexOf("</section>", from)); };
const said = (html) => html.replace(/<title>[\s\S]*?<\/title>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").trim();
const draw = async (sample = {}, { query = "id=api", ...more } = {}) => (await drawGoals("project-roadmap", { query, sample: sampleOf(sample), ...more })).html;
/** The rows as a reader sees them: the goal's words and the items of each lane, by number. */
const rowsOf = (html) => panel(html, "p-wrc-road").split(/<div class="rg-r(?: (?!rg-r--)[^"]*)?">/).slice(1).map((row) => ({
  name: /<b>([^<]*)<\/b>/.exec(row)[1], says: said(row.slice(0, row.indexOf('<div class="rg-c'))),
  lanes: Object.fromEntries(LANES.map(([lane, words]) => { const at = row.indexOf(`<span class="rg-l">${words}</span>`); const cell = row.slice(at, row.indexOf("</ul>", at)); return [lane, [...cell.matchAll(/class="rg-i[ "][^>]*title="[^"#]*#(\d+)"/g)].map((m) => Number(m[1]))]; })),
}));
const of = (html, name) => rowsOf(html).find((r) => r.name === name);

test("a row for each goal this project works on, the one that ends first on top, with its own items in their lanes, and what has no goal last", async () => {
  const rows = rowsOf(await draw());
  assert.deepEqual(rows.map((r) => r.name), ["Exports are stable", "No goal"], "the goals above it hold nothing of their own here, and web's are not api's");
  assert.deepEqual(rows.map((r) => r.lanes), [{ now: [131, 158], next: [163, 170], later: [] }, { now: [159], next: [], later: [97] }]);
  assert.match(rows[0].says, /^Exports are stable 3 days of slack Also helps Customers help themselves$/);
  const later = await draw({ goals: [...GOALS, extra(1, "Ends first", 3), extra(2, "No day yet", null), extra(3, "Ends last", 60)] });
  assert.deepEqual(rowsOf(later).map((r) => r.name), ["Ends first", "Exports are stable", "Ends last", "No day yet", "No goal"], "no day after every day");
  assert.match(of(later, "Ends first").says, /Nothing of it is in Now\./, "the first to end with nothing begun says so");
  assert.doesNotMatch(of(later, "Ends last").says, /Nothing of it is in Now/);
  // One that names this project and has subgoals is a row only for what is its own.
  const parent = extra(1, "All of it", 30), under = extra(2, "One part of it", 20, { helps: [parent.id], projects: [] });
  assert.equal(of(await draw({ goals: [...GOALS, parent, under] }), "All of it"), undefined);
  assert.ok(of(await draw({ goals: [...GOALS, parent, under], set: { ...SAMPLE.set, [R(159)]: { goal: parent.id, by: "sam", role: "person", at: ago(20) } } }), "All of it"));
  assert.ok(of(await draw({ goals: [...GOALS, parent, { ...under, ended: { at: ago(3), by: "sam", role: "person" } }] }), "All of it"), "one whose subgoals are over speaks for itself");
});

test("each item of the roadmap stands in one row and one lane, whatever its goal: every one is reached, and none twice", async () => {
  const cases = { usual: {}, full: { placed: FULL, set: FULL_SET }, one: { goals: [extra(1, "The one", 16)], set: {} }, several: { goals: [extra(1, "The one", 16), extra(2, "Another", 20)], set: {} }, none: { goals: [], set: {} } };
  for (const [name, sample] of Object.entries(cases)) {
    const html = await draw(sample, { query: "id=api&rows=all" });
    const placed = sample.placed ?? PLACED;
    for (const [lane, words] of LANES) {
      const drawn = panel(html, "p-wrc-road").split(`<span class="rg-l">${words}</span>`).slice(1).flatMap((c) => [...c.slice(0, c.indexOf("</ul>")).matchAll(/class="rg-i[ "][^>]*title="[^"#]*#(\d+)"/g)].map((m) => Number(m[1])));
      assert.deepEqual(drawn.sort(), [...placed[lane]].sort(), `${name}: ${lane}`);
    }
  }
});

test("a goal of another project says which, and what was for a goal that is over stands in the last row and says so", async () => {
  const html = await draw({ placed: FULL, set: FULL_SET }, { query: "id=api&rows=all" });
  assert.deepEqual(of(html, "Customers find the answer").lanes, { now: [], next: [], later: [98] });
  assert.match(panel(html, "p-wrc-road"), /<b>Customers find the answer<\/b><\/a><span class="wf-ptag">docs<\/span>/);
  assert.deepEqual(of(html, "Checkout works").lanes, { now: [], next: [], later: [97] }, "completed, and what it got since stands in its row");
  const word = { at: ago(2), by: "sam", role: "person" };
  const called = await draw({ placed: FULL, set: FULL_SET, goals: GOALS.map((g) => (g.id === ID.checkout ? { ...g, reached: word } : g)), kept: { ...SAMPLE.kept, [ID.checkout]: { ...SAMPLE.kept[ID.checkout], steps: { completed: word, from: null, tested: null, proven: null } } } }, { query: "id=api&rows=all" });
  assert.deepEqual(of(called, "Checkout works").lanes, { now: [], next: [], later: [] }, "a person called it completed: what it had in Later is not needed for it");
  assert.match(called, /<span>api#97<small>for Checkout works, which is completed<\/small><\/span>/);
  const gone = await draw({ placed: FULL, set: FULL_SET, goals: GOALS.map((g) => (g.id === ID.checkout ? { ...g, helps: [] } : g)), parts: { ...SAMPLE.parts, "web/checkout": { state: "proven", since: ago(20), works: ago(30), passed: ago(1) } }, kept: { ...SAMPLE.kept, [ID.checkout]: { ...SAMPLE.kept[ID.checkout], state: "proven", steps: { completed: { at: ago(30) }, from: ago(30), tested: ago(28), proven: { at: ago(23) } } } } });
  assert.equal(of(gone, "Checkout works"), undefined, "proven, and it helps nothing: it has left the roadmap");
  assert.match(gone, /<span>api#97<small>for Checkout works, which is proven<\/small><\/span>/);
  assert.match(said(panel(gone, "p-wrc-road")), /1 proven goal$/);
  assert.match(await draw({ placed: FULL, set: { ...FULL_SET, [R(97)]: { goal: ID.old, by: "sam", role: "person", at: ago(20) } } }), /was for The old importer is gone, which ended/);
  assert.match(await draw({ placed: FULL, set: FULL_SET }, { role: "viewer" }), /api#97/);
});

test("a part that broke, and seven days without a test, stand over the rows with what to do; a viewer reads neither a name nor a button", async () => {
  const broke = said(panel(await draw(BROKE), "p-wrc-road"));
  assert.match(broke, /Rate limits broke on 7 Oct Exports are stable is open again, and its days start again Open the part/);
  const never = said(panel(await draw({ parts: BROKE.parts }), "p-wrc-road"));
  assert.match(never, /Rate limits broke on 7 Oct Exports are stable waits for it/, "one that was never completed is not open again");
  const waits = await draw(UNTESTED, { told: { main: MAIN.works } });
  assert.match(said(panel(waits, "p-wrc-road")), /7 days, and no test passed Checkout works waits for a test of main\. Nothing else is missing Test main now/);
  assert.match(panel(waits, "p-wrc-road"), /data-action="main-check[^"]*"|data-action="main-[^"]*"/);
  for (const [sample, more] of [[BROKE, {}], [UNTESTED, { told: { main: MAIN.works } }]]) {
    const viewer = panel(await draw(sample, { ...more, role: "viewer" }), "p-wrc-road");
    assert.doesNotMatch(viewer, /Exports are stable|Checkout works|data-action="main-/);
  }
  assert.doesNotMatch(said(panel(await draw(), "p-wrc-road")), /broke on|no test passed/);
});

test("a proven goal stays on the Roadmap while one of the goals it helps is open", async () => {
  const proven = { completed: { at: ago(30) }, from: ago(30), tested: ago(28), proven: { at: ago(23) } };
  const sample = (helps) => ({ placed: FULL, set: FULL_SET, goals: GOALS.map((g) => (g.id === ID.checkout ? { ...g, helps } : g)), parts: { ...SAMPLE.parts, "web/checkout": { state: "proven", since: ago(20), works: ago(30), passed: ago(1) } }, kept: { ...SAMPLE.kept, [ID.checkout]: { ...SAMPLE.kept[ID.checkout], state: "proven", steps: proven } } });
  const signin = ID.signin;
  assert.ok(of(await draw(sample([signin, ID.launch])), "Checkout works"), "sign-in is proven, the launch is open");
  assert.equal(of(await draw(sample([])), "Checkout works"), undefined);
  // The sign-in has left too: the launch alone keeps it, wherever that stands among the ones it helps.
  const left = (helps) => { const s = sample(helps); return { ...s, goals: s.goals.map((g) => (g.id === signin ? { ...g, helps: [] } : g)) }; };
  assert.equal(of(await draw(left([signin])), "Checkout works"), undefined);
  for (const helps of [[signin, ID.launch], [ID.launch, signin]]) assert.ok(of(await draw(left(helps)), "Checkout works"), "one of the two is open");
});

test("a goal that is pointed at keeps all that it helps and all that helps it, however many levels away", async () => {
  const road = panel((await drawGoals("project-roadmap", { query: "id=billing", sample: { set: { ...SAMPLE.set, [gh("billing", 270)]: { goal: ID.launch, by: "sam", role: "person", at: ago(3) } } } })).html, "p-wrc-road");
  const names = ["Billing launch", "Invoices are right", "Every invoice has its VAT"];
  const number = (name) => Number(new RegExp(`<a class="gof-o(\\d+)"[^>]*>(?:(?!</a>)[\\s\\S])*<b>${name}</b>`).exec(road)?.[1]);
  const kept = (name) => [...road.matchAll(/<div class="rg-(?:r|h1) (gof-u[^"]*)">((?:(?!<div class="rg-[rh])[\s\S])*)/g)].filter((m) => m[2].includes(`<b>${name}</b>`)).map((m) => m[1]);
  for (const on of names) for (const row of names) {
    assert.ok(Number.isInteger(number(on)) && kept(row).length > 0, `${on} and ${row} are drawn`);
    for (const cls of kept(row)) assert.ok(cls.split(" ").includes(`gof-k${number(on)}`), `${row} stays while ${on} is pointed at`);
  }
});

test("where no task here has a goal yet, one goal has all of Now and Next in its row and says why; with several they stand in the last row", async () => {
  const one = await draw({ goals: [extra(1, "The one", 16)], set: {} });
  assert.deepEqual(of(one, "The one").lanes, { now: [131, 158, 159], next: [163, 170], later: [] });
  assert.ok(said(one).includes(ROADMAP_GOALS_WORDS.counts));
  assert.deepEqual(of(one, "No goal").lanes, { now: [], next: [], later: [97] }, "Later counts for nothing until it is given a goal");
  const two = await draw({ goals: [extra(1, "The one", 16), extra(2, "Another", 20)], set: {} });
  assert.deepEqual(of(two, "No goal").lanes, { now: [131, 158, 159], next: [163, 170], later: [97] });
  assert.ok(said(two).includes(ROADMAP_GOALS_WORDS.countsAll));
  assert.doesNotMatch(said(two), /Nothing of it is in Now/, "all of it counts, so nothing says it is idle");
  assert.doesNotMatch(panel(two, "p-wrc-changed"), /no goal needs it/, "nor that no goal needs what moved");
  // A goal whose subgoals are another project's has no row here, and counts all of it still.
  const parent = extra(1, "All of it", 30), under = extra(2, "One part of it", 20, { helps: [parent.id], projects: ["web"] });
  const above = await draw({ goals: [parent, under], set: {}, kept: {}, done: {} });
  assert.deepEqual(rowsOf(above), []);
  assert.ok(said(above).includes("No task here has a goal of its own yet, so all of Now and Next counts for All of it."));
  assert.doesNotMatch(panel(above, "p-wrc-changed"), /no goal needs it/);
  const both = await draw({ goals: [parent, under, extra(3, "Web's own", 25, { projects: ["web"] })], set: { [R(170)]: { goal: under.id, by: "sam", role: "person", at: ago(20) } }, kept: {}, done: {} });
  assert.match(panel(both, "p-wrc-changed"), /no goal needs it/, "once one task here has a goal, the rest is for none");
  // Without a goal: the lanes alone, no heading for a row, and the way to the first one, an operator's.
  const none = await draw({ goals: [], set: {} });
  assert.match(panel(none, "p-wrc-road"), /<div class="rg-r rg-r--all"><div class="rg-c rm-lane/);
  assert.match(panel(none, "p-wrc-road"), /href="\/goals\?project=api&amp;form=new#p-wgl-new">New goal</);
  for (const more of [{ role: "viewer" }, { readOnly: true }]) assert.doesNotMatch(await draw({ goals: [], set: {} }, more), /form=new/, JSON.stringify(more));
});

test("many goals and many items: the first of each, and the rest behind a link that draws them all", async () => {
  const goals = [...GOALS, ...Array.from({ length: 9 }, (_, i) => extra(i, `Another goal ${i + 1}`, 40 + i))];
  const first = await draw({ placed: FULL, set: FULL_SET, goals });
  assert.equal(rowsOf(first).length, ROWS_DRAWN + 1);
  assert.match(panel(first, "p-wrc-road"), /href="\/projects\/api\/roadmap\?rows=all#p-wrc-road">4 more goals</, "Checkout works too: it is completed, and has a task here");
  assert.equal(of(first, "Exports are stable").lanes.next.length, CELL_DRAWN);
  assert.match(panel(first, "p-wrc-road"), />and 1 more</);
  // A project whose Roadmap opens on the timeline: the link keeps the lanes that this address asked for.
  assert.match(panel(await draw({ placed: FULL, set: FULL_SET, goals, read: { view: "timeline" } }, { query: "id=api&view=lanes" }), "p-wrc-road"), /href="\/projects\/api\/roadmap\?(?:view=lanes&amp;rows=all|rows=all&amp;view=lanes)#p-wrc-road"/);
  const all = await draw({ placed: FULL, set: FULL_SET, goals }, { query: "id=api&rows=all" });
  assert.equal(rowsOf(all).length, ROWS_DRAWN + 4 + 1);
  assert.equal(of(all, "Exports are stable").lanes.next.length, 7);
  assert.doesNotMatch(panel(all, "p-wrc-road"), /more goals?<|>and \d+ more</);
  // The last goal by day holds an item, so it is drawn before one that holds none, still in its place by day.
  const held = await draw({ set: { ...SAMPLE.set, [R(159)]: { goal: extra(8, "", 48).id, by: "sam", role: "person", at: ago(20) } }, goals });
  assert.deepEqual([rowsOf(held).at(-2).name, rowsOf(held).at(-2).lanes.now], ["Another goal 9", [159]]);
  assert.match(panel(held, "p-wrc-road"), />2 more goals</);
  // More goals with an item than fit: the link counts what is behind it.
  const each = Object.fromEntries([131, 158, 163, 170, 171, 172, 173, 174, 175].map((n, i) => [R(n), { goal: extra(i, "", 40).id, by: "sam", role: "person", at: ago(20) }]));
  assert.match(panel(await draw({ placed: FULL, set: each, goals }), "p-wrc-road"), />2 more goals, with 1 item</);
  assert.equal(pageQueryString("project-roadmap", parsePageQuery("project-roadmap", new URLSearchParams("id=api&rows=all")).query).includes("rows=all"), true);
  assert.match(parsePageQuery("project-roadmap", new URLSearchParams("id=api&rows=40")).refusal, /rows must be all/);
});

test("an operator who may change it gives an item a goal of the page from its Move menu, and drops one on another row; nobody else is offered either", async () => {
  const road = panel(await draw(), "p-wrc-road");
  assert.match(road, /<div class="rg rm-lanes gof" data-roadmap-board="api">/);
  const item = (n) => { const at = road.indexOf(`<li class="rm-item" data-ref="${R(n)}"`); return road.slice(at, road.indexOf("</li>", at)); };
  const form = (n) => /<form class="act" data-action="goal-place"[\s\S]*?<\/form>/.exec(item(n))[0];
  assert.match(form(159), new RegExp(`name="ref" value="${R(159)}"[\\s\\S]*name="lane" value="now"[\\s\\S]*<select [^>]*name="goal"><option value="${ID.exports}" selected>Exports are stable</option></select>`));
  assert.match(form(131), /<option value="none" selected>No goal<\/option><\/select>/, "the goal it has is not offered again");
  // Each lane of each row is a list that says which goal a drop there gives.
  assert.deepEqual([...road.matchAll(/<ul class="rm-items" data-lane="(\w+)" data-goal="([^"]+)">/g)].map((m) => [m[2], m[1]]), [ID.exports, "none"].flatMap((g) => ["now", "next", "later"].map((lane) => [g, lane])));
  for (const more of [{ role: "viewer" }, { readOnly: true }]) assert.doesNotMatch(panel(await draw({}, more), "p-wrc-road"), /data-goal|data-lane|data-ref|data-roadmap-board|<form/, JSON.stringify(more));
});

test("a pull request that closes an open issue stands in that issue's row, and its menu gives it no goal", async () => {
  const sample = sampleOf();
  const facts = sample.roadmaps.api.facts;
  const pull = { ...facts.items[0], ref: R(200), kind: "pr", closes: [R(131)], blockedBy: [], blocks: [] };
  const current = structuredClone(sample.roadmaps.api.current);
  current.roadmap.lanes.next.push(R(200));
  const html = (await drawGoals("project-roadmap", { query: "id=api", sample: { ...sample, roadmaps: { ...sample.roadmaps, api: { ...sample.roadmaps.api, current, facts: { ...facts, items: [...facts.items, pull] } } } } })).html;
  assert.ok(of(html, "Exports are stable").lanes.next.includes(200));
  const menu = (n) => { const at = html.indexOf(`data-ref="${R(n)}"`); return html.slice(at, html.indexOf("data-ref=", at + 10)); };
  assert.match(menu(163), /goal-place/);
  assert.doesNotMatch(menu(200), /goal-place/);
});

test("a viewer reads the rows by day and slack and the items by reference: no goal's name, no title and nothing the flow wrote", async () => {
  const html = await draw({ placed: FULL, set: FULL_SET }, { role: "viewer", query: "id=api&rows=all" });
  for (const words of [...GOALS.map((g) => g.name), "Export limit", "Rate limit docs page", "It ends the goal's path."]) assert.ok(!html.includes(words), words);
  assert.match(said(panel(html, "p-wrc-road")), /A goal (?:\d+ days of slack|slack not known) .*Completed by \d+ [A-Z][a-z]{2}/);
  assert.equal(panel(html, "p-wrc-tip").replace(/<section[^>]*>/, ""), "", "what pi suggests is an operator's to decide");
});

test("Changed today: the day's changes alone, at most four, each with the goal that needs it: what the update said it was for, else what the item is for now", async () => {
  const lines = (html) => [...panel(html, "p-wrc-changed").matchAll(/<b>([^<]+)<\/b><small>([^<]*)<\/small>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(lines(await draw()), [["Retry exports on HTTP 429 to Next", "Exports are stable needs it"], ["Tidy the tools to Now", "no goal needs it"], ["api#97 to Later", "no goal needs it"]], "yesterday's is behind All, with Undo");
  const change = (n, goal) => ({ ref: R(n), from: "next", to: "later", kind: "move", outcome: "applied", ...(goal && { goal }) });
  const log = [{ at: new Date(ago(0, 1)).toISOString(), outcome: "applied", writer: { kind: "roadmap-job", jobId: "x" }, changes: [change(163, ID.fast), change(170, "g00000000beef"), change(131), change(158), change(159), change(97)] }];
  const told = await draw({ read: { log } });
  assert.deepEqual(lines(told).slice(0, 3), [["Rate limit docs page to Later", "Pages load in a second needs it"], ["Retry exports on HTTP 429 to Later", "no goal needs it"], ["Export limit to Later", "Exports are stable needs it"]], "a goal nobody has any more is none");
  assert.match(said(panel(told, "p-wrc-changed")), /and 2 more today$/);
  assert.match(said(panel(await draw({ read: { log: [] } }), "p-wrc-changed")), /Nothing moved today\./);
  // What the flow only asked for did not move, and one that is over needs nothing.
  const asked = [{ ...log[0], changes: [{ ...change(163), outcome: "requested" }, change(170, ID.old), change(131, ID.checkout)] }];
  assert.deepEqual(lines(await draw({ read: { log: asked } })), [["Retry exports on HTTP 429 to Later", "no goal needs it"], ["Export limit to Later", "no goal needs it"]]);
});

test("The rest of it: a line for each part, that opens it or its page, with what stands in it", async () => {
  const rest = said(panel(await draw(), "p-wrc-rest"));
  for (const words of ["How this roadmap is kept pi orders Next and Later", "Edit goals 3 goals", "What waits for you 2 changes", "Timeline 0 of 6 closed"]) assert.ok(rest.includes(words), words);
  const quiet = said(panel(await draw({ read: { proposal: null, log: [], last: null } }), "p-wrc-rest"));
  assert.ok(quiet.includes("What waits for you nothing the flow asks"), quiet);
  assert.ok(said(panel(await draw({}, { role: "viewer" }), "p-wrc-rest")).includes("What waits for a person 2 changes"));
});

test("what a move does names the goals the moved item is for first, whatever ends sooner", async () => {
  const first = extra(1, "Ends sooner", 12), second = extra(2, "Its own", 30);
  const deps = await goalDepsOf(sampleOf({ goals: [first, second], set: { [R(131)]: { goal: second.id, by: "sam", role: "person", at: ago(20) }, [R(163)]: { goal: first.id, by: "sam", role: "person", at: ago(20) } } }));
  const { roadmap } = (await deps.roadmap.read("api")).current;
  const planned = { ...roadmap, lanes: { ...roadmap.lanes, now: [R(158), R(159)], next: [R(163), R(170), R(131)] } };
  const got = await deps.goals.moved({ project: "api", planned, moves: [{ ref: R(131), from: "now", to: "next" }] });
  assert.deepEqual(moveEffects(got, { refs: [R(131)], operator: true }).map((e) => e.name), ["Its own", "Ends sooner"]);
});

// ---- what pi suggests ----------------------------------------------------------------------------------------------------------------

const tipOf = async (sample = {}, more = {}) => {
  const deps = await goalDepsOf(sampleOf(sample));
  return roadmapTip({ project: "api", read: await deps.roadmap.read("api"), moved: deps.goals.moved, nowLimit: 5, ...more });
};

test("pi suggests the move of the waiting ones that helps the goals most, with each goal's slack before and after, and is asked for by its number", async () => {
  const tip = await tipOf();
  assert.deepEqual([tip.request, tip.ref, tip.from, tip.to, tip.over], [2, R(170), "next", "now", null], "the second request: the first helps nobody");
  assert.deepEqual(tip.effects.filter((e) => e.tone === "ok").map((e) => [e.name, e.was, e.now]), [["Exports are stable", "3 days of slack", "8 days of slack"]]);
  assert.equal((await tipOf({}, { nowLimit: 3 })).over, 4, "Now past its limit is said");
  const html = panel(await draw(), "p-wrc-tip");
  assert.match(said(html), /Move Retry exports on HTTP 429 into Now Exports are stable 3 days of slack then 8 days of slack/);
  assert.deepEqual([...html.matchAll(/data-action="([a-z-]+)"[\s\S]*?name="request" value="(\d+)"/g)].map((m) => [m[1], m[2]]), [["roadmap-apply", "2"], ["roadmap-dismiss", "2"]]);
  assert.doesNotMatch(panel(await draw({}, { readOnly: true }), "p-wrc-tip"), /<form/);
});

test("pi suggests nothing where no waiting move helps a goal, where a council flagged it or nobody can say which it flagged, and where the goals did not read", async () => {
  const asks = (requests) => ({ read: { proposal: { ...PROPOSAL, requests } } });
  assert.equal(await tipOf(asks([PROPOSAL.requests[0]])), null, "it takes from Now what no goal needs");
  assert.equal(await tipOf(asks([])), null);
  assert.equal(await tipOf({ read: { proposal: null } }), null);
  assert.equal(await tipOf({}, { flagged: 1, councils: null }), null, "one is flagged and nobody can say which");
  assert.equal(await tipOf({}, { flagged: 1, councils: { rows: [null, FLAGGED] } }), null, "the one that helps is the one it flagged");
  assert.equal((await tipOf({}, { flagged: 1, councils: { rows: [FLAGGED, null] } })).request, 2);
  assert.equal((await tipOf(asks([PROPOSAL.requests[1], PROPOSAL.requests[1]]))).request, 1, "of two that help as much, the first");
  assert.equal(await tipOf({}, { moved: async () => ({ unreadable: "timeout" }) }), null);
  assert.equal(await tipOf({}, { moved: undefined }), null);
  // At most the first few are worked out: the page's read stays bounded whatever the flow asks.
  let asked = 0;
  const many = Array.from({ length: 12 }, () => PROPOSAL.requests[0]);
  await tipOf(asks(many), { moved: async () => { asked += 1; return { unreadable: "timeout" }; } });
  assert.equal(asked, 1, "the first unread goals end it");
  const deps = await goalDepsOf(sampleOf(asks(many)));
  await tipOf(asks(many), { moved: async (m) => { asked += 1; return deps.goals.moved(m); } });
  assert.equal(asked, 1 + TIPS_WEIGHED);
  // The goals may have been read before the roadmap this page draws: each is weighed on that one.
  const over = [];
  await tipOf({}, { moved: async (m) => { over.push(m.current); return deps.goals.moved(m); } });
  assert.ok(over.length > 0 && over.every((roadmap) => roadmap.lanes.now.length === PLACED.now.length));
});

test("the suggestion is worked out for an operator's page alone, never for a viewer, an agent or the fleet chat", async () => {
  const deps = await goalDepsOf(sampleOf());
  const { query } = parsePageQuery("project-roadmap", new URLSearchParams("id=api"));
  assert.equal((await loadPageData("project-roadmap", query, deps, { role: "operator" })).roadmapTip.request, 2);
  const data = await loadPageData("project-roadmap", query, deps, { role: "operator" });
  assert.equal(roadmapTipPanel({ query, role: "viewer", data }), null, "also where it was worked out");
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }]) assert.equal((await loadPageData("project-roadmap", query, deps, who)).roadmapTip, undefined, JSON.stringify(who));
});

test("goals nobody could read leave the lanes as they are and say so: no row, no goal to give, no suggestion", async () => {
  const deps = { ...(await goalDepsOf(sampleOf())), goals: { shown: async () => ({ unreadable: "timeout" }) } };
  const html = (await drawGoals("project-roadmap", { query: "id=api", deps })).html;
  assert.ok(said(html).includes(ROADMAP_GOALS_WORDS.unread));
  assert.match(panel(html, "p-wrc-road"), /<div class="rg-r rg-r--all"><div class="rg-c rm-lane/);
  assert.doesNotMatch(html, /data-action="goal-place"|no goal needs it|p-wgl-new/);
  assert.equal(roadRows({ query: { id: "api" }, role: "operator", data: { now: SAMPLE.now, goals: { unreadable: "x" }, snapshot: { projects: { projects: SAMPLE.projects } }, roadmap: null } }).unread, true);
  assert.ok(dayOn(0));
});
