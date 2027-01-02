// What a person gives a task (issue #1895, DES-GIVEN-THINGS): a file on its way from a browser to a machine's disk and back, who may send and see one,
// and what a task's page draws. The store is the real one over a real Valkey, and the machine is the worker's own code over a folder of the test's.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { request } from "node:http";
import test from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { makeConsoleAudit } from "@edgehero/pi-dispatch/console-audit";
import { makeGiven } from "@edgehero/pi-dispatch/given";
import { makeGivenFiles } from "../../worker/src/given-files.mjs";
import { giveBox, givenRest, taskGiven } from "../src/console/panels/given.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
import * as sessions from "../src/console/sessions.mjs";
import { GIVEN_DROP_PATH, GIVEN_PATH, GIVEN_PIECE_PATH, givenFileHref, givenPlaceOf, makeGivenService } from "../src/given-view.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { Event, fakeTimers, runConsoleScript } from "./helpers/script-dom.mjs";
import { TASK_DRAW, drawTask, gh, recordOf, run } from "./helpers/task-page-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const URL_ = process.env.VALKEY_TEST_URL;
const live = { skip: URL_ ? false : "needs VALKEY_TEST_URL" };
const sha256 = (v) => createHash("sha256").update(v).digest("hex");
const TOKENS = { operator: "o".repeat(43), sam: "s".repeat(43), viewer: "v".repeat(43), agent: "a".repeat(43) };
const ITEM = "github:acme/web#556";
const KEEPS = { name: "build1", given: "keeps" };

/** A console whose given files go to the machine `build1`, which writes them under a folder of the test's. */
async function served(t, { hosts = [KEEPS], readOnly = false } = {}) {
  const redis = makeRedisClient(URL_), prefix = `test-given-page-${randomUUID()}:`;
  t.after(async () => { const mine = await redis.keys(`${prefix}*`); if (mine.length > 0) await redis.del(...mine); redis.disconnect(); });
  const now = () => Date.now();
  const given = makeGiven({ redis, prefix, now }), store = tempDir("given-page-");
  const machine = makeGivenFiles({ redis, given, storeDir: store, host: "build1", now });
  const file = { version: 1, generation: 0, tokens: Object.entries(TOKENS).map(([name, token]) => ({ name, role: name === "sam" ? "operator" : name, sha256: sha256(token), createdAt: "2026-10-01T00:00:00.000Z" })) };
  const rows = [], audit = makeConsoleAudit({ logsDir: tempDir("given-audit-"), now });
  const service = makeGivenService({ redis, given, hosts: async () => hosts, self: () => "build1" });
  const fleet = createFleetReader({ artifactsDir: store, logsDir: tempDir("given-logs-"), valkeyUrl: "redis://unused" }, {
    makeQueueFn: () => ({ name: "pi-jobs", getJob: async () => null, close: async () => {} }), parseConnectionFn: () => ({}), redisFn: () => ({ on() {}, disconnect() {}, quit: async () => {} }), readLiveHostsFn: async () => ({ hosts }),
    discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), dollarEnvFn: () => ({ PI_WORKER_NAME: "build1" }),
  });
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly, maxMs: 12 * 3600_000, renderHtml: true }, now, audit: { append: (row) => { audit.append(row); rows.push(row); return row; } },
    sessions: sessions.makeSessionStore({ now }), cookies: sessions, tickets: { issue: () => ({ ticket: "t" }), redeem: () => ({ refusal: "no" }) },
    readTokens: () => ({ file }), findToken: (f, presented) => f.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }), writePauseWindows: () => ({ ok: true }), pageDeps: { env: {}, now, deployment: { folder: "pi-dispatch" }, fleet: { selfHost: () => "build1", givenFile: (...a) => fleet.givenFile(...a) } },
    actionDeps: { given: service, paths: {}, env: {} },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); await fleet.dispose?.(); });
  const { port } = server.address(), host = `127.0.0.1:${port}`;
  const send = ({ method = "GET", path, headers = {}, body = null }) => new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host, ...headers }, setHost: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => { const bytes = Buffer.concat(chunks); let json = null; try { json = JSON.parse(bytes.toString()); } catch { /* not json */ } resolve({ status: res.statusCode, headers: res.headers, bytes, json }); });
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(body ?? undefined);
  });
  const origin = { origin: `http://${host}` }, cookies = {};
  for (const [name, token] of Object.entries(TOKENS)) cookies[name] = (await send({ method: "POST", path: "/login", headers: { ...origin, "content-type": "application/json" }, body: JSON.stringify({ token }) })).headers["set-cookie"][0].split(";")[0];
  const as = (who) => (who === null ? {} : { cookie: cookies[who] });
  const c = {
    redis, prefix, given, machine, rows,
    post: (who, path, body, headers = {}) => send({ method: "POST", path, headers: { ...origin, "content-type": "application/json", ...as(who), ...headers }, body: JSON.stringify(body) }),
    piece: (who, id, n, bytes, headers = {}) => send({ method: "POST", path: `${GIVEN_PIECE_PATH}?id=${id}&n=${n}`, headers: { ...origin, "content-type": "application/octet-stream", ...as(who), ...headers }, body: bytes }),
    get: (who, path) => send({ path, headers: { accept: "application/json", ...as(who) } }),
  };
  /** The whole way of one file, as the page's script takes it. */
  c.upload = async (name, bytes, who = "operator") => {
    const begun = await c.post(who, GIVEN_PATH, { name, size: bytes.length });
    assert.equal(begun.status, 200, JSON.stringify(begun.json));
    const { file: { id, pieces }, piece } = begun.json;
    for (let n = 0; n < pieces; n += 1) {
      assert.equal((await c.piece(who, id, n, bytes.subarray(n * piece, (n + 1) * piece))).status, 200);
      await machine.look();
    }
    await machine.look();
    return { id, state: (await c.get(who, `${GIVEN_PATH}?id=${id}`)).json };
  };
  return c;
}

