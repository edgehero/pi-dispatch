import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { after, test } from "node:test";
import { CHAT_REFUSALS, parkedVerdictOf, QUEUED_STATES } from "@edgehero/pi-dispatch/chat-mode";
import { recoveryJobId } from "@edgehero/pi-dispatch/recovery-queue";
import { CANDIDATES_MAX, chatFactsOf, NEWER_CACHE_MS, PARK_CHECK_CACHE_MS, parkedAnswerCheckOf, parseRunQuery, resolveRunChat, runNotTold, RUN_UNREADABLE, runDocument, safeRunOf, TARGET_RUNS_MAX } from "../src/console/run-api.mjs";
import { runChat } from "../src/console/panels.mjs";
import { openRequest } from "./helpers/open-request.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
import * as sessionsModule from "../src/console/sessions.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { makeOutcomeService } from "../src/outcome-view.mjs";
import { recordedLoaded } from "../../worker/src/loaded-record.mjs";
import { NEWER_RECORD_MODEL_NOTE, NEWER_RECORD_SENTENCE } from "../src/newer-release.mjs";
import { FAILED_READ_KEEP_MS, FORGE_URL_MAX, forgeLinkOf, forgeTargetOf, PENDING_STATES, readJobStatus, readPendingAnswer, RUN_FILE_UNREADABLE, RUN_MIRROR_UNREAD, RUN_PLACES, RUN_RECORD_UNREAD, runAbsent, runPlaces, targetKeyOf } from "../src/read-model.mjs";

// `GET /api/run` (issue #647): the run lookup the terminal chat asks which mode to open. `forgeTargetOf` held to
// `forgeLinkOf` by a round trip per forge, the query rules, `readJobStatus` on fake queues, and the route over a real
// node:http server with the real session store and a fake fleet reader: every state and mode, both roles, the
// 400/404/409/503 answers, and no free text in any answer. No Valkey, no clock beyond an injected one.

const T0 = Date.UTC(2026, 9, 18, 12, 0, 0);
const iso = (ms) => new Date(ms).toISOString();
const ENV = { GITLAB_URL: "https://gitlab.example.com/sub", FORGEJO_URL: "https://code.example.org", AZURE_ORG_URL: "https://dev.azure.com/acme" };

// ---- forgeTargetOf -----------------------------------------------------------------------------------------------------

test("forgeTargetOf is forgeLinkOf's inverse on every forge: the link the console draws reads back to the same target", () => {
  const records = [
    { kind: "github", target: "acme/web#12" },
    { kind: "github", target: "acme/web.js#7", triggerType: "pull_request" },
    { kind: "gitlab", target: "group/sub/project#3" },
    { kind: "gitlab", target: "group/project!44" },
    { kind: "forgejo", target: "owner/repo#5" },
    { kind: "forgejo", target: "owner/repo#6", triggerType: "pull_request" },
    { kind: "azure", target: "proj/repo!9" },
  ];
  for (const r of records) {
    const link = forgeLinkOf(r, ENV);
    assert.equal(typeof link, "string", `${r.kind} ${r.target}: a link`);
    assert.deepEqual(forgeTargetOf(link, ENV), { kind: r.kind, target: r.target }, `${link} reads back`);
  }
  // An Azure work item's link names the project and never the repository: the inverse says so instead of guessing.
  const wi = forgeLinkOf({ kind: "azure", target: "proj/repo#31" }, ENV);
  assert.equal(wi, "https://dev.azure.com/acme/proj/_workitems/edit/31");
  assert.deepEqual(forgeTargetOf(wi, ENV), { kind: "azure", project: "proj", number: "31", ambiguous: true });
});

test("forgeTargetOf also reads the request URLs a person copies, ignores a query and a fragment, and refuses everything else", () => {
  assert.deepEqual(forgeTargetOf("https://github.com/acme/web/pull/12", ENV), { kind: "github", target: "acme/web#12" });
  assert.deepEqual(forgeTargetOf("https://github.com/acme/web/issues/12/?x=1#issuecomment-9", ENV), { kind: "github", target: "acme/web#12" });
  assert.deepEqual(forgeTargetOf("https://code.example.org/owner/repo/pulls/6", ENV), { kind: "forgejo", target: "owner/repo#6" });
  assert.deepEqual(forgeTargetOf("https://GITLAB.example.com/sub/g/p/-/issues/2", ENV), { kind: "gitlab", target: "g/p#2" }, "the host's case is the URL's, normalized");
  // GitHub needs no variable; every other forge only on the deployment's own instance.
  assert.equal(forgeTargetOf("https://code.example.org/owner/repo/issues/1", {}), null);
  for (const bad of [
    "https://evil.example/acme/web/issues/1",
    "http://github.com/acme/web/issues/1",
    "https://user:pw@github.com/acme/web/issues/1",
    "https://github.com/acme/web/issues/1\n",
    "https://github.com/acme/web/issues/ 1",
    "https://github.com/acme/web/issues/%E0%A4%A",
    "https://github.com/acme/../issues/1",
    "https://github.com/acme/web/commits/1",
    "https://github.com/acme/web/issues/",
    "https://github.com/acme/web/issues/x1",
    "https://github.com/acme/web/issues/1234567890123",
    "https://github.com/acme/w%2Feb/issues/1",
    "https://github.com/acme/web/extra/issues/1",
    "https://gitlab.example.com/sub/g/p/issues/2",
    "https://gitlab.example.com/sub/p/-/issues/2",
    "https://gitlab.example.com/subx/g/p/-/issues/2",
    "https://dev.azure.com/acme/proj/_git/repo/pullrequests/9",
    "javascript:alert(1)",
    `https://github.com/acme/${"w".repeat(FORGE_URL_MAX)}/issues/1`,
    "",
    null,
    7,
  ]) {
    assert.equal(forgeTargetOf(bad, ENV), null, JSON.stringify(bad));
  }
  // Two instances sharing a prefix: the longer base wins.
  assert.deepEqual(forgeTargetOf("https://h.example/gl/g/p/-/merge_requests/1", { FORGEJO_URL: "https://h.example", GITLAB_URL: "https://h.example/gl" }), { kind: "gitlab", target: "g/p!1" });
});

// ---- the query ---------------------------------------------------------------------------------------------------------

test("parseRunQuery: exactly one of id or url, once, nothing else, and a refusal never echoes the value", () => {
  const q = (s) => parseRunQuery(new URLSearchParams(s));
  assert.deepEqual(q("id=gh-1"), { id: "gh-1" });
  assert.deepEqual(q("url=https%3A%2F%2Fgithub.com%2Fa%2Fb%2Fissues%2F1"), { url: "https://github.com/a/b/issues/1" });
  for (const bad of ["", "id=gh-1&url=x", "id=a&id=b", "url=a&url=b", "id=a%20b", "id=", "url=", "id=a&page=x", "x=1", `id=${"a".repeat(201)}`, `url=${"a".repeat(FORGE_URL_MAX + 1)}`, "id=%3Cscript%3E"]) {
    const got = q(bad);
    assert.equal(typeof got.refusal, "string", bad);
    assert.ok(!got.refusal.includes("<script") && !got.refusal.includes("aaaaaaaaaa"), `${bad}: no echo`);
  }
});

// ---- readJobStatus -----------------------------------------------------------------------------------------------------

/** Fake BullMQ queues: `jobs` maps id -> { state, data }. */
function queuesOf(jobs, { throws = false } = {}) {
  return [
    { name: "pi-jobs", getJob: async () => null },
    {
      name: "pi-jobs@mini1",
      getJob: async (id) => {
        if (throws) throw new Error("ECONNREFUSED 10.0.0.1:6379");
        const j = jobs[id];
        return j ? { id, data: j.data ?? {}, getState: async () => j.state, queue: { client: Promise.resolve({ get: async () => null, hget: async () => null }) } } : null;
      },
    },
  ];
}

test("readJobStatus: any job's state (steer-armed or not), its active recovery, and the refusals", async () => {
  const r1 = recoveryJobId("gh-9", 1);
  assert.deepEqual(await readJobStatus({ queues: queuesOf({ "gh-1": { state: "active" } }), jobId: "gh-1" }), { found: true, state: "active", continuesAs: null, queuedAs: null });
  assert.deepEqual(await readJobStatus({ queues: queuesOf({ "gh-9": { state: "failed" }, [r1]: { state: "active", data: { recoveryOf: "gh-9" } } }), jobId: "gh-9" }), { found: true, state: "failed", continuesAs: r1, queuedAs: null, machineWait: "none" });
  assert.deepEqual(await readJobStatus({ queues: queuesOf({ [r1]: { state: "active", data: { recoveryOf: "gh-9" } } }), jobId: "gh-9" }), { found: false, state: null, continuesAs: r1, queuedAs: null }, "a base the queue dropped, whose recovery runs");
  assert.deepEqual(await readJobStatus({ queues: queuesOf({ "gh-2": { state: "waiting" } }), jobId: "gh-2" }), { found: true, state: "waiting", continuesAs: null, queuedAs: null });
  assert.deepEqual(await readJobStatus({ queues: queuesOf({ "gh-3": { state: "Not A State!" } }), jobId: "gh-3" }), { found: true, state: "unknown", continuesAs: null, queuedAs: null });
  assert.deepEqual(await readJobStatus({ queues: queuesOf({}), jobId: "gh-4" }), { found: false, state: null, continuesAs: null, queuedAs: null });
  assert.deepEqual(await readJobStatus({ queues: queuesOf({}), jobId: "bad id" }), { invalid: true });
  assert.deepEqual(await readJobStatus({ queues: queuesOf({}, { throws: true }), jobId: "gh-5" }), { unreachable: true }, "never the error's text");
  // A read that answers after the bound (a held timer, so the test process waits for it rather than ending early).
  const slow = [{ name: "q", getJob: () => new Promise((resolve) => setTimeout(() => resolve(null), 200)) }];
  assert.deepEqual(await readJobStatus({ queues: slow, jobId: "gh-6", timeoutMs: 20 }), { unreachable: true });
});

// ---- the route ---------------------------------------------------------------------------------------------------------

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const OP_TOKEN = `pdc_${"o".repeat(43)}`;
const VIEW_TOKEN = `pdc_${"v".repeat(43)}`;
const CANARY = "FREE-TEXT-CANARY-5c1e";

/** A record as the worker writes one, plus the free text `/api/run` must never carry. */
function record(jobId, fields = {}) {
  return {
    jobId,
    kind: "github",
    target: "acme/web#12",
    triggerType: "issues",
    triggerIndex: 0,
    flow: "triage",
    outcome: "completed",
    reason: "done",
    why: `${CANARY} the model said something`,
    startedAt: iso(T0 - 600_000),
    endedAt: iso(T0 - 300_000),
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    host: "mini1",
    backend: "docker",
    attempt: 1,
    exitCode: 0,
    turns: 9,
    session: { resumed: false, reason: "fresh", key: `${CANARY}-key` },
    progress: { turns: 9, steps: 20, failed: 1 },
    data: { body: CANARY },
    ...fields,
  };
}

