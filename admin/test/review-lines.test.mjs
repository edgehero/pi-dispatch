/** Issue #1884: a review is told from other work on Home's Today and on the Timeline, and what a chart leaves out is counted. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PULSE_CSS } from "../src/console/pulse-css.mjs";
import { hoursModel } from "../src/console/hours.mjs";
import { homeRuns } from "../src/console/panels/home.mjs";
import { hoursChart, hoursOne, hoursReviewed, reviewSaid } from "../src/console/panels/timeline-hours.mjs";
import { parsePageQuery } from "../src/console/pages.mjs";
import { TIMELINE_REVIEW_LANES_MAX, timelineModel } from "../src/console/timeline.mjs";

const M = 60_000, NOW = Date.UTC(2026, 11, 15, 14, 39), at = (m) => NOW - m * M;
/** The issue's own busy project: 3 runs at work, 11 that finished, and 2 requests that wait. */
function busy() {
  const active = [122, 101, 55].map((m, i) => ({ jobId: `gh-a${i}11`, startedAt: at(m) }));
  return {
    active,
    runs: [170, 150, 130, 100, 95, 80, 60, 45, 30, 20, 12].map((m, i) => ({ jobId: `gh-b${i}22`, outcome: "completed", project: "web", host: "mini1", target: `acme/web#${600 + i}`, startedAt: at(m), endedAt: at(m - 9) })),
    parked: [300, 200].map((m, i) => ({ jobId: `gh-c${i}33`, project: "web", target: `acme/web#${700 + i}`, parkedAt: at(m), ageMs: m * M, answered: false })),
    hostJobs: [{ name: "mini1", jobs: active.map((a) => ({ id: a.jobId, p: "web", at: a.startedAt })) }],
  };
}
const snapshotOf = ({ runs, active, parked, hostJobs, waiting = [] }) => ({ runsDay: { runs, partial: false, floor: false }, active, parked, waiting: { rows: waiting }, hostBudgets: hostJobs, projects: { projects: [{ id: "web", members: ["github:acme/web"] }] } });
const viewOf = (b, { role = "operator", query = {}, data = {} } = {}) => ({ role, now: NOW, query, data: { snapshot: snapshotOf(b), ...data }, env: {} });
const home = (b, over) => String(homeRuns(viewOf(b, over)));
const review = (id, from, to, over = {}) => ({ jobId: id, outcome: "completed", kind: "merge-review", project: "web", host: "mini1", target: "acme/web#516", review: true, startedAt: at(from), endedAt: at(to), ...over });
/** What Home draws: each bar, dot and tail with its own link, by its run. */
const drawnIds = (h) => [...h.matchAll(/<a href="\/run\?id=([^"]+)" aria-label="Open /g)].map((m) => m[1]);
const numberOf = (h) => Number(/class="rsum-m"[^>]*>(\d+) more</.exec(h)?.[1] ?? 0);

test("the busy project of the issue: each of the 11 finished runs and both requests is drawn or counted, on Home and on the Timeline", () => {
  const b = busy();
  const [web] = timelineModel({ now: NOW, zoom: "3h", rows: "project", ...b, runs: { runs: b.runs }, titles: false }).rows;
  const ids = web.lanes.flat().map((i) => i.jobId);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length + web.more, 16);
  for (const p of b.parked) assert.ok(ids.includes(p.jobId), "a request that waits is drawn");
  assert.equal(new Set(web.lanes.map((lane, k) => (lane.some((i) => i.kind === "parked") ? k : null)).filter((k) => k !== null)).size, 1, "on one line");
  for (const a of b.active) assert.equal(web.lanes.filter((lane) => lane.some((i) => i.jobId === a.jobId)).length, 1);
  const h = home(b);
  assert.equal(drawnIds(h).length + numberOf(h), 16);
  const chart = hoursModel({ now: NOW, zoom: "3h", ...b, nameOf: (i) => `Task ${i.jobId}` }).rows[0];
  assert.equal(chart.lanes.flat().length + chart.more, 16);
});

