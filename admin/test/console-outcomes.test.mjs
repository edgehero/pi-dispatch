// Runs > Outcomes and the cards that draw the same numbers elsewhere (issue #1308, the WorkOutcomes card): what each state says, that
// every number opens its own runs, that the page takes a closed set of names, and that no other page counts anything itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { OUTCOME_SHOWS, OUTCOME_SPLITS } from "../src/outcomes-view.mjs";
import { PAGES, loadPageData, pageQueryString, panelIds, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { SHOW_WORDS } from "../src/console/panels/outcomes.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { OUTCOMES_DRAW, drawOutcomes, missedRun, missedWorld, outcomeReport, outcomeWorld, outcomesSnapshot } from "./helpers/outcome-goldens.mjs";

const text = (markup) => cardText(markup).replace(/&#39;/g, "'").replace(/&quot;/g, "\"").replace(/&amp;/g, "&").replace(/ +([.,;:)])/g, "$1");
const panel = (doc, id) => { const d = cardDocument(String(doc)); return d.byId.has(id) ? String(d.within(d.byId.get(id))) : null; };
const said = (doc, id) => text(panel(doc, id) ?? "");
const links = (markup) => [...String(markup).matchAll(/href="(\/runs\/outcomes[^"]*)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
const parsed = (href) => parsePageQuery("outcomes", new URLSearchParams(href.split("#")[0].split("?")[1] ?? ""));

test("#1308 Outcomes is a viewer's page beside Runs, drawn on demand, with its six cards and no form but one machine's setting", async () => {
  assert.deepEqual(PAGES.outcomes, { path: "/runs/outcomes", auth: "viewer", live: false, title: "Outcomes", nav: null, icon: "done", section: "runs" });
  assert.deepEqual(panelIds("outcomes").filter((id) => id.startsWith("p-wo-")), ["p-wo-numbers", "p-wo-states", "p-wo-by", "p-wo-list", "p-wo-week", "p-wo-learn"]);
  const forms = (doc) => [...String(doc).matchAll(/<form\b[^>]*data-action="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(forms(await drawOutcomes()), [], "a page that reads");
  assert.deepEqual(forms(await drawOutcomes("", { options: { followedHere: false } })), ["host-env-set"]);
  for (const over of [{ role: "viewer" }, { readOnly: true }]) assert.deepEqual(forms(await drawOutcomes("", { ...over, options: { followedHere: false } })), [], JSON.stringify(over));
  // Nor a fold with nothing to press in it.
  for (const over of [{ role: "viewer" }, { readOnly: true }]) assert.doesNotMatch(await drawOutcomes("", { ...over, options: { followedHere: false } }), /Follow what runs deliver/, JSON.stringify(over));
});

test("#1308 the page takes a closed set of names, keeps each in its address, and never says back what it refuses", () => {
  const q = (s) => parsePageQuery("outcomes", new URLSearchParams(s));
  assert.deepEqual(q("").query, { days: 7 });
  const full = "days=90&by=model&show=merged&part=3&project=~&repository=github%3Aacme%2Fweb&trigger=cron%3Adocs-weekly&flow=fix&model=openrouter%2Fqwen3-coder&forge=forgejo";
  assert.deepEqual(q(pageQueryString("outcomes", q(full).query)).query, q(full).query, "the address holds all of it");
  for (const bad of ["days=8", "by=host", "by=__proto__", "show=everything", "show=constructor", "part=0", "part=-1", "part=1.5", "project=Not%20one", "repository=acme/web", "repository=gitlab%3Aacme%2Fweb", "trigger=rule%3Ax", "trigger=cron%3A", "forge=gitlab", "flow=%00", "extra=1"]) {
    const got = q(bad);
    assert.ok(got.refusal, bad);
    const value = decodeURIComponent(bad.split("=")[1]);
    if (value.length > 3 && !bad.startsWith("trigger")) assert.ok(!got.refusal.includes(value), `${bad}: unechoed`);
  }
});

test("#1308 every link of every state leads to an address the page takes, and each number to its own runs", async () => {
  let seen = 0;
  for (const [name, draw] of Object.entries(OUTCOMES_DRAW)) for (const href of links(await draw())) {
    assert.ok(parsed(href).query, `${name}: ${href}`);
    seen += 1;
  }
  assert.ok(seen > 200, `${seen} links`);
  const doc = await drawOutcomes("days=30&project=api");
  const shown = links(panel(doc, "p-wo-numbers")).map((href) => parsed(href).query).filter((query) => query.show);
  assert.ok(shown.length >= 7);
  assert.ok(shown.every((query) => query.days === 30 && query.project === "api"), "what the page is narrowed to stays");
  assert.deepEqual(Object.keys(SHOW_WORDS).sort(), Object.keys(OUTCOME_SHOWS).sort(), "each list says what it lists");
  // The number, and the list it opens.
  const merged = /<a class="link" href="([^"]*show=merged[^"]*)">(\d+)<\/a>/.exec(doc);
  const list = said(await drawOutcomes(merged[1].replaceAll("&amp;", "&").split("#")[0].split("?")[1]), "p-wo-list");
  assert.ok(list.includes(`${merged[2]} pull requests in all`), list.slice(0, 200));
  // Another window or split starts the list at its first page; the pager keeps the rest.
  const two = await drawOutcomes("part=2&show=pulls");
  assert.ok(links(panel(two, "p-wo-by")).every((href) => parsed(href).query.part === undefined));
  assert.ok(links(panel(two, "p-wo-list")).every((href) => ["pulls", undefined].includes(parsed(href).query.show)));
});

test("#1308 a chip for each name the page is narrowed to takes that one off and leaves the rest", async () => {
  const doc = await drawOutcomes("days=30&project=api&trigger=rule:1&show=merged");
  const chips = /<div class="wf-chips"[^]*?<\/div>/.exec(doc)[0];
  assert.match(text(chips), /api[^]*Fix api issues/, "an automation by its name, not its row");
  assert.deepEqual(links(chips).map((href) => parsed(href).query), [{ days: 30, show: "merged", trigger: "rule:1" }, { days: 30, show: "merged", project: "api" }]);
});

test("#1308 not read, not started, switched off and nothing in these days are four sentences, and no number stands beside three of them", async () => {
  const words = { "outcomes-unread.operator": /could not be read now\. No number is drawn, nor a zero/, "outcomes-not-started.operator": /A worker of this release starts it by itself/, "outcomes-off.operator": /does not follow what its runs deliver \(PI_OUTCOMES=0\), and nothing is kept from any other/, "outcomes-empty.operator": /No run that is followed ended in these days\./ };
  for (const [name, own] of Object.entries(words)) {
    const doc = await OUTCOMES_DRAW[name](), all = said(doc, "p-wo-numbers");
    assert.match(all, own, name);
    for (const [other, theirs] of Object.entries(words)) if (other !== name) assert.doesNotMatch(all, theirs, `${name}: not ${other}`);
    assert.doesNotMatch(panel(doc, "p-wo-numbers"), /Merge share/, `${name}: no number`);
    assert.equal(panel(doc, "p-wo-list")?.includes("<table") ?? false, false, name);
    assert.match(said(doc, "p-wo-states"), /GitLab and Azure DevOps/, `${name}: the forges nobody follows are always said`);
  }
  // An empty window where a run went unfollowed is not "nothing ran".
  const unsure = said(await drawOutcomes("", { world: outcomeWorld({ rows: [], extra: [missedRun(1)] }) }), "p-wo-numbers");
  assert.match(unsure, /Whether others did is not known/);
});

test("#1308 what the numbers miss is said: runs nobody followed and since when, two forges, and this machine's own setting apart from off", async () => {
  const doc = await drawOutcomes("", { world: missedWorld() }), miss = said(doc, "p-wo-states");
  assert.match(miss, /1 run on GitLab and 1 run on Azure DevOps are in no number and no share/);
  assert.match(miss, /2 runs were not followed/);
  assert.match(miss, /Since 2026-10-06/, "the older of the two");
  assert.match(said(doc, "p-wo-numbers"), /a count is at least \(≥\) what it says, and a zero is not known/);
  assert.doesNotMatch(panel(doc, "p-wo-numbers"), /<b>0<\/b>/, "no zero nobody can vouch for");
  const here = await drawOutcomes("", { options: { followedHere: false } });
  assert.match(said(here, "p-wo-states"), /This console's own machine does not follow its runs/);
  assert.match(said(here, "p-wo-numbers"), /Merge share/, "and what the others followed stands");
  // A reason this release does not know is still said.
  assert.match(said(await OUTCOMES_DRAW["outcomes-gaps.operator"](), "p-wo-states"), /This release has no words for it: a-reason-to-come\./);
});

test("#1308 a row says how its run ended: no change is its own word, and one that stopped to ask, failed or changed something never has it", async () => {
  const list = panel(await drawOutcomes(), "p-wo-list");
  const rows = [...list.matchAll(/<tr>[^]*?<\/tr>/g)].map((m) => text(m[0]));
  const of = (n) => rows.find((row) => row.includes(`#${n}`));
  assert.match(of(503), /Completed, no change/);
  assert.match(of(504), /Failed/);
  assert.match(of(509), /Awaiting input/);
  for (const n of [500, 501, 504, 507, 509]) assert.doesNotMatch(of(n), /no change/, String(n));
  assert.match(of(507), /it pushed a branch/, "a branch with no pull request is not nothing");
  assert.match(of(502), /it changed CI or review files/);
  assert.match(of(504), /not known/, "a cost nobody recorded is not $0.00");
  assert.match(of(501), /\$0\.00.*\$1\.10 on a plan/, "a plan's use beside what was paid, in no sum with it");
  assert.doesNotMatch(list, /\$1\.10<small[^>]*>\$/);
});

test("#1308 a viewer reads every number, and no task's title; an agent's page has no repository and no task", async () => {
  const [operator, viewer, agent] = [await drawOutcomes(), await drawOutcomes("", { role: "viewer" }), await drawOutcomes("by=repository", { role: "agent" })];
  assert.equal(said(viewer, "p-wo-numbers"), said(operator, "p-wo-numbers"));
  assert.match(operator, /Sort exports by date/);
  assert.doesNotMatch(viewer, /Sort exports by date|Export filters/, "a title is a stranger's text");
  assert.doesNotMatch(agent, /acme\/|Sort exports/);
  assert.match(said(agent, "p-wo-by"), /An agent's token reads no repository/);
});

test("#1308 every name a person, a model or a forge gave is text on the page", async () => {
  const evil = "<img src=x onerror=alert(1)>";
  const work = { project: "web", target: "acme/web", forge: "github", triggerIndex: 0, flow: evil, provider: "openrouter", model: `${evil}"'` };
  const world = outcomeWorld({ rows: [[work, 1, { delivery: "merged", firstPass: true, checks: { passed: 1, failed: 0 }, review: "approve", after: "watching", usd: 0.1 }]] });
  for (const by of ["flow", "model", "trigger"]) {
    const doc = await drawOutcomes(`by=${by}`, { world, names: [{ key: "rule:0", label: evil, index: 0 }] });
    assert.doesNotMatch(doc, /<img src=x/, by);
    assert.match(doc, /&lt;img src=x/, by);
  }
  const chip = await drawOutcomes(`flow=${encodeURIComponent(evil)}`, { world });
  assert.doesNotMatch(chip, /<img src=x/);
});

test("#1308 the page asks the one reader once, for its days and names, and a read that fails or hangs is unread, never a zero", async () => {
  const asked = [];
  const deps = (outcomes) => ({ now: () => NOW, log: (line) => asked.push(line), fleet: { snapshot: async () => outcomesSnapshot(), parkedCount: async () => 0 }, outcomes });
  const query = parsePageQuery("outcomes", new URLSearchParams("days=30&project=~&forge=github")).query;
  const load = (outcomes, role = "operator", name = "outcomes", q = query) => loadPageData(name, q, deps(outcomes), { role });
  await load(async ({ days, filters }) => { asked.push([days, filters]); return { report: outcomeReport(outcomeWorld(), { days, filters }), names: [] }; });
  assert.deepEqual(asked, [[30, { project: "~", forge: "github" }]]);
  asked.length = 0;
  const failed = await load(async () => { throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.9:6379 with a-secret"), { code: "ECONNREFUSED" }); });
  assert.equal(failed.outcomes.state, "unavailable");
  assert.deepEqual(asked, ["console: the outcomes read failed (ECONNREFUSED)"], "the log has a code, no address and no message");
  assert.equal((await load(undefined)).outcomes.state, "unavailable");
  // Runs' card is of 7 days, and of the project the list is filtered by alone.
  asked.length = 0;
  const runs = await load(async ({ days, filters }) => { asked.push([days, filters]); return { report: outcomeReport(outcomeWorld(), { days, filters }), names: [] }; }, "viewer", "runs", parsePageQuery("runs", new URLSearchParams("project=web&outcome=failed")).query);
  assert.deepEqual(asked, [[7, { project: "web" }]]);
  assert.deepEqual([runs.delivered.list, runs.delivered.by], [null, null], "and holds no row");
});

test("#1308 the same count is the same number on Outcomes and on Runs", async () => {
  const world = missedWorld();
  const data = { now: NOW, runsPage: { runs: [], next: null, mirror: "off" }, parkedCount: 0 };
  const outcomes = async ({ days, filters }) => ({ report: outcomeReport(world, { days, filters }), names: [] });
  const loaded = await loadPageData("runs", parsePageQuery("runs", new URLSearchParams()).query, { now: () => NOW, fleet: { parkedCount: async () => 0, runsPage: async () => data.runsPage }, outcomes }, { role: "viewer" });
  const runs = String((await renderPage("runs", { session: { name: "w", role: "viewer" }, query: { filter: {}, before: null }, data: loaded })).html);
  const page = said(await drawOutcomes("", { world, role: "viewer" }), "p-wo-numbers"), aside = said(runs, "p-wrs-delivered");
  const merged = /Merged\s+(≥\d+)/.exec(page)[1];
  assert.ok(aside.includes(`Merged ${merged},`), aside);
  assert.match(aside, /a count is at least \(≥\) what it says/);
  assert.match(panel(runs, "p-wrs-delivered"), /href="\/runs\/outcomes"/);
});

test("#1308 the week and what it learned each name the issue they wait for, on a tile with no number", async () => {
  const doc = await drawOutcomes();
  for (const [id, issue] of [["p-wo-week", "#1572"], ["p-wo-learn", "#1327"]]) {
    assert.match(said(doc, id), new RegExp(`Waits for ${issue}`));
    assert.doesNotMatch(said(doc, id).replace(issue, ""), /\d/, id);
  }
  assert.ok(OUTCOME_SPLITS.every(([, words]) => said(doc, "p-wo-by").includes(words)));
});
