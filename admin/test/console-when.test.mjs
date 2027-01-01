// The console's one rule for a time on a page (issue #1325, DES-OPERATOR-CONSOLE "readable numbers and local times"): the
// server's words in UTC (`when.mjs`), the browser script's in the reader's zone by the same function, the forms that stay
// whole, and an age that goes on being true on a page left open.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { timelineLocalTime } from "../src/console/history-browser.mjs";
import { html, page } from "../src/console/html.mjs";
import { ageText } from "../src/console/panels/common.mjs";
import { PULSE_CSS } from "../src/console/pulse-css.mjs";
import { CONSOLE_SCRIPT, TIMES_EVERY_MS } from "../src/console/script.mjs";
import { TIME_FORMS, clockHtml, dayText, doneHtml, exactTimeHtml, timeHtml, timeWords, utcText, waitHtml } from "../src/console/when.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Thursday 8 October 2026, 15:39 UTC. */
const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
const said = (ms, now = NOW) => timeWords("ago", ms, now, true);

test("what happened in the last seven days is said as how long ago, then with its day, then its date; hours run past midnight up to twelve", () => {
  const rows = [[0, "now"], [59 * SEC, "now"], [MIN, "1m ago"], [59 * MIN, "59m ago"], [HOUR, "1h ago"], [2 * HOUR - 1, "1h ago"], [15 * HOUR, "15h ago"],
    [16 * HOUR, "yesterday 23:39 UTC"], [39 * HOUR, "yesterday 00:39 UTC"], [40 * HOUR, "Tue 23:39 UTC"], [3 * DAY, "Mon 15:39 UTC"], [6 * DAY, "Fri 15:39 UTC"],
    [7 * DAY, "1 Oct 15:39 UTC"], [300 * DAY, "12 Dec 2025 15:39 UTC"]];
  for (const [back, want] of rows) assert.equal(said(NOW - back), want, `${back / HOUR} hours back`);
  // Ten to one at night: a run of an hour ago is an hour ago, and one of the afternoon before is yesterday's.
  const night = Date.UTC(2026, 9, 9, 0, 50);
  assert.deepEqual([night - HOUR, night - 11 * HOUR, night - 12 * HOUR].map((ms) => said(ms, night)), ["1h ago", "11h ago", "yesterday 12:50 UTC"]);
  // Today's weekday is never said of a week ago: six days back is the furthest.
  for (let h = 12; h < 24 * 20; h += 1) assert.ok(!said(NOW - h * HOUR).startsWith("Thu"), `${h} hours back`);
});

test("an instant to come is no age: it is written whole; up to a minute ahead is now, since two machines' clocks are never equal", () => {
  assert.equal(said(NOW + MIN), "now");
  assert.equal(said(NOW + MIN + 1), null);
  assert.equal(String(timeHtml(NOW + HOUR, NOW)), '<time datetime="2026-10-08T16:39:08.000Z">2026-10-08 16:39 UTC</time>');
});

test("issue #1699: when something was done is a day and a time after the word Done: today, yesterday, and any other day by its name and date", () => {
  const done = (ms) => timeWords("done", ms, NOW, true);
  for (const [back, want] of [[0, "today, at 15:39 UTC"], [15 * HOUR, "today, at 00:39 UTC"], [16 * HOUR, "yesterday, at 23:39 UTC"], [40 * HOUR, "on Tue 6 Oct, at 23:39 UTC"], [7 * DAY, "on Thu 1 Oct, at 15:39 UTC"], [300 * DAY, "on Fri 12 Dec 2025, at 15:39 UTC"]]) assert.equal(done(NOW - back), want, `${back / HOUR} hours back`);
  assert.equal(done(NOW + 10 * HOUR), "on Fri 9 Oct, at 01:39 UTC", "a clock that is ahead still says the day it names");
  assert.equal(String(doneHtml(NOW - 40 * HOUR, NOW)), '<time datetime="2026-10-06T23:39:08.000Z" data-time="done" title="2026-10-06 23:39 UTC">on Tue 6 Oct, at 23:39 UTC</time>');
});

