import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BUILTIN_STARTERS_DIR, readStarterFolder, starterFilesDigestOf, starterFilesOf } from "@edgehero/pi-dispatch/starter-format";
import { STARTER_V1_FILES } from "../src/starter-v1-files.mjs";

// Issue #1324: the built-in starters' files as 5.6.0 shipped them, which every built-in version 1 ledger was written from.
// The record is frozen. A release that changes a built-in starter adds its name here, and the record stays as it is.
// #1264 changed what each one's README says of MCP servers that take only an OAuth sign-in.
const CHANGED_SINCE_5_6_0 = Object.freeze(["dev-light", "dev-team", "docs", "founder-weekly", "maintenance", "marketing", "research", "sales", "support"]);

test("the frozen record is 5.6.0's copy: dev-light as the 5.6.0 deployment the tests keep holds it (#1324)", () => {
  const dir = new URL("./fixtures/starters/ledger-5.6.0/starters/dev-light/", import.meta.url).pathname;
  const got = readStarterFolder(dir, { applied: true });
  assert.ok(got.files, got.refused);
  assert.deepEqual(STARTER_V1_FILES["dev-light"].files, starterFilesOf(got.files));
  assert.equal(STARTER_V1_FILES["dev-light"].filesDigest, starterFilesDigestOf(got.files));
});

test("the frozen record names every built-in starter, and is this release's copy of each no release has changed since 5.6.0 (#1324)", () => {
  const names = fs.readdirSync(BUILTIN_STARTERS_DIR).filter((n) => fs.statSync(join(BUILTIN_STARTERS_DIR, n)).isDirectory()).sort();
  assert.deepEqual(Object.keys(STARTER_V1_FILES).sort(), names.filter((n) => Object.hasOwn(STARTER_V1_FILES, n)));
  assert.equal(Object.keys(STARTER_V1_FILES).length, 9, "the nine 5.6.0 shipped; a starter added since has no version 1 ledger");
  for (const name of Object.keys(STARTER_V1_FILES)) {
    const record = STARTER_V1_FILES[name];
    assert.equal(record.filesDigest, starterFilesDigestOf(record.files.map((f) => ({ path: f.path, sha256: f.sha256 }))), `${name}: its digest is over its own list`);
    if (CHANGED_SINCE_5_6_0.includes(name)) continue;
    const got = readStarterFolder(join(BUILTIN_STARTERS_DIR, name));
    assert.ok(got.files, got.refused);
    assert.deepEqual(record.files, starterFilesOf(got.files), `${name} changed since 5.6.0: add it to CHANGED_SINCE_5_6_0, and leave the record as it is`);
  }
});

test("the frozen record cannot be changed at run time (#1324)", () => {
  assert.ok(Object.isFrozen(STARTER_V1_FILES));
  for (const record of Object.values(STARTER_V1_FILES)) assert.ok(Object.isFrozen(record) && Object.isFrozen(record.files));
});
