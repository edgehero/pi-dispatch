import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ROADMAP_DOCS, ROADMAP_THEMES, ROADMAP_WIDTHS, checkRoadmapBrowser, roadmapProblems } from "../../.github/scripts/console-roadmap-browser.mjs";

// Issues #1289 and #1291: the width check's look at the Roadmap tab at desktop widths. The page reports boxes; every rule
// is `roadmapProblems`', held here on constructed input, each rule by the counterexample it was written for.

const part = (kind, text, left, right) => ({ kind, text, left, right, top: 0, bottom: 20, width: right - left, height: 20 });
function measured() {
	const lane = (name, left, right, parts) => ({ name, fold: false, outer: right + 1, left: left + 1, right, parts });
	return {
		width: 1280, scrollWidth: 1280, content: { left: 32, right: 1248 },
		lanes: [
			lane("Now", 48, 440, [part("reference", "github:acme/web#12", 60, 160), part("chip", "being worked", 170, 260), part("control", "Move", 380, 430)]),
			lane("Next", 452, 844, [part("reference", "github:northwind-platform/checkout-api#1589", 464, 760)]),
			lane("Later", 856, 1231, [part("reference", "github:acme/web#21", 868, 960)]),
			{ name: "Not", fold: true, outer: 1232, left: 49, right: 1231, parts: [] },
		],
		lanesRow: { left: 48, right: 1232, top: 0, bottom: 600, width: 1184, height: 600 },
		lanesInPage: true,
		chart: { drawn: true, rows: 2, left: { left: 49, right: 380, top: 0, bottom: 400 }, legend: true, labels: [
			{ text: "acme/web#12", title: "github:acme/web#12", label: { left: 59, right: 200 }, ref: { left: 59, right: 150, scrollWidth: 91, clientWidth: 91 } },
			{ text: "northwind-platform/checkout-api#1589", title: "github:northwind-platform/checkout-api#1589", label: { left: 59, right: 360 }, ref: { left: 59, right: 340, scrollWidth: 281, clientWidth: 281 } },
		] },
		board: { left: 32, right: 1248, top: 300, bottom: 1300, width: 1216, height: 1000 },
		cards: { left: 32, right: 1248, top: 1316, bottom: 2000, width: 1216, height: 684 },
		errors: { csp: [], errors: [] },
	};
}

test("a roadmap page that fits passes, at each width the check opens", () => {
	assert.deepEqual(ROADMAP_WIDTHS, [1060, 1280]);
	assert.deepEqual(ROADMAP_THEMES, ["light", "dark"]);
	for (const width of ROADMAP_WIDTHS) assert.deepEqual(roadmapProblems({ ...measured(), width, scrollWidth: width }, { width }), []);
	assert.deepEqual(roadmapProblems({ ...measured(), chart: null }, { width: 1280 }), [], "a page with no chart is not held to one");
});

