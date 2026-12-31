import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { after, test } from "node:test";
import { findToken, findWorkerToken } from "@edgehero/pi-dispatch/console-tokens";
import { makeConsoleAudit } from "@edgehero/pi-dispatch/console-audit";
import { CHAT_FAIL_WORDS, CHAT_NOT_TAKEN, CHAT_NO_VALKEY, CHAT_SIGNED_OUT, CHAT_TOO_LONG } from "../src/console/chat-api.mjs";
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
    timing: { pollMs: 5, pickupMs: 80, stateEveryMs: 20, answerMaxMs: 400 },
    watch: (turn) => (calls.push(["watch", turn]), () => calls.push(["unwatch", turn])),
    state: async () => ({ running: true, state: "running" }),
    endTurn: async (turn) => calls.push(["end", turn]),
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
    finish: async (args) => void calls.push(["finish", args]),
    stopTurn: async ({ person, turn }) => (calls.push(["stop", person, turn]), { ok: true }),
    note: async ({ person, conv, text }) => (calls.push(["note", person, conv, text]), conv === "c0000000001" ? { ok: true } : { refusal: "no conversation of yours has that id", status: 404 }),
    conversations: async (person) => [{ id: "c0000000001", title: `of ${person}` }],
    conversation: async (person, id) => (id === "c0000000001" ? { id, title: "t", messages: [] } : null),
  };
}

async function start({ chat = fakeChat(), residents = null, drawProposedView = null } = {}) {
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
    actionDeps: { paths: { logsDir: "/tmp/none" }, env: {}, ...(residents ? { residents } : {}), ...(drawProposedView ? { drawProposedView } : {}) },
    pageDeps: { fleet: { snapshot: async () => ({}) } },
    chat,
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = `127.0.0.1:${server.address().port}`;
  const send = (method, path, { cookie = null, body = null, extraCookie = "" } = {}) =>
    new Promise((resolve, reject) => {
      const data = body === null ? null : JSON.stringify(body);
      const headers = { host, origin: `http://${host}`, ...(data !== null ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(data)) } : {}), ...(cookie ? { cookie: `${cookie}${extraCookie}` } : {}) };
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
  return { send, login, chat, file, host, server, advance: (ms) => (t += ms) };
}

test("the Assistant's token signs in under its own role, which reaches its two routes and nothing else; no other role reaches them (#1191)", async () => {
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
  // Issue #1219: the fleet chat's stream names no message, and its kept answer names another; the console names both
  // the same, so a card the page confirms carries the key the kept answer gives.
  const { messageMetadata, ...started } = parts[1];
  assert.deepEqual(started, { type: "start", messageId: "mt0000000001" }, "the stream's start carries the console's name for the answer");
  assert.ok(Object.keys(messageMetadata).join() === "at" && Math.abs(Date.now() - messageMetadata.at) < 60_000, "and when it was given, by the console's clock (issue #1364)");
  const kept = c.chat.calls.find((x) => x[0] === "finish")[1].message;
  assert.deepEqual([kept.id, kept.parts], ["mt0000000001", [{ type: "text", text: "Two runs." }]], "the finished answer is kept under the same name");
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
  // The console's note after a card's confirm: the signed-in person's, never one the body names.
  assert.equal((await c.send("POST", "/api/chat/note", { cookie: op, body: { conv: "c0000000001", text: "You confirmed it.", person: "mallory" } })).status, 200);
  assert.deepEqual(c.chat.calls.find((x) => x[0] === "note"), ["note", "alice", "c0000000001", "You confirmed it."]);
  assert.equal((await c.send("POST", "/api/chat/note", { cookie: op, body: { conv: "cnotmine00000", text: "x" } })).status, 404);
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
  assert.deepEqual(parts.at(-1), { type: "error", errorText: CHAT_SIGNED_OUT });
  assert.deepEqual(chat.calls.find((x) => x[0] === "stop"), ["stop", "alice", "t0000000001"], "the turn is stopped for the Assistant too");
});

