import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PAGE_PHONE_MAX } from "../../admin/src/console/shell-geometry.mjs";
import { ZERO_TOUCH_CARDS, ZERO_TOUCH_PARTS, zeroTouchProblems, checkZeroTouchBrowser } from "../../.github/scripts/console-zero-touch-browser.mjs";

function measured(width = 1440, role = "operator") {
	const stacked = width <= PAGE_PHONE_MAX;
	return {
		css: true, fonts: "loaded", font: "system-ui, Arial", width, scrollWidth: width,
		rate: "1.8", rateFont: 27, rateColor: "#111111", ink: "#111111", rateText: "Touches per 10 attempts1.818%, down 6 points from 24%", tiles: Array(7).fill("#ffffff"), surface: "#ffffff",
		numbers: "2 runs stopped before they started, and are not counted. 176 of 214. median 34m; 1 waits now: gh-2f6a, 26m",
		spark: { label: "Rolling: 31%, 30%, 28%, 24%, 23%, 21%, 19%, 18%", height: 56, stroke: "#111111", ink: "#111111", goalColor: "#148749", goalExpected: "#148749", dashed: "4px, 4px" },
		legends: [17, 5, 7, 5, 3, 1].map((count, i) => ({ word: i === 0 ? "Questions" : `Cause ${i}`, count, link: i === 0 && role === "viewer" ? null : "/runs", font: 13, height: 50 })),
		labels: [{ height: 14, color: "#111111", expected: "#111111" }],
		bars: [{ label: "Questions17: full scale38 touched runs", height: 22, rects: [{ color: "#8545ff", expected: "#8545ff", width: 280 }] }],
		meters: [{ value: 16, goal: "12.5%", bed: 150, fill: 60, label: "16% of runs needed a person, goal under 5 percent" }],
		sections: [...ZERO_TOUCH_CARDS, ...ZERO_TOUCH_PARTS].map((id, i) => ({ id, left: 24, top: i * 150 })), atRest: [...ZERO_TOUCH_CARDS], score: "by week: 31%, 30%, 28%, 24%, 23%, 21%, 19%, 18%", stacked, head: !stacked,
		groups: role === "operator" ? 4 : 0, openForms: 0, readyDrafts: role === "operator" ? 1 : 0, writeControls: role === "operator" ? 5 : 0,
		questionsText: role === "viewer" ? "The questions runs keep asking are for operators." : "Test command", actions: role === "operator" ? ["zero-touch-name"] : [],
		draft: { value: "6", font: 27, height: 30, color: "#111111", text: "sent by a person, edited or as drafted, so each run still counts" },
	};
}

test("the Zero touch rendered verdict accepts complete phone/desktop reads for each role", () => {
	for (const role of ["operator", "viewer"]) for (const width of [320, 390, 800, 1024, 1440]) assert.deepEqual(zeroTouchProblems(measured(width, role), { width, role }), []);
});

test("visual counterexamples fail for chart labels, scale, colors, data, roles and complete phone sections", () => {
	const cases = [
		[(m) => m.labels[0].height = 7, "Chart count labels are too small or use the wrong foreground"],
		[(m) => m.labels[0].color = "#000000", "Chart count labels are too small or use the wrong foreground"],
		[(m) => m.bars[0].rects[0].color = "#ffffff", "Cause chart geometry, scale or palette changed"],
		[(m) => m.legends[0].count = 18, "The six readable causes no longer reconcile with 38 touched runs"],
		[(m) => m.spark.dashed = "none", "The rolling trend, its text equivalent or dashed goal is wrong"],
		[(m) => m.meters[0].goal = "5%", "Project meters lost their 40-percent scale or 5-percent goal tick"],
		[(m) => m.legends[2].link = null, "A cause has no link to its fix"],
		[(m) => m.sections.pop(), "A panel of the page is missing"],
		[(m) => m.atRest.push("p-wzc-nums"), "At rest the page draws more or less than its own cards"],
		[(m) => m.atRest.shift(), "At rest the page draws more or less than its own cards"],
		[(m) => m.score = "by week: 18%", "The page's own chart lost its weeks"],
		[(m) => m.stacked = true, "The project rows are not one column on a phone and side by side above it"],
		[(m) => m.numbers = "", "Stopped jobs, waiting run or wait median were lost"],
		[(m) => m.rate = "0", "The rate's value, denominator or primary hierarchy changed"],
		[(m) => m.rateText = "Touches per 10 attempts1.818%, down 6 points", "The rate's value, denominator or primary hierarchy changed"],
		[(m) => m.tiles[3] = "#f4f5f3", "A number tile does not stand out from the page's ground"],
		[(m) => m.draft.value = "38", "The visible draft-answer count, hierarchy or human-touch explanation is wrong"],
		[(m) => m.draft.text = "All answers were automatic", "The visible draft-answer count, hierarchy or human-touch explanation is wrong"],
		[(m) => m.readyDrafts = 0, "The four question groups are not drawn with their forms folded, all but the sentence pi drafted"],
		[(m) => m.draft = null, "The visible draft-answer count, hierarchy or human-touch explanation is wrong"],
	];
	for (const [change, expected] of cases) { const m = measured(); change(m); assert.ok(zeroTouchProblems(m, { width: 1440, role: "operator" }).includes(expected), expected); }
	const phone = measured(390); phone.openForms = 2; phone.stacked = false; [phone.sections[2], phone.sections[3]] = [phone.sections[3], phone.sections[2]]; phone.sections.forEach((r, i) => r.top = i * 150);
	assert.deepEqual(zeroTouchProblems(phone, { width: 390, role: "operator" }), [
		"The project rows are not one column on a phone and side by side above it", "Phone sections are not in the page's order, its cards first", "The four question groups are not drawn with their forms folded, all but the sentence pi drafted",
	]);
	const viewer = measured(1440, "viewer"); viewer.writeControls = 1;
	assert.deepEqual(zeroTouchProblems(viewer, { width: 1440, role: "viewer" }), ["The viewer received question groups or write controls"]);
});

test("the helper fails loudly when a required fixture is missing, and the width run actually invokes it", async () => {
	const results = await checkZeroTouchBrowser({ docs: [], openPage: () => assert.fail("no page can be opened without its fixture") });
	assert.ok(results.length >= 20);
	assert.ok(results.every((r) => r.failures.length === 1 && r.failures[0].includes("fixture is absent")));
	const source = readFileSync(new URL("../../.github/scripts/console-width-check.mjs", import.meta.url), "utf8");
	assert.match(source, /import \{ checkZeroTouchBrowser \} from "\.\/console-zero-touch-browser\.mjs"/);
	assert.match(source, /results\.push\(\.\.\.await check\(\{ browser, docs, origin, openPage: open, clockMs, shots \}\)\)/, "each interactive check is called with the lane's browser, pages and page opener");
	assert.match(source, /await extra\("zero-touch", "zero-touch", checkZeroTouchBrowser\);/, "and this one is among them, for the zero-touch golden");
});
