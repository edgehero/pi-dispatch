import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { clip, clipColumns, drawnColumns, escapeHtml, FIT_JS, labelColumns } from "../src/text-fit.mjs";
import { columnsOf } from "../src/panel.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";

/** How the console escapes, cuts and fits text (`text-fit.mjs`): the escape, the static width estimate, and the fit in the browser. */

test("text-fit.mjs is pure: it loads nothing and reads no clock, randomness or environment", () => {
  const src = readFileSync(new URL("../src/text-fit.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /^\s*import\s|\bfrom\s+"|require\(|Date\.now|new Date|Math\.random|process\.|node:|innerHTML/m);
});

test("escapeHtml turns control and bidi characters into spaces, so a hostile repo name cannot reorder or hide a label (issue #641)", () => {
  const hostile = "acme/\u001b[31mweb\u0007\u009b2J‮gnp.exe⁦x⁩\u007f";
  const out = escapeHtml(hostile);
  assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F؜‎‏‪-‮⁦-⁩]/.test(out), false, JSON.stringify(out));
  assert.equal(out, "acme/ [31mweb  2J gnp.exe x  ");
  // ordinary text, tabs and newlines are untouched, and escaping still happens
  assert.equal(escapeHtml("a\tb\nc <d>"), "a\tb\nc &lt;d&gt;");
});

test("escapeHtml: half a character that came with the data is drawn as the mark for one, never as it came (#418)", () => {
  assert.equal(escapeHtml("a\ud83d b\ude00"), "a\ufffd b\ufffd");
  assert.equal(escapeHtml("\u{1f600}"), "\u{1f600}");
});

test("escapeHtml: NUL and the Arabic letter mark become spaces too, each on its own", () => {
  assert.equal(escapeHtml("a\u0000b"), "a b");
  assert.equal(escapeHtml("a\u061Cb"), "a b");
  assert.equal(escapeHtml("\u0000\u061C"), "  ");
});

// ---- the static estimate (issue #418) ----

test("the chip width estimate is never narrower than the panel's table, on every code point and pair (#418)", () => {
  // THE PARITY WIRE a `from` clause would otherwise be: this module loads nothing, so it carries its own
  // estimate, and the panel's table (itself swept against the renderer) holds it. One-sided on purpose:
  // an over-count makes a chip too wide, an under-count lets its text run out of it. String-level parity
  // is deliberately NOT claimed -- `\u093e\uff9e` is 1 column to the panel only because the terminal
  // renderer draws a spacing mark that leads a cluster as nothing (pi-tui 0.99.1), which is not a glyph
  // width. (Under 0.80.7 the example was `\u0e48\u0e33` at 2, a base counted twice.)
  let swept = 0;
  let equal = 0;
  let pairs = 0;
  let pairsEqual = 0;
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const ch = String.fromCodePoint(cp);
    swept += 1;
    assert.ok(labelColumns(ch) >= columnsOf(ch), `U+${cp.toString(16)}: ${labelColumns(ch)} against ${columnsOf(ch)}`);
    if (labelColumns(ch) === columnsOf(ch)) equal += 1;
    for (const s of [ch + "\ufe0f", ch + "\ufe0f\u20e3"]) {
      pairs += 1;
      assert.ok(labelColumns(s) >= columnsOf(s), `${JSON.stringify(s)}: ${labelColumns(s)} against ${columnsOf(s)}`);
      if (labelColumns(s) === columnsOf(s)) pairsEqual += 1;
    }
  }
  assert.equal(swept, 1112064, "every code point outside the surrogates");
  assert.equal(pairs, 2224128, "and each with U+FE0F and as a keycap");
  // EXACT where the two agree, pinned, because "answer 2 for everything" also satisfies the sweep.
  // 185,319 under pi-tui 0.80.7. 0.99.1 gives the spacing marks a column (issue #509), and the 264 of them
  // in the BMP are one code unit here, so they now agree; the 208 astral ones stay two here against one.
  assert.equal(equal, 185583, "code points estimated at exactly the panel's width");
  // None: U+FE0F counts the code unit it takes here and nothing in the panel's table, on purpose (a mark
  // is never free in this estimate), so every pair is estimated wider than the terminal draws it.
  assert.equal(pairsEqual, 0, "pairs estimated at exactly the panel's width");
});

