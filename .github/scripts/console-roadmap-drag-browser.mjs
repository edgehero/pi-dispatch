#!/usr/bin/env node
/**
 * The Roadmap tab's board dragged in a real browser (issue #1294), under the console's real security headers and its CSP
 * (`script-src 'self'; style-src 'self'`): the console's own script loads the board's bundle (`/static/board.js`,
 * SortableJS and board-client.mjs), a drop sends `roadmap-move`, which the script previews and confirms itself, and the
 * board is drawn again in place. Run by the width check after its golden runs (`console-width-check.mjs`), as the run
 * timeline's interaction check is, so it adds no check name of its own.
 *
 *   node .github/scripts/console-roadmap-drag-browser.mjs [--require]
 *
 * A server on 127.0.0.1 plays the console: `/projects/web/roadmap` is the operator's roadmap golden
 * (`panels/roadmap-kept.operator.html`, held equal here to a fresh draw of the context it was made from), the console's
 * real stylesheet, script and board bundle (`answerStatic`), and stubs of the three requests a move makes: the preview
 * (planned by the worker's own `planPersonMove` over the lanes the server holds, so a wrong body is refused as the console
 * would refuse it), the confirm, and `GET /api/roadmap/board`, which draws the board's panels from the new lanes with the
 * page's own renderers. With real mouse events it drags an item of Later into Next, between two items, then one item of
 * Next above another, and then, on the timeline's own tab (drawn by the server since #1363, a tab since #1674), one row above
 * another by its label, and Escape putting a row back with nothing sent; and then, on
 * a Roadmap with goals (issue #1674), an item from one goal's row to the row without one and another lane: it is put back, and
 * the preview says what that does to the goal, before Confirm sends anything; and then, on
 * Projects > Lists (`panels/lists-board.operator.html`), one item of a central list's Later into its Next, whose drop
 * the script sends as `list-move` and draws again from `GET /api/roadmap/list-board`; and last a roadmap item's page
 * (`panels/roadmap-item-asked.operator.html`, issue #1363) with an ask of the host still waiting, which reads itself again
 * every few seconds while no box holds a person's words, and not once one does. It fails unless:
 *   - each drop sent exactly the body a person's drop means (its item, the lane, the item it now stands above);
 *   - the confirm followed each preview, the board was drawn again from the server's panels (the lanes' order is the
 *     server's), and the page was never reloaded (a mark set before the first drag is still there);
 *   - the line above the board says each move with its place, and offers its Undo;
 *   - no CSP violation, no page error, and no request the server does not serve.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openChrome } from "../../launch/chrome-pipe.mjs";
import { chromeLaunchArgs, findChrome } from "./console-width-check.mjs";
import { applySecurityHeaders } from "../../admin/src/console/headers.mjs";
import { answerStatic, STATIC_ASSETS } from "../../admin/src/console/static-assets.mjs";
import { pagePanels, renderPage } from "../../admin/src/console/pages.mjs";
import { LIST_BOARD_PANELS, ROADMAP_BOARD_PANELS } from "../../admin/src/console/server.mjs";
import { ROADMAP_KEPT_LANES, keptContext } from "../../admin/test/helpers/roadmap-goldens.mjs";
import { LISTS_BOARD_LANES, listsContext } from "../../admin/test/helpers/list-goldens.mjs";
import { PLACED, byGoalContext } from "../../admin/test/helpers/roadmap-by-goal-goldens.mjs";
import { SAMPLE } from "../../admin/test/helpers/goals-goldens.mjs";
import { barLike } from "../../admin/test/helpers/preview-bar.mjs";
import { emptyRoadmap } from "../../worker/src/roadmap-plan.mjs";
import { planPersonMove } from "../../worker/src/roadmap-person.mjs";

const R = (n) => `github:acme/web#${n}`;
const LIST_A3 = "github:acme/api#3";
const LIST_A99 = "github:acme/api#99";
const GOLDEN = new URL("../../admin/test/fixtures/console/panels/roadmap-kept.operator.html", import.meta.url);
const PAGE = "/projects/web/roadmap";
const GOALS_PAGE = "/projects/api/roadmap";
const A = (n) => `github:acme/api#${n}`;
const LIST_GOLDEN = new URL("../../admin/test/fixtures/console/panels/lists-board.operator.html", import.meta.url);
const LIST_PAGE = "/projects/lists";
// Issue #1363: a roadmap item's page with an ask of the host that keeps the roadmap still waiting (#44 being added).
const ITEM_GOLDEN = new URL("../../admin/test/fixtures/console/panels/roadmap-item-asked.operator.html", import.meta.url);
const ITEM_PAGE = "/projects/web/roadmap/github%3Aacme%2Fweb%2344";

/** The console's side of a move, over the lanes it holds: what each request asked, and what it answered. */
async function listen() {
	const requests = [];
	let lanes = structuredClone(ROADMAP_KEPT_LANES);
	let listLanes = structuredClone(LISTS_BOARD_LANES);
	// Issue #1674: a Roadmap by goal, as the sample has it: which item is in which lane, and for which goal.
	const byGoal = { placed: structuredClone(PLACED), set: { ...SAMPLE.set } };
	const pending = new Map();
	let tickets = 0;
	const server = createServer((req, res) => {
		const chunks = [];
		req.on("data", (c) => chunks.push(c));
		req.on("end", async () => {
			applySecurityHeaders(res);
			const url = new URL(req.url, "http://127.0.0.1");
			const text = Buffer.concat(chunks).toString("utf8");
			const entry = { method: req.method, path: url.pathname, search: url.search, body: text ? JSON.parse(text) : null };
			requests.push(entry);
			const json = (status, body) => res.writeHead(status, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(body));
			try {
				if (req.method === "GET" && url.pathname === PAGE && url.search === "") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(GOLDEN));
				if (req.method === "GET" && url.pathname === PAGE && url.search === "?view=timeline") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(String((await renderPage("project-roadmap", keptContext(lanes, "timeline"))).html));
				if (req.method === "GET" && url.pathname === GOALS_PAGE && url.search === "") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(String((await renderPage("project-roadmap", await byGoalContext(byGoal))).html));
				if (req.method === "POST" && url.pathname === "/api/act/goal-place/preview") {
					const ticket = `t-${++tickets}`;
					pending.set(ticket, { place: entry.body });
					return json(200, { ticket, goals: true, overNow: false, summary: [`Take ${entry.body.ref} from its goal`], html: String(barLike({ title: `Take ${entry.body.ref} from its goal`, lines: ["Exports are stable: 3 days of slack now, 5 then"], confirmLabel: "Move it and change its goal", expiresAt: 300_000, now: 0 })) });
				}
				if (req.method === "POST" && url.pathname === "/api/act/goal-place/confirm") {
					const held = pending.get(entry.body?.ticket)?.place;
					if (!held) return json(409, { error: "no such ticket" });
					pending.delete(entry.body.ticket);
					const n = Number(held.ref.split("#")[1]);
					for (const lane of ["now", "next", "later"]) byGoal.placed[lane] = byGoal.placed[lane].filter((x) => x !== n);
					byGoal.placed[held.lane].push(n);
					byGoal.set[held.ref] = { goal: held.goal === "none" ? null : held.goal, by: "ops", role: "person", at: 0 };
					return json(200, { ok: true, change: { summary: "It is for no goal", inverse: null } });
				}
				if (req.method === "GET" && url.pathname === "/api/roadmap/board" && url.searchParams.get("id") === "api") return json(200, { panels: (await pagePanels("project-roadmap", await byGoalContext(byGoal))).filter((p) => ROADMAP_BOARD_PANELS.includes(p.id)) });
				if (req.method === "GET" && Object.hasOwn(STATIC_ASSETS, url.pathname)) return answerStatic(req, res, STATIC_ASSETS[url.pathname]);
				if (req.method === "GET" && url.pathname === "/favicon.ico") return res.writeHead(204).end();
				if (req.method === "POST" && url.pathname === "/api/act/roadmap-move/preview") {
					const b = entry.body ?? {};
					const planned = planPersonMove({ project: "web", current: { id: "0123456789abcdef", roadmap: { ...emptyRoadmap("web"), lanes } }, facts: null, ref: b.ref ?? null, refs: b.refs ?? null, lane: b.lane, position: b.position ?? null, above: b.above ?? null, below: b.below ?? null, nowLimit: 2 });
					if (planned.refusal) return json(400, { error: planned.refusal });
					if (planned.unchanged) return json(200, { unchanged: true, summary: [planned.unchanged] });
					const ticket = `t-${++tickets}`;
					pending.set(ticket, { lanes: planned.roadmap.lanes, change: planned.changes[0] });
					return json(200, { ticket, overNow: planned.overNow !== null, summary: [`Move ${planned.change.ref}`] });
				}
				if (req.method === "POST" && url.pathname === "/api/act/roadmap-move/confirm") {
					const held = pending.get(entry.body?.ticket);
					if (!held) return json(409, { error: "no such ticket" });
					pending.delete(entry.body.ticket);
					lanes = held.lanes;
					const c = held.change;
					return json(200, { ok: true, change: { summary: `Moved ${c.ref} to ${c.to === "next" ? "Next" : c.to}`, inverse: { action: "roadmap-move", body: { project: "web", ref: c.ref, lane: c.from, position: c.fromAt } } } });
				}
				if (req.method === "GET" && url.pathname === "/api/roadmap/board" && url.searchParams.get("id") === "web") {
					const panels = (await pagePanels("project-roadmap", keptContext(lanes, url.searchParams.get("view")))).filter((p) => ROADMAP_BOARD_PANELS.includes(p.id));
					return json(200, { panels });
				}
				if (req.method === "GET" && url.pathname === ITEM_PAGE && url.search === "") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(ITEM_GOLDEN));
				// A central list's board: its golden page, and its move planned by the worker's own planner over its lanes.
				if (req.method === "GET" && url.pathname === LIST_PAGE && url.search === "") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(LIST_GOLDEN));
				// And the same page over the lanes as they are now, for a lane longer than it shows at once.
				if (req.method === "GET" && url.pathname === LIST_PAGE && url.search === "?id=launch") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(String((await renderPage("projects-lists", listsContext(listLanes))).html));
				if (req.method === "POST" && url.pathname === "/api/act/list-move/preview") {
					const b = entry.body ?? {};
					if (b.list !== "launch" || "project" in b) return json(400, { error: "list must name a list" });
					const planned = planPersonMove({ project: "list launch", current: { id: "0123456789abcdef", roadmap: { ...emptyRoadmap("launch"), lanes: listLanes } }, facts: null, ref: b.ref ?? null, refs: b.refs ?? null, lane: b.lane, position: b.position ?? null, above: b.above ?? null, below: b.below ?? null, nowLimit: 2 });
					if (planned.refusal) return json(400, { error: planned.refusal });
					if (planned.unchanged) return json(200, { unchanged: true, summary: [planned.unchanged] });
					const ticket = `t-${++tickets}`;
					pending.set(ticket, { list: true, lanes: planned.roadmap.lanes, change: planned.changes[0] });
					return json(200, { ticket, overNow: planned.overNow !== null, summary: [`Move ${planned.change.ref}`] });
				}
				if (req.method === "POST" && url.pathname === "/api/act/list-move/confirm") {
					const held = pending.get(entry.body?.ticket);
					if (!held?.list) return json(409, { error: "no such ticket" });
					pending.delete(entry.body.ticket);
					listLanes = held.lanes;
					const c = held.change;
					return json(200, { ok: true, change: { summary: `Moved ${c.ref} to ${c.to === "next" ? "Next" : c.to} on the list's lanes`, inverse: { action: "list-move", body: { list: "launch", ref: c.ref, lane: c.from, position: c.fromAt } } } });
				}
				if (req.method === "GET" && url.pathname === "/api/roadmap/list-board" && url.searchParams.get("id") === "launch") {
					const panels = (await pagePanels("projects-lists", listsContext(listLanes))).filter((p) => LIST_BOARD_PANELS.includes(p.id));
					return json(200, { panels });
				}
				entry.stray = true;
				res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("not found");
			} catch (error) {
				entry.stray = true;
				res.writeHead(500).end(String(error?.message ?? error));
			}
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { origin: `http://127.0.0.1:${server.address().port}`, requests, lanes: () => lanes, listLanes: () => listLanes, setListLanes: (next) => { listLanes = structuredClone(next); }, close: () => new Promise((resolve) => server.close(resolve)) };
}

export async function checkRoadmapDragBrowser({ chrome, sandbox = process.env.GITHUB_ACTIONS !== "true" } = {}) {
	// The golden is the page this check drives, and the context it draws the board from is the golden's own.
	assert.equal(String((await renderPage("project-roadmap", keptContext())).html), readFileSync(GOLDEN, "utf8"), "keptContext draws roadmap-kept.operator byte for byte");
	assert.equal(String((await renderPage("projects-lists", listsContext())).html), readFileSync(LIST_GOLDEN, "utf8"), "listsContext draws lists-board.operator byte for byte");
	const work = mkdtempSync(join(tmpdir(), "pd-roadmap-drag-"));
	const children = new Set();
	let server;
	let browser;
	try {
		server = await listen();
		mkdirSync(join(work, "chrome"));
		browser = await openChrome({ chrome, work: join(work, "chrome"), children, env: { HOME: join(work, "home") }, extraArgs: chromeLaunchArgs({ sandbox }), resolverRules: "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", captureStderr: true });
		const errors = [];
		const tab = await browser.openTarget();
		await tab.send("Page.enable");
		await tab.send("Runtime.enable");
		await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__csp=[];addEventListener('securitypolicyviolation',e=>__csp.push(e.effectiveDirective+':'+(e.blockedURI||e.sourceFile)));" });
		browser.event((m) => {
			if (m.sessionId === tab.sessionId && m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
			return false;
		}, "roadmap drag diagnostics", 300_000).catch(() => {});
		await tab.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
		const evaluate = async (expression) => {
			const r = await tab.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
			if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
			return r.result.value;
		};
		const until = async (expression, what) => {
			for (let i = 0; i < 100; i++) {
				if (await evaluate(expression)) return;
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			// What the page and the server saw, so a red run says why.
			const state = await evaluate("JSON.stringify({ csp: window.__csp, next: [...document.querySelectorAll('.rm-items[data-lane=\"next\"] > li')].map((li) => li.getAttribute('data-ref')), board: document.querySelector('[data-roadmap-board]')?.className, said: document.querySelector('[data-board-said]')?.textContent ?? null, chart: document.querySelector('[data-roadmap-move]')?.getAttribute('data-roadmap-move') ?? null, rows: [...document.querySelectorAll('.rm-chart .vis-labelset .vis-label')].map((l) => l.textContent.trim()) })").catch((e) => String(e));
			throw new Error(`timed out waiting for ${what}; the page: ${state}; the server: ${JSON.stringify(server.requests.map((r) => `${r.method} ${r.path}${r.search}${r.body ? ` ${JSON.stringify(r.body)}` : ""}`))}; errors: ${JSON.stringify(errors)}`);
		};
		const loaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "the roadmap page's load", 20_000);
		await tab.send("Page.navigate", { url: server.origin + PAGE });
		await loaded;
		await until("document.querySelector('.rm-lanes.rm-lanes--board') !== null", "the board's drag to mount");
		await evaluate("window.__notReloaded = 1");
		const order = (lane) => evaluate(`[...document.querySelectorAll('.rm-items[data-lane="${lane}"] > li.rm-item')].map((li) => li.getAttribute('data-ref'))`);
		// The middle of an item's link to its own page, which since #1674 is the item and is dragged by it (`.rg-i`; on a list's board
		// `.ll-i`, since #1720), or a point `dy` below an item's top edge. Both measured after the lanes are brought into view once, so neither point moves under the other.
		const point = (ref, dy = 0) => evaluate(`(() => { const li = [...document.querySelectorAll('li.rm-item[data-ref]')].find((x) => x.getAttribute('data-ref') === ${JSON.stringify(ref)}); const r = (li.querySelector(':scope > .rg-i') || li.querySelector(':scope > .ll-i')).getBoundingClientRect(); const box = li.getBoundingClientRect(); return { x: r.x + r.width / 2, y: (${dy} === 0 ? r.y + r.height / 2 : box.y + ${dy}) }; })()`);
		const drag = async (ref, onto, dy) => {
			await evaluate("document.querySelector('.rm-lanes').scrollIntoView({ block: 'start' })");
			const a = await point(ref);
			const b = await point(onto, dy);
			await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x, y: a.y });
			await tab.send("Input.dispatchMouseEvent", { type: "mousePressed", x: a.x, y: a.y, button: "left", buttons: 1, clickCount: 1 });
			// Issue #1363: up or down the item's own lane to the target's height first, then across to it, so the pointer enters
			// the target from its side at its top and never passes over the items above it in that lane: the place the item will
			// land opens as tall as the item, and the WorkRoadmapCalm card's items are tall enough that crossing one on the way would
			// move the place there.
			const steps = [[a.x, a.y, a.x, b.y, 10], [a.x, b.y, b.x, b.y, 20]];
			for (const [x0, y0, x1, y1, n] of steps) {
				for (let i = 1; i <= n; i++) {
					await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0 + (x1 - x0) * i / n, y: y0 + (y1 - y0) * i / n, button: "left", buttons: 1 });
					await new Promise((resolve) => setTimeout(resolve, 30));
				}
			}
			await new Promise((resolve) => setTimeout(resolve, 200));
			await tab.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x, y: b.y, button: "left", buttons: 0, clickCount: 1 });
		};
		const moves = (from) => server.requests.slice(from).filter((r) => r.path.startsWith("/api/"));
		const said = () => evaluate("(() => { const l = document.querySelector('[data-board-said]'); return l && !l.hidden ? { text: l.querySelector('.rm-moved__s').textContent, undo: !l.querySelector('[data-board-undo]').hidden } : null; })()");
		assert.deepEqual(await order("next"), [R(15), R(9)]);
		assert.deepEqual(await order("later"), [R(21)]);

		// Across lanes: Later's #21 into Next, just above #9 (a little below #9's top edge).
		let from = server.requests.length;
		await drag(R(21), R(9), 6);
		await until(`[...document.querySelectorAll('.rm-items[data-lane="next"] > li.rm-item')].length === 3 && !document.querySelector('[data-roadmap-board]').hasAttribute('aria-busy')`, "the board drawn again after the drop across lanes");
		const across = moves(from);
		assert.deepEqual(across.map((r) => `${r.method} ${r.path}`), ["POST /api/act/roadmap-move/preview", "POST /api/act/roadmap-move/confirm", "GET /api/roadmap/board"]);
		assert.deepEqual(across[0].body, { project: "web", lane: "next", ref: R(21), above: R(9) }, "the drop's body");
		assert.deepEqual(across[1].body, { ticket: "t-1" });
		assert.deepEqual(await order("next"), [R(15), R(21), R(9)], "drawn again from the server's lanes");
		assert.deepEqual(await order("later"), []);
		assert.deepEqual(await said(), { text: `Moved ${R(21)} to Next, 2 of 3.`, undo: true });

		// Within a lane: Next's #9 above #15 (a little below #15's top edge).
		from = server.requests.length;
		await until("document.querySelector('.rm-lanes.rm-lanes--board') !== null", "the board's drag mounted again");
		await drag(R(9), R(15), 6);
		await until(`(() => { const l = [...document.querySelectorAll('.rm-items[data-lane="next"] > li.rm-item')].map((li) => li.getAttribute('data-ref')); return l[0] === ${JSON.stringify(R(9))} && !document.querySelector('[data-roadmap-board]').hasAttribute('aria-busy'); })()`, "the board drawn again after the drop within a lane");
		const within = moves(from);
		assert.deepEqual(within.map((r) => `${r.method} ${r.path}`), ["POST /api/act/roadmap-move/preview", "POST /api/act/roadmap-move/confirm", "GET /api/roadmap/board"]);
		assert.deepEqual(within[0].body, { project: "web", lane: "next", ref: R(9), above: R(15) }, "the drop's body");
		assert.deepEqual(await order("next"), [R(9), R(15), R(21)]);
		assert.deepEqual(server.lanes().next, [R(9), R(15), R(21)]);
		assert.deepEqual(await said(), { text: `Moved ${R(9)} to Next, 1 of 3.`, undo: true });

		assert.equal(await evaluate("window.__notReloaded"), 1, "the page was never reloaded");
		assert.deepEqual(await evaluate("window.__csp"), [], "no CSP violation");

		// The timeline (#1294, drawn by the server since #1363): a row dragged by its label within its lane sends the same move,
		// and the drawing comes back from the server's lanes with the board, the page never reloaded.
		const open = async (address, what) => {
			const done = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", `${what}'s load`, 20_000);
			await tab.send("Page.navigate", { url: server.origin + address });
			await done;
		};
		await open(`${PAGE}?view=timeline#p-wrm-timeline`, "the timeline's tab");
		await until("document.querySelector('svg[data-roadmap-rows].gt--rows') !== null", "the timeline's row drag mounted");
		await evaluate("window.__notReloaded = 1");
		const rows = (lane) => evaluate(`[...document.querySelectorAll('svg[data-roadmap-rows] g.gt-row[data-lane="${lane}"]')].map((g) => g.getAttribute('data-ref'))`);
		const label = (ref) => evaluate(`(() => { const g = [...document.querySelectorAll('svg[data-roadmap-rows] g.gt-row[data-ref]')].find((x) => x.getAttribute('data-ref') === ${JSON.stringify(ref)}); const r = g.querySelector('.gt-hit').getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 }; })()`);
		assert.deepEqual(await rows("next"), [R(9), R(15), R(21)], "the timeline over the lanes as they are now");
		await evaluate("document.querySelector('#p-wrm-timeline .gt-wrap').scrollIntoView({ block: 'center' })");
		const ra = await label(R(21));
		const rb = await label(R(9));
		from = server.requests.length;
		await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: ra.x, y: ra.y });
		await tab.send("Input.dispatchMouseEvent", { type: "mousePressed", x: ra.x, y: ra.y, button: "left", buttons: 1, clickCount: 1 });
		for (let i = 1; i <= 16; i++) {
			await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: ra.x, y: ra.y + (rb.y - ra.y) * i / 16, button: "left", buttons: 1 });
			await new Promise((resolve) => setTimeout(resolve, 30));
		}
		assert.equal(await evaluate("document.querySelector('svg[data-roadmap-rows] .gt-drop') !== null && document.querySelector('svg[data-roadmap-rows] .gt-row--drag') !== null"), true, "the row follows the pointer and a line says where it lands");
		await tab.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: ra.x, y: rb.y, button: "left", buttons: 0, clickCount: 1 });
		await until(`(() => { const s = document.querySelector('[data-board-said]'); return s && !s.hidden && s.textContent.includes(${JSON.stringify(R(21))}) && !document.querySelector('[data-roadmap-board]').hasAttribute('aria-busy'); })()`, "the timeline drawn again after the row's drop");
		const timeline = moves(from);
		assert.deepEqual(timeline.map((r) => `${r.method} ${r.path}`), ["POST /api/act/roadmap-move/preview", "POST /api/act/roadmap-move/confirm", "GET /api/roadmap/board"]);
		assert.deepEqual(timeline[0].body, { project: "web", ref: R(21), lane: "next", above: R(9) }, "the row's drop");
		await until("document.querySelector('svg[data-roadmap-rows].gt--rows') !== null", "the timeline's row drag mounted again");
		assert.deepEqual(await rows("next"), [R(21), R(9), R(15)], "the timeline drawn again from the server's lanes");
		assert.deepEqual(await order("next"), [R(21), R(9), R(15)], "and the lanes with it");
		assert.deepEqual(await said(), { text: `Moved ${R(21)} to Next, 1 of 3.`, undo: true });
		// Let go where it was, a row sends nothing; Escape while it moves puts it back and sends nothing.
		from = server.requests.length;
		const rc = await label(R(15));
		await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rc.x, y: rc.y });
		await tab.send("Input.dispatchMouseEvent", { type: "mousePressed", x: rc.x, y: rc.y, button: "left", buttons: 1, clickCount: 1 });
		await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rc.x, y: rc.y - 40, button: "left", buttons: 1 });
		await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		assert.equal(await evaluate("document.querySelector('svg[data-roadmap-rows] .gt-row--drag') === null && !document.querySelector('svg[data-roadmap-rows] g.gt-row[transform]')"), true, "Escape puts the row back");
		await tab.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rc.x, y: rc.y - 40, button: "left", buttons: 0, clickCount: 1 });
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.deepEqual(moves(from), [], "nothing sent");
		assert.equal(await evaluate("window.__notReloaded"), 1, "the page was never reloaded");
		assert.deepEqual(await evaluate("window.__csp"), [], "no CSP violation");

		// Issue #1674, by goal: Next's #163 of Exports are stable onto the last row's Now, above #159. The drop names the row's goal; it is put
		// back and its preview says what it does to the goal, and only Confirm sends the move.
		await open(GOALS_PAGE, "the Roadmap by goal");
		await until("document.querySelector('.rm-lanes.rm-lanes--board') !== null", "the board by goal's drag to mount");
		const inRow = (goal, lane) => evaluate(`[...document.querySelectorAll('.rm-items[data-goal="${goal}"][data-lane="${lane}"] > li.rm-item')].map((li) => li.getAttribute('data-ref'))`);
		const stable = await evaluate(`document.querySelector('li.rm-item[data-ref="${A(163)}"]').closest('.rm-items').getAttribute('data-goal')`);
		assert.deepEqual([await inRow(stable, "next"), await inRow("none", "now")], [[A(163), A(170)], [A(159)]]);
		from = server.requests.length;
		await drag(A(163), A(159), 6);
		await until("document.querySelector('#confirm-slot [data-confirm]') !== null && !document.querySelector('[data-roadmap-board]').hasAttribute('aria-busy')", "the preview of the drop on another goal's row");
		const placed = moves(from);
		assert.deepEqual(placed.map((r) => `${r.method} ${r.path}`), ["POST /api/act/goal-place/preview", "GET /api/roadmap/board"], "nothing is made before Confirm");
		assert.deepEqual(placed[0].body, { project: "api", lane: "now", ref: A(163), above: A(159), goal: "none" }, "the drop names the row's goal");
		assert.deepEqual([await inRow(stable, "next"), await inRow("none", "now")], [[A(163), A(170)], [A(159)]], "until then the item stands where it stood");
		assert.match(await evaluate("document.querySelector('#confirm-slot').textContent"), /Exports are stable: 3 days of slack now, 5 then/);
		assert.equal(await evaluate("location.pathname"), GOALS_PAGE, "a drag of an item is no press on its link");
		await evaluate("document.querySelector('#confirm-slot [data-confirm]').click()");
		await until(`[...document.querySelectorAll('.rm-items[data-goal="none"][data-lane="now"] > li.rm-item')].length === 2`, "the move made after Confirm");
		assert.deepEqual([await inRow(stable, "next"), (await inRow("none", "now")).sort()], [[A(170)], [A(159), A(163)]]);
		assert.deepEqual(await evaluate("window.__csp"), [], "no CSP violation");
		// And a plain press on an item opens its page.
		assert.equal(await evaluate(`document.querySelector('li.rm-item[data-ref="${A(170)}"] > a.rg-i').getAttribute('href')`), "/projects/api/roadmap/github%3Aacme%2Fapi%23170");

		// A central list's board (Projects > Lists): the same drag, sent as list-move, drawn again from its own panels.
		const listLoaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "the Lists tab's load", 20_000);
		await tab.send("Page.navigate", { url: server.origin + LIST_PAGE });
		await listLoaded;
		await until("document.querySelector('.rm-lanes.rm-lanes--board[data-list-board]') !== null", "the list board's drag to mount");
		await evaluate("window.__notReloaded = 3");
		assert.deepEqual(await order("next"), [LIST_A3, R(15)]);
		assert.deepEqual(await order("later"), [R(21), LIST_A99]);
		from = server.requests.length;
		await drag(R(21), R(15), 6);
		await until(`[...document.querySelectorAll('.rm-items[data-lane="next"] > li.rm-item')].length === 3 && !document.querySelector('[data-list-board]').hasAttribute('aria-busy')`, "the list's board drawn again after the drop");
		const listed = moves(from);
		assert.deepEqual(listed.map((r) => `${r.method} ${r.path}${r.search}`), ["POST /api/act/list-move/preview", "POST /api/act/list-move/confirm", "GET /api/roadmap/list-board?id=launch"]);
		assert.deepEqual(listed[0].body, { list: "launch", lane: "next", ref: R(21), above: R(15) }, "the drop's body names the list");
		assert.deepEqual(await order("next"), [LIST_A3, R(21), R(15)], "drawn again from the server's lanes");
		assert.deepEqual(server.listLanes().next, [LIST_A3, R(21), R(15)]);
		assert.deepEqual(await said(), { text: `Moved ${R(21)} to Next on the list's lanes, 2 of 3.`, undo: true });
		assert.equal(await evaluate("window.__notReloaded"), 3, "the Lists tab was never reloaded");

		// Issue #1720: a lane longer than it shows at once. What the reader opened stays open when a move draws the board again, and the
		// button that was pressed keeps the focus, also where its task went behind the line of a lane that was closed.
		const down = async (ref, want, what) => {
			await evaluate(`(() => { const li = document.querySelector('li.rm-item[data-ref="${ref}"]'); li.querySelector('details.rm-move').open = true; const button = [...li.querySelectorAll('details.rm-move button')].find((b) => b.textContent.trim() === "Down"); button.focus(); button.click(); return true; })()`);
			await until(`JSON.stringify([...document.querySelectorAll('.rm-items[data-lane="later"] > li.rm-item')].map((li) => li.dataset.ref)) === ${JSON.stringify(JSON.stringify(want))} && !document.querySelector('[data-list-board]').hasAttribute('aria-busy')`, what);
			return evaluate(`(() => { const li = document.querySelector('li.rm-item[data-ref="${ref}"]'); const on = document.activeElement; return { open: document.querySelector('.ll-c[data-lane="later"] details.ll-more').open, shown: li.offsetParent !== null, focus: on?.closest('li.rm-item')?.dataset.ref ?? on?.localName }; })()`);
		};
		// A move between two other lanes: nothing of the opened lane is asked for, and it stays as the reader left it.
		server.setListLanes({ now: [], next: [R(12)], later: [LIST_A99, R(21), LIST_A3, R(15), R(30), "github:acme/api#4"], notPlanned: [] });
		const elsewhereLoaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "the long list's first load", 20_000);
		await tab.send("Page.navigate", { url: `${server.origin}${LIST_PAGE}?id=launch` });
		await elsewhereLoaded;
		await until("document.querySelector('.rm-lanes.rm-lanes--board[data-list-board]') !== null", "the long list's drag to mount");
		await evaluate(`(() => { document.querySelector('.ll-c[data-lane="later"] details.ll-more > summary').click(); const li = document.querySelector('li.rm-item[data-ref="${R(12)}"]'); li.querySelector('details.rm-move').open = true; [...li.querySelectorAll('details.rm-move button')].find((b) => b.textContent.trim() === "To Now").click(); return true; })()`);
		await until(`document.querySelector('.rm-items[data-lane="now"] > li.rm-item[data-ref="${R(12)}"]') !== null && !document.querySelector('[data-list-board]').hasAttribute('aria-busy')`, "the task in Now");
		assert.equal(await evaluate(`document.querySelector('.ll-c[data-lane="later"] details.ll-more').open`), true, "another lane that was opened stays open");
		const long = [LIST_A99, R(21), LIST_A3, R(15), R(30), "github:acme/api#4"];
		const swapped = [LIST_A99, R(21), LIST_A3, R(30), R(15), "github:acme/api#4"];
		for (const opened of [true, false]) {
			server.setListLanes({ now: [R(12)], next: [], later: long, notPlanned: [] });
			const longLoaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "the long list's load", 20_000);
			await tab.send("Page.navigate", { url: `${server.origin}${LIST_PAGE}?id=launch` });
			await longLoaded;
			await until("document.querySelector('.rm-lanes.rm-lanes--board[data-list-board]') !== null", "the long list's drag to mount");
			assert.equal(await evaluate(`document.querySelector('li.rm-item[data-ref="${R(30)}"]').offsetParent === null`), true, "the fifth task of a lane is behind its line");
			if (opened) await evaluate(`document.querySelector('.ll-c[data-lane="later"] details.ll-more > summary').click()`);
			assert.deepEqual(await down(R(15), swapped, "the task one place down"), { open: true, shown: true, focus: R(15) }, opened ? "an opened lane stays open" : "a closed lane opens for the task that went behind its line");
		}

		// Issue #1363: a roadmap item's page, an ask of the host still waiting (being added). It has no board to draw again, so it
		// reads itself again every few seconds while nobody has written in its boxes, and not once one holds what a person wrote.
		const itemLoads = () => server.requests.filter((r) => r.method === "GET" && r.path === ITEM_PAGE).length;
		const itemLoaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "the item page's load", 20_000);
		await tab.send("Page.navigate", { url: server.origin + ITEM_PAGE });
		await itemLoaded;
		assert.equal(await evaluate("document.body.getAttribute('data-page') === 'project-roadmap-item' && document.querySelector('[data-roadmap-asks-pending]') !== null"), true, "an ask waits on the item's page");
		await evaluate("window.__notReloaded = 4");
		const settle = async (what, ok) => {
			for (let i = 0; i < 120; i++) {
				const got = await evaluate(ok).catch(() => false);
				if (got) return;
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			throw new Error(`timed out waiting for ${what}`);
		};
		await settle("the item's page to read itself again", `document.readyState === "complete" && window.__notReloaded === undefined`);
		assert.equal(itemLoads(), 2, "read again once, a few seconds on");
		await evaluate("(() => { const box = document.querySelector('#wri-off input[name=item]'); box.value = 'github:acme/web#45'; window.__notReloaded = 5; return true; })()");
		await new Promise((resolve) => setTimeout(resolve, 7_000));
		assert.equal(itemLoads(), 2, "not read again while a box holds what a person wrote");
		assert.equal(await evaluate("window.__notReloaded"), 5, "the item's page kept what was written");

		assert.deepEqual(await evaluate("window.__csp"), [], "no CSP violation");
		assert.deepEqual(errors, [], "no page error");
		assert.deepEqual(server.requests.filter((r) => r.stray).map((r) => `${r.method} ${r.path}`), [], "nothing asked that the console does not serve");
		return { ok: true, drops: [across[0].body, within[0].body, timeline[0].body, placed[0].body, listed[0].body], next: server.lanes().next, listNext: server.listLanes().next, browser: (await tab.send("Browser.getVersion")).product };
	} finally {
		try {
			await browser?.close();
		} finally {
			browser?.removeSingleton?.();
			for (const child of children) child.kill?.("SIGKILL");
			await server?.close();
			rmSync(work, { recursive: true, force: true });
		}
	}
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const chrome = findChrome()?.path;
	if (!chrome) {
		if (process.argv.includes("--require")) {
			console.error("::error::console-roadmap-drag-browser: no Chrome (set CHROME)");
			process.exit(1);
		}
		console.log("console-roadmap-drag-browser: no Chrome, skipped");
		process.exit(0);
	}
	try {
		console.log(JSON.stringify(await checkRoadmapDragBrowser({ chrome })));
	} catch (error) {
		console.error(`::error::console-roadmap-drag-browser: ${error?.stack ?? error}`);
		process.exit(1);
	}
}
