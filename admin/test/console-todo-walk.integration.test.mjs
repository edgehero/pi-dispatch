import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { Worker } from "bullmq";
import { TODO_GIVEN_BACK_COMMENT } from "../../worker/src/comment-tables.mjs";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { makeConsoleAudit } from "@edgehero/pi-dispatch/console-audit";
import { askDigestOf, questionFileText } from "@edgehero/pi-dispatch/question-contract";
import { makeQuestionStore, questionId } from "@edgehero/pi-dispatch/question-record";
import { QUEUE, enqueueLateForgeJob, makeQueue } from "@edgehero/pi-dispatch/queue";
import { buildRecord } from "@edgehero/pi-dispatch/run-history";
import { parseTriggers, TRIGGERS_FILE_VERSION } from "@edgehero/pi-dispatch/triggers";
import { makeProcessor } from "../../worker/src/index.mjs";
import { makeEnqueueContinuation } from "../../worker/src/question-enqueue.mjs";
import { makeCheckQuestionPolicy, makeQuestionRuntime } from "../../worker/src/question-runtime.mjs";
import { makeConfirmTickets } from "../src/console/confirm.mjs";
import { makeLoginLimiter } from "../src/console/guards.mjs";
import { countNeeds } from "../src/console/pages.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
import { makeSessionStore } from "../src/console/sessions.mjs";
import * as RM from "../src/read-model.mjs";
import * as WP from "../src/write-plans.mjs";
import { wordsOf } from "./helpers/real-console.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1470, the whole path of a To do, once: a run asks for one, a person does everything about it in the console, and the run
 * goes on with what they said. Real on every side of it: Valkey, the question store and its moves, the worker's pickup
 * (`makeProcessor`, its question runtime, its queue), the console's server with its tickets, sessions, audit log, planners and
 * pages. Stood in: the container, which writes the question file a runner would and reads the job it is handed, and the forge,
 * which keeps the comments. One clock runs all of it, and is moved.
 *
 * Database 2 of VALKEY_TEST_URL, which no test flushes: its item is named at random, and it deletes its own jobs from the one
 * queue it fills. `console-cli.test.mjs`, the other file there with that queue, adds no job to it. Not 5 or 6, where other files
 * delete every key of that queue, and not 7, which render-images.test.mjs needs empty.
 */
const BASE = process.env.VALKEY_TEST_URL;
if (!BASE && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the To do's walk REQUIRES VALKEY_TEST_URL");
const skip = BASE ? false : "needs VALKEY_TEST_URL";
const MIN = 60_000;
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 9, 8, 14, 32);
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const TOKENS = Object.freeze({ ops: `pdc_${"o".repeat(43)}`, sam: `pdc_${"s".repeat(43)}`, vic: `pdc_${"v".repeat(43)}`, bot: `pdc_${"b".repeat(43)}` });
const ROLES = Object.freeze({ ops: "operator", sam: "operator", vic: "viewer", bot: "agent" });
const ASK = Object.freeze({
  ask: {
    key: "ups-battery", cue: "action", options: "todo", question: "The UPS battery is worn out. Can someone buy two new ones and swap them?",
    request: { priority: "normal", todo: { steps: ["Buy 2 batteries", "Swap them", "Press its test button"], neededBy: { date: "2026-10-13", why: "until then mini1 has 4 minutes on battery" }, outsideCost: { amount: "38", currency: "EUR", note: "for both", basis: "estimate" }, report: { reference: "order number", date: true, note: true }, effects: { done: "pi writes the date on mini1's page", cannot: "pi looks for a service" } } },
  },
  withdraw: [],
});

