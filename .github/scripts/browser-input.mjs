/**
 * One native click and one page load for the console's real-browser checks (issue #1590).
 *
 * THE CLICK. Each script read where a button is, then pressed and released the mouse there. A button that moves or is
 * replaced before the press lands gets no click, and the script then waits for something that never comes: on 2026-12-24 a
 * required check failed so, with nothing wrong in the pull request. `clickOn` waits until the target is there, enabled,
 * uncovered and holding still, sends the press and the release together, and asks the page what it got. It presses again ONLY
 * where the page saw the press land beside the target: the target was gone before the page could react to anything. A press
 * that landed on it and made no click is a fault a person meets too (a field's `change` that moves Save away, a `pointerdown`
 * that replaces the button), so it fails at once and says what happened. A click the page received is never repeated, so a
 * console that ignores one still fails the check that waits on it.
 *
 * THE PAGE LOAD. On 2026-12-20 Chrome twice did not answer `Page.navigate` within 30 s, and nothing said whether the
 * console had been asked. `loadPage` reads that from the test's own server (`watchRequests`). A request that arrived is the
 * console's to answer, and fails. So does one that never arrived while the console still owes Chrome an answer, or holds as
 * many answers open as Chrome takes connections to one host: Chrome then has no connection left to ask with, and stopping the
 * load would free one and hide it. So does a page that does not answer a word of script: it is frozen, or asks whether to
 * leave. Only where none of this is so is the load Chrome's, stopped and tried once more. What it cannot see: a page that
 * never reads the body of an answer the server has sent whole (measured: six of 3 MB) holds its connection unseen.
 *
 * THE READ. A page that reloads itself, after a confirm for one, takes a read that is under way with it (2026-12-26, twice): `readAgain`.
 *
 * NEITHER IS SILENT: each new try is a warning on the run in GitHub Actions, and each failure says where the presses landed
 * or what the server got, so that the next one names its cause. `browser-input-check.mjs` proves all of it in the real browser.
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long a target may take to be there, enabled, uncovered and still. */
export const STILL_MS = 5000;
/** The time between two looks at a target, and how many must find the same element in the same place: it holds still then. */
export const LOOK_MS = 30;
export const LOOKS = 3;
/** How often a target is pressed at most, where the press landed beside it. */
export const PRESSES = 3;

/** A wait for a target that is said, so that a page that got slower shows in a green log. */
export const SAID_WAIT_MS = 500;
/** Chrome's connections to one host over HTTP/1.1: with as many answers open, it can ask for nothing more. */
export const CONNECTIONS = 6;
/** How long an answer is awaited before the console owes it: a page that polls always has one just asked for. */
export const OWED_MS = 2000;
/** How long the page a load leaves may take to answer a word of script. */
export const ALIVE_MS = 5000;

const say = (line) => console.error(process.env.GITHUB_ACTIONS === "true" ? `::warning title=browser-input::${line.replace(/%/g, "%25").replace(/\r?\n/g, "%0A")}` : `browser-input: ${line}`);

/** Where the target is now. The element is kept on the window, so that a second look can say whether it is the same one. */
const lookSource = (selector, inline) => `(() => {
	const e = document.querySelector(${JSON.stringify(selector)});
	const last = window.__pdClickTarget;
	window.__pdClickTarget = e;
	if (!e) return { why: "is not on the page" };
	e.scrollIntoView({ block: "center", inline: ${JSON.stringify(inline)}, behavior: "instant" });
	const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
	if (e.matches(":disabled")) return { why: "is disabled" };
	const over = document.elementFromPoint(x, y);
	if (!over?.closest(${JSON.stringify(selector)})) return { why: "is covered by " + (over ? over.tagName.toLowerCase() + (over.id ? "#" + over.id : "") : "nothing the window shows") };
	return { x, y, same: last === e };
})()`;

/**
 * Listen for what the page gets of the next press. `runs` is false where the page's scripts are off: no listener is called
 * there, so nothing can be said of the click and it is pressed once, as before.
 */
