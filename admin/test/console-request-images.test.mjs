import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, test } from "node:test";
import { artifactPinId } from "@edgehero/pi-dispatch/artifact-pins";
import { readHostArtifactsManifest, openHostArtifactTransfer, serveArtifacts } from "@edgehero/pi-dispatch/artifacts-channel";
import { artifactLimitsOf, collectArtifacts } from "../../worker/src/artifacts.mjs";
import { keepResidentPages } from "../../worker/src/resident-pages.mjs";
import { makeResidentPictures } from "../../worker/src/resident-pictures.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { ARTIFACT_REQUEST_REFUSAL } from "../src/console/artifact-api.mjs";
import { PIN_ACTIONS } from "../src/console/pin-actions.mjs";
import * as pages from "../src/console/pages.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
import * as sessionsModule from "../src/console/sessions.mjs";
import { pageForChat, parkedForChat } from "../src/chat-reads.mjs";
import { readWorkLanes } from "../src/work-view.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1405, THE RULE: a kept file a request names is an operator's. The kept-file route serves viewers (issue #920), so
 * this file fetches one such file by every way a kept file leaves a console, as each role, and holds that nobody but an
 * operator gets its bytes, its name or its caption.
 *
 * Nothing here is a hand-made answer of the parts under test: the store is the one the worker's collector wrote, read by
 * the console's real fleet reader; another host's file comes over the real artifacts channel (its two ends on a pub/sub in
 * this process); and the answers are a served console's, over HTTP, to three signed-in sessions.
 *
 * The ways, one test each: the bare file, the frame, another host's file over the channel, the run page (a request's load
 * and the live stream's, which one load serves to every role), the Kept file page, the pins, a resident's pages, the
 * state and run documents, the Needs you item, and the fleet chat, which reads a person's page for a model.
 */

