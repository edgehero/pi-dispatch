import assert from "node:assert/strict";
import { hrefOf } from "../src/console/addresses.mjs";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { after, test } from "node:test";
import { page, html } from "../src/console/html.mjs";
import { timeHtml } from "../src/console/when.mjs";
import { STREAM_SHUTDOWN as CLIENT_STREAM_SHUTDOWN } from "@edgehero/pi-dispatch/console-client";
import { LIVE_DEFAULTS, makeLiveHub, queryKey, stateOf, TOKENS_BACK_LINE, TOKENS_HELD_LINE } from "../src/console/live.mjs";
import * as realPages from "../src/console/pages.mjs";
import { PAGE_DEADLINE_MS, PAGE_VIEW_GRACE_MS } from "../src/console/page-deadline.mjs";
import { handTime } from "./helpers/hand-time.mjs";
import { createConsoleServer, STREAMS_TOTAL_MAX } from "../src/console/server.mjs";
import { consoleConfig } from "../src/console/config.mjs";
import { SHELL_PANEL_IDS } from "../src/console/shell.mjs";
import { STREAM_ENDS, STREAM_SHUTDOWN } from "../src/console/session-ends.mjs";
import * as sessionsModule from "../src/console/sessions.mjs";

// The console's live hub (issue #641, DES-OPERATOR-CONSOLE "Stream lifecycle"): first on fake responses with the
// ticks driven by hand, then over a real node:http server with the real session store, so the lifecycle claims (a dead
// session ends its stream within one tick, an open stream does not keep a session alive, the caps, the timeouts) are
// held against the code that serves them. Every clock is injected; nothing waits 15 seconds.

const T0 = Date.UTC(2026, 9, 14, 12, 0, 0);
const MIN = 60_000;

function clock(start = T0) {
  let t = start;
  const now = () => t;
  now.advance = (ms) => (t += ms);
  return now;
}

/** setInterval/clearInterval that never fire on their own: the tests call `hub.tick()`. */
function fakeTimers() {
  const timers = { started: 0, cleared: 0, live: 0 };
  timers.setInterval = () => {
    timers.started += 1;
    timers.live += 1;
    return { id: timers.started };
  };
  timers.clearInterval = () => {
    timers.cleared += 1;
    timers.live -= 1;
  };
  return timers;
}

/** A response the hub writes to; `writableLength` is whatever the test says. */
function fakeRes() {
  const res = {
    chunks: [],
    writableLength: 0,
    ended: false,
    destroyed: false,
    write(text) {
      res.chunks.push(text);
      return true;
    },
    end() {
      res.ended = true;
    },
    destroy() {
      res.destroyed = true;
    },
    text() {
      return res.chunks.join("");
    },
    take() {
      const out = res.chunks.join("");
      res.chunks.length = 0;
      return out;
    },
  };
  return res;
}

/** The panel events in a chunk of stream text: `[{seq, id, html}]`. */
function panelsIn(text) {
  return [...text.matchAll(/id: (\S+)\nevent: panel\ndata: (.+)\n\n/g)].map(([, seq, data]) => ({ seq, ...JSON.parse(data) }));
}

/** Every event of one name in a chunk of stream text, its data parsed: `stale`, `fresh`, `end`. */
function eventsIn(text, name) {
  return [...text.matchAll(new RegExp(`(?:^|\n)event: ${name}\ndata: (.*)\n\n`, "g"))].map(([, data]) => JSON.parse(data));
}

/** The names of the events in a chunk of stream text, in order (a ping is `ping`). */
/** What a canned snapshot's one panel says. */
const dataWords = (s) => (s?.activeUnreachable || s?.parkedUnreachable || s?.queue?.fleetDegraded ? "could not be read" : "read");

function namesIn(text) {
  return [...text.matchAll(/(?:^|\n\n)(?:id: [^\n]*\n)?(?:event: (\w+)|: (ping))/g)].map(([, name, ping]) => name ?? ping);
}

const H = (c) => c.repeat(64);
const FILE = { version: 1, generation: 0, tokens: [{ name: "rob", role: "operator", sha256: H("a"), createdAt: "2026-10-01T00:00:00.000Z" }] };

/**
 * A hub on fakes: panels come from `content[page]` (a Map id -> html), sessions from `alive`, and the reason a dead one
 * ended from `reasons` (the store's verdict, faked).
 */
function hubOn({ now = clock(), content = {}, alive = new Set(["s1", "s2", "s3"]), reasons = new Map(), load, ...rest } = {}) {
  const timers = fakeTimers();
  const loads = [];
  const renders = [];
  const logs = [];
  let tokenReads = 0;
  const hub = makeLiveHub({
    loadPageData: load ?? (async (pageName, query) => (loads.push([pageName, queryKey(query)]), { pageName })),
    pagePanels: async (pageName, ctx) => {
      renders.push([pageName, ctx.session.role, queryKey(ctx.query)]);
      const m = content[pageName] ?? new Map([["p-main", `<p>${pageName}</p>`]]);
      return [...m].map(([id, h]) => ({ id, html: `${h}|${ctx.session.role}` }));
    },
    peekSession: (id, file) => (file === FILE && alive.has(id) ? { id } : null),
    readTokens: () => ((tokenReads += 1), { file: FILE }),
    endedReason: (id, file) => (file === FILE && !alive.has(id) ? (reasons.get(id) ?? null) : null),
    now,
    timers,
    log: (line) => logs.push(line),
    random: () => Buffer.from("cafebabe", "hex"),
    // Every page loads every tick here unless a test asks for the cadence (`pageMinMs: undefined` takes the default).
    pageMinMs: {},
    ...rest,
  });
  return { hub, timers, loads, renders, logs, now, alive, reasons, tokenReads: () => tokenReads };
}

const OP = { name: "rob", role: "operator" };
const VIEW = { name: "vic", role: "viewer" };

test("an initial Sandboxes stream never replays a warm view over a fresher HTTP document, even within the data TTL; cursor reconnects keep their cadence", async () => {
  let value = "old shell list", reads = 0;
  const h = hubOn({ pageMinMs: { sandboxes: 5000 }, load: async () => { reads++; return { value }; }, pagePanels: async (_page, { data }) => [{ id: "p-wsbc-now", html: data.value }] });
  try {
    const warm = fakeRes();
    const leave = h.hub.subscribe({ res: warm, sessionId: "s1", session: OP, page: "sandboxes" });
    await h.hub.tick();
    assert.equal(reads, 1);
    value = "fresh HTTP cleanup warning";
    const joined = fakeRes();
    h.hub.subscribe({ res: joined, sessionId: "s2", session: OP, page: "sandboxes" });
    assert.deepEqual(panelsIn(joined.text()), [], "the cached old shell list is not sent while the fresh read is pending");
    await h.hub.tick();
    assert.equal(reads, 2, "the first stream read bypasses the still-young five-second data cache");
    const fresh = panelsIn(joined.take());
    assert.deepEqual(fresh.map((p) => p.html), [value]);
    const reconnect = fakeRes();
    h.hub.subscribe({ res: reconnect, sessionId: "s3", session: OP, page: "sandboxes", lastEventId: fresh[0].seq });
    await h.hub.tick();
    assert.equal(reads, 2, "a cursor reconnect and ordinary ticks retain the data cadence");
    assert.deepEqual(panelsIn(reconnect.text()), []);
    leave();
  } finally { h.hub.close(); }
});

test("new Sandboxes subscriptions joining an older in-flight load coalesce a fresh read afterwards, and a cold view cannot reuse the departed view's data", async () => {
  const now = clock();
  let value = "warm", reads = 0, releaseOld;
  let signalOld;
  const oldStarted = new Promise((resolve) => { signalOld = resolve; });
  const oldRead = new Promise((resolve) => { releaseOld = resolve; });
  const h = hubOn({ now, pageMinMs: { sandboxes: 5000 }, load: async () => {
    reads++;
    const captured = { value };
    if (reads === 2) { signalOld(); await oldRead; }
    return captured;
  }, pagePanels: async (_page, { data }) => [{ id: "p-wsbc-now", html: data.value }] });
  try {
    const warm = fakeRes(), leaves = [];
    leaves.push(h.hub.subscribe({ res: warm, sessionId: "s1", session: OP, page: "sandboxes" }));
    await h.hub.tick(); warm.take();
    now.advance(5000); value = "older in-flight result";
    const running = h.hub.tick(); await oldStarted;
    value = "fresh HTTP warning";
    const joined = [fakeRes(), fakeRes()];
    for (let i = 0; i < joined.length; i++) leaves.push(h.hub.subscribe({ res: joined[i], sessionId: `s${i + 2}`, session: OP, page: "sandboxes" }));
    for (const res of joined) assert.deepEqual(panelsIn(res.text()), [], "no cached replay while an older read is in flight");
    releaseOld(); await running;
    assert.equal(reads, 3, "both new subscribers share exactly one read after the older in-flight read");
    for (const res of joined) assert.deepEqual(panelsIn(res.text()).map((p) => p.html), [value], "the older in-flight result never reaches a fresh document");
    for (const leave of leaves) leave();
    assert.deepEqual(h.hub.size(), { streams: 0, views: 0, timer: false });
    value = "new cold document";
    const cold = fakeRes(); h.hub.subscribe({ res: cold, sessionId: "s1", session: OP, page: "sandboxes" });
    await h.hub.tick();
    assert.equal(reads, 4, "a remaining data-cache entry cannot overwrite a new cold document");
    assert.deepEqual(panelsIn(cold.text()).map((p) => p.html), [value]);
  } finally { releaseOld(); h.hub.close(); }
});

test("failed fresh Sandboxes loads retain HTTP panels and invalidate the old data instead of reviving it after the new subscriber leaves", async () => {
  for (const failure of ["throw", "readFailed"]) {
    let value = "old warm data", mode = "ok", reads = 0;
    const h = hubOn({ pageMinMs: { sandboxes: 5000 }, load: async () => {
      reads++;
      if (mode === "throw") throw new Error("unavailable");
      return { value, ...(mode === "readFailed" ? { readFailed: true } : {}) };
    }, pagePanels: async (_page, { data }) => [{ id: "p-wsbc-now", html: data.value }] });
    try {
      const warm = fakeRes(); h.hub.subscribe({ res: warm, sessionId: "s1", session: OP, page: "sandboxes" });
      await h.hub.tick(); warm.take();
      mode = failure; value = "degraded data must not replace HTTP";
      const joined = fakeRes();
      const leave = h.hub.subscribe({ res: joined, sessionId: "s2", session: OP, page: "sandboxes" });
      await h.hub.tick();
      assert.deepEqual(panelsIn(joined.text()), [], `${failure}: preserve the HTTP document, never old or degraded panels`);
      assert.deepEqual(namesIn(joined.text()), ["stale"], `${failure}: report the failed fresh load`);
      const before = reads; leave(); mode = "ok"; value = "recovered fresh data";
      await h.hub.tick();
      assert.equal(reads, before + 1, `${failure}: the old data cache was invalidated before the failed refresh`);
      assert.deepEqual(panelsIn(warm.take()).map((p) => p.html), [value]);
    } finally { h.hub.close(); }
  }
});

test("a new stream gets every panel first; later ticks send only the panels that changed, under a new id", async () => {
  const content = { overview: new Map([["p-a", "a1"], ["p-b", "b1"]]) };
  const h = hubOn({ content });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  const first = panelsIn(res.take());
  assert.deepEqual(first.map((p) => [p.id, p.html]), [["p-a", "a1|operator"], ["p-b", "b1|operator"]]);
  assert.equal(new Set(first.map((p) => p.seq)).size, 1, "one id for one render");
  assert.match(first[0].seq, /^cafebabe-\d+$/, "the id carries the process epoch");

  await h.hub.tick();
  assert.equal(res.take(), "", "nothing changed, nothing is sent");

  content.overview.set("p-b", "b2");
  await h.hub.tick();
  const next = panelsIn(res.take());
  assert.deepEqual(next.map((p) => [p.id, p.html]), [["p-b", "b2|operator"]]);
  assert.notEqual(next[0].seq, first[0].seq);
});

test("an age that moved sends no panel: the words of a <time> are the page's own to say again; an instant that moved is a change (#1325)", async () => {
  const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
  const row = (ms, now) => String(timeHtml(ms, now, { since: "Asked" }));
  const content = { overview: new Map([["p-a", row(NOW - 26 * 60_000, NOW)]]) };
  const h = hubOn({ content });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  assert.match(panelsIn(res.take())[0].html, />26m ago</);
  content.overview.set("p-a", row(NOW - 26 * 60_000, NOW + 60_000));
  await h.hub.tick();
  assert.equal(res.take(), "", "a minute later the same panel says 27m ago, and nothing is sent");
  // A stream that joins now gets the panel as it is drawn now.
  const later = fakeRes();
  h.hub.subscribe({ res: later, sessionId: "s2", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  assert.match(panelsIn(later.take())[0].html, />27m ago</);
  content.overview.set("p-a", row(NOW - 25 * 60_000, NOW + 60_000));
  await h.hub.tick();
  assert.match(panelsIn(res.take())[0].html, />26m ago</, "another instant is another panel, also where it reads as one before it did");
  content.overview.set("p-a", `${row(NOW - 25 * 60_000, NOW + 60_000)} and more`);
  await h.hub.tick();
  assert.equal(panelsIn(res.take()).length, 1, "and so are any words outside a <time>");
});

test("a panel drawn over a read that failed is sent once too while its ages move: an outage redraws no panel each minute (#1325)", async () => {
  const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
  let now = NOW;
  const h = hubOn({ load: async () => ({ readFailed: true }), pagePanels: async () => [{ id: "p-a", html: `could not be read; last read ${timeHtml(NOW - 26 * 60_000, now)}` }] });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  assert.match(panelsIn(res.take())[0].html, />26m ago</);
  now += 60_000;
  await h.hub.tick();
  assert.equal(res.take(), "", "a minute later the panel says 27m ago, and nothing is sent");
});

test("one loadPageData per page and query per tick, however many streams; one render per view (page, query, role, name)", async () => {
  const h = hubOn();
  const subs = [
    ["s1", OP, "overview", {}],
    ["s2", OP, "overview", {}],
    ["s3", VIEW, "overview", {}],
    ["s1", OP, "runs", { repo: "a/b" }],
    ["s2", OP, "runs", { repo: "a/b" }],
    ["s3", VIEW, "runs", { repo: "c/d" }],
  ];
  const resps = subs.map(([sessionId, session, pageName, query]) => {
    const res = fakeRes();
    h.hub.subscribe({ res, sessionId, session, page: pageName, query });
    return res;
  });
  await h.hub.tick();
  h.loads.length = 0;
  h.renders.length = 0;
  const reads = h.tokenReads();
  await h.hub.tick();
  assert.deepEqual(h.loads.sort(), [["overview", "{}"], ["runs", '{"repo":"a/b"}'], ["runs", '{"repo":"c/d"}']]);
  assert.equal(h.renders.length, 4, "overview x {operator rob, viewer vic}, runs a/b x operator, runs c/d x viewer");
  assert.equal(h.tokenReads() - reads, 1, "ONE read of the tokens file per tick, for every stream");
  assert.match(resps[2].text(), /p-main.*overview<\/p>\|viewer/, "the viewer got the viewer's render");
  assert.equal(queryKey({ b: 1, a: 2 }), queryKey({ a: 2, b: 1 }), "equal queries share a key whatever their order");
});

test("SECURITY: a viewer and an operator on the same page and query never share a render; the viewer's events carry no failedReason", async () => {
  const REASON = "failedReason: token for alice@example.test refused";
  const h = hubOn({ content: {} });
  // A renderer that, like the real fleet panel, adds the free text for an operator only.
  const hub = makeLiveHub({
    loadPageData: async () => ({ reason: REASON }),
    pagePanels: async (pageName, ctx) => [{ id: "p-failed", html: ctx.session.role === "operator" ? `<p>${ctx.data.reason}</p>` : "<p>j7 failed</p>" }],
    peekSession: (id) => ({ id }),
    readTokens: () => ({ file: FILE }),
    timers: h.timers,
  });
  const op = fakeRes();
  const viewer = fakeRes();
  const lateViewer = fakeRes();
  hub.subscribe({ res: op, sessionId: "s1", session: OP, page: "fleet", query: {} });
  await hub.tick();
  // The operator's view is cached now; a viewer subscribing after must not be served from it.
  hub.subscribe({ res: viewer, sessionId: "s2", session: VIEW, page: "fleet", query: {} });
  await hub.tick();
  const opSeq = panelsIn(op.text())[0].seq;
  hub.subscribe({ res: lateViewer, sessionId: "s3", session: { name: "vic", role: "viewer" }, page: "fleet", query: {}, lastEventId: opSeq });
  await hub.tick();
  assert.ok(op.text().includes(REASON));
  for (const res of [viewer, lateViewer]) {
    assert.ok(!res.text().includes("failedReason") && !res.text().includes("alice@"), res.text());
    assert.deepEqual(panelsIn(res.text()).map((p) => p.html), ["<p>j7 failed</p>"]);
  }
  hub.close();
});

test("a runs view is loaded at most every pageMinMs (5 s), not every tick; other pages load every tick; a new filter loads at once", async () => {
  // The run detail is held to 2 s since issue #644 made it live (its load reads a record and searches for children),
  // and a resident's page as it is since issue #1167 (its living page, its questions' records, its files and its run
  // checks).
  assert.deepEqual(LIVE_DEFAULTS.pageMinMs, { setup: 2000, "setup-talk": 2000, sandboxes: 5000, runs: 5000, run: 2000, tasks: 2000, task: 2000, "task-new": 2000, parked: 5000, fault: 5000, resident: 2000, "resident-messages": 2000, "resident-history": 2000, "project-skills": 3000, council: 2000, projects: 5000, "project-home": 5000, "project-main": 5000, "project-views": 5000, "host-add": 2000, "host-retire": 5000, upgrade: 2000 });
  const now = clock();
  const h = hubOn({ now, pageMinMs: undefined });
  h.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "runs", query: { q: "zz1" } });
  h.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "overview", query: {} });
  h.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "resident", query: { name: "triage" } });
  await h.hub.tick();
  const count = (page) => h.loads.filter(([p]) => p === page).length;
  assert.deepEqual([count("runs"), count("overview"), count("resident")], [1, 1, 1]);
  for (let i = 0; i < 4; i++) {
    now.advance(1000);
    await h.hub.tick();
  }
  assert.deepEqual([count("runs"), count("overview")], [1, 5], "four ticks inside 5 s: the runs data is reused");
  assert.equal(count("resident"), 3, "a resident's page is read every other second: at 0, 2 and 4 s");
  const viewer = fakeRes();
  h.hub.subscribe({ res: viewer, sessionId: "s2", session: VIEW, page: "runs", query: { q: "zz1" } });
  await h.hub.tick();
  assert.equal(count("runs"), 1, "a new view of the same runs query is drawn from the held data");
  assert.equal(panelsIn(viewer.text()).length, 1, "and drawn at once");
  h.hub.subscribe({ res: fakeRes(), sessionId: "s3", session: OP, page: "runs", query: { q: "zz2" } });
  await h.hub.tick();
  assert.equal(count("runs"), 2, "another filter is its own data key, loaded at once");
  now.advance(1000);
  await h.hub.tick();
  assert.equal(count("runs"), 3, "5 s after its last load, zz1 is read again (zz2 is not yet)");
});

