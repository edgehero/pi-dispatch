// The pictures of a new task in the console (issue #1697, `DES-TASK-PICTURES`, `REQ-CONSOLE-SECURITY`): who may add and see one, asked of a real console
// over its own port; what the page's script does with a file that is picked, pasted or dropped, and keeps while a person writes; and what the pages say.
// Stood in: what keeps a picture, which counts what reached it.
import { makeConsoleAudit } from "@edgehero/pi-dispatch/console-audit";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { test } from "node:test";
import { hrefOf } from "../src/console/addresses.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
import * as sessions from "../src/console/sessions.mjs";
import { TASK_PICTURE_WORDS, taskCame } from "../src/console/panels/task-pictures.mjs";
import { TASK_OF_PICTURE_PATH, TASK_PICTURE_PATH } from "../src/console/task-picture-api.mjs";
import { TODO_PHOTO_BODY_BYTES } from "../src/console/todo-photo-api.mjs";
import { PICTURES_FULL, TASK_PICTURE_REFUSALS, picturesOfForm } from "../src/task-picture-view.mjs";
import { GOAL_PROJECTS, GOAL_TRIGGERS } from "./helpers/goal-goldens.mjs";
import { DRAFT, DRAFTER, drawNewTask } from "./helpers/new-task-goldens.mjs";
import { taskData, taskFleet } from "./helpers/task-page-goldens.mjs";
import { Event, fakeStorage, runConsoleScript } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const TOKENS = { operator: `pdc_${"o".repeat(43)}`, viewer: `pdc_${"v".repeat(43)}`, agent: `pdc_${"a".repeat(43)}` };
const idOf = (n) => `task-${String(n).repeat(32)}`;
const PNG = Buffer.from("a picture");
const PICTURE = { id: idOf(1), type: "image/png", width: 40, height: 30, bytes: PNG.length };

async function served(t, { readOnly = false, keep = async () => ({ picture: PICTURE, digest: "d".repeat(64) }), read = async () => ({ picture: { ...PICTURE, item: "github:acme/web#530", data: PNG } }) } = {}) {
  const now = () => Date.UTC(2026, 11, 30, 12);
  const file = { version: 1, generation: 0, tokens: Object.entries(TOKENS).map(([role, token]) => ({ name: `${role}-1`, role, sha256: sha256(token), createdAt: "2026-10-01T00:00:00.000Z" })) };
  const reached = [], rows = [];
  // The log's own writer, which takes no word it does not know: a row it refuses is in no log.
  const audit = makeConsoleAudit({ logsDir: tempDir("picture-audit-"), now });
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly, maxMs: 12 * 3600_000 }, now, audit: { append: (row) => { audit.append(row); rows.push(row); return row; } },
    sessions: sessions.makeSessionStore({ now }), cookies: sessions, tickets: { issue: () => ({ ticket: "t" }), redeem: () => ({ refusal: "no" }) },
    readTokens: () => ({ file }), findToken: (f, presented) => f.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }), writePauseWindows: () => ({ ok: true }), pageDeps: { env: {}, now, deployment: { folder: "pi-dispatch" } },
    actionDeps: { rm: { keepTaskPicture: async (o) => { reached.push(["keep", o.by, o.bytes.length]); return keep(o); } }, taskPictures: { read: async (id) => { reached.push(["read", id]); return read(id); } }, paths: { valkeyUrl: "redis://unused" }, env: {} },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });
  const { port } = server.address();
  const host = `127.0.0.1:${port}`;
  const send = ({ method = "GET", path, headers = {}, body = null }) => new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host, ...headers }, setHost: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks), text: Buffer.concat(chunks).toString("utf8") }));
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
    post: (role, { headers = {}, body = { data: PNG.toString("base64") }, path = TASK_PICTURE_PATH } = {}) => send({ method: "POST", path, headers: { origin: `http://${host}`, "content-type": "application/json", ...as(role), ...headers }, body: JSON.stringify(body) }),
    get: (role, path = `${TASK_PICTURE_PATH}?id=${idOf(1)}`, method = "GET") => send({ method, path, headers: { accept: "text/html", ...as(role) } }),
  };
}

test("an operator alone adds a picture and sees it: a viewer, an agent, nobody, another origin and a form post are refused before anything is read of it (issue #1697)", async (t) => {
  const c = await served(t);
  for (const [role, status] of [["viewer", 403], ["agent", 403], [null, 401]]) {
    assert.equal((await c.post(role)).status, status, `${role} adds`);
    assert.ok([status, 302, 303].includes((await c.get(role)).status), `${role} looks`);
  }
  for (const headers of [{ origin: "https://elsewhere.example" }, { "sec-fetch-site": "cross-site" }, { "content-type": "text/plain" }, { "content-type": "multipart/form-data; boundary=x" }]) assert.ok([403, 415].includes((await c.post("operator", { headers })).status), JSON.stringify(headers));
  assert.deepEqual(c.reached, [], "none of them reached what keeps it");
  const added = await c.post("operator");
  assert.deepEqual([added.status, JSON.parse(added.text)], [200, { picture: PICTURE }]);
  const seen = await c.get("operator");
  assert.deepEqual([seen.status, seen.headers["content-type"], seen.headers["x-content-type-options"], seen.headers["content-disposition"], seen.bytes.equals(PNG)], [200, "image/png", "nosniff", 'inline; filename="task-picture.png"', true]);
  assert.match(seen.headers["content-security-policy"], /default-src 'none'/);
  assert.equal(seen.headers["cache-control"], "no-store");
  const head = await c.get("operator", undefined, "HEAD");
  assert.deepEqual([head.status, head.bytes.length], [200, 0]);
  assert.deepEqual(c.reached.slice(0, 2), [["keep", "operator-1", PNG.length], ["read", idOf(1)]]);
  assert.deepEqual(c.rows.filter((r) => r.kind === "task-picture" && r.outcome === "ok").map((r) => [r.action, r.target, r.afterDigest]), [["write", idOf(1), "d".repeat(64)]], "and it is in the audit log");
  assert.equal(JSON.stringify(c.rows).includes(PNG.toString("base64")), false, "never what is on it");
});