test("a file of 10 MB goes from the browser to the machine's disk in pieces and comes back the same, as a download, and Valkey holds none of it then (issue #1895)", live, async (t) => {
  const c = await served(t);
  const bytes = randomBytes(10 * 1024 * 1024);
  const { id, state } = await c.upload("Delivery days 2027.xlsx", bytes);
  assert.deepEqual(state, { state: "kept", shown: "Delivery days 2027.xlsx", size: bytes.length });
  assert.deepEqual((await c.redis.keys(`${c.prefix}p:*`)), [], "no piece is left");
  const { thing } = await c.given.give({ subject: ITEM, id: "ab".repeat(16), files: [id], by: "operator" });
  const got = await c.get("operator", givenFileHref(thing.files[0]));
  assert.deepEqual([got.status, got.headers["content-disposition"], got.headers["content-type"]], [200, 'attachment; filename="Delivery-days-2027.xlsx"', "application/octet-stream"]);
  assert.equal(sha256(got.bytes), sha256(bytes));
  const mine = c.rows.filter((r) => r.kind === "given-file");
  assert.deepEqual(mine.map((r) => [r.outcome, r.target, r.reason]), [["ok", id, `${bytes.length} bytes, to build1`]], "one line in the log, and not its name");
});

test("a page somebody sent is a download here whatever it says it is, and only an operator gets it (issue #1895)", live, async (t) => {
  const c = await served(t);
  const { id } = await c.upload("offer.html", Buffer.from("<!doctype html><script>alert(1)</script>"));
  const { thing } = await c.given.give({ subject: ITEM, id: "cd".repeat(16), files: [id], by: "operator" });
  const href = givenFileHref(thing.files[0]);
  const got = await c.get("operator", href);
  assert.deepEqual([got.status, /^attachment/.test(got.headers["content-disposition"]), got.headers["content-type"]], [200, true, "application/octet-stream"]);
  assert.equal((await c.get("operator", href.replace("/api/artifact?", "/api/artifact/frame?"))).status, 415, "nor in a frame of this page");
  for (const [who, status] of [["viewer", 403], ["agent", 403]]) assert.equal((await c.get(who, href)).status, status, who);
  assert.ok([302, 303, 401].includes((await c.get(null, href)).status));
});