const partsOf = (text) => text.split("\n\n").filter(Boolean).map((e) => e.replace(/^data: /, "")).filter((e) => e !== "[DONE]").map((e) => JSON.parse(e));
const QUEUED = { id: "1-0", k: "chunk", d: { type: "data-queued", data: { ahead: 0 }, transient: true } };

test("a turn ends for the Assistant too, with the page's words: no relay took it, the Assistant stopped, ten minutes passed; its tool calls end when its answer does (#1191)", async () => {
  // No relay took it: no first part within the pickup time.
  const none = fakeChat();
  none.tail = async () => [];
  const a = await start({ chat: none });
  const r1 = await a.send("POST", "/api/chat", { cookie: await a.login(OP), body: { text: "anyone?" } });
  assert.deepEqual(partsOf(r1.text).at(-1), { type: "error", errorText: CHAT_NOT_TAKEN });
  assert.deepEqual(none.calls.filter((x) => ["stop", "end"].includes(x[0])), [["stop", "alice", "t0000000001"], ["end", "t0000000001"]]);
  // The conversation keeps why no answer came, so a page opened on it later waits for nothing.
  const kept = none.calls.find((x) => x[0] === "finish")?.[1];
  assert.deepEqual([kept?.conv, kept?.message.parts], ["c0000000001", [{ type: "data-console-note", data: { text: `No answer: ${CHAT_NOT_TAKEN}` } }]]);
  // Taken, then the fleet chat stops: its state's sentence, and the turn stopped.
  const quits = fakeChat();
  let first = true;
  quits.tail = async () => (first ? ((first = false), [QUEUED]) : []);
  quits.state = async () => ({ running: false, state: "fleet-paused", sentence: "the fleet is paused, and the Assistant with it" });
  const b = await start({ chat: quits });
  const r2 = await b.send("POST", "/api/chat", { cookie: await b.login(OP), body: { text: "still?" } });
  assert.deepEqual(partsOf(r2.text).map((p) => p.type), ["data-turn", "data-queued", "error"]);
  assert.equal(partsOf(r2.text).at(-1).errorText, "the fleet is paused, and the Assistant with it");
  assert.ok(quits.calls.some((x) => x[0] === "stop"));
  // Taken and running, but past the longest answer: stopped, said.
  const slow = fakeChat();
  let once = true;
  slow.tail = async () => (once ? ((once = false), [QUEUED]) : []);
  const c = await start({ chat: slow });
  const r3 = await c.send("POST", "/api/chat", { cookie: await c.login(OP), body: { text: "take your time" } });
  assert.deepEqual(partsOf(r3.text).at(-1), { type: "error", errorText: CHAT_TOO_LONG });
  assert.ok(slow.calls.some((x) => x[0] === "stop"));
  // A done one: kept, its tool calls ended, its page's watch given back.
  const done = fakeChat();
  const d = await start({ chat: done });
  await d.send("POST", "/api/chat", { cookie: await d.login(OP), body: { text: "how many?" } });
  assert.deepEqual(done.calls.filter((x) => ["watch", "unwatch", "end"].includes(x[0])).map((x) => x[0]), ["watch", "end", "unwatch"]);
  assert.ok(!done.calls.some((x) => x[0] === "stop"), "a done turn is not stopped");
  assert.equal(done.calls.filter((x) => x[0] === "finish").length, 1, "an answered turn keeps its answer and no note");
});