test("what is no upload is refused by its shape, a body over its bound is not read, and every end is said (issue #1697)", async (t) => {
  const still = await served(t, { readOnly: true });
  assert.equal((await still.post("operator")).status, 403);
  assert.deepEqual(still.reached, []);
  const c = await served(t);
  assert.equal((await c.post("operator", { headers: { "content-length": String(TODO_PHOTO_BODY_BYTES + 1) } })).status, 413);
  for (const body of [{}, { data: "" }, { data: "AAA" }, { data: "A*==" }, { data: ["AAAA"] }, { data: "AAAA", name: "x.png" }]) assert.equal((await c.post("operator", { body })).status, 400, JSON.stringify(body));
  assert.equal((await c.post("operator", { path: `${TASK_PICTURE_PATH}?id=1` })).status, 400);
  for (const path of [TASK_PICTURE_PATH, `${TASK_PICTURE_PATH}?id=../x`, `${TASK_PICTURE_PATH}?id=${"1".repeat(32)}`, `${TASK_PICTURE_PATH}?id=${idOf(1)}&x=1`, `${TASK_PICTURE_PATH}?id=${idOf(1)}&id=${idOf(2)}`]) assert.equal((await c.get("operator", path)).status, 400, path);
  assert.deepEqual(c.reached, []);
  const large = await c.post("operator", { body: { data: Buffer.alloc(2 * 1024 * 1024 + 3).toString("base64") } });
  assert.deepEqual([large.status, JSON.parse(large.text).error], [413, TASK_PICTURE_REFUSALS["photo-too-large"]]);
  assert.doesNotMatch(Object.values(TASK_PICTURE_REFUSALS).join(" "), /photo/i, "a picture of a screen is called a picture");
  for (const [keep, status, said] of [[async () => ({ refusal: PICTURES_FULL }), 409, /take the most that is kept/], [async () => ({ unreachable: "Valkey did not answer" }), 503, /Valkey/], [async () => { throw new Error("secret detail"); }, 503, /could not be kept/]]) {
    const r = await (await served(t, { keep })).post("operator");
    assert.equal(r.status, status);
    assert.match(JSON.parse(r.text).error, said);
    assert.doesNotMatch(r.text, /secret detail/);
  }
  for (const [read, status] of [[async () => ({ picture: null }), 404], [async () => ({ error: "timeout" }), 503], [async () => { throw new Error("x"); }, 503], [async () => ({ picture: { ...PICTURE, type: "image/svg+xml", data: PNG } }), 404]]) assert.equal((await (await served(t, { read })).get("operator")).status, status);
});

test("the link an issue holds goes to the task of its picture, for each who may read a task, and says so where there is none (issue #1697)", async (t) => {
  const c = await served(t);
  const at = `${TASK_OF_PICTURE_PATH}?id=${idOf(1)}`;
  for (const role of ["operator", "viewer"]) {
    const r = await c.get(role, at);
    assert.deepEqual([r.status, r.headers.location], [303, hrefOf("task", { item: "github:acme/web#530" })], role);
  }
  const nobody = await c.get(null, at);
  assert.ok([302, 303].includes(nobody.status) && nobody.headers.location.startsWith("/login"), `${nobody.status} ${nobody.headers.location}`);
  assert.equal(c.reached.length, 2, "nothing is read for who is not signed in");
  assert.equal((await c.get("operator", `${TASK_OF_PICTURE_PATH}?id=x`)).status, 400);
  for (const [read, status, said] of [[async () => ({ picture: null }), 404, /not kept any more/], [async () => ({ picture: { ...PICTURE, item: null, data: PNG } }), 404, /not kept any more/], [async () => ({ error: "timeout" }), 503, /Something went wrong/]]) {
    const r = await (await served(t, { read })).get("viewer", at);
    assert.equal(r.status, status);
    assert.match(r.text, said);
  }
});