/** One deployment, whole. What stays open is closed when the test ends whatever failed, the last made first. */
async function world(t) {
  const closers = [];
  t.after(async () => { for (const close of closers.reverse()) await close(); });
  const url = new URL(BASE);
  url.pathname = "/2";
  const valkeyUrl = url.toString();
  const clock = { at: T0, now: () => clock.at };
  const redis = makeRedisClient(valkeyUrl);
  redis.on("error", () => {});
  closers.push(() => redis.quit());
  const dir = tempDir("console-todo-walk-");
  const repo = `acme/docs-${randomBytes(6).toString("hex")}`;
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), pauseWindowsPath: join(dir, "pause-windows.json"), scopedLimitsPath: join(dir, "scoped-limits.json"), projectsFile: join(dir, "projects.json"), envelopeFile: null, logsDir: join(dir, "logs"), valkeyUrl };
  mkdirSync(paths.logsDir);
  const entry = { on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "answer", awaitInput: true, provider: "openrouter", model: "qwen/qwen3-coder", maxCostUsd: "1.00" } };
  writeFileSync(paths.triggersPath, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [entry] }));
  writeFileSync(paths.settingsFile, "{}");
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "docs", members: [`github:${repo}`] }] }));

  // ---- the worker ----
  const store = makeQuestionStore({ redis, now: clock.now });
  closers.push(() => store.withdraw({ id: questionId({ kind: "github", repo, target: { type: "issue", number: 93 }, flow: "answer", key: "ups-battery" }), cause: "operator", by: "h" }).catch(() => {}));
  const queue = makeQueue(parseConnection(valkeyUrl));
  closers.push(async () => {
    for (const job of await queue.getJobs(["waiting", "delayed", "active", "completed", "failed", "prioritized"], 0, 200)) if (job?.data?.repo === repo) await job.remove().catch(() => {});
    await queue.close();
  });
  const comments = [];
  const ran = [];
  const logs = [];
  const runtime = makeQuestionRuntime({ store, now: clock.now, host: "mini1", checkPolicy: makeCheckQuestionPolicy({ triggersPath: paths.triggersPath, parseTriggers }), enqueueContinuation: makeEnqueueContinuation({ queueNamed: () => queue, now: clock.now }), comment: async (_job, text) => comments.push(text) });
  let exit = { code: 0 };
  let dailyCap = 20;
  let spent = 0;
  const bare = { async incr() { return ++spent; }, async decr() { return --spent; }, async incrby() { return ++spent; }, async decrby() { return 0; }, async expire() {}, async get() { return null; }, async set() { return "OK"; }, async del() { return 0; }, async hgetall() { return {}; }, async hset() { return 1; }, async hdel() { return 1; }, async eval() { return [0, 0]; } };
  const deps = {
    redis: bare, questionRuntime: runtime, queueName: QUEUE, sessionsDir: null, softHoldPct: null,
    imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions", "todo"] }),
    mintToken: async () => "token", isDefaultBranchProtected: async () => true,
    prepareWorkspace: async () => { const jobDir = tempDir("todo-walk-job-"); mkdirSync(join(jobDir, "session")); return { workspaceDir: join(jobDir, "workspace"), workspace: join(jobDir, "workspace"), jobDir, requestForge: { kind: "github", base: "https://github.com", repo }, live: { hostDir: join(jobDir, "session") } }; },
    runContainer: async ({ job, prepared }) => {
      ran.push(job);
      const text = exit.file ? questionFileText(exit.file) : null;
      if (text !== null) writeFileSync(join(prepared.live.hostDir, "question.json"), text);
      return { code: exit.code, aborted: false, exitAuth: "verified", exitReason: exit.file ? "awaiting-input" : null, ...(text === null ? {} : { askDigest: askDigestOf(text) }) };
    },
    promoteSession: () => ({ promoted: true }), collectChain: async () => ({ enqueued: 0, refused: 0 }), cleanup: async () => {}, parkedLabel: async () => {}, releaseParkedWindow: async () => {}, takeHeldReplies: async () => null,
    comment: async (_job, text) => comments.push(text), recordTouch: async () => {}, log: (...line) => logs.push(line),
  };
  const worker = new Worker(QUEUE, null, { connection: parseConnection(valkeyUrl), autorun: false });
  worker.on("error", () => {});
  closers.push(() => worker.close(true));
  /** The next job of this item the queue hands a worker, picked up and run to its end as the worker does. */
  async function pickUp() {
    clock.at += MIN;
    const job = await worker.getNextJob("walk", { block: false });
    assert.ok(job && job.data.repo === repo, "a job of this item waits");
    const startedAt = new Date(clock.at).toISOString();
    const processor = makeProcessor({ redis: bare, now: clock.now, cancelJob: () => {}, stopContainer: async () => {}, getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }), timeoutMs: 100_000, deps: { ...deps, caps: { day: dailyCap, week: null, month: null } } });
    const result = await processor(job, "walk", new AbortController().signal);
    clock.at += MIN;
    writeFileSync(join(paths.logsDir, `${job.id}.json`), JSON.stringify(buildRecord({ job: { id: job.id, data: job.data }, result, startedAt, endedAt: new Date(clock.at).toISOString(), host: "mini1", project: "docs" })));
    await job.moveToCompleted(result, "walk", false);
    return { job, result };
  }

  // ---- the console ----
  const fleet = RM.createFleetReader(paths, { countNeedsFn: countNeeds, nowFn: clock.now, readOnly: false, dollarEnvFn: () => ({}) });
  closers.push(() => fleet.dispose());
  const audit = makeConsoleAudit({ logsDir: paths.logsDir, now: clock.now });
  const tokenFile = { version: 1, generation: 0, tokens: Object.entries(TOKENS).map(([name, token]) => ({ name, role: ROLES[name], sha256: sha256(token), createdAt: "2026-10-01T00:00:00.000Z" })) };
  const readers = { fleet, now: clock.now, env: {}, deployment: { folder: "pi-dispatch" } };
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly: false, maxMs: 365 * DAY, idleMs: 365 * DAY, pauseWindowsPath: paths.pauseWindowsPath, dir: null },
    now: clock.now, audit, sessions: makeSessionStore({ now: clock.now, idleMs: 365 * DAY, maxMs: 365 * DAY }),
    cookies: { sessionCookie: (id) => `pdc_session=${id}; Path=/`, clearSessionCookie: () => "pdc_session=; Max-Age=0", readSessionCookie: (h) => /pdc_session=([A-Za-z0-9_-]+)/.exec(h ?? "")?.[1] ?? null, sessionDigest: (id) => sha256(id).slice(0, 12), readDeviceCookie: () => null, readDeviceCookies: () => [] },
    tickets: makeConfirmTickets({ now: clock.now }), limiter: makeLoginLimiter({ now: clock.now }), log: () => {},
    readTokens: () => ({ file: tokenFile }), findToken: (file, presented) => file.tokens.find((e) => e.sha256 === sha256(presented)) ?? null, consumeLoginCode: () => ({ refusal: "unknown" }),
    actionDeps: { rm: RM, plans: WP, paths, env: {}, urlShown: () => "valkey", host: "console-test", fleet }, pageDeps: readers,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const send = (method, path, { cookie = null, body = null } = {}) => new Promise((resolve, reject) => {
    const text = body === null ? null : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, method, path, setHost: false, headers: { host: `127.0.0.1:${port}`, ...(cookie ? { cookie } : {}), ...(text === null ? {} : { origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-type": "application/json", "content-length": Buffer.byteLength(text) }) } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => { const out = Buffer.concat(chunks).toString("utf8"); resolve({ status: res.statusCode, text: out, headers: res.headers, json: () => JSON.parse(out) }); });
    });
    req.on("error", reject);
    req.end(text ?? undefined);
  });
  const signIn = async (name) => (await send("POST", "/login", { body: { token: TOKENS[name] } })).headers["set-cookie"][0].split(";")[0];
  const cookies = Object.fromEntries(await Promise.all(Object.keys(TOKENS).map(async (name) => [name, await signIn(name)])));
  const item = `github:${repo}#93`;
  const taskAt = (q = "") => `/tasks/${encodeURIComponent(item)}${q}`;
  const get = async (path, who = "ops") => { const res = await send("GET", path, { cookie: cookies[who] }); assert.equal(res.status, 200, `${path}: ${res.text.slice(0, 300)}`); return res.text; };
  const preview = (name, body, who = "ops") => send("POST", `/api/act/${name}/preview`, { cookie: cookies[who], body });
  const confirm = (name, ticket, who = "ops") => send("POST", `/api/act/${name}/confirm`, { cookie: cookies[who], body: { ticket } });
  const act = async (name, body, who = "ops") => {
    const p = await preview(name, body, who);
    assert.equal(p.status, 200, `${name}: ${p.text.slice(0, 400)}`);
    const c = await confirm(name, p.json().ticket, who);
    return { preview: p.json(), confirm: c.json(), status: c.status };
  };
  closers.push(() => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }));
  const job = { kind: "github", repo, target: { type: "issue", number: 93, title: "t", body: "b" }, ...entry.run, trigger: { event: "issues", action: "labeled", deliveryId: `label-${randomBytes(6).toString("hex")}`, sender: { id: 9 }, matched: { index: 0, type: "label", label: "pi:go" } } };
  return {
    clock, store, queue, comments, ran, logsDir: paths.logsDir, item, repo, ref: `${repo.split("/")[1]}#93`, taskAt, get, act, preview, confirm, pickUp,
    setExit: (next) => { exit = { code: 0, ...next }; }, setCap: (n, used = 0) => { dailyCap = n; spent = used; },
    start: () => enqueueLateForgeJob(queue, "github", job),
    /** What the person's page posts: the To do as its form names it. */
    at: async (path = taskAt()) => { const page = await get(path); const [, questionId_] = /name="questionId" value="([a-f0-9]{64})"/.exec(page) ?? []; const [, generation] = /name="generation" value="(\d+)"/.exec(page) ?? []; assert.ok(questionId_, "the page names the To do"); return { questionId: questionId_, generation: Number(generation) }; },
  };
}
const waitsFor = async (w) => (await w.queue.getJobs(["waiting", "delayed", "prioritized"], 0, 100)).filter((job) => job?.data?.repo === w.repo);
/** A page's one panel as words: what a person reads of it. */
const panel = (page, id) => wordsOf(new RegExp(`id="${id}" data-panel>([^]*?)</section>`).exec(page)?.[1] ?? "");