test("the server's <time>: the instant in datetime, its words, and UTC on hover where they do not say it; without a clock the instant whole; unknown stays text", () => {
  assert.equal(String(timeHtml(NOW - 26 * MIN, NOW)), '<time datetime="2026-10-08T15:13:08.000Z" title="2026-10-08 15:13 UTC">26m ago</time>');
  assert.equal(String(timeHtml(NOW - 26 * MIN, NOW, { since: "Asked", cls: "ny__when" })), '<time class="ny__when" datetime="2026-10-08T15:13:08.000Z" title="Asked 2026-10-08 15:13 UTC">26m ago</time>');
  assert.equal(String(timeHtml(NOW)), '<time datetime="2026-10-08T15:39:08.000Z">2026-10-08 15:39 UTC</time>');
  assert.equal(String(exactTimeHtml(NOW - MIN)), '<time datetime="2026-10-08T15:38:08.000Z" data-time="exact">2026-10-08 15:38 UTC</time>');
  assert.equal(String(clockHtml(NOW + HOUR, NOW)), '<time datetime="2026-10-08T16:39:08.000Z" data-time="clock" title="2026-10-08 16:39 UTC">16:39 UTC</time>');
  assert.equal(String(clockHtml(NOW + 10 * HOUR, NOW)), '<time datetime="2026-10-09T01:39:08.000Z" data-time="clock" title="2026-10-09 01:39 UTC">9 Oct 01:39 UTC</time>');
  assert.equal(String(clockHtml(NOW)), '<time datetime="2026-10-08T15:39:08.000Z" data-time="clock">2026-10-08 15:39 UTC</time>');
  assert.equal(String(waitHtml(NOW - 577 * MIN, NOW, { since: "Asked" })), '<time datetime="2026-10-08T06:02:08.000Z" data-time="wait" title="Asked 2026-10-08 06:02 UTC">9h 37m</time>');
  for (const ms of [Number.NaN, 9e15, -1, undefined, null, "2026-10-08"]) for (const draw of [timeHtml, exactTimeHtml, clockHtml, waitHtml]) assert.equal(String(draw(ms, NOW)), "unknown");
  assert.equal(utcText(NOW), "2026-10-08 15:39 UTC");
  // A wait is the durations every page writes.
  for (const ms of [0, 30 * SEC, 59 * MIN, HOUR, 9 * HOUR + 37 * MIN, 30 * HOUR]) assert.equal(timeWords("wait", NOW - ms, NOW, true), ageText(ms));
  // An instant whole in the reader's zone is the timeline's own words for one.
  for (const ms of [NOW, Date.UTC(2026, 0, 1), Date.UTC(2026, 6, 1, 23, 59)]) assert.equal(timeWords("exact", ms, NOW, false), timelineLocalTime(ms));
});