test("what a form names is looked up before anything is made, and one that is gone is named by its place (issue #1697)", async () => {
  const kept = { look: async (asked) => ({ pictures: asked.map((one) => ({ ...PICTURE, ...one })) }) };
  assert.deepEqual(await picturesOfForm(undefined, null), { pictures: null, line: null }, "a form of before has none");
  assert.deepEqual(await picturesOfForm([], kept), { pictures: null, line: null });
  const two = await picturesOfForm([{ id: idOf(1), says: "The button" }, { id: idOf(2) }], kept);
  assert.deepEqual(two.pictures.map((p) => [p.id, p.says]), [[idOf(1), "The button"], [idOf(2), undefined]]);
  assert.match(two.line, /^2 pictures go with it: pi gets them as files/);
  assert.match((await picturesOfForm([{ id: idOf(1) }, { id: idOf(2) }, { id: idOf(3) }], { look: async () => ({ gone: [1, 3] }) })).refusal, /^pictures 1 and 3 are not kept any more, .*Nothing was made$/);
  assert.match((await picturesOfForm([{ id: idOf(1) }], { look: async () => ({ gone: [1] }) }, { nothing: "Nothing was asked" })).refusal, /^picture 1 is not kept .*Nothing was asked$/);
  const lost = await picturesOfForm([{ id: idOf(1) }], { look: async () => ({ error: "timeout" }) });
  assert.deepEqual([lost.status, lost.state, /did not answer/.test(lost.refusal)], [503, "valkey", true]);
  assert.equal((await picturesOfForm([{ id: idOf(1) }], null)).status, 503, "a console that keeps none makes no task without them");
  assert.match((await picturesOfForm("x", kept)).refusal, /Nothing was made$/);
});

// ---- the page's script --------------------------------------------------------------------------------------------------------

/** What the console answers a preview with, and its confirm of a draft. */
const PREVIEW = { ticket: "t".repeat(43), html: '<button type="button" data-confirm>Draft it</button>', summary: [] };
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve)); };
/** The browser's own reader of a file, which this page has not. */
globalThis.FileReader ??= class { readAsDataURL(file) { this.result = `data:${file.type};base64,${Buffer.from(file.name).toString("base64")}`; queueMicrotask(() => this.onload()); } };
const file = (name, over = {}) => ({ name, type: "image/png", size: 600, ...over });
/** New task's page as a tab has it; the console answers each upload by `answer`, and `sent` counts them. */
function open(markup, { url = "/tasks/new?project=web", storage = fakeStorage(), answer = (n) => ({ status: 200, body: { picture: { id: idOf(n) } } }), gone = 404, ...opts } = {}) {
  const sent = [], asked = [];
  const fetch = async (path, init) => {
    if (path.startsWith(`${TASK_PICTURE_PATH}?id=`)) return { status: gone, ok: false };
    if (path !== TASK_PICTURE_PATH) { asked.push([path, JSON.parse(init?.body ?? "null")]); return { status: 200, ok: true, json: async () => (path.endsWith("/confirm") ? { ok: true, taskDraft: DRAFT.id, html: "" } : PREVIEW), headers: { get: () => null } }; }
    sent.push(JSON.parse(init.body));
    const { status, body } = await answer(sent.length);
    return { status, ok: status === 200, json: async () => { if (body === undefined) throw new Error("no body"); return body; }, headers: { get: () => null } };
  };
  const world = runConsoleScript(CONSOLE_SCRIPT, markup, { url, sessionStorage: storage, fetch, ...opts });
  const box = (at = 0) => world.document.querySelectorAll("[data-pics]")[at];
  return {
    world, sent, asked, storage, box,
    async pick(files, at = 0) { const el = box(at).querySelector("[data-pics-file]"); el.files = files; el.dispatchEvent(new Event("change", { bubbles: true })); await settle(); },
    async draft() {
      world.submit(world.document.querySelector("form[data-nt-ask]"), world.document.querySelector('button[form="wn-ask"]'));
      await settle();
      world.document.querySelector("[data-confirm]").dispatchEvent(new Event("click", { bubbles: true }));
      await settle();
    },
    async fire(type, target, fields) { const ev = new Event(type, { bubbles: true, ...fields }); target.dispatchEvent(ev); await settle(); return ev; },
    ids: (at = 0) => box(at).querySelectorAll("li[data-pic]").map((li) => li.getAttribute("data-pic")),
    said: (at = 0) => box(at).querySelector("[data-pics-said]").textContent,
    kept: (key = "pd-new-task") => JSON.parse(storage.getItem(key) ?? "null"),
  };
}

