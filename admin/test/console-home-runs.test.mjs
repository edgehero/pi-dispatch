import assert from "node:assert/strict";
import { test } from "node:test";
import { HOME_RUNS_ZOOM, HOME_RUNS_ZOOMS, homeRuns } from "../src/console/panels/home.mjs";
import { UNREAD } from "../src/console/panels/overview.mjs";
import { PULSE_CSS } from "../src/console/pulse-css.mjs";
import { parsePageQuery, pageQueryString } from "../src/console/pages.mjs";

// Issue #1476, the WorkHome card's `p-wh-runs`: the run timeline as a summary on Home, one row per project from the Timeline
// page's own model. Every instant is the test's own: the view is handed `now`, and nothing reads the wall clock.

const MIN = 60_000;
const NOW = Date.parse("2026-12-09T15:39:00Z");
const ago = (m) => NOW - m * MIN;

/** A day of runs on two projects, one running, one parked on api, one failed and one refused on web, and one in line. */
function snapshot(over = {}) {
  return {
    runsDay: { runs: [
      { jobId: "gh-a1", target: "acme/api#131", project: "api", host: "mini1", startedAt: ago(120), endedAt: ago(95), outcome: "completed" },
      { jobId: "gh-w1", target: "acme/web#520", project: "web", host: "mini2", startedAt: ago(80), endedAt: ago(70), outcome: "failed", reason: "exit-1" },
      { jobId: "gh-w2", target: "acme/web#521", project: "web", host: "mini2", startedAt: ago(60), endedAt: ago(60), outcome: "policy", reason: "cost-cap" },
    ], partial: false, floor: false },
    active: [{ jobId: "gh-a2", name: "github", host: "mini2", startedAt: ago(5) }],
    parked: [],
    waiting: { rows: [] },
    hostBudgets: [{ name: "mini1", jobs: [] }, { name: "mini2", jobs: [{ id: "gh-a2", p: "api", at: ago(5) }] }],
    projects: { projects: [{ id: "api" }, { id: "web" }] },
    ...over,
  };
}
const view = (role, s = snapshot(), query = {}) => ({ role, now: NOW, query, data: { snapshot: s }, env: {} });
const draw = (role, s, query) => String(homeRuns(view(role, s, query)));
const text = (h) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("Home draws what ran and what is next: one row per project, each run a bar of its kind, now and its window, and a sentence that counts it", () => {
  const h = draw("operator");
  assert.match(h, /<h2>What ran, and what is next<\/h2>/);
  assert.equal((h.match(/class="rsum__lbl"/g) ?? []).length, 2, "api and web");
  assert.match(h, /class="tp--ok"/, "a run done");
  assert.match(h, /class="tp--run"/, "a run running");
  assert.match(h, /class="tp--failed"/, "a run failed");
  assert.match(h, /<circle class="rsum-ref"/, "a refusal a dot");
  assert.match(h, /class="tnow"/);
  assert.match(text(h), /Since 12:39, 4 runs in 2 projects\. 1 running, 1 done, 1 failed, 1 refused\./);
  assert.match(text(h), /since 12:39 UTC, and the next 90 minutes/, "the 3h window, Home's own");
  assert.match(h, /<a href="\/run\?id=gh-a2" aria-label="Open gh-a2"><rect class="tp--run"[^>]*><title>[^<]*gh-a2[^<]*<\/title>/, "a bar opens its run, and says what it was in its title");
  assert.match(h, /<i class="lg lg--hold"><\/i>Held/, "the legend names a held slot");
});

test("its window: 1h, 3h and 24h in its head as Home's own `window`, 3h without a query, and Timeline opens the full chart at the same window", () => {
  assert.deepEqual([...HOME_RUNS_ZOOMS], ["1h", "3h", "24h"]);
  assert.equal(HOME_RUNS_ZOOM, "3h");
  const h = draw("operator", snapshot(), { window: "1h" });
  assert.match(text(h), /since 14:39 UTC, and the next 30 minutes/);
  assert.match(h, /href="\/\?window=24h"/);
  assert.equal(/\?zoom=/.test(h.replace(/\/timeline\?zoom=1h/, "")), false, "never a timeline's zoom on Home, which opens the Timeline (#1356)");
  assert.match(h, /href="\/"[^>]*>3h/, "the default is the plain address");
  assert.match(h, /<a class="link" href="\/timeline\?zoom=1h">Timeline<\/a>/);
  assert.match(draw("operator", snapshot(), { window: "24h" }), /<a class="link" href="\/timeline">Timeline<\/a>/, "the Timeline's own default is its plain address");
  assert.match(text(draw("operator", snapshot(), { window: "24h" })), /since 8 Dec 15:39 UTC/, "a window that starts on another day names it");
  assert.match(draw("operator", snapshot(), { window: "7d" }), /since 12:39 UTC/, "a window it does not offer is its own");
  assert.match(draw("operator", snapshot(), { window: "24h", week: "today" }), /href="\/\?window=1h&amp;week=today"/, "the week's choice stays");
});

