import assert from "node:assert/strict";
import { test } from "node:test";
import { CONSOLE_SCRIPT, RETRY_MS } from "../src/console/script.mjs";
import { LIVE_STATES } from "../src/console/shell.mjs";
import { fakeFetch } from "./helpers/script-dom.mjs";

// The browser script on a live page (issue #737): the live pill through every state of the stream, the panel swap and
// what it reveals, the end of a session, and the shell behaviours around them (the person menu's Escape and focus
// leaving it, issue #1356; a failed copy). The pill bar's phone behaviours (its row scrolled to the current pill, a
// focused pill scrolled in with its ring, More placed under a cut button) went with the bar: the sidebar never scrolls
// sideways and the person menu opens in the page's flow. The real `CONSOLE_SCRIPT` runs over a hand-made DOM stub and an
// `EventSource` stub, as console-panels.test.mjs and console-login-next.test.mjs run it; nothing here is a browser.
// Every run passes `fetch` too: a closed stream makes the script ask `/api/whoami`, and a `fetch` left out would be
// Node's own, which reaches the network (`noFetch` fails the test instead).

/** A `fetch` for a page that must never ask anything. */
const noFetch = (url) => {
  throw new Error(`this page asked ${url}, and nothing here should`);
};

/** A stub element: attributes, `hidden`, listeners, and whatever `extra` adds. */
function element(attrs = {}, extra = {}) {
  const listeners = new Map();
  return {
    attrs: { ...attrs },
    hidden: "hidden" in attrs,
    textContent: "",
    getAttribute(n) { return Object.hasOwn(this.attrs, n) ? this.attrs[n] : null; },
    setAttribute(n, v) { this.attrs[n] = String(v); },
    removeAttribute(n) { delete this.attrs[n]; },
    hasAttribute(n) { return Object.hasOwn(this.attrs, n); },
    addEventListener: (type, fn) => listeners.set(type, fn),
    fire: (type, ev = {}) => listeners.get(type)?.(ev),
    listeners,
    ...extra,
  };
}

/**
 * A live page (`data-live="fleet"`) holding the live pill as the server draws it (`LIVE_STATES.start`), one panel with a
 * hidden Copy button in it, and the person menu; the script run over it with an `EventSource` stub, a clipboard that
 * succeeds or fails (`copyOk`), and a recorded navigation.
 */
function liveDom({ copyOk = true } = {}) {
  const word = element({ "data-live-word": "" });
  word.textContent = LIVE_STATES.start.word;
  const status = element({ id: "live-status", role: "status", title: LIVE_STATES.start.title }, { className: LIVE_STATES.start.cls, querySelector: (s) => (s === "[data-live-word]" ? word : null) });
  const code = element();
  code.textContent = "pi-dispatch sandbox gh-1";
  const box = element({}, { querySelector: (s) => (s === "code" ? code : null) });
  const copy = element({ "data-copy": "", hidden: "" }, { closest: (s) => (s === ".cmd" ? box : null) });
  copy.textContent = "Copy";
  // The panel holds its Copy button only once a swap has put it there.
  let swapped = false;
  const panel = element({ id: "p-x", "data-panel": "" }, {
    innerHTML: "",
    contains: () => false,
    querySelector: () => null,
    querySelectorAll: (s) => (s === "button[data-copy][hidden]" && swapped ? [copy].filter((b) => b.hidden) : []),
  });
  const summary = element({}, { focus() { summary.focused = true; } });
  const inMenu = element();
  const more = element({}, { open: false, contains: (n) => n === more || n === summary || n === inMenu, querySelector: (s) => (s === "summary" ? summary : null) });
  const docListeners = new Map();
  // The person menu's summary, as the shell draws it (issues #737, #1356): a probe's 200 reloads only into this one.
  const who = element({ "data-name": "ops", "data-role": "operator" });
  const document = {
    body: element({ "data-page": "fleet", "data-live": "fleet", "data-query": "repo=acme%2Fweb" }),
    getElementById: (id) => ({ "live-status": status, "p-x": panel })[id] ?? null,
    querySelector: (s) => ({ "details.wf-menu": more, ".wf-me": who })[s] ?? null,
    querySelectorAll: (s) => (s === "details.wf-menu" ? [more] : []),
    // A document has as many listeners of one event as were added: each is called, in order.
    addEventListener: (type, fn) => { const before = docListeners.get(type); docListeners.set(type, before ? (e) => { before(e); fn(e); } : fn); },
    activeElement: null,
  };
  const streams = [];
  function EventSource(url) {
    this.url = url;
    this.readyState = 0;
    this.closed = false;
    this.listeners = new Map();
    this.addEventListener = (type, fn) => this.listeners.set(type, fn);
    this.close = () => { this.closed = true; this.readyState = 2; };
    this.emit = (type, ev = {}) => this.listeners.get(type)(ev);
    streams.push(this);
  }
  const assigned = [];
  const timers = [];
  const location = { hash: "", pathname: "/fleet", assign: (u) => assigned.push(u), reloads: 0, reload() { this.reloads += 1; } };
  const fetch = fakeFetch();
  const clipboard = { writeText: (t) => (copyOk ? Promise.resolve(t) : Promise.reject(new Error("denied"))) };
  const fn = new Function("document", "location", "history", "EventSource", "navigator", "isSecureContext", "setTimeout", "fetch", CONSOLE_SCRIPT);
  fn(document, location, { replaceState() {} }, EventSource, { clipboard }, true, (f, ms) => timers.push(Object.assign(f, { ms })), fetch);
  // Each element `swap` will have put in the panel is shown by `panel` events from here on.
  const swap = () => { swapped = true; };
  return { status, word, panel, copy, more, summary, inMenu, document, docListeners, streams, assigned, timers, swap, fetch, location };
}