/**
 * A fake fleet reader. `records` id -> record; `jobs` id -> readJobStatus answer (absent: not found); `runs` the history
 * newest first for `runsPage`; `transcript`, `inbox`, `progress` id -> the reader's answer.
 */
function fakeFleet({ records = {}, jobs = {}, runs = null, transcript = {}, inbox = {}, progress = {}, runsPageThrows = false, statusUnreachable = false, pending = undefined, page = {} } = {}) {
  const calls = { runsPage: [], transcriptMeta: [], inbox: [], jobStatus: [] };
  const history = runs ?? Object.values(records);
  return {
    calls,
    snapshot: async () => ({}),
    runById: async (id) => (records[id] ? { record: records[id], source: "local" } : { missing: true }),
    jobStatus: async (id) => {
      calls.jobStatus.push(id);
      if (statusUnreachable) return { unreachable: true };
      return jobs[id] ?? { found: false, state: null, continuesAs: null };
    },
    runsPage: async (opts) => {
      calls.runsPage.push(opts);
      if (runsPageThrows) throw new Error("ECONNREFUSED");
      // As the real reader does: the filter, then the caller's predicate, THEN the limit.
      const f = opts.filter ?? {};
      const hits = history.filter((r) => (!f.kind || r.kind === f.kind) && (!f.q || String(r.target).toLowerCase().includes(f.q.toLowerCase())) && (typeof opts.match !== "function" || opts.match(r)));
      return { runs: hits.slice(0, opts.limit ?? 100), next: null, mirror: "ok", ...page };
    },
    ...(pending !== undefined ? { pendingAnswer: async (args) => (calls.pending = [...(calls.pending ?? []), args], typeof pending === "function" ? pending(args) : pending) } : {}),
    transcriptMeta: async (id) => {
      calls.transcriptMeta.push(id);
      return transcript[id] ?? { exists: false, ended: false, outcome: null, length: 0, firstId: null, lastId: null };
    },
    inbox: async (id) => {
      calls.inbox.push(id);
      return inbox[id] ?? { found: false };
    },
    progressOfRun: async (id) => progress[id] ?? { progress: { absent: true }, continues: false, continuesAs: null },
  };
}

const servers = [];
after(async () => {
  for (const s of servers) {
    s.closeAllConnections?.();
    await new Promise((resolve) => s.close(resolve));
  }
});

async function runConsole(fleet, { env = ENV } = {}) {
  const now = () => T0;
  const file = {
    version: 1,
    generation: 0,
    tokens: [
      { name: "alice", role: "operator", sha256: sha256(OP_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
      { name: "vic", role: "viewer", sha256: sha256(VIEW_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
      { name: "automation", role: "agent", sha256: sha256(`pdc_${"a".repeat(43)}`), createdAt: "2026-10-01T00:00:00.000Z" },
    ],
  };
  const readTokens = () => ({ file });
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly: false, maxMs: 12 * 3600_000 },
    now,
    audit: { append: (row) => row },
    sessions: sessionsModule.makeSessionStore({ now }),
    cookies: sessionsModule,
    tickets: { issue: () => ({ ticket: "t" }), redeem: () => ({ refusal: "no" }) },
    readTokens,
    findToken: (f, presented) => f.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }),
    writePauseWindows: () => ({ ok: true }),
    pageDeps: { fleet, env, now },
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const host = `127.0.0.1:${port}`;
  const send = ({ method = "GET", path, headers = {}, body = null }) =>
    new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, method, path, headers: { host, ...headers }, setHost: false }, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
      });
      req.on("error", reject);
      req.end(body ?? undefined);
    });
  const login = async (token) => {
    const res = await send({ method: "POST", path: "/login", headers: { origin: `http://${host}`, "content-type": "application/json" }, body: JSON.stringify({ token }) });
    assert.equal(res.status, 200, res.text);
    return res.headers["set-cookie"][0].split(";")[0];
  };
  const op = await login(OP_TOKEN);
  const viewer = await login(VIEW_TOKEN);
  const agent = await login(`pdc_${"a".repeat(43)}`);
  const get = (path, cookie = op) => send({ path, headers: { cookie } });
  return { send, get, op, viewer, agent };
}

const TOP_KEYS = ["activeJobId", "forgeLink", "mode", "newerRunOnTarget", "pendingRunOnTarget", "progress", "run", "says", "state", "steer", "transcript", "version"];

test("issue #998: /api/run names a declared key's variable to an operator alone; a viewer and an agent read the source word", async () => {
  const r = record("gh-credential", { mainCredential: { source: "run-secret", variable: "OPENAI_API_KEY" } });
  const c = await runConsole(fakeFleet({ records: { [r.jobId]: r } }));
  const seen = async (cookie) => {
    const res = await c.get(`/api/run?id=${r.jobId}`, cookie);
    assert.equal(res.status, 200, res.text);
    return res.json().run.mainCredential;
  };
  assert.deepEqual(await seen(c.op), { source: "run-secret", variable: "OPENAI_API_KEY" });
  assert.deepEqual(await seen(c.viewer), { source: "run-secret" });
  assert.deepEqual(await seen(c.agent), { source: "run-secret" });
  // A source with no name reads the same for every role.
  r.mainCredential = { source: "pi-login" };
  for (const cookie of [c.op, c.viewer, c.agent]) assert.deepEqual(await seen(cookie), { source: "pi-login" });
});

test("issue #1311: /api/run names what a job was handed to an operator alone; a viewer and an agent read how many", async () => {
  const held = { model: [{ provider: "anthropic", held: "relay" }], forge: "app", mcp: ["sentry"], secrets: ["PORTAL_TOKEN", "PORTAL_URL"], forwarded: ["NPM_CONFIG_REGISTRY"] };
  const r = record("gh-held", { credentials: held, forgeTokenEnd: "revoked", relay: { mode: "count", providers: ["anthropic"], calls: 2, failed: 0, unread: 0, unpriced: 0, costMicros: 900, key: "sk-private" } });
  const c = await runConsole(fakeFleet({ records: { [r.jobId]: r } }));
  const seen = async (cookie) => { const res = await c.get(`/api/run?id=${r.jobId}`, cookie); assert.equal(res.status, 200, res.text); return res; };
  assert.deepEqual((await seen(c.op)).json().run.credentials, held);
  for (const cookie of [c.viewer, c.agent]) {
    const res = await seen(cookie);
    assert.deepEqual(res.json().run.credentials, { model: held.model, forge: "app", mcp: 1, secrets: 2, forwarded: 1 });
    assert.equal(res.json().run.forgeTokenEnd, "revoked");
    assert.doesNotMatch(res.text, /PORTAL|NPM_CONFIG|sentry|sk-private/);
  }
});

test("/api/run gives agents only closed reasons and safe numeric transcript/progress metadata", async () => {
  const r = record("gh-agent-private", { reason: "private_decision", note: CANARY });
  const fleet = fakeFleet({ records: { [r.jobId]: r } });
  const c = await runConsole(fleet);
  const unknown = await c.get(`/api/run?id=${r.jobId}`, c.agent);
  assert.equal(unknown.status, 200, unknown.text);
  assert.equal(unknown.json().run.reason, null);
  assert.ok(!unknown.text.includes("private_decision") && !unknown.text.includes(CANARY));
  assert.equal(unknown.json().transcript.exists, false);
  assert.equal(typeof unknown.json().progress, "object");
  r.reason = "cost-cap";
  assert.equal((await c.get(`/api/run?id=${r.jobId}`, c.agent)).json().run.reason, "cost-cap");
});
test("/api/run gives an agent a newer record's core, newer and the run page's sentence, as it gives a viewer, and no other note (#761)", async () => {
  const r = record("gh-agent-newer", { v: 2, project: "api", note: CANARY });
  const c = await runConsole(fakeFleet({ records: { [r.jobId]: r } }));
  for (const [who, cookie] of [["agent", c.agent], ["viewer", c.viewer]]) {
    const res = await c.get(`/api/run?id=${r.jobId}`, cookie);
    assert.equal(res.status, 200, res.text);
    const { run } = res.json();
    assert.deepEqual([run.jobId, run.outcome, run.kind, run.host, run.project, run.attempt, run.newer, run.note], [r.jobId, "completed", "github", "mini1", "api", 1, true, NEWER_RECORD_SENTENCE], who);
    assert.equal(run.model, null, `${who}: nothing past the core`);
    assert.ok(!res.text.includes(CANARY), `${who}: the record's own note and free text stay out`);
  }
  // The projection lets the sentence through whole and under `note` alone, as it does the model's own.
  for (const own of [NEWER_RECORD_SENTENCE, NEWER_RECORD_MODEL_NOTE]) {
    assert.deepEqual(agentReadProjection({ note: own }), { note: own });
    for (const note of [`${own}.`, own.slice(0, -1), [own]]) assert.deepEqual(agentReadProjection({ note }), {}, JSON.stringify(note).slice(0, 40));
    assert.deepEqual(agentReadProjection({ notes: own, says: own }), {}, "under any other field it is prose");
  }
});
test("/api/run gives an agent a run's end time as it gives a viewer, for a version-1 record and a newer one (#761)", async () => {
  const v1 = record("gh-agent-ended-v1");
  const v2 = record("gh-agent-ended-v2", { v: 2 });
  const c = await runConsole(fakeFleet({ records: { [v1.jobId]: v1, [v2.jobId]: v2 } }));
  for (const r of [v1, v2]) {
    const times = {};
    for (const [who, cookie] of [["agent", c.agent], ["viewer", c.viewer]]) {
      const res = await c.get(`/api/run?id=${r.jobId}`, cookie);
      assert.equal(res.status, 200, res.text);
      const { run } = res.json();
      assert.equal(run.newer, r.v === 2 ? true : undefined, `${r.jobId} ${who}`);
      times[who] = [run.startedAt, run.finishedAt];
    }
    assert.deepEqual(times.agent, [iso(T0 - 600_000), iso(T0 - 300_000)], `${r.jobId}: the start and the end, as the record says`);
    assert.deepEqual(times.agent, times.viewer, `${r.jobId}: the agent's times are the viewer's`);
  }
  // The end time is held to the same shape as the start: an instant passes, prose does not.
  assert.deepEqual(agentReadProjection({ startedAt: `${CANARY} x`, finishedAt: `${CANARY} x` }), { startedAt: null, finishedAt: null });
  assert.deepEqual(agentReadProjection({ finishedAt: iso(T0) }), { finishedAt: iso(T0) });
});