test("the column cut at its edges: odd budgets, a zero-width character at the cut, mixed widths (#418)", () => {
  // An ODD budget, where one column is left over for a narrow ellipsis and not for a wide one.
  assert.equal(clipColumns("a\u4f1a\u793e\u306e\u30b9\u30ad\u30eb\u540d\u524d", 14), "a\u4f1a\u793e\u306e\u30b9\u30ad\u30eb\u2026");
  // A zero-width space at the cut is a column of its own here (a format character is never free in this
  // estimate), so the cut after the sixth CJK character is where the ellipsis's two columns start.
  assert.equal(clipColumns("\u4f1a\u793e\u306e\u30b9\u30ad\u30eb\u540d\u200bxyz", 14), "\u4f1a\u793e\u306e\u30b9\u30ad\u30eb\u2026");
  // The first cluster that does not fit ENDS the cut: a narrower one after it is not taken instead.
  assert.equal(clipColumns("aaaaaaaaaaaaa\u4f1abb", 14), "aaaaaaaaaaaaa\u2026");
});

test("a data cap never leaves half a character, and neither does the folder's HEAD (#418)", () => {
  // `clip` is a CHARACTER cap, by code unit as it always was, but a cap that lands between the two
  // halves of an astral character now gives up the half.
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
  // Both ends of the surrogate range, not only the middle of it.
  for (const astral of ["\u{1f600}", "\u{10000}", "\u{10ffff}"]) {
    for (let n = 1; n <= 12; n++) assert.doesNotMatch(clip("x" + astral.repeat(10), n), lone, `a cap at ${n} of ${JSON.stringify(astral)}`);
  }
  assert.equal(clip("abcdef", 3), "abc\u2026", "an ASCII cap is unchanged");
  assert.equal(clipColumns("abc", 3), "abc", "a label that fits is returned as it is");
});

test("a cut keeps whole clusters, not only whole surrogate pairs (#418)", () => {
  // A regional indicator alone, a joiner at the end, or a tag sequence without its cancel tag: half a
  // character that is not half a surrogate pair, which repairing the surrogate alone left in a tooltip.
  const broken = (s) => /(^|[^\u{1f1e6}-\u{1f1ff}])(?:[\u{1f1e6}-\u{1f1ff}]{2})*[\u{1f1e6}-\u{1f1ff}](?![\u{1f1e6}-\u{1f1ff}])|\u200d$|\u200d\u2026$/u.test(s);
  const flags = "x" + "\u{1f1f3}\u{1f1f1}".repeat(20);
  const family = "x" + "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}".repeat(10);
  for (let n = 1; n <= 40; n++) {
    assert.ok(!broken(clip(flags, n)), `clip of flags at ${n}: ${JSON.stringify(clip(flags, n))}`);
    assert.ok(!broken(clip(family, n)), `clip of a family at ${n}: ${JSON.stringify(clip(family, n))}`);
  }
  // And no chip label drops its old reach for a script whose marks draw: a Devanagari name is cut at the
  // same seven syllables a code-unit cap cut it at, not later.
  assert.equal(clipColumns("\u0915\u093e".repeat(10), 14), "\u0915\u093e".repeat(7) + "\u2026");
  // A CRLF is one cluster of two narrow characters, not a wide one: the ASCII cut is where it was.
  assert.equal(clipColumns("a\r\n" + "b".repeat(29), 20), "a\r\n" + "b".repeat(17) + "\u2026");
});

test("a joiner and a combining mark each count the code unit they take: never free (#418)", () => {
  assert.equal(labelColumns("\u200d"), 1);
  assert.equal(labelColumns("\u0301"), 1);
});

test("narrow punctuation costs what it did (#418)", () => {
  // A curly quote or a thin space is one column, as its code unit was: counting it as two cut labels a
  // code-unit count had left whole, and a few that fitted on the old page overflowed. The nine M's still
  // draw wider than nine columns; the static estimate lets them through and the page's own fit, which
  // measures, is what shortens them (issue #422, pinned below).
  assert.equal(clipColumns("MMMMMMMMM\u2019\u2019\u2019", 14), "MMMMMMMMM\u2019\u2019\u2019");
  assert.equal(clipColumns("AAAAAAAAAAAAAAAAAAA\u2019", 20), "AAAAAAAAAAAAAAAAAAA\u2019");
  assert.equal(labelColumns("\u2018\u201c\u2013\u2022\u2009\u202f\u2026"), 7);
  // The wide ones keep two: the em dash and the per-mille sign.
  assert.equal(labelColumns("\u2014\u2030"), 4);
});

