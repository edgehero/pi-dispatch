/**
 * The Assistant's answers in a small, safe markdown subset (issue #1292): the model writes `**bold**` and lists, and a
 * page that put every string as text showed the asterisks. This module only PARSES, into plain values (no markup, no
 * DOM); `wordsTree` (`chat-view.mjs`) makes its blocks elements of one tree, drawn by the page for a conversation as it was
 * kept (`chat-tree-html.mjs`, escaped by the console's `html` tag) and by the browser bundle for an answer as it streams
 * (`chat-tree.mjs`, `createElement` and text nodes only, never `innerHTML`).
 *
 * THE SUBSET, and nothing else:
 *   blocks   a paragraph (`p`), a bullet list (`- ` or `* ` at a line's start), a numbered list (`1. ` or `1) `), and a
 *            fenced code block (a line of three backticks, an optional language word, the lines, a line of three
 *            backticks);
 *   inline   bold (`**...**`), inline code (one backtick each side) and a link whose address is a console path
 *            (`[words](/runs?id=...)`: one `/` and no second, no backslash, no scheme, no space or control character).
 * Everything else stays text, as written: a heading's `#`, a quote's `>`, an image, raw HTML, a link to anywhere but a
 * console path (`javascript:`, `//host`, `https://...`), a marker that is not closed, and bold inside bold.
 *
 * WHAT IS NEVER PARSED. Only the fleet chat's own words go through here: the person's message, the model's thought, the
 * console's notes and every tool's answer (text from outside, marked as from a run) stay plain text, and a tool's answer
 * is never drawn in the chat at all (its row carries the outside mark instead).
 *
 * Bounded: an answer longer than `CHAT_MARKDOWN_MAX` is one paragraph of text, and each inline marker's next place is
 * looked up once, so a text of unclosed markers is read in one pass.
 */

/** The only elements a rendered answer may hold: the tree's node types map onto these and nothing else. */
export const CHAT_MARKDOWN_TAGS = Object.freeze(["p", "ul", "ol", "li", "b", "code", "pre", "a"]);
/** The longest answer parsed as markdown; a longer one is drawn as text. */
export const CHAT_MARKDOWN_MAX = 64 * 1024;
/** The longest console path a link of an answer may carry. */
export const CHAT_LINK_MAX = 300;

