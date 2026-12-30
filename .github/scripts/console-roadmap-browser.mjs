/**
 * The Roadmap tab at the console's desktop widths, in the real browser under its CSP (issues #1289 and #1291), one of
 * the width check's interactive checks (`extra` in `console-width-check.mjs`, on its first lane).
 *
 * WHY A CHECK OF ITS OWN. The width check measures every golden at a phone's width, where the lanes are one column and
 * the chart is not drawn; a reference cut off where the next lane starts, or a Gantt row label cut at the left panel's
 * edge, happens at a desktop's. The goldens hold a reference of a repository whose owner and name are 31 characters
 * (`github:northwind-platform/checkout-api`), whole on the Roadmap tab's page golden (a repository the project no
 * longer names) and short on the panel goldens (`northwind-platform/checkout-api#1589`), so a rule that stops wrapping
 * them is seen here, at 1060 and 1280 px, in both themes.
 *
 * WHAT IT CHECKS on each roadmap golden (`ROADMAP_DOCS`; since #1674 a project's tab is the WorkRoadmapCalm card's, a row for each
 * goal across the page, and its timeline, drawn by the server, a tab beside it): every Not planned, Done and Move fold opened first, so what
 * they hold is measured too; then
 *   - no reference, chip, Move control or form control in a lane ends past its lane's edge (`.rm-lanes`, the dependency
 *     lists included), and Now, Next and Later fill their row, leaving no empty column beside them;
 *   - where the page draws a chart, it is drawn (vis-timeline's labels are made in the browser), one row label per row
 *     of its seed, and no row label's reference is cut by its label or by the chart's left panel; the legend shows;
 *   - the board (the lanes, or the Timeline) is as wide as the page's content, and the cards under it start no further
 *     right than it ends; since #1363 a central list's board is the WorkListsCalm card's, in a column beside its side cards,
 *     so it is held to be drawn and not to the page's width;
 *   - the page does not scroll sideways, and no CSP violation or script error.
 * The page reports boxes alone (`roadmapMetrics`); every rule is `roadmapProblems`', which the worker test drives on
 * constructed input (`worker/test/console-roadmap-browser.test.mjs`).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The widths a desktop opens the Roadmap tab at: the console's narrow desktop and the usual one. */
export const ROADMAP_WIDTHS = Object.freeze([1060, 1280]);
export const ROADMAP_THEMES = Object.freeze(["light", "dark"]);
/** The goldens measured, by the width check's doc id (`readGoldens`): the tab's lanes and Timeline, the fleet's, and a list's board. */
export const ROADMAP_DOCS = Object.freeze([
	"project-roadmap.operator", "project-roadmap.viewer",
	"project-roadmap-timeline.operator", "project-roadmap-timeline.viewer",
	"projects-timeline.operator", "projects-timeline.viewer",
	// Issue #1363: every project's timeline with what holds what across projects, a list's band and its three cards under it.
	"panels.projects-timeline-working.operator", "panels.projects-timeline-working.viewer",
	"panels.roadmap-working.operator", "panels.roadmap-working.viewer",
	"panels.roadmap-gantt.operator", "panels.roadmap-gantt.viewer",
	// Issue #1674: a row for each goal, with all its items, and what one goal alone has.
	"panels.roadmap-by-goal.operator", "panels.roadmap-by-goal.viewer", "panels.roadmap-by-goal-many.operator", "panels.roadmap-by-goal-all.operator", "panels.roadmap-by-goal-none.operator",
	// Central lists: the Lists tab's board, its four lanes as the WorkListsCalm card draws them (#1363), and its long names.
	"projects-lists.operator", "projects-lists.viewer",
	"panels.lists-board.operator", "panels.lists-board.viewer", "panels.lists-long.operator",
]);
/** Sub-pixel slack on "ends past": layout rounding, not overflow. */
const SLACK = 0.5;
/** The most room between the lanes and the column with when each goal is completed and proven. */
const WHEN_GAP = 48;
/** How long the chart may take to draw after the page settled: it loads the timeline's stylesheet and script first. */
const CHART_MS = 10_000;

/** Whether the page drew its chart, or has none to draw: what the check waits for before it measures. */
export function chartReadySource() {
	return `(() => {
	const seed = document.querySelector(".rm-chart[data-roadmap-seed]");
	if (!seed) return true;
	const chart = seed.querySelector(".vis-timeline");
	return Boolean(chart && getComputedStyle(chart).visibility === "visible" && seed.querySelector(".rm-g-label"));
})()`;
}

/**
 * What the page holds, as boxes (run in the page): every fold opened, then each lane's measured parts, the chart's row
 * labels, the board and the cards, the page's width. Decides nothing.
 */
