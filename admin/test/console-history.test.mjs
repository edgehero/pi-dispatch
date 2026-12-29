import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { getTimeline, makeTimelineReader, parseHistoryQuery } from "../src/console/history-api.mjs";
import { historyPageHtml } from "../src/console/history-view.mjs";
import { collect, timelineModel } from "../src/console/timeline.mjs";
import { timelineSeed } from "../src/console/timeline-data.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { execFileSync } from "node:child_process";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { Event, parseDocument, runConsoleScript, fakeTimers, flush } from "./helpers/script-dom.mjs";

const NOW = Date.parse("2026-11-15T12:00:00Z");
const q = () => parseHistoryQuery(new URLSearchParams({ anchor: String(NOW), zoom: "24h" }), NOW);
const row = (id) => ({ jobId: id, project: "web", host: "a", outcome: "completed", startedAt: NOW - 10000, endedAt: NOW - 1000 });

test("history cursors bind the person, time range and stable source list", async () => {
  const calls = [];
  const reader = makeTimelineReader({ now: () => NOW, random: () => "a".repeat(32), fleet: {
    historySources: async () => ({ hosts: ["b"] }),
    historyPage: async (a) => { calls.push(a); return { runs: [row("gh-" + calls.length)], next: null, olderAt: null }; },
  } });
  const first = await reader(q(), "alice.viewer");
  assert.ok(first.next);
  assert.equal((await reader({ ...q(), cursor: first.next }, "bob.viewer")).error, "cursor-expired");
  assert.equal((await reader({ ...q(), cursor: first.next, anchor: NOW - 1000 }, "alice.viewer")).error, "cursor-expired");
  await reader({ ...q(), cursor: first.next }, "alice.viewer");
  const last = await reader({ ...q(), cursor: first.next }, "alice.viewer");
  assert.deepEqual(calls.map((c) => c.host), [null, "b", "@mirror"]);
  assert.equal(last.next, null);
});

test("offline hosts leave explicit partial coverage and do not hide another host's records", async () => {
  const reader = makeTimelineReader({ now: () => NOW, fleet: { historySources: async () => ({ hosts: ["offline"] }), historyPage: async ({ host }) => host === "offline" ? { error: "host-unavailable" } : { runs: [row("gh-ok")], next: null } } });
  let page = await reader(q(), "p");
  page = await reader({ ...q(), cursor: page.next }, "p");
  assert.equal(page.partial, true);
  assert.match(String(historyPageHtml({ query: q(), now: NOW, page: { ...page, next: null }, runHref: (id) => "/run?id=" + id })), /History is incomplete/);
});

test("historical geometry uses actual instants and never draws today's waiting jobs in the past", () => {
  const anchor = NOW - 7 * 86400000;
  const model = timelineModel({ now: NOW, anchor, zoom: "1h", runs: [{ ...row("gh-past"), startedAt: anchor - 60000, endedAt: anchor + 60000 }], active: [{ jobId: "gh-live", startedAt: NOW - 10000 }], waiting: [{ jobId: "gh-wait" }] });
  assert.equal(model.current, false);
  assert.equal(model.rows.flatMap((r) => r.lanes.flat()).length, 1);
  assert.equal(model.rows[0].lanes[0][0].endAt - model.rows[0].lanes[0][0].startAt, 120000);
});

test("dense overlapping runs and projects beyond the picture's cap remain individually linked", () => {
  const runs = Array.from({ length: 100 }, (_, i) => ({ ...row("gh-" + i), project: "p" + i }));
  const text = String(historyPageHtml({ query: q(), now: NOW, page: { runs, next: "a".repeat(32), partial: false, olderAt: null }, runHref: (id) => "/run?id=" + id }));
  for (const r of runs) assert.ok(text.includes(`href="/run?id=${r.jobId}"`));
  assert.match(text, /More runs in this window/);
  const doc = parseDocument(`<html><body>${text}</body></html>`), track = doc.querySelector(".history-track");
  assert.equal(track.children.length, 3, "only Older, the plot and Newer occupy the track");
  assert.ok(doc.querySelectorAll("[data-history-reveal]").some((button) => !doc.querySelector(".history-window").contains(button)), "the row overflow action remains outside the scroll box");
});

test("invalid and duplicate inputs are refused before history reads", () => {
  for (const s of ["anchor=no", "zoom=forever", "anchor=1", "project=../x", "cursor=secret", "zoom=1h&zoom=3h", "host=other"]) assert.equal(parseHistoryQuery(new URLSearchParams(s), NOW), null);
});

