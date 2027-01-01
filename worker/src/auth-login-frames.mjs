/**
 * A subscription sign-in driven from the console's browser (issue #1193, the SetupLogin card):
 * `pi-dispatch auth login <connection> --frames`, the same login as at a terminal, with its interaction spoken as one JSON
 * line per frame on stdout and its answers read one JSON line each from stdin. The console (`admin/src/setup-login.mjs`)
 * relays the frames to the person's page and their answers back; it never sees a token.
 *
 *   out  {"t":"link","url":...}          the provider's sign-in page: https, its origin one of `LOGIN_LINK_ORIGINS`,
 *                                         at most 2048 characters; any other link is dropped, never relayed
 *        {"t":"code","code":...}         a device code to type there: 4 to 16 of A-Z, 0-9 and -
 *        {"t":"notice","id":...}         a notice the provider asks to be shown (issue #1397), by a closed id of
 *                                         `LOGIN_NOTICES`; every channel renders that id's fixed words and link, never a
 *                                         provider's own text
 *        {"t":"ask","kind","hint","options"?}  a question: `select` (its options numbered, each label cleaned and cut to
 *                                         60 characters) or `text` (`hint` callback-url or code, in the console's words)
 *        {"t":"done","state","ends"?}     the connection's state after the login, from the host service's safe status, and until
 *                                         when it is signed in (sign-in-ends.mjs, issue #1756) where that is known
 *        {"t":"failed","code"}            the login's closed failure code
 *   in   {"answer":"..."}                 the answer to the open question, at most 4096 characters
 *        {"cancel":true}                   the person cancelled: the login ends as `auth-login-cancelled`
 *        (the end of stdin)               whoever started it is gone: the login ends as `auth-login-cancelled`, and the
 *                                         process exits 2 seconds on whether or not the provider's flow honours the abort
 *                                         (issue #1293 PR 6b: a child that outlived its worker could finish a sign-in no
 *                                         one was following)
 *
 * At most `LOGIN_ASKS_MAX` questions: a provider that keeps asking ends the login rather than a person typing on.
 */
import { createInterface } from "node:readline";
import { authError } from "./auth-store.mjs";

export const LOGIN_LINK_ORIGINS = Object.freeze(["https://auth.openai.com", "https://claude.ai", "https://console.anthropic.com", "https://accounts.google.com"]);

/**
 * Issue #1397: the notices a sign-in may show, by id, in reviewed words with one fixed link each. Google asks that a
 * Google AI Ultra plan sign-in say its requests follow the Unpaid Services terms; pi says so in an `info` event of free
 * text, which no channel relays, so the adapter sends this id before the link instead and each channel (the CLI, the
 * console's two sign-in boxes) renders these words. A notice's link is the one place a sign-in shows
 * `https://ai.google.dev`: a `link` frame there is still dropped, since `LOGIN_LINK_ORIGINS` does not hold it.
 */
export const LOGIN_NOTICES = Object.freeze({
	"google-unpaid-services": Object.freeze({
		text: "Requests on the Google AI Ultra plan follow Google's Unpaid Services terms: Google may log and review prompts and responses.",
		label: "Google's Unpaid Services terms",
		url: "https://ai.google.dev/gemini-api/terms#unpaid-services",
	}),
	// Issue #1762: the first Claude login of a machine, before npm is asked for the package that signs it in (`setup-login.mjs`).
	"package-for-claude": Object.freeze({
		text: "This fetches pi-anthropic-oauth 0.3.11, made by others and reviewed for this release. The first time takes a minute. Check Anthropic's terms for your plan.",
		label: "What it is, and those terms",
		url: "https://github.com/edgehero/pi-dispatch/blob/main/docs/subscription-auth.md#claude-community-compatibility",
	}),
	// Issue #1870: the first sign-in to another agent on a machine, before its image is made (`agent-sign-in.mjs`).
	"agent-image": Object.freeze({
		text: "This machine first makes an image with Antigravity in it, from Google. That takes a few minutes, once. The link comes after it.",
		label: "What that image is",
		url: "https://github.com/edgehero/pi-dispatch/blob/main/docs/agents.md#try-another-agent",
	}),
	// Issue #1264: an MCP server whose vendor registers no client by itself (`mcp-auth.mjs`), before the two questions.
	"mcp-own-client": Object.freeze({
		text: "This server's vendor takes only an OAuth app you create there. Give it the return address http://127.0.0.1:47264/callback, then enter its client id and secret here.",
		label: "How to make one",
		url: "https://github.com/edgehero/pi-dispatch/blob/main/docs/mcp.md#sign-in-to-a-server",
	}),
});
/** The three lines of Set up (issue #1762), each with the id its first login gets: `pi-dispatch setup login <provider> --frames`. */
export const SETUP_LOGIN_PROVIDERS = Object.freeze({ anthropic: "claude", openai: "chatgpt", "google-ai-ultra": "google" });
export const LOGIN_ASKS_MAX = 4;
export const LOGIN_ANSWER_MAX = 4096;
const CODE_RE = /^[A-Z0-9-]{4,16}$/;
const clean = (text) => String(text ?? "").replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