// ---- the view-time label fit (issue #422) ----

// A DOM just large enough for FIT_JS: element children apart from text nodes, attributes read as strings, a
// textContent that includes a title child the way the browser's does, and getElementsByTagName in document order.
// The code points are spelled as numbers so the file stays ASCII where the width table needs them.
const cps = (...points) => String.fromCodePoint(...points);
const ELLIPSIS = cps(0x2026);
const RLM = cps(0x200f);

function textNode(value) {
  return { nodeType: 3, nodeValue: value };
}

function el(localName, attrs = {}, ...kids) {
  const node = {
    nodeType: 1,
    localName,
    attrs: { ...attrs },
    childNodes: [],
    parentNode: null,
    get children() { return this.childNodes.filter((c) => c.nodeType === 1); },
    get firstChild() { return this.childNodes[0] ?? null; },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? String(this.attrs[name]) : null; },
    appendChild(child) { child.parentNode = this; this.childNodes.push(child); return child; },
    removeChild(child) { this.childNodes = this.childNodes.filter((c) => c !== child); child.parentNode = null; return child; },
    get textContent() { return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join(""); },
    set textContent(value) { this.childNodes = [textNode(value)]; },
  };
  for (const kid of kids) node.appendChild(typeof kid === "string" ? textNode(kid) : kid);
  return node;
}

function docOf(...roots) {
  const top = el("svg", {}, ...roots);
  const walk = (node, tag, out) => {
    for (const c of node.children) {
      if (c.localName === tag) out.push(c);
      walk(c, tag, out);
    }
    return out;
  };
  return {
    getElementsByTagName: (tag) => walk(top, tag, []),
    createElementNS: (ns, name) => Object.assign(el(name), { ns }),
  };
}

// Widths per code point: ASCII 6, M 12, the ellipsis 14 (what Chrome draws at 14px), a Malayalam letter 18,
// a cuneiform sign 65, the right-to-left mark 0, anything else 14. Half a surrogate pair measures nothing, so a
// cut through a pair would always fit and could not hide behind the width of the half it left.
const WIDTHS = new Map([[0x4d, 12], [0x2026, 14], [0x0d15, 18], [0x1242b, 65], [0x200f, 0]]);
const widthOf = (s, scale = 1) => [...s].reduce((sum, ch) => {
  const cp = ch.codePointAt(0);
  if (cp >= 0xd800 && cp <= 0xdfff) return sum;
  return sum + scale * (WIDTHS.get(cp) ?? (cp < 0x80 ? 6 : 14));
}, 0);
const measureBy = (scale = 1) => (t) => widthOf(t.firstChild.nodeValue, scale);

const fitLabels = new Function(`${FIT_JS}\nreturn fitLabels;`)();
const noSegmenterFit = new Function("Intl", `${FIT_JS}\nreturn fitLabels;`)({});

// A chip: its rect (no x), the centred mark (never fitted), the label at 38, and a line of its own under the rect.
function chip(label, w = 160) {
  return el("g", {},
    el("rect", { width: w, height: 30 }),
    el("text", { x: 15, y: 20, "text-anchor": "middle" }, "G"),
    el("text", { x: 38, y: 20 }, label),
    el("text", { x: 16, y: 41 }, "41 runs"));
}
const label = (c) => c.children[2];

test("percentage-positioned chart labels fit their resolved SVG box, including the text inset (#749)", () => {
  const segment = (width) => {
    const rect = el("rect", { x: "9%", y: 0, width: "45%", height: 34 });
    rect.x = { baseVal: { value: 90 } };
    rect.width = { baseVal: { value: width } };
    const text = el("text", { x: "9%", dx: 10, y: 22 }, "billing 45%");
    text.x = { baseVal: { numberOfItems: 1, getItem: () => ({ value: 90 }) } };
    return { group: el("g", {}, rect, text), text };
  };
  const wide = segment(450), narrow = segment(45);
  fitLabels(docOf(wide.group, narrow.group), measureBy());
  assert.equal(wide.text.firstChild.nodeValue, "billing 45%", "45% of a wide chart is not a 45px label box");
  assert.notEqual(narrow.text.firstChild.nodeValue, "billing 45%", "the same percentage still needs fitting on a narrow chart");
  assert.ok(widthOf(narrow.text.firstChild.nodeValue) <= 45 - 10 - 2, "the 10px text inset is part of the available width");
});

