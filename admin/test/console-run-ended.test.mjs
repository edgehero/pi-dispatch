import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { request } from "node:http";
import * as realPages from "../src/console/pages.mjs";
import * as sessionsModule from "../src/console/sessions.mjs";
import { endedReasonOf } from "../src/console/session-ends.mjs";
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
    return new Promise((resolve, reject) => (answer = { ok: (text, tail) => resolve({ ok: true, status: 200, headers: { get: (n) => (n === "x-run-log-said" ? tail : null) }, text: async () => text }), refuse: (error) => resolve({ ok: false, status: 404, json: async () => ({ error }) }), fail: () => reject(new TypeError("Failed to fetch")) }));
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
  answer.ok("<img src=x onerror=alert(1)>\nlast\n", "Its last lines. Earlier ones are left out. What looks like a secret reads [redacted].");
  await flush();
  assert.equal(box().textContent, "<img src=x onerror=alert(1)>\nlast\n");
  assert.equal(box().querySelector("img"), null, "markup in a log is text");
  assert.equal(said(), "Its last lines. Earlier ones are left out. What looks like a secret reads [redacted].", "what the answer says of itself, and no word of the script's own");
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

/** The text of one row of About this attempt, of a drawn panel or page. */
const rowOf = (html, name) => new RegExp(`<dt>${name}</dt><dd><span>(.*?)</span></dd></div>`, "s").exec(html)?.[1].replace(/<[^>]+>/g, "").replaceAll("&#39;", "'") ?? null;
/** What a reader reads of panels: their words alone. */
const wordsOf = (html) => html.replace(/<[^>]+>/g, "").replaceAll("&#39;", "'");
const without = (record, ...keys) => Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));

