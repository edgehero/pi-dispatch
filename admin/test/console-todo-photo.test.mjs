import { makeConsoleAudit } from "@edgehero/pi-dispatch/console-audit";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { test } from "node:test";
import { publicQuestion } from "@edgehero/pi-dispatch/question-record";
import { agentReadProjection } from "../src/agent-read.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
import * as sessions from "../src/console/sessions.mjs";
import { TODO_PHOTO_BODY_BYTES, TODO_PHOTO_PATH } from "../src/console/todo-photo-api.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Who may send and see the photo of a To do's report (issue #1475, `REQ-CONSOLE-SECURITY`), asked of a real console over its own port: its
 * sessions, its guards and its routes. Stood in: what keeps the photo, which counts what reached it.
 */
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const TOKENS = { operator: `pdc_${"o".repeat(43)}`, viewer: `pdc_${"v".repeat(43)}`, agent: `pdc_${"a".repeat(43)}` };
const ID = "a".repeat(64);
const DIGEST = "b".repeat(64);
const PNG = Buffer.from("a picture");

async function served(t, { readOnly = false } = {}) {
  const now = () => Date.UTC(2026, 11, 26, 12);
  const file = { version: 1, generation: 0, tokens: Object.entries(TOKENS).map(([role, token]) => ({ name: `${role}-1`, role, sha256: sha256(token), createdAt: "2026-10-01T00:00:00.000Z" })) };
  const reached = [];
  const rows = [];
  // The log's own writer, which takes no word it does not know: a row it refuses is in no log.
  const audit = makeConsoleAudit({ logsDir: tempDir("photo-audit-"), now });
  const rm = {
    keepTodoPhoto: async ({ id, by }) => { reached.push(["keep", id, by]); return { photo: { digest: DIGEST, type: "image/png", width: 1, height: 1, size: PNG.length } }; },
    todoPhotoOf: async ({ id }) => { reached.push(["read", id]); return { photo: { digest: DIGEST, type: "image/png", bytes: PNG } }; },
  };
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly, maxMs: 12 * 3600_000 }, now, audit: { append: (row) => { audit.append(row); rows.push(row); return row; } },
    sessions: sessions.makeSessionStore({ now }), cookies: sessions, tickets: { issue: () => ({ ticket: "t" }), redeem: () => ({ refusal: "no" }) },
    readTokens: () => ({ file }), findToken: (f, presented) => f.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }), writePauseWindows: () => ({ ok: true }), pageDeps: { env: {}, now, deployment: { folder: "pi-dispatch" } },
    actionDeps: { rm, paths: { valkeyUrl: "redis://unused" }, env: {} },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });
  const { port } = server.address();
  const host = `127.0.0.1:${port}`;
  const send = ({ method = "GET", path, headers = {}, body = null }) => new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host, ...headers }, setHost: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    // One that only says how long it is: what is refused by that alone is answered with nothing of it read.
    if (headers["content-length"] !== undefined) req.flushHeaders();
    else req.end(body ?? undefined);
  });
  const cookies = {};
  for (const [role, token] of Object.entries(TOKENS)) {
    const res = await send({ method: "POST", path: "/login", headers: { origin: `http://${host}`, "content-type": "application/json" }, body: JSON.stringify({ token }) });
    cookies[role] = res.headers["set-cookie"][0].split(";")[0];
  }
  const as = (role) => (role === null ? {} : { cookie: cookies[role] });
  return {
    reached, rows,
    post: (role, { headers = {}, body = { questionId: ID, generation: 1, data: PNG.toString("base64") } } = {}) => send({ method: "POST", path: TODO_PHOTO_PATH, headers: { origin: `http://${host}`, "content-type": "application/json", ...as(role), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }),
    get: (role) => send({ path: `${TODO_PHOTO_PATH}?id=${ID}&digest=${DIGEST}`, headers: as(role) }),
  };
}

test("an operator alone sends a photo and sees it: a viewer, an agent, nobody, another origin and a form post are refused before anything is read of it", async (t) => {
  const c = await served(t);
  for (const [role, status] of [["viewer", 403], ["agent", 403], [null, 401]]) {
    assert.equal((await c.post(role)).status, status, `${role} sends`);
    assert.equal((await c.get(role)).status, status, `${role} looks`);
  }
  for (const headers of [{ origin: "https://elsewhere.example" }, { "sec-fetch-site": "cross-site" }, { "content-type": "text/plain" }, { "content-type": "multipart/form-data; boundary=x" }]) {
    assert.ok([403, 415].includes((await c.post("operator", { headers })).status), JSON.stringify(headers));
  }
  assert.deepEqual(c.reached, [], "none of them reached what keeps it");
  assert.equal((await c.post("operator")).status, 200);
  const seen = await c.get("operator");
  assert.deepEqual([seen.status, seen.headers["content-type"], seen.bytes.equals(PNG)], [200, "image/png", true]);
  assert.deepEqual(c.reached, [["keep", ID, "operator-1"], ["read", ID]]);
  assert.equal(JSON.stringify(c.rows).includes(PNG.toString("base64")), false);
  assert.deepEqual(c.rows.filter((r) => r.kind === "todo-photo" && r.outcome === "ok").map((r) => [r.action, r.target]), [["write", ID]], "and it is in the audit log");
});

test("a read-only console takes none, a body over its own bound is not read, and an id that is no text is refused", async (t) => {
  const still = await served(t, { readOnly: true });
  assert.equal((await still.post("operator")).status, 403);
  assert.deepEqual(still.reached, []);
  const c = await served(t);
  assert.equal((await c.post("operator", { headers: { "content-length": String(TODO_PHOTO_BODY_BYTES + 1) } })).status, 413);
  for (const questionId of [[ID], { 0: ID }, 1, null]) assert.equal((await c.post("operator", { body: { questionId, generation: 1, data: "AAAA" } })).status, 400, JSON.stringify(questionId));
  assert.deepEqual(c.reached, []);
});

test("every role reads that a report came with a photo, and never which", () => {
  const record = { id: ID, state: "answered", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "issue", number: 1 }, flow: "fix", cue: "action", options: "todo", generation: 1, askCount: 1, askedRunId: "r1", askedAt: 1, expiresAt: 2, runs: [], answer: { at: 3, actor: { kind: "operator" }, text: "Fits", report: { outcome: "done", note: "Fits", photo: DIGEST } } };
  const said = publicQuestion(record);
  assert.deepEqual(said.answer, { at: 3, actorKind: "operator", outcome: "done", photo: true });
  assert.doesNotMatch(JSON.stringify(said), new RegExp(`${DIGEST}|Fits`));
  // An agent's copy of a run is rebuilt from closed fields, and a row of the waiting list too.
  assert.deepEqual(agentReadProjection({ snapshot: { parked: [{ jobId: "j", question: said }] } }).snapshot.parked[0].question.answer, { outcome: "done", at: 3, photo: true });
  assert.equal("photo" in publicQuestion({ ...record, answer: { ...record.answer, report: { outcome: "done" } } }).answer, false);
});

test("the page says who refused a large request: this console by its own sentence, anything in front of it by what has to change there", () => {
  assert.match(CONSOLE_SCRIPT, /something in front of this console refuses a request of this size\. It has to let 3 MB through/);
});