/** The pill as a reader and assistive technology meet it: its classes, its word, its tooltip. */
const pill = (d) => ({ cls: d.status.className, word: d.word.textContent, title: d.status.getAttribute("title") });

test("the live pill's states are the LiveStates card's: their classes, words and tooltips, pinned; held is Not live with its own sentence", () => {
  assert.deepEqual(LIVE_STATES, {
    start: { cls: "live live--off", word: "Not live", title: "Not live until this page's script connects to the console's stream." },
    on: { cls: "live", word: "Live", title: null },
    retry: { cls: "live live--retry", word: "Reconnecting", title: "The page stays as it is and tries again every 2 seconds." },
    off: { cls: "live live--off", word: "Not live", title: "Not live: reload after closing another console tab." },
    held: { cls: "live live--off", word: "Not live", title: "Not live: the console could not read all it needs for this page, so the page shows what it last read or says what is not known. It tries again by itself." },
    out: { cls: "live live--off live--out", word: "Signed out", title: null },
  });
});

test("the script drives the pill through the stream: open, a drop, a refusal, a panel and the end of the session", async () => {
  const d = liveDom();
  assert.equal(d.streams.length, 1);
  const es = d.streams[0];
  assert.equal(es.url, "/api/events?page=fleet&repo=acme%2Fweb&as=ops.operator", "the page's own stream, with its query and its person (issue #737)");
  assert.deepEqual(pill(d), { cls: "live live--off", word: "Not live", title: LIVE_STATES.start.title }, "drawn not live until the stream opens");

  es.readyState = 1;
  es.emit("open");
  assert.deepEqual(pill(d), { cls: "live", word: "Live", title: null });

  // A dropped stream: the browser is reconnecting (readyState CONNECTING, 0), so the page says so and waits.
  es.readyState = 0;
  es.emit("error");
  assert.deepEqual(pill(d), { cls: "live live--retry", word: "Reconnecting", title: "The page stays as it is and tries again every 2 seconds." });

  // Back: Live again, and the reconnecting tooltip is gone, not left to contradict the word.
  es.readyState = 1;
  es.emit("open");
  assert.deepEqual(pill(d), { cls: "live", word: "Live", title: null });

  // A refused stream (a 429 over the limit, a 401, a 503): the browser has CLOSED it (readyState 2) and will not retry,
  // and only the console can say which it was. A 200 from /api/whoami is a session that holds: the stream limit.
  es.readyState = 2;
  es.emit("error");
  assert.deepEqual(d.fetch.calls.map((c) => [c.method, c.url]), [["GET", "/api/whoami"]], "the closed stream is asked about, once");
  assert.equal(pill(d).word, "Reconnecting", "not Live while the question is out, and nothing more until the console answers");
  await d.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator", readOnly: false });
  assert.deepEqual(pill(d), { cls: "live live--off", word: "Not live", title: "Not live: reload after closing another console tab." });

  // A panel arriving is the stream at work: Live, with the refusal's tooltip removed.
  es.readyState = 1;
  es.emit("panel", { data: JSON.stringify({ id: "p-x", html: "<p>new</p>" }) });
  assert.equal(d.panel.innerHTML, "<p>new</p>");
  assert.deepEqual(pill(d), { cls: "live", word: "Live", title: null });

  // A message for an element that is not a panel changes nothing, the pill included.
  es.readyState = 0;
  es.emit("error");
  es.emit("panel", { data: JSON.stringify({ id: "live-status", html: "<b>x</b>" }) });
  assert.deepEqual(pill(d), { cls: "live live--retry", word: "Reconnecting", title: LIVE_STATES.retry.title });

  // The session ended: the stream is closed, the pill says Signed out with the sign-out glyph (live--out), and the page
  // goes to sign-in, saying why only with one of the console's own reasons.
  es.emit("end", { data: JSON.stringify({ ended: "idle" }) });
  assert.equal(es.closed, true);
  assert.deepEqual(pill(d), { cls: "live live--off live--out", word: "Signed out", title: null });
  assert.deepEqual(d.assigned, ["/login?ended=idle&next=%2Ffleet"]);
});