test("/api/run gives an operator and a viewer what a run loaded in the same words, and an agent only the closed sentence (#800)", async () => {
  const r = { ...record("gh-loaded"), reason: null, loaded: recordedLoaded({ v: 1, runner: "reported", at: "ready", cut: null, image: "pi-job:4.3.1", imageDigest: null, imagePi: "1.5.0", pi: "1.5.0", flow: { tier: "none", package: null }, sources: [], mcp: [], tools: { active: 1, own: ["read"], job: [] }, problems: { failed: 0, dropped: 0, mcp: 0 }, leftOut: null }) };
  assert.ok(r.loaded, "the sample survives the record's rebuild");
  const c = await runConsole(fakeFleet({ records: { [r.jobId]: r } }));
  const of = async (cookie) => (await c.get(`/api/run?id=${r.jobId}`, cookie)).json().run;
  const operator = await of();
  const viewer = await of(c.viewer);
  assert.deepEqual(operator.loaded, r.loaded);
  assert.equal(operator.outcomeNote, "Completed, without its flow");
  assert.equal(operator.outcome, "completed", "the outcome stays completed");
  assert.deepEqual(viewer.loaded, operator.loaded);
  assert.equal(viewer.outcomeNote, operator.outcomeNote);
  const agent = await of(c.agent);
  assert.equal(Object.hasOwn(agent, "loaded"), false, "the agent's projection does not gain it");
  assert.equal(Object.hasOwn(agent, "outcomeNote"), false);
  assert.equal(agent.note, "Completed, without its flow", "as the note a model is already allowed");
  assert.equal(agent.outcome, "completed");
});

const RUN_KEYS = ["attempt", "backend", "exitCode", "finishedAt", "flow", "host", "id", "jobId", "kind", "loaded", "maxTurns", "model", "outcome", "outcomeNote", "parentJobId", "project", "provider", "reason", "recoveryOf", "repo", "session", "startedAt", "target", "triggerIndex", "triggerType", "turns"];

test("/api/run: the keys, a finished run's fork, and no free text, job data or session key for either role", { timeout: 20_000 }, async () => {
  const fleet = fakeFleet({ records: { "gh-1": record("gh-1") } });
  const c = await runConsole(fleet);
  const res = await c.get("/api/run?id=gh-1");
  assert.equal(res.status, 200, res.text);
  assert.equal(res.headers["content-type"], "application/json; charset=utf-8");
  assert.ok(res.headers["content-security-policy"], "the security headers");
  const doc = res.json();
  assert.deepEqual(Object.keys(doc).sort(), [...TOP_KEYS, "toolLog"].sort(), "an operator's document adds the run's tool log (#1201)");
  assert.equal(doc.toolLog, null, "a fleet reader without one: not read, never none");
  assert.deepEqual(Object.keys(doc.run).sort(), RUN_KEYS);
  assert.deepEqual(doc.run, {
    id: "gh-1",
    jobId: "gh-1",
    kind: "github",
    repo: "acme/web",
    target: "acme/web#12",
    triggerType: "issues",
    triggerIndex: 0,
    flow: "triage",
    outcome: "completed",
    reason: "done",
    startedAt: iso(T0 - 600_000),
    finishedAt: iso(T0 - 300_000),
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    host: "mini1",
    backend: "docker",
    project: null,
    attempt: 1,
    exitCode: 0,
    turns: 9,
    maxTurns: null,
    parentJobId: null,
    recoveryOf: null,
    session: { kept: true, resumed: false },
    loaded: null,
    outcomeNote: null,
  });
  assert.equal(doc.version, 1);
  assert.equal(doc.state, "finished");
  assert.equal(doc.mode, "fork");
  assert.equal(doc.says, null);
  assert.equal(doc.activeJobId, null);
  assert.deepEqual(doc.steer, { armed: false, open: false });
  assert.deepEqual(doc.transcript, { exists: false, ended: false, outcome: null });
  assert.deepEqual(doc.progress, { live: false, turns: 9, steps: 20, failed: 1, interrupted: 0, phase: null, ended: true, updatedAt: null });
  assert.equal(doc.forgeLink, "https://github.com/acme/web/issues/12");
  assert.equal(doc.newerRunOnTarget, null);
  assert.ok(!res.text.includes(CANARY), "no record free text, no job data, no session key");
  assert.doesNotMatch(res.text, /[0-9a-f]{32}/, "nothing shaped like a session key");
  // A viewer gets the same document but the operator's tool log (#1201): nothing else in it to withhold.
  const v = await c.get("/api/run?id=gh-1", c.viewer);
  assert.equal(v.status, 200);
  const { toolLog: _operatorsAlone, ...shared } = doc;
  assert.deepEqual(v.json(), shared);
  const anon = await c.get("/api/run?id=gh-1", "pdc_session=none");
  assert.equal(anon.status, 401);
  assert.ok(!anon.text.includes("acme"));
});

test("/api/run: every state and mode, from the queue, the record and the history", { timeout: 20_000 }, async () => {
  const r1 = recoveryJobId("gh-base", 1);
  const parked = record("gh-park", { reason: "awaiting-input", target: "acme/web#20" });
  const answeredRun = record("gh-ans", { reason: "awaiting-input", target: "acme/web#21", endedAt: iso(T0 - 300_000) });
  const later = record("gh-later", { target: "acme/web#21", startedAt: iso(T0 - 200_000), endedAt: iso(T0 - 100_000) });
  const snapshot = { v: 1, turn: 4, steps: 7, failed: 0, interrupted: 1, running: [{ tool: "bash", since: T0 - 1000 }], recent: [], phase: { index: 1, done: 2, total: 5 }, phases: ["survey", `${CANARY} phase`], note: `${CANARY} note`, prior: null, startedAt: T0 - 60_000, updatedAt: T0 - 1000, ended: false, outcome: null };
  const fleet = fakeFleet({
    records: { "gh-park": parked, "gh-ans": answeredRun, "gh-later": later, "gh-base": record("gh-base", { outcome: "failed", reason: "recovery-enqueued", target: "acme/web#30" }), "gh-done": record("gh-done", { target: "acme/web#40" }) },
    jobs: {
      "gh-act": { found: true, state: "active", continuesAs: null },
      "gh-base": { found: true, state: "failed", continuesAs: r1 },
      "gh-wait": { found: true, state: "waiting", continuesAs: null },
      "gh-gone": { found: true, state: "completed", continuesAs: null },
    },
    transcript: { "gh-act": { exists: true, ended: false, outcome: null, length: 3 }, [r1]: { exists: true, ended: false, outcome: null, length: 9 } },
    inbox: { "gh-act": { found: true, steer: true, state: "active", open: true, entries: [{ id: "a".repeat(32), text: CANARY }], closed: false }, [r1]: { found: true, steer: true, state: "active", open: null } },
    progress: { "gh-act": { progress: snapshot, continues: false, continuesAs: null } },
  });
  const c = await runConsole(fleet);
  const doc = async (id) => {
    const res = await c.get(`/api/run?id=${encodeURIComponent(id)}`);
    assert.equal(res.status, 200, `${id}: ${res.text}`);
    assert.ok(!res.text.includes(CANARY), `${id}: no text`);
    return res.json();
  };

  const act = await doc("gh-act");
  assert.deepEqual([act.state, act.mode, act.says, act.activeJobId], ["active", "live", null, "gh-act"]);
  assert.deepEqual(act.steer, { armed: true, open: true });
  assert.deepEqual(act.transcript, { exists: true, ended: false, outcome: null });
  assert.deepEqual(act.progress, { live: true, turns: 4, steps: 7, failed: 0, interrupted: 1, phase: { index: 1, count: 2, done: 2, total: 5 }, ended: false, updatedAt: T0 - 1000 });
  assert.equal(act.run.jobId, null, "no record yet: the run's fields are null, its id is the one asked");
  assert.equal(act.forgeLink, null);

  const base = await doc("gh-base");
  assert.deepEqual([base.state, base.mode, base.activeJobId], ["active", "live", r1], "a run that goes on as its recovery is live, through that job");
  assert.deepEqual(base.steer, { armed: true, open: null }, "open unread is null, never a guess");
  assert.deepEqual(base.transcript, { exists: true, ended: false, outcome: null });
  assert.ok(fleet.calls.transcriptMeta.includes(r1) && fleet.calls.inbox.includes(r1), "the transcript and inbox read are the active job's");

  const park = await doc("gh-park");
  assert.deepEqual([park.state, park.mode, park.says, park.newerRunOnTarget], ["parked", "reply", null, null]);

  const ans = await doc("gh-ans");
  assert.deepEqual([ans.state, ans.mode, ans.says, ans.newerRunOnTarget], ["answered", null, CHAT_REFUSALS.answered, "gh-later"]);

  const done = await doc("gh-done");
  assert.deepEqual([done.state, done.mode], ["finished", "fork"]);

  const wait = await doc("gh-wait");
  assert.deepEqual([wait.state, wait.mode, wait.says], ["queued", null, CHAT_REFUSALS.queued]);

  const gone = await doc("gh-gone");
  assert.deepEqual([gone.state, gone.mode, gone.says], ["unknown", null, CHAT_REFUSALS.endedNoRecord]);

  const missing = await c.get("/api/run?id=gh-nobody");
  assert.equal(missing.status, 404);
  assert.match(missing.json().error, /no run with that id/);
});

test("/api/run: a parked run whose history cannot be searched is unknown with a sentence; a queue that cannot be read is 503", { timeout: 20_000 }, async () => {
  const parked = record("gh-park", { reason: "awaiting-input" });
  const c = await runConsole(fakeFleet({ records: { "gh-park": parked }, runsPageThrows: true }));
  const d = (await c.get("/api/run?id=gh-park")).json();
  assert.deepEqual([d.state, d.mode, d.says, d.newerRunOnTarget], ["unknown", null, CHAT_REFUSALS.parkedUnknown, null]);
  const down = await runConsole(fakeFleet({ records: { "gh-park": parked }, statusUnreachable: true }));
  const res = await down.get("/api/run?id=gh-park");
  assert.equal(res.status, 503);
  assert.deepEqual(res.json(), { error: RUN_UNREADABLE });
  const none = await runConsole(null);
  assert.equal((await none.get("/api/run?id=gh-1")).status, 503, "no fleet reader");
});