const { loadPageData, renderPage } = pages;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("PIXELS-OF-THE-REQUEST")]);
const OTHER_PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("PIXELS-OF-THE-REVIEWER")]);
const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><text>VECTOR-OF-THE-REQUEST</text></svg>`;
const CAPTION = "CAPTION-OF-THE-REQUEST: 11 passed, 14 timed out";
/** What no answer to anyone but an operator may hold: both files' bytes and names, and the caption. */
const SECRETS = ["PIXELS-OF-THE-REQUEST", "VECTOR-OF-THE-REQUEST", "request-shot.png", "request-flow.svg", "CAPTION-OF-THE-REQUEST"];
const RUN = "gh-2f6a";
const FAR = "gh-7b21";
const QID = "a".repeat(64);
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const iso = (ms) => new Date(ms).toISOString();

/** The worker's own collector over a job's /artifacts, its request naming the picture and the drawing. */
function keep(storeDir, jobId, requested = { names: ["request-shot.png", "request-flow.svg"], every: false }) {
  const job = tempDir("pi-request-images-job-");
  writeFileSync(join(job, "request-shot.png"), PNG);
  writeFileSync(join(job, "request-flow.svg"), SVG);
  writeFileSync(join(job, "review.png"), OTHER_PNG);
  writeFileSync(join(job, "review.txt"), "for the reviewer\n");
  const kept = collectArtifacts({ dir: job, storeDir, jobId, limits: artifactLimitsOf({ maxFiles: 20, maxFileMb: 10, maxRunMb: 25 }), retentionDays: 14, now: () => NOW, requested });
  assert.equal(kept.kept, 4);
}

/** A pub/sub that delivers in this process, as Valkey would. */
function bus() {
  const clients = new Set();
  const published = [];
  const make = () => {
    const c = new EventEmitter();
    c.channels = new Set();
    clients.add(c);
    c.duplicate = make;
    c.subscribe = async (channel) => { c.channels.add(channel); };
    c.publish = async (channel, body) => {
      published.push({ channel, body });
      for (const peer of clients) if (peer.channels.has(channel)) peer.emit("message", channel, body);
    };
    c.disconnect = () => clients.delete(c);
    c.quit = async () => {};
    return c;
  };
  return { redis: make(), published };
}

const recordOf = (jobId, host) => ({ v: 1, jobId, attempt: 1, kind: "github", target: "acme/api#131", project: "api", host, backend: "local", flow: "fix", outcome: "completed", reason: "awaiting-input", startedAt: iso(NOW - 120_000), endedAt: iso(NOW - 60_000), artifacts: { kept: 4, bytes: 100, dropped: {} }, question: { id: QID, generation: 1, role: "ask", mode: "resume", cue: "decision" }, request: { priority: "high", blocks: 0, choices: 2, details: 1, links: 0, images: 1 } });
const PARKED = [{ target: "acme/api#131", kind: "github", jobId: RUN, project: "api", parkedAt: NOW - 60_000, ageMs: 60_000, answered: false, chainCount: null, pendingScan: { jobId: null }, question: { id: QID, state: "open", mode: "resume", cue: "decision", cueWords: "Needs a decision", options: "free-text", askedAt: NOW - 60_000 }, request: { priority: "high", blocks: 0, choices: 2, details: 1, links: 0, images: 1 } }];
const SNAPSHOT = { parked: PARKED, failed: { rows: [], more: 0 }, doctor: { hosts: [], more: 0 }, hostBudgets: [], queue: { workers: 1, counts: {} } };
const REQUEST = { details: [{ title: "Which tests are left", body: "The 14 left all time out.", images: [{ file: "request-shot.png", caption: CAPTION, size: PNG.length }, { file: "request-flow.svg", caption: "CAPTION-OF-THE-REQUEST two", held: "svg" }] }], imagesHost: "mini1", held: { secrets: 0, links: 0, images: { svg: 1 } } };

/** The board's lanes over that question: a park puts its task in Needs you, with nothing else known of it (issue #1357). */
const LANES = await readWorkLanes({ redis: { zrange: async () => [], mget: async (...keys) => keys.map(() => null) }, active: [], parked: PARKED, waiting: { at: NOW, rows: [], byQueue: [], truncated: false }, pending: async () => ({ byKey: new Map(), complete: true }), now: NOW });

/** This console is mini1's; mini2 keeps `FAR`'s files and answers on its channel. */
async function world() {
  const here = join(tempDir("pi-request-images-"), "artifacts");
  const there = join(tempDir("pi-request-images-"), "artifacts");
  keep(here, RUN);
  keep(there, FAR);
  const { redis, published } = bus();
  const channel = await serveArtifacts({ redis, host: "mini2", storeDir: there });
  const queue = { name: "pi-jobs", getJob: async () => null, close: async () => {} };
  const reader = createFleetReader({ artifactsDir: here, logsDir: join(here, "..", "logs"), valkeyUrl: "redis://unused" }, {
    makeQueueFn: () => queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [{ name: "mini2" }] }),
    discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), dollarEnvFn: () => ({ PI_WORKER_NAME: "mini1" }),
    readHostArtifactsManifestFn: readHostArtifactsManifest, openHostArtifactTransferFn: openHostArtifactTransfer, nowFn: () => NOW,
  });
  const records = { [RUN]: recordOf(RUN, "mini1"), [FAR]: recordOf(FAR, "mini2") };
  // The mirror's copy of each, which the file route reads for anyone but an operator.
  redis.get = async (key) => { const id = Object.keys(records).find((r) => key.endsWith(r)); return id === undefined ? null : JSON.stringify(records[id]); };
  const fleet = {
    ...reader,
    snapshot: async () => ({ ...SNAPSHOT, work: LANES }),
    runById: async (id) => (records[id] ? { record: records[id], source: "local" } : { missing: true }),
    requestTexts: async () => ({ texts: { [QID]: { text: "Merge now?", request: REQUEST } } }),
    jobStatus: async () => ({ found: false, state: null, continuesAs: null }),
    transcriptMeta: async () => ({ exists: false, ended: false, outcome: null, length: 0, firstId: null, lastId: null }),
    inbox: async () => ({ found: false }),
    progressOfRun: async () => ({ progress: { absent: true }, continues: false, continuesAs: null }),
    runsPage: async () => ({ runs: [], next: null, mirror: "ok" }),
    pendingAnswer: async () => ({ jobId: null }),
  };
  return { here, there, fleet, reader, published, close: () => channel.close() };
}

const closers = [];
after(async () => { for (const close of closers) await close(); });

/** A served console over that world with an operator's, a viewer's and an agent's session; `get` answers the raw bytes. */
async function served() {
  const w = await world();
  const now = () => NOW;
  const TOKENS = { operator: `pdc_${"o".repeat(43)}`, viewer: `pdc_${"v".repeat(43)}`, agent: `pdc_${"a".repeat(43)}` };
  const file = { version: 1, generation: 0, tokens: Object.entries(TOKENS).map(([role, token]) => ({ name: `${role}-1`, role, sha256: sha256(token), createdAt: "2026-10-01T00:00:00.000Z" })) };
  const pageDeps = { fleet: w.fleet, env: {}, now, deployment: { folder: "pi-dispatch" }, artifactSettings: () => ({ renderHtml: false, scripts: false }), selfHost: () => "mini1", pins: { read: async () => ({ pins: [], unreadable: 0 }) } };
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly: false, maxMs: 12 * 3600_000 }, now, audit: { append: (row) => row },
    sessions: sessionsModule.makeSessionStore({ now }), cookies: sessionsModule, tickets: { issue: () => ({ ticket: "t" }), redeem: () => ({ refusal: "no" }) },
    readTokens: () => ({ file }), findToken: (f, presented) => f.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }), writePauseWindows: () => ({ ok: true }), pageDeps,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const host = `127.0.0.1:${port}`;
  const send = ({ method = "GET", path, headers = {}, body = null }) => new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host, ...headers }, setHost: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => { const bytes = Buffer.concat(chunks); resolve({ status: res.statusCode, headers: res.headers, bytes, text: bytes.toString("latin1") }); });
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(body ?? undefined);
  });
  const cookies = {};
  for (const [role, token] of Object.entries(TOKENS)) {
    const res = await send({ method: "POST", path: "/login", headers: { origin: `http://${host}`, "content-type": "application/json" }, body: JSON.stringify({ token }) });
    assert.equal(res.status, 200, res.text);
    cookies[role] = res.headers["set-cookie"][0].split(";")[0];
  }
  closers.push(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await w.close();
  });
  return { ...w, get: (path, role) => send({ path, headers: { cookie: cookies[role] } }) };
}

