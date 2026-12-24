/**
 * Issue #1364: a message of the Assistant drawn as the console's page draws it (`chat-tree-html.mjs`) and as the browser bundle does
 * (`treeNode`), from the one structure both read (`chat-view.mjs`). `drawBoth` holds the two equal and answers the markup.
 */
import assert from "node:assert/strict";
import { treeHtml } from "../../src/console/chat-tree-html.mjs";
import { treeNode } from "../../src/console/chat-tree.mjs";
import { messageTree } from "../../src/console/chat-view.mjs";
import { parseDocument } from "./script-dom.mjs";

const EMPTY = "<!doctype html><html><head></head><body><div id=\"out\"></div></body></html>";

/** A document whose elements refuse every way of writing markup, and which records each tag it makes. */
export function guardedDoc() {
  const doc = parseDocument(EMPTY);
  const made = [];
  for (const maker of ["createElement", "createElementNS"]) {
    const make = doc[maker].bind(doc);
    doc[maker] = (...args) => {
      made.push(String(args.at(-1)).toLowerCase());
      const el = make(...args);
      for (const prop of ["innerHTML", "outerHTML"]) Object.defineProperty(el, prop, { configurable: true, set() { throw new Error(`${prop} was written`); }, get() { throw new Error(`${prop} was read`); } });
      el.insertAdjacentHTML = () => { throw new Error("insertAdjacentHTML was called"); };
      return el;
    };
  }
  return { doc, made };
}

/** The bundle's elements of `trees`, written out by the test's own document, never by the renderer. */
export function bundleDraws(trees) {
  const { doc, made } = guardedDoc();
  const box = parseDocument(EMPTY).getElementById("out");
  for (const tree of [trees].flat(Infinity)) if (tree !== null && tree !== undefined) box.append(treeNode(tree, doc));
  return { markup: box.innerHTML, made, text: box.textContent };
}

/** The two serializers differ in how they write a quote inside a text and an empty attribute; the element is the same. */
const alike = (markup) => markup.replace(/=""/g, "").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'");

/** `trees` as the page draws them, once the bundle is seen to draw the same. */
export function drawBoth(trees, why = "the page and the bundle draw the same") {
  const page = [trees].flat(Infinity).filter((t) => t !== null && t !== undefined).map((t) => String(treeHtml(t))).join("");
  assert.equal(alike(page), alike(bundleDraws(trees).markup), why);
  return page;
}

export const drawMessage = (message, ctx = {}) => drawBoth([messageTree(message, ctx)]);
