// Issue #1329: a custom view's page in the browser and on the server: what its frame is given and when, what it may say back,
// who an ask of it is said to come from, and the one address its own copy is served from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ARTIFACTS_CHUNK_BYTES } from "@edgehero/pi-dispatch/artifacts-channel";
import { makeProjectViewsService } from "../src/project-views.mjs";
import { decidingWords, readViewPage } from "../src/project-view-page-file.mjs";
import { ARTIFACT_AGENT_REFUSAL, ARTIFACT_SCRIPTS_CSP, VIEW_PAGE_GONE, getArtifact, getArtifactFrame } from "../src/console/artifact-api.mjs";
import { CUSTOM_VIEW_OFF, customViewOff } from "../src/console/project-view-custom.mjs";
import { consoleConfig } from "../src/console/config.mjs";
import { CONFIRM_SLOT_ID, refusalHtml } from "../src/console/confirm-view.mjs";
import { html } from "../src/console/html.mjs";
import { barLike } from "./helpers/preview-bar.mjs";
import { ASKED_BY_HEADER, askedByOf, askedLine, PAGE_ASK_MALFORMED } from "../src/console/page-ask.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";

const KEY = "shop/cycle";
const ASKED = "project=shop&view=cycle";
const numbers = (n, at = "2026-12-26T10:00:00.000Z", key = KEY) => `<time datetime="">${at}</time><pre>${JSON.stringify({ type: "pi-dispatch.snapshot", v: 1, source: "work", state: "read", total: n, rows: [{ group: "&lt;/pre&gt;" }] })}</pre>`;
const page = ({ frame = `data-asked-by="${ASKED.replace("&", "&amp;")}"`, first = numbers(1) } = {}) => `<!doctype html><html><head></head><body data-live="1"><main>
  <section data-panel="p-view" id="p-view"><p><span data-view-given="${KEY}"><time datetime="2026-12-26T09:00:00.000Z" data-time="clock" title="an earlier one">09:00 UTC</time></span></p><p data-artifact-dropped hidden></p><div data-artifact-ask hidden></div><iframe data-artifact-frame data-view-frame="${KEY}" data-src="/api/artifact/frame?x" ${frame}></iframe></section>
  <section data-panel="p-numbers" id="p-numbers"><div hidden data-view-numbers="shop/other">${numbers(99)}</div><div hidden data-view-numbers="${KEY}">${first}</div></section>
  <section id="${CONFIRM_SLOT_ID}" hidden></section></main></body></html>`;

/** The page booted, its frame's window a recorder: `load` fires the frame's own load event, `swap` a live change of the numbers. */
function boot(options, { navigator = {} } = {}) {
  const w = runConsoleScript(CONSOLE_SCRIPT, page(options), { url: "/projects/shop", navigator });
  const frame = w.document.querySelector("iframe[data-view-frame]");
  const got = [];
  frame.contentWindow = { postMessage: (data, to) => got.push({ data, to }) };
  const strip = w.document.querySelector("[data-artifact-dropped]");
  // A press in the page gives its frame the focus.
  frame.focus();
  return {
    w, frame, got, strip,
    load: () => frame.dispatchEvent(new Event("load", { bubbles: false })),
    say: (data, source = frame.contentWindow) => w.windowEvent("message", { source, data }),
    put(html) { w.document.querySelector(`[data-view-numbers="${KEY}"]`).innerHTML = html; w.document.dispatchEvent(new Event("visibilitychange")); },
    see(state) { w.document.visibilityState = state; w.document.dispatchEvent(new Event("visibilitychange")); },
  };
}

test("the frame gets its own view's numbers once it loaded, to its window alone, and the page says from when", () => {
  const { w, frame, got, load } = boot();
  assert.equal(frame.getAttribute("src"), "/api/artifact/frame?x");
  assert.equal(got.length, 0, "nothing before it loaded");
  load();
  assert.equal(got.length, 1);
  assert.deepEqual([got[0].data.total, got[0].data.at, got[0].data.rows, got[0].to], [1, "2026-12-26T10:00:00.000Z", [{ group: "</pre>" }], "*"]);
  const given = w.document.querySelector("[data-view-given] time");
  assert.equal(given.getAttribute("datetime"), "2026-12-26T10:00:00.000Z");
  assert.match(given.getAttribute("title"), /10:00/, "and not the one before it");
});

