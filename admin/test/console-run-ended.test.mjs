import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { request } from "node:http";
import * as realPages from "../src/console/pages.mjs";
import * as sessionsModule from "../src/console/sessions.mjs";
import { endedReasonOf } from "../src/console/session-ends.mjs";
import { LIVE_SKIPPED_TEXT, STEER_SKIPPED_TEXT } from "../src/read-model.mjs";
import { makeLiveHub } from "../src/console/live.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { runEnded } from "../src/console/panels/run-parts.mjs";
import { endedData, endedDeps, endedPanels, endedRecord } from "./helpers/run-ended-goldens.mjs";
import { flush, runConsoleScript } from "./helpers/script-dom.mjs";

/**
 * Issue #1360, the WorkRun card: when a run's page is an ended run's, that every part of the page agrees on it, and that a page
 * open while its run ends turns into it, over a real server and its real live stream.
 */
const ENDED_AT = Date.parse(endedRecord().endedAt);
const viewOf = (data) => ({ role: "operator", data });
const snap = (over = {}) => ({ v: 1, turn: 3, steps: 2, failed: 0, interrupted: 0, running: [], recent: [], phase: null, phases: [], note: null, prior: null, startedAt: ENDED_AT - 60_000, updatedAt: ENDED_AT - 1_000, ended: false, outcome: null, ...over });

/** The panels an ended run's page fills, and those a live run's page fills and an ended one leaves empty. */
const ENDED_ONLY = ["p-wr-outcome", "p-wr-did", "p-wr-could", "p-wr-props"];
const LIVE_ONLY = ["p-outcome", "p-run", "p-progress", "p-cost", "p-resources", "p-session", "p-chain", "p-sandbox"];

test("a run's page is an ended run's only once nothing of its job goes on: each way it can still be going keeps the live page", () => {
  const ended = (record, data = {}) => runEnded(viewOf({ run: { record }, ...data }));
  assert.equal(ended(endedRecord(), { chat: { jobState: "completed" } }), true);
  assert.equal(ended(endedRecord({ outcome: "failed", reason: "timeout" }), { chat: null }), true, "a queue that could not be read says nothing: the record decides");
  assert.equal(ended(null), false);
  for (const reason of ["awaiting-input", "awaiting-approval"]) assert.equal(ended(endedRecord({ outcome: reason, reason })), false, reason);
  for (const jobState of ["active", "waiting", "delayed", "prioritized"]) assert.equal(ended(endedRecord(), { chat: { jobState } }), false, `the queue holds its id again: ${jobState}`);
  // An infra retry keeps the id: a progress key that began after the record ended is the next attempt's.
  assert.equal(ended(endedRecord(), { progress: snap({ startedAt: ENDED_AT + 1 }) }), false);
  assert.equal(ended(endedRecord(), { progress: snap() }), true, "a key the ended attempt left behind is not one");
  assert.equal(ended(endedRecord(), { progress: snap({ startedAt: ENDED_AT + 1, ended: true }) }), true);
  // A recovery goes on under its own id.
  const recovering = endedRecord({ outcome: "failed", reason: "recovery-enqueued" });
  assert.equal(ended(recovering, { chat: { jobState: "failed", activeJobId: "gh-4c2e.r1" } }), false);
  assert.equal(ended(recovering, { chat: { jobState: "failed" }, recoveryProgress: { progress: snap({ startedAt: ENDED_AT + 5 }) } }), false);
  assert.equal(ended(recovering, { chat: { jobState: "failed" } }), true, "and once that has ended too, so has this");
});

test("a log folder that did not answer and a title that was not read hold an operator's pill at Not live, never a viewer's", async () => {
  const { data } = await endedData();
  assert.equal(dataUnread(data, "run", "operator"), false);
  for (const unread of [{ rawLog: { state: "unread" } }, { workTitles: { unreachable: true } }]) {
    assert.equal(dataUnread({ ...data, ...unread }, "run", "operator"), true, JSON.stringify(unread));
    assert.equal(dataUnread({ ...data, ...unread }, "run", "viewer"), false, "nothing of a viewer's page is drawn from it");
  }
  // Neither is read for a viewer, an agent or the fleet chat.
  for (const over of [{ role: "viewer" }, { role: "agent" }, { chat: true }]) assert.equal((await endedData(over)).data.rawLog, undefined, JSON.stringify(over));
});

test("what the agent could read names nothing for a run that ended before its container, and only for one of those", async () => {
  const read = async (over) => String((await endedPanels({ record: endedRecord(over) }))["p-wr-could"]);
  const never = { outcome: "policy", reason: "over-budget", budgetReserved: true, exitCode: null, turns: null, tokens: null, usage: null, dollars: null, loaded: null };
  const refused = await read(never);
  assert.match(refused, /<p>Nothing: it was refused before its container started\.<\/p>/);
  assert.doesNotMatch(refused, /Its model key|Its forge token|variables? of the secret bundle|resolved through the profile/);
  const skipped = await read({ ...never, bundle: null, bundleSkipped: "fork" });
  assert.match(skipped, /secret bundle was not given/, "why its bundle was skipped is still said");
  for (const over of [{}, { outcome: "failed", reason: "timeout", exitCode: 137 }, { ...never, exitCode: 1 }, { ...never, reason: "operator-cancel" }]) {
    const html = await read(over);
    assert.match(html, /Its model key.*Its forge token/s, JSON.stringify(over)); assert.doesNotMatch(html, /Nothing: it was/);
  }
});

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const TOKENS = { operator: `pdc_${"o".repeat(43)}`, viewer: `pdc_${"v".repeat(43)}` };

