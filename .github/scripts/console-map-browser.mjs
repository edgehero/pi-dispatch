/**
 * Automations > Map's real-browser checks (issue #1711, the WorkFlowsMapCalm card; #1359 before it), run by console-width-check in
 * the same browser and CSP. The goldens prove what the server draws. These prove what only a browser can say: that a line opens
 * with the keyboard at the part under it, and with no script at all; that a chip and a drawn label keep their words inside their
 * box; that the arrow of a chain stands between its two chips; that the whole map scrolls inside its card and never the page; and
 * that both are painted in the design system's own colours.
 */

const ensure = (ok, why) => { if (!ok) throw new Error(why); };
const key = async (t, text, code, number) => {
	await t.send("Input.dispatchKeyEvent", { type: "keyDown", key: text, code, windowsVirtualKeyCode: number });
	await t.send("Input.dispatchKeyEvent", { type: "keyUp", key: text, code, windowsVirtualKeyCode: number });
};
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
/** The chips whose words run past them, and the arrows that do not stand between two chips of one row. */
const chipFaults = `(() => {
	const out = [];
	for (const n of document.querySelectorAll(".fm-n")) {
		if (n.scrollWidth > n.clientWidth + 1) out.push("past its chip: " + n.textContent);
		const before = n.previousElementSibling;
		if (!before || !before.classList.contains("fm-n") || getComputedStyle(n, "::before").display === "none") continue;
		const a = before.getBoundingClientRect(), b = n.getBoundingClientRect();
		if (b.left < a.right + 14 || b.top > a.bottom || a.top > b.bottom) out.push("no room for its arrow: " + n.textContent);
	}
	return out;
})()`;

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
	const drawn = docOf("panels/automation-map-drawn.operator.html");
	// Tab reaches the first rule's line, and Enter opens it through the address, at the part under it.
	await run("line-by-keyboard", map, async ({ t, evaluate }) => {
		await evaluate(`(() => { const all = [...document.querySelectorAll("a, button, summary")].filter((e) => e.getClientRects().length > 0); all[all.indexOf(document.querySelector(".fm-g li > a")) - 1].focus(); })()`);
		await key(t, "Tab", "Tab", 9);
		ensure(await evaluate(`document.activeElement === document.querySelector(".fm-g li > a")`), "Tab does not reach the first rule's line");
		ensure(await evaluate(`getComputedStyle(document.activeElement).outlineStyle !== "none"`), "the focused line shows no ring");
		const href = await evaluate(`document.activeElement.getAttribute("href")`);
		await key(t, "Enter", "Enter", 13);
		const went = await settled(evaluate, `location.pathname === "/automation/map" ? location.pathname + location.search + location.hash : null`);
		ensure(went === href && /^\/automation\/map\?select=\d+#p-wfmc-one$/.test(went), `Enter went to ${went}, not to its line's ${href}`);
		// That address is no page of the test server, whose answer is not the console's: back to the map before the run reads
		// what the page reported.
		await evaluate(`setTimeout(() => history.back(), 0), true`);
		ensure(await settled(evaluate, `document.querySelector(".fm-g") ? true : null`), "back did not bring the map back");
	});
	// Escape closes the opened rule. The golden is served at its own path, so `select` is the address's.
	await run("escape", docOf("panels/automation-map-selected.operator.html"), async ({ t, evaluate }) => {
		await key(t, "Escape", "Escape", 27);
		ensure(await settled(evaluate, `!new URL(location.href).searchParams.has("select") && document.querySelector(".fm-g") ? true : null`), "Escape left the rule opened");
	}, { query: "?select=5" });
	await run("selected-without-script", docOf("panels/automation-map-selected.operator.html"), async ({ evaluate }) => {
		ensure(await evaluate(`(() => { const on = document.querySelector('.fm-g a[aria-current="true"]'); return !!on && on.nextElementSibling?.id === "p-wfmc-one" && on.nextElementSibling.getBoundingClientRect().height > 100; })()`), "the opened rule's part does not stand under its line");
		ensure(await evaluate(`!/#|select=/.test(document.querySelector('.fm-g a[aria-current="true"]').getAttribute("href"))`), "a second press of the line does not close it");
	}, { noScript: true });
	await run("list-without-script", docOf("panels/automation-map-list.viewer.html"), async ({ evaluate }) => {
		ensure(await evaluate(`document.querySelectorAll("#p-wfmc-map tbody tr").length === 13 && !document.querySelector(".fmap__svg") && !document.querySelector(".fm")`), "the List view is not the thirteen rules in words, or it draws a map");
	}, { noScript: true });
	// A line at every width it has a shape of its own: five columns, four, two.
	for (const w of [320, 390, 760, 768, 1024, 1240, 1280, 1440]) {
		await run(`chips-${w}`, map, async ({ evaluate }) => {
			const faults = await evaluate(chipFaults);
			ensure(faults.length === 0, `at ${w}: ${faults.join("; ")}`);
			ensure(await evaluate(`document.scrollingElement.scrollWidth <= ${w}`), `at ${w} the page scrolls sideways`);
		}, { width: w });
	}
	await run("drawn-labels", drawn, async ({ evaluate }) => {
		const over = await evaluate(`[...document.querySelectorAll(".fmap__n text")].filter((t) => {const rect=t.parentNode.querySelector("rect:not(.fmap__in)");return rect && t.getBBox().x+t.getBBox().width > rect.getBBox().x+rect.getBBox().width+1}).map((t) => t.textContent)`);
		ensure(over.length === 0, `labels run past their chips: ${over.join(", ")}`);
	});
	// Painted from the stylesheet in both themes, at the card's width and on a phone, where the whole map scrolls inside its card.
	const paint = `
				const errors=[], root=getComputedStyle(document.documentElement);
				const rgb=(token)=>{const h=root.getPropertyValue(token).trim();const m=/^#([a-f0-9]{6})$/i.exec(h);return m?'rgb('+[0,2,4].map(i=>parseInt(m[1].slice(i,i+2),16)).join(', ')+')':h;};
				const paint=(selector,property,token)=>{const e=document.querySelector(selector);if(!e){errors.push('missing '+selector);return;}const actual=getComputedStyle(e)[property];if(actual!==rgb(token))errors.push(selector+' '+property+' is '+actual+', not '+rgb(token));};`;
	for (const w of [390, 1440]) for (const theme of ["light", "dark"]) {
		await run(`paint-lines-${w}-${theme}`, map, async ({ evaluate }) => {
			const failures = await evaluate(`(() => {${paint}
				paint('.fm-n--k','backgroundColor','--running-tint');
				paint('.fm-n--bad','backgroundColor','--failed-tint');
				paint('.fm-n:not([class*="--"])','backgroundColor','--surface-2');
				return errors;
			})()`);
			ensure(failures.length === 0, failures.join("; "));
		}, { width: w, theme });
		await run(`paint-drawn-${w}-${theme}`, drawn, async ({ evaluate }) => {
			const failures = await evaluate(`(() => {${paint}
				paint('.fmap__n--t-on rect','fill','--primary');
				paint('.fmap__n--s-on rect','stroke','--running');
				paint('.fmap__w--seen.is-on','stroke','--running');
				paint('.fmap__w--maybe','stroke','--running');
				paint('.fmap__n--far rect','stroke','--attention');
				paint('.fmap__dot','fill','--attention');
				paint('.fmap__ring','stroke','--ok');
				const box=document.querySelector('[data-fmap]'), svg=document.querySelector('.fmap__svg');
				if(Math.round(svg.getBoundingClientRect().width)!==+svg.getAttribute('width'))errors.push('the map does not keep its size');
				if(${w}<760&&!(box.scrollWidth>box.clientWidth))errors.push('on a phone the map does not scroll inside its card');
				if(document.scrollingElement.scrollWidth>${w})errors.push('the page scrolls sideways');
				return errors;
			})()`);
			ensure(failures.length === 0, failures.join("; "));
		}, { width: w, theme });
	}
	return results;
}