test("an agent's expired cursor is still a failed read after privacy projection", async () => {
  const ctx = { deps: { now: () => NOW, pageDeps: { fleet: { historySources() { throw new Error("must not read"); }, historyPage() { throw new Error("must not read"); } } } }, session: { name: "agent", role: "agent" }, searchParams: new URLSearchParams({ anchor: String(NOW), cursor: "f".repeat(32) }), json: (status, body) => ({ status, body }) };
  const response = await getTimeline(ctx);
  assert.equal(response.status, 409);
  assert.match(response.body.html, /Run history could not be read/);
});

test("#1308 the bars of the last day say it too, on the Timeline page and on Home, and the kept snapshot stays as it was read", async () => {
  const day = [row("gh-none"), row("gh-pushed")];
  const many = Array.from({ length: 300 }, (_, i) => ({ ...day[1], jobId: `gh-${i}` }));
  const snapshot = { runsDay: { runs: [...many, ...day], floor: null, partial: false } };
  for (const page of ["timeline", "overview"]) {
    const data = await loadPageData(page, {}, { fleet: { snapshot: async () => snapshot, outcome: { unchanged: async (ids) => new Set(ids.filter((id) => id === "gh-none")) } }, now: () => NOW }, { role: "viewer" });
    // The bars of the first drawing, and what the page hands its script, which draws them again.
    for (const items of [collect({ now: NOW, start: NOW - 86_400_000, runs: data.snapshot.runsDay.runs }), timelineSeed({ now: NOW, start: NOW - 86_400_000, runs: data.snapshot.runsDay })]) {
      const words = Object.fromEntries(items.map((i) => [i.jobId ?? i.id, i.word]));
      assert.deepEqual([words["gh-none"], words["gh-pushed"]], ["completed, no change", "completed"], page);
    }
  }
  assert.ok(snapshot.runsDay.runs.every((r) => r.noChange === undefined));
});