test("a closed stream the console cannot be asked about keeps the page Reconnecting and asks again every 2 s; a 401 is Signed out", async () => {
  const d = liveDom();
  const es = d.streams[0];
  es.readyState = 2;
  es.emit("error");
  await d.fetch.open("/api/whoami").fail();
  assert.deepEqual(pill(d), { cls: "live live--retry", word: "Reconnecting", title: LIVE_STATES.retry.title }, "no answer: the page stays as it is");
  assert.deepEqual(d.timers.map((t) => t.ms), [RETRY_MS], "and asks again in 2 s");
  d.timers.shift()();
  await d.fetch.open("/api/whoami").answer(503, { error: "the console's tokens file cannot be used right now" });
  assert.equal(pill(d).word, "Reconnecting", "a 503 is the console unable to say: the same");
  d.timers.shift()();
  await d.fetch.open("/api/whoami").answer(401, { error: "sign in first", ended: "revoked" });
  assert.deepEqual(pill(d), { cls: "live live--off live--out", word: "Signed out", title: null });
  assert.deepEqual(d.assigned, ["/login?ended=revoked&next=%2Ffleet"], "sign-in, with the answer's reason");
  // A reason the console does not have is never put in the address.
  const odd = liveDom();
  odd.streams[0].readyState = 2;
  odd.streams[0].emit("error");
  await odd.fetch.open("/api/whoami").answer(401, { ended: "<script>" });
  assert.deepEqual(odd.assigned, ["/login?next=%2Ffleet"]);
  // After a failed ask, a 200 is the console back: the page reloads to reopen its stream.
  const back = liveDom();
  back.streams[0].readyState = 2;
  back.streams[0].emit("error");
  await back.fetch.open("/api/whoami").fail();
  back.timers.shift()();
  await back.fetch.open("/api/whoami").answer(200, { name: "ops", role: "operator" });
  assert.equal(back.location.reloads, 1);
  assert.equal(pill(back).word, "Reconnecting", "not Not live: the console answered, so the page reloads");
  // A 200 that names nobody, or someone else, is a browser now signed in as another: sign-in saying so, never a reload
  // (#737), and never the stream limit, at the first ask or after one that failed (the server refuses this page's
  // stream 401 when the cookie is another person's, which closes it as a 429 would).
  for (const [failFirst, body] of [[true, {}], [false, { name: "bob", role: "operator" }], [false, { name: "ops", role: "viewer" }]]) {
    const other = liveDom();
    other.streams[0].readyState = 2;
    other.streams[0].emit("error");
    if (failFirst) {
      await other.fetch.open("/api/whoami").fail();
      other.timers.shift()();
    }
    await other.fetch.open("/api/whoami").answer(200, body);
    assert.deepEqual([other.location.reloads, other.assigned, pill(other).word], [0, ["/login?ended=switched"], "Signed out"], JSON.stringify(body));
  }
});

test("a panel the stream swaps in has its Copy buttons revealed (a clipboard in a secure context), and a failed copy never says Copied", async () => {
  const d = liveDom({ copyOk: false });
  d.swap();
  assert.equal(d.copy.hidden, true, "hidden until its panel arrives");
  d.streams[0].emit("panel", { data: JSON.stringify({ id: "p-x", html: "<div class=\"cmd\"></div>" }) });
  assert.equal(d.copy.hidden, false, "the swapped panel's Copy button is shown");
  d.copy.fire("click");
  await new Promise((r) => setImmediate(r));
  assert.equal(d.copy.textContent, "Not copied", "a refused clipboard says so");
  d.timers.forEach((f) => f());
  assert.equal(d.copy.textContent, "Copy");

  const ok = liveDom({ copyOk: true });
  ok.swap();
  ok.streams[0].emit("panel", { data: JSON.stringify({ id: "p-x", html: "<div class=\"cmd\"></div>" }) });
  ok.copy.fire("click");
  await new Promise((r) => setImmediate(r));
  assert.equal(ok.copy.textContent, "Copied");
});

test("Escape closes the person menu, and moves focus to its summary only when focus was inside the menu", () => {
  const d = liveDom();
  const outside = { id: "elsewhere" };
  d.more.open = true;
  d.document.activeElement = outside;
  d.docListeners.get("keydown")({ key: "Escape" });
  assert.equal(d.more.open, false);
  assert.equal(d.summary.focused, undefined, "focus stays where the reader had it");
  d.more.open = true;
  d.document.activeElement = d.inMenu;
  d.docListeners.get("keydown")({ key: "Escape" });
  assert.equal(d.more.open, false);
  assert.equal(d.summary.focused, true, "from inside the menu, focus returns to its summary");
});

test("focus leaving the person menu for something outside it closes the menu; focus moving inside it, or nowhere, does not", () => {
  const d = liveDom();
  d.more.open = true;
  d.more.fire("focusout", { relatedTarget: d.inMenu });
  assert.equal(d.more.open, true, "from its summary to Theme: still the menu");
  d.more.fire("focusout", { relatedTarget: null });
  assert.equal(d.more.open, true, "focus to nothing (a click on bare page) is the click handler's to judge");
  d.more.fire("focusout", { relatedTarget: { id: "main" } });
  assert.equal(d.more.open, false, "Tab past Sign out, or Shift+Tab before its summary");
  d.more.fire("focusout", { relatedTarget: { id: "main" } });
  assert.equal(d.more.open, false, "a shut menu stays shut");
});