test("a To do, from the run that asks to the run that goes on: ticked, ordered for 45 days, back on its day, done", { skip, timeout: 60_000 }, async (t) => {
  const w = await world(t);
  w.setExit({ file: ASK });
  await w.start();
  const asked = await w.pickUp();
  assert.equal(asked.result.question?.role, "ask", JSON.stringify([asked.result, w.logs]));
  assert.match(w.comments.at(-1), /A reply here does not report it/);
  const at = await w.at();

  // It asks a person, everywhere, and nothing is picked.
  const first = await w.get(w.taskAt());
  for (const said of ["Needs you", "The UPS battery is worn out", "0 of 3 done", "Tue 13 Oct: until then mini1 has 4 minutes on battery", "about €38 for both, paid by you", "Ordered, not in yet", "pi writes the date on mini1's page", "with a limit of $1.00"]) assert.ok(panel(first, "p-wt-ask").includes(said), `${said}: ${panel(first, "p-wt-ask")}`);
  assert.ok(!/type="radio"[^>]* checked/.test(first) && /type="radio"[^>]* required/.test(first));
  assert.match(panel(await w.get("/"), "p-wh-you"), /Done…/);
  assert.match(panel(await w.get("/parked"), "p-wrq-needs"), /To do: 0 of 3 steps done, needed by Tue 13 Oct/);

  // Ticked: at once, kept with who and when, and taken back by the same press.
  const ticked = await w.act("todo-tick", { ...at, steps: 1, done: true });
  assert.deepEqual([ticked.preview.atOnce, ticked.preview.paid, ticked.confirm.changed], [true, false, [1]]);
  assert.match(ticked.confirm.stepsHtml.full, /1 of 3 done · the agent/);
  await w.act("todo-tick", { ...at, steps: 2, done: true }, "sam");
  await w.act("todo-tick", { ...at, steps: 2, done: false }, "sam");
  assert.deepEqual((await w.store.read(at.questionId)).record.ticks.map((t) => [t.step, t.by]), [[1, "ops"]]);
  const after1 = await w.get(w.taskAt());
  assert.match(panel(after1, "p-wt-ask"), /Buy 2 batteries ticked by ops, (?:now|\d+s ago)/);
  // A press of what somebody else made meanwhile is answered with the steps as they stand, and writes nothing.
  const same = (await w.preview("todo-tick", { ...at, steps: 1, done: true }, "sam")).json();
  assert.deepEqual([same.unchanged, same.ticket, /ticked by/.test(wordsOf(same.stepsHtml?.full ?? ""))], [true, undefined, true], JSON.stringify(same));
  assert.ok(!after1.includes("data-done"), "a tick leaves no banner for the next page");

  // Ordered for 45 days: nothing starts, nobody is asked, and its task is in line with who and until when.
  const day = "2026-11-22";
  const ordered = await w.act("todo-hold", { ...at, hold: "ordered", day, note: "order BX-2207" });
  assert.equal(ordered.confirm.ok, true, JSON.stringify(ordered.confirm));
  assert.deepEqual(await waitsFor(w), []);
  const held = await w.get(w.taskAt());
  assert.match(panel(held, "p-wt-ask"), /^ ?In line .*Ordered by ops, now ?\. It asks again on Sun 22 Nov: Did it arrive\?.*Note by ops: order BX-2207.*It came early Another day Take it back/);
  assert.ok(!panel(await w.get("/parked"), "p-wrq-needs").includes(w.ref));
  assert.ok(!panel(await w.get("/"), "p-wh-you").includes(w.ref));
  assert.match(panel(await w.get("/tasks"), "p-wb-board"), /In line 1 .*Ordered by ops: it asks again on Sun 22 Nov no slot held steps 1 of 3/);

  // Another day keeps the note and who ordered it, and says who moved it.
  await w.act("todo-hold", { ...at, hold: "ordered", day: "2026-11-23" }, "sam");
  assert.match(panel(await w.get(w.taskAt()), "p-wt-ask"), /Ordered by ops, now ?, and moved to Mon 23 Nov by sam\. It asks again on Mon 23 Nov: Did it arrive\?.*Note by ops: order BX-2207/);
  await w.act("todo-hold", { ...at, hold: "ordered", day }, "sam");

  // On its day it is back by itself, with nothing written for it.
  w.clock.at = Date.parse(`${day}T06:00:00Z`);
  const back = await w.get(w.taskAt());
  assert.match(panel(back, "p-wt-ask"), /Did it arrive\? Ordered by ops, 8 Oct[^,]*, for Sun 22 Nov\./);
  assert.match(panel(await w.get("/parked"), "p-wrq-needs"), /Did it arrive\?/);

  // Done: the preview says what pi gets, what starts and what never reaches the forge; then its run waits in line.
  const report = { ...at, outcome: "done", reference: "BX-2207", date: "2026-11-22", note: "21 minutes on the test." };
  const open = (await w.preview("todo-report", { ...at, outcome: "cannot", note: "Sold out." })).json();
  assert.ok(typeof open.ticket === "string", JSON.stringify(open));
  const done = await w.act("todo-report", report, "sam");
  const bar = wordsOf(done.preview.html);
  for (const said of ["Reference: BX-2207", "Note: 21 minutes on the test.", "a new run of the flow that asked", "model openrouter/qwen/qwen3-coder", "$1.00", "never into that comment"]) assert.ok(bar.includes(said), `${said}: ${bar}`);
  const [job] = await waitsFor(w);
  const reported = panel(await w.get(w.taskAt()), "p-wt-ask");
  assert.match(reported, /Its report .*Reported .*#93 as done Sent by sam\. .* is in line\. Audit row \d+ ?\. Until it starts, Withdraw takes the report back, and the To do asks again\. .*BX-2207 Date Sun 22 Nov Note 21 minutes on the test\./);

  // One report at a time: a preview that was open, a second person's and another day each say who reported it, and no job is added.
  const second = await w.confirm("todo-report", open.ticket);
  assert.match(second.json().error, /sam reported this To do already: .* is in line with the report/, second.text);
  for (const [name, body] of [["todo-report", report], ["todo-hold", { ...at, hold: "ordered", day: "2026-11-30" }]]) assert.match((await w.preview(name, body)).json().error, /sam reported this To do already/, name);
  assert.equal((await waitsFor(w)).length, 1);
  // Nobody is asked any more, and every list says what became of it, as does the run that asked.
  assert.match(panel(await w.get("/parked"), "p-wrq-needs"), /^ ?Needs you, most urgent first 0 Nothing needs you .*#93 ?: reported by sam: its run is in line\./);
  assert.match(panel(await w.get("/"), "p-wh-you"), /1 To do was reported: its run is in line/);
  assert.match(panel(await w.get("/tasks"), "p-wb-board"), /In line 1 .*Reported by sam: its run is in line/);
  assert.match(wordsOf(await w.get(`/run?id=${encodeURIComponent(asked.job.id)}`)), /Its report .*as done Sent by sam/);

  // Withdrawn while it waits, and sent again.
  const withdrawn = await w.act("answer-withdraw", { jobId: String(job.id), queue: QUEUE }, "sam");
  assert.equal(withdrawn.confirm.ok, true, JSON.stringify(withdrawn.confirm));
  assert.match(withdrawn.preview.summary.join(" "), /^Take back your report on .*#93 It says: Done .*BX-2207.* The To do asks again, with its ticks as they are/);
  assert.deepEqual(await waitsFor(w), []);
  assert.match(panel(await w.get(w.taskAt()), "p-wt-ask"), /Needs you .*Did it arrive\?/);
  await w.act("todo-report", report, "sam");

  // The worker takes the report, says who reported it and no more, and the run goes on with all of it.
  w.setExit({});
  const answered = await w.pickUp();
  assert.equal(answered.result.reason, "question-answered");
  assert.equal(w.comments.at(-1), "Reported done by sam, from the operator console. What they reported with it goes to pi and is not shown here.");
  assert.ok(!w.comments.some((text) => /BX-2207|21 minutes/.test(text)), "nothing of it stands on the forge");
  const went = await w.pickUp();
  assert.equal(went.result.outcome, "completed");
  const { questionInput, trigger } = w.ran.at(-1);
  assert.deepEqual(questionInput.report, { outcome: "done", reference: "BX-2207", date: "2026-11-22", note: "21 minutes on the test." });
  assert.equal(trigger.comment.body, "Done.\nReference: BX-2207\nDate: 2026-11-22\nNote: 21 minutes on the test.\n\nSteps, 1 of 3 ticked:\n1. [x] Buy 2 batteries\n2. [ ] Swap them\n3. [ ] Press its test button");
  assert.equal((await w.store.read(at.questionId)).record.state, "claimed");
  // A stale tab still has the form: it is refused by name, and nothing is queued.
  const stale = await w.preview("todo-report", report);
  assert.deepEqual([stale.status, /reported already/.test(stale.json().error)], [400, true], stale.text);
  assert.match((await w.preview("todo-tick", { ...at, steps: 2, done: true })).json().error, /reported already/);
  // The log has who did each, the question by its id, and nothing anybody wrote.
  const rows = readdirSync(join(w.logsDir, "console-audit")).filter((name) => name.endsWith(".jsonl")).flatMap((name) => readFileSync(join(w.logsDir, "console-audit", name), "utf8").trim().split("\n").map((line) => JSON.parse(line)));
  const did = rows.filter((row) => row.action === "write-applied" && row.outcome === "ok").map((row) => [row.actor.name, row.kind, row.target === at.questionId]);
  assert.deepEqual(did, [["ops", "todo-tick", true], ["sam", "todo-tick", true], ["sam", "todo-tick", true], ["ops", "todo-hold", true], ["sam", "todo-hold", true], ["sam", "todo-hold", true], ["sam", "todo-report", true], ["sam", "answer-withdraw", false], ["sam", "todo-report", true]], JSON.stringify(rows.slice(0, 3)));
  for (const never of ["BX-2207", "21 minutes", "Buy 2 batteries", "UPS"]) assert.ok(!JSON.stringify(rows).includes(never), never);
});

test("a To do that cannot be done, and a report whose run is refused before it starts", { skip, timeout: 60_000 }, async (t) => {
  const w = await world(t);
  w.setExit({ file: ASK });
  await w.start();
  await w.pickUp();
  const at = await w.at();
  const cannot = { ...at, outcome: "cannot", note: "The shop has none until spring." };
  // It needs its words, and takes no number with them.
  assert.match((await w.preview("todo-report", { ...at, outcome: "cannot" })).json().error, /say why it cannot be done/);
  await w.act("todo-report", cannot);
  assert.match(panel(await w.get(w.taskAt()), "p-wt-ask"), /as something that cannot be done/);
  await w.pickUp();
  // The day's cap is spent: the run is refused before its container, and the To do asks again with the report kept.
  w.setExit({});
  const before = w.ran.length;
  const [cont] = await waitsFor(w);
  assert.ok(cont, "the run the report starts waits");
  w.setCap(1, 5);
  const refused = await w.pickUp();
  assert.equal(refused.result.outcome, "policy", JSON.stringify(refused.result));
  assert.equal(w.ran.length, before, "no container started");
  assert.equal(w.comments.at(-1), TODO_GIVEN_BACK_COMMENT);
  const back = await w.get(w.taskAt());
  assert.match(panel(back, "p-wt-ask"), /The run of a report did not start Reported by ops as something that cannot be done, [^.:]+\. Note: “ ?The shop has none until spring\. ?” .*The report is kept: send it again once that is settled\. Send it again/);
  assert.match(panel(await w.get("/parked"), "p-wrq-needs"), /Reported by ops, [^:]+: its run did not start\..*Send it again…/);
  assert.match(panel(await w.get("/"), "p-wh-you"), /Reported by ops, [^:]+: its run did not start\..*Send it again…/);
  // Send it again posts the report as it was, which the page holds whole.
  const form = /<form class="act" data-action="todo-report"[^]*?<\/form>/.exec(back)[0];
  const field = (name) => new RegExp(`name="${name}" value="([^"]*)"`).exec(form)?.[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  assert.deepEqual([field("outcome"), JSON.parse(field("note"))], ["cannot", cannot.note]);
  w.setCap(20);
  await w.act("todo-report", { questionId: field("questionId"), generation: Number(field("generation")), outcome: field("outcome"), note: JSON.parse(field("note")) });
  await w.pickUp();
  const went = await w.pickUp();
  assert.equal(went.result.outcome, "completed");
  assert.deepEqual(w.ran.at(-1).questionInput.report, { outcome: "cannot", note: cannot.note });
});

test("nobody needs it any more: withdrawn, and a reminder that is taken back", { skip, timeout: 60_000 }, async (t) => {
  const w = await world(t);
  w.setExit({ file: ASK });
  await w.start();
  await w.pickUp();
  const at = await w.at();
  await w.act("todo-hold", { ...at, hold: "remind", day: "2026-10-12", note: "" }, "sam");
  const held = await w.get(w.taskAt());
  assert.match(panel(held, "p-wt-ask"), /Reminded later Asked by sam, now ?\. It asks again on Mon 12 Oct\..*Done… Another day Show it now/);
  // A viewer and an agent read the day and the counts; no name, word or control.
  for (const who of ["vic", "bot"]) {
    const page = await w.get(w.taskAt(), who);
    assert.ok(/asked to be reminded on Mon 12 Oct/.test(wordsOf(page)), who);
    for (const never of ["batteries", "€38", "sam asked", 'data-action="todo-']) assert.ok(!page.includes(never), `${who}: ${never}`);
    for (const name of ["todo-tick", "todo-hold", "todo-release", "todo-report"]) assert.equal((await w.preview(name, { ...at, steps: 1, hold: "remind", day: "2026-10-12", outcome: "done" }, who)).status, 403, `${who}: ${name}`);
  }
  await w.act("todo-release", at);
  assert.match(panel(await w.get("/parked"), "p-wrq-needs"), new RegExp(w.ref));
  const gone = await w.act("question-withdraw", at);
  assert.equal(gone.confirm.ok, true);
  assert.ok(!panel(await w.get("/parked"), "p-wrq-needs").includes(w.ref));
  assert.deepEqual(await waitsFor(w), []);
  assert.match((await w.preview("todo-hold", { ...at, hold: "ordered", day: "2026-10-12" })).json().error, /no longer open \(withdrawn\)/);
});
