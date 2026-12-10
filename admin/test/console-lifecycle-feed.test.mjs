import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, test } from "node:test";
import { RECEIVER_DROP_REASONS } from "@edgehero/pi-dispatch/lifecycle-feed";
import { operatorLifecycleFeed, parseLifecycleQuery } from "../src/console/lifecycle-api.mjs";
import { createConsoleServer, lookupRoute } from "../src/console/server.mjs";
import * as sessionsModule from "../src/console/sessions.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// `GET /api/lifecycle-feed` (issue #1136, `INT-JOB-LIFECYCLE-FEED`): this host's job lifecycle feed after a cursor, over
// a real node:http server and the real session store, the feed a temporary logs folder. Who may read it (a viewer, an
// agent through the agent projection, no one signed out), the query rules (a malformed cursor and a bad limit are 400s,
// never the start), the limit, and that every line keeps every field for each role. No Valkey, an injected clock.

const T0 = Date.UTC(2026, 10, 29, 12, 0, 0);
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const OP_TOKEN = `pdc_${"o".repeat(43)}`;
const VIEW_TOKEN = `pdc_${"v".repeat(43)}`;
const AGENT_TOKEN = `pdc_${"a".repeat(43)}`;

const servers = [];
after(async () => {
  for (const s of servers) {
    s.closeAllConnections?.();
    await new Promise((resolve) => s.close(resolve));
  }
});

/** The feed's lines as the writer writes them, every event once, a recovery's line and a removal's among them. */
const ITEM = { repo: "github:acme/web", type: "issue", number: 7 };
const LINES = [
  { v: 1, ts: "2026-11-29T10:00:00.000Z", event: "admitted", writer: "receiver", host: "edge", jobId: "gh-d1", kind: "github", trigger: 2, target: ITEM },
  { v: 1, ts: "2026-11-29T10:00:01.000Z", event: "deduplicated", writer: "receiver", host: "edge", survivingJobId: "gh-d1", windowEndsAt: "2026-11-29T10:10:00.000Z", trigger: 2, target: ITEM },
  { v: 1, ts: "2026-11-29T10:00:02.000Z", event: "dropped", writer: "poller", host: "edge", reason: RECEIVER_DROP_REASONS[0], forge: "github", target: { repo: "github:acme/web", type: "pull_request", number: 8 } },
  { v: 1, ts: "2026-11-29T10:00:03.000Z", event: "admitted", writer: "worker", host: "mini2", jobId: "repeat:.nightly:1", kind: "local", trigger: ".nightly", target: { folder: "/srv/app" } },
  { v: 1, ts: "2026-11-29T10:00:04.000Z", event: "deferred", writer: "worker", host: "mini2", jobId: "repeat:.nightly:1", recoveryOf: null, until: "2026-11-29T10:05:00.000Z", why: "host-budget", lock: null, holder: null, trigger: ".nightly", target: { folder: "/srv/app" } },
  { v: 1, ts: "2026-11-29T10:05:00.000Z", event: "started", writer: "worker", host: "mini2", jobId: "repeat:.nightly:1", recoveryOf: null, venue: "local", attempt: 1, trigger: ".nightly", target: { folder: "/srv/app" } },
  { v: 1, ts: "2026-11-29T10:06:00.000Z", event: "parked", writer: "worker", host: "mini2", jobId: "gh-d1", recoveryOf: null, trigger: 2, target: ITEM },
  { v: 1, ts: "2026-11-29T10:07:00.000Z", event: "ended", writer: "worker", host: "mini2", jobId: "repeat:.nightly:1", recoveryOf: null, outcome: "policy", reason: "dollar-cap", budgetReservedMicros: 500000, costMicros: 1234, settledMicros: 500000, trigger: ".nightly", target: { folder: "/srv/app" } },
  { v: 1, ts: "2026-11-29T10:08:00.000Z", event: "started", writer: "worker", host: "mini2", jobId: "gh-d1.r1", recoveryOf: "gh-d1", venue: "local", attempt: 1, trigger: 2, target: ITEM },
  { v: 1, ts: "2026-11-29T10:09:00.000Z", event: "ended", writer: "console", host: "mini2", jobId: "local-0123456789abcdef", recoveryOf: null, outcome: "removed", reason: null, budgetReservedMicros: null, costMicros: null, settledMicros: null, trigger: null, target: { folder: "/srv/app" } },
];