const listenSource = (selector) => `(() => {
	const got = { events: [], pressed: false, beside: false, click: false, heard: false };
	const target = window.__pdClickTarget;
	let down = null;
	window.__pdClickEnd?.();
	const named = (n) => n instanceof Element ? n.tagName.toLowerCase() + (n.id ? "#" + n.id : "") + " " + JSON.stringify((n.textContent ?? "").trim().slice(0, 30)) : String(n);
	const heard = (e) => {
		if (!e.isTrusted) return;
		const on = e.composedPath().find((n) => n === target || (n instanceof Element && n.matches(${JSON.stringify(selector)}))) ?? null;
		got.events.push(e.type + " on " + (on ? "the target" : named(e.target)));
		if (e.type === "pointerdown" || e.type === "mousedown") {
			if (on) { got.pressed = true; down = on; } else got.beside = true;
		}
		// The release on the element that was pressed is a click, also where a listener before this one keeps it from being heard.
		if (on && e.type === "click") got.heard = true;
		if (on && (e.type === "click" || (e.type === "mouseup" && on === down))) got.click = true;
	};
	const types = ["pointerdown", "mousedown", "mouseup", "click"];
	for (const type of types) window.addEventListener(type, heard, true);
	window.__pdClickEnd = () => { for (const type of types) window.removeEventListener(type, heard, true); };
	window.__pdClickGot = got;
	let runs = false;
	const probe = () => { runs = true; };
	window.addEventListener("pd-probe", probe);
	window.dispatchEvent(new Event("pd-probe"));
	window.removeEventListener("pd-probe", probe);
	return { runs };
})()`;

/** What it got, or null where this is another document by now: the press sent the tab on, or something else did. */
const HEARD = `(() => {
	const got = window.__pdClickGot;
	if (!got) return null;
	window.__pdClickEnd();
	const e = window.__pdClickTarget, r = e.getBoundingClientRect();
	return { ...got, there: e.isConnected, x: r.x + r.width / 2, y: r.y + r.height / 2 };
})()`;

const GONE = /context|navigat|closed/i;
/** Whether an evaluate failed because its page left. A poll takes that for "not yet" and looks again, within the time it has. */
export const pageLeft = (error) => GONE.test(error?.message ?? "");
/** A read of a page that may be on its way to the next one: `gone` where it is. */
async function read(evaluate, source, gone) {
	try {
		return await evaluate(source);
	} catch (error) {
		if (!pageLeft(error)) throw error;
		return gone;
	}
}

/** How long a read is asked again while the page is on its way to the next one. */
export const READ_MS = 10_000;
/**
 * A read, asked again where the page left under it: Chrome answers "Inspected target navigated or closed" to a read that is still open then,
 * which says nothing of what was read. ONLY for a read that changes nothing. A click, a post or a `location.assign` that is asked again
 * may happen twice. Any other failure is the check's own, and so is a page that never settles.
 */
export async function readAgain(evaluate, source, { ms = READ_MS } = {}) {
	for (const end = Date.now() + ms; ; ) {
		try {
			return await evaluate(source);
		} catch (error) {
			if (!pageLeft(error) || Date.now() >= end) throw error;
		}
		await sleep(LOOK_MS);
	}
}
/** An act that sends the page on, done once: that the page left under it is what it is for, and the wait after it proves where to. */
export async function sendOn(evaluate, source) {
	await read(evaluate, source, null);
}

/**
 * Click the element `selector` names, with the mouse. `evaluate` reads an expression in the page and `tab.send` is its
 * DevTools session. Throws where the target never held still, and where a press made no click on it.
 */
export async function clickOn({ tab, evaluate, selector, inline = "nearest", stillMs = STILL_MS, log = say }) {
	const tried = [];
	for (let press = 1; press <= PRESSES; press++) {
		const from = Date.now(), end = from + stillMs;
		let at = null, waited = null;
		for (let last = null, still = 1; ; ) {
			const now = (await read(evaluate, lookSource(selector, inline), null)) ?? { why: "is on a page that is loading" };
			still = now.why === undefined && now.same && last?.x === now.x && last?.y === now.y ? still + 1 : 1;
			if (now.why !== undefined) waited = now.why;
			else if (last !== null && last.why === undefined && still === 1) waited = "did not hold still";
			if (still === LOOKS) {
				at = now;
				break;
			}
			if (Date.now() > end) throw new Error(`no click on ${selector}: it ${now.why ?? `does not hold still (${Math.round(now.x)},${Math.round(now.y)}, ${now.same ? "the same element" : "replaced"})`} after ${stillMs / 1000} s${tried.length > 0 ? `; before that, ${tried.join("; ")}` : ""}`);
			last = now;
			await sleep(LOOK_MS);
		}
		if (waited !== null && Date.now() - from > SAID_WAIT_MS) log(`${selector} was ready after ${((Date.now() - from) / 1000).toFixed(1)} s: before that it ${waited}`);
		const { runs } = await evaluate(listenSource(selector));
		// Both at once: between two awaited calls a page has time to move the target away under the press.
		await Promise.all(["mousePressed", "mouseReleased"].map((type) => tab.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 })));
		if (!runs) return;
		const got = await read(evaluate, HEARD, null);
		if (got !== null && got.click && !got.heard) log(`${selector} was pressed and released, and no click was heard: something on the page took it first, or replaced what was under the pointer`);
		if (got === null || got.click) return;
		const moved = !got.there ? "the target was replaced" : got.x !== at.x || got.y !== at.y ? `the target moved to ${Math.round(got.x)},${Math.round(got.y)}` : "the target did not move";
		tried.push(`press ${press} at ${Math.round(at.x)},${Math.round(at.y)} got ${got.events.length > 0 ? got.events.join(", ") : "nothing"}, and ${moved}`);
		if (got.pressed || !got.beside) throw new Error(`the press on ${selector} made no click: ${tried.join("; ")}. ${got.pressed ? "It landed on the target, so what the page did with the press lost the click, as it would a person's" : "No press was heard on the page: it went nowhere, or the page changed under the pointer"}`);
		if (press < PRESSES) log(`${selector} got no click, pressing again: ${tried.at(-1)}`);
	}
	throw new Error(`no click reached ${selector}: ${tried.join("; ")}`);
}

