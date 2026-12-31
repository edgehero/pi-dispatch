import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { readTokensFile, setRequestGrant } from "@edgehero/pi-dispatch/console-tokens";
import { makeQuestionStore, questionTodoOf } from "@edgehero/pi-dispatch/question-record";
import { QUEUE, makeQueue } from "@edgehero/pi-dispatch/queue";
import { Worker } from "bullmq";
import { makeHostRegistry } from "@edgehero/pi-dispatch/host-registry";
import { publishSubscriptionStatus, subscriptionStatusKey } from "../../worker/src/subscription-status.mjs";
import { makeProcessor } from "../../worker/src/index.mjs";
import { jobDataNewer } from "../../worker/src/job-data-version.mjs";
import { loginPinKey, writeLoginPin } from "../../worker/src/login-pins.mjs";
import { makeEnqueueContinuation } from "../../worker/src/question-enqueue.mjs";
import { makeCheckQuestionPolicy, makeQuestionRuntime } from "../../worker/src/question-runtime.mjs";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { makeRecordWriter } from "@edgehero/pi-dispatch/run-history";
import { makeWorkStore } from "@edgehero/pi-dispatch/work-record";
import { runRequests } from "../../worker/src/requests-cli.mjs";
import { handledKey, makeHandledRequests } from "../src/handled-requests.mjs";
import { GRANT_DAY_PREFIX, makeRequestLimits } from "../src/request-limits.mjs";
import { deploymentOn, servedConsole } from "./helpers/console-serve.mjs";
import { loginsFixture } from "./helpers/logins-fixture.mjs";
import { wordsOf } from "./helpers/real-console.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1736, the second half: a session answers, reports and ticks for a person, on the console as it is served, over real files, a real
 * Valkey and the real queue. No worker runs, so what an answer queued stays to be read. Database 3 of VALKEY_TEST_URL, which nothing
 * flushes: its repositories are named at random, and what it opens and queues it takes away.
 */
