import { makeConsoleAudit } from "@edgehero/pi-dispatch/console-audit";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
import * as sessions from "../src/console/sessions.mjs";
import { WEEK_PHOTO_BODY_BYTES, WEEK_PHOTO_PATH } from "../src/console/week-photo-api.mjs";
import { makeProgressService, WEEK_PHOTO_LARGE, WEEK_PHOTO_MAX_BYTES } from "../src/progress-view.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Who may add a photo as a week's picture (issue #1668, `REQ-CONSOLE-SECURITY`), asked of a real console over its own port: its sessions, its guards
 * and its route, with the console's own judge of the file. Stood in: Valkey, where a photo waits for a worker.
 */
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const TOKENS = { operator: `pdc_${"o".repeat(43)}`, viewer: `pdc_${"v".repeat(43)}`, agent: `pdc_${"a".repeat(43)}` };
const NOW = Date.UTC(2026, 11, 26, 12);
/** A real picture of `side` by `side`, in noise so that it stays as large as it is. */
function pngOf(side) {
  const raw = Buffer.alloc(side * (side * 3 + 1));
  let seed = 7;
  const noise = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed & 255; };
  for (let i = 0; i < raw.length; i++) raw[i] = i % (side * 3 + 1) === 0 ? 0 : noise();
  const word = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const chunk = (type, body) => { const named = Buffer.concat([Buffer.from(type), body]); return Buffer.concat([word(body.length), named, word(crc32(named))]); };
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", Buffer.concat([word(side), word(side), Buffer.from([8, 2, 0, 0, 0])])), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const PNG = pngOf(16);

async function served(t, { readOnly = false, left = [] } = {}) {
  const now = () => NOW;
  const dir = join(tempDir("week-photo-"), "op");
  mkdirSync(dir);
  const projectsFile = join(dir, "projects.json");
  writeFileSync(projectsFile, JSON.stringify({ version: 8, projects: [{ id: "web", members: ["github:acme/web"], progress: { parts: [{ id: "checkout", name: "Checkout", label: "checkout" }] } }, { id: "docs", members: ["github:acme/docs"] }] }));
  const progress = makeProgressService({ redis: null, now, weeks: { zone: () => "UTC" }, store: { leavePhoto: async (project, photo) => { left.push([project, photo]); } } });
  const file = { version: 1, generation: 0, tokens: Object.entries(TOKENS).map(([role, token]) => ({ name: `${role}-1`, role, sha256: sha256(token), createdAt: "2026-10-01T00:00:00.000Z" })) };
  const rows = [];
  // The log's own writer, which takes no word it does not know: a row it refuses is in no log.
  const audit = makeConsoleAudit({ logsDir: tempDir("photo-audit-"), now });
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly, maxMs: 12 * 3600_000 }, now, audit: { append: (row) => { audit.append(row); rows.push(row); return row; } },
    sessions: sessions.makeSessionStore({ now }), cookies: sessions, tickets: { issue: () => ({ ticket: "t" }), redeem: () => ({ refusal: "no" }) },
    readTokens: () => ({ file }), findToken: (f, presented) => f.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }), writePauseWindows: () => ({ ok: true }), pageDeps: { env: {}, now, deployment: { folder: "pi-dispatch" } },
    actionDeps: { fleet: { projectProgress: progress }, paths: { valkeyUrl: "redis://unused", projectsFile }, env: {} },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });
  const { port } = server.address();
  const host = `127.0.0.1:${port}`;
  const send = ({ method = "POST", path, headers = {}, body = null }) => new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host, origin: `http://${host}`, "content-type": "application/json", ...headers }, setHost: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
      res.on("error", reject);
    });
    req.on("error", reject);
    if (headers["content-length"] !== undefined) req.flushHeaders();
    else req.end(body ?? undefined);
  });
  const cookies = {};
  for (const [role, token] of Object.entries(TOKENS)) cookies[role] = (await send({ path: "/login", body: JSON.stringify({ token }) })).headers["set-cookie"][0].split(";")[0];
  return { left, rows, post: (role, { headers = {}, body = { project: "web", data: PNG.toString("base64") }, query = "" } = {}) => send({ path: `${WEEK_PHOTO_PATH}${query}`, headers: { ...(role !== null && { cookie: cookies[role] }), ...headers }, body: JSON.stringify(body) }) };
}