test("changed numbers go at most once a second, the last of them; the same numbers are not sent again, and a page that loads again gets them", () => {
  const { w, got, load, put } = boot();
  load();
  put(numbers(2)); put(numbers(3));
  assert.equal(got.length, 1, "within the second");
  w.tick(1000);
  assert.deepEqual(got.map((g) => g.data.total), [1, 3], "the newest, once");
  put(numbers(3, "2026-12-26T10:05:00.000Z"));
  w.tick(5000);
  assert.equal(got.length, 2, "only a later reading of the same numbers");
  load();
  assert.deepEqual(got.map((g) => g.data.total), [1, 3, 3]);
  for (let i = 0; i < 20; i++) load();
  w.tick(999);
  assert.equal(got.length, 3, "a page that loads itself over and over is given nothing more often");
  w.tick(1);
  assert.equal(got.length, 4);
});

test("a tab nobody looks at gets nothing, and the newest once it is looked at again", () => {
  const { w, got, load, put, see } = boot();
  see("hidden");
  load();
  put(numbers(4));
  w.tick(5000);
  assert.equal(got.length, 0);
  see("visible");
  assert.deepEqual(got.map((g) => g.data.total), [4]);
});

test("a preview's numbers, whose time says that its words stay, reach its frame as the page's do", () => {
  const { got, load } = boot({ first: numbers(7).replace('<time datetime="">', '<time datetime="" data-time="exact">') });
  load();
  assert.deepEqual(got.map((g) => [g.data.total, g.data.at]), [[7, "2026-12-26T10:00:00.000Z"]]);
});

test("numbers that are none give nothing, and never throw", () => {
  for (const first of ["", "<pre>{</pre><time></time>", "<pre></pre>"]) { const b = boot({ first }); b.load(); assert.equal(b.got.length, 0, first); }
});

test("a page sets its own frame's height, in whole pixels from 80 to 2,000 and at most four times a second; in its preview it does not", () => {
  const { w, frame, say, strip } = boot();
  say({ height: 640 });
  assert.equal(frame.style.height, "640px");
  say({ height: 5 }); say({ height: 999999 }); say({ height: 700 });
  assert.equal(frame.style.height, "640px");
  w.tick(250);
  assert.equal(frame.style.height, "700px", "the last it said");
  w.tick(250);
  say({ height: 5 }); w.tick(250); assert.equal(frame.style.height, "80px");
  say({ height: 999999 }); w.tick(250); assert.equal(frame.style.height, "2000px");
  assert.ok(strip.hidden);
  for (const height of [1.5, "300", null, NaN, Infinity, -Infinity]) say({ height });
  say({ height: 300, width: 9 });
  assert.match(strip.textContent, /^7 messages/);
  assert.equal(frame.style.height, "2000px");
  const preview = boot({ frame: "data-view-fixed" });
  preview.say({ height: 640 });
  assert.notEqual(preview.frame.style.height, "640px");
  for (const said of ["junk", { open: "page", id: "spend" }, { action: "rerun", body: { jobId: "gh-1" } }]) preview.say(said);
  assert.ok(preview.strip.hidden, "what a preview says is not counted on the page's own strip");
  assert.deepEqual([preview.w.location.assigned, preview.w.fetch.calls.length], [[], 0]);
});

test("while a bar is open the page is put away: it has no room to measure itself by, so what it says then is not its height", async () => {
  const { w, frame, say } = boot();
  say({ height: 640 }); w.tick(250);
  say({ action: "rerun", body: { jobId: "gh-1" } });
  assert.equal(frame.style.display, "none");
  say({ height: 80 }); w.tick(1000);
  await w.fetch.open("/api/act/rerun/preview").answer(400, { error: "no such run", html: String(refusalHtml({ where: "preview", sentence: "no such run", status: 400 })) });
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  assert.equal(frame.style.display, "none", "a refusal's bar too");
  slot.querySelector("[data-close], [data-cancel]").click();
  assert.deepEqual([slot.hidden, frame.style.display, frame.style.height], [true, "", "640px"]);
  say({ height: 300 });
  assert.equal(frame.style.height, "300px");
});