test("a page whose data says so is read at every check, whatever its pace is, and at its pace again once it does not (#1329)", async () => {
  const now = clock();
  let shown = true, reads = 0;
  const h = hubOn({ now, pageMinMs: { "project-views": 5000 }, load: async () => { reads++; return shown ? { eachCheck: true } : {}; } });
  h.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "project-views", query: { id: "web" } });
  await h.hub.tick();
  const over = async (checks) => { const before = reads; for (let i = 0; i < checks; i++) { now.advance(1000); await h.hub.tick(); } return reads - before; };
  assert.equal(await over(3), 3);
  shown = false;
  assert.equal(await over(4), 1, "the read that says it no longer does, and then its own 5 s");
  h.hub.close();
});

// Issue #1175: an answer this console wrote drops every kept load, so Parked (5 s), a run's page and a resident's page
// (2 s) read again at the next tick instead of redrawing, over the page the browser reloads, what they held before it;
// and a load in flight across the drop is drawn by its tick but never kept.
test("forget drops every kept page load: the next tick reads Parked again, and a load in flight across it is not kept", async () => {
  const now = clock();
  let value = "before", reads = 0, release = null, started = null;
  const h = hubOn({ now, pageMinMs: { parked: 5000 }, load: async () => {
    reads++;
    if (started) { const s = started; started = null; s(); await new Promise((r) => { release = r; }); }
    return { value };
  }, pagePanels: async (_page, { data }) => [{ id: "p-pk", html: data.value }] });
  try {
    h.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "parked" });
    await h.hub.tick();
    now.advance(1000);
    await h.hub.tick();
    assert.equal(reads, 1, "kept for its pageMinMs");
    value = "after";
    h.hub.forget();
    now.advance(1000);
    await h.hub.tick();
    assert.equal(reads, 2, "read again at once after the drop");
    // A load in flight as the drop lands: drawn by its tick, never kept for the next one.
    now.advance(5000);
    value = "in flight";
    const begun = new Promise((r) => { started = r; });
    const ticking = h.hub.tick();
    await begun;
    h.hub.forget();
    value = "after the second drop";
    release();
    await ticking;
    assert.equal(reads, 3);
    now.advance(1000);
    await h.hub.tick();
    assert.equal(reads, 4, "the load begun before the drop was not kept");
  } finally { h.hub.close(); }
});

test("a load says who will see it and that it is the hub's: viewers alone are told as a viewer, a load an operator's stream shows names no role, every one is marked live, and the console's readOnly rides along (#737)", async () => {
  const now = clock();
  const whos = [];
  const h = hubOn({ now, pageMinMs: { parked: 5000 }, load: async (pageName, query, who) => (whos.push([pageName, who]), { pageName }) });
  h.hub.subscribe({ res: fakeRes(), sessionId: "s3", session: VIEW, page: "parked", query: {} });
  h.hub.subscribe({ res: fakeRes(), sessionId: "s3", session: VIEW, page: "fleet", query: {} });
  await h.hub.tick();
  assert.deepEqual(whos.sort(), [["fleet", { role: "viewer", readOnly: false, live: true }], ["parked", { role: "viewer", readOnly: false, live: true }]]);
  // An operator's stream joins inside the parked page's 5 s: the viewers' load is not reused for it, and the load it
  // makes names no role (one load serves both, so it never reads as an operator's own).
  const parkedLoads = () => whos.filter(([pageName]) => pageName === "parked").map(([, who]) => who);
  whos.length = 0;
  now.advance(1000);
  h.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "parked", query: {} });
  await h.hub.tick();
  assert.deepEqual(parkedLoads(), [{ readOnly: false, live: true }]);
  // That load is reused for everyone within its window.
  whos.length = 0;
  now.advance(1000);
  await h.hub.tick();
  assert.deepEqual(parkedLoads(), []);
  assert.ok(whos.every(([pageName, who]) => pageName === "fleet" && who.role === "viewer"), "the fleet page is still the viewer's alone");
  // A read-only console says so on every load.
  const ro = [];
  const r = hubOn({ readOnly: true, load: async (pageName, query, who) => (ro.push(who), {}) });
  r.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "parked", query: {} });
  await r.hub.tick();
  assert.ok(ro.length > 0 && ro.every((who) => JSON.stringify(who) === '{"readOnly":true,"live":true}'), JSON.stringify(ro));
});

test("the canonical query key is the injected one (pages.mjs's pageQueryString): queries it calls equal share one load", async () => {
  const loads = [];
  const h = hubOn({ content: {} });
  const hub = makeLiveHub({
    loadPageData: async (pageName, query) => (loads.push(query), {}),
    pagePanels: async () => [{ id: "p-runs", html: "x" }],
    peekSession: (id) => ({ id }),
    readTokens: () => ({ file: FILE }),
    timers: h.timers,
    queryKeyOf: realPages.pageQueryString,
    pageMinMs: {},
  });
  hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "runs", query: { filter: { repo: "a/b" }, before: null, extra: 1 } });
  hub.subscribe({ res: fakeRes(), sessionId: "s2", session: OP, page: "runs", query: { filter: { repo: "a/b" } } });
  await hub.tick();
  loads.length = 0;
  await hub.tick();
  assert.equal(loads.length, 1);
  hub.close();
});

/** The data's part of a query as pages.mjs words it (issue #737): the overview's parameters only regroup one load. */
const OVERVIEW_DATA = (pageName, query) => (pageName === "overview" ? {} : query);
const OVERVIEW_QUERIES = Object.freeze([{ rows: "project", zoom: "3h" }, { rows: "host", zoom: "24h" }, { rows: "project", zoom: "1h", project: "web" }]);

test("the data key (issue #737): an overview's three queries share one load per tick, made with dataQueryOf's query; each view is drawn with its own whole query", async () => {
  const loads = [];
  const renders = [];
  const h = hubOn({ content: {} });
  const hub = makeLiveHub({
    loadPageData: async (pageName, query) => (loads.push([pageName, queryKey(query)]), { pageName, load: loads.length }),
    pagePanels: async (pageName, ctx) => (renders.push([pageName, queryKey(ctx.query), ctx.data.load]), [{ id: "p-main", html: `${pageName} ${queryKey(ctx.query)}` }]),
    peekSession: (id) => ({ id }),
    readTokens: () => ({ file: FILE }),
    timers: h.timers,
    pageMinMs: {},
    dataQueryOf: OVERVIEW_DATA,
  });
  const resps = OVERVIEW_QUERIES.map((query, i) => {
    const res = fakeRes();
    hub.subscribe({ res, sessionId: `s${i + 1}`, session: OP, page: "overview", query });
    return res;
  });
  hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "runs", query: { repo: "a/b" } });
  hub.subscribe({ res: fakeRes(), sessionId: "s2", session: OP, page: "runs", query: { repo: "c/d" } });
  await hub.tick();
  loads.length = 0;
  renders.length = 0;
  await hub.tick();
  assert.deepEqual(loads.sort(), [["overview", "{}"], ["runs", '{"repo":"a/b"}'], ["runs", '{"repo":"c/d"}']], "one overview load for its three queries, asked with {}; another page's queries still load apart");
  const overview = renders.filter(([p]) => p === "overview");
  assert.deepEqual(overview.map(([, q]) => q).sort(), OVERVIEW_QUERIES.map(queryKey).sort(), "one render per view, each with its whole query");
  assert.equal(new Set(overview.map(([, , load]) => load)).size, 1, "every overview view drawn from the one load");
  resps.forEach((res, i) => assert.deepEqual(panelsIn(res.text()).map((p) => p.html), [`overview ${queryKey(OVERVIEW_QUERIES[i])}`], `stream ${i + 1} holds its own query's panels`));
  hub.close();
});

test("the data key carries a failure (issue #737): an overview load that fails is logged once for all its queries, and a stream joining a held view of it is told stale first", async () => {
  let fail = false;
  const loads = [];
  const h = hubOn({
    dataQueryOf: OVERVIEW_DATA,
    load: async (pageName, query) => {
      loads.push(queryKey(query));
      if (fail) throw Object.assign(new Error("x"), { code: "ECONNREFUSED" });
      return { pageName };
    },
  });
  const a = fakeRes();
  const b = fakeRes();
  h.hub.subscribe({ res: a, sessionId: "s1", session: OP, page: "overview", query: OVERVIEW_QUERIES[1] });
  h.hub.subscribe({ res: b, sessionId: "s2", session: OP, page: "overview", query: OVERVIEW_QUERIES[0] });
  await h.hub.tick();
  assert.deepEqual([namesIn(a.take()), namesIn(b.take())], [["fresh", "panel"], ["fresh", "panel"]]);
  fail = true;
  for (let i = 0; i < 3; i++) await h.hub.tick();
  assert.deepEqual(h.logs, ["console: live data for page overview failed (ECONNREFUSED); its streams keep their last panels"], "one key, said once while it lasts, whatever the queries");
  assert.deepEqual([namesIn(a.take()), namesIn(b.take())], [["stale"], ["stale"]]);
  // Another tab of a's view (the same person and query): the view is held, and its key still fails.
  const c = fakeRes();
  h.hub.subscribe({ res: c, sessionId: "s1", session: OP, page: "overview", query: OVERVIEW_QUERIES[1] });
  assert.deepEqual(namesIn(c.take()), ["stale", "panel"], "told stale before the held view, never fresh");
  fail = false;
  loads.length = 0;
  await h.hub.tick();
  assert.deepEqual(loads, ["{}"], "one load again for the three streams");
  assert.deepEqual(h.logs.slice(1), ["console: live data for page overview is read again"]);
  assert.deepEqual([a, b, c].map((res) => namesIn(res.take())), [["fresh"], ["fresh"], ["fresh"]]);
});

test("the data key carries a page's cadence (issue #737): a pageMinMs load is reused across the page's queries, and a new query is drawn at once from it", async () => {
  const now = clock();
  const h = hubOn({ now, dataQueryOf: OVERVIEW_DATA, pageMinMs: { overview: 5000 } });
  h.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "overview", query: OVERVIEW_QUERIES[0] });
  await h.hub.tick();
  assert.equal(h.loads.length, 1);
  now.advance(1000);
  const late = fakeRes();
  h.hub.subscribe({ res: late, sessionId: "s2", session: VIEW, page: "overview", query: OVERVIEW_QUERIES[2] });
  await h.hub.tick();
  assert.equal(h.loads.length, 1, "another query of the page: the held load");
  assert.deepEqual(panelsIn(late.text()).map((p) => p.html), ["<p>overview</p>|viewer"], "and drawn at once");
  for (let i = 0; i < 3; i++) {
    now.advance(1000);
    await h.hub.tick();
  }
  assert.equal(h.loads.length, 1, "inside 5 s: still the one load");
  now.advance(1000);
  await h.hub.tick();
  assert.deepEqual(h.loads, [["overview", "{}"], ["overview", "{}"]], "5 s after it, one new load for both queries");
});

test("Last-Event-ID equal to the view's current id sends no panel at subscribe, only its state; any other id gets the whole view again", async () => {
  const h = hubOn({ content: { fleet: new Map([["p-x", "x"], ["p-y", "y"]]) } });
  const a = fakeRes();
  h.hub.subscribe({ res: a, sessionId: "s1", session: OP, page: "fleet", query: {} });
  await h.hub.tick();
  const seq = panelsIn(a.take())[0].seq;

  const same = fakeRes();
  h.hub.subscribe({ res: same, sessionId: "s2", session: OP, page: "fleet", query: {}, lastEventId: seq });
  assert.deepEqual(namesIn(same.take()), ["fresh"], "it already holds this exact view: told it is current, and nothing else");
  await h.hub.tick();
  assert.equal(same.text(), "", "and nothing changed since");

  const stale = fakeRes();
  h.hub.subscribe({ res: stale, sessionId: "s3", session: OP, page: "fleet", query: {}, lastEventId: "cafebabe-0" });
  assert.deepEqual(panelsIn(stale.text()).map((p) => p.id), ["p-x", "p-y"], "an old id gets the whole view at once, from the cache");
});

test("Last-Event-ID with the view's counter but another epoch (an id from before a restart) gets the whole view", async () => {
  const h = hubOn({ content: { fleet: new Map([["p-x", "x"], ["p-y", "y"]]) } });
  const a = fakeRes();
  h.hub.subscribe({ res: a, sessionId: "s1", session: OP, page: "fleet", query: {} });
  await h.hub.tick();
  const seq = panelsIn(a.take())[0].seq;
  const [epoch, counter] = seq.split("-");
  assert.equal(epoch, "cafebabe");
  const restarted = fakeRes();
  h.hub.subscribe({ res: restarted, sessionId: "s2", session: OP, page: "fleet", query: {}, lastEventId: `deadbeef-${counter}` });
  assert.deepEqual(panelsIn(restarted.text()).map((p) => [p.id, p.seq]), [["p-x", seq], ["p-y", seq]], "the same counter under another epoch never matches");
});

test("a ping every pingMs on the injected clock, and none before", async () => {
  const now = clock();
  const h = hubOn({ now });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  res.take();
  now.advance(LIVE_DEFAULTS.pingMs - 1);
  await h.hub.tick();
  assert.equal(res.take(), "");
  now.advance(1);
  await h.hub.tick();
  assert.equal(res.take(), ": ping\n\n");
  now.advance(1000);
  await h.hub.tick();
  assert.equal(res.take(), "", "the next one is another pingMs away");
});

test("a stream whose socket buffer passes 2 MiB is cut (destroyed, not ended), whether found at a tick or right after a write", async () => {
  const content = { overview: new Map([["p-a", "a1"]]) };
  const h = hubOn({ content });
  const stalled = fakeRes();
  const healthy = fakeRes();
  h.hub.subscribe({ res: stalled, sessionId: "s1", session: OP, page: "overview", query: {} });
  h.hub.subscribe({ res: healthy, sessionId: "s2", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  stalled.writableLength = LIVE_DEFAULTS.maxBufferBytes;
  content.overview.set("p-a", "a2");
  await h.hub.tick();
  assert.equal(stalled.destroyed, false, "exactly the limit is still kept");
  stalled.writableLength = LIVE_DEFAULTS.maxBufferBytes + 1;
  await h.hub.tick();
  assert.equal(stalled.destroyed, true);
  assert.equal(stalled.ended, false, "a reader that does not read gets no goodbye queued behind its backlog");
  assert.equal(h.hub.size().streams, 1);

  // Over the limit because of what the hub itself just wrote.
  const filling = fakeRes();
  filling.write = (text) => {
    filling.chunks.push(text);
    filling.writableLength += 3 * 1024 * 1024;
    return false;
  };
  h.hub.subscribe({ res: filling, sessionId: "s3", session: OP, page: "overview", query: {} });
  assert.equal(filling.destroyed, true, "the cached view's first panel pushed it over");
  assert.equal(h.hub.size().streams, 1);
  assert.equal(healthy.destroyed, false);
});

test("a session that fails peek gets event: end whose data names why (never empty: a browser drops a data-less event); others go on", async () => {
  const h = hubOn();
  const gone = fakeRes();
  const kept = fakeRes();
  h.hub.subscribe({ res: gone, sessionId: "s1", session: OP, page: "overview", query: {} });
  h.hub.subscribe({ res: kept, sessionId: "s2", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  h.alive.delete("s1");
  h.reasons.set("s1", "revoked");
  await h.hub.tick();
  assert.match(gone.text(), /event: end\ndata: \{"ended":"revoked"\}\n\n$/);
  assert.equal(gone.ended, true);
  assert.equal(kept.ended, false);
  assert.equal(h.hub.size().streams, 1);

  // The reason is the verdict's, held to STREAM_ENDS: `restart` (this process opened the stream), a word the page does
  // not know, a verdict that throws and no verdict at all each end with null, never with the verdict's own bytes.
  for (const [label, endedReason] of [["restart", () => "restart"], ["unknown word", () => "<b>gone</b>"], ["throws", () => { throw new Error("boom"); }], ["absent", undefined]]) {
    // An `endedReason: undefined` in `rest` replaces the fake's own, so "absent" is the hub's default.
    const g = hubOn({ endedReason });
    const res = fakeRes();
    g.hub.subscribe({ res, sessionId: "s1", session: OP, page: "overview", query: {} });
    g.alive.delete("s1");
    await g.hub.tick();
    assert.deepEqual(eventsIn(res.text(), "end"), [{ ended: null }], label);
  }
});

test("the end's data: every STREAM_ENDS word as given, anything else null, and a shutdown word the terminal client shares", async () => {
  // The terminal chat (worker/src/console-client.mjs) cannot import the admin package, so it writes the word out; this
  // pin is what keeps the two from drifting (the client treats it as a dropped connection, not a sign-out).
  assert.equal(CLIENT_STREAM_SHUTDOWN, STREAM_SHUTDOWN);
  assert.ok(STREAM_ENDS.includes(STREAM_SHUTDOWN) && !STREAM_ENDS.includes("restart"));
  for (const reason of [...STREAM_ENDS, "restart", "Revoked", " idle", "", null, undefined, 7, { ended: "idle" }]) {
    const h = hubOn();
    const res = fakeRes();
    h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "overview", query: {} });
    h.hub.endSession("s1", reason);
    const ends = eventsIn(res.text(), "end");
    assert.deepEqual(ends, [{ ended: STREAM_ENDS.includes(reason) ? reason : null }], JSON.stringify(reason));
    assert.doesNotMatch(res.text(), /event: end\ndata: (\{\})?\n/, "never an end with empty data");
  }
});

test("endSession ends that session's streams at once; close ends all and stops the timer; a subscribe after close is ended", async () => {
  const h = hubOn();
  const a1 = fakeRes();
  const a2 = fakeRes();
  const b = fakeRes();
  h.hub.subscribe({ res: a1, sessionId: "s1", session: OP, page: "overview", query: {} });
  h.hub.subscribe({ res: a2, sessionId: "s1", session: OP, page: "runs", query: {} });
  h.hub.subscribe({ res: b, sessionId: "s2", session: OP, page: "overview", query: {} });
  h.hub.endSession("s1", "elsewhere");
  assert.equal(a1.ended && a2.ended, true);
  assert.deepEqual([eventsIn(a1.text(), "end"), eventsIn(a2.text(), "end")], [[{ ended: "elsewhere" }], [{ ended: "elsewhere" }]]);
  assert.equal(b.ended, false);
  h.hub.close();
  assert.equal(b.ended, true);
  assert.deepEqual(eventsIn(b.text(), "end"), [{ ended: "shutdown" }], "the console stopping is shutdown, never a sign-out reason");
  assert.deepEqual(h.hub.size(), { streams: 0, views: 0, timer: false });
  const late = fakeRes();
  h.hub.subscribe({ res: late, sessionId: "s2", session: OP, page: "overview", query: {} });
  assert.equal(late.ended, true);
});

test("the timer runs only while a stream is open: started by the first, cleared when the last leaves, started again by the next", async () => {
  const h = hubOn();
  assert.equal(h.timers.started, 0);
  const u1 = h.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "overview", query: {} });
  const u2 = h.hub.subscribe({ res: fakeRes(), sessionId: "s2", session: OP, page: "overview", query: {} });
  assert.equal(h.timers.started, 1, "one timer, however many streams");
  u1();
  assert.equal(h.timers.live, 1);
  u2();
  u2();
  assert.equal(h.timers.live, 0, "the last stream gone, the poll stops");
  assert.equal(h.hub.size().views, 0, "and its rendered view is forgotten");
  h.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "overview", query: {} });
  assert.equal(h.timers.started, 2);
  h.hub.close();
  assert.equal(h.timers.live, 0);
});

