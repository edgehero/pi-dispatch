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
import { SPEND_DRAW, drawSpend, recordsUnread, spendFixture } from "./helpers/spend-goldens.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { evidenceCells } from "../src/console/panels/spend-parts.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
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
  const paths = ["/spend", "/spend/breakdown", "/spend/budget-split", "/spend/capacity", "/spend/models"];
  const projects = [{ id: "web", name: "Web" }, { id: "ops", name: "Operations" }];
  const at = (page) => String(spendTabs(view({ page, query: { range: "7d", project: "web" }, data: { insights: { projects } } })));
  ["insights", "insights-breakdown", "insights-budget-split", "insights-capacity"].forEach((page, i) => {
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
  const draw = async (allocation) => { const page = await drawSpend("insights-budget-split", { payload: { ...spendFixture(), allocation } }); return [words(page, "p-wsbs-share"), words(page, "p-wsbs-state")]; };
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
  assert.equal(of("p-wsbs-envall", "totalUsd").value, "50");
  assert.equal(of("p-wsbs-envall", "floor:web").value, "5");
  assert.equal(of("p-wsbs-prio", "validDays").max, "7");
  assert.deepEqual([of("p-wsbs-prio", "weight:web").value, of("p-wsbs-prio", "weight:web").min, of("p-wsbs-prio", "weight:web").max], ["3", "0", "1000"]);
  assert.deepEqual(inputs("p-wsbs-histall").filter((a) => a.name === "index").map((a) => a.value), ["1"], "row 2, by the log's own index; not the split in force, a repeat or a plan that was refused");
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
  return cardDocument(markup(page, "p-wsbs-histall")).nodes.filter((n) => n.tag === "tr").slice(1).map((n) => { const m = cardDocument(markup(page, "p-wsbs-histall")).within(n); return { text: cardText(m), back: /data-action="allocation-revert"/.test(m) }; });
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
  const draw = async (counts) => words(await drawSpend("insights-budget-split", { payload: { ...p, allocation: { ...p.allocation, counts: { ...p.allocation.counts, ...counts } } } }), "p-wsbs-counts");
  assert.ok((await draw({ newerSkipped: 2 })).includes("2 records from a newer pi-dispatch not read: the counts leave them out."));
  assert.ok(!(await draw({})).includes("newer pi-dispatch"));
});

test("a long history shows its newest rows and says how many the log keeps; a machine is named only where two wrote", async () => {
  const log = Array.from({ length: HISTORY_ROWS + 5 }, (_, i) => ({ at: new Date(NOW - i * 3_600_000).toISOString(), planId: i.toString(16).padStart(16, "0"), outcome: "applied", writer: "operator-session", weights: { web: i }, host: "one" }));
  const p = spendFixture();
  const page = await drawSpend("insights-budget-split", { payload: { ...p, allocation: { ...p.allocation, log } } });
  const text = words(page, "p-wsbs-histall");
  assert.equal(cardDocument(markup(page, "p-wsbs-histall")).nodes.filter((n) => n.tag === "tr").length, HISTORY_ROWS + 1);
  saysAll(text, [`The newest ${HISTORY_ROWS} are here`]);
  assert.ok(!text.includes("Machine"));
});

