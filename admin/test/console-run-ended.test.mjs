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
import { onAutomation, runSession } from "../src/console/panels/run-ended.mjs";
import { runEnded } from "../src/console/panels/run-parts.mjs";
import { drawEnded, endedData, endedDeps, endedPanels, endedRecord, resourcesOf } from "./helpers/run-ended-goldens.mjs";
import { LIVE_ID, LIVE_WORLDS } from "./helpers/run-live-goldens.mjs";
import { flush, runConsoleScript } from "./helpers/script-dom.mjs";
import { loadedField } from "./helpers/loaded-samples.mjs";
import * as workerQueue from "@edgehero/pi-dispatch/queue";
import { schedulerJobId } from "@edgehero/pi-dispatch/bullmq-internals";
import { followUpDeliveryId } from "@edgehero/pi-dispatch/follow-up";
import { folderTaskJobId } from "@edgehero/pi-dispatch/local-item";
import { buildRecord } from "@edgehero/pi-dispatch/run-history";
import { approvalExpiryJobId } from "../../worker/src/approval-runtime.mjs";
import { folderTaskJobFields } from "../../worker/src/folder-task-taker.mjs";
import { followUpJobFields } from "../../worker/src/follow-up-start.mjs";
import { chainedJobId } from "../../worker/src/job-id.mjs";
import { buildLocalEventJob, localEventJobId } from "../../worker/src/local-event.mjs";
import { newTaskJobFields } from "../../worker/src/new-task-taker.mjs";
import { continuationFields } from "../../worker/src/question-runtime.mjs";
import { recoveryDataOf } from "../../worker/src/recovery-queue.mjs";
import { cronForgeRunData } from "../../worker/src/schedules.mjs";
import { driveJobFields } from "../../worker/src/roadmap-drive-start.mjs";

/**
 * Issue #1360, the WorkRunCalm card: when a run's page is an ended run's, that every part of the page agrees on it, and that a page
 * open while its run ends turns into it, over a real server and its real live stream.
 */
const { enqueueStepsDraftJob, enqueueStartedInvestigation, enqueueAnswerDraftJob, enqueueCouncilJob, enqueueDispatcherDecisionJob, enqueueFixDraftJob, enqueueFolderTaskJob, enqueueLateForgeJob, enqueueLocalJob, enqueueMainCheckJob, enqueueMergeReviewJob, enqueueModelPoolCheckJob, enqueueQuestionGroupJob, enqueuePlanDraftJob, enqueueGoalsDraftJob, enqueuePartsDraftJob, enqueueTaskDraftJob, enqueueTriggerRunReporting, enqueueWatchJob, enqueueWorkflowStepJob } = workerQueue;
const ENDED_AT = Date.parse(endedRecord().endedAt);
const viewOf = (data) => ({ role: "operator", data });
const snap = (over = {}) => ({ v: 1, turn: 3, steps: 2, failed: 0, interrupted: 0, running: [], recent: [], phase: null, phases: [], note: null, prior: null, startedAt: ENDED_AT - 60_000, updatedAt: ENDED_AT - 1_000, ended: false, outcome: null, ...over });

/** The panels an ended run's page fills, and those a live run's page fills and an ended one leaves empty. */
const ENDED_ONLY = ["p-wr-outcome", "p-wr-did", "p-wr-could", "p-wr-props"];
const LIVE_ONLY = ["p-wrl-state", "p-wrl-progress", "p-wrl-facts", "p-wrl-refused"];

test("issue #1800: how often a run's processor was held back is on its page, by the worker's own name for it, and a record without it says nothing", async () => {
  const drawn = (used) => drawEnded({ record: endedRecord({ resources: resourcesOf(used) }) });
  assert.match(await drawn({ memPeak: 1, throttled: 12 }), /<dt>Throttled periods<\/dt><dd><span>12<\/span>/);
  assert.doesNotMatch(await drawn({ memPeak: 1 }), /Throttled periods/);
  assert.throws(() => resourcesOf({ throttledPeriods: 1 }), /no throttledPeriods/);
});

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
  assert.equal(ended(endedRecord(), { progress: snap({ startedAt: ENDED_AT + 1, ended: true }) }), false, "that attempt ended and its record is not here yet: this one is not the run's end");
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
      const got = { status: res.statusCode, headers: res.headers, text: "", close: () => req.destroy() };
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
/** The states whose own id ends, each with the panel it leads with and those an earlier try's record fills already; a recovery's page ends as the lost attempt it is. */
const ENDS = Object.freeze({
  working: { lead: "p-wrl-progress" }, quiet: { lead: "p-wrl-state" }, queued: { lead: "p-wrl-state" }, "queued-again": { lead: "p-wrl-state", tried: true }, "waits-machine": { lead: "p-wrl-state", tried: true }, "working-again": { lead: "p-wrl-state", tried: true },
  unread: { lead: "p-wrl-state" }, unnamed: { lead: "p-wrl-state" }, "ended-unread": { lead: "p-wrl-state" }, "again-ended": { lead: "p-wrl-state", tried: true }, recovering: { lead: "p-wrl-state", tried: true, lost: true },
});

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