const watched = new WeakMap();
/** Every request `server` (a `node:http` server) got since the first call, each with whether it was answered and whether it ended. */
export function watchRequests(server) {
	if (!watched.has(server)) {
		const requests = [];
		watched.set(server, requests);
		server.prependListener("request", (req, res) => {
			const row = { method: req.method, url: req.url, at: Date.now(), answered: false, ended: false };
			requests.push(row);
			// The first bytes, not the end: a page's live stream never ends.
			const write = res.writeHead;
			res.writeHead = function (...args) {
				row.answered = true;
				return write.apply(this, args);
			};
			res.once("finish", () => (row.answered = true));
			res.once("close", () => (row.ended = true));
		});
	}
	return watched.get(server);
}

const named = (rows) => rows.map((r) => `${r.method} ${r.url}`).slice(0, CONNECTIONS).join(", ");
/** What a page that was answered and never finished loading still waits for: its own state, and the requests with no end. */
async function stuckOn(tab, asked) {
	const state = await tab.send("Runtime.evaluate", { expression: "`${location.pathname} is ${document.readyState}`" }, ALIVE_MS).then((r) => r.result.value, () => "the page answers no script");
	const open = asked.filter((r) => !r.ended);
	return `; ${state}, ${asked.length} requests since, ${open.length > 0 ? `not ended: ${open.map((r) => `${r.method} ${r.url} (${r.answered ? "answered" : "not answered"})`).slice(0, CONNECTIONS).join(", ")}` : "every one ended"}`;
}
const UNANSWERED = /^Chrome did not answer Page\.navigate /;

/**
 * Send the tab to `url` and wait for its load event. `server` is the `node:http` server that answers it. Returns the
 * document's response where `responseOf`, a test over a `Network.responseReceived` message's `response`, is given.
 */
export async function loadPage({ browser, tab, server, url, what = "page", responseOf = null, log = say }) {
	const requests = watchRequests(server);
	const { pathname, search } = new URL(url);
	for (let tries = 1; ; tries++) {
		const from = requests.length;
		const loaded = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Page.loadEventFired", `${what} load`);
		const response = responseOf === null ? null : browser.event((m) => m.sessionId === tab.sessionId && m.method === "Network.responseReceived" && m.params.type === "Document" && responseOf(m.params.response), `${what} document response`);
		loaded.catch(() => {});
		response?.catch(() => {});
		try {
			await tab.send("Page.navigate", { url });
			await loaded;
			return response === null ? null : (await response).params.response;
		} catch (error) {
			const asked = requests.slice(from);
			const own = asked.find((r) => r.url === pathname + search);
			const since = own ? `the console got ${own.method} ${own.url} ${((Date.now() - own.at) / 1000).toFixed(1)} s ago and ${own.answered ? "answered it" : "has not answered it"}` : `the console never got a request for ${pathname}${search}${asked.length > 0 ? ` (it got ${named(asked)})` : ""}`;
			const open = requests.filter((r) => !r.ended);
			const owed = open.filter((r) => !r.answered && Date.now() - r.at > OWED_MS);
			const held = own || (owed.length === 0 && open.length < CONNECTIONS) ? "" : `; ${owed.length > 0 ? `it still owes an answer to ${named(owed)}` : `it holds ${open.length} answers open, all the connections Chrome makes to one host: ${named(open)}`}`;
			if (own || held !== "" || tries > 1 || !UNANSWERED.test(error?.message ?? "")) {
				error.message = `${error.message}; ${since}${held}${own?.answered ? await stuckOn(tab, asked) : ""}${tries > 1 ? ", on the second try too" : ""}`;
				throw error;
			}
			if (!(await tab.send("Runtime.evaluate", { expression: "1" }, ALIVE_MS).then(() => true, () => false))) {
				error.message = `${error.message}; ${since}, and the page it leaves answers no script: it is frozen, or asks whether to leave`;
				throw error;
			}
			log(`${error.message}; ${since}: Chrome never asked, so the load is stopped and tried once more`);
			await tab.send("Page.stopLoading").catch(() => {});
		}
	}
}