test("an operator alone sends a file, each only their own, from this origin and as bytes (issue #1895)", live, async (t) => {
  const c = await served(t);
  for (const [who, status] of [["viewer", 403], ["agent", 403], [null, 401]]) assert.equal((await c.post(who, GIVEN_PATH, { name: "a.pdf", size: 3 })).status, status, String(who));
  const { json: { file: { id } } } = await c.post("operator", GIVEN_PATH, { name: "a.pdf", size: 3 });
  for (const [who, status] of [["viewer", 403], ["agent", 403], [null, 401], ["sam", 409]]) assert.equal((await c.piece(who, id, 0, Buffer.from("abc"))).status, status, String(who));
  assert.equal((await c.get("sam", `${GIVEN_PATH}?id=${id}`)).status, 404);
  assert.deepEqual((await c.post("sam", GIVEN_DROP_PATH, { id })).json, { dropped: false });
  for (const headers of [{ origin: "https://elsewhere.example" }, { "content-type": "application/x-www-form-urlencoded" }, { "content-type": "text/plain" }, { "content-type": "application/json" }]) assert.equal((await c.piece("operator", id, 0, Buffer.from("abc"), headers)).status, 403, JSON.stringify(headers));
  assert.equal((await c.post("operator", GIVEN_PATH, { name: "a.pdf", size: 3 }, { "content-type": "application/octet-stream" })).status, 403, "and nothing else takes bytes");
  for (const [bytes, status] of [[Buffer.alloc(1024 * 1024 + 1), 413], [Buffer.from("ab"), 409], [Buffer.alloc(0), 400]]) {
    const got = await c.piece("operator", id, 0, bytes).catch((error) => ({ status: error.code === "ECONNRESET" || error.code === "EPIPE" ? 413 : error }));
    assert.equal(got.status, status, String(bytes.length));
  }
  assert.equal((await c.piece("operator", id, 0, Buffer.from("abc"))).status, 200);
  assert.deepEqual((await c.post("operator", GIVEN_DROP_PATH, { id })).json, { dropped: true });
  assert.equal((await c.get("operator", `${GIVEN_PATH}?id=${id}`)).status, 404);
  for (const [body, status] of [[{ name: "a", size: 0 }, 409], [{ name: "a", size: 10 * 1024 * 1024 + 1 }, 413], [{ name: "a" }, 400], [{ name: "a", size: 3, host: "mini2" }, 400]]) assert.equal((await c.post("operator", GIVEN_PATH, body)).status, status, JSON.stringify(body));
  assert.equal((await (await served(t, { readOnly: true })).post("operator", GIVEN_PATH, { name: "a.pdf", size: 3 })).status, 403);
});

test("a file with a key in it is refused by the machine, and the page says what to do (issue #1895)", live, async (t) => {
  const c = await served(t);
  const { state } = await c.upload("notes.txt", Buffer.from(`token ghp_${"a1B2".repeat(9)}\n`));
  assert.deepEqual([state.state, state.error], ["refused", "It holds a password or a key, so it is not kept. Add that as a secret, and pi can use it without reading it."]);
});

test("which machine takes a file: this console's own where it keeps files, another that does, or none, and an older worker stops all of it by name (issue #1895)", async () => {
  const at = (...rows) => givenPlaceOf(rows.map(([name, given]) => ({ name, given })), "here");
  assert.deepEqual(at(["a", "keeps"], ["here", "keeps"]), { host: "here" });
  assert.deepEqual(at(["b", "keeps"], ["a", "keeps"], ["here", "reads"]), { host: "a" });
  assert.match(at(["here", "reads"]).why, /^No machine here keeps files, so only words can be added\./);
  assert.match(at(["here", "away"], ["a", "reads"]).why, /^The disk of here for such files is not there now, [^]*Is it mounted\?/);
  assert.match(at().why, /^No machine runs now/);
  assert.match(at(["here", "keeps"], ["old1", null], ["old2", null]).blocked, /^old1 and old2 run an older worker, [^]*Update them first\.$/);
  assert.equal(givenPlaceOf(null).unread, true);
});

// ---- the page ---------------------------------------------------------------------------------------------------------------