test("requests whose bars are in each other's way get the lines they need on Home, and each one's dots go on to the next on its line, or to now", () => {
  for (const [running, asked] of [[[180, 143, 92], [137, 134, 111]], [[150, 145, 120], [150, 145, 120]], [[], [60, 60, 60]], [[170, 160, 150, 140, 130, 120, 110, 100, 90, 80, 70], [137, 134, 111]]]) {
    const active = running.map((m, i) => ({ jobId: `gh-a${i}`, startedAt: at(m) }));
    const b = { active, hostJobs: [{ name: "mini1", jobs: active.map((a) => ({ id: a.jobId, p: "web", at: a.startedAt })) }], runs: [], parked: asked.map((m, i) => ({ jobId: `gh-c${i}`, project: "web", target: `acme/web#${i}`, parkedAt: at(m), answered: false })) };
    for (const titles of [false, true]) {
      const model = timelineModel({ now: NOW, zoom: "3h", rows: "project", ...b, runs: { runs: [] }, titles }), [web] = model.rows;
      if (!titles && running.length < 10) assert.equal(web.more, 0, `${running} ${asked}`);
      for (const lane of web.lanes) for (const [k, it] of lane.entries()) {
        if (it.kind !== "parked") continue;
        const next = lane.slice(k + 1).find((o) => o.kind === "parked");
        assert.ok(next === undefined ? it.tailEnd === undefined : Number(it.tailEnd ?? model.nowX) <= Number(next.x), `the dots of ${it.jobId} stop at ${it.tailEnd}`);
      }
    }
  }
});

test("Home leaves nothing out without its number, whatever ran", () => {
  let seed = 11;
  const r = (n) => (seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) % n;
  let counted = 0;
  for (let round = 0; round < 250; round += 1) {
    const active = Array.from({ length: r(16) }, (_, i) => ({ jobId: `gh-a${i}`, startedAt: at(r(400)), ...(r(4) === 0 ? { review: true } : {}) }));
    const b = {
      active, hostJobs: [{ name: "mini1", jobs: active.map((a) => ({ id: a.jobId, p: "web", at: a.startedAt })) }],
      runs: Array.from({ length: r(70) }, (_, i) => { const from = 1 + r(175); return { jobId: `gh-b${i}`, outcome: ["completed", "failed", "policy"][r(3)], project: "web", host: "mini1", target: "acme/web#1", startedAt: at(from), endedAt: at(Math.max(0, from - r(30))), ...(r(3) === 0 ? { review: true } : {}) }; }),
      parked: Array.from({ length: r(9) }, (_, i) => ({ jobId: `gh-c${i}`, project: "web", target: "acme/web#2", parkedAt: at(r(500)), answered: false })),
      waiting: Array.from({ length: r(50) }, (_, i) => ({ jobId: `gh-w${i}`, project: "web", reason: "slots", at: NOW + r(120) * M })),
    };
    const model = timelineModel({ now: NOW, zoom: "3h", rows: "project", ...b, runs: { runs: b.runs }, titles: false }), web = model.rows.find((row) => row.key === "web");
    if (web === undefined) continue;
    const all = Object.values(web.counts).reduce((a, c) => a + c, 0), h = home(b);
    assert.equal(web.lanes.flat().length + web.more, all, `round ${round}`);
    assert.equal(numberOf(h), model.rows.reduce((n, row) => n + row.more, 0), `round ${round}`);
    assert.equal(drawnIds(h).length + numberOf(h), model.rows.reduce((n, row) => n + Object.values(row.counts).reduce((a, c) => a + c, 0), 0), `round ${round}`);
    counted += web.more > 0 ? 1 : 0;
    // No two bars of a line stand over each other.
    for (const lane of web.lanes) for (const [k, one] of lane.entries()) for (const other of lane.slice(k + 1)) assert.ok(Number(other.x) + 0.02 >= Number(one.x) + Number(one.w) || one.kind === "refused" || other.kind === "refused", `${one.jobId} and ${other.jobId}`);
  }
  assert.ok(counted > 50, "and often there was something to count");
});

