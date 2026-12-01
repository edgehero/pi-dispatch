import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { FORGE_KINDS } from "../src/forges.mjs";
import { RESIDENT_PAGE_BLOCKS, RESIDENT_PAGE_CAPS, RESIDENT_PAGE_FORGES, RESIDENT_PAGE_MAX_BYTES, RESIDENT_PAGE_REFUSALS, RESIDENT_PAGE_TONES, judgeResidentPage, residentPageCounts, residentPageItemOf } from "../src/resident-page.mjs";

// A resident's living page (issue #1164): page.json judged against the format, version 1, every rule refusing the whole
// page, a question block named apart, the strings cleaned of the resident's secrets, and the design's example taken.

const KEY = "sk-or-test-0123456789abcdef";
const PAGE = Object.freeze({
	version: 1,
	updatedAt: "2026-11-30T09:00:00Z",
	tone: "ok",
	summary: "Sorted 18 issues today.",
	blocks: [
		{ type: "numbers", items: [{ label: "Sorted today", value: 18 }, { label: "Waiting", value: 1, tone: "attention" }] },
		{ type: "table", title: "Latest", columns: ["Issue", "As", "When", "State", "Count"], rows: [[{ item: "github:acme/api#145" }, "bug", { time: "2026-11-30T08:59:00Z" }, { status: "ok", text: "taken" }, 3], [{ job: "gh-03a9" }, "fix", { time: "2026-11-30T08:00:00Z" }, { status: "idle" }, -1]] },
		{ type: "list", title: "How it sorts", items: ["A stack trace makes a bug."] },
		{ type: "text", text: "Two paragraphs.\nThe second one." },
	],
});
const judge = (page, opts) => judgeResidentPage(Buffer.from(typeof page === "string" ? page : JSON.stringify(page)), opts);
const withBlock = (block) => ({ ...PAGE, blocks: [block] });
const refuses = (page, reason, why) => assert.deepEqual(judge(page), { refused: reason }, why ?? JSON.stringify(page).slice(0, 120));

test("a page in the format is taken, frozen, with its head: tone, summary, its own time and the counts per kind (#1164)", () => {
	const got = judge(PAGE);
	assert.deepEqual(got.page, PAGE);
	assert.ok(Object.isFrozen(got.page) && Object.isFrozen(got.page.blocks[1].rows[0]));
	assert.deepEqual(got.head, { tone: "ok", summary: "Sorted 18 issues today.", updatedAt: "2026-11-30T09:00:00Z", counts: { blocks: 4, numbers: 1, tables: 1, rows: 2, lists: 1, texts: 1 } });
	assert.deepEqual(residentPageCounts({ blocks: [] }), { blocks: 0, numbers: 0, tables: 0, rows: 0, lists: 0, texts: 0 });
	assert.deepEqual([...RESIDENT_PAGE_TONES], ["ok", "attention", "failed", "idle"]);
	assert.deepEqual([...RESIDENT_PAGE_BLOCKS], ["numbers", "table", "list", "text"]);
	assert.deepEqual([...RESIDENT_PAGE_REFUSALS], ["page-too-big", "page-invalid", "page-question-unsupported"]);
	assert.equal(RESIDENT_PAGE_MAX_BYTES, 65536);
	assert.deepEqual(RESIDENT_PAGE_FORGES, FORGE_KINDS, "an item names one of the forges the worker runs jobs on");
});

test("the file: at most 64 KiB (page-too-big), valid UTF-8 JSON of one object, else page-invalid (#1164)", () => {
	const filler = "x".repeat(1900);
	const big = { ...PAGE, blocks: Array.from({ length: 20 }, () => ({ type: "list", title: "t", items: Array(2).fill(filler) })) };
	assert.ok(JSON.stringify(big).length > RESIDENT_PAGE_MAX_BYTES, "the premise");
	refuses(big, "page-too-big");
	assert.deepEqual(judgeResidentPage(Buffer.alloc(RESIDENT_PAGE_MAX_BYTES + 1, 0x20)), { refused: "page-too-big" });
	refuses("{ not json", "page-invalid");
	refuses("[]", "page-invalid");
	refuses("null", "page-invalid");
	assert.deepEqual(judgeResidentPage(Buffer.from([0x7b, 0xff, 0x7d])), { refused: "page-invalid" }, "not UTF-8");
	assert.deepEqual(judgeResidentPage("{}"), { refused: "page-invalid" }, "bytes only");
});

