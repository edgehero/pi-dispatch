import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pageOfPath, parsePageQuery, pageQueryString, PAGES, loadPageData, renderPage } from "../src/console/pages.mjs";
import { assembleInsightsView, spendSummaryOf, spendChartsOf } from "../src/insights-assembly.mjs";
import { BILLED_ONLY_TEXT, HELD_PART_TEXT, METRICS_HELD, RANGE_WORDS, SPEND_LAYOUTS, SPEND_PANELS, SPEND_VIEWS, SPLIT_EVIDENCE_WHY_WORDS, perMergedText, spendTabs } from "../src/console/panels/spend.mjs";
import { ENVELOPE_WORDS, HISTORY_ROWS, SPLIT_KEPT_TEXT, SPLIT_KEPT_UNREAD_TEXT, SPLIT_OUTCOME_WORDS, SPLIT_UNSET_TEXT, SPLIT_WRITER_WORDS, planLeft, planTotals } from "../src/console/panels/spend-split.mjs";
import { capacityCoverage, capacityHosts, capacityKey } from "../src/console/panels/capacity-pulse.mjs";
import { verdictText } from "../src/console/panels/spend-breakdown.mjs";
import { AUDIT_OUTCOMES, STATE_WRITERS } from "@edgehero/pi-dispatch/allocation";
import { deploymentWindowsAt, valkeyEndpointTag } from "@edgehero/pi-dispatch/dollar-budget";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { SPEND_DRAW, drawSpend, spendFixture } from "./helpers/spend-goldens.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { evidenceCells } from "../src/console/panels/spend-parts.mjs";
import { metricsOf } from "../../worker/src/metrics.mjs";
import { fleetBudget, fleetDelivered, fleetPayload, fleetRecords, fleetSubscriptions } from "./helpers/spend-fleet.mjs";

/** A panel's markup, and its words, out of a whole drawn page. */
const markup = (page, id) => { const doc = cardDocument(page); assert.ok(doc.byId.get(id), id); return doc.within(doc.byId.get(id)); };
const words = (page, id) => cardText(markup(page, id));
const saysAll = (text, pieces) => { for (const piece of pieces) assert.ok(text.includes(piece), `${piece}\nin ${text}`); };
const view = (over = {}) => ({ page: "insights-breakdown", role: "operator", now: NOW, query: { range: "7d", project: "web" }, data: { insights: {} }, ...over });


test("four Spend pages are viewer reads that are not live", () => {
  assert.equal(SPEND_VIEWS.length, 4);
  for (const [name, path] of SPEND_VIEWS) {
    assert.equal(PAGES[name].path, path);
    assert.equal(PAGES[name].auth, "viewer");
    assert.equal(PAGES[name].live, false);
    assert.ok(SPEND_PANELS[name].length >= 4);
  }
});

test("queries validate by view, bound select, accept old what-if and canonicalize round trips", () => {
  const cases = [
    ["insights", "range=7d&project=web&whatif=p%2Fm&runs=week"],
    ["insights", "whatif=p%2Fm&flow=fix"],
    ["insights-capacity", "range=24h"],
    ["insights", "range=90d"],
    ["insights", "range=24h"],
    ["insights-breakdown", "range=90d"],
    ["insights-budget-split", "range=mtd&project=web"],
    ["insights-breakdown", "whatif=p%2Fm&flow=fix"],
  ];
  for (const [name, search] of cases) {
    const got = parsePageQuery(name, new URLSearchParams(search));
    assert.ok(got.query, `${name}: ${got.refusal}`);
    assert.deepEqual(
      parsePageQuery(
        name,
        new URLSearchParams(pageQueryString(name, got.query)),
      ),
      got,
    );
  }
  for (const [name, search] of [
    ["insights", "range=12h"],
    ["insights-capacity", "project=web"],
    ["insights-breakdown", "select=3"],
    ["insights-breakdown", "view=list"],
    ["insights-breakdown", "whatif=p%2Fm"],
    ["insights", "runs=month"],
    ["insights", "project=../../private"],
  ])
    assert.ok(
      parsePageQuery(name, new URLSearchParams(search)).refusal,
      search,
    );
});

test("loads pass role/project/view boundaries and windowed run-set what-if without flow", async () => {
  const calls = [];
  const deps = {
    now: () => NOW,
    // The load's deadline rides beside the boundaries (issue #1073): a function, held apart from them here.
    insights: async (window, { within, ...opts }) => (assert.equal(typeof within, "function"), calls.push([window, opts]), {}),
    whatIf: async (q) => (calls.push(q), {}),
    fleet: {},
  };
  await loadPageData(
    "insights",
    { range: "7d", project: "web", paths: "full", whatif: "p/m", runs: "week" },
    deps,
    { role: "viewer" },
  );
  assert.deepEqual(calls[0], [
    "7d",
    { view: "spend", fullPaths: false, project: "web", role: "viewer" },
  ]);
  assert.deepEqual(calls[1], {
    model: "p/m",
    flow: null,
    range: "7d",
    project: "web",
    runs: "week",
  });
  calls.length = 0;
  await loadPageData(
    "insights-budget-split",
    { range: "mtd", paths: "full" },
    deps,
    { role: "operator" },
  );
  assert.deepEqual(calls[0], [
    "mtd",
    { view: "budget-split", fullPaths: true, project: null, role: "operator" },
  ]);
});

