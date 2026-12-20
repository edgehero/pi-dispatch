/**
 * Automations > Map's real-browser checks (issue #1359, the WorkFlowsMap card), run by console-width-check in the same browser
 * and CSP. The goldens prove what the server draws: a chip is a link that selects its rule, and the List view says it all in
 * words. These prove what the console's script adds in a real browser: the labels fitted to their chips, the zoom buttons
 * armed, Ctrl or Cmd with the wheel, a drag that moves the map, Tab to a chip and Enter to select it, and Escape to let go,
 * the view kept in the fragment across a selection; and that the map is painted in the design system's own colours.
 */

const ensure = (ok, why) => { if (!ok) throw new Error(why); };
const key = async (t, text, code, number) => {
	await t.send("Input.dispatchKeyEvent", { type: "keyDown", key: text, code, windowsVirtualKeyCode: number });
	await t.send("Input.dispatchKeyEvent", { type: "keyUp", key: text, code, windowsVirtualKeyCode: number });
};
async function click(t, evaluate, selector) {
	const at = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({block:"center",inline:"center"}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
	ensure(at, `missing interactive element ${selector}`);
	await t.send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...at });
	await t.send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...at });
}
const paused = `new Promise(resolve => setTimeout(resolve, 150))`;
/**
 * `expr` evaluated once the page a key or a link sent the tab to has a context to evaluate in: while it navigates, DevTools
 * answers that the target navigated, and the read is asked again. Anything else is the check's own failure.
 */
async function settled(evaluate, expr, tries = 40) {
	for (let i = 0; i < tries; i++) {
		try {
			const got = await evaluate(expr);
			if (got !== undefined && got !== null) return got;
		} catch (e) {
			if (!/navigated|closed|context/i.test(e.message)) throw e;
		}
		await new Promise((resolve) => setTimeout(resolve, 150));
	}
	throw new Error(`the page did not settle after a navigation to read ${expr}`);
}
const width = `+document.querySelector(".fmap__svg").getAttribute("width")`;