const T = Date.UTC(2027, 0, 2, 12);
const FILE = { id: "1".repeat(32), name: "table.png", shown: "table.png", size: 84_000, sha256: "a".repeat(64), type: "image/png", host: "build1" };
const SHEET = { ...FILE, id: "2".repeat(32), name: "days.xlsx", shown: "delivery <days>.xlsx", size: 18_000, type: "application/octet-stream", host: "mini2" };
const THING = { id: "3".repeat(32), at: T - 3600_000, by: "ops", from: "Parcels", text: "We deliver on <b>Saturday</b>.", files: [FILE, SHEET], runs: ["gh-1", "gh-2"], reads: 2 };
const view = ({ role = "operator", given = { things: [THING], newer: 0 }, hosts = [KEEPS, { name: "mini2", given: "keeps" }], ask = null, record = {}, degraded = null, lane = null, ...over } = {}) => ({ role, now: T, data: { task: { item: ITEM, work: { record } }, given, ...(ask && { givenAsk: ask.unreadable ? ask : { asks: [ask].flat() } }), snapshot: { ...(lane && { work: { byItem: { [ITEM]: lane } } }), hostBudgets: hosts, queue: { fleetDegraded: degraded } } }, ...over });

test("the list says what it is, from whom, who added it and how many runs read it, with pictures shown and every other file as a download (issue #1895)", () => {
  const page = String(taskGiven(view()));
  for (const words of ["What this task was given", "From Parcels", "by ops. A text, a picture and a file. 2 runs read it", "We deliver on &lt;b&gt;Saturday&lt;/b&gt;.", "delivery &lt;days&gt;.xlsx", "Download", "Take it away", "Add something"]) assert.ok(page.includes(words), words);
  assert.ok(page.includes(`<img src="${givenFileHref(FILE).replaceAll("&", "&amp;")}"`) && !page.includes(`<img src="${givenFileHref(SHEET).replaceAll("&", "&amp;")}"`));
});

test("a machine that is off is named, and its file is no link then (issue #1895)", () => {
  const page = String(taskGiven(view({ hosts: [KEEPS] })));
  assert.match(page, /mini2 has a file of this, and does not answer now\.<\/b> A run that needs it waits for mini2\./);
  assert.ok(!page.includes("Download"));
  // One that runs, and whose disk for such files is not mounted.
  assert.match(String(taskGiven(view({ hosts: [KEEPS, { name: "mini2", given: "reads" }] }))), /mini2 has a file of this, and its disk for such files is not there now\./);
});

test("a list of machines that was not read whole gives no box and calls no machine away (issue #1895)", () => {
  const page = String(taskGiven(view({ degraded: "timeout", hosts: [KEEPS] })));
  assert.ok(page.includes("Which machines run now could not be read") && !page.includes("does not answer") && !page.includes("<form class=\"act gv\""));
  assert.ok(String(givenRest(view({ given: { things: [], newer: 0 }, degraded: "timeout" })).body).includes("could not be read"));
});

test("somebody who looks along reads how many things there are, and no name, word or file, whatever the load holds (issue #1895)", () => {
  for (const given of [{ count: 2 }, { things: [THING, THING], newer: 0 }]) for (const role of ["viewer", "agent"]) {
    const page = String(taskGiven(view({ role, given })));
    assert.match(page, /2 things\. Operators see them\./);
    assert.doesNotMatch(page, /Parcels|Saturday|table|delivery|ops|form/);
    assert.equal(givenRest(view({ role, given: { count: 0 } })), null);
  }
});