/** Nothing of the request's files or its caption in an answer (a page's own address aside, which its reader wrote). */
function holdsNothing(text, what, { but = [] } = {}) {
  for (const secret of SECRETS) if (!but.includes(secret)) assert.ok(!text.includes(secret), `${what} holds ${secret}`);
}

test("the bare file, /api/artifact: an operator gets the request's bytes; a viewer and an agent are refused with none, and still get or miss the other files as before", async () => {
  const c = await served();
  const at = `/api/artifact?id=${RUN}&name=request-shot.png`;
  const op = await c.get(at, "operator");
  assert.equal(op.status, 200, op.text);
  assert.ok(op.bytes.equals(PNG));
  assert.equal(op.headers["content-type"], "image/png");
  for (const role of ["viewer", "agent"]) {
    const refused = await c.get(at, role);
    assert.equal(refused.status, 403, role);
    holdsNothing(refused.text, role);
  }
  assert.equal(JSON.parse((await c.get(at, "viewer")).text).error, ARTIFACT_REQUEST_REFUSAL);
  const other = await c.get(`/api/artifact?id=${RUN}&name=review.png`, "viewer");
  assert.equal(other.status, 200, "a file no request names is the reviewer's, as before");
  assert.ok(other.bytes.equals(OTHER_PNG));
});

test("the frame, /api/artifact/frame: text a request named as an image (an SVG) is an operator's there too", async () => {
  const c = await served();
  const at = `/api/artifact/frame?id=${RUN}&name=request-flow.svg`;
  const op = await c.get(at, "operator");
  assert.equal(op.status, 200);
  assert.ok(op.text.includes("VECTOR-OF-THE-REQUEST"));
  for (const path of [at, `/api/artifact?id=${RUN}&name=request-flow.svg`]) {
    for (const role of ["viewer", "agent"]) {
      const refused = await c.get(path, role);
      assert.equal(refused.status, 403, `${role} ${path}`);
      holdsNothing(refused.text, `${role} ${path}`);
    }
  }
  assert.equal((await c.get(`/api/artifact/frame?id=${RUN}&name=review.txt`, "viewer")).status, 200);
});

test("another host's file over the artifacts channel: refused to a viewer before a byte of it is asked for", async () => {
  const c = await served();
  const at = `/api/artifact?id=${FAR}&name=request-shot.png&host=mini2`;
  const chunks = () => c.published.filter((p) => p.channel.startsWith("artifacts:request:") && JSON.parse(p.body).op === "chunk").length;
  for (const role of ["viewer", "agent"]) {
    for (const path of [at, at.replace("/api/artifact?", "/api/artifact/frame?"), `/api/artifact/frame?id=${FAR}&name=request-flow.svg&host=mini2`]) {
      const refused = await c.get(path, role);
      assert.equal(refused.status, 403, `${role} ${path}`);
      holdsNothing(refused.text, `${role} ${path}`);
    }
  }
  assert.equal(chunks(), 0, "no request for a byte of it left this console");
  const op = await c.get(at, "operator");
  assert.equal(op.status, 200);
  assert.ok(op.bytes.equals(PNG));
  assert.ok((await c.get(`/api/artifact?id=${FAR}&name=review.png&host=mini2`, "viewer")).bytes.equals(OTHER_PNG));
});

