/**
 * What one `edit` or `write` call of a run at work changes (issue #1713, "Changed so far"), read from the call's entry in the
 * live transcript (`readTranscriptSince`'s shape). Pure.
 *
 * THE TEXT IS AGENT-WRITTEN, and an operator's alone, as the entry it is read from: it is drawn inside that entry and goes
 * nowhere else, never to a panel, a list or `/api/state`. The worker redacted it and wrote its control characters out before
 * it was stored, so nothing here can undo either.
 *
 * WHAT IS NOT KNOWN IS SAID. The stream keeps about 4,096 characters of a call, so a long one is cut and its JSON does not
 * parse: the file is then known by the call's short line and its lines are not (`added` null). A `write` never says what stood
 * there before, so its `removed` is null. A caller adds up what is known and says "at least" where any part was null. A change
 * made with `bash` is in no edit and is not counted at all.
 */

/** pi's two tools that change a file by their own arguments (pi-coding-agent dist/core/tools/edit.js and write.js). */
export const CHANGE_TOOLS = Object.freeze(["edit", "write"]);
/** The most changed lines one call hands to be drawn; the counts are of all of them. */
export const CHANGED_LINES_MAX = 40;
/** The most line pairs compared to match what stayed: past it every old line is out and every new line is in. */
const COMPARE_MAX = 250_000;

/** A text's lines as a file has them: a newline at the end ends the last line and starts no other. */
function linesOf(text) {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** The lines that differ between two texts, in the order a diff draws them: `[{ sign: "-" | "+", text }]`. */
function diffLines(before, after) {
  const a = linesOf(before);
  const b = linesOf(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  const out = (text) => ({ sign: "-", text });
  const into = (text) => ({ sign: "+", text });
  if (x.length === 0 || y.length === 0 || x.length * y.length > COMPARE_MAX) return [...x.map(out), ...y.map(into)];
  // The longest run of lines both keep, so a line that stayed inside the edit is neither taken out nor added.
  const width = y.length + 1;
  const same = new Uint32Array((x.length + 1) * width);
  for (let i = x.length - 1; i >= 0; i -= 1) {
    for (let j = y.length - 1; j >= 0; j -= 1) same[i * width + j] = x[i] === y[j] ? same[(i + 1) * width + j + 1] + 1 : Math.max(same[(i + 1) * width + j], same[i * width + j + 1]);
  }
  const lines = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { i += 1; j += 1; }
    else if (j >= y.length || (i < x.length && same[(i + 1) * width + j] >= same[i * width + j + 1])) { lines.push(out(x[i])); i += 1; }
    else { lines.push(into(y[j])); j += 1; }
  }
  return lines;
}

/** The call's arguments, or null for a call that was cut, or whose text is not one JSON object. */
function argumentsOf(entry) {
  if (entry.truncated === true || typeof entry.text !== "string") return null;
  try {
    const args = JSON.parse(entry.text);
    return args !== null && typeof args === "object" && !Array.isArray(args) ? args : null;
  } catch {
    return null;
  }
}

const isEdit = (e) => e !== null && typeof e === "object" && typeof e.oldText === "string" && typeof e.newText === "string";

/**
 * `{ path, added, removed, lines, cut }` of an entry that is an `edit` or a `write` call, else null. `path` is the file as the
 * call names it, null where nothing says; `added` and `removed` are counts of lines, null where not known; `lines` is what to
 * draw, at most `CHANGED_LINES_MAX`, and `cut` says that more changed than is in it. Whether the call worked is its result's.
 */
export function changedLinesOf(entry) {
  if (entry?.kind !== "tool-call" || !CHANGE_TOOLS.includes(entry.tool)) return null;
  const args = argumentsOf(entry);
  const named = typeof args?.path === "string" && args.path !== "" ? args.path : typeof entry.line === "string" && entry.line !== "" ? entry.line : null;
  const unknown = { path: named, added: null, removed: null, lines: [], cut: true };
  let lines;
  if (entry.tool === "write") {
    if (typeof args?.content !== "string") return unknown;
    lines = linesOf(args.content).map((text) => ({ sign: "+", text }));
  } else {
    if (!Array.isArray(args?.edits) || args.edits.length === 0 || !args.edits.every(isEdit)) return unknown;
    lines = args.edits.flatMap((e) => diffLines(e.oldText, e.newText));
  }
  const added = lines.filter((l) => l.sign === "+").length;
  return { path: named, added, removed: entry.tool === "write" ? null : lines.length - added, lines: lines.slice(0, CHANGED_LINES_MAX), cut: lines.length > CHANGED_LINES_MAX };
}
