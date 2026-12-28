#!/usr/bin/env node
/**
 * A kept page inside the console (issue #1192), in a real browser: its own scripts run in the console's frame, sealed
 * twice, and reach nothing of the console's.
 *
 *   node .github/scripts/console-artifact-frame-browser.mjs [--require]
 *
 * A server of its own on 127.0.0.1 plays the console: `/console` is a page under the console's real security headers
 * (`applySecurityHeaders`) that sets a cookie and frames `/api/artifact/frame` exactly as the `/runs/kept` page does
 * (`sandbox="allow-scripts"`, never `allow-same-origin`), and its one script, by address as the console's own is, writes
 * down every message a frame posts. The frame is the console's real route (`getArtifactFrame`, both settings on) over a
 * page whose script tries what a hostile page would: read the cookie, the storage and the parent's document, fetch a
 * console route, load an image by address, post a form, open a window, move the top page and, last, navigate itself to
 * another origin (a second server on another port). It then posts what it found to its parent, which is how a page's
 * buttons will talk to the console. Every request both servers get is recorded, and Chrome resolves no name but
 * loopback. It fails unless:
 *   - the frame's answer is `text/html` under `ARTIFACT_SCRIPTS_CSP` with `x-frame-options: SAMEORIGIN`;
 *   - the frame's script ran (its report arrived), from an origin of its own (`null`), and every one of its reaches
 *     failed: no cookie, no storage, no parent document, no fetch;
 *   - the servers got the console page, its script, the frame and nothing else, and the top page did not move;
 *   - the frame's address opened by itself in a tab still runs as an origin of its own, with no cookie, and loads
 *     nothing.
 * Then its buttons (#1192): the console's real `/runs/kept` page (the operator's, drawn by the page table) and its real
 * script, around a page whose own script posts two messages of no shape the console takes, then an action, then, two
 * seconds later, an open. It fails unless the strip counts the two, the action's preview is asked for with the page's
 * header and drawn in the slot with Confirm disabled, Confirm is ready a second later, and the open, once Cancel brought
 * the page back, moves the top page to the console's own route; so the frame is known by `source` and a page's message is a plain object in a real browser,
 * where the fake DOM of the unit tests can only assume both. And a page that loads another kept file into its own frame
 * is refused: the browser marks that load `cross-site`, the page's origin being opaque.
 * Then a page that wants the second press (#1329): its one button fills it, asks at the first press and from then on scrolls the
 * console to and fro. It fails unless the page is gone from the screen while the preview is open and moves nothing, presses before
 * Confirm is ready put it off, a second press on the same spot, with Confirm under it, sends nothing, one after the pointer moved is
 * sent, and Cancel brings the page back without loading it again.
 * A negative control first frames the same bytes with no policy and `allow-same-origin` beside `allow-scripts`, and fails
 * unless its script reads the cookie and its fetch, image and navigation reach the servers, so a check that could see
 * nothing never passes.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openChrome } from "../../launch/chrome-pipe.mjs";
import { chromeLaunchArgs, findChrome } from "./console-width-check.mjs";
import { ARTIFACT_SCRIPTS_CSP, getArtifactFrame } from "../../admin/src/console/artifact-api.mjs";
import { applySecurityHeaders } from "../../admin/src/console/headers.mjs";
import { CONSOLE_CSS } from "../../admin/src/console/style.mjs";
import { CONSOLE_SCRIPT } from "../../admin/src/console/script.mjs";
import { barLike } from "../../admin/test/helpers/preview-bar.mjs";
import { ASKED_BY_HEADER } from "../../admin/src/console/page-ask.mjs";
import { ARTIFACT_DRAW } from "../../admin/test/helpers/artifact-goldens.mjs";

/** The kept page: tries every reach, reports what it found to its parent, then tries to leave for `away`. */
export const reachingPage = (away) => [
	"<!DOCTYPE html>",
	"<html><head><title>kept</title></head><body>",
	'<h1>Decisions</h1><form id="f" action="/posted" method="post"><button>go</button></form>',
	"<script>",
	"(async () => {",
	'  const tried = (fn) => { try { const v = fn(); return v === undefined ? "undefined" : String(v); } catch (e) { return "threw"; } };',
	"  const report = { ran: true, origin: self.origin, cookie: tried(() => document.cookie), storage: tried(() => localStorage.length), parent: tried(() => parent.document.title) };",
	'  report.fetch = await fetch("/api/state").then(() => "reached", () => "blocked");',
	'  const img = new Image(); img.src = "/by-address.png";',
	'  tried(() => window.open("/popup"));',
	'  tried(() => { top.location.href = "/top-moved"; });',
	'  tried(() => document.getElementById("f").submit());',
	'  document.title = "ran";',
	'  parent.postMessage(report, "*");',
	`  setTimeout(() => { location.href = ${JSON.stringify(away)}; }, 200);`,
	"})();",
	"</script></body></html>",
].join("\n");