/** Run the console script over `times` (`[iso, text, attributes]`) read at `now` in a zone `offsetMin` east of UTC. */
function inZone(times, offsetMin, { live = false, now = NOW, more = {} } = {}) {
  const RealDate = Date;
  // The script's only zone reads are getTimezoneOffset and the local getters: this Date answers them for a fixed zone, so
  // the test does not depend on the machine's TZ.
  class ZoneDate {
    constructor(v) { this.ms = new RealDate(v).getTime(); this.l = new RealDate(this.ms + offsetMin * 60_000); }
    static now() { return now; }
    static UTC(...a) { return RealDate.UTC(...a); }
    getTime() { return this.ms; }
    getTimezoneOffset() { return -offsetMin; }
  }
  for (const part of ["FullYear", "Month", "Date", "Day", "Hours", "Minutes"]) {
    ZoneDate.prototype[`get${part}`] = function () { return this.l[`getUTC${part}`](); };
    ZoneDate.prototype[`getUTC${part}`] = function () { return new RealDate(this.ms)[`getUTC${part}`](); };
  }
  const timeEl = ([iso, text, more = {}]) => {
    const attrs = { datetime: iso, ...more };
    return { textContent: text, getAttribute: (n) => attrs[n] ?? null, setAttribute: (n, v) => { attrs[n] = v; }, attrs };
  };
  const els = times.map(timeEl);
  const swapped = [timeEl(["2026-10-08T01:05:00.000Z", "2026-10-08 01:05 UTC"])];
  const panel = { hasAttribute: (n) => n === "data-panel", innerHTML: "", querySelector: () => null, contains: () => false, querySelectorAll: (sel) => (sel === "time[datetime]" ? swapped : []) };
  const listeners = new Map();
  function EventSource() { this.readyState = 1; this.addEventListener = (k, fn) => listeners.set(k, fn); this.close = () => {}; }
  const document = {
    body: { getAttribute: (n) => (n === "data-page" ? "overview" : n === "data-live" && live ? "overview" : null) },
    getElementById: (id) => (id === "p-x" ? panel : null),
    querySelectorAll: (sel) => (sel === "time[datetime]" ? els : more[sel] ?? []),
    querySelector: () => null,
    addEventListener() {},
  };
  new Function("document", "location", "history", "EventSource", "Date", "setInterval", CONSOLE_SCRIPT)(document, { hash: "", pathname: "/" }, { replaceState() {} }, live ? EventSource : undefined, ZoneDate, undefined);
  return { els, swapped, panel, listeners, words: els.map((e) => e.textContent), titles: els.map((e) => e.attrs.title) };
}

test("the script says each <time> in the reader's own zone by the same rule, the UTC instant on hover, on load and after a live swap", () => {
  const exact = { "data-time": "exact" }, clock = { "data-time": "clock" };
  const at = "2026-10-08T15:39:08.000Z";
  // Every form in three zones: the zone is the reader's, so no words name one but an instant written whole.
  const times = [["2026-10-08T15:13:08.000Z", "x"], ["2026-10-07T22:30:00.000Z", "x"], ["2026-10-07T12:00:00.000Z", "x"], ["2026-10-05T23:30:00.000Z", "x"], ["2026-09-30T23:30:00.000Z", "x"], [at, "x", exact], ["2026-10-09T01:00:00.000Z", "x", clock], ["2026-10-08T06:02:08.000Z", "x", { "data-time": "wait" }], ["2026-10-09T01:00:00.000Z", "x"]];
  assert.deepEqual(inZone(times, 0).words, ["26m ago", "yesterday 22:30", "yesterday 12:00", "Mon 23:30", "30 Sep 23:30", "2026-10-08 15:39 UTC", "9 Oct 01:00", "9h 37m", "2026-10-09 01:00 UTC"]);
  assert.deepEqual(inZone(times, 120).words, ["26m ago", "17h ago", "yesterday 14:00", "Tue 01:30", "1 Oct 01:30", "2026-10-08 17:39 UTC+2", "9 Oct 03:00", "9h 37m", "2026-10-09 03:00 UTC+2"], "the reader's day is the one that counts: 22:30 UTC is today's in Amsterdam");
  assert.deepEqual(inZone(times, -300).words, ["26m ago", "yesterday 17:30", "yesterday 07:00", "Mon 18:30", "30 Sep 18:30", "2026-10-08 10:39 UTC-5", "20:00", "9h 37m", "2026-10-08 20:00 UTC-5"]);
  assert.equal(inZone([[at, "x", exact]], 330).words[0], "2026-10-08 21:09 UTC+5:30");
  assert.deepEqual(inZone(times, 120).titles.slice(0, 2), ["2026-10-08 15:13 UTC", "2026-10-07 22:30 UTC"]);
  assert.equal(inZone([[at, "x", { title: "Asked 2026-10-08 15:39 UTC" }]], 120).titles[0], "Asked 2026-10-08 15:39 UTC", "what the server says it is the time of stays");
  // Twice is once: the words come from the datetime and the form, never from the words before them.
  const first = inZone(times, 120).words;
  assert.deepEqual(inZone(times.map(([iso, , more], i) => [iso, first[i], more]), 120).words, first);
  // Not an ISO instant (a hand-edited page, a newer server's shape): left exactly as drawn.
  const odd = inZone([["2026-10-08", "kept"], ["<b>", "kept too"]], 120);
  assert.deepEqual([odd.words, odd.titles], [["kept", "kept too"], [undefined, undefined]]);
  // A live update: the swapped panel's own times are said too.
  const live = inZone([[at, "x"]], 60, { live: true });
  live.listeners.get("panel")({ data: JSON.stringify({ id: "p-x", html: "<time>" }) });
  assert.deepEqual([live.panel.innerHTML, live.swapped[0].textContent, live.swapped[0].attrs.title], ["<time>", "14h ago", "2026-10-08 01:05 UTC"]);
});

