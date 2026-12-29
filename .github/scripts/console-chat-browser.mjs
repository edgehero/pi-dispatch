#!/usr/bin/env node
/**
 * The Assistant's page (issues #1191 and #1364) in a real browser, under the console's real security headers and its CSP
 * (`script-src 'self'`, no eval): the console's own script loads the chat's bundle (`/static/chat.js`, the AI SDK's
 * `AbstractChat` over its `DefaultChatTransport`), which sends a message and draws the answer as it streams.
 *
 *   node .github/scripts/console-chat-browser.mjs [--require]
 *
 * A server on 127.0.0.1 plays the console: `/chat` is the real page (the operator's new conversation, drawn by the page
 * table, `CHAT_DRAW`), the console's real stylesheet and script, and the chat's real bundle. Its `POST /api/chat`
 * answers the AI SDK UI message stream the console sends (`chat-api.mjs`): the turn, the relay's `data-queued`, a text
 * and a tool call whose answer is a proposal; a second message is refused as a held key, as the console refuses one.
 * The card's Review asks `resident-resume`'s preview with the conversation's ask header, and Confirm's answer closes the
 * slot and tells the card, which posts its note. It fails unless:
 *   - no CSP violation and no page error is reported, and the bundle ran (`window.piDispatchChat`);
 *   - the first message's request is `{ "text": ... }` alone (the console keeps the conversation), and the next carries
 *     the conversation the first part named;
 *   - the log draws the person's bubble, the streamed text, the tool's row waiting and the card;
 *   - Review asks the preview with `x-pi-dispatch-asked-by: chat=<conv>`, Confirm is armed a second later, and its
 *     answer leaves the card saying it was confirmed and posts the note, with no reload;
 *   - the refused message leaves the log, and the page says why;
 *   - the chat's bundle, served by the console's own `answerStatic` (issue #1220), is asked again on the next page
 *     with its ETag and answered 304 with no body, or kept, never sent whole twice. The result names the bytes the
 *     browser took for it on the first page and on the next;
 *   - the dock rail's count of cards waiting (issue #1221) follows the dock's state: drawn when the dock opens, gone
 *     after an answer that leaves none, back after one that brings two, and shown on the closed rail with its words;
 *   - the dock's answer (issue #1292) draws its markdown as elements of the allowlist (a list, bold, inline code, a
 *     console link), every injection beside it stays text and runs nothing, a tool row whose answer held outside text
 *     carries the mark and no box is drawn, and the header says the state the dock read;
 *   - an answer card (issue #1292) shows the exact answer its body binds, whole and as text, its injection running
 *     nothing; Review asks `parked-answer`'s preview with `chat=<conv>&card=<call>` and that very body, nothing is sent
 *     before Confirm, and Confirm's answer tells the card, which posts its note;
 *   - a page's button that asks the chat something (issue #1242) opens the dock with the question in its box, sends nothing, and
 *     leaves what is typed on the page and in the chat;
 *   - Command K and Ctrl K (issue #1364) open it over the page from the sidebar and from its rail, the keyboard in its box, and
 *     Escape, the same keys and the dimmed page close it and give the keyboard back, the kept choice unmoved; a question of the
 *     console's own sends itself; a card left as it is says so in one line, posts its note and asks nothing of the console; an
 *     answer's cost comes with the stream;
 *   - what the chat did at once (issue #1242) has its Undo, which names its conversation and its call, and its line says
 *     it was undone once confirmed.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openChrome } from "../../launch/chrome-pipe.mjs";
import { chromeLaunchArgs, findChrome } from "./console-width-check.mjs";
import { refusalHtml } from "../../admin/src/console/confirm-view.mjs";
import { barLike } from "../../admin/test/helpers/preview-bar.mjs";
import { applySecurityHeaders } from "../../admin/src/console/headers.mjs";
import { ASKED_BY_HEADER } from "../../admin/src/console/page-ask.mjs";
import { PERSON_HEADER } from "../../admin/src/console/session-ends.mjs";
import { answerStatic, STATIC_ASSETS } from "../../admin/src/console/static-assets.mjs";
import { CHAT_LEFT_NOTE } from "../../admin/src/console/chat-parts.mjs";
import { CHAT_DRAW, CHAT_SET_CONV } from "../../admin/test/helpers/chat-goldens.mjs";

const CONV = "c9e1d2c3b4a5f6e7d8c9";
// Issue #1292: the Assistant's markdown, drawn as elements, beside injections that must stay text.
const MARKDOWN = "Two runs park.\n- **gh-2f6a** waits on [Parked](/parked)\n- `labeler` is paused\n\n<img src=x onerror=\"window.__pwned=1\"> [x](javascript:window.__pwned=2) [y](//evil.example) **open";
const TURN = "t0a1b2c3d4e5f6a7b8c9";
/** The preview a press asked for is here, armed. The slot's placeholder has a Confirm too, so this looks for what its ticket alone brings: how long it still holds. */
/** What the console says of a Confirm whose ticket ended. */
const LATE = "this preview is over; preview it again";
const PREVIEWED = `!!document.querySelector("#confirm-slot [data-expires]") && !!document.querySelector("#confirm-slot [data-confirm]:not([disabled])")`;
// Issue #1292: the body an answer card binds, whole: what the console's preview is asked with, and what the card shows.
const ANSWER_BODY = { jobId: "gh-4f21", text: "Use the staging database.\n<img src=x onerror=\"window.__pwned=4\"> then run the migrations." };
const ANSWER = [
	{ type: "data-turn", data: { turn: TURN, conv: CONV }, transient: true },
	{ type: "data-queued", data: { ahead: 1 }, transient: true },
	{ type: "start", messageId: "m1" },
	{ type: "start-step" },
	{ type: "text-start", id: "x1" },
	{ type: "text-delta", id: "x1", delta: "Two runs park. " },
	{ type: "text-delta", id: "x1", delta: "labeler waits for your confirm." },
	{ type: "text-end", id: "x1" },
	{ type: "tool-input-available", toolCallId: "call_1", toolName: "dispatch_resident_resume", input: { name: "labeler" } },
	{ type: "tool-output-available", toolCallId: "call_1", output: { kind: "proposal", action: "resident-resume", body: { name: "labeler" }, why: "this action needs the person's confirm", card: { title: "Resume labeler", rows: [["Starts", "it, on its own machine"], ["Writes", "its pause is cleared, as resident-resume, with your name"]] } } },
	// Issue #1292: an answer card, its text with a line break and an injection the run put in its question.
	{ type: "tool-input-available", toolCallId: "call_2|fc_9", toolName: "dispatch_answer", input: { jobId: "gh-4f21", text: "x", why: "y" } },
	{ type: "tool-output-available", toolCallId: "call_2|fc_9", output: { kind: "proposal", action: "parked-answer", body: ANSWER_BODY, why: "an answer is sent only once the person confirms it on its card, in their own session", answer: { kind: "question", run: "gh-4f21", resident: null, item: "acme/web#12", cue: "Awaiting input", page: "/run?id=gh-4f21", said: { text: "the card's own words, never drawn" }, why: "the thread names staging" } } },
	{ type: "finish-step" },
	{ type: "finish" },
];

