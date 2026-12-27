import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { capShare, INSIGHTS_CAPACITY_HOST_NAME, INSIGHTS_CAPACITY_JOBS_ONLY, layoutCapacityChart, normCapacity } from "../src/capacity-chart.mjs";
import { capacityHosts, capacityTop } from "../src/console/panels/capacity-pulse.mjs";
import { cardText } from "./helpers/card-structure.mjs";

/** Spend > Capacity's report (issue #599, REQ-CAPACITY-INSIGHTS): the slice's allowlist, one machine's chart as coordinates, and the page over both. */

const NOW = 1770000000000;
const CH = 60 * 60 * 1000;
/** Ten one-hour buckets ending at NOW; `covered(i)` says how much of bucket i the host's history covers. */
function capBuckets(covered, { avg = () => 1500, peak = () => 2 } = {}) {
  return Array.from({ length: 10 }, (_, i) => {
    const c = covered(i);
    return { fromMs: NOW - 10 * CH + i * CH, coveredMs: c, busyMs: c > 0 ? Math.floor(c / 2) : 0, fullMs: 0, peak: c > 0 ? peak(i) : 0, avgMilli: c > 0 ? avg(i) : null };
  });
}
const CAP_FACTS = () => ({ busy: "50%", idle: "50%", missing: null, avg: "1.5", slots: 4, peak: 2, full: "0%", basis: null, memory: "memory 25% of the 16g budget", cpu: "CPU 20% of the 8 CPU budget", cpuUsed: "10% of the host's 8 CPUs", wait: "p50 40s, p95 6m (12 runs)", projects: ["web 3h", "api 1h"] });
const CAP_SLICE = () => ({
  window: { fromMs: NOW - 10 * CH, toMs: NOW, bucketMs: CH },
  truncated: true,
  coverage: ["history: the run mirror", "not shared here: laptop"],
  hosts: [
    { name: "mini1", fromMs: NOW - 10 * CH, truncated: false, slots: 4, buckets: capBuckets(() => CH), facts: CAP_FACTS(), caveats: ["2 jobs refused before a slot"], notes: "history from the run mirror" },
    // history from 4.5h in: the first four buckets and half of the fifth have none
    { name: "mini2", fromMs: NOW - 5.5 * CH, truncated: true, slots: 2, buckets: capBuckets((i) => (i < 4 ? 0 : i === 4 ? CH / 2 : CH)), facts: { ...CAP_FACTS(), missing: "45%", slots: 2 }, caveats: [], notes: "history from the run mirror; from ... on" },
    { name: "laptop", fromMs: NOW, truncated: false, slots: 1, buckets: capBuckets(() => 0), notShared: "no source here holds its runs (a worker without PI_WORKER_NAME writes no run mirror)" },
  ],
});
/** The page's cards over one slice, as the Capacity view draws them. */
const view = (capacity, nowMs = NOW) => ({ role: "viewer", query: {}, now: nowMs, data: { insights: { nowMs, capacity } } });
const top = (capacity) => String(capacityTop(view(capacity)));
const hosts = (capacity, nowMs) => String(capacityHosts(view(capacity, nowMs)));
/** One machine's own card out of the page. */
const hostCard = (html, name) => { const at = html.indexOf(`id="p-cap-${name}"`); assert.ok(at >= 0, name); const next = html.indexOf('<div id="p-cap-', at); return html.slice(at, next < 0 ? undefined : next); };

