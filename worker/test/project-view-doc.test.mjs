import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PROJECT_VIEW_FILTER_VALUES, PROJECT_VIEW_LIMIT_DEFAULT, PROJECT_VIEW_LIMIT_MAX, PROJECT_VIEW_MAX_BYTES, PROJECT_VIEW_PROPOSALS_MAX, PROJECT_VIEW_SOURCES, PROJECT_VIEW_TEXT_MAX, PROJECT_VIEWS_MAX, judgeProjectView } from "../src/project-view.mjs";
import { RESIDENT_VIEWS_MAX } from "../src/resident-views.mjs";

// Issue #1328: what docs/project-views.md and the spec say of a view's sources is the validator's own table, word for word.

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const code = (words) => (words.length === 0 ? "none" : words.map((w) => `\`${w}\``).join(", "));
const tableOf = () => ["| Source | What it reads | Drawn as | Filter | Columns | Sort | Group by |", "|---|---|---|---|---|---|---|", ...Object.entries(PROJECT_VIEW_SOURCES).map(([id, s]) => `| \`${id}\` | ${s.label} | ${code(s.layouts)} | ${code(Object.keys(s.filter))} | ${code(Object.keys(s.columns))} | ${code(s.sort)} | ${code(s.groupBy)} |`)].join("\n");

for (const path of ["docs/project-views.md", "specs/interfaces.md"]) {
	test(`${path}'s table of sources is the validator's`, () => {
		const got = /<!-- sources: [^\n]*-->\n([\s\S]*?)\n?<!-- \/sources -->/.exec(read(path));
		assert.notEqual(got, null, "the table stands between its markers");
		assert.equal(got[1], tableOf());
	});
}

test("the guide's numbers are the constants, and its example is a view", () => {
	const doc = read("docs/project-views.md").replace(/\s+/g, " ");
	for (const words of [`at most ${PROJECT_VIEW_MAX_BYTES / 1024} KiB, and a project keeps at most ${PROJECT_VIEWS_MAX}`, `a list of up to ${PROJECT_VIEW_FILTER_VALUES}`, `1 to ${PROJECT_VIEW_LIMIT_MAX} (${PROJECT_VIEW_LIMIT_DEFAULT} when it is left out)`, `at most ${PROJECT_VIEW_PROPOSALS_MAX} proposals, each for 30 days`, `one line of at most ${PROJECT_VIEW_TEXT_MAX} characters`, `with up to ${RESIDENT_VIEWS_MAX} views`]) assert.ok(doc.includes(words), words);
	const example = /```json\n([\s\S]*?)```/.exec(read("docs/project-views.md"))[1];
	assert.equal(judgeProjectView(example).ok, true);
});