const FENCE_OPEN = /^ {0,3}```[A-Za-z0-9_+.-]{0,32}[ \t]*$/;
const FENCE_CLOSE = /^ {0,3}```[ \t]*$/;
const BULLET = /^ {0,3}[-*][ \t]+(\S.*)$/;
const NUMBERED = /^ {0,3}(\d{1,9})[.)][ \t]+(\S.*)$/;
// A path's characters: RFC 3986's unreserved, sub-delims, `:`, `@`, `%`, `/`, `?` and `#`. No space, no control
// character, no backslash (a browser reads `/\host` as `//host`), no quote or angle bracket.
const PATH_CHARS = /^[A-Za-z0-9\-._~!$&'()*+,;=:@%/?#]*$/;
const ORIGIN = "http://console.invalid";

/**
 * Whether `href` is a console path a link may carry: it starts with exactly one `/` (never `//`, a protocol-relative
 * address, and never a scheme such as `javascript:`), holds only a path's characters, and resolves on the console's own
 * origin. Anything else is no link: the words stay text as written.
 */
export function consolePath(href, max = CHAT_LINK_MAX) {
  if (typeof href !== "string" || href.length < 1 || href.length > max) return false;
  if (href[0] !== "/" || href[1] === "/" || href.includes("\\") || !PATH_CHARS.test(href)) return false;
  try {
    const url = new URL(href, `${ORIGIN}/chat`);
    return url.origin === ORIGIN && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

/** The longest words a link may carry, so a run of brackets is never read twice over. */
const LABEL_MAX = 200;

/**
 * The inline nodes of `src`: `{ type: "text", text }`, `{ type: "b", children }`, `{ type: "code", text }` and
 * `{ type: "a", href, children }`. `allow` says which may start here: no bold inside bold, no link inside a link. Each
 * marker's next place is looked up once and kept (`next`): every look starts further on than the one before, and a
 * marker found nowhere past a point is found nowhere past any later one, so a text of unclosed markers is read in one
 * pass.
 */
function inline(src, allow = { b: true, a: true }) {
  const out = [];
  let buf = "";
  const flush = () => {
    if (buf !== "") out.push({ type: "text", text: buf });
    buf = "";
  };
  const kept = new Map();
  const next = (marker, from) => {
    const k = kept.get(marker);
    if (k && k.from <= from && (k.at === -1 || k.at >= from)) return k.at;
    const at = src.indexOf(marker, from);
    kept.set(marker, { from, at });
    return at;
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "`") {
      const end = next("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push({ type: "code", text: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    } else if (c === "*" && src[i + 1] === "*" && allow.b) {
      const end = next("**", i + 2);
      if (end > i + 2 && src[i + 2] !== " " && src[end - 1] !== " ") {
        flush();
        out.push({ type: "b", children: inline(src.slice(i + 2, end), { b: false, a: allow.a }) });
        i = end + 2;
        continue;
      }
    } else if (c === "[" && allow.a && src[i - 1] !== "!") {
      // `![...](...)` is an image, which the subset does not draw: it stays text, as written.
      const mid = next("](", i + 1);
      const close = mid === -1 ? -1 : next(")", mid + 2);
      if (mid !== -1 && close !== -1 && mid - i - 1 <= LABEL_MAX && close - mid - 2 <= CHAT_LINK_MAX) {
        const label = src.slice(i + 1, mid);
        const href = src.slice(mid + 2, close);
        if (label !== "" && !label.includes("[") && !label.includes("]") && consolePath(href)) {
          flush();
          out.push({ type: "a", href, children: inline(label, { b: allow.b, a: false }) });
          i = close + 1;
          continue;
        }
      }
    }
    buf += c;
    i += 1;
  }
  flush();
  return out;
}

/**
 * An answer's blocks: `{ type: "p", children }`, `{ type: "ul", items }` and `{ type: "ol", items, start }` (each item
 * its inline nodes), and `{ type: "pre", text }`. A paragraph keeps its line breaks in its text. A string that is not
 * one, or is empty, has none.
 */
export function parseChatMarkdown(text) {
  if (typeof text !== "string" || text === "") return [];
  if (text.length > CHAT_MARKDOWN_MAX) return [{ type: "p", children: [{ type: "text", text }] }];
  const lines = text.split(/\r?\n/);
  const blocks = [];
  let para = [];
  const endPara = () => {
    if (para.length > 0) blocks.push({ type: "p", children: inline(para.join("\n")) });
    para = [];
  };
  let i = 0;
  // Once a scan finds no closing line after line i, none closes after any later line either: every later opening line
  // is text without a scan, so the fences are read in one pass whatever the answer holds.
  let noCloseFrom = Infinity;
  while (i < lines.length) {
    const line = lines[i];
    if (i + 1 < noCloseFrom && FENCE_OPEN.test(line)) {
      let close = -1;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (FENCE_CLOSE.test(lines[j])) {
          close = j;
          break;
        }
      }
      if (close === -1) noCloseFrom = i + 1;
      if (close !== -1) {
        endPara();
        blocks.push({ type: "pre", text: lines.slice(i + 1, close).join("\n") });
        i = close + 1;
        continue;
      }
      // An unclosed fence is no fence: its line is text, and so is every line after it (none can close it).
    }
    if (line.trim() === "") {
      endPara();
      i += 1;
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      endPara();
      const items = [];
      const re = bullet ? BULLET : NUMBERED;
      const start = numbered ? Number(numbered[1]) : null;
      while (i < lines.length) {
        const m = re.exec(lines[i]);
        if (!m) break;
        items.push(inline(bullet ? m[1] : m[2]));
        i += 1;
      }
      blocks.push(bullet ? { type: "ul", items } : { type: "ol", items, start: Number.isSafeInteger(start) && start > 0 ? start : 1 });
      continue;
    }
    para.push(line);
    i += 1;
  }
  endPara();
  return blocks;
}
