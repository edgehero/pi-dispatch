#!/usr/bin/env node
/**
 * The Tasks board in a real browser (issue #1357), under the console's real security headers and its CSP: what only a
 * browser can say of it, since the script's own tests have no layout. Run by the width check after its golden runs
 * (`console-width-check.mjs`), as the Roadmap tab's drag check is, so it adds no check name of its own.
 *
 *   node .github/scripts/console-tasks-browser.mjs [--require]
 *
 * A server on 127.0.0.1 plays the console: the page's goldens, its real stylesheet and script (`answerStatic`), the page's
 * event stream, which this check writes to as the live hub does, and the preview of an answer. It fails unless:
 *   - a task opened by its address has its lane in view, sideways alone (the page itself stays where its address puts it), and
 *     the board starts at a whole lane, none cut through its words;
 *   - a live update of the board leaves the reader where they were: the lanes' own scroll, the page's, and the focus on the
 *     lanes, which the arrow keys scroll; and one of the open task leaves its folds as the reader left them;
 *   - the console's REAL previews of a choice and of an approval (`answer-previews.json`, which a test of the console writes)
 *     open above the lanes, the card that asked ringed, and in the open task's panel right under what asked; at each size in
 *     `SIZES` their Confirm and Cancel are inside the window with nothing over them, the phone's tab bar included, a bar
 *     that fits shows whole, and all of the answer shows, none cut off;
 *   - a preview taller than the window, by its own lines and not by this machine's fonts, opens at its foot with both in
 *     view at each size, and one that fits the window but not above the tab bar does too;
 *   - no live update moves a tall preview in the window, at its foot or where a reader scrolled up to its lines;
 *   - in the open task, an answer in a person's own words previews right under its box, its Confirm in the window, the words
 *     still in the box;
 *   - on Needs you, the list of everything that waits, an approval's preview opens above the rows, the row that asked ringed,
 *     its Confirm in the window at each size; every button of every row is inside the card at 1440, 1280 and 1181 px before
 *     anything is scrolled; and an update of the list leaves the reader's place in a table wider than a phone;
 *   - the board's next update waits while one is open, and on Cancel lands, the focus back on the button;
 *   - on a task's own page the previews open right under the form that asked with their Confirm in the window; the form sends
 *     the row a person picked or the words they wrote, and nothing before they picked one; typing in a row's box picks it; and
 *     an update of the request waits while a person writes;
 *   - a set of questions (issue #1566) stands one question at a time with the picked choice alone explained beside it; Use this
 *     answer goes to the next with the focus on its heading, which stands in the window under the questions across the top;
 *     nothing is asked of the server before Send, an update waits while it is half answered, its REAL preview opens under it
 *     with every answer, and it never goes sideways;
 *   - Decide now (issue #1240), pressed on Needs you in the row it is on, rings that row clear of its words, says what it waits for
 *     in the window while the console stops the council's job, and the page that comes names who has the request and opens it;
 *   - on seven kinds of page (`LANDS`), each pressed where its button is, far down it, a change that was made is read where it
 *     ends: the page that comes has its done banner in the window with nothing over it and the focus on its title, also once
 *     the page is whole, whether a person confirmed it or the page did, and at each size;
 *   - New task (issue #1358) opens its REAL preview inside its dialog, under the form that asked, at each size with its Confirm
 *     and Cancel in the window and nothing over them; the board behind takes no focus and no click; and what a person wrote
 *     is there again after Escape and a way back, in this tab alone; confirmed, the page of what became of it has its done banner in
 *     the window with the focus on its title;
 *   - and its form as a keyboard and a mouse have it: Enter in Title asks for Create task, Escape closes an open preview
 *     before the dialog, Let pi start right away taken off changes the steps and the cost, the project pill is its list
 *     wherever it is pressed (Home's too), every text box shows its focus, and the fields are one height;
 *   - pi's draft of a task (issue #1358 part 2): the Draft button stands in one form and sends another, with the words as they
 *     stand in the box; its REAL preview opens above the words at each size, its Confirm in the window; the confirm leads to the
 *     draft's own page; a draft that is done opens by itself where nothing was written and never where something was, and what
 *     was written comes back on Put mine back; and a panel with nothing to say takes no room;
 *   - a task on a folder (issue #1358 part 3): its form sends the folder by its place and never its path, its confirm leads to the
 *     task's own page, and there Apply, Run it again and Drop it each open their REAL preview right under what pi said, at each size
 *     with its Confirm in the window, whatever the change below it holds; what a person says to pi is sent as they wrote it, and a
 *     line of the change scrolls in its own box, never the page;
 *   - a To do (issue #1470) on its task's page and on Home: a step pressed with the mouse and with Space is ticked and taken back
 *     where it stands, with no bar, no banner and nothing scrolled, the focus still on it and what is typed beside it kept; its
 *     form has no field before a way is picked and that way's own after it, by the arrow keys too, and sends nothing while what it needs is
 *     empty; its REAL previews of a report and of an order open right under it at each size with their Confirm in the window, send those
 *     fields alone, and land on the task without the choice in its address; a live update keeps what is typed; a report in line is taken
 *     back from its own button; and neither page goes sideways on a phone;
 *   - no CSP violation, no page error, and no request the server does not serve.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openChrome } from "../../launch/chrome-pipe.mjs";
import { pageLeft, readAgain } from "./browser-input.mjs";
import { chromeLaunchArgs, findChrome } from "./console-width-check.mjs";
import { doneBannerHtml } from "../../admin/src/console/confirm-view.mjs";
import { applySecurityHeaders } from "../../admin/src/console/headers.mjs";
import { answerStatic, STATIC_ASSETS } from "../../admin/src/console/static-assets.mjs";
import { todoStepsInner } from "../../admin/src/console/todo-part.mjs";

const golden = (state) => readFileSync(new URL(`../../admin/test/fixtures/console/panels/${state}.operator.html`, import.meta.url), "utf8");
/** The address each golden is served at, whose `open` is the one its golden was drawn for. */
const PAGES = Object.freeze({ "/tasks?open=github:acme/web%23516": "tasks-ready", "/tasks?open=github:acme/api%23131": "tasks-asks", "/tasks?open=github:acme/web%23415": "tasks-approval", "/tasks?open=github:acme/docs%2388": "tasks-words", "/parked": "needs-story", "/parked?raised": "needs-raised", "/parked?raised&kind=do": "needs-raised-do", "/parked?kind=do": "needs-story-do", "/?kind=do": "overview-decisions-do", "/tasks/new?project=web": "task-new", "/tasks/new?ask=0123456789abcdef": "task-new-pending", "/tasks/new?project=billing&automation=4": "task-new-choices", "/tasks/new?project=ops&folder=0": "task-new-folder", "/tasks/local%3Aops%2315": "task-folder-change", "/tasks/local%3Aops%2315?change=1": "task-folder-seen", "/tasks/local%3Aops%2315?kept": "task-folder-kept", "/": "../overview", "/?todo": "overview-todo", "/tasks/github%3Aacme%2Fdocs%2393?do=done": "task-todo-done", "/tasks/github%3Aacme%2Fdocs%2393?do=remind": "task-todo-remind", "/tasks/github%3Aacme%2Fdocs%2393?held": "task-todo-held", "/tasks/github%3Aacme%2Fdocs%2393?reported": "task-todo-reported" });
/** A To do's own page, whose address has no choice in it, and the id its form, its steps and its preview name it by. */
const TODO = "/tasks/github%3Aacme%2Fdocs%2393";
const TODO_STEPS = [...golden("task-todo").matchAll(/data-type="int"><label><input type="checkbox"[^>]*><span>([^<]+)<\/span>/g)].map((m) => m[1]);
/** A set of questions on its task's own page (issue #1566). */
const SET_PAGE = "/tasks/github%3Aacme%2Fapi%23131?set";
const FOLDER_TASK = "/tasks/local%3Aops%2315";
const DRAFT_ID = "fedcba9876543210";
const DRAFT_PAGE = `/tasks/new?draft=${DRAFT_ID}`;
/** The previews a person opens on those pages, in the console's own words: the page, the button, and the card it is on. */
const PREVIEWS = JSON.parse(readFileSync(new URL("../../admin/test/fixtures/console/answer-previews.json", import.meta.url), "utf8"));
const ASKS = Object.freeze([
	{ what: "a choice", path: "/tasks?open=github:acme/api%23131", button: "Per API key", card: "api#131", html: PREVIEWS.choice },
	{ what: "an approval", path: "/tasks?open=github:acme/web%23415", button: "Approve $8.00", card: "web#415", html: PREVIEWS.approval },
]);
/** A task's own page with its question and with its approval, and that approval as a request with no suggestion draws it. */
const TASK = Object.freeze({ question: "/tasks/github%3Aacme%2Fapi%23131", approval: "/tasks/github%3Aacme%2Fweb%23415", unsuggested: "/tasks/github%3Aacme%2Fweb%23415?draft=own" });
const taskPage = (url) => golden(url === TASK.question ? "task-question" : "task-approval").replace(...(url === TASK.unsuggested ? [' value="approve" data-key="decision" checked>', ' value="approve" data-key="decision" required>'] : ["", ""]));
/**
 * A change on each kind of page, at the address its stored page is served at: the last button there of that action, and
 * whether the page confirms it itself (`atOnce`).
 */
const LANDS = Object.freeze([
	{ what: "Home", path: "/?kind=do", page: "overview-decisions-do", action: "retry-failed" },
	{ what: "the board", path: "/tasks?follow", page: "tasks-follow-ups", action: "follow-up-stop", atOnce: true },
	{ what: "Needs you", path: "/parked?raised&kind=do", page: "needs-raised-do", action: "follow-up-stop", atOnce: true },
	{ what: "a task", path: "/tasks/github%3Aacme%2Fweb%23704", page: "task-follow-stopped", action: "task-end" },
	{ what: "an automation", path: "/automation/triggers/0", page: "trigger-follow-up", action: "trigger-follow-up", atOnce: true },
	{ what: "Jobs", path: "/fleet/jobs", page: "jobs-running", action: "retry-failed" },
	{ what: "With the council", path: "/parked?council", page: "needs-council", action: "council-take-over", take: true },
]);
/** What the console says after Decide now: who has the request, and the way to it. */
const TAKEN = Object.freeze({ summary: "You decide web#540 (gh-5401) now, in place of web's council", by: "ops", auditSeq: 7, undo: "The council is not asked about this request again. The votes it had stay on its page.", open: { label: "Open web#540", href: "/tasks/github%3Aacme%2Fweb%23540" } });
/** The page as the console draws it after the change: its banner right under the page's head. */
const landed = ({ page, take = false }) => {
	const html = golden(page);
	const head = html.indexOf("\n", html.indexOf('<div class="wf-head">')) + 1;
	return `${html.slice(0, head)}${doneBannerHtml(take ? TAKEN : { summary: "One more follow-up asked for on web#704", by: "ops", auditSeq: 7, undo: "stop following it" })}${html.slice(head)}`;
};
/** A desktop's window, a laptop's and a phone's. */
const SIZES = Object.freeze([[1440, 900], [1280, 800], [390, 844]]);