test("reviews are the last line of their project on both charts, done or at work, and a busy project keeps them", () => {
  const b = busy();
  b.runs.push(review("gh-r1", 60, 53), review("gh-r2", 30, 26, { outcome: "failed", reason: "exit-1" }));
  b.active.push({ jobId: "gh-r3", startedAt: at(6), review: true, reviewed: "acme/web#521" });
  b.hostJobs[0].jobs.push({ id: "gh-r3", p: "web", at: at(6) });
  const [web] = timelineModel({ now: NOW, zoom: "3h", rows: "project", ...b, runs: { runs: b.runs }, titles: false }).rows;
  assert.ok(web.reviewLanes >= 1 && web.reviewLanes <= TIMELINE_REVIEW_LANES_MAX);
  const isLook = web.lanes.map((lane) => lane.every((i) => i.review === true));
  assert.deepEqual(isLook, [...Array(web.lanes.length - web.reviewLanes).fill(false), ...Array(web.reviewLanes).fill(true)]);
  assert.deepEqual(web.lanes.flat().filter((i) => i.review).map((i) => i.jobId).sort(), ["gh-r1", "gh-r2", "gh-r3"]);
  assert.equal(web.lanes.flat().find((i) => i.jobId === "gh-r3").x !== undefined, true);
  const h = home(b);
  const y = (cls) => [...h.matchAll(new RegExp(`class="${cls}" x="[^"]*" y="(\\d+)"`, "g"))].map((m) => Number(m[1]));
  assert.equal(y("rsum-rv").length, 2, "done and at work");
  assert.ok(Math.min(...y("rsum-rv")) > Math.max(...y("tp--run"), ...y("tp--ok"), ...y("tp--parked")) + 9, "under all the others, and a little lower");
  const chart = String(hoursChart(viewOf(b, { query: { zoom: "3h" } })));
  const lines = [...chart.matchAll(/<li( class="hrl-rv")?>(.*?)<\/li>/g)];
  const first = lines.findIndex((l) => l[1]);
  assert.ok(first > 0 && lines.slice(first).every((l) => l[1]) && lines.slice(first).every((l) => !/hrl-b--(?:ok|run|you) /.test(l[2])));
  assert.match(lines.at(-1)[2], /hrl-b--rv/);
  assert.doesNotMatch(String(hoursChart(viewOf(busy(), { query: { zoom: "3h" } }))), /hrl-rv|hrl-b--rv/, "a project without a review has no such line");
});

test("a review that is done or at work is teal, a failed one red, and one that waits for a person violet, on both charts", () => {
  const parked = [{ jobId: "gh-r4", project: "web", target: "acme/web#9", parkedAt: at(40), answered: false, question: { review: true } }];
  const active = [{ jobId: "gh-r3", startedAt: at(6), review: true }];
  const b = { active, parked, hostJobs: [{ name: "mini1", jobs: [{ id: "gh-r3", p: "web", at: at(6) }] }], runs: [review("gh-r1", 120, 110), review("gh-r2", 90, 80, { outcome: "failed", reason: "exit-1" })] };
  const h = home(b), chart = String(hoursChart(viewOf(b, { query: { zoom: "3h" } })));
  const homeClass = (id) => new RegExp(`id=${id}" aria-label="[^"]*"><rect class="([^"]+)"`).exec(h)?.[1];
  const hourClass = (id) => new RegExp(`run=${id}#[^>]*><title>[^<]*</title><rect class="hrl-b ([^" ]+)`).exec(chart)?.[1];
  assert.deepEqual(["gh-r1", "gh-r3", "gh-r2", "gh-r4"].map(homeClass), ["rsum-rv", "rsum-rv", "tp--failed", "tp--parked"]);
  assert.deepEqual(["gh-r1", "gh-r3", "gh-r2", "gh-r4"].map(hourClass), ["hrl-b--rv", "hrl-b--rv", "hrl-b--bad", "hrl-b--you"]);
  for (const cls of [".rsum-rv", ".hrl-b--rv", ".tp--rv"]) assert.match(PULSE_CSS, new RegExp(`\\${cls} \\{ fill: var\\(--review\\); \\}`));
});