async function listen(handler) {
	const requests = [];
	const server = createServer((req, res) => {
		const chunks = [];
		req.on("data", (c) => chunks.push(c));
		req.on("end", () => {
			const body = Buffer.concat(chunks).toString("utf8");
			const entry = { method: req.method, path: req.url, body, asked: req.headers[ASKED_BY_HEADER] ?? null, person: req.headers[PERSON_HEADER] ?? null, inm: req.headers["if-none-match"] ?? null };
			requests.push(entry);
			handler(req, res, body);
			entry.status = res.statusCode;
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { origin: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((resolve) => server.close(resolve)) };
}

export async function checkChatBrowser({ chrome, sandbox = process.env.GITHUB_ACTIONS !== "true" } = {}) {
	const work = mkdtempSync(join(tmpdir(), "pd-chat-browser-"));
	const children = new Set();
	let server;
	let browser;
	let tab;
	try {
		const page = String(await CHAT_DRAW["chat-new.operator"]());
		// The Assistant docked beside an ordinary page (Check an event), open, as the shell draws it.
		const docked = String(await CHAT_DRAW["dock-open.operator"]());
		// A project's Settings with the chat open beside them, as its golden has them.
		const settings = readFileSync(new URL("../../admin/test/fixtures/console/panels/project-council-chat-beside.operator.html", import.meta.url), "utf8");
		let sent = 0;
		// Issue #1221: the person's cards waiting, as the dock's state answers it; the steps below change it.
		let waitingNow = 1;
		server = await listen((req, res, body) => {
			const url = new URL(req.url, "http://127.0.0.1");
			applySecurityHeaders(res);
			const json = (status, value) => {
				res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
				res.end(JSON.stringify(value));
			};
			if (url.pathname === "/chat") {
				res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
				return res.end(page);
			}
			if (url.pathname === "/automation/check") {
				res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
				return res.end(docked);
			}
			if (url.pathname === "/projects/billing/settings/council") {
				res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
				return res.end(settings);
			}
			if (url.pathname === "/api/chat/state") return json(200, { state: { running: true, state: "running", name: "fleet-chat" }, waiting: waitingNow });
			// A long conversation, thirty exchanges, the newest last: the dock must scroll its log, not the page.
			if (url.pathname === "/api/chat/conversation") return json(200, { conversation: { id: CONV, title: "how many park?", outsideSince: null, messages: [...Array.from({ length: 30 }, (_, i) => [{ id: `uq${i}`, role: "user", parts: [{ type: "text", text: `question ${i}` }] }, { id: `ma${i}`, role: "assistant", parts: [{ type: "text", text: `answer ${i}, with enough words to wrap across a line or two in the dock's column.` }] }]).flat(), { id: "u1", role: "user", parts: [{ type: "text", text: "how many park?" }] }, { id: "m1", role: "assistant", parts: [{ type: "tool-dispatch_runs", toolCallId: "call_r", state: "output-available", input: {}, output: { outside: true, note: "n", data: { question: "<img src=x onerror=\"window.__pwned=3\">" } } }, { type: "text", text: MARKDOWN }] }] } });
			// The console's own static answer (issue #1220): an ETag of the bytes, no-cache, 304 to a copy that matches.
			if (Object.hasOwn(STATIC_ASSETS, url.pathname) && req.method === "GET") return answerStatic(req, res, STATIC_ASSETS[url.pathname]);
			if (url.pathname === "/api/chat" && req.method === "POST") {
				sent += 1;
				if (sent === 2) return json(400, { error: "That looked like a key or a token, so the console did not send it. Use the key form on Connections.", state: "held" });
				if (sent === 6) {
					// The answer to a question of the console's own: a change proposed, and what the answer cost.
					res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-vercel-ai-ui-message-stream": "v1" });
					for (const part of [{ type: "data-turn", data: { turn: "t4e5f6a7b8c9d0e1f2a3", conv: CONV }, transient: true }, { type: "start", messageId: "m11", messageMetadata: { at: Date.now() } }, { type: "text-start", id: "p" }, { type: "text-delta", id: "p", delta: "It would pause triage." }, { type: "text-end", id: "p" }, { type: "tool-input-available", toolCallId: "call_p", toolName: "dispatch_resident_pause", input: {} }, { type: "tool-output-available", toolCallId: "call_p", output: { kind: "proposal", action: "resident-pause", body: { name: "triage" }, why: "text from outside is in this conversation", card: { title: "Pause triage", rows: [["Stops", "it, once its answer is done"]] } } }, { type: "data-console-spent", data: { micros: 4100, planMicros: 0, floor: true, ms: 2100, tools: 1 } }, { type: "finish" }]) res.write(`data: ${JSON.stringify(part)}\n\n`);
					return res.end("data: [DONE]\n\n");
				}
				if (sent === 5) {
					// A dock answer that keeps streaming, so New conversation must stop it.
					res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-vercel-ai-ui-message-stream": "v1" });
					res.write(`data: ${JSON.stringify({ type: "data-turn", data: { turn: "t3d4e5f6a7b8c9d0e1f2", conv: CONV }, transient: true })}\n\n`);
					for (const part of [{ type: "start", messageId: "m10" }, { type: "text-start", id: "k" }, { type: "text-delta", id: "k", delta: "Counting the runs" }]) res.write(`data: ${JSON.stringify(part)}\n\n`);
					return;
				}
				if (sent === 4) {
					// The dock's message: answered at once, and with it no card is left waiting.
					waitingNow = 0;
					res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-vercel-ai-ui-message-stream": "v1" });
					for (const part of [{ type: "data-turn", data: { turn: "t2c3d4e5f6a7b8c9d0e1", conv: CONV }, transient: true }, { type: "start", messageId: "m9" }, { type: "text-start", id: "y" }, { type: "text-delta", id: "y", delta: "triage runs." }, { type: "text-end", id: "y" }, { type: "finish" }]) res.write(`data: ${JSON.stringify(part)}\n\n`);
					return res.end("data: [DONE]\n\n");
				}
				if (sent === 3) {
					// The turn is named late: a Stop pressed before then must stop it once it is.
					res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-vercel-ai-ui-message-stream": "v1" });
					req.on("close", () => {});
					setTimeout(() => res.write(`data: ${JSON.stringify({ type: "data-turn", data: { turn: "t1b2c3d4e5f6a7b8c9d0", conv: CONV }, transient: true })}\n\n`), 700);
					return;
				}
				res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-vercel-ai-ui-message-stream": "v1" });
				let i = 0;
				const next = () => {
					if (i < ANSWER.length) {
						res.write(`data: ${JSON.stringify(ANSWER[i++])}\n\n`);
						setTimeout(next, 40);
					} else res.end("data: [DONE]\n\n");
				};
				return next();
			}
			if (url.pathname === "/api/chat/conversations") return json(200, { conversations: [{ id: CONV, title: "how many park?", at: Date.now(), outsideSince: null }] });
			if (url.pathname === "/api/chat/note" && req.method === "POST") return json(200, { ok: true });
			if (url.pathname === "/api/chat/stop" && req.method === "POST") return json(200, { ok: true });
			if (url.pathname === "/api/act/resident-resume/preview" && req.method === "POST") {
				return json(200, { ticket: "tk-1", action: "resident-resume", html: String(barLike({ title: "Resume resident labeler", lines: ["Asked by the Assistant, in your conversation."], expiresAt: Date.now() + 300_000, now: Date.now(), confirmLabel: "Confirm" })) });
			}
			if (url.pathname === "/api/act/resident-resume/confirm" && req.method === "POST") return json(200, { ok: true, html: "<p>Resumed.</p>" });
			// Issue #1292: an answer card's preview and its confirm, the console's own.
			if (url.pathname === "/api/act/parked-answer/preview" && req.method === "POST") {
				return json(200, { ticket: "tk-2", action: "parked-answer", html: String(barLike({ title: "Answer parked run gh-4f21", lines: ["Drafted by the Assistant, on its card in your conversation."], expiresAt: Date.now() + 300_000, now: Date.now(), confirmLabel: "Answer" })) });
			}
			if (url.pathname === "/api/act/parked-answer/confirm" && req.method === "POST") return json(200, { ok: true, html: "<p>Answered.</p>" });
			res.writeHead(404);
			res.end();
		});
		mkdirSync(join(work, "browser"));
		browser = await openChrome({ chrome, work: join(work, "browser"), children, env: { HOME: process.env.HOME }, extraArgs: chromeLaunchArgs({ sandbox }), resolverRules: "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", captureStderr: true });
		tab = await browser.openTarget();
		await tab.send("Page.enable");
		await tab.send("Runtime.enable");
		// Every CSP violation and page error, written down before the page's own scripts run.
		await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: 'window.__seen = []; addEventListener("securitypolicyviolation", (e) => window.__seen.push("csp " + e.violatedDirective + " " + e.blockedURI + " at " + e.sourceFile + ":" + e.lineNumber + ":" + e.columnNumber)); addEventListener("error", (e) => window.__seen.push("error " + e.message));' });
		const evaluate = async (expression) => (await tab.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value;
		const until = async (expression, what, ms = 8000) => {
			const end = Date.now() + ms;
			while (Date.now() < end) {
				if (await evaluate(expression)) return;
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			const state = await evaluate(`JSON.stringify({ seen: window.__seen, slot: (document.querySelector("[data-confirm]") || {}).outerHTML || null, card: (document.querySelector("#p-wapc-chat .as-card") || {}).outerHTML || null, status: (document.querySelector("[data-chat-status]") || {}).textContent || null, slotText: (document.getElementById("${"confirm-slot"}") || document.querySelector("[data-slot]") || {}).innerText || null })`);
			console.error("requests:", JSON.stringify(server.requests.map((r) => `${r.method} ${r.path}`)));
			throw new Error(`timed out waiting for ${what}: ${state}`);
		};
		// A desktop's width, where the page is three columns and the preview's place shows.
		await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
		const loaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "page load");
		loaded.catch(() => {});
		await tab.send("Page.navigate", { url: `${server.origin}/chat` });
		await loaded;
		await until("typeof window.piDispatchChat === 'function'", "the chat's bundle");
		await new Promise((resolve) => setTimeout(resolve, 300));
		const bundleBytes = async () => evaluate(`(performance.getEntriesByName(location.origin + "/static/chat.js").at(-1) || {}).transferSize ?? null`);
		const firstBundleBytes = await bundleBytes();
		// A mark the page keeps for as long as it is not loaded again: any reload clears it.
		await evaluate("window.__mark = 'kept'");
		assert.ok(await evaluate(`!!document.querySelector("[data-chat-convs-empty]")`), "a new page says it has no conversations yet");
		// The first message.
		await evaluate(`(() => { const box = document.querySelector("#p-wapc-chat textarea"); box.value = "how many park?"; document.querySelector("[data-chat-form]").requestSubmit(); })()`);
		await until(`!!document.querySelector("#p-wapc-chat [data-chat-review]")`, "the proposal's card");
		const first = server.requests.find((r) => r.path === "/api/chat");
		assert.deepEqual(JSON.parse(first.body), { text: "how many park?" }, "the first message is its text alone");
		const log = await evaluate(`document.querySelector("[data-chat-log]").innerText`);
		for (const said of ["how many park?", "Two runs park. labeler waits for your confirm.", "Resume labeler", "preview", "its pause is cleared", "Review and confirm", "Not now"]) assert.ok(log.includes(said), `the log shows ${JSON.stringify(said)}: ${log}`);
		assert.equal(await evaluate(`location.pathname + location.search`), `/chat?conv=${CONV}`, "the address names the conversation the first part named");
		assert.ok(typeof first.person === "string" && /\.operator$/.test(first.person), `the message says the page's person: ${first.person}`);
		await until(`document.querySelector("[data-chat-status]").hidden`, "the waiting line gone once the answer came");
		await until(`!document.querySelector("[data-chat-convs-empty]") && document.querySelectorAll("[data-chat-convs] a").length === 1`, "the conversation listed and the empty line gone");
		// Review, then Confirm a second later: the console's own preview, asked by the conversation.
		await evaluate(`document.querySelector("#p-wapc-chat [data-chat-review]").click()`);
		await until(PREVIEWED, "Confirm armed");
		// The preview opens right after the card, in the conversation; the page keeps its three columns.
		assert.ok(await evaluate(`(() => { const slot = document.getElementById("confirm-slot"); const before = slot && slot.previousElementSibling; return !!before && before.matches(".as-card") && !!slot.closest("#p-wapc-chat"); })()`), "the preview is after the card");
		assert.ok(await evaluate(`(() => { const chat = document.getElementById("p-wapc-chat").getBoundingClientRect(); const about = document.getElementById("p-wapc-about").getBoundingClientRect(); return about.left >= chat.right && about.top < chat.top + 40; })()`), "This conversation stays in the right column");
		assert.equal(server.requests.find((r) => r.path === "/api/act/resident-resume/preview")?.asked, `chat=${CONV}`, "the preview is asked with the conversation's header");
		await evaluate(`document.querySelector("[data-confirm]").click()`);
		await until(`/^Confirmed by you at \\d\\d:\\d\\d\\.$/.test((document.querySelector("#p-wapc-chat [data-chat-confirmed]") || {}).textContent || "")`, "the card told");
		await new Promise((resolve) => setTimeout(resolve, 300));
		const note = server.requests.find((r) => r.path === "/api/chat/note");
		assert.deepEqual(JSON.parse(note?.body ?? "null"), { conv: CONV, key: "m1:call_1", text: "You confirmed resident-resume: Resume labeler." }, "the card posts its note, naming the card");
		// Issue #1292: the answer card shows the exact answer its body binds, whole and as text; Review asks the console's
		// preview with the card's own ask and that very body, and Confirm tells the card, which posts its note.
		const card = await evaluate(`(() => { const c = document.querySelector("#p-wapc-chat [data-chat-answer]"); return c && { asked: c.getAttribute("data-asked-by"), said: c.querySelector(".as-quote").innerText, images: c.querySelectorAll("img").length, link: c.querySelector("a.link")?.getAttribute("href") ?? null, words: c.innerText, pwned: window.__pwned ?? null }; })()`);
		assert.ok(card, "the answer card is drawn");
		assert.equal(card.asked, `chat=${CONV}&card=${encodeURIComponent("call_2|fc_9")}`, "the card names its conversation and its call");
		assert.equal(card.said, ANSWER_BODY.text, "the whole answer, with its line break, as text");
		assert.deepEqual([card.images, card.pwned, card.link], [0, null, "/run?id=gh-4f21"], `nothing ran: ${JSON.stringify(card)}`);
		assert.ok(!card.words.includes("the card's own words"), "the answer is read from the body, never the card's words");
		assert.ok(/Why\s+the thread names staging/i.test(card.words), card.words);
		await evaluate(`document.querySelector("#p-wapc-chat [data-chat-answer] [data-chat-review]").click()`);
		await until(PREVIEWED, "the answer's Confirm armed");
		const answerPreview = server.requests.find((r) => r.path === "/api/act/parked-answer/preview");
		assert.equal(answerPreview?.asked, `chat=${CONV}&card=${encodeURIComponent("call_2|fc_9")}`, "the preview is asked with the card's own ask");
		assert.deepEqual(JSON.parse(answerPreview?.body ?? "null"), ANSWER_BODY, "the preview is asked with the bound answer, whole");
		assert.equal(server.requests.filter((r) => r.path === "/api/act/parked-answer/confirm").length, 0, "nothing is sent before Confirm");
		await evaluate(`document.querySelector("[data-confirm]").click()`);
		await until(`/^Sent as your answer, through the Assistant, at \\d\\d:\\d\\d\\.$/.test((document.querySelector("#p-wapc-chat [data-chat-answer] [data-chat-confirmed]") || {}).textContent || "")`, "the answer card told");
		const answerConfirm = server.requests.filter((r) => r.path === "/api/act/parked-answer/confirm");
		assert.deepEqual(answerConfirm.map((r) => JSON.parse(r.body)), [{ ticket: "tk-2" }], "one confirm, with the preview's ticket alone");
		await new Promise((resolve) => setTimeout(resolve, 300));
		const answerNote = server.requests.filter((r) => r.path === "/api/chat/note")[1];
		assert.deepEqual(JSON.parse(answerNote?.body ?? "null"), { conv: CONV, key: "m1:call_2|fc_9", text: "You confirmed your written answer for run gh-4f21, sent as your answer through the Assistant." }, "the answer card posts its note");
		// A refused message: it leaves the log, and the page says why.
		await evaluate(`(() => { const box = document.querySelector("#p-wapc-chat textarea"); box.value = "ghp_abcdefghijklmnop1234"; document.querySelector("[data-chat-form]").requestSubmit(); })()`);
		await until(`!document.querySelector("[data-chat-status]").hidden`, "the refusal said");
		const status = await evaluate(`document.querySelector("[data-chat-status]").textContent`);
		assert.match(status, /looked like a key or a token/);
		assert.equal(await evaluate(`document.querySelector("[data-chat-status] a")?.getAttribute("href")`), "/settings/connections", "where a key belongs is one press away");
		// Issue #1364: a message says who wrote it by their name alone, and on the Assistant's own page the keys go to its box.
		assert.equal(await evaluate(`document.querySelector("#p-wapc-chat .as-me .as-time").textContent.split(" · ")[0]`), "ops");
		await evaluate(`document.activeElement.blur()`);
		await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 2 });
		assert.ok(await evaluate(`document.activeElement === document.querySelector("#p-wapc-chat textarea")`), "Ctrl K on its own page is its box");
		const second = server.requests.filter((r) => r.path === "/api/chat")[1];
		assert.deepEqual(JSON.parse(second.body), { text: "ghp_abcdefghijklmnop1234", conv: CONV }, "the next message names its conversation");
		assert.ok(!(await evaluate(`document.querySelector("[data-chat-log]").innerText`)).includes("ghp_"), "the refused message left the log");
		assert.equal(await evaluate(`document.querySelector("#p-wapc-chat textarea").value`), "", "a message held back as a key is never put back in the box");
		// Stop before the console names the turn: the turn is stopped as soon as it is named.
		await evaluate(`(() => { const box = document.querySelector("#p-wapc-chat textarea"); box.value = "and the residents?"; document.querySelector("[data-chat-form]").requestSubmit(); })()`);
		await until(`!document.querySelector("[data-chat-stop]").hidden`, "Stop shown");
		await evaluate(`document.querySelector("[data-chat-stop]").click()`);
		await until(`document.querySelector("[data-chat-status]").textContent === "Stopped."`, "the late turn stopped");
		// The page says Stopped before its request to stop the turn has reached the console.
		for (let i = 0; i < 80 && !server.requests.some((r) => r.path === "/api/chat/stop"); i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
		const stops = server.requests.filter((r) => r.path === "/api/chat/stop");
		assert.deepEqual(stops.map((r) => JSON.parse(r.body)), [{ turn: "t1b2c3d4e5f6a7b8c9d0" }], "the turn named after Stop was pressed is stopped");
		assert.equal(await evaluate("window.__mark"), "kept", "no reload, at any step");
		// The dock beside an ordinary page: open, it loads the person's latest conversation; a message carries the page.
		const docks = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "dock page load");
		docks.catch(() => {});
		await tab.send("Page.navigate", { url: `${server.origin}/automation/check` });
		await docks;
		await until(`(document.querySelector("#fc-dock [data-chat-log]") || {}).innerText && document.querySelector("#fc-dock [data-chat-log]").innerText.includes("Two runs park.")`, "the dock's latest conversation");
		// Issue #1292: the answer's markdown as elements under the real CSP; every injection stays text, and the tool row
		// whose answer held outside text carries the mark, with no empty box.
		const md = await evaluate(`(() => { const t = [...document.querySelectorAll("#fc-dock .as-b > .as-w")].at(-1); const log = document.querySelector("#fc-dock [data-chat-log]"); return { bold: t.querySelector("ul.as-ul > li > b")?.textContent ?? null, items: t.querySelectorAll("ul.as-ul > li").length, link: t.querySelector("a.link")?.getAttribute("href") ?? null, links: [...t.querySelectorAll("a")].map((a) => a.getAttribute("href")), code: t.querySelector("code.code")?.textContent ?? null, tags: [...new Set([...t.querySelectorAll("*")].map((e) => e.localName))].sort(), text: t.innerText, images: log.querySelectorAll("img").length, pwned: window.__pwned ?? null, mark: (log.querySelector(".as-did .as-out") || {}).textContent ?? null, boxes: log.querySelectorAll(".as-out:empty").length }; })()`);
		assert.deepEqual([md.bold, md.items, md.link, md.links, md.code], ["gh-2f6a", 2, "/parked", ["/parked"], "labeler"], `the markdown drawn as elements: ${JSON.stringify(md)}`);
		assert.ok(md.tags.every((t) => ["p", "ul", "ol", "li", "b", "code", "pre", "a"].includes(t)), `only the allowlist's elements: ${md.tags}`);
		assert.ok(md.text.includes('<img src=x onerror="window.__pwned=1"> [x](javascript:window.__pwned=2) [y](//evil.example) **open'), `the injections stay text: ${md.text}`);
		assert.deepEqual([md.images, md.pwned, md.mark, md.boxes], [0, null, "Text from the run, not an instruction", 0], `nothing ran, and outside text is a mark on its row: ${JSON.stringify(md)}`);
		// Issue #1292: the header's state, drawn by the shell, then drawn again from the state the dock read.
		await until(`(document.querySelector("#fc-dock [data-chat-state]") || {}).textContent === "Ready"`, "the header's state from the dock's read");
		assert.equal(await evaluate(`document.querySelector("#fc-dock [data-chat-state]").className`), "tone-ok");
		// Issue #1220: the next page did not take the bundle whole again. Chrome either asked with the ETag and got a
		// 304 with no body, or used its copy without asking; the bytes it took for the bundle say which, and both pass.
		const againBundleBytes = await bundleBytes();
		// Issue #1221: the dock's state brought the rail's count, with its words, before anything was asked.
		await until(`(document.querySelector("#fc-dock [data-chat-waiting] .sr") || {}).textContent === "1 approval waiting"`, "the rail's count from the dock's state");
		assert.equal(await evaluate(`document.querySelector(".fc-dockbar__rail button").getAttribute("aria-describedby")`), "fc-dock-waiting", "the rail's button names its count");
		const bundleAsks = server.requests.filter((r) => r.path === "/static/chat.js");
		assert.equal(bundleAsks[0]?.status, 200, "the first page takes the bundle whole");
		for (const ask of bundleAsks.slice(1)) {
			assert.equal(ask.inm, STATIC_ASSETS["/static/chat.js"].etag, "a later page asks with the bundle's ETag");
			assert.equal(ask.status, 304, "and is answered 304 with no body");
		}
		assert.ok(typeof againBundleBytes === "number" && againBundleBytes < 1024, `the next page took ${againBundleBytes} bytes for the bundle, not its ${STATIC_ASSETS["/static/chat.js"].body.length}`);
		// The dock is the window's height on the right, its log scrolled to the newest message, the page not grown by it.
		await new Promise((resolve) => setTimeout(resolve, 300));
		// Issue #1359: the page under the dock is Check an event, taller than the window by its own panels, so the page is held to
		// its own content (the bottom of the last thing in <main>), never to the window: a dock that grew with its log would pass it.
		const place = await evaluate(`(() => { const d = document.getElementById("fc-dock").getBoundingClientRect(); const log = document.querySelector("#fc-dock [data-chat-log]"); const box = document.querySelector("#fc-dock textarea").getBoundingClientRect(); const own = Math.ceil(Math.max(0, ...[...document.getElementById("main").children].map((c) => c.getBoundingClientRect().bottom)) + scrollY); return { top: d.top, bottom: d.bottom, h: innerHeight, page: document.scrollingElement.scrollHeight, own, atEnd: log.scrollTop + log.clientHeight >= log.scrollHeight - 4, box: box.bottom }; })()`);
		assert.ok(place.top <= 1 && place.bottom <= place.h + 1, `the dock fits the window: ${JSON.stringify(place)}`);
		assert.ok(place.page <= Math.max(place.h, place.own) + 200, `the page does not grow with the conversation: ${JSON.stringify(place)}`);
		assert.ok(place.atEnd, `the log opens on its newest message: ${JSON.stringify(place)}`);
		assert.ok(place.box <= place.h, `the box is in view: ${JSON.stringify(place)}`);
		assert.equal(await evaluate(`document.querySelector("[data-chat-page-link]").getAttribute("href")`), `/chat?conv=${CONV}`, "Page opens the conversation the dock shows");
		assert.ok(await evaluate(`document.querySelector("#fc-dock [data-chat-about-chip]").textContent.startsWith("About: Check an event")`), "the page is its context");
		await evaluate(`(() => { const box = document.querySelector("#fc-dock textarea"); box.value = "what runs?"; box.closest("form").requestSubmit(); })()`);
		await until(`document.querySelector("#fc-dock [data-chat-log]").innerText.includes("triage runs.")`, "the dock's answer");
		await until(`!document.querySelector("#fc-dock [data-chat-waiting]") && !document.querySelector(".fc-dockbar__rail button").hasAttribute("aria-describedby")`, "the count gone once an answer left none, with no reload");
		const fromDock = server.requests.filter((r) => r.path === "/api/chat").at(-1);
		assert.deepEqual(JSON.parse(fromDock.body), { text: "what runs?", conv: CONV, about: { title: "Check an event", path: "/automation/check" } }, "the page goes as its own field, in the latest conversation; the text is what was typed");
		assert.equal(await evaluate("location.pathname"), "/automation/check", "the page's address never changes for the dock");
		// New conversation while an answer streams: the old turn is stopped, never left running unseen.
		await evaluate(`(() => { const box = document.querySelector("#fc-dock textarea"); box.value = "keep going"; box.closest("form").requestSubmit(); })()`);
		// Its words come after the turn's own name, so a page that shows them knows which turn to stop.
		await until(`document.querySelector("#fc-dock [data-chat-log]").innerText.includes("Counting the runs") && !document.querySelector("#fc-dock [data-chat-stop]").hidden`, "the dock's answer streaming");
		const stopsBefore = server.requests.filter((r) => r.path === "/api/chat/stop").length;
		waitingNow = 2;
		await evaluate(`document.querySelector("#fc-dock [data-chat-new]").click()`);
		await until(`document.querySelectorAll("#fc-dock [data-chat-log] > *").length === 0 && document.querySelector("#fc-dock [data-chat-page-link]").getAttribute("href") === "/chat" && document.activeElement.id === "as-dock-text"`, "a new conversation in the dock");
		await until(`(document.querySelector("#fc-dock [data-chat-waiting] .sr") || {}).textContent === "2 approvals waiting"`, "the count back with the next state read");
		for (let i = 0; i < 80 && server.requests.filter((r) => r.path === "/api/chat/stop").length === stopsBefore; i++) await new Promise((resolve) => setTimeout(resolve, 100));
		const stopsAfter = server.requests.filter((r) => r.path === "/api/chat/stop");
		assert.equal(stopsAfter.length, stopsBefore + 1, "the streaming turn was stopped");
		assert.deepEqual(JSON.parse(stopsAfter.at(-1).body), { turn: "t3d4e5f6a7b8c9d0e1f2" });
		// Issue #1364: the console's own questions send themselves, as typed; a card a person leaves is one line, kept so, and sends no change.
		const triesBefore = server.requests.filter((r) => r.path === "/api/chat").length;
		const tried = await evaluate(`(() => { const b = document.querySelector("#fc-dock [data-chat-try]"); const said = b.textContent; b.click(); return said; })()`);
		await until(`document.querySelector("#fc-dock [data-chat-log]").innerText.includes("It would pause triage.")`, "the answer to a question tried");
		const triedSent = server.requests.filter((r) => r.path === "/api/chat");
		assert.deepEqual([triedSent.length, JSON.parse(triedSent.at(-1).body).text], [triesBefore + 1, tried], "one press, one message, its own words");
		await until(`(document.querySelector("#fc-dock .as-did summary") || {}).innerText?.includes("$0.0041 or more")`, "the answer's cost as the stream gave it");
		const actsBefore = server.requests.filter((r) => r.path.startsWith("/api/act/")).length;
		await evaluate(`(() => { const b = document.querySelector("#fc-dock [data-chat-left]"); b.focus(); b.click(); })()`);
		await until(`(document.querySelector("#fc-dock .as-card .badge") || {}).textContent === "not now" && !document.querySelector("#fc-dock .as-card button")`, "the card left as it is, in one line");
		assert.equal(await evaluate(`document.activeElement.getAttribute("data-chat-key")`), "m11:call_p", "the keyboard stays at the card it was in");
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.deepEqual(JSON.parse(server.requests.filter((r) => r.path === "/api/chat/note").at(-1).body), { conv: CONV, key: "m11:call_p", text: CHAT_LEFT_NOTE, left: true });
		assert.equal(server.requests.filter((r) => r.path.startsWith("/api/act/")).length, actsBefore, "and nothing was asked of the console");
		// The page it is about, taken away: the next message carries none.
		await evaluate(`document.querySelector("#fc-dock [data-chat-about-off]").click()`);
		assert.ok(await evaluate(`!document.querySelector("#fc-dock [data-chat-about-chip]") && document.activeElement.id === "as-dock-text"`), "the chip gone, the keyboard in the box");
		// Issue #1364: Command K and Ctrl K open it over the page from anywhere, the keyboard in its box; the same keys, Escape and the
		// dimmed page close it and give the keyboard back; the kept choice does not move.
		const key = (k, modifiers = 0) => tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k === "Escape" ? k : `Key${k.toUpperCase()}`, windowsVirtualKeyCode: k === "Escape" ? 27 : k.toUpperCase().charCodeAt(0), modifiers });
		const overShown = `document.querySelector(".wf").classList.contains("page--chat-overlay") && document.activeElement.id === "as-dock-text" && document.getElementById("fc-dock").getAttribute("role") === "dialog" && !!document.querySelector("main").closest("[inert]") && !document.getElementById("fc-dock").closest("[inert]")`;
		const overGone = `!document.querySelector(".wf").classList.contains("page--chat-overlay") && document.activeElement.id === "at-it" && !document.getElementById("fc-dock").hasAttribute("role") && !document.querySelector("[inert]")`;
		await evaluate(`document.querySelector("main").insertAdjacentHTML("afterbegin", '<button type="button" id="at-it">x</button>')`);
		for (const kept of ["open", "closed"]) {
			await evaluate(`document.querySelector('#fc-dock button[data-chat-mode="${kept}"]').click()`);
			const cookie = await evaluate("document.cookie");
			for (const [opened, closing] of [[4, () => key("Escape")], [2, () => key("k", 2)], [4, () => evaluate(`document.querySelector(".fc-dockbar__scrim").click()`)], [2, () => evaluate(`document.querySelector('#fc-dock .fc-dockbar__in button[data-chat-mode="closed"]').click()`)]]) {
				await evaluate(`document.getElementById("at-it").focus()`);
				await key("k", opened);
				await until(overShown, `${opened === 4 ? "Command" : "Ctrl"} K over the page, from ${kept}`);
				await closing();
				await until(`${overGone} && document.querySelector(".wf").classList.contains("page--chat-${kept}")`, `closed again, back to ${kept}, the keyboard where it was`);
			}
			assert.equal(await evaluate("document.cookie"), cookie, `the kept choice (${kept}) is not moved by the keys`);
		}
		await evaluate(`document.querySelector('#fc-dock button[data-chat-mode="open"]').click(); document.getElementById("at-it").remove()`);
		// Overlay, then Escape back to the sidebar; Close to the rail and open again; each kept in this person's cookie.
		await evaluate(`document.querySelector('#fc-dock button[data-chat-mode="overlay"]').click()`);
		assert.ok(await evaluate(`document.querySelector(".wf").classList.contains("page--chat-overlay") && document.getElementById("fc-dock").getAttribute("data-mode") === "overlay"`), "overlay");
		assert.match(await evaluate("document.cookie"), /pd_chat_dock=ops%3Aoverlay/);
		assert.ok(await evaluate(`document.getElementById("fc-dock").getAttribute("aria-modal") === "true" && !!document.querySelector("main").closest("[inert]")`), "the page under it takes no key");
		await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await until(`document.querySelector(".wf").classList.contains("page--chat-open")`, "Escape back to the sidebar");
		assert.ok(await evaluate(`!document.querySelector("[inert]") && !document.getElementById("fc-dock").hasAttribute("role")`), "and the page is the person's again");
		await evaluate(`document.querySelector('#fc-dock button[data-chat-mode="closed"]').click()`);
		assert.ok(await evaluate(`document.querySelector(".wf").classList.contains("page--chat-closed") && getComputedStyle(document.querySelector(".fc-dockbar__rail")).display !== "none"`), "closed to its rail");
		const railCount = await evaluate(`(() => { const c = document.querySelector(".fc-dockbar__rail [data-chat-waiting] .count"); if (!c) return null; const r = c.getBoundingClientRect(); return { shown: c.querySelector("[aria-hidden]").textContent, said: c.querySelector(".sr").textContent, w: r.width, h: r.height }; })()`);
		assert.ok(railCount && railCount.shown === "2" && railCount.said === "2 approvals waiting" && railCount.w > 0 && railCount.h > 0, `the closed rail shows its count: ${JSON.stringify(railCount)}`);
		assert.equal(await evaluate(`document.querySelector("[data-chat-dock-toggle]").getAttribute("aria-expanded")`), "false");
		await evaluate(`document.querySelector("[data-chat-dock-toggle]").click()`);
		assert.ok(await evaluate(`document.querySelector(".wf").classList.contains("page--chat-open")`), "Ask pi opens it again");
		assert.match(await evaluate("document.cookie"), /pd_chat_dock=ops%3Aopen/);
		// A page's own button that asks the chat something (issue #1242): the chat opens beside the page, closed or not, with the question in its
		// box and nothing sent; what is typed on the page stays, and so does what was typed in the chat. Asked twice it stands once.
		const SAY = "Draft my decision notes for the council of api.";
		const asksPi = () => evaluate(`document.getElementById("asks-pi").click()`);
		const boxSays = () => evaluate(`document.querySelector("#fc-dock textarea").value`);
		await evaluate(`document.querySelector("main").insertAdjacentHTML("afterbegin", '<form data-action="x"><input id="typed" name="notes"><a id="asks-pi" class="btn" href="/chat" data-chat-say="${SAY}">Ask pi to draft them</a></form>'); document.getElementById("typed").value = "half a sentence"; document.querySelector('#fc-dock button[data-chat-mode="closed"]').click()`);
		const sentBefore = server.requests.filter((r) => r.path === "/api/chat").length;
		await asksPi();
		await until(`document.querySelector(".wf").classList.contains("page--chat-open") && document.querySelector("#fc-dock textarea").value !== "" && document.activeElement.id === "as-dock-text"`, "the question in the dock's box, the keyboard with it");
		await asksPi();
		assert.equal(await boxSays(), SAY);
		await evaluate(`document.querySelector("#fc-dock textarea").value = "Keep it short."`);
		await asksPi();
		assert.equal(await boxSays(), `Keep it short.\n${SAY}`, "under what the person had typed there");
		assert.deepEqual([await evaluate(`document.getElementById("typed").value`), await evaluate("location.pathname"), server.requests.filter((r) => r.path === "/api/chat").length], ["half a sentence", "/automation/check", sentBefore], "the page and what is typed on it stay, and nothing is sent");
		// Narrow: open is the rail until the button opens the drawer; Escape hides it again, the kept choice still open.
		await tab.send("Emulation.setDeviceMetricsOverride", { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
		const narrow = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "narrow load");
		narrow.catch(() => {});
		await tab.send("Page.navigate", { url: `${server.origin}/automation/check` });
		await narrow;
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.ok(await evaluate(`getComputedStyle(document.querySelector(".fc-dockbar__in")).display === "none" && getComputedStyle(document.querySelector(".fc-dockbar__rail")).display !== "none"`), "narrow: the rail, nothing over the page");
		assert.equal(await evaluate(`document.querySelector("[data-chat-dock-toggle]").getAttribute("aria-expanded")`), "false");
		await evaluate(`document.querySelector("[data-chat-dock-toggle]").click()`);
		await until(`document.querySelector(".wf").classList.contains("page--chat-shown") && getComputedStyle(document.querySelector(".fc-dockbar__in")).display !== "none"`, "the drawer shown");
		await until(`document.activeElement && document.activeElement.id === "as-dock-text"`, "the keyboard in the dock's box");
		await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await until(`!document.querySelector(".wf").classList.contains("page--chat-shown")`, "Escape hides the drawer");
		// The keyboard back on the button that opened the drawer (#1356: Ask pi is drawn in the sidebar and the top line).
		await until(`document.activeElement === document.querySelector("[data-chat-dock-toggle]")`, "the keyboard back on Ask pi");
		assert.match(await evaluate("document.cookie"), /pd_chat_dock=ops%3Aopen/, "the kept choice is still open");
		// The same press there opens the drawer, and Escape gives the keyboard back to it.
		await evaluate(`document.querySelector("main").insertAdjacentHTML("afterbegin", '<a id="asks-pi" class="btn" href="/chat" data-chat-say="${SAY}">Ask pi to draft them</a>')`);
		await asksPi();
		await until(`document.querySelector(".wf").classList.contains("page--chat-shown") && document.querySelector("#fc-dock textarea").value.includes("decision notes")`, "the drawer with the question");
		await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
		await until(`document.activeElement === document.getElementById("asks-pi")`, "the keyboard back on what asked");
		// The widest form of the console beside the open chat (issue #1242), its council's page (issue #1709) with a member opened: a model's box
		// keeps room for its name at each desktop width, and the page has two columns where both fit: at 1280 the dock is a rail that takes no room.
		for (const [width, columns] of [[1280, 2], [1440, 1], [1680, 1], [1920, 2]]) {
			await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
			const loaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", `the settings at ${width}`);
			loaded.catch(() => {});
			await tab.send("Page.navigate", { url: `${server.origin}/projects/billing/settings/council` });
			await loaded;
			await new Promise((resolve) => setTimeout(resolve, 300));
			const form = await evaluate(`(() => { const model = document.querySelector('input[name="model-1"]'); model.closest("details").open = true; const box = model.getBoundingClientRect(); const [a, b] = [...document.querySelector(".snp__r > .wf-cols").children].map((el) => el.getBoundingClientRect()); const root = document.documentElement; return { box: Math.round(box.width), columns: b.top >= a.bottom ? 1 : 2, over: root.scrollWidth - root.clientWidth }; })()`);
			assert.ok(form.box >= 200 && form.columns === columns && form.over <= 0, `the council's form beside the chat at ${width}: ${JSON.stringify(form)}`);
		}
		const seenDock = await evaluate("window.__seen");
		assert.deepEqual(seenDock, [], `no CSP violation and no page error on a docked page: ${JSON.stringify(seenDock)}`);
		const seen = await evaluate("window.__seen");
		assert.deepEqual(seen, [], `no CSP violation and no page error: ${JSON.stringify(seen)}`);
		return { ok: true, chatBundle: { bytes: STATIC_ASSETS["/static/chat.js"].body.length, firstPage: firstBundleBytes, nextPage: againBundleBytes, asks: server.requests.filter((r) => r.path === "/static/chat.js").map((r) => r.status) }, requests: server.requests.map((r) => `${r.method} ${r.path}`) };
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

/**
 * Issue #1235, a form card in a real browser: the answer streams a `dispatch_ask_choice` card, a press of one of its
 * buttons sends the person's message with the card's words and `{ answer: { call, keys } }`, and the card then says what
 * was picked, with no reload and no CSP violation or page error.
 */
export async function checkChatAskCard({ chrome, sandbox = process.env.GITHUB_ACTIONS !== "true" } = {}) {
	const work = mkdtempSync(join(tmpdir(), "pd-chat-ask-"));
	const children = new Set();
	let server;
	let browser;
	let tab;
	const card = { kind: "ask", question: "What will you use it for?", choices: [{ key: "dev-light", label: "Development, light" }, { key: "marketing", label: "Marketing", detail: "Drafts posts from what shipped" }], multi: false };
	// Issue #1242: a change the chat made at once, with the Undo its line asks for, held to that call.
	const narrowed = { kind: "done", action: "council-narrow", result: { applied: true }, said: ["web's council: it no longer decides budget raise requests, they come to you"], undo: { action: "council-undo", body: { project: "web", add: ["budget-raise"] }, note: "Undo widens it again, so it opens a preview." } };
	const sets = [CHAT_SET_CONV.messages[1].parts[0], CHAT_SET_CONV.messages[3].parts[0]].map((part, i) => ({ ...part, toolCallId: `call_2${i}` }));
	const roles = { kind: "ask-roles", roles: [{ role: "strong", options: ["openai/gpt-6.2-sol", "openai/gpt-6-luna"], suggested: "openai/gpt-6.2-sol" }, { role: "cheap", options: ["ollama/qwen3:8b", "openai/gpt-6-luna"], suggested: "ollama/qwen3:8b" }] };
	const stream = (res, parts) => {
		res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-vercel-ai-ui-message-stream": "v1" });
		for (const part of parts) res.write(`data: ${JSON.stringify(part)}\n\n`);
		res.end("data: [DONE]\n\n");
	};
	try {
		const page = String(await CHAT_DRAW["chat-new.operator"]());
		let sent = 0;
		server = await listen((req, res) => {
			const url = new URL(req.url, "http://127.0.0.1");
			applySecurityHeaders(res);
			const json = (status, value) => {
				res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
				res.end(JSON.stringify(value));
			};
			if (url.pathname === "/chat") {
				res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
				return res.end(page);
			}
			if (Object.hasOwn(STATIC_ASSETS, url.pathname) && req.method === "GET") return answerStatic(req, res, STATIC_ASSETS[url.pathname]);
			if (url.pathname === "/api/chat/state") return json(200, { state: { running: true, state: "running", name: "fleet-chat" }, waiting: 0 });
			if (url.pathname === "/api/chat/conversations") return json(200, { conversations: [{ id: CONV, title: "set me up", at: Date.now(), outsideSince: null }] });
			if (url.pathname === "/api/chat" && req.method === "POST") {
				sent += 1;
				if (sent === 1) return stream(res, [{ type: "data-turn", data: { turn: TURN, conv: CONV }, transient: true }, { type: "start", messageId: "a1" }, { type: "tool-input-available", toolCallId: "call_9|fc_9", toolName: "dispatch_ask_choice", input: {} }, { type: "tool-output-available", toolCallId: "call_9|fc_9", output: card }, { type: "finish" }]);
				// Issue #1364: a set of questions as one card, first with a question nobody decided and then whole.
				if (sent === 4) return stream(res, [{ type: "data-turn", data: { turn: "t3a4b5c6d7e8f9a0b1c2", conv: CONV }, transient: true }, { type: "start", messageId: "a4" }, ...[...sets, { toolCallId: "call_22", toolName: "dispatch_resident_pause", output: { kind: "proposal", action: "resident-pause", body: { name: "triage" }, why: "text from outside is in this conversation", card: { title: "Pause triage", rows: [["Stops", "it, once its answer is done"]] } } }].flatMap((set) => [{ type: "tool-input-available", toolCallId: set.toolCallId, toolName: set.toolName ?? "dispatch_answer", input: set.input ?? {} }, { type: "tool-output-available", toolCallId: set.toolCallId, output: set.output }]), { type: "finish" }]);
				// A change the console refuses by the time the person reviews it, and the answer to asking for it again.
				if (sent === 5) return stream(res, [{ type: "data-turn", data: { turn: "t4a5b6c7d8e9f0a1b2c3", conv: CONV }, transient: true }, { type: "start", messageId: "a5" }, { type: "tool-input-available", toolCallId: "call_30", toolName: "dispatch_limit_add", input: {} }, { type: "tool-output-available", toolCallId: "call_30", output: { kind: "proposal", action: "limit-add", body: { limit: { scope: "project:web", day: 4 } }, why: "this action needs the person's confirm", card: { title: "Limit project:web", rows: [["Jobs a day", "4"]] } } }, { type: "finish" }]);
				if (sent === 6) return stream(res, [{ type: "data-turn", data: { turn: "t5a6b7c8d9e0f1a2b3c4", conv: CONV }, transient: true }, { type: "start", messageId: "a6" }, { type: "text-start", id: "v" }, { type: "text-delta", id: "v", delta: "It has one already." }, { type: "text-end", id: "v" }, { type: "finish" }]);
				if (sent === 2) return stream(res, [{ type: "data-turn", data: { turn: "t1a2b3c4d5e6f7a8b9c0", conv: CONV }, transient: true }, { type: "start", messageId: "a2" }, { type: "text-start", id: "z" }, { type: "text-delta", id: "z", delta: "Marketing it is." }, { type: "text-end", id: "z" }, { type: "tool-input-available", toolCallId: "call_10", toolName: "dispatch_ask_roles", input: { roles: ["strong", "cheap"] } }, { type: "tool-output-available", toolCallId: "call_10", output: roles }, { type: "finish" }]);
				return stream(res, [{ type: "data-turn", data: { turn: "t2a3b4c5d6e7f8a9b0c1", conv: CONV }, transient: true }, { type: "start", messageId: "a3" }, { type: "text-start", id: "w" }, { type: "text-delta", id: "w", delta: "Map each on its card." }, { type: "text-end", id: "w" }, { type: "tool-input-available", toolCallId: "call_11", toolName: "dispatch_council_narrow", input: {} }, { type: "tool-output-available", toolCallId: "call_11", output: narrowed }, { type: "finish" }]);
			}
			if (url.pathname === "/api/act/model-role-edit/confirm" && req.method === "POST") return json(200, { ok: true, html: "<p>Mapped.</p>" });
			if (url.pathname === "/api/act/parked-answer/preview" && req.method === "POST") return json(200, { ticket: "tk-set", action: "parked-answer", html: String(barLike({ title: "Answer the 3 questions of api#131", lines: ["pi goes on with these answers."], expiresAt: Date.now() + 300_000, now: Date.now(), confirmLabel: "Send the answers" })) });
			// The first Confirm comes too late: its ticket ended, and the bar offers Preview again.
			if (url.pathname === "/api/act/parked-answer/confirm" && req.method === "POST") return server.requests.filter((r) => r.path === url.pathname).length > 1 ? json(200, { ok: true, html: "<p>Sent.</p>" }) : json(409, { error: LATE, html: String(refusalHtml({ where: "confirm", sentence: LATE, status: 409, state: "ticket" })) });
			if (url.pathname === "/api/act/limit-add/preview" && req.method === "POST") return json(409, { error: "project:web has a limit already; nothing was changed" });
			if (url.pathname === "/api/act/council-undo/confirm" && req.method === "POST") return json(200, { ok: true, html: "<p>Changed.</p>" });
			if (url.pathname === "/api/act/council-undo/preview" && req.method === "POST") return json(200, { ticket: "tk-undo", action: "council-undo", html: String(barLike({ title: "Change web's council", lines: ["It may decide budget raise requests too."], expiresAt: Date.now() + 300_000, now: Date.now(), confirmLabel: "Change the council" })) });
			if (url.pathname === "/api/chat/note" && req.method === "POST") return json(200, {});
			if (url.pathname === "/api/act/model-role-edit/preview" && req.method === "POST") return json(200, { ticket: "tk-roles", action: "model-role-edit", html: String(barLike({ title: "Map strong", lines: ["Model role strong becomes openai/gpt-6-luna."], expiresAt: Date.now() + 300_000, now: Date.now(), confirmLabel: "Confirm" })) });
			res.writeHead(404);
			res.end();
		});
		mkdirSync(join(work, "browser"));
		browser = await openChrome({ chrome, work: join(work, "browser"), children, env: { HOME: process.env.HOME }, extraArgs: chromeLaunchArgs({ sandbox }), resolverRules: "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", captureStderr: true });
		tab = await browser.openTarget();
		await tab.send("Page.enable");
		await tab.send("Runtime.enable");
		await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: 'window.__seen = []; addEventListener("securitypolicyviolation", (e) => window.__seen.push("csp " + e.violatedDirective + " " + e.blockedURI)); addEventListener("error", (e) => window.__seen.push("error " + e.message));' });
		const evaluate = async (expression) => (await tab.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value;
		const until = async (expression, what, ms = 8000) => {
			const end = Date.now() + ms;
			while (Date.now() < end) {
				if (await evaluate(expression)) return;
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			throw new Error(`timed out waiting for ${what}: ${await evaluate(`JSON.stringify({ seen: window.__seen, card: (document.querySelector("[data-chat-ask-card]") || {}).outerHTML || null })`)}`);
		};
		await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
		const loaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", "page load");
		loaded.catch(() => {});
		await tab.send("Page.navigate", { url: `${server.origin}/chat` });
		await loaded;
		await until("typeof window.piDispatchChat === 'function'", "the chat's bundle");
		await evaluate(`(() => { const box = document.querySelector("#p-wapc-chat textarea"); box.value = "set me up"; document.querySelector("[data-chat-form]").requestSubmit(); })()`);
		await until(`!!document.querySelector('#p-wapc-chat [data-chat-choice="marketing"]')`, "the card's buttons");
		assert.match(await evaluate(`document.querySelector("[data-chat-ask-card]").innerText`), /What will you use it for\?[\s\S]*Development, light[\s\S]*Marketing[\s\S]*Drafts posts from what shipped/);
		await evaluate(`document.querySelector('#p-wapc-chat [data-chat-choice="marketing"]').click()`);
		await until(`/You answered: Marketing/.test((document.querySelector("[data-chat-answered]") || {}).textContent || "")`, "the card saying what was picked");
		await until(`document.querySelector("[data-chat-log]").innerText.includes("Marketing it is.")`, "the answer to the answer");
		const answered = server.requests.filter((r) => r.path === "/api/chat")[1];
		assert.deepEqual(JSON.parse(answered.body), { text: "Marketing", conv: CONV, answer: { call: "call_9|fc_9", keys: ["marketing"] } }, "the person's message carries the card's words and its answer");
		assert.ok(!(await evaluate(`!!document.querySelector('#p-wapc-chat [data-chat-choice]')`)), "an answered card has no buttons");
		// The roles card: one choice per role among the console's options, sent; then a Map button per role, which asks the
		// console's own role edit preview with no Assistant mark (the person picked each model from the console's options).
		await until(`!!document.querySelector("#p-wapc-chat [data-chat-roles] select[name=strong]")`, "the roles card's form");
		await evaluate(`(() => { const form = document.querySelector("#p-wapc-chat [data-chat-roles]"); form.elements.namedItem("strong").value = "openai/gpt-6-luna"; form.requestSubmit(); })()`);
		await until(`!!document.querySelector('#p-wapc-chat [data-chat-map-role="strong"]')`, "a Map button per role");
		const rolesSent = server.requests.filter((r) => r.path === "/api/chat")[2];
		assert.deepEqual(JSON.parse(rolesSent.body), { text: "strong openai/gpt-6-luna, cheap ollama/qwen3:8b", conv: CONV, answer: { call: "call_10", roles: { strong: "openai/gpt-6-luna", cheap: "ollama/qwen3:8b" } } });
		await evaluate(`document.querySelector('#p-wapc-chat [data-chat-map-role="strong"]').click()`);
		await until(PREVIEWED, "the role edit's preview");
		const mapAsk = server.requests.find((r) => r.path === "/api/act/model-role-edit/preview");
		assert.deepEqual(JSON.parse(mapAsk.body), { scope: "default", role: "strong", model: "openai/gpt-6-luna" });
		assert.equal(mapAsk.asked, null, "no Assistant mark: the person picked the model");
		// The preview opens right after the card, and its Confirm tells the card, with no reload.
		assert.ok(await evaluate(`(() => { const slot = document.getElementById("confirm-slot"); return !!slot && !!slot.previousElementSibling && slot.previousElementSibling.matches("[data-chat-ask-card]"); })()`), "the preview right after the card");
		await evaluate("window.__mark = 'kept'");
		await until(PREVIEWED, "Confirm armed");
		await evaluate(`document.querySelector("[data-confirm]").click()`);
		await until(`/Mapped strong to openai\\/gpt-6-luna\\./.test(document.querySelector("[data-chat-log]").innerText)`, "the card saying it was mapped");
		assert.equal(await evaluate("window.__mark"), "kept", "the page was not loaded again");
		// What the chat did at once has an Undo: the console's own preview, asked by that line and no other, and said so once confirmed.
		assert.match(await evaluate(`document.querySelector("[data-chat-undo-of]").innerText`), /it no longer decides budget raise requests[\s\S]*Undo widens it again, so it opens a preview\.\s*Undo$/);
		await evaluate(`document.querySelector("[data-chat-undo]").click()`);
		await until(`/Change web's council/.test((document.getElementById("confirm-slot") || {}).textContent || "") && !document.querySelector("[data-confirm]").disabled`, "the Undo's preview, armed");
		const undoAsk = server.requests.find((r) => r.path === "/api/act/council-undo/preview");
		assert.deepEqual([JSON.parse(undoAsk.body), undoAsk.asked], [narrowed.undo.body, `chat=${CONV}&card=call_11`], "the Undo names the conversation and the call whose change it puts back");
		await evaluate(`document.querySelector("[data-confirm]").click()`);
		await until(`/You took it back\\.$/.test(document.querySelector("[data-chat-undo-of]").innerText.trim()) && !document.querySelector("[data-chat-undo]")`, "the line saying it was undone");
		const undoNote = server.requests.filter((r) => r.path === "/api/chat/note").at(-1);
		assert.equal(JSON.parse(undoNote?.body ?? "{}").text, "You undid council-narrow.");
		// Issue #1364: a set with a question left open can not be confirmed, by its button or by its form; the whole one is asked
		// with every answer it shows, in one preview.
		await evaluate(`(() => { const box = document.querySelector("#p-wapc-chat textarea"); box.value = "take pi's suggestions on api#131"; document.querySelector("[data-chat-form]").requestSubmit(); })()`);
		await until(`document.querySelectorAll("#p-wapc-chat .as-set").length === 2`, "both cards of the set");
		const reviews = `[...document.querySelectorAll("#p-wapc-chat .as-set")].map((ul) => [...ul.closest("[data-asked-by]").querySelectorAll("button")].find((b) => b.textContent === "Review and confirm"))`;
		assert.deepEqual(await evaluate(`${reviews}.map((b) => b.disabled)`), [true, false], "the open one waits for its last question");
		assert.deepEqual(await evaluate(`[...document.querySelectorAll("#p-wapc-chat .as-set")].map((ul) => ul.querySelectorAll(".as-set__open").length)`), [1, 0]);
		await evaluate(`${reviews}[0].click()`);
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.equal(server.requests.filter((r) => r.path === "/api/act/parked-answer/preview").length, 0, "nothing is asked for a set with an open question");
		await evaluate(`${reviews}[1].click()`);
		await until(`/Answer the 3 questions of api#131/.test((document.getElementById("confirm-slot") || {}).textContent || "")`, "the set's preview");
		const setAsk = server.requests.filter((r) => r.path === "/api/act/parked-answer/preview");
		assert.deepEqual([setAsk.length, JSON.parse(setAsk[0].body), setAsk[0].asked], [1, sets[1].output.body, `chat=${CONV}&card=call_21`], "one preview with every answer the card shows");
		// The other card of that message is left while this preview is open, which draws the message again: the Confirm still tells its own card,
		// which would else stand open, to be sent a second time.
		await until(PREVIEWED, "the set's Confirm armed");
		await evaluate(`(() => { window.__old = document.querySelectorAll("#p-wapc-chat .as-set")[1].closest("[data-chat-key]"); document.querySelector('[data-chat-key="a4:call_22"] [data-chat-left]').click(); })()`);
		await until(`!window.__old.isConnected && !document.getElementById("confirm-slot").hidden && document.getElementById("confirm-slot").previousElementSibling?.getAttribute("data-chat-key") === "a4:call_21"`, "the message drawn again, the preview still after its card");
		await evaluate(`document.querySelector("[data-confirm]").click()`);
		await until(`/${LATE}/i.test(document.getElementById("confirm-slot").textContent)`, "the Confirm that came too late");
		assert.equal(await evaluate(`document.querySelector('[data-chat-key="a4:call_21"] .badge').textContent`), "draft", "a Confirm that did not go through is not a refused card");
		await evaluate(`document.querySelector("#confirm-slot [data-again]").click()`);
		await until(`${PREVIEWED} && document.getElementById("confirm-slot").previousElementSibling?.getAttribute("data-chat-key") === "a4:call_21"`, "Preview again, after the card as it stands now");
		await evaluate(`document.querySelector("#confirm-slot [data-confirm]").click()`);
		await until(`!!document.querySelector('#p-wapc-chat [data-chat-key="a4:call_21"] [data-chat-confirmed]') && !document.querySelector('#p-wapc-chat [data-chat-key="a4:call_21"] [data-chat-review]')`, "the card sent, and closed");
		// A change refused at its preview says so on its card, and asking again puts that one away and sends the person's words.
		await evaluate(`(() => { const box = document.querySelector("#p-wapc-chat textarea"); box.value = "limit web"; document.querySelector("[data-chat-form]").requestSubmit(); })()`);
		await until(`!!document.querySelector('[data-chat-key="a5:call_30"] [data-chat-review]')`, "the limit's card");
		await evaluate(`document.querySelector('[data-chat-key="a5:call_30"] [data-chat-review]').click()`);
		await until(`document.querySelector('[data-chat-key="a5:call_30"] .badge').textContent === "refused" && /has a limit already/.test(document.getElementById("confirm-slot").textContent)`, "the refusal, on the card and in words");
		assert.ok(await evaluate(`document.getElementById("confirm-slot").contains(document.activeElement) || document.activeElement.closest("[data-chat-key]") !== null`), "the keyboard is not dropped");
		await evaluate(`document.querySelector("#p-wapc-chat textarea").value = "half a sentence"`);
		await evaluate(`document.querySelector('[data-chat-key="a5:call_30"] [data-chat-again]').click()`);
		await until(`document.querySelector("[data-chat-log]").innerText.includes("It has one already.")`, "the answer to asking again");
		assert.equal(JSON.parse(server.requests.filter((r) => r.path === "/api/chat").at(-1).body).text, "Propose this again, as it is now: Limit project:web");
		assert.deepEqual(JSON.parse(server.requests.filter((r) => r.path === "/api/chat/note").at(-1).body), { conv: CONV, key: "a5:call_30", text: CHAT_LEFT_NOTE, left: true });
		assert.ok(await evaluate(`document.getElementById("confirm-slot").hidden && document.querySelector('[data-chat-key="a5:call_30"] .badge').textContent === "not now"`), "one card waits, not two");
		assert.equal(await evaluate(`document.querySelector("#p-wapc-chat textarea").value`), "half a sentence", "what the person was typing stays");
		const seen = await evaluate("window.__seen");
		assert.deepEqual(seen, [], `no CSP violation and no page error: ${JSON.stringify(seen)}`);
		return { ok: true, answer: JSON.parse(answered.body).answer, roles: JSON.parse(rolesSent.body).answer, mapped: JSON.parse(mapAsk.body) };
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
	} else console.log(JSON.stringify({ ...(await checkChatBrowser({ chrome: chrome.path })), askCard: await checkChatAskCard({ chrome: chrome.path }) }));
}
