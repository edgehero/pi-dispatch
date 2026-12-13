import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cssBlocks } from "../src/console/page-css.mjs";
import { PULSE_CSS_SHA256 } from "../src/console/pulse-css.mjs";
import { PULSE_TOKENS_SHA256, tokenCss } from "../src/console/pulse-tokens.mjs";

// The design system lives in this repository since #737's design moved in (design/system), and the console still does
// not read it at runtime: it pastes the design's tokens.json and components/bundle.css, each pinned by its sha256
// (`console-stylesheet.test.mjs`, DES-OPERATOR-CONSOLE "The visual system"). Before the move the two sides could drift
// unseen, because only one of them was here. This holds them together.
//
// The tokens are one file, so they must be equal. The stylesheet may run AHEAD of the paste, because a change to the
// look lands in the design first and a console pull request pastes it after measuring it on the console's own pages.
// So it is either the pasted file or EXACTLY the version recorded below as waiting. A third version fails here: paste
// it, or record it as waiting and say what it changes. When the console pastes the waiting version, its hash becomes
// PULSE_CSS_SHA256 and this constant goes back to null.

/**
 * The design's bundle.css waiting to be pasted, or null when the paste is current. Waiting: the rules of a task's pages
 * and of New task (#1357, #1358), moved from the Work cards' page style, with what their cards needed beside them (a
 * card's content never wider than the card, a fact's value right under its label, a switch that keeps its size and its
 * place, a long Confirm that wraps on a phone), and the note under a step (#1355). The console pastes it with the run
 * page's notes.
 */
const DESIGN_CSS_WAITING_SHA256 = "63ae6ed1ad49973a1053b702738a7ac6e799fa9e5dd127badfb775f2a36cc38a";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const designFile = (path) => readFileSync(new URL(`../../design/system/${path}`, import.meta.url));

test("the design's tokens.json is the file the console pasted, byte for byte", () => {
  assert.equal(sha256(designFile("tokens.json")), PULSE_TOKENS_SHA256);
});

test("the design's bundle.css is the pasted stylesheet, or exactly the version recorded as waiting to be pasted", () => {
  const got = sha256(designFile("components/bundle.css"));
  const known = [PULSE_CSS_SHA256, DESIGN_CSS_WAITING_SHA256].filter(Boolean);
  assert.ok(known.includes(got), `design/system/components/bundle.css is ${got}: paste it into pulse-css.mjs, or record it in this file as waiting`);
});

test("a recorded waiting version is not the pasted one (when they match, the constant goes back to null)", () => {
  assert.notEqual(DESIGN_CSS_WAITING_SHA256, PULSE_CSS_SHA256);
});

// A version waiting to be pasted must be one that CAN be pasted: pulse-css.mjs holds it in a template literal, and the
// console's stylesheet tests hold the pasted text to the rules below. Checked here on the design's own file, so a design
// pull request that breaks one fails in its own build and not in the console pull request that pastes it.
test("the design's bundle.css can be pasted: no byte a template literal or the console refuses, every block read, the tone set its only declarations", () => {
  const css = designFile("components/bundle.css").toString("utf8");
  for (const needle of ["`", "${", "\\", "<", "url(", "@import", "@font-face"]) assert.ok(!css.includes(needle), `no ${needle}`);
  assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(css), "no control byte");
  const blocks = cssBlocks(css);
  assert.ok(blocks.length > 100, "cssBlocks reads it whole");
  const declared = new Set([...css.matchAll(/(?:^|[{;\s])(--[\w-]+)\s*:/g)].map((m) => m[1]));
  assert.deepEqual([...declared].sort(), ["--on-tone", "--tone", "--tone-ink", "--tone-tint"], "it declares the tone set and nothing else");
  const tokens = new Set([...tokenCss().matchAll(/(?:^|[{;\s])(--[\w-]+)\s*:/g)].map((m) => m[1]));
  for (const [, name] of css.matchAll(/var\(\s*(--[\w-]+)/g)) assert.ok(tokens.has(name) || declared.has(name), `it reads ${name}, which is a token`);
  assert.doesNotMatch(css, /data-theme-toggle|\[hidden\]/, "the theme button's hidden state is the shell's");
});