test("an adoption's preview shows its page, and the first Confirm only puts it away: the second, from someone who went there, adopts", async () => {
  const { w } = boot();
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  const form = w.document.createElement("form");
  form.setAttribute("data-action", "project-view-adopt");
  w.document.querySelector("section[data-panel]").append(form);
  const card = w.document.createElement("div");
  for (const [k, v] of [["data-chat-ask", ""], ["data-chat-key", "a1:c1"], ["data-asked-by", "project=web&view=deps"]]) card.setAttribute(k, v);
  form.after(card);
  w.window.piDispatchAsk(card, "project-view-adopt", { project: "web", view: "deps" });
  const PAGE = html`<div class="vwc__frame"><iframe data-src="/api/artifact/frame?new" data-artifact-frame data-view-frame="preview:web/deps" data-view-fixed></iframe></div>`;
  const bar = String(barLike({ title: "Adopt deps", expiresAt: Date.now() + 300_000, now: Date.now(), confirmLabel: "Adopt", look: PAGE }));
  await w.fetch.open("/api/act/project-view-adopt/preview").answer(200, { ticket: "tk-1", action: "project-view-adopt", html: bar });
  const inBar = slot.querySelector("iframe"), confirm = slot.querySelector("[data-confirm]");
  const sent = () => w.fetch.calls.filter((c) => /confirm$/.test(c.url)).length;
  const on = (el, type, more) => el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), more));
  const press = (detail = 1) => { on(w.document, "pointerdown", { pointerType: "mouse" }); if (!confirm.disabled) on(confirm, "click", { detail }); };
  assert.equal(inBar.getAttribute("src"), "/api/artifact/frame?new");
  assert.notEqual(inBar.style.display, "none", "a person looks at it");
  w.tick(1000);
  on(w.document, "pointermove", { screenX: 1, screenY: 1 }); on(w.document, "pointermove", { screenX: 90, screenY: 90 });
  press();
  assert.deepEqual([sent(), inBar.style.display, confirm.disabled], [0, "none", true]);
  assert.match(slot.textContent, /The page is put away, so nothing you see here is its own\. Press Confirm again to go on\./);
  w.tick(1500);
  press();
  assert.equal(sent(), 0, "the pointer went nowhere since");
  on(w.document, "pointermove", { screenX: 90, screenY: 90 }); on(w.document, "pointermove", { screenX: 90, screenY: 120 });
  press();
  assert.equal(sent(), 1);
});

test("a page's asks and opens count only while a press in it gave it the focus, and never while it is put away", () => {
  const { w, frame, say, strip } = boot();
  const button = w.document.createElement("button");
  frame.after(button);
  button.focus();
  say({ open: "page", id: "runs" }); say({ action: "rerun", body: { jobId: "gh-1" } });
  assert.deepEqual([w.location.assigned, w.fetch.calls.length], [[], 0], "a press on the console is none in the page");
  frame.focus();
  say({ action: "rerun", body: { jobId: "gh-1" } });
  assert.equal(w.fetch.calls.length, 1);
  frame.focus();
  say({ open: "page", id: "runs" }); say({ action: "rerun", body: { jobId: "gh-2" } });
  assert.deepEqual([w.location.assigned, w.fetch.calls.length], [[], 1], "it is put away");
  assert.match(strip.textContent, /^4 messages/);
});

test("a preview the person opened beside a page is as careful: a press where the pointer already stood sends nothing", async () => {
  const { w } = boot();
  const slot = w.document.getElementById(CONFIRM_SLOT_ID);
  const form = w.document.createElement("form");
  form.setAttribute("data-action", "project-view-dismiss");
  const button = w.document.createElement("button");
  button.setAttribute("type", "submit");
  form.append(button);
  w.document.querySelector("section[data-panel]").append(form);
  button.click();
  await w.fetch.open("/api/act/project-view-dismiss/preview").answer(200, { ticket: "tk-1", action: "project-view-dismiss", html: String(barLike({ title: "Dismiss", expiresAt: Date.now() + 300_000, now: Date.now(), confirmLabel: "Dismiss" })) });
  const confirm = slot.querySelector("[data-confirm]");
  const sent = () => w.fetch.calls.filter((c) => /confirm$/.test(c.url)).length;
  const press = () => { w.document.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerType: "mouse" })); if (!confirm.disabled) confirm.dispatchEvent(Object.assign(new Event("click", { bubbles: true }), { detail: 1 })); };
  assert.equal(confirm.disabled, true);
  w.tick(1000);
  press();
  assert.equal(sent(), 0);
  for (const screenY of [10, 40]) w.document.dispatchEvent(Object.assign(new Event("pointermove"), { screenX: 5, screenY }));
  press();
  assert.equal(sent(), 1);
});

test("a preview's page is loaded in the bar alone, never on a page that was sent without this script's bar", () => {
  assert.equal(boot({ frame: "data-view-fixed" }).frame.getAttribute("src"), null);
});