test("a page whose data load or render throws costs that key one tick; the other keys and the loop go on, and the log names no message", async () => {
  let failing = true;
  const h = hubOn({
    load: async (pageName) => {
      if (pageName === "fleet" && failing) {
        const e = new Error("connect ECONNREFUSED 10.0.0.9:6379 password=hunter2");
        e.code = "ECONNREFUSED";
        throw e;
      }
      return {};
    },
  });
  const bad = fakeRes();
  const good = fakeRes();
  h.hub.subscribe({ res: bad, sessionId: "s1", session: OP, page: "fleet", query: {} });
  h.hub.subscribe({ res: good, sessionId: "s2", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  assert.equal(panelsIn(good.text()).length, 1);
  assert.deepEqual(namesIn(bad.text()), ["stale"], "no panel, only stale (issue #737)");
  assert.deepEqual(eventsIn(bad.text(), "stale"), [{ since: null, what: "data" }], "nothing was drawn before, so no time; the page's own data failed");
  assert.equal(bad.ended || bad.destroyed, false, "a failed load does not end the stream");
  assert.deepEqual(h.logs, ["console: live data for page fleet failed (ECONNREFUSED); its streams keep their last panels"]);
  await h.hub.tick();
  await h.hub.tick();
  assert.equal(h.logs.length, 1, "a lasting failure is said once, not every second");
  assert.equal(eventsIn(bad.text(), "stale").length, 1, "and told to the stream once");
  assert.deepEqual(eventsIn(good.text(), "stale"), [], "another key's stream is not told");
  failing = false;
  await h.hub.tick();
  assert.equal(panelsIn(bad.text()).length, 1, "it recovers on the next tick");
  assert.deepEqual(namesIn(bad.text()), ["stale", "fresh", "panel"], "fresh before the panels it brings: the state first (issue #737)");
  assert.deepEqual(h.logs.slice(1), ["console: live data for page fleet is read again"]);
});

test("a tokens file that cannot be read ends no stream and writes no panel or entry; stale once, one log line, pings go on; its return judges and draws", async () => {
  // Each way the file can be unusable: the reader throws, it refuses (no file), or the file holds no token list (which
  // the store would read as "nobody holds a token" and end every session over).
  for (const [label, unusable] of [["throws", () => { throw new Error("EACCES"); }], ["refused", () => ({ refusal: "the tokens file is readable by others" })], ["no list", () => ({ file: { version: 1, generation: 0 } })], ["nothing", () => null]]) {
    const now = clock();
    let read = () => ({ file: FILE });
    const content = { overview: new Map([["p-a", "a1"]]) };
    const entries = [{ id: "1-1", kind: "assistant", ts: T0, text: "one", tool: null, error: false, truncated: false, outcome: null }];
    const h = hubOn({
      now,
      content,
      readTokens: () => read(),
      transcriptSince: async (jobId, after) => {
        const rows = entries.filter((e) => after === null || e.id > after);
        return { entries: rows, next: rows.at(-1)?.id ?? after, ended: false, outcome: null };
      },
    });
    const page = fakeRes();
    const live = fakeRes();
    h.hub.subscribe({ res: page, sessionId: "s1", session: OP, page: "overview", query: {} });
    h.hub.subscribeTranscript({ res: live, sessionId: "s2", session: OP, jobId: "j1" });
    await h.hub.tick();
    page.take();
    live.take();

    read = unusable;
    // A dead session, new panels and a new entry, all waiting behind the unreadable file.
    h.alive.delete("s2");
    h.reasons.set("s2", "revoked");
    content.overview.set("p-a", "a2");
    entries.push({ ...entries[0], id: "1-2", text: "two" });
    now.advance(LIVE_DEFAULTS.pingMs);
    await h.hub.tick();
    now.advance(1000);
    await h.hub.tick();
    assert.deepEqual(namesIn(page.take()), ["stale", "ping"], `${label}: the page stream is told once, and pinged`);
    assert.deepEqual(namesIn(live.take()), ["ping"], `${label}: a transcript stream gets no stale, no entry, no end`);
    assert.equal(page.ended || live.ended, false, `${label}: no stream is ended by an unjudged file`);
    assert.deepEqual(h.logs, [TOKENS_HELD_LINE], `${label}: said once`);
    assert.equal(h.hub.size().streams, 2);

    read = () => ({ file: FILE });
    await h.hub.tick();
    const back = page.take();
    assert.deepEqual(namesIn(back), ["fresh", "panel"], `${label}: fresh, then the panels it missed`);
    assert.deepEqual(panelsIn(back).map((p) => p.html), ["a2|operator"]);
    assert.deepEqual(eventsIn(live.take(), "end"), [{ ended: "revoked" }], `${label}: the session that died meanwhile ends now, with its reason`);
    assert.deepEqual(h.logs, [TOKENS_HELD_LINE, TOKENS_BACK_LINE], label);
  }
});

test("a stream whose remembered device cannot be judged is held and sent nothing, not ended (#849)", async () => {
  let held = true;
  const alive = new Set();
  const h = hubOn({ alive, sessionHeld: () => held, reasons: new Map([["s1", "device"]]) });
  const live = fakeRes();
  h.hub.subscribe({ res: live, sessionId: "s1", session: OP, page: "overview", query: {} });
  live.take();
  await h.hub.tick();
  const during = live.take();
  assert.deepEqual(eventsIn(during, "end"), [], "held, not ended");
  assert.deepEqual(panelsIn(during), [], "and nothing drawn");
  alive.add("s1");
  await h.hub.tick();
  assert.ok(panelsIn(live.take()).length > 0, "it carries on when the record reads again");
  alive.delete("s1");
  held = false;
  await h.hub.tick();
  assert.deepEqual(eventsIn(live.take(), "end"), [{ ended: "device" }], "and a real end is one");
});

test("a transcript stream of a session whose device cannot be judged is sent no entry while it is held (#849)", async () => {
  let held = true;
  const entries = [{ id: "1-1", kind: "assistant", ts: T0, text: "one", tool: null, error: false, truncated: false, outcome: null }];
  const h = hubOn({
    alive: new Set(["s1"]),
    sessionHeld: () => held,
    transcriptSince: async (jobId, after) => {
      const rows = entries.filter((e) => after === null || e.id > after);
      return { entries: rows, next: rows.at(-1)?.id ?? after, ended: false, outcome: null };
    },
  });
  const live = fakeRes();
  h.hub.subscribeTranscript({ res: live, sessionId: "s1", session: OP, jobId: "j1" });
  await h.hub.tick();
  live.take();
  h.alive.delete("s1");
  entries.push({ ...entries[0], id: "1-2", text: "secret job output" });
  await h.hub.tick();
  assert.ok(!live.take().includes("secret job output"), "held: nothing new reaches it");
  h.alive.add("s1");
  await h.hub.tick();
  assert.ok(live.take().includes("secret job output"), "and it catches up once the device reads again");
});

test("a page stream told stale by the tokens file carries its view's last good render time; one that never drew says null", async () => {
  const now = clock();
  let read = () => ({ file: FILE });
  const h = hubOn({ now, readTokens: () => read() });
  const drawn = fakeRes();
  h.hub.subscribe({ res: drawn, sessionId: "s1", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  const at = now();
  now.advance(5000);
  read = () => ({ refusal: "chmod" });
  const blank = fakeRes();
  h.hub.subscribe({ res: blank, sessionId: "s2", session: OP, page: "fleet", query: {} });
  await h.hub.tick();
  assert.deepEqual(eventsIn(drawn.text(), "stale"), [{ since: at, what: "tokens" }], "the time of the render it holds, not of the failure, and the tokens file named (issue #737)");
  assert.deepEqual(eventsIn(blank.text(), "stale"), [{ since: null, what: "tokens" }]);
  assert.deepEqual(panelsIn(blank.text()), [], "and no panel goes to a session nobody judged");
});

test("stale once per failure, fresh on the first good render after it, and a second failure is told again", async () => {
  const now = clock();
  let fail = null;
  const content = { fleet: new Map([["p-a", "a1"]]) };
  const h = hubOn({
    now,
    content,
    load: async (pageName) => {
      if (fail === "throw") throw Object.assign(new Error("x"), { code: "ECONNREFUSED" });
      return { pageName, readFailed: fail === "unread" };
    },
  });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "fleet", query: {} });
  await h.hub.tick();
  const firstAt = now();
  res.take();
  for (const kind of ["throw", "unread"]) {
    now.advance(3000);
    fail = kind;
    content.fleet.set("p-a", `during-${kind}`);
    await h.hub.tick();
    now.advance(1000);
    await h.hub.tick();
    const failed = res.take();
    assert.deepEqual(namesIn(failed), ["stale"], `${kind}: the old panels stay, told once`);
    fail = null;
    await h.hub.tick();
    const back = res.take();
    assert.deepEqual(namesIn(back), ["fresh", "panel"], `${kind}: fresh, then drawn`);
    assert.ok(eventsIn(failed, "stale")[0].since >= firstAt, kind);
  }
  assert.equal(h.logs.filter((l) => /could not be read/.test(l)).length, 1, "a read that failed inside the load is logged as a throw is, once");
});

test("stale's since is the view's LAST good render, not its first: a later one moves it, even one that changed nothing", async () => {
  for (const kind of ["throw", "unread"]) {
    const now = clock();
    let fail = null;
    const content = { fleet: new Map([["p-a", "a1"]]) };
    const h = hubOn({
      now,
      content,
      load: async (pageName) => {
        if (fail === "throw") throw Object.assign(new Error("x"), { code: "ECONNREFUSED" });
        return { pageName, readFailed: fail === "unread" };
      },
    });
    const res = fakeRes();
    h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "fleet", query: {} });
    await h.hub.tick();
    now.advance(3000);
    content.fleet.set("p-a", "a2");
    await h.hub.tick();
    now.advance(4000);
    await h.hub.tick();
    const lastGood = now();
    assert.deepEqual(panelsIn(res.take()).map((p) => p.html), ["a1|operator", "a2|operator"], `${kind}: the third render changed nothing and sent nothing`);
    now.advance(5000);
    fail = kind;
    await h.hub.tick();
    assert.deepEqual(eventsIn(res.take(), "stale"), [{ since: lastGood, what: "data" }], `${kind}: the page was current at the last good render`);
  }
});

test("a view's recovery is logged after a good render only, never after a load whose read failed, though that load's render succeeded", async () => {
  let mode = "render";
  const h = hubOn({
    load: async () => (mode === "unread" ? { readFailed: true } : {}),
    pagePanels: async (pageName, ctx) => {
      if (mode === "render") throw new TypeError("render");
      return [{ id: "p-a", html: ctx.data.readFailed ? "could not be read" : "good" }];
    },
  });
  const first = fakeRes();
  h.hub.subscribe({ res: first, sessionId: "s1", session: OP, page: "fleet", query: {} });
  await h.hub.tick();
  assert.deepEqual(h.logs, ["console: live panels for page fleet failed (TypeError); its streams keep their last panels"]);
  // The read fails now, and a second tab of the same view holds nothing, so it is drawn the degraded panels: their
  // render succeeds, but over a read that failed, which recovers nothing.
  mode = "unread";
  const second = fakeRes();
  h.hub.subscribe({ res: second, sessionId: "s2", session: OP, page: "fleet", query: {} });
  await h.hub.tick();
  assert.deepEqual(panelsIn(second.text()).map((p) => p.html), ["could not be read"], "drawn its degraded panels");
  assert.deepEqual(h.logs.slice(1), ["console: live data for page fleet could not be read; its streams keep their last panels"], "and no recovery of the view");
  mode = null;
  await h.hub.tick();
  assert.deepEqual(h.logs.slice(2), ["console: live data for page fleet is read again", "console: live panels for page fleet render again"], "a good load and render: both said, once");
});

test("a load whose read failed draws its degraded panels until the key has a good render, then keeps the good ones and says stale", async () => {
  const now = clock();
  let readFailed = true;
  const h = hubOn({ now, load: async () => ({ readFailed }), pagePanels: async (pageName, ctx) => [{ id: "p-a", html: ctx.data.readFailed ? "could not be read" : `good ${now()}` }] });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  await h.hub.tick();
  assert.deepEqual(namesIn(res.take()), ["unread", "panel"], "no prior good render: told unread once, then the degraded panel once, no stale, neither again at a tick that draws the same");
  const unread = "console: live data for page overview could not be read; its streams keep their last panels";
  assert.deepEqual(h.logs, [unread], "a failed load is logged, once, whoever it draws");
  readFailed = false;
  await h.hub.tick();
  const goodAt = now();
  assert.deepEqual(panelsIn(res.take()).map((p) => p.html), [`good ${goodAt}`]);
  now.advance(2000);
  readFailed = true;
  await h.hub.tick();
  assert.deepEqual(namesIn(res.text()), ["stale"], "the good panel stays; the degraded one is not drawn over it");
  assert.deepEqual(eventsIn(res.take(), "stale"), [{ since: goodAt, what: "data" }]);
  assert.deepEqual(h.logs, [unread, "console: live data for page overview is read again", unread]);
});

test("a render that throws for one view tells that view's streams only; a stream joining a failing key with a held view gets it, then stale", async () => {
  let viewerFails = false;
  const h = hubOn({ pagePanels: async (pageName, ctx) => {
    if (viewerFails && ctx.session.role === "viewer") throw new TypeError("render");
    return [{ id: "p-a", html: `a|${ctx.session.role}` }];
  } });
  const op = fakeRes();
  const viewer = fakeRes();
  h.hub.subscribe({ res: op, sessionId: "s1", session: OP, page: "overview", query: {} });
  h.hub.subscribe({ res: viewer, sessionId: "s2", session: VIEW, page: "overview", query: {} });
  await h.hub.tick();
  const drawnAt = h.now();
  h.now.advance(1000);
  viewerFails = true;
  await h.hub.tick();
  assert.deepEqual(eventsIn(viewer.text(), "stale"), [{ since: drawnAt, what: "data" }], "a render that throws is the page's data failing, since its last good render");
  assert.deepEqual(eventsIn(op.text(), "stale"), [], "the operator's view rendered: it is current");
  // A second viewer tab of the same view: stale, then the held render at once, without waiting a tick.
  const late = fakeRes();
  h.hub.subscribe({ res: late, sessionId: "s3", session: VIEW, page: "overview", query: {} });
  assert.deepEqual(namesIn(late.text()), ["stale", "panel"]);
  assert.deepEqual(eventsIn(late.text(), "stale"), [{ since: drawnAt, what: "data" }]);
  // The same for a whole data key that fails.
  let down = false;
  const g = hubOn({ load: async () => {
    if (down) throw new Error("down");
    return {};
  } });
  const first = fakeRes();
  g.hub.subscribe({ res: first, sessionId: "s1", session: OP, page: "overview", query: {} });
  await g.hub.tick();
  down = true;
  await g.hub.tick();
  const joined = fakeRes();
  g.hub.subscribe({ res: joined, sessionId: "s2", session: OP, page: "overview", query: {} });
  assert.deepEqual(namesIn(joined.text()), ["stale", "panel"]);
  await g.hub.tick();
  assert.equal(eventsIn(joined.text(), "stale").length, 1, "told at subscribe, not again at the next failing tick");
  down = false;
  await g.hub.tick();
  assert.deepEqual(namesIn(joined.text()), ["stale", "panel", "fresh"]);
  assert.deepEqual(namesIn(first.text()), ["fresh", "panel", "stale", "fresh"]);
});

test("stale says what failed, tokens or data (issue #737), and a stream is told again when that changes, never twice for the same", async () => {
  let read = () => ({ file: FILE });
  let down = false;
  const h = hubOn({ readTokens: () => read(), load: async () => {
    if (down) throw Object.assign(new Error("x"), { code: "ECONNREFUSED" });
    return {};
  } });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  res.take();
  down = true;
  await h.hub.tick();
  await h.hub.tick();
  assert.deepEqual(eventsIn(res.take(), "stale").map((e) => e.what), ["data"], "the page's data, once");
  read = () => ({ refusal: "chmod" });
  await h.hub.tick();
  await h.hub.tick();
  assert.deepEqual(eventsIn(res.take(), "stale").map((e) => e.what), ["tokens"], "then the tokens file: said, since the note must not blame the data");
  read = () => ({ file: FILE });
  await h.hub.tick();
  assert.deepEqual(eventsIn(res.take(), "stale").map((e) => e.what), ["data"], "the file reads again, the data still fails: said again");
  down = false;
  await h.hub.tick();
  assert.deepEqual(namesIn(res.take()), ["fresh"], "nothing changed meanwhile, so no panel: just fresh");
});