test("what started a run is what its record or its id says, and not recorded where neither does: never a person or another run by default", async () => {
  const none = { triggerIndex: null, triggerType: null };
  const started = async (over, { role = "operator", drop = [] } = {}) => {
    const record = without(endedRecord({ ...none, ...over }), ...drop);
    return rowOf((await endedPanels({ role, id: record.jobId, record, work: { none: true }, fleet: { runTrigger: async () => null } }))["p-wr-props"], "Started by");
  };
  const folder = { kind: "local", target: "/srv/notes" };
  for (const [over, words] of [
    [{ jobId: "repeat:nightly-report:1791000000000", ...folder }, /^the schedule nightly-report, for .*UTC$/],
    [{ jobId: "manual:tidy:1764903600000", ...folder }, /^hand, from the schedule tidy$/],
    [{ jobId: "roadmap-due:plan:1764903600000", ...folder }, /^its roadmap, which was due, from the schedule plan$/],
    [{ jobId: "repeat:odd" }, /^not recorded$/],
    [{ jobId: "gh-child", parentJobId: "gh-parent" }, /^another run gh-parent$/],
    [{ jobId: "council-1a2b", purpose: "council", council: { id: "a".repeat(64) } }, /^pi-dispatch: a council on a request of this project$/],
    [{ jobId: "gh-review", purpose: "merge-review" }, /^pi-dispatch: a merge grant's review$/],
    [{ jobId: "gh-review", kind: "merge-review" }, /^pi-dispatch: a merge grant's review$/],
    [{ jobId: "resident-news-1", ...folder }, /^not recorded$/],
    [{ startedBy: "new-task", newTask: { project: "web", by: "rosa", options: [] } }, /^rosa, who made the task here$/],
    [{ startedBy: "roadmap-drive", roadmapDrive: { project: "web", roadmap: "autumn" } }, /^a drive of its project's roadmap$/],
    [{ jobId: "gh-9.r1", recoveryOf: "gh-9" }, /^a recovery of a run that was lost gh-9$/],
    [{ ...folder, localEvent: { id: "on-push", forge: "github", type: "label", digest: "a".repeat(64) } }, /^the automation on-push \(label\)$/],
    [{}, /^not recorded$/],
    [{ recoveryOf: "gh-1\"><b>", parentJobId: "a b", fork: { fromJob: "<i>" } }, /^not recorded$/],
  ]) assert.match(await started(over), words, JSON.stringify(over));
  assert.equal(await started({}, { drop: ["triggerIndex", "triggerType"] }), "not recorded", "a forge record without the field");
  assert.match(await started({ triggerIndex: 4, triggerType: "comment" }), /^row 5 \(comment\)$/);
  for (const purpose of ["answer-draft", "zero-touch-grouping", "model-pool-check", "dispatcher-decision", "task-draft"]) assert.match(await started({ purpose }), /^pi-dispatch: /, purpose);
  // A reader who is no operator learns neither a person's name nor another run's id.
  assert.equal(await started({ startedBy: "new-task", newTask: { project: "web", by: "rosa", options: [] } }, { role: "viewer" }), "a person, who made the task here");
  assert.equal(await started({ jobId: "gh-child", parentJobId: "gh-parent" }, { role: "viewer" }), "another run");
});

test("a run refused before its container offers nothing of one: no workspace, no shell, no chat, no sandbox", async () => {
  const refused = endedRecord({ outcome: "policy", reason: "over-budget", budgetReserved: true, exitCode: null, turns: null, tokens: null, usage: null, session: null, progress: null, artifacts: null, loaded: null, baseSha: null });
  const chat = { jobStatus: async () => ({ found: true, state: "completed" }) };
  const panels = await endedPanels({ record: refused, fleet: chat });
  assert.match(panels["p-workspace"], /Nothing to open\.<\/b> The run was refused before it started\./);
  assert.doesNotMatch(wordsOf(Object.values(panels).join("")), /Open in Terminal|pi-dispatch sandbox|pi-dispatch chat|Try it before you merge|Prepare from this run|reopens a retained workspace/);
  assert.match(panels["p-wr-did"], /refused before its container started, so there is no session to go on with/);
  assert.match(panels["p-wr-could"], /Nothing: it was refused before its container started\./);
  assert.match(wordsOf(panels["p-wr-could"]), /WorkspaceNo workspace was made: it was refused before its container started\.[^]*Its live transcriptNo live transcript/);
  assert.equal(rowOf(panels["p-wr-outcome"], "Change"), "none: it was refused before its container started");
  assert.equal(rowOf(panels["p-wr-outcome"], "First pass"), null);
  // One that did start has all three.
  const ran = await endedPanels();
  assert.match(rowOf(ran["p-wr-outcome"], "Change"), /not recorded yet: waits for #1308/);
  assert.match(wordsOf(ran["p-workspace"]), /Open in Terminal[^]*pi-dispatch sandbox/);
  assert.match(wordsOf(ran["p-wr-did"]), /pi-dispatch chat/);
  assert.match(ran["p-wr-could"], /reopens a retained workspace/);
});

test("the page says of a run only what its record holds: a key that is not there is not recorded, one that is null did not apply", async () => {
  const facts = ["replica", "replicas", "session", "plan", "dollars", "parentJobId", "skillSteps", "steered"];
  const old = await endedPanels({ record: without(endedRecord(), ...facts) });
  const props = old["p-wr-props"];
  for (const name of ["Replica", "Session", "Plan", "Reserved", "Parent"]) assert.equal(rowOf(props, name), "not recorded", name);
  assert.match(props, /its parent is not recorded/);
  assert.match(old["p-wr-did"], /<p class="wf-sys__l">No steps are recorded\.<\/p>/);
  assert.doesNotMatch(Object.values(old).join(""), /declares no steps|sets no run\.steer|keeps no session|ran once|no dollar window|no parent/);
  assert.match(old["p-wr-could"], /<dt>Steering of this run<\/dt><dd><span>none is recorded/);
  const known = (await endedPanels({ record: endedRecord({ session: null, dollars: null }) }))["p-wr-props"];
  assert.deepEqual(["Replica", "Session", "Plan", "Reserved", "Parent"].map((name) => rowOf(known, name)), ["none", "it had none", "none", "no dollar window applied", "none"]);
  assert.match(known, /no parent, no child found/);
  // A run on nothing the forge has: its record names nothing, and no more is said.
  assert.equal(rowOf((await endedPanels({ record: without(endedRecord(), "target"), work: { none: true } }))["p-wr-outcome"], "Pull request"), "none: its record names no issue or pull request");
  // A log of another machine: whether that machine captured one is not known here.
  assert.match((await endedPanels({ runLog: { state: () => ({ state: "elsewhere", host: "mini2" }) } }))["p-wr-props"], /If mini2 captured one, read it there/);
});

test("a forge token is said to be had by a run on a forge alone, and a bundle's variable says its value where the venue passes it", async () => {
  const could = async (over) => (await endedPanels({ record: endedRecord(over) }))["p-wr-could"].replace(/<[^>]+>/g, "");
  assert.match(await could(), /Its forge tokenwhat it could reach and until when is not recorded yet: waits for #1311/);
  assert.match(await could({ kind: "local", target: "/srv/notes" }), /A forge tokena run on a folder gets one only where its automation asks for it \(run\.github\); whether this one did is not recorded yet/);
  assert.match(await could({ purpose: "merge-review" }), /A forge tokenwhether it got one is not recorded yet/);
  assert.match(await could(), /EXPORT_API_KEY its value, SENTRY_DSN its value\. NPM_TOKEN/);
  const bundle = endedRecord().bundle;
  assert.match(await could({ backend: "openshell", bundle: { ...bundle, placeholders: 1, plain: 1, placeholderNames: ["SENTRY_DSN"] } }), /EXPORT_API_KEY its value, SENTRY_DSN a placeholder/);
  assert.match(await could({ bundle: { ...bundle, placeholders: 1, plain: 1 } }), /EXPORT_API_KEY, SENTRY_DSN\. NPM_TOKEN.*1 as a placeholder, 1 as a value/, "counted and not named: which is which is not said");
  assert.match(await could({ backend: "openshell", bundle }), /EXPORT_API_KEY, SENTRY_DSN\. NPM_TOKEN/, "which were swapped is not recorded: neither is said");
});

test("a viewer's banner names what is held back, and each of it is: this attempt's money too, while the task's stays", async () => {
  const viewer = await endedPanels({ role: "viewer" }), operator = await endedPanels();
  const banner = wordsOf(viewer["p-viewer"]);
  const rest = (panels) => Object.entries(panels).filter(([id]) => !["p-viewer", "p-wr-work"].includes(id)).map(([, html]) => html + wordsOf(html)).join("");
  for (const [named, held] of [
    ["its cost and tokens", /Tokens and dollars|<dt>Used</], ["its dollar and time limits", /Limits it ran under/], ["its memory", /Memory and size/], ["failed tool calls", /sorts by created date/],
    ["its chat", /pi-dispatch chat/], ["the secrets it could read", /EXPORT_API_KEY/], ["its sandbox and workspace", /pi-dispatch sandbox/], ["its session and plan", /<dt>Session</],
    ["its parent and child runs", /<dt>Parent</], ["its raw log", /data-run-log/], ["the task's title", /Sort exports by date/], ["every action", /data-act|name="csrf"|Preview a re-run/],
  ]) {
    assert.ok(banner.includes(named), named);
    assert.match(rest(operator), held, `an operator has ${named}`);
    assert.doesNotMatch(rest(viewer), held, `a viewer has not: ${named}`);
  }
  // This work is a viewer's as it is an operator's, its cost too, and so are the kept files: the banner says that as well.
  assert.match(banner, /What the whole task cost and the files the run kept are shown to you too/);
  assert.match(viewer["p-wr-work"], /\$0\.71/);
  assert.match(viewer["p-artifacts"], /exports-newest-first\.png/);
  assert.doesNotMatch(rest(viewer), /\$0\.71/);
});