test("the run page lists the request's files for an operator alone; a viewer and an agent read how many, this host's and another's", async () => {
  const c = await served();
  for (const id of [RUN, FAR]) {
    const op = await c.get(`/run?id=${id}`, "operator");
    assert.equal(op.status, 200);
    assert.ok(op.text.includes("request-shot.png") && op.text.includes("review.png"), id);
    assert.deepEqual([...op.text.matchAll(/data-action="artifact-pin"[^]*?name="name" value="([^"]*)"/g)].map((m) => m[1]), ["review.png", "review.txt"], "a pin shows a file to every viewer, so none is offered on the request's");
    for (const role of ["viewer", "agent"]) {
      const page = await c.get(`/run?id=${id}`, role);
      assert.equal(page.status, 200, `${role} ${id}`);
      holdsNothing(page.text, `${role} ${id}`);
    }
    const viewer = await c.get(`/run?id=${id}`, "viewer");
    assert.ok(viewer.text.includes("review.png"), "the reviewer's files are listed as before");
    assert.match(viewer.text, /2 more files are part of this run's request, which only an operator sees\./);
  }
});

test("the live stream's load serves every role at once: drawn for a viewer it names none of the request's files", async () => {
  const w = await world();
  closers.push(w.close);
  const query = { id: RUN };
  const deps = { fleet: w.fleet, env: {}, now: () => NOW, selfHost: () => "mini1" };
  // The hub's shared load: live, no role (`loadPageData`'s header).
  const data = await loadPageData("run", query, deps, { live: true });
  const draw = async (role) => String((await renderPage("run", { query, session: { name: "x", role }, data, readOnly: false })).html);
  assert.ok((await draw("operator")).includes("request-shot.png"));
  for (const role of ["viewer", "agent"]) holdsNothing(await draw(role), `live ${role}`);
  // And a load made for one viewer holds none of them at all, so no later reader of it can draw one.
  const own = await loadPageData("run", query, deps, { role: "viewer" });
  holdsNothing(JSON.stringify(own.artifacts), "a viewer's load");
});

test("the Kept file page: an operator sees the image with no Pin; a viewer reads that it is a request's, with no address of it", async () => {
  const c = await served();
  for (const name of ["request-shot.png", "request-flow.svg"]) {
    const at = `/runs/kept?id=${RUN}&name=${name}`;
    const op = await c.get(at, "operator");
    assert.equal(op.status, 200);
    assert.ok(op.text.includes(`/api/artifact${name.endsWith(".svg") ? "/frame" : ""}?id=${RUN}&amp;name=${name}`), name);
    assert.ok(!op.text.includes('data-action="artifact-pin"'), "a pin shows a file to every viewer, so it is not offered");
    const viewer = await c.get(at, "viewer");
    assert.equal(viewer.status, 200);
    // The reader's own address names the file; nothing else of it is there, and no link to its bytes.
    holdsNothing(viewer.text, `viewer ${name}`, { but: [name] });
    assert.ok(!viewer.text.includes("/api/artifact"), `viewer ${name}: no address of its bytes`);
    assert.match(viewer.text, /This file is part of a request, so only an operator opens it\./);
    const agent = await c.get(at, "agent");
    assert.equal(agent.status, 403);
  }
  const shown = await c.get(`/runs/kept?id=${RUN}&name=review.png`, "viewer");
  assert.ok(shown.text.includes("/api/artifact?id="), "the reviewer's file opens as before");
});

test("pins: neither a person nor an agent pins a request's file, and a pin that names one serves a viewer nothing", async () => {
  const c = await served();
  const pin = PIN_ACTIONS.find((a) => a.name === "artifact-pin");
  const pins = { read: async () => ({ pins: [] }), add: () => assert.fail("nothing is pinned") };
  for (const role of ["operator", "agent"]) {
    for (const [id, host] of [[RUN, null], [FAR, "mini2"]]) {
      const got = await pin.preview({ id, name: "request-shot.png", ...(host ? { host } : {}) }, { session: { name: "x", role }, a: { fleet: c.fleet, pins } });
      assert.match(got.refusal ?? "", /request-shot\.png is part of a request, which only an operator sees, so it is not pinned; nothing was changed/, `${role} ${id}`);
    }
    const other = await pin.preview({ id: RUN, name: "review.png" }, { session: { name: "x", role }, a: { fleet: c.fleet, pins } });
    assert.equal(other.payload?.pin?.name, "review.png");
  }
  // A pin written before the run was kept again with a request: its picture is the route's to refuse.
  assert.equal(artifactPinId({ kind: "run", host: "mini1", subject: RUN, name: "request-shot.png" }), `run|mini1|${RUN}|request-shot.png`);
  const image = await c.get(`/api/artifact?id=${RUN}&name=request-shot.png&host=mini1`, "viewer");
  assert.equal(image.status, 403);
  holdsNothing(image.text, "a pinned image");
});

test("a resident's pages: its manifest has no mark and its address reaches no run's file", async () => {
  const c = await served();
  const pages = tempDir("pi-request-images-pages-");
  writeFileSync(join(pages, "status.png"), OTHER_PNG);
  keepResidentPages({ dir: pages, artifactsDir: c.here, name: "triage", limits: { maxFiles: 5, maxFileBytes: 1 << 20, maxRunBytes: 1 << 20 }, retentionDays: 14, now: () => NOW });
  assert.equal((await c.get("/api/artifact?resident=triage&name=status.png", "viewer")).status, 200);
  for (const path of ["/api/artifact?resident=triage&name=request-shot.png", `/api/artifact?resident=${RUN}&name=request-shot.png`, `/api/artifact?id=.residents&name=request-shot.png`, `/api/artifact?id=${RUN}&resident=triage&name=request-shot.png`]) {
    for (const role of ["viewer", "agent"]) {
      const got = await c.get(path, role);
      assert.ok(got.status >= 400, `${role} ${path}: ${got.status}`);
      holdsNothing(got.text, `${role} ${path}`);
    }
  }
});

/** What the always-on automation "planner" shows with a question of its own (issue #1704), copied by the worker's keeper into `storeDir`. */
const OWN_QID = "b".repeat(64);
const OWN_DIGEST = "c".repeat(64);
const OWN = `${OWN_QID}.${OWN_DIGEST.slice(0, 16)}`;
function keepOwn(storeDir, host) {
  const residentsDir = tempDir("pi-request-images-residents-");
  mkdirSync(join(residentsDir, "planner", "pages"), { recursive: true });
  writeFileSync(join(residentsDir, "planner", "pages", "request-shot.png"), PNG);
  const pictures = makeResidentPictures({ residentsDir, storeDir, limits: { maxFiles: 20, maxFileMb: 10, maxRunMb: 25 }, host, now: () => NOW });
  const { request } = pictures.settle({ name: "planner", pages: {}, id: OWN_QID, digest: OWN_DIGEST, request: { details: [{ title: "How it looks", body: "The board.", images: [{ file: "request-shot.png", caption: CAPTION }] }] } });
  assert.deepEqual([request.details[0].images[0].size, request.imagesHost], [PNG.length, host]);
  return request;
}

test("a picture of an always-on automation's question: an operator's alone, from this machine and another, and no page or list of kept files has it", async () => {
  const c = await served();
  keepOwn(c.here, "mini1");
  keepOwn(c.there, "mini2");
  const chunks = () => c.published.filter((p) => p.channel.startsWith("artifacts:request:") && JSON.parse(p.body).op === "chunk").length;
  for (const at of [`/api/artifact?ask=${OWN}&name=request-shot.png`, `/api/artifact?ask=${OWN}&name=request-shot.png&host=mini1`, `/api/artifact?ask=${OWN}&name=request-shot.png&host=mini2`]) {
    const before = chunks();
    for (const role of ["viewer", "agent"]) for (const path of [at, at.replace("/api/artifact?", "/api/artifact/frame?")]) {
      const refused = await c.get(path, role);
      assert.equal(refused.status, 403, `${role} ${path}`);
      holdsNothing(refused.text, `${role} ${path}`);
    }
    assert.equal(chunks(), before, "no request for a byte of it left this console");
    const op = await c.get(at, "operator");
    assert.deepEqual([op.status, op.headers["content-type"], op.bytes.equals(PNG)], [200, "image/png", true], at);
  }
  // Named as a run, as a page, or by half its name it is nothing, and two subjects are none.
  for (const [query, status] of [[`id=${OWN}`, 404], ["resident=planner", 404], [`ask=${OWN_QID}`, 404], [`ask=../${RUN}`, 404], [`ask=${RUN}`, 404], [`ask=${OWN}&id=${RUN}`, 400], [`ask=${OWN}&ask=${OWN}`, 400]]) {
    const got = await c.get(`/api/artifact?${query}&name=request-shot.png`, "operator");
    assert.equal(got.status, status, query);
  }
  assert.ok(!JSON.stringify(await c.reader.keptFiles({ operator: true })).includes(OWN), "the list of kept files");
  assert.deepEqual(await c.reader.requestImages([{ ask: OWN, host: "mini1" }, { ask: OWN_QID, host: "mini1" }, { ask: `${OWN_QID}.${"d".repeat(16)}`, host: "mini1" }]), {
    [OWN]: { state: "kept", files: { "request-shot.png": { type: "image/png", size: PNG.length } } }, [`${OWN_QID}.${"d".repeat(16)}`]: { state: "removed" },
  });
  assert.deepEqual(await c.reader.requestImages([{ ask: OWN, host: "mini2" }]), { [OWN]: { state: "kept", files: { "request-shot.png": { type: "image/png", size: PNG.length } } } });
});

test("the pages an automation asks on: its picture is drawn for an operator, and no other role, live tab, chat or stored word holds any of it", async () => {
  const c = await served();
  const request = keepOwn(c.here, "mini1");
  const question = { id: OWN_QID, state: "open", resident: "planner", mode: "page", cue: "input", cueWords: "Awaiting input", options: "free-text", generation: 1, askCount: 1, askedRunId: OWN_DIGEST, askedAt: NOW - 60_000 };
  const parked = [{ target: null, kind: null, jobId: null, resident: "planner", questionId: OWN_QID, project: null, parkedAt: NOW - 60_000, ageMs: 60_000, answered: false, chainCount: null, question, request: { priority: "normal", blocks: 0, choices: 0, details: 1, links: 0, images: 1 } }];
  const residents = { state: "read", unreadable: null, rows: [{ name: "planner", entry: { worker: "mini1", side: "none", restart: {} }, status: null, paused: null, lease: null, segments: [] }] };
  const asked = [];
  const fleet = { ...c.fleet, snapshot: async () => ({ ...SNAPSHOT, parked, residents, work: undefined }), questionChoices: async () => ({ choices: {}, words: { [OWN_QID]: { text: "Is the board right?", item: null, request } } }), requestImages: (...args) => { asked.push(args[0]); return c.reader.requestImages(...args); } };
  const deps = { fleet, now: () => NOW, deployment: { folder: "pi-dispatch" } };
  const draw = async (page, params, who, role, readOnly = false) => {
    const { query } = pages.parsePageQuery(page, new URLSearchParams(params));
    return String((await renderPage(page, { query, session: { name: "x", role }, data: await loadPageData(page, query, deps, who), readOnly })).html);
  };
  const at = `src="/api/artifact?ask=${OWN}&amp;name=request-shot.png&amp;host=mini1"`;
  for (const [page, params] of [["parked", { open: OWN_QID }], ["resident", { name: "planner" }]]) {
    const own = await draw(page, params, { role: "operator" }, "operator");
    assert.equal(own.split(at).length, 2, `${page}: drawn once`);
    assert.ok(own.includes("CAPTION-OF-THE-REQUEST"), page);
    for (const role of ["viewer", "agent"]) {
      holdsNothing(await draw(page, params, { role }, role), `${page} ${role}`);
      holdsNothing(await draw(page, params, { live: true }, role), `live ${page} ${role}`);
    }
  }
  assert.ok(asked.length > 0 && asked.every((runs) => runs.every((r) => r.ask === OWN && r.host === "mini1")), JSON.stringify(asked));
  // A page on a read-only console keeps the ask, its pictures with it, as a run's does.
  assert.ok((await draw("resident", { name: "planner" }, { role: "operator", readOnly: true }, "operator", true)).includes(at));
  const d = { pages, readOnly: () => false, pageDeps: { ...deps, env: {}, selfHost: () => "mini1" } };
  for (const role of ["operator", "viewer", "agent"]) {
    for (const path of ["/parked", "/automation/residents/planner"]) holdsNothing(JSON.stringify(await pageForChat({ path }, d, { role, person: "ops" })), `chat ${path} ${role}`);
    holdsNothing(JSON.stringify(await parkedForChat({}, d, { role, person: "ops" })), `chat parked ${role}`);
  }
});

test("/api/state and /api/run say how many images a request shows, to every role, and nothing of them", async () => {
  const c = await served();
  for (const role of ["operator", "viewer", "agent"]) {
    const state = await c.get("/api/state", role);
    assert.equal(state.status, 200, state.text);
    holdsNothing(state.text, `state ${role}`);
    assert.equal(JSON.parse(state.text).parked[0].request?.images, 1, `state ${role}`);
    const run = await c.get(`/api/run?id=${RUN}`, role);
    assert.equal(run.status, 200, run.text);
    holdsNothing(run.text, `run ${role}`);
  }
});

test("Home shows no image and no caption of a request to anybody: its Details leads to Needs you, where an operator alone has them", async () => {
  const c = await served();
  const op = await c.get("/", "operator");
  assert.equal(op.status, 200);
  holdsNothing(op.text, "home operator");
  const at = op.text.match(/href="(\/tasks\?pick=[0-9a-f]{12})#need"/)?.[1];
  assert.ok(at, "the first request's Details");
  const open = await c.get(at, "operator");
  assert.ok(open.text.includes(`src="/api/artifact?id=${RUN}&amp;name=request-shot.png`), "drawn from the console's own route");
  assert.ok(open.text.includes("CAPTION-OF-THE-REQUEST: 11 passed"));
  assert.ok(!open.text.includes('src="/api/artifact?id=gh-2f6a&amp;name=request-flow.svg'), "an SVG is held back, never drawn");
  for (const role of ["viewer", "agent"]) {
    const page = await c.get("/", role);
    assert.equal(page.status, 200, role);
    holdsNothing(page.text, `home ${role}`);
  }
  const query = { rows: null, zoom: null, project: null };
  const data = await loadPageData("overview", query, { fleet: c.fleet, now: () => NOW, deployment: { folder: "pi-dispatch" } }, { live: true });
  for (const role of ["viewer", "agent"]) holdsNothing(String((await renderPage("overview", { query, session: { name: "x", role }, data, readOnly: false })).html), `live home ${role}`);
});

test("Tasks: the image is in the panel of the open task for an operator alone, and no other role, live tab or chat holds any of it", async () => {
  const c = await served();
  const path = `/tasks?open=${encodeURIComponent("github:acme/api#131")}`;
  const op = await c.get(path, "operator");
  assert.equal(op.status, 200);
  assert.equal(op.text.split(`src="/api/artifact?id=${RUN}&amp;name=request-shot.png`).length, 2, "drawn once, in the panel and not on the card");
  assert.ok(op.text.includes("CAPTION-OF-THE-REQUEST: 11 passed"));
  for (const role of ["viewer", "agent"]) {
    const page = await c.get(path, role);
    assert.equal(page.status, 200, role);
    assert.ok(page.text.includes("api#131"), `${role}: the task is there`);
    holdsNothing(page.text, `tasks ${role}`);
  }
  const query = pages.parsePageQuery("tasks", new URLSearchParams(path.split("?")[1])).query;
  const deps = { fleet: c.fleet, now: () => NOW, deployment: { folder: "pi-dispatch" } };
  const live = await loadPageData("tasks", query, deps, { live: true });
  for (const role of ["viewer", "agent"]) holdsNothing(String((await renderPage("tasks", { query, session: { name: "x", role }, data: live, readOnly: false })).html), `live tasks ${role}`);
  const d = { pages, readOnly: () => false, pageDeps: { ...deps, env: {}, selfHost: () => "mini1" } };
  for (const role of ["operator", "viewer", "agent"]) {
    const got = await pageForChat({ path }, d, { role, person: "ops" });
    assert.equal(typeof got.text, "string", `${role}: ${JSON.stringify(got).slice(0, 200)}`);
    holdsNothing(JSON.stringify(got), `chat tasks ${role}`);
  }
});

test("the Assistant reads a page as its person, an operator too, and no name or caption of a request's images reaches the model: how many, as for any agent", async () => {
  const w = await world();
  closers.push(w.close);
  const d = { pages, readOnly: () => false, pageDeps: { fleet: w.fleet, env: {}, now: () => NOW, deployment: { folder: "pi-dispatch" }, selfHost: () => "mini1", artifactSettings: () => ({ renderHtml: false, scripts: false }) } };
  for (const role of ["operator", "viewer", "agent"]) {
    for (const path of ["/", `/run?id=${RUN}`, `/run?id=${FAR}`, "/parked"]) {
      const got = await pageForChat({ path }, d, { role, person: "ops" });
      assert.equal(typeof got.text, "string", `${role} ${path}: ${JSON.stringify(got).slice(0, 200)}`);
      holdsNothing(JSON.stringify(got), `chat ${role} ${path}`);
    }
    holdsNothing(JSON.stringify(await parkedForChat({}, d, { role, person: "ops" })), `chat parked ${role}`);
    // The one page whose address names the file: what the model wrote is all it gets back.
    const keptPage = JSON.stringify(await pageForChat({ path: `/runs/kept?id=${RUN}&name=request-shot.png` }, d, { role, person: "ops" }));
    holdsNothing(keptPage, `chat ${role} kept page`, { but: ["request-shot.png"] });
    assert.ok(!keptPage.includes("/api/artifact"), `${role}: no address of its bytes`);
  }
  const open = await pageForChat({ path: "/parked" }, d, { role: "operator", person: "ops" });
  assert.match(open.text, /The 14 left all time out\.\s+1 image, 1 held back/, "an operator's chat reads how many, where the words it may read are");
  const task = await pageForChat({ path: `/tasks/${encodeURIComponent("github:acme/api#131")}` }, d, { role: "operator", person: "ops" });
  assert.match(task.text, /1 image: 1 is an SVG/, "and why one was held back, a closed word's count, on its task");
  assert.match((await pageForChat({ path: `/run?id=${RUN}` }, d, { role: "operator", person: "ops" })).text, /2 more files are part of this run's request/);
});

test("a run whose request could not be read: every file is an operator's, and each page, refusal and pin says that and not that the file is part of a request", async () => {
  const c = await served();
  keep(c.here, RUN, { names: [], every: true });
  keep(c.there, FAR, { names: [], every: true });
  const op = await c.get(`/run?id=${RUN}`, "operator");
  assert.match(op.text, /review\.png/);
  assert.match(op.text, /image, operators only: this run&#39;s request could not be read/);
  assert.doesNotMatch(op.text, /part of its request/);
  for (const role of ["viewer", "agent"]) {
    const page = await c.get(`/run?id=${RUN}`, role);
    assert.match(page.text, /4 files are for an operator only: this run's request could not be read, so which of them it shows is not known\./, role);
    assert.doesNotMatch(page.text, /part of this run's request|review\.png/, role);
  }
  assert.match((await c.get(`/runs/kept?id=${RUN}&name=review.png`, "viewer")).text, /This run&#39;s request could not be read, so only an operator opens the files it kept\./);
  for (const path of [`/api/artifact?id=${RUN}&name=review.png`, `/api/artifact/frame?id=${RUN}&name=review.txt`, `/api/artifact?id=${FAR}&name=review.png&host=mini2`]) {
    const got = await c.get(path, "viewer");
    assert.equal(got.status, 403);
    assert.match(got.text, /this run's request could not be read, so only an operator opens the files it kept/);
  }
  const pin = PIN_ACTIONS.find((a) => a.name === "artifact-pin");
  const refused = await pin.preview({ id: RUN, name: "review.png" }, { session: { name: "x", role: "operator" }, a: { fleet: c.fleet, pins: { read: async () => ({ pins: [] }) } } });
  assert.match(refused.refusal, /^gh-2f6a's request could not be read, so only an operator sees the files it kept, and review\.png is not pinned; nothing was changed$/);
});

test("the store fails closed: a manifest of a version this console does not read, or one whose mark is not the mark, serves nobody", async () => {
  const c = await served();
  const at = join(c.here, RUN, "manifest.json");
  const held = JSON.parse(readFileSync(at, "utf8"));
  assert.equal(held.v, 2);
  const broken = [
    { ...held, v: 3 },
    { ...held, v: 1 },
    { ...held, files: held.files.map((f) => ({ ...f, request: f.request === true ? "yes" : f.request })) },
    { ...held, files: held.files.map((f) => ({ ...f, request: f.request === true ? false : f.request })) },
  ];
  for (const manifest of broken) {
    writeFileSync(at, JSON.stringify(manifest));
    for (const role of ["operator", "viewer"]) {
      for (const name of ["request-shot.png", "review.png"]) {
        const got = await c.get(`/api/artifact?id=${RUN}&name=${name}`, role);
        assert.equal(got.status, 503, `${role} ${name} v${manifest.v}`);
        holdsNothing(got.text, `${role} ${name} v${manifest.v}`);
      }
    }
  }
  rmSync(at);
  assert.equal(existsSync(at), false);
  assert.equal((await c.get(`/api/artifact?id=${RUN}&name=request-shot.png`, "operator")).status, 404);
});