test("a file that is picked, pasted or dropped is added in its order, four at most, and stays in the tab with its words (issue #1697)", async () => {
  const markup = await drawNewTask({ query: { project: "web" } });
  const p = open(markup);
  assert.equal(p.box().hidden, false, "the part shows once the script runs");
  assert.match(markup, /<div data-pics hidden>/, "and not before");
  await p.pick([file("one"), file("two")]);
  assert.deepEqual([p.ids(), p.sent.map((s) => Buffer.from(s.data, "base64").toString())], [[idOf(1), idOf(2)], ["one", "two"]]);
  const says = p.box().querySelectorAll(".nt-say");
  p.world.type(says[0], " The button ");
  says[0].dispatchEvent(new Event("input", { bubbles: true }));
  assert.deepEqual(p.kept().fields.pictures, [{ id: idOf(1), says: "The button" }, { id: idOf(2) }]);
  // Pasted: a picture alone. Words that carry a picture of themselves are words.
  const words = p.world.document.querySelector("[data-nt-words]");
  const sheet = await p.fire("paste", words, { clipboardData: { types: ["text/plain", "Files"], files: [file("sheet")] } });
  assert.deepEqual([sheet.defaultPrevented, p.ids().length], [false, 2]);
  const pasted = await p.fire("paste", words, { clipboardData: { types: ["Files"], files: [file("three")] } });
  assert.deepEqual([pasted.defaultPrevented, p.ids().length], [true, 3]);
  // Dropped anywhere on the form, so the page never goes to the file; past four it says that it stopped.
  const over = await p.fire("dragover", words, { dataTransfer: { types: ["Files"], files: [] } });
  assert.deepEqual([over.defaultPrevented, p.box().classList.contains("nt-over")], [true, true]);
  const dropped = await p.fire("drop", words, { dataTransfer: { types: ["Files"], files: [file("four"), file("five")] } });
  assert.deepEqual([dropped.defaultPrevented, p.ids(), p.box().classList.contains("nt-over"), p.box().querySelector(".nt-add").hidden], [true, [1, 2, 3, 4].map(idOf), false, true]);
  assert.match(p.said(), /^4 pictures at most/);
  assert.equal(p.sent.length, 4, "the fifth went nowhere");
  assert.equal((await p.fire("drop", p.world.document.querySelector("h1"), { dataTransfer: { types: ["Files"], files: [file("x")] } })).defaultPrevented, false, "outside the form it is the browser's");
  // Taken away, and drawn back on the next page with the words under each.
  p.box().querySelectorAll("[data-pics-off]")[1].click();
  assert.deepEqual([p.ids(), p.box().querySelector(".nt-add").hidden, p.world.document.activeElement.hasAttribute("data-pics-add")], [[1, 3, 4].map(idOf), false, true]);
  const next = open(await drawNewTask({ query: { project: "api" } }), { url: "/tasks/new?project=api", storage: p.storage });
  assert.deepEqual([next.ids(), next.box().querySelector(".nt-say").value, next.box().querySelector("img").src], [[1, 3, 4].map(idOf), "The button", `${TASK_PICTURE_PATH}?id=${idOf(1)}`]);
});

test("a picture that is small enough goes as it is, and a larger one, or one of another kind, is drawn anew as a smaller JPEG (issue #1697)", async (t) => {
  const markup = await drawNewTask({ query: { project: "web" } });
  const sizes = { small: [1440, 900], wide: [4032, 3024], heavy: [1440, 900], moving: [320, 200], over: [2001, 1200] };
  let closed = 0;
  globalThis.createImageBitmap = async (one) => ({ width: sizes[one.name][0], height: sizes[one.name][1], close: () => { closed += 1; } });
  t.after(() => delete globalThis.createImageBitmap);
  const p = open(markup);
  const real = p.world.document.createElement, drawn = [];
  p.world.document.createElement = (name) => (name !== "canvas" ? real.call(p.world.document, name) : { getContext: () => ({ fillRect() {}, drawImage() {} }), toBlob(done, type, quality) { drawn.push([this.width, this.height, type, quality]); done({ name: `drawn-${this.width}`, type, size: 900 }); } });
  await p.pick([file("small"), file("wide"), file("heavy", { size: 3 * 1024 * 1024 }), file("moving", { type: "image/gif" })]);
  assert.deepEqual(p.sent.map((s) => Buffer.from(s.data, "base64").toString()), ["small", "drawn-2000", "drawn-1440", "drawn-320"]);
  assert.deepEqual([drawn[0], closed], [[2000, 1500, "image/jpeg", 0.85], 4]);
  // Every picture a browser made smaller is in the box a draft's model is weighed for by its pixels: one a little over it too.
  const next = open(markup);
  next.world.document.createElement = p.world.document.createElement;
  await next.pick([file("over")]);
  assert.deepEqual(drawn.at(-1).slice(0, 2), [2000, 1199]);
});

test("a picture that comes while a person writes under another leaves them there; else the focus goes to its line (issue #1697)", async () => {
  let arrive = null;
  const p = open(await drawNewTask({ query: { project: "web" } }), { answer: async (n) => { if (n === 2) await new Promise((resolve) => (arrive = resolve)); return { status: 200, body: { picture: { id: idOf(n) } } }; } });
  await p.pick([file("a")]);
  const says = () => p.box().querySelectorAll(".nt-say");
  assert.equal(p.world.document.activeElement, says()[0]);
  await p.pick([file("b")]);
  says()[0].focus();
  arrive();
  await settle();
  assert.deepEqual([p.ids(), p.world.document.activeElement === says()[0]], [[idOf(1), idOf(2)], true]);
});

