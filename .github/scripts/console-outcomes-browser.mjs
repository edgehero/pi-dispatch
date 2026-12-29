/**
 * Runs > Outcomes in a real browser (issue #1308), run by console-width-check in the same browser and CSP: the page and its tables fit
 * from a phone to a desktop, its parts open as a line opens them (issue #1713), a number opens the runs behind it in view, and the one form it draws sends the fields it draws.
 * The action's own HTTP answer is canned here: its planner and its write have their own tests.
 */
const ensure = (ok, why) => { if (!ok) throw new Error(why); };

export async function checkOutcomesBrowser({ browser, docs, origin, openPage, clockMs }) {
	const results = [];
	const docFor = (id) => docs.find((d) => d.id === id);
	const run = async (name, id, check, { width = 1440, theme = "light", hash = "" } = {}) => {
		const doc = docFor(id);
		const result = { run: { key: `outcomes-browser-${name}`, doc: doc ?? { id, path: id, page: "outcomes", role: "operator" }, label: "real browser behavior" }, failures: [], notes: [] };
		results.push(result);
		if (!doc) { result.failures.push(`${name}: the golden ${id} is absent`); return; }
		let target;
		try {
			const page = await openPage({ browser, key: name, url: `${origin}${doc.path}${hash}`, metrics: { width, height: 1000, deviceScaleFactor: 1, mobile: width < 760 }, emulated: theme, clockMs });
			target = page.t;
			await check(page);
			const errors = await page.evaluate(`({csp:window.__pdCsp||[],errors:window.__pdErrors||[]})`);
			ensure(errors.csp.length === 0, `${name}: CSP violation ${JSON.stringify(errors.csp)}`);
			ensure(errors.errors.length === 0, `${name}: page error ${JSON.stringify(errors.errors)}`);
		} catch (e) { result.failures.push(`${name}: ${e.message}`); } finally { if (target) await target.close().catch(() => {}); }
	};
	// The longest names a person or a model can write, and the fullest list. From 1280 up neither table scrolls sideways: a column
	// that is only there after a scroll is one nobody reads.
	for (const id of ["panels.outcomes-long-names.operator", "panels.outcomes-populated.operator", "panels.outcomes-in-part.operator"]) for (const width of [390, 1280, 1440]) for (const theme of ["light", "dark"]) {
		await run(`fits-${id.split(".")[1]}-${width}-${theme}`, id, async ({ evaluate }) => {
			const got = await evaluate(`(() => {const early=['p-woc-table','p-woc-list'].filter(i=>document.getElementById(i).getClientRects().length>0);for(const id of ['p-woc-table','p-woc-list'])document.getElementById(id).setAttribute('data-part-open','');return {early,page:document.scrollingElement.scrollWidth,order:['p-woc-held','p-woc-table','p-woc-list'].map(i=>document.getElementById(i).getBoundingClientRect().top),wraps:[...document.querySelectorAll('#p-woc-table table,#p-woc-list table')].map(t=>{let e=t.parentElement;while(e&&!/auto|scroll/.test(getComputedStyle(e).overflowX))e=e.parentElement;return e?e.scrollWidth-e.clientWidth:null;}),actions:document.querySelectorAll('#p-woc-list button,#p-woc-table button').length};})()`);
			ensure(got.early.length === 0, `in sight before a line opened it: ${got.early.join(", ")}`);
			ensure(got.page <= width, `the page is ${got.page}px wide`);
			ensure(got.order.every((top, i) => i === 0 || top > got.order[i - 1]), "the panels are not in their order");
			ensure(got.wraps.length === 2, `${got.wraps.length} tables`);
			ensure(got.actions === 0, "a button stands in a table that a phone scrolls sideways");
			if (width >= 1280) ensure(got.wraps.every((over) => over !== null && over <= 0), `a table is wider than its card: ${JSON.stringify(got.wraps)}`);
		}, { width, theme });
	}
	await run("a-number-opens-its-runs", "panels.outcomes-populated.operator", async ({ evaluate }) => {
		const links = await evaluate(`[...document.querySelectorAll('#p-woc-held a[href*="show="]')].map(a=>{const u=new URL(a.href);return [u.pathname,u.hash,!!document.querySelector(u.hash||'#none')];})`);
		ensure(links.length >= 5, `${links.length} numbers are links`);
		ensure(links.every(([path, hash, there]) => path === "/runs/outcomes" && hash === "#p-woc-list" && there), `a number leads elsewhere: ${JSON.stringify(links)}`);
	});
	await run("a-link-to-the-list", "panels.outcomes-populated.operator", async ({ evaluate }) => {
		ensure(await evaluate(`(() => {const r=document.getElementById('p-woc-list').getBoundingClientRect();return r.top>=0&&r.top<innerHeight;})()`), "the list is not in view at its own anchor");
	}, { hash: "#p-woc-list" });
	await run("the-setting", "panels.outcomes-off.operator", async ({ evaluate }) => {
		const posted = await evaluate(`(async () => {const posts=[];const original=window.fetch;window.fetch=(url,opts)=>{if(String(url).startsWith('/api/act/')){posts.push({url:String(url),body:JSON.parse(opts.body)});return Promise.resolve({ok:false,status:409,json:async()=>({html:'<div class="confirm"><p>Browser test refusal</p><button type="button" data-close>Close</button></div>'})});}return original(url,opts);};const f=document.querySelector('#p-woc-held form[data-action="host-env-set"]');if(!f)return null;f.requestSubmit();await new Promise(r=>setTimeout(r,120));return posts.at(-1)??null;})()`, true);
		ensure(posted?.url === "/api/act/host-env-set/preview", `the form sent ${JSON.stringify(posted)}`);
		const { host, ...rest } = posted.body;
		ensure(typeof host === "string" && host !== "" && JSON.stringify(Object.entries(rest).sort()) === JSON.stringify([["key", "PI_OUTCOMES"], ["restart", "drained"], ["value", "1"]]), `the form sent ${JSON.stringify(posted.body)}`);
	});
	return results;
}