test("/api/run?url=: the newest run on the target, an Azure work item in two repositories is 409 with candidates, 400 and 404", { timeout: 20_000 }, async () => {
  const older = record("gh-old", { endedAt: iso(T0 - 900_000), startedAt: iso(T0 - 950_000) });
  const newer = record("gh-new");
  const draft = record("gh-draft", { purpose: "answer-draft", endedAt: iso(T0 - 10_000), startedAt: iso(T0 - 20_000) });
  const other = record("gh-70", { target: "acme/web#120" });
  const azA = record("az-a", { kind: "azure", target: "proj/repo-a#31" });
  const azB = record("az-b", { kind: "azure", target: "proj/repo-b#31", endedAt: iso(T0 - 100_000) });
  const azOnly = record("az-c", { kind: "azure", target: "proj/repo-a#32" });
  const runs = [draft, azB, newer, other, azA, azOnly, older];
  const fleet = fakeFleet({ records: Object.fromEntries(runs.map((r) => [r.jobId, r])), runs });
  const c = await runConsole(fleet);
  const url = (u) => `/api/run?url=${encodeURIComponent(u)}`;

  const gh = await c.get(url("https://github.com/acme/web/pull/12"));
  assert.equal(gh.status, 200, gh.text);
  assert.equal(gh.json().run.id, "gh-new", "the newest run on exactly that target (#12, never #120)");
  assert.notEqual(gh.json().run.id, "gh-draft", "a draft helper shares the target without becoming an answer or its newest workload");
  assert.equal(gh.json().newerRunOnTarget, null);
  assert.equal((await c.get("/api/run?id=gh-old")).json().newerRunOnTarget, "gh-new");

  const az = await c.get(url("https://dev.azure.com/acme/proj/_workitems/edit/31"));
  assert.equal(az.status, 409);
  assert.deepEqual(az.json().candidates, [{ target: "proj/repo-b#31", jobId: "az-b" }, { target: "proj/repo-a#31", jobId: "az-a" }]);
  assert.ok(CANDIDATES_MAX >= 2);
  const one = await c.get(url("https://dev.azure.com/acme/proj/_workitems/edit/32"));
  assert.equal(one.status, 200);
  assert.equal(one.json().run.id, "az-c");

  const nothing = await c.get(url("https://github.com/acme/web/issues/99"));
  assert.equal(nothing.status, 404);
  assert.match(nothing.json().error, /give its run id instead/);
  for (const bad of ["https://evil.example/acme/web/issues/1", "not a url", "https://github.com/acme/web/issues/1\u0007"]) {
    const r = await c.get(url(bad));
    assert.equal(r.status, 400, bad);
    assert.ok(!r.text.includes("evil.example"), "no echo");
  }
  for (const path of ["/api/run", "/api/run?id=a&url=b", "/api/run?id=a&id=b", "/api/run?id=a%0A", "/api/run?id=a&format=json"]) assert.equal((await c.get(path)).status, 400, path);
  const head = await c.send({ method: "HEAD", path: "/api/run?id=gh-new", headers: { cookie: c.op } });
  assert.equal(head.status, 200, "a plain read: HEAD is served like every GET page");
});

test("safeRunOf rebuilds every field by its shape: hostile strings are null, never scrubbed into something that passes", () => {
  const run = safeRunOf("gh-1", record("gh-1", { target: "acme/web#1\u001b[2J", model: "m odel", flow: "Triage!", outcome: "Completed", reason: `${CANARY}`, host: "-bad", startedAt: "yesterday", exitCode: "0", turns: -1, parentJobId: "a b" }));
  assert.equal(run.target, null);
  assert.equal(run.repo, null);
  assert.equal(run.model, null);
  assert.equal(run.flow, null);
  assert.equal(run.outcome, null);
  assert.equal(run.reason, null);
  assert.equal(run.host, null);
  assert.equal(run.startedAt, null);
  assert.equal(run.exitCode, null);
  assert.equal(run.turns, null);
  assert.equal(run.parentJobId, null);
  assert.deepEqual(safeRunOf("x", null).session, { kept: false, resumed: false });
});

test("safeRunOf keeps a priced model id that starts with @ or ~ (the runs filter's own rule), and still nulls a hostile one (#668)", () => {
  for (const model of ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "~anthropic/claude-opus-latest", "claude-sonnet-5-5"]) {
    assert.equal(safeRunOf("gh-1", record("gh-1", { model })).model, model, model);
  }
  for (const model of ["@", "~", "b~c", "@~a", ".x", "/x"]) assert.equal(safeRunOf("gh-1", record("gh-1", { model })).model, null, model);
  assert.equal(safeRunOf("gh-1", record("gh-1", { model: "a+b" })).model, "a+b", "a + is kept");
  const at128 = "m".repeat(128);
  assert.equal(safeRunOf("gh-1", record("gh-1", { model: at128 })).model, at128, "128 characters is kept");
  assert.equal(safeRunOf("gh-1", record("gh-1", { model: at128 + "m" })).model, null, "129 characters is null");
});

// ---- review round 1 ----------------------------------------------------------------------------------------------------

test("forgeTargetOf: two instances sharing a prefix in EITHER order (the longer base wins), %2F is never a subgroup, zeros dropped", () => {
  assert.deepEqual(forgeTargetOf("https://h.example/fj/o/r/issues/1", { GITLAB_URL: "https://h.example", FORGEJO_URL: "https://h.example/fj" }), { kind: "forgejo", target: "o/r#1" }, "the longer base is the second kind looked at");
  assert.deepEqual(forgeTargetOf("https://h.example/gl/g/p/-/issues/1", { FORGEJO_URL: "https://h.example", GITLAB_URL: "https://h.example/gl" }), { kind: "gitlab", target: "g/p#1" });
  assert.equal(forgeTargetOf("https://gitlab.example.com/sub/g%2Fx/p/-/issues/2", ENV), null, "a decoded / would read as a subgroup the URL never named");
  assert.equal(forgeTargetOf("https://gitlab.example.com/sub/g/p%2F-/-/issues/2", ENV), null);
  assert.deepEqual(forgeTargetOf("https://github.com/acme/web/issues/007", ENV), { kind: "github", target: "acme/web#7" });
  assert.deepEqual(forgeTargetOf("https://github.com/acme/web/issues/0", ENV), { kind: "github", target: "acme/web#0" });
  assert.deepEqual(forgeTargetOf("https://dev.azure.com/acme/proj/_workitems/edit/031", ENV), { kind: "azure", project: "proj", number: "31", ambiguous: true });
});

test("targetKeyOf: one forge target whatever the repository's case or the number's zeros; a local target exactly", () => {
  assert.equal(targetKeyOf("github", "Acme/Web#012"), targetKeyOf("github", "acme/web#12"));
  assert.equal(targetKeyOf("gitlab", "G/Sub/P!3"), targetKeyOf("gitlab", "g/sub/p!3"));
  assert.notEqual(targetKeyOf("gitlab", "g/p!3"), targetKeyOf("gitlab", "g/p#3"), "an issue is not a merge request");
  assert.notEqual(targetKeyOf("github", "acme/web#12"), targetKeyOf("forgejo", "acme/web#12"));
  assert.notEqual(targetKeyOf("github", "acme/web#12"), targetKeyOf("github", "acme/web#120"));
  assert.notEqual(targetKeyOf("local", "local:Repo"), targetKeyOf("local", "local:repo"));
  assert.equal(targetKeyOf("github", null), null);
});

test("readJobStatus: a run whose #645 recovery is waiting, delayed or prioritized is queued (queuedAs); an active recovery wins (review L5)", async () => {
  const r1 = recoveryJobId("gh-9", 1);
  const r2 = recoveryJobId("gh-9", 2);
  for (const state of ["waiting", "delayed", "prioritized"]) {
    assert.deepEqual(await readJobStatus({ queues: queuesOf({ "gh-9": { state: "failed" }, [r1]: { state, data: { recoveryOf: "gh-9" } } }), jobId: "gh-9" }), { found: true, state: "failed", continuesAs: null, queuedAs: r1, machineWait: "none" }, state);
  }
  assert.deepEqual(await readJobStatus({ queues: queuesOf({ "gh-9": { state: "failed" }, [r1]: { state: "waiting" }, [r2]: { state: "active" } }), jobId: "gh-9" }), { found: true, state: "failed", continuesAs: r2, queuedAs: null, machineWait: "none" });
  assert.deepEqual(await readJobStatus({ queues: queuesOf({ "gh-9": { state: "failed" }, [r1]: { state: "completed" } }), jobId: "gh-9" }), { found: true, state: "failed", continuesAs: null, queuedAs: null, machineWait: "none" }, "a finished recovery is neither");
});

test("/api/run: a base whose recovery is queued is queued, never a fork; a run known only through a recovery, a transcript or progress is not 404 (review L5, a12)", { timeout: 20_000 }, async () => {
  const r1 = recoveryJobId("gh-base", 1);
  const snapshot = { v: 1, turn: 1, steps: 1, failed: 0, interrupted: 0, running: [], recent: [], phase: null, phases: [], note: null, prior: null, startedAt: T0 - 60_000, updatedAt: T0 - 1000, ended: false, outcome: null };
  const fleet = fakeFleet({
    records: { "gh-base": record("gh-base", { outcome: "failed", reason: "recovery-enqueued" }) },
    jobs: {
      "gh-base": { found: true, state: "failed", continuesAs: null, queuedAs: r1 },
      "gh-dropped": { found: false, state: null, continuesAs: null, queuedAs: "gh-dropped.r1" },
      "gh-runs-on": { found: false, state: null, continuesAs: "gh-runs-on.r1", queuedAs: null },
    },
    transcript: { "gh-talk": { exists: true, ended: false, outcome: null, length: 2 } },
    progress: { "gh-prog": { progress: snapshot, continues: false, continuesAs: null } },
  });
  const c = await runConsole(fleet);
  const base = (await c.get("/api/run?id=gh-base")).json();
  assert.deepEqual([base.state, base.mode, base.says, base.activeJobId], ["queued", null, CHAT_REFUSALS.recoveryQueued, null]);
  for (const id of ["gh-dropped", "gh-runs-on", "gh-talk", "gh-prog"]) {
    const res = await c.get(`/api/run?id=${id}`);
    assert.equal(res.status, 200, `${id}: ${res.text}`);
  }
  assert.equal((await c.get("/api/run?id=gh-dropped")).json().state, "queued");
  assert.equal((await c.get("/api/run?id=gh-runs-on")).json().mode, "live");
  assert.equal((await c.get("/api/run?id=gh-nobody")).status, 404, "and nothing at all is still 404");
});