/** A console over the real loader, renderer, hub and server; `world` is what its fleet answers, changed as the run goes on. */
async function consoleOver(world, t) {
  const deps = () => endedDeps(world.now);
  const pageDeps = { ...deps(), fleet: new Proxy({}, { get: (_, name) => deps().fleet[name], has: (_, name) => name in deps().fleet }), work: { ofRun: (...a) => deps().work.ofRun(...a) } };
  const now = pageDeps.now;
  const file = { version: 1, generation: 0, tokens: Object.entries(TOKENS).map(([role, token]) => ({ name: role, role, sha256: sha256(token), createdAt: "2026-10-01T00:00:00.000Z" })) };
  const readTokens = () => ({ file });
  const said = [];
  const sessions = sessionsModule.makeSessionStore({ now });
  const hub = makeLiveHub({ loadPageData: (p, q, v) => realPages.loadPageData(p, q, pageDeps, v), pagePanels: realPages.pagePanels, queryKeyOf: realPages.pageQueryString, peekSession: (id, f) => sessions.peek(id, f), endedReason: (id, f) => endedReasonOf(sessions, id, f), readTokens, now, timers: { setInterval: () => ({ unref() {} }), clearInterval: () => {}, setTimeout, clearTimeout } });
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly: false, maxMs: 3_600_000 }, now, audit: { append: (row) => row }, sessions, cookies: sessionsModule,
    tickets: { issue: () => ({ ticket: "t", expiresAt: now() + 1 }), redeem: () => ({ refusal: "no" }) }, readTokens, findToken: (f, presented) => f.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }), writePauseWindows: () => ({ ok: true }), pageDeps, hub, log: (line) => said.push(line),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const host = `127.0.0.1:${port}`;
  t.after(async () => { hub.close(); server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });
  const send = (path, { method = "GET", headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host, ...headers }, setHost: false }, (res) => {
      const got = { status: res.statusCode, headers: res.headers, text: "" };
      res.on("data", (c) => (got.text += c));
      if (path.startsWith("/api/events")) return resolve(got);
      res.on("end", () => resolve(got));
    });
    req.on("error", reject);
    req.end(body);
  });
  const cookies = {};
  for (const [role, token] of Object.entries(TOKENS)) {
    const res = await send("/login", { method: "POST", headers: { origin: `http://${host}`, "sec-fetch-site": "same-origin", "content-type": "application/json" }, body: JSON.stringify({ token }) });
    cookies[role] = res.headers["set-cookie"][0].split(";")[0];
  }
  return { hub, said, get: (path, role) => send(path, { headers: { cookie: cookies[role] } }) };
}

/** The `panel` events of a stream's text, in order. */
const panelsOf = (text) => text.split("\n\n").filter((e) => /^event: panel$/m.test(e)).map((e) => JSON.parse(/^data: (.*)$/m.exec(e)[1]));

const ID = "gh-4c2e";
const LIVE = { record: null, state: { found: true, state: "active", activeJobId: ID }, work: { none: true }, fleet: { runById: async () => ({ missing: true }), progress: async () => snap(), transcriptMeta: async () => ({ exists: true, entries: 3 }) } };
const LEFT = { record: endedRecord() };

// Issue #1360: these two stood on the old RunSandboxed card and in no golden or test, so they are held here since it is gone.
test("a cost the meter could not see whole says it is a floor and why, and each reason a run went without steering or a live transcript is said", async () => {
  const read = async (over) => { const p = await endedPanels({ record: endedRecord(over) }); return Object.values(p).map(String).join("\n").replaceAll("&#39;", "'"); };
  const floor = await read({ tokens: { ...endedRecord().tokens, metered: false, unmeteredChildren: 1 }, dollars: { reservedMicros: 2_000_000, settledMicros: 2_000_000, basis: "floor" } });
  assert.match(floor, /<dt>Cost class<\/dt><dd><span>metered \(a floor: the meter could not see all of it\)<\/span>/);
  assert.match(floor, /<dt>Unmetered children<\/dt><dd><span>1<\/span>/);
  assert.match(floor, /the window keeps the whole hold because the full cost was not known/);
  assert.doesNotMatch(await read({}), /a floor: the meter/);
  for (const [why, words] of Object.entries(STEER_SKIPPED_TEXT)) assert.ok((await read({ steerSkipped: why })).includes(`skipped: ${words}`), `steering, ${why}`);
  for (const [why, words] of Object.entries(LIVE_SKIPPED_TEXT)) assert.ok((await read({ liveSkipped: why })).includes(`none: ${words}`), `live transcript, ${why}`);
});