test("a reconnect is a new stream: joining a key that still fails, it is told stale first (over a held view, then the view; with none, at its first tick); joining one that recovered, fresh", async () => {
  // Over a view another tab holds: the reconnect is told stale, then nothing more (its Last-Event-ID matches), before
  // any tick.
  let down = false;
  const h = hubOn({ load: async () => {
    if (down) throw new Error("down");
    return {};
  } });
  const other = fakeRes();
  h.hub.subscribe({ res: other, sessionId: "s1", session: OP, page: "overview", query: {} });
  const first = fakeRes();
  const leave = h.hub.subscribe({ res: first, sessionId: "s1", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  down = true;
  await h.hub.tick();
  assert.equal(eventsIn(first.text(), "stale").length, 1);
  leave();
  const again = fakeRes();
  h.hub.subscribe({ res: again, sessionId: "s1", session: OP, page: "overview", query: {}, lastEventId: panelsIn(first.text())[0].seq });
  assert.deepEqual(namesIn(again.text()), ["stale"], "its Last-Event-ID matches, so no panel; still the stale it needs");
  assert.deepEqual(eventsIn(again.text(), "stale"), [{ since: eventsIn(first.text(), "stale")[0].since, what: "data" }]);
  // No view held (the last stream of the view left): the reconnect's first tick draws nothing and says stale.
  const g = hubOn({ load: async () => {
    if (down) throw new Error("down");
    return {};
  } });
  down = false;
  const only = fakeRes();
  const gone = g.hub.subscribe({ res: only, sessionId: "s1", session: OP, page: "overview", query: {} });
  await g.hub.tick();
  down = true;
  await g.hub.tick();
  gone();
  assert.equal(g.hub.size().views, 0, "the view went with its last stream");
  const back = fakeRes();
  g.hub.subscribe({ res: back, sessionId: "s1", session: OP, page: "overview", query: {}, lastEventId: panelsIn(only.text())[0].seq });
  await g.hub.tick();
  assert.deepEqual(namesIn(back.text()), ["stale"]);
  assert.deepEqual(eventsIn(back.text(), "stale"), [{ since: null, what: "data" }], "said at its first tick; the hub no longer knows when");
  // Recovered while it was away: fresh first, then the panels.
  down = false;
  const later = fakeRes();
  g.hub.subscribe({ res: later, sessionId: "s2", session: VIEW, page: "overview", query: {} });
  await g.hub.tick();
  assert.deepEqual(namesIn(later.text()), ["fresh", "panel"]);
});

test("one tab's reconnect while its read still fails (no throw: readFailed) is told stale and drawn nothing; after recovery it is told fresh, then drawn", async () => {
  // One tab, Valkey blocked, the browser's connection cut and back while the read still fails. Before: the reconnect was drawn the degraded panels, undimmed, and never told stale.
  let failing = false;
  const now = clock();
  const h = hubOn({ now, load: async () => (failing ? { readFailed: true } : {}), pagePanels: async (p, ctx) => [{ id: "p-main", html: ctx.data.readFailed ? "could not be read" : "fleet ok" }] });
  const tab = fakeRes();
  const leave = h.hub.subscribe({ res: tab, sessionId: "s1", session: OP, page: "fleet", query: {} });
  await h.hub.tick();
  const goodAt = now();
  assert.deepEqual(namesIn(tab.text()), ["fresh", "panel"], "a first stream: its state, then its panels");
  now.advance(5000);
  failing = true;
  await h.hub.tick();
  assert.deepEqual(eventsIn(tab.text(), "stale"), [{ since: goodAt, what: "data" }]);
  const seq = panelsIn(tab.text())[0].seq;
  leave();
  await h.hub.tick();
  assert.equal(h.hub.size().views, 0, "the lone tab's view is gone with it");
  // The browser comes back with the id of the panels it holds.
  const back = fakeRes();
  h.hub.subscribe({ res: back, sessionId: "s1", session: OP, page: "fleet", query: {}, lastEventId: seq });
  await h.hub.tick();
  await h.hub.tick();
  assert.deepEqual(namesIn(back.text()), ["stale"], "its first message is its state, and no degraded panel is drawn over what it holds");
  assert.deepEqual(eventsIn(back.text(), "stale"), [{ since: null, what: "data" }]);
  assert.ok(!back.text().includes("could not be read"));
  failing = false;
  await h.hub.tick();
  assert.deepEqual(namesIn(back.text()), ["stale", "fresh", "panel"], "recovered: fresh, then the whole view");
  assert.deepEqual(panelsIn(back.text()).map((p) => p.html), ["fleet ok"]);
  // A reconnect AFTER recovery (the read came back while the browser was away): fresh, then the panels.
  const after = fakeRes();
  h.hub.subscribe({ res: after, sessionId: "s1", session: OP, page: "fleet", query: {}, lastEventId: seq });
  assert.deepEqual(namesIn(after.text()), ["fresh", "panel"], "a good view is held: told at once");
  // A first stream (no Last-Event-ID) meeting the failing read with nothing good held is drawn the degraded panels and
  // told no state (the page the server drew says "could not be read" already), as before.
  failing = true;
  const fresh = hubOn({ load: async () => ({ readFailed: true }), pagePanels: async () => [{ id: "p-main", html: "could not be read" }] });
  const newTab = fakeRes();
  fresh.hub.subscribe({ res: newTab, sessionId: "s1", session: OP, page: "fleet", query: {} });
  await fresh.hub.tick();
  await fresh.hub.tick();
  assert.deepEqual(namesIn(newTab.text()), ["unread", "panel"]);
  // And the same key read-failing for a tab that holds panels and one that holds none: each gets its own.
  const holder = fakeRes();
  fresh.hub.subscribe({ res: holder, sessionId: "s2", session: OP, page: "fleet", query: {}, lastEventId: "cafebabe-1" });
  const beside = fakeRes();
  fresh.hub.subscribe({ res: beside, sessionId: "s3", session: VIEW, page: "fleet", query: {} });
  await fresh.hub.tick();
  assert.deepEqual([namesIn(holder.text()), namesIn(beside.text())], [["stale"], ["unread", "panel"]]);
});

test("at subscribe only the data and the render are judged; a tokens file the last tick could not read is the next tick's to say", async () => {
  let read = () => ({ file: FILE });
  const h = hubOn({ readTokens: () => read() });
  const kept = fakeRes();
  h.hub.subscribe({ res: kept, sessionId: "s1", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  read = () => ({ refusal: "chmod" });
  await h.hub.tick();
  assert.deepEqual(eventsIn(kept.text(), "stale").map((e) => e.what), ["tokens"]);
  // A new stream's own request has just read the file: it is told its view is current, and drawn it.
  const joined = fakeRes();
  h.hub.subscribe({ res: joined, sessionId: "s2", session: OP, page: "overview", query: {} });
  assert.deepEqual(namesIn(joined.text()), ["fresh", "panel"]);
  // The next tick that still cannot read the file says so to it too.
  await h.hub.tick();
  assert.deepEqual(namesIn(joined.text()), ["fresh", "panel", "stale"]);
  assert.deepEqual(eventsIn(joined.text(), "stale"), [{ since: T0, what: "tokens" }]);
});

/**
 * Two tabs of one person on one view, the second opened while the first tab's first load is out: no view is good yet,
 * so the second is left to the tick, and the tick asked for meanwhile reruns once the first is drawn; that rerun's read
 * fails (and the side panel changes under it). `mode("ok")` brings the read back.
 */
async function sharedViewOutage() {
  let mode = "deferred";
  let release = null;
  let side = "side v1";
  const now = clock();
  const load = async () => {
    if (mode === "deferred") {
      mode = "fail";
      await new Promise((resolve) => (release = resolve));
      return {};
    }
    if (mode === "fail") {
      side = "side v2";
      return { readFailed: true };
    }
    return {};
  };
  const h = hubOn({ now, load, pagePanels: async (p, ctx) => [{ id: "p-main", html: ctx.data.readFailed ? "could not be read" : "fleet ok" }, { id: "p-side", html: side }] });
  const holder = fakeRes();
  h.hub.subscribe({ res: holder, sessionId: "s1", session: OP, page: "fleet", query: {} });
  const ticking = h.hub.tick();
  await new Promise((resolve) => setImmediate(resolve));
  const beside = fakeRes();
  h.hub.subscribe({ res: beside, sessionId: "s2", session: OP, page: "fleet", query: {} });
  const goodAt = now();
  release();
  await ticking;
  await h.hub.tick();
  return { h, holder, beside, goodAt, recover: () => (mode = "ok") };
}

test("a failed load never touches a shared view: a same-person tab drawn degraded beside a holder leaves the holder's view as it was, so recovery sends it every panel that changed", async () => {
  const { h, holder, beside, recover } = await sharedViewOutage();
  assert.deepEqual(namesIn(holder.text()), ["fresh", "panel", "panel", "stale"], "the holder: drawn good, then told stale and sent nothing");
  assert.deepEqual(panelsIn(beside.text()).map((p) => `${p.id}=${p.html}`), ["p-main=could not be read", "p-side=side v2"], "the tab that holds nothing: the degraded panels, for it alone");
  assert.deepEqual(eventsIn(beside.text(), "stale"), [], "and no state: its page already says so");
  // The read comes back: the holder is told fresh and sent what changed since ITS panels, the side panel included.
  recover();
  holder.take();
  beside.take();
  await h.hub.tick();
  const back = holder.take();
  assert.deepEqual(namesIn(back), ["fresh", "panel"]);
  assert.deepEqual(panelsIn(back).map((p) => `${p.id}=${p.html}`), ["p-side=side v2"], "the panel that changed during the outage, which the holder never had");
  const whole = beside.take();
  assert.deepEqual(namesIn(whole), ["fresh", "panel", "panel"], "the other tab: its state, then its view whole");
  assert.deepEqual(panelsIn(whole).map((p) => `${p.id}=${p.html}`), ["p-main=fleet ok", "p-side=side v2"]);
});

test("a reconnect with a Last-Event-ID during an outage is told stale, then the last good render, never the degraded one another tab of its view was drawn", async () => {
  const { h, beside, goodAt } = await sharedViewOutage();
  assert.ok(beside.text().includes("could not be read"), "a tab of the same view was drawn the degraded panels");
  const back = fakeRes();
  h.hub.subscribe({ res: back, sessionId: "s3", session: OP, page: "fleet", query: {}, lastEventId: "cafebabe-99" });
  assert.deepEqual(namesIn(back.text()), ["stale", "panel", "panel"], "its state first, then the view this hub holds");
  assert.deepEqual(eventsIn(back.text(), "stale"), [{ since: goodAt, what: "data" }]);
  assert.deepEqual(panelsIn(back.text()).map((p) => `${p.id}=${p.html}`), ["p-main=fleet ok", "p-side=side v1"], "the last good render, not the degraded one");
  await h.hub.tick();
  assert.deepEqual(namesIn(back.text()), ["stale", "panel", "panel"], "and nothing more while it fails");
});

test("a stream that subscribed into a good view holds its panels: a failed read after it says stale and sends no panel", async () => {
  let failing = false;
  const h = hubOn({ load: async () => (failing ? { readFailed: true } : {}), pagePanels: async (p, ctx) => [{ id: "p-main", html: ctx.data.readFailed ? "could not be read" : "fleet ok" }] });
  const first = fakeRes();
  h.hub.subscribe({ res: first, sessionId: "s1", session: OP, page: "fleet", query: {} });
  await h.hub.tick();
  const joined = fakeRes();
  h.hub.subscribe({ res: joined, sessionId: "s2", session: OP, page: "fleet", query: {} });
  assert.deepEqual(namesIn(joined.text()), ["fresh", "panel"], "drawn the good view at subscribe");
  failing = true;
  await h.hub.tick();
  assert.deepEqual(namesIn(joined.text()), ["fresh", "panel", "stale"], "told stale, and no degraded panel over what it was sent");
  assert.ok(!joined.text().includes("could not be read"));
});

test("a stream told stale holds what it shows: one that held nothing, told stale by a throw or the tokens file, is never drawn degraded panels after", async () => {
  for (const cause of ["throw", "tokens"]) {
    let step = cause;
    const h = hubOn({
      readTokens: () => (step === "tokens" ? { refusal: "chmod" } : { file: FILE }),
      load: async () => {
        if (step === "throw") throw Object.assign(new Error("x"), { code: "ECONNREFUSED" });
        return step === "unread" ? { readFailed: true } : {};
      },
      pagePanels: async (p, ctx) => [{ id: "p-main", html: ctx.data.readFailed ? "could not be read" : "fleet ok" }],
    });
    const res = fakeRes();
    h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "fleet", query: {} });
    await h.hub.tick();
    assert.deepEqual(namesIn(res.text()), ["stale"], `${cause}: told stale, with nothing drawn`);
    step = "unread";
    await h.hub.tick();
    await h.hub.tick();
    // The tokens file's stale is told again as the data's (the note must name what fails now); a throw's already was.
    assert.deepEqual(namesIn(res.text()), cause === "tokens" ? ["stale", "stale"] : ["stale"], `${cause}: a read that fails next draws it nothing`);
    assert.ok(!res.text().includes("could not be read"), `${cause}: the page keeps what it shows under its stale note`);
    step = "ok";
    await h.hub.tick();
    assert.deepEqual(namesIn(res.text()).slice(-2), ["fresh", "panel"], `${cause}: recovered, its state, then`);
    assert.deepEqual(panelsIn(res.text()).map((p) => p.html), ["fleet ok"], `${cause}: drawn whole`);
  }
});

test("no recovery is logged while the read still fails: a failed load that draws only streams holding nothing is still the key failing", async () => {
  let failing = false;
  const h = hubOn({ load: async () => (failing ? { readFailed: true } : {}), pagePanels: async (p, ctx) => [{ id: "p-main", html: ctx.data.readFailed ? "could not be read" : "ok" }] });
  const alice = fakeRes();
  const leaveAlice = h.hub.subscribe({ res: alice, sessionId: "s1", session: OP, page: "fleet", query: {} });
  await h.hub.tick();
  failing = true;
  await h.hub.tick();
  const bob = fakeRes();
  h.hub.subscribe({ res: bob, sessionId: "s2", session: VIEW, page: "fleet", query: {} });
  await h.hub.tick();
  leaveAlice();
  await h.hub.tick();
  await h.hub.tick();
  const unread = "console: live data for page fleet could not be read; its streams keep their last panels";
  assert.deepEqual(h.logs, [unread], "the failure once, and no recovery: the read never came back");
  failing = false;
  await h.hub.tick();
  assert.deepEqual(h.logs, [unread, "console: live data for page fleet is read again"], "said when it does");
  assert.deepEqual(namesIn(bob.text()), ["unread", "panel", "fresh", "panel"]);
});

test("the REAL loadPageData: a snapshot, a runs page or a run that cannot be read marks readFailed; a good read leaves no readFailed at all", async () => {
  const boom = async () => {
    throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.9:6379"), { code: "ECONNREFUSED" });
  };
  const good = {
    snapshot: async () => ({}),
    runsPage: async () => ({ runs: [], next: null, examined: 0 }),
    runById: async () => ({ missing: true }),
    parkedCount: async () => 0,
  };
  const deps = (fleet) => ({ fleet, now: T0, env: {} });
  for (const [page, query, read] of [["overview", {}, "snapshot"], ["runs", {}, "runsPage"], ["run", { id: "gh-1" }, "runById"]]) {
    const failed = await realPages.loadPageData(page, query, deps({ ...good, [read]: boom }));
    assert.equal(failed.readFailed, true, `${page}: its ${read} threw`);
    const fine = await realPages.loadPageData(page, query, deps(good));
    assert.equal(Object.hasOwn(fine, "readFailed"), false, `${page}: a good read carries no readFailed`);
  }
  // And the hub reads the real mark: a key that drew well keeps its panels and says stale when the real load fails.
  let fleet = good;
  const h = hubOn({ load: (pageName, query) => realPages.loadPageData(pageName, query, deps(fleet)) });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  res.take();
  fleet = { ...good, snapshot: boom };
  await h.hub.tick();
  assert.deepEqual(namesIn(res.take()), ["stale"]);
});

/** The hub's tick driven on the hand clock `time` until it has run: how long its loads waited in all. */
const tickedOn = (hub, time) => async () => {
  let back = false;
  const start = time.clock();
  hub.tick().then(() => { back = true; });
  await time.settled();
  while (!back) {
    assert.ok(time.clock() - start < 60_000, "the tick came back: a load is waited for until its deadline, not for Valkey");
    await time.advance(250);
  }
  return time.clock() - start;
};

test("the REAL loadPageData cut by its deadline is a failed load to the hub: never a good render, never kept for the page's pageMinMs, and read again at the next tick", async () => {
  // Issue #988: a Valkey that takes every read and answers none. The load is back at its deadline with the page's own
  // read marked failed, as a read that threw is, so the hub keeps a holder's panels and says stale, draws a stream that
  // holds none the unread panels, and reads again at its next tick, also on a page that is otherwise read at most
  // once per `pageMinMs`: a load the deadline cut is never kept. The deadline's clock is moved by hand.
  const time = handTime();
  const silent = () => new Promise(() => {});
  // The runs page reads the day's window too, and a window that was not read is itself said unread (issue #988).
  // Issue #1356: Home's lanes, read whole: a good read of everything Home draws.
  const good = { snapshot: async () => ({ work: { read: "whole", lanes: {}, items: [], projects: 0, byItem: {} } }), runsPage: async () => ({ runs: [], next: null, mirror: "off", examined: 0 }), runsWindow: async () => ({ partial: false }), runById: async () => ({ missing: true }), parkedCount: async () => 0 };
  let fleet = good;
  let loads = 0;
  const now = clock();
  const h = hubOn({
    now,
    pageMinMs: { runs: 5000 },
    load: (pageName, query, who) => ((loads += 1), realPages.loadPageData(pageName, query, { fleet, now: T0, env: {}, deadline: { clock: time.clock, timers: time.timers } }, who)),
    pagePanels: async (_page, { data }) => [{ id: "p-main", html: data.readFailed === true ? "could not be read" : "read" }],
  });
  const ticked = tickedOn(h.hub, time);
  try {
    for (const [page, read, cutAt] of [["overview", "snapshot", PAGE_DEADLINE_MS], ["runs", "runsPage", PAGE_DEADLINE_MS + PAGE_VIEW_GRACE_MS]]) {
      fleet = good;
      const holder = fakeRes();
      const leave = h.hub.subscribe({ res: holder, sessionId: "s1", session: OP, page, query: {} });
      assert.equal(await ticked(), 0, `${page}: a Valkey that answers costs no wait`);
      assert.deepEqual(panelsIn(holder.take()).map((p) => p.html), ["read"], page);
      // Valkey stops answering. The next load is back at its deadline (and, for a read that also draws this host's
      // files, the grace), not when Valkey wakes: its page's own read is the read that failed.
      fleet = { ...good, [read]: silent };
      now.advance(5000);
      assert.equal(await ticked(), cutAt, `${page}: the load is waited for until its deadline and no longer`);
      assert.deepEqual(namesIn(holder.take()), ["stale"], `${page}: its panels are kept, and said to be as last seen`);
      // A stream of another view opens now and holds nothing: it is drawn the page that says so, told unread, never fresh.
      loads = 0;
      const opened = fakeRes();
      const leaveOpened = h.hub.subscribe({ res: opened, sessionId: "s2", session: VIEW, page, query: {} });
      now.advance(1000);
      await ticked();
      assert.deepEqual(namesIn(opened.text()), ["unread", "panel"], page);
      assert.deepEqual(panelsIn(opened.take()).map((p) => p.html), ["could not be read"], page);
      assert.deepEqual(namesIn(holder.take()), [], `${page}: said once`);
      // The runs page is read at most every 5 s, but never from a load its deadline cut: the new stream's own first
      // tick reads, and the tick a second later reads again.
      assert.equal(loads, 2, `${page}: a cut load is kept by neither tick`);
      // Valkey answers again: the very next tick's load is a good one, and both streams are told fresh, with no wait
      // for the page's five seconds.
      fleet = good;
      now.advance(1000);
      assert.equal(await ticked(), 0);
      assert.deepEqual(namesIn(holder.take()), ["fresh"], `${page}: nothing changed since its last good render`);
      assert.deepEqual(namesIn(opened.text()), ["fresh", "panel"], page);
      assert.deepEqual(panelsIn(opened.take()).map((p) => p.html), ["read"], page);
      leave();
      leaveOpened();
    }
  } finally {
    h.hub.close();
  }
});

test("a load whose deadline cut a read beside the page's own is unread to the hub, never fresh (issue #988), on a page with no marks of its own", async () => {
  // Needs you's own read, the snapshot, answers (its lanes whole); the answer rules never do. The load is back at its deadline
  // with the rules said unread. The pill's rule knows a load its deadline cut on any page (`deadlineSpent`), so the
  // stream is told `unread`, where it was told `fresh` over a panel that said a read could not be made.
  const time = handTime();
  const answered = async () => ({ state: "ok", rows: [] });
  let rules = answered;
  const fleet = { snapshot: async () => ({ parked: [], work: { read: "whole", cards: [], lanes: {} } }), parkedAnswerCheck: async () => ({ ok: true }) };
  const now = clock();
  const seen = [];
  const h = hubOn({
    now,
    load: async (pageName, query, who) => {
      const data = await realPages.loadPageData(pageName, query, { fleet, now: T0, env: {}, answerer: { read: (asked) => rules(asked) }, deadline: { clock: time.clock, timers: time.timers } }, who);
      seen.push([data.readFailed === true, data.deadlineSpent === true]);
      return data;
    },
    pagePanels: async (_page, { data }) => [{ id: "p-main", html: data.answerer?.state === "unavailable" ? "the answer rules could not be read" : "read" }],
  });
  const ticked = tickedOn(h.hub, time);
  try {
    const res = fakeRes();
    h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "parked", query: {} });
    assert.equal(await ticked(), 0);
    assert.deepEqual(namesIn(res.take()), ["fresh", "panel"]);
    rules = () => new Promise(() => {});
    now.advance(1000);
    assert.equal(await ticked(), PAGE_DEADLINE_MS + PAGE_VIEW_GRACE_MS, "the rules are waited for until the deadline and its grace");
    assert.deepEqual(seen.at(-1), [false, true], "the page's own read answered: the load is good, and cut");
    assert.deepEqual(namesIn(res.text()), ["unread", "panel"]);
    assert.deepEqual(panelsIn(res.take()).map((p) => p.html), ["the answer rules could not be read"]);
    // The same again a tick later: said once while it lasts.
    now.advance(1000);
    await ticked();
    assert.deepEqual(namesIn(res.take()), []);
    rules = answered;
    now.advance(1000);
    assert.equal(await ticked(), 0);
    assert.deepEqual(seen.at(-1), [false, false]);
    assert.deepEqual(namesIn(res.text()), ["fresh", "panel"]);
    assert.deepEqual(panelsIn(res.take()).map((p) => p.html), ["read"]);
  } finally {
    h.hub.close();
  }
});