test("an operator alone adds a photo: a viewer, an agent, nobody, another origin, a form post and a read-only console are refused before anything is kept", async (t) => {
  const c = await served(t);
  for (const [role, status] of [["viewer", 403], ["agent", 403], [null, 401]]) assert.equal((await c.post(role)).status, status, `${role}`);
  for (const headers of [{ origin: "https://elsewhere.example" }, { "sec-fetch-site": "cross-site" }, { "content-type": "text/plain" }, { "content-type": "multipart/form-data; boundary=x" }]) assert.ok([403, 415].includes((await c.post("operator", { headers })).status), JSON.stringify(headers));
  const still = await served(t, { readOnly: true });
  assert.equal((await still.post("operator")).status, 403);
  assert.deepEqual([c.left, still.left], [[], []]);
  const added = await c.post("operator");
  assert.equal(added.status, 200, added.text);
  const [[project, photo]] = c.left;
  assert.deepEqual([project, photo.type, photo.at, photo.by, JSON.parse(added.text).photo], ["web", "image/png", NOW, "operator-1", { size: Buffer.from(photo.data, "base64").length, type: "image/png" }]);
  const row = c.rows.find((r) => r.kind === "week-photo" && r.outcome === "ok");
  assert.deepEqual([row.target, row.reason], ["web", `image/png, ${Buffer.from(photo.data, "base64").length} bytes`]);
  assert.equal(JSON.stringify(c.rows).includes(photo.data.slice(0, 60)), false, "no byte of it in the audit log");
});

test("what is no photo, no project or a project without parts is refused in one sentence, and nothing is kept", async (t) => {
  const c = await served(t);
  const data = PNG.toString("base64");
  for (const [body, status, words] of [
    [{ project: "web" }, 400, /one project and one photo/], [{ project: "web", data, extra: 1 }, 400, /one project and one photo/], [{ project: "../web", data }, 400, /one project/], [{ project: ["web"], data }, 400, /one project/], [{ project: "web", data: "%%%%" }, 400, /one project/],
    [{ project: "docs", data }, 409, /docs has no parts yet/], [{ project: "gone", data }, 409, /gone/], [{ project: "web", data: Buffer.from("<svg onload=alert(1)>").toString("base64") }, 409, /photo|picture/i],
  ]) {
    const res = await c.post("operator", { body });
    assert.equal(res.status, status, `${JSON.stringify(body).slice(0, 80)}: ${res.text}`);
    assert.match(JSON.parse(res.text).error, words);
  }
  assert.equal((await c.post("operator", { query: "?project=web" })).status, 400);
  assert.equal((await c.post("operator", { headers: { "content-length": String(WEEK_PHOTO_BODY_BYTES + 1) } })).status, 413);
  assert.deepEqual(c.left, []);
});

test("a photo over a week's 1 MB is refused with the way out, and the page's script makes one smaller before it sends it", async () => {
  const left = [];
  const service = makeProgressService({ redis: null, now: () => NOW, weeks: { zone: () => "UTC" }, store: { leavePhoto: async (...asked) => { left.push(asked); } } });
  const big = pngOf(700);
  assert.ok(big.length > WEEK_PHOTO_MAX_BYTES);
  assert.deepEqual(await service.photo("web", big, "ops"), { refused: WEEK_PHOTO_LARGE, large: true });
  assert.deepEqual(left, []);
  assert.ok(CONSOLE_SCRIPT.includes(JSON.stringify({ path: WEEK_PHOTO_PATH, bytes: WEEK_PHOTO_MAX_BYTES, large: WEEK_PHOTO_LARGE })), "the script sends to the route, and holds the photo to the same bound");
});
