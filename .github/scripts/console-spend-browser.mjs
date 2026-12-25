/**
 * Spend's real-browser behavior checks (#749), run by console-width-check in the same browser and CSP. The Flows map's
 * moved with it to Automations > Map (issue #1359, `console-map-browser.mjs`).
 * Unit goldens prove server output; these checks prove the external script wires real SVG and form elements.
 * Allocation HTTP answers are canned here: action planners and writes have their own injected and Valkey tests.
 */
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { clickOn } from "./browser-input.mjs";

const ensure = (ok, why) => { if (!ok) throw new Error(why); };
const click = (t, evaluate, selector) => clickOn({ tab: t, evaluate, selector, inline: "center" });
const paused = `new Promise(resolve => setTimeout(resolve, 120))`;

export async function checkSpendBrowser({ browser, docs, origin, openPage, clockMs, shots }) {
	const results = [];
	const docFor = (page, test = () => true, role = "operator") => docs.find((d) => d.page === page && d.role === role && !d.file.startsWith("panels/") && test(d));
	const run = async (name, doc, check, noScript = false, { width = 1440, theme = "light" } = {}) => {
		const result = { run: { key: `spend-browser-${name}`, doc: doc ?? { id: name, path: name, page: "insights", role: "operator" }, label: "real browser behavior" }, failures: [], notes: [] };
		results.push(result);
		if (!doc) { result.failures.push(`${name}: required Spend fixture is absent`); return; }
		let target;
		try {
			const page = await openPage({ browser, key: name, url: origin + doc.path, metrics: { width, height: 1000, deviceScaleFactor: 1, mobile: width < 760 }, emulated: theme, clockMs, noScript });
			target = page.t;
			await check(page);
			const errors = await page.evaluate(`({csp:window.__pdCsp||[],errors:window.__pdErrors||[]})`);
			ensure(errors.csp.length === 0, `${name}: CSP violation ${JSON.stringify(errors.csp)}`);
			ensure(errors.errors.length === 0, `${name}: page error ${JSON.stringify(errors.errors)}`);
		} catch (e) { result.failures.push(`${name}: ${e.message}`); }
		finally { if (target) await target.close().catch(() => {}); }
	};
	// A panel's text and class names can all exist while the intended paint and composition are absent.
	// Read the real computed SVG/card styles in both themes, at the actual card and phone widths.
	for (const pageName of ["insights", "insights-budget-split", "insights-capacity"]) for (const width of [390, 1440]) for (const theme of ["light", "dark"]) {
		await run(`paint-${pageName}-${width}-${theme}`, docFor(pageName), async ({ evaluate }) => {
			const failures = await evaluate(`(() => {
				const errors=[], root=getComputedStyle(document.documentElement);
				const rgb=(token)=>{const h=root.getPropertyValue(token).trim();const m=/^#([a-f0-9]{6})$/i.exec(h);return m?'rgb('+[0,2,4].map(i=>parseInt(m[1].slice(i,i+2),16)).join(', ')+')':h;};
				const paint=(selector,property,token)=>{const e=document.querySelector(selector);if(!e){errors.push('missing '+selector);return;}const actual=getComputedStyle(e)[property];if(actual!==rgb(token))errors.push(selector+' '+property+': '+actual+' expected '+rgb(token));};
				const card=document.querySelector('.wf-card');if(!card||parseFloat(getComputedStyle(card).borderRadius)<10)errors.push('Pulse card stylesheet is absent');
				if(!/system-ui|sans-serif/.test(getComputedStyle(document.body).fontFamily))errors.push('Pulse typography is absent');
				// The current view is the one shell's views row's (#1356): underlined in the ink, on no fill of its own.
				paint('.wf-views a[aria-current="page"]','borderBottomColor','--ink');
				{const e=document.querySelector('.wf-views a[aria-current="page"]');if(e&&getComputedStyle(e).backgroundColor!=='rgba(0, 0, 0, 0)')errors.push('the current view is filled, where the views row underlines it');}
				if(${JSON.stringify(pageName)}==='insights'){
					paint('#p-wsp-days .sp-bar','fill','--running');paint('#p-wsp-days .sp-cap','stroke','--failed');paint('#p-caps .tone-ok .pbar__fill','fill','--ok');
					const days=document.querySelectorAll('#p-wsp-days .sp-bar');if(days.length<2)errors.push('fewer than two days are drawn');
					if(${width}===1440){const top=(id)=>document.getElementById(id).getBoundingClientRect();const [days,plans,projects]=['p-wsp-days','p-wsp-plans','p-wsp-projects'].map(top);if(Math.abs(days.top-plans.top)>2)errors.push('the plans do not stand beside the days');if(plans.left<=days.right)errors.push('the plans and the days overlap');const under=projects.top-Math.max(days.bottom,plans.bottom);if(under<0||under>40)errors.push('By project does not stand right under the first chart');{const e=document.querySelector('#p-wsp-top .wf-stat');if(!e||getComputedStyle(e).backgroundColor!==rgb('--surface'))errors.push('the numbers at the top are not on a white box');}}
				}else if(${JSON.stringify(pageName)}==='insights-budget-split'){
					paint('#p-wsv-split .al-bar__spent','fill','--running');paint('#p-wsv-split .al-bar__floor','stroke','--attention');
					for(const cls of ['alloc','spent','floor'])if(!document.querySelector('#p-wsv-split .al-k--'+cls))errors.push('allocation key missing '+cls);
				}else{
					paint('#p-cap-hosts .cp-bar','fill','--running');paint('#p-cap-hosts .cp-slots','stroke','--ink-muted');paint('#p-cap-hosts .cp-peak','fill','--ink');
					if(!document.querySelector('#p-wsv-capacity table')||!document.querySelector('#p-cap-hosts dl'))errors.push('host summaries are absent');
					if(document.querySelectorAll('#p-cap-key .cp-key svg').length!==5)errors.push('five visual chart keys are absent');
				}
				if(document.scrollingElement.scrollWidth>${width})errors.push('page scrolls horizontally');
				return errors;
			})()`);
			ensure(failures.length === 0, failures.join("; "));
		}, false, { width, theme });
	}
	// The Flows map is Automations > Map since issue #1359: its checks are console-map-browser.mjs's.
	await run("breakdown-deep-link", docFor("insights-breakdown"), async ({ evaluate }) => {
		ensure(await evaluate(`(() => {const a=document.querySelector('#p-breakdown a[href^="/automation/triggers/"]');if(!a)return false;const u=new URL(a.href);return /^\\/automation\\/triggers\\/[1-9]\\d*$/.test(u.pathname) && !u.searchParams.has('range');})()`), "Breakdown has no link to an automation's own page");
	});
	// Issue #1361: a link to a panel of the pages before their cards lands on what took its part, brought into view.
	const spend = docFor("insights");
	await run("old-anchor", spend && { ...spend, path: `${spend.path}#p-week` }, async ({ evaluate }) => {
		ensure(await evaluate(`location.hash==='#p-wsp-today' && document.getElementById('p-wsp-today').getBoundingClientRect().top<innerHeight`), "an old anchor is left where nothing is");
	});
	// The way back from a counter Valkey lost is on every Caps card of an operator, behind its fold, and sends the window alone.
	await run("lost-counter", spend, async ({ evaluate }) => {
		await evaluate(`(() => {window.__pdActionPosts=[];const original=window.fetch;window.fetch=(url,opts)=>{if(String(url).startsWith('/api/act/')){window.__pdActionPosts.push({url:String(url),body:JSON.parse(opts.body)});return Promise.resolve({ok:false,status:409,json:async()=>({html:'<div class="confirm"><p>Browser test refusal</p><button type="button" data-close>Close</button></div>'})});}return original(url,opts);};const f=document.querySelector('#p-caps form[data-action="dollar-counter-restore"]');const d=f.closest('details');d.open=true;f.requestSubmit();})()`);
		await evaluate(paused, true);
		const posted = await evaluate(`window.__pdActionPosts.at(-1)`);
		ensure(posted?.url === "/api/act/dollar-counter-restore/preview" && ["day", "week", "month"].includes(posted.body.window) && Object.keys(posted.body).length === 1, `the lost counter's button sent ${JSON.stringify(posted)}`);
	});
	await run("allocation-forms", docFor("insights-budget-split"), async ({ t, evaluate }) => {
		ensure(await evaluate(`(() => {const form=document.querySelector('form[data-structured="priorities"]');const fields=[...form.elements].filter(e=>e.name.startsWith('weight:'));if(fields.length<2)return false;fields.forEach((e,i)=>{e.value=i===0?'3':i===1?'1':'0';});fields[0].dispatchEvent(new Event('input',{bubbles:true}));const outputs=[...form.querySelectorAll('[data-weight-share]')];return outputs.find(e=>e.dataset.weightShare===fields[0].name.slice(7))?.textContent==='about 75%'&&outputs.find(e=>e.dataset.weightShare===fields[1].name.slice(7))?.textContent==='about 25%';})()`), "Editing priority weights leaves the displayed shares stale");
		await evaluate(`(() => {const original=window.fetch;window.__pdActionPosts=[];window.fetch=(url,opts)=>{if(String(url).startsWith('/api/act/')){window.__pdActionPosts.push({url:String(url),body:JSON.parse(opts.body)});const preview=String(url).endsWith('/preview');return Promise.resolve({ok:preview,status:preview?200:409,json:async()=>preview?{ticket:'browser-test-ticket',html:'<div class="confirm"><p>Browser test preview</p><span data-expires="300000">5:00</span><button type="button" data-confirm>Confirm</button><button type="button" data-cancel>Cancel</button></div>'}:{html:'<div class="confirm"><p>Browser test refusal, nothing changed</p><button type="button" data-close>Close</button></div>'}});}return original(url,opts);};})()`);
		for (const action of ["priorities-set", "envelope-set", "allocation-revert"]) {
			const selector = `form[data-action="${action}"]`;
			ensure(await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), `Missing structured ${action} form`);
			await evaluate(`(() => {const f=document.querySelector(${JSON.stringify(selector)});const details=f.closest('details');if(details)details.open=true;f.requestSubmit();})()`);
			await evaluate(paused, true);
			const posted = await evaluate(`window.__pdActionPosts.at(-1)`);
			ensure(posted?.url === `/api/act/${action}/preview`, `${action} did not send a preview`);
			if (action === "priorities-set") ensure(Array.isArray(posted.body.projects) && posted.body.projects.length > 0 && posted.body.projects.every((p) => Number.isInteger(p.weight)) && Number.isFinite(posted.body.validDays), "Priorities fields did not become typed project weights and a duration");
			if (action === "envelope-set") ensure(posted.body.envelope && typeof posted.body.envelope.floorsUsd === "object" && typeof posted.body.envelope.defaultWeights === "object" && typeof posted.body.envelope.enabled === "boolean", "Envelope fields did not become the typed envelope object");
			if (action === "allocation-revert") ensure(Number.isInteger(posted.body.index) && posted.body.index >= 0, "Revert did not preserve the machine history index");
			ensure(await evaluate(`!document.getElementById('confirm-slot').hidden && document.querySelector('#confirm-slot [data-expires]').textContent==='5:00'`), `${action} did not open its five-minute preview`);
			await click(t, evaluate, '#confirm-slot [data-confirm]');
			await evaluate(paused, true);
			ensure(await evaluate(`window.__pdActionPosts.at(-1).body.ticket==='browser-test-ticket' && Object.keys(window.__pdActionPosts.at(-1).body).length===1`), `${action} confirm sent editable fields instead of only its ticket`);
			await click(t, evaluate, '#confirm-slot [data-close]');
		}
	});
	// The normal width run already captures every role/theme at 375px. These matched extra captures prove the
	// phone card at 390px and the desktop card at 1440px, including selected/list and allocation controls.
	if (shots) for (const doc of docs.filter((d) => d.page.startsWith("insights") && !d.file.startsWith("panels/"))) for (const width of [390, 1440]) for (const theme of ["light", "dark"]) {
		let t;
		try {
			const page = await openPage({ browser, key: `spend-shot-${doc.id}-${width}-${theme}`, url: origin + doc.path, metrics: { width, height: 1000, deviceScaleFactor: 1, mobile: width < 760 }, emulated: theme, clockMs });
			t = page.t;
			const evaluate = page.evaluate;
			const metrics = await t.send("Page.getLayoutMetrics");
			const { data } = await t.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.ceil(metrics.cssContentSize.height), scale: 1 } });
			writeFileSync(join(shots, `${doc.id}.${width}.${theme}.png`), Buffer.from(data, "base64"));
			ensure(await evaluate(`document.scrollingElement.scrollWidth<=${width}`), `${doc.id} scrolls the page at ${width}px`);
		} catch (e) {
			results.push({ run: { key: `spend-shot-${doc.id}-${width}-${theme}`, doc, label: `${width}px ${theme}` }, failures: [e.message], notes: [] });
		} finally { if (t) await t.close().catch(() => {}); }
	}
	return results;
}