/** A few turns of the loop, so every reaction that is ready has run before a test looks. */
const turns = async () => { for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** The unhandled rejections raised while `body` ran. */
async function unhandledDuring(body) {
  const raised = [];
  const note = (reason) => raised.push(reason);
  process.on("unhandledRejection", note);
  try {
    await body();
    await turns();
  } finally {
    process.off("unhandledRejection", note);
  }
  return raised;
}

test("a tick starts every key's load before it waits for any (issue #988): each key's panels and log lines go out in the keys' order, held by no key after it", async () => {
  const now = clock();
  const content = { overview: new Map([["p-a", "a1"]]), fleet: new Map([["p-b", "b1"]]), config: new Map([["p-c", "c1"]]) };
  const pending = new Map();
  const started = [];
  let mode = "answer";
  const h = hubOn({
    now,
    content,
    load: (pageName) => {
      started.push(pageName);
      if (mode === "answer") return Promise.resolve({ pageName });
      if (mode === "throw" && pageName === "fleet") throw Object.assign(new Error("thrown as it was called"), { code: "EPIPE" });
      return new Promise((resolve, reject) => pending.set(pageName, { resolve, reject }));
    },
  });
  // What goes out, to whichever stream, in the order it went.
  const sent = [];
  const pages = ["overview", "fleet", "config"];
  for (const page of pages) {
    const res = fakeRes();
    const write = res.write;
    res.write = (text) => { const event = /event: (panel|stale|fresh)/.exec(text); if (event) sent.push(`${page} ${event[1]}`); return write(text); };
    h.hub.subscribe({ res, sessionId: "s1", session: OP, page, query: {} });
  }
  const raised = await unhandledDuring(async () => {
    await h.hub.tick();
    assert.deepEqual(sent, ["overview fresh", "overview panel", "fleet fresh", "fleet panel", "config fresh", "config panel"]);
    // Every load is held: all three are started before one has answered, in the keys' order.
    mode = "hold";
    started.length = 0;
    sent.length = 0;
    for (const page of pages) content[page] = new Map([[`p-${page[0]}`, `${page} two`]]);
    now.advance(1000);
    const ticking = h.hub.tick();
    await turns();
    assert.deepEqual(started, pages, "all three are being read, and none has answered");
    // The last key's load answers first, and the middle one's fails: neither says anything before the first key's has.
    pending.get("config").resolve({ pageName: "config" });
    pending.get("fleet").reject(Object.assign(new Error("its socket was reset"), { code: "ECONNRESET" }));
    await turns();
    assert.deepEqual([sent, h.logs], [[], []], "a key waits for the keys before it");
    pending.get("overview").resolve({ pageName: "overview" });
    await ticking;
    assert.deepEqual(sent, ["overview panel", "fleet stale", "config panel"], "each in its turn");
    assert.deepEqual(h.logs, ["console: live data for page fleet failed (ECONNRESET); its streams keep their last panels"]);
    // The first key's load answers while the others are still read: its panels go out at once, held by no key after it.
    started.length = 0;
    sent.length = 0;
    for (const page of pages) content[page] = new Map([[`p-${page[0]}`, `${page} held`]]);
    now.advance(1000);
    const held = h.hub.tick();
    await turns();
    pending.get("overview").resolve({ pageName: "overview" });
    await turns();
    assert.deepEqual(sent, ["overview panel"], "not when the slowest load of the tick has answered");
    pending.get("config").resolve({ pageName: "config" });
    pending.get("fleet").resolve({ pageName: "fleet" });
    await held;
    assert.deepEqual(sent, ["overview panel", "fleet fresh", "fleet panel", "config panel"]);
    assert.deepEqual(h.logs.slice(1), ["console: live data for page fleet is read again"]);
    h.logs.length = 1;
    // A load that throws as it is called is its own key's failure too: the keys after it are still read, and drawn.
    mode = "throw";
    started.length = 0;
    sent.length = 0;
    for (const page of pages) content[page] = new Map([[`p-${page[0]}`, `${page} three`]]);
    now.advance(1000);
    const again = h.hub.tick();
    await turns();
    assert.deepEqual(started, pages);
    for (const page of ["overview", "config"]) pending.get(page).resolve({ pageName: page });
    await again;
    assert.deepEqual(sent, ["overview panel", "fleet stale", "config panel"], "the key that threw is told in its turn, and the key after it is drawn");
    assert.deepEqual(h.logs.slice(1), ["console: live data for page fleet failed (EPIPE); its streams keep their last panels"]);
  });
  assert.deepEqual(raised.map((reason) => reason?.message), [], "a load that fails while an earlier key is drawn is nobody's unhandled rejection");
  h.hub.close();
});

test("no cap on the loads a tick starts at once: one per data key, and the console holds no more streams than STREAMS_TOTAL_MAX, a token PI_CONSOLE_MAX_STREAMS of them", async () => {
  // The numbers the hub leans on, where they are set: a change to either is a reason to look at the hub again.
  assert.equal(STREAMS_TOTAL_MAX, 32);
  assert.equal(consoleConfig({ env: {}, dir: "/srv/deployment" }).maxStreams, 4);
  assert.match(consoleConfig({ env: { PI_CONSOLE_MAX_STREAMS: String(STREAMS_TOTAL_MAX + 1) }, dir: "/srv/deployment" }).refusal, /PI_CONSOLE_MAX_STREAMS/);
  // With every stream the console can hold on a view of its own, a tick starts that many loads, all before one answers.
  const pending = [];
  let hold = false;
  const h = hubOn({ load: (pageName, query) => (hold ? new Promise((resolve) => pending.push(() => resolve({ pageName, query }))) : Promise.resolve({ pageName, query })) });
  for (let i = 0; i < STREAMS_TOTAL_MAX; i += 1) h.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "runs", query: { before: String(i) } });
  await h.hub.tick();
  hold = true;
  h.now.advance(1000);
  const ticking = h.hub.tick();
  await turns();
  assert.equal(pending.length, STREAMS_TOTAL_MAX, "every key's load is in flight at once");
  for (const answer of pending) answer();
  await ticking;
  h.hub.close();
});

test("a load Valkey did not answer is never kept for the page's pageMinMs, and one with a part of its page unread is read again at the next tick when the page has just turned", async () => {
  const now = clock();
  let next = { words: "read" };
  let loads = 0;
  const h = hubOn({ now, pageMinMs: { runs: 5000 }, load: async () => ((loads += 1), next), pagePanels: async (_page, { data }) => [{ id: "p-main", html: data.words }] });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "runs", query: {} });
  await h.hub.tick();
  assert.deepEqual([loads, panelsIn(res.take()).map((p) => p.html)], [1, ["read"]]);
  // A good load is kept: a second later the page is drawn from it, and nothing is read.
  now.advance(1000);
  await h.hub.tick();
  assert.equal(loads, 1);
  // Its five seconds are up, and the next load is cut by its deadline with the page's own read answered: drawn by its
  // tick, as the good render it is, and not kept. Each tick after it reads again.
  next = { words: "the mirror could not be read", deadlineSpent: true };
  now.advance(4000);
  await h.hub.tick();
  assert.deepEqual([loads, panelsIn(res.take()).map((p) => p.html)], [2, ["the mirror could not be read"]]);
  now.advance(1000);
  await h.hub.tick();
  assert.equal(loads, 3, "read again a second later, not after five");
  // Cut with the page's own read failed: a failed load, and not kept either.
  next = { words: "could not be read", deadlineSpent: true, readFailed: true };
  now.advance(1000);
  await h.hub.tick();
  now.advance(1000);
  await h.hub.tick();
  assert.equal(loads, 5);
  assert.deepEqual(namesIn(res.take()), ["stale"], "its panels are kept, and nothing of a failed load is drawn over them");
  // Valkey answers again: the next tick draws it at once, and that load is kept as any good one is.
  next = { words: "read again" };
  now.advance(1000);
  await h.hub.tick();
  assert.deepEqual([loads, namesIn(res.text()), panelsIn(res.take()).map((p) => p.html)], [6, ["fresh", "panel"], ["read again"]]);
  now.advance(1000);
  await h.hub.tick();
  assert.equal(loads, 6, "kept for the page's five seconds");
  // A failed load that no deadline cut is not kept either (it was, for the page's five seconds): its page says
  // unread, and what is read again a second later may be whole.
  next = { words: "could not be read", readFailed: true };
  now.advance(4000);
  await h.hub.tick();
  now.advance(1000);
  await h.hub.tick();
  assert.equal(loads, 8);
  // Nor is a good render with a part of its page unread (`dataUnread`): a load in flight as Valkey came back, its
  // early reads unread, was kept and held the page at Not live until its five seconds were up.
  res.take();
  next = { page: "runs", words: "the mirror could not be read", runsPage: { runs: [], mirror: "unreachable (Command timed out)" }, runsWindow: { partial: true } };
  now.advance(1000);
  await h.hub.tick();
  assert.deepEqual([loads, namesIn(res.text()), panelsIn(res.take()).map((p) => p.html)], [9, ["unread", "panel"], ["the mirror could not be read"]]);
  next = { page: "runs", words: "read whole", runsPage: { runs: [], mirror: "ok" }, runsWindow: { partial: false } };
  now.advance(1000);
  await h.hub.tick();
  assert.deepEqual([loads, namesIn(res.text()), panelsIn(res.take()).map((p) => p.html)], [10, ["fresh", "panel"], ["read whole"]], "Live at the next tick, not five seconds on");
  // And that whole load is kept.
  now.advance(1000);
  await h.hub.tick();
  assert.equal(loads, 10);
  h.hub.close();
});

test("a part of a page that STAYS unread is read at the page's own pace: every tick only for the first pageMinMs after the page turned, then once per pageMinMs, for as long as it lasts", async () => {
  // Issue #988: a kept page that said unread was read at every tick, so one part unread on a Valkey that answers (the
  // run mirror alone, for five minutes) cost 2.4 times the commands and three times the connections while it lasted.
  const now = clock();
  const whole = { page: "runs", words: "read whole", runsPage: { runs: [], mirror: "ok" }, runsWindow: { partial: false } };
  const part = { page: "runs", words: "the mirror could not be read", runsPage: { runs: [], mirror: "unreachable (Command timed out)" }, runsWindow: { partial: true } };
  let next = whole;
  let loads = 0;
  const h = hubOn({ now, pageMinMs: { runs: 5000 }, load: async () => ((loads += 1), next), pagePanels: async (_page, { data }) => [{ id: "p-main", html: data.words }] });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "runs", query: {} });
  const minute = async () => { const before = loads; for (let second = 0; second < 60; second += 1) { now.advance(1000); await h.hub.tick(); } return loads - before; };
  await h.hub.tick();
  assert.equal(await minute(), 12, "a page that reads whole: one load per five seconds");
  // The mirror stops answering, and stays so. The page turns at its next load: every tick for five seconds, then its pace.
  next = part;
  const first = await minute();
  assert.ok(first >= 12 && first <= 18, `${first} loads in the minute it turned: five seconds of ticks, then one per five seconds`);
  assert.deepEqual(namesIn(res.take()).filter((name) => ["fresh", "unread", "stale"].includes(name)), ["fresh", "unread"], "told unread once");
  for (let k = 0; k < 4; k += 1) assert.equal(await minute(), 12, `minute ${k + 2} of a part that stays unread: the page's own pace, not 60`);
  assert.deepEqual(namesIn(res.take()).filter((name) => ["fresh", "unread", "stale"].includes(name)), [], "and said nothing more of it");
  // It answers again: seen at the page's pace, within its five seconds, and kept from then on.
  next = whole;
  let seconds = 0;
  while (!namesIn(res.take()).includes("fresh")) { now.advance(1000); await h.hub.tick(); seconds += 1; assert.ok(seconds <= 5, "whole again within the page's five seconds"); }
  assert.equal(await minute(), 12);
  h.hub.close();
});

test("the thaw: after loads Valkey did not answer, the load that straddles its return is read again at the next tick, and the page is whole a second later", async () => {
  // What the fast re-read was made for, and what its bound must keep: a Valkey that stopped for long, then answers.
  // The load in flight as it comes back holds early reads that failed and late ones that answered: the page has just
  // turned from not answered to partly unread, so it is not kept, however long the outage before it lasted.
  const now = clock();
  const whole = { page: "parked", words: "read whole" };
  const down = { page: "parked", words: "could not be read", readFailed: true, deadlineSpent: true };
  // A part the page draws: Parked draws the parked runs and nothing of the hosts, so a registry that was not read is
  // no part of it unread (the rule holds the three parts of a snapshot page by page).
  const straddling = { page: "parked", words: "the parked runs could not be read", snapshot: { parked: [], parkedUnreachable: "Command timed out" } };
  for (const outage of [6, 20, 120]) {
    let next = whole;
    let loads = 0;
    const h = hubOn({ now, pageMinMs: { parked: 5000 }, load: async () => ((loads += 1), next), pagePanels: async (_page, { data }) => [{ id: "p-main", html: data.words }] });
    const res = fakeRes();
    h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "parked", query: {} });
    await h.hub.tick();
    next = down;
    for (let second = 0; second < outage; second += 1) { now.advance(1000); await h.hub.tick(); }
    res.take();
    const before = loads;
    next = straddling;
    now.advance(1000);
    await h.hub.tick();
    next = whole;
    now.advance(1000);
    await h.hub.tick();
    assert.equal(loads - before, 2, `after ${outage} s of no answer: the straddling load is not kept`);
    assert.deepEqual([namesIn(res.text()).filter((name) => ["fresh", "unread", "stale"].includes(name)).at(-1), panelsIn(res.take()).at(-1)?.html], ["fresh", "read whole"], `after ${outage} s: Live one tick after the load that straddled the return`);
    h.hub.close();
  }
  // The same for a page that had been partly unread for long BEFORE Valkey stopped: the loads it did not answer end
  // that stretch, so the load that straddles its return is a page that has just turned, and is not kept either.
  let next = straddling;
  let loads = 0;
  const h = hubOn({ now, pageMinMs: { parked: 5000 }, load: async () => ((loads += 1), next), pagePanels: async (_page, { data }) => [{ id: "p-main", html: data.words }] });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "parked", query: {} });
  for (let second = 0; second < 30; second += 1) { await h.hub.tick(); now.advance(1000); }
  next = down;
  for (let second = 0; second < 20; second += 1) { await h.hub.tick(); now.advance(1000); }
  res.take();
  const before = loads;
  next = straddling;
  await h.hub.tick();
  now.advance(1000);
  next = whole;
  await h.hub.tick();
  assert.equal(loads - before, 2, "partly unread, then no answer, then the return: the straddling load is not kept");
  assert.equal(panelsIn(res.take()).at(-1)?.html, "read whole");
  h.hub.close();
});