const BASE = process.env.VALKEY_TEST_URL;
if (!BASE && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the request answers REQUIRE VALKEY_TEST_URL");
const STORE = BASE ? String(Object.assign(new URL(BASE), { pathname: "/3" })) : null;
const live = { skip: BASE ? false : "needs VALKEY_TEST_URL", timeout: 240_000 };
const DAY = 86_400_000;
const tail = randomBytes(5).toString("hex");
const WEB = `acme/web-${tail}`, OPS = `acme/ops-${tail}`;
/** The automations its questions come from: one bounded at $2, one with no limit on a plan that bills nothing, and one paid with no limit; two on a model of this
 * machine that is free, of which one may call others; and one whose change is reviewed. `SAVED` is the comment that goes on in a saved conversation. */
const PAID = 0, FREE = 1, OPEN = 2, LOCAL = 3, LOOSE = 4, REV = 5, SAVED = 6;
const RUNS = [{ flow: "fix", maxCostUsd: 2 }, { flow: "look", provider: "openai", model: "gpt-5.5", models: ["openai/gpt-5.5"] }, { flow: "free" }, { flow: "local", provider: "ollama", model: "qwen3", models: ["ollama/qwen3"] }, { flow: "loose", provider: "ollama", model: "qwen3" }, { flow: "rev", maxCostUsd: 2, review: { flow: "review", maxCostUsd: "0.30" } }];

let c, dep, redis, store, queue, registry, tokensPath, seq = 0;
const opened = [], pins = [];
async function asks(repo = WEB, { from = PAID, cue = "decision", options = "free-text", text = "Per key or per account?", payer = "chatgpt-main", ...over } = {}) {
  seq += 1;
  const target = { type: "issue", number: seq }, runId = `gh-ans-${tail}-${seq}`, { flow, ...run } = RUNS[from];
  const continueJob = { kind: "github", repo, target, flow, ...run, awaitInput: true, trigger: { matched: { index: from, type: "label", label: `pi:${flow}` } } };
  const got = await store.publish({ kind: "github", repo, target, flow, key: `q-${seq}`, cue, options, mode: "fresh", continueJob, runId, at: Date.now() - 60_000, text, triggerIndex: from, configDigest: "d".repeat(64), host: "mini1", sessionKey: createHash("sha256").update(runId).digest("hex").slice(0, 32), queue: "pi-jobs", ...over });
  assert.equal(got.ok, true, JSON.stringify(got));
  makeRecordWriter({ logsDir: dep.logsDir })({ jobId: runId, kind: "github", target: `${repo}#${seq}`, host: "mini1", backend: "local", flow, project: repo === WEB ? "web" : "ops", provider: "anthropic", model: "claude-sonnet-5-5", outcome: "completed", reason: null, exitCode: 0, attempt: 1, turns: 3, startedAt: new Date(Date.now() - 120_000).toISOString(), endedAt: new Date(Date.now() - 60_000).toISOString(), question: { id: got.record.id, generation: got.record.generation, role: "ask", mode: "fresh", cue } });
  assert.equal(await makeWorkStore({ redis }).noteRun({ item: `github:${repo}#${seq}`, pullRequest: null, type: "issue", project: repo === WEB ? "web" : "ops", run: { runId, flow, outcome: "completed", reason: null, startedAt: Date.now() - 120_000, endedAt: Date.now() - 60_000 } }), "ok");
  opened.push(got.record.id);
  if (from === FREE && payer !== undefined) await pinned(got.record, payer);
  return got.record;
}
/** What the run that asked wrote down of who pays for it, as its worker does: a login of this machine, or null for a key. */
const pinned = async (q, login, more = {}) => { await writeLoginPin(redis, { runId: q.askedRunId, queuedAt: Date.now(), logins: { openai: login }, host: "mini1", ...more }); pins.push(q.askedRunId); };
/** One asked in a saved conversation: the run that asked is done and waits, and its answer goes on in it. */
async function parkedAsk() {
  const target = { type: "issue", number: (seq += 1) }, runId = `gh-ans-${tail}-${seq}`, run = { kind: "github", repo: WEB, flow: "fix" };
  await queue.add("job", { ...run, target: { ...target, title: "T" }, resume: true, awaitInput: true, trigger: { event: "issue_comment", action: "created", deliveryId: "d", sender: { login: "octo", id: 5 }, comment: { body: "@pi" }, matched: { index: SAVED, type: "comment", phrase: "@pi" } } }, { jobId: runId, lifo: true });
  const worker = new Worker("pi-jobs", null, { connection: parseConnection(STORE) });
  try { const job = await worker.getNextJob("t"); assert.equal(job.id, runId); await job.moveToCompleted("ok", "t", false); } finally { await worker.close(); }
  const got = await store.publish({ ...run, target, key: `q-${seq}`, cue: "decision", options: "free-text", mode: "resume", runId, at: Date.now() - 60_000, text: "Per key or per account?", triggerIndex: SAVED, configDigest: "d".repeat(64), host: "mini1", sessionKey: createHash("sha256").update(runId).digest("hex").slice(0, 32), queue: "pi-jobs" });
  assert.equal(got.ok, true, JSON.stringify(got));
  makeRecordWriter({ logsDir: dep.logsDir })({ jobId: runId, kind: "github", target: `${WEB}#${seq}`, host: "mini1", backend: "local", flow: "fix", project: "web", provider: "anthropic", model: "claude-sonnet-5-5", outcome: "completed", reason: "awaiting-input", exitCode: 0, attempt: 1, turns: 3, startedAt: new Date(Date.now() - 120_000).toISOString(), endedAt: new Date(Date.now() - 60_000).toISOString(), question: { id: got.record.id, generation: got.record.generation, role: "ask", mode: "resume", cue: "decision" } });
  opened.push(got.record.id);
  return got.record;
}
const todoOf = (over = {}) => asks(WEB, { cue: "action", options: "todo", text: "Swap the battery?", request: { priority: "normal", todo: { steps: ["Buy it", "Swap it"] } }, ...over });
const agent = () => readTokensFile({ path: tokensPath }).file.tokens.find((t) => t.name === "the-agent");
const give = (over = {}) => {
  const at = Date.now();
  const grant = over === null ? null : { projects: ["web"], actions: ["answer", "report", "tick", "withdraw"], answersADay: 10, usdADay: 20, ownerDecisions: false, until: new Date(at + 30 * DAY).toISOString(), by: "the-operator", at: new Date(at).toISOString(), ...over };
  const got = setRequestGrant({ path: tokensPath, name: "the-agent", identity: agent(), grant });
  assert.equal(got.ok, true, got.invalid);
};
const WORD = "yes, per account";
const pre = (name, body) => c.preview(name, { onWordOf: WORD, ...body }, { cookie: c.cookies.agent });
const con = (name, ticket) => c.confirm(name, { ticket }, { cookie: c.cookies.agent });
const at = (q) => ({ questionId: q.id, generation: q.generation });
async function send(name, body) {
  const p = await pre(name, body);
  assert.equal(p.status, 200, p.text);
  return con(name, p.json.ticket);
}
const queued = async () => (await queue.getJobs(["waiting", "delayed", "prioritized", "paused"], 0, 500)).filter((job) => [WEB, OPS].includes(job?.data?.repo));
const jobFor = async (q) => (await queued()).filter((job) => job.data.target.number === q.target.number && job.data.repo === q.repo);
const day = () => new Date().toISOString().slice(0, 10);
const dayKey = () => `${GRANT_DAY_PREFIX}${day()}:the-agent`;
const spent = async () => (await makeRequestLimits({ redis }).today(["the-agent"])).get("the-agent");
const fresh = () => redis.del(dayKey());
const rows = () => readdirSync(join(dep.logsDir, "console-audit")).sort().flatMap((f) => readFileSync(join(dep.logsDir, "console-audit", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
async function cli(args, { role = "agent", ask = async () => assert.fail("nobody is asked") } = {}) {
  const out = [], err = [];
  const code = await runRequests([...args, "--console", c.address], { env: { PI_CONSOLE_TOKEN: c.tokens[role] }, out: (l) => out.push(l), err: (l) => err.push(l), deps: { ask, envTrust: () => null } });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

before(async () => {
  if (!BASE) return;
  redis = makeRedisClient(STORE);
  redis.on("error", () => {});
  store = makeQuestionStore({ redis });
  const projects = join(tempDir("request-answers-projects-"), "projects.json"), overlay = tempDir("request-answers-pi-");
  writeFileSync(join(overlay, "models.json"), JSON.stringify({ providers: { ollama: { baseUrl: "http://host.docker.internal:11434/v1", api: "openai-completions", models: [{ id: "qwen3" }] } } }));
  dep = deploymentOn(STORE, { prefix: "request-answers-", env: [`PI_PROJECTS_FILE=${projects}`, `PI_GLOBAL_PI_DIR=${overlay}`], triggers: [...RUNS.map(({ flow, ...run }) => ({ on: { type: "label", any: [`pi:${flow}`] }, run: { kind: "github", flow, ...run, awaitInput: true } })), { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, awaitInput: true, maxCostUsd: 3 } }] });
  writeFileSync(join(dep.dir, "model-endpoints.json"), JSON.stringify({ version: 1, endpoints: [{ id: "ollama", host: "host.docker.internal", port: 11434, slots: 2 }] }));
  writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: "web", members: [`github:${WEB}`] }, { id: "ops", members: [`github:${OPS}`] }] }));
  queue = makeQueue(parseConnection(STORE, { failFast: true }), { name: "pi-jobs" });
  // This machine's worker, with a ChatGPT login, as it registers itself.
  registry = makeHostRegistry({ redis, name: "mini1" });
  await registry.start({ version: "0.0.0" });
  const { status } = loginsFixture(Date.now(), (text, { row }) => { text.connections = [{ ...row("chatgpt-main"), credit: undefined }]; text.hosts = {}; });
  await publishSubscriptionStatus(redis, "mini1", { status: async () => status });
  c = await servedConsole(dep);
  c.address = `127.0.0.1:${/pi-dispatch console on http:\/\/[^:]+:(\d+)\//.exec(c.out())[1]}`;
  tokensPath = join(dep.dir, readdirSync(dep.dir).find((f) => /tokens/.test(f)));
});
after(async () => {
  if (!BASE) return;
  for (const job of await queued()) await job.remove().catch(() => {});
  for (const id of opened) { await store.withdraw({ id, cause: "operator", by: "h" }).catch(() => {}); for (const g of [1, 2]) await redis.del(handledKey(id, g)); }
  for (const runId of pins) await redis.del(loginPinKey(runId));
  await fresh();
  await c?.stop();
  await registry?.close();
  await redis?.del(subscriptionStatusKey("mini1"));
  await queue?.close();
  await redis?.quit();
});