async function feedConsole({ lines = LINES, logsDir = tempDir("pi-console-lifecycle-") } = {}) {
  mkdirSync(join(logsDir, "lifecycle"), { recursive: true });
  writeFileSync(join(logsDir, "lifecycle", "2026-11-29.jsonl"), lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  const now = () => T0;
  const file = {
    version: 1,
    generation: 0,
    tokens: [
      { name: "alice", role: "operator", sha256: sha256(OP_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
      { name: "vic", role: "viewer", sha256: sha256(VIEW_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
      { name: "automation", role: "agent", sha256: sha256(AGENT_TOKEN), createdAt: "2026-10-01T00:00:00.000Z" },
    ],
  };
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly: false, maxMs: 12 * 3600_000, logsDir },
    now,
    audit: { append: (row) => row },
    sessions: sessionsModule.makeSessionStore({ now }),
    cookies: sessionsModule,
    tickets: { issue: () => ({ ticket: "t" }), redeem: () => ({ refusal: "no" }) },
    readTokens: () => ({ file }),
    findToken: (f, presented) => f.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }),
    writePauseWindows: () => ({ ok: true }),
    pageDeps: { env: {}, now },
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
  const get = (path, cookie) => send({ path, headers: cookie ? { cookie } : {} });
  return { send, get, login };
}

test("the route is a viewer's GET, declared once", () => {
  const found = lookupRoute("GET", "/api/lifecycle-feed")?.route;
  assert.deepEqual([found?.auth, found?.write], ["viewer", false]);
  assert.deepEqual(lookupRoute("POST", "/api/lifecycle-feed"), { allow: ["GET", "HEAD"] });
});

test("signed out it is a 401; an operator, a viewer and an agent read the lines, every field kept, an agent's folder by its last part and no forge", async () => {
  const c = await feedConsole();
  assert.equal((await c.get("/api/lifecycle-feed")).status, 401);
  const op = await c.get("/api/lifecycle-feed", await c.login(OP_TOKEN));
  const viewer = await c.get("/api/lifecycle-feed", await c.login(VIEW_TOKEN));
  const agent = await c.get("/api/lifecycle-feed", await c.login(AGENT_TOKEN));
  for (const res of [op, viewer, agent]) assert.equal(res.status, 200, res.text);
  assert.deepEqual(op.json().lines, LINES);
  assert.deepEqual(viewer.json(), op.json(), "a viewer reads what an operator reads: ids and codes only");
  assert.match(op.json().next, /^2026-11-29:\d+$/);
  // The agent projection keeps every field of every event (a recovery's run id and a cron id with a leading dot
  // included), a local folder by its last part, and withholds a drop's forge always, as it withholds a trigger's
  // everywhere.
  const shownToAgent = LINES.map(({ forge, ...l }) => (l.target?.folder ? { ...l, target: { folder: "app" } } : l));
  assert.deepEqual(agent.json(), { lines: shownToAgent, next: op.json().next });
  assert.equal(agent.json().lines.find((l) => l.jobId === "gh-d1.r1").recoveryOf, "gh-d1");
  assert.deepEqual(Object.keys(agent.json().lines.find((l) => l.jobId === "gh-d1.r1")), Object.keys(LINES.find((l) => l.jobId === "gh-d1.r1")), "in the line's own key order");
});

test("a read after the cursor returns only the lines since, and limit bounds a page", async () => {
  const c = await feedConsole();
  const cookie = await c.login(VIEW_TOKEN);
  const page = (await c.get("/api/lifecycle-feed?limit=3", cookie)).json();
  assert.deepEqual(page.lines.map((l) => l.event), ["admitted", "deduplicated", "dropped"]);
  const rest = (await c.get(`/api/lifecycle-feed?after=${encodeURIComponent(page.next)}`, cookie)).json();
  assert.deepEqual(rest.lines, LINES.slice(3));
  const none = (await c.get(`/api/lifecycle-feed?after=${encodeURIComponent(rest.next)}&limit=500`, cookie)).json();
  assert.deepEqual(none, { lines: [], next: rest.next });
  // A well-formed cursor no read handed out is no malformed one: past the end of a day it answers no lines, and a day
  // with no file yet answers no lines either, each a 200.
  const past = await c.get(`/api/lifecycle-feed?after=${encodeURIComponent("2026-11-29:99999999")}`, cookie);
  assert.equal(past.status, 200);
  assert.deepEqual(past.json().lines, []);
  const later = await c.get(`/api/lifecycle-feed?after=${encodeURIComponent("2099-01-01:0")}`, cookie);
  assert.deepEqual([later.status, later.json()], [200, { lines: [], next: "2099-01-01:0" }]);
});

test("operatorLifecycleFeed writes as its surface, into the logs folder, under this host's worker name; off or unreadable, none", () => {
  const logsDir = tempDir("pi-console-lifecycle-writer-");
  const feed = operatorLifecycleFeed({ logsDir, env: { PI_WORKER_NAME: "mini2" }, writer: "console", now: () => T0 });
  assert.equal(feed.write("ended", { jobId: "local-1", outcome: "removed" }), true);
  const line = JSON.parse(readFileSync(join(logsDir, "lifecycle", "2026-11-29.jsonl"), "utf8"));
  assert.deepEqual([line.writer, line.host, line.jobId, line.outcome], ["console", "mini2", "local-1", "removed"]);
  assert.equal(operatorLifecycleFeed({ logsDir, env: { PI_LIFECYCLE_FEED: "0" }, writer: "panel" }), null);
  assert.equal(operatorLifecycleFeed({ logsDir, env: { PI_LIFECYCLE_FEED: "maybe" }, writer: "panel" }), null, "a switch the worker refuses writes nothing and refuses nothing");
  assert.equal(operatorLifecycleFeed({ logsDir, env: { PI_WORKER_NAME: "not a name" }, writer: "panel" }), null);
  assert.equal(operatorLifecycleFeed({ logsDir: "", env: {}, writer: "panel" }), null);
  assert.equal(operatorLifecycleFeed({ logsDir, env: {}, writer: "admin" }), null, "a writer the feed does not know is no feed");
});

test("a malformed cursor, a limit outside 1 to 500, an unknown or repeated parameter are each a 400, never read as the start", async () => {
  const c = await feedConsole();
  const cookie = await c.login(VIEW_TOKEN);
  for (const query of ["after=", "after=yesterday", "after=2026-11-29", "after=2026-02-30%3A0", "after=2026-11-29%3A-1", "limit=0", "limit=501", "limit=ten", "limit=01", "limit=3&limit=4", "after=2026-11-29%3A0&after=2026-11-29%3A0", "since=2026-11-29%3A0", "cursor=x"]) {
    const res = await c.get(`/api/lifecycle-feed?${query}`, cookie);
    assert.equal(res.status, 400, query);
    assert.ok(!("lines" in res.json()), `${query}: no lines`);
  }
  assert.deepEqual(parseLifecycleQuery(new URLSearchParams("")), { after: null, limit: 500 });
  assert.deepEqual(parseLifecycleQuery(new URLSearchParams("after=2026-11-29%3A12&limit=7")), { after: "2026-11-29:12", limit: 7 });
});

test("a feed folder that cannot be read is a 503 naming nothing of it; a console with no lines yet answers an empty page", async () => {
  const empty = await feedConsole({ lines: [] });
  const cookie = await empty.login(VIEW_TOKEN);
  assert.deepEqual((await empty.get("/api/lifecycle-feed", cookie)).json(), { lines: [], next: "2026-11-29:0" });
  const logsDir = tempDir("pi-console-lifecycle-file-");
  const blocked = await feedConsole({ logsDir });
  // A file where the folder should be: the listing fails with ENOTDIR.
  rmSync(join(logsDir, "lifecycle"), { recursive: true, force: true });
  writeFileSync(join(logsDir, "lifecycle"), "not a folder");
  const res = await blocked.get("/api/lifecycle-feed", await blocked.login(VIEW_TOKEN));
  assert.equal(res.status, 503);
  assert.ok(!res.text.includes(logsDir), "the answer names no path");
});