test("a chart's hours and days are said in the reader's zone as the times beside it are, and the page says which zone", () => {
  const at = Date.UTC(2026, 9, 8, 22);
  const tick = (form, text) => { const el = { textContent: text, getAttribute: (n) => (n === "data-axis-at" ? String(at) : n === "data-axis" ? form : null) }; return el; };
  const said = (offset) => { const [hour, day, zone] = [tick("hour", "22:00"), tick("day", "8 Oct"), { textContent: "UTC" }]; inZone([], offset, { more: { "[data-axis-at]": [hour, day], "[data-axis-zone]": [zone] } }); return [hour.textContent, day.textContent, zone.textContent]; };
  const own = "The hours under a chart are in your own time zone.";
  assert.deepEqual([said(0), said(120), said(-300)], [["22:00", "8 Oct", own], ["00:00", "9 Oct", own], ["17:00", "8 Oct", own]]);
});

test("an age goes on being true on a page left open: the words alone change, under the reader's focus, and nothing read aloud is said again", () => {
  const start = Date.UTC(2026, 9, 24, 12);
  const body = html`<main id="main"><section id="p-a" data-panel><a id="row" href="/runs">gh-1 ${timeHtml(start - 2 * MIN, start)}</a><p id="due">${exactTimeHtml(start + MIN)}</p></section><p role="status">${timeHtml(start - 2 * MIN, start)}</p></main>`;
  const w = runConsoleScript(CONSOLE_SCRIPT, String(page({ title: "x", name: "overview", body, query: "" })));
  const [age, due, aloud] = w.document.querySelectorAll("time");
  const link = w.document.getElementById("row");
  link.focus();
  assert.deepEqual([age, due, aloud].map((t) => t.textContent), ["2m ago", "2026-10-24 12:01 UTC", "2m ago"]);
  w.tick(3 * MIN + TIMES_EVERY_MS);
  assert.equal(age.textContent, "5m ago");
  assert.ok(w.document.querySelector("time") === age && w.document.activeElement === link, "the same element, and the focus where it was");
  assert.equal(due.textContent, "2026-10-24 12:01 UTC", "a deadline that passed is still the instant it was");
  assert.equal(aloud.textContent, "2m ago", "a status region is left as it was read");
});

test("a tab that is shown again says its times at once: a hidden tab's timers run late", () => {
  const start = Date.UTC(2026, 9, 24, 12);
  const w = runConsoleScript(CONSOLE_SCRIPT, String(page({ title: "x", name: "overview", body: html`<main id="main">${timeHtml(start - 2 * MIN, start)}</main>`, query: "", now: start })));
  const age = w.document.querySelector("time");
  // The clock moves and no timer runs, as in a tab the browser froze.
  w.timers.jump(20 * MIN);
  w.document.visibilityState = "hidden";
  w.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(age.textContent, "2m ago", "nothing is said to a tab nobody sees");
  w.document.visibilityState = "visible";
  w.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(age.textContent, "22m ago");
});

test("a calendar day with no time is said as a day, the same for every reader", () => {
  assert.deepEqual([dayText(Date.UTC(2026, 9, 6), NOW), dayText(Date.UTC(2026, 9, 1), null), dayText(Date.UTC(2025, 11, 31), NOW), dayText(Number.NaN, NOW)], ["6 Oct", "1 Oct 2026", "31 Dec 2025", "an unknown day"]);
});

