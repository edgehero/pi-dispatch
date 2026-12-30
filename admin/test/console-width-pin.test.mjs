import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// A workflow downloads the pinned Chrome from what this command prints, so it prints the address and nothing else. A helper of the drawings that starts the test runner once put a line of its own before it.
test("the width check's --check-pin prints the pinned Chrome's address alone, for each platform", () => {
  const script = fileURLToPath(new URL("../../.github/scripts/console-width-check.mjs", import.meta.url));
  const pin = JSON.parse(readFileSync(new URL("../../.github/chrome-for-testing.json", import.meta.url), "utf8"));
  const { NODE_TEST_CONTEXT: _runner, ...env } = process.env;
  for (const platform of ["linux64", "mac-arm64"]) assert.equal(execFileSync(process.execPath, [script, "--check-pin", "--platform", platform], { encoding: "utf8", env }), `${pin.downloads[platform].url}\n`, platform);
});