test("/api/run is 404 only when every place a run is kept said it holds none; one that could not be read makes it a 503 that names the places, a queue lookup that failed among them, and a run a place shows whose queue could not be read is a 503 that names no cause (#737)", { timeout: 20_000 }, async () => {
  const id = "gh-nobody";
  assert.deepEqual(await runDocument(fakeFleet(), id), { status: 404, error: "no run with that id is in this host's history, the fleet's run mirror or the queue" });
  const unread = (over) => runDocument({ ...fakeFleet(), ...over }, id);
  for (const [what, over, places] of [
    ["a mirror that could not be read", { runById: async () => ({ unreadable: RUN_MIRROR_UNREAD }) }, [RUN_PLACES.mirror]],
    ["this host's record file that could not be read", { runById: async () => ({ unreadable: RUN_FILE_UNREADABLE }) }, [RUN_PLACES.file]],
    ["a record read that throws", { runById: async () => { throw new Error("ECONNRESET"); } }, [RUN_PLACES.record]],
    ["a queue lookup that was not over every queue", { jobStatus: async () => ({ found: null, state: null, continuesAs: null, queuedAs: null }) }, [RUN_PLACES.queues]],
    ["a transcript read that did not answer", { transcriptMeta: async () => ({ unreachable: "timed out reaching the stream" }) }, [RUN_PLACES.transcript]],
    ["a transcript read that did not answer and says no stream", { transcriptMeta: async () => ({ unreachable: "timed out reaching the stream", exists: false, length: 0 }) }, [RUN_PLACES.transcript]],
    ["a transcript read that threw", { transcriptMeta: async () => { throw new Error("down"); } }, [RUN_PLACES.transcript]],
    ["a progress key that could not be read", { progressOfRun: async () => ({ progress: { unreachable: "the progress key could not be read" }, continues: false, continuesAs: null }) }, [RUN_PLACES.progress]],
    ["no progress reader", { progressOfRun: undefined }, [RUN_PLACES.progress]],
    ["three places at once", { runById: async () => ({ unreadable: RUN_FILE_UNREADABLE }), jobStatus: async () => ({ found: null, state: null, continuesAs: null, queuedAs: null }), progressOfRun: undefined }, [RUN_PLACES.file, RUN_PLACES.queues, RUN_PLACES.progress]],
    ["a queue lookup that failed", { jobStatus: async () => ({ unreachable: true }) }, [RUN_PLACES.queues]],
    ["no queue lookup reader", { jobStatus: undefined }, [RUN_PLACES.queues]],
    ["a queue lookup that failed and a mirror that could not be read", { runById: async () => ({ unreadable: RUN_MIRROR_UNREAD }), jobStatus: async () => ({ unreachable: true }) }, [RUN_PLACES.mirror, RUN_PLACES.queues]],
  ]) {
    assert.deepEqual(await unread(over), { status: 503, error: runNotTold(places) }, what);
  }
  // A run a place shows whose queue state could not be read: its chat cannot be judged, which names no cause.
  const shown = { jobStatus: async () => ({ unreachable: true }), transcriptMeta: async () => ({ exists: true, ended: false, outcome: null, length: 2 }) };
  assert.deepEqual(await unread(shown), { status: 503, error: RUN_UNREADABLE });
  assert.equal(RUN_UNREADABLE, "the queue could not be read, so this run's chat cannot be judged; try again");
  assert.equal(runNotTold([RUN_PLACES.file]), "whether a run with that id exists could not be told: this console could not read this host's record of the run; try again");
  assert.equal(runNotTold([RUN_PLACES.mirror, RUN_PLACES.queues, RUN_PLACES.transcript]), "whether a run with that id exists could not be told: this console could not read the fleet's run mirror, every queue and the live transcript; try again");
  for (const place of Object.values(RUN_PLACES)) assert.doesNotMatch(runNotTold([place]), /Valkey|reachable/, "no cause it cannot know");
  // The route says the same.
  const c = await runConsole({ ...fakeFleet(), runById: async () => ({ unreadable: RUN_MIRROR_UNREAD }) });
  const res = await c.get(`/api/run?id=${id}`);
  assert.deepEqual([res.status, res.json().error], [503, runNotTold([RUN_PLACES.mirror])]);
});

test("runAbsent is true only when every place a run is kept was read and said it holds none: runPlaces' rule, which the run page and /api/run answer their 404 by (#737)", () => {
  const none = { run: { missing: true }, lookup: { found: false, activeJobId: null, queuedJobId: null }, transcript: { exists: false }, progress: { absent: true } };
  assert.equal(runAbsent(none), true);
  for (const [what, over] of [
    ["the record unread", { run: { unreadable: RUN_RECORD_UNREAD } }],
    ["the queues not whole", { lookup: { found: null, activeJobId: null, queuedJobId: null } }],
    ["the queue lookup failed", { lookup: { unreachable: true } }],
    ["the transcript unreachable", { transcript: { unreachable: true, exists: false } }],
    ["the progress unreachable", { progress: { unreachable: true } }],
    ["no progress reader", { progress: undefined }],
  ]) {
    const places = { ...none, ...over };
    assert.equal(runAbsent(places), false, what);
    assert.equal(runAbsent(places), !runPlaces(places).shown && runPlaces(places).unread.length === 0, what);
  }
  assert.equal(runAbsent({ ...none, lookup: { found: false, activeJobId: "gh-1.r1", queuedJobId: null } }), false, "a recovery running");
});

test("/api/run: a park whose answer is queued or running is answered (pendingRunOnTarget); a queue scan that cannot tell is unknown (review L6)", { timeout: 20_000 }, async () => {
  const parked = record("gh-park", { reason: "awaiting-input", target: "acme/web#20" });
  const at = async (pending) => {
    const fleet = fakeFleet({ records: { "gh-park": parked }, pending });
    const c = await runConsole(fleet);
    return { doc: (await c.get("/api/run?id=gh-park")).json(), fleet };
  };
  const { doc: busy, fleet } = await at({ jobId: "gh-answer" });
  assert.deepEqual([busy.state, busy.mode, busy.says, busy.pendingRunOnTarget, busy.newerRunOnTarget], ["answered", null, CHAT_REFUSALS.answering, "gh-answer", null]);
  assert.deepEqual(fleet.calls.pending, [{ kind: "github", target: "acme/web#20", runId: "gh-park" }]);
  const free = (await at({ jobId: null })).doc;
  assert.deepEqual([free.state, free.mode, free.pendingRunOnTarget], ["parked", "reply", null]);
  for (const pending of [{ unknown: true }, { unknown: true, tooMany: false }, { unreachable: true }, () => Promise.reject(new Error("boom"))]) {
    const d = (await at(pending)).doc;
    assert.deepEqual([d.state, d.mode, d.says], ["unknown", null, CHAT_REFUSALS.parkedUnknown], JSON.stringify(pending));
  }
  // A queue too deep to check fails loudly with its own sentence (review round 2), never "try again" about the history.
  const deep = (await at({ unknown: true, tooMany: true })).doc;
  assert.deepEqual([deep.state, deep.mode, deep.says, deep.pendingRunOnTarget], ["unknown", null, CHAT_REFUSALS.parkedTooMany, null]);
  assert.match(deep.says, /too many jobs to check whether an answer is already on its way; answer it on the forge/);
});

/** Fake queues that list jobs by state (`getJobs`), as BullMQ does, for the pending-answer scan. */
function listingQueues(byState, { throws = false, noList = false } = {}) {
  return [
    {
      name: "pi-jobs",
      getJob: async () => null,
      ...(noList
        ? {}
        : {
            getJobs: async ([state], start, end) => {
              if (throws) throw new Error("ECONNREFUSED 10.0.0.1:6379");
              return (byState[state] ?? []).slice(start, end + 1);
            },
          }),
    },
  ];
}
const forgeJob = (id, repo, number, extra = {}) => ({ id, data: { kind: "github", repo, target: { type: "issue", number }, ...extra } });

test("readPendingAnswer: a job queued or running on the park's target (case and zeros as targetKeyOf), never the park's own; a partial or failed scan says so", async () => {
  const q = listingQueues({ active: [forgeJob("gh-other", "acme/web", 120)], waiting: [forgeJob("gh-answer", "Acme/Web", 12)] });
  assert.deepEqual(await readPendingAnswer({ queues: q, kind: "github", target: "acme/web#12", runId: "gh-park" }), { jobId: "gh-answer" });
  assert.deepEqual(await readPendingAnswer({ queues: q, kind: "github", target: "acme/web#13", runId: "gh-park" }), { jobId: null });
  assert.deepEqual(await readPendingAnswer({ queues: q, kind: "forgejo", target: "acme/web#12", runId: "gh-park" }), { jobId: null }, "another forge's issue 12 is not this one");
  const own = listingQueues({ waiting: [forgeJob("gh-park", "acme/web", 12), forgeJob("gh-park.r1", "acme/web", 12, { recoveryOf: "gh-park" })] });
  assert.deepEqual(await readPendingAnswer({ queues: own, kind: "github", target: "acme/web#12", runId: "gh-park" }), { jobId: null }, "the park's own job and recovery are not its answer");
  const full = listingQueues({ waiting: Array.from({ length: 3 }, (_, i) => forgeJob(`gh-${i}`, "acme/web", 500 + i)) });
  assert.deepEqual(await readPendingAnswer({ queues: full, kind: "github", target: "acme/web#12", runId: "gh-park", budget: 3 }), { jobId: null }, "exactly the budget is a complete look (review round 2: the off-by-one)");
  assert.deepEqual(await readPendingAnswer({ queues: full, kind: "github", target: "acme/web#12", runId: "gh-park", budget: 2 }), { unknown: true, tooMany: true }, "past the budget the scan says the queue is too deep");
  assert.deepEqual(await readPendingAnswer({ queues: listingQueues({}, { noList: true }), kind: "github", target: "acme/web#12" }), { unknown: true, tooMany: false }, "a queue it cannot list is unknown, not too deep");
  assert.deepEqual(await readPendingAnswer({ queues: listingQueues({}, { throws: true }), kind: "github", target: "acme/web#12" }), { unreachable: true }, "never the error's text");
  assert.deepEqual(await readPendingAnswer({ queues: listingQueues({ waiting: [{ id: "x", data: { kind: "local" } }, { id: "y", data: null }] }), kind: "github", target: "acme/web#12" }), { jobId: null }, "an entry with no target is skipped, not thrown on");
});