test("a page open while its run ends turns into the ended run's page by a real live update, from every state and for both roles, and is then the page a reload draws", { timeout: 60_000 }, async (t) => {
  const world = { now: LIVE_WORLDS.working() };
  const c = await consoleOver(world, t);
  for (const [state, { lead, tried = false, lost = false }] of Object.entries(ENDS)) for (const role of ["operator", "viewer"]) {
    const at = `${role}, ${state}`;
    world.now = LIVE_WORLDS[state]();
    c.hub.forget?.();
    const page = await c.get(`/run?id=${LIVE_ID}`, role);
    assert.ok([200, 503].includes(page.status), `${at}: ${c.said.join(" ")}`);
    const w = runConsoleScript(CONSOLE_SCRIPT, page.text, { url: `/run?id=${LIVE_ID}` });
    const drawn = (id) => { const el = w.document.getElementById(id); return el !== null && el.innerHTML !== ""; };
    for (const id of tried ? ["p-wr-outcome", "p-wr-did"] : ENDED_ONLY) assert.equal(drawn(id), false, `${at}: ${id} is there and empty`);
    assert.ok(drawn(lead), `${at}: the live page leads with ${lead}`);
    if (state === "working" && role === "operator") assert.ok(w.document.getElementById("transcript") !== null && !page.text.includes("data-tx-over"), `${at}: a live transcript is in front`);
    const [stream] = w.EventSource.streams;
    const live = await c.get(stream.url, role);
    assert.equal(live.status, 200, stream.url);
    stream.emit("open");
    const settle = async () => { await c.hub.tick(); await new Promise((r) => setTimeout(r, 50)); };
    await settle();
    const before = panelsOf(live.text).length;

    // It ends: the record is written, its job leaves the queue. One tick later the hub sends what changed.
    world.now = lost ? { ...LIVE_WORLDS[state](), state: { found: true, state: "failed" }, fleet: {} } : { record: endedRecord({ jobId: LIVE_ID }) };
    c.hub.forget?.();
    for (let i = 0; i < 40 && !panelsOf(live.text).slice(before).some((p) => p.id === "p-wr-outcome"); i += 1) await settle();
    for (const p of panelsOf(live.text)) stream.emit("panel", p);
    await flush();

    const reload = runConsoleScript(CONSOLE_SCRIPT, (await c.get(`/run?id=${LIVE_ID}`, role)).text, { url: `/run?id=${LIVE_ID}` });
    for (const id of role === "operator" ? ENDED_ONLY : ENDED_ONLY.filter((x) => x !== "p-wr-could")) assert.ok(drawn(id), `${at}, ended: ${id} is drawn`);
    for (const id of LIVE_ONLY) assert.equal(drawn(id), false, `${at}, ended: ${id} is empty`);
    for (const el of reload.document.querySelectorAll("[data-panel]")) {
      if (["p-nav-health", "p-nav-parked", "p-nav-projects", "p-headline"].includes(el.id)) continue;
      assert.equal(w.document.getElementById(el.id)?.textContent, el.textContent, `${at}: ${el.id} is what a reload draws`);
    }
    // A session holds a few streams at once: this page is left.
    live.close();
    await settle();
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

/** A queue that keeps what a builder adds to it, as the job the worker then takes: `{ id, name, data }`. */
function heldQueue() {
  const jobs = [];
  return { jobs, name: "pi-jobs", add: async (name, data, opts) => { jobs.push({ id: opts.jobId, name, data: JSON.parse(JSON.stringify(data)), attemptsMade: 0 }); return { id: opts.jobId }; }, getJob: async (id) => jobs.find((j) => j.id === id) ?? null };
}
/** The job `build` puts in line. */
const queued = async (build) => { const queue = heldQueue(); await build(queue); assert.equal(queue.jobs.length, 1); return queue.jobs[0]; };
const forgeJob = (fields) => queued((q) => enqueueLateForgeJob(q, "github", fields));

test("what started a run: every way the worker starts one, from the worker's own builders to the sentence, never a row or a person alone where the record or the id tells more", async () => {
  const hex = (c, n) => c.repeat(n);
  const RUN = { kind: "local", flow: "frontend-fix" };
  const label = { on: { type: "label", any: ["pi:frontend"] }, run: { flow: "frontend-fix", maxTurns: 60, resume: true } };
  const scope = { kind: "github", repo: "acme/web" };
  const item = { title: "Sort exports by date", body: "", labels: ["pi:frontend"] };
  const event = (deliveryId, over = {}) => ({ repo: "acme/web", target: { type: "issue", number: 516, title: "t", body: "" }, flow: "frontend-fix", trigger: { event: "issues", action: "labeled", deliveryId, sender: {}, matched: { index: 0, type: "label", label: "pi:frontend" }, ...over } });
  const task = newTaskJobFields({ ask: { id: hex("a", 16), title: item.title, by: "rosa", project: "web", automation: { index: 0, labels: ["pi:frontend"] }, options: {} }, entry: label, base: label, scope, number: 516 });
  const drive = driveJobFields({ trigger: label, index: 0, scope, number: 516, item, project: "web", roadmapId: hex("0", 16), deliveryId: "roadmap-drive-web-516-1" });
  const followUp = (cause, n = 1) => followUpJobFields({ found: { entry: label, index: 0 }, made: { repo: "acme/web", matched: { index: 0, type: "label" } }, number: 516, item, policy: {}, followUp: { cause, try: n, of: 3, pullRequest: 523, head: hex("b", 40), checks: cause === "checks" ? [{ name: "test" }] : [], ...(cause === "conflict" ? { base: hex("a", 40) } : {}), ...(cause === "review" ? { findings: [{ key: "sort", line: "The list is sorted twice" }] } : {}) }, deliveryId: followUpDeliveryId("github:acme/web#516", 523, n) });
  const asked = { id: hex("c", 64), generation: 1, kind: "github", continueJob: { kind: "github", ...task } };
  const cron = { name: "local", schedulerId: "tidy", data: { kind: "local", folder: "/srv/notes", flow: "tidy", trigger: { id: "tidy", pattern: "0 3 * * *" } }, opts: {} };
  const taken = await forgeJob(task);
  const rerun = await forgeJob(event("console-0123456789abcdef"));
  const recovery = (job) => ({ id: `${job.id}.r1`, name: job.name, attemptsMade: 0, data: recoveryDataOf(job.data, { runId: job.id, n: 1, recoverBy: 1 }) });
  const at = "2026-10-16T13:00:00.000Z";
  const approval = (decision, actorKind, actorId) => ({ approval: { requestId: hex("d", 64), action: "deploy", decision, actorKind, actorId, decidedAt: 1 } });
  const question = (role) => ({ question: { id: asked.id, generation: 1, role, mode: "fresh", cue: "input" } });
  const forkOf = (job) => ({ ...job, data: { ...job.data, fork: { id: hex("f", 32), fromJob: "gh-7", fromEntry: hex("f", 8), position: "at", sourceDigest: hex("f", 64), rootKey: hex("b", 32) } } });
  const deadline = { ...(await forgeJob(event(`expiry-${hex("d", 64)}`))), id: approvalExpiryJobId(hex("d", 64)) };
  const ROW = "row 1 (label)", WITH = `, with the settings of ${ROW}`;
  const local = (purpose, over = {}) => ({ kind: "local", purpose, ...over });

  // [ how, the job, its sentence, what its end adds to the record ]. A job of pi-dispatch's own is recorded from its reference (refused) and as it is resolved.
  const ways = [
    ["a label", await forgeJob(event("0b7c1f7e-1111-4222-8333-444455556666")), ROW],
    ["a comment", await forgeJob(event("0b7c1f7e-1111-4222-8333-444455556667", { event: "issue_comment", matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body: "@pi go" } })), "row 3 (comment)"],
    ["New task", taken, `rosa, who started it here${WITH}`],
    ["a roadmap's drive", await forgeJob(drive), `a drive of its project's roadmap${WITH}`],
    ["a follow-up for checks", await forgeJob(followUp("checks")), `pi-dispatch, which sent the work back for failed checks, round 1 of 3${WITH}`],
    ["a follow-up for a conflict", await forgeJob(followUp("conflict", 2)), `pi-dispatch, which sent the work back for a conflict, round 2 of 3${WITH}`],
    ["a follow-up without the session (issue #1569)", await forgeJob({ ...followUp("checks"), resume: undefined, followUp: { ...followUp("checks").followUp, fresh: true } }), `pi-dispatch, which sent the work back for failed checks, round 1 of 3, as a new run without the earlier conversation${WITH}`],
    ["a follow-up for a review", await forgeJob(followUp("review")), `pi-dispatch, which sent the work back for a review's findings, round 1 of 3${WITH}`],
    ["an answer, on a task a person made", await forgeJob(continuationFields(asked)), `an answer to the question a run asked${WITH}`, question("continue")],
    ["the same, refused before its record held the question", await forgeJob(continuationFields(asked)), `an answer to the question a run asked${WITH}`],
    ["an answer, by the record's word alone", rerun, `an answer to the question a run asked${WITH}`, question("answer")],
    ["an answer to a forked run", forkOf(await forgeJob(continuationFields(asked))), `an answer to the question a run asked${WITH}`, question("continue")],
    ["an approval of a forked run", forkOf(rerun), `a person, who approved what it asked for${WITH}`, approval("approved", "operator", hex("e", 64))],
    ["an approval", await forgeJob(event("console-0123456789abcdef")), `a person, who approved what it asked for${WITH}`, approval("approved", "operator", hex("e", 64))],
    ["a decline on the forge", await forgeJob(event("0b7c1f7e-1111-4222-8333-444455556668")), `a person, who declined what it asked for${WITH}`, approval("declined", "forge", hex("e", 64))],
    ["a council's decision", await forgeJob(event("0b7c1f7e-1111-4222-8333-444455556669")), `its project's council, which approved what it asked for${WITH}`, approval("approved", "council", hex("e", 64))],
    ["an approval's deadline", deadline, `the deadline of an approval nobody answered${WITH}`, approval("declined", "system", "expiry")],
    ["a deadline after a recovered run", { ...deadline, data: { ...deadline.data, ...recovery(taken).data } }, `the deadline of an approval nobody answered${WITH}`],
    ["a deadline after a forked run", forkOf(deadline), `the deadline of an approval nobody answered${WITH}`],
    ["Run again in the console", rerun, `the console, to run it again or to answer it${WITH}`],
    ["a recovery of a task a person made", recovery(taken), `a recovery of a run that was lost ${taken.id}${WITH}`],
    ["a fork", forkOf(rerun), `a fork of another run gh-7${WITH}`],
    ["a schedule", { id: schedulerJobId("tidy", 1791000000000), name: "local", data: cron.data }, /^the schedule tidy, for .*UTC$/],
    ["a schedule by hand", await queued((q) => enqueueTriggerRunReporting(q, cron, { now: new Date(at) })), "hand, from the schedule tidy"],
    ["a roadmap that was due", { id: "roadmap-due:plan:1764903600000", name: "local", data: cron.data }, "its roadmap, which was due, from the schedule plan"],
    ["a local event", { id: localEventJobId(hex("1", 32)), name: "local", data: buildLocalEventJob({ on: { id: "on-push", forge: "github", type: "label" }, run: { kind: "local", folder: "/srv/notes", command: "tidy", worker: "mini1" } }, hex("1", 32)) }, "the automation on-push (label)"],
    ["a child run", await queued((q) => enqueueLocalJob(q, { folder: "/srv/notes", flow: "tidy", task: "t", parentJobId: "gh-parent", chainDepth: 1, jobId: chainedJobId({ parentJobId: "gh-parent", flow: "tidy", task: "t" }) })), "another run gh-parent"],
    ["a run asked for in a terminal", await queued((q) => enqueueLocalJob(q, { folder: "/srv/notes", flow: "tidy", task: "t" })), "not recorded"],
    ["a folder's task", await queued((q) => enqueueFolderTaskJob(q, folderTaskJobFields({ folder: "/srv/notes", flow: "tidy", item: "local:web#4", run: { n: 1 } }), folderTaskJobId("local:web#4", 1))), "a person, who made the task here"],
    ["a folder's task again", await queued((q) => enqueueFolderTaskJob(q, folderTaskJobFields({ folder: "/srv/notes", flow: "tidy", item: "local:web#4", run: { n: 2 } }), folderTaskJobId("local:web#4", 2))), "a person, who had the task run again"],
    ["a test of main", await queued((q) => enqueueMainCheckJob(q, { ...cronForgeRunData({ kind: "github", repository: "acme/web", flow: "e2e" }), trigger: { id: "web-e2e" }, mainCheck: { head: hex("9", 40) } }, "main-web-e2e-9999999-mg1x2y3z")), "a merge into the default branch, for the test web-e2e"],
    ["a model canary", { id: "canary-0b7c1f7e-1111-4222-8333-444455556666", name: "local", data: { ...RUN, folder: "/tmp/x" } }, "a model canary, which runs an ended run's work again on another model"],
  ];
  const watch = (phase) => queued((q) => enqueueWatchJob(q, { id: hex("2", 64), ruleId: "errors" }, { phase }));
  const own = [
    ["a council", await queued((q) => enqueueCouncilJob(q, { id: hex("3", 64) }, `council-${hex("3", 40)}`)), "council", { council: { id: hex("3", 64) } }, "pi-dispatch: a council on a request of this project"],
    ["a merge grant's review", await queued((q) => enqueueMergeReviewJob(q, { pullRequest: 523 }, { jobId: "merge-review-1" })), "merge-review", {}, "pi-dispatch: a merge grant's review"],
    ["an answer's draft", await queued((q) => enqueueAnswerDraftJob(q, { runId: "gh-7", ruleId: "docs", draftRunId: `answer-draft-${hex("4", 40)}` })), "answer-draft", { answerDraft: { runId: "gh-7", ruleId: "docs" } }, "pi-dispatch: the answer rule, for a run that asks"],
    ["a grouping of questions", await queued((q) => enqueueQuestionGroupJob(q, { runId: "gh-7", digest: hex("5", 64), configDigest: hex("5", 64) })), "zero-touch-grouping", { questionGrouping: { runId: "gh-7" } }, "pi-dispatch: to group the questions runs ask"],
    ["a model pool's check", await queued((q) => enqueueModelPoolCheckJob(q, { index: 0, candidate: "openai/gpt-x", rowDigest: hex("6", 64), capMicros: 1000 }, { jobId: `model-pool-check-${hex("6", 16)}-0` })), "model-pool-check", { modelPoolCheck: { index: 0, candidate: "openai/gpt-x", rowDigest: hex("6", 64), capMicros: 1000 } }, "pi-dispatch: a check of a model pool"],
    ["a dispatcher's decision", await queued((q) => enqueueDispatcherDecisionJob(q, { dispatcherId: "ops", eventId: hex("7", 64) })), "dispatcher-decision", { dispatcherDecision: { dispatcherId: "ops" } }, "pi-dispatch: a dispatcher that had to decide"],
    ["a dispatcher's step", await queued((q) => enqueueWorkflowStepJob(q, { dispatcherId: "ops", wfId: hex("8", 32), step: 2 })), "dispatcher-step", { workflowStep: { dispatcherId: "ops" } }, "pi-dispatch: a step of a dispatcher's workflow"],
    ["a task's draft", await queued((q) => enqueueTaskDraftJob(q, { id: hex("9", 16) })), "task-draft", { taskDraft: { id: hex("9", 16) } }, "pi-dispatch: a draft of a task"],
    ["proposed parts", await queued((q) => enqueuePartsDraftJob(q, { id: hex("9", 16) })), "task-draft", { taskDraft: { id: hex("9", 16), parts: true } }, "pi-dispatch: parts proposed for a project"],
    ["a To do's steps", await queued((q) => enqueueStepsDraftJob(q, { id: hex("9", 16) })), "task-draft", { taskDraft: { id: hex("9", 16), steps: true } }, "pi-dispatch: the steps of a To do, written for a person"],
    ["a goal's tasks", await queued((q) => enqueuePlanDraftJob(q, { id: hex("9", 16) })), "task-draft", { taskDraft: { id: hex("9", 16), plan: true } }, "pi-dispatch: a goal's tasks, drafted for a person"],
    ["a look at the goals", await queued((q) => enqueueGoalsDraftJob(q, { id: hex("9", 16) })), "task-draft", { taskDraft: { id: hex("9", 16), goals: true } }, "pi-dispatch: a look at the goals"],
    ["a drafted fix", await queued((q) => enqueueFixDraftJob(q, { id: hex("a", 16) })), "fix-draft", { fixDraft: { id: hex("a", 16) } }, "pi-dispatch: a draft of a fix, for a question runs keep asking"],
    ["a watch rule", await watch("dispatch"), undefined, { watch: { findingId: hex("2", 64), ruleId: "errors" } }, "a watch rule, for something it found"],
    ["a learning automation's investigation", await queued((q) => enqueueStartedInvestigation(q, { findingId: hex("2", 64), ruleId: "errors", start: { dispatcher: "ops", workflow: hex("8", 32), id: hex("b", 32) } })), undefined, { watch: { findingId: hex("2", 64), ruleId: "errors", start: { dispatcher: "ops", workflow: hex("8", 32), id: hex("b", 32) } } }, "the learning automation ops"],
    ["a watch rule's action", await watch("action"), undefined, { watch: { findingId: hex("2", 64), ruleId: "errors" } }, "a watch rule, for something it found"],
  ];
  for (const [how, job, purpose, more, words] of own) ways.push([`${how}, refused`, job, words], [how, { ...job, data: local(purpose, { flow: null, ...more }) }, words]);

  const drawn = async (job, end, role) => {
    const record = buildRecord({ job, result: { outcome: "completed", exitCode: 0, turns: 3, budgetReserved: true, ...end }, startedAt: at, endedAt: "2026-10-16T13:05:00.000Z", host: "mini1", defaultBackend: "local" });
    return rowOf((await endedPanels({ role, id: record.jobId, record, work: { none: true }, fleet: { runTrigger: async () => null } }))["p-wr-props"], "Started by");
  };
  for (const [how, job, words, end = {}] of ways) {
    const said = await drawn(job, end, "operator");
    if (typeof words === "string") assert.equal(said, words, how); else assert.match(said, words, how);
    // A reader who is no operator learns neither a person's name nor another run's id.
    const viewer = await drawn(job, end, "viewer");
    assert.equal(viewer, typeof words === "string" ? words.replace("rosa,", "a person,").replace(/ (?:gh-parent|gh-7|gh-console-task-[0-9a-f]+)(?=,|$)/, "") : said, `${how}, to a viewer`);
  }
  // Issue #1655: a run that no automation's settings ran sends nobody to one. Each of its lines on a session and a
  // workspace says so without a trigger; the lines of every other run say what they said.
  const FOLDER = new Set(["a folder's task", "a folder's task again"]);
  const NONE = new Set([...FOLDER, "a child run", "a run asked for in a terminal", "a model canary", ...own.flatMap(([how]) => [how, `${how}, refused`])]);
  // The worker writes `disabled` of every run that asked for no session, and a record of before it had live transcripts holds none.
  for (const [how, job, , end = {}] of ways) for (const session of [null, ...(NONE.has(how) ? [{ resumed: false, reason: "disabled", bytes: null }] : [])]) {
    const record = buildRecord({ job, result: { outcome: "completed", exitCode: 0, turns: 3, budgetReserved: true, session, ...end }, startedAt: at, endedAt: "2026-10-16T13:05:00.000Z", host: "mini1", defaultBackend: "local" });
    const panels = await endedPanels({ id: record.jobId, record, work: { none: true }, fleet: { runTrigger: async () => null } });
    const view = { role: "operator", data: { run: { record } } };
    const lines = [wordsOf(panels["p-wrnc-term"]), wordsOf(panels["p-wr-could"]), wordsOf(String(runSession(view)))].join(" ");
    assert.equal(onAutomation(record), !NONE.has(how), how);
    if (NONE.has(how)) assert.doesNotMatch(lines, /trigger|run\.resume|sets no run\.steer/, how);
    else assert.match(lines, /This run's trigger keeps no session \(no run\.resume\), so there is no transcript to fork\.[^]*or the run's trigger keeps no sandbox[^]*this trigger keeps no session/, how);
    if (FOLDER.has(how)) assert.match(lines, /A task on a folder keeps no session, so there is no transcript to fork\. Run it again, or answer it, and it goes on from its change\.[^]*none: a task on a folder keeps no session/, how);
    else if (NONE.has(how)) assert.match(lines, /none: this run keeps no session/, how);
    // A run pi-dispatch started for itself may say why it is no chat at all; the two a person starts say this.
    if (["a child run", "a run asked for in a terminal"].includes(how)) assert.match(lines, /This run keeps no session, so there is no transcript to fork\./, how);
  }
  // Every builder that puts a paid run in line stands above: one that is added has to be given its sentence here.
  const used = new Set(["enqueueStepsDraftJob", "enqueuePlanDraftJob", "enqueueGoalsDraftJob", "enqueuePartsDraftJob", "enqueueStartedInvestigation", "enqueueLocalJob", "enqueueMainCheckJob", "enqueueLateForgeJob", "enqueueFolderTaskJob", "enqueueWatchJob", "enqueueCouncilJob", "enqueueMergeReviewJob", "enqueueAnswerDraftJob", "enqueueQuestionGroupJob", "enqueueModelPoolCheckJob", "enqueueDispatcherDecisionJob", "enqueueWorkflowStepJob", "enqueueTaskDraftJob", "enqueueFixDraftJob"]);
  // The same forge job under a window, and a step of the merge gate or on a protected change, which starts no container and writes no record.
  const others = new Set(["enqueueForgeJob", "enqueueGitHubJob", "enqueueGitLabJob", "enqueueMergeGateJob", "enqueueOutcomeJob", "enqueueProtectedChangeJob"]);
  assert.deepEqual(Object.keys(workerQueue).filter((name) => /^enqueue.*(?:Job|Investigation)$/.test(name) && !used.has(name) && !others.has(name)), []);
});

test("a starter no record and no id tells is not recorded, and a value that is no run's id says nothing", async () => {
  const none = { triggerIndex: null, triggerType: null };
  const started = async (over, drop = []) => {
    const record = without(endedRecord({ ...none, ...over }), ...drop);
    return rowOf((await endedPanels({ id: record.jobId, record, work: { none: true }, fleet: { runTrigger: async () => null } }))["p-wr-props"], "Started by");
  };
  for (const over of [{}, { jobId: "repeat:odd" }, { jobId: "resident-news-1", kind: "local", target: "/srv/notes" }, { recoveryOf: "gh-1\"><b>", parentJobId: "a b", fork: { fromJob: "<i>" } }]) assert.equal(await started(over), "not recorded", JSON.stringify(over));
  assert.equal(await started({}, ["triggerIndex", "triggerType"]), "not recorded", "a forge record without the field");
  // The row in today's words, and still beside who started it.
  const named = async (over) => rowOf((await endedPanels({ record: endedRecord(over) }))["p-wr-props"], "Started by");
  assert.equal(await named({}), "Fix frontend issues row 1 (label), as the triggers file says now");
  // Issue #1268: a learning automation, by its name, never as a person's label.
  assert.equal(await named({ startedBy: "dispatcher", dispatcherStart: { dispatcher: "release-watch", workflow: "a".repeat(32), step: 2, id: "b".repeat(32) } }), "the learning automation release-watch, step 2, with the settings of Fix frontend issues row 1 (label), as the triggers file says now");
  assert.equal(await named({ startedBy: "roadmap-drive", roadmapDrive: { project: "web", roadmap: "autumn" } }), "a drive of its project's roadmap, with the settings of Fix frontend issues row 1 (label), as the triggers file says now");
});

test("the MCP servers a record holds are named, and an earlier release's record says it does not tell whether the job held an access token", async () => {
  const could = async (loaded, over = {}) => wordsOf((await endedPanels({ record: endedRecord({ loaded, credentials: undefined, ...over }) }))["p-wr-could"]);
  const servers = [{ name: "hubspot", state: "connected", tools: 4 }, { name: "playwright", state: "failed", tools: 0 }];
  const said = "Its MCP servershubspot, playwright. Whether the job held an access token for one is not recorded: an earlier release wrote this record";
  assert.ok((await could(loadedField({ mcp: servers }))).includes(said));
  for (const none of [loadedField({ mcp: [] }), loadedField({ mcp: null }), null, undefined]) assert.doesNotMatch(await could(none), /MCP|access token/, JSON.stringify(none)?.slice(0, 60));
  assert.doesNotMatch((await endedPanels({ role: "viewer", record: endedRecord({ loaded: loadedField({ mcp: servers }) }) }))["p-wr-could"], /hubspot|access token/, "an operator's alone");
});

test("a run refused before its container offers nothing of one: no workspace, no shell, no chat, no sandbox", async () => {
  const refused = endedRecord({ outcome: "policy", reason: "over-budget", budgetReserved: true, exitCode: null, turns: null, tokens: null, usage: null, session: null, progress: null, artifacts: null, loaded: null, baseSha: null });
  const chat = { jobStatus: async () => ({ found: true, state: "completed" }) };
  const panels = await endedPanels({ record: refused, fleet: chat });
  assert.match(panels["p-workspace"], /Nothing to open\.<\/b> The run was refused before it started\./);
  assert.doesNotMatch(wordsOf(Object.values(panels).join("")), /Open in Terminal|pi-dispatch sandbox|pi-dispatch chat|Try it before you merge|Prepare from this run|reopens a retained workspace/);
  assert.match(panels["p-wrnc-term"], /refused before its container started, so there is no session to go on with/);
  assert.match(panels["p-wr-could"], /Nothing: it was refused before its container started\./);
  assert.match(wordsOf(panels["p-wr-could"]), /WorkspaceNo workspace was made: it was refused before its container started\.[^]*Its live transcriptNo live transcript/);
  assert.equal(rowOf(panels["p-wr-outcome"], "Change"), "none: it was refused before its container started");
  assert.equal(rowOf(panels["p-wr-outcome"], "First pass"), null);
  // One that did start has all three.
  const ran = await endedPanels();
  assert.match(rowOf(ran["p-wr-outcome"], "Change"), /^pushed, its head is 3f2a1c9$/);
  assert.match(wordsOf(ran["p-workspace"]), /Open in Terminal[^]*pi-dispatch sandbox/);
  assert.match(wordsOf(ran["p-wrnc-term"]), /pi-dispatch chat/);
  assert.match(ran["p-wr-could"], /reopens a retained workspace/);
});

test("the page says of a run only what its record holds: a key that is not there is not recorded, one that is null did not apply", async () => {
  const facts = ["replica", "replicas", "session", "plan", "dollars", "parentJobId", "skillSteps", "steered"];
  const old = await endedPanels({ record: without(endedRecord(), ...facts) });
  // Issue #1713: what it held and its related runs are parts of their own, beside About this attempt.
  const PLACES = [["Replica", "p-wrnc-related"], ["Session", "p-wr-props"], ["Plan", "p-wr-props"], ["Reserved", "p-wrnc-money"], ["Parent", "p-wrnc-related"]];
  for (const [name, panel] of PLACES) assert.equal(rowOf(old[panel], name), "not recorded", name);
  assert.match(old["p-wrnc-related"], /its parent is not recorded/);
  assert.match(old["p-wr-did"], /<p class="wf-sys__l">No steps are recorded\.<\/p>/);
  assert.doesNotMatch(Object.values(old).join(""), /declares no steps|sets no run\.steer|keeps no session|ran once|no dollar window|no parent/);
  assert.match(old["p-wr-could"], /<dt>Steering of this run<\/dt><dd><span>none is recorded/);
  const known = await endedPanels({ record: endedRecord({ session: null, dollars: null }) });
  assert.deepEqual(PLACES.map(([name, panel]) => rowOf(known[panel], name)), ["none", "it had none", "none", "no dollar window applied", "none"]);
  assert.match(known["p-wrnc-related"], /no parent, no child found/);
  // A run on nothing the forge has: its record names nothing, and no more is said.
  assert.equal(rowOf((await endedPanels({ record: without(endedRecord(), "target"), work: { none: true } }))["p-wr-outcome"], "Pull request"), "not recorded: its record names no issue or pull request");
  // The merge gate's decision names the pull request a scheduled run made, which has no work record to name it.
  assert.equal(rowOf((await endedPanels({ record: without(endedRecord(), "target"), work: { none: true }, mergeGate: { decision: async () => ({ outcome: "merged", pullRequest: 512, head: "7e2c19a5b0d4" }) } }))["p-wr-outcome"], "Pull request"), "#512, as the merge gate read it");
  // A log of another machine: whether that machine captured one is not known here.
  assert.match((await endedPanels({ runLog: { state: () => ({ state: "elsewhere", host: "mini2" }) } }))["p-wr-props"], /If mini2 captured one, read it there/);
});

test("a forge token is said to be had by a run on a forge alone, and a bundle's variable says its value where the venue passes it", async () => {
  const could = async (over) => (await endedPanels({ record: endedRecord(over) }))["p-wr-could"].replace(/<[^>]+>/g, "").replaceAll("&#39;", "'");
  for (const over of [{}, { kind: "local", target: "/srv/notes" }, { purpose: "merge-review" }]) assert.match(await could({ ...over, credentials: undefined }), /Its forge tokennot recorded: an earlier release wrote this record/);
  const held = { model: [{ provider: "anthropic", held: "key" }], forge: "app" };
  assert.match(await could({ credentials: held, forgeTokenEnd: "revoked" }), /Its forge tokenthe GitHub App's, for this one repository and an hour at most, with a new one while the run went on\. Revoked when the run ended/);
  const layered = await could({ backend: "openshell", credentials: held, forgeTokenEnd: "revoked" });
  assert.match(layered, /an hour at most\. Revoked when the run ended.*The agent saw a placeholder/);
  assert.match(await could({ credentials: held, forgeTokenEnd: "revoke-failed" }), /could not be revoked when the run ended, so it stopped working by itself, within the hour/);
  assert.match(await could({ credentials: held, forgeTokenEnd: "ghs_x" }), /How it ended is not recorded/);
  assert.match(await could({ credentials: { ...held, forge: "gh" } }), /this machine's own gh login, with everything that account may do\. It goes on after the run/);
  assert.match(await could({ credentials: { ...held, forge: "pat" }, forgeTokenEnd: "not-revocable" }), /the access token this machine is set up with.*pi-dispatch cannot end it/);
  assert.match(await could({ credentials: { model: held.model } }), /Its forge tokennone: this run was given no forge token/);
  assert.match(await could(), /EXPORT_API_KEY its value, SENTRY_DSN its value\. NPM_TOKEN/);
  const bundle = endedRecord().bundle;
  assert.match(await could({ backend: "openshell", bundle: { ...bundle, placeholders: 1, plain: 1, placeholderNames: ["SENTRY_DSN"] } }), /EXPORT_API_KEY its value, SENTRY_DSN a placeholder/);
  assert.match(await could({ bundle: { ...bundle, placeholders: 1, plain: 1 } }), /EXPORT_API_KEY, SENTRY_DSN\. NPM_TOKEN.*1 as a placeholder, 1 as a value/, "counted and not named: which is which is not said");
  assert.match(await could({ backend: "openshell", bundle }), /EXPORT_API_KEY, SENTRY_DSN\. NPM_TOKEN/, "which were swapped is not recorded: neither is said");
});

test("what it was handed is said by provider, by variable and by server, and the relay's count beside pi's own", async () => {
  const could = async (over) => (await endedPanels({ record: endedRecord(over) }))["p-wr-could"].replace(/<[^>]+>/g, "").replaceAll("&#39;", "'").replaceAll("&quot;", '"');
  const relay = { mode: "count", providers: ["anthropic"], stays: { groq: "not-served" }, calls: 9, failed: 2, unread: 0, unpriced: 0, outside: 1, outsideMicros: 120_000, costMicros: 910_000, meterCalls: 6, meterMicros: 790_000, unmetered: 1, refused: { "over-cap": 1, "model-not-granted": 1 } };
  const credentials = { model: [{ provider: "anthropic", held: "relay" }, { provider: "groq", held: "key" }], mcp: ["sentry"], secrets: ["PORTAL_TOKEN"], forwarded: ["NPM_TOKEN"], more: { forwarded: 2 } };
  const said = await could({ credentials, relay, secretFiles: ["KUBECONFIG"], secretsProfile: "prod" });
  assert.match(said, /Its model keysFrom .*anthropic: a token of its own for this machine's model relay, which ended with the run\. The key stayed on the machine\. groq: the key itself, which the agent could read, since the relay does not serve this provider yet/);
  assert.match(said, /What the model relay counted9 calls, \$0\.91\. pi's own meter saw 6, \$0\.79\. 2 failed and cost nothing\. 1 did not come from pi but from another program in the job, \$0\.12\. It refused 2, 1 of them over the run's cap/);
  assert.match(said, /Its automation's secretsPORTAL_TOKEN; KUBECONFIG as a file\. Resolved through the profile prod/);
  assert.match(said, /What this machine gives every jobNPM_TOKEN and 2 more/);
  assert.match(said, /It held an access token for sentry/);
  assert.match(await could({ credentials, relay: { ...relay, unmetered: 3 } }), /2 of pi's own are missing from its meter/);
  assert.match(await could({ credentials, relay: { mode: "count", providers: ["anthropic"], lost: true } }), /What the model relay countedwhat it counted could not be read when the run ended/);
  const before = await could({ secretsProfile: "prod", credentials: undefined, relay: undefined, forgeTokenEnd: undefined });
  assert.match(before, /resolved through the profile prod; which variables is not recorded: an earlier release wrote this record/);
  assert.doesNotMatch(before, /model relay|gives every job/);
  const viewer = await endedPanels({ role: "viewer", record: endedRecord({ credentials, relay }) });
  assert.doesNotMatch(Object.values(viewer).join(""), /PORTAL_TOKEN|NPM_TOKEN|model relay counted/);
});

test("a viewer's banner names what is held back, and each of it is: this attempt's money too, while the task's stays", async () => {
  const viewer = await endedPanels({ role: "viewer" }), operator = await endedPanels();
  const banner = wordsOf(viewer["p-viewer"]);
  const rest = (panels) => Object.entries(panels).filter(([id]) => !["p-viewer", "p-wr-work"].includes(id)).map(([, html]) => html + wordsOf(html)).join("");
  for (const [named, helds] of [
    ["what this attempt cost in detail", [/Tokens and dollars/, /<dt>Used</]], ["its transcript and pi's notes", [/sorts by created date/, /pi-dispatch chat/]], ["what it could read", [/EXPORT_API_KEY/]],
    ["its limits", [/Limits it ran under/]], ["its machine's memory", [/Memory and size/]], ["every action", [/data-act|name="csrf"|Preview a re-run/, /pi-dispatch sandbox/]],
    // Not named one by one, and held back all the same.
    [null, [/<dt>Session</, /<dt>Parent</, /data-run-log/, /Sort exports by date/]],
  ]) {
    if (named !== null) assert.ok(banner.replaceAll("&#39;", "'").includes(named), named);
    for (const held of helds) {
      assert.match(rest(operator), held, `an operator has ${named}: ${held}`);
      assert.doesNotMatch(rest(viewer), held, `a viewer has not: ${named}: ${held}`);
    }
  }
  // This work is a viewer's as it is an operator's, with what each run cost, this one too, and so are the kept files: the banner says
  // that, and never that the cost of this attempt is held back.
  assert.match(viewer["p-wr-work"], /this attempt[^]*\$0\.71/);
  assert.match(banner, /What each run of the task cost is under Every run on its task/);
  assert.doesNotMatch(banner, /its cost(?! is made up)/);
  assert.match(viewer["p-artifacts"], /exports-newest-first\.png/);
  assert.doesNotMatch(rest(viewer), /\$0\.71/);
});

test("the head offers Run again only where its form stands, and a lost run that recovered asks nothing more of a person", async () => {
  const again = /href="#p-actions"/;
  const offered = await endedPanels({ record: endedRecord(), fleet: { rerunCheck: async () => ({ ok: true }) } });
  assert.match(offered["p-wr-acts"], again);
  assert.match(offered["p-actions"], /data-action="rerun"/);
  // Another id: a check is kept a few seconds by its run.
  const refused = await endedPanels({ id: "gh-0ff1", record: endedRecord({ jobId: "gh-0ff1" }), fleet: { rerunCheck: async () => ({ refusal: "its job is no longer kept, so there is nothing to run again" }) } });
  assert.doesNotMatch(refused["p-wr-acts"], again);
  assert.match(refused["p-actions"], /Its job is no longer kept/);
  const lost = Object.values(await endedPanels({ record: endedRecord({ outcome: "failed", reason: "recovery-enqueued", exitCode: null }) })).join("\n");
  assert.doesNotMatch(lost, /Nothing to do yet|What happens next/);
  assert.match(lost, /This run continues as/);
});
