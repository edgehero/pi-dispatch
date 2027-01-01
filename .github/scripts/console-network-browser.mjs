/**
 * Fleet > Network in a real browser (issue #1416), run by console-width-check in the same browser and CSP: the page and its tables fit
 * from a phone to a desktop, each table in the part that a line opens (issue #1714), no button of a row is out of view, what Allow opens stands under its line with room (issue #1875) and its form sends the fields it draws, a search finds a site that is far down, and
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
	// Issue #1875: what Allow opens stands under its own line, as wide as the part, and the line stays as it was; and so for a row of the full list.
	const line = (host) => `document.querySelector('#p-wnc-ref li[data-site="${host}"]')`, row = `[...${REFUSED}.querySelectorAll('tr')].find(r=>r.textContent.includes('registry.yarnpkg.com'))`;
	for (const width of [390, 1440]) for (const [name, at, face, hash] of [["line", line("registry.yarnpkg.com"), `${line("registry.yarnpkg.com")}.querySelector('a')`, ""], ["row", row, row, "#p-wnc-all"]]) await run(`allow-under-its-${name}-${width}`, "panels.network-refused.operator", async ({ evaluate }) => {
		const box = (what) => `(()=>{const r=(${what}).getBoundingClientRect();return [r.left,r.top,r.width,r.height].map(Math.round)})()`;
		const before = await evaluate(box(face)), posted = await evaluate(sent(`${at}.querySelector('form[data-action]')`), true);
		ensure(posted?.url === "/api/act/egress-allow/preview", `the form sent ${JSON.stringify(posted)}`);
		const { pageDigest, run: ran, ...rest } = posted.body;
		ensure(/^[a-f0-9]{16,}$/.test(pageDigest) && typeof ran === "string" && JSON.stringify(Object.entries(rest).sort()) === JSON.stringify([["index", 0], ["level", "project"], ["levels", "project automation everyone"], ["names", "registry.yarnpkg.com"], ["project", "web"]]), `the form sent ${JSON.stringify(posted.body)}`);
		const slot = "document.getElementById('confirm-slot')", got = await evaluate(`({face:${box(face)},slot:${box(slot)},part:${box(`${at}.closest('ul,table')`)},shown:!${slot}.hidden,page:document.scrollingElement.scrollWidth})`);
		ensure(got.shown && got.face[2] === before[2] && got.face[3] === before[3], `the line was ${before} and is ${got.face}`);
		ensure(got.slot[2] >= 260 && Math.abs(got.slot[2] - got.part[2]) <= 2 && got.slot[0] === got.part[0], `it is ${got.slot[2]}px wide in a list of ${got.part[2]}px`);
		ensure(got.slot[1] >= got.face[1] + got.face[3] && got.slot[1] - got.face[1] - got.face[3] < 80, `it opens at ${got.slot[1]}, under a line that ends at ${got.face[1] + got.face[3]}`);
		ensure(got.page <= width, `the page is ${got.page}px wide`);
		await evaluate(`${slot}.querySelector('[data-close]').click()`);
		ensure(await evaluate(`${slot}.hidden&&document.querySelectorAll('.wnet-slot').length===0`), "closed, it leaves nothing in the list");
	}, { width, hash });
	// The same with the preview the console answers: its choices side by side where there is room, none under 260 px, its button and its way out in view.
	for (const width of [390, 1440]) await run(`what-allow-opens-${width}`, "panels.network-allow.operator", async ({ evaluate }) => {
		const got = await evaluate(`(() => {const s=document.querySelector('#p-wnc-ref .cslot');const list=s.closest('ul').getBoundingClientRect();return {wide:Math.round(s.getBoundingClientRect().width-list.width),ops:[...s.querySelectorAll('.op')].map(o=>Math.round(o.getBoundingClientRect().width)),out:[...s.querySelectorAll('button,a')].filter(b=>{const r=b.getBoundingClientRect();return r.width>0&&(r.left<0||r.right>innerWidth)}).length,picked:s.querySelector('[aria-pressed=true]').dataset.putValue,page:document.scrollingElement.scrollWidth};})()`);
		ensure(Math.abs(got.wide) <= 2 && got.ops.length === 4 && got.ops.every((w) => w >= 260) && got.out === 0 && got.picked === "project" && got.page <= width, `what Allow opens: ${JSON.stringify(got)}`);
	}, { width });
	// Issue #1876: a project that reaches any site: its switch closes it again, every site its runs reached can be blocked from its own line, and nothing leaves the page's side.
	for (const width of [390, 1440]) for (const theme of ["light", "dark"]) await run(`any-site-${width}-${theme}`, "panels.network-any-site.operator", async ({ evaluate }) => {
		const card = "document.getElementById('p-wnc-open')";
		const got = await evaluate(`(() => {const c=${card},r=c.getBoundingClientRect();const out=[...c.querySelectorAll('b,small,a,button')].filter(e=>e.checkVisibility()&&(e.getBoundingClientRect().right>r.right+1||e.getBoundingClientRect().left<r.left-1)).length;return {page:document.scrollingElement.scrollWidth,out,lines:c.querySelectorAll('.bz-act').length,blocks:[...c.querySelectorAll('form[data-action="egress-block"] button')].filter(b=>b.checkVisibility()).length};})()`);
		ensure(got.page <= width && got.out === 0 && got.lines === 4 && got.blocks === 3, `what it reached: ${JSON.stringify(got)}`);
		const off = await evaluate(sent(`${card}.querySelector('form[data-action="project-any-site"]')`), true);
		ensure(off?.url === "/api/act/project-any-site/preview" && JSON.stringify(Object.entries(off.body).sort()) === JSON.stringify([["on", false], ["project", "docs"]]), `the switch sent ${JSON.stringify(off)}`);
	}, { width, theme, hash: "#p-wnc-open" });
	// And what the switch opens in Settings: what it lets out first, its button and its way out in view.
	for (const width of [390, 1440]) await run(`any-site-preview-${width}`, "panels.project-any-site-preview.operator", async ({ evaluate }) => {
		const got = await evaluate(`(() => {const s=document.querySelector('.cslot');const r=s.getBoundingClientRect();const b=[...s.querySelectorAll('button')].filter(e=>e.checkVisibility());return {page:document.scrollingElement.scrollWidth,wide:Math.round(r.width),go:b.some(e=>e.textContent.trim()==='Let billing reach any site'),back:b.some(e=>e.textContent.trim()==='Cancel'),out:b.filter(e=>e.getBoundingClientRect().right>r.right+1).length};})()`);
		ensure(got.page <= width && got.wide >= 300 && got.go && got.back && got.out === 0, `what the switch opens: ${JSON.stringify(got)}`);
	}, { width });
	// A search goes through every site, not the lines in sight alone, and the address says nothing of it.
	await run("find-a-site", "panels.network-many.operator", async ({ evaluate }) => {
		const find = (words) => evaluate(`(() => {const e=document.querySelector('#p-wnc-ref [data-find-site]');e.value=${JSON.stringify(words)};e.dispatchEvent(new Event('input',{bubbles:true}));return {seen:[...document.querySelectorAll('#p-wnc-ref li[data-site]')].filter(l=>l.offsetParent).map(l=>l.dataset.site),none:!document.querySelector('[data-find-none]').hidden,at:location.search};})()`);
		const all = await evaluate("[...document.querySelectorAll('#p-wnc-ref li[data-site]')].map(l=>l.dataset.site)"), far = all.at(-1);
		const [first, found, none, again] = [await find(""), await find(` ${far.toUpperCase()} `), await find("no such site"), await find("")];
		ensure(all.length > 100 && first.seen.length === 4 && !first.seen.includes(far), `before: ${JSON.stringify(first)}`);
		ensure(JSON.stringify(found.seen) === JSON.stringify([far]) && !found.none && found.at === "", `found: ${JSON.stringify(found)}`);
		ensure(none.seen.length === 0 && none.none, `none: ${JSON.stringify(none)}`);
		ensure(JSON.stringify(again.seen) === JSON.stringify(first.seen) && !again.none, `after: ${JSON.stringify(again)}`);
	});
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
