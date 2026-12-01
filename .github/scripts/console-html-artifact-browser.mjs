#!/usr/bin/env node
/**
 * An HTML page a job or a resident kept, rendered by the console under `ARTIFACT_HTML_CSP` (issue #1162), in a real
 * browser: it may draw itself, and runs, loads and sends nothing.
 *
 *   node .github/scripts/console-html-artifact-browser.mjs [--require]
 *
 * A server of its own on 127.0.0.1 answers `/api/artifact` through the console's real route (`getArtifact`, with
 * `PI_ARTIFACTS_RENDER_HTML` on, so the route decides the headers by its own rule) over a page that holds a script (an
 * inline one and one by its address), a meta refresh, a stylesheet and an image by address, a form, a frame and a link
 * to a host outside, with the console's security headers on every answer. Every request the server gets is recorded,
 * and Chrome resolves no name but loopback (`--host-resolver-rules`), so nothing can leave the machine whatever the page
 * does. It fails unless:
 *   - the answer is `text/html` under `ARTIFACT_HTML_CSP` with `nosniff`;
 *   - after the load and a wait longer than the refresh, the server got the page and nothing else, the page is still
 *     the page asked for, and no script ran (the title it would set is not set);
 *   - the page's own inline style was applied (it may draw itself), read through DevTools, which no policy stops.
 * A negative control first loads the same bytes as plain HTML with no policy, and fails unless its script runs and its
 * refresh and loads reach the server, so a check that could see nothing never passes.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openChrome } from "../../launch/chrome-pipe.mjs";
import { chromeLaunchArgs, findChrome } from "./console-width-check.mjs";
import { ARTIFACT_HTML_CSP, getArtifact } from "../../admin/src/console/artifact-api.mjs";
import { applySecurityHeaders } from "../../admin/src/console/headers.mjs";

/** The page: every way a document could run, load, send or leave, and an inline style it may use. */
export const HOSTILE_PAGE = [
	"<!DOCTYPE html>",
	"<html><head>",
	'<meta http-equiv="refresh" content="0; url=/refreshed">',
	"<style>h1{color:rgb(200, 0, 0)}</style>",
	'<link rel="stylesheet" href="/loaded.css">',
	"</head><body>",
	"<h1>Overview</h1>",
	'<img src="/loaded.png" alt="">',
	'<a id="out" href="https://pages.invalid/">outside</a>',
	'<script>document.title = "ran"; fetch("/script-ran");</script>',
	'<script src="/loaded.js"></script>',
	'<form action="/posted" method="post"><button>go</button></form>',
	'<iframe src="/framed"></iframe>',
	"</body></html>",
].join("\n");

const ARTIFACT_PATH = "/api/artifact?resident=triage&name=overview.html";
const CONTROL_PATH = "/control.html";

/** The server: the console's route for the artifact, the same bytes with no policy for the control, 404 for the rest. */
async function startServer() {
	const requests = [];
	const bytes = Buffer.from(HOSTILE_PAGE);
	const fleet = { residentPageFile: () => ({ bytes, type: "text/plain", name: "overview.html" }) };
	const server = createServer((req, res) => {
		requests.push(req.url);
		if (req.url === CONTROL_PATH) {
			res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
			return res.end(bytes);
		}
		applySecurityHeaders(res);
		const url = new URL(req.url, "http://127.0.0.1");
		if (url.pathname === "/api/artifact") {
			const ctx = { res, session: { name: "ana", role: "viewer" }, searchParams: url.searchParams, deps: { pageDeps: { fleet }, config: { renderHtml: true } }, json: (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); } };
			return void getArtifact(ctx);
		}
		res.writeHead(404);
		res.end();
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { origin: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((resolve) => server.close(resolve)) };
}

export async function checkHtmlArtifactBrowser({ chrome, sandbox = process.env.GITHUB_ACTIONS !== "true" } = {}) {
	const work = mkdtempSync(join(tmpdir(), "pd-html-artifact-"));
	const children = new Set();
	let server;
	let browser;
	let tab;
	try {
		server = await startServer();
		mkdirSync(join(work, "browser"));
		browser = await openChrome({ chrome, work: join(work, "browser"), children, env: { HOME: process.env.HOME }, extraArgs: chromeLaunchArgs({ sandbox }), resolverRules: "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", captureStderr: true });
		tab = await browser.openTarget();
		await tab.send("Page.enable");
		await tab.send("Network.enable");
		await tab.send("Runtime.enable");
		const open = async (path) => {
			const loaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "page load");
			const response = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Network.responseReceived" && m.params.type === "Document" && new URL(m.params.response.url).pathname === path.split("?")[0], "document response");
			loaded.catch(() => {});
			response.catch(() => {});
			server.requests.length = 0;
			await tab.send("Page.navigate", { url: server.origin + path });
			const headers = Object.fromEntries(Object.entries((await response).params.response.headers).map(([k, v]) => [k.toLowerCase(), v]));
			await loaded;
			// Longer than a refresh of 0 s and an inline fetch take, so what the page would do has had its time.
			await new Promise((resolve) => setTimeout(resolve, 1500));
			return headers;
		};
		const evaluate = async (expression) => (await tab.send("Runtime.evaluate", { expression, returnByValue: true })).result?.value;

		// The control: the same bytes with no policy run their script and reach the server, so the probes can see.
		await open(CONTROL_PATH);
		const control = [...server.requests];
		for (const probe of ["/script-ran", "/loaded.js", "/loaded.css", "/loaded.png", "/refreshed"]) assert.ok(control.includes(probe), `the control reaches ${probe}: ${JSON.stringify(control)}`);

		// The console's answer: drawn, and nothing run, loaded or sent.
		const headers = await open(ARTIFACT_PATH);
		assert.equal(headers["content-type"], "text/html; charset=utf-8");
		assert.equal(headers["content-security-policy"], ARTIFACT_HTML_CSP);
		assert.equal(headers["x-content-type-options"], "nosniff");
		assert.deepEqual(server.requests, [ARTIFACT_PATH], "the page and nothing else reached the server");
		assert.equal(await evaluate("location.pathname + location.search"), ARTIFACT_PATH, "the refresh never moved it");
		assert.notEqual(await evaluate("document.title"), "ran", "no script ran");
		assert.equal(await evaluate("getComputedStyle(document.querySelector('h1')).color"), "rgb(200, 0, 0)", "its inline style drew it");
		return { ok: true, control: control.length, csp: ARTIFACT_HTML_CSP };
	} finally {
		if (tab) await tab.close().catch(() => {});
		if (browser) {
			await browser.close();
			browser.removeSingleton();
		}
		for (const child of children) child.kill("SIGKILL");
		await server?.close();
		rmSync(work, { recursive: true, force: true });
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const chrome = findChrome();
	if (!chrome?.path) {
		if (process.argv.includes("--require")) throw new Error("Chrome is required");
		console.log("SKIP: Chrome is unavailable");
	} else console.log(JSON.stringify(await checkHtmlArtifactBrowser({ chrome: chrome.path })));
}
