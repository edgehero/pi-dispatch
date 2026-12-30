/**
 * A file's lines as a page shows them: what a change takes out and puts in, with every secret's reference left out. Its own
 * module since issue #1762, so a panel can draw one without the previews, which know every page.
 */
import { hasControls } from "../panel.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { plural } from "../words.mjs";
import { resolverPathShown } from "./secrets-privacy.mjs";

/** A JSON value with every `secrets` map's values replaced by a marker: the diff shows that one changed, not what. */
function redacted(value, keyName = null) {
  if (keyName === "secretProfiles" && value && typeof value === "object" && !Array.isArray(value)) return Object.fromEntries(Object.entries(value).map(([name, path]) => [name, resolverPathShown(path)]));
  if (keyName === "secretBundles" && value && typeof value === "object") {
    if (Array.isArray(value)) return value.map((binding) => binding && typeof binding === "object" ? redacted({ ...binding, ...(Object.hasOwn(binding, "ref") ? { ref: "(a secret reference, not shown)" } : {}) }) : binding);
    return Object.fromEntries(Object.entries(value).map(([name, profile]) => [name, profile && typeof profile === "object" ? { ...profile, ...(Object.hasOwn(profile, "path") ? { path: resolverPathShown(profile.path) } : {}), ...(Object.hasOwn(profile, "ref") ? { ref: "(a secret reference, not shown)" } : {}) } : "(resolver declaration, not shown)"]));
  }
  if (Array.isArray(value)) return value.map((v) => redacted(v));
  if (value === null || typeof value !== "object") return value;
  if (keyName === "secrets" || keyName === "secretFiles") return Object.fromEntries(Object.keys(value).map((k) => [k, "(a secret reference, not shown)"]));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redacted(v, k)]));
}

/**
 * One entry's lines as the diff would show them, whole (issue #1359: a delete's preview holds the lines it deletes, to copy
 * back): two-space JSON with every secret reference and resolver path taken out, as `displayLines` takes them out of a file.
 */
export function entryLinesText(entry) {
  // Every character the html builder would take out of a value (`hasControls`, the panel's one class: a control byte, a
  // no-break or other odd space, a zero-width, bidi or tag character, a filler, a byte-order mark) is written as JSON's own
  // escape, a character past U+FFFF as its two halves, so the lines copied back are the entry's to the byte once parsed. The
  // newlines between the lines are the text's own.
  const escape = (ch) => Array.from({ length: ch.length }, (_, i) => `\\u${ch.charCodeAt(i).toString(16).padStart(4, "0")}`).join("");
  return Array.from(JSON.stringify(redacted(entry), null, 2), (ch) => (ch !== "\n" && hasControls(ch) ? escape(ch) : ch)).join("");
}

/** A file's text as the diff shows it: parsed, redacted and re-indented when it is JSON, else its lines as they are. */
export function displayLines(text) {
  if (text === null || text === undefined) return [];
  try {
    return JSON.stringify(redacted(JSON.parse(text)), null, 2).split("\n");
  } catch {
    return String(text).replace(/\n$/, "").split("\n");
  }
}

/**
 * The largest diff table the preview computes (changed lines before times changed lines after, once the common prefix
 * and suffix are cut); past it, the changed middle is shown as removed then added.
 */
const DIFF_CELLS_MAX = 4_000_000;
/** Unchanged lines kept around each change. */
const DIFF_CONTEXT = 2;
/** The most diff lines a preview renders; past it, the count of the lines left out. */
export const DIFF_LINES_MAX = 2000;

/**
 * A line diff of `a` to `b`: `[{ t: " " | "-" | "+" | "gap", line }]`, unchanged runs cut to `DIFF_CONTEXT` lines.
 *
 * The common prefix and suffix are cut FIRST (linear, and the usual edit touches one entry of a long file), so only the
 * changed middle meets the quadratic table: a one-entry change to a 150-trigger file is a small table and a small
 * preview, where diffing the whole file passed `DIFF_CELLS_MAX` and showed both files whole (159 KB).
 */