/** What a text question may ask for by its own id; any other is read from its words. */
export const LOGIN_ASK_HINTS = Object.freeze(["callback-url", "code", "client-id", "client-secret"]);

/**
 * The frame a login event becomes, or null for one this channel never relays. `originOk` judges a link's origin: the
 * providers' fixed list, or, for an MCP server's sign-in (issue #1264), whatever site the person's preview named, which
 * the host holds the frame to again (`host-auth.mjs`).
 */
export function loginFrameOf(event, { originOk = (origin) => LOGIN_LINK_ORIGINS.includes(origin) } = {}) {
	if (event?.type === "auth_url" && typeof event.url === "string" && event.url.length <= 2048 && URL.canParse(event.url)) {
		const url = new URL(event.url);
		if (url.protocol === "https:" && originOk(url.origin)) return { t: "link", url: event.url };
		return null;
	}
	if (event?.type === "device_code") {
		const code = String(event.code ?? event.userCode ?? "").toUpperCase();
		return CODE_RE.test(code) ? { t: "code", code } : null;
	}
	if (event?.type === "notice") return typeof event.id === "string" && Object.hasOwn(LOGIN_NOTICES, event.id) ? { t: "notice", id: event.id } : null;
	return null;
}

/** The question a provider asks, in the console's words: a select's options numbered, a text's hint judged. */
export function loginAskOf(question) {
	if (question?.type === "select" && Array.isArray(question.options)) return { t: "ask", kind: "select", options: question.options.slice(0, 8).map((o, i) => ({ n: i + 1, label: clean(o?.label ?? o?.value ?? o?.id) || `Choice ${i + 1}` })) };
	if (LOGIN_ASK_HINTS.includes(question?.id)) return { t: "ask", kind: "text", hint: question.id };
	return { t: "ask", kind: "text", hint: /callback|redirect|url|address/i.test(String(question?.message ?? "")) ? "callback-url" : "code" };
}

/**
 * Answers from `input`, one JSON line each: `next()` resolves the next answer, or rejects on a cancel or the end.
 * `onEnd` is called once when the input itself ends (its writer gone: the worker or console that started this login
 * stopped or died), never when this reader is closed. `onCancel` is called at each cancel, also with no question open: once an
 * answer is given nothing reads here, and a cancel that only waited for the next question would be no cancel (issue #1756).
 */
export function lineAnswers(input, { onEnd = null, onCancel = null } = {}) {
	const queue = [];
	const waiting = [];
	let ended = false;
	const settle = (item) => {
		const w = waiting.shift();
		if (w) item instanceof Error ? w.reject(item) : w.resolve(item);
		else queue.push(item);
	};
	const rl = createInterface({ input, crlfDelay: Infinity });
	if (typeof onEnd === "function") input.once?.("end", () => onEnd());
	rl.on("line", (line) => {
		let msg;
		try {
			msg = JSON.parse(line);
		} catch {
			return;
		}
		if (msg?.cancel === true) { settle(authError("auth-login-cancelled")); onCancel?.(); }
		else if (typeof msg?.answer === "string" && msg.answer.length <= LOGIN_ANSWER_MAX) settle(msg.answer);
	});
	rl.on("close", () => {
		ended = true;
		while (waiting.length > 0) waiting.shift().reject(authError("auth-login-cancelled"));
	});
	return {
		next() {
			if (queue.length > 0) {
				const item = queue.shift();
				return item instanceof Error ? Promise.reject(item) : Promise.resolve(item);
			}
			if (ended) return Promise.reject(authError("auth-login-cancelled"));
			return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
		},
		close: () => rl.close(),
	};
}

/** The login's interaction over frames: `send(frame)` writes one line; `answers` is `lineAnswers`. */
export function framesInteraction({ send, answers, select, originOk }) {
	let asks = 0;
	return {
		async notify(event) {
			const frame = loginFrameOf(event, originOk ? { originOk } : {});
			if (frame) send(frame);
		},
		async prompt(question) {
			asks += 1;
			if (asks > LOGIN_ASKS_MAX) throw authError("auth-login-too-many-asks");
			send(loginAskOf(question));
			const answer = await answers.next();
			return question?.type === "select" ? select(question, answer) : answer;
		},
	};
}