test("each counterexample fails by its own sentence: a cut reference, chip or control, an empty column, a cut row label, no chart or legend, a narrow board, cards beside it, a wide page, a CSP violation", () => {
	const cases = [
		[(m) => { m.lanes[1].parts[0].right = 900; }, /^Next: the reference "github:northwind-platform\/checkout-api#1589" ends 56\.0 px past its lane, cut off or covered by the next$/],
		[(m) => { m.lanes[0].parts[1].left = 20; }, /^Now: the chip "being worked" ends 29\.0 px past its lane/],
		[(m) => { m.lanes[0].parts[2].right = 470; }, /^Now: the control "Move" ends 30\.0 px past its lane/],
		[(m) => { m.lanes[2].outer = 1000; }, /^the lanes leave 232 px of their row empty beside them$/],
		[(m) => { m.chart.labels[1].ref.right = 395; }, /^the row label "northwind-platform\/checkout-api#1589" is cut \(its reference ends at 395\.0, its label or the left panel at 360\.0\)$/],
		[(m) => { m.chart.labels[1].label.right = 420; m.chart.labels[1].ref.right = 400; }, /^the row label "northwind-platform\/checkout-api#1589" is cut \(its reference ends at 400\.0, its label or the left panel at 380\.0\)$/],
		[(m) => { m.chart.labels[0].ref.scrollWidth = 120; }, /^the row label "acme\/web#12" is cut/],
		[(m) => { m.chart.labels[0].ref = null; }, /^a row label \(github:acme\/web#12\) draws no reference$/],
		[(m) => { m.chart.labels.pop(); }, /^the chart drew 1 row labels for 2 rows$/],
		[(m) => { m.chart.drawn = false; }, /^the chart was not drawn$/],
		[(m) => { m.chart.legend = false; }, /^the chart has no legend under it$/],
		[(m) => { m.board.width = 730; }, /^the board is 730 px wide, not the page's 1216: a column beside it takes its width$/],
		[(m) => { m.board = null; }, /^no board \(the lanes, or the Timeline\) is drawn$/],
		[(m) => { m.cards.top = 300; }, /^the cards sit beside the board, not under it$/],
		[(m) => { m.scrollWidth = 1400; }, /^the page scrolls sideways \(1400 px in a 1280 px window\)$/],
		[(m) => { m.errors.csp.push("style-src-attr:inline"); }, /^a CSP violation or a script error: /],
	];
	for (const [change, expected] of cases) {
		const m = measured();
		change(m);
		const problems = roadmapProblems(m, { width: 1280 });
		assert.equal(problems.length, 1, `${expected}: ${JSON.stringify(problems)}`);
		assert.match(problems[0], expected);
	}
	// A fold (Not planned, Done) spans the row and is no column of its own, so it never fills the row for the lanes.
	const m = measured();
	m.lanes[2].outer = 1000;
	m.lanes[3].outer = 1232;
	assert.deepEqual(roadmapProblems(m, { width: 1280 }), ["the lanes leave 232 px of their row empty beside them"]);
	// Issue #1723: the column When beside the lanes fills the row with them, and one that stops short does not.
	assert.deepEqual(roadmapProblems({ ...m, when: 1232 }, { width: 1280 }), []);
	assert.deepEqual(roadmapProblems({ ...m, when: 1100 }, { width: 1280 }), ["the lanes leave 132 px of their row empty beside them"]);
});

test("a roadmap golden that is missing fails by name, and the width check runs this check on its first lane", async () => {
	const results = await checkRoadmapBrowser({ docs: [], openPage: () => assert.fail("no page is opened without its golden") });
	assert.equal(results.length, ROADMAP_DOCS.length * ROADMAP_WIDTHS.length * ROADMAP_THEMES.length);
	assert.ok(results.every((r) => r.failures.length === 1 && r.failures[0].includes("is absent, so nothing was measured")));
	assert.ok(ROADMAP_DOCS.includes("panels.roadmap-gantt.operator") && ROADMAP_DOCS.includes("project-roadmap.viewer"), "the panel goldens with the long reference, and the page's");
	const source = readFileSync(new URL("../../.github/scripts/console-width-check.mjs", import.meta.url), "utf8");
	assert.match(source, /import \{ checkRoadmapBrowser \} from "\.\/console-roadmap-browser\.mjs"/);
	assert.match(source, /await extra\("roadmap", "project-roadmap", checkRoadmapBrowser\);/);
});

test("nothing drawn is never a pass: a hidden chart, a chart that never came, and lanes that are not there each fail", () => {
	const at = { width: 1280 };
	assert.deepEqual(roadmapProblems({ ...measured(), chart: { shown: false } }, at), ["the chart is not shown at a desktop width"]);
	assert.deepEqual(roadmapProblems({ ...measured(), chartTimedOut: true }, at), ["the chart was not ready within its wait"]);
	assert.deepEqual(roadmapProblems({ ...measured(), lanes: [] }, at), ["the lanes view draws 0 of Now, Next and Later"]);
	assert.deepEqual(roadmapProblems({ ...measured(), lanes: measured().lanes.slice(1), lanesInPage: true }, at), ["the lanes view draws 2 of Now, Next and Later"]);
	assert.deepEqual(roadmapProblems({ ...measured(), lanes: [], lanesInPage: false, lanesRow: null }, at), [], "a Timeline view holds no lanes");
});

test("issue #1363: a central list's board stands in a column beside its side cards, so it is held to be drawn, not to the page's width", () => {
	const at = { width: 1280 };
	const narrow = (m) => ({ ...m, board: { ...m.board, width: 730, right: 762 }, cards: null });
	assert.deepEqual(roadmapProblems({ ...narrow(measured()), boardInColumn: true }, at), [], "the WorkListsCalm card's column");
	assert.deepEqual(roadmapProblems(narrow(measured()), at), ["the board is 730 px wide, not the page's 1216: a column beside it takes its width"], "any other board is the page's width");
	assert.deepEqual(roadmapProblems({ ...measured(), board: null, boardInColumn: true }, at), ["no board (the lanes, or the Timeline) is drawn"]);
	assert.ok(ROADMAP_DOCS.includes("panels.lists-long.operator"), "the list's long names are measured too");
	const source = readFileSync(new URL("../../.github/scripts/console-roadmap-browser.mjs", import.meta.url), "utf8");
	assert.match(source, /const listBoard = document\.querySelector\("#p-wlc-board"\);/, "the list's board is its own panel");
});
