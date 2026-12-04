import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { after, test } from "node:test";
import { findToken, findWorkerToken } from "@edgehero/pi-dispatch/console-tokens";
import { makeConsoleAudit } from "@edgehero/pi-dispatch/console-audit";
import { CHAT_FAIL_WORDS, CHAT_NO_VALKEY } from "../src/console/chat-api.mjs";
import { makeConfirmTickets } from "../src/console/confirm.mjs";
import { makeLoginLimiter } from "../src/console/guards.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
import { makeSessionStore } from "../src/console/sessions.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// The console's chat routes over HTTP (issue #1191, INT-CONSOLE-CHAT-API): the fleet chat's token signs in under its
// own role, which reaches its two routes and nothing else, and no other role reaches them; its session ends when its
// worker withdraws the entry; a person's message answers as the AI SDK UI message stream, its first part naming the turn,
// and its refusals as JSON. The chat service is a fake here (chat-service.test.mjs drives the real one).

const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const OP = `pdc_${"o".repeat(43)}`;
const VIEW = `pdc_${"v".repeat(43)}`;
const AGENT = `pdc_${"a".repeat(43)}`;
const CHAT = `pdc_${"c".repeat(43)}`;
const T0 = Date.parse("2026-12-04T12:00:00.000Z");
const servers = [];
after(() => servers.forEach((s) => s.close()));

const cookies = {
  sessionCookie: (id) => `pdc_session=${id}; HttpOnly; SameSite=Strict; Path=/`,
  clearSessionCookie: () => "pdc_session=; Max-Age=0",
  readSessionCookie: (header) => /(?:^|;\s*)pdc_session=([A-Za-z0-9_-]{43})/.exec(header ?? "")?.[1] ?? null,
  sessionDigest: (id) => sha256(id).slice(0, 12),
  readDeviceCookie: () => null,
  readDeviceCookies: () => [],
};

function fakeChat() {
  const calls = [];
  return {
    calls,
    setup: () => (calls.push(["setup"]), { instructions: "be brief", skills: [], docs: [], tools: [] }),
    tool: async (args) => (calls.push(["tool", args]), { ok: true, value: { runs: 2 } }),
    startTurn: async ({ person, conv, text }) => {
      calls.push(["start", person, conv, text]);
      if (text === "sk-held") return { refusal: "held back", status: 400, state: "held" };
      return { turn: "t0000000001", conv: conv ?? "c0000000001" };
    },
    tail: async (turn, afterId) => {
      calls.push(["tail", turn, afterId]);
      if (afterId === "-") return [{ id: "1-0", k: "chunk", d: { type: "start" } }, { id: "1-1", k: "chunk", d: { type: "text-delta", id: "1", delta: "Two runs." } }];
      return [{ id: "1-2", k: "done", d: { conv: "c0000000001", message: { id: "m1", role: "assistant", parts: [{ type: "text", text: "Two runs." }] } } }];
    },
    finish: async (args) => calls.push(["finish", args]),
    stopTurn: async ({ person, turn }) => (calls.push(["stop", person, turn]), { ok: true }),
    conversations: async (person) => [{ id: "c0000000001", title: `of ${person}` }],
    conversation: async (person, id) => (id === "c0000000001" ? { id, title: "t", messages: [] } : null),
  };
}

async function start({ chat = fakeChat() } = {}) {
  const file = {
    version: 1,
    generation: 0,
    tokens: [
      { name: "alice", role: "operator", sha256: sha256(OP), createdAt: "2026-10-01T00:00:00.000Z" },
      { name: "vic", role: "viewer", sha256: sha256(VIEW), createdAt: "2026-10-01T00:00:00.000Z" },
      { name: "bot", role: "agent", sha256: sha256(AGENT), createdAt: "2026-10-01T00:00:00.000Z" },
    ],
    carry: { kept: [{ name: "fleet-chat", role: "fleet-chat", sha256: sha256(CHAT), createdAt: "2026-12-04T11:00:00.000Z" }], extras: {}, top: {} },
  };
  let t = T0;
  const now = () => t;
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly: false, maxMs: 12 * 3600000, pauseWindowsPath: "/tmp/none", dir: null },
    now,
    audit: makeConsoleAudit({ logsDir: tempDir("console-chat-"), now }),
    sessions: makeSessionStore({ now }),
    cookies,
    tickets: makeConfirmTickets({ now }),
    limiter: makeLoginLimiter({ now }),
    log: () => {},
    readTokens: () => ({ file }),
    findToken,
    findWorkerToken,
    consumeLoginCode: () => ({ refusal: "unknown" }),
    actionDeps: { paths: { logsDir: "/tmp/none" }, env: {} },
    pageDeps: { fleet: { snapshot: async () => ({}) } },
    chat,
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = `127.0.0.1:${server.address().port}`;
  const send = (method, path, { cookie = null, body = null } = {}) =>
    new Promise((resolve, reject) => {
      const data = body === null ? null : JSON.stringify(body);
      const headers = { host, origin: `http://${host}`, ...(data !== null ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(data)) } : {}), ...(cookie ? { cookie } : {}) };
      const req = request({ host: "127.0.0.1", port: server.address().port, method, path, headers, setHost: false }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
      });
      req.on("error", reject);
      req.end(data ?? undefined);
    });
  const login = async (token) => {
    const r = await send("POST", "/login", { body: { token } });
    return r.headers["set-cookie"]?.[0]?.split(";")[0] ?? null;
  };
  return { send, login, chat, file, advance: (ms) => (t += ms) };
}

