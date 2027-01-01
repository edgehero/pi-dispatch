// Issue #1851: a key that stands twice in a package file loses its first value without a word, and no parser says so.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findDuplicateKey } from "../src/json-duplicates.mjs";

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

test("no package file of this repository names a key twice", () => {
	const files = execFileSync("git", ["ls-files", "package.json", "*/package.json"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
	assert.ok(files.includes("package.json") && files.includes("worker/package.json"), files.join(" "));
	for (const file of files) assert.equal(findDuplicateKey(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8")) ?? null, null, file);
	assert.notEqual(findDuplicateKey('{"exports":{"./a":"./x","./a":"./x"}}') ?? null, null, "one that does is seen");
});
