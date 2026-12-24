/**
 * Issue #1364: the Assistant's tree (`chat-tree.mjs`) as the console's HTML. A tag and an attribute's name are the two lists' own,
 * checked before either is written; every value and every text goes through `html`, which escapes it.
 */
import { html, linesOf } from "./html.mjs";
import { TREE_ATTRIBUTES, TREE_TAGS } from "./chat-tree.mjs";

/** Each name of the lists as a fragment, made once from the lists alone: `html` is given these fixed strings and no other. */
const OPEN = new Map(TREE_TAGS.map((tag) => [tag, html([`<${tag}`])]));
const CLOSE = new Map(TREE_TAGS.map((tag) => [tag, html([`</${tag}>`])]));
const NAME = new Map(TREE_ATTRIBUTES.map((name) => [name, html([` ${name}`])]));
const nameOf = (name) => {
  if (NAME.has(name)) return NAME.get(name);
  if (!/^(?:aria|data-chat)(?:-[a-z]+)+$/.test(name)) throw new RangeError(`chat tree: no such attribute ${name}`);
  NAME.set(name, html([` ${name}`]));
  return NAME.get(name);
};

export function treeHtml(node) {
  if (node === null || node === undefined) return null;
  // A text's line breaks are kept, as the browser keeps them: `html` would make each a space.
  if (typeof node !== "object") return html`${linesOf(String(node))}`;
  if (Array.isArray(node)) return node.map(treeHtml);
  if (!OPEN.has(node.tag)) throw new RangeError(`chat tree: no such tag ${String(node.tag)}`);
  const attrs = node.attrs.map(([name, value]) => (value === "" ? nameOf(name) : html`${nameOf(name)}="${value}"`));
  const kids = node.kids.map(treeHtml);
  return html`${OPEN.get(node.tag)}${attrs}>${kids}${CLOSE.get(node.tag)}`;
}