test("a task that was given nothing has one line that opens the box, one that is over has none, and a run that did not start can be tried again (issue #1895)", () => {
  const none = { things: [], newer: 0 };
  assert.equal(String(taskGiven(view({ given: none }))), "");
  const row = givenRest(view({ given: none }));
  assert.deepEqual([row.small, row.id], ["nothing yet", "task-give"]);
  for (const words of ["Add it, pi goes on", "Only keep it", "Also put the text on the issue", "Add files", 'name="start"', 'value="no"']) assert.ok(String(row.body).includes(words), words);
  assert.equal(givenRest(view({ given: none, readOnly: true })), null);
  // The action refuses a task that pi never worked on, so its page has no box; one whose first run works now has one.
  assert.equal(givenRest(view({ given: none, record: null })), null);
  assert.ok(givenRest(view({ given: none, record: null, lane: "work" })) !== null);
  const over = { type: "issue", runs: [], pr: { number: 9, state: "merged", closedAt: T } };
  assert.equal(givenRest(view({ given: none, record: over })), null);
  assert.ok(!String(taskGiven(view({ record: over }))).includes("Add something"));
  const given = { things: [{ ...THING, runs: [], reads: 0 }], newer: 0 };
  const ask = { given: THING.id, state: "unstarted", why: "busy", automation: { index: 0 } };
  assert.match(String(taskGiven(view({ given, ask }))), /Its run did not start[^]*Something works on the task already\. It is kept\.[^]*Try again/);
  assert.ok(!String(taskGiven(view({ given, ask: { ...ask, state: "started" } }))).includes("Try again"));
  // A run of it ended a moment ago: the page says from when it can, and no longer once that moment is there.
  const soon = { ...ask, why: "just-ended", until: T + 300_000 };
  assert.match(String(taskGiven(view({ given, ask: soon }))), /A run of it ended a moment ago\. It can start again from <time[^]*?<\/time>\. It is kept\./);
  assert.match(String(taskGiven(view({ given, ask: { ...soon, until: T - 1 } }))), /A run of it ended a moment ago\. It is kept\./);
  // A run that has it needs no other, each thing has its own ask, and what could not be read or written is said.
  assert.ok(!String(taskGiven(view({ ask }))).includes("Try again"), "two runs read it");
  const two = { things: [given.things[0], { ...given.things[0], id: "4".repeat(32) }], newer: 0 };
  assert.equal(String(taskGiven(view({ given: two, ask: [ask, { ...ask, given: "4".repeat(32), state: "pending" }] }))).split("Try again").length, 2);
  assert.ok(String(taskGiven(view({ given, ask: { unreadable: "timeout" } }))).includes("What became of its run could not be read"));
  const comment = { given: THING.id, state: "refused", why: "forge-refused" };
  assert.match(String(taskGiven(view({ given, ask: comment }))), /Its comment is not on the issue[^]*The forge did not take the comment\. It is kept here/);
  assert.match(String(taskGiven(view({ ask: comment }))), /Its comment is not on the issue[^]*The forge did not take the comment\. pi has it all the same\./, "a run that read it does not tell the issue's readers");
  assert.match(String(taskGiven(view({ given, ask: { ...comment, state: "opened" } }))), /No run read it yet/);
});

test("without a machine that keeps files the box takes words and says why, and beside an older worker there is no box (issue #1895)", () => {
  const words = String(giveBox({ item: ITEM, place: givenPlaceOf([{ name: "a", given: "reads" }]) }));
  assert.ok(words.includes("only words can be added") && !words.includes("data-give-file") && words.includes("textarea"));
  const old = String(giveBox({ item: ITEM, place: givenPlaceOf([{ name: "a", given: null }]) }));
  assert.ok(old.includes("a runs an older worker") && !old.includes("<form"));
});

// ---- the page's script --------------------------------------------------------------------------------------------------------

const MIB = 1024 * 1024;
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve)); };
/** A file as a browser has one; a piece of it says which bytes it is. */
const file = (name, size = 600, type = "application/pdf") => ({ name, size, type, slice: (from, to) => ({ from, size: Math.min(to, size) - from }) });
/** A task's page in a tab: `answer(call)` may answer a request in the console's place, and `sent` has every one. */
function tab(markup, { answer = () => null } = {}) {
  const sent = [], names = new Map();
  const fetch = async (path, init = {}) => {
    const call = { path, method: init.method ?? "GET", type: init.headers?.["content-type"], body: typeof init.body === "string" ? JSON.parse(init.body) : init.body };
    sent.push(call);
    const own = await answer(call, sent);
    if (own === "lost") throw new TypeError("network");
    const [status, body] = own ?? (() => {
      if (path === GIVEN_PATH) { const id = (names.size + 1).toString(16).repeat(32); names.set(id, call.body); return [200, { file: { id, pieces: Math.ceil(call.body.size / MIB) }, piece: MIB, host: "mini1" }]; }
      if (path.startsWith(GIVEN_PIECE_PATH)) return [200, { ok: true }];
      if (path.startsWith(`${GIVEN_PATH}?id=`)) { const one = names.get(path.split("=")[1]); return [200, { state: "kept", shown: one.name, size: one.size }]; }
      return [200, { ok: true, ticket: "t".repeat(43), html: '<button type="button" data-confirm>Keep it</button>', summary: [] }];
    })();
    return { status, ok: status === 200, json: async () => body, headers: { get: () => null } };
  };
  const timers = fakeTimers();
  const world = runConsoleScript(CONSOLE_SCRIPT, markup, { url: `/tasks/${encodeURIComponent("github:acme/api#131")}`, fetch, timers });
  const form = world.document.querySelector("form[data-give]"), part = (name) => form.querySelector(`[data-give-${name}]`);
  const fire = async (type, target, fields = {}) => { const ev = new Event(type, { bubbles: true, ...fields }); target.dispatchEvent(ev); await settle(); return ev; };
  return {
    world, form, sent, timers, fire, part,
    pick: async (...files) => { part("file").files = files; await fire("change", part("file")); },
    ids: () => part("ids").value.split(" ").filter((id) => id !== ""),
    rows: () => form.querySelectorAll("li[data-given]").map((li) => li.querySelector("small").textContent),
    said: () => part("said").textContent,
    off: () => form.querySelectorAll("button[type=submit]").map((b) => b.disabled),
  };
}
const box = () => drawn("task-given-none.operator");
const drawn = async (name) => String((await TASK_DRAW[name]()).html ?? (await TASK_DRAW[name]()));