test("tab links retain only destination-supported filters, the window among them", () => {
  const text = String(
    spendTabs(
      view({
        page: "insights-capacity",
        query: { range: "24h", project: "web", paths: "full" },
      }),
    ),
  );
  assert.match(
    text,
    /href="\/spend\?range=24h&amp;project=web&amp;paths=full"/,
  );
  assert.match(text, /href="\/spend\/capacity\?range=24h&amp;paths=full"/);
});

test("every link from every Spend fixture reaches a page whose query parser accepts it", async () => {
  let checked = 0;
  for (const [shot, draw] of Object.entries(SPEND_DRAW)) {
    const output = await draw();
    const text = String(output.html ?? output);
    for (const match of text.matchAll(/<a\b[^>]*href="([^"#]+)"/g)) {
      const href = match[1].replaceAll("&amp;", "&");
      if (!href.startsWith("/")) continue;
      const url = new URL(href, "http://console.invalid");
      const at = pageOfPath(url.pathname, url.searchParams);
      const name = at?.name ?? at;
      assert.ok(name, `${shot}: ${href} is a console page`);
      const got = parsePageQuery(name, at?.searchParams ?? url.searchParams);
      checked++;
      assert.equal(got.refusal, undefined, `${shot}: ${href}: ${got.refusal}`);
    }
  }
  assert.ok(checked > 100, `${checked} links were actually inspected`);
});

test("a link from Spend to a part of a page, its own or another's, names one that page draws", async () => {
  const golden = (name) => readFileSync(new URL(`./fixtures/console/${name}.operator.html`, import.meta.url), "utf8");
  let checked = 0;
  for (const name of ["insights", "insights-budget-split", "insights-capacity", "insights-breakdown"]) {
    const page = golden(name);
    for (const [, path, id] of page.matchAll(/<a\b[^>]*href="([^"#]*)#([a-z][^"]*)"/g)) {
      const at = path === "" ? name : pageOfPath(path.split("?")[0], new URLSearchParams()).name;
      assert.ok((at === name ? page : golden(at)).includes(` id="${id}"`), `${name}: ${path}#${id}`);
      checked++;
    }
  }
  assert.ok(checked >= 4, `${checked} links`);
});

test("the views and Models are links with one current, and each view offers the scopes it has: Capacity no project, Budget split no range", () => {
  const paths = ["/spend", "/spend/budget-split", "/spend/capacity", "/spend/breakdown", "/spend/models"];
  const projects = [{ id: "web", name: "Web" }, { id: "ops", name: "Operations" }];
  const at = (page) => String(spendTabs(view({ page, query: { range: "7d", project: "web" }, data: { insights: { projects } } })));
  ["insights", "insights-budget-split", "insights-capacity", "insights-breakdown"].forEach((page, i) => {
    const links = [...at(page).matchAll(/<a href="([^"]+)"([^>]*)>/g)].filter((m) => paths.includes(m[1].split("?")[0]) && !/range=(24h|30d|90d|mtd)/.test(m[1]) && !m[1].includes("project=ops"));
    assert.deepEqual([...new Set(links.map((m) => m[1].split("?")[0]))], paths, page);
    assert.ok(links.some((m) => m[1].split("?")[0] === paths[i] && m[2].includes('aria-current="page"')), page);
  });
  const spend = at("insights");
  for (const range of ["24h", "30d", "90d", "mtd"]) assert.ok(spend.includes(`href="/spend?range=${range}&amp;project=web"`), range);
  assert.deepEqual(Object.keys(RANGE_WORDS), ["24h", "7d", "30d", "90d", "mtd"]);
  assert.ok(spend.includes('href="/spend?range=7d&amp;project=ops"') && spend.includes('href="/spend?range=7d"'), "one project, and all of them");
  assert.doesNotMatch(at("insights-capacity"), /project=ops/);
  assert.match(at("insights-budget-split"), /project=ops/);
  assert.doesNotMatch(at("insights-budget-split"), /budget-split\?range=30d/);
});

test("the envelope file's trouble is said in the word of its case, on its card and in its banner, never in the reader's own", async () => {
  // Issue #988: one sentence was said of every case.
  const draw = async (allocation) => { const page = await drawSpend("insights-budget-split", { payload: { ...spendFixture(), allocation } }); return [words(page, "p-wsv-split"), words(page, "p-split-states")]; };
  for (const [envelopeCase, { title, body }] of Object.entries(ENVELOPE_WORDS)) {
    const [card, banner] = await draw({ problem: "the envelope file: a reader's own words", envelopeCase });
    for (const text of [card, banner]) {
      saysAll(text, [title, body]);
      for (const [other, w] of Object.entries(ENVELOPE_WORDS)) if (other !== envelopeCase) assert.ok(!text.includes(w.body), `${envelopeCase}: not ${other}'s words`);
      assert.ok(!text.includes("a reader's own words"));
    }
  }
  assert.ok((await draw({ unset: true, stored: false }))[0].includes(SPLIT_UNSET_TEXT));
  assert.ok((await draw({ problem: "x" }))[0].includes(ENVELOPE_WORDS.refused.title), "a payload that names no case was refused by its reader");
});

test("the envelope and priorities forms hold dollars, the envelope's own bounds and the log's own index; a viewer gets none of them", async () => {
  const page = await drawSpend("insights-budget-split");
  const inputs = (id) => cardDocument(markup(page, id)).nodes.filter((n) => n.tag === "input").map((n) => n.attrs);
  const of = (id, name) => inputs(id).find((a) => a.name === name);
  assert.equal(of("p-envelope", "totalUsd").value, "50");
  assert.equal(of("p-envelope", "floor:web").value, "5");
  assert.equal(of("p-priorities", "validDays").max, "7");
  assert.deepEqual([of("p-priorities", "weight:web").value, of("p-priorities", "weight:web").min, of("p-priorities", "weight:web").max], ["3", "0", "1000"]);
  assert.deepEqual(inputs("p-split-history").filter((a) => a.name === "index").map((a) => a.value), ["1"], "row 2, by the log's own index; not the split in force, a repeat or a plan that was refused");
  const viewer = await drawSpend("insights-budget-split", { role: "viewer" });
  assert.doesNotMatch(viewer, /data-action="(?!theme)/);
});

test("who wrote a split and what became of it have words for everything the worker records", () => {
  assert.deepEqual(Object.keys(SPLIT_WRITER_WORDS).sort(), [...STATE_WRITERS].sort());
  assert.deepEqual(Object.keys(SPLIT_OUTCOME_WORDS).sort(), [...AUDIT_OUTCOMES].sort());
  assert.deepEqual(planTotals({ applied: 2, duplicate: 1, "plan-duplicate": 1, "plan-step": 3, refused: 1 }), { applied: 2, same: 2, refused: 4 });
  assert.deepEqual([planLeft(new Date(NOW + 30 * 3_600_000).toISOString(), NOW), planLeft(new Date(NOW + 80 * 3_600_000).toISOString(), NOW), planLeft(new Date(NOW - 1).toISOString(), NOW), planLeft(null, NOW)], ["30 hours", "4 days", "ended", null]);
});

// The log as the history draws it, newest first, for one split in force.
const history = async (state, log, role = "operator") => {
  const p = spendFixture();
  const page = await drawSpend("insights-budget-split", { role, payload: { ...p, allocation: { ...p.allocation, state: { ...p.allocation.state, ...state }, log } } });
  return cardDocument(markup(page, "p-split-history")).nodes.filter((n) => n.tag === "tr").slice(1).map((n) => { const m = cardDocument(markup(page, "p-split-history")).within(n); return { text: cardText(m), back: /data-action="allocation-revert"/.test(m) }; });
};
test("one row is in force: the applied row of the split's own plan, never a repeat of it, and only an older applied split can be gone back to", async () => {
  const at = (ms) => new Date(NOW - ms).toISOString();
  const [a, b, c] = ["a", "b", "c"].map((x) => x.repeat(16));
  const state = { planId: a, writer: "operator-session", appliedAt: at(2000), weights: { web: 10 } };
  const log = [
    { at: at(1000), planId: a, outcome: "duplicate", writer: "operator-session", weights: { web: 10 } },
    { at: at(2000), planId: a, outcome: "applied", writer: "operator-session", weights: { web: 10 } },
    { at: at(3000), planId: b, outcome: "refused", writer: "operator-session", weights: null },
    { at: at(4000), planId: c, outcome: "applied", writer: "operator-session", weights: { web: 1 } },
  ];
  const rows = await history(state, log);
  assert.deepEqual(rows.map((r) => [r.text.includes("In force"), r.back]), [[false, false], [true, false], [false, false], [false, true]]);
  assert.ok(rows[0].text.includes("The same plan") && rows[2].text.includes("Refused"));
  assert.deepEqual((await history({ ...state, appliedAt: null }, log)).map((r) => r.text.includes("In force")), [false, true, false, false], "a split that does not say when it was applied is its newest applied row, not the repeat above it");
  const viewer = await history(state, log, "viewer");
  assert.deepEqual(viewer.map((r) => r.back), [false, false, false, false]);
  assert.deepEqual(viewer.map((r) => r.text.includes("In force")), [false, true, false, false], "a viewer reads the same history");
});

test("the default weights in force after a plan ended are their own row, whatever plan id the row keeps", async () => {
  const at = "2026-10-08T12:00:00Z", old = "2026-10-07T12:00:00Z";
  const id = "d".repeat(16);
  const rows = await history({ planId: null, appliedAt: at, writer: "expiry", weights: { web: 1 } }, [
    { planId: id, at, writer: "expiry", outcome: "expired", weights: { web: 1 } },
    { planId: id, at: old, writer: "portfolio-job", outcome: "applied", weights: { web: 9 } },
    { planId: id, at: old, writer: "portfolio-job", outcome: "duplicate", weights: { web: 9 } },
  ]);
  assert.deepEqual(rows.map((r) => [r.text.includes("In force"), r.back]), [[true, false], [false, true], [false, false]]);
  const neutral = await history({ planId: null, appliedAt: at, writer: "default", weights: { web: 1 } }, [{ planId: null, at, writer: "default", outcome: "neutral", weights: { web: 1 } }]);
  assert.deepEqual([neutral[0].text.includes("In force"), neutral[0].text.includes("the default weights"), neutral[0].back], [true, true, false]);
});

test("a refusal count that leaves out records of a newer worker says how many", async () => {
  const p = spendFixture();
  const draw = async (counts) => words(await drawSpend("insights-budget-split", { payload: { ...p, allocation: { ...p.allocation, counts: { ...p.allocation.counts, ...counts } } } }), "p-split-counts");
  assert.ok((await draw({ newerSkipped: 2 })).includes("2 records from a newer pi-dispatch not read: the counts leave them out."));
  assert.ok(!(await draw({})).includes("newer pi-dispatch"));
});

test("a long history shows its newest rows and says how many the log keeps; a machine is named only where two wrote", async () => {
  const log = Array.from({ length: HISTORY_ROWS + 5 }, (_, i) => ({ at: new Date(NOW - i * 3_600_000).toISOString(), planId: i.toString(16).padStart(16, "0"), outcome: "applied", writer: "operator-session", weights: { web: i }, host: "one" }));
  const p = spendFixture();
  const page = await drawSpend("insights-budget-split", { payload: { ...p, allocation: { ...p.allocation, log } } });
  const text = words(page, "p-split-history");
  assert.equal(cardDocument(markup(page, "p-split-history")).nodes.filter((n) => n.tag === "tr").length, HISTORY_ROWS + 1);
  saysAll(text, [`The newest ${HISTORY_ROWS} are here`]);
  assert.ok(!text.includes("Machine"));
});

const caps = async (budget, over = {}) => words(await drawSpend("insights", { role: "viewer", payload: { ...spendFixture(), budget, ...over } }), "p-caps");
const day = (over = {}) => ({ ledger: "deployment", name: "deployment", window: "day", counterMicros: 9_000_000, capMicros: 10_000_000, ...over });
test("a dollar cap is full from the moment the reader says the next job no longer fits, and only the whole deployment's jobs have a soft tick", async () => {
  assert.ok((await caps({ dollars: { windows: [day({ full: true })] } })).includes("full, so no new job starts"));
  const open = await caps({ dollars: { windows: [day()] } });
  assert.ok(open.includes("$9.00 / $10.00") && !open.includes("full, so"));
  for (const [reserved, said] of [[10, "full, so no new job starts"], [8, "over 80%, so no new job starts"], [7, "new starts stop at 80%"]]) {
    const html = await drawSpend("insights", { role: "viewer", payload: { ...spendFixture(), budget: { day: { reserved, cap: 10 }, softHoldPct: 80, scoped: [{ scope: "project:web", day: { used: 8, cap: 10 } }], dollars: { windows: [day()] } } } });
    const text = words(html, "p-caps");
    assert.ok(text.includes(said), `${reserved}: ${text}`);
    assert.ok(text.includes("web its own jobs, today 8 / 10"), "the same count under a project's own limit is open");
    assert.equal((markup(html, "p-caps").match(/class="meter__hold"|<line\b/g) ?? []).length, 1, "one tick, on the whole deployment's jobs");
  }
  assert.ok((await caps({ day: { reserved: null, cap: 10 }, softHoldPct: 80 })).includes("not known / 10"), "a count nobody read is not 0");
});

test("a cap that could not be read says why, by its cause, in this console's words", async () => {
  for (const [budget, says] of [
    [{ dollars: { invalid: ["private-error-marker"] } }, "A dollar cap in the settings does not parse. An amount that is not known is not zero."],
    [{ dollars: { countersUnreachable: "private-error-marker" } }, "The counters could not be read. An amount that is not known is not zero."],
    [{ scopedInvalid: "private-error-marker" }, "The limits file does not load. An amount that is not known is not zero."],
    [{ settingsInvalid: true, settingsCase: "refused" }, "The settings file does not load. An amount that is not known is not zero."],
    [{ settingsInvalid: true, settingsCase: "unreadable" }, "The settings file could not be read. An amount that is not known is not zero."],
    [{ unreachable: "private-error-marker", scopedInvalid: "x" }, "The counters could not be read, and the limits file does not load. An amount that is not known is not zero."],
  ]) {
    const text = await caps(budget);
    assert.ok(text.includes(says), `${JSON.stringify(budget)}: ${text}`);
    assert.ok(!text.includes("private-error-marker") && text.includes("No cap can be drawn.") && !text.includes("nothing holds a job back"));
  }
  assert.ok((await caps({})).includes("No cap is set, so nothing holds a job back."));
  assert.ok((await caps(null)).includes("so nothing is said of any cap"));
});

test("a limit counts what is billed: said beside the caps where a plan carried a run, and not where none did", async () => {
  // Issue #1008.
  const fleet = await fleetPayload("spend", { role: "viewer" });
  assert.ok(words(await drawSpend("insights", { role: "viewer", payload: fleet }), "p-caps").includes(BILLED_ONLY_TEXT));
  assert.ok(!(await caps({ dollars: { windows: [day()] } })).includes(BILLED_ONLY_TEXT));
  const models = words(await drawSpend("insights", { role: "viewer", payload: fleet }), "p-plan");
  assert.match(models, /claude-sonnet-5-5 row 1 on a plan \d+ \$0\.00 \$\d/, "a plan's run was paid nothing, and has its list price in a column of its own");
  assert.match(models, /qwen3-coder row 2, row 3 paid \d+ \$\d/);
});

// ---- one day's money, through the real summary ------------------------------------------------------------------------------------------------

const moneyRecord = (id, over = {}) => ({ jobId: id, host: "build3", endedAt: new Date(NOW - 1000).toISOString(), outcome: "completed", dollars: { basis: "unreserved", settledMicros: 0 }, ...over });
const paid7 = () => moneyRecord("paid", { tokens: { cost: 7, metered: true }, usage: { models: [{ provider: "paid", model: "model", cost: 7, input: 1, output: 1 }] } });
const today = (records, budget = {}, hosts = []) => {
  const summary = spendSummaryOf({ records, hosts, budget, nowMs: NOW });
  return { ...spendFixture(), projects: [], spend: { ...summary, ...spendChartsOf({ records, sinceMs: NOW - 7 * 86_400_000, nowMs: NOW, jobCapMicros: 10_000_000, heldMicros: summary.today.heldMicros }) }, paid: undefined, paidDays: undefined };
};
const todayWords = async (p) => words(await drawSpend("insights", { role: "viewer", payload: p }), "p-wsp-today");
const window = (counterMicros) => ({ dollars: { windows: [day({ counterMicros, capMicros: 20_000_000 })] } });

test("today says what runs really paid where no dollar window counts them, a floor where one is not known, and not known where none is", async () => {
  assert.match(await todayWords(today([paid7()])), /Paid, in runs that ended \$7\.00 .*Charged to the limits \$0\.00/);
  assert.match(await todayWords(today([paid7(), moneyRecord("unknown")])), /Paid, in runs that ended ~?≥\$7\.00/);
  assert.match(await todayWords(today([moneyRecord("unknown")])), /Paid, in runs that ended not known/);
  assert.match(await todayWords(today([moneyRecord("part", { tokens: { cost: 7, metered: false }, usage: null })], window(2_000_000))), /Paid, in runs that ended ~≥\$7\.00 .*Charged to the limits \$0\.00 In the counter and in neither \$2\.00/);
});

test("what running jobs hold: named machines that do not say it, a part where not every machine answered, and never $0.00 where nothing is known", async () => {
  const base = today([paid7()], window(20_000_000));
  const with_ = (over) => ({ ...base, spend: { ...base.spend, today: { ...base.spend.today, ...over } } });
  const unknown = await todayWords(with_({ heldMicros: null, heldJobs: null, unknownHosts: ["old-host"], reconciliationMismatch: true }));
  saysAll(unknown, ["Held for running jobs, how many is not known not known", "old-host does not say what its jobs hold", "The counter holds less than the runs and what is held"]);
  assert.ok((await todayWords(with_({ hostsReadInPart: true }))).includes(HELD_PART_TEXT));
  assert.doesNotMatch(await todayWords(base), /does not say|holds less|Not every machine/);
});

// Issue #807: a run that reserved at 23:50 UTC and ended at 00:10 has its money in yesterday's counter, so by its end alone it pushed today's remainder below zero all day.
test("a run that reserved before midnight UTC is no mismatch on today's page", async () => {
  const valkeyUrl = "redis://fixture.invalid/0";
  const midnight = Date.parse(`${new Date(NOW).toISOString().slice(0, 10)}T00:00:00Z`);
  const ran = (jobId, from, to, settledMicros) => { const w = deploymentWindowsAt(from); return { jobId, host: "build3", startedAt: new Date(from).toISOString(), endedAt: new Date(to).toISOString(), outcome: "completed", tokens: { cost: settledMicros / 1e6, metered: true }, dollars: { reservedMicros: 5_000_000, settledMicros, basis: "metered", reservedIn: { day: w.day.bucket, week: w.week.bucket, month: w.month.bucket, valkey: valkeyEndpointTag(valkeyUrl) } } }; };
  const records = [ran("crossing", midnight - 600_000, midnight + 600_000, 3_000_000), ran("morning", midnight + 9 * 3_600_000, midnight + 10 * 3_600_000, 1_000_000)];
  const p = await assembleInsightsView({ valkeyUrl }, "7d", {
    nowMs: NOW, pricing: { listPricedModels: () => [], piAiVersion: () => "test", getPricedModel: () => null, isZeroRated: () => false }, envFn: () => ({}),
    reads: { projects: () => ({ projects: [] }), costs: () => ({ fold: null, records }), budget: async () => window(1_000_000), hosts: async () => ({ hosts: [] }), scan: () => records, subscriptions: () => ({ subscriptions: [] }), settings: () => ({ overlay: {} }) },
  });
  const text = await todayWords(p);
  saysAll(text, ["Charged to the limits $1.00", "In the counter and in neither $0.00"]);
  assert.ok(!text.includes("holds less"));
});

// ---- what a snapshot gave, and plans ---------------------------------------------------------------------------------------------------------------

test("issue #1318: a project's row says its lanes, an item's cost and what one merged change cost as the snapshot gave them, and not known with why where it gave none", async () => {
  const { ITEM_COST_NULL_WHYS, ROADMAP_NULL_WHYS, OUTCOMES_30D_NULL_WHYS } = await import("@edgehero/pi-dispatch/portfolio-evidence");
  const roadmap = { mode: "keep", now: 3, next: 5, later: 11, notPlanned: 2, waiting: 1, blocked: 2, openPullRequests: 2, done14d: 6 };
  const itemCost = { items: 17, medianMicros: 610000, p80Micros: 1400000, medianDays: 2, p80Days: 6, complete: true };
  const row = async (project) => { const p = spendFixture(); const page = await drawSpend("insights-budget-split", { role: "viewer", query: "project=web", payload: { ...p, allocation: { ...p.allocation, snapshot: { at: p.allocation.snapshot.at, projects: { web: project } } } } }); return cardText(cardDocument(markup(page, "p-wsv-split")).within(cardDocument(markup(page, "p-wsv-split")).nodes.filter((n) => n.tag === "tr")[1])); };
  saysAll(await row({ roadmap, itemCost }), ["3 now, 5 next", "$0.61 median, $1.40 p80"]);
  assert.ok((await row({ roadmap, itemCost: { ...itemCost, complete: false } })).includes("in part"));
  const none = await row({ roadmap: null, roadmapWhy: "none", itemCost: null, itemCostWhy: "unread", outcomes30d: null, outcomes30dWhy: "not-started" });
  saysAll(none, ["not known no update yet", "not known not read", "not known no run's work followed yet"]);
  const newer = await row({ roadmap: null, roadmapWhy: "constructor", itemCost: null, itemCostWhy: "a word from a newer worker" });
  assert.ok(!newer.includes("constructor") && !newer.includes("newer worker"), "a word this console does not know is not drawn");
  for (const why of [...new Set([...ROADMAP_NULL_WHYS, ...ITEM_COST_NULL_WHYS, ...OUTCOMES_30D_NULL_WHYS])].filter((w) => w !== "not-a-project")) assert.ok(Object.hasOwn(SPLIT_EVIDENCE_WHY_WORDS, why), why);
});

test("what one merged change cost says how many had no known cost, and is no floor of theirs", () => {
  const d = { state: "ready", merged: 5, priced: 4, costUnknown: 1, costPerMergedMicros: 1_300_000, costInPart: false };
  assert.equal(perMergedText(d), "$1.30 each, 1 of 5 with no known cost");
  assert.equal(perMergedText({ ...d, priced: 5, costUnknown: 0 }), "$1.30 each");
  assert.equal(perMergedText({ ...d, costInPart: true }), "$1.30 each, in part, 1 of 5 with no known cost", "runs of the range are missing");
  assert.equal(perMergedText({ ...d, priced: 0, costUnknown: 5, costPerMergedMicros: null }), "cost not known");
  const block = { merged: 5, costPerMergedMicros: 1_300_000, complete: true };
  assert.equal(evidenceCells({ outcomes30d: block }).each, "$1.30");
  assert.deepEqual([evidenceCells({ outcomes30d: { ...block, complete: false } }).merged, evidenceCells({ outcomes30d: { ...block, complete: false } }).each], ["≥5", "$1.30, in part"]);
});

test("a day before the outcomes begin reads as not followed yet, in the chart and in the list, on Spend and on Breakdown", async () => {
  const records = fleetRecords();
  const d = fleetDelivered(records);
  const delivered = { ...d, coverage: { ...d.coverage, fromMs: NOW - 3 * 86_400_000 } };
  for (const [page, name, id] of [["insights", "spend", "p-wsp-days"], ["insights-breakdown", "breakdown", "p-daily"]]) {
    const text = words(await drawSpend(page, { payload: await fleetPayload(name, { records, delivered }) }), id);
    saysAll(text, ["2 Oct not known", "merges not followed yet", "2 merged"]);
    assert.ok(!/(1|2|3|4) Oct 0 merged/.test(text), text);
    assert.ok(!words(await drawSpend(page, { payload: await fleetPayload(name, { records }) }), id).includes("not followed"));
  }
  saysAll(words(await drawSpend("insights", { payload: await fleetPayload("spend", { records, delivered }) }), "p-wsp-top"), ["What runs delivered is followed since 5 Oct"]);
  saysAll(words(await drawSpend("insights-breakdown", { payload: await fleetPayload("breakdown", { records, delivered }) }), "p-daily"), ["What runs delivered is followed since 5 Oct"]);
});

test("Breakdown's days have the deployment's daily cap over them, a project's days none, and a cap nobody could read is said", async () => {
  const drawn = async (o) => words(await drawSpend("insights-breakdown", { payload: await fleetPayload("breakdown", o) }), "p-daily");
  assert.ok((await drawn({})).includes("day cap $25.00"));
  assert.ok(!(await drawn({ project: "web" })).includes("day cap"));
  assert.ok((await drawn({ over: { settings: () => ({ overlay: { dailyCostUsd: "7.5" } }) } })).includes("day cap $7.50"), "the settings file is over the environment");
  for (const settings of [() => ({ invalid: "torn" }), () => ({ overlay: { dailyCostUsd: "much" } })]) saysAll(await drawn({ over: { settings } }), ["The daily cap could not be read, so it is not drawn."]);
});

test("what the page says the metrics file holds is what the file holds: every metric it can print, and none it cannot", () => {
  const printed = metricsOf({ nowMs: NOW, hosts: [], read: { records: [], mirrorState: "off", mirror: null, localAbsent: null, coverage: { local: { fromMs: 0 }, mirror: null, localHosts: [], skipped: 0, newerSkipped: 0 } } }).metrics.map((m) => m.name.replace(/^pidispatch_/, ""));
  assert.ok(printed.length > 10);
  // The page says the last one in a sentence of its own.
  assert.deepEqual([...METRICS_HELD.flatMap(([, , names]) => names), "evidence_complete"].sort(), [...printed].sort());
});

test("what each project got for its money stands right under the first chart", () => {
  const [top, missing, first, next] = SPEND_LAYOUTS.insights;
  assert.deepEqual([top, missing, first.items[0].items, next], ["p-wsp-top", "p-wsp-missing", ["p-wsp-days"], "p-wsp-projects"]);
});

test("the capacity chart writes its slots and its now above the line, and its hours can be said in the reader's own zone", () => {
  const text = String(capacityHosts(seen(spendFixture())));
  for (const chart of text.split("<svg").slice(1)) {
    const line = Number(/class="cp-slots"[^>]*y1="([\d.]+)"/.exec(chart)[1]);
    for (const cls of ["cp-ll", "cp-ll cp-ll--now"]) assert.ok(Number(new RegExp(`class="${cls}"[^>]* y="(-?[\\d.]+)"`).exec(chart)[1]) <= line - 4, cls);
  }
  const ticks = [...text.matchAll(/<tspan[^>]* data-axis-at="(\d+)" data-axis="(hour|day)">([^<]*)</g)];
  assert.ok(ticks.length > 0 && ticks.every(([, at, form, said]) => form === "day" || new Date(Number(at)).toISOString().slice(11, 16) === said));
  assert.match(String(capacityKey()), /data-axis-zone>The hours under a chart are UTC\./, "what the page says without the script names its zone");
});

test("whether a plan is worth its price: a saving that may be larger, a loss that may be smaller, and no verdict where nothing compares", () => {
  const plan = (kind, usd, floor = false, attributedRuns = 3) => ({ attributedRuns, verdict: { kind, usd: usd === null ? null : { usd, floor } } });
  assert.equal(verdictText(plan("SAVING", 7.5)), "saves $7.50");
  assert.equal(verdictText(plan("SAVING", 7.5, true)), "saves ≥$7.50");
  assert.equal(verdictText(plan("LOSING", 7.5), { short: true }), "costs up to $7.50 more");
  assert.equal(verdictText(plan("WOULD_SAVE", 1)), "would save $1.00");
  assert.equal(verdictText(plan("NO_BASELINE", null)), "nothing to compare with");
  assert.equal(verdictText(plan("SAVING", 1, false, 0)), "no run on it in this range");
  assert.equal(verdictText(plan("SAVING", 1), { currency: "EUR" }), "priced in EUR, so not compared");
});

test("the button that puts a lost counter back is an operator's, names its window, and is behind a fold where nothing was lost", async () => {
  const lost = await fleetPayload("spend", { budget: fleetBudget({ dollars: { windows: [{ ...day(), window: "week", counterMicros: 4_100_000, capMicros: 100_000_000 }] } }) });
  const drawn = markup(await drawSpend("insights", { payload: lost }), "p-caps");
  saysAll(cardText(drawn), ["This week's spend counter was lost", "Valkey holds $4.10", "so the weekly cap lets too much start", "Put it back"]);
  assert.match(drawn, /data-action="dollar-counter-restore"[\s\S]*?name="window" value="week"/);
  assert.ok(!cardText(drawn).includes("If Valkey lost its history"));
  const viewer = markup(await drawSpend("insights", { role: "viewer", payload: lost }), "p-caps");
  assert.ok(cardText(viewer).includes("spend counter was lost") && !viewer.includes("data-action"));
  const readOnly = markup(await drawSpend("insights", { readOnly: true, payload: lost }), "p-caps");
  assert.ok(!readOnly.includes("dollar-counter-restore"));
  const whole = markup(await drawSpend("insights", { payload: fleetPayload() }), "p-caps");
  assert.ok(cardText(whole).includes("If Valkey lost its history") && !cardText(whole).includes("counter was lost"));
});

test("no button that could only refuse: with an always-on automation's day hold the page says why and names the way by hand", async () => {
  const lost = (holders) => fleetPayload("spend", { budget: fleetBudget({ dollars: { windows: [{ ...day(), window: "week", counterMicros: 4_100_000, capMicros: 100_000_000 }, day()] } }), over: { holders: () => holders } });
  const caps = async (holders, over = {}) => markup(await drawSpend("insights", { ...over, payload: lost(holders) }), "p-caps");
  const one = await caps([{ name: "vera", worker: "mini1" }]);
  assert.ok(!one.includes("dollar-counter-restore"), "neither beside the lost counter nor under the fold");
  const why = "This page cannot put it back: vera on mini1 is always on and pays from the same counter, and no run record says how much. Lower the cap until it resets, or raise the counter by hand, as docs/costs.md says under When a counter resets.";
  assert.equal(cardText(one).split(why).length - 1, 2, "beside the lost counter and under the fold");
  assert.ok(cardText(await caps([{ name: "vera", worker: "mini1" }, { name: "otto", worker: "build3" }])).includes("vera on mini1 and 1 more are always on and pay from the same counter"));
  // None, and a triggers file that did not read: the button is there, and its own preview judges.
  for (const holders of [[], null]) assert.match(await caps(holders), /data-action="dollar-counter-restore"/);
  assert.ok(!cardText(await caps([{ name: "vera", worker: "mini1" }], { role: "viewer" })).includes("vera"), "a viewer has no button and no automation's name");
  assert.equal((await fleetPayload("spend", { role: "viewer", over: { holders: () => [{ name: "vera", worker: "mini1" }] } })).restoreHeldBy, undefined, "nor does its data hold one");
});

test("a split that is stored can be removed whatever else is true, and is never said not to be there", async () => {
  const live = spendFixture().allocation;
  const draw = async (allocation, { state = "off", ...over } = {}) => {
    const page = await drawSpend("insights-budget-split", { ...over, payload: { ...spendFixture(), allocation, manager: { ...(state === "on" ? { index: 2, id: "portfolio-manager", pattern: "0 6 * * 1", tz: "UTC" } : {}), state } } });
    return { said: words(page, "p-wsv-split"), remove: markup(page, "p-wsv-manager").includes('data-action="split-remove"') };
  };
  for (const state of ["on", "off", "unread"]) for (const allocation of [live, { unset: true, stored: true }, { problem: "x", envelopeCase: "absent", stored: true }, { ...live, state: null, stateProblem: "newer" }, { ...live, state: null, stored: true }]) {
    const got = await draw(allocation, { state });
    assert.equal(got.remove, true, `manager ${state}: ${JSON.stringify(allocation).slice(0, 60)}`);
    assert.ok(!got.said.includes("there is no split"), got.said);
  }
  assert.ok((await draw({ unset: true, stored: true })).said.includes(SPLIT_KEPT_TEXT));
  const history = async (allocation) => words(await drawSpend("insights-budget-split", { payload: { ...spendFixture(), allocation } }), "p-split-history");
  assert.ok((await history({ ...live, log: [] })).includes("No plan was written yet."));
  assert.ok(!(await history({ unset: true, stored: true })).includes("No plan was written"), "a log nobody read is not an empty one");
  // None stored: nothing to remove. Not read: not known, and no button.
  assert.deepEqual([(await draw({ unset: true, stored: false })).remove, (await draw({ ...live, state: null, stored: false }, { state: "on" })).remove], [false, false]);
  const unread = await draw({ unset: true, stored: null });
  assert.ok(unread.said.includes(SPLIT_KEPT_UNREAD_TEXT) && !unread.remove);
  assert.equal((await draw(live, { role: "viewer" })).remove, false);
});

const seen = (payload, over = {}) => ({ role: "viewer", query: {}, now: payload.nowMs, data: { insights: payload }, ...over });
test("each machine's chart draws its average, its most at once, its slots and the time nobody knows, and names no venue that is not one", () => {
  const p = spendFixture();
  p.capacity.hosts[0].venues = ["docker", "podman", "<script>bad-venue</script>"];
  const text = String(capacityHosts(seen(p)));
  saysAll(text.toLowerCase(), ["docker", "podman"]);
  assert.doesNotMatch(text, /bad-venue/);
  const bars = [...text.matchAll(/<rect class="cp-bar"[^>]*height="([0-9.]+)"/g)];
  assert.ok(bars.length > 0 && bars.every((bar) => Number(bar[1]) > 0));
  for (const mark of ["cp-peak", "cp-slots", "cp-base"]) assert.ok(text.includes(`class="${mark}"`), mark);
  p.capacity.hosts[0].buckets[0].coveredMs = 0;
  p.capacity.hosts[0].truncated = true;
  const cut = String(capacityHosts(seen(p)));
  assert.match(cut, /no data, neither busy nor idle<\/title><rect class="cp-nd-bg"[^>]*><\/rect><line class="cp-hatch"/);
  assert.match(cut, /Its history is cut/);
  assert.match(cut, /<title>[^<]*: average [^<]*, at most \d+ jobs?/);
  assert.doesNotMatch(cut, /<title>[^<]*<(?!\/title>)/, "a title holds words alone");
  const key = String(capacityKey());
  for (const mark of ["cp-bar", "cp-peak", "cp-slots", "cp-hatch", "cp-base"]) assert.ok(key.includes(`class="${mark}"`), `the key says ${mark}`);
});

test("a capacity chart is drawn against the instant its report was put together at, never the page's later one (#1073)", () => {
  const p = spendFixture();
  assert.ok(p.capacity.window.toMs <= p.nowMs);
  const at = String(capacityHosts(seen(p)));
  assert.equal(String(capacityHosts(seen(p, { now: p.nowMs + 25_000 }))), at, "a kept report drawn 25 s later is the same chart");
  const { nowMs, ...older } = p;
  assert.notEqual(String(capacityHosts(seen(p, { now: nowMs + 25_000, data: { insights: older } }))), at, "one with no instant of its own takes the page's");
});

test("what the capacity report counts is each its own number, and one it does not say is not known", () => {
  const p = spendFixture();
  p.capacity.coverageCounts = { used: 37, refusedBeforeSlot: 11, retried: 5, withoutSize: 3, running: 2, liveNotCounted: null };
  const text = String(capacityCoverage(seen(p)));
  for (const [label, value] of [["Runs counted", "37"], ["Refused before a slot", "11"], ["Retried", "5"], ["Without a size", "3"], ["Running now", "2"], ["Live runs not counted", "not known"]]) assert.match(text, new RegExp(`<dt>${label}</dt><dd>${value}</dd>`), label);
});

test("a project whose share is not known is not over it, and one over its share is", async () => {
  const drawn = async (web) => {
    const p = spendFixture();
    p.allocation.state.allocations = { ...p.allocation.state.allocations, web };
    p.allocation.spend.projects = { web: 1_000_000 };
    return words(await drawSpend("insights-budget-split", { role: "viewer", payload: p }), "p-wsv-split");
  };
  const unknown = await drawn(null);
  assert.doesNotMatch(unknown, /projects? over its share|\bover\b(?! its share)/i);
  assert.match(unknown, /\$1\.00 of not known/);
  assert.match(await drawn(500_000), /1 project over its share/);
});

test("a plan's mark stands at the percent used from which new starts wait, which is what its reserve says", async () => {
  // `quotaReserveBlock` holds a start from `reservePercent` used on, so a reserve of 70 is marked at 70, and 60 used is not at it.
  const drawn = async (reservePercent, usedPercent) => {
    const plans = fleetSubscriptions();
    plans.connections = [{ ...plans.connections[0], reservePercent, quota: { ...plans.connections[0].quota, windows: [{ ...plans.connections[0].quota.windows[0], usedPercent }] } }];
    const bar = /<svg class="pbar tone-([a-z]+)"[^]*?<\/svg>/.exec(markup(await drawSpend("insights", { plans }), "p-wsp-plans"));
    return [bar[1], Number(/class="pbar__hold" x1="([\d.]+)%"/.exec(bar[0])?.[1] ?? NaN)];
  };
  assert.deepEqual([await drawn(70, 60), await drawn(70, 70), await drawn(null, 99)], [["ok", 70], ["attention", 70], ["ok", NaN]]);
});
