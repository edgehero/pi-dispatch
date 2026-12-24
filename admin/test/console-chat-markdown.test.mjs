import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CHAT_MARKDOWN_MAX, CHAT_MARKDOWN_TAGS, consolePath, parseChatMarkdown } from "../src/console/chat-markdown.mjs";
import { wordsTree } from "../src/console/chat-view.mjs";
import { bundleDraws, drawBoth, drawMessage } from "./helpers/chat-draw.mjs";

// Issue #1292: the Assistant's answers in a small, safe markdown subset. The parser is pure (no DOM); its blocks become one
// tree (`wordsTree`), which the bundle draws with createElement and text nodes and the page with the console's escaping `html`
// tag, so both make the same elements, none outside the allowlist; an injection stays text.

/** The bundle's drawing of `text`: its markup, the tags it made and its words. */
const drawn = (text) => bundleDraws(wordsTree(text));

const INJECTIONS = Object.freeze([
  "<img src=x onerror=alert(1)>",
  "<script>alert(1)</script>",
  "[x](javascript:alert(1))",
  "[x](JavaScript:alert(1))",
  "[x](//evil.example)",
  "[x](/\\evil.example)",
  "[x](https://evil.example/path)",
  "[x](data:text/html,<b>x</b>)",
  "[x](/ok onclick=alert(1))",
  "[x]( /ok)",
  "[<img src=x onerror=alert(1)>](/parked)",
  "**<img src=x onerror=alert(1)>**",
  "`<img src=x onerror=alert(1)>`",
  "```\n<script>alert(1)</script>\n```",
  "![x](/static/x.png)",
  "<a href=\"javascript:alert(1)\">x</a>",
  "&lt;b&gt;not bold&lt;/b&gt;",
]);

test("the subset: bold, bullet and numbered lists, inline code, fenced code, and links to console paths, each a plain value", () => {
  assert.deepEqual(parseChatMarkdown("Two things:\n- **gh-2f6a** waits on [Parked](/parked).\n- `labeler` stopped\n\n3. three\n4. four\n\n```js\nconst a = 1;\n```"), [
    { type: "p", children: [{ type: "text", text: "Two things:" }] },
    { type: "ul", items: [[{ type: "b", children: [{ type: "text", text: "gh-2f6a" }] }, { type: "text", text: " waits on " }, { type: "a", href: "/parked", children: [{ type: "text", text: "Parked" }] }, { type: "text", text: "." }], [{ type: "code", text: "labeler" }, { type: "text", text: " stopped" }]] },
    { type: "ol", items: [[{ type: "text", text: "three" }], [{ type: "text", text: "four" }]], start: 3 },
    { type: "pre", text: "const a = 1;" },
  ]);
  assert.deepEqual(parseChatMarkdown("one\ntwo"), [{ type: "p", children: [{ type: "text", text: "one\ntwo" }] }], "a paragraph keeps its line breaks");
  assert.deepEqual(parseChatMarkdown("* a\n* b"), [{ type: "ul", items: [[{ type: "text", text: "a" }], [{ type: "text", text: "b" }]] }]);
  assert.deepEqual(parseChatMarkdown("[**Runs**](/runs?outcome=failed#top)")[0].children, [{ type: "a", href: "/runs?outcome=failed#top", children: [{ type: "b", children: [{ type: "text", text: "Runs" }] }] }], "bold inside a link");
  assert.deepEqual(parseChatMarkdown(""), []);
  assert.deepEqual(parseChatMarkdown(null), []);
  assert.deepEqual(CHAT_MARKDOWN_TAGS, ["p", "ul", "ol", "li", "b", "code", "pre", "a"]);
});

test("everything else stays text, as written: headings, quotes, images, raw HTML, links off the console, unclosed and nested markers", () => {
  const textOf = (src) => parseChatMarkdown(src).flatMap((b) => (b.type === "p" ? b.children : [])).map((n) => (n.type === "text" ? n.text : `<${n.type}>`)).join("");
  for (const src of ["# Heading", "> a quote", "![x](/static/x.png)", "<b>raw</b>", "[x](javascript:alert(1))", "[x](//evil.example)", "[x](https://evil.example)", "**open", "`open", "[open](/parked", "a ** b ** c", "** spaced**", "````", "```\nnever closed"]) {
    assert.equal(textOf(src), src, `${JSON.stringify(src)} stays text`);
  }
  // Bold inside bold is not bold: the inner markers stay as written.
  const nested = parseChatMarkdown("**a **b** c**")[0].children;
  assert.ok(nested.every((n) => n.type !== "b" || n.children.every((c) => c.type !== "b")), JSON.stringify(nested));
  // A link inside a link's words is not a link.
  const inner = parseChatMarkdown("[[x](/a)](/b)")[0].children;
  assert.ok(!inner.some((n) => n.type === "a" && n.children.some((c) => c.type === "a")), JSON.stringify(inner));
  // An unclosed fence: its line and every line after it are text.
  assert.deepEqual(parseChatMarkdown("```\n<b>x</b>"), [{ type: "p", children: [{ type: "text", text: "```\n<b>x</b>" }] }]);
});

test("a link's address is a console path: one slash and no second, no backslash, no scheme, no space or control character", () => {
  for (const ok of ["/", "/parked", "/runs?id=gh-2f6a", "/automation/residents/fleet-chat", "/runs#top", "/%2F%2Fevil.example"]) assert.equal(consolePath(ok), true, ok);
  for (const bad of ["", "parked", "//evil.example", "///evil.example", "/\\evil.example", "\\\\evil.example", "javascript:alert(1)", "JAVASCRIPT:alert(1)", " /parked", "/park ed", "/\t/evil.example", "/\n/evil.example", "https://evil.example", "http:/evil.example", "data:text/html,x", "/a\"b", "/a<b", `/${"a".repeat(300)}`, null, 7]) {
    assert.equal(consolePath(bad), false, JSON.stringify(bad));
  }
});