test("readPendingOnTargets pages every state under ONE budget: a busy state no longer makes the whole look partial, and it stops once every target is found (review round 2)", async () => {
  const many = (n, at = 0) => Array.from({ length: n }, (_, i) => forgeJob(`gh-w${at + i}`, "acme/web", 1000 + at + i));
  // 450 waiting and 300 delayed: a cap of 200 per state called this partial; pages of 100 under a budget of 1,000 do not.
  const busy = listingQueues({ waiting: [...many(449), forgeJob("gh-deep", "acme/web", 12)], delayed: many(300, 500) });
  assert.deepEqual(await readPendingAnswer({ queues: busy, kind: "github", target: "acme/web#12", runId: "gh-park", page: 100, budget: 1000 }), { jobId: "gh-deep" }, "the answer past four pages is found");
  assert.deepEqual(await readPendingAnswer({ queues: busy, kind: "github", target: "acme/web#13", runId: "gh-park", page: 100, budget: 1000 }), { jobId: null }, "and a target with none is known to have none");
  assert.deepEqual(await readPendingAnswer({ queues: busy, kind: "github", target: "acme/web#13", runId: "gh-park", page: 100, budget: 750 }), { jobId: null }, "750 jobs under a budget of 750: complete");
  assert.deepEqual(await readPendingAnswer({ queues: busy, kind: "github", target: "acme/web#13", runId: "gh-park", page: 100, budget: 749 }), { unknown: true, tooMany: true });
  // Every state is read, in the order a job moves through them, and the look ends once each target is matched.
  const seen = [];
  const spy = [{ name: "pi-jobs", getJobs: async ([state], start, end) => (seen.push(state), state === "waiting" ? [forgeJob("gh-a", "acme/web", 12)].slice(start, end + 1) : []) }];
  assert.deepEqual(await readPendingAnswer({ queues: spy, kind: "github", target: "acme/web#12" }), { jobId: "gh-a" });
  assert.deepEqual(seen, ["waiting-children", "delayed", "prioritized", "paused", "waiting"], "active is never read once the answer is found");
  assert.deepEqual([...PENDING_STATES].sort(), ["active", ...QUEUED_STATES].sort(), "the scan's states are chat-mode's queued words and active, no more");
});

test("/api/run: an inbox that could not be read is armed null, never a guessed false (review L12)", { timeout: 20_000 }, async () => {
  const fleet = fakeFleet({ jobs: { "gh-act": { found: true, state: "active", continuesAs: null } }, transcript: { "gh-act": { exists: true, ended: false, outcome: null, length: 1 } }, inbox: { "gh-act": { unreachable: true } } });
  const c = await runConsole(fleet);
  assert.deepEqual((await c.get("/api/run?id=gh-act")).json().steer, { armed: null, open: null });
  const plain = fakeFleet({ jobs: { "gh-act": { found: true, state: "active", continuesAs: null } }, inbox: { "gh-act": { found: true, steer: false } } });
  assert.deepEqual((await (await runConsole(plain)).get("/api/run?id=gh-act")).json().steer, { armed: false, open: false });
});

test("chatFactsOf: the run page loop reuses a parked record's newer-run search for NEWER_CACHE_MS per run id, and searches again on a new record (review L13)", async () => {
  const parked = record("gh-park", { reason: "awaiting-input", target: "acme/web#20" });
  const fleet = fakeFleet({ records: { "gh-park": parked }, jobs: { "gh-park": { found: true, state: "completed", continuesAs: null } } });
  let t = T0;
  const now = () => t;
  for (let i = 0; i < 3; i += 1) assert.equal((await chatFactsOf(fleet, "gh-park", parked, { searchNewer: "parked", now })).mode, "reply");
  assert.equal(fleet.calls.runsPage.length, 1, "one search for three refreshes");
  t += NEWER_CACHE_MS;
  await chatFactsOf(fleet, "gh-park", parked, { searchNewer: "parked", now });
  assert.equal(fleet.calls.runsPage.length, 2, "searched again once the window passed");
  await chatFactsOf(fleet, "gh-park", { ...parked, endedAt: iso(T0 - 1000) }, { searchNewer: "parked", now });
  assert.equal(fleet.calls.runsPage.length, 3, "a different record is searched afresh");
  await chatFactsOf(fleet, "gh-park", parked, { now });
  assert.equal(fleet.calls.runsPage.length, 4, "/api/run's search is never cached");
});

test("chatFactsOf and parkedAnswerCheckOf: the run page loop reuses a park's pending scan and planner check for PARK_CHECK_CACHE_MS per run id, an unreadable one and a refusal for the short floor alone, and reads again on a new record", async () => {
  const parked = record("gh-park2", { reason: "awaiting-input", target: "acme/web#21" });
  let pending = { jobId: null };
  const fleet = fakeFleet({ records: { "gh-park2": parked }, jobs: { "gh-park2": { found: true, state: "completed", continuesAs: null } }, pending: () => pending });
  let checks = 0;
  let check = { ok: true };
  fleet.parkedAnswerCheck = async () => ((checks += 1), check);
  let t = T0;
  const now = () => t;
  const tick = async (rec = parked) => {
    const facts = await chatFactsOf(fleet, "gh-park2", rec, { searchNewer: "parked", now });
    return { facts, check: await parkedAnswerCheckOf(fleet, "gh-park2", rec, { now, lookup: { live: true } }) };
  };
  for (let i = 0; i < 5; i += 1) {
    const got = await tick();
    assert.equal(got.facts.mode, "reply");
    assert.deepEqual(got.check, { ok: true });
    t += 2_000; // the run page's own refresh
  }
  assert.equal(fleet.calls.pending.length, 1, "one queue scan for five ticks");
  assert.equal(checks, 1, "one planner check for five ticks");
  t = T0 + PARK_CHECK_CACHE_MS;
  await tick();
  assert.equal(fleet.calls.pending.length, 2, "scanned again once the window passed");
  assert.equal(checks, 2);
  await tick({ ...parked, endedAt: iso(T0 - 1000) });
  assert.equal(fleet.calls.pending.length, 3, "a different record reads afresh");
  assert.equal(checks, 3);
  // An unreadable scan or check is kept for the short floor from when it came (issue #1073), never the window: a Valkey
  // that is failing is asked once per floor and never once per tick (issue #737), and the page reads whole again within
  // the floor of Valkey answering, where it said the check could not be read for the rest of the window.
  assert.ok(FAILED_READ_KEEP_MS < PARK_CHECK_CACHE_MS && FAILED_READ_KEEP_MS > 2_000, "a floor longer than a tick and shorter than the window");
  t += PARK_CHECK_CACHE_MS;
  pending = { unreachable: true };
  check = { unreachable: true };
  const unread = await tick();
  assert.deepEqual(unread.check, { unreachable: true });
  t += 2_000;
  assert.deepEqual((await tick()).check, { unreachable: true }, "the same unreadable answer, reused inside the floor");
  assert.equal(fleet.calls.pending.length, 4);
  assert.equal(checks, 4);
  pending = { jobId: null };
  check = { ok: true };
  t += FAILED_READ_KEEP_MS - 2_000;
  assert.deepEqual((await tick()).check, { ok: true }, "read again once the floor passed, inside the window");
  assert.equal(fleet.calls.pending.length, 5);
  assert.equal(checks, 5);
  // A planner's refusal is kept for the floor too (issue #1073): "the triggers file does not load" is an operator's to
  // fix, and the fix was said under a Live pill only when the window ended.
  t += PARK_CHECK_CACHE_MS;
  check = { refusal: "the triggers file does not load" };
  assert.deepEqual((await tick()).check, { refusal: "the triggers file does not load" });
  check = { ok: true };
  t += FAILED_READ_KEEP_MS - 1;
  assert.deepEqual((await tick()).check, { refusal: "the triggers file does not load" }, "kept inside the floor");
  t += 1;
  assert.deepEqual((await tick()).check, { ok: true }, "the fix, read once the floor passed");
  assert.equal(checks, 7);
  assert.equal(fleet.calls.pending.length, 6, "the scan that answered is kept for its window meanwhile");
  // `/api/run` scans afresh every time.
  await chatFactsOf(fleet, "gh-park2", parked, { now });
  await chatFactsOf(fleet, "gh-park2", parked, { now });
  assert.equal(fleet.calls.pending.length, 8);
});

test("the run page's loader reads a park's planner check through the cache: five 2 s refreshes read it once (review round 2)", async () => {
  const { loadPageData } = await import("../src/console/pages.mjs");
  const parked = record("gh-park6", { reason: "awaiting-input", target: "acme/web#24" });
  const fleet = fakeFleet({ records: { "gh-park6": parked }, jobs: { "gh-park6": { found: true, state: "completed", continuesAs: null } }, pending: { jobId: null } });
  let checks = 0;
  fleet.parkedAnswerCheck = async () => ((checks += 1), { ok: true });
  for (let i = 0; i < 5; i += 1) {
    const data = await loadPageData("run", { id: "gh-park6" }, { fleet, now: T0 + i * 2_000 });
    assert.equal(data.chat.mode, "reply");
    assert.deepEqual(data.chatAnswer, { ok: true });
  }
  assert.equal(checks, 1, "one planner check");
  assert.equal(fleet.calls.pending.length, 1, "one queue scan");
});

test("chatFactsOf: once the answer seen running is gone, the cached newer-run search is made again, so an answered park is never offered a reply for the rest of NEWER_CACHE_MS (review round 2)", async () => {
  const parked = record("gh-park3", { reason: "awaiting-input", target: "acme/web#22", endedAt: iso(T0 - 300_000) });
  const history = [parked];
  let pending = { jobId: "gh-ans3" };
  const fleet = fakeFleet({ records: { "gh-park3": parked }, runs: history, jobs: { "gh-park3": { found: true, state: "completed", continuesAs: null } }, pending: () => pending });
  let t = T0;
  const now = () => t;
  const first = await chatFactsOf(fleet, "gh-park3", parked, { searchNewer: "parked", now });
  assert.deepEqual([first.state, first.mode, first.answeringJobId], ["answered", null, "gh-ans3"]);
  assert.equal(fleet.calls.runsPage.length, 1);
  // The answer run ends: its record is written and the job leaves the queue, inside the newer-run search's window.
  history.unshift(record("gh-ans3", { target: "acme/web#22", endedAt: iso(T0 + 5_000) }));
  pending = { jobId: null };
  t = T0 + PARK_CHECK_CACHE_MS;
  assert.ok(t - T0 < NEWER_CACHE_MS, "still inside the cached newer-run answer's window");
  const after = await chatFactsOf(fleet, "gh-park3", parked, { searchNewer: "parked", now });
  assert.deepEqual([after.state, after.mode, after.says, after.newer.jobId], ["answered", null, CHAT_REFUSALS.answered, "gh-ans3"]);
  assert.equal(fleet.calls.runsPage.length, 2, "the newer-run search was made again");
  // A park that never saw an answer keeps its cached search: nothing is re-read without cause.
  const quiet = record("gh-park4", { reason: "awaiting-input", target: "acme/web#23" });
  const calm = fakeFleet({ records: { "gh-park4": quiet }, jobs: { "gh-park4": { found: true, state: "completed", continuesAs: null } }, pending: { jobId: null } });
  t = T0;
  await chatFactsOf(calm, "gh-park4", quiet, { searchNewer: "parked", now });
  t = T0 + PARK_CHECK_CACHE_MS;
  assert.equal((await chatFactsOf(calm, "gh-park4", quiet, { searchNewer: "parked", now })).mode, "reply");
  assert.equal(calm.calls.runsPage.length, 1);
});