test("the page fits a label to its box by measuring it, and leaves one that fits alone (#422)", () => {
  // The label's box is the chip: 160 - 38 - 2 = 120px.
  const wide = chip("MMMMMMMMMMMMMM");
  const fits = chip("build-report-a" + ELLIPSIS);
  const spaced = chip("abcdefghijklmnop qrstuvwxyz");
  fitLabels(docOf(wide, fits, spaced), measureBy());
  assert.equal(label(wide).firstChild.nodeValue, "MMMMMMMM" + ELLIPSIS, "eight M's and a measured ellipsis, 110px of 120");
  assert.equal(label(fits).firstChild.nodeValue, "build-report-a" + ELLIPSIS, "98px fits: the builder's cut is kept");
  assert.equal(label(fits).children.length, 0, "and nothing is added to it");
  assert.equal(label(wide).children[0].textContent, "MMMMMMMMMMMMMM", "a cut one says the whole of it in a title");
  assert.equal(label(spaced).firstChild.nodeValue, "abcdefghijklmnop" + ELLIPSIS, "a cut just after a space does not end on it");
});

test("the fit's edges: exactly full, a box it cannot use, a centred glyph, a line below its rect (#422)", () => {
  // 120px exactly is a fit, 121 is not.
  const exact = chip("x");
  const over = chip("x");
  // A label that starts at the chip's right edge has no room at all: it is left as drawn, never cut to an ellipsis.
  const cramped = el("g", {}, el("rect", { width: 40, height: 30 }), el("text", { x: 38, y: 20 }, "abc"));
  const glyph = chip("x");
  const doc = docOf(exact, over, cramped, glyph);
  const widths = new Map([[label(exact), 120], [label(over), 121], [cramped.children[1], 500], [glyph.children[1], 500], [glyph.children[3], 500]]);
  fitLabels(doc, (t) => widths.get(t) ?? widthOf(t.firstChild.nodeValue));
  assert.equal(label(exact).firstChild.nodeValue, "x", "a label exactly as wide as its box stays");
  assert.equal(label(over).firstChild.nodeValue, ELLIPSIS, "one pixel more is cut");
  assert.equal(cramped.children[1].firstChild.nodeValue, "abc", "no room at all: left alone");
  assert.equal(glyph.children[1].firstChild.nodeValue, "G", "a centred glyph is never fitted, however wide");
  assert.equal(glyph.children[3].firstChild.nodeValue, "41 runs", "the runs line sits below the chip's band: no box, never cut");
});

test("the ellipsis is measured, not budgeted: a Malayalam label and a cuneiform one (#422)", () => {
  const malayalam = chip(cps(0x0d15).repeat(10));
  const cuneiform = chip(cps(0x1242b).repeat(3));
  const lone = chip(cps(0x1242b).repeat(3), 100);
  fitLabels(docOf(malayalam, cuneiform, lone), measureBy());
  // 120px: five letters at 18 and the 14px ellipsis is 104; six would be 122.
  assert.equal(label(malayalam).firstChild.nodeValue, cps(0x0d15).repeat(5) + ELLIPSIS);
  assert.equal(label(cuneiform).firstChild.nodeValue, cps(0x1242b) + ELLIPSIS, "65 + 14 fits, 130 + 14 does not");
  // A box too small for a single sign keeps the ellipsis alone rather than running out of the chip.
  assert.equal(label(lone).firstChild.nodeValue, ELLIPSIS);
});