test("an answer goes on a person's words, says for whom everywhere, and counts once toward the day", live, async () => {
  await fresh();
  give();
  const q = await asks();
  const list = (await c.ask("/api/requests", { cookie: c.cookies.agent })).json;
  assert.deepEqual(list.grant.today, { answers: 0, usd: 0 });
  const row = list.requests.find((r) => r.id === q.id);
  assert.deepEqual([row.can, row.send], [["answer", "withdraw"], { action: "question-answer", questionId: q.id, generation: q.generation }]);
  assert.equal((await c.preview("question-answer", { ...at(q), text: "per account" }, { cookie: c.cookies.agent })).status, 400, "without the person's words nothing goes");

  const p = await pre("question-answer", { ...at(q), text: "per account", link: `${WEB}#12` });
  assert.equal(p.status, 200, p.text);
  assert.ok(p.json.summary.includes("Answer 1 of 10 today, and up to $2.00 of the $20.00 left"), JSON.stringify(p.json.summary));
  assert.match(p.json.summary.join("\n"), /the agent the-agent for the-operator/);
  assert.deepEqual([await spent(), (await jobFor(q)).length], [{ answers: 0, micros: 0 }, 0], "a preview counts and sends nothing");
  const done = await con("question-answer", p.json.ticket);
  assert.equal(done.status, 200, done.text);
  const [job, ...more] = await jobFor(q);
  assert.deepEqual([more.length, job.data.console, job.data.trigger.comment.body, job.data.dataVersion], [0, { by: "the-agent", for: "the-operator" }, "per account", 38]);
  assert.deepEqual(await spent(), { answers: 1, micros: 2_000_000 });
  assert.ok((await con("question-answer", p.json.ticket)).status >= 400, "a ticket is used once");
  const kept = rows().filter((r) => r.kind === "question-answer" && r.outcome === "ok").at(-1);
  assert.deepEqual([kept.actor.name, kept.actor.role, kept.for, kept.onWordOf, kept.link], ["the-agent", "agent", "the-operator", WORD, `${WEB}#12`]);
  assert.ok(!JSON.stringify(kept).includes('"per account"'), "the audit log has the answer's digest alone");
  const handled = await makeHandledRequests({ redis }).of(q.id, q.generation);
  assert.deepEqual([handled.action, handled.by, handled.for, handled.generation], ["answer", "the-agent", "the-operator", q.generation]);
  const item = encodeURIComponent(`github:${WEB}#${q.target.number}`);
  assert.match(wordsOf((await c.ask(`/tasks/${item}`, { cookie: c.cookies.operator })).text), /the-agent answered what pi asked for the-operator/);
  assert.match(wordsOf((await c.page(q.askedRunId))), /Sent by the-agent for the-operator/);
  assert.match(wordsOf((await c.ask("/tasks", { cookie: c.cookies.operator })).text), /Answered by the-agent for the-operator/);
  const log = wordsOf((await c.ask("/settings/audit", { cookie: c.cookies.operator })).text);
  assert.match(log, /Asked to: yes, per account/);
  assert.match(log, /the-agent answered a question, for the-operator/);
  const access = async (role) => wordsOf((await c.ask("/settings/access", { cookie: c.cookies[role] })).text);
  assert.match(await access("operator"), /Answer and approve .{0,80}answers you let it/, "the table says it too");
  assert.match(await access("operator"), /; today 1 of 10 answers and \$2\.00 of \$20/);
  assert.doesNotMatch(await access("viewer"), /today 1 of/);
  // The same request again, in the same version: in line already, so nothing goes and nothing is counted.
  const twice = await pre("question-answer", { ...at(q), text: "per key" });
  assert.ok(twice.status >= 400, twice.text);
  assert.deepEqual(await spent(), { answers: 1, micros: 2_000_000 });
});

