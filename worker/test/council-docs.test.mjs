// Issue #1240: the council's closed words where a page, a spec or another module writes them out by hand, each against its list.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { COUNCIL_CLASSABLE, COUNCIL_FILE_MISSING } from "../src/council-record.mjs";
import { COUNCIL_CONDITIONS, COUNCIL_OUTCOMES } from "../src/council-count.mjs";
import { COUNCIL_REASONS } from "../src/council-runtime.mjs";
import { COUNCIL_FIELDS, COUNCIL_MANDATE_CLASSES, COUNCIL_MANDATE_GATES, COUNCIL_MODES } from "../src/council-settings.mjs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
/** One entry of a spec, its heading to the next. */
const entry = (path, id) => { const text = read(path); const from = text.indexOf(`## ${id}\n`); assert.ok(from > 0, id); return text.slice(from, text.indexOf("\n## ", from + 5)); };
const words = (text) => [...text.matchAll(/`([a-z-]+)`/g)].map((m) => m[1]);
const sorted = (list) => [...list].sort();
const page = read("docs/council.md");
/** The first column of the page's table that `head` opens. */
const firstColumn = (head) => page.slice(page.indexOf(head)).split("\n\n")[0].split("\n").slice(2).map((row) => /^\| `([^`]+)` \|/.exec(row)[1]);

test("the page names every field of a council, every mode, every class and gate a mandate takes, and every outcome this release gives", () => {
	assert.deepEqual(sorted(firstColumn("| Field |")), sorted(COUNCIL_FIELDS));
	const mode = page.split("\n").find((line) => line.startsWith("| `mode` |"));
	assert.deepEqual(sorted(words(mode).filter((w) => w !== "mode" && w !== "decide")), sorted(COUNCIL_MODES));
	const mandate = page.slice(page.indexOf("`mandate.classes` may name"), page.indexOf("It may never name"));
	assert.deepEqual(sorted(words(mandate)), sorted(COUNCIL_MANDATE_CLASSES));
	assert.deepEqual(words(/`mandate\.gates` may name ([^,]+),/.exec(page)[1]), [...COUNCIL_MANDATE_GATES]);
	assert.deepEqual(sorted(firstColumn("| Outcome |")), sorted(COUNCIL_OUTCOMES.filter((word) => word !== "settled")));
	const count = page.slice(page.indexOf("A council's answer counts only when"), page.indexOf("The record says which of these"));
	assert.equal(count.match(/^\d\. /gm).length, COUNCIL_CONDITIONS.length, "one numbered line a condition");
});

test("the requirement and the record's contract list the same words, in the order the code gives them", () => {
	const requirement = entry("specs/requirements.md", "REQ-PROJECT-COUNCIL");
	const said = requirement.slice(requirement.indexOf("in one fixed order:"), requirement.indexOf("- **The floor is code.**"));
	assert.deepEqual(words(said), [...COUNCIL_OUTCOMES]);
	const record = entry("specs/interfaces.md", "INT-COUNCIL-RECORD");
	const classed = record.slice(record.indexOf("whether the request could be classed:"), record.indexOf("`decisions` there is what"));
	assert.deepEqual(words(classed), [...COUNCIL_CLASSABLE]);
	assert.deepEqual(words(/why one is `missing`: ([^;]+);/.exec(record.replace(/\s+/g, " "))[1]), [...COUNCIL_FILE_MISSING]);
});

test("the upgrade page and the job's contract name every reason a council's job gives", () => {
	const row = read("docs/upgrading.md").split("\n").find((line) => line.startsWith("| Run records | NEW `council: { id }`"));
	const beside = ["council-refused", "council-over-cap", "job-image-council-unsupported"];
	const all = [...COUNCIL_REASONS, ...beside];
	const given = words(row).filter((w) => /^(?:council-|job-image-council-)/.test(w));
	assert.deepEqual(sorted(given), sorted(all));
	assert.equal(all.length, 12, "and the row says twelve");
	assert.ok(row.includes("twelve reasons"));
	const job = entry("specs/interfaces.md", "INT-COUNCIL-JOB");
	const ends = job.slice(job.indexOf("Ends before any spend:"), job.indexOf("A triggers file or a record of a later release"));
	assert.deepEqual(sorted(words(ends)), sorted(COUNCIL_REASONS));
});