test("a cut keeps whole clusters, with the segmenter and without it (#422)", () => {
  const flags = cps(0x1f1ef, 0x1f1f5).repeat(8);
  const family = cps(0x1f469, 0x200d, 0x1f469, 0x200d, 0x1f467).repeat(4);
  const rockets = cps(0x1f680).repeat(10);
  const cases = [chip(flags), chip(family)];
  fitLabels(docOf(...cases), measureBy());
  const [f, fam] = cases.map((c) => label(c).firstChild.nodeValue);
  assert.match(f, new RegExp(`^(?:${cps(0x1f1ef, 0x1f1f5)})+${ELLIPSIS}$`, "u"), "flags are dropped whole, never half a pair of indicators");
  assert.match(fam, new RegExp(`^(?:${cps(0x1f469, 0x200d, 0x1f469, 0x200d, 0x1f467)})+${ELLIPSIS}$`, "u"), "a family is dropped whole");
  // Without Intl.Segmenter the cut falls back to code points, which still never splits a surrogate pair.
  const bare = chip(rockets);
  noSegmenterFit(docOf(bare), measureBy());
  assert.equal(label(bare).firstChild.nodeValue, cps(0x1f680).repeat(7) + ELLIPSIS, "seven rockets at 14 and the ellipsis: 112px");
});

test("a title that is never cut in the builder is cut here and gains a title of the text drawn (#422)", () => {
  const full = "/srv/a-very-long-deployment-folder-name-that-runs-on";
  const group = el("g", {}, el("rect", { x: 0, y: 0, width: 200, height: 100 }), el("text", { x: 8, y: 18 }, full));
  const doc = docOf(group);
  fitLabels(doc, measureBy());
  const text = group.children[1];
  // 200 - 8 - 2 = 190px: 29 ASCII characters and the ellipsis.
  assert.equal(text.firstChild.nodeValue, full.slice(0, 29) + ELLIPSIS);
  assert.equal(text.children.length, 1, "one title");
  assert.equal(text.children[0].localName, "title");
  assert.equal(text.children[0].ns, "http://www.w3.org/2000/svg");
  assert.equal(text.children[0].textContent, full);
  // A second pass (the fonts arriving) starts again from the text drawn: nothing doubled, one title kept.
  fitLabels(doc, measureBy(1.25));
  assert.equal(text.firstChild.nodeValue, full.slice(0, 23) + ELLIPSIS, "recut from the full text at the new measure");
  assert.equal(text.children.length, 1, "still exactly one title");
  assert.equal(text.textContent, full.slice(0, 23) + ELLIPSIS + full, "the drawn text and the title, nothing else");
  // And back: a measure under which the full text fits restores it and drops the title the fit added.
  fitLabels(doc, measureBy(0.5));
  assert.equal(text.firstChild.nodeValue, full);
  assert.equal(text.children.length, 0, "the title goes with the cut");
});

test("a breakdown row: the label stops at the bar, a value after it is never cut, a row without a bar stops at its value (#422)", () => {
  const long = "a-long-flow-name-that-runs-into-the-bar-column";
  const row = el("g", {},
    el("text", { x: 0, y: 14 }, long),
    el("rect", { x: 150, y: 5, width: 50, height: 11 }),
    el("text", { x: 206, y: 14 }, "$1.25"));
  const bare = el("g", {},
    el("text", { x: 0, y: 36 }, long),
    el("text", { x: 150, y: 36 }, "$0 (unrated)"));
  // Neither a label on another line nor a centred one on the same line bounds a label.
  const loose = el("g", {},
    el("text", { x: 0, y: 58 }, long),
    el("text", { x: 100, y: 70 }, "below"),
    el("text", { x: 100, y: 58, "text-anchor": "middle" }, "centred"));
  const hidden = el("g", {}, el("rect", { width: 100, height: 40 }), el("text", { x: 8, y: 18 }, long));
  const nested = el("g", {}, el("rect", { width: 100, height: 40 }), el("text", { x: 8, y: 18 }, el("tspan", {}, long)));
  const nan = el("g", {}, el("rect", { width: 100, height: 40 }), el("text", { x: 8, y: 18 }, long));
  const endless = el("g", {}, el("rect", { width: 100, height: 40 }), el("text", { x: 8, y: 18 }, long));
  fitLabels(docOf(row, bare, loose, hidden, nested, nan, endless), (t) => {
    if (t === hidden.children[1]) return 0;
    if (t === nan.children[1]) return Number.NaN;
    if (t === endless.children[1]) return Number.POSITIVE_INFINITY;
    return widthOf(t.firstChild.nodeValue);
  });
  // 150 - 0 - 2 = 148px: 22 characters and the ellipsis (146px; 23 would be 152).
  assert.equal(row.children[0].firstChild.nodeValue, long.slice(0, 22) + ELLIPSIS);
  assert.equal(row.children[2].firstChild.nodeValue, "$1.25", "a value drawn after its bar has no box to be cut to");
  assert.equal(bare.children[0].firstChild.nodeValue, long.slice(0, 22) + ELLIPSIS, "the next label on the line bounds it");
  assert.equal(row.children[0].children[0].textContent, long, "and the row says the whole name in a title");
  assert.equal(loose.children[0].firstChild.nodeValue, long, "no rect and no left-anchored label on its line: no box");
  assert.equal(hidden.children[1].firstChild.nodeValue, long, "a text measured at 0 is hidden, and is left alone");
  assert.equal(nested.children[1].children[0].firstChild.nodeValue, long, "a text whose first child is an element is left alone");
  assert.equal(nan.children[1].firstChild.nodeValue, long, "a measure that is not a number cuts nothing");
  assert.equal(endless.children[1].firstChild.nodeValue, long, "nor does one that is not finite: it would cut to the ellipsis alone");
});