test("a file goes up in pieces, one after the other, and only a kept one is in the form, which sends its id and not its bytes (issue #1895)", async () => {
  let arrive = null;
  const p = tab(await box(), { answer: async (call) => { if (call.path.endsWith("&n=2")) await new Promise((resolve) => (arrive = resolve)); return null; } });
  await p.pick(file("offer.pdf", 2.5 * MIB));
  assert.deepEqual([p.ids(), p.off().every(Boolean), p.said()], [[], true, "Adding the file\u2026"], "nothing starts with half of it");
  arrive();
  await settle();
  assert.deepEqual([p.ids(), p.rows(), p.off().some(Boolean)], [["1".repeat(32)], ["offer.pdf, 2.5 MB"], false]);
  const pieces = p.sent.filter((c) => c.path.startsWith(GIVEN_PIECE_PATH));
  assert.deepEqual(pieces.map((c) => [c.path.split("&n=")[1], c.type, c.body.from, c.body.size]), [["0", "application/octet-stream", 0, MIB], ["1", "application/octet-stream", MIB, MIB], ["2", "application/octet-stream", 2 * MIB, 0.5 * MIB]]);
  p.world.type(p.form.querySelector('[name="from"]'), "Parcels");
  p.world.submit(p.form, p.form.querySelector('button[name="start"][value="yes"]'));
  await settle();
  const asked = p.sent.find((c) => c.path === "/api/act/task-give/preview");
  assert.deepEqual([asked.body.files, asked.body.from, asked.body.start, asked.body.item], [["1".repeat(32)], "Parcels", "yes", "github:acme/api#131"]);
});

test("a piece that did not arrive, or came while too much was on its way, is sent again, and one the server took already goes on (issue #1895)", async () => {
  const seen = new Map();
  const p = tab(await box(), { answer: (call) => {
    if (!call.path.startsWith(GIVEN_PIECE_PATH)) return null;
    const n = call.path.split("&n=")[1], at = (seen.get(n) ?? 0) + 1;
    seen.set(n, at);
    return n === "0" && at === 1 ? "lost" : n === "1" && at === 1 ? [429, { error: "wait", wait: true }] : n === "1" && at === 2 ? [409, { error: "there", settled: true }] : null;
  } });
  await p.pick(file("a.zip", 2 * MIB));
  for (let i = 0; i < 6; i++) { p.timers.advance?.(600) ?? p.timers.tick?.(600); await settle(); }
  assert.deepEqual([[...seen], p.ids().length], [[["0", 2], ["1", 2]], 1]);
});