test("ages are read on the console's clock, which the page carries: a computer that is a day behind says what the server drew", () => {
  const drawn = Date.UTC(2026, 9, 25, 12, 0, 0);
  const at = (now) => runConsoleScript(CONSOLE_SCRIPT, String(page({ title: "x", name: "overview", body: html`<main id="main">${timeHtml(drawn - 2 * MIN, drawn)}${timeHtml(drawn - 9 * DAY, drawn)}</main>`, query: "", now })));
  // This DOM's own clock stands at 24 Oct, a day behind.
  const w = at(drawn);
  assert.match(String(page({ title: "x", name: "overview", body: html``, now: drawn })), new RegExp(`<body data-page="overview" data-now="${drawn}">`));
  assert.deepEqual(w.document.querySelectorAll("time").map((t) => t.textContent), ["2m ago", "16 Oct 12:00"]);
  w.tick(5 * MIN);
  assert.equal(w.document.querySelector("time").textContent, "7m ago", "and it goes on from there");
  // A page that carries none is read on this computer's, where an instant of tomorrow is still to come.
  for (const now of [null, 0, Number.NaN, "x"]) assert.equal(at(now).document.querySelector("time").textContent, "2026-10-25 11:58 UTC", String(now));
});

test("data-time names a form, and every form is one the script knows; no golden holds another time attribute", () => {
  const dir = new URL("./fixtures/console/", import.meta.url);
  const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".html"));
  const forms = new Set(), odd = [];
  for (const f of files) for (const [tag] of readFileSync(new URL(f, dir), "utf8").matchAll(/<time\b[^>]*>/g)) {
    const form = /data-time="([^"]*)"/.exec(tag)?.[1];
    if (form !== undefined) forms.add(form);
    if (/\bdata-(?!time=|since\b)/.test(tag)) odd.push(`${f}: ${tag}`);
  }
  assert.deepEqual([...forms].sort(), TIME_FORMS.filter((f) => f !== "ago").sort());
  assert.deepEqual(odd.slice(0, 5), []);
});