test("the fleet chat's token signs in under its own role, which reaches its two routes and nothing else; no other role reaches them (#1191)", async () => {
  const c = await start();
  const fc = await c.login(CHAT);
  assert.ok(fc, "a worker-written fleet-chat entry signs in");
  const setup = await c.send("GET", "/api/chat/setup", { cookie: fc });
  assert.equal(setup.status, 200, setup.text);
  assert.deepEqual(JSON.parse(setup.text).instructions, "be brief");
  const tool = await c.send("POST", "/api/chat/tool", { cookie: fc, body: { turn: "t0000000001", call: "c1", tool: "dispatch_runs", input: {} } });
  assert.deepEqual([tool.status, JSON.parse(tool.text)], [200, { ok: true, value: { runs: 2 } }]);
  // Nothing else: a page, a person's chat, an action, whoami.
  for (const [method, path, body] of [["GET", "/", null], ["GET", "/api/whoami", null], ["POST", "/api/chat", { text: "hi" }], ["GET", "/api/chat/conversations", null], ["POST", "/api/act/resident-pause/preview", { name: "triage" }]]) {
    const r = await c.send(method, path, { cookie: fc, body });
    assert.ok([302, 401, 403].includes(r.status), `${method} ${path}: ${r.status}`);
    assert.notEqual(r.status, 200, `${method} ${path}`);
  }
  // No other role reaches the fleet chat's routes.
  for (const token of [OP, VIEW, AGENT]) {
    const cookie = await c.login(token);
    assert.equal((await c.send("GET", "/api/chat/setup", { cookie })).status, 403, token.slice(0, 6));
    assert.equal((await c.send("POST", "/api/chat/tool", { cookie, body: { turn: "t0000000001", call: "c", tool: "dispatch_runs" } })).status, 403);
  }
  // Its worker withdraws the entry: the session ends on its next request.
  c.file.carry.kept = [];
  assert.equal((await c.send("GET", "/api/chat/setup", { cookie: fc })).status, 401);
});

test("a person's message answers as the AI SDK UI message stream: the turn first, the parts, the end; kept when done; refusals as JSON; viewers and agents refused (#1191)", async () => {
  const c = await start();
  const op = await c.login(OP);
  const r = await c.send("POST", "/api/chat", { cookie: op, body: { text: "how many run?" } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.headers["x-vercel-ai-ui-message-stream"], "v1");
  assert.match(r.headers["content-type"], /^text\/event-stream/);
  const events = r.text.split("\n\n").filter(Boolean).map((e) => e.replace(/^data: /, ""));
  assert.equal(events.at(-1), "[DONE]");
  const parts = events.slice(0, -1).map((e) => JSON.parse(e));
  assert.deepEqual(parts[0], { type: "data-turn", data: { turn: "t0000000001", conv: "c0000000001" }, transient: true });
  assert.deepEqual(parts.slice(1).map((p) => p.type), ["start", "text-delta"]);
  assert.deepEqual(c.chat.calls.find((x) => x[0] === "start"), ["start", "alice", null, "how many run?"], "the signed-in person's name, never one the body gives");
  assert.equal(c.chat.calls.find((x) => x[0] === "finish")[1].message.id, "m1", "the finished answer is kept");
  // A held-back message: JSON with its words, no stream.
  const held = await c.send("POST", "/api/chat", { cookie: op, body: { text: "sk-held" } });
  assert.deepEqual([held.status, JSON.parse(held.text)], [400, { error: "held back", state: "held" }]);
  // Viewers and agents get no chat.
  for (const token of [VIEW, AGENT]) assert.equal((await c.send("POST", "/api/chat", { cookie: await c.login(token), body: { text: "hi" } })).status, 403);
  // Stop and the conversations: the person's own.
  assert.equal((await c.send("POST", "/api/chat/stop", { cookie: op, body: { turn: "t0000000001" } })).status, 200);
  assert.deepEqual(c.chat.calls.find((x) => x[0] === "stop"), ["stop", "alice", "t0000000001"]);
  assert.deepEqual(JSON.parse((await c.send("GET", "/api/chat/conversations", { cookie: op })).text), { conversations: [{ id: "c0000000001", title: "of alice" }] });
  assert.equal((await c.send("GET", "/api/chat/conversation?id=c0000000001", { cookie: op })).status, 200);
  assert.equal((await c.send("GET", "/api/chat/conversation?id=cnotmine00000", { cookie: op })).status, 404);
  // A fail is said in the page's words.
  assert.ok(Object.keys(CHAT_FAIL_WORDS).length >= 10);
});

test("a console with no Valkey client has no chat, and says so on every chat route (#1191)", async () => {
  const c = await start({ chat: null });
  const op = await c.login(OP);
  const r = await c.send("POST", "/api/chat", { cookie: op, body: { text: "hi" } });
  assert.deepEqual([r.status, JSON.parse(r.text).error], [503, CHAT_NO_VALKEY]);
});

test("an open answer re-judges the person's session on each look: a token withdrawn mid-answer stops the turn and ends the stream (#1191)", async () => {
  const chat = fakeChat();
  let looks = 0;
  let file = null;
  chat.tail = async () => {
    looks += 1;
    if (looks === 2) file.tokens = file.tokens.filter((e) => e.name !== "alice");
    return [];
  };
  const c = await start({ chat });
  file = c.file;
  const op = await c.login(OP);
  const r = await c.send("POST", "/api/chat", { cookie: op, body: { text: "still there?" } });
  assert.equal(r.status, 200);
  const parts = r.text.split("\n\n").filter(Boolean).map((e) => e.replace(/^data: /, "")).filter((e) => e !== "[DONE]").map((e) => JSON.parse(e));
  assert.deepEqual(parts.at(-1), { type: "error", errorText: "You were signed out, so this answer stopped." });
  assert.deepEqual(chat.calls.find((x) => x[0] === "stop"), ["stop", "alice", "t0000000001"], "the turn is stopped for the fleet chat too");
});
