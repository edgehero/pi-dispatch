import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generatedBoardAssets } from "../../.github/scripts/board-assets.mjs";
import { STATIC_ASSETS } from "../src/console/static-assets.mjs";
import { BOARD_SCRIPT } from "../src/console/board-assets.generated.mjs";

// Issue #1294: the roadmap board's drag is SortableJS, vendored as the timeline's library is: an exact pin, a generated
// file that a fresh build of the pinned package and board-client.mjs reproduces byte for byte, its licence in the bytes,
// and served from the console's own static files, never a CDN.

test("the served board script is reproducible from the pinned SortableJS and board-client.mjs, its licence with it", async () => {
  assert.equal(readFileSync(new URL("../src/console/board-assets.generated.mjs", import.meta.url), "utf8"), await generatedBoardAssets());
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
  assert.equal(pkg.devDependencies.sortablejs, "1.15.7", "an exact pin, never a range");
  assert.match(BOARD_SCRIPT, /\/\*! sortablejs 1\.15\.7\nMIT License/);
  assert.match(BOARD_SCRIPT, /window\.piDispatchBoard=/);
  assert.match(BOARD_SCRIPT, /window\.piDispatchTimelineRows=/, "and a project's timeline rows' drag (#1363)");
});

test("the board script is a static file of the console's own, and nothing in it writes a style element or eval", () => {
  const asset = STATIC_ASSETS["/static/board.js"];
  assert.ok(asset, "served at /static/board.js");
  assert.equal(asset.mime, "text/javascript; charset=utf-8");
  assert.equal(asset.body.toString("utf8"), BOARD_SCRIPT);
  for (const bad of [/createElement\(["']style["']\)/, /\beval\(/, /new Function\(/, /setAttribute\(["']style["']/]) assert.doesNotMatch(BOARD_SCRIPT, bad);
});

test("what starts no drag is a list SortableJS can split at its commas, and holds back no item's own link", () => {
  const source = readFileSync(new URL("../src/console/board-client.mjs", import.meta.url), "utf8");
  const parts = /const NOT_A_HANDLE = "([^"]+)";/.exec(source)[1].split(",").map((part) => part.trim());
  // A selector cut in two is closed by the browser where it ends: `a:not(.rg-i` holds back every other link, a list's tasks with it.
  for (const part of parts) assert.equal(part.split("(").length, part.split(")").length, `${part} is a whole selector`);
  assert.ok(parts.includes("a:not(.rg-i):not(.ll-i)"), "an item of a roadmap and one of a list are dragged by their links");
});