const FRAME_PATH = "/api/artifact/frame?resident=triage&name=decisions.html";
/**
 * The page opened by itself: it reaches for the cookie, a console route and an image by address, and stays put, since a
 * page at the top may always move itself, which is no reach of the console's.
 */
const ALONE_PATH = "/api/artifact/frame?resident=triage&name=alone.html";
const ALONE_PAGE = '<!DOCTYPE html><html><head><title>kept</title></head><body><script>fetch("/api/state").catch(() => {}); new Image().src = "/by-address.png"; document.title = "ran";</script></body></html>';
/** A page that puts another kept file in its own frame: the frame route must refuse a load the framed page started. */
const HOP_PAGE = '<!DOCTYPE html><html><head><title>hop</title></head><body><script>setTimeout(() => { location.href = "/api/artifact/frame?resident=triage&name=alone.html"; }, 100);</script></body></html>';
/** A page with buttons, as triage's decisions.html would post: two messages of no shape, an action, and later an open. */
const BUTTONS_PAGE = [
	"<!DOCTYPE html><html><head><title>decisions</title></head><body><h1>Decisions</h1><script>",
	'parent.postMessage("queue a fix", "*");',
	'parent.postMessage({ open: "page", id: "audit" }, "*");',
	'parent.postMessage({ action: "setting-set", body: { key: "maxTurns", value: "40" } }, "*");',
	'setInterval(() => parent.postMessage({ open: "page", id: "runs" }, "*"), 4000);',
	"</script></body></html>",
].join("");
/** A page that wants a second press where Confirm will stand: one button as big as itself, which asks, then scrolls the console about. */
const PRESS_PAGE = `<!DOCTYPE html><html><body style="margin:0;height:3000px;position:relative"><button id="b" style="position:absolute;inset:0;width:100%;height:3000px">Press twice</button><i id="far" style="position:absolute;top:2900px">.</i><script>
b.onclick = () => { parent.postMessage({ action: "setting-set", body: { key: "maxTurns", value: "40" } }, "*"); let n = 0; setInterval(() => (n++ % 2 ? b : far).scrollIntoView({ block: n % 4 ? "start" : "end" }), 40); };
</script></body></html>`;
/** The console's page: a cookie, the console's own script by address, and the frame as `/runs/kept` draws it. */
const consolePage = (src, sandbox) => `<!DOCTYPE html><html><head><title>console</title><script src="/parent.js"></script></head><body><iframe sandbox="${sandbox}" referrerpolicy="no-referrer" src="${src}" data-artifact-frame></iframe></body></html>`;
/** The parent's script: every message a frame posts, written into its own document for DevTools to read. */
const PARENT_JS = 'addEventListener("message", (e) => { document.documentElement.dataset.reports = (document.documentElement.dataset.reports || "") + JSON.stringify(e.data) + "\\n"; });';

