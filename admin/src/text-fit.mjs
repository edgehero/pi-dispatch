/**
 * How the console escapes, cuts and fits text. `escapeHtml` is the one escape behind every value a page draws
 * (`console/html.mjs`); `clip` caps a data field by characters; `labelColumns`, `drawnColumns` and `clipColumns` size and
 * cut a label drawn in an SVG, where no DOM can measure it; `FIT_JS` is the browser's half, in the console's one script,
 * which measures each drawn label and shortens one that runs past its box. Pure: this module loads nothing at all.
 */

// The 5-entity escape, byte-for-byte the worker's buildFormPage helper: every string interpolated
// into markup goes through this, operator-authored or not, because "charset-bound upstream" is an
// assumption and an entity is a guarantee.
// Characters that change what a reader SEES without being visible themselves: C0 controls (tab and line breaks
// aside), DEL, C1 controls, and the bidi formatting marks. A run's `target` carries the forge's repo text, so one
// reaching an SVG label could reorder it or hide what follows; each becomes a space, as the panel's scrub does.
const UNSEEN_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

export function escapeHtml(s) {
  // WELL-FORMED FIRST (issue #418): half a surrogate pair that arrived in the data would otherwise reach
  // the page as it came, and a cut is not the only way to get one. Then the unseen characters (issue #641).
  return String(s).toWellFormed().replace(UNSEEN_RE, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * A CHARACTER cap for a data field (a tooltip line, a description), never a width: the cut is by code
 * unit, as it always was, but half a surrogate pair is not a character (issue #418). A cap that landed
 * between the halves of an emoji left a bare high surrogate in the page.
 */
export function clip(s, max) {
  const t = String(s);
  return t.length > max ? `${wholeUnits(t, max)}\u2026` : t;
}

/**
 * The longest start of `s` of at most `n` code units that ends BETWEEN clusters: never half a surrogate
 * pair, and never half a flag, a keycap without its key, or a family without its last member, which a
 * repair of the surrogate alone still left in a tooltip.
 */
function wholeUnits(s, n) {
  let out = "";
  for (const { segment } of GRAPHEMES.segment(s)) {
    if (out.length + segment.length > n) break;
    out += segment;
  }
  return out;
}

/**
 * THE WIDTH OF A LABEL, in columns (issue #418). Labels were sized by `.length`, a code unit count used as
 * a glyph count: a CJK skill name draws about twice the width its chip was sized for, and ran out of it.
 *
 * AN ESTIMATE THAT NEVER UNDER-COUNTS, not a measurement. There is no DOM here, and the panel's width
 * table is not the right measure, because an SVG draws glyphs, not terminal cells. Three for an emoji (a pictographic or emoji-presentation code
 * point past ASCII, which a browser draws wider than two columns), two for U+20E3, the code units it
 * takes for a mark, a format character, anything else before U+1100 and the narrow General Punctuation
 * (the ellipsis every cut appends among it), and two for everything else: never less than the code-unit
 * count chips were sized by.
 * Held to the panel's table by a sweep in `text-fit.test.mjs`, the parity wire that a `from` clause
 * would otherwise be: on every code point and every pair with U+FE0F, never narrower than the terminal
 * width the panel measures. Measured in a browser at 14px: a CJK glyph is 13.9px, inside two columns,
 * and an emoji 17.4 to 19.4px depending on the page's scale, inside three. What it does NOT cover is
 * stated at `clipColumns`.
 */
export function labelColumns(s) {
  let n = 0;
  for (const ch of String(s)) n += charColumns(ch);
  return n;
}

function charColumns(ch) {
  const cp = ch.codePointAt(0);
  // A keycap's enclosing mark: the key is drawn at least as wide as an emoji.
  if (cp === 0x20e3) return 2;
  // AN EMOJI IS WIDER THAN TWO COLUMNS in a browser: measured at 17.4 to 19.4px at 14px depending on
  // the page's scale, past the 16px two columns allow, so seven of them ran out of a full chip.
  if (cp > 0x7f && /\p{Extended_Pictographic}|\p{Emoji_Presentation}/u.test(ch)) return 3;
  // A MARK OR A FORMAT CHARACTER IS NOT FREE HERE, though a terminal draws most as nothing: a browser
  // draws a spacing vowel sign, an enclosing mark and several format characters with an advance of their
  // own, and counting them as nothing made Devanagari, Bengali and Myanmar labels that fitted when chips
  // were sized by code units overflow once sized by this. So no code point ever counts below the code
  // units it takes, which is the old sizing, and a label can only get a WIDER chip than it had.
  if (/\p{M}|\p{Cf}/u.test(ch)) return ch.length;
  if (cp < 0x1100 || NARROW_PUNCTUATION.test(ch)) return ch.length;
  return 2;
}

// The General Punctuation a browser draws narrow: the spaces, the hyphens and short dashes, the quotation
// marks, the bullet and the ellipsis. Counting them as two made a label with a curly quote or a thin space
// cut where a code-unit count had left it whole (issue #418's review). The em and horizontal-bar dashes
// and the per-mille and per-ten-thousand signs draw wide and keep two.
const NARROW_PUNCTUATION = /[\u2000-\u2013\u2016-\u202f\u2032-\u206f]/u;

/**
 * The columns a label DRAWS once it has been through `clipColumns`: that cut spends two columns on its
 * ellipsis after a wide character and `labelColumns` counts the ellipsis as one, so a width built from
 * `labelColumns` alone was one column short of the budget the cut had allowed for. ASCII is unchanged.
 */
export function drawnColumns(label) {
  // The right-to-left mark a cut may carry after its ellipsis draws nothing, so it neither counts nor hides the ellipsis.
  const bare = label.endsWith(RLM) ? label.slice(0, -1) : label;
  const n = labelColumns(bare);
  return bare.endsWith("\u2026") && [...bare].some((ch) => charColumns(ch) >= 2) ? n + 1 : n;
}

// The browser draws whole clusters, so a label is cut on cluster boundaries. A global, not a module.
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Where a cut ends right to left (issue #422). A neutral ellipsis after a right-to-left run joins the left-to-right
// paragraph and is drawn beside the run's FIRST word, where a reader of that script starts, so a cut that ends right to
// left carries a right-to-left mark after its ellipsis. The ranges are the strong right-to-left characters of the Hebrew
// and Arabic blocks and their presentation forms, with the Arabic-script characters the bidi algorithm reads as numbers
// or number formats left out (U+0600-0605, the Arabic-Indic digits and separators U+0660-066C, U+08E2): a mark after
// those moved the ellipsis between the word and the number (measured in Chrome). The extended digits U+06F0-06F9 are
// European numbers to the bidi algorithm, where the mark changes nothing, and are left out too. A Latin, Greek or Cyrillic
// letter ends the scan left to right; digits and punctuation decide nothing. ONE table, read here by the builder's cut and
// written into FIT_JS for the page's, so the two cannot disagree.
const RTL_STRONG = [[0x0590, 0x05ff], [0x0606, 0x065f], [0x066d, 0x06ef], [0x06fa, 0x08e1], [0x08e3, 0x08ff], [0xfb1d, 0xfdff], [0xfe70, 0xfefe]];

const LTR_STRONG = [[0x41, 0x5a], [0x61, 0x7a], [0xc0, 0x24f], [0x370, 0x52f]];
const RLM = String.fromCharCode(0x200f);

function endsRightToLeft(s) {
  const within = (c, table) => table.some(([lo, hi]) => c >= lo && c <= hi);
  for (let i = s.length - 1; i >= 0; i--) {
    const c = s.charCodeAt(i);
    if (within(c, RTL_STRONG)) return true;
    if (within(c, LTR_STRONG)) return false;
  }
  return false;
}

/**
 * The first `max` COLUMNS of a label, cut between clusters, with an ellipsis when anything was cut.
 *
 * BY CLUSTER, not by code point: a code-point walk cut a flag into half a flag, a keycap into its base,
 * and a family emoji into one of its members. AND THE ELLIPSIS COSTS TWO COLUMNS once the cut keeps a
 * wide character: a browser draws it at about 14px, not 8, so seven emoji and an ellipsis ended three
 * pixels past a full-width chip. After an ASCII cut the ellipsis costs none.
 *
 * WHAT IT STILL DOES NOT COVER, stated rather than hidden: scripts before U+1100 whose glyphs draw much
 * wider than 8px (Malayalam, Myanmar, Tamil, Thai, and runs of wide Latin letters in a proportional font
 * too), which this estimate counts at one column each.
 */
export function clipColumns(s, max) {
  const t = String(s);
  if (labelColumns(t) <= max) return t;
  const kept = [];
  let used = 0;
  let wide = false;
  for (const { segment } of GRAPHEMES.segment(t)) {
    const cols = labelColumns(segment);
    if (used + cols > max) break;
    kept.push(cols);
    used += cols;
    // WIDE means a character that draws wide, not a cluster of two narrow ones: a CRLF is one cluster
    // of two columns, and counting it as wide cut an ASCII label one character shorter than it was.
    if ([...segment].some((c) => charColumns(c) >= 2)) wide = true;
  }
  let keep = kept.length;
  if (wide) {
    while (keep > 0 && used > max - 1) {
      keep -= 1;
      used -= kept[keep];
    }
  }
  let out = "";
  let taken = 0;
  for (const { segment } of GRAPHEMES.segment(t)) {
    if (taken === keep) break;
    out += segment;
    taken += 1;
  }
  return `${out}\u2026${endsRightToLeft(out) ? RLM : ""}`;
}

/**
 * The view-time label fit (issue #422). The static estimate above sizes a label in COLUMNS, and a
 * column cannot see a Tamil letter drawn at 18px, a cuneiform sign at 65px, a run of wide Latin
 * letters, the 14px ellipsis after a narrow cut, or the titles that are never cut at all. The page
 * can: this script measures each drawn label with the browser's own font and, where one runs past
 * its box, shortens it on grapheme boundaries with a MEASURED ellipsis. Geometry never moves (the
 * layout, the wires and the SVG bytes are the static builder's), a label only ever gets shorter, and
 * a page with its script off is exactly the static page.
 *
 * The box is read from the markup, never from an attribute emitted for it: the sibling rect whose vertical
 * band holds the baseline and whose span holds the text's x bounds it at its right edge; only when no rect
 * holds the text does a rect that starts after it (a label's bar) bound it at its left edge. The next left-
 * anchored text on the same baseline bounds it too. The nearest bound wins, 2px are kept, and a text no
 * bound reaches (a value drawn after its bar) is left alone. Centred and right-anchored texts (counts, axis
 * labels, a schedule under its loop) are skipped.
 *
 * A text that is cut gains a title holding the text the builder drew, unless it already has one; that text
 * is kept on the element, so a second pass (fonts arriving
 * late) starts again from it, and a pass under which it fits again restores it and drops the title the
 * fit added. A cut whose last strong character is right-to-left gets a right-to-left mark after its
 * ellipsis, or the ellipsis joins the left-to-right paragraph and is drawn beside the FIRST word, where a
 * reader of that script starts. Without Intl.Segmenter the cut falls back to code points, which keeps
 * surrogate pairs whole but can split a combining sequence. The whole fit sits in a try: it shares the
 * console's one script, and a failure here must cost the labels, never what the script does after it.
 * Written for any engine the page targets: no template strings, no block-scoped declarations, and none of
 * the words the page-level pins ban.
 */
export const FIT_JS = `
function fitLabels(doc, measure) {
  var SVG_NS = "http://www.w3.org/2000/svg";
  var ELLIPSIS = String.fromCharCode(0x2026);
  var RLM = String.fromCharCode(0x200f);
  var PAD = 2;
  var graphemes = typeof Intl === "object" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(void 0, { granularity: "grapheme" }) : null;
  function num(el, name) {
    var raw = el.getAttribute(name);
    // Pulse charts position labels and bars in percentages. Their SVG lengths resolve to user units;
    // parseFloat alone would mistake a 45% wide segment for a 45px box and cut a label that fits.
    if (typeof raw === "string" && raw.indexOf("%") >= 0) {
      var lengths = el[name] && el[name].baseVal;
      var resolved = lengths && typeof lengths.value === "number" ? lengths.value
        : lengths && lengths.numberOfItems > 0 && typeof lengths.getItem === "function" ? lengths.getItem(0).value : null;
      if (typeof resolved === "number" && isFinite(resolved)) return resolved;
    }
    var v = parseFloat(raw);
    return v === v ? v : 0;
  }
  function kids(el) {
    return el && el.children ? el.children : [];
  }
  function leftAnchored(el) {
    var a = el.getAttribute("text-anchor");
    return a === null || a === "" || a === "start";
  }
  function boxRight(t) {
    var siblings = kids(t.parentNode);
    var tx = num(t, "x");
    var ty = num(t, "y");
    var holds = null;
    var after = null;
    var next = null;
    for (var i = 0; i < siblings.length; i++) {
      var k = siblings[i];
      if (k.localName === "rect") {
        var ry = num(k, "y");
        if (ty < ry || ty > ry + num(k, "height")) continue;
        var rx = num(k, "x");
        var rw = num(k, "width");
        if (rx <= tx && tx < rx + rw) { if (holds === null || rx + rw < holds) holds = rx + rw; }
        else if (tx < rx) { if (after === null || rx < after) after = rx; }
      } else if (k !== t && k.localName === "text" && leftAnchored(k) && num(k, "y") === ty && num(k, "x") > tx) {
        if (next === null || num(k, "x") < next) next = num(k, "x");
      }
    }
    var bound = holds !== null ? holds : after;
    if (next !== null && (bound === null || next < bound)) bound = next;
    return bound;
  }
  function clusters(s) {
    var out = [];
    if (graphemes !== null) {
      var it = graphemes.segment(s)[Symbol.iterator]();
      for (var r = it.next(); !r.done; r = it.next()) out.push(r.value.segment);
      return out;
    }
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      var n = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (c >= 0xd800 && c <= 0xdbff && n >= 0xdc00 && n <= 0xdfff) { out.push(s.slice(i, i + 2)); i++; }
      else out.push(s.charAt(i));
    }
    return out;
  }
  // The direction a cut ends in: the builder's own table (RTL_STRONG, LTR_STRONG above this string), written in.
  var RTL_STRONG = ${JSON.stringify(RTL_STRONG)};
  var LTR_STRONG = ${JSON.stringify(LTR_STRONG)};
  function within(c, table) {
    for (var j = 0; j < table.length; j++) if (c >= table[j][0] && c <= table[j][1]) return true;
    return false;
  }
  function endsRightToLeft(s) {
    for (var i = s.length - 1; i >= 0; i--) {
      var c = s.charCodeAt(i);
      if (within(c, RTL_STRONG)) return true;
      if (within(c, LTR_STRONG)) return false;
    }
    return false;
  }
  function titleOf(t) {
    var list = kids(t);
    for (var i = 0; i < list.length; i++) if (list[i].localName === "title") return list[i];
    return null;
  }
  function fit(t) {
    var node = t.firstChild;
    if (!node || node.nodeType !== 3) return;
    // A centred label has no box to measure it against, and is never cut.
    if (!leftAnchored(t)) return;
    var right = boxRight(t);
    if (right === null) return;
    var avail = right - num(t, "x") - num(t, "dx") - PAD;
    if (!(avail > 0)) return;
    var drawn = typeof t.fitFull === "string" ? t.fitFull : node.nodeValue;
    node.nodeValue = drawn;
    var whole = measure(t);
    // A measure that is not a finite number says nothing, and cutting on it would cut to nothing.
    if (typeof whole !== "number" || !isFinite(whole)) return;
    if (!(whole > avail)) {
      if (t.fitTitle && t.fitTitle.parentNode === t) t.removeChild(t.fitTitle);
      t.fitTitle = null;
      return;
    }
    t.fitFull = drawn;
    // The builder's own ellipsis (and the mark after it on a right-to-left cut) goes first, or a cut would keep it and
    // add a second one.
    var base = drawn.charAt(drawn.length - 1) === RLM ? drawn.slice(0, -1) : drawn;
    if (base.charAt(base.length - 1) === ELLIPSIS) base = base.slice(0, -1);
    var parts = clusters(base);
    function show(n) {
      while (n > 0 && /^\\s+$/.test(parts[n - 1])) n--;
      var kept = parts.slice(0, n).join("");
      node.nodeValue = kept + ELLIPSIS + (endsRightToLeft(kept) ? RLM : "");
      var w = measure(t);
      return typeof w === "number" && isFinite(w) && w <= avail;
    }
    // The longest start that fits, found by halving: a label's width only grows as clusters are added,
    // and a title of ten thousand characters measured one cluster at a time held the page for seconds.
    var lo = 0;
    var hi = parts.length - 1;
    while (lo < hi) {
      var mid = lo + Math.ceil((hi - lo) / 2);
      if (show(mid)) lo = mid;
      else hi = mid - 1;
    }
    // Width is not quite monotone in Arabic: a letter added can turn the one before it into a narrower joining form, so
    // a longer start may fit where a shorter one did not. A few steps past the halving's answer find those.
    for (var up = lo + 1; up <= lo + 3 && up <= parts.length - 1; up++) if (show(up)) lo = up;
    show(lo);
    if (titleOf(t) === null) {
      var title = doc.createElementNS(SVG_NS, "title");
      title.textContent = drawn;
      t.appendChild(title);
      t.fitTitle = title;
    }
  }
  var texts = doc.getElementsByTagName("text");
  for (var i = 0; i < texts.length; i++) {
    try { fit(texts[i]); } catch (e) {
      // This label goes back to the text the builder drew; the next one is still fitted.
      if (typeof texts[i].fitFull === "string" && texts[i].firstChild) texts[i].firstChild.nodeValue = texts[i].fitFull;
    }
  }
}
if (typeof document === "object" && document !== null && document.getElementsByTagName) {
  (function () {
    function run() {
      try { fitLabels(document, function (t) { return t.getComputedTextLength(); }); } catch (e) { /* the labels stay as drawn */ }
    }
    run();
    // Again once web fonts arrive, only when some were still loading: on a page of thousands of labels a pass is
    // hundreds of milliseconds, and a second one for fonts already in place bought nothing.
    if (document.fonts && document.fonts.status !== "loaded" && document.fonts.ready && typeof document.fonts.ready.then === "function") document.fonts.ready.then(run);
  })();
}
`;