test("Home's address takes its window and its week, refuses any other window, and a live page's reconnect keeps both", () => {
  assert.deepEqual(parsePageQuery("overview", new URLSearchParams("window=1h&week=today")).query, { week: "today", window: "1h" });
  assert.match(parsePageQuery("overview", new URLSearchParams("window=7d")).refusal, /window must be one of 1h, 3h, 24h/);
  assert.equal(pageQueryString("overview", { window: "24h", week: "today" }), "week=today&window=24h");
  assert.equal(pageQueryString("overview", {}), "");
});

test("a viewer sees every bar with no words and no link, and the counts", () => {
  const h = draw("viewer");
  assert.equal((h.match(/class="tp--/g) ?? []).length, (draw("operator").match(/class="tp--/g) ?? []).length, "the same bars");
  assert.equal(/<title>|aria-label="Open|href="\/run/.test(h), false, "no run named, none opened");
  assert.match(text(h), /4 runs in 2 projects/);
});

test("what was not read is said by the Timeline's own rule, and only a window read whole says it is quiet", () => {
  assert.ok(text(draw("operator", snapshot({ runsDay: null }))).includes(UNREAD.runs));
  const partial = text(draw("operator", snapshot({ runsDay: { runs: [], partial: true }, active: [] })));
  assert.ok(partial.includes(UNREAD.runsPartial));
  assert.equal(partial.includes(UNREAD.timelineQuiet), false, "a partial read never says the window is quiet");
  assert.ok(text(draw("operator", snapshot({ waiting: { unreachable: true } }))).includes(UNREAD.waiting));
  assert.ok(text(draw("operator", snapshot({ activeUnreachable: true }))).includes(UNREAD.activeTimeline));
  assert.match(text(draw("operator", snapshot({ runsDay: { ...snapshot().runsDay, floor: true } }))), /Only the newest runs are read/);
  const quiet = draw("operator", snapshot({ runsDay: { runs: [], partial: false }, active: [] }));
  assert.ok(text(quiet).includes(UNREAD.timelineQuiet), "the Timeline page's own words for a quiet window");
  assert.equal(quiet.includes('class="rsum"'), false);
  assert.match(text(String(homeRuns({ role: "operator", query: {}, data: { snapshot: snapshot() }, env: {} }))), /What ran, and what is next/, "no clock, and the panel still draws its head");
});

test("a run from before the window, or a run of a moment, keeps the Timeline's narrowest pill, so it has a bar to hover", () => {
  for (const [from, to] of [[400, 179.9], [100, 100]]) {
    const h = draw("operator", snapshot({ runsDay: { runs: [{ jobId: "gh-old", target: "acme/api#1", project: "api", host: "mini1", startedAt: ago(from), endedAt: ago(to), outcome: "completed" }], partial: false, floor: false }, active: [] }));
    const w = Number(/<rect class="tp--ok"[^>]*width="([\d.]+)%"/.exec(h)?.[1]);
    assert.ok(w >= 2, `${from}-${to}: ${w}`);
  }
});

test("what is next: the two jobs in line due first, each named once", () => {
  const waits = { rows: [
    { jobId: "gh-l2", queue: "github", project: "api", target: "acme/api#140", state: "delayed", dueAt: NOW + 40 * MIN },
    { jobId: "repeat:nightly:1765295940000", queue: "github", project: "api", target: "acme/api", state: "delayed", dueAt: NOW + 10 * MIN },
    { jobId: "gh-l3", queue: "github", project: "web", target: "acme/web#9", state: "delayed", dueAt: NOW + 80 * MIN },
  ] };
  const t = text(draw("operator", snapshot({ waiting: waits })));
  const next = /Next: .*/.exec(t)?.[0] ?? "";
  assert.ok(next.length > 0, t);
  assert.ok(next.indexOf("nightly") < next.indexOf("Then: gh-l2"), next);
  assert.equal(next.includes("gh-l3"), false, "only two");
  assert.equal((next.match(/repeat:nightly/g) ?? []).length <= 1, true, `an id named once: ${next}`);
});