test("the top level: exactly version 1, a UTC time to the second, a tone, one line of at most 200 characters, at most 20 blocks (#1164)", () => {
	for (const [over, why] of [
		[{ version: 2 }, "a newer version"],
		[{ version: "1" }, "a string version"],
		[{ updatedAt: "2026-11-30T09:00:00.000Z" }, "fractional seconds"],
		[{ updatedAt: "2026-11-30T09:00:00+00:00" }, "an offset, not Z"],
		[{ updatedAt: "2026-02-30T09:00:00Z" }, "a date that does not exist"],
		[{ tone: "warning" }, "a tone outside the four"],
		[{ summary: "one\ntwo" }, "a summary of two lines"],
		[{ summary: "x".repeat(201) }, "201 characters"],
		[{ summary: 7 }, "not a string"],
		[{ blocks: Array(21).fill({ type: "text", text: "x" }) }, "21 blocks"],
		[{ blocks: {} }, "blocks not a list"],
		[{ extra: true }, "a field the page does not hold"],
	]) refuses({ ...PAGE, ...over }, "page-invalid", why);
	const { summary, ...noSummary } = PAGE;
	refuses(noSummary, "page-invalid", "a missing field");
	assert.ok(judge({ ...PAGE, summary: "é".repeat(200) }).page, "200 characters, counted as characters");
	assert.ok(judge({ ...PAGE, blocks: [] }).page, "no block at all is a page");
});

test("each block held to its rule: numbers, a table and its cells, a list, a text; anything else refuses the page (#1164)", () => {
	const C = RESIDENT_PAGE_CAPS;
	const table = (rows, over = {}) => ({ type: "table", title: "t", columns: ["a"], rows, ...over });
	for (const [block, why] of [
		[{ type: "numbers", items: [] }, "no number"],
		[{ type: "numbers", items: Array(C.numbers + 1).fill({ label: "n", value: 1 }) }, "seven numbers"],
		[{ type: "numbers", items: [{ label: "x".repeat(41), value: 1 }] }, "a label of 41"],
		[{ type: "numbers", items: [{ label: "n", value: 1.5 }] }, "a value that is no integer"],
		[{ type: "numbers", items: [{ label: "n", value: 1, tone: "red" }] }, "a number's tone"],
		[{ type: "numbers", items: [{ label: "n", value: 1, href: "x" }] }, "a number's field it does not hold"],
		[table([], { columns: [] }), "no column"],
		[table([], { columns: Array(7).fill("c") }), "seven columns"],
		[table(Array(51).fill(["x"])), "51 rows"],
		[table([["a", "b"]]), "a row longer than the columns"],
		[table([["x".repeat(81)]]), "a text cell of 81"],
		[table([[true]]), "a boolean cell"],
		[table([[null]]), "a null cell"],
		[table([[{ item: "github:acme/api" }]]), "an item with no number"],
		[table([[{ item: "gitea:acme/api#1" }]]), "an item on a forge the worker does not run"],
		[table([[{ item: "github:acme/api#1", job: "x" }]]), "two kinds in one cell"],
		[table([[{ job: "-x" }]]), "a run id that is none"],
		[table([[{ time: "2026-11-30T09:00:00.5Z" }]]), "a time with a fraction"],
		[table([[{ status: "ok", text: "x".repeat(41) }]]), "a status text of 41"],
		[table([[{ status: "green" }]]), "a status that is no tone"],
		[table([[{ link: "https://x" }]]), "a kind of cell the page does not hold"],
		[table([["a\tb"]]), "a control character"],
		[{ type: "table", title: "x".repeat(81), columns: ["a"], rows: [] }, "a title of 81"],
		[{ type: "list", title: "t", items: Array(21).fill("x") }, "21 items"],
		[{ type: "list", title: "t", items: ["x".repeat(2001)] }, "an item of 2,001"],
		[{ type: "text", text: "x".repeat(2001) }, "a text of 2,001"],
		[{ type: "text", text: "a\u0000b" }, "a NUL in a text"],
		[{ type: "chart", data: [] }, "a block type the page does not hold"],
		[{ text: "no type" }, "no type"],
	]) refuses(withBlock(block), "page-invalid", why);
	assert.ok(judge(withBlock(table([[{ item: "gitlab:group/sub/project#12" }]]))).page, "a GitLab item in a subgroup");
	assert.ok(judge(withBlock(table([[{ item: "forgejo:acme/api#1" }], [{ item: "azure:acme/api#2" }]]))).page);
});