test("the live transcripts of a tick are read together, each job's pages one after another; a job that fails is its own, and a throw ends the tick only once every job has ended", async () => {
  const entry = (id, text) => ({ id, kind: "assistant", ts: T0, text, tool: null, error: false, truncated: false, outcome: null });
  const reads = [];
  const pending = new Map();
  let hold = false;
  const answers = { a: () => ({ entries: [entry("1-1", "a one")], next: "1-1", ended: false, outcome: null }), b: () => ({ entries: [entry("1-1", "b one")], next: "1-1", ended: false, outcome: null }), c: () => ({ entries: [entry("1-1", "c one")], next: "1-1", ended: false, outcome: null }) };
  const h = hubOn({
    transcriptSince: (jobId, after) => {
      reads.push(`${jobId} ${after}`);
      if (!hold) return Promise.resolve({ entries: [], next: after, ended: false, outcome: null });
      return new Promise((resolve, reject) => pending.set(jobId, { resolve: () => resolve(answers[jobId]()), reject }));
    },
  });
  const streams = Object.fromEntries(["a", "b", "c"].map((jobId) => [jobId, fakeRes()]));
  for (const [jobId, res] of Object.entries(streams)) h.hub.subscribeTranscript({ res, sessionId: "s1", session: OP, jobId });
  const raised = await unhandledDuring(async () => {
    await h.hub.tick();
    hold = true;
    reads.length = 0;
    h.now.advance(1000);
    const ticking = h.hub.tick();
    await turns();
    assert.deepEqual(reads, ["a null", "b null", "c null"], "every job is being read, and none has answered");
    // The last job answers first and is sent its entry at once: no job waits for another's read.
    pending.get("c").resolve();
    await turns();
    assert.match(streams.c.take(), /c one/);
    // One job cannot be read: its streams wait for the next tick, and the others are not held by it.
    pending.get("a").reject(Object.assign(new Error("socket"), { code: "ETIMEDOUT" }));
    await turns();
    assert.deepEqual(h.logs, ["console: a live transcript could not be read; its streams wait for the next tick"]);
    pending.get("b").resolve();
    await ticking;
    assert.match(streams.b.take(), /b one/);
    assert.equal(streams.a.take(), "");

    // An entry that cannot be drawn throws out of its job's fan-out. The tick fails for it, as before, but only once
    // the other jobs have ended: no read of a tick is left going behind the next one.
    answers.b = () => ({ entries: [{ get id() { throw Object.assign(new Error("an entry with no id"), { code: "EBADENTRY" }); } }], next: "1-2", ended: false, outcome: null });
    answers.c = () => ({ entries: [entry("1-2", "c two")], next: "1-2", ended: false, outcome: null });
    reads.length = 0;
    h.logs.length = 0;
    h.now.advance(1000);
    let over = false;
    const failing = h.hub.tick().then(() => { over = true; });
    await turns();
    pending.get("b").resolve();
    await turns();
    assert.equal(over, false, "the tick waits for the jobs still being read");
    pending.get("a").resolve();
    pending.get("c").resolve();
    await failing;
    assert.match(streams.c.take(), /c two/);
    assert.match(streams.a.take(), /a one/);
    assert.deepEqual(h.logs, ["console: a live transcript is read again", "console: live tick failed (EBADENTRY)"]);
  });
  assert.deepEqual(raised, []);
  h.hub.close();
});

// ---- /api/state's projection ----

const SNAPSHOT = {
  queue: { pausedState: false, pausedPartial: true, counts: { waiting: 3, active: 1, paused: 0, delayed: 2, failed: 4, junk: 9 }, workers: 2, queues: 2, fleetDegraded: "connect ECONNREFUSED 10.0.0.9:6379" },
  queueCounts: [{ queue: "pi", paused: false, counts: { waiting: 3 } }],
  hostBudgets: [{ name: "h1", staleMs: 1200, budgetMemMiB: "4096", budgetCpuCenti: "off", concurrency: "2", jobs: [{ id: "j9" }], jobsMore: 1, routes: "secret-route" }],
  budget: { day: 1, week: 2, month: 3, tokensToday: 400 },
  dollars: { rows: [{ ledger: "scope", name: "/home/sam/work/repo", window: "day", capMicros: 5, counterMicros: 1, full: false, records: [{ target: "x" }] }, { ledger: "model", name: "openai/gpt", window: "week", capMicros: 9, counterMicros: 9, full: true }] },
  parked: [{ target: "o/r#12", kind: "github", jobId: "j1", parkedAt: "2026-10-14T11:00:00.000Z", ageMs: 3600000, answered: false, chainCount: 2 }],
  failures24h: 4,
  failures24hFloor: false,
  active: [{ jobId: "j9", queue: "pi", startedAt: T0 - 1000, host: "h1" }],
  schedulers: [{ key: "nightly", name: "nightly", pattern: "0 3 * * *", every: null, next: T0 - 5000, overdueMs: 5000 }],
  schedulerStalls: { nightly: 1 },
  schedulerStallMax: 2,
  failed: { rows: [{ jobId: "j7", attemptsMade: 3, failedReason: "repo o/r: token for alice@example.test refused", queue: "pi", endedAt: T0 }], more: 1 },
  runs: [{ target: "should-not-appear" }],
  settings: { overlay: { secret: "x" } },
};

test("stateOf: an unreadable parked list is parkedUnknown, so an empty list is never read as nobody waiting", () => {
  assert.equal(stateOf(SNAPSHOT, "viewer", { now: T0 }).parkedUnknown, false);
  const lost = stateOf({ ...SNAPSHOT, parked: [], parkedUnreachable: "x" }, "viewer", { now: T0 });
  assert.equal(lost.parkedUnknown, true);
  assert.deepEqual(lost.parked, []);
});

test("stateOf: an active list a queue did not answer for is activeUnknown, so an empty list is never read as nothing running", () => {
  assert.equal(stateOf(SNAPSHOT, "viewer", { now: T0 }).activeUnknown, false, "a snapshot from before the flag, or a read every queue answered");
  assert.equal(stateOf({ ...SNAPSHOT, active: [], activeUnreachable: false }, "viewer", { now: T0 }).activeUnknown, false, "read, and empty");
  const lost = stateOf({ ...SNAPSHOT, active: [], activeUnreachable: true }, "viewer", { now: T0 });
  assert.deepEqual([lost.activeUnknown, lost.active], [true, []]);
});

test("stateOf: the hosts a registry read did not read, each with the code of Valkey's error reply or null, for both roles; a snapshot without the keys reads as a whole read (#1036)", () => {
  const whole = stateOf(SNAPSHOT, "viewer", { now: T0 });
  assert.deepEqual([whole.registryReadInPart, whole.fleetError, whole.unreadHosts, whole.unreadHostsMore], [false, null, [], 0], "a snapshot from before the keys");
  const part = { ...SNAPSHOT, queue: { ...SNAPSHOT.queue, fleetDegraded: "2 of 3 host rows not read", registryReadInPart: true, fleetError: null, unreadHosts: [{ name: "hostv", error: null }, { name: "hostw", error: "WRONGTYPE" }, { name: "hostx", error: "WRONGTYPE Operation against a key" }], unreadHostsMore: 4 } };
  for (const role of ["operator", "viewer"]) {
    const st = stateOf(part, role, { now: T0 });
    assert.deepEqual([st.fleetDegraded, st.registryReadInPart, st.unreadHosts, st.unreadHostsMore], [true, true, [{ name: "hostv", error: null }, { name: "hostw", error: "WRONGTYPE" }, { name: "hostx", error: null }], 4], "a code is one word, never a reply's words");
  }
  assert.equal(stateOf({ ...SNAPSHOT, queue: { ...SNAPSHOT.queue, fleetDegraded: "WRONGTYPE Operation against a key", fleetError: "WRONGTYPE" } }, "viewer", { now: T0 }).fleetError, "WRONGTYPE");
  assert.ok(!JSON.stringify(stateOf({ ...SNAPSHOT, queue: { ...SNAPSHOT.queue, fleetDegraded: "WRONGTYPE Operation against a key", fleetError: "WRONGTYPE" } }, "viewer", { now: T0 })).includes("Operation against"), "the registry read's words stay in the console");
});

test("stateOf: a schedule list that is not whole is schedulersReadInPart, a boolean for both roles, and false for a snapshot without the mark (#986)", () => {
  assert.equal(stateOf(SNAPSHOT, "viewer", { now: T0 }).schedulersReadInPart, false, "a snapshot from before the mark, or a read every queue answered");
  for (const role of ["operator", "viewer"]) {
    const short = stateOf({ ...SNAPSHOT, schedulers: [], schedulersReadInPart: true }, role, { now: T0 });
    assert.deepEqual([short.schedulersReadInPart, short.schedulers], [true, []]);
    assert.equal(stateOf({ ...SNAPSHOT, schedulersReadInPart: false }, role, { now: T0 }).schedulersReadInPart, false);
  }
});

test("a degraded first draw is told unread before its panels, once; a good render then says fresh, and a later failure stale", async () => {
  let readFailed = true;
  const h = hubOn({ load: async () => ({ readFailed }), pagePanels: async (pageName, ctx) => [{ id: "p-a", html: ctx.data.readFailed ? "could not be read" : "good" }, { id: "p-b", html: ctx.data.readFailed ? `not known ${ctx.data.n ?? ""}` : "good" }] });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "overview", query: {} });
  await h.hub.tick();
  const first = res.take();
  assert.deepEqual(namesIn(first), ["unread", "panel", "panel"], "the state first, then the panels that say what was not read");
  assert.ok(first.startsWith("event: unread\ndata: {}\n\n"), "an event with data, so a browser does not drop it");
  await h.hub.tick();
  assert.deepEqual(namesIn(res.take()), [], "said once: a lasting outage does not repeat it");
  readFailed = false;
  await h.hub.tick();
  assert.deepEqual(namesIn(res.take()), ["fresh", "panel", "panel"], "the good render: fresh takes the unread back");
  readFailed = true;
  await h.hub.tick();
  assert.deepEqual(namesIn(res.take()), ["stale"], "it holds good panels now: stale, and nothing drawn over them");
  // A transcript stream, and a page stream that already holds panels, are never told unread.
  const holder = fakeRes();
  h.hub.subscribe({ res: holder, sessionId: "s1", session: OP, page: "fleet", query: {}, lastEventId: "cafebabe-1" });
  await h.hub.tick();
  assert.deepEqual(namesIn(holder.text()), ["stale"]);
});

test("a good render over a snapshot with a part missing is told unread, never fresh, the same every tick; fresh only once nothing is missing; a new tab is told the same", async () => {
  let snapshot = { active: [], activeUnreachable: true };
  const h = hubOn({ load: async () => ({ snapshot }), pagePanels: async (pageName, ctx) => [{ id: "p-a", html: dataWords(ctx.data.snapshot) }] });
  const res = fakeRes();
  h.hub.subscribe({ res, sessionId: "s1", session: OP, page: "jobs", query: {} });
  await h.hub.tick();
  assert.deepEqual(namesIn(res.take()), ["unread", "panel"], "the panel says it could not read: not Live over it");
  for (let i = 0; i < 3; i++) await h.hub.tick();
  assert.deepEqual(namesIn(res.take()), [], "a lasting partial failure: the state said once, no fresh between");
  // A second tab on the held view is told the same before the view's panels.
  const tab = fakeRes();
  h.hub.subscribe({ res: tab, sessionId: "s1", session: OP, page: "jobs", query: {} });
  assert.deepEqual(namesIn(tab.take()), ["unread", "panel"]);
  // Each part Fleet's Jobs draws holds it alone: the registry too (as last seen too).
  snapshot = { queue: { fleetDegraded: "registry" }, hostsReadAt: T0 };
  await h.hub.tick();
  assert.deepEqual(namesIn(res.take()), [], "the registry");
  // The parked runs are no part of Jobs (issue #988: the rule holds the three parts page by page), so over them
  // alone its stream is fresh: it was told unread on a page that says nowhere what it lacks. Parked's stream is not.
  snapshot = { parkedUnreachable: "timeout" };
  const parkedTab = fakeRes();
  const leaveParked = h.hub.subscribe({ res: parkedTab, sessionId: "s1", session: OP, page: "parked", query: {} });
  await h.hub.tick();
  assert.deepEqual(namesIn(res.take()).filter((name) => name !== "panel"), ["fresh"], "Jobs draws no parked run");
  assert.deepEqual(namesIn(parkedTab.take()).filter((name) => name !== "panel"), ["unread"], "Parked does");
  leaveParked();
  snapshot = { active: [], activeUnreachable: true };
  await h.hub.tick();
  res.take();
  snapshot = { active: [], activeUnreachable: false, parkedUnreachable: null, queue: { fleetDegraded: null } };
  await h.hub.tick();
  assert.deepEqual(namesIn(res.take()), ["fresh", "panel"], "read whole: fresh");
  snapshot = { activeUnreachable: true };
  await h.hub.tick();
  assert.deepEqual(namesIn(res.take()), ["unread", "panel"], "and unread again when a part goes missing");
  assert.deepEqual(h.logs, [], "a part missing is not a failed load: nothing is logged, and the view is kept");
});

test("the hub judges a load for who watches it: a read only an operator's cards say leaves a viewer's page Live and its load kept", async () => {
  // A run's page whose search for child runs was incomplete: the Chain card says so, and a viewer is not drawn it.
  const data = { page: "run", run: { record: { jobId: "gh-1", outcome: "completed" } }, children: [], childrenIncomplete: true, inbox: { found: false } };
  const stream = async (session) => {
    const now = clock();
    let loads = 0;
    const h = hubOn({ now, pageMinMs: { run: 5000 }, load: async () => ((loads += 1), data), pagePanels: async () => [{ id: "p-main", html: "the run" }] });
    const res = fakeRes();
    h.hub.subscribe({ res, sessionId: "s1", session, page: "run", query: { id: "gh-1" } });
    await h.hub.tick();
    const told = namesIn(res.take()).filter((name) => ["fresh", "unread"].includes(name));
    const first = loads;
    now.advance(1000);
    await h.hub.tick();
    h.hub.close();
    return [told, loads - first];
  };
  // An operator's view is told unread, and the load is read again at the next tick (a part unread for under 5 s).
  assert.deepEqual(await stream(OP), [["unread"], 1]);
  // A viewer's is whole: nothing on their page says it, so it is told fresh, and the load is kept for the page's 5 s.
  assert.deepEqual(await stream(VIEW), [["fresh"], 0]);
});

test("stateOf: a schedule's stall counter that could not be read is null, never 0; no counter at all is 0", () => {
  const schedulers = [{ key: "nightly", next: T0 + 1000, overdueMs: 0 }, { key: "weekly", next: T0 + 2000, overdueMs: 0 }, { key: "hourly", next: T0 + 3000, overdueMs: 0 }];
  const got = stateOf({ ...SNAPSHOT, schedulers, schedulerStalls: { nightly: null, weekly: 2 } }, "viewer", { now: T0 }).schedulers;
  assert.deepEqual(got.map((x) => [x.name, x.stalls]), [["nightly", null], ["weekly", 2], ["hourly", 0]]);
});

test("stateOf: a steer-armed active job carries its inbox, each entry rebuilt by name and never its text; unread is null, never []", () => {
  const id = "0123456789abcdef0123456789abcdef";
  const snap = {
    ...SNAPSHOT,
    active: [
      { jobId: "j9", queue: "pi", startedAt: T0 - 1000, host: "h1", steer: true, inbox: [{ id, mode: "followUp", source: "console", state: "written", at: T0 - 50, bytes: 42, text: "INBOX-TEXT-CANARY", author: { kind: "operator", by: "inbox-author-canary" } }, { id: "<b>", mode: "shout", source: "evil", state: "gone", at: -1, bytes: "x" }] },
      { jobId: "j10", queue: "pi", startedAt: T0 - 2000, host: "h1", steer: true, inbox: null },
      { jobId: "j11", queue: "pi", startedAt: T0 - 3000, host: "h1", inbox: [{ id }] },
    ],
  };
  for (const role of ["operator", "viewer"]) {
    const st = stateOf(snap, role, { now: T0 });
    assert.deepEqual(st.active.map((a) => [a.jobId, a.steer, a.inbox]), [
      ["j9", true, [{ id, mode: "followUp", source: "console", state: "written", at: T0 - 50, bytes: 42 }, { id: null, mode: null, source: null, state: null, at: null, bytes: 0 }]],
      ["j10", true, null],
      ["j11", false, null],
    ]);
    assert.ok(!JSON.stringify(st).includes("INBOX-TEXT-CANARY") && !JSON.stringify(st).includes("inbox-author-canary"), "no text and no author ride along");
  }
});

