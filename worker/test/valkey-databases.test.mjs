import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// `npm test` runs the files of every package side by side on one Valkey, whose 16 databases are all in use. A file that empties a
// database, or needs one empty, takes with it whatever another file keeps there, and only when the two happen to meet.

/** The databases one test takes whole, and the files that are that test. A new file shares another database and removes its own keys. */
const TAKEN_WHOLE = {
	4: ["console-run-actions.integration.test.mjs"],
	5: ["run-budget-ledger.test.mjs"],
	7: ["render-images.test.mjs"],
	8: ["console-pages-harness.mjs", "console-pages.test.mjs"],
	9: ["panel-audit-wiring.test.mjs"],
	12: ["job-actions.test.mjs"],
	13: ["console-actions.test.mjs"],
};
/** A database number as the files spell it: a URL's path, or the end of a URL made from the base. A port of the test's own is another server. */
const TAKES = /(?:pathname["']?\s*[=:]\s*|concat\()["'`]\/(\d+)["'`]|(?:(?<!127\.0\.0\.1:\$\{[^}]*)\}|\$1)\/(\d+)[`"']/g;
const EMPTIES = /\.flush(?:db|all)\(/i;
const takenBy = (source) => new Set([...source.matchAll(TAKES)].map((m) => Number(m[1] ?? m[2])));

test("a database one test file empties, or needs empty, is no other test file's", () => {
	assert.deepEqual(['{ pathname: "/9" }', 'u.pathname = "/9"', 'base.concat("/9")', "`${BASE}/9`", 'url.replace(/x/, "$1/9")'].map((s) => [...takenBy(s)]), Array(5).fill([9]), "each spelling the files use is seen");
	assert.deepEqual([...takenBy("`redis://127.0.0.1:${valkey.port}/9`")], [], "a server the test started itself is not the shared one");
	// The `*-browser.mjs` helpers are started by hand or by a browser script, one at a time, and refuse a database that is not empty.
	const files = ["admin", "worker", "receiver", "gateway", "image/runner"].map((dir) => new URL(`../../${dir}/test/`, import.meta.url))
		.flatMap((dir) => readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".mjs") && !f.endsWith("-browser.mjs") && !/(?:^|\/)(?:node_modules\/|valkey-databases\.test\.mjs$)/.test(f)).map((f) => ({ name: f.split("/").at(-1), source: readFileSync(new URL(f, dir), "utf8") })));
	assert.ok(files.length > 300, "the files were found");
	const whole = new Set(Object.values(TAKEN_WHOLE).flat());
	assert.deepEqual(files.filter((f) => EMPTIES.test(f.source) && !whole.has(f.name)).map((f) => f.name), [], "a file that empties a database is in the list above");
	assert.deepEqual(files.flatMap((f) => [...takenBy(f.source)].filter((n) => TAKEN_WHOLE[n] && !TAKEN_WHOLE[n].includes(f.name)).map((n) => `${f.name} is on ${n}`)), []);
});