test("a question block is refused by its own word, wherever it is and whatever else the page holds, until questions land (#1164)", () => {
	const ask = { type: "question", key: "route", cue: "decision", options: "approve-decline", question: "Ship it?" };
	refuses({ ...PAGE, blocks: [...PAGE.blocks, ask] }, "page-question-unsupported");
	refuses({ ...PAGE, blocks: [ask, { type: "chart" }] }, "page-question-unsupported", "named first, beside another problem");
});

test("hostile pages: HTML in a cell is kept as text, a key's value in the text is cleaned, a repository it does not read is kept raw for the console to judge; a secret in a structured field refuses (#1164)", () => {
	const hostile = withBlock({ type: "table", title: `<img src=x onerror=alert(1)> ${KEY}`, columns: ["a", "b"], rows: [["<script>alert(1)</script>", { item: "github:evil/elsewhere#1" }]] });
	const got = judge({ ...hostile, summary: `token ${KEY} leaked` }, { secretValues: [KEY] });
	assert.equal(got.page.blocks[0].rows[0][0], "<script>alert(1)</script>", "kept as text: the console draws it escaped");
	assert.doesNotMatch(JSON.stringify(got), new RegExp(KEY), "the value appears nowhere");
	assert.doesNotMatch(got.head.summary, new RegExp(KEY));
	assert.deepEqual(got.page.blocks[0].rows[0][1], { item: "github:evil/elsewhere#1" }, "the raw id, linked or not when drawn");
	assert.ok(judge(withBlock({ type: "table", title: "t", columns: ["a"], rows: [[{ job: `gh-${KEY}` }]] })).page, "the premise: a run id of that shape is one, when it is no secret of the resident's");
	assert.deepEqual(judge(withBlock({ type: "table", title: "t", columns: ["a"], rows: [[{ job: `gh-${KEY}` }]] }), { secretValues: [KEY] }), { refused: "page-invalid" }, "a secret in a run id cannot be cleaned out of its shape");
});

test("an item cell names its forge, its repository as reads names one, and its number (#1164)", () => {
	assert.deepEqual(residentPageItemOf("github:acme/api#140"), { forge: "github", repo: "github:acme/api", number: 140 });
	assert.deepEqual(residentPageItemOf("gitlab:g/s/p#3"), { forge: "gitlab", repo: "gitlab:g/s/p", number: 3 });
	for (const bad of ["github:acme#1", "github:acme/api#0", "hub:acme/api#1", 7, null]) assert.equal(residentPageItemOf(bad), null, String(bad));
});

test("the design's example page is taken once its question blocks are set aside, and refused by name with them (#1164)", { skip: designExample() === null && "the design's example is neither in this tree nor on its branch here" }, () => {
	const example = JSON.parse(designExample());
	assert.deepEqual(judge(example), { refused: "page-question-unsupported" });
	const without = { ...example, blocks: example.blocks.filter((b) => b.type !== "question") };
	const got = judge(without);
	assert.ok(got.page, JSON.stringify(got));
	assert.deepEqual(got.head.counts, { blocks: 3, numbers: 1, tables: 1, rows: 6, lists: 1, texts: 0 });
});

/**
 * The design's example (`design/examples/resident-page.triage.json`): from this tree once the design is merged, else from
 * the design's branch where this clone has it (read-only `git show`), else null.
 */
function designExample() {
	const inTree = new URL("../../design/examples/resident-page.triage.json", import.meta.url);
	if (existsSync(inTree)) return readFileSync(inTree, "utf8");
	try {
		return execFileSync("git", ["show", "origin/design/resident-living-page:design/examples/resident-page.triage.json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
	} catch {
		return null;
	}
}