test("the worker that takes a session's answer says on the issue who sent it and for whom, and a worker from before leaves the job alone", live, async () => {
  await fresh();
  give();
  const q = await asks(), t = await todoOf();
  assert.equal((await send("question-answer", { ...at(q), text: "per account" })).status, 200);
  assert.equal((await send("todo-report", { ...at(t), outcome: "done", note: "It is in" })).status, 200);
  const [[job], [report]] = [await jobFor(q), await jobFor(t)];
  // Real: the pickup, its question runtime and Valkey. Stood in: the container and the forge, which keeps the comments.
  const comments = [], ran = [], logs = [], jobDir = tempDir("request-answers-job-");
  mkdirSync(join(jobDir, "session"));
  const triggersPath = readdirSync(dep.dir).map((f) => join(dep.dir, f)).find((f) => /triggers.*\.json$/.test(f));
  const runtime = makeQuestionRuntime({ store, host: "mini1", checkPolicy: makeCheckQuestionPolicy({ triggersPath, parseTriggers }), enqueueContinuation: makeEnqueueContinuation({ queueNamed: () => queue }), bodies: { drop: async () => {}, keep: async () => {} } });
  const bare = { incr: async () => 1, decr: async () => 0, incrby: async () => 1, decrby: async () => 0, expire: async () => {}, get: async () => null, set: async () => "OK", del: async () => 0, async eval(script, _n, ...a) { return /decrby/i.test(script) ? 0 : [1, Number(a[2]) || 1]; } };
  const caps = { day: 20, week: null, month: null };
  const processor = makeProcessor({ redis: bare, cancelJob: () => {}, stopContainer: async () => {}, getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 20, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }), timeoutMs: 100_000, deps: {
    redis: bare, questionRuntime: runtime, queueName: QUEUE, sessionsDir: null, softHoldPct: null, caps, mintToken: async () => "token", isDefaultBranchProtected: async () => true,
    imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions", "todo"] }),
    prepareWorkspace: async () => ({ workspaceDir: join(jobDir, "workspace"), workspace: join(jobDir, "workspace"), jobDir, requestForge: { kind: "github", base: "https://github.com", repo: WEB }, live: { hostDir: join(jobDir, "session") } }),
    runContainer: async ({ job: given }) => { ran.push(given); return { code: 0, aborted: false, exitAuth: "verified", exitReason: null }; },
    promoteSession: () => ({ promoted: true }), collectChain: async () => ({ enqueued: 0, refused: 0 }), cleanup: async () => {}, parkedLabel: async () => {}, releaseParkedWindow: async () => {}, takeHeldReplies: async () => null,
    comment: async (_job, text) => comments.push(text), recordTouch: async () => {}, log: (...line) => logs.push(line),
  } });
  await processor(job, "walk", new AbortController().signal);
  assert.ok(comments.some((text) => text.startsWith("Answered from the operator console by the agent the-agent for the-operator:\n\n> per account")), JSON.stringify([comments, logs]));
  comments.length = 0;
  await processor(report, "walk", new AbortController().signal);
  assert.ok(comments.some((text) => /by the agent the-agent for the-operator/.test(text)), JSON.stringify([comments, logs]));
  const { record } = await store.read(t.id);
  assert.deepEqual([record.answer.by, record.answer.for, questionTodoOf(record).reported.by], ["the-agent", "the-operator", "the-agent for the-operator"]);
  assert.match(wordsOf(await c.page(t.askedRunId)), /Its question reported by the-agent for the-operator/);
  assert.equal((await store.giveBack({ id: t.id, jobId: record.answer.continuation, reason: "allowance" })).ok, true);
  assert.equal(questionTodoOf((await store.read(t.id)).record).returned.by, "the-agent for the-operator", "and when it came back");
  // What a release from before this one does with the job: it reads up to version 37 and holds what is newer.
  assert.deepEqual(jobDataNewer(job.data, { supported: 37 }), { version: 38 });
});