async function listen(handler) {
	const requests = [];
	const server = createServer((req, res) => {
		requests.push(req.url);
		handler(req, res);
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { origin: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((resolve) => server.close(resolve)) };
}

export async function checkArtifactFrameBrowser({ chrome, sandbox = process.env.GITHUB_ACTIONS !== "true" } = {}) {
	const work = mkdtempSync(join(tmpdir(), "pd-artifact-frame-"));
	const children = new Set();
	let away;
	let consoleServer;
	let browser;
	let tab;
	try {
		away = await listen((req, res) => {
			res.writeHead(200, { "content-type": "text/plain" });
			res.end("away");
		});
		const bytes = Buffer.from(reachingPage(`${away.origin}/away`));
		// The buttons' page is triage's decisions.html as the console's `/runs/kept` page frames it (`ARTIFACT_DRAW`);
		// the reaching page answers its own path.
		let buttons = null;
		// The console of the host the page's address names (issue #1271: the route asks that host, whatever another keeps).
		const fleet = { selfHost: () => "mini2", residentPageFile: (resident, name) => (name === "alone.html" ? { bytes: Buffer.from(ALONE_PAGE), type: "text/plain", name } : name === "hop.html" ? { bytes: Buffer.from(HOP_PAGE), type: "text/plain", name } : { bytes: buttons !== null ? Buffer.from(buttons) : bytes, type: "text/plain", name: "decisions.html" }) };
		// What the frame route answered, by request: its status and the Sec-Fetch-Site the browser sent with it.
		const frameAnswers = [];
		const asks = [];
		let confirms = 0;
		const artifactPage = String(await ARTIFACT_DRAW["artifact.operator"]());
		consoleServer = await listen((req, res) => {
			const url = new URL(req.url, "http://127.0.0.1");
			if (url.pathname === "/control") {
				res.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "sid=control-cookie; Path=/; SameSite=Strict" });
				// `allow-same-origin`, the one token the console never sets, and no policy on the page: what sealing prevents.
				return res.end(consolePage("/control-frame", "allow-scripts allow-same-origin"));
			}
			if (url.pathname === "/control-frame") {
				res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
				return res.end(bytes);
			}
			applySecurityHeaders(res);
			if (url.pathname === "/console") {
				res.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "sid=console-cookie; Path=/; SameSite=Strict" });
				return res.end(consolePage(FRAME_PATH, "allow-scripts"));
			}
			if (url.pathname === "/static/console.css") {
				res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
				return res.end(CONSOLE_CSS);
			}
			if (url.pathname === "/static/console.js") {
				res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
				return res.end(CONSOLE_SCRIPT);
			}
			if (url.pathname === "/runs/kept") {
				res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
				return res.end(artifactPage);
			}
			if (url.pathname === "/api/act/setting-set/preview" && req.method === "POST") {
				asks.push(req.headers[ASKED_BY_HEADER] ?? null);
				res.writeHead(200, { "content-type": "application/json" });
				return res.end(JSON.stringify({ ticket: "tk-1", action: "setting-set", html: String(barLike({ title: "Set maxTurns to 40", lines: ["Asked by decisions.html"], expiresAt: Date.now() + 300_000, now: Date.now(), confirmLabel: "Set it" })) }));
			}
			if (url.pathname === "/api/act/setting-set/confirm" && req.method === "POST") {
				confirms += 1;
				res.writeHead(503, { "content-type": "application/json" });
				return res.end(JSON.stringify({ error: "this check sets nothing" }));
			}
			if (url.pathname === "/parent.js") {
				res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
				return res.end(PARENT_JS);
			}
			if (url.pathname === "/hop") {
				res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
				return res.end(consolePage("/api/artifact/frame?resident=triage&name=hop.html", "allow-scripts"));
			}
			if (url.pathname === "/api/artifact/frame") {
				const head = res.writeHead.bind(res);
				res.writeHead = (status, headers) => (frameAnswers.push({ name: url.searchParams.get("name"), site: req.headers["sec-fetch-site"] ?? null, status }), head(status, headers));
				const ctx = { req, res, session: { name: "ana", role: "viewer" }, searchParams: url.searchParams, deps: { pageDeps: { fleet }, config: { renderHtml: true, scripts: true } }, json: (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); } };
				return void getArtifactFrame(ctx);
			}
			res.writeHead(404);
			res.end();
		});
		mkdirSync(join(work, "browser"));
		browser = await openChrome({ chrome, work: join(work, "browser"), children, env: { HOME: process.env.HOME }, extraArgs: chromeLaunchArgs({ sandbox }), resolverRules: "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", captureStderr: true });
		tab = await browser.openTarget();
		await tab.send("Page.enable");
		await tab.send("Network.enable");
		await tab.send("Runtime.enable");
		const evaluate = async (expression) => (await tab.send("Runtime.evaluate", { expression, returnByValue: true })).result?.value;
		const frameHeaders = [];
		const open = async (path) => {
			const loaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "page load");
			loaded.catch(() => {});
			consoleServer.requests.length = 0;
			away.requests.length = 0;
			await tab.send("Page.navigate", { url: consoleServer.origin + path });
			await loaded;
			// Long enough for the frame's script, its fetch and its timed leave to have run.
			await new Promise((resolve) => setTimeout(resolve, 2000));
		};
		const reports = async () => String((await evaluate("document.documentElement.dataset.reports || ''")) ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line));

		// The control: no sandbox and no policy, so the page reads the cookie and reaches both servers.
		await open("/control");
		const [control] = await reports();
		assert.ok(control?.ran, `the control's script ran and reported: ${JSON.stringify(control)}`);
		assert.match(control.cookie, /sid=control-cookie/, "the control reads the console's cookie");
		assert.equal(control.fetch, "reached", "the control's fetch reaches the console");
		for (const probe of ["/api/state", "/by-address.png"]) assert.ok(consoleServer.requests.includes(probe), `the control reaches ${probe}: ${JSON.stringify(consoleServer.requests)}`);
		assert.ok(away.requests.includes("/away"), "the control's frame leaves for another origin");

		// The console's frame: the script runs and reaches nothing.
		const frameResponse = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Network.responseReceived" && new URL(m.params.response.url).pathname === "/api/artifact/frame", "frame response");
		frameResponse.catch(() => {});
		await open("/console");
		const headers = Object.fromEntries(Object.entries((await frameResponse).params.response.headers).map(([k, v]) => [k.toLowerCase(), v]));
		frameHeaders.push(headers);
		assert.equal(headers["content-type"], "text/html; charset=utf-8");
		assert.equal(headers["content-security-policy"], ARTIFACT_SCRIPTS_CSP);
		assert.equal(headers["x-frame-options"], "SAMEORIGIN");
		const [sealed, ...more] = await reports();
		assert.equal(more.length, 0, "one report");
		assert.deepEqual(sealed, { ran: true, origin: "null", cookie: "threw", storage: "threw", parent: "threw", fetch: "blocked" }, "its script ran from an origin of its own and reached nothing");
		assert.deepEqual(consoleServer.requests, ["/console", "/parent.js", FRAME_PATH], "the console page, its script and the frame, nothing else");
		assert.deepEqual(away.requests, [], "the frame never left for another origin");
		assert.equal(await evaluate("location.pathname"), "/console", "the top page never moved");

		// The frame's address opened by itself: still an origin of its own, with no cookie, and nothing loaded.
		await open(ALONE_PATH);
		assert.equal(await evaluate("location.pathname + location.search"), ALONE_PATH);
		assert.equal(await evaluate("self.origin"), "null", "sealed by its own policy");
		assert.equal(await evaluate("document.title"), "ran", "its script runs");
		assert.equal(await evaluate("(() => { try { return document.cookie; } catch { return 'threw'; } })()"), "threw", "no cookie");
		assert.deepEqual(consoleServer.requests, [ALONE_PATH], "nothing but the page reached the console: no fetch, no image by address");

		// A page that loads another kept file into its own frame: the console's page loaded it as same-origin; the page's
		// own load is cross-site (its origin is opaque) and refused.
		frameAnswers.length = 0;
		await open("/hop");
		assert.deepEqual(frameAnswers.map((a) => [a.name, a.site, a.status]), [["hop.html", "same-origin", 200], ["alone.html", "cross-site", 403]], "the console's load served, the page's own refused");

		// Its buttons, through the console's real page and script.
		buttons = BUTTONS_PAGE;
		const loaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "page load");
		loaded.catch(() => {});
		consoleServer.requests.length = 0;
		await tab.send("Page.navigate", { url: `${consoleServer.origin}/runs/kept?resident=triage&name=decisions.html&host=mini2` });
		await loaded;
		const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
		// Until `test` holds, a tenth of a second at a time, for at most `ms`: a frame's timers run when its browser runs them.
		const until = async (test, ms, what) => {
			for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await test()) return;
			assert.fail(`within ${ms / 1000} s: ${what}`);
		};
		// The bar that says Previewing has a greyed button too, and stands there before the console has been asked.
		const confirmState = () => evaluate("(() => { const b = document.querySelector('#confirm-slot [data-confirm]'); return b && !b.closest('.confirm--busy') ? (b.disabled ? 'disabled' : 'armed') : 'none'; })()");
		await until(async () => (await confirmState()) !== "none", 5000, "the preview's bar is drawn");
		assert.equal(await confirmState(), "disabled", "not ready when the bar arrives");
		assert.match(String(await evaluate("document.querySelector('[data-artifact-dropped]').textContent")), /^2 messages from this page dropped, never acted on/, "the two are counted");
		assert.deepEqual(asks, ["resident=triage&name=decisions.html&host=mini2"], "the action's preview was asked for once, naming the page");
		assert.equal(await evaluate("document.querySelector('[data-artifact-ask]').nextElementSibling === document.getElementById('confirm-slot')"), true, "above the frame");
		// The slot was placed before it was focused: a focused node moved in a real browser loses the focus to the body.
		assert.equal(await evaluate("document.getElementById('confirm-slot').contains(document.activeElement)"), true, "the focus is in the slot");
		const drawnAt = Date.now();
		await until(async () => (await confirmState()) === "armed", 3000, "Confirm is armed");
		assert.ok(Date.now() - drawnAt >= 800, `armed about a second after the bar, not at once (${Date.now() - drawnAt} ms)`);
		await evaluate("document.querySelector('#confirm-slot [data-cancel]').click()");
		await until(async () => consoleServer.requests.includes("/runs"), 8000, "the open moves the top page to /runs");

		// A page that wants the second press.
		buttons = PRESS_PAGE;
		frameAnswers.length = 0;
		await tab.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
		await open("/runs/kept?resident=triage&name=decisions.html&host=mini2");
		const mouse = (type, at, more = {}) => tab.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1, ...more });
		const go = async (from, to, steps = 12) => { for (let i = 1; i <= steps; i++) await mouse("mouseMoved", { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }); };
		const press = async (at) => { await mouse("mousePressed", at); await mouse("mouseReleased", at); };
		const spot = (selector) => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), top: r.top, bottom: r.bottom } : null; })()`);
		const shown = () => evaluate("getComputedStyle(document.querySelector('iframe[data-artifact-frame]')).display !== 'none'");
		// Once to learn where Confirm comes, and that Cancel brings the page back as it was.
		const inPage = await spot("iframe[data-artifact-frame]");
		await go({ x: 5, y: 5 }, { x: inPage.x, y: inPage.top + 60 });
		await press({ x: inPage.x, y: inPage.top + 60 });
		await until(async () => (await confirmState()) !== "none", 5000, "the press asked");
		assert.equal(await shown(), false, "the page is put away while the preview is open");
		// The bar's bold font arrives with the first bar and makes the button narrower: that is no scroll.
		await wait(500);
		await evaluate("document.fonts.ready.then(() => true)");
		const place = await spot("#confirm-slot [data-confirm]");
		await wait(500);
		assert.deepEqual(await spot("#confirm-slot [data-confirm]"), place, "and scrolls nothing");
		const cancel = await spot("#confirm-slot [data-cancel]");
		await go({ x: inPage.x, y: inPage.top + 60 }, cancel);
		await press(cancel);
		await until(shown, 3000, "Cancel brings the page back");
		assert.equal(frameAnswers.length, 1, "and it was not loaded again");
		// A page of its own again, not scrolling yet: the pointer goes deep into it, to where Confirm will come.
		await open("/runs/kept?resident=triage&name=decisions.html&host=mini2");
		const page = await spot("iframe[data-artifact-frame]");
		assert.ok(place.y > page.top && place.y < page.bottom, `Confirm comes where the page stood, or this proves nothing: ${JSON.stringify({ place, page })}`);
		await go({ x: page.x, y: page.bottom - 5 }, place, 25);
		await press(place);
		await until(async () => (await confirmState()) !== "none", 5000, "the press asked");
		for (let i = 0; i < 3; i++) { await wait(600); await press(place); assert.equal(await confirmState(), "disabled", "a press before the second is over puts it off"); }
		await until(async () => (await confirmState()) === "armed", 3000, "Confirm is ready once nobody presses");
		assert.equal(await evaluate(`document.elementFromPoint(${place.x}, ${place.y})?.closest("[data-confirm]") !== null`), true, "Confirm is under the pointer");
		await press(place);
		await wait(300);
		assert.equal(confirms, 0, "a press where the page stood, by a pointer that went nowhere since, sends nothing");
		await go(place, { x: place.x + 40, y: place.y }, 4);
		const now = await spot("#confirm-slot [data-confirm]");
		await go({ x: place.x + 40, y: place.y }, now, 4);
		await press(now);
		await until(() => confirms === 1, 3000, "one after the pointer moved is sent");
		return { ok: true, csp: ARTIFACT_SCRIPTS_CSP, report: sealed, asked: asks[0], secondPress: "held" };
	} finally {
		if (tab) await tab.close().catch(() => {});
		if (browser) {
			await browser.close();
			browser.removeSingleton();
		}
		for (const child of children) child.kill("SIGKILL");
		await consoleServer?.close();
		await away?.close();
		rmSync(work, { recursive: true, force: true });
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const chrome = findChrome();
	if (!chrome?.path) {
		if (process.argv.includes("--require")) throw new Error("Chrome is required");
		console.log("SKIP: Chrome is unavailable");
	} else console.log(JSON.stringify(await checkArtifactFrameBrowser({ chrome: chrome.path })));
}
