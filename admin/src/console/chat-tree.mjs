/**
 * Issue #1364: the Assistant's messages and cards as plain values, drawn twice: by the console as the page's HTML
 * (`chat-tree-html.mjs`) and by the browser bundle as elements (`treeNode`, below). One structure (`chat-view.mjs`), so what a
 * person reads after a reload is what the stream drew.
 *
 * A node is `h(tag, attributes, ...children)`; a child is a node or a text. Both renderers know the tags and the attributes of
 * the two lists here and refuse any other, a text is only ever a text, and an address is a page of this console
 * (`consolePath`) or no address at all.
 */
import { consolePath } from "./chat-markdown.mjs";

/** The longest address the console's own tree carries: New automation's form with a whole draft in it, which is longer than any link of an answer. */
export const TREE_LINK_MAX = 12 * 1024;
export const TREE_TAGS = Object.freeze(["div", "span", "p", "ul", "ol", "li", "b", "em", "small", "code", "pre", "a", "button", "svg", "use", "details", "summary", "dl", "dt", "dd", "form", "label", "select", "option", "textarea", "blockquote", "progress"]);
/** `data-chat-*` and the ones the console's own script reads (`data-asked-by`). A boolean stands alone or not at all. */
export const TREE_ATTRIBUTES = Object.freeze(["class", "href", "type", "id", "for", "name", "rows", "maxlength", "placeholder", "value", "role", "start", "title", "hidden", "disabled", "selected", "open", "max", "data-asked-by", "data-slot-here"]);
const known = (name) => TREE_ATTRIBUTES.includes(name) || /^(?:aria|data-chat)(?:-[a-z]+)+$/.test(name);

const flat = (kids) => kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false && k !== "");

export function h(tag, attributes, ...kids) {
  if (!TREE_TAGS.includes(tag)) throw new RangeError(`chat tree: no such tag ${String(tag)}`);
  const attrs = [];
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (!known(name)) throw new RangeError(`chat tree: no such attribute ${name}`);
    if (value === null || value === undefined || value === false) continue;
    if (name === "href" && !(tag === "use" ? /^#i-[a-z0-9-]+$/.test(value) : consolePath(value, TREE_LINK_MAX))) continue;
    attrs.push([name, value === true ? "" : String(value)]);
  }
  return Object.freeze({ tag, attrs: Object.freeze(attrs), kids: Object.freeze(flat(kids)) });
}

/** One of the console's own glyphs (the sprite the shell draws). */
export const glyph = (name, { small = true } = {}) => h("svg", { class: small ? "ic ic--sm" : "ic", "aria-hidden": "true" }, h("use", { href: `#i-${name}` }));

const SVG = "http://www.w3.org/2000/svg";

/** A node as an element of `doc`: `createElement`, `setAttribute` and text nodes alone, so no text is ever read as markup. */
export function treeNode(node, doc) {
  if (typeof node !== "object" || node === null) return doc.createTextNode(String(node));
  if (!TREE_TAGS.includes(node.tag)) throw new RangeError(`chat tree: no such tag ${String(node.tag)}`);
  const el = node.tag === "svg" || node.tag === "use" ? doc.createElementNS(SVG, node.tag) : doc.createElement(node.tag);
  for (const [name, value] of node.attrs) if (known(name)) el.setAttribute(name, value);
  for (const kid of node.kids) el.append(treeNode(kid, doc));
  return el;
}