/** The console's side: the pages, the stream the check writes panels to, and an answer's preview. */
async function listen() {
	const requests = [];
	const streams = new Set();
	const serving = { preview: PREVIEWS.choice, atOnce: false, done: false, hold: false, release: null, draft: "task-draft-running", ticks: new Set() };
	const server = createServer((req, res) => {
		applySecurityHeaders(res);
		const url = new URL(req.url, "http://127.0.0.1");
		const entry = { method: req.method, path: url.pathname };
		requests.push(entry);
		const json = (status, body) => res.writeHead(status, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(body));
		const lands = LANDS.find((l) => l.path === req.url);
		if (req.method === "GET" && lands !== undefined && (serving.done || !Object.hasOwn(PAGES, req.url))) return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(serving.done ? landed(lands) : golden(lands.page));
		const act = /^\/api\/act\/([a-z-]+)\/(preview|confirm)$/.exec(url.pathname);
		if (req.method === "POST" && act !== null && LANDS.some((l) => l.action === act[1])) {
			req.resume();
			return req.on("end", () => {
				if (act[2] === "preview") return json(200, { ticket: "t-2", html: serving.preview, ...(serving.atOnce ? { atOnce: true } : {}) });
				const answer = () => { serving.done = true; json(200, { ok: true }); };
				// A worker that has to stop a job first: the answer waits until the check has looked.
				if (serving.hold) serving.release = answer;
				else answer();
			});
		}
		if (req.method === "GET" && Object.hasOwn(PAGES, req.url)) return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(golden(PAGES[req.url]));
		if (req.method === "GET" && Object.values(TASK).includes(req.url)) return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(taskPage(req.url));
		if (req.method === "GET" && req.url === SET_PAGE) return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(golden("task-set"));
		// A To do (issue #1470): its page, with the banner of what was just confirmed, and a tick as the console makes one, its steps drawn by its own module.
		if (req.method === "GET" && req.url === TODO) return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(serving.done ? landed({ page: "task-todo-reported" }) : golden("task-todo"));
		const todo = /^\/api\/act\/(todo-tick|todo-report|todo-hold|answer-withdraw)\/(preview|confirm)$/.exec(url.pathname);
		if (req.method === "POST" && todo !== null) {
			const chunks = [];
			req.on("data", (chunk) => chunks.push(chunk));
			return req.on("end", () => {
				entry.body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
				if (todo[1] !== "todo-tick") return json(200, todo[2] === "preview" ? { ticket: "t-todo", html: serving.preview } : ((serving.done = true), { ok: true }));
				if (todo[2] === "preview" && serving.refuseTick) return json(409, { error: "pi asked for this again since the page was drawn" });
				if (todo[2] === "preview") { serving.tick = entry.body; return json(200, { ticket: "t-tick", atOnce: true, paid: false, html: serving.preview }); }
				if (serving.tick.done) serving.ticks.add(serving.tick.steps); else serving.ticks.delete(serving.tick.steps);
				const steps = TODO_STEPS.map((text, i) => (serving.ticks.has(i + 1) ? { text, done: true, at: Date.now(), by: "ops" } : { text, done: false }));
				const drawn = (full) => String(todoStepsInner({ id: serving.tick.questionId, generation: 1 }, { steps }, { now: Date.now(), act: true, full }));
				return json(200, { ok: true, stepsHtml: { row: drawn(false), full: drawn(true) } });
			});
		}
		// A draft's page is where that draft stands now, as the console's own is.
		if (req.method === "GET" && (req.url === DRAFT_PAGE || req.url.startsWith(`${DRAFT_PAGE}&`))) return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(golden(serving.draft));
		if (req.method === "POST" && url.pathname === "/api/act/folder-task-create/confirm") return json(200, { ok: true, folderTask: "local:ops#15" });
		if (req.method === "POST" && url.pathname === "/api/act/task-draft/confirm") return json(200, { ok: true, taskDraft: DRAFT_ID });
		if (req.method === "GET" && Object.hasOwn(STATIC_ASSETS, url.pathname)) return answerStatic(req, res, STATIC_ASSETS[url.pathname]);
		if (req.method === "GET" && url.pathname === "/favicon.ico") return res.writeHead(204).end();
		if (req.method === "GET" && url.pathname === "/api/whoami") return json(200, {});
		if (req.method === "GET" && url.pathname === "/api/events") {
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" }).write("event: fresh\ndata: {}\n\n");
			streams.add(res);
			return req.on("close", () => streams.delete(res));
		}
		if (req.method === "POST" && ["/api/act/parked-answer/preview", "/api/act/task-create/preview", "/api/act/task-draft/preview", "/api/act/folder-task-create/preview", "/api/act/folder-task-apply/preview", "/api/act/folder-task-again/preview", "/api/act/folder-task-put-back/preview"].includes(url.pathname)) {
			const chunks = [];
			req.on("data", (chunk) => chunks.push(chunk));
			return req.on("end", () => { entry.body = JSON.parse(Buffer.concat(chunks).toString("utf8")); json(200, { ticket: "t-1", html: serving.preview }); });
		}
		// Create task's answer names the ask, whose page the browser goes to.
		if (req.method === "POST" && url.pathname === "/api/act/task-create/confirm") {
			req.resume();
			return req.on("end", () => json(200, { ok: true, taskAsk: "0123456789abcdef" }));
		}
		entry.stray = true;
		res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("not found");
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		origin: `http://127.0.0.1:${server.address().port}`, requests, serving, live: () => streams.size,
		push: (id, html) => { for (const res of streams) res.write(`event: panel\ndata: ${JSON.stringify({ id, html })}\n\n`); },
		close: () => { for (const res of streams) res.end(); server.closeAllConnections?.(); return new Promise((resolve) => server.close(resolve)); },
	};
}

export async function checkTasksBrowser({ chrome, sandbox = process.env.GITHUB_ACTIONS !== "true" } = {}) {
	const work = mkdtempSync(join(tmpdir(), "pd-tasks-board-"));
	const children = new Set();
	let server;
	let browser;
	try {
		server = await listen();
		mkdirSync(join(work, "chrome"));
		browser = await openChrome({ chrome, work: join(work, "chrome"), children, env: { HOME: join(work, "home") }, extraArgs: chromeLaunchArgs({ sandbox }), resolverRules: "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1" });
		const errors = [];
		const tab = await browser.openTarget();
		await tab.send("Page.enable");
		await tab.send("Runtime.enable");
		await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__csp=[];addEventListener('securitypolicyviolation',e=>__csp.push(e.effectiveDirective+':'+(e.blockedURI||e.sourceFile)));" });
		browser.event((m) => {
			if (m.sessionId === tab.sessionId && m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
			return false;
		}, "tasks board diagnostics", 300_000).catch(() => {});
		const size = (width, height) => tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
		await size(1280, 800);
		const evaluate = async (expression) => {
			const r = await tab.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
			if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
			return r.result.value;
		};
		const until = async (expression, what) => {
			for (let i = 0; i < 100; i++) {
				try { if (await evaluate(expression)) return; } catch (error) { if (!pageLeft(error)) throw error; }
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
			throw new Error(`timed out waiting for ${what}; the page: ${await readAgain(evaluate, "JSON.stringify({ at: location.href, csp: window.__csp, focus: document.activeElement?.outerHTML.slice(0, 200) ?? null, slot: document.getElementById('confirm-slot')?.outerHTML.slice(0, 300) ?? null })")}; the server: ${JSON.stringify(server.requests)}`);
		};
		const open = async (path, ready = "document.querySelector('.lanes, #p-wrq-needs .wt, .wf-dlg, .wf-compose, #p-wt-ask') !== null", { live = true } = {}) => {
			const loaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", `the load of ${path}`, 20_000);
			await tab.send("Page.navigate", { url: server.origin + path });
			await loaded;
			await until(ready, "the page");
			if (!live) return;
			for (let i = 0; i < 100 && server.live() === 0; i++) await new Promise((resolve) => setTimeout(resolve, 50));
			assert.ok(server.live() > 0, "the page's stream is open");
		};
		const click = async (at) => {
			for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await tab.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
		};
		const place = () => evaluate("(() => { const l = document.querySelector('.lanes'); return { left: Math.round(l.scrollLeft), top: Math.round(scrollY), focus: document.activeElement === l ? 'the lanes' : document.activeElement.outerHTML.slice(0, 80) }; })()");

		// A task in the fifth of six lanes, opened by its address: its lane is in view, and the page has not moved.
		await open("/tasks?open=github:acme/web%23516");
		const shown = await evaluate("(() => { const l = document.querySelector('.lanes').getBoundingClientRect(); const c = document.querySelector('.tk--open').closest('.ln').getBoundingClientRect(); return { lane: document.querySelector('.tk--open').closest('.ln').id, left: c.left - l.left, right: l.right - c.right, left0: document.querySelector('.lanes').scrollLeft, top: scrollY }; })()");
		assert.equal(shown.lane, "lane-merge");
		assert.ok(shown.left >= -1 && shown.right >= -1, `the open task's lane is whole in view: ${JSON.stringify(shown)}`);
		assert.ok(shown.left0 > 0 && shown.top === 0, `by the board's own scroll alone: ${JSON.stringify(shown)}`);

		// A live update, with the reader somewhere else on the board and down the page, the board scrolled with the keyboard.
		const reader = await evaluate("(() => { const l = document.querySelector('.lanes'); l.scrollLeft = 260; scrollTo(0, 320); l.focus({ preventScroll: true }); return { left: Math.round(l.scrollLeft), top: Math.round(scrollY) }; })()");
		assert.ok(reader.left > 0 && reader.top > 0, "there is something to lose");
		const markup = await evaluate("document.getElementById('p-wb-board').innerHTML");
		server.push("p-wb-board", markup.replace("52m", "53m"));
		await until("document.getElementById('p-wb-board').textContent.includes('53m')", "the board's update");
		await new Promise((resolve) => setTimeout(resolve, 100));
		assert.deepEqual(await place(), { ...reader, focus: "the lanes" }, "the update leaves the reader where they were");

		// Every preview where a person opens it: above the lanes for a card's button, under what asked for the open task's, and
		// its Confirm and Cancel in the window, whole and with nothing over them, at each size. The window ends for a reader at
		// the phone's tab bar (`foot`); a bar that fits above it shows whole, and a taller one its foot.
		const press = (scope, button) => evaluate(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(scope)} + ' form[data-action="parked-answer"] button')].find((x) => x.textContent === ${JSON.stringify(button)}); b.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
		const previewed = async (what) => until("document.querySelector('#confirm-slot .pv .nt-s') !== null && document.querySelector('#confirm-slot [data-confirm]')?.disabled === false && document.querySelector('#confirm-slot [data-expires]') !== null", what);
		const BAR = `(() => {
			const s = document.getElementById('confirm-slot'), a = s.querySelector('.diff'), tabs = document.querySelector('.wf-tabbar').getBoundingClientRect();
			const foot = tabs.height > 0 ? tabs.top : innerHeight, b = s.getBoundingClientRect(), r = s.querySelector('[data-confirm]').getBoundingClientRect();
			const clear = (e) => { const x = e.getBoundingClientRect(); return x.top >= 0 && x.bottom <= foot && x.left >= 0 && x.right <= innerWidth && [x.top + 2, x.bottom - 2].every((y) => e.contains(document.elementFromPoint(x.x + x.width / 2, y))); };
			return {
				after: s.previousElementSibling?.className ?? null, before: s.nextElementSibling?.className ?? null, ringed: [...document.querySelectorAll('.tk--asked .ny__ref, tr.tk--asked .wt__t > .link')].map((x) => x.textContent),
				wide: Math.round(b.width), high: Math.round(b.height), top: Math.round(b.top), foot: Math.round(foot), confirm: [Math.round(r.top), Math.round(r.bottom)], shows: [...s.querySelectorAll('[data-confirm], [data-cancel]')].map(clear).join() === 'true,true',
				placed: b.height <= foot ? b.top >= -0.5 && b.bottom <= foot + 0.5 : Math.abs(b.bottom - foot) <= 1,
				title: Math.round(s.querySelector('.pv > h2, .confirm__h').getBoundingClientRect().top), answer: a?.textContent ?? null, cut: a === null ? 0 : a.scrollWidth - a.clientWidth, sideways: document.documentElement.scrollWidth - innerWidth,
			};
		})()`;
		const inView = (bar, said) => {
			assert.ok(bar.shows, `its Confirm and Cancel are in the window, with nothing over them: ${said}`);
			assert.ok(bar.placed, `whole where it fits, else at its foot: ${said}`);
		};
		const previews = [];
		for (const [width, height] of SIZES) {
			await size(width, height);
			for (const ask of ASKS) {
				server.serving.preview = ask.html;
				for (const scope of ["#lane-you", "#p-wb-panel"]) {
					await open(ask.path);
					if (scope === "#lane-you") {
						const edge = await evaluate("(() => { const l = document.querySelector('.lanes').getBoundingClientRect(); return Math.min(...[...document.querySelectorAll('.ln')].map((x) => Math.abs(x.getBoundingClientRect().left - l.left))); })()");
						assert.ok(edge <= 1, `at ${width}x${height} the board opens on a whole lane, ${edge} px off`);
					}
					await click(await press(scope, ask.button));
					await previewed(`${ask.what}'s preview`);
					const bar = await evaluate(BAR);
					const said = `${ask.what} at ${width}x${height}, from ${scope}: ${JSON.stringify(bar)}`;
					if (scope === "#lane-you") assert.ok(bar.before === "lanes" && bar.ringed.length === 1 && bar.ringed[0] === ask.card, `above the lanes, its card ringed: ${said}`);
					else assert.ok(bar.after === "ny ny--full" && bar.ringed.length === 0, `right under what asks: ${said}`);
					inView(bar, said);
					assert.ok(bar.cut <= 0 && bar.sideways <= 0, `nothing of it is cut off: ${said}`);
					previews.push([ask.what, `${width}x${height}`, scope, bar.wide, bar.high, ...bar.confirm].join(" "));
				}
			}
		}
		// An answer in a person's own words: the box is under the request, and its preview right under the box.
		for (const [width, height] of SIZES) {
			await size(width, height);
			server.serving.preview = PREVIEWS.choice;
			await open("/tasks?open=github:acme/docs%2388");
			await evaluate("document.querySelector('#p-wb-panel textarea[name=\"text\"]').value = 'On the docs site.'");
			await click(await press("#p-wb-panel", "Preview the answer"));
			await previewed("an answer in words");
			const bar = await evaluate(BAR);
			const under = await evaluate("(() => { const form = document.querySelector('#p-wb-panel textarea[name=\"text\"]').closest('form'); const s = document.getElementById('confirm-slot'); return { next: form.nextElementSibling === s || form.contains(s), kept: form.querySelector('textarea').value }; })()");
			const said = `an answer in words at ${width}x${height}: ${JSON.stringify({ ...bar, ...under })}`;
			assert.ok(under.next, `right under its box: ${said}`);
			inView(bar, said);
			assert.ok(bar.cut <= 0 && bar.sideways <= 0, `nothing of it is cut off: ${said}`);
			assert.equal(under.kept, "On the docs site.", "the words stay in the box");
			previews.push(["an answer in words", `${width}x${height}`, "#p-wb-panel", bar.wide, bar.high, ...bar.confirm].join(" "));
		}
		// On Needs you: the list's rows are a table's, so the preview opens above them all, the one that asked ringed.
		for (const [width, height] of SIZES) {
			await size(width, height);
			server.serving.preview = ASKS[1].html;
			await open("/parked");
			await click(await press("#p-wrq-needs", ASKS[1].button));
			await previewed("an approval's preview on Needs you");
			const bar = await evaluate(BAR);
			const said = `an approval at ${width}x${height}, from the list: ${JSON.stringify(bar)}`;
			assert.ok(bar.before === "wt-wrap" && bar.ringed.length === 1 && bar.ringed[0] === ASKS[1].card, `above the rows, its row ringed: ${said}`);
			inView(bar, said);
			assert.ok(bar.cut <= 0 && bar.sideways <= 0, `nothing of it is cut off: ${said}`);
			previews.push(["a row's approval", `${width}x${height}`, "#p-wrq-needs", bar.wide, bar.high, ...bar.confirm].join(" "));
		}
		// Every button of every row is in the list's card as the page opens, at the widths a computer has it, beside the two side
		// cards or over them: the table scrolls in its own box, so a button past its edge is cut with nothing on the page to say
		// so. Nothing is scrolled first, and both lists are measured, each in its tabs (#1573): the story's, and the longest words the lanes raise.
		for (const [width, height] of [[1440, 900], [1280, 800], [1181, 800]]) {
			await size(width, height);
			let rows = 0;
			for (const path of ["/parked", "/parked?kind=do", "/parked?raised", "/parked?raised&kind=do"]) {
				await open(path);
				const list = await evaluate("(() => { const wrap = document.querySelector('#p-wrq-needs .wt-wrap'); const box = wrap.getBoundingClientRect(); const acts = [...wrap.querySelectorAll('tbody .btn')].map((b) => { const r = b.getBoundingClientRect(); return { label: b.textContent, left: Math.round(r.left - box.left), right: Math.round(box.right - r.right) }; }); return { rows: wrap.querySelectorAll('tbody tr').length, scrolled: wrap.scrollLeft, acts }; })()");
				assert.ok(list.rows > 0 && list.acts.length >= list.rows && list.scrolled === 0, `${path} at ${width}: ${JSON.stringify(list)}`);
				assert.deepEqual(list.acts.filter((b) => b.left < 0 || b.right < 0), [], `${path} at ${width}: a row's button is cut off by its own card`);
				rows += list.rows;
			}
			assert.ok(rows >= 16, `both lists were there to measure at ${width}: ${rows} rows`);
		}
		await size(...SIZES.at(-1));
		// A phone's reader, scrolled sideways to a row's buttons and down the list, keeps both across an update.
		await open("/parked");
		const inList = await evaluate("(() => { const w = document.querySelector('#p-wrq-needs .wt-wrap'); w.scrollLeft = 200; scrollTo(0, 420); return { left: Math.round(w.scrollLeft), top: Math.round(scrollY) }; })()");
		assert.ok(inList.left > 0 && inList.top > 0, "there is something to lose in the list");
		// An update here moves the instant and not its words: the page says those again from the <time> (#1325).
		server.push("p-wrq-needs", (await evaluate("document.getElementById('p-wrq-needs').innerHTML")).replaceAll("15:13:08.000Z", "15:12:08.000Z"));
		await until("document.getElementById('p-wrq-needs').textContent.includes('27m')", "the list's update");
		await new Promise((resolve) => setTimeout(resolve, 100));
		assert.deepEqual(await evaluate("(() => { const w = document.querySelector('#p-wrq-needs .wt-wrap'); return { left: Math.round(w.scrollLeft), top: Math.round(scrollY) }; })()"), inList, "the list's update leaves the reader where they were");
		// The ? of a card's head (#1325) with real presses, which move the focus as no unit test's do: a press on its own words, or one on
		// its link before the click is sent, takes the focus from the ? to <main>, which holds the popover, and once shut it there.
		await size(1440, 900);
		await open("/parked");
		const tip = "#p-wrq-needs details.wf-tip";
		const tipOpen = () => evaluate(`document.querySelector(${JSON.stringify(tip)}).open`);
		const centre = (selector) => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
		const mouse = (type, at, buttons) => tab.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" && buttons === 0 ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
		await click(await centre(`${tip} > summary`));
		assert.equal(await tipOpen(), true, "a press on the ? opens it");
		const onWords = await centre(`${tip} p`), onLink = await centre(`${tip} a`);
		await click(onWords);
		assert.equal(await tipOpen(), true, "a press on its own words keeps it open");
		await mouse("mouseMoved", onLink, 0);
		await mouse("mousePressed", onLink, 1);
		assert.equal(await tipOpen(), true, "its link is still there when the press on it ends");
		await mouse("mouseMoved", onWords, 1);
		await mouse("mouseReleased", onWords, 0);
		assert.equal(await tipOpen(), true, "a press that ends on its words is in it");
		server.push("p-wrq-needs", (await evaluate("document.getElementById('p-wrq-needs').innerHTML")).replaceAll(" open=\"\"", "").replaceAll("15:13:08.000Z", "15:12:08.000Z"));
		await until("document.querySelector('#p-wrq-needs [data-held-show]') !== null", "the held note over the open ?");
		assert.equal(await tipOpen(), true, "an update waits for it");
		await evaluate(`document.querySelector(${JSON.stringify(`${tip} > summary`)}).focus()`);
		for (const type of ["keyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await until("document.getElementById('p-wrq-needs').textContent.includes('27m')", "the update that waited");
		assert.deepEqual([await tipOpen(), await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(`${tip} > summary`)})`)], [false, true], "Escape shuts it and leaves the keyboard on its ?");
		await click(await centre(`${tip} > summary`));
		await click(await centre("h1"));
		assert.equal(await tipOpen(), false, "a press elsewhere closes it");
		await size(...SIZES.at(-1));

		// With a long answer too, which wraps: a decline says why, in a person's own words.
		const reason = "/decline Keep the five dollars: the fourteen tests that fail are flaky on Mondays only, so run them again tomorrow, and ask once more if they still fail then.";
		server.serving.preview = ASKS[1].html.replace(">/approve<", `>${reason}<`);
		await size(1280, 560);
		await open(ASKS[1].path);
		await click(await press("#p-wb-panel", ASKS[1].button));
		await previewed("an approval's preview in a low window");
		inView(await evaluate(BAR), "a decline in a low window");
		// What a person sends stands whole under Every detail, which they open.
		await evaluate("document.querySelector('#confirm-slot .pv-d').open = true");
		const low = await evaluate(BAR);
		assert.ok(low.answer === reason && low.cut <= 0 && low.sideways <= 0, `a person reads all of what they send: ${JSON.stringify(low)}`);

		// Taller than any window here by its own lines, whatever the fonts: it opens at its foot, and stays where the reader has
		// it while the page is live, at its foot or scrolled up to its lines. The browser's own scroll anchoring is off, since
		// not every browser has it and it would hide a console that does not hold the place itself.
		const lines = /<ol class="nt-s">(.*?)<\/ol>/.exec(ASKS[1].html)[1];
		server.serving.preview = ASKS[1].html.replace(lines, () => lines.repeat(8));
		for (const [width, height] of SIZES) {
			await size(width, height);
			for (const up of [0, 300]) {
				await open(ASKS[1].path);
				await evaluate("document.documentElement.style.overflowAnchor = 'none'");
				const [board, panel] = await evaluate("['p-wb-board', 'p-wb-panel'].map((id) => document.getElementById(id).innerHTML)");
				await click(await press("#lane-you", ASKS[1].button));
				await previewed("a tall preview");
				const tall = await evaluate(BAR);
				assert.ok(tall.high > height, `taller than the window: ${JSON.stringify(tall)}`);
				inView(tall, `a tall preview at ${width}x${height}: ${JSON.stringify(tall)}`);
				await evaluate(`scrollBy(0, ${-up})`);
				const at = await evaluate(BAR);
				assert.equal(at.top, tall.top + up, "the reader scrolls up to its lines");
				server.push("p-wb-board", `${board} `);
				await until("document.querySelector('#p-wb-board .held') !== null", "the kept-still note");
				server.push("p-wb-panel", `<p id="pushed">More of it.</p>${panel}`);
				await until("document.getElementById('pushed') !== null", "the open task's update");
				await new Promise((resolve) => setTimeout(resolve, 100));
				assert.deepEqual(await evaluate(BAR), { ...at, before: "lanes" }, `at ${width}x${height}, ${up} px up from its foot, a live update leaves it where it is`);
				previews.push(["a tall one", `${width}x${height}`, `${up} up`, tall.wide, tall.high, ...at.confirm].join(" "));
			}
		}
		// One that the phone's window holds and the part above its tab bar does not: the window is made 30 px taller than it.
		server.serving.preview = ASKS[1].html;
		await open(ASKS[1].path);
		await size(390, 844);
		await click(await press("#lane-you", ASKS[1].button));
		await previewed("an approval's preview on a phone");
		await size(390, (await evaluate(BAR)).high + 30);
		await open(ASKS[1].path);
		await click(await press("#lane-you", ASKS[1].button));
		await previewed("an approval's preview in a phone's window it just fits");
		const close = await evaluate(BAR);
		assert.ok(close.high > close.foot, `the tab bar leaves it too little: ${JSON.stringify(close)}`);
		inView(close, JSON.stringify(close));

		// The board's next update waits for an open preview, and Cancel lets it land.
		await size(1280, 800);
		server.serving.preview = ASKS[0].html;
		await open(ASKS[0].path);
		const next = (await evaluate("document.getElementById('p-wb-board').innerHTML")).replaceAll("15:13:08.000Z", "15:12:08.000Z");
		await click(await press("#lane-you", ASKS[0].button));
		await previewed("the answer's preview");
		server.push("p-wb-board", next);
		await until("document.querySelector('#p-wb-board .held') !== null", "the kept-still note");
		assert.equal(await evaluate("document.getElementById('p-wb-board').textContent.includes('27m ago')"), false, "the board holds still under the preview");
		assert.ok((await evaluate(BAR)).shows, "and the note over it does not push its Confirm and Cancel out of the window");
		await click(await evaluate("(() => { const r = document.querySelector('#confirm-slot [data-cancel]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()"));
		await until("document.getElementById('p-wb-board').textContent.includes('27m ago')", "the held update, once the preview is closed");
		const after = await evaluate("(() => { const s = document.getElementById('confirm-slot'); return { kept: s !== null && s.hidden, inBoard: document.getElementById('p-wb-board').contains(s), focus: document.activeElement.textContent, slots: document.querySelectorAll('#confirm-slot').length, ringed: document.querySelectorAll('.tk--asked').length }; })()");
		assert.deepEqual(after, { kept: true, inBoard: false, focus: "Per API key", slots: 1, ringed: 0 }, "the page's one slot outlives the board's update, and the focus is back on the button");

		// The open task's own update: what the reader opened in it stays open.
		await evaluate("[...document.querySelectorAll('#p-wb-panel details')].find((d) => d.textContent.includes('Under the hood')).open = true");
		server.push("p-wb-panel", (await evaluate("document.getElementById('p-wb-panel').innerHTML")).replaceAll(" open=\"\"", "").replace("26m", "28m"));
		await until("document.getElementById('p-wb-panel').textContent.includes('28m')", "the panel's update");
		assert.equal(await evaluate("[...document.querySelectorAll('#p-wb-panel details')].find((d) => d.textContent.includes('Under the hood')).open"), true, "a fold the reader opened");

		// A task's own page: the answer's form sends what a person picked or wrote, and its preview opens right under it.
		const task = (path) => open(path, "document.querySelector('#p-wt-ask form[data-action=\"parked-answer\"] [type=submit]')?.disabled === false");
		const asked = () => server.requests.filter((r) => r.path === "/api/act/parked-answer/preview").map((r) => r.body);
		const at = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: "center", behavior: "instant" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
		const FORM = '#p-wt-ask form[data-action="parked-answer"]';
		for (const [width, height] of SIZES) {
			await size(width, height);
			for (const [path, html, body] of [[TASK.question, PREVIEWS.choice, { jobId: "gh-2f6a", choice: "per-key" }], [TASK.approval, PREVIEWS.approval, { jobId: "gh-7b21", decision: "approve" }]]) {
				server.serving.preview = html;
				await task(path);
				await click(await at(`${FORM} [type=submit]`));
				await previewed("the preview on the task's page");
				assert.deepEqual(asked().at(-1), body, "what pi suggests, as the page opened");
				const bar = await evaluate(BAR);
				const said = `${path} at ${width}x${height}: ${JSON.stringify(bar)}`;
				assert.equal(bar.after, "act ny ny--full", `right under the form: ${said}`);
				assert.ok(bar.shows, `its Confirm is in the window, with nothing over it: ${said}`);
				assert.ok(bar.title >= 0, `and so is its title, whole: ${said}`);
				assert.ok(bar.cut <= 0 && bar.sideways <= 0, `nothing of it is cut off: ${said}`);
				previews.push([path, `${width}x${height}`, bar.wide, bar.high, ...bar.confirm].join(" "));
			}
		}
		// A set of questions: stepped through as a person does, with the mouse and with Enter, at each size.
		for (const [width, height] of SIZES) {
			await size(width, height);
			server.serving.preview = PREVIEWS.set;
			await open(SET_PAGE, "document.querySelector('form[data-set] [data-set-use]') !== null && document.querySelector('form[data-set].wq--steps') !== null");
			const before = asked().length;
			const set = () => evaluate(`(() => { const f = document.querySelector('form[data-set]'); const seen = (e) => e.getClientRects().length > 0; const h = document.activeElement.getBoundingClientRect(); const tabs = document.querySelector('.wf-tabbar'); const foot = tabs && seen(tabs) ? tabs.getBoundingClientRect().top : innerHeight; return { open: [...f.querySelectorAll('.wq-q')].filter(seen).map((e) => e.textContent), why: [...f.querySelectorAll('.wq-why h3')].filter(seen).map((e) => e.textContent), said: [...f.querySelectorAll('[data-set-said]')].map((e) => e.textContent), focus: document.activeElement.textContent, inside: h.top >= 0 && h.bottom <= foot, steps: f.querySelector('.wq-steps').getBoundingClientRect().top >= 0, top: Math.round(h.top), sideways: document.documentElement.scrollWidth - innerWidth }; })()`);
			const use = async () => click(await at(`form[data-set] .wq-one:not([hidden]) [data-set-use]`));
			let now = await set();
			assert.deepEqual([now.open, now.why, now.said.at(-1)], [["What does the export limit count?"], ["Per API key"], "0 of 3 answered"], `a set at ${width}x${height}: ${JSON.stringify(now)}`);
			await click(await at("form[data-set] .wq-one:not([hidden]) .wq-opt:nth-child(2)"));
			assert.deepEqual((await set()).why, ["Per account"], "the picked choice alone is explained");
			await use();
			now = await set();
			assert.deepEqual([now.open, now.focus, now.inside, now.steps], [["What happens at the limit?"], "What happens at the limit?", true, true], `the next question at ${width}x${height}, its heading in the window and the questions over it: ${JSON.stringify(now)}`);
			// Enter on the picked choice uses it, and an update of the panel waits for a set that is half answered.
			await evaluate("document.querySelector('form[data-set] .wq-one:not([hidden]) input:checked').focus()");
			await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 });
			await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
			server.push("p-wt-ask", "<p>The request came again</p>");
			server.push("p-wt-story", `<p>The story came at ${width}</p>`);
			await until(`document.getElementById('p-wt-story').textContent.includes('came at ${width}')`, "the page's update");
			now = await set();
			assert.deepEqual([now.open, now.why, now.said], [["When does the limit start?"], [], ["Per account", "Refuse and say when", "Yours to decide", "2 of 3 answered"]], `kept through an update: ${JSON.stringify(now)}`);
			await click(await at("form[data-set] .wq-one:not([hidden]) .wq-opt:last-child"));
			await evaluate("(() => { const b = document.querySelector('form[data-set] .wq-one:not([hidden]) textarea'); b.focus(); b.value = 'On 1 Feb'; b.dispatchEvent(new Event('input', { bubbles: true })); })()");
			await use();
			now = await set();
			assert.deepEqual([now.open, now.said.at(-1), now.sideways <= 0, now.inside, now.steps], [["Check your answers"], "All 3 answered", true, true, true], JSON.stringify(now));
			assert.equal(asked().length, before, "nothing is asked of the server before Send");
			await click(await at("form[data-set] .wq-one:not([hidden]) [type=submit]"));
			await previewed("the preview of a set's answers");
			assert.deepEqual(asked().at(-1), { jobId: "gh-2f6a", answers: [{ key: "limit", choice: "per-account" }, { key: "at-limit", choice: "refuse" }, { key: "start", words: "On 1 Feb" }] });
			const bar = await evaluate(BAR);
			const said = `a set at ${width}x${height}: ${JSON.stringify(bar)}`;
			assert.equal(bar.after, "act ny ny--full wq wq--steps", `right under the form: ${said}`);
			assert.ok(bar.shows, `its Confirm is in the window, with nothing over it: ${said}`);
			assert.ok(bar.cut <= 0 && bar.sideways <= 0, `nothing of it is cut off: ${said}`);
			previews.push(["a set", `${width}x${height}`, bar.wide, bar.high, ...bar.confirm].join(" "));
		}
		await size(1280, 800);
		server.serving.preview = PREVIEWS.choice;
		await task(TASK.question);
		// A box for a person's own words stands in the form only while its row is picked, so the button is not pushed down.
		const boxes = () => evaluate(`[...document.querySelectorAll('${FORM} [data-with]')].filter((e) => e.getClientRects().length > 0).map((e) => e.dataset.with)`);
		const own = async () => {
			await click(await at(`${FORM} input[value="_words"]`));
			await click(await at(`${FORM} [data-with="_words"] textarea`));
			await tab.send("Input.insertText", { text: "Per key, at 120 a minute." });
		};
		assert.deepEqual(await boxes(), []);
		await own();
		assert.deepEqual([await boxes(), await evaluate(`document.querySelector('${FORM} input[type=radio]:checked').value`)], [["_words"], "_words"]);
		await click(await at(`${FORM} input[value="per-account"]`));
		assert.deepEqual(await boxes(), [], "another row picked, its box is gone");
		await click(await at(`${FORM} [type=submit]`));
		await previewed("the preview of another choice");
		assert.deepEqual(asked().at(-1), { jobId: "gh-2f6a", choice: "per-account" }, "and the words written there are not sent");
		await task(TASK.approval);
		assert.deepEqual(await boxes(), []);
		await click(await at(`${FORM} input[value="decline"]`));
		assert.deepEqual(await boxes(), ["decline"], "its own box, and no other");
		// An update lands on a request nobody writes in, and leaves the folds as the reader left them.
		const folds = () => evaluate("[...document.querySelectorAll('#p-wt-ask details.wf-fold, #p-wt-props details.wf-fold')].map((d) => d.open)");
		await task(TASK.question);
		await evaluate("[...document.querySelectorAll('#p-wt-ask details.wf-fold, #p-wt-props details.wf-fold')].forEach((d, i) => { d.open = i % 2 === 1; })");
		const left = await folds();
		for (const id of ["p-wt-ask", "p-wt-props"]) server.push(id, (await evaluate(`fetch(location.href).then((r) => r.text()).then((t) => new DOMParser().parseFromString(t, "text/html").getElementById("${id}").innerHTML)`)).replaceAll("15:13:08.000Z", "15:08:08.000Z").replaceAll("26m", "31m"));
		await until("document.getElementById('p-wt-ask').textContent.includes('31m ago') && document.getElementById('p-wt-props').textContent.includes('31m')", "the task's update");
		assert.ok(left.includes(true) && left.includes(false));
		assert.deepEqual(await folds(), left, "each fold as the reader left it");
		await task(TASK.question);
		await own();
		// An update of the request waits while a person writes, so no words are lost.
		server.push("p-wt-ask", (await evaluate("document.getElementById('p-wt-ask').innerHTML")).replaceAll("26m ago", "29m ago"));
		await until("document.querySelector('#p-wt-ask .held') !== null", "the kept-still note");
		assert.equal(await evaluate(`document.querySelector('${FORM} [data-with="_words"] textarea').value`), "Per key, at 120 a minute.");
		await click(await at(`${FORM} [type=submit]`));
		await previewed("the preview of one's own words");
		assert.deepEqual(asked().at(-1), { jobId: "gh-2f6a", text: "Per key, at 120 a minute." });
		// Where pi suggests nothing, nothing is picked and a press sends nothing.
		await task(TASK.unsuggested);
		const before = asked().length;
		await click(await at(`${FORM} [type=submit]`));
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.deepEqual([asked().length, await evaluate(`document.querySelectorAll('${FORM} :invalid').length > 0`), await evaluate("document.getElementById('confirm-slot').hidden")], [before, true, true], "the browser asks for a choice first");
		await click(await at(`${FORM} input[value="decline"]`));
		server.serving.preview = PREVIEWS.approval;
		await click(await at(`${FORM} [type=submit]`));
		await previewed("a decline's preview");
		assert.deepEqual(asked().at(-1), { jobId: "gh-7b21", decision: "decline" });

		// The page that comes after a change: its done banner in the window with nothing over it, the focus on its title.
		const readDone = async (what, pressed) => {
			await until("document.querySelector('[data-done]') !== null && document.readyState === 'complete'", `${what} after the change`);
			// As late as a browser puts an old scroll back.
			await new Promise((resolve) => setTimeout(resolve, 250));
			const at = await evaluate("(() => { const b = document.querySelector('[data-done]'); const t = b.querySelector('.banner__t'); const r = b.getBoundingClientRect(); const x = t.getBoundingClientRect(); const tabs = document.querySelector('.wf-tabbar').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), foot: Math.round(tabs.height > 0 ? tabs.top : innerHeight), clear: t.contains(document.elementFromPoint(x.x + 4, x.y + x.height / 2)), focus: document.activeElement === t, scroll: Math.round(scrollY) }; })()");
			const said = `${what}, ${pressed}: ${JSON.stringify(at)}`;
			assert.ok(at.top >= 0 && at.bottom <= at.foot && at.clear, `the banner is in the window, with nothing over it: ${said}`);
			assert.ok(at.focus, `and its title holds the focus: ${said}`);
			return at;
		};

		// New task: its preview opens in the dialog, under the form, wherever the page is scrolled; the board behind is only looked at.
		server.serving.preview = PREVIEWS.task;
		const typed = (name, value) => evaluate(`(() => { const e = document.querySelector('form[data-new-task] [name="${name}"]'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
		for (const [width, height] of SIZES) {
			await size(width, height);
			await open("/tasks/new?project=web");
			await typed("title", "Export button: show it is busy");
			const behind = await evaluate("(() => { const a = document.querySelector('.wf-under a, .wf-under button'); a.focus(); const r = document.querySelector('.wf-under h1').getBoundingClientRect(); return { focused: document.activeElement === a, hit: document.elementFromPoint(r.x + 2, r.y + 2)?.closest('.wf-under') !== null && document.elementFromPoint(r.x + 2, r.y + 2) !== null }; })()");
			assert.deepEqual(behind, { focused: false, hit: false }, `at ${width}x${height} the board behind the dialog is out of reach`);
			await click(await evaluate("(() => { const b = [...document.querySelectorAll('form[data-new-task] button')].find((x) => x.textContent.includes('Create task')); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()"));
			await previewed("New task's preview");
			const bar = await evaluate(BAR);
			const said = `New task at ${width}x${height}: ${JSON.stringify(bar)}`;
			assert.ok(bar.after === "wf-dlg__form" && await evaluate("document.getElementById('confirm-slot').closest('.wf-dlg') !== null"), `in the dialog, under its form: ${said}`);
			inView(bar, said);
			assert.ok(bar.cut <= 0 && bar.sideways <= 0, `nothing of it is cut off: ${said}`);
			previews.push(["New task", `${width}x${height}`, bar.wide, bar.high, ...bar.confirm].join(" "));
			// Confirmed, the browser goes to what became of it, and lands there as a page read again does.
			await click(await evaluate("(() => { const b = document.querySelector('#confirm-slot [data-confirm]'); b.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()"));
			await readDone(`New task at ${width}x${height}`, "confirmed in its dialog");
			assert.equal(await evaluate("location.pathname + location.search"), "/tasks/new?ask=0123456789abcdef");
		}
		await size(1280, 800);

		// The form, by the keyboard: Enter in Title is Create task, never the button before it, and the first Escape closes its preview.
		const key = async (name, code, text) => { for (const type of ["keyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: code, ...(type === "keyDown" && text && { text }) }); };
		await open("/tasks/new?project=web");
		await evaluate("document.querySelector('form[data-new-task] [name=\"title\"]').focus()");
		await key("Enter", 13, "\r");
		await previewed("the preview Enter asks for");
		const entered = server.requests.filter((r) => r.path === "/api/act/task-create/preview").at(-1).body;
		assert.deepEqual([entered.start, entered.only, await evaluate("document.querySelector('#confirm-slot').hidden")], [true, undefined, false], "Enter in Title previews Create task");
		await key("Escape", 27);
		assert.deepEqual(await evaluate("[document.getElementById('confirm-slot').hidden, location.pathname]"), [true, "/tasks/new"], "Escape closes the preview first");

		// What the form says follows its box, and each text box shows that it has the focus.
		const drawn = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => e.getClientRects().length > 0).map((e) => e.textContent.replace(/\\s+/g, ' ').trim()).join(' ')`;
		const steps = () => evaluate(drawn("#p-wn-next .wf-flow, .wf-dlg__f .muted"));
		assert.match(await steps(), /Your Create task starts frontend-fix \(Trigger 2\).*holds up to \$2\.00/);
		const pressed = (selector) => evaluate(`(() => { const b = document.querySelector(${JSON.stringify(selector)}); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
		await click(await pressed("form[data-new-task] [name=start]"));
		const off = await steps();
		assert.ok(/Nothing starts/.test(off) && !/Your Create task|holds up to/.test(off), `with the box off nothing is said to start, and no cost: ${off}`);
		server.push("p-wn-next", (await evaluate("document.getElementById('p-wn-next').innerHTML")).replace("A machine is free", "A machine is now free").replace('data-nt-when="start" hidden=""', 'data-nt-when="start"').replace('data-nt-when="open"', 'data-nt-when="open" hidden=""'));
		await until("document.getElementById('p-wn-next').textContent.includes('is now free')", "the steps' update");
		assert.equal(await steps(), off, "and the next update of the steps does not say so again");
		await click(await pressed("form[data-new-task] [name=start]"));
		const ring = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); const s = getComputedStyle(e); return [document.activeElement === e, s.outlineStyle, s.outlineWidth]; })()`);
		for (const name of ["body", "doneWhen", "title"]) assert.deepEqual(await ring(`form[data-new-task] [name=${name}]`), [true, "solid", "2px"], `${name} shows its focus`);

		// A pill is its list wherever it is pressed, and a list is as high as the boxes beside it. Each in both places it is drawn.
		const pill = () => evaluate("(() => { const p = document.querySelector('.wf-pick'); p.scrollIntoView({ block: 'center' }); const r = p.getBoundingClientRect(); const at = (x) => document.elementFromPoint(r.x + x, r.y + r.height / 2)?.tagName; return [at(8), at(r.width * 0.3), at(r.width * 0.6), at(r.width - 8), Math.round(r.height)]; })()");
		const PILL = ["SELECT", "SELECT", "SELECT", "SELECT"];
		assert.deepEqual((await pill()).slice(0, 4), PILL, "the dialog's project pill");
		await size(1440, 900);
		await open("/tasks/new?project=billing&automation=4");
		const fields = await evaluate("Object.fromEntries([...document.querySelectorAll('.wf-dlg__draft :is(input:not([type=checkbox]), select, .wf-title)')].map((e) => [e.getAttribute('aria-label'), [Math.round(e.getBoundingClientRect().height), Math.round(e.getBoundingClientRect().width)]]))");
		assert.deepEqual(new Set(Object.values(fields).map(([high]) => high)), new Set([42]), `the fields of the task are one height: ${JSON.stringify(fields)}`);
		assert.equal(Object.keys(fields).length, 7, "the title, the repository, the automation and the four options");
		// Issue #1456: Turns at most has No limit beside it, a box of its own and no field of the task's height.
		assert.equal(await evaluate("document.querySelectorAll('.wf-dlg__draft input[type=checkbox][data-sends=none]').length"), 1, "No limit beside the turns");
		for (const name of ["Model, as provider/model", "Image"]) assert.ok(fields[name][1] > fields["Turns at most"][1] * 2, `${name} has the row to itself: ${JSON.stringify(fields)}`);
		assert.equal(await evaluate("getComputedStyle(document.querySelector('.wf-dlg__draft select')).textOverflow"), "ellipsis", "a name longer than its list is cut with a mark");
		await open("/");
		assert.deepEqual((await pill()).slice(0, 4), PILL, "Home's project pill");
		assert.deepEqual(await ring("#p-wh-new-t"), [true, "solid", "2px"], "Home's sentence shows its focus");
		assert.equal(await evaluate("(() => { const k = document.querySelector('.wf-new kbd'); return getComputedStyle(k).color === getComputedStyle(k.parentElement).color; })()"), true, "the key on New task is in the button's own ink");
		await size(1280, 800);
		await open("/tasks/new?project=web");
		await click(await pressed("form[data-new-task] .btn--primary"));
		await previewed("New task's preview again");
		const escaped = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.frameRequestedNavigation", "Escape leaves New task", 20_000);
		// The page Escape opens is loaded before the check goes on. Its navigation is only requested when `escaped` settles, and one
		// still under way can win over the check's next: on a slow runner the check then stood on /tasks, a 404 here, waiting for New task.
		const escapedPage = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "the page Escape opens", 20_000);
		// Heard here, so a failure between here and their awaits is the one the log names.
		escaped.catch(() => {});
		escapedPage.catch(() => {});
		await click(await evaluate("(() => { const r = document.querySelector('#confirm-slot [data-cancel]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()"));
		await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
		assert.equal(new URL((await escaped).params.url).pathname, "/tasks", "with no preview open, Escape is the dialog's");
		await escapedPage;
		await open("/tasks/new?project=web");
		assert.equal(await evaluate("document.querySelector('form[data-new-task] [name=\"title\"]').value"), "Export button: show it is busy", "the words are kept in this tab");

		// pi's draft: the words go from the box they stand in, through a button of another form, to a preview above them.
		const WORDS = "The export button can be clicked twice while an export runs. Show that it is busy and ignore the second click.";
		const left2 = (what) => browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", what, 20_000);
		const settled = async () => { for (let i = 0; i < 100 && server.live() === 0; i++) await new Promise((resolve) => setTimeout(resolve, 50)); };
		const draftPanel = /<section id="p-wn-pi" data-panel>([^]*?)<\/section>/.exec(golden("task-draft-done"))[1];
		const fieldOf = (name) => evaluate(`document.querySelector('form[data-new-task] [name="${name}"]').value`);
		server.serving.preview = PREVIEWS.draft;
		for (const [width, height] of SIZES) {
			await size(width, height);
			await open("/tasks/new?project=web");
			await evaluate("sessionStorage.clear()");
			await open("/tasks/new?project=web");
			assert.equal(await evaluate("document.getElementById('p-wn-pi').getClientRects().length"), 0, "a panel with nothing to say takes no room");
			await typed("body", `${WORDS} At ${width}.`);
			await click(await pressed('button[form="wn-ask"]'));
			await previewed("the draft's preview");
			const asked = server.requests.filter((r) => r.path === "/api/act/task-draft/preview").at(-1).body;
			assert.deepEqual(asked, { project: "web", repository: "github:acme/web", words: `${WORDS} At ${width}.` }, "the words as they stand, and nothing else of the form");
			const bar = await evaluate(BAR);
			const said = `pi's draft at ${width}x${height}: ${JSON.stringify(bar)}`;
			assert.ok(bar.before === "wf-dlg__form" && await evaluate("document.getElementById('confirm-slot').closest('.wf-dlg') !== null"), `in the dialog, above the words: ${said}`);
			inView(bar, said);
			assert.ok(bar.cut <= 0 && bar.sideways <= 0, `nothing of it is cut off: ${said}`);
			previews.push(["pi's draft", `${width}x${height}`, bar.wide, bar.high, ...bar.confirm].join(" "));
		}
		await size(1280, 800);
		const followed = left2("the draft's own page");
		await click(await pressed("#confirm-slot [data-confirm]"));
		await followed;
		await settled();
		assert.equal(await evaluate("location.pathname + location.search"), DRAFT_PAGE);
		assert.match(await evaluate("document.getElementById('p-wn-pi').textContent"), /pi is drafting/);
		// Something was written meanwhile: the page says the draft is there and takes nothing away. The tab has other words than the
		// draft was asked for with, from the last size above, which is the same thing said.
		await typed("title", "My own title");
		server.serving.draft = "task-draft-done";
		server.push("p-wn-pi", draftPanel);
		await until("document.getElementById('p-wn-pi').textContent.includes('is ready')", "the draft to be said ready");
		assert.equal(await fieldOf("title"), "My own title", "and what was written stands");
		const opened = left2("the draft, opened by hand");
		await click(await pressed("#p-wn-pi a.btn"));
		await opened;
		await settled();
		assert.match(await fieldOf("title"), /^Export button: show it is busy/);
		assert.equal(await evaluate("document.getElementById('p-wn-pi').getClientRects().length"), 0, "what it said is done with");
		await click(await pressed("[data-nt-put-back]"));
		assert.deepEqual([await fieldOf("title"), await evaluate("document.querySelector('[data-nt-mine]').getClientRects().length")], ["My own title", 0], "put back, and the offer gone");
		// Nothing written: the draft opens by itself, once.
		server.serving.draft = "task-draft-running";
		await evaluate("sessionStorage.clear()");
		await open(DRAFT_PAGE);
		const arrived = left2("the draft, by itself");
		server.serving.draft = "task-draft-done";
		server.push("p-wn-pi", draftPanel);
		await arrived;
		await settled();
		assert.match(await fieldOf("title"), /^Export button: show it is busy/);
		const loads = server.requests.filter((r) => r.path === "/tasks/new").length;
		server.push("p-wn-pi", draftPanel);
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.equal(server.requests.filter((r) => r.path === "/tasks/new").length, loads, "a page that shows it loads nothing again");
		assert.equal(await evaluate("document.activeElement.getAttribute('name')"), "title", "and a person goes on from its title");

		// What a person sets while pi drafts stays set: the page waits with the draft, and takes each of them into the draft's form.
		const SET = { start: "(e) => e.click()", model: "anthropic/claude-haiku-5-5", maxTurns: "15", flow: "other-skill", image: "pi-job:5.6.0" };
		const isSet = (name) => evaluate(`(() => { const e = document.querySelector('form[data-new-task] [name="${name}"]'); return e.type === "checkbox" ? !e.checked : e.value !== ""; })()`);
		for (const [name, value] of Object.entries(SET)) {
			server.serving.draft = "task-draft-running";
			await evaluate("sessionStorage.clear()");
			await open(DRAFT_PAGE);
			if (name === "start") await evaluate(`(${value})(document.querySelector('form[data-new-task] [name="start"]'))`);
			else await typed(name, value);
			server.serving.draft = "task-draft-done";
			server.push("p-wn-pi", draftPanel);
			await until("document.getElementById('p-wn-pi').textContent.includes('is ready')", `the draft to wait for ${name}`);
			assert.equal(await isSet(name), true, `${name} stands while the draft waits`);
			const used = left2(`the draft with ${name}`);
			await click(await pressed("[data-nt-use]"));
			await used;
			await settled();
			assert.match(await fieldOf("title"), /^Export button: show it is busy/);
			assert.equal(await isSet(name), true, `${name} is set in the draft's form`);
		}
		for (const picked of ["&automation=2", "&project=web&repository=github%3Aacme%2Fweb"]) {
			server.serving.draft = "task-draft-running";
			await evaluate("sessionStorage.clear()");
			await open(`${DRAFT_PAGE}${picked}`);
			server.push("p-wn-pi", draftPanel);
			await until("document.getElementById('p-wn-pi').textContent.includes('is ready')", `the draft to wait for ${picked}`);
		}
		// On a phone a finished draft is in the first screen, its title whole; and a field is as high as its words.
		server.serving.draft = "task-draft-done";
		await size(390, 844);
		await evaluate("sessionStorage.clear()");
		await open(DRAFT_PAGE);
		const seen = await evaluate("(() => { const t = document.querySelector('.wf-title'), r = t.getBoundingClientRect(); return [r.top > 0 && r.bottom < innerHeight, t.scrollHeight <= t.clientHeight]; })()");
		assert.deepEqual(seen, [true, true], "the draft's title is in the first screen, and all of it");
		const high = () => evaluate("document.querySelector('form[data-new-task] [name=\"body\"]').getBoundingClientRect().height");
		const short = await high();
		await typed("body", Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n"));
		assert.ok((await high()) > short + 60, "the text's field grows with its words");
		await size(1280, 800);

		// A task on a folder: the form, its confirm, and the task's own page.
		const askedOf = (name) => server.requests.filter((r) => r.path === `/api/act/${name}/preview`).at(-1).body;
		server.serving.preview = PREVIEWS.folder;
		for (const [width, height] of SIZES) {
			await size(width, height);
			await open("/tasks/new?project=ops&folder=0");
			await evaluate("sessionStorage.clear()");
			await open("/tasks/new?project=ops&folder=0");
			await typed("title", "Shrink the images");
			await typed("body", "Every image of the home page,\nnot the logo.");
			await typed("flow", "tidy");
			await click(await pressed("form[data-new-task] [name=uncommitted]"));
			await click(await pressed("form[data-new-task] .btn--primary"));
			await previewed("the preview of a task on a folder");
			const body = askedOf("folder-task-create");
			assert.deepEqual([body.project, body.folder, body.title, body.body, body.flow, body.uncommitted], ["ops", 0, "Shrink the images", "Every image of the home page,\nnot the logo.", "tidy", true], "what the form sends");
			assert.ok(!JSON.stringify(body).includes("/srv"), "and no path of the folder");
			const bar = await evaluate(BAR);
			const said = `a task on a folder at ${width}x${height}: ${JSON.stringify(bar)}`;
			inView(bar, said);
			assert.ok(bar.sideways <= 0, `nothing of it is cut off: ${said}`);
			previews.push(["a folder", `${width}x${height}`, bar.wide, bar.high, ...bar.confirm].join(" "));
		}
		await size(1280, 800);
		// pi's draft on a folder: asked for with its place and the words, and opened by itself over a form nobody touched, on the skill pi suggested.
		server.serving.preview = PREVIEWS.draft;
		await evaluate("sessionStorage.clear()");
		await open("/tasks/new?project=ops&folder=0");
		await typed("body", "Smaller images");
		await click(await pressed('button[form="wn-ask"]'));
		await previewed("the preview of a draft on a folder");
		assert.deepEqual(askedOf("task-draft"), { project: "ops", folder: 0, words: "Smaller images" });
		server.serving.draft = "task-draft-folder-running";
		const drafting = left2("the page of a folder's draft");
		await click(await pressed("#confirm-slot [data-confirm]"));
		await drafting;
		await settled();
		assert.equal(await evaluate("location.pathname + location.search"), DRAFT_PAGE);
		// Its sample's words are not the ones typed here, which would be a form somebody wrote in.
		await evaluate("sessionStorage.clear()");
		await open(DRAFT_PAGE);
		const came = left2("a folder's draft, by itself");
		server.serving.draft = "task-draft-folder-done";
		server.push("p-wn-pi", /<section id="p-wn-pi" data-panel>([^]*?)<\/section>/.exec(golden("task-draft-folder-done"))[1]);
		await came;
		await settled();
		assert.deepEqual([await fieldOf("title"), await fieldOf("flow")], ["Shrink the images on the home page", "fix"]);
		const suggests = () => evaluate("[...document.querySelectorAll('[data-nt-skill-is]')].filter((e) => e.getClientRects().length > 0).map((e) => e.textContent).join()");
		assert.equal(await suggests(), "pi suggested this skill.");
		await typed("flow", "tidy");
		assert.equal(await suggests(), "You picked this one. pi suggested fix.");
		// And back at the form, for its own confirm.
		server.serving.preview = PREVIEWS.folder;
		await evaluate("sessionStorage.clear()");
		await open("/tasks/new?project=ops&folder=0");
		await typed("title", "Shrink the images");
		await click(await pressed("form[data-new-task] .btn--primary"));
		await previewed("the preview of a task on a folder, once more");
		const made = left2("the folder task's own page");
		await click(await pressed("#confirm-slot [data-confirm]"));
		await made;
		await settled();
		assert.equal(await evaluate("location.pathname"), FOLDER_TASK);
		for (const path of [FOLDER_TASK, `${FOLDER_TASK}?change=1`, `${FOLDER_TASK}?kept`]) for (const [width, height] of SIZES) {
			await size(width, height);
			for (const [action, html] of path.endsWith("?kept") ? [["folder-task-put-back", PREVIEWS.back]] : [["folder-task-apply", PREVIEWS.apply], ["folder-task-again", PREVIEWS.folder]]) {
				server.serving.preview = html;
				await open(path);
				if (action === "folder-task-again") await click(await pressed("#p-wt-ask .wf-fold summary"));
				if (action === "folder-task-again") await evaluate("(() => { const e = document.querySelector('form[data-action=\"folder-task-again\"] [name=note]'); e.value = 'Not the logo.\\nNor the icons.'; e.dispatchEvent(new Event('input', { bubbles: true })); })()");
				await click(await pressed(`form[data-action="${action}"] button`));
				await previewed(`${action}'s preview`);
				assert.deepEqual(askedOf(action), action === "folder-task-again" ? { item: "local:ops#15", n: 1, note: "Not the logo.\nNor the icons.", on: true, pauseHours: 0, uncommitted: true } : { item: "local:ops#15" });
				const bar = await evaluate(BAR);
				const said = `${action} on ${path} at ${width}x${height}: ${JSON.stringify(bar)}`;
				// Apply stands with the change where that is open, and its preview with it.
				const at = action === "folder-task-apply" && path.endsWith("?change=1") ? "p-wt-change" : "p-wt-ask";
				assert.ok(await evaluate(`document.getElementById('confirm-slot').closest('#${at}') !== null || document.getElementById('confirm-slot').previousElementSibling?.id === '${at}'`), `by what asks: ${said}`);
				inView(bar, said);
				assert.ok(bar.sideways <= 0, `the page does not go sideways: ${said}`);
				previews.push([action, `${width}x${height}`, bar.wide, bar.high, ...bar.confirm].join(" "));
			}
		}
		await size(1280, 800);
		// What a person is writing to pi stays theirs when the page's facts come again.
		await open(FOLDER_TASK);
		await click(await pressed("#p-wt-ask .wf-fold summary"));
		await click(await pressed("#p-wt-ask [name=note]"));
		await tab.send("Input.insertText", { text: "Only the photos" });
		server.push("p-wt-ask", /<section id="p-wt-ask" data-panel>([^]*?)<\/section>/.exec(golden("task-folder-change"))[1]);
		server.push("p-wt-story", "<p>The story came again</p>");
		await until("document.getElementById('p-wt-story').textContent.includes('came again')", "the page's update");
		assert.deepEqual(await evaluate("(() => { const e = document.querySelector('#p-wt-ask [name=note]'); return [e.value, e.closest('details').open, document.activeElement === e]; })()"), ["Only the photos", true, true], "their words, their fold and their place");

		// A To do (issue #1470): its steps where they stand, its three ways, and what each sends.
		assert.ok(TODO_STEPS.length >= 2, "the stored page has steps to tick");
		const todoForm = "form[data-action='todo-report'][id]";
		const ticks = () => evaluate("(() => { const f = [...document.querySelectorAll('[data-todo-steps] form')]; return { ticked: f.map((x) => x.querySelector('input[type=checkbox]').checked), on: f.indexOf(document.activeElement.closest('form')), scroll: Math.round(scrollY), slot: document.getElementById('confirm-slot').hidden, banner: document.querySelector('[data-done]') !== null, reads: performance.getEntriesByType('navigation').length }; })()");
		const ticked = (want) => until(`(() => { const p = document.querySelector('[data-todo-steps]'); return [...p.querySelectorAll('input[type=checkbox]')].map((x) => x.checked).join() === ${JSON.stringify(want.join())} && p.querySelectorAll('.is-done').length === ${want.filter(Boolean).length}; })()`, `the steps ${want.join()}`);
		const shownFields = () => evaluate(`[...document.querySelectorAll(${JSON.stringify(`${todoForm} .field [name]`)})].filter((e) => e.getClientRects().length > 0).map((e) => e.name)`);
		const put = (name, value) => evaluate(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(`${todoForm} .field [name="${name}"]`)})].find((x) => x.getClientRects().length > 0); e.focus(); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
		const wayOf = (value) => pressed(`${todoForm} input[value="${value}"]`);
		const none = TODO_STEPS.map(() => false);
		for (const [width, height] of SIZES) {
			await size(width, height);
			for (const path of [TODO, "/?todo"]) {
				server.serving.ticks = new Set(); server.serving.done = false;
				await open(path, "document.querySelector('[data-todo-steps] input:not([disabled])') !== null", { live: path === TODO });
				const box = await pressed("[data-todo-steps] li:nth-child(2) label span");
				const before = await ticks();
				const first = before.ticked.slice();
				await click(box);
				const one = none.map((_, i) => i === 1);
				await ticked(one);
				const after = await ticks();
				assert.deepEqual([after.on, after.scroll, after.slot, after.banner], [1, before.scroll, true, false], `${path} at ${width}x${height}: ticked where it stands: ${JSON.stringify([before, after, first])}`);
				// Space takes it back and ticks it again, the key a box has.
				await key(" ", 32, " ");
				await ticked(none);
				await key(" ", 32, " ");
				await ticked(one);
				assert.deepEqual((({ on, scroll, slot }) => [on, scroll, slot])(await ticks()), [1, before.scroll, true], `${path} at ${width}x${height}: and by the keyboard`);
				// The update a tick causes is drawn while the focus is still on its box: nothing says that updates wait, and no step moves under the next press.
				const boxTops = () => evaluate("[...document.querySelectorAll('[data-todo-steps] input[type=checkbox]')].map((x) => Math.round(x.getBoundingClientRect().top)).join()");
				const tops = await boxTops();
				if (path === TODO) {
					const id = await evaluate("document.querySelector('[data-todo-steps]').getAttribute('data-todo-steps')");
					const steps = TODO_STEPS.map((text, i) => (i === 1 ? { text, done: true, at: Date.now(), by: "ops" } : { text, done: false }));
					const panel = /<section id="p-wt-ask" data-panel>([^]*?)<\/section>/.exec(golden("task-todo"))[1].replace(/(data-todo-full>)<ul class="ny__steps"[^]*?<\/ul>[^]*?<p [^>]*data-todo-why[^>]*><\/p>/, (_, open) => `${open}${String(todoStepsInner({ id, generation: 1 }, { steps }, { now: Date.now(), act: true, full: true }))}`);
					server.push("p-wt-ask", `${panel}<span data-came hidden></span>`);
					await until("document.querySelector('#p-wt-ask [data-came]') !== null", `${path} at ${width}x${height}: the update a tick causes, with the focus on its box`);
					await ticked(one);
					assert.deepEqual([await boxTops(), (await ticks()).on, await evaluate("document.getElementById('p-wt-ask').textContent.includes('Updates paused')")], [tops, 1, false], `${path} at ${width}x${height}: no step moves`);
				}
				// One that is refused: the box as it was, why under the steps, and nothing in the slot.
				server.serving.refuseTick = true;
				await key(" ", 32, " ");
				await until("!document.querySelector('[data-todo-why]').hidden", `${path} at ${width}x${height}: why a tick was not made`);
				await ticked(one);
				assert.deepEqual([await boxTops(), (await ticks()).slot, await evaluate("document.querySelector('[data-todo-why]').textContent")], [tops, true, "The tick of step 2 was not taken back. Pi asked for this again since the page was drawn."], `${path} at ${width}x${height}`);
				server.serving.refuseTick = false;
				const wide = await evaluate("(() => { const p = document.querySelector('[data-todo-steps]').getBoundingClientRect(); return { sideways: document.documentElement.scrollWidth - innerWidth, low: Math.min(...[...document.querySelectorAll('[data-todo-steps] label')].map((l) => Math.round(l.getBoundingClientRect().height))), inside: p.left >= 0 && p.right <= innerWidth }; })()");
				assert.ok(wide.sideways <= 0 && wide.inside && wide.low >= 18, `${path} at ${width}x${height}: ${JSON.stringify(wide)}`);
			}
			// Its form: no field before a way is picked, then that way's alone; the arrow keys pick too.
			server.serving.done = false;
			await open(TODO);
			assert.deepEqual(await shownFields(), [], "nothing is asked before a way is picked");
			const asked = () => server.requests.filter((r) => /todo-(?:report|hold)\/preview$/.test(r.path)).length;
			const had = asked();
			await click(await pressed(`${todoForm} button[type=submit]`));
			await click(await wayOf("_wait"));
			assert.deepEqual(await shownFields(), ["day", "note"]);
			await click(await pressed(`${todoForm} button[type=submit]`));
			await new Promise((resolve) => setTimeout(resolve, 100));
			assert.equal(asked(), had, "an order without its day sends nothing, and no way picked neither");
			await evaluate(`document.querySelector(${JSON.stringify(`${todoForm} input[value="_wait"]`)}).focus()`);
			await key("ArrowDown", 40);
			assert.deepEqual(await shownFields(), ["reference", "date", "note"], "the arrow keys pick the next way, with its own fields");
			await key("ArrowDown", 40);
			assert.deepEqual(await shownFields(), ["note"]);
			// The order: its preview right under the form, what it sends, and the task's own page after it.
			server.serving.preview = PREVIEWS.order;
			await click(await wayOf("_wait"));
			await put("day", "2026-10-10");
			await put("note", "order BX-2207");
			await click(await pressed(`${todoForm} button[type=submit]`));
			await previewed("an order's preview");
			const id = await evaluate("document.querySelector('[data-todo-steps]').getAttribute('data-todo-steps')");
			assert.deepEqual(askedOf("todo-hold"), { questionId: id, generation: 1, hold: "ordered", day: "2026-10-10", note: "order BX-2207" });
			const under = () => evaluate(`(() => { const f = document.querySelector(${JSON.stringify(todoForm)}), s = document.getElementById('confirm-slot'); return f.nextElementSibling === s || f.contains(s); })()`);
			let bar = await evaluate(BAR);
			assert.ok(await under(), `right under the form: ${JSON.stringify(bar)}`);
			inView(bar, `an order at ${width}x${height}: ${JSON.stringify(bar)}`);
			assert.ok(bar.cut <= 0 && bar.sideways <= 0, `nothing of it is cut off: ${JSON.stringify(bar)}`);
			previews.push(["an order", `${width}x${height}`, bar.wide, bar.high, ...bar.confirm].join(" "));
			// The report, from the address a row's Done… leads to; a live update in the middle keeps what is typed.
			server.serving.preview = PREVIEWS.report;
			await open(`${TODO}?do=done`);
			await put("reference", "BX-2207");
			await put("note", "21 minutes on the test.");
			server.push("p-wt-ask", /<section id="p-wt-ask" data-panel>([^]*?)<\/section>/.exec(golden("task-todo"))[1]);
			server.push("p-wt-story", "<p>The story came again</p>");
			await until("document.getElementById('p-wt-story').textContent.includes('came again')", "the page's update");
			assert.equal(await evaluate(`document.querySelector(${JSON.stringify(`${todoForm} [name="reference"]`)}).value`), "BX-2207", "what is typed is kept through it");
			await click(await pressed(`${todoForm} button[type=submit]`));
			await previewed("a report's preview");
			assert.deepEqual(askedOf("todo-report"), { questionId: id, generation: 1, outcome: "done", reference: "BX-2207", note: "21 minutes on the test." });
			bar = await evaluate(BAR);
			assert.ok(await under(), `right under the form: ${JSON.stringify(bar)}`);
			inView(bar, `a report at ${width}x${height}: ${JSON.stringify(bar)}`);
			assert.ok(bar.cut <= 0 && bar.sideways <= 0, `nothing of it is cut off: ${JSON.stringify(bar)}`);
			previews.push(["a report", `${width}x${height}`, bar.wide, bar.high, ...bar.confirm].join(" "));
			const next = left2("the task's page after its report");
			await click(await pressed("#confirm-slot [data-confirm]"));
			await next;
			await readDone(`a report at ${width}x${height}`, "confirmed");
			assert.equal(await evaluate("location.pathname + location.search"), TODO, "the choice that is over is not in the address");
			// And taken back while its run has not started.
			server.serving.done = false;
			await open(`${TODO}?reported`);
			await click(await pressed('#p-wt-ask form[data-action="answer-withdraw"] button'));
			await previewed("a report's Withdraw");
			assert.ok(askedOf("answer-withdraw").jobId.startsWith("gh-console-"), JSON.stringify(askedOf("answer-withdraw")));
			// The states a phone is most likely to cut: held, and a day asked for.
			for (const path of [`${TODO}?held`, `${TODO}?do=remind`]) {
				await open(path);
				assert.ok(await evaluate("document.documentElement.scrollWidth - innerWidth") <= 0, `${path} at ${width}x${height} does not go sideways`);
			}
		}
		server.serving.done = false;

		// What became of a press, on every kind of page: pressed far down it, the page read again shows its banner.
		const lands = [];
		for (const [width, height] of SIZES) {
			await size(width, height);
			for (const { what, path, action, atOnce = false, take = false } of LANDS) {
				Object.assign(server.serving, { preview: take ? PREVIEWS.take : PREVIEWS.choice, atOnce, done: false, hold: take, release: null });
				await open(path, "document.getElementById('confirm-slot') !== null", { live: false });
				const from = await evaluate(`(() => { const b = [...document.querySelectorAll('form[data-action="${action}"]' + (${atOnce} ? '[data-at-once]' : ':not([data-at-once])') + ' button[type=submit]')].filter((x) => x.getClientRects().length > 0).at(-1); b.scrollIntoView({ block: 'end', inline: 'center', behavior: 'instant' }); const tabs = document.querySelector('.wf-tabbar').getBoundingClientRect(); if (tabs.height > 0) scrollBy(0, tabs.height + 8); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, scroll: Math.round(scrollY) }; })()`);
				await click(from);
				if (!atOnce) {
					await previewed(`${what}'s preview`);
					if (take) {
						const ring = await evaluate("(() => { const row = document.querySelector('tr.tk--asked'); const r = row.getBoundingClientRect(); const wrap = row.closest('.wt-wrap'); const w = wrap.getBoundingClientRect(); const s = getComputedStyle(row); const t = row.querySelector('a, b').getBoundingClientRect(); const out = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth); return { drawn: s.outlineStyle, gap: t.left - (r.left - parseFloat(s.outlineOffset)), left: r.left + wrap.scrollLeft - out - w.left, foot: w.bottom - r.bottom - out }; })()");
						assert.ok(ring.drawn === "solid" && ring.gap >= 2 && ring.left >= 0 && ring.foot >= 0, `the row that asked is ringed, clear of its words and whole: ${JSON.stringify(ring)}`);
					}
					await click(await evaluate("(() => { const b = document.querySelector('#confirm-slot [data-confirm]'); b.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()"));
				}
				if (take) {
					await until("(() => { const n = document.querySelector('#confirm-slot [data-waits]'); return n !== null && !n.hidden; })()", "what Decide now waits for");
					const note = await evaluate("(() => { const n = document.querySelector('#confirm-slot [data-waits]'); const r = n.getBoundingClientRect(); const tabs = document.querySelector('.wf-tabbar').getBoundingClientRect(); return { text: n.textContent, inside: r.top >= 0 && r.bottom <= (tabs.height > 0 ? tabs.top : innerHeight), pressed: document.querySelector('#confirm-slot [data-confirm]').disabled }; })()");
					assert.deepEqual(note, { text: "Waiting for its worker to say that it stopped the job, 10 seconds at most.", inside: true, pressed: true }, `${what} at ${width}x${height} says what it waits for`);
					for (let i = 0; i < 100 && server.serving.release === null; i++) await new Promise((resolve) => setTimeout(resolve, 20));
					server.serving.release();
				}
				const at = await readDone(`${what} at ${width}x${height}`, `pressed ${from.scroll} px down`);
				if (take) assert.equal(await evaluate("document.querySelector('[data-done] a.btn').getAttribute('href') + ' ' + document.querySelector('[data-done] .banner__t').textContent"), `${TAKEN.open.href} ${TAKEN.summary}`, "who has the request now, and the way to it");
				lands.push([what, `${width}x${height}`, from.scroll, at.top].join(" "));
			}
		}
		assert.ok(lands.filter((l) => Number(l.split(" ").at(-2)) > 300).length >= 6, `most are pressed with the banner's place out of the window: ${lands.join("; ")}`);

		assert.deepEqual(await evaluate("window.__csp"), [], "no CSP violation");
		assert.deepEqual(errors, [], "no page error");
		assert.deepEqual(server.requests.filter((r) => r.stray && r.path !== "/tasks").map((r) => `${r.method} ${r.path}`), [], "nothing asked that the console does not serve");
		return { ok: true, open: shown, reader, previews, lands, browser: (await tab.send("Browser.getVersion").catch(() => ({}))).product ?? null };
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
			console.error("::error::console-tasks-browser: no Chrome (set CHROME)");
			process.exit(1);
		}
		console.log("console-tasks-browser: no Chrome, skipped");
		process.exit(0);
	}
	try {
		console.log(JSON.stringify(await checkTasksBrowser({ chrome })));
	} catch (error) {
		console.error(`::error::console-tasks-browser: ${error?.stack ?? error}`);
		process.exit(1);
	}
}