test("any bar puts away every page on the screen, and one the stream draws again meanwhile", async () => {
  const { w, frame } = boot();
  const card = w.document.createElement("div");
  for (const [k, v] of [["data-chat-ask", ""], ["data-chat-key", "a1:c1"]]) card.setAttribute(k, v);
  w.document.querySelector("section[data-panel]").append(card);
  w.window.piDispatchAsk(card, "rerun", { jobId: "gh-1" });
  assert.equal(frame.style.display, "none");
});

test("a kept file's own page sets no height, and one that no view adopted yet opens nothing and asks for nothing", () => {
  const { w, frame, say, strip } = boot({ frame: "" });
  say({ open: "page", id: "spend" });
  say({ action: "rerun", body: { jobId: "gh-1" } });
  assert.deepEqual([w.location.assigned, w.fetch.calls.length], [[], 0]);
  assert.match(strip.textContent, /^2 messages/);
  frame.removeAttribute("data-view-frame");
  say({ height: 640 });
  assert.match(strip.textContent, /^3 messages/);
});

test("it asks as the custom view it is, and only just after a press where the browser can say so", async () => {
  const { w, say } = boot();
  say({ action: "rerun", body: { jobId: "gh-1" } });
  assert.equal(w.fetch.open("/api/act/rerun/preview").init.headers[ASKED_BY_HEADER], ASKED);
  const unpressed = boot({}, { navigator: { userActivation: { isActive: false } } });
  unpressed.say({ action: "rerun", body: { jobId: "gh-1" } });
  unpressed.say({ open: "page", id: "spend" });
  assert.deepEqual([unpressed.w.location.assigned, unpressed.w.fetch.calls.length], [[], 0], "a page that sends its reader away by itself would leave the project's own page of no use");
  unpressed.w; const pressed = boot({}, { navigator: { userActivation: { isActive: true } } });
  pressed.say({ open: "page", id: "spend" });
  assert.deepEqual(pressed.w.location.assigned, ["/spend"]);

  assert.deepEqual(askedByOf(ASKED), { project: "shop", view: "cycle", name: "cycle", host: null, text: "cycle, a custom view of shop" });
  assert.match(String(askedLine(askedByOf(ASKED))), /Asked by <b>cycle<\/b>, a custom view of shop\. The page chose what this does/);
  for (const bad of ["project=shop&view=", "project=Shop&view=cycle", "project=shop&view=cycle&host=a", "project=shop&project=shop", "project=shop&view=cycle&name=x.html"]) assert.deepEqual(askedByOf(bad), { refusal: PAGE_ASK_MALFORMED }, bad);
});

// ---- the page's address ----

const HTML = "<!doctype html><script>addEventListener('message', console.log)</script>";
const SHA = createHash("sha256").update(HTML).digest("hex");
const ON = { renderHtml: true, scripts: true, customViews: true };
async function served(handler, query, { config = ON, projectViews = { page: async (...args) => (assert.deepEqual(args, ["shop", "cycle", SHA]), { text: HTML }) }, role = "viewer" } = {}) {
  const out = { status: null, headers: null, body: null };
  const res = { headersSent: false, writeHead(status, headers) { Object.assign(out, { status, headers }); this.headersSent = true; }, end(body) { out.body = body === undefined ? null : Buffer.from(body).toString("utf8"); }, on() {}, once() {}, off() {} };
  await handler({ res, session: { name: "ana", role }, searchParams: new URLSearchParams(query), deps: { pageDeps: { fleet: { projectViews } }, config }, json(status, body) { Object.assign(out, { status, body }); } });
  return out;
}
const QUERY = `project=shop&view=cycle&page=${SHA}`;

test("the adopted copy is served to the console's frame alone, sealed, and only where all three switches let it", async () => {
  const got = await served(getArtifactFrame, QUERY);
  assert.deepEqual([got.status, got.body, got.headers["content-type"], got.headers["content-security-policy"], got.headers["x-frame-options"]], [200, HTML, "text/html; charset=utf-8", ARTIFACT_SCRIPTS_CSP, "SAMEORIGIN"]);
  for (const off of ["renderHtml", "scripts", "customViews"]) {
    const no = await served(getArtifactFrame, QUERY, { config: { ...ON, [off]: false }, projectViews: { page: () => assert.fail("read though it is off") } });
    assert.deepEqual([no.status, JSON.stringify(no.body).includes(off === "customViews" ? CUSTOM_VIEW_OFF.host : "PI_ARTIFACTS_SCRIPTS are not both 1")], [403, true], off);
  }
  const opted = await served(getArtifactFrame, QUERY, { projectViews: { page: async () => ({ off: true }) } });
  assert.deepEqual([opted.status, JSON.stringify(opted.body).includes(CUSTOM_VIEW_OFF.project)], [403, true]);
  assert.deepEqual([customViewOff(ON, { optOut: ["custom-views"] }), customViewOff(ON, { optOut: ["merge-shadow"] }), customViewOff(ON, null), customViewOff(undefined, null)], ["project", null, null, "scripts"]);
  assert.ok(JSON.stringify((await served(getArtifactFrame, QUERY, { role: "agent" })).body).includes(ARTIFACT_AGENT_REFUSAL), "an agent's token opens no page");
  assert.notEqual((await served(getArtifact, QUERY)).status, 200, "never as a file of its own");
});