export function roadmapMetrics() {
	const box = (e) => {
		const r = e.getBoundingClientRect();
		return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
	};
	const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
	for (const d of document.querySelectorAll(".rm-lanes details")) d.open = true;
	const lanes = [...document.querySelectorAll(".rm-lanes .rm-lane")].filter(shown).map((lane) => {
		const style = getComputedStyle(lane);
		const edge = box(lane);
		// The lane's inside: its border box less its borders, so a part drawn over the border counts as out.
		const inner = { left: edge.left + parseFloat(style.borderLeftWidth), right: edge.right - parseFloat(style.borderRightWidth) };
		// Issue #1363: a project's lanes are the WorkRoadmapCalm card's (`.rg-c`): an item is `.rg-i`, a list's reference `.tk__ref`, a mark a `.wf-tag` or a
		// `.badge`, the Move fold's summary and its buttons the controls; a central list's lanes keep the old classes.
		const parts = [...lane.querySelectorAll(".code, .tk__ref, .rg-i, .chip, .wf-tag, .badge, .rm-move > summary, .rm-acts .select, .rm-acts .btn, .rm-move .btn")].filter(shown).map((e) => ({ kind: e.matches(".code, .tk__ref, .rg-i") ? "reference" : e.matches(".chip, .wf-tag, .badge") ? "chip" : "control", text: (e.getAttribute("title") || e.textContent || "").trim().slice(0, 80), ...box(e) }));
		return { name: (lane.querySelector(".rm-lane__t") ?? lane.querySelector(".wf-h3"))?.textContent.trim().split(/\s+/)[0] ?? "a lane", fold: lane.matches(".rm-lane--fold"), outer: edge.right, ...inner, parts };
	});
	const row = document.querySelector(".rm-lanes");
	// Issue #1723: when a goal is completed and proven stands at the end of its row, a column beside the lanes; in a narrower window it is a line under them.
	const ends = [...document.querySelectorAll(".rm-lanes .rg-r > .ge")].filter(shown).map(box);
	const lanesEnd = Math.max(0, ...lanes.map((l) => l.outer));
	const when = ends.length > 0 && ends.every((e) => e.left >= lanesEnd) ? Math.max(...ends.map((e) => e.right)) : null;
	const whenFrom = when === null ? null : Math.min(...ends.map((e) => e.left));
	const seed = document.querySelector(".rm-chart[data-roadmap-seed]");
	let chart = null;
	// A page with a chart seed reports it at every desktop width, shown or not, so a chart that is hidden or never drawn
	// fails rather than passing for want of anything to measure.
	if (seed && !shown(seed)) chart = { shown: false };
	else if (seed) {
		const data = JSON.parse(decodeURIComponent(seed.getAttribute("data-roadmap-seed")));
		const left = seed.querySelector(".vis-panel.vis-left");
		const labels = [...seed.querySelectorAll(".rm-g-label")].filter(shown).map((label) => {
			const ref = label.querySelector(".rm-g-ref");
			return { text: ref?.textContent ?? "", title: label.getAttribute("title") ?? "", label: box(label), ref: ref ? { ...box(ref), scrollWidth: ref.scrollWidth, clientWidth: ref.clientWidth } : null };
		});
		const legend = seed.querySelector(".rm-legend");
		chart = { shown: true, drawn: Boolean(seed.querySelector(".vis-timeline")), rows: Array.isArray(data.rows) ? data.rows.length : 0, left: left ? box(left) : null, labels, legend: Boolean(legend && shown(legend) && box(legend).height > 0) };
	}
	const main = document.querySelector("main");
	const mainStyle = getComputedStyle(main);
	const content = { left: box(main).left + parseFloat(mainStyle.paddingLeft), right: box(main).right - parseFloat(mainStyle.paddingRight) };
	// Issue #1674: a project's Roadmap tab is its rows across the page, or its timeline on that tab; issue #1363: every
	// project's timeline is the WorkTimelineCalm card's chart across the page, with its row of three cards under it; a central list's
	// board is the WorkListsCalm card's, the first card of a column beside its side cards.
	const listBoard = document.querySelector("#p-wlc-board");
	const boardEl = (listBoard && listBoard.childElementCount > 0 ? listBoard : null) ?? ["#p-wrc-road", "#p-wrm-timeline", "#p-wtlc-chart"].map((at) => document.querySelector(at)).find((e) => e && shown(e)) ?? null;
	const cards = document.querySelector(".rm-cards") ?? document.querySelector(".gt-row3");
	return {
		width: innerWidth, scrollWidth: document.scrollingElement.scrollWidth, content, lanes, lanesRow: row && shown(row) ? box(row) : null, lanesInPage: Boolean(row && shown(row)), when, whenFrom, chart,
		board: boardEl && shown(boardEl) ? box(boardEl) : null, boardInColumn: Boolean(boardEl && boardEl === listBoard), cards: cards && shown(cards) ? box(cards) : null,
		errors: { csp: window.__pdCsp || [], errors: window.__pdErrors || [] },
	};
}

