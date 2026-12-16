import assert from "node:assert/strict";
import { test } from "node:test";
import { html, isSafeHtml, page, raw, signedInPage } from "../src/console/html.mjs";
import { loginCodePage, loginPage } from "../src/console/shell.mjs";
import { SYSTEM_SCHEME, THEMES } from "../src/console/theme.mjs";

// The console's escaping (issue #640, REQ-CONSOLE-SECURITY f and the run-text rule): every interpolation is escaped,
// and nothing but a fragment `html` built passes through.

const HOSTILE = "<img src=x onerror=alert(1)>";
// Control bytes are built, never typed: ESC, a bidi override (U+202E) and BEL.
const ESC = String.fromCharCode(27);
const RLO = String.fromCharCode(0x202e);
const BEL = String.fromCharCode(7);

test("an interpolated hostile name is inert text", () => {
  const out = String(html`<p>${HOSTILE}</p>`);
  assert.equal(out, "<p>&lt;img src=x onerror=alert(1)&gt;</p>");
  assert.equal(String(html`<a title="${'" onmouseover="x'}">`), '<a title="&quot; onmouseover=&quot;x">');
  assert.equal(String(html`${"it's"}`), "it&#39;s");
});

test("control bytes are scrubbed before escaping, so none reaches the page", () => {
  const out = String(html`<p>${`a${ESC}[31mb${RLO}c${BEL}d`}</p>`);
  for (const ch of [ESC, RLO, BEL]) assert.ok(!out.includes(ch), `code ${ch.charCodeAt(0)}`);
  assert.match(out, /^<p>a ?\[31mb ?c ?d<\/p>$/);
});

test("fragments nest unescaped, arrays render item by item, null/undefined/false render nothing", () => {
  const inner = html`<b>${HOSTILE}</b>`;
  assert.ok(isSafeHtml(inner));
  assert.equal(String(html`<p>${inner}</p>`), "<p><b>&lt;img src=x onerror=alert(1)&gt;</b></p>");
  assert.equal(String(html`<ul>${["<a>", html`<li>x</li>`]}</ul>`), "<ul>&lt;a&gt;<li>x</li></ul>");
  assert.equal(String(html`${null}${undefined}${false}${0}`), "0");
});

test("raw() joins fragments and refuses a string, so nothing can be smuggled past the escaping", () => {
  assert.equal(String(raw(html`<a>`, [html`<b>`])), "<a><b>");
  assert.throws(() => raw("<script>alert(1)</script>"), TypeError);
  assert.throws(() => raw([html`<a>`, HOSTILE]), TypeError);
  // an object that merely looks like a fragment is escaped like any value
  assert.equal(String(html`${{ toString: () => "<x>" }}`), "&lt;x&gt;");
});

test("the signed-in page escapes a hostile token name and role", () => {
  const out = String(signedInPage({ name: `${HOSTILE}${ESC}`, role: "<b>operator</b>", readOnly: true }));
  assert.ok(!out.includes(HOSTILE));
  assert.ok(!out.includes(ESC));
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(out, /&lt;b&gt;operator&lt;\/b&gt;/);
  assert.match(out, /read-only/);
});

test("no page carries inline script, inline style or an event handler; each loads the one script by URL", () => {
  for (const page of [loginPage(), loginCodePage(), signedInPage({ name: "alice", role: "operator", readOnly: false })]) {
    const out = String(page);
    assert.deepEqual(out.match(/<script[^>]*>/g), ['<script src="/static/console.js" defer>']);
    assert.ok(!/<style|style=|\son[a-z]+=/i.test(out), out);
    assert.match(out, /<body data-page="(login|login-code|home)">/);
  }
  // the sign-in form has no action: a plain submit would be form-encoded, which the server refuses
  assert.ok(!/action=/.test(String(loginPage())));
});

// ---- issue #641: the page shell's live attributes and the insights renderers' one entry ----

test("a live page carries data-live and its query, escaped; a static page carries neither", () => {
  const live = String(page({ title: "t", name: "runs", body: html`<main></main>`, live: "runs", query: 'repo=a"b&q=<x>' }));
  assert.match(live, /<body data-page="runs" data-live="runs" data-query="repo=a&quot;b&amp;q=&lt;x&gt;">/);
  assert.match(live, /<link rel="stylesheet" href="\/static\/console\.css">/);
  const still = String(page({ title: "t", name: "config", body: html`<main></main>` }));
  assert.match(still, /<body data-page="config">/);
});

// ---- issue #737: the theme the page is drawn in ----

test("a page's theme: data-theme on <html> and the color-scheme meta from a closed table, the system's for anything else", () => {
  const head = (theme) => String(page({ title: "t", name: "overview", body: html`<main></main>`, theme })).split("</head>")[0];
  const system = head(undefined);
  assert.match(system, /^<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="color-scheme" content="light dark">\n/);
  assert.equal(SYSTEM_SCHEME, "light dark");
  assert.equal(head(null), system);
  for (const theme of THEMES) {
    const got = head(theme);
    assert.match(got, new RegExp(`^<!doctype html>\\n<html lang="en" data-theme="${theme}">\\n`), theme);
    assert.match(got, new RegExp(`<meta name="color-scheme" content="${theme}">`), theme);
    assert.equal(got.match(/data-theme=/g).length, 1, `${theme}: one attribute`);
  }
  // Nothing but a listed theme reaches the attribute: not another case, not the system's own name, not markup, not a
  // prototype key, not a value that is not a string. Each draws the system's head, byte for byte.
  for (const odd of ["Dark", "LIGHT", " dark", "dark ", "system", "auto", `dark"><script>alert(1)</script>`, `light${String.fromCharCode(0)}`, "__proto__", "constructor", "toString", 1, true, {}, ["dark"], { toString: () => "dark" }]) {
    assert.equal(head(odd), system, JSON.stringify(String(odd)));
  }
});

test("trustedRenderer admits a renderer's escaped output and refuses script, style, handlers and javascript: links", async () => {
  const { trustedRenderer } = await import("../src/console/html.mjs");
  assert.ok(isSafeHtml(trustedRenderer('<div class="kpi"><svg><rect data-tip="3" fill="#58a6ff"/></svg></div>')));
  // Escaped text that merely READS like markup is text, and stays (a hostile target must not take a screen down).
  assert.equal(String(trustedRenderer("<text>acme/web&quot; onload=x javascript:alert(1)</text>")), "<text>acme/web&quot; onload=x javascript:alert(1)</text>");
  for (const bad of ["<script>x</script>", "<SCRIPT src=a>", "<style>a{}</style>", '<div style="color:red">', "<rect onclick=\"x\"/>", '<g onMouseOver="x">', '<a href="javascript:alert(1)">', "<a href = ' javascript:x'>", '<image xlink:href="javascript:x"/>']) {
    assert.throws(() => trustedRenderer(bad), /refuses/, bad);
  }
  assert.throws(() => trustedRenderer(html`<b>`), TypeError, "a fragment is not a renderer's string");
  assert.throws(() => trustedRenderer(null), TypeError);
});

test("trustedRenderer reads a name a person gave as a value, and every real attribute as a browser does (issue #1359)", async () => {
  const { trustedRenderer } = await import("../src/console/html.mjs");
  // Names and a phrase that spell an attribute, inside a quoted value of either quote: the value they are.
  for (const words of ["Check style = airbnb", "Retry once=true runs", "@pi style=brief, once = now", "a > b onload=x", "href=javascript:alert(1)"]) {
    for (const ok of [`<rect data-tip="${words}" fill="#fff"/>`, `<g aria-label='${words}'><title>${words}</title></g>`, `<a class="x" title="${words}" href="/automation/triggers">t</a>`]) assert.equal(String(trustedRenderer(ok)), ok);
  }
  assert.ok(trustedRenderer('<!doctype html><!-- 3 < 4 --><br/><input disabled value=3><path d="M0 0"\n  fill="none" />'));
  for (const bad of [
    '<rect data-tip="Check style = airbnb" onclick="x()"/>', '<rect data-tip="a"onclick=x>', "<rect data-tip='a' style='fill:red'>", "<img/onerror=x>", "<a\tonclick\n=\nx>", "</a onclick=x>", "<b ONLOAD=x>",
    // A quote where no value starts hides nothing, and neither does one that never ends.
    '<a b"c onclick=x d"e>', '<a ="x onclick=1">', '<a b=c"d onclick=x">', '<a title="x onclick=1>', '<a title=x" onclick=1 y="z">', "<b onclick",
    // A value a renderer did not escape, which can end what a browser reads as text.
    '<textarea><b title="</textarea><img onerror=x>"></textarea>', '<!-- <b title=" --><img src=x onerror=x>',
    '<img src=x title/="x onerror=alert(1) ">',
    '<a href=" \tjava\nscript:alert(1)">', "<a href=javascript:alert(1)>", '<form action="JavaScript:x">', '<b title="<script>">',
  ]) assert.throws(() => trustedRenderer(bad), /refuses/, bad);
  // A blank to JavaScript and none to HTML: a browser starts an unquoted value there, and the quote after it opens nothing. The
  // scrub writes some of them as a plain space, after which the value IS quoted; every other one is refused.
  const blanks = Array.from({ length: 0x10000 }, (_, i) => String.fromCharCode(i)).filter((c) => /\s/.test(c) && !"\t\n\f\r ".includes(c));
  const kept = blanks.filter((blank) => {
    let out;
    try { out = String(trustedRenderer(`<img src=x title=${blank}"x onerror=alert(1) ">`)); } catch { return false; }
    assert.equal(out, '<img src=x title= "x onerror=alert(1) ">', blank.codePointAt(0).toString(16));
    return true;
  });
  assert.ok(kept.length > 0 && kept.length < blanks.length, `${kept.length} of ${blanks.length}`);
});

test("trustedRenderer scrubs control bytes a renderer passed through, keeping its newlines", async () => {
  const { trustedRenderer } = await import("../src/console/html.mjs");
  const out = String(trustedRenderer(`<text>a${ESC}[31mb${RLO}c</text>\n<text>d${BEL}</text>`));
  for (const ch of [ESC, RLO, BEL]) assert.ok(!out.includes(ch), `code ${ch.charCodeAt(0)}`);
  assert.match(out, /^<text>a ?\[31mb ?c<\/text>\n<text>d ?<\/text>$/);
});