test("a page no view names now, one that is no HTML, one not read and a query that is not exactly one of each are refused", async () => {
  assert.ok(JSON.stringify(await served(getArtifactFrame, QUERY, { projectViews: { page: async () => ({ missing: true }) } })).includes(VIEW_PAGE_GONE));
  assert.equal((await served(getArtifactFrame, QUERY, { projectViews: { page: async () => ({ unreadable: "timeout" }) } })).status, 503);
  assert.equal((await served(getArtifactFrame, QUERY, { projectViews: { page: async () => ({ text: "just words" }) } })).status, 415);
  for (const bad of [`${QUERY}&host=mini1`, `${QUERY}&view=other`, `project=shop&view=cycle&page=abc`, `project=shop&page=${SHA}`, `project=Shop&view=cycle&page=${SHA}`, `project=shop&view=work-board&page=${SHA}`]) {
    assert.equal((await served(getArtifactFrame, bad, { projectViews: { page: () => assert.fail(bad) } })).status, 400, bad);
  }
});

test("the reader gives a page only by the hash its view names now, a repository's from the files' own", async () => {
  const spec = { id: "cycle", layout: "custom", source: "work", page: { run: "gh-1", name: "x.html", sha256: SHA } };
  const file = { run: "gh-1", name: "x.html", sha256: SHA };
  const stored = JSON.stringify({ v: 1, views: { cycle: { spec, by: { kind: "agent", name: "a" }, at: "2026-12-26T10:00:00.000Z" } }, default: null, repository: null });
  const pages = { "project-views:shop:pages": { [SHA]: HTML } };
  const redis = { get: async (k) => (k === "project-views:shop" ? stored : null), hget: async (k, f) => pages[k]?.[f] ?? null, mget: async (...ks) => ks.flat().map((k) => (k === "project-views:shop" ? stored : null)) };
  let optOut = [];
  const service = makeProjectViewsService({ redis, logsDir: null, now: () => Date.parse("2026-12-26T10:00:00.000Z"), projects: () => optOut && [{ id: "shop", optOut }] });
  assert.deepEqual((await service.read("shop")).views[0].spec.page, file);
  assert.deepEqual(await service.page("shop", "cycle", SHA), { text: HTML });
  assert.deepEqual(await service.page("shop", "cycle", SHA.replace(/^./, (c) => (c === "0" ? "1" : "0"))), { missing: true });
  assert.deepEqual(await service.page("shop", "other", SHA), { missing: true });
  optOut = ["custom-views"];
  assert.deepEqual(await service.page("shop", "cycle", SHA), { off: true }, "a page left open is given nothing once the project turned them off");
  optOut = null;
  assert.deepEqual(await service.page("shop", "cycle", SHA), { unreadable: "projects" }, "a projects file nobody can read has not said they are on");
  optOut = [];
  pages["project-views:shop:pages"][SHA] = `${HTML} changed`;
  assert.deepEqual(await service.page("shop", "cycle", SHA), { missing: true }, "a kept copy that is not that text any more is not it");
});

// ---- the file a person adopts ----

const chunks = (bytes, size = ARTIFACTS_CHUNK_BYTES) => ({ entry: { name: "x.html", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }, closed: false, close() { this.closed = true; }, chunk: async (offset) => ({ offset, data: bytes.subarray(offset, offset + size), last: offset + size >= bytes.length }) });
const fleetOf = (over = {}) => ({
  selfHost: () => "mini1", requestAsks: async () => null, snapshot: async () => ({ residents: { rows: [{ name: "shop-scout", entry: { project: "shop", worker: "mini2" }, lease: null }, { name: "blog", entry: { project: "blog" } }] } }),
  artifactFile: () => ({ bytes: Buffer.from(HTML) }), hostArtifactFile: async () => chunks(Buffer.from(HTML)), residentPageFile: () => ({ missing: true }), hostResidentPageFile: async () => chunks(Buffer.from(HTML)), ...over,
});
const RUN = { run: "gh-1", name: "x.html" };