/** Everything wrong with what `roadmapMetrics` read, as sentences; `width` the window's. */
export function roadmapProblems(m, { width }) {
	const out = [];
	if (m.errors && (m.errors.csp.length > 0 || m.errors.errors.length > 0)) out.push(`a CSP violation or a script error: ${JSON.stringify(m.errors)}`);
	if (m.scrollWidth > width + SLACK) out.push(`the page scrolls sideways (${m.scrollWidth} px in a ${width} px window)`);
	for (const lane of m.lanes ?? []) {
		for (const p of lane.parts) {
			const past = Math.max(p.right - lane.right, lane.left - p.left);
			if (past > SLACK) out.push(`${lane.name}: the ${p.kind} "${p.text}" ends ${past.toFixed(1)} px past its lane, cut off or covered by the next`);
		}
	}
	// Now, Next and Later share the row: an empty track beside them is the width each lane went without (#1291).
	const open = (m.lanes ?? []).filter((l) => !l.fold);
	if (m.lanesInPage && open.length < 3) out.push(`the lanes view draws ${open.length} of Now, Next and Later`);
	const filled = Math.max(m.when ?? 0, ...open.map((l) => l.outer));
	if (m.lanesRow && open.length > 0 && filled < m.lanesRow.right - 1) out.push(`the lanes leave ${(m.lanesRow.right - filled).toFixed(0)} px of their row empty beside them`);
	const lanesTo = Math.max(0, ...open.map((l) => l.outer));
	if (Number.isFinite(m.whenFrom) && lanesTo > 0 && m.whenFrom - lanesTo > WHEN_GAP) out.push(`${(m.whenFrom - lanesTo).toFixed(0)} px of the lanes' row are empty before the column with their goals' days`);
	if (m.chartTimedOut) out.push("the chart was not ready within its wait");
	if (m.chart && m.chart.shown === false) out.push("the chart is not shown at a desktop width");
	else if (m.chart) {
		if (!m.chart.drawn) out.push("the chart was not drawn");
		else {
			if (m.chart.labels.length !== m.chart.rows) out.push(`the chart drew ${m.chart.labels.length} row labels for ${m.chart.rows} rows`);
			for (const l of m.chart.labels) {
				if (!l.ref || l.text === "") {
					out.push(`a row label (${l.title}) draws no reference`);
					continue;
				}
				const edge = Math.min(l.label.right, m.chart.left ? m.chart.left.right : Infinity);
				if (l.ref.right > edge + SLACK || l.ref.scrollWidth > l.ref.clientWidth + SLACK) out.push(`the row label "${l.text}" is cut (its reference ends at ${l.ref.right.toFixed(1)}, its label or the left panel at ${edge.toFixed(1)})`);
			}
			if (!m.chart.legend) out.push("the chart has no legend under it");
		}
	}
	if (!m.board) out.push("no board (the lanes, or the Timeline) is drawn");
	else if (m.boardInColumn !== true && m.board.width < m.content.right - m.content.left - 1) out.push(`the board is ${m.board.width.toFixed(0)} px wide, not the page's ${(m.content.right - m.content.left).toFixed(0)}: a column beside it takes its width`);
	if (m.cards && m.board && m.cards.top < m.board.bottom - SLACK) out.push("the cards sit beside the board, not under it");
	return out;
}

/**
 * Each roadmap golden at each desktop width and theme, as results of the width check's shape (`{ run, failures, notes }`):
 * opened as the check opens a golden (`openPage`, its CSP, clock and probe), the chart waited for, then measured.
 */
export async function checkRoadmapBrowser({ browser, docs, origin, openPage, clockMs, shots = null }) {
	const results = [];
	for (const id of ROADMAP_DOCS) for (const width of ROADMAP_WIDTHS) for (const theme of ROADMAP_THEMES) {
		const doc = docs.find((d) => d.id === id);
		const name = `roadmap-browser ${id} ${width} ${theme}`;
		const result = { run: { key: name, doc: doc ?? { id, path: id, page: "project-roadmap", role: "operator" }, label: `Roadmap at ${width} px, ${theme}` }, failures: [], notes: [] };
		results.push(result);
		if (!doc) {
			result.failures.push(`${name}: the roadmap golden ${id} is absent, so nothing was measured`);
			continue;
		}
		let target = null;
		try {
			const page = await openPage({ browser, key: name, url: origin + doc.path, metrics: { width, height: 900, deviceScaleFactor: 1, mobile: false }, emulated: theme, clockMs });
			target = page.t;
			const from = Date.now();
			let chartTimedOut = false;
			while (!(await page.evaluate(chartReadySource()))) {
				if (Date.now() - from > CHART_MS) {
					chartTimedOut = true;
					break;
				}
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			await page.evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 100))))", true);
			const m = { ...(await page.evaluate(`(${roadmapMetrics})()`)), chartTimedOut };
			result.failures.push(...roadmapProblems(m, { width }).map((p) => `${name}: ${p}`));
			if (shots) {
				mkdirSync(shots, { recursive: true });
				const layout = await target.send("Page.getLayoutMetrics");
				const size = layout.cssContentSize ?? layout.contentSize;
				const png = await target.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: Math.min(size.width, width), height: Math.min(size.height, 20_000), scale: 1 } });
				writeFileSync(join(shots, `roadmap-${id}-${width}-${theme}.png`), Buffer.from(png.data, "base64"));
			}
		} catch (error) {
			result.failures.push(`${name}: ${error?.message ?? error}`);
		} finally {
			if (target) await target.close().catch(() => {});
		}
	}
	return results;
}