test("anyone but an operator reads the counts, never what is next: a job in line is named by its id and what it waits for", () => {
  const waits = { rows: [{ jobId: "gh-l2", queue: "github", project: "api", target: "acme/api#140", state: "delayed", dueAt: NOW + 40 * MIN }] };
  for (const role of ["viewer", "agent"]) {
    const h = draw(role, snapshot({ waiting: waits }));
    assert.equal(/Next:|gh-l2|gh-a2|acme\//.test(text(h)), false, `${role}: ${text(h)}`);
    assert.equal(/<title>|aria-label="Open|href="\/run/.test(h), false, role);
  }
  assert.match(text(draw("operator", snapshot({ waiting: waits }))), /Next: gh-l2/);
});

test("a run parked before the window has no pill: its tail carries its words and opens its run, as on the Timeline", () => {
  const s = snapshot({ runsDay: { runs: [{ jobId: "gh-p1", target: "acme/api#7", project: "api", host: "mini1", startedAt: ago(400), endedAt: ago(390), outcome: "parked", reason: "awaiting-input" }], partial: false, floor: false }, active: [], parked: [{ jobId: "gh-p1", project: "api", target: "acme/api#7", parkedAt: ago(390), reason: "awaiting-input" }] });
  const h = draw("operator", s);
  assert.match(h, /<a href="\/run\?id=gh-p1" aria-label="Open gh-p1"><line class="tail"[^>]*><title>[^<]+<\/title><\/line><\/a>/, h.slice(h.indexOf("gh-p1") - 200, h.indexOf("gh-p1") + 300));
  assert.equal(/<rect class="tp--parked"[^>]*width="0.00%"/.test(h), false, "no bar of no width");
  assert.equal(/<title>/.test(draw("viewer", s)), false);
});

test("a project counts where something ran, not where a job only waits; a job in line sits at when it is due", () => {
  const waits = { rows: [
    { jobId: "gh-l1", queue: "github", project: "web", target: "acme/web#1", state: "delayed", dueAt: NOW + 10 * MIN },
    { jobId: "gh-l9", queue: "github", project: "web", target: "acme/web#9", state: "delayed", dueAt: NOW + 80 * MIN },
  ] };
  const h = draw("operator", snapshot({ runsDay: { runs: [snapshot().runsDay.runs[0]], partial: false, floor: false }, active: [], waiting: waits }));
  assert.match(text(h), /Since 12:39, 1 run in 1 project\./);
  const at = (id) => Number(new RegExp(`aria-label="Open ${id}"><rect class="tp--wait" x="([\\d.]+)%"`).exec(h)?.[1]);
  assert.ok(at("gh-l9") - at("gh-l1") > 20, `${at("gh-l1")} and ${at("gh-l9")}: 70 minutes apart in a 270-minute window`);
});

test("Last 7 days keeps the run summary's window, and Home's window never splits its streams' reads", async () => {
  const { homeWeek } = await import("../src/console/panels/home.mjs");
  const { dataQueryOf } = await import("../src/console/pages.mjs");
  const h = String(homeWeek(view("operator", snapshot(), { window: "24h" })));
  assert.match(h, /href="\/\?week=today&amp;window=24h"|href="\/\?window=24h&amp;week=today"/);
  assert.match(h, /href="\/\?window=24h"/);
  assert.deepEqual(dataQueryOf("overview", { window: "24h", week: "today" }), { week: "today" });
  assert.deepEqual(dataQueryOf("overview", { window: "1h" }), {});
  assert.deepEqual(dataQueryOf("overview", { week: "today" }), { week: "today" });
});

test("a long name stays in the card: a project id is cut in its tag with the whole id in its title, and a note or what comes next can wrap", () => {
  const id = "payments-reconciliation-service2";
  const s = snapshot({ projects: { projects: [{ id }, { id: "web" }] } });
  s.runsDay.runs = s.runsDay.runs.map((r) => (r.project === "api" ? { ...r, project: id } : r));
  const h = draw("operator", s);
  assert.match(h, new RegExp(`<span class="wf-ptag[^"]*" title="${id}"><span class="rsum__name">${id}</span></span>`), "the id whole, cut by the stylesheet (.rsum__name)");
  assert.ok(draw("operator", snapshot({ waiting: { unreachable: true } })).includes(`<p class="wf-sys__l rsum__note">${UNREAD.waiting}`), "a note is marked to wrap a host's name (.rsum__note)");
  assert.match(h, /<p class="rsum__sum">/, "what comes next wraps too (.rsum__sum)");
  assert.match(PULSE_CSS, /\.rsum__name \{[^}]*text-overflow: ellipsis;/);
  assert.match(PULSE_CSS, /\.rsum__sum, \.rsum__note \{ overflow-wrap: anywhere; \}/);
  assert.match(PULSE_CSS, /\.rsum__lbl \{[^}]*min-width: 72px; max-width: 160px;/, "the column grows to its longest tag, up to a cap");
});