export function lineDiff(a, b) {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre += 1;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf += 1;
  const midA = a.slice(pre, a.length - suf);
  const midB = b.slice(pre, b.length - suf);
  const same = (line) => ({ t: " ", line });
  const ops = [...a.slice(0, pre).map(same), ...middleDiff(midA, midB), ...a.slice(a.length - suf).map(same)];
  const changed = ops.map((op) => op.t !== " ");
  const out = [];
  let last = -Infinity;
  // The index of the next change at or after k, so "near a change" is one look each way rather than a slice per line.
  const nextChange = new Array(ops.length + 1).fill(Infinity);
  for (let k = ops.length - 1; k >= 0; k -= 1) nextChange[k] = changed[k] ? k : nextChange[k + 1];
  for (let k = 0; k < ops.length; k += 1) {
    if (changed[k]) last = k;
    if (changed[k] || k - last <= DIFF_CONTEXT || nextChange[k] - k <= DIFF_CONTEXT) out.push(ops[k]);
    else if (out.at(-1)?.t !== "gap") out.push({ t: "gap", line: "" });
  }
  return out;
}

/** The diff of the changed middle: a longest common subsequence, or removed then added past `DIFF_CELLS_MAX`. */
function middleDiff(a, b) {
  if (a.length * b.length > DIFF_CELLS_MAX) return [...a.map((line) => ({ t: "-", line })), ...b.map((line) => ({ t: "+", line }))];
  // Longest common subsequence, from the end, so the walk below reads forward.
  const n = a.length;
  const m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      ops.push({ t: " ", line: a[i] });
      i += 1;
      j += 1;
    } else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) {
      // A removal before an addition, so a changed line reads as the old one then the new one.
      ops.push({ t: "-", line: a[i] });
      i += 1;
    } else {
      ops.push({ t: "+", line: b[j] });
      j += 1;
    }
  }
  return ops;
}

/** The ellipsis a cut run shows, written as an escape (the console's rule for any character a reader may not see typed). */
const GAP = "\u2026";

/** The class each diff op draws in: the stylesheet puts the `-` and `+` before a removed and an added line. */
const OP_CLASS = Object.freeze({ " ": "d-ctx", "-": "d-del", "+": "d-add", gap: "d-gap" });

/** A file's name as the diff head shows it: the last part of its path only, never the directory (a host's path). */
function fileName(file) {
  const parts = String(file).split(/[\\/]/).filter((p) => p !== "");
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

/**
 * The diff of two file texts as escaped HTML (the FieldsDiffCommand card's diff): `div.diff`, a head with the config
 * icon and the file's name when `file` is given (its basename alone: a deployment's directory is a path of this host,
 * which no page names), then `div.diff__b` with one `span` per line, `d-ctx`, `d-del`, `d-add` or `d-gap`, at most
 * `DIFF_LINES_MAX` of them and then one saying how many more. Every line escaped by `html`, every `secrets` value
 * replaced by a marker.
 */
export function diffHtmlOf(beforeText, afterText, { file = null } = {}) {
  const ops = lineDiff(displayLines(beforeText), displayLines(afterText));
  const shown = ops.slice(0, DIFF_LINES_MAX);
  const more = ops.length - shown.length;
  const name = file === null || file === undefined ? null : fileName(file);
  return html`<div class="diff">${name === null ? null : html`<div class="diff__h">${ui.icon("config", { size: "sm" })}${name}</div>`}<div class="diff__b">${shown.map((o) => html`<span class="${OP_CLASS[o.t]}">${o.t === "gap" ? GAP : o.line}</span>`)}${more > 0 ? html`<span class="d-gap">${GAP} and ${plural(more, "more diff line")}, not shown</span>` : null}</div></div>`;
}

/** A text shown as it is, one context line per line (the answer to a parked run, a steer's message, as it will be sent). */
export function textHtml(text) {
  return html`<div class="diff diff--text"><div class="diff__b">${String(text).split("\n").map((line) => html`<span class="d-ctx">${line}</span>`)}</div></div>`;
}