export async function checkMapBrowser({ browser, docs, origin, openPage, clockMs }) {
	const results = [];
	// The panel goldens draw the card's thirteen rules; the page goldens the sample deployment's.
	const docOf = (file) => docs.find((d) => d.file === file);
	const run = async (name, doc, check, { noScript = false, width: w = 1440, theme = "light", query = "" } = {}) => {
		const result = { run: { key: `map-browser-${name}`, doc: doc ?? { id: name, path: name, page: "automation-map", role: "operator" }, label: "real browser behavior" }, failures: [], notes: [] };
		results.push(result);
		if (!doc) { result.failures.push(`${name}: the map's golden is absent`); return; }
		let target;
		try {
			const page = await openPage({ browser, key: name, url: origin + doc.path + query, metrics: { width: w, height: 1000, deviceScaleFactor: 1, mobile: w < 760 }, emulated: theme, clockMs, noScript });
			target = page.t;
			await check(page);
			const errors = await page.evaluate(`({csp:window.__pdCsp||[],errors:window.__pdErrors||[]})`);
			ensure(errors.csp.length === 0, `${name}: CSP violation ${JSON.stringify(errors.csp)}`);
			ensure(errors.errors.length === 0, `${name}: page error ${JSON.stringify(errors.errors)}`);
		} catch (e) { result.failures.push(`${name}: ${e.message}`); }
		finally { if (target) await target.close().catch(() => {}); }
	};
	const map = docOf("panels/automation-map.operator.html");
	await run("controls", map, async ({ t, evaluate }) => {
		const base = await evaluate(width);
		ensure(base === 716, `the map is drawn ${base} wide, where the card draws it 716`);
		ensure(await evaluate(`[...document.querySelectorAll("[data-fmap-zoom]")].every((b) => !b.disabled)`), "the zoom buttons stay disabled: the script did not arm them");
		await click(t, evaluate, '[data-fmap-zoom="in"]');
		ensure(await evaluate(width) > base, "Zoom in did not make the map larger");
		await click(t, evaluate, '[data-fmap-zoom="out"]');
		ensure(await evaluate(width) === base, "Zoom out did not undo one step");
		await click(t, evaluate, '[data-fmap-zoom="in"]');
		await click(t, evaluate, '[data-fmap-zoom="fit"]');
		ensure(await evaluate(width) === base, "Fit did not put the map back at its size");
		// A point on the map inside the window: the map is taller than the window, so its box's top may be above it.
		const onMap = `(() => {const r=document.querySelector("[data-fmap]").getBoundingClientRect();return {x:r.x+r.width/2,y:Math.max(r.top,0)+60};})()`;
		await evaluate(`document.querySelector("[data-fmap]").scrollIntoView({block:"center"})`);
		const at = await evaluate(onMap);
		await t.send("Input.dispatchMouseEvent", { type: "mouseWheel", deltaX: 0, deltaY: 120, ...at });
		await evaluate(paused, true);
		ensure(await evaluate(width) === base, "the wheel alone zoomed the map: it scrolls the page");
		await t.send("Input.dispatchMouseEvent", { type: "mouseWheel", deltaX: 0, deltaY: -200, modifiers: 2, ...at });
		await evaluate(paused, true);
		ensure(await evaluate(width) > base, "Ctrl and the wheel did not zoom the map");
		// Larger than its card, the map scrolls inside it, and a drag moves it there.
		const before = await evaluate(`document.querySelector("[data-fmap]").scrollLeft`);
		const from = await evaluate(onMap);
		await t.send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...from });
		await t.send("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x: from.x - 60, y: from.y });
		await t.send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, x: from.x - 60, y: from.y });
		ensure(await evaluate(`document.querySelector("[data-fmap]").scrollLeft`) > before, "a drag did not move the map");
		ensure(await evaluate(`!new URL(location.href).searchParams.has("select")`), "a drag that ended on a chip selected it");
		// A label the server drew is fitted to its chip in this browser's font: none runs past its chip's box.
		const over = await evaluate(`[...document.querySelectorAll(".fmap__n text")].filter((t) => {const rect=t.parentNode.querySelector("rect:not(.fmap__in)");return rect && t.getBBox().x+t.getBBox().width > rect.getBBox().x+rect.getBBox().width+0.5;}).map((t) => t.textContent)`);
		ensure(over.length === 0, `labels run past their chips: ${over.join(", ")}`);
		// Tab reaches a rule's chip, and Enter selects it through the address, the view kept in the fragment.
		await evaluate(`document.querySelector('[data-fmap-zoom="fit"]').focus()`);
		for (let i = 0; i < 3 && !(await evaluate(`!!document.activeElement.closest("a.fmap__n")`)); i++) await key(t, "Tab", "Tab", 9);
		ensure(await evaluate(`!!document.activeElement.closest("a.fmap__n")`), "Tab does not reach the first rule's chip");
		const href = await evaluate(`document.activeElement.closest("a.fmap__n").getAttribute("href")`);
		await key(t, "Enter", "Enter", 13);
		const went = await settled(evaluate, `location.pathname === "/automation/map" ? location.pathname + location.search + location.hash : null`);
		ensure(went.startsWith(`${href}#fmap=`), `Enter went to ${went}, not to its chip's ${href} with the view in the fragment`);
		ensure(/^\/automation\/map\?select=\d+#/.test(went), `a chip selects its rule by its index: ${went}`);
		// That address is no page of the test server, whose answer is not the console's: back to the map before the run reads
		// what the page reported.
		await evaluate(`setTimeout(() => history.back(), 0), true`);
		ensure(await settled(evaluate, `document.querySelector("[data-fmap]") ? true : null`), "back did not bring the map back");
	});
	// Escape lets go of the rule, and keeps the view. The golden is served at its own path, so `select` is the address's, and
	// the page Escape goes to is the same golden: its chip is still the current one, and the focus goes back to it.
	await run("escape", docOf("panels/automation-map-selected.operator.html"), async ({ t, evaluate }) => {
		ensure(await evaluate(`!!document.querySelector('a.fmap__n[aria-current="true"]')`), "the selected rule's chip is not marked current");
		await key(t, "Escape", "Escape", 27);
		const at = await settled(evaluate, `location.hash.indexOf("#fmap=") === 0 && document.querySelector("[data-fmap]") ? {search: location.search, hash: location.hash} : null`);
		ensure(!new URLSearchParams(at.search).has("select") && at.hash.startsWith("#fmap="), `Escape left ${JSON.stringify(at)}: the rule still selected, or the view lost`);
		ensure(await settled(evaluate, `document.activeElement === document.querySelector('a.fmap__n[aria-current="true"]') ? true : null`), "after a selection the focus is not on the chip that was pressed");
	}, { query: "?select=5" });
	// Fit puts the whole map's width in its card where the card is narrower than the map.
	for (const w of [1280, 1366]) {
		await run(`fit-${w}`, map, async ({ t, evaluate }) => {
			const box = await evaluate(`document.querySelector("[data-fmap]").clientWidth`);
			ensure(box < 716, `at ${w} the card holds the whole map (${box}), so Fit has nothing to do`);
			await click(t, evaluate, '[data-fmap-zoom="fit"]');
			const drawn = await evaluate(width);
			ensure(drawn <= box && drawn >= box - 2, `Fit drew the map ${drawn} wide in a card ${box} wide`);
			ensure(await evaluate(`document.querySelector("[data-fmap]").scrollWidth <= document.querySelector("[data-fmap]").clientWidth`), "after Fit the map still scrolls sideways");
		}, { width: w });
	}
	await run("selected-without-script", docOf("panels/automation-map-selected.operator.html"), async ({ evaluate }) => {
		ensure(await evaluate(`!!document.querySelector('a.fmap__n[aria-current="true"]') && /selected/.test(document.querySelector("#p-wfm-selected .wf-card__sub").textContent) && !!document.querySelector(".fmap__w.is-on")`), "the selected rule, its side card and its blue lines need JavaScript to appear");
	}, { noScript: true });
	await run("list-without-script", docOf("panels/automation-map-list.viewer.html"), async ({ evaluate }) => {
		ensure(await evaluate(`document.querySelectorAll("#p-wfm-list tbody tr").length === 13 && !document.querySelector(".fmap__svg") && !document.querySelector("[data-fmap-zoom]")`), "the List view is not the thirteen rules in words, or still draws the map");
	}, { noScript: true });
	// Painted from the stylesheet in both themes, at the card's width and on a phone, where the map scrolls inside its card.
	for (const w of [390, 1440]) for (const theme of ["light", "dark"]) {
		await run(`paint-${w}-${theme}`, docOf("panels/automation-map-selected.operator.html"), async ({ evaluate }) => {
			const failures = await evaluate(`(() => {
				const errors=[], root=getComputedStyle(document.documentElement);
				const rgb=(token)=>{const h=root.getPropertyValue(token).trim();const m=/^#([a-f0-9]{6})$/i.exec(h);return m?'rgb('+[0,2,4].map(i=>parseInt(m[1].slice(i,i+2),16)).join(', ')+')':h;};
				const paint=(selector,property,token)=>{const e=document.querySelector(selector);if(!e){errors.push('missing '+selector);return;}const actual=getComputedStyle(e)[property];if(actual!==rgb(token))errors.push(selector+' '+property+': '+actual+' expected '+rgb(token));};
				paint('.fmap__n--t-on rect','fill','--primary');
				paint('.fmap__n--s-on rect','stroke','--running');
				paint('.fmap__w--seen.is-on','stroke','--running');
				paint('.fmap__w--maybe','stroke','--running');
				paint('.fmap__n--far rect','stroke','--attention');
				paint('.fmap__dot','fill','--attention');
				paint('.fmap__ring','stroke','--ok');
				const box=document.querySelector('[data-fmap]'), svg=document.querySelector('.fmap__svg');
				if(+svg.getAttribute('width')!==716||Math.round(svg.getBoundingClientRect().width)!==716)errors.push('the map does not keep its size');
				if(${w}<760&&!(box.scrollWidth>box.clientWidth))errors.push('on a phone the map does not scroll inside its card');
				if(document.scrollingElement.scrollWidth>${w})errors.push('the page scrolls sideways');
				return errors;
			})()`);
			ensure(failures.length === 0, failures.join("; "));
		}, { width: w, theme });
	}
	return results;
}
