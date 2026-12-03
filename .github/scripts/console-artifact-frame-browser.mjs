#!/usr/bin/env node
/**
 * A kept page inside the console (issue #1192), in a real browser: its own scripts run in the console's frame, sealed
 * twice, and reach nothing of the console's.
 *
 *   node .github/scripts/console-artifact-frame-browser.mjs [--require]
 *
 * A server of its own on 127.0.0.1 plays the console: `/console` is a page under the console's real security headers
 * (`applySecurityHeaders`) that sets a cookie and frames `/api/artifact/frame` exactly as the `/artifact` page does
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
/** The console's page: a cookie, the console's own script by address, and the frame as `/artifact` draws it. */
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
		const fleet = { residentPageFile: (resident, name) => (name === "alone.html" ? { bytes: Buffer.from(ALONE_PAGE), type: "text/plain", name } : { bytes, type: "text/plain", name: "decisions.html" }) };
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
			if (url.pathname === "/parent.js") {
				res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
				return res.end(PARENT_JS);
			}
			if (url.pathname === "/api/artifact/frame") {
				const ctx = { res, session: { name: "ana", role: "viewer" }, searchParams: url.searchParams, deps: { pageDeps: { fleet }, config: { renderHtml: true, scripts: true } }, json: (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); } };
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
		return { ok: true, csp: ARTIFACT_SCRIPTS_CSP, report: sealed };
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
