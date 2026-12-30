import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

// Issue #1772: a page of who may change nothing leads to a value and never to its form, which is empty for them.

const FOLDERS = ["./fixtures/console/", "./fixtures/console/panels/"].map((path) => new URL(path, import.meta.url));

test("no stored page of a viewer, or of a console that only reads, links to the form of a setting", () => {
  let read = 0;
  const wrong = [];
  for (const folder of FOLDERS) for (const name of readdirSync(folder)) {
    const viewer = name.endsWith(".viewer.html");
    if (!viewer && !/read-?only/.test(name)) continue;
    read += 1;
    for (const [, href] of readFileSync(new URL(name, folder), "utf8").matchAll(viewer ? /href="([^"]*[?&;]change=[^"]*)"/g : /href="([^"]*\/settings\/defaults\?(?:[^"]*[&;])?change=[^"]*)"/g)) wrong.push(`${name}: ${href}`);
  }
  assert.ok(read > 100, `the stored pages are where this looks: ${read}`);
  assert.deepEqual(wrong, []);
});