test("a draft brings the pictures it was asked for with to a tab that did not ask for it; the tab that did keeps them as the person has them now (issue #1697)", async () => {
  const pictures = [{ id: idOf(1), digest: "1".repeat(64), type: "image/png", width: 40, height: 30, bytes: 600, says: "The button" }, { id: idOf(2), digest: "2".repeat(64), type: "image/png", width: 40, height: 30, bytes: 600 }];
  const done = { ...DRAFT, state: "drafted", startedAt: DRAFT.at, endedAt: DRAFT.at, title: "T", body: "B", doneWhen: [], costMicros: 1, pictures, saw: 2 };
  const url = `/tasks/new?draft=${DRAFT.id}`;
  const page = (over = {}) => drawNewTask({ query: `draft=${DRAFT.id}`, drafted: { ...done, ...over } });
  const has = (p) => [p.ids(), p.box().querySelectorAll(".nt-say").map((el) => el.value)];
  const other = open(await page(), { url });
  assert.deepEqual(has(other), [[idOf(1), idOf(2)], ["The button", ""]]);
  // What they do with them there stays in that tab, one taken away and then both.
  other.box().querySelector("[data-pics-off]").click();
  assert.deepEqual(open(await page(), { url, storage: other.storage }).ids(), [idOf(2)]);
  other.box().querySelector("[data-pics-off]").click();
  assert.deepEqual(open(await page(), { url, storage: other.storage }).ids(), []);
  const again = open(await page(), { url });
  again.world.submit(again.world.document.querySelector("form[data-new-task]"), again.world.document.querySelector("form[data-new-task] [data-enter]"));
  await settle();
  assert.deepEqual(again.asked[0][1].pictures, [{ id: idOf(1), says: "The button" }, { id: idOf(2) }], "and Create sends them");
  // While pi is at it, and where it failed: the words come back, and so do they.
  const begun = { ...DRAFT, state: "running", startedAt: DRAFT.at, pictures };
  const at = (drafted) => drawNewTask({ query: `draft=${DRAFT.id}`, drafted });
  for (const drafted of [{ ...DRAFT, pictures }, begun, { ...begun, state: "failed", why: "form", endedAt: DRAFT.at, costMicros: 1 }]) assert.deepEqual(open(await at(drafted), { url }).ids(), [idOf(1), idOf(2)], drafted.state);
  // The tab that asks: one more was added since, and another taken away.
  const asks = open(await drawNewTask({ query: { project: "web" } }));
  asks.world.type(asks.world.document.querySelector("[data-nt-words]"), DRAFT.words);
  await asks.pick([file("a"), file("b"), file("c")]);
  await asks.draft();
  assert.equal(asks.kept().asked, DRAFT.id);
  const wait = open(await at(begun), { url, storage: asks.storage });
  assert.deepEqual(wait.ids(), [idOf(1), idOf(2), idOf(3)]);
  wait.box().querySelector("[data-pics-off]").click();
  const came = open(await page(), { url, storage: wait.storage });
  assert.deepEqual([came.ids(), came.world.document.querySelector("[data-nt-mine]").hidden], [[idOf(2), idOf(3)], true], "with nothing of their own put by");
  // A tab that was writing another task: the draft has its own, and what the person had comes back with their words.
  const busy = open(await drawNewTask({ query: { project: "web" } }), { answer: () => ({ status: 200, body: { picture: { id: idOf(7) } } }) });
  busy.world.type(busy.world.document.querySelector("[data-nt-words]"), "Something else");
  await busy.pick([file("a")]);
  const there = open(await page(), { url, storage: busy.storage });
  assert.deepEqual(there.ids(), [idOf(1), idOf(2)]);
  there.world.document.querySelector("[data-nt-put-back]").click();
  assert.deepEqual(there.ids(), [idOf(7)]);
});