test("issue #1364: an answer's cost goes to the page as it is kept, never one the stream itself named; an ended answer's is counted, and one the console cut off is counted with no amount", async () => {
  const chat = fakeChat();
  const spent = { micros: 4100, planMicros: 0, floor: false, ms: 900, tools: 1 };
  chat.finish = async (args) => (chat.calls.push(["finish", args]), spent);
  chat.tail = async (_turn, afterId) => (afterId === "-" ? [{ id: "1-0", k: "chunk", d: { type: "data-console-spent", data: { micros: 1 } } }, { id: "1-1", k: "chunk", d: { type: "text-delta", id: "1", delta: "Two." } }] : [{ id: "1-2", k: "done", d: { message: { id: "m1", role: "assistant", parts: [] }, usage: { costMicros: 4100 } } }]);
  const c = await start({ chat });
  const op = await c.login(OP);
  const got = await c.send("POST", "/api/chat", { cookie: op, body: { text: "how many?" } });
  assert.deepEqual([...got.text.matchAll(/"type":"data-console-spent","data":(\{[^}]*\})/g)].map((m) => JSON.parse(m[1])), [spent]);
  assert.deepEqual([chat.calls.find((x) => x[0] === "finish")[1].turn, chat.calls.find((x) => x[0] === "finish")[1].usage], ["t0000000001", { costMicros: 4100 }]);
  const failed = fakeChat();
  failed.tail = async (_turn, afterId) => (afterId === "-" ? [{ id: "1-0", k: "fail", d: { reason: "stopped", usage: { costMicros: 90 } } }] : []);
  const f = await start({ chat: failed });
  await f.send("POST", "/api/chat", { cookie: await f.login(OP), body: { text: "x" } });
  assert.deepEqual(failed.calls.filter((x) => x[0] === "finish").map((x) => [x[1].turn, x[1].usage]), [["t0000000001", { costMicros: 90 }]]);
  const long = fakeChat();
  long.tail = async (_turn, afterId) => (afterId === "-" ? [{ id: "1-0", k: "chunk", d: { type: "start" } }] : []);
  const l = await start({ chat: long });
  await l.send("POST", "/api/chat", { cookie: await l.login(OP), body: { text: "x" } });
  assert.deepEqual(long.calls.filter((x) => x[0] === "finish").map((x) => [x[1].turn, x[1].usage]), [["t0000000001", null]]);
  // An older image's answer that fails halfway names no usage: some was spent, how much is not known.
  const half = fakeChat();
  half.tail = async (_turn, afterId) => (afterId === "-" ? [{ id: "1-0", k: "chunk", d: { type: "text-delta", id: "1", delta: "Tw" } }, { id: "1-1", k: "fail", d: { reason: "stopped" } }] : []);
  const hs = await start({ chat: half });
  await hs.send("POST", "/api/chat", { cookie: await hs.login(OP), body: { text: "x" } });
  assert.deepEqual(half.calls.filter((x) => x[0] === "finish").map((x) => [x[1].turn, x[1].usage]), [["t0000000001", null]]);
  const none = fakeChat();
  none.tail = async () => [];
  const n = await start({ chat: none });
  await n.send("POST", "/api/chat", { cookie: await n.login(OP), body: { text: "x" } });
  assert.deepEqual(none.calls.filter((x) => x[0] === "finish").map((x) => "turn" in x[1]), [false], "never taken: nothing was spent");
});

