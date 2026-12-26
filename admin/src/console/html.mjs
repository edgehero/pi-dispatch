/**
 * The console's pages and the one way to build HTML (issue #640, REQ-CONSOLE-SECURITY clause f and the run-text rule).
 *
 * `html` is a tagged template that ESCAPES EVERY INTERPOLATION: control bytes scrubbed first (`scrubControls`, the
 * panel's class, so a bidi override or an ESC in a token name cannot reorder or hide the page's text), then
 * `escapeHtml` (the graph page's, which also makes the string well-formed). Raw interpolation is impossible by
 * construction: the only value that passes through unescaped is a `SafeHtml` that `html` itself built, and `raw()`
 * accepts nothing else. There is deliberately no `raw(string)`: a helper that trusts a string is the helper a later
 * screen passes run text to.
 *
 * No page carries inline script or style (the CSP forbids both). Behaviour lives in `/static/console.js`, which reads
 * the page's `data-page` attribute; values the script needs are never embedded in a script element. The one exception
 * to "only `html` builds a fragment" is `trustedRenderer`, for the insights renderers' already-escaped output (issue
 * #641), and it checks what it admits.
 *
 * Since issue #737 the frames inside `<body>` (the signed-in shell, and the sign-in pages built on `page`) are drawn by
 * `shell.mjs`. They cannot live here: the shell draws the icon sprite, and `pulse-icons.mjs` builds it with `html` as
 * it loads, so this module importing the shell would ask for `html` before this module had defined it.
 */
import { escapeHtml } from "../graph-html.mjs";
import { scrubControls, scrubControlsPerLine } from "../panel.mjs";
import { SYSTEM_SCHEME, THEMES } from "./theme.mjs";

/** An already-escaped HTML fragment. Only `html` makes one. */
class SafeHtml {
  #text;
  constructor(text) {
    this.#text = text;
  }
  toString() {
    return this.#text;
  }
}

function render(value) {
  if (value === null || value === undefined || value === false) return "";
  if (value instanceof SafeHtml) return value.toString();
  if (Array.isArray(value)) return value.map(render).join("");
  return escapeHtml(scrubControls(String(value)));
}

/** Build a fragment; every `${value}` is escaped unless it is a fragment `html` built. Arrays are rendered item by item. */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) out += render(values[i]) + strings[i + 1];
  return new SafeHtml(out);
}

/**
 * Issue #1495: a question's words as lines (`linesOf`), tidied first, since a question's text is never trimmed and a quote
 * draws every line it holds: the blank lines before its first line and after its last dropped (the first line keeps its
 * indent), the spaces at a line's end dropped and a run of blank lines kept as one;
 * `compact` (a row or a card, whose quote shows three lines) keeps no blank line at all, so none of the three is spent on one.
 */
export function quotedLinesOf(text, { compact = false } = {}) {
  const tidy = String(text ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "").trimEnd();
  return linesOf(compact ? tidy.replace(/\n{2,}/g, "\n") : tidy);
}

/** A text with its line breaks, where the stylesheet keeps them: each line escaped on its own, the break the page's own. */
export function linesOf(text) {
  return String(text ?? "").split("\n").map((line, i) => (i === 0 ? line : html`
${line}`));
}

/**
 * Join already-built fragments into one. Throws on anything that is not a fragment, so a string can never be
 * smuggled past the escaping by wrapping it.
 */
export function raw(...fragments) {
  for (const f of fragments.flat()) {
    if (!(f instanceof SafeHtml)) throw new TypeError("raw() takes only fragments built by html``, never a string");
  }
  return new SafeHtml(fragments.flat().map(String).join(""));
}

/** True for a fragment `html` built. */
export function isSafeHtml(value) {
  return value instanceof SafeHtml;
}

/**
 * What a page's theme choice (`theme.mjs` `themeOf`: "light", "dark" or null) puts in its head, by choice, derived from
 * `THEMES`: the `data-theme` attribute on `<html>`, which the stylesheet's tokens follow, and the `color-scheme` meta,
 * so the browser's own parts (scrollbars, form controls, the canvas before the stylesheet arrives) match it. A value not
 * in the table (null, or anything a caller got wrong) is the system's: no attribute, and both schemes offered. The
 * attribute comes from this frozen table and never from the value asked with, so no caller can put its own bytes there.
 */
const THEME_HEAD = Object.freeze(Object.fromEntries(THEMES.map((t) => [t, Object.freeze({ attr: html` data-theme="${t}"`, scheme: t })])));
const SYSTEM_HEAD = Object.freeze({ attr: null, scheme: SYSTEM_SCHEME });

/**
 * The page shell: the stylesheet and the script by URL, `data-page` for the script to dispatch on. A live page (issue
 * #641) also carries `data-live` (the page name the event stream is opened for) and `data-query` (its query string,
 * encoded here like any value), so the script can reopen the stream with exactly what rendered the page. Neither is
 * ever read as markup: the script passes them to `EventSource` as a URL. `theme` (issue #737) is the person's theme
 * choice (`THEME_HEAD`); the theme button's script changes the same two places when it is clicked. `times` (issue #1362)
 * is `exact` where this browser asked for whole dates, which the script then says instead of ages. `now` (issue #1325) is the
 * clock the page was drawn on, in ms: the script reads every age against it, so a computer whose own clock is wrong still says
 * "2m ago" of what happened two minutes ago.
 */