test("every injection stays text in both renderers, and no element outside the allowlist is ever made", () => {
  for (const src of INJECTIONS) {
    const { markup, made, text } = drawn(src);
    for (const tag of made) assert.ok(CHAT_MARKDOWN_TAGS.includes(tag), `${JSON.stringify(src)} made <${tag}>`);
    assert.doesNotMatch(markup, /<(?:img|script|iframe|svg|style|object|embed|form|input)\b/i, `${JSON.stringify(src)}: ${markup}`);
    assert.doesNotMatch(markup, /<[a-z][^>]*\son[a-z]+=/i, `${JSON.stringify(src)}: no handler attribute: ${markup}`);
    assert.doesNotMatch(markup, /<[a-z][^>]*\s(?:src|style|srcdoc)=/i, `${JSON.stringify(src)}: no source or style attribute: ${markup}`);
    for (const href of markup.matchAll(/<a [^>]*href="([^"]*)"/g)) assert.equal(consolePath(href[1].replace(/&amp;/g, "&")), true, `${JSON.stringify(src)}: every link is a console path: ${markup}`);
    drawBoth(wordsTree(src), `${JSON.stringify(src)}: the page and the bundle draw the same`);
    // Its words are all there, as text or as a console link's address (a fence's own backticks aside).
    const said = `${text} ${[...markup.matchAll(/href="([^"]*)"/g)].map((m) => m[1]).join(" ")}`;
    for (const word of src.replace(/```/g, "").match(/[A-Za-z]{4,}/g) ?? []) assert.ok(said.includes(word), `${JSON.stringify(src)} keeps ${word}: ${said}`);
  }
});

test("the page keeps an answer's line breaks as the bundle does: a code block's lines and a paragraph's (the console's tag makes a written newline a space)", () => {
  const src = "Run:\n```\nnpm ci\nnpm test\n```\nline one\nline two <b>x</b>";
  const { markup } = drawn(src);
  assert.match(markup, /<pre class="as-pre">npm ci\nnpm test<\/pre>/);
  assert.equal(drawBoth(wordsTree(src)), markup);
});

test("a person's message and the thought keep their line breaks, and are never read as markdown", () => {
  assert.match(drawMessage({ id: "m1", role: "user", parts: [{ type: "text", text: "first\nsecond **x**" }] }), /<p>first\nsecond \*\*x\*\*<\/p>/);
  const thought = drawMessage({ id: "m2", role: "assistant", parts: [{ type: "reasoning", text: "a\nb **x**" }, { type: "text", text: "ok" }] });
  assert.match(thought, /<summary>Thought<\/summary><p>a\nb \*\*x\*\*<\/p>/);
});

test("the bundle and the page draw a real answer alike, with the card's classes", () => {
  const src = "Two things:\n- **gh-2f6a** waits on [Parked](/parked).\n- `labeler` stopped\n\n2. second\n\n```\nnpm test\n```";
  const { markup } = drawn(src);
  assert.equal(markup, '<p>Two things:</p><ul class="as-ul"><li><b>gh-2f6a</b> waits on <a class="link" href="/parked">Parked</a>.</li><li><code class="code">labeler</code> stopped</li></ul><ol class="as-ul" start="2"><li>second</li></ol><pre class="as-pre">npm test</pre>');
  assert.equal(drawBoth(wordsTree(src)), markup);
});

test("bounded: a text of unclosed markers is read in one pass, and an answer past the bound is one paragraph of text", () => {
  for (const src of ["[".repeat(60_000) + "](" + "x".repeat(4000), "`".repeat(60_000), "**a ".repeat(15_000), "[a](".repeat(15_000)]) {
    const began = process.hrtime.bigint();
    parseChatMarkdown(src);
    const ms = Number(process.hrtime.bigint() - began) / 1e6;
    assert.ok(ms < 500, `${src.slice(0, 8)}... took ${ms} ms`);
  }
  const long = `**${"a".repeat(CHAT_MARKDOWN_MAX)}**`;
  assert.deepEqual(parseChatMarkdown(long), [{ type: "p", children: [{ type: "text", text: long }] }]);
  // Lines that each open a fence and none that closes one: a scan per line from each would be quadratic (about 760 ms
  // at the bound); one pass is a few.
  const fences = "```a\n".repeat(Math.floor((CHAT_MARKDOWN_MAX - 1) / 5));
  const began = process.hrtime.bigint();
  const read = parseChatMarkdown(fences);
  const ms = Number(process.hrtime.bigint() - began) / 1e6;
  assert.ok(ms < 150, `unclosed fences took ${ms} ms`);
  assert.ok(read.every((b) => b.type === "p"), "an unclosed fence is text");
});

test("the renderers write no markup: no innerHTML, insertAdjacentHTML or outerHTML in the chat's browser code", () => {
  const code = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const path of ["../src/console/chat-markdown.mjs", "../src/console/chat-tree.mjs", "../src/console/chat-view.mjs", "../src/console/chat-client.mjs"]) {
    assert.doesNotMatch(code(path), /innerHTML|insertAdjacentHTML|outerHTML|document\.write|DOMParser|createContextualFragment/, path);
  }
  for (const path of ["../src/console/chat-markdown.mjs", "../src/console/chat-view.mjs"]) assert.doesNotMatch(code(path), /\bdocument\.|\bwindow\.|createElement/, `${path} touches no DOM`);
});