test("the limits of a day hold for two confirms at once, and what sent nothing is given back", live, async () => {
  await fresh();
  give({ answersADay: 1 });
  const [a, b] = [await asks(), await asks()];
  const tickets = [await pre("question-answer", { ...at(a), text: "x" }), await pre("question-answer", { ...at(b), text: "x" })].map((p) => p.json.ticket);
  const got = await Promise.all(tickets.map((t) => con("question-answer", t)));
  assert.deepEqual(got.map((r) => r.status).sort(), [200, 429], got.map((r) => r.text).join("\n"));
  assert.match(got.find((r) => r.status === 429).json.error, /1 answer a day, and today's are used\. Nothing was sent/);
  assert.equal((await jobFor(a)).length + (await jobFor(b)).length, 1);
  assert.equal(rows().at(-1).outcome === "refused" || rows().some((r) => r.outcome === "refused" && r.for === "the-operator" && /a day/.test(r.reason)), true);
  assert.equal((await pre("question-answer", { ...at((await jobFor(a)).length ? b : a), text: "x" })).status, 429, "the preview says it too");
  // A grant given again on the same day begins no new one.
  give({ answersADay: 1 });
  assert.equal((await pre("question-answer", { ...at((await jobFor(a)).length ? b : a), text: "x" })).status, 429);

  await fresh();
  give({ usdADay: 3 });
  const [d, e] = [await asks(), await asks()];
  assert.equal((await send("question-answer", { ...at(d), text: "x" })).status, 200);
  const over = await pre("question-answer", { ...at(e), text: "x" });
  assert.equal(over.status, 429);
  assert.match(over.json.error, /may cost \$2\.00, and \$1\.00 of the \$3\.00 a day of the grant is left/);
  // One that bills nothing still goes: it counts as an answer alone.
  const free = await asks(WEB, { from: FREE });
  assert.equal((await send("question-answer", { ...at(free), text: "x" })).status, 200);
  assert.deepEqual(await spent(), { answers: 2, micros: 2_000_000 });
  // A person took it away between the preview and the confirm: nothing is queued, and the day is as it was.
  give({ usdADay: 20 });
  const gone = await pre("question-answer", { ...at(e), text: "x" });
  assert.equal(gone.status, 200, gone.text);
  await store.withdraw({ id: e.id, cause: "operator", by: "h" });
  assert.ok((await con("question-answer", gone.json.ticket)).status >= 400);
  assert.deepEqual([await spent(), (await jobFor(e)).length], [{ answers: 2, micros: 2_000_000 }, 0]);
  // What the day holds can't be read: nothing goes.
  await redis.del(dayKey());
  await redis.set(dayKey(), "no hash");
  const other = await asks();
  assert.equal((await pre("question-answer", { ...at(other), text: "x" })).status, 503);
  await fresh();
  const late = await pre("question-answer", { ...at(other), text: "x" });
  await redis.set(dayKey(), "no hash");
  assert.equal((await con("question-answer", late.json.ticket)).status, 503);
  assert.equal((await jobFor(other)).length, 0);
  await fresh();
});

test("a paid run with no maximum stays a person's, and so does every field, request and project the grant does not open", live, async () => {
  await fresh();
  give({ projects: ["web"] });
  const none = await asks(WEB, { from: OPEN });
  const no = await pre("question-answer", { ...at(none), text: "x" });
  assert.equal(no.status, 403, no.text);
  assert.match(no.json.error, /no maximum cost, so a person has to send it/);
  assert.equal((await c.preview("question-answer", { ...at(none), text: "x" })).status, 200, "a person still may");
  const q = await asks(), away = await asks(OPS), owner = await asks(WEB, { cue: "owner-decision", options: "approve-decline" });
  for (const field of ["keep", "again", "fromFolder", "fromEarlier", "uncommitted"]) assert.equal((await pre("question-answer", { ...at(q), text: "x", [field]: true })).status, 403, field);
  assert.equal((await pre("question-answer", { ...at(away), text: "x" })).status, 404);
  assert.match((await pre("question-answer", { ...at(owner), decision: "approve" })).json.error, /owner's decision/);
  assert.equal((await pre("question-answer", { questionId: q.id, generation: q.generation + 1, text: "x" })).status >= 400, true, "words that changed since they were read");
  for (const action of ["todo-hold", "todo-release", "todo-site", "egress-answer", "change-approve", "approval-end", "agent-grant-set", "secret-set", "limit-add", "rerun"]) assert.ok((await pre(action, { ...at(q) })).status >= 400, action);
  // An act the person did not tick is no act of this grant.
  give({ actions: ["withdraw"], answersADay: null, usdADay: null });
  assert.match((await pre("question-answer", { ...at(q), text: "x" })).json.error, /does not let it answer/);
  // Stopped between the preview and the confirm.
  give();
  const p = await pre("question-answer", { ...at(q), text: "x" });
  give(null);
  assert.equal((await con("question-answer", p.json.ticket)).status, 403);
  assert.deepEqual([(await jobFor(q)).length, await spent()], [0, { answers: 0, micros: 0 }]);
  // The owner's tick opens it.
  give({ ownerDecisions: true });
  assert.equal((await send("question-answer", { ...at(owner), decision: "approve" })).status, 200);
  assert.equal((await jobFor(owner))[0].data.trigger.comment.body, "/approve");
});

test("what a run may cost is asked again at the confirm: a limit or a login that changed since the preview sends nothing", live, async () => {
  const setting = async (key, value) => { const name = value === null ? "setting-unset" : "setting-set", p = await c.preview(name, { key, ...(value === null ? {} : { value }) }); assert.equal((await c.confirm(name, { ticket: p.json.ticket })).status, 200, p.text); };
  await fresh();
  give();
  const q = await asks(WEB, { from: OPEN });
  const refused = async (ticket, want) => { const got = await con("question-answer", ticket); assert.ok(got.status >= 400, got.text); assert.match(got.json.error, want); assert.deepEqual([(await jobFor(q)).length, await spent()], [0, { answers: 0, micros: 0 }]); };
  for (const [value, want] of [["50", /may cost \$50\.00/], ["2", /changed since the preview, so nothing was sent/], [null, /no maximum cost/]]) {
    await setting("maxCostUsd", "1");
    const p = await pre("question-answer", { ...at(q), text: "x" });
    assert.ok(p.json.summary.includes("Answer 1 of 10 today, and up to $1.00 of the $20.00 left"), p.text);
    await setting("maxCostUsd", value);
    await refused(p.json.ticket, want);
  }
  // The same of a run in a plan, whose login this machine no longer reports.
  const plan = await asks(WEB, { from: FREE }), p = await pre("question-answer", { ...at(plan), text: "x" }), kept = await redis.get(subscriptionStatusKey("mini1"));
  assert.equal(p.status, 200, p.text);
  await redis.del(subscriptionStatusKey("mini1"));
  try {
    assert.ok((await con("question-answer", p.json.ticket)).status >= 400);
    assert.equal((await jobFor(plan)).length, 0);
  } finally { await redis.set(subscriptionStatusKey("mini1"), kept, "PX", 600_000); }
  // One left as it was goes.
  const same = await pre("question-answer", { ...at(plan), text: "x" });
  assert.equal((await con("question-answer", same.json.ticket)).status, 200);
});

test("a free model goes where it can't become a paid one, and a review's To do offers no report", live, async () => {
  await fresh();
  give({ usdADay: 0 });
  const loose = await asks(WEB, { from: LOOSE }), local = await asks(WEB, { from: LOCAL });
  const no = await pre("question-answer", { ...at(loose), text: "x" });
  assert.equal(no.status, 403, no.text);
  assert.match(no.json.error, /has no maximum cost/);
  assert.equal((await send("question-answer", { ...at(local), text: "x" })).status, 200);
  // A key paid for the run that asked, or nobody wrote down who did: a login of some machine makes neither free.
  for (const payer of [null, undefined]) {
    const q = await asks(WEB, { from: FREE, payer: payer === undefined ? null : payer });
    if (payer === undefined) await redis.del(loginPinKey(q.askedRunId));
    const got = await pre("question-answer", { ...at(q), text: "x" });
    assert.equal(got.status, 403, got.text);
    assert.match(got.json.error, /may call a paid model and has no maximum cost/);
  }
  // So it is with a login whose plan never paid for a run of it: the next one may take that login's credit.
  for (const [more, want] of [[{ payers: { openai: "plan" } }, 200], [{ payers: { openai: "credit" } }, 403], [{ payers: { anthropic: "plan" } }, 403], [{ payers: { openai: "plan" }, extra: ["openai"] }, 403]]) {
    const q = await asks(WEB, { from: FREE });
    await pinned(q, "chatgpt-main", more);
    assert.equal((await pre("question-answer", { ...at(q), text: "x" })).status, want, JSON.stringify(more));
  }
  // A role the whole deployment has joins what each of its runs may call, on a plan too.
  const file = readdirSync(dep.dir).map((f) => join(dep.dir, f)).find((f) => /triggers.*\.json$/.test(f)), was = readFileSync(file, "utf8");
  const next = [await asks(WEB, { from: LOCAL }), await asks(WEB, { from: FREE })];
  const ready = await pre("question-answer", { ...at(next[0]), text: "x" });
  assert.equal(ready.status, 200, ready.text);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(was), modelRoles: { default: { planner: "anthropic/claude-opus-5-5" } } }));
  try {
    for (const q of next) { const got = await pre("question-answer", { ...at(q), text: "x" }); assert.equal(got.status, 403, got.text); assert.match(got.json.error, /may call a paid model and has no maximum cost/); }
    assert.equal((await con("question-answer", ready.json.ticket)).status, 403, "and at the confirm");
    assert.equal((await jobFor(next[0])).length + (await jobFor(next[1])).length, 0);
  } finally { writeFileSync(file, was); }
  const t = await todoOf({ from: REV, asker: { flow: "rev", matched: { index: REV, type: "label", label: "pi:rev" }, review: true }, request: { priority: "normal", todo: { steps: ["Try it"], effects: { done: "After that a merge grant may merge.", cannot: "The merge is yours." } } } });
  const row = (await c.ask(`/api/requests?id=${t.id}`, { cookie: c.cookies.agent })).json.request;
  assert.deepEqual(row.can, ["tick", "withdraw"]);
  const report = await pre("todo-report", { ...at(t), outcome: "done" });
  assert.equal(report.status, 403, report.text);
  assert.match(report.json.error, /A review asked for this To do/);
});