export function page({ title, name, body, live = null, query = "", theme = null, times = null, becauseRun = null, now = null }) {
  const liveAttrs = live ? html` data-live="${live}" data-query="${query ?? ""}"` : null;
  const head = typeof theme === "string" && Object.hasOwn(THEME_HEAD, theme) ? THEME_HEAD[theme] : SYSTEM_HEAD;
  return html`<!doctype html>
<html lang="en"${head.attr}${times === "exact" ? html` data-times="exact"` : null}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="${head.scheme}">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<link rel="stylesheet" href="/static/console.css">
<script src="/static/console.js" defer></script>
</head>
<body data-page="${name}"${Number.isSafeInteger(now) && now > 0 ? html` data-now="${now}"` : null}${liveAttrs}${typeof becauseRun === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(becauseRun) ? html` data-because-run="${becauseRun}"` : null}>
${body}
</body>
</html>
`;
}

/**
 * What `trustedRenderer` refuses: a `<script` or `<style` element, and inside any tag an `on…=` handler, a `style=`
 * attribute or a `javascript:` URL in a link or source attribute. The console's CSP would block each at the browser;
 * this check makes a regression in a renderer fail at the server, loudly, before any page carries it.
 *
 * A tag is read as a browser reads it, attribute by attribute (issue #1359), so a name a person gave ("Check style = web",
 * "Retry once=true") inside a quoted value stays a value, as it stays text outside a tag; matched over the whole tag, such a
 * name took the screen down. What a value can hide is refused with it: a `<` in one, which every renderer escapes, and a tag
 * or a quote that never ends.
 */
const REFUSED_ELEMENT = /<\s*(?:script|style)\b/i;
const REFUSED_ATTRIBUTE = /^(?:on[a-z]|style$)/i;
const URL_ATTRIBUTE = /^(?:href|src|xlink:href|action|formaction)$/i;
/**
 * One attribute: its name, then `=` and a value in either quote or in none. A quote opens a value only right after the `=` and
 * HTML's own blanks, the five of `B`. Not `\s`, which takes every wide and thin space of Unicode too: a browser starts
 * an unquoted value at one of those, so the quote after it opens nothing and what follows is attributes.
 */
const B = "\\t\\n\\f\\r ";
const ATTRIBUTE = new RegExp(`[${B}/]*([^${B}/>=]*)(?:[${B}]*=[${B}]*(?:"([^"]*)"|'([^']*)'|([^${B}>"'][^${B}>]*)))?`, "y");
const TAG = new RegExp(`^</?[a-z][^${B}/>]*`, "i");

/** The first piece of `str` the console refuses, or null. */
function refusedMarkup(str) {
  const element = REFUSED_ELEMENT.exec(str);
  if (element) return element[0];
  for (let at = str.indexOf("<"); at !== -1; at = str.indexOf("<", at)) {
    const piece = () => str.slice(at, at + 60);
    const open = TAG.exec(str.slice(at, at + 80));
    // A comment or a lone `<` is no tag; what stands in it up to the next `>` is held to the attribute names as they read.
    if (!open) {
      const end = str.indexOf(">", at);
      const rest = str.slice(at, end === -1 ? str.length : end);
      if (/\s(?:on[a-z]+|style)\s*=/i.test(rest)) return piece();
      at += 1;
      continue;
    }
    let next = at + open[0].length;
    while (str[next] !== ">") {
      ATTRIBUTE.lastIndex = next;
      const [whole, name, ...values] = ATTRIBUTE.exec(str) ?? [""];
      // Nothing more to read before the `>`: the text ended inside the tag, or a quote opened and never closed.
      // A value with no name is how a browser reads the start of a name, so what looks quoted there is not.
      if (whole === "" || (name === "" && whole.includes("="))) return piece();
      const value = values.find((v) => v !== undefined) ?? "";
      if (REFUSED_ATTRIBUTE.test(name) || value.includes("<") || name.includes("<")) return str.slice(next, next + 60).trim();
      if (URL_ATTRIBUTE.test(name) && /^javascript:/i.test(value.replace(/[\u0000-\u0020]/g, ""))) return str.slice(next, next + 60).trim();
      next += whole.length;
    }
    at = next;
  }
  return null;
}

/**
 * Admit the output of ONE family of renderers as a fragment: the insights section renderers (`insights-html.mjs`,
 * `graph-html.mjs`), which escape every value they interpolate with their own `escapeHtml` and are pinned by their own
 * tests (issue #641). Nothing else may be passed here: a page's own markup is built with `html`, and run text never
 * reaches this function. The string is still checked (`refusedMarkup`), and a match THROWS rather than being
 * cleaned, so a renderer that starts emitting script or inline style breaks the page instead of shipping it.
 *
 * Control bytes ARE cleaned, line by line (`scrubControlsPerLine`, the panel's class, newlines kept): the renderers
 * escape markup but not controls, and a run record's target can carry one into the topology's labels (measured with
 * this module's hostile fixture: a repository name with an ESC reached the SVG text). A control byte is inert in HTML,
 * so substituting it changes no structure, and the console's every-value-scrubbed rule then holds here too.
 */
export function trustedRenderer(input) {
  if (typeof input !== "string") throw new TypeError("trustedRenderer() takes an insights renderer's string output");
  const str = scrubControlsPerLine(input);
  const refused = refusedMarkup(str);
  if (refused !== null) throw new Error(`an insights renderer emitted markup the console refuses (${JSON.stringify(refused.slice(0, 60))})`);
  return new SafeHtml(str);
}

/** The signed-in placeholder (#641 replaces the body with screens). `name` and `role` are escaped like any value. */
export function signedInPage({ name, role, readOnly }) {
  return page({
    title: "pi-dispatch console",
    name: "home",
    body: html`<main>
<h1>pi-dispatch console</h1>
<p>Signed in as <strong>${name}</strong> (${role}).</p>
${readOnly ? html`<p>This console is read-only.</p>` : null}
<button id="logout" type="button">Sign out</button>
<p id="notice" role="status"></p>
</main>`,
  });
}