test("a right-to-left cut keeps its ellipsis in its own run, and a failure fits nothing but breaks nothing (#422)", () => {
  const hebrew = el("g", {}, el("rect", { width: 100, height: 40 }), el("text", { x: 8, y: 18 }, cps(0x05d0).repeat(20)));
  const mixed = el("g", {}, el("rect", { width: 100, height: 40 }), el("text", { x: 8, y: 18 }, cps(0x05d0).repeat(3) + "abcdefghijklmnopqrst"));
  const after = el("g", {}, el("rect", { width: 100, height: 40 }), el("text", { x: 8, y: 18 }, "M".repeat(20)));
  const broken = el("g", {}, el("rect", { width: 100, height: 40 }), el("text", { x: 8, y: 18 }, "M".repeat(20)));
  fitLabels(docOf(broken, hebrew, mixed, after), (t) => {
    if (t === broken.children[1]) throw new Error("measure failed");
    return widthOf(t.firstChild.nodeValue);
  });
  // 100 - 8 - 2 = 90px: five letters at 14 and the ellipsis, then the mark that keeps the ellipsis in the run.
  assert.equal(hebrew.children[1].firstChild.nodeValue, cps(0x05d0).repeat(5) + ELLIPSIS + RLM);
  assert.ok(!mixed.children[1].firstChild.nodeValue.endsWith(RLM), "a cut that ends on a Latin letter needs no mark");
  assert.equal(broken.children[1].firstChild.nodeValue, "M".repeat(20), "the label whose measure threw is left as drawn");
  assert.equal(after.children[1].firstChild.nodeValue, "M".repeat(6) + ELLIPSIS, "and the labels after it are still fitted");
});

test("a very long label is cut in a handful of measures, not one per character (#422)", () => {
  const group = el("g", {}, el("rect", { width: 400, height: 40 }), el("text", { x: 8, y: 18 }, "x".repeat(20000)));
  let calls = 0;
  fitLabels(docOf(group), (t) => { calls++; return widthOf(t.firstChild.nodeValue); });
  // 400 - 8 - 2 = 390px: 62 characters and the ellipsis.
  assert.equal(group.children[1].firstChild.nodeValue, "x".repeat(62) + ELLIPSIS);
  assert.ok(calls <= 20, `halving the cut: ${calls} measures for 20,000 characters`);
});

test("the console's script carries FIT_JS as it is, runs it on Spend's pages and on the map, and it holds none of the words a page may not (#422)", () => {
  for (const word of ["import", "NaN", "undefined", "Infinity", "innerHTML", "fetch", "src=", "url(", "<script", "<svg", "<g", "`", "${"]) {
    assert.ok(!FIT_JS.includes(word), `FIT_JS does not contain ${JSON.stringify(word)}`);
  }
  assert.ok(CONSOLE_SCRIPT.includes(FIT_JS), "the console script carries the fit verbatim");
  assert.equal(CONSOLE_SCRIPT.split("try { fitInsightsLabels(); }").length - 1, 2, "once for Spend's pages, once for the map");
});