test("#1308 every run of the page is said as Runs says it: one that completed and changed nothing is not plain completed", async () => {
  const runs = [row("gh-none"), row("gh-pushed"), { ...row("gh-asked"), reason: "awaiting-input" }, { ...row("gh-failed"), outcome: "failed", reason: "runner-error" }];
  const asked = [];
  const read = async (role, over = null, unchanged = async (ids) => { asked.push(ids); return new Set(["gh-none", "gh-asked", "gh-failed"]); }) => {
    const ctx = { deps: { now: () => NOW, pageDeps: { fleet: { historySources: async () => ({ hosts: [] }), historyPage: async () => ({ runs, next: null }), outcome: { unchanged } } } }, session: { name: "a", role }, searchParams: new URLSearchParams(over ?? { anchor: String(NOW) }), json: (status, body) => ({ status, body }) };
    return (await getTimeline(ctx)).body;
  };
  const said = (body) => Object.fromEntries([...body.html.matchAll(/<li><a href="[^"]*">([^<]*)<\/a>([^<]*)<br>/g)].map((m) => [m[1], m[2].split(" · ").at(-1).trim()]));
  for (const role of ["operator", "viewer"]) assert.deepEqual(said(await read(role)), { "gh-none": "completed, no change", "gh-pushed": "completed", "gh-asked": "awaiting input", "gh-failed": "failed" }, role);
  assert.match((await read("operator")).html, /gh-none[^<]*completed, no change/, "its bar says it too");
  assert.ok(asked.length === 3 && asked.every((ids) => ids.every((id) => id !== "gh-failed")), "one read for all of a page");
  const { items } = await read("operator", { format: "data", start: String(NOW - 86400000), end: String(NOW) });
  assert.deepEqual(items.map((r) => r.word), ["completed, no change", "completed", "requested input", "failed"]);
  // Where that read fails every run keeps its word, and an agent's list asks for none of it.
  assert.equal(said(await read("viewer", null, async () => { throw new Error("down"); }))["gh-none"], "completed");
  const before = asked.length;
  assert.equal(said(await read("agent"))["gh-none"], "completed");
  assert.equal(asked.length, before, "an agent's page asks for none of it");
});

test("archive questions state the recorded request, never invent an answer or a continuing wait", () => {
  const page = { runs: [{ ...row("gh-question"), reason: "awaiting-input" }], next: null, partial: false, olderAt: null };
  const text = String(historyPageHtml({ query: q(), now: NOW, page, runHref: (id) => "/run?id=" + id }));
  assert.match(text, /requested input at/);
  assert.doesNotMatch(text, /answered since|class="tail"/);
});

test("the console's history styles are the published design's bytes and recorded hash", () => {
  const generator = readFileSync(new URL("../../design/tools/gen_overview.py", import.meta.url), "utf8");
  const consoleCss = readFileSync(new URL("../src/console/page-css.mjs", import.meta.url), "utf8");
  const source = generator.match(/HISTORY_CSS = """([\s\S]*?)"""/)[1];
  assert.equal(consoleCss.match(/const HISTORY_CSS = `([\s\S]*?)`/)[1], source);
  assert.ok(consoleCss.includes("sha256 " + createHash("sha256").update(source).digest("hex")));
});

test("Amsterdam winter, summer and both clock changes use each instant's offset; UTC stays UTC", () => {
  const instants = ["2026-01-15T12:00:00Z", "2026-07-15T12:00:00Z", "2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z", "2026-03-29T00:30:00Z", "2026-03-29T01:30:00Z"];
  const source = `import { timelineLocalTime } from ${JSON.stringify(new URL("../src/console/history-browser.mjs", import.meta.url).href)}; console.log(JSON.stringify(${JSON.stringify(instants)}.map((s) => timelineLocalTime(Date.parse(s)))));`;
  const read = (TZ) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", source], { env: { ...process.env, TZ }, encoding: "utf8" }));
  assert.deepEqual(read("Europe/Amsterdam"), ["2026-01-15 13:00 UTC+1", "2026-07-15 14:00 UTC+2", "2026-10-25 02:30 UTC+2", "2026-10-25 02:30 UTC+1", "2026-03-29 01:30 UTC+1", "2026-03-29 03:30 UTC+2"]);
  assert.deepEqual(read("UTC"), instants.map((s) => s.slice(0, 16).replace("T", " ") + " UTC"));
});

test("the served browser code fetches history, keeps its anchor and refuses a live replacement while browsing", async () => {
  const card = String(historyPageHtml({ query: q(), now: NOW, page: { runs: [row("gh-one")], next: null, partial: false, olderAt: null }, runHref: (id) => "/run?id=" + id }));
  const markup = `<html><body data-page="timeline" data-live="timeline"><summary class="wf-me" data-name="alice" data-role="viewer"></summary><section data-panel id="p-wrtc-rest"><details id="hr-own" open>${card}</details></section></body></html>`;
  const w = runConsoleScript(CONSOLE_SCRIPT, markup, { url: "/timeline?anchor=" + NOW, timers: fakeTimers(NOW) });
  assert.equal(w.fetch.calls.length, 1);
  assert.match(w.fetch.calls[0].url, /^\/api\/timeline\?/);
  await w.fetch.calls[0].answer(200, { html: card, count: 1, next: null });
  await flush();
  assert.match(w.location.search, /anchor=/);
  assert.ok(w.document.querySelector(".tl-run"));
  w.streams[0].emit("panel", { id: "p-wrtc-rest", html: "<p>unexpected replacement</p>" });
  assert.ok(w.document.querySelector(".tl-run"), "history was not replaced by the live window");
  w.document.querySelector(".tl-run").focus();
  w.document.querySelector("[data-history-preview] button").click();
  assert.equal(w.document.querySelector("[data-history-preview]").hidden, true, "closing the preview keeps it closed when focus returns");
  w.document.querySelector(".history-window").dispatchEvent(new Event("keydown", { key: "ArrowLeft", bubbles: true }));
  assert.equal(w.fetch.calls.length, 2, "one key press moves one window, even after panel initialization");
  await w.fetch.calls[1].answer(200, { html: card, count: 1, next: null });
  await flush();
  for (let i = 0; i < 2; i++) {
    const scroll = w.document.querySelector(".history-window");
    scroll.dispatchEvent(new Event("wheel"));
    scroll.scrollLeft = 0;
    scroll.dispatchEvent(new Event("scroll"));
    assert.equal(w.fetch.calls.length, 3 + i);
    await w.fetch.calls[2 + i].answer(200, { html: card, count: 1, next: null });
    await flush();
    assert.ok(w.document.querySelector(".history-window").scrollLeft > 2, "a new window opens away from the edge so the next gesture works");
  }
});
