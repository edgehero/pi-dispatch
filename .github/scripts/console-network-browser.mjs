/**
 * Fleet > Network in a real browser (issue #1416), run by console-width-check in the same browser and CSP: the page and its tables fit
 * from a phone to a desktop, each table in the part that a line opens (issue #1714), no button of a row is out of view, the pick of whom an Allow is for opens and sends the fields it draws, and
 * a request's Allow and answer sends the question alone. The actions' own HTTP answers are canned here: `network-wired.test.mjs` posts the
 * same forms to a real console.
 */
import { SHELL_LAYOUT } from "../../admin/src/console/page-css.mjs";

/** The widths its tables are measured at: a phone, both sides of the width where a row becomes a block, and what people use. */
export const NETWORK_WIDTHS = Object.freeze([390, 1024, SHELL_LAYOUT.rowsMax, SHELL_LAYOUT.rowsMax + 1, 1440]);
const ensure = (ok, why) => { if (!ok) throw new Error(why); };
const REFUSED = "document.getElementById('p-wnc-all')";
/** Presses the form `find` gives and answers what the page then sent. */
const sent = (find) => `(async () => {const posts=[];const original=window.fetch;window.fetch=(url,opts)=>{if(String(url).startsWith('/api/act/')){posts.push({url:String(url),body:JSON.parse(opts.body)});return Promise.resolve({ok:false,status:409,json:async()=>({html:'<div class="confirm"><p>Browser test refusal</p><button type="button" data-close>Close</button></div>'})});}return original(url,opts);};const f=${find};if(!f)return null;f.requestSubmit();await new Promise(r=>setTimeout(r,120));return posts.at(-1)??null;})()`;

export async function checkNetworkBrowser({ browser, docs, origin, openPage, clockMs }) {
	const results = [];
	const run = async (name, id, check, { width = 1440, theme = "light", hash = "" } = {}) => {
		const doc = docs.find((d) => d.id === id);
		const result = { run: { key: `network-browser-${name}`, doc: doc ?? { id, path: id, page: "network", role: "operator" }, label: "real browser behavior" }, failures: [], notes: [] };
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
	// The two parts with a table, each open by its own address: a table nobody opened has no width to measure.
	for (const part of ["p-wnc-all", "p-wnc-listall"]) for (const state of ["refused", "long-names", "many", "by-project"]) for (const width of NETWORK_WIDTHS) for (const theme of state === "refused" ? ["light", "dark"] : ["light"]) {
		await run(`fits-${part.slice(6)}-${state}-${width}-${theme}`, `panels.network-${state}.operator`, async ({ evaluate }) => {
			const got = await evaluate(`(() => {const part=document.getElementById('${part}');return {page:document.scrollingElement.scrollWidth,blocks:getComputedStyle(part.querySelector('.wnet-rows tr')).display==='block',wraps:[...part.querySelectorAll('.wnet-rows .wt-wrap')].filter(w=>w.getClientRects().length>0).map(w=>w.scrollWidth-w.clientWidth),cut:[...part.querySelectorAll('.wnet-rows :is(a,button,summary)')].filter(e=>e.getClientRects().length>0).filter(e=>{const r=e.getBoundingClientRect();return r.left<0||r.right>innerWidth;}).length,buttons:[...part.querySelectorAll('.wnet-rows :is(a,button,summary)')].filter(e=>e.getClientRects().length>0).length};})()`);
			ensure(got.page <= width, `the page is ${got.page}px wide`);
			ensure(got.blocks === (width <= SHELL_LAYOUT.rowsMax), `at ${width}px a row is ${got.blocks ? "a block" : "a table's"}`);
			ensure(got.wraps.length === 1, `${got.wraps.length} tables in view`);
			ensure(got.wraps.every((over) => over <= 0), `a table is wider than its card: ${JSON.stringify(got.wraps)}`);
			ensure(got.buttons > 0 && got.cut === 0, `${got.cut} of a row's controls are out of view`);
		}, { width, theme, hash: `#${part}` });
	}
	for (const width of [390, 1440]) await run(`whom-an-allow-is-for-${width}`, "panels.network-refused.operator", async ({ evaluate }) => {
		const got = await evaluate(`(() => {const d=[...${REFUSED}.querySelectorAll('.wnet-pick')].find(e=>e.querySelector('form[data-action="egress-allow"]'));d.querySelector('summary').click();const r=[...d.querySelectorAll('button')].map(b=>b.getBoundingClientRect());return {open:d.open,inside:r.every(b=>b.width>0&&b.left>=0&&b.right<=innerWidth),n:r.length};})()`);
		ensure(got.open && got.inside && got.n === 3, `the pick: ${JSON.stringify(got)}`);
		const posted = await evaluate(sent(`${REFUSED}.querySelector('.wnet-pick[open] form[data-action="egress-allow"]')`), true);
		ensure(posted?.url === "/api/act/egress-allow/preview", `the form sent ${JSON.stringify(posted)}`);
		const { pageDigest, ...rest } = posted.body;
		ensure(/^[a-f0-9]{16,}$/.test(pageDigest) && JSON.stringify(Object.entries(rest).sort()) === JSON.stringify([["index", 0], ["level", "automation"], ["names", "registry.yarnpkg.com"]]), `the form sent ${JSON.stringify(posted.body)}`);
	}, { width, hash: "#p-wnc-all" });
	// The page's own list has the same pick, on the line of a host that no list has.
	for (const width of [390, 1440]) await run(`allow-on-a-line-${width}`, "panels.network-refused.operator", async ({ evaluate }) => {
		const got = await evaluate(`(() => {const d=document.querySelector('#p-wnc-ref .wnet-pick');d.querySelector('summary').click();const r=[...d.querySelectorAll('button')].map(b=>b.getBoundingClientRect());return {open:d.open,inside:r.every(b=>b.width>0&&b.left>=0&&b.right<=innerWidth),n:r.length};})()`);
		ensure(got.open && got.inside && got.n > 1, `the pick: ${JSON.stringify(got)}`);
		const posted = await evaluate(sent(`document.querySelector('#p-wnc-ref .wnet-pick[open] form[data-action="egress-allow"]')`), true);
		ensure(posted?.url === "/api/act/egress-allow/preview" && typeof posted.body.names === "string", `the form sent ${JSON.stringify(posted)}`);
	}, { width });
	await run("a-link-to-the-open-list", "panels.network-refused.operator", async ({ evaluate }) => {
		ensure(await evaluate(`(() => {const r=document.getElementById('p-wnc-edit').getBoundingClientRect();return r.top>=0&&r.top<innerHeight;})()`), "the open list is not in view at its own anchor");
	}, { hash: "#p-wnc-edit" });
	for (const width of [390, 1440]) await run(`allow-and-answer-${width}`, "panels.run-asks-hosts.operator", async ({ evaluate }) => {
		const posted = await evaluate(sent(`document.querySelector('form[data-action="egress-answer"]')`), true);
		ensure(posted?.url === "/api/act/egress-answer/preview", `the form sent ${JSON.stringify(posted)}`);
		ensure(JSON.stringify(Object.keys(posted.body).sort()) === JSON.stringify(["generation", "questionId"]), `the form sent ${JSON.stringify(posted.body)}`);
	}, { width });
	return results;
}
