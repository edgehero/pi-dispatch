/**
 * The fleet chat's answer as elements (issue #1292), in the browser bundle: `chat-markdown.mjs`'s tree drawn with
 * `createElement`, `createTextNode` and `textContent` alone, never `innerHTML`, `insertAdjacentHTML` or `outerHTML`, so
 * no string of an answer is ever read as markup. Each node type maps to one tag of `CHAT_MARKDOWN_TAGS` (`TAG_OF`), and
 * a node of any other type is drawn as its text: no element outside that list is ever made. A link's address is checked
 * again here (`consolePath`), so a tree from anywhere but the parser still makes no link off the console.
 *
 * `doc` is the page's document, or a test's stand-in with the same two methods.
 */
import { CHAT_MARKDOWN_TAGS, consolePath, parseChatMarkdown } from "./chat-markdown.mjs";

const TAG_OF = Object.freeze({ p: "p", ul: "ul", ol: "ol", li: "li", b: "b", code: "code", pre: "pre", a: "a" });
// Each tag is one of the allowlist's, held here as the module loads.
for (const tag of Object.values(TAG_OF)) if (!CHAT_MARKDOWN_TAGS.includes(tag)) throw new Error(`${tag} is not an allowed tag`);

/** The class each element carries, the card's where it has one (`fc-ul`). */
const CLASS_OF = Object.freeze({ ul: "fc-ul", ol: "fc-ol", code: "code", pre: "fc-pre", a: "link" });

function element(doc, type) {
  const node = doc.createElement(TAG_OF[type]);
  if (CLASS_OF[type]) node.className = CLASS_OF[type];
  return node;
}

/** One inline node as a DOM node. */
function inlineNode(doc, n) {
  if (n?.type === "code") {
    const code = element(doc, "code");
    code.textContent = String(n.text ?? "");
    return code;
  }
  if (n?.type === "b" || (n?.type === "a" && consolePath(n.href))) {
    const node = element(doc, n.type);
    if (n.type === "a") node.setAttribute("href", n.href);
    for (const child of Array.isArray(n.children) ? n.children : []) node.append(inlineNode(doc, child));
    return node;
  }
  // Text, and any node this renderer does not draw (an `a` off the console among them): its words as text.
  return doc.createTextNode(textOf(n));
}

/** A node's words, as text: a text's own, else its children's joined. */
function textOf(n) {
  if (typeof n?.text === "string") return n.text;
  return (Array.isArray(n?.children) ? n.children : []).map(textOf).join("");
}

/** A tree of blocks (`parseChatMarkdown`) as DOM nodes, in order. */
export function markdownNodes(blocks, doc) {
  const out = [];
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (block?.type === "pre") {
      const pre = element(doc, "pre");
      pre.textContent = String(block.text ?? "");
      out.push(pre);
    } else if (block?.type === "ul" || block?.type === "ol") {
      const list = element(doc, block.type);
      if (block.type === "ol" && Number.isSafeInteger(block.start) && block.start > 1) list.setAttribute("start", String(block.start));
      for (const item of Array.isArray(block.items) ? block.items : []) {
        const li = element(doc, "li");
        for (const n of Array.isArray(item) ? item : []) li.append(inlineNode(doc, n));
        list.append(li);
      }
      out.push(list);
    } else {
      const p = element(doc, "p");
      for (const n of Array.isArray(block?.children) ? block.children : []) p.append(inlineNode(doc, n));
      out.push(p);
    }
  }
  return out;
}

/** The fleet chat's words as DOM nodes: parsed (`parseChatMarkdown`), then drawn (`markdownNodes`). */
export function answerNodes(text, doc) {
  return markdownNodes(parseChatMarkdown(text), doc);
}