test("an answer that was taken back is no longer the session's: the run page follows the answer that stands", live, async () => {
  await fresh();
  give();
  const own = async (name, body) => { const p = await c.preview(name, body); assert.equal(p.status, 200, p.text); const done = await c.confirm(name, { ticket: p.json.ticket }); assert.equal(done.status, 200, done.text); };
  const kept = (q) => makeHandledRequests({ redis }).of(q.id, q.generation);
  for (const [q, name] of [[await parkedAsk(), "parked-answer"], [await asks(), "question-answer"]]) {
    const body = name === "parked-answer" ? { jobId: q.askedRunId } : at(q);
    assert.ok((await pre(name, { ...at(q), ...(name === "parked-answer" ? { jobId: q.askedRunId } : {}), generation: q.generation + 1, text: "x" })).status >= 400, "one asked again since");
    const sent = await send(name, { ...at(q), ...body, text: "per account" });
    assert.equal(sent.status, 200, sent.text);
    const [job] = await jobFor(q);
    assert.deepEqual([job.data.console.by, job.data.console.for, job.data.dataVersion, (await kept(q)).by], ["the-agent", "the-operator", 38, "the-agent"], name);
    if (name === "parked-answer") assert.match(wordsOf((await c.ask("/settings/audit", { cookie: c.cookies.operator })).text), /the-agent answered [^.]{0,60}, for the-operator/);
    await own("answer-withdraw", { jobId: job.id, queue: job.queueName });
    assert.equal(await kept(q), null, `${name}: taken back`);
    assert.deepEqual(await makeHandledRequests({ redis }).on(`github:${WEB}#${q.target.number}`), [], "nor does its task");
    // Sent once more by the session, and then the person's own after all.
    assert.equal((await send(name, { ...at(q), ...body, text: "per account" })).status, 200);
    await (await jobFor(q))[0].remove();
    await own(name, { ...body, text: "per key" });
    assert.deepEqual([(await jobFor(q))[0].data.console.for, await kept(q)], [undefined, null], `${name}: the person's own`);
  }
});