test("no page prints an instant the way a machine writes it: each is a <time>, but for the three texts that are quoted as they stand", () => {
  const dir = new URL("./fixtures/console/", import.meta.url);
  const quoted = [
    // A wait's own condition, as its trigger declares it.
    /\bafter \d{4}-\d\d-\d\dT[\d:.]+Z/g,
    // The file a preview would write, and the sentence beside it that names what is in it.
    /It was spent by [\w-]+ at \d{4}-\d\d-\d\dT[\d:.]+Z|&quot;(?:at|since)&quot;: &quot;\d{4}-\d\d-\d\dT[\d:.]+Z&quot;/g,
    // A node of the flows map, whose words a hover tip shows through `textContent`.
    /one-shot, spent \d{4}-\d\d-\d\dT[\d:.]+Z/g,
  ];
  const odd = [];
  let read = 0;
  for (const f of readdirSync(dir, { recursive: true }).filter((n) => n.endsWith(".html"))) {
    read += 1;
    const said = readFileSync(new URL(f, dir), "utf8").replace(/<(script|svg|time|pre|textarea)\b[^]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    for (const [hit] of quoted.reduce((left, one) => left.replace(one, " "), said).matchAll(/.{0,40}\d{4}-\d\d-\d\dT\d\d:\d\d[\d:.]*Z/g)) odd.push(`${f}: ${hit}`);
  }
  assert.ok(read > 1000, `${read} goldens`);
  assert.deepEqual(odd, []);
});

/** Every `<time>` of every golden with the open elements around it: `see(file, form, elements, before)`, `before` the words it follows. */
function timesOfGoldens(see) {
  const dir = new URL("./fixtures/console/", import.meta.url);
  const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "wbr"]);
  let n = 0;
  for (const f of readdirSync(dir, { recursive: true }).filter((name) => name.endsWith(".html"))) {
    const s = readFileSync(new URL(f, dir), "utf8");
    const open = [];
    for (const m of s.matchAll(/<(\/?)([a-z][a-z0-9]*)((?:\s[^<>"]*(?:"[^"]*"[^<>"]*)*)?)(\/?)>/g)) {
      const [, end, tag, attrs, self] = m;
      if (end) { const i = open.findLastIndex((e) => e.tag === tag); if (i >= 0) open.length = i; continue; }
      if (tag === "time") { n += 1; see(f, /data-time="(\w+)"/.exec(attrs)?.[1] ?? "ago", open, s.slice(Math.max(0, m.index - 200), m.index).replace(/<[^>]*>/g, "").replace(/\s+/g, " ")); }
      if (!self && !VOID.has(tag)) open.push({ tag, attrs });
    }
  }
  assert.ok(n > 5000, `${n} times`);
}

test("a region that is read aloud holds whole instants alone: its words are never said again, so an age or a clock there would go stale (#1325)", () => {
  const odd = new Set();
  let live = 0;
  timesOfGoldens((f, form, open) => {
    if (!open.some((e) => /aria-live="(polite|assertive)"|role="(status|alert|log)"/.test(e.attrs))) return;
    live += 1;
    if (form !== "exact") odd.add(`${f}: ${form}`);
  });
  assert.ok(live > 500, `${live} times in one`);
  assert.deepEqual([...odd], []);
});

test("after at or since stands a clock and never an age: build3 at 16:39 (#1325)", () => {
  const odd = new Set();
  timesOfGoldens((f, form, open, before) => {
    // "Looked at 6m ago" is the whole of what it says: at belongs to its verb.
    if (form === "ago" && /\b(?:at|since|until|from) $/i.test(before) && !/Looked at $/.test(before)) odd.add(`${f}: ${before.slice(-40)}`);
  });
  assert.deepEqual([...odd], []);
  // As the reader reads it: the server writes an instant it has no clock for whole, which hid what the script made of it.
  // Issue #1359: the Edit tab no longer dates each host's doctor run (History's What its jobs get, on each machine, does), so a
  // sandbox's is the one left to read.
  for (const [f, says] of [["sandbox-loaded-flow-found.operator", /from its last doctor run at 14:39\b/]]) {
    const w = runConsoleScript(CONSOLE_SCRIPT, readFileSync(new URL(`./fixtures/console/panels/${f}.html`, import.meta.url), "utf8"));
    assert.match(w.document.body.textContent.replace(/\s+/g, " "), says, f);
  }
});

test("a whole instant is written in two parts that do not break, its date and its clock with the zone, and reads and copies as it did", () => {
  const start = Date.UTC(2026, 9, 24, 12);
  const w = runConsoleScript(CONSOLE_SCRIPT, String(page({ title: "x", name: "overview", body: html`<main id="main">${exactTimeHtml(start + 2 * HOUR)}${timeHtml(start - 2 * MIN, start)}</main>`, query: "", now: start })));
  const [whole, age] = w.document.querySelectorAll("time");
  const parts = () => whole.querySelectorAll("span").map((s) => s.textContent);
  assert.deepEqual([whole.textContent, parts(), age.querySelectorAll("span").length], ["2026-10-24 14:00 UTC", ["2026-10-24", "14:00 UTC"], 0]);
  const first = whole.querySelector("span");
  w.tick(3 * MIN);
  assert.ok(whole.querySelector("span") === first, "and said again it is left as it is");
});

test("an age and a clock are one word, which breaks in Home's narrow column alone; a whole instant may break, and does in a phone's stacked row", () => {
  // Held as rules here, since no golden has a layout. A whole instant that could not break once ran over the audit log's next column.
  assert.equal(PULSE_CSS.match(/(?:^|\n)time\b[^{]*\{[^}]*white-space/g)?.length, 1);
  for (const rule of ['time:not([data-time="exact"]), time > span { white-space: nowrap; }', ".wf-act__t, .wf-act__t time { white-space: normal; }", ".tbl--stack .when { white-space: normal; }"]) assert.ok(PULSE_CSS.includes(rule), rule);
});