test("what cannot be added says why and leaves the rest: too large, empty, refused for a key, more than ten and more than 25 MB together (issue #1895)", async () => {
  const p = tab(await box(), { answer: (call, sent) => (call.path.startsWith(`${GIVEN_PATH}?id=${"1".repeat(32)}`) ? [200, { state: "refused", error: "It holds a password or a key, so it is not kept." }] : null) });
  await p.pick(file("keys.txt"));
  assert.deepEqual([p.ids(), p.said()], [[], "keys.txt: It holds a password or a key, so it is not kept."]);
  await p.pick(file("big.zip", 10 * MIB + 1));
  assert.match(p.said(), /^big\.zip: .*10 MB/);
  await p.pick(file("none.txt", 0));
  assert.match(p.said(), /^none\.txt: /);
  assert.equal(p.sent.filter((c) => c.path === GIVEN_PATH).length, 1, "neither was asked for");
  const many = tab(await box());
  await many.pick(...Array.from({ length: 12 }, (_, i) => file(`f${i}.pdf`)));
  assert.deepEqual([many.ids().length, many.form.querySelector(".nt-add").hidden, /at most|10/.test(many.said())], [10, true, true]);
  const heavy = tab(await box());
  await heavy.pick(file("a", 9 * MIB), file("b", 9 * MIB), file("c", 9 * MIB));
  assert.deepEqual([heavy.ids().length, /^c: .*25 MB/.test(heavy.said())], [2, true]);
});

test("a text that is too long for the box goes as a file that says how it is to be cleaned, and is sent again where that tick changes (issue #1895)", async () => {
  const p = tab(await box()), words = p.form.querySelector('[name="text"]'), whole = p.form.querySelector('[name="whole"]');
  words.value = "a".repeat(20_001);
  await p.fire("input", words);
  const begun = () => p.sent.filter((c) => c.path === GIVEN_PATH).map((c) => [c.body.name, c.body.size, c.body.paste]);
  assert.deepEqual([begun(), words.value, p.ids().length], [[["text.txt", 20_001, "words"]], "", 1]);
  await p.pick(file("offer.pdf"));
  whole.checked = true;
  await p.fire("change", whole);
  assert.deepEqual([begun().at(-1), p.sent.filter((c) => c.path === GIVEN_DROP_PATH).length, p.ids().length], [["text.txt", 20_001, "whole"], 1, 2], "the other file stays");
});

test("a file that is pasted or dropped anywhere on the task's page opens the box; words stay words, and a field of another form keeps its own (issue #1895)", async () => {
  const p = tab(await box());
  const h1 = p.world.document.querySelector("h1"), fold = p.form.closest("details");
  assert.ok(!fold.open);
  const over = await p.fire("dragover", h1, { dataTransfer: { types: ["Files"], files: [] } });
  const dropped = await p.fire("drop", h1, { dataTransfer: { types: ["Files"], files: [file("offer.pdf")] } });
  assert.deepEqual([over.defaultPrevented, dropped.defaultPrevented, p.ids().length, fold.open], [true, true, 1, true]);
  assert.equal((await p.fire("paste", h1, { clipboardData: { types: ["Files"], files: [file("b.pdf")] } })).defaultPrevented, true);
  const words = p.form.querySelector('[name="text"]');
  assert.equal((await p.fire("paste", words, { clipboardData: { types: ["text/plain", "Files"], files: [file("c.pdf")] } })).defaultPrevented, false, "a copied table carries a picture of itself");
  assert.equal(p.ids().length, 2);
  const other = p.world.document.querySelectorAll("textarea, input[type=text]").find((el) => el.closest("form") !== p.form && !el.closest("[data-pics]"));
  if (other) assert.equal((await p.fire("paste", other, { clipboardData: { types: ["Files"], files: [file("d.pdf")] } })).defaultPrevented, false);
  p.form.querySelectorAll("[data-give-off]")[0].click();
  await settle();
  assert.deepEqual([p.ids().length, p.said(), p.sent.at(-1).path, p.sent.at(-1).body], [1, "Taken away.", GIVEN_DROP_PATH, { id: "1".repeat(32) }]);
});

test("issue #1895: a run that what was added started is not told as one a comment started, where nobody may have written any", async () => {
  const at = (runId) => drawTask(gh("api", 77), { records: { [gh("api", 77)]: recordOf(gh("api", 77), "api", { runs: [run(runId, { flow: "fix", cause: "comment", reason: null })] }) } });
  assert.match(String(await at("gh-console-0123456789abcdef")), /The run on what was added completed/);
  assert.match(String(await at("gh-7701")), /The run a comment started completed/);
});