test("projects that can't be read are said, never drawn as nothing that waits", live, async () => {
  give();
  const q = await asks();
  const file = /PI_PROJECTS_FILE=(.+)/.exec(readFileSync(join(dep.dir, ".env"), "utf8"))[1].trim(), was = readFileSync(file, "utf8");
  writeFileSync(file, "{ no json");
  try {
    const got = await c.ask("/api/requests", { cookie: c.cookies.agent });
    assert.equal(got.status, 503, got.text);
    assert.match(got.json.error, /projects could not be read/);
    assert.equal((await c.ask("/api/requests", { cookie: c.cookies.operator })).status, 200, "a person's list needs none");
    const act = await pre("question-answer", { ...at(q), text: "x" });
    assert.deepEqual([act.status, /projects could not be read/.test(act.json.error)], [503, true], act.text);
  } finally { writeFileSync(file, was); }
  assert.ok((await c.ask("/api/requests", { cookie: c.cookies.agent })).json.count > 0);
});

test("a day's count ends by itself, and what is given back gives its dollars too", live, async () => {
  await fresh();
  const limits = makeRequestLimits({ redis }), one = { name: "the-agent", micros: 2_000_000, answersADay: 5, usdADay: 9 };
  const { day: on } = await limits.take(one);
  await limits.take({ ...one, micros: 1_000_000 });
  assert.ok(await redis.pttl(dayKey()) > 0);
  await limits.giveBack({ name: "the-agent", day: on, micros: 2_000_000 });
  assert.deepEqual(await spent(), { answers: 1, micros: 1_000_000 });
  await fresh();
});