test("stateOf: the day's refusals beside its failures, each listed reason held to the record's token charset; null when unread (#710)", () => {
  const snap = { ...SNAPSHOT, refusals24h: { count: 7, top: [{ reason: "scope-cap", count: 4 }, { reason: "<b>x</b>", count: 2 }, { reason: "over-budget", count: "1" }, { reason: "new-token", count: 1, extra: "dropped" }] } };
  for (const role of ["operator", "viewer"]) assert.deepEqual(stateOf(snap, role, { now: T0 }).refusals24h, { count: 7, top: [{ reason: "scope-cap", count: 4 }, { reason: "new-token", count: 1 }] });
  assert.equal(stateOf({ ...SNAPSHOT, refusals24h: null }, "viewer").refusals24h, null);
  assert.equal(stateOf(SNAPSHOT, "viewer").refusals24h, null, "a snapshot without the field (an older reader): null, never a zero");
});

test("stateOf: the named fields only, numbers as numbers, no error text, no host path, and failedReason for an operator alone", () => {
  const op = stateOf(SNAPSHOT, "operator", { now: T0 });
  const viewer = stateOf(SNAPSHOT, "viewer", { now: T0 });
  assert.deepEqual(Object.keys(op).sort(), ["active", "activeUnknown", "at", "budget", "councilsUnknown", "counts", "dollars", "failed", "failures24h", "failures24hFloor", "fleetDegraded", "fleetError", "goalDecisions", "hosts", "needsYou", "parked", "parkedUnknown", "paused", "queueErrors", "queues", "refusals24h", "refusedHosts", "registryReadInPart", "residents", "role", "schedulerStallMax", "schedulers", "schedulersReadInPart", "unreadHosts", "unreadHostsMore", "version", "work", "workers"]);
  assert.equal(op.version, 1, "the scripts' interface carries its version");
  assert.deepEqual(op.paused, { state: false, partial: true });
  assert.deepEqual(op.counts, { waiting: 3, active: 1, paused: 0, delayed: 2, failed: 4 });
  assert.equal(op.fleetDegraded, true);
  assert.deepEqual(op.hosts, [{ name: "h1", lastBeatAgeMs: 1200, capacity: { memMiB: 4096, cpuCenti: null, concurrency: 2 }, running: 2 }]);
  // A host's beat age is Valkey's measure of its row's last refresh where the reader had it, as the overview judges it.
  assert.equal(stateOf({ ...SNAPSHOT, hostBudgets: [{ ...SNAPSHOT.hostBudgets[0], staleMs: 120_000, ttlAgeMs: 4_000 }] }, "operator", { now: T0 }).hosts[0].lastBeatAgeMs, 4_000);
  // A scheduler is named by its key, the trigger's id; one whose key was refused is not named by BullMQ's job name.
  assert.equal(stateOf({ ...SNAPSHOT, schedulers: [{ key: null, name: "local", next: T0 + 1000, overdueMs: 0 }] }, "operator", { now: T0 }).schedulers[0].name, null);
  assert.deepEqual(op.dollars.windows.map((w) => w.scope), [null, "openai/gpt"], "a folder scope's host path is dropped");
  assert.deepEqual(op.parked, [{ target: "o/r#12", kind: "github", jobId: "j1", ageMs: 3600000, chainCount: 2 }]);
  assert.deepEqual(op.active, [{ jobId: "j9", queue: "pi", startedAt: T0 - 1000, host: "h1", progress: null, steer: false, inbox: null }]);
  assert.deepEqual(op.schedulers, [{ name: "nightly", next: T0 - 5000, overdue: true, overdueMs: 5000, stalls: 1 }]);
  assert.equal(op.failed.rows[0].failedReason, "repo o/r: token for alice@example.test refused");
  assert.equal("failedReason" in viewer.failed.rows[0], false, "a viewer gets the row without BullMQ's free text");
  assert.equal(viewer.failed.rows[0].jobId, "j7");
  // Issue #897: the run that did a failed job's work since is a run id, so both roles read it; null when none did.
  assert.equal(viewer.failed.rows[0].supersededBy, null);
  const later = stateOf({ ...SNAPSHOT, failed: { rows: [{ ...SNAPSHOT.failed.rows[0], supersededBy: "repeat:nightly:1794722400000" }], more: 0 } }, "viewer");
  assert.equal(later.failed.rows[0].supersededBy, "repeat:nightly:1794722400000");
  assert.deepEqual(Object.keys(later.failed.rows[0]).sort(), ["attemptsMade", "endedAt", "jobId", "queue", "supersededBy"]);
  assert.equal(viewer.role, "viewer");
  assert.equal(stateOf(SNAPSHOT, "anything-else").role, "viewer", "an unknown role is the lesser one");
  const text = JSON.stringify(viewer);
  for (const needle of ["ECONNREFUSED", "/home/sam", "should-not-appear", "secret", "alice@", "records"]) assert.ok(!text.includes(needle), needle);
  assert.deepEqual(stateOf({ failed: { unreachable: "down" } }, "operator").failed, { unreachable: true, rows: [], more: 0 });
  assert.equal(stateOf(null, "viewer").counts.waiting, 0, "an empty snapshot is an empty state, not a throw");
  const hostile = stateOf({ active: [{ jobId: "j\u001b[31m‮1" }] }, "viewer");
  assert.equal(/[\u0000-\u001f‮]/.test(hostile.active[0].jobId), false, "control and bidi bytes are scrubbed");
});

// Issue #1064: the state API carries the queues Valkey answered with an error under `pi-dispatch status`' name and shape.
test("stateOf carries queueErrors, a queue to the reply's code, off a real reader over a queue Valkey answers with an error, and an empty map when none (#1064)", async () => {
  const { createFleetReader } = await import("../src/read-model.mjs");
  const { emptyRedis, quietQueue } = await import("./helpers/fleet-reader-fakes.mjs");
  const { tempDir } = await import("./helpers/temp-dir.mjs");
  const { join } = await import("node:path");
  const logsDir = tempDir("pd-1064-state-");
  const wrongtype = () => Promise.reject(Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" }));
  let broken = true;
  const make = quietQueue();
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json") }, {
    makeQueueFn: (c, opts) => {
      const q = make(c, opts);
      return q.name === "pi-jobs@hostb" ? { ...q, isPaused: () => (broken ? wrongtype() : Promise.resolve(true)) } : { ...q, async isPaused() { return true; } };
    },
    parseConnectionFn: () => ({}), redisFn: () => emptyRedis(), nowFn: () => T0,
    readLiveHostsFn: async () => ({ hosts: [{ name: "hosta", routes: "true" }, { name: "hostb", routes: "true" }] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }),
  });
  try {
    const state = stateOf(await reader.snapshot(), "viewer", { now: T0 });
    assert.deepEqual(state.queueErrors, { "pi-jobs@hostb": "WRONGTYPE" });
    assert.deepEqual(state.queues.map((q) => q.queue), ["pi-jobs", "pi-jobs@hosta"], "it is in no row");
    assert.deepEqual(state.paused, { state: false, partial: true }, "every queue that was read is paused: partly, never wholly");
    assert.ok(!JSON.stringify(state).includes("Operation against"), "the reply's code alone");
    assert.equal(Object.hasOwn(state, "switchErrored"), false);
    broken = false;
    const whole = stateOf(await reader.snapshot(), "viewer", { now: T0 });
    assert.deepEqual([whole.queueErrors, whole.paused], [{}, { state: true, partial: false }]);
  } finally {
    await reader.dispose();
  }
  // Anything that is not a queue name to one word of Valkey's is left out, and a name is scrubbed like every other.
  const hostile = stateOf({ queueErrors: { "pi-jobs@h\u001b[31mx": "ERR", a: "WRONGTYPE Operation against a key", b: 7 } }, "operator").queueErrors;
  assert.deepEqual([Object.values(hostile), Object.keys(hostile).map((name) => /[\u0000-\u001f]/.test(name))], [["ERR"], [false]]);
  assert.deepEqual(stateOf({ queueErrors: [{ queue: "pi-jobs", error: "ERR" }] }, "operator").queueErrors, {});
  assert.deepEqual(stateOf(null, "viewer").queueErrors, {});
});

// ---- over real HTTP, with the real session store ----

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const OP_TOKEN = `pdc_${"o".repeat(43)}`;
const VIEW_TOKEN = `pdc_${"v".repeat(43)}`;

const servers = [];
after(async () => {
  for (const s of servers) {
    s.closeAllConnections?.();
    await new Promise((resolve) => s.close(resolve));
  }
});