test("Done is drawn in the colour that console-contrast.test.mjs holds at 3:1 against the card in both themes, in the charts and their keys", () => {
  for (const rule of [".rsum .tp--ok { fill: var(--line-strong); }", ".hrl-b--ok { fill: var(--line-strong); }", ".lg--done { background: var(--line-strong); }", ".hrl-k--ok { background: var(--line-strong); }"]) assert.ok(PULSE_CSS.includes(rule), rule);
  assert.match(home(busy()), /<i class="lg lg--done"><\/i>Done/);
  // Its ink is too faint for a title inside the bar.
  const wide = { ...busy(), runs: [{ jobId: "gh-long", outcome: "completed", project: "web", target: "acme/web#1", startedAt: at(150), endedAt: at(20) }], active: [], parked: [], hostJobs: [] };
  assert.doesNotMatch(String(hoursChart(viewOf(wide, { query: { zoom: "3h" } }))), /hrl-in--ok/);
});

test("each review says that it is one on hover, on focus and to a screen reader; a viewer gets the lines without a title", () => {
  const b = { ...busy(), runs: [review("gh-r1", 60, 53)] };
  const h = home(b);
  assert.match(h, /aria-label="Open gh-r1, a review of acme\/web#516"><rect class="rsum-rv"[^>]*><title>gh-r1, a review of acme\/web#516: /);
  assert.match(h, /aria-label="web runs, 1 of them a review"/);
  const titles = { titles: new Map([["github:acme/web#516", "Round refunds"]]) };
  const chart = String(hoursChart(viewOf(b, { query: { zoom: "3h" }, data: { workTitles: titles } })));
  const link = /<a href="[^"]*run=gh-r1#[^"]*" aria-label="([^"]+)"><title>([^<]+)<\/title>/.exec(chart);
  assert.match(link[1], /^a review of (?:Round refunds|web#516): completed, /);
  assert.equal(link[1], link[2]);
  assert.match(chart, /<ul aria-label="web: [^"]*1 review"/);
  assert.match(chart, /<i class="hrl-k hrl-k--rv"><\/i>review/);
  const viewer = home(b, { role: "viewer" });
  assert.match(viewer, /<rect class="rsum-rv"[^>]*><\/rect>/);
  assert.doesNotMatch(viewer, /<title>|acme\/web#516|href="\/run\?/);
  assert.match(viewer, /role="img" aria-label="web runs, 1 of them a review"/);
  assert.doesNotMatch(String(hoursChart(viewOf(b, { role: "viewer", query: { zoom: "3h" }, data: { workTitles: titles } }))), /Round refunds/);
});

test("the number beside a project opens its runs on the Timeline over the same hours, each on its own line", () => {
  const b = busy();
  for (let i = 0; i < 40; i += 1) b.runs.push({ jobId: `gh-d${i}`, outcome: "completed", project: "web", target: "acme/web#1", startedAt: at(170 - i), endedAt: at(100 - i) });
  for (const [query, zoom] of [[{}, "3h"], [{ window: "1h" }, "1h"]]) {
    const h = home(b, { query }), href = /<a class="rsum-m" href="([^"]+)">\d+ more<\/a>/.exec(h)[1].replaceAll("&amp;", "&");
    const url = new URL(href, "http://console");
    assert.equal(url.pathname, "/timeline");
    const q = parsePageQuery("timeline", url.searchParams).query;
    assert.deepEqual([q.project, q.zoom, q.every], ["web", zoom, true]);
    const page = String(hoursChart(viewOf(b, { query: q })));
    assert.match(page, /each run on its own line/);
  }
});

test("the bar you pick says what the review found, from its pull request's work record, with the way to it", () => {
  const verdict = (over = {}) => ({ of: "gh-1", runId: "gh-r1", head: "aaa", verdict: "reject", count: 2, ...over });
  const read = (verdicts, followUps = null) => ({ record: { item: "github:acme/web#510", verdicts, followUps } });
  const said = (verdicts, followUps) => reviewSaid(read(verdicts, followUps), "gh-r1");
  assert.equal(said([verdict(), verdict({ of: "gh-2", runId: "gh-r2", head: "bbb", verdict: "approve", count: 0 })]), "It asked for 2 changes, and pi made them.");
  // The same run's work at another commit: a person pushed it.
  assert.equal(said([verdict(), verdict({ runId: "gh-r2", head: "bbb", verdict: "approve", count: 0 })]), "It asked for 2 changes, and they were made since.");
  assert.equal(said([verdict({ count: 1 }), verdict({ of: null, runId: "gh-r2", head: "bbb", verdict: "approve", count: 0 })]), "It asked for 1 change, and it was made since.");
  assert.equal(said([verdict(), verdict({ runId: "gh-r2", head: "bbb" })]), "It asked for 2 changes, and it was changed since.");
  assert.equal(said([verdict({ count: 1 }), verdict({ of: "gh-2", runId: "gh-r2", head: "bbb" })]), "It asked for 1 change, and pi changed it since.");
  assert.equal(said([verdict()], { cause: "review", word: "held", try: 1, of: 2 }), "It asked for 2 changes, and pi works on them.");
  assert.equal(said([verdict()]), "It asked for 2 changes.");
  assert.equal(said([verdict({ count: 0, yours: 1 })]), "It left 1 test for a person.");
  assert.equal(said([verdict({ count: 0 })]), "It rejected the change.");
  assert.equal(said([verdict({ verdict: "approve", count: 0 })]), "It approved the change.");
  assert.equal(said([verdict({ verdict: null, count: null })]), "It gave no verdict.");
  for (const none of [null, { unread: true }, { none: true }, read([verdict({ runId: "gh-other", of: "gh-x" })])]) assert.equal(reviewSaid(none, "gh-r1"), null);

  const b = { ...busy(), runs: [review("gh-r1", 60, 53)] };
  const data = { snapshot: snapshotOf(b) };
  assert.deepEqual(hoursReviewed(data, "gh-r1"), { kind: "github", target: "acme/web#516" }, "a review after the checks names no forge: its project's does");
  assert.equal(hoursReviewed(data, "gh-a011"), null, "not a review");
  const one = String(hoursOne(viewOf(b, { query: { zoom: "3h", run: "gh-r1" }, data: { hoursWork: read([verdict()]) } })));
  assert.match(one, /<h2>Review of (?:acme\/)?web#516<\/h2>/);
  assert.match(one, /a review you picked/);
  assert.match(one, /<p class="pg-say">It asked for 2 changes\.<\/p>/);
  assert.match(one, /href="\/run\?id=gh-r1&amp;historyHost=mini1#p-wr-review"[^>]*>(?:<svg.*?<\/svg>)?Open the review</);
  assert.match(one, /href="\/tasks\/github%3Aacme%2Fweb%23516"/);
  const unread = String(hoursOne(viewOf(b, { query: { zoom: "3h", run: "gh-r1" }, data: { hoursWork: { unread: true } } })));
  assert.doesNotMatch(unread, /Open the review|pg-say/);
});

test("the words of a row say how its reviews stand, and a run that was asked for by a review past the day's records is one", () => {
  const b = { ...busy(), runs: [review("gh-r1", 60, 53), review("gh-r2", 50, 44, { outcome: "failed", reason: "exit-1" }), review("gh-r4", 40, 40, { outcome: "policy", reason: "repo-not-allowed" })], parked: [{ jobId: "gh-r3", project: "web", target: "acme/web#9", parkedAt: at(3_000), answered: false, review: true }] };
  const [row] = hoursModel({ now: NOW, zoom: "3h", ...b, nameOf: (i) => i.jobId }).rows;
  assert.equal(row.said, "web: 3 at work, 4 reviews (1 waiting for a person, 1 failed, 1 refused)");
  assert.ok(row.lanes.slice(-row.reviewLanes).flat().some((b) => b.item.jobId === "gh-r3"), "on the review lines");
});

test("the number beside runs of no project opens the list of runs, since the Timeline cannot be asked for them alone", () => {
  const runs = Array.from({ length: 30 }, (_, i) => ({ jobId: `gh-b${i}`, outcome: "completed", project: null, host: "mini1", target: "acme/other#1", startedAt: at(100 - i), endedAt: at(60 - i) }));
  assert.match(home({ runs, active: [], parked: [], hostJobs: [] }), /<a class="rsum-m" href="\/runs">\d+ more<\/a>/);
});