test("the pictures of a draft and those of the person's own words never mix in a tab that did not ask for it (issue #1697)", async () => {
  const pictures = [1, 2].map((n) => ({ id: idOf(n), digest: String(n).repeat(64), type: "image/png", width: 40, height: 30, bytes: 600 }));
  const done = { ...DRAFT, state: "drafted", startedAt: DRAFT.at, endedAt: DRAFT.at, title: "T", body: "B", doneWhen: [], costMicros: 1, saw: 2 };
  const url = `/tasks/new?draft=${DRAFT.id}`;
  const page = (over = {}) => drawNewTask({ query: `draft=${DRAFT.id}`, drafted: { ...done, pictures, ...over } });
  const answer = () => ({ status: 200, body: { picture: { id: idOf(7) } } });
  const words = async (p, said) => { const el = p.world.document.querySelector("[data-nt-words]"); p.world.type(el, said); await p.fire("input", el, {}); };
  const own = async ({ said = "Something else", picture = true } = {}) => {
    const p = open(await drawNewTask({ query: { project: "web" } }), { answer });
    if (said !== null) await words(p, said);
    if (picture) await p.pick([file("a")]);
    return p.storage;
  };
  const byHand = (p) => { p.world.document.querySelector("[data-nt-own]").click(); return p.kept().fields; };
  const mine = (p) => p.world.document.querySelector("[data-nt-mine]");
  // Write it yourself: the person's words come back with their own pictures, one or none, and with nothing of the draft's.
  const had = byHand(open(await page(), { url, storage: await own() }));
  assert.deepEqual([had.body, had.pictures], ["Something else", [{ id: idOf(7) }]]);
  const bare = byHand(open(await page(), { url, storage: await own({ picture: false }) }));
  assert.deepEqual([bare.body, bare.pictures], ["Something else", undefined]);
  // A tab with nothing of its own takes the draft's words along, and so its pictures.
  const none = byHand(open(await page(), { url }));
  assert.deepEqual([none.body, none.pictures], [DRAFT.words, [{ id: idOf(1) }, { id: idOf(2) }]]);
  // Put back first, and one of them taken away since: as it stands.
  const back = open(await page(), { url, storage: await own() });
  back.world.document.querySelector("[data-nt-put-back]").click();
  back.box().querySelector("[data-pics-off]").click();
  assert.equal(byHand(back).pictures, undefined);
  // A picture and no word is the person's as well: put by, and offered back.
  const wordless = open(await page(), { url, storage: await own({ said: null }) });
  assert.deepEqual([wordless.ids(), mine(wordless).hidden], [[idOf(1), idOf(2)], false]);
  const kept = byHand(wordless);
  assert.deepEqual([kept.body, kept.pictures], ["", [{ id: idOf(7) }]]);
  // A draft of no picture brings none, and Create sends none of another task.
  const plain = open(await page({ pictures: undefined, saw: undefined }), { url, storage: await own() });
  assert.deepEqual([plain.ids(), mine(plain).hidden], [[], false]);
  plain.world.submit(plain.world.document.querySelector("form[data-new-task]"), plain.world.document.querySelector("form[data-new-task] [data-enter]"));
  await settle();
  assert.equal(plain.asked[0][1].pictures ?? null, null);
  // While pi is at it, one is taken away here and one added: the draft comes to this tab as the person left them.
  const waits = open(await drawNewTask({ query: `draft=${DRAFT.id}`, drafted: { ...DRAFT, state: "running", startedAt: DRAFT.at, pictures } }), { url, answer });
  waits.box().querySelector("[data-pics-off]").click();
  await waits.pick([file("a")]);
  assert.deepEqual(open(await page(), { url, storage: waits.storage }).ids(), [idOf(2), idOf(7)]);
  // Another task was written there meanwhile, with its own picture, in the tab that asked for the draft and in one that was given it.
  const running = () => drawNewTask({ query: `draft=${DRAFT.id}`, drafted: { ...DRAFT, state: "running", startedAt: DRAFT.at, pictures } });
  const asks = open(await drawNewTask({ query: { project: "web" } }));
  await words(asks, DRAFT.words);
  await asks.draft();
  for (const storage of [asks.storage, undefined]) {
    const else_ = open(await running(), { url, storage: storage ?? fakeStorage(), answer });
    for (const off of else_.box().querySelectorAll("[data-pics-off]")) off.click();
    await words(else_, "Something else");
    await else_.pick([file("a")]);
    const came = open(await page(), { url, storage: else_.storage });
    assert.deepEqual([came.ids(), mine(came).hidden], [[idOf(1), idOf(2)], false]);
    const again = byHand(came);
    assert.deepEqual([again.body, again.pictures], ["Something else", [{ id: idOf(7) }]]);
  }
  // The same with a title and no other word.
  const only = open(await running(), { url, storage: asks.storage, answer });
  await words(only, "");
  only.world.type(only.world.document.querySelector('form[data-new-task] [name="title"]'), "Something else");
  await only.pick([file("a")]);
  assert.deepEqual(open(await page(), { url, storage: only.storage }).ids(), [idOf(1), idOf(2)]);
  // Asked for with a title of its own: the draft keeps the pictures as they are here, and another draft opened after it puts them by with the title.
  const titled = open(await drawNewTask({ query: { project: "web" } }), { answer });
  titled.world.type(titled.world.document.querySelector('form[data-new-task] [name="title"]'), "My title");
  await words(titled, DRAFT.words);
  await titled.pick([file("a")]);
  await titled.draft();
  const first = open(await page(), { url, storage: titled.storage });
  assert.deepEqual([first.ids(), mine(first).hidden], [[idOf(7)], false]);
  const OTHER = "a1b2c3d4e5f60718", second = open(await drawNewTask({ query: `draft=${OTHER}`, drafted: { ...done, pictures, id: OTHER } }), { url: `/tasks/new?draft=${OTHER}`, storage: titled.storage });
  assert.deepEqual(second.ids(), [idOf(1), idOf(2)]);
  const left = byHand(second);
  assert.deepEqual([left.title, left.pictures], ["My title", [{ id: idOf(7) }]]);
  // And in a tab with words of its own they stay this tab's until the draft is there.
  const busy = open(await drawNewTask({ query: `draft=${DRAFT.id}`, drafted: { ...DRAFT, state: "running", startedAt: DRAFT.at, pictures } }), { url, storage: await own() });
  assert.deepEqual(busy.ids(), [idOf(7)]);
});