test("the right-to-left mark: after Hebrew or Arabic letters, never after Arabic-Indic digits, and in the builder's cut too (#422)", () => {
  const box = (text) => el("g", {}, el("rect", { width: 100, height: 40 }), el("text", { x: 8, y: 18 }, text));
  // U+0661-0666: the bidi algorithm reads them as a number, not as right-to-left letters, so a Latin label ending in
  // them is cut left to right; a mark after them put the ellipsis in the middle of the number.
  const digits = box("report " + cps(0x0661, 0x0662, 0x0663, 0x0664, 0x0665, 0x0666).repeat(3));
  const arabic = box(cps(0x0645, 0x0631, 0x062d, 0x0628, 0x0627).repeat(4));
  fitLabels(docOf(digits, arabic), measureBy());
  assert.ok(!digits.children[1].firstChild.nodeValue.endsWith(RLM), "no mark after digits that follow a Latin word");
  assert.ok(digits.children[1].firstChild.nodeValue.endsWith(ELLIPSIS));
  assert.ok(arabic.children[1].firstChild.nodeValue.endsWith(ELLIPSIS + RLM), "a mark after Arabic letters");
  // U+08E2, the Arabic disputed end of ayah, is a number format to the bidi algorithm: a Latin label ending in it is cut
  // left to right, and the mark moved the ellipsis 20px (measured). It is a Prepend, so a grapheme cut never ends on
  // one; the code-point fallback can, which is where this is pinned.
  const sign = box("report ab" + cps(0x08e2).repeat(30));
  noSegmenterFit(docOf(sign), measureBy());
  assert.ok(sign.children[1].firstChild.nodeValue.includes(cps(0x08e2) + ELLIPSIS), "the cut does end on U+08E2");
  assert.ok(!sign.children[1].firstChild.nodeValue.endsWith(RLM), "no mark after U+08E2");
  // The builder's own cut carries the same mark, and it costs no column.
  const hebrew = cps(0x05d0).repeat(30);
  assert.equal(clipColumns(hebrew, 10), cps(0x05d0).repeat(10) + ELLIPSIS + RLM);
  assert.equal(drawnColumns(clipColumns(hebrew, 10)), 11, "the mark draws nothing, so it costs no column and leaves the ellipsis seen");
  assert.equal(clipColumns("abcdefghijklmnop", 10), "abcdefghij" + ELLIPSIS, "and none on a Latin cut");
});

test("the halving finds the longest start that fits, even where a longer start draws narrower (#422)", () => {
  // Arabic joining can make a longer start narrower. Widths of "abcdef" cut after 0..5 clusters, with the ellipsis.
  const widths = [14, 30, 40, 70, 35, 90];
  const t = el("text", { x: 8, y: 18 }, "abcdef");
  const g = el("g", {}, el("rect", { width: 60, height: 40 }), t);
  fitLabels(docOf(g), (x) => {
    const v = x.firstChild.nodeValue;
    return v === "abcdef" ? 200 : widths[v.length - 1];
  });
  // 60 - 8 - 2 = 50px: the halving alone lands on two clusters (40); four (35) fit too.
  assert.equal(t.firstChild.nodeValue, "abcd" + ELLIPSIS);
  // Dropping the last cluster alone is enough here: the whole start but one is kept.
  const last = chip("aaaaaaaaaa" + cps(0x1242b));
  fitLabels(docOf(last), measureBy());
  assert.equal(label(last).firstChild.nodeValue, "aaaaaaaaaa" + ELLIPSIS, "ten letters kept, only the sign dropped");
});

test("a measure that fails part way through a cut leaves the label as the builder drew it (#422)", () => {
  const g = el("g", {}, el("rect", { width: 100, height: 40 }), el("text", { x: 8, y: 18 }, "M".repeat(20)));
  let calls = 0;
  fitLabels(docOf(g), (t) => {
    calls++;
    if (calls === 3) throw new Error("measure failed");
    return widthOf(t.firstChild.nodeValue);
  });
  assert.equal(g.children[1].firstChild.nodeValue, "M".repeat(20));
});

test("a centred or right-anchored text is never cut, however wide (#422)", () => {
  for (const anchor of ["middle", "end"]) {
    const g = el("g", {}, el("rect", { width: 60, height: 40 }), el("text", { x: 30, y: 18, "text-anchor": anchor }, "0 0,6,12,18 * * MON,TUE"));
    fitLabels(docOf(g), measureBy());
    assert.equal(g.children[1].firstChild.nodeValue, "0 0,6,12,18 * * MON,TUE", anchor);
  }
});