const caps = async (budget, over = {}) => words(await drawSpend("insights", { role: "viewer", payload: { ...spendFixture(), budget, ...over } }), "p-wspc-caps");
const day = (over = {}) => ({ ledger: "deployment", name: "deployment", window: "day", counterMicros: 9_000_000, capMicros: 10_000_000, ...over });
test("a dollar cap is full from the moment the reader says the next job no longer fits, and only the whole deployment's jobs have a soft tick", async () => {
  assert.ok((await caps({ dollars: { windows: [day({ full: true })] } })).includes("full, so no new job starts"));
  const open = await caps({ dollars: { windows: [day()] } });
  assert.ok(open.includes("$9.00 / $10.00") && !open.includes("full, so"));
  for (const [reserved, said] of [[10, "full, so no new job starts"], [8, "over 80%, so no new job starts"], [7, "new starts stop at 80%"]]) {
    const html = await drawSpend("insights", { role: "viewer", payload: { ...spendFixture(), budget: { day: { reserved, cap: 10 }, softHoldPct: 80, scoped: [{ scope: "project:web", day: { used: 8, cap: 10 } }], dollars: { windows: [day()] } } } });
    const text = words(html, "p-wspc-caps");
    assert.ok(text.includes(said), `${reserved}: ${text}`);
    assert.ok(text.includes("web its own jobs, today 8 / 10"), "the same count under a project's own limit is open");
    assert.equal((markup(html, "p-wspc-caps").match(/class="meter__hold"|<line\b/g) ?? []).length, 1, "one tick, on the whole deployment's jobs");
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
  assert.ok(words(await drawSpend("insights", { role: "viewer", payload: fleet }), "p-wspc-caps").includes(BILLED_ONLY_TEXT));
  assert.ok(!(await caps({ dollars: { windows: [day()] } })).includes(BILLED_ONLY_TEXT));
  const models = words(await drawSpend("insights", { role: "viewer", payload: fleet }), "p-wspc-planrows");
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
const todayWords = async (p) => words(await drawSpend("insights", { role: "viewer", payload: p }), "p-wspc-today");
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
  const row = async (project) => { const p = spendFixture(); const page = await drawSpend("insights-budget-split", { role: "viewer", query: "project=web", payload: { ...p, allocation: { ...p.allocation, snapshot: { at: p.allocation.snapshot.at, projects: { web: project } } } } }); return cardText(cardDocument(markup(page, "p-wsbs-table")).within(cardDocument(markup(page, "p-wsbs-table")).nodes.filter((n) => n.tag === "tr")[1])); };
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

test("a day before the outcomes begin reads as not known, in the chart and in the list, on Spend and on Breakdown", async () => {
  const records = fleetRecords();
  const d = fleetDelivered(records);
  const delivered = { ...d, coverage: { ...d.coverage, fromMs: NOW - 3 * 86_400_000 } };
  for (const [page, name, id] of [["insights", "spend", "p-wspc-each"], ["insights-breakdown", "breakdown", "p-wsbk-daily"]]) {
    const text = words(await drawSpend(page, { payload: await fleetPayload(name, { records, delivered }) }), id);
    saysAll(text, ["2 Oct not known", "merges not known", "2 merged"]);
    assert.ok(!/(1|2|3|4) Oct 0 merged/.test(text), text);
    assert.ok(!words(await drawSpend(page, { payload: await fleetPayload(name, { records }) }), id).includes("merges not known"));
  }
  saysAll(words(await drawSpend("insights", { payload: await fleetPayload("spend", { records, delivered }) }), "p-wspc-each"), ["What runs delivered is followed since 5 Oct"]);
  saysAll(words(await drawSpend("insights-breakdown", { payload: await fleetPayload("breakdown", { records, delivered }) }), "p-wsbk-daily"), ["What runs delivered is followed since 5 Oct"]);
});

test("Breakdown's days have the deployment's daily cap over them, a project's days none, and a cap nobody could read is said", async () => {
  const drawn = async (o) => words(await drawSpend("insights-breakdown", { payload: await fleetPayload("breakdown", o) }), "p-wsbk-daily");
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
  // Issue #1716: the days, and where the money went under them with what merged, before the limits; the rest one line away.
  const [state, two, plans, rest, parts] = SPEND_LAYOUTS.insights[0].items;
  assert.deepEqual([state, two.items[0].items, two.items[1].items, plans, rest, parts.cls], ["p-wspc-state", ["p-wspc-days", "p-wspc-where"], ["p-wspc-limits", "p-wspc-if"], "p-wspc-plans", "p-wspc-rest", "rg-part"]);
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

test("the button that puts a lost counter back is an operator's, names its window, stands on top, and is behind a line where nothing was lost", async () => {
  const lost = await fleetPayload("spend", { budget: fleetBudget({ dollars: { windows: [{ ...day(), window: "week", counterMicros: 4_100_000, capMicros: 100_000_000 }] } }) });
  const page = await drawSpend("insights", { payload: lost }), drawn = markup(page, "p-wspc-state");
  saysAll(cardText(drawn), ["This week's spend counter was lost", "Valkey holds $4.10", "so the weekly cap lets too much start", "Put it back"]);
  assert.match(drawn, /data-action="dollar-counter-restore"[\s\S]*?name="window" value="week"/);
  const viewer = await drawSpend("insights", { role: "viewer", payload: lost });
  assert.ok(words(viewer, "p-wspc-state").includes("spend counter was lost") && !viewer.includes("dollar-counter-restore"));
  assert.ok(!(await drawSpend("insights", { readOnly: true, payload: lost })).includes("dollar-counter-restore"));
  const whole = await drawSpend("insights", { payload: fleetPayload() });
  assert.ok(!words(whole, "p-wspc-state").includes("counter was lost"));
  assert.match(markup(whole, "p-wspc-restore"), /data-action="dollar-counter-restore"/);
  assert.match(markup(whole, "p-wspc-rest"), /href="#p-wspc-restore"/, "a line of the page opens it");
});

test("counters that were lost together are one banner: a button for each, by its name, and one reason where the page cannot put them back", async () => {
  const windows = [day({ counterMicros: 1 }), { ...day(), window: "week", counterMicros: 4_100_000, capMicros: 100_000_000 }, { ...day(), window: "month", counterMicros: 5_200_000, capMicros: 400_000_000 }];
  const lost = (over) => fleetPayload("spend", { budget: fleetBudget({ dollars: { windows } }), ...over });
  const state = async (over = {}, given = {}) => markup(await drawSpend("insights", { ...given, payload: lost(over) }), "p-wspc-state");
  const one = await state();
  assert.equal(one.match(/class="banner[ "]/g).length, 1); saysAll(cardText(one), ["3 spend counters were lost", "their caps let too much start", "In numbers", "Put today's back", "Put this week's back", "Put this month's back"]);
  assert.deepEqual([...one.matchAll(/name="window" value="([a-z]+)"/g)].map((m) => m[1]), ["day", "week", "month"]);
  const held = await state({ over: { holders: () => [{ name: "vera", worker: "mini1" }] } });
  assert.ok(cardText(held).includes("This page cannot put them back: vera on mini1 is always on."));
  assert.doesNotMatch(cardText(held), /Lower the caps/, "what to do stands behind its line");
  const behind = words(await drawSpend("insights", { payload: lost({ over: { holders: () => [{ name: "vera", worker: "mini1" }] } }) }), "p-wspc-each");
  assert.match(behind, /vera on mini1 is always on and pays from them without a record\..*Lower the caps until they reset, or raise the counters by hand/); assert.doesNotMatch(behind, /Lower the cap until/);
  for (const quiet of [held, await state({}, { role: "viewer" })]) assert.doesNotMatch(quiet, /dollar-counter-restore|banner__act/, "no button, and no empty row for one");
});

test("what a plans file that does not load does to a sum is said once in the numbers", async () => {
  const said = words(await drawSpend("insights", { payload: { ...(await fleetPayload()), plansUnread: true } }), "p-wspc-each");
  assert.equal(said.match(/The plans file does not load/g)?.length, 1, said);
});

test("no button that could only refuse: with an always-on automation's day hold the page says why and names the way by hand", async () => {
  const lost = (holders) => fleetPayload("spend", { budget: fleetBudget({ dollars: { windows: [{ ...day(), window: "week", counterMicros: 4_100_000, capMicros: 100_000_000 }, day()] } }), over: { holders: () => holders } });
  const draw = async (holders, over = {}) => drawSpend("insights", { ...over, payload: lost(holders) });
  const one = await draw([{ name: "vera", worker: "mini1" }]);
  assert.ok(!one.includes("dollar-counter-restore"), "neither beside the lost counter nor behind its line");
  const why = "This page cannot put it back: vera on mini1 is always on and pays from it without a record. Lower the cap until it resets, or raise the counter by hand, as docs/costs.md says under When a counter resets.";
  for (const id of ["p-wspc-each", "p-wspc-restore"]) assert.ok(words(one, id).includes(why), `${id}: ${words(one, id)}`);
  // The first screen names who it is, and its line opens the rest.
  const top = markup(one, "p-wspc-state"); assert.match(cardText(top), /This page cannot put it back: vera on mini1 is always on\. ?What to do/); assert.match(top, /href="#p-wspc-each"/);
  const worst = await drawSpend("insights", { payload: { ...(await lost([{ name: "vera", worker: "mini1" }, { name: "otto", worker: "build3" }])), plansUnread: true, projectsUnreadable: true } });
  assert.ok(words(worst, "p-wspc-state").split(" ").length <= 65, `short, whatever is wrong with it: ${words(worst, "p-wspc-state")}`);
  assert.ok(words(await draw([{ name: "vera", worker: "mini1" }, { name: "otto", worker: "build3" }]), "p-wspc-each").includes("vera on mini1 and 1 more are always on and pay from it"));
  // None, and a triggers file that did not read: the button is there, and its own preview judges.
  for (const holders of [[], null]) assert.match(await draw(holders), /data-action="dollar-counter-restore"/);
  assert.ok(!/\bvera\b/.test(cardText(await draw([{ name: "vera", worker: "mini1" }], { role: "viewer" }))), "a viewer has no button and no automation's name");
  assert.equal((await fleetPayload("spend", { role: "viewer", over: { holders: () => [{ name: "vera", worker: "mini1" }] } })).restoreHeldBy, undefined, "nor does its data hold one");
});

test("a split that is stored can be removed whatever else is true, and is never said not to be there", async () => {
  const live = spendFixture().allocation;
  const draw = async (allocation, { state = "off", ...over } = {}) => {
    const page = await drawSpend("insights-budget-split", { ...over, payload: { ...spendFixture(), allocation, manager: { ...(state === "on" ? { index: 2, id: "portfolio-manager", pattern: "0 6 * * 1", tz: "UTC" } : {}), state } } });
    return { said: words(page, "p-wsbs-share"), remove: ["p-wsbs-manager", "p-wsbs-on"].some((id) => markup(page, id).includes('data-action="split-remove"')) };
  };
  for (const state of ["on", "off", "unread"]) for (const allocation of [live, { unset: true, stored: true }, { problem: "x", envelopeCase: "absent", stored: true }, { ...live, state: null, stateProblem: "newer" }, { ...live, state: null, stored: true }]) {
    const got = await draw(allocation, { state });
    assert.equal(got.remove, true, `manager ${state}: ${JSON.stringify(allocation).slice(0, 60)}`);
    assert.ok(!got.said.includes("there is no split"), got.said);
  }
  assert.ok((await draw({ unset: true, stored: true })).said.includes(SPLIT_KEPT_TEXT));
  const history = async (allocation) => words(await drawSpend("insights-budget-split", { payload: { ...spendFixture(), allocation } }), "p-wsbs-histall");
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
    return words(await drawSpend("insights-budget-split", { role: "viewer", payload: p }), "p-wsbs-table");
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
    plans.connections = [{ ...plans.connections[0], reservePercent, quota: { ...plans.connections[0].quota, observedAt: NOW - 60_000, windows: [{ ...plans.connections[0].quota.windows[0], usedPercent }] } }];
    const bar = /<svg class="pbar tone-([a-z]+)"[^]*?<\/svg>/.exec(markup(await drawSpend("insights", { plans }), "p-wspc-planall"));
    return [bar[1], Number(/class="pbar__hold" x1="([\d.]+)%"/.exec(bar[0])?.[1] ?? NaN)];
  };
  assert.deepEqual([await drawn(70, 60), await drawn(70, 70), await drawn(null, 80)], [["ok", 70], ["ok", 70], ["attention", NaN]], "yellow is from 80% on, whatever is kept back");
});

// ---- what the calm pages say (issue #1716) ------------------------------------------------------------------------------------------

const spendWith = (change, over = {}) => { const p = spendFixture(); change(p); return drawSpend(over.page ?? "insights", { ...over, payload: p }); };
const hrefs = (text) => [...text.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id);

test("where no split is in force, what can still be done has a way on the first screen", async () => {
  const first = async (allocation, over = {}) => markup(await spendWith((p) => { p.allocation = typeof allocation === "function" ? allocation(p.allocation) : allocation; p.manager = { state: "off" }; }, { page: "insights-budget-split", ...over }), "p-wsbs-share");
  const kept = await first({ unset: true, stored: true });
  assert.match(kept, /href="#p-wsbs-manager"[^>]*>(?:<[^>]*>)*Remove the split/);
  const none = await first({ unset: true, stored: false });
  assert.doesNotMatch(none, /Remove the split/); assert.match(none, /The portfolio manager/);
  const broken = await first((a) => ({ ...a, problem: "invalid envelope fields" }));
  assert.ok(hrefs(broken).includes("p-wsbs-manager") && hrefs(broken).includes("p-wsbs-reasons"), broken);
  assert.ok(hrefs(broken).includes("p-wsbs-histall"), "the plans written before are still there");
  assert.deepEqual(hrefs(await first({ unset: true, stored: true }, { role: "viewer" })), [], "a viewer has nothing to do there");
  assert.deepEqual(hrefs(await first((a) => ({ ...a, problem: "invalid envelope fields" }), { role: "viewer" })), ["p-wsbs-histall"], "and reads what was written");
});

test("each part of Spend and Breakdown has a link to it on its page, in every state the page is drawn in", async () => {
  const lost = [];
  for (const [name, draw] of Object.entries(SPEND_DRAW)) {
    const page = String(await draw()), doc = cardDocument(page);
    for (const id of ["p-wspc-planall", "p-wsbk-legend", "p-wsbs-manager", "p-wsbs-on", "p-wsbs-reasons"]) {
      if (!doc.byId.get(id) || cardText(doc.within(doc.byId.get(id))).trim() === "") continue;
      if (!page.includes(`href="#${id}"`)) lost.push(`${name}: ${id}`);
    }
  }
  assert.deepEqual(lost, []);
});

test("every plan and every skill of the range has a row on Breakdown, and what is left out of a card leads there", async () => {
  const page = await spendWith((p) => { const [row] = p.paid.flow; p.paid.flow = Array.from({ length: 9 }, (_, i) => ({ ...row, key: `skill-${i + 1}` })); p.paidDays.skills = p.paid.flow.map(({ key }) => ({ ...p.paidDays.skills[0], key })); }, { page: "insights-breakdown", query: "range=7d&by=skill" });
  const rows = words(page, "p-wsbk-rows");
  for (let i = 1; i <= 9; i++) assert.ok(rows.includes(`skill-${i}`), `skill-${i}: ${rows}`);
  assert.match(rows, /By plan/);
  for (const id of ["p-wsbk-by", "p-wsbk-skill"]) assert.ok(hrefs(markup(page, id)).includes("p-wsbk-rows"), id);
});

test("money nobody could price is not known: never that every run was paid, or that nothing was", async () => {
  const none = (p) => { p.paid.window = { ...p.paid.window, paidMicros: null, paidFloor: true, planRuns: 0, planListMicros: 0, creditRuns: 0 }; p.paid.flow = p.paid.flow.map((r) => ({ ...r, paidMicros: null })); };
  assert.match(words(await spendWith(none), "p-wspc-plans"), /No run was on a plan\. What was paid is not known\./);
  const skills = words(await spendWith(none, { page: "insights-breakdown" }), "p-wsbk-skill");
  assert.match(skills, /No run could be priced, so what each skill paid is not known\./); assert.doesNotMatch(skills, /Nothing was paid/);
  assert.match(words(await spendWith(none), "p-wspc-rest"), /By skill not known/);
  // Some of them: the others paid nothing, or paid something, and neither makes every run a paid one.
  const some = (paidMicros) => (p) => { p.paid.window = { ...p.paid.window, runs: 9, paidMicros, paidFloor: true, paidUnpriced: 1, planRuns: 0, planListMicros: 0, creditRuns: 0 }; if (paidMicros === 0) p.paid.flow = p.paid.flow.map((r) => ({ ...r, paidMicros: 0 })); };
  for (const amount of [0, 4_000_000]) {
    const front = await spendWith(some(amount)), numbers = await spendWith(some(amount), { page: "insights-breakdown" });
    assert.match(words(front, "p-wspc-plans"), /No run was on a plan\./);
    for (const page of [front, numbers]) assert.doesNotMatch(cardText(page), /every run was paid/i, String(amount));
  }
  const zero = await spendWith(some(0), { page: "insights-breakdown" });
  for (const id of ["p-wsbk-skill", "p-wsbk-flowday"]) assert.match(words(zero, id), /1 run could not be priced, and the others paid nothing\./, id);
  const priced = (p) => { some(0)(p); p.paid.window.paidUnpriced = 0; p.paid.window.paidFloor = false; };
  assert.match(words(await spendWith(priced, { page: "insights-breakdown" }), "p-wsbk-skill"), /Nothing was paid in/);
  assert.match(words(await spendWith(priced), "p-wspc-plans"), /Every run was paid\./);
});

test("an amount that is at least so much is never rounded up, and a limit is said as it was set", async () => {
  const { roundPaid, roundUsd } = await import("../src/console/panels/spend-front.mjs");
  assert.deepEqual([{}, { atLeast: true }, { estimated: true }].map((more) => roundPaid({ paidMicros: 12_600_000, ...more })), ["$13", "≥$12", "~$13"], "a row's own amount too");
  assert.deepEqual([12_600_000, 996_000, 999_999, 0, null].map((n) => [roundUsd(n), roundUsd(n, { atLeast: true })]), [["$13", "$12"], ["$1", "$0.99"], ["$1", "$0.99"], ["$0", "$0"], ["not known", "not known"]]);
  const cap = (micros) => spendWith((p) => { const day = p.budget.dollars.windows.find((w) => w.window === "day" && w.ledger === "deployment"); day.capMicros = micros; p.spend.today = { ...p.spend.today, capMicros: micros }; });
  assert.match(words(await cap(12_500_000), "p-wspc-days"), /the limit of a day, \$12\.50/);
  assert.match(words(await cap(25_000_000), "p-wspc-days"), /the limit of a day, \$25(?!\.)/);
});

test("What if says how many paid runs it could not compare, and nothing where it compared them all", async () => {
  const said = async (over) => words(await spendWith((p) => { p.cheapest = { model: "acme/model-1", usd: 1, originalUsd: 4, runs: 3, paidRuns: 3, compared: 1, ...over }; }), "p-wspc-if");
  assert.match(await said({ paidRuns: 5 }), /2 runs could not be compared\./);
  assert.doesNotMatch(await said({}), /could not be compared/);
  assert.match(await said({ usd: 4 }), /No model you use would have done the same 3 paid runs for less than \$4\.00\./);
});

test("with runs missing a plan saves at least and costs at most so much, and Breakdown says that not every run is here", async () => {
  const plan = (kind) => ({ attributedRuns: 3, verdict: { kind, usd: { usd: 4, floor: false } } });
  assert.deepEqual(["SAVING", "LOSING", "WOULD_LOSE"].map((k) => verdictText(plan(k), { short: true })), ["saves ≥$4.00", "costs up to $4.00 more", "would cost up to $4.00 more"]);
  assert.deepEqual(["SAVING", "LOSING"].map((k) => verdictText(plan(k))), ["saves $4.00", "costs $4.00 more"]);
  const short = String(await drawSpend("insights-breakdown", { payload: await fleetPayload("breakdown", { short: true }) }));
  const whole = String(await drawSpend("insights-breakdown", { payload: await fleetPayload("breakdown") }));
  const priced = (over) => (p) => { p.paid.window = { ...p.paid.window, paidUnpriced: 0, paidFloor: false }; p.records = { ...p.records, fromMs: NOW, others: true, ...over }; };
  assert.match(words(await spendWith(priced({ partial: true, short: true }), { page: "insights-breakdown" }), "p-wsbk-note"), /^Not every run is here/);
  const cardOf = async (runsMissing, listFloor) => {
    const p = await fleetPayload("breakdown", runsMissing ? { short: true } : {});
    for (const one of p.fold.plans) Object.assign(one, { hypothetical: false, attributedRuns: 3, verdict: { kind: "LOSING", usd: { usd: 4, floor: false } }, apiEquiv: { ...one.apiEquiv, usd: 96, floor: listFloor } });
    return words(await drawSpend("insights-breakdown", { payload: p }), "p-wsbk-plan");
  };
  assert.match(await cardOf(true, false), / costs up to \$4\.00 more .* would have cost ≥\$96\.00/, "the card itself, not only its words");
  assert.match(await cardOf(false, true), / costs \$4\.00 more .* would have cost ≥\$96\.00/, "a list price that is itself at least so much");
  assert.match(await cardOf(false, false), / costs \$4\.00 more .* would have cost \$96\.00/);
  assert.doesNotMatch(words(whole, "p-wsbk-note"), /Not every run is here/);
  assert.match(words(short, "p-wsbk-plan"), /would have cost ≥\$/); assert.doesNotMatch(words(whole, "p-wsbk-plan"), /≥/);
});

test("today's bar has what running jobs hold on top, in a colour of its own, and says that it is held", async () => {
  const holds = async (micros) => markup(await spendWith((p) => { p.spend.daily = p.spend.daily.map((d) => (d.today ? { ...d, heldMicros: micros } : d)); p.paidDays.days.at(-1).today = true; }), "p-wspc-days"), held = await holds(2_000_000), none = await holds(0);
  assert.match(held, /held for jobs that run now/); assert.match(held, /class="db-h"/);
  const amountOf = (page) => Number(/\$([\d.]+)/.exec([...page.matchAll(/<b>([^<]*)<\/b>/g)].at(-1)[1])[1]);
  assert.ok(Math.abs(amountOf(await holds(20_000_000)) - amountOf(none) - 20) <= 1, "and the amount above the bar has it in it");
  assert.doesNotMatch(none, /held for jobs that run now|class="db-h"/);
});

test("a project without a limit of its own is not drawn against the deployment's", async () => {
  const days = async (project, basis) => markup(await spendWith((p) => { p.project = project; p.spend.today = { ...p.spend.today, basis, capMicros: 5_000_000 }; }, { query: project === null ? "range=7d" : `range=7d&project=${project}` }), "p-wspc-days");
  for (const got of [await days(null, "deployment"), await days("web", "project:web")]) assert.match(got, /class="db-c"/);
  assert.doesNotMatch(await days("web", "deployment"), /class="db-c"|the limit of a day/);
});

test("a limit that stops new work stands first, and a project says when what it merged is not known", async () => {
  const page = await spendWith((p) => { const [first, ...rest] = p.budget.dollars.windows; p.budget.dollars.windows = [first, ...rest.map((w, i) => (i === rest.length - 1 ? { ...w, counterMicros: w.capMicros, full: true } : w))]; });
  assert.match(words(page, "p-wspc-limits").replace(/^Limits (?:Change them|Every limit) /, ""), /^This week since Monday; full, so no new job starts .* Today /);
  assert.match(words(await spendWith((p) => { p.delivered = null; }), "p-wspc-where"), /merged not known/);
  const least = await spendWith((p) => { p.deliveredByProject = Object.fromEntries(p.paid.project.filter((r) => r.key !== null).map((r) => [r.key, { merged: 0, partial: true }])); });
  assert.match(words(least, "p-wspc-where"), /merged not known/, "none found, and not every change was looked at, is not none");
});

test("where not every run is here, no page says that nothing was paid or that every run was", async () => {
  const draw = async (page, short, change) => { const p = await fleetPayload(page === "insights" ? "spend" : "breakdown", short ? { short: true } : {}); change(p); return drawSpend(page, { payload: p }); };
  const none = (p) => { p.paid.window = { ...p.paid.window, paidMicros: 0, paidUnpriced: 0, notPriced: 0, creditRuns: 0 }; for (const by of ["flow", "model", "trigger", "repository", "project"]) p.paid[by] = p.paid[by].map((r) => ({ ...r, paidMicros: 0, paidUnpriced: 0 })); };
  const paidOnly = (p) => { p.paid.window = { ...p.paid.window, planRuns: 0, planListMicros: 0, paidUnpriced: 0, creditRuns: 0 }; };
  assert.match(words(await draw("insights-breakdown", true, none), "p-wsbk-skill"), /Not every run is here, and those that are paid nothing/);
  assert.match(words(await draw("insights-breakdown", false, none), "p-wsbk-skill"), /Nothing was paid in/);
  assert.match(words(await draw("insights", true, none), "p-wspc-rest"), /By skill not known By model not known/);
  assert.match(words(await draw("insights", false, none), "p-wspc-rest"), /By skill nothing paid By model nothing paid/);
  assert.match(words(await draw("insights-breakdown", true, none), "p-wsbk-sums"), /Most not known/);
  assert.match(words(await draw("insights-breakdown", false, none), "p-wsbk-sums"), /Most nothing paid/);
  assert.match(words(await draw("insights", true, paidOnly), "p-wspc-plans"), /No run that is here was on a plan\./);
  assert.match(words(await draw("insights", false, paidOnly), "p-wspc-plans"), /Every run was paid\./);
  assert.match(words(await draw("insights", false, (p) => { paidOnly(p); p.paid.window.creditRuns = 2; }), "p-wspc-plans"), /No run was on a plan\./, "the credit a plan includes paid two of them");
  // Some runs without a price: what the others paid is not all there is.
  assert.match(words(await draw("insights", false, (p) => { none(p); p.paid.window.paidUnpriced = 2; }), "p-wspc-rest"), /By skill not known By model not known/);
  // Nor does a list with nothing in it, or a comparison with nothing to compare, say more than of the runs that are here.
  const nothing = (p) => { paidOnly(p); p.cheapest = null; if (p.spend) p.spend.meteredRangeRuns = 0; for (const by of ["flow", "model", "trigger", "repository", "project"]) p.paid[by] = []; p.paid.plan = []; };
  for (const [page, id, some, all] of [
    ["insights", "p-wspc-if", /No run that is here was paid in the last 24 hours, so there is nothing to compare\./, /No run was paid in the last 24 hours, so/],
    ["insights", "p-wspc-sizes", /No run that is here was paid in the last 7 days\./, /No run was paid in the last 7 days\./],
    ["insights-breakdown", "p-wsbk-rows", /By model No run that is here is from the last 7 days\. By plan No run that is here was on a plan in the last 7 days\. By skill No run that is here is from/, /By model No run in the last 7 days\. By plan No run was on a plan in the last 7 days\. By skill No run in/],
  ]) { assert.match(words(await draw(page, true, nothing), id), some, id); assert.match(words(await draw(page, false, nothing), id), all, id); }
  for (const [by, some, all] of [["plan", /No run that is here was on a plan in/, /No run was on a plan in/], ["model", /No run that is here is from/, /No run in/]]) {
    const at = async (short) => { const p = await fleetPayload("breakdown", short ? { short: true } : {}); nothing(p); return words(await drawSpend("insights-breakdown", { payload: p, query: `range=7d&by=${by}` }), "p-wsbk-by"); };
    assert.match(await at(true), some, by); assert.match(await at(false), all, by);
  }
  // Every sentence of both pages, whoever wrote it: with a run missing somewhere, none says that there was no run at all.
  const flat = /\bNo run in\b|\bNo run was\b|\bNo run could be priced|no run on it in|none in 24 hours|Nothing was paid|nothing paid\b|the others paid nothing/g;
  const planOnly = (p) => { p.paid.window = { ...p.paid.window, paidMicros: 0, paidUnpriced: 0, notPriced: 0, creditRuns: 0, planRuns: p.paid.window.runs }; if (!p.spend) return; p.spend.average = { ...p.spend.average, runs: 0 }; p.spend.daily = []; p.paidDays.days = p.paidDays.days.map((day) => ({ ...day, runs: 1, planRuns: 1, paidMicros: 0, paidUnpriced: 0, paidFloor: false })); };
  const gone = (p) => { nothing(p); p.paid.window = { ...p.paid.window, runs: 0, paidMicros: 0, planRuns: 0, planListMicros: 0, creditRuns: 0 }; p.paid24h = []; };
  // Some runs without a price beside others that paid nothing, and no run with a price at all.
  const somePriced = (p) => { none(p); p.paid.window = { ...p.paid.window, paidUnpriced: 3, notPriced: 3 }; };
  const nonePriced = (p) => { none(p); p.paid.window = { ...p.paid.window, planRuns: 0, planListMicros: 0, paidMicros: null, paidUnpriced: p.paid.window.runs, notPriced: p.paid.window.runs }; for (const by of ["flow", "model", "trigger", "repository", "project"]) p.paid[by] = p.paid[by].map((r) => ({ ...r, paidMicros: null, paidUnpriced: r.runs })); };
  // A run is missing where a machine's runs were not read, and just as much where a newer pi-dispatch wrote its record.
  const missing = { short: [{ short: true }, () => {}], newer: [{}, (p) => { if (p.spend) p.spend.newerSkipped = 3; if (p.fold) p.fold.newerSkipped = 3; }] };
  const states = { none, paidOnly, planOnly, nothing, gone, somePriced, nonePriced };
  for (const page of ["insights", "insights-breakdown"]) for (const [why, [opts, mark]] of Object.entries(missing)) for (const [name, change] of Object.entries(states)) for (const role of ["operator", "viewer", "agent"]) {
    const p = await fleetPayload(page === "insights" ? "spend" : "breakdown", opts); change(p); mark(p);
    assert.deepEqual(cardText(String(await drawSpend(page, { payload: p, role }))).match(flat), null, `${page}, ${why}, ${name}, ${role}`);
  }
  assert.match(words(await draw("insights-breakdown", true, somePriced), "p-wsbk-skill"), /3 runs could not be priced, and the others that are here paid nothing\./);
  assert.match(words(await draw("insights-breakdown", false, somePriced), "p-wsbk-skill"), /3 runs could not be priced, and the others paid nothing\./);
  assert.match(words(await draw("insights", true, nonePriced), "p-wspc-plans"), /No run that is here was on a plan\. What was paid is not known\./);
  // A plan nothing ran on: its price for each run is not "no run" where one may be missing.
  const idle = (p) => { p.fold.plans = p.fold.plans.map((x) => ({ ...x, attributedRuns: 0, amortizedPerRun: null })); };
  assert.match(words(await draw("insights-breakdown", true, idle), "p-wsbk-plans"), /Its price, a run not known/);
  assert.match(words(await draw("insights-breakdown", false, idle), "p-wsbk-plans"), /Its price, a run no run/);
  // The last 24 hours can begin before the range does, as on the first of a month: then the range is whole and they are not.
  const early = (p) => { nothing(p); gone(p); p.records = { ...p.records, short: false, partial: false, fromMs: p.nowMs - 3_600_000 }; p.spend.average = { ...p.spend.average, runs: 0 }; };
  const day = await draw("insights", false, early);
  assert.match(words(day, "p-wspc-if"), /No run that is here was paid in the last 24 hours/);
  assert.match(cardText(String(day)), /none that is here in 24 hours/);
  assert.match(words(day, "p-wspc-sizes"), /No run was paid in the last 7 days\./);
  assert.match(cardText(String(await draw("insights-breakdown", false, gone))), /No run in the last 7 days So there is nothing to break down\./);
  assert.deepEqual([true, false].map((short) => verdictText({ attributedRuns: 0 }, { short })), ["no run that is here was on it", "no run on it in this range"]);
  const agent = words(await drawSpend("insights", { role: "agent" }), "p-wspc-rest");
  assert.match(agent, /Paid and on plans by model/); assert.doesNotMatch(agent, /resets/);
  assert.match(words(await drawSpend("insights"), "p-wspc-rest"), /when each plan resets/);
});

test("a run of a newer pi-dispatch is missing from the range it is in, and from no other", async () => {
  const draw = async (page, { fold = 0, since = 0, records = {} }, change = () => {}, role = "operator", query = "range=7d", whatIf = null) => {
    const p = await fleetPayload(page === "insights" ? "spend" : "breakdown", {});
    change(p); p.records = { ...p.records, ...records };
    if (fold > 0) p.fold.newerSkipped = fold;
    if (since > 0 && p.spend) p.spend.newerSkipped = since;
    return drawSpend(page, { payload: p, role, query, whatIf });
  };
  const nobody = (p) => { p.cheapest = null; p.paid24h = []; p.spend.average = { ...p.spend.average, runs: 0 }; };
  // One since Monday that the range does not hold: every run of the range is here, and no sum or sentence says otherwise.
  const outside = String(await draw("insights", { since: 1 }, nobody));
  assert.doesNotMatch(cardText(outside), /newer pi-dispatch|that is here/);
  const whole = String(await draw("insights", {}, nobody));
  for (const id of ["p-wspc-days", "p-wspc-where", "p-wspc-if", "p-wspc-rest"]) assert.equal(words(outside, id), words(whole, id), id);
  // Five in the range and one of them since Monday: the range's own number, in every sum over it, for every role.
  for (const role of ["operator", "viewer", "agent"]) {
    const inside = await draw("insights", { fold: 5, since: 1 }, () => {}, role);
    assert.match(cardText(String(inside)), /5 runs of a newer pi-dispatch could not be read/, role);
    assert.doesNotMatch(cardText(String(inside)), /\b1 run of a newer/, role);
  }
  const where = words(await draw("insights", { fold: 5 }, (p) => { p.paid.project = p.paid.project.slice(0, 1); }), "p-wspc-where");
  assert.match(where, /≥\$/); assert.doesNotMatch(where, /(?<![≥~\d])\$\d/, "a sum of the range without its mark");
  const priced = (p) => { p.paid.window = { ...p.paid.window, paidUnpriced: 0, notPriced: 0, paidFloor: false }; p.paidDays.days = p.paidDays.days.map((d) => ({ ...d, paidUnpriced: 0, paidFloor: false })); };
  const parts = await draw("insights-breakdown", { fold: 5 }, priced);
  assert.doesNotMatch(words(await draw("insights-breakdown", {}, priced), "p-wsbk-sums"), /^\S+ .*Paid ≥/);
  assert.match(words(parts, "p-wsbk-note"), /^Not every run is here .*at least that/);
  for (const id of ["p-wsbk-sums", "p-wsbk-plan", "p-wsbk-plans"]) assert.match(words(parts, id), /≥\$/, id);
  assert.match(markup(parts, "p-wsbk-daily"), /added up day by day, to ≥\$/);
  assert.match(markup(await draw("insights-breakdown", {}, priced), "p-wsbk-daily"), /added up day by day, to \$/);
  // A project with no run that is here, in the table of them.
  const idle = (p) => { p.projects = [...p.projects, { id: "quiet", name: "quiet" }]; };
  const projects = async (over) => words(await draw("insights", over, idle), "p-wspc-projects");
  assert.match(await projects({ fold: 5 }), /quiet ≥\$0\.00/); assert.match(await projects({}), /quiet \$0\.00/);
  // The last 24 hours: what the range misses outside them is not missing from them.
  const day = async (over) => { const page = await draw("insights", over, nobody); return [words(page, "p-wspc-if"), cardText(String(page))]; };
  for (const over of [{ fold: 2 }, { records: { short: true, partial: false, fromMs: NOW - 40 * 86_400_000 } }]) {
    const [compare, all] = await day(over);
    assert.match(compare, /No run was paid in the last 24 hours/); assert.match(all, /\bnone in 24 hours/); assert.match(all, /No run in the last 24 hours\./);
  }
  for (const over of [{ fold: 2, since: 1 }, { records: { short: true, partial: true, fromMs: 0 } }]) {
    const [compare, all] = await day(over);
    assert.match(compare, /No run that is here was paid in the last 24 hours/); assert.match(all, /none that is here in 24 hours/); assert.match(all, /No run that is here is from the last 24 hours\./);
  }
  // This month, six hours into it: the range holds none, and the run of yesterday evening is still missing from the last 24 hours.
  const first = Date.UTC(2026, 11, 1, 6), begun = (p) => { nobody(p); p.nowMs = first; p.records = { ...p.records, fromMs: 0 }; };
  for (const [since, said, average] of [[1, /No run that is here was paid in the last 24 hours/, /none that is here in 24 hours/], [0, /No run was paid in the last 24 hours/, /\bnone in 24 hours/]]) {
    const month = await draw("insights", { since }, begun, "operator", "range=mtd");
    assert.match(words(month, "p-wspc-if"), said); assert.match(cardText(String(month)), average);
  }
  // Every machine's runs are read here, so the page never says that one's are not.
  assert.doesNotMatch(cardText(String(await draw("insights", { fold: 5 }))), /not every machine's runs|Not every machine's runs|Every machine's runs are here since/);
  // A guess is made where a skill has no priced run; with one missing, none "yet" is more than anybody knows.
  const guess = { result: { class: "seeded", low: 0.1, high: 0.4, windowRuns: 0, usd: 0, coverage: null, ratesVersion: null } };
  const ask = async (over) => cardText(String(await draw("insights-breakdown", over, () => {}, "operator", "range=7d&whatif=anthropic%2Fclaude-haiku-5-5&flow=fix-issue", guess)));
  assert.match(await ask({}), /no priced run yet/);
  for (const over of [{ fold: 1 }, { records: { short: true } }]) assert.match(await ask(over), /no priced run that is here/);
});

test("an agent reads that the plans are left out, and a viewer is offered no change of one", async () => {
  assert.match(words(await drawSpend("insights", { role: "agent" }), "p-wspc-plans"), /What the plans have left is /);
  assert.doesNotMatch(markup(await drawSpend("insights-breakdown", { role: "viewer" }), "p-wsbk-plan"), /class="btn/);
});

test("Budget split: a split nobody could read is never one that gives nothing out, for an agent too, and one not in force is not one never written", async () => {
  const base = spendFixture().allocation, page = async (over, role = "operator") => {
    const payload = { ...spendFixture(), allocation: { ...base, ...over } };
    return cardText(await drawSpend("insights-budget-split", { role, payload: role === "agent" ? agentReadProjection({ insights: payload }, NOW).insights : payload }));
  };
  const nothing = /nothing is given out|no plan gives it out|No plan was written|No plan is in force|None is in force|the default weights hold|none in force|nothing yet/;
  for (const role of ["operator", "viewer", "agent"]) {
    for (const [what, over, said] of [
      ["a newer one", { stateProblem: "newer", state: null }, /A newer pi-dispatch wrote the split that is stored, so who gets what is not known here\./],
      ["one that does not decode", { stateProblem: "unreadable", state: null }, /The split that is stored could not be read, so who gets what is not known here\./],
      ["Valkey silent", { unreachable: "ETIMEDOUT", state: null }, /The split could not be read/],
      ["an envelope file that does not load", { problem: "not JSON", envelopeCase: "unreadable", state: null }, /The envelope file could not be read/],
    ]) {
      const got = await page(over, role);
      assert.match(got, said, `${role}: ${what}`); assert.doesNotMatch(got, nothing, `${role}: ${what}`);
      if (over.stateProblem === undefined) assert.doesNotMatch(got, /Jobs it refused 0/, `${role}: ${what}`);
    }
    const none = await page({ state: null }, role);
    // What is not given out was read: its table says so too, and its key names no bar that is not drawn.
    assert.match(none, /its default weight/); assert.doesNotMatch(none, /weight not known|of not known|its share paid/, role);
    assert.match(none, /no plan gives it out now/); assert.match(none, /No plan is in force, so the default weights hold\./); assert.doesNotMatch(none, /No plan was written yet|a share not known/, role);
  }
  const live = await page({}, "agent");
  for (const role of ["operator", "viewer"]) {
    const ends = await page({ state: { ...base.state, validUntil: null } }, role);
    assert.match(ends, /It stands until another/, role); assert.doesNotMatch(ends, /When, and until when/, role);
  }
  const payload = { ...spendFixture(), allocation: base };
  assert.doesNotMatch(words(await drawSpend("insights-budget-split", { role: "agent", payload: agentReadProjection({ insights: payload }, NOW).insights }), "p-wsbs-why"), /not known/);
  assert.match(live, /When, and until when, is not in an agent's read\./); assert.doesNotMatch(live, /It stands until another|stands until another|no end/);
});

test("Spend says first when the plans file does not load, or when not every machine was read, and only then", async () => {
  const page = async (change, role = "operator") => { const payload = spendFixture(); change(payload); return words(await drawSpend("insights", { role, payload: role === "agent" ? agentReadProjection({ insights: payload }, NOW).insights : payload }), "p-wspc-state"); };
  for (const role of ["operator", "viewer", "agent"]) {
    assert.match(await page((p) => { p.plansUnread = true; }, role), /The plans file does not load Until it does, a run on a plan of its own counts as paid here/);
    assert.match(await page((p) => { p.hostsReadInPart = true; }, role), /Not every machine was read What their running jobs hold is not known/);
    assert.match(await page((p) => { p.spend.today.hostsReadInPart = true; }, role), /Not every machine was read/);
    assert.doesNotMatch(await page(() => {}, role), /does not load|Not every machine/);
    // Without the run records nothing is counted as paid, and no bar is drawn that could leave something out.
    const bare = await page((p) => { Object.assign(p, recordsUnread(), { plansUnread: true, hostsReadInPart: true }); }, role);
    assert.match(bare, /The run records were not read/); assert.match(bare, /What their running jobs hold is not known\./); assert.doesNotMatch(bare, /plans file|today's bar/, role);
  }
});

test("an agent's copy of the budget split has a yes or a closed word for what was not read, never the text of it", () => {
  const of = (over) => agentReadProjection({ insights: { ...spendFixture(), allocation: { ...spendFixture().allocation, ...over } } }, NOW).insights.allocation;
  const text = "/srv/secret/envelope.json: not JSON";
  const got = of({ problem: text, unreachable: text, envelopeCase: "unreadable", stateProblem: "newer" });
  assert.deepEqual([got.problem, got.unreachable, got.envelopeCase, got.stateProblem], [true, true, "unreadable", "newer"]);
  const odd = of({ problem: text, envelopeCase: text, stateProblem: text });
  assert.doesNotMatch(JSON.stringify([got, odd]), /srv|secret|not JSON/);
  assert.deepEqual([odd.envelopeCase, odd.stateProblem].map((v) => v ?? null), [null, null]);
});