test("a refused message holds no slot, and a page that leaves while its turn is being started never counts as watching it (#1191)", async () => {
  const c = await start();
  const op = await c.login(OP);
  for (let i = 0; i < 4; i++) assert.equal((await c.send("POST", "/api/chat", { cookie: op, body: { text: "sk-held" } })).status, 400);
  assert.equal((await c.send("POST", "/api/chat", { cookie: op, body: { text: "fine" } })).status, 200, "the held ones gave their counts back");
  // A page that goes during the start: the turn runs on (its answer is kept), but no page watches it.
  const chat = fakeChat();
  let letGo;
  const held = new Promise((resolve) => (letGo = resolve));
  const plain = chat.startTurn;
  let begun;
  const starting = new Promise((resolve) => (begun = resolve));
  chat.startTurn = async (args) => (begun(), await held, plain(args));
  const e = await start({ chat });
  const cookie = await e.login(OP);
  const { request: rq } = await import("node:http");
  const port = Number(e.host.split(":")[1]);
  // Each step waits for the one before it as the console sees it, so a busy machine changes nothing: the turn is being started, the page is gone, it starts.
  const left = new Promise((resolve) => e.server.on("request", (_req, res) => res.once("close", resolve)));
  const body = JSON.stringify({ text: "gone soon" });
  const req = rq({ host: "127.0.0.1", port, method: "POST", path: "/api/chat", headers: { host: e.host, origin: `http://${e.host}`, "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), cookie }, setHost: false });
  req.on("error", () => {});
  req.end(body);
  await starting;
  req.destroy();
  await left;
  letGo();
  for (let i = 0; i < 1000 && !chat.calls.some((x) => x[0] === "end"); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(chat.calls.some((x) => x[0] === "start"), "the turn was started");
  assert.ok(!chat.calls.some((x) => x[0] === "watch"), "and never watched");
  assert.ok(chat.calls.some((x) => x[0] === "finish"), "its answer is still kept");
});

test("a card's ask names one of the person's own conversations, or nothing is previewed (#1191)", async () => {
  const c = await start();
  const op = await c.login(OP);
  const ask = (conv) => new Promise((resolve, reject) => {
    const body = JSON.stringify({});
    const req = request({ host: "127.0.0.1", port: Number(c.host.split(":")[1]), method: "POST", path: "/api/act/fleet-pause/preview", headers: { host: c.host, origin: `http://${c.host}`, "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), cookie: op, "x-pi-dispatch-asked-by": `chat=${conv}` }, setHost: false }, (res) => {
      const chunks = [];
      res.on("data", (x) => chunks.push(x));
      res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(body);
  });
  const theirs = await ask("cnotmine00000");
  assert.equal(theirs.status, 404);
  assert.match(theirs.text, /no conversation of yours has that id, so it cannot have asked/);
  const mine = await ask("c0000000001");
  assert.doesNotMatch(mine.text, /no conversation of yours has that id/, "the person's own conversation goes on to the action's own preview");
});

test("the dock's state route answers an operator the Assistant's state; a viewer is refused (#1191)", async () => {
  const c = await start();
  const op = await c.login(OP);
  const r = await c.send("GET", "/api/chat/state", { cookie: op });
  assert.deepEqual([r.status, JSON.parse(r.text)], [200, { state: { running: true, state: "running" }, waiting: null }], "a service that cannot count says null");
  assert.equal((await c.send("GET", "/api/chat/state", { cookie: await c.login(VIEW) })).status, 403);
});

test("a view the Assistant proposed is drawn for the operator who looks, and for nobody else (#1328)", async () => {
  const asked = [];
  const c = await start({ drawProposedView: async (ask, opts) => { asked.push([ask, opts]); if (ask.view === "down") throw new Error("a repository's words"); return "<p>drawn</p>"; } });
  const op = await c.login(OP);
  const at = "/api/chat/view?project=web&view=lag";
  const r = await c.send("GET", `${at}&digest=${"a".repeat(16)}`, { cookie: op });
  assert.deepEqual([r.status, JSON.parse(r.text)], [200, { html: "<p>drawn</p>" }]);
  assert.deepEqual(asked, [[{ project: "web", view: "lag", digest: "a".repeat(16) }, { readOnly: false }]]);
  for (const token of [VIEW, AGENT, CHAT]) assert.equal((await c.send("GET", at, { cookie: await c.login(token) })).status, 403);
  assert.equal((await c.send("GET", "/api/chat/view?project=web&view=%3Cb%3E", { cookie: op })).status, 400);
  assert.equal(asked.length, 1, "a name that is none reads nothing");
  const down = await c.send("GET", "/api/chat/view?project=web&view=down", { cookie: op });
  assert.equal(down.status, 503);
  assert.doesNotMatch(down.text, /repository's words/);
  assert.equal((await (await start()).send("GET", at, { cookie: null })).status, 401);
});

test("the rail's count rides the dock's state and a note's answer, and a page drawn with the dock closed carries it (#1221)", async () => {
  const residents = { block: () => ({ entries: { "fleet-chat": { console: true, side: "model" } } }), read: async () => ({ residents: [] }) };
  const chat = { ...fakeChat(), waiting: async () => 2, note: async () => ({ ok: true, waiting: 1 }) };
  const c = await start({ chat, residents });
  const op = await c.login(OP);
  assert.deepEqual(JSON.parse((await c.send("GET", "/api/chat/state", { cookie: op })).text).waiting, 2);
  const noted = await c.send("POST", "/api/chat/note", { cookie: op, body: { conv: "c0000000001", text: "You confirmed it.", key: "m1:c1" } });
  assert.deepEqual([noted.status, JSON.parse(noted.text)], [200, { ok: true, waiting: 1 }]);
  const closed = await c.send("GET", "/automation/check", { cookie: op, extraCookie: `; pd_chat_dock=${encodeURIComponent("alice:closed")}` });
  assert.equal(closed.status, 200, closed.text.slice(0, 200));
  assert.match(closed.text, /data-chat-waiting><span class="count tone-attention"><span aria-hidden="true">2<\/span><span class="sr">2 approvals waiting<\/span>/);
});

test("a page drawn by the server carries the Assistant for an operator where one is declared, in the mode this person's cookie keeps (#1191)", async () => {
  const residents = { block: () => ({ entries: { "fleet-chat": { console: true, side: "model" } } }), read: async () => ({ residents: [] }) };
  const c = await start({ residents });
  const op = await c.login(OP);
  const page = await c.send("GET", "/chat", { cookie: op });
  assert.equal(page.status, 200, page.text.slice(0, 200));
  assert.match(page.text, /class="btn btn--sm wf-askbtn"[^>]*aria-current="page"/, "the top line's button, current on the chat page");
  assert.match(page.text, /class="wf-ask"[^>]*aria-current="page"/, "and the sidebar's");
  const plain = await start({ residents: { block: () => ({ entries: {} }) } });
  const op2 = await plain.login(OP);
  assert.doesNotMatch((await plain.send("GET", "/chat", { cookie: op2 })).text, /wf-askbtn|class="wf-ask"/, "none declared: no button");
});

test("a page drawn by the server says the Assistant's state in the dock's header, read with the rail's count; a state not read in time leaves the line hidden for the bundle (#1292)", async () => {
  const residents = { block: () => ({ entries: { "fleet-chat": { console: true, side: "model" } } }), read: async () => ({ residents: [] }) };
  const paused = { running: false, state: "paused", name: "fleet-chat", sentence: "the Assistant is paused: resume it on its resident page", spend: { todayMicros: 1_250_000, holdMicros: 3_000_000 } };
  const c = await start({ chat: { ...fakeChat(), state: async () => paused }, residents });
  const op = await c.login(OP);
  const page = await c.send("GET", "/automation/check", { cookie: op });
  assert.equal(page.status, 200, page.text.slice(0, 200));
  assert.match(page.text, /<small class="tone-attention" data-chat-state><span class="dot"><\/span>Paused · \$1\.25 of its \$3\.00 today<\/small>/);
  const slow = await start({ chat: { ...fakeChat(), state: () => new Promise(() => {}) }, residents });
  const began = Date.now();
  const late = await slow.send("GET", "/automation/check", { cookie: await slow.login(OP) });
  assert.equal(late.status, 200);
  assert.ok(Date.now() - began < 2000, "the page waits no longer than the bound");
  assert.match(late.text, /<small data-chat-state hidden><\/small>/);
  // The chat page draws no dock, so the page's draw reads no state for one (its own panels read theirs).
  let asked = 0;
  const chatPage = await start({ chat: { ...fakeChat(), state: async () => (asked += 1, paused) }, residents });
  assert.equal((await chatPage.send("GET", "/chat", { cookie: await chatPage.login(OP) })).status, 200);
  assert.equal(asked, 0, "no state read for a dock the chat page does not draw");
});

test("a turn OpenAI refused for a model the ChatGPT sign-in does not offer has its own words; an unknown reason keeps the general ones (#1252)", async () => {
  const { CHAT_FAIL_REASONS } = await import("../../image/runner/src/fleet-chat.mjs");
  assert.match(CHAT_FAIL_WORDS["model-not-offered"], /^The Assistant's model is not one its ChatGPT sign-in offers\. Change its entry to a model the sign-in offers \(doctor lists them\); its resident page is linked under Settings\.$/);
  for (const reason of CHAT_FAIL_REASONS) assert.equal(typeof CHAT_FAIL_WORDS[reason], "string", `${reason} has words`);
});