test("a file that is refused says why and leaves the others, and what stands in front of the console is told apart from it (issue #1697)", async () => {
  const markup = await drawNewTask({ query: { project: "web" } });
  for (const [answer, said] of [[{ status: 409, body: { error: "This is no picture." } }, /^This is no picture\.$/], [{ status: 413 }, /in front of this console refuses/], [{ status: 200, body: { picture: { id: "../x" } } }, /refused the request/]]) {
    const p = open(markup, { answer: (n) => (n === 2 ? answer : { status: 200, body: { picture: { id: idOf(n) } } }) });
    await p.pick([file("a"), file("b"), file("c")]);
    assert.deepEqual(p.ids(), [idOf(1), idOf(3)]);
    assert.match(p.said(), said);
  }
  const unread = open(markup, { gone: 503 });
  await unread.pick([file("a")]);
  const there = unread.box().querySelector("img");
  there.tagName ??= "IMG";
  await unread.fire("error", there, {});
  assert.equal(unread.box().querySelector(".nt-gone").textContent, "Not shown", "one that could not be read just now is not said to be gone");
  const none = open(markup);
  await none.pick([file("notes.txt", { type: "text/plain" })]);
  assert.deepEqual([none.sent.length, none.said()], [0, "Only a picture goes here: JPEG, PNG or WebP."]);
  await none.pick([file("huge", { size: 9 * 1024 * 1024 })]);
  assert.deepEqual([none.sent.length, none.said()], [0, TASK_PICTURE_REFUSALS["photo-too-large"]]);
  // One that is on the page and gone from the server.
  await none.pick([file("a")]);
  const img = none.box().querySelector("img");
  img.tagName ??= "IMG";
  await none.fire("error", img, {});
  assert.deepEqual([none.box().querySelector("li[data-pic] img"), none.box().querySelector(".nt-gone").textContent], [null, "Not kept any more"]);
  assert.match(none.said(), /Take it away and add it again/);
  assert.deepEqual(none.ids(), [idOf(1)], "it stays named, so the preview says it too and nothing is made without it");
});

