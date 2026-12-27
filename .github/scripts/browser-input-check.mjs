/**
 * The shared click and page load (`browser-input.mjs`, issue #1590), proven in the real browser before the checks that use
 * them: a press that lands beside its target is found and pressed again; one that landed on it and made no click fails, and
 * so does a click the page ignores in the check that waits on it; a load Chrome never asked for is tried again, and one the
 * server never answered, or left Chrome no connection to ask with, is not.
 *
 *   node .github/scripts/browser-input-check.mjs [--require]
 *
 * The misses are made, not waited for: the page's button is moved or replaced right before the press, which is what gives
 * the error of 2026-12-24 with the old click (the first case shows it still does).
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openChrome } from "../../launch/chrome-pipe.mjs";
import { PRESSES, clickOn, loadPage, readAgain, sendOn, watchRequests } from "./browser-input.mjs";
import { chromeLaunchArgs, findChrome } from "./console-width-check.mjs";

const PAGE = `<!doctype html><title>input</title><style>body{margin:0;height:3000px}#b{position:absolute;left:200px;top:1200px;width:120px;height:30px}#cover{position:fixed;inset:0;z-index:9}</style>
<button id="b">Go</button><script>
window.clicks=0;
window.arm=(b)=>b.addEventListener('click',()=>{window.clicks++});
arm(document.querySelector('#b'));
window.move=()=>{const b=document.querySelector('#b');b.style.left=(parseInt(getComputedStyle(b).left)+300)%900+'px'};
window.swap=()=>{const b=document.querySelector('#b'),n=b.cloneNode(true);n.style.left='520px';arm(n);b.replaceWith(n)};
</script>`;

export async function checkBrowserInput({ chrome, sandbox = process.env.GITHUB_ACTIONS !== "true" } = {}) {
	const work = mkdtempSync(join(tmpdir(), "pd-browser-input-"));
	const children = new Set();
	const done = [];
	let browser;
	const server = createServer((req, res) => {
		if (req.url.startsWith("/hang")) return; // never answered: the console's own fault, in a check's eyes
		if (req.url.startsWith("/stream")) return res.writeHead(200, { "content-type": "text/event-stream" }).write(":\n\n");
		if (req.url === "/stuck") return res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><title>stuck</title><img src="/hang?img">');
		if (req.url === "/next") return res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>next</title>");
		if (req.url === "/link") return res.writeHead(200, { "content-type": "text/html" }).end('<!doctype html><a id="b" href="/next">Next</a>');
		return res.writeHead(200, { "content-type": "text/html" }).end(PAGE);
	});
	try {
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
		const origin = `http://127.0.0.1:${server.address().port}`;
		browser = await openChrome({ chrome, work, children, env: { HOME: process.env.HOME }, extraArgs: chromeLaunchArgs({ sandbox }), resolverRules: "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", captureStderr: true });
		const real = await browser.openTarget();
		for (const domain of ["Page", "Runtime", "Network"]) await real.send(`${domain}.enable`);
		const evaluate = async (expression) => {
			const r = await real.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
			if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
			return r.result.value;
		};
		const lines = [];
		const log = (line) => lines.push(line);
		const load = (path, tab = real, more = {}) => loadPage({ browser, tab, server, url: origin + path, log, ...more });
		/** The tab with `act` run in the page right before each mouse press, `times` times. The release waits behind the press. */
		const before = (act, times = Infinity) => {
			let last = Promise.resolve();
			return {
				...real,
				send(method, params, ms) {
					if (method !== "Input.dispatchMouseEvent") return real.send(method, params, ms);
					const acts = params.type === "mousePressed" && times-- > 0;
					return (last = last.then(async () => {
						if (acts) await evaluate(act);
						return real.send(method, params, ms);
					}));
				},
			};
		};
		const on = async (name, check, path = "/") => {
			lines.length = 0;
			await load(path);
			try {
				await check();
			} catch (error) {
				error.message = `${name}: ${error.message}`;
				throw error;
			}
			done.push(name);
		};
		const click = (tab = real, more = {}) => clickOn({ tab, evaluate, selector: "#b", stillMs: 1500, log, ...more });
		const clicks = () => evaluate("window.clicks");

		await on("the old click is lost where the button moves", async () => {
			const at = await evaluate("(()=>{const e=document.querySelector('#b');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()");
			for (const type of ["mousePressed", "mouseReleased"]) await before("move()").send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
			assert.equal(await clicks(), 0, "or this check makes no miss at all");
		});
		await on("a still button gets one click", async () => {
			await click();
			assert.equal(await clicks(), 1);
			assert.deepEqual(lines, []);
		});
		await on("a button that moves under the first press is pressed again", async () => {
			await click(before("move()", 1));
			assert.equal(await clicks(), 1);
			assert.equal(lines.length, 1);
			assert.match(lines[0], /^#b got no click, pressing again: press 1 at \d+,\d+ got pointerdown on body .*, mousedown on body .*, and the target moved to \d+,\d+$/);
		});
		await on("a button replaced under the first press is pressed again", async () => {
			await click(before("swap()", 1));
			assert.equal(await clicks(), 1);
			assert.match(lines[0], /and the target was replaced$/);
		});
		await on("a button that never holds still under a press fails, and says so each time", async () => {
			await assert.rejects(click(before("move()")), (error) => /^no click reached #b: press 1 /.test(error.message) && error.message.split("the target moved to").length - 1 === PRESSES);
			assert.equal(await clicks(), 0);
		});
		// What the page does with the press itself loses it for a person too, every time: never pressed again.
		for (const [name, act] of [
			["a field's change that moves the button away under the press", "document.body.insertAdjacentHTML('afterbegin','<input id=f>');const f=document.querySelector('#f');f.style.cssText='position:absolute;left:200px;top:1100px';f.onchange=()=>move();f.focus();f.value='';document.execCommand('insertText',false,'x')"],
			["a pointerdown that replaces the button", "document.querySelector('#b').addEventListener('pointerdown',()=>swap())"],
			["a pointerdown that disables the button for a moment", "document.querySelector('#b').addEventListener('pointerdown',(e)=>{const b=e.currentTarget;b.disabled=true;setTimeout(()=>{b.disabled=false},300)})"],
		]) await on(`${name} fails, and is not pressed again`, async () => {
			await evaluate(`(()=>{window.downs=0;window.addEventListener('pointerdown',()=>{window.downs++},true);${act}})()`);
			await assert.rejects(click(), /^Error: the press on #b made no click: press 1 at \d+,\d+ got pointerdown on the target.*It landed on the target, so what the page did with the press lost the click/);
			await new Promise((resolve) => setTimeout(resolve, 350));
			assert.deepEqual([await clicks(), await evaluate("window.downs"), lines.length], [0, 1, 0]);
		});
		await on("a click taken on the window before anyone hears it is not pressed again", async () => {
			await evaluate("window.taken=0;window.addEventListener('click',e=>{window.taken++;e.stopImmediatePropagation()},true)");
			await click();
			assert.deepEqual([await evaluate("window.taken"), await clicks(), lines.length], [1, 0, 1]);
			assert.match(lines[0], /^#b was pressed and released, and no click was heard/);
		});
		await on("a click the page ignores is never pressed again", async () => {
			await evaluate("window.seen=0;document.querySelector('#b').addEventListener('click',e=>{window.seen++;e.stopImmediatePropagation()},true)");
			await click();
			assert.deepEqual([await evaluate("window.seen"), await clicks(), lines.length], [1, 0, 0], "one press, and what waits on it fails");
		});
		await on("a click taken before it reaches the button counts as the page's", async () => {
			await evaluate("document.addEventListener('click',e=>{e.stopImmediatePropagation();e.preventDefault()},true)");
			await click();
			assert.deepEqual([await clicks(), lines.length], [0, 0]);
		});
		await on("a button still moving is waited for", async () => {
			await evaluate("(()=>{let n=0;const t=setInterval(()=>{move();if(++n===20)clearInterval(t)},20)})()");
			await click();
			assert.equal(await clicks(), 1);
		});
		await on("a disabled button is waited for, and one that stays disabled fails by name", async () => {
			await evaluate("(()=>{const b=document.querySelector('#b');b.disabled=true;setTimeout(()=>{b.disabled=false},700)})()");
			await click();
			assert.equal(await clicks(), 1);
			assert.match(lines.join(), /^#b was ready after \d\.\d s: before that it is disabled$/, "a wait is said");
			await evaluate("void (document.querySelector('#b').disabled=true)");
			await assert.rejects(click(), /^Error: no click on #b: it is disabled after 1\.5 s$/);
		});
		await on("a covered button and a missing one fail by name", async () => {
			await evaluate("void document.body.insertAdjacentHTML('beforeend','<div id=\"cover\"></div>')");
			await assert.rejects(click(), /it is covered by div#cover after/);
			await evaluate("void document.querySelector('#b').remove()");
			await assert.rejects(click(), /it is not on the page after/);
		});
		await on("a click that sends the tab on is done", async () => {
			await click();
			const end = Date.now() + 5000;
			while ((await evaluate("location.pathname").catch(() => null)) !== "/next") {
				if (Date.now() > end) throw new Error("the link was not followed");
				await new Promise((resolve) => setTimeout(resolve, 25));
			}
			assert.deepEqual(lines, []);
		}, "/link");
		await on("with the page's scripts off it presses once and says nothing of it", async () => {
			await real.send("Emulation.setScriptExecutionDisabled", { value: true });
			try {
				await click();
				assert.deepEqual(lines, []);
			} finally {
				await real.send("Emulation.setScriptExecutionDisabled", { value: false });
			}
		});

		// The page load. Chrome's silence is made by not passing the call on, for as long as `load` waits.
		const silent = (times) => ({ ...real, send: (method, params, ms) => (method === "Page.navigate" && times-- > 0 ? Promise.reject(new Error("Chrome did not answer Page.navigate within 30 s")) : real.send(method, params, ms)) });
		const requests = watchRequests(server);
		await on("a load Chrome never asked for is tried once more", async () => {
			const got = await load("/next", silent(1), { responseOf: (response) => response.url === `${origin}/next` });
			assert.equal(got.status, 200);
			assert.equal(lines.length, 1);
			assert.match(lines[0], /^Chrome did not answer Page\.navigate within 30 s; the console never got a request for \/next: Chrome never asked, so the load is stopped and tried once more$/);
			await assert.rejects(load("/next", silent(2)), /the console never got a request for \/next, on the second try too$/);
		});
		await on("a load the server got and never answered fails at once", async () => {
			const from = requests.length;
			const short = { ...real, send: (method, params, ms) => real.send(method, params, method === "Page.navigate" ? 1000 : ms) };
			await assert.rejects(load("/hang?a=1", short), /^Error: Chrome did not answer Page\.navigate within 1 s; the console got GET \/hang\?a=1 \d\.\d s ago and has not answered it$/);
			assert.equal(requests.slice(from).filter((r) => r.url.startsWith("/hang")).length, 1, "asked once");
			assert.deepEqual(lines, []);
		});
		// A page that holds every connection Chrome makes to the console: the next load is never asked for, and stopping it would
		// free one. The page before it is what hangs, so the load fails and names what holds them.
		for (const [name, act, says] of [
			["six requests the console never answered", "for(let i=0;i<6;i++)fetch('/hang?held='+i).catch(()=>{})", /; it still owes an answer to GET \/hang\?held=\d(, GET \/hang\?held=\d){5}$/],
			["six streams it holds open", "for(let i=0;i<6;i++)(window.held??=[]).push(new EventSource('/stream?'+i))", /; it holds 6 answers open, all the connections Chrome makes to one host: GET \/stream\?\d(, GET \/stream\?\d){5}$/],
		]) await on(`a load Chrome could not ask for, over ${name}, fails at once`, async () => {
			const from = requests.length;
			await evaluate(`void (()=>{${act}})()`);
			const end = Date.now() + 5000;
			const held = () => requests.slice(from).filter((r) => !r.ended && /held|stream/.test(r.url)).length; // not Chrome's own favicon request
			while (held() < 6) {
				if (Date.now() > end) throw new Error(`the page holds ${held()} of 6 connections`);
				await new Promise((resolve) => setTimeout(resolve, 25));
			}
			const short = { ...real, send: (method, params, ms) => real.send(method, params, method === "Page.navigate" ? 3000 : ms) };
			await assert.rejects(load("/next", short), (error) => /the console never got a request for \/next/.test(error.message) && says.test(error.message));
			assert.deepEqual(lines, []);
			await real.send("Page.stopLoading");
			server.closeAllConnections();
		});
		await on("a poll just asked for is no answer owed: a load Chrome never asked for is still tried once more", async () => {
			const from = requests.length;
			await evaluate("void fetch('/hang?poll').catch(()=>{})");
			while (!requests.slice(from).some((r) => r.url === "/hang?poll")) await new Promise((resolve) => setTimeout(resolve, 10));
			await load("/next", silent(1));
			assert.equal(lines.length, 1);
		});
		await on("a read that a leaving page takes with it is asked again, within its time, and no other failure is", async () => {
			// The answer comes long after the page has left, so the first ask never gets one.
			const slow = "new Promise((done)=>setTimeout(()=>done(location.pathname),400))";
			const lost = assert.rejects(evaluate(slow), /navigated|context/);
			const kept = readAgain(evaluate, slow);
			await load("/next");
			await lost;
			assert.equal(await kept, "/next");
			await assert.rejects(readAgain(evaluate, "nothing.here"), /ReferenceError/);
			const asked = Date.now();
			let times = 0;
			await assert.rejects(readAgain(async () => { times++; throw new Error("Runtime.evaluate: Inspected target navigated or closed"); }, "1", { ms: 200 }), /navigated/);
			assert.ok(times > 1 && Date.now() - asked < 5000, "a page that never settles ends the check");
		});
		await on("an act that sends the page on is done once, and that the page left is no failure", async () => {
			let times = 0;
			await sendOn((source) => (times++, evaluate(source)), "location.assign('/next');new Promise(()=>{})");
			assert.deepEqual([times, await readAgain(evaluate, "location.pathname")], [1, "/next"]);
			await assert.rejects(sendOn(evaluate, "nothing.here"), /ReferenceError/);
		});
		await on("a load that leaves a frozen page fails, and is not tried again", async () => {
			// A page that wants a word before it is left, and whose script then runs on: Chrome waits for it and asks the server nothing.
			await evaluate("void (window.addEventListener('beforeunload',()=>{const end=Date.now()+9000;while(Date.now()<end);}))");
			await click(); // Chrome calls the listener only on a page a person used
			lines.length = 0;
			const short = { ...real, send: (method, params, ms) => real.send(method, params, method === "Page.navigate" ? 1500 : ms) };
			await assert.rejects(load("/next", short), /the page it leaves answers no script: it is frozen, or asks whether to leave$/);
			assert.deepEqual(lines, []);
			const thawed = Date.now() + 15_000;
			while (!(await real.send("Runtime.evaluate", { expression: "1" }, 1000).then(() => true, () => false))) if (Date.now() > thawed) throw new Error("the page never came back");
		});
		// Last: Chrome keeps the picture's connection after the page is left.
		await on("a page that was answered and never finished loading fails, and says what it waits for", async () => {
			const quick = { ...browser, event: (match, what) => browser.event(match, what, 1500) };
			await assert.rejects(loadPage({ browser: quick, tab: real, server, url: `${origin}/stuck`, log }), /^Error: Chrome sent no page load within 1\.5 s; the console got GET \/stuck \d\.\d s ago and answered it; \/stuck is interactive, [23] requests since, not ended: GET \/hang\?img \(not answered\)$/);
			assert.deepEqual(lines, []);
		});
		return done;
	} finally {
		if (browser) {
			await browser.close();
			browser.removeSingleton();
		}
		for (const child of children) child.kill("SIGKILL");
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
		rmSync(work, { recursive: true, force: true });
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const chrome = findChrome();
	if (!chrome?.path) {
		if (process.argv.includes("--require")) throw new Error("Chrome is required");
		console.log("browser-input-check: no Chrome, skipped");
	} else {
		const done = await checkBrowserInput({ chrome: chrome.path });
		for (const name of done) console.log(`ok    ${name}`);
	}
}