test("a page open while its run ends turns into the ended run's page by a real live update, and is then the page a reload draws", { timeout: 20_000 }, async (t) => {
  const world = { now: LIVE };
  const c = await consoleOver(world, t);
  for (const role of ["operator", "viewer"]) {
    world.now = LIVE;
    c.hub.forget?.();
    const page = await c.get(`/run?id=${ID}`, role);
    assert.equal(page.status, 200, `${role}: ${c.said.join(" ")}`);
    const w = runConsoleScript(CONSOLE_SCRIPT, page.text, { url: `/run?id=${ID}` });
    const drawn = (id) => { const el = w.document.getElementById(id); return el !== null && el.innerHTML !== ""; };
    for (const id of ENDED_ONLY) assert.equal(drawn(id), false, `${role}, at work: ${id} is there and empty`);
    assert.ok(drawn("p-progress"), `${role}: the live page draws its progress`);
    assert.ok(w.document.getElementById("transcript") === null || w.document.getElementById("transcript").hasAttribute("open"), `${role}: a live transcript stands open`);
    const [stream] = w.EventSource.streams;
    const live = await c.get(stream.url, role);
    assert.equal(live.status, 200, stream.url);
    stream.emit("open");
    const settle = async () => { await c.hub.tick(); await new Promise((r) => setTimeout(r, 50)); };
    await settle();
    const before = panelsOf(live.text).length;

    // It ends: the record is written, its job leaves the queue. One tick later the hub sends what changed.
    world.now = LEFT;
    c.hub.forget?.();
    for (let i = 0; i < 40 && !panelsOf(live.text).slice(before).some((p) => p.id === "p-wr-props"); i += 1) await settle();
    for (const p of panelsOf(live.text)) stream.emit("panel", p);
    await flush();

    const reload = runConsoleScript(CONSOLE_SCRIPT, (await c.get(`/run?id=${ID}`, role)).text, { url: `/run?id=${ID}` });
    for (const id of role === "operator" ? ENDED_ONLY : ENDED_ONLY.filter((x) => x !== "p-wr-could")) assert.ok(drawn(id), `${role}, ended: ${id} is drawn`);
    for (const id of LIVE_ONLY) assert.equal(drawn(id), false, `${role}, ended: ${id} is empty`);
    for (const el of reload.document.querySelectorAll("[data-panel]")) {
      if (["p-nav-health", "p-nav-parked", "p-nav-projects", "p-headline"].includes(el.id)) continue;
      assert.equal(w.document.getElementById(el.id)?.textContent, el.textContent, `${role}: ${el.id} is what a reload draws`);
    }
  }
});

test("the raw log is asked for on a click, written as text, said when it is refused, and kept through an update of its panel", async () => {
  const drawn = String((await realPages.renderPage("run", { session: { id: "s", name: "ops", role: "operator" }, query: { id: ID }, data: await realPages.loadPageData("run", { id: ID }, endedDeps(), { role: "operator" }), readOnly: false })).html);
  const asked = [];
  let answer = null;
  const fetch = (url, init = {}) => {
    asked.push({ url: String(url), init });
    return new Promise((resolve, reject) => (answer = { ok: (text, tail) => resolve({ ok: true, status: 200, headers: { get: (n) => (n === "x-run-log" ? (tail ? "tail" : "whole") : null) }, text: async () => text }), refuse: (error) => resolve({ ok: false, status: 404, json: async () => ({ error }) }), fail: () => reject(new TypeError("Failed to fetch")) }));
  };
  const w = runConsoleScript(CONSOLE_SCRIPT, drawn, { url: `/run?id=${ID}`, fetch });
  const box = () => w.document.querySelector("[data-run-log-out]");
  const said = () => w.document.querySelector("[data-run-log-said]").textContent;
  const mine = () => asked.filter((c) => c.url.startsWith("/api/run-log"));
  assert.deepEqual(mine(), [], "nothing is read before a person asks");
  const click = () => w.document.querySelector("[data-run-log]").click();
  click();
  click();
  assert.equal(mine().length, 1, "one question at a time");
  assert.equal(mine()[0].url, `/api/run-log?id=${ID}`);
  assert.equal(mine()[0].init.cache, "no-store");
  assert.equal(said(), "Reading it.");
  answer.ok("<img src=x onerror=alert(1)>\nlast\n", true);
  await flush();
  assert.equal(box().textContent, "<img src=x onerror=alert(1)>\nlast\n");
  assert.equal(box().querySelector("img"), null, "markup in a log is text");
  assert.equal(said(), "Its last lines. Earlier ones are left out.");
  // An update of the panel draws the box empty again: what was read is written back.
  w.EventSource.streams[0].emit("open");
  const { "p-wr-props": html } = await endedPanels();
  assert.ok(!html.includes("last\n"));
  w.EventSource.streams[0].emit("panel", { id: "p-wr-props", html });
  await flush();
  assert.ok(box().textContent.includes("last"), "kept");
  click();
  answer.refuse("it ran on mini2");
  await flush();
  assert.deepEqual([said(), box().textContent], ["Not shown: it ran on mini2.", ""]);
  click();
  answer.fail();
  await flush();
  assert.equal(said(), "Not shown: the console did not answer. Try again.");
});