test("a press sends the pictures as they stand and waits for one still on its way, and a draft of them costs what its button then says (issue #1697)", async () => {
  const markup = await drawNewTask({ query: { project: "web" } });
  let arrive = null;
  const p = open(markup, { answer: async (n) => { if (n === 2) await new Promise((resolve) => (arrive = resolve)); return { status: 200, body: { picture: { id: idOf(n) } } }; } });
  const { document } = p.world;
  const sees = () => document.querySelectorAll("[data-nt-pics]").map((el) => el.textContent).join("|");
  assert.match(sees(), /Draft it, up to \$0\.05\|pi reads only these words and the code of acme\/web/);
  p.world.type(document.querySelector("[data-nt-words]"), "Show it is busy");
  p.world.type(document.querySelector('form[data-new-task] [name="title"]'), "Busy button");
  await p.pick([file("a")]);
  assert.match(sees(), /Draft it, up to \$0\.15\|pi reads only these words, the pictures and the code of acme\/web/);
  p.world.type(p.box().querySelector(".nt-say"), "The button");
  await p.pick([file("b")]);
  assert.match(p.said(), /^Adding the picture/);
  const [ask, task] = [document.querySelector("form[data-nt-ask]"), document.querySelector("form[data-new-task]")];
  p.world.submit(ask, document.querySelector('button[form="wn-ask"]'));
  await settle();
  assert.deepEqual(p.asked, [], "a press before the second is there asks nothing");
  arrive();
  await settle();
  const pictures = [{ id: idOf(1), says: "The button" }, { id: idOf(2) }];
  p.world.submit(ask, document.querySelector('button[form="wn-ask"]'));
  await settle();
  p.world.submit(task, task.querySelector("[data-enter]"));
  await settle();
  assert.deepEqual(p.asked.map(([path, body]) => [path, body.words ?? body.title, body.pictures]), [["/api/act/task-draft/preview", "Show it is busy", pictures], ["/api/act/task-create/preview", "Busy button", pictures]]);
  // A model that cannot look costs no more, and that is said before anything is asked.
  const blind = open(await drawNewTask({ query: { project: "web" }, drafter: { ...DRAFTER, sees: false, picturesCapMicros: DRAFTER.capMicros } }));
  await blind.pick([file("a")]);
  const said = blind.world.document.querySelectorAll("[data-nt-pics]").map((el) => el.textContent).join("|");
  assert.match(said, /which can't look at pictures: the draft goes without them, and the run gets them all the same/);
  assert.doesNotMatch(blind.world.document.querySelector('button[form="wn-ask"]').textContent, /0\.15/);
});

test("each task of a goal has its own pictures, which move with it and go with it (issue #1697)", async () => {
  const markup = await drawNewTask({ query: "goal=1&project=api", triggers: GOAL_TRIGGERS, projects: GOAL_PROJECTS });
  const p = open(markup, { url: "/tasks/new?goal=1&project=api" });
  const rows = p.world.document.querySelectorAll("li[data-goal-task]");
  const at = (n) => p.world.document.querySelectorAll("[data-pics]").indexOf(rows[n - 1].querySelector("[data-pics]"));
  await p.pick([file("one")], at(1));
  p.world.document.querySelector('[data-goal-op="add"]').click();
  await p.fire("drop", rows[1].querySelector("textarea"), { dataTransfer: { types: ["Files"], files: [file("two")] } });
  assert.deepEqual([p.ids(at(1)), p.ids(at(2))], [[idOf(1)], [idOf(2)]]);
  rows[1].querySelector('[data-goal-op="up"]').click();
  assert.deepEqual([p.ids(at(1)), p.ids(at(2))], [[idOf(2)], [idOf(1)]]);
  assert.deepEqual(p.kept("pd-goal").tasks.map((task) => task.pictures), [[{ id: idOf(2) }], [{ id: idOf(1) }]]);
  rows[0].querySelector('[data-goal-op="out"]').click();
  assert.deepEqual(p.ids(at(1)), [idOf(1)]);
  const outside = await p.fire("drop", p.world.document.querySelector('form[data-goal] [name="goal"]'), { dataTransfer: { types: ["Files"], files: [file("x")] } });
  assert.deepEqual([outside.defaultPrevented, p.sent.length], [true, 2], "beside a task it is added nowhere, and the page stays");
});

test("a picture of a goal's task that is still on its way ends at its own task, wherever that went (issue #1697)", async () => {
  const markup = await drawNewTask({ query: "goal=1&project=api", triggers: GOAL_TRIGGERS, projects: GOAL_PROJECTS });
  const world = async () => {
    const held = [];
    const p = open(markup, { url: "/tasks/new?goal=1&project=api", answer: async (n) => { await new Promise((resolve) => held.push(resolve)); return { status: 200, body: { picture: { id: idOf(n) } } }; } });
    const rows = p.world.document.querySelectorAll("li[data-goal-task]");
    const at = (n) => p.world.document.querySelectorAll("[data-pics]").indexOf(rows[n - 1].querySelector("[data-pics]"));
    for (let i = 0; i < 2; i++) p.world.document.querySelector('[data-goal-op="add"]').click();
    const press = (n, op) => rows[n - 1].querySelector(`[data-goal-op="${op}"]`).click();
    const arrive = async () => { held.shift()(); await settle(); };
    return { p, at, press, arrive, ids: () => [1, 2, 3].map((n) => p.ids(at(n))) };
  };
  const up = await world();
  await up.p.pick([file("a"), file("b")], up.at(2));
  up.press(2, "up");
  assert.deepEqual([up.p.said(up.at(1)), up.p.said(up.at(2))], ["Adding 2 pictures\u2026", ""], "it says so where it goes");
  await up.arrive();
  up.press(1, "down");
  await up.arrive();
  assert.deepEqual(up.ids(), [[], [idOf(1), idOf(2)], []]);
  assert.deepEqual(up.p.kept("pd-goal").tasks.map((task) => task.pictures.length), [0, 2, 0]);
  const out = await world();
  await out.p.pick([file("a")], out.at(3));
  out.press(1, "out");
  await out.arrive();
  assert.deepEqual(out.ids(), [[], [idOf(1)], []]);
  // Its own task went: it is nobody's, and stays on no page.
  const gone = await world();
  await gone.p.pick([file("a"), file("b")], gone.at(1));
  gone.press(1, "out");
  await gone.arrive();
  assert.deepEqual([gone.ids(), gone.p.sent.length], [[[], [], []], 1], "and the one after it is not sent");
});

// ---- what a page says ---------------------------------------------------------------------------------------------------------

test("a page holds the pictures of a task for an operator, and for everybody else their number alone, before a word of it is drawn (issue #1697)", async () => {
  const item = "github:acme/api#131", came = [{ ...PICTURE, digest: "d".repeat(64), says: "The spinner stays" }];
  const load = async (over) => (await taskData(item, { ...over, fleet: (s) => taskFleet(s, { over: { taskPictures: { listOf: async () => ({ pictures: came }) } } }) })).data;
  assert.deepEqual((await load({})).taskPictures, { pictures: came });
  for (const over of [{ role: "viewer" }, { role: "agent" }, { chat: true }]) {
    const data = await load(over);
    assert.deepEqual(data.taskPictures, { count: 1 }, JSON.stringify(over));
    assert.ok(!JSON.stringify(data).includes("The spinner stays"), JSON.stringify(over));
  }
});

test("a task's page shows the pictures that came with it to an operator, and to everybody else how many (issue #1697)", () => {
  const pictures = [{ ...PICTURE, says: `The "button" <b>` }, { ...PICTURE, id: idOf(2) }];
  const draw = (role, taskPictures) => String(taskCame({ role, data: { taskPictures } }));
  const own = draw("operator", { pictures });
  assert.equal([...own.matchAll(/<img src="\/api\/task-picture\?id=task-/g)].length, 2);
  assert.ok(own.includes("The &quot;button&quot; &lt;b&gt;") && own.includes('alt="Picture 2"') && !own.includes("<b>The"));
  // The live load holds them for every role, and what is drawn is judged for the one who looks.
  for (const [role, data] of [["viewer", { pictures }], ["viewer", { count: 2 }], ["agent", { count: 2 }], ["operator", { count: 2 }]]) {
    const said = draw(role, data);
    assert.match(said, /2 pictures came with it\. Operators see them\./, role);
    assert.doesNotMatch(said, /task-1|button|<img/, role);
  }
  assert.match(draw("viewer", { count: 1 }), /One picture came with it\. Operators see it\./);
  assert.deepEqual([draw("operator", { pictures: [] }), draw("viewer", { count: 0 }), String(taskCame({ role: "operator", data: {} }))], ["", "", ""]);
  assert.match(draw("operator", { unread: true }), /could not be read/);
  assert.ok(own.includes(TASK_PICTURE_WORDS.came));
});