/** A console with the real session store and the real hub on a hand-driven clock; the tokens file is `tokens.file`. */
async function liveConsole({ idleMs = 60 * MIN, maxMs = 12 * 60 * MIN, maxStreams = 4, limits = {} } = {}) {
  const now = clock();
  const tokens = {
    file: {
      version: 1,
      generation: 0,
      tokens: [
        { name: "alice", role: "operator", sha256: sha256(OP_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
        { name: "vic", role: "viewer", sha256: sha256(VIEW_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
      ],
    },
  };
  const readTokens = () => ({ file: tokens.file });
  const sessions = sessionsModule.makeSessionStore({ now, idleMs, maxMs, maxStreams });
  // The hub's own reader, which a test can break (`hubTokens.broken`) while the server's stays as it was.
  const hubTokens = { broken: false };
  let n = 0;
  const content = { value: "v1" };
  const timers = fakeTimers();
  const pages = {
    ...realPages,
    loadPageData: async () => ({ value: content.value }),
    pagePanels: async (name, ctx) => [{ id: "p-main", html: `<p>${name} ${ctx.data.value}</p>` }],
    renderPage: async (name, ctx) => ({ status: 200, html: page({ title: name, name, body: html`<main>${ctx.session.name}</main>` }) }),
  };
  // Wired as cli.mjs wires it: the reason a stream ends is the store's pure verdict.
  const hub = makeLiveHub({ loadPageData: (p, q) => pages.loadPageData(p, q), pagePanels: pages.pagePanels, peekSession: (id, file) => sessions.peek(id, file), endedReason: (id, file) => sessions.verdict(id, file).ended ?? null, readTokens: () => (hubTokens.broken ? { refusal: "the tokens file is readable by others" } : readTokens()), now, timers });
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly: false, maxMs },
    now,
    audit: { append: (row) => row },
    sessions,
    cookies: sessionsModule,
    tickets: { issue: () => ({ ticket: `t${(n += 1)}`, expiresAt: now() + 5 * MIN }), redeem: () => ({ refusal: "no" }) },
    readTokens,
    findToken: (file, presented) => file.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }),
    writePauseWindows: () => ({ ok: true }),
    pages,
    pageDeps: { fleet: { snapshot: async () => SNAPSHOT } },
    hub,
    limits,
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const host = `127.0.0.1:${port}`;

  function send({ method = "GET", path, headers = {}, body = null }) {
    return new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, method, path, headers: { host, ...headers }, setHost: false }, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      req.on("error", reject);
      req.end(body ?? undefined);
    });
  }
  const writeHeaders = { origin: `http://${host}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
  async function login(token = OP_TOKEN) {
    const res = await send({ method: "POST", path: "/login", headers: writeHeaders, body: JSON.stringify({ token }) });
    assert.equal(res.status, 200, res.text);
    return res.headers["set-cookie"][0].split(";")[0];
  }
  /** Open a stream; `text` grows as it arrives, `waitFor(re)` resolves when it matches, `done` when it ends. */
  function stream(cookie, path = "/api/events?page=overview", headers = {}) {
    return new Promise((resolve, reject) => {
      const s = { text: "", status: null, headers: null, waiters: [] };
      const req = request({ host: "127.0.0.1", port, path, headers: { host, cookie, ...headers }, setHost: false }, (res) => {
        s.status = res.statusCode;
        s.headers = res.headers;
        s.done = new Promise((done) => {
          res.on("end", done);
          res.on("close", done);
          res.on("error", done);
        });
        res.on("data", (c) => {
          s.text += c;
          for (const w of [...s.waiters]) if (w.re.test(s.text)) (s.waiters.splice(s.waiters.indexOf(w), 1), w.resolve());
        });
        resolve(s);
      });
      s.waitFor = (re) => (re.test(s.text) ? Promise.resolve() : new Promise((r) => s.waiters.push({ re, resolve: r })));
      s.destroy = () => req.destroy();
      req.on("error", (e) => (s.status === null ? reject(e) : null));
      req.end();
    });
  }
  return { server, port, now, tokens, hubTokens, sessions, hub, timers, content, send, login, stream, writeHeaders };
}

test("over HTTP: the stream's headers, its first panel, a change at the next tick, and nothing in between", { timeout: 10_000 }, async () => {
  const c = await liveConsole();
  const cookie = await c.login();
  const s = await c.stream(cookie);
  assert.equal(s.status, 200);
  assert.equal(s.headers["content-type"], "text/event-stream; charset=utf-8");
  assert.equal(s.headers["cache-control"], "no-store");
  assert.equal(s.headers["x-accel-buffering"], "no");
  assert.ok(s.headers["content-security-policy"], "the security headers too");
  await s.waitFor(/p-main","html":"<p>overview v1<\/p>/);
  c.content.value = "v2";
  await c.hub.tick();
  await s.waitFor(/overview v2/);
  assert.equal(panelsIn(s.text).length, 2);
  s.destroy();
  await s.done;
});

test("over HTTP: a stream ends within one tick of logout, revoke, rotate, end-all and expiry, and its end says which", { timeout: 10_000 }, async () => {
  // [act, the `ended` the stream's end carries]. Logout ends the streams at once through the server (`elsewhere`, this
  // browser signed out in another tab); the others are the hub's tick asking the store's verdict.
  const cases = {
    logout: [async (c, cookie) => {
      await c.send({ method: "POST", path: "/logout", headers: { ...c.writeHeaders, cookie }, body: "{}" });
      return false; // ends at once, no tick needed
    }, "elsewhere"],
    revoke: [async (c) => {
      c.tokens.file = { ...c.tokens.file, tokens: c.tokens.file.tokens.filter((t) => t.name !== "alice") };
      return true;
    }, "revoked"],
    rotate: [async (c) => {
      c.tokens.file = { ...c.tokens.file, tokens: c.tokens.file.tokens.map((t) => (t.name === "alice" ? { ...t, sha256: sha256("new") } : t)) };
      return true;
    }, "revoked"],
    "end-all": [async (c) => {
      c.tokens.file = { ...c.tokens.file, generation: 1 };
      return true;
    }, "all"],
    expiry: [async (c) => {
      c.now.advance(12 * 60 * MIN + 1);
      return true;
    }, "max"],
  };
  for (const [name, [act, ended]] of Object.entries(cases)) {
    const c = await liveConsole({ idleMs: 13 * 60 * MIN });
    const cookie = await c.login();
    const s = await c.stream(cookie);
    await s.waitFor(/event: panel/);
    const needsTick = await act(c, cookie);
    if (needsTick) await c.hub.tick();
    await s.waitFor(/event: end\ndata: /);
    await s.done;
    assert.deepEqual(eventsIn(s.text, "end"), [{ ended }], name);
    assert.equal(c.hub.size().streams, 0, name);
  }
});

test("over HTTP: a tokens file the hub cannot read keeps every stream open and says stale; the session it then judges dead ends with its reason", { timeout: 10_000 }, async () => {
  const c = await liveConsole();
  const cookie = await c.login();
  const s = await c.stream(cookie);
  await s.waitFor(/event: panel/);
  c.hubTokens.broken = true;
  c.content.value = "v2";
  await c.hub.tick();
  await c.hub.tick();
  await s.waitFor(/event: stale\n/);
  assert.equal(c.hub.size().streams, 1, "a chmod mistake signs nobody out");
  assert.ok(!s.text.includes("v2"), "and draws nothing for a session it could not judge");
  c.hubTokens.broken = false;
  await c.hub.tick();
  await s.waitFor(/event: stale\n[\s\S]*event: fresh\n[\s\S]*overview v2/);
  c.tokens.file = { ...c.tokens.file, generation: 1 };
  await c.hub.tick();
  await s.waitFor(/event: end\n/);
  await s.done;
  assert.deepEqual(namesIn(s.text.replace(/^retry: 2000\n\n/, "")), ["fresh", "panel", "stale", "fresh", "panel", "end"]);
  assert.deepEqual(eventsIn(s.text, "end"), [{ ended: "all" }]);
});

test("over HTTP: a stream whose token's role changes in the tokens file (operator to viewer) ends within one tick, saying role", { timeout: 10_000 }, async () => {
  const c = await liveConsole();
  const cookie = await c.login();
  const s = await c.stream(cookie);
  await s.waitFor(/event: panel/);
  await c.hub.tick();
  assert.equal(c.hub.size().streams, 1, "an unchanged file keeps it");
  c.tokens.file = { ...c.tokens.file, tokens: c.tokens.file.tokens.map((t) => (t.name === "alice" ? { ...t, role: "viewer" } : t)) };
  await c.hub.tick();
  await s.waitFor(/event: end\ndata: /);
  await s.done;
  assert.deepEqual(eventsIn(s.text, "end"), [{ ended: "role" }]);
  assert.equal(c.hub.size().streams, 0);
});

test("over HTTP: retry: 2000 is the stream's first line, and the view's own id sent back as Last-Event-ID gets nothing at subscribe", { timeout: 10_000 }, async () => {
  const c = await liveConsole();
  const cookie = await c.login();
  const first = await c.stream(cookie);
  await first.waitFor(/event: panel/);
  assert.ok(first.text.startsWith("retry: 2000\n\n"), JSON.stringify(first.text.slice(0, 40)));
  const seq = panelsIn(first.text)[0].seq;
  const same = await c.stream(cookie, "/api/events?page=overview", { "last-event-id": seq });
  await same.waitFor(/^retry: 2000\n\n/);
  await c.hub.tick();
  assert.equal(panelsIn(same.text).length, 0, "the right id reaches the hub: it already holds this view");
  for (const x of [first, same]) x.destroy();
  await Promise.all([first.done, same.done]);
});

test("over HTTP: an open stream does NOT keep an idle session alive; only a request does", { timeout: 10_000 }, async () => {
  const c = await liveConsole({ idleMs: 60 * MIN });
  const cookie = await c.login();
  const s = await c.stream(cookie);
  await s.waitFor(/event: panel/);
  for (let i = 0; i < 6; i += 1) {
    c.now.advance(10 * MIN);
    await c.hub.tick(); // re-judged by peek every tick, for an hour
  }
  assert.equal(c.hub.size().streams, 1, "exactly the idle limit is still live");
  c.now.advance(1);
  await c.hub.tick();
  await s.waitFor(/event: end/);
  await s.done;
  assert.deepEqual(eventsIn(s.text, "end"), [{ ended: "idle" }], "idle, checked before the session's longest life");
  assert.equal((await c.send({ path: "/api/whoami", headers: { cookie } })).status, 401, "the session is over: the stream never moved lastSeen");

  // The control: a request in the same hour does keep it.
  const d = await liveConsole({ idleMs: 60 * MIN });
  const cookie2 = await d.login();
  const s2 = await d.stream(cookie2);
  await s2.waitFor(/event: panel/);
  d.now.advance(50 * MIN);
  assert.equal((await d.send({ path: "/api/whoami", headers: { cookie: cookie2 } })).status, 200);
  d.now.advance(50 * MIN);
  await d.hub.tick();
  assert.equal(d.hub.size().streams, 1);
  s2.destroy();
  await s2.done;
});

test("over HTTP: per-session and console-wide stream caps answer 429 with Retry-After, and a closed stream frees its slot", { timeout: 10_000 }, async () => {
  const c = await liveConsole({ maxStreams: 2, limits: { streamsTotal: 3, streamsOperatorReserve: 0 } });
  const alice = await c.login();
  const a1 = await c.stream(alice);
  const a2 = await c.stream(alice);
  const a3 = await c.stream(alice);
  assert.deepEqual([a1.status, a2.status, a3.status], [200, 200, 429]);
  assert.equal(a3.headers["retry-after"], "5");
  assert.match(a3.text, /this token's sign-ins hold as many live streams/);
  const vic = await c.login(VIEW_TOKEN);
  const v1 = await c.stream(vic);
  const v2 = await c.stream(vic);
  assert.deepEqual([v1.status, v2.status], [200, 429]);
  assert.match(v2.text, /the console holds as many live streams/);
  a1.destroy();
  await a1.done;
  for (let i = 0; i < 50 && c.hub.size().streams !== 2; i += 1) await new Promise((r) => setImmediate(r));
  const v3 = await c.stream(vic);
  assert.equal(v3.status, 200, "the closed stream's slots came back, both of them");
  for (const s of [a2, v1, v3]) s.destroy();
});

test("over HTTP: a token's many sign-ins share one stream budget, and viewer streams stop short of the operators' reserve", { timeout: 10_000 }, async () => {
  const c = await liveConsole({ maxStreams: 2, limits: { streamsTotal: 6, streamsOperatorReserve: 2 } });
  const viewerToken = (ch) => `pdc_${ch.repeat(43)}`;
  c.tokens.file = { ...c.tokens.file, tokens: [...c.tokens.file.tokens, ...["w", "x"].map((ch) => ({ name: `viewer-${ch}`, role: "viewer", sha256: sha256(viewerToken(ch)), createdAt: "2026-10-01T00:00:00.000Z" }))] };
  // One viewer token, signed in three times: two streams between all of its sign-ins.
  const [v1, v2, v3] = [await c.login(VIEW_TOKEN), await c.login(VIEW_TOKEN), await c.login(VIEW_TOKEN)];
  const s1 = await c.stream(v1);
  const s2 = await c.stream(v2);
  const s3 = await c.stream(v3);
  assert.deepEqual([s1.status, s2.status, s3.status], [200, 200, 429]);
  assert.match(s3.text, /this token's sign-ins hold as many live streams/);
  // A second viewer token takes the viewers' last two slots (4 of 6); a third is refused: the last 2 are the operators'.
  const w = await c.login(viewerToken("w"));
  const w1 = await c.stream(w);
  const w2 = await c.stream(w);
  assert.deepEqual([w1.status, w2.status], [200, 200]);
  const x1 = await c.stream(await c.login(viewerToken("x")));
  assert.equal(x1.status, 429);
  assert.match(x1.text, /kept for operators/);
  // An operator still gets both reserved slots.
  const op = await c.login();
  const o1 = await c.stream(op);
  const o2 = await c.stream(op);
  assert.deepEqual([o1.status, o2.status], [200, 200]);
  const open = [s1, s2, w1, w2, o1, o2];
  for (const s of open) s.destroy();
  await Promise.all(open.map((s) => s.done));
});

test("over HTTP: stream refusals before any event: unknown or non-live page 400, a bad page query 400, signed out 401", { timeout: 10_000 }, async () => {
  const c = await liveConsole();
  const cookie = await c.login(VIEW_TOKEN);
  const liveNames = Object.entries(realPages.PAGES).filter(([, p]) => p.live).map(([n]) => n);
  const deadNames = Object.entries(realPages.PAGES).filter(([, p]) => !p.live).map(([n]) => n);
  assert.ok(liveNames.length > 0);
  for (const path of ["/api/events", "/api/events?page=nowhere", "/api/events?page=__proto__", "/api/events?page=toString", ...deadNames.map((n) => `/api/events?page=${n}`), `/api/events?page=${liveNames[0]}&zz%00=1`]) {
    const s = await c.stream(cookie, path);
    assert.equal(s.status, 400, path);
    await s.done;
  }
  const anon = await c.stream("pdc_session=none", "/api/events?page=overview");
  assert.equal(anon.status, 401);
  // A second `page` is refused as every other parameter's second is, whichever page either names.
  for (const path of ["/api/events?page=runs&page=fleet", "/api/events?page=overview&page=overview"]) {
    const s = await c.stream(cookie, path);
    assert.equal(s.status, 400, path);
    await s.done;
    assert.match(s.text, /page is given more than once/);
  }
  assert.equal(c.hub.size().streams, 0);
});

test("over HTTP: HEAD /api/events is 405 with Allow: GET and the security headers, before any stream slot is taken", { timeout: 10_000 }, async () => {
  const c = await liveConsole({ maxStreams: 1 });
  const cookie = await c.login();
  const head = await c.send({ method: "HEAD", path: "/api/events?page=overview", headers: { cookie } });
  assert.equal(head.status, 405);
  assert.equal(head.headers.allow, "GET");
  assert.ok(head.headers["content-security-policy"]);
  assert.equal(c.hub.size().streams, 0);
  const s = await c.stream(cookie);
  assert.equal(s.status, 200, "the one slot this token has is still free");
  s.destroy();
  await s.done;
});

test("over HTTP: with short injected header and request timeouts, an SSE stream stays open well past both", { timeout: 20_000 }, async () => {
  const c = await liveConsole({ limits: { headersTimeout: 300, requestTimeout: 300, connectionsCheckingInterval: 100 } });
  assert.equal(c.server.requestTimeout, 300);
  assert.equal(c.server.headersTimeout, 300);
  const cookie = await c.login();
  const s = await c.stream(cookie);
  await s.waitFor(/event: panel/);
  await new Promise((r) => setTimeout(r, 1200));
  c.content.value = "after-the-timeouts";
  await c.hub.tick();
  await s.waitFor(/after-the-timeouts/);
  assert.equal(c.hub.size().streams, 1);
  s.destroy();
  await s.done;
});

// ---- the real screens through the real server and hub (C's pages.mjs, wired as cli.mjs wires it) ----

test("integration: every real page renders through the server, and a real live stream carries the real panels, role-aware", { timeout: 20_000 }, async () => {
  const now = clock();
  const tokens = { file: { version: 1, generation: 0, tokens: [
    { name: "alice", role: "operator", sha256: sha256(OP_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
    { name: "vic", role: "viewer", sha256: sha256(VIEW_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
  ] } };
  const readTokens = () => ({ file: tokens.file });
  const sessions = sessionsModule.makeSessionStore({ now });
  const run = { jobId: "job-1", target: "o/r#12", kind: "github", flow: "fix", outcome: "completed", startedAt: "2026-10-14T11:00:00.000Z", endedAt: "2026-10-14T11:05:00.000Z" };
  const pageDeps = {
    projectView: async () => (await import("./helpers/console-project-fixture.mjs")).consoleProjectFixture(now()),
    fleet: {
      snapshot: async () => SNAPSHOT,
      runsPage: async () => ({ runs: [run], next: null, mirror: "off", truncated: false, examined: 1 }),
      runById: async (id) => (id === "job-1" ? { record: run, source: "local" } : { missing: true }),
    },
    insights: async () => null,
    audit: async () => ({ rows: [], next: null }),
    subscriptions: async () => [],
    env: {},
    now,
  };
  const timers = fakeTimers();
  const hub = makeLiveHub({ loadPageData: (p, q) => realPages.loadPageData(p, q, pageDeps), pagePanels: realPages.pagePanels, queryKeyOf: realPages.pageQueryString, peekSession: (id, file) => sessions.peek(id, file), endedReason: (id, file) => sessions.verdict(id, file).ended ?? null, readTokens, now, timers });
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly: false, maxMs: 12 * 60 * MIN },
    now,
    audit: { append: (row) => row },
    sessions,
    cookies: sessionsModule,
    tickets: { issue: () => ({ ticket: "t", expiresAt: now() + 5 * MIN }), redeem: () => ({ refusal: "no" }) },
    readTokens,
    findToken: (file, presented) => file.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }),
    writePauseWindows: () => ({ ok: true }),
    pageDeps,
    hub,
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const host = `127.0.0.1:${port}`;
  const send = ({ method = "GET", path, headers = {}, body = null }) =>
    new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, method, path, headers: { host, ...headers }, setHost: false }, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      req.on("error", reject);
      req.end(body ?? undefined);
    });
  const login = async (token) => {
    const res = await send({ method: "POST", path: "/login", headers: { origin: `http://${host}`, "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: JSON.stringify({ token }) });
    assert.equal(res.status, 200, res.text);
    return res.headers["set-cookie"][0].split(";")[0];
  };
  const op = await login(OP_TOKEN);
  const viewer = await login(VIEW_TOKEN);

  for (const [name, spec] of Object.entries(realPages.PAGES)) {
    // Issue #1259: each page at its address, a page whose path carries its subject with one.
    const path = hrefOf(name, { dispatchers: { id: "none" }, goal: { id: "g0123456789ab" }, project: { id: "billing" }, "project-council": { id: "billing" }, "project-answers": { id: "billing" }, "project-health": { id: "billing" }, "project-money": { id: "billing" }, "project-kinds": { id: "billing" }, "project-secrets": { id: "billing" }, "project-repositories": { id: "billing" }, "project-home": { id: "billing" }, "project-runs": { id: "billing" }, "project-roadmap": { id: "billing" }, "project-roadmap-update": { id: "billing" }, "project-roadmap-item": { id: "billing", item: "github:acme/billing#44" }, "project-skills": { id: "billing" }, "project-knowledge": { id: "billing" }, "project-progress": { id: "billing" }, "project-main": { id: "billing" }, "project-views": { id: "billing" }, council: { id: "billing" }, task: { item: "github:acme/api#131" }, run: { id: "job-1" }, "watch-board": { rule: "shop" }, host: { name: "build3" }, "host-disk": { name: "build3" }, "host-settings": { name: "build3" }, "host-retire": { name: "build3" }, venue: { name: "local" }, resident: { name: "triage" }, "resident-messages": { name: "triage" }, "resident-history": { name: "triage" }, "resident-edit": { name: "triage" }, trigger: { index: 0 }, "trigger-tasks": { index: 0 }, "trigger-edit": { index: 0 }, "trigger-merging": { index: 0 }, "trigger-history": { index: 0 }, artifact: { id: "job-1", name: "report.html" }, starter: { name: "dev-team" } }[name] ?? null);
    const res = await send({ path, headers: { cookie: op } });
    assert.equal(res.status, 200, `${path}: ${res.text.slice(0, 300)}`);
    assert.match(res.text, /<link rel="stylesheet" href="\/static\/console.css">|href="\/static\/console.css"/, `${path} links the stylesheet`);
    assert.equal(/<script(?![^>]*src=)/.test(res.text), false, `${path}: no inline script`);
    assert.equal(/ style=/.test(res.text), false, `${path}: no inline style`);
    for (const id of (await realPages.pagePanels(name, { query: name === "run" ? { id: "job-1" } : {}, session: { name: "alice", role: "operator" }, data: await realPages.loadPageData(name, name === "run" ? { id: "job-1" } : {}, pageDeps), readOnly: false })).map((p) => p.id)) {
      // A screen's panels are sections; the frame's (issue #737: the Parked count inside its navigation pill, the
      // overview's headline under its title) are spans, and a title bar's own (issue #1357, a task's) is a div.
      // The Zero touch page draws its numbers alone while its report is not ready, as it is on this console, which
      // wires no such read (issue #988).
      if (name === "zero-touch" && id.startsWith("p-wzc-") && id !== "p-wzc-nums") continue;
      // The set-up talk (issue #1762) has no menu, so none of the menu's numbers.
      if (name === "setup-talk" && SHELL_PANEL_IDS.includes(id)) continue;
      assert.match(res.text, new RegExp(`<${SHELL_PANEL_IDS.includes(id) && id !== "p-nav-projects" ? "span" : ["p-nav-projects", "p-wfrc-way", "p-wt-head", "p-wco-head", "p-wamc-head", "p-wlc-head", "p-wsc-head", "p-wfc-head", "p-wjc-head", "p-whc-head", "p-wr-crumbs", "p-wr-title", "p-wr-acts"].includes(id) ? "div" : "section"} id="${id}" data-panel>`), `${path}: panel ${id} is a live region`);
    }
  }
  // This fleet reads no queue, transcript or progress, so an id no record holds cannot be told absent: the run page, 503.
  assert.equal((await send({ path: "/run?id=nope", headers: { cookie: op } })).status, 503, "an unknown run id");
  assert.equal((await send({ path: "/settings/audit", headers: { cookie: viewer } })).status, 403);

  // The fleet page's failed reason: the operator's stream carries it, the viewer's never does.
  const open = (cookie, path) =>
    new Promise((resolve, reject) => {
      const s = { text: "" };
      const req = request({ host: "127.0.0.1", port, path, headers: { host, cookie }, setHost: false }, (res) => {
        s.status = res.statusCode;
        s.done = new Promise((done) => res.on("close", done));
        res.on("data", (c) => (s.text += c));
        resolve(s);
      });
      s.destroy = () => req.destroy();
      req.on("error", reject);
      req.end();
    });
  const opStream = await open(op, "/api/events?page=jobs");
  const viewStream = await open(viewer, "/api/events?page=jobs");
  assert.deepEqual([opStream.status, viewStream.status], [200, 200]);
  await hub.tick();
  for (let i = 0; i < 100 && !(opStream.text.includes("p-wjc-fall") && viewStream.text.includes("p-wjc-fall")); i += 1) await new Promise((r) => setTimeout(r, 5));
  const opPanels = panelsIn(opStream.text);
  const viewPanels = panelsIn(viewStream.text);
  assert.deepEqual(opPanels.map((p) => p.id).sort(), (await realPages.pagePanels("jobs", { query: {}, session: { role: "operator" }, data: { snapshot: SNAPSHOT, now: T0 }, readOnly: false })).map((p) => p.id).sort());
  // Each stream got its own role's render of the same data.
  const data = await realPages.loadPageData("jobs", {}, pageDeps);
  const expect = async (role) => (await realPages.pagePanels("jobs", { query: {}, session: { role }, data, readOnly: false })).find((p) => p.id === "p-wjc-fall").html;
  assert.equal(opPanels.find((p) => p.id === "p-wjc-fall").html, await expect("operator"));
  assert.equal(viewPanels.find((p) => p.id === "p-wjc-fall").html, await expect("viewer"));
  assert.ok(!viewStream.text.includes("token for alice"), "the viewer's stream never carries BullMQ's free text");
  hub.close();
  await Promise.all([opStream.done, viewStream.done]);
  for (const s of [opStream, viewStream]) assert.deepEqual(eventsIn(s.text, "end"), [{ ended: "shutdown" }], "the console stopping, not a sign-out");
});

test("stateOf: a parked row carries its jobId (issue #647) for both roles, and an id outside the run-id charset is null", () => {
  for (const role of ["operator", "viewer"]) assert.equal(stateOf(SNAPSHOT, role, { now: T0 }).parked[0].jobId, "j1", role);
  for (const jobId of ["j 1", "j\u001b1", "x".repeat(201), 7, null, undefined, ""]) {
    assert.equal(stateOf({ parked: [{ target: "o/r#1", kind: "github", jobId }] }, "viewer").parked[0].jobId, null, JSON.stringify(jobId));
  }
});

test("stateOf: a refused scheduler key has no stall count, including a stored null-string key (#747)", () => {
  const result = stateOf({ schedulers: [{ key: null, name: "local" }, { key: "nightly" }], schedulerStalls: { null: 99, nightly: 2 } }, "operator", { now: T0 });
  assert.equal(result.schedulers[0].name, null);
  assert.equal(result.schedulers[0].stalls, null);
  assert.equal(result.schedulers[1].stalls, 2);
});


test("setup progress is re-read at the two-second boundary through the existing live cache", async () => {
  const now = clock();
  const h = hubOn({ now, pageMinMs: undefined });
  h.hub.subscribe({ res: fakeRes(), sessionId: "s1", session: OP, page: "setup", query: {} });
  await h.hub.tick();
  const count = () => h.loads.filter(([name]) => name === "setup").length;
  assert.equal(count(), 1);
  now.advance(1000); await h.hub.tick(); assert.equal(count(), 1, "reuse inside the progress read interval");
  now.advance(1000); await h.hub.tick(); assert.equal(count(), 2, "fresh progress at its two-second boundary");
  h.hub.close();
});


for (const page of ["setup", "setup-talk", "host-add"]) test(`a fresh document of ${page} cannot be overwritten by a warm view from before a confirmed write`, async () => {
  let value = "Not yet", reads = 0;
  const h = hubOn({ pageMinMs: { [page]: 2000 }, load: async () => { reads++; return { value }; }, pagePanels: async (_page, { data }) => [{ id: "p-setup", html: data.value }] });
  try {
    const old = fakeRes();
    h.hub.subscribe({ res: old, sessionId: "s1", session: OP, page, query: {} });
    await h.hub.tick();
    assert.equal(panelsIn(old.text())[0].html, "Not yet");
    value = "Starting: waiting for heartbeat";
    const fresh = fakeRes();
    h.hub.subscribe({ res: fresh, sessionId: "s2", session: OP, page, query: {} });
    assert.deepEqual(panelsIn(fresh.text()), [], "do not replay the warm pre-start view at subscribe");
    await h.hub.tick();
    assert.equal(reads, 2, "a new HTTP document forces a fresh read inside the normal two-second cadence");
    assert.equal(panelsIn(fresh.text())[0].html, "Starting: waiting for heartbeat", "the first panel agrees with fresh post-confirm evidence");
  } finally { h.hub.close(); }
});