test("a To do is ticked and reported for a person: a tick counts nothing, and another way for it stays a person's", live, async () => {
  await fresh();
  give();
  const t = await todoOf();
  const row = (await c.ask(`/api/requests?id=${t.id}`, { cookie: c.cookies.agent })).json.request;
  assert.deepEqual([row.kind, row.can], ["todo", ["report", "tick", "withdraw"]]);
  const ticked = await send("todo-tick", { ...at(t), steps: 1, done: true });
  assert.equal(ticked.status, 200, ticked.text);
  assert.deepEqual((await store.read(t.id)).record.ticks.map((x) => [x.step, x.by, x.for]), [[1, "the-agent", "the-operator"]]);
  assert.match(wordsOf((await c.ask(`/tasks/${encodeURIComponent(`github:${WEB}#${t.target.number}`)}`, { cookie: c.cookies.operator })).text), /ticked by the-agent for the-operator/);
  assert.deepEqual(await spent(), { answers: 0, micros: 0 });
  assert.equal(rows().filter((r) => r.kind === "todo-tick").at(-1).for, "the-operator");
  for (const body of [{ outcome: "other", note: "x" }, { outcome: "yourself", note: "x" }, { outcome: "done", photo: "data:image/png;base64,AA" }, { outcome: "done", keep: "project" }]) assert.equal((await pre("todo-report", { ...at(t), ...body })).status, 403, JSON.stringify(body));
  assert.match((await pre("question-answer", { ...at(t), text: "x" })).json?.error ?? "", /To do|report/i);
  const done = await send("todo-report", { ...at(t), outcome: "done", note: "It is in" });
  assert.equal(done.status, 200, done.text);
  assert.deepEqual((await jobFor(t))[0].data.console, { by: "the-agent", for: "the-operator" });
  assert.equal((await spent()).answers, 1);
  const log = wordsOf((await c.ask("/settings/audit", { cookie: c.cookies.operator })).text);
  for (const want of [/the-agent ticked [^.]{0,60}, for the-operator/, /the-agent said how a To do went, for the-operator/]) assert.match(log, want);
  const run = wordsOf(await c.page(t.askedRunId));
  assert.match(run, /the-agent for the-operator/);
  assert.doesNotMatch(run, /withdr[ae]w[^.]{0,40}the-agent|the-agent withdrew/);
});

test("pi-dispatch requests answers, reports and ticks from a terminal, and says what it takes", live, async () => {
  await fresh();
  give();
  const q = await asks(WEB, { from: FREE }), pick = await asks(WEB, { options: "choice", choices: [{ key: "account", label: "Per account" }, { key: "key", label: "Per key" }] }), t = await todoOf({ from: FREE });
  const set = await asks(WEB, { from: FREE, request: { priority: "normal", questions: [{ key: "scope", name: "Scope", question: "Which one?", choices: [{ key: "all", label: "All" }, { key: "one", label: "One" }] }, { key: "when", name: "When", question: "When?" }] } });
  const said = ["--on-word-of", WORD];
  for (const [args, want] of [
    [["answer", q.id], /takes one of --choice/], [["answer", q.id, "--text", "a", "--choice", "b"], /takes one of/], [["answer", q.id, "--text", "a", "--outcome", "done"], /takes no --outcome/],
    [["report", t.id], /--outcome done or cannot/], [["tick", t.id], /--step/], [["show", q.id, "--text", "x"], /changes nothing/], [["answer", set.id, "--pick", "scope"], /question>=<choice>/],
    [["answer", t.id, "--text", "x", ...said], /this is a To do/], [["report", q.id, "--outcome", "done", ...said], /no To do/], [["answer", q.id, "--text", "per account"], /quote what they said/],
    [["report", t.id, "--outcome", "other", ...said], /done or as cannot/],
  ]) { const got = await cli(args); assert.equal(got.code, 1, args.join(" ")); assert.match(got.err, want, args.join(" ")); }
  const preview = await cli(["answer", q.id.slice(0, 10), "--text", "per account", ...said, "--preview"]);
  assert.equal(preview.code, 0, preview.err);
  assert.match(preview.out, /Answer 1 of 10 today, on nothing that is billed[\s\S]*Only a preview: nothing was sent/);
  const sent = await cli(["answer", q.id.slice(0, 10), "--text", "per account", ...said, "--json"]);
  assert.equal(sent.code, 0, sent.err);
  assert.deepEqual([JSON.parse(sent.out).act, JSON.parse(sent.out).run], ["answer", (await jobFor(q))[0].id]);
  assert.equal((await cli(["answer", pick.id, "--choice", "key", ...said])).err, "");
  assert.match((await jobFor(pick))[0].data.trigger.comment.body, /key/);
  assert.equal((await cli(["answer", set.id, "--pick", "scope=one", "--say", "when=after the holidays", ...said])).err, "");
  assert.match((await jobFor(set))[0].data.trigger.comment.body, /1\. Scope: One \(one\)\n2\. When, in my own words: after the holidays/);
  assert.equal((await cli(["tick", t.id, "--step", "2", ...said])).out.split("\n").at(-1), "Done.");
  assert.match((await cli(["tick", t.id, "--step", "2", ...said])).out, /stands like that already/);
  assert.equal((await cli(["tick", t.id, "--step", "2", "--undo", ...said])).err, "");
  assert.equal((await cli(["report", t.id, "--outcome", "cannot", "--note", "no part in stock", ...said])).out.split("\n").at(-1), "Reported.");
  // A person's own token is asked on the terminal, and signs with no "for".
  const own = await asks(OPS, { from: FREE });
  assert.match((await cli(["answer", own.id, "--text", "x"], { role: "operator", ask: async () => false })).out, /Nothing was sent/);
  assert.equal((await cli(["answer", own.id, "--text", "x"], { role: "operator", ask: async () => true })).err, "");
  assert.deepEqual((await jobFor(own))[0].data.console, { by: "the-operator" });
});