test("capacity-chart.mjs is pure: it reads no clock, randomness, file or environment, and loads nothing of the worker's", () => {
  const src = readFileSync(new URL("../src/capacity-chart.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /Date\.now|new Date\(\)|Math\.random|process\.|node:|pi-dispatch\//);
});

test("what is restated of the worker is the worker's: a machine's name, a share of time and the last line", async () => {
  const { WORKER_NAME_RE } = await import("@edgehero/pi-dispatch/config");
  const cli = await import("@edgehero/pi-dispatch/capacity-cli");
  assert.equal(INSIGHTS_CAPACITY_HOST_NAME.source, WORKER_NAME_RE.source);
  assert.equal(INSIGHTS_CAPACITY_HOST_NAME.flags, WORKER_NAME_RE.flags);
  for (const [part, whole] of [[0, 0], [1, 3], [2, 3], [5, 1000], [604_800_000, 604_800_000], [1, 2000], [3, 2000], [123_456_789, 604_800_000], [604_799_999, 604_800_000]]) assert.equal(capShare(part, whole), cli.share(part, whole));
  const lines = cli.coverageLines({ source: "mirror", historyNotShared: [], unreadable: 0, withoutHost: 0, earlierDropped: 0, liveUnreadable: 0, running: null, liveNotCounted: 0, reason: null });
  assert.equal(lines[1], INSIGHTS_CAPACITY_JOBS_ONLY);
});

test("layoutCapacityChart: a fixed axis to now, bars only over covered time, and no data as its own rectangles", () => {
  const nc = CAP_SLICE();
  const win = nc.window;
  const mini2 = { slots: 2, buckets: nc.hosts[1].buckets };
  const lay = layoutCapacityChart(mini2, { ...win, nowMs: NOW });
  const xOf = (t) => lay.plot.x + ((t - win.fromMs) / (NOW - win.fromMs)) * lay.plot.w;
  // the no-data stretch is exactly the time before the history starts, half a bucket in
  assert.deepEqual(lay.gaps.map((g) => [g.fromMs, g.toMs]), [[win.fromMs, NOW - 5.5 * CH]]);
  assert.equal(lay.gaps[0].x, lay.plot.x);
  assert.ok(Math.abs(lay.gaps[0].x + lay.gaps[0].w - xOf(NOW - 5.5 * CH)) < 1e-9);
  // no bar starts inside it: missing history is never drawn as a bar, of any height
  assert.equal(lay.bars.length, 6);
  for (const b of lay.bars) {
    assert.ok(b.x >= lay.gaps[0].x + lay.gaps[0].w - 1e-9, "a bar inside the no-data stretch");
    assert.ok(b.y >= lay.plot.y - 1e-9 && b.y + b.h <= lay.plot.y + lay.plot.h + 1e-9, "a bar outside the plot");
  }
  assert.equal(lay.bars[0].partial, true, "the bucket the history starts inside is half covered, and says so");
  assert.ok(Math.abs(lay.bars[0].w - (xOf(NOW - 5 * CH) - xOf(NOW - 5.5 * CH))) < 1e-9);
  // the slot line, and a bar's height its average against the scale (2 slots, 1.5 on average)
  assert.equal(lay.scaleMax, 2);
  assert.equal(lay.limit.y, lay.plot.y);
  assert.ok(Math.abs(lay.bars[1].h - 0.75 * lay.plot.h) < 1e-9);
  assert.equal(lay.bars[1].peakY, lay.plot.y);
  // the axis ends at now: a report read before now leaves the rest as no data, never idle
  const early = layoutCapacityChart(mini2, { ...win, toMs: NOW - CH, nowMs: NOW });
  assert.deepEqual(early.gaps.at(-1).toMs, NOW);
  assert.ok(early.gaps.at(-1).fromMs <= NOW - CH);
  // an idle bucket (covered, nothing ran) has no height and is NOT no data
  const idle = layoutCapacityChart({ slots: 2, buckets: capBuckets(() => CH, { avg: () => 0, peak: () => 0 }) }, { ...win, nowMs: NOW });
  assert.deepEqual(idle.gaps, []);
  assert.ok(idle.bars.every((b) => b.h === 0 && b.peakY === null));
  // nothing at all: the whole axis is no data
  const none = layoutCapacityChart({ slots: null, buckets: [] }, { ...win, nowMs: NOW });
  assert.deepEqual(none.gaps.map((g) => [g.fromMs, g.toMs]), [[win.fromMs, NOW]]);
  assert.equal(none.limit, null);
  for (const xl of lay.xLabels) assert.ok(xl.x >= lay.plot.x && xl.x <= lay.plot.x + lay.plot.w);
});

test("layoutCapacityChart: a report read after the page's instant is cut at it, never drawn over earlier time", () => {
  const host = { slots: 2, fromMs: 0, buckets: [0, 1, 2, 3].map((i) => ({ fromMs: i * CH, coveredMs: CH, busyMs: i === 3 ? CH : 0, fullMs: 0, peak: i === 3 ? 2 : 0, avgMilli: i === 3 ? 2000 : 0 })) };
  const lay = layoutCapacityChart(host, { fromMs: 0, toMs: 4 * CH, bucketMs: CH, nowMs: 2 * CH });
  assert.deepEqual(lay.bars.map((b) => b.bucket.fromMs), [0, CH], "the buckets after the instant are not drawn");
  assert.ok(lay.bars.every((b) => b.h === 0), "the busy hour after the instant is not drawn over an idle one");
  assert.deepEqual(lay.gaps, []);
  // read before the instant: the time after the read is its own kind of no data
  const later = layoutCapacityChart({ ...host, fromMs: CH }, { fromMs: 0, toMs: 4 * CH, bucketMs: CH, nowMs: 5 * CH });
  assert.deepEqual(later.gaps.map((g) => [g.kind, g.fromMs, g.toMs]), [["after", 4 * CH, 5 * CH]]);
  const before = layoutCapacityChart({ ...host, fromMs: 1.5 * CH, buckets: host.buckets.map((b, i) => (i === 0 ? { ...b, coveredMs: 0 } : i === 1 ? { ...b, coveredMs: CH / 2 } : i === 2 ? { ...b, avgMilli: "x" } : b)).filter((b) => b.avgMilli !== "x") }, { fromMs: 0, toMs: 4 * CH, bucketMs: CH, nowMs: 4 * CH });
  assert.deepEqual(before.gaps.map((g) => [g.kind, g.fromMs, g.toMs]), [["before", 0, 1.5 * CH], ["dropped", 2 * CH, 3 * CH]]);
});

test("layoutCapacityChart: the x labels sit at UTC midnights, at most eight", () => {
  const DAY = 24 * CH;
  const now = Date.UTC(2026, 9, 8, 12, 0, 0);
  for (const days of [7, 30, 31]) {
    const lay = layoutCapacityChart({ slots: 1, buckets: [] }, { fromMs: now - days * DAY, toMs: now, bucketMs: 6 * CH, nowMs: now });
    assert.ok(lay.xLabels.length >= 3 && lay.xLabels.length <= 8, `${days}d: ${lay.xLabels.length}`);
    for (const l of lay.xLabels) {
      assert.equal(l.at % DAY, 0);
      assert.equal(l.label, new Date(l.at).toISOString().slice(5, 10));
      assert.ok(l.x >= lay.plot.x && l.x <= lay.plot.x + lay.plot.w);
    }
  }
});

test("a report that could not be read, a window that is none and buckets nobody could draw each say so, and draw nothing", () => {
  for (const bad of [{ unreachable: "EACCES" }, { ...CAP_SLICE(), window: { fromMs: NOW, toMs: NOW - 1, bucketMs: CH } }]) {
    assert.equal(typeof normCapacity(bad).unreachable, "string");
    assert.ok(cardText(top(bad)).includes("The capacity report could not be read, so nothing is drawn and nothing reads as idle."));
    assert.equal(hosts(bad), "");
  }
  // Under a minute, not whole minutes, and one minute over ten hours (600 slivers); the first two also over a two-minute
  // window, where they are few.
  for (const [bucketMs, span] of [[1, 10 * CH], [29_999, 10 * CH], [90_500, 10 * CH], [60_000, 10 * CH], [30_000, 120_000], [90_000, 180_000]]) {
    assert.equal(normCapacity({ ...CAP_SLICE(), window: { fromMs: NOW - span, toMs: NOW, bucketMs } }).unreachable, "the report's buckets are not readable", String(bucketMs));
  }
  assert.match(cardText(top({ noTime: true, fromMs: NOW })), /No time in this range yet\. It starts /);
});

test("a machine whose history is not here is no idle machine: all of it is no data, with its reason, and no bar", () => {
  const html = hosts(CAP_SLICE());
  const laptop = hostCard(html, "laptop");
  assert.equal(laptop.split('class="cp-nd-bg"').length - 1, 1, "one stretch of no data over the whole axis");
  assert.ok(!laptop.includes('class="cp-bar"'), "no bar, of any height");
  assert.ok(cardText(laptop).includes("no source here holds its runs (a worker without PI_WORKER_NAME writes no run mirror)"));
  const row = top(CAP_SLICE()).split("<tr>").find((r) => r.includes("<b>laptop</b>"));
  assert.ok(row.includes("all of it"), "its row says all of it is no data");
  const mini2 = hostCard(html, "mini2");
  assert.ok(cardText(mini2).includes("Its history is cut"));
  assert.match(mini2, /<title>[^<]*; part has no data<\/title>/, "the half-covered bucket says so");
});

test("a report with no machine in it says what the report says: that no host ran a job only where the whole history was read", () => {
  const none = (noRun) => cardText(top({ ...CAP_SLICE(), truncated: false, hosts: [], ...(noRun === undefined ? {} : { noRun }) }));
  assert.ok(none("no run in the history read here in this window").includes("No run in the history read here in this window."));
  assert.ok(none(undefined).includes("No host ran a job in this window."), "a slice without the sentence keeps the old one");
});

test("the page is the same bytes for one slice and one now, whatever the order of its machines and buckets", () => {
  const drawn = (c) => top(c) + hosts(c);
  const a = drawn(CAP_SLICE());
  const p = CAP_SLICE();
  p.hosts.reverse();
  for (const h of p.hosts) h.buckets.reverse();
  assert.equal(drawn(p), a);
  for (const word of ["NaN", "undefined", "Infinity"]) assert.ok(!a.includes(word), word);
});

test("hostile text in the slice is escaped or dropped, and a name that is no worker's is counted, never drawn", () => {
  const evil = '"><script>alert(1)</script>';
  const p = CAP_SLICE();
  p.hosts.push({ ...p.hosts[0], name: evil });
  p.hosts[0].facts.projects = [`${evil} 3h`];
  p.hosts[0].facts.memory = `memory ${evil}`;
  p.hosts[0].caveats = [evil, "\u001b]0;title\u0007 bell"];
  p.hosts[0].notes = evil;
  p.hosts[2].notShared = `the run mirror was not read (${evil})`;
  const html = top(p) + hosts(p);
  assert.ok(!html.includes("<script") && html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(!html.includes("\u001b") && !html.includes("\u0007"), "control characters are made visible text");
  assert.ok(html.includes("1 not drawn: not a worker&#39;s name."));
});

test("a bucket with numbers no report can hold is no data, never idle, and facts that are none leave no number", () => {
  const p = CAP_SLICE();
  p.hosts = [p.hosts[0]];
  p.hosts[0].buckets[3] = { ...p.hosts[0].buckets[3], busyMs: CH * 2 };
  p.hosts[0].buckets[5] = { ...p.hosts[0].buckets[5], avgMilli: "lots" };
  assert.equal(hosts(p).split('class="cp-nd-bg"').length - 1, 2);
  const nofacts = CAP_SLICE();
  nofacts.hosts[0].facts = { busy: 5 };
  assert.equal(normCapacity(nofacts).hosts.find((h) => h.name === "mini1").facts ?? null, null);
  assert.ok(cardText(hostCard(hosts(nofacts), "mini1")).includes("No history here."));
});

test("twenty machines are drawn, those with numbers first, and the page says which it left out", () => {
  const p = CAP_SLICE();
  const notShared = p.hosts[2];
  p.hosts = [...Array.from({ length: 22 }, (_, i) => ({ ...notShared, name: `a${String(i).padStart(2, "0")}` })), { ...CAP_SLICE().hosts[0], name: "zz-busy" }, { ...CAP_SLICE().hosts[0], name: "dup" }, { ...notShared, name: "dup" }];
  const html = hosts(p);
  assert.ok(html.indexOf('id="p-cap-zz-busy"') >= 0 && html.indexOf('id="p-cap-zz-busy"') < html.indexOf('id="p-cap-a00"'), "the one with numbers is drawn, first");
  assert.equal(html.split('<div id="p-cap-').length - 1, 20);
  const said = cardText(html);
  assert.match(said, /Machines past the first 20 are not drawn: [^.]*a21[^.]*\./);
  assert.ok(said.includes("1 name the report holds twice is not drawn."));
  assert.ok(!html.includes('id="p-cap-dup"'), "neither copy of a repeated name is believed");
  const q = JSON.parse(JSON.stringify(p));
  q.hosts.reverse();
  assert.equal(normCapacity(q).hosts.map((h) => h.name).join(), normCapacity(p).hosts.map((h) => h.name).join(), "the order of the slice changes nothing");
});