test("the Chat panel and the open task draw an answer form for exactly the same pending scans, and say the same sentence when they refuse (review round 2)", async () => {
  const parked = record("gh-park5", { reason: "awaiting-input", target: "acme/web#12" });
  const scans = [{ jobId: "gh-77" }, { jobId: null }, { unknown: true, tooMany: false }, { unknown: true, tooMany: true }, { unreachable: true }];
  for (const scan of scans) {
    const fleet = fakeFleet({ records: { "gh-park5": parked }, jobs: { "gh-park5": { found: true, state: "completed", continuesAs: null } }, pending: scan });
    const chat = await chatFactsOf(fleet, "gh-park5", parked, { now: () => T0 });
    const panel = String(runChat({ role: "operator", readOnly: false, env: {}, now: T0, query: { id: "gh-park5" }, data: { chat, run: { record: parked }, chatAnswer: { ok: true } } }));
    const inbox = openRequest([{ target: "acme/web#12", kind: "github", jobId: "gh-park5", parkedAt: T0, ageMs: 0, chainCount: 1, pendingScan: scan }], { now: T0, data: { parkedChecks: { "gh-park5": { ok: true } } } });
    const form = (html) => html.includes('data-action="parked-answer"');
    assert.equal(form(panel), form(inbox), `${JSON.stringify(scan)}: both screens draw the form, or neither`);
    assert.equal(form(panel), scan.jobId === null, `${JSON.stringify(scan)}: only a complete look that found no answer offers one`);
    if (chat.mode === null && chat.answeringJobId === null) assert.ok(inbox.includes(chat.says.replace(/'/g, "&#39;")), `${JSON.stringify(scan)}: the inbox says the panel's sentence`);
    assert.deepEqual(parkedVerdictOf(scan).says, chat.says, "one verdict");
  }
});

test("/api/run?url=: an exact-target scan, so #12 is found past a page of #120s, a long target is not the kind's newest 100, case and zeros are one target (review L14)", { timeout: 20_000 }, async () => {
  const crowd = Array.from({ length: TARGET_RUNS_MAX + 20 }, (_, i) => record(`gh-c${i}`, { target: `acme/web#12${i}`, endedAt: iso(T0 - i * 1000) }));
  const mine = record("gh-mine", { target: "acme/web#12", endedAt: iso(T0 - 9_000_000) });
  const azCrowd = Array.from({ length: TARGET_RUNS_MAX + 5 }, (_, i) => record(`az-c${i}`, { kind: "azure", target: `proj/repo#12${i}`, endedAt: iso(T0 - i * 1000) }));
  const az = record("az-mine", { kind: "azure", target: "Proj/repo#12", endedAt: iso(T0 - 9_000_000) });
  const longRepo = `g/${"s".repeat(70)}/${"t".repeat(70)}/${"u".repeat(70)}/p`; // past the q filter's 200 characters
  const gl = record("gl-long", { kind: "gitlab", target: `${longRepo}#3`, endedAt: iso(T0 - 9_000_000) });
  const glCrowd = Array.from({ length: TARGET_RUNS_MAX + 5 }, (_, i) => record(`gl-c${i}`, { kind: "gitlab", target: `g/p#${i}`, endedAt: iso(T0 - i * 1000) }));
  const runs = [...crowd, ...azCrowd, ...glCrowd, mine, az, gl];
  const fleet = fakeFleet({ records: Object.fromEntries(runs.map((r) => [r.jobId, r])), runs });
  const c = await runConsole(fleet);
  const url = (u) => `/api/run?url=${encodeURIComponent(u)}`;
  assert.equal((await c.get(url("https://github.com/acme/web/issues/12"))).json().run.id, "gh-mine");
  assert.equal((await c.get(url("https://github.com/ACME/Web/issues/012"))).json().run.id, "gh-mine", "a repository's case and a number's zeros");
  assert.equal((await c.get(url("https://dev.azure.com/acme/proj/_workitems/edit/12"))).json().run.id, "az-mine", "#12 is not crowded out by #120...");
  const long = await c.get(url(`https://gitlab.example.com/sub/${longRepo}/-/issues/3`));
  assert.equal(long.status, 200, long.text);
  assert.equal(long.json().run.id, "gl-long");
  for (const call of fleet.calls.runsPage) assert.equal(call.filter.q, undefined, "never the substring filter");
  // A scan that stopped at its bound without a match says how far it looked.
  const bounded = fakeFleet({ runs: [], page: { truncated: true, next: T0 - 1 } });
  const nb = await (await runConsole(bounded)).get(url("https://github.com/acme/web/issues/5"));
  assert.equal(nb.status, 404);
  assert.match(nb.json().error, /among the newest \d+ runs this lookup searches/);
  // A history whose mirror or logs could not be read is a 503, not "no run".
  for (const page of [{ unreachable: "the logs directory could not be read" }, { mirror: "unreachable: timed out" }]) {
    const res = await (await runConsole(fakeFleet({ runs: [mine], page }))).get(url("https://github.com/acme/web/issues/12"));
    assert.equal(res.status, 503, JSON.stringify(page));
  }
});

test("/api/run: a parked record's newer-run search that stopped before the record's own instant is unknown, never \"no later run\" (review L14)", { timeout: 20_000 }, async () => {
  const parked = record("gh-park", { reason: "awaiting-input", target: "acme/web#20", endedAt: iso(T0 - 9_000_000) });
  const c = await runConsole(fakeFleet({ records: { "gh-park": parked }, runs: [], page: { truncated: true, next: T0 - 1000 } }));
  const d = (await c.get("/api/run?id=gh-park")).json();
  assert.deepEqual([d.state, d.mode, d.says], ["unknown", null, CHAT_REFUSALS.parkedUnknown]);
  const reached = await runConsole(fakeFleet({ records: { "gh-park": parked }, runs: [], page: { truncated: true, next: T0 - 10_000_000 } }));
  assert.equal((await reached.get("/api/run?id=gh-park")).json().mode, "reply", "a scan that reached past the record saw every later run");
});

test("resolveRunChat (the one resolution /api/run and /dispatch chat share): the document AND the full record the fleet read, by id or by link; the record never in the document (#647 part 2 review)", async () => {
  const rec = record("gh-full");
  const fleet = fakeFleet({ records: { "gh-full": rec } });
  const byId = await resolveRunChat(fleet, { id: "gh-full" });
  assert.equal(byId.id, "gh-full");
  assert.equal(byId.record, rec, "the full record, for the panel's fork on this host");
  assert.equal(byId.doc.run.id, "gh-full");
  assert.ok(!JSON.stringify(byId.doc).includes(CANARY), "the document stays free of the record's free text");
  const byUrl = await resolveRunChat(fleet, { url: "https://github.com/acme/web/issues/12" });
  assert.equal(byUrl.id, "gh-full");
  assert.equal(byUrl.record, rec);
  const direct = await runDocument(fleet, "gh-full");
  assert.equal(direct.record, rec);
  const missing = await resolveRunChat(fleet, { id: "nope" });
  assert.equal(missing.status, 404);
  assert.equal(missing.doc, undefined);
});

test("a request retries an unreadable planner answer cached by a live load; live loads still share it (#747)", async () => {
  let calls = 0;
  const fleet = { parkedAnswerCheck: async () => (++calls === 1 ? { unreachable: true } : { ok: true }) };
  const parked = record("gh-refresh", { reason: "awaiting-input" });
  const options = { now: () => T0, lookup: { live: true } };
  assert.deepEqual(await parkedAnswerCheckOf(fleet, "gh-refresh", parked, options), { unreachable: true });
  assert.deepEqual(await parkedAnswerCheckOf(fleet, "gh-refresh", parked, options), { unreachable: true });
  assert.equal(calls, 1);
  assert.deepEqual(await parkedAnswerCheckOf(fleet, "gh-refresh", parked, { now: () => T0, lookup: { asked: 0 } }), { ok: true });
  assert.equal(calls, 2, "a request never reuses an answer made from an unreadable queue set");
});

test("finished saved sessions search for later turns with the same bounded cache as parked runs (#747)", async () => {
  const finished = record("gh-fork", { target: "acme/web#80", session: { resumed: false, reason: "absent", transcriptBytes: 20 } });
  const fleet = fakeFleet({ records: { "gh-fork": finished, "gh-new": record("gh-new", { target: finished.target, endedAt: iso(T0 + 1000) }) }, jobs: { "gh-fork": { found: true, state: "completed", continuesAs: null } } });
  const options = { searchNewer: "saved", now: () => T0 };
  const first = await chatFactsOf(fleet, "gh-fork", finished, options);
  assert.equal(first.mode, "fork");
  assert.equal(first.newer.jobId, "gh-new");
  await chatFactsOf(fleet, "gh-fork", finished, options);
  assert.equal(fleet.calls.runsPage.length, 1);
  await chatFactsOf(fleet, "gh-fork", { ...finished, session: null }, options);
  assert.equal(fleet.calls.runsPage.length, 1, "no saved session needs no fork warning lookup");
});

test("a fresh session may be saved, while explicit save failures never offer continuation lookup (#747)", async () => {
  const { sessionSavedOf } = await import("../src/console/run-api.mjs");
  const { SESSION_NOT_SAVED } = await import("@edgehero/pi-dispatch/record-reason");
  const { SESSION_REASON_TEXT } = await import("@edgehero/pi-dispatch/reason-catalog");
  for (const reason of ["absent", "expired", "resumed", "venue-changed"]) assert.equal(sessionSavedOf({ session: { reason } }), true, reason);
  for (const reason of SESSION_NOT_SAVED) {
    assert.ok(Object.hasOwn(SESSION_REASON_TEXT, reason), "the reason remains part of the worker's catalog");
    assert.equal(sessionSavedOf({ session: { reason } }), false, reason);
  }
  assert.equal(sessionSavedOf({ session: null }), false);
});

test("runDocument and safeRunOf keep only closed failover facts (#716)", async () => {
  const { MODEL_WHY, PROVIDER_FAILURE_KINDS } = await import("@edgehero/pi-dispatch/model-failover-protocol");
  for (const modelWhy of MODEL_WHY) {
    for (const kind of PROVIDER_FAILURE_KINDS) {
      const raw = record("gh-model", { modelWhy, providerFailure: { kind, resetAt: T0 + 60_000, message: CANARY, headers: { secret: CANARY } } });
      const out = await runDocument(fakeFleet({ records: { "gh-model": raw } }), "gh-model");
      assert.ok(out.doc);
      assert.equal(out.doc.run.modelWhy, modelWhy);
      assert.deepEqual(out.doc.run.providerFailure, { kind, resetAt: T0 + 60_000 });
      assert.equal(JSON.stringify(out.doc).includes(CANARY), false);
    }
  }
  for (const providerFailure of [null, "rate-limited", { kind: CANARY }, { kind: "rate-limited", resetAt: -1 }, { kind: "quota-exhausted", resetAt: "soon" }, { kind: "overloaded", resetAt: Infinity }]) {
    const out = safeRunOf("gh-bad", { modelWhy: CANARY, providerFailure });
    assert.equal(out.modelWhy, undefined);
    assert.equal(out.providerFailure, undefined);
    assert.equal(JSON.stringify(out).includes(CANARY), false);
  }
});


test("watch kind is reporting-only and needs its bounded watch target", () => {
  const safe = safeRunOf("watch-1", { kind: "watch", target: "watch:shop-5xx", triggerType: "watch" });
  assert.equal(safe.kind, "watch");
  assert.equal(safe.target, "watch:shop-5xx");
  assert.equal(safe.repo, null, "a watch rule is not a forge repository");
  for (const target of ["acme/shop#1", "watch:bad rule", "watch:" + "a".repeat(65), "watch:_bad"]) {
    const bad = safeRunOf("watch-1", { kind: "watch", target });
    assert.equal(bad.kind, null, target);
    assert.equal(bad.target, null, target);
  }
});

test("issue #998: /api/run carries where the main credential came from, rebuilt by the worker's rule, and an agent's copy keeps the word alone", () => {
  const declared = record("gh-1", { mainCredential: { source: "run-secret", variable: "OPENAI_API_KEY", value: "sk-private" } });
  assert.deepEqual(safeRunOf("gh-1", declared).mainCredential, { source: "run-secret", variable: "OPENAI_API_KEY" });
  assert.deepEqual(safeRunOf("gh-1", record("gh-1", { mainCredential: { source: "subscription" } })).mainCredential, { source: "subscription" });
  for (const mainCredential of [undefined, { source: "vault" }, "host-env"]) assert.equal(Object.hasOwn(safeRunOf("gh-1", record("gh-1", { mainCredential })), "mainCredential"), false, JSON.stringify(mainCredential));
  // The model-facing projection of the same answer: the word, never which variable.
  assert.deepEqual(agentReadProjection({ run: safeRunOf("gh-1", declared) }).run.mainCredential, { source: "run-secret" });
  assert.equal(JSON.stringify(agentReadProjection(safeRunOf("gh-1", declared))).includes("OPENAI_API_KEY"), false);
  // Raw records an agent's state document carries (its runs page) are rebuilt by the same closed list, not by shape alone.
  assert.deepEqual(agentReadProjection({ runs: [{ jobId: "gh-1", mainCredential: { source: "run-secret", variable: "OPENAI_API_KEY" } }, { jobId: "gh-2", mainCredential: { source: "made-up" } }] }).runs, [{ jobId: "gh-1", mainCredential: { source: "run-secret" } }, { jobId: "gh-2" }]);
});

test("issue #917: a park that names a question is answered by its record, never by a later run; an unreadable store leaves it unknown; /api/run names the question", async () => {
  const QID = "a".repeat(64);
  const parked = record("gh-q", { reason: "awaiting-input", target: "acme/web#22", question: { id: QID, generation: 1, role: "ask", mode: "resume", cue: "input" } });
  const later = record("gh-later", { target: "acme/web#22", endedAt: iso(T0 + 60_000) });
  const withQuestion = (answer) => ({ ...fakeFleet({ records: { "gh-q": parked, "gh-later": later }, runs: [later, parked], jobs: { "gh-q": { found: true, state: "completed", continuesAs: null } } }), question: async () => answer });
  const open = await chatFactsOf(withQuestion({ question: { id: QID, state: "open", mode: "resume", cue: "input", options: "free-text", generation: 1, askCount: 1 } }), "gh-q", parked);
  assert.equal(open.mode, "reply", "a later run on the item does not answer a question with an open record");
  const done = await chatFactsOf(withQuestion({ question: { id: QID, state: "claimed", mode: "resume", cue: "input", options: "free-text", generation: 1, askCount: 1, answer: { continuation: "gh-later" } } }), "gh-q", parked);
  assert.notEqual(done.mode, "reply");
  assert.equal(done.newer.jobId, "gh-later");
  const unknown = await chatFactsOf(withQuestion({ unreachable: true }), "gh-q", parked);
  assert.notEqual(unknown.mode, "reply", "an unreadable store never offers a reply on a guess");
  const c = await runConsole(withQuestion({ question: { id: QID, state: "open", mode: "resume", cue: "input", options: "free-text", generation: 1, askCount: 1 } }));
  assert.deepEqual((await c.get("/api/run?id=gh-q")).json().question, { id: QID, role: "ask", mode: "resume", cue: "input", options: "free-text", state: "open", generation: 1, askCount: 1 });
  // Asked again by a later run of the chain: this run's ask is no longer the open one, on the API (and so in the
  // terminal chat and an agent's read) as on the run page.
  const again = await runConsole(withQuestion({ question: { id: QID, state: "open", mode: "resume", cue: "input", options: "free-text", generation: 2, askCount: 1, runs: ["gh-later", "gh-q"] } }));
  assert.equal((await again.get("/api/run?id=gh-q")).json().question.state, "asked-again");
  // Issue #1165: a choice question's keys ride the run API, so the terminal's reply view names what `/choose` takes; its
  // labels never do, even where the read handed them over.
  const choice = await runConsole(withQuestion({ question: { id: QID, state: "open", mode: "resume", cue: "decision", options: "choice", choiceKeys: ["fix", "skip"], choices: [{ key: "fix", label: "Fix it now" }, { key: "skip", label: "Leave it" }], generation: 1, askCount: 1 } }));
  const said = (await choice.get("/api/run?id=gh-q")).json().question;
  assert.deepEqual(said, { id: QID, role: "ask", mode: "resume", cue: "decision", options: "choice", choiceKeys: ["fix", "skip"], state: "open", generation: 1, askCount: 1 });
});

test("#1201: /api/run carries the run's tool log to an operator alone; a viewer and an agent read none of it", async () => {
  const r = record("gh-tool-log");
  const fleet = fakeFleet({ records: { [r.jobId]: r } });
  const calls = [{ tool: "bash", line: "npm test", error: `FAIL ${CANARY}`, at: T0 }];
  fleet.toolLog = async (id) => (id === r.jobId ? { failed: 3, calls } : { absent: true });
  const c = await runConsole(fleet);
  const op = await c.get(`/api/run?id=${r.jobId}`, c.op);
  assert.equal(op.status, 200, op.text);
  assert.deepEqual(op.json().toolLog, { failed: 3, calls, skills: [], skillsReported: false, continues: false });
  for (const cookie of [c.viewer, c.agent]) {
    const res = await c.get(`/api/run?id=${r.jobId}`, cookie);
    assert.equal(res.status, 200, res.text);
    assert.equal(Object.hasOwn(res.json(), "toolLog"), false);
    assert.ok(!res.text.includes(CANARY) && !res.text.includes("npm test"), "no word of a failed call");
  }
  fleet.toolLog = async () => ({ absent: true });
  assert.deepEqual((await c.get(`/api/run?id=${r.jobId}`, c.op)).json().toolLog, { failed: 0, calls: [], skills: [], skillsReported: false, continues: false }, "a key that keeps none");
  fleet.toolLog = async () => ({ failed: 0, calls: [], skills: [{ name: "fix", tier: "repository", count: 2 }], skillsReported: true });
  assert.deepEqual((await c.get(`/api/run?id=${r.jobId}`, c.op)).json().toolLog.skills, [{ name: "fix", tier: "repository", count: 2 }], "and the skills it used");
  fleet.toolLog = async (_id, rec) => (rec?.jobId === r.jobId ? { continues: true } : { absent: true });
  assert.equal((await c.get(`/api/run?id=${r.jobId}`, c.op)).json().toolLog.continues, true, "read with the run's record; a run that went on says so");
  fleet.toolLog = async () => ({ unreachable: "down" });
  assert.equal((await c.get(`/api/run?id=${r.jobId}`, c.op)).json().toolLog, null, "a log that could not be read is null, never none");
  fleet.toolLog = async () => { throw new Error("boom"); };
  assert.equal((await c.get(`/api/run?id=${r.jobId}`, c.op)).json().toolLog, null);
});

test("#1308: /api/run says what became of the run's work in the same words for an operator, a viewer and an agent, and unread is never none", async () => {
  const at = iso(T0);
  const sha = (c) => c.repeat(40);
  const checks = { state: "failed", passed: 3, failed: 1, pending: 0, at };
  const stored = {
    v: 1, runId: "gh-outcome", repo: "github:acme/web", kind: "github", branch: "issue", endedAt: iso(T0 - 300_000), before: null, head: sha("a"), change: "pushed", pullRequest: 40, openedAt: at, checks, checksEditable: true,
    review: "approve", delivery: "moved", mergedAt: at, mergeSeenAt: at, mergeCommit: sha("c"), mergedBy: "other", firstPass: false, after: "reverted", afterChecks: { ...checks, state: "none" }, revertedAt: at, requests: 11, looks: [{ step: "look-0", at, read: true }, { step: "after-7d", at, read: false }],
  };
  const { v: _v, runId: _id, repo: _repo, kind: _kind, ...expected } = stored;
  const fleet = fakeFleet({ records: { "gh-outcome": record("gh-outcome"), "gh-1": record("gh-1") } });
  fleet.outcome = { run: async (id) => (id === "gh-outcome" ? { record: { ...stored, title: CANARY } } : { record: null }) };
  const c = await runConsole(fleet);
  for (const cookie of [c.op, c.viewer, c.agent]) {
    const res = await c.get("/api/run?id=gh-outcome", cookie);
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json().outcome, expected);
    assert.ok(!res.text.includes(CANARY));
    assert.equal((await c.get("/api/run?id=gh-1", cookie)).json().outcome, null, "a run nobody followed");
  }
  for (const [answer, says] of [[{ unread: true }, { unread: true }], [{ newer: true }, { newer: true }], [{ record: { ...stored, delivery: CANARY } }, { unread: true }], [undefined, { unread: true }]]) {
    fleet.outcome = { run: async () => answer };
    for (const cookie of [c.op, c.viewer, c.agent]) assert.deepEqual((await c.get("/api/run?id=gh-outcome", cookie)).json().outcome, says);
  }
  fleet.outcome = { run: async () => { throw new Error("boom"); } };
  assert.deepEqual((await c.get("/api/run?id=gh-outcome")).json().outcome, { unread: true });
});

test("#1308: the console's own reader answers a run's outcome record, a newer one as newer and a silent Valkey as unread", async () => {
  const bodies = new Map([["outcome:run:next", JSON.stringify({ v: 2, runId: "next" })]]);
  const service = makeOutcomeService({ redis: { get: async (key) => { if (key.endsWith("down")) throw new Error("down"); return bodies.get(key) ?? null; } } });
  assert.deepEqual(await service.run("next"), { newer: true });
  assert.deepEqual(await service.run("gone"), { record: null });
  assert.deepEqual(await service.run("down"), { unread: true });
});