test("the page of a run or of the project's own always-on automation is read as a viewer, from its machine, whole and by its hash", async () => {
  const seen = [];
  const local = await readViewPage(fleetOf({ artifactFile: (...args) => { seen.push(args); return { bytes: Buffer.from(HTML) }; }, requestAsks: async (...args) => { seen.push(args); return { images: 1 }; } }), RUN, { project: "shop" });
  assert.deepEqual([local, seen], [{ text: HTML, sha256: SHA, host: null }, [["gh-1", null], ["gh-1", "x.html", { operator: false, asks: { images: 1 } }]]]);
  const long = Buffer.from(`${HTML}${"é".repeat(Math.ceil(ARTIFACTS_CHUNK_BYTES * 0.6))}`);
  const far = await readViewPage(fleetOf({ hostArtifactFile: async () => chunks(long) }), { ...RUN, host: "mini3" }, { project: "shop" });
  assert.deepEqual([far.text, far.host], [long.toString("utf8"), "mini3"], "over two chunks, a letter across them");
  assert.equal((await readViewPage(fleetOf(), { resident: "shop-scout", name: "x.html" }, { project: "shop" })).host, "mini2");
});

test("what is not a page everybody of the project may open is refused, each by its reason", async () => {
  const refused = async (over, page, why) => assert.match((await readViewPage(fleetOf(over), page, { project: "shop" })).refusal, why);
  await refused({ artifactFile: () => ({ operators: true }) }, RUN, /an operator's alone, since the run's request named it/);
  await refused({ artifactFile: () => ({ missing: true }) }, RUN, /this console's machine keeps no x\.html, gh-1's file: name the machine that does/);
  await refused({ artifactFile: () => ({ bytes: Buffer.from("<p>hello") }) }, RUN, /is no HTML page/);
  await refused({ artifactFile: () => ({ bytes: Buffer.concat([Buffer.from(HTML), Buffer.from([0xff])]) }) }, RUN, /is not UTF-8/);
  await refused({ artifactFile: () => ({ bytes: Buffer.alloc(256 * 1024 + 1, "<") }) }, RUN, /over 256 KiB/);
  const big = chunks(Buffer.alloc(256 * 1024 + 1, "<")); big.chunk = () => assert.fail("read though it is too long");
  await refused({ hostArtifactFile: async () => big }, { ...RUN, host: "mini3" }, /over 256 KiB/);
  assert.ok(big.closed);
  const wrong = chunks(Buffer.from(HTML)); wrong.entry.sha256 = "0".repeat(64);
  await refused({ hostArtifactFile: async () => wrong }, { ...RUN, host: "mini3" }, /could not be read from mini3/);
  await refused({ hostArtifactFile: async () => ({ unavailable: "not-running" }) }, { ...RUN, host: "mini3" }, /could not be read from mini3 now/);
  await refused({}, { resident: "blog", name: "x.html" }, /blog is no always-on automation of shop/);
  await refused({}, { resident: "nobody", name: "x.html" }, /nobody is no always-on automation of shop/);
  await refused({ snapshot: async () => null }, { resident: "shop-scout", name: "x.html" }, /could not be read/);
});

test("a page that says what the console's own deciding buttons say is pointed out, whether it draws the word or a script does", () => {
  assert.deepEqual(decidingWords("<button>Approve</button><script>b.textContent = 'merge now'</script>"), ["Approve", "Merge"]);
  assert.deepEqual(decidingWords("<input value=\"Confirm\"><a> Allow it</a>"), ["Confirm", "Allow"]);
  assert.deepEqual(decidingWords("<p>3 merges and 2 to approve</p><b>Allowance</b>"), []);
});

test("PI_CUSTOM_VIEWS: on unless a machine says 0, and any other word is refused", () => {
  const of = (value) => consoleConfig({ dir: "/tmp/none", env: value === undefined ? {} : { PI_CUSTOM_VIEWS: value } });
  const config = (value) => { const got = of(value); return got.refusal ?? (got.config ?? got).customViews; };
  assert.deepEqual([undefined, "", "1", "0"].map(config), [true, true, true, false]);
  assert.match(String(config("yes")), /PI_CUSTOM_VIEWS must be 0, 1 or unset/);
});
