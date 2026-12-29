/** Zero touch's rendered data, styles and native interactions under the console CSP (#770).
 * This fixture server does not execute writes. Endpoint guards, exact persistence and worker admission have
 * separate integration tests; here a canned refusal proves the browser sends the reviewed form schema. */
import { PAGE_PHONE_MAX } from "../../admin/src/console/shell-geometry.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ensure = (value, message) => { if (!value) throw new Error(message); };
const ROLES = ["operator", "viewer"];
const WIDTHS = [320, 390, 800, 1024, 1440];
/** The calm page (issue #1713): its cards, and the parts that a line of it opens. */
export const ZERO_TOUCH_CARDS = Object.freeze(["ask", "score", "fix", "proj", "why"].map((name) => `p-wzc-${name}`));
export const ZERO_TOUCH_PARTS = Object.freeze(["nums", "asks", "projs", "fixed", "rules"].map((name) => `p-wzc-${name}`));
/** Opens every part at once, as each one's own address does alone, and keeps what stood in sight before it for `atRest`. */
const OPEN_ALL = `(()=>{window.__ztRest=[...document.querySelectorAll('section[data-panel][id^="p-wzc-"]')].filter(e=>e.children.length&&e.getClientRects().length).map(e=>e.id);document.querySelectorAll('.rg-part>section').forEach(e=>e.setAttribute('data-part-open',''));})()`;

/** The DOM read includes rendered text geometry, not only computed font size or element existence. */
export function zeroTouchMetrics() {
  const shown = (e) => {
    if (!e || !e.getClientRects().length || getComputedStyle(e).visibility === "hidden") return false;
    for (let parent = e.parentElement; parent; parent = parent.parentElement) if (parent.tagName === "DETAILS" && !parent.open && !parent.querySelector(":scope>summary")?.contains(e)) return false;
    return true;
  };
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
  const canvas = document.createElement("canvas").getContext("2d");
  const color = (value) => { canvas.fillStyle = "#ff00ff"; canvas.fillStyle = value.trim(); return canvas.fillStyle; };
  const token = (e, name) => color(getComputedStyle(e).getPropertyValue(`--${name}`));
  const sections = [...document.querySelectorAll('section[data-panel][id^="p-wzc-"]')].filter((e) => shown(e) && e.children.length).map((e) => ({ id: e.id, ...box(e) }));
  const stat = (label) => [...document.querySelectorAll("#p-wzc-nums .wf-stat")].find((e) => e.querySelector(":scope>span")?.textContent === label);
  const rate = stat("Touches per 10 attempts"), rateValue = rate?.querySelector(":scope>b"), spark = rate?.querySelector(".wzt-spark"), goal = spark?.querySelector(".wzt-spark__goal");
  const legends = [...document.querySelectorAll(".wzt-why>li")].filter(shown).map((e) => ({ word: e.querySelector("b")?.textContent, count: Number(e.querySelector(":scope>b")?.textContent), link: e.querySelector("a.link")?.getAttribute("href") ?? null, height: box(e)?.height, font: parseFloat(getComputedStyle(e.querySelector("b")).fontSize) }));
  const labels = [...document.querySelectorAll(".wzt-cb text")].filter(shown).map((e) => ({ value: e.textContent, ...box(e), font: parseFloat(getComputedStyle(e).fontSize), color: color(getComputedStyle(e).fill), expected: token(e, "on-tone") }));
  const bars = [...document.querySelectorAll(".wzt-cb")].filter(shown).map((e) => ({ label: e.getAttribute("aria-label"), height: box(e)?.height, rects: [...e.querySelectorAll("rect")].map((r) => ({ color: color(getComputedStyle(r).fill), expected: token(r, "tone"), width: box(r)?.width })) }));
  const meters = [...document.querySelectorAll('#p-wzc-projs [role="meter"]')].filter(shown).map((e) => ({ value: Number(e.getAttribute("aria-valuenow")), goal: e.querySelector(".wzt-goal")?.getAttribute("x1"), bed: box(e.querySelector(".pbar__bed"))?.width, fill: box(e.querySelector(".pbar__fill"))?.width, label: e.getAttribute("aria-label") }));
  const drafted = stat("Answered from a draft"), draft = drafted?.querySelector(":scope>b");
  // A project's cells beside each other, or under each other once the card stacks its rows.
  const cells = [...(document.querySelector("#p-wzc-projs .wzt-p>.wzt-row")?.children ?? [])].slice(1).map(box);
  return {
    canvas: token(document.body, "canvas"), width: innerWidth, scrollWidth: document.scrollingElement.scrollWidth, atRest: window.__ztRest ?? null, score: document.querySelector("#p-wzc-score svg[role=img]")?.getAttribute("aria-label") ?? null, fonts: document.fonts.status, font: getComputedStyle(document.body).fontFamily,
    css: [...document.styleSheets].some((s) => s.href?.endsWith("/static/console.css") && s.cssRules.length > 100), sections,
    tiles: [...document.querySelectorAll("#p-wzc-nums .wf-stat")].map((e) => color(getComputedStyle(e).backgroundColor)), surface: token(document.body, "surface"),
    rate: rateValue?.textContent, rateFont: rateValue ? parseFloat(getComputedStyle(rateValue).fontSize) : 0, rateColor: rateValue ? color(getComputedStyle(rateValue).color) : null, ink: token(document.body, "ink"), rateText: rate?.textContent,
    numbers: document.querySelector("#p-wzc-nums")?.textContent, projects: document.querySelector("#p-wzc-projs")?.textContent,
    spark: spark ? { label: spark.getAttribute("aria-label"), height: box(spark)?.height, stroke: color(getComputedStyle(spark.querySelector(".wzt-spark__l")).stroke), ink: token(spark, "ink"), goalColor: goal ? color(getComputedStyle(goal).stroke) : null, goalExpected: token(spark, "ok"), dashed: goal ? getComputedStyle(goal).strokeDasharray : "none" } : null,
    legends, labels, bars, meters, stacked: cells.length > 1 && cells.every((c, i) => i === 0 || c.top >= cells[i - 1].bottom - 1), head: shown(document.querySelector("#p-wzc-projs .wzt-row--head")),
    draft: draft ? { value: draft.textContent, text: drafted.textContent, font: parseFloat(getComputedStyle(draft).fontSize), color: color(getComputedStyle(draft).color), ...box(draft) } : null,
    groups: [...document.querySelectorAll(".wzt-qs>li")].filter(shown).length, openForms: [...document.querySelectorAll("#p-wzc-asks form[data-action]")].filter((f) => shown(f) && f.dataset.action !== "zero-touch-draft" && !f.querySelector("[name=draft]")).length,
    readyDrafts: [...document.querySelectorAll('#p-wzc-asks form[data-action="zero-touch-instruction"] [name=draft]')].filter((f) => shown(f.closest("form"))).length,
    writeControls: [...document.querySelectorAll("form[data-action]")].length, questionsText: document.querySelector("#p-wzc-asks")?.textContent,
    text: document.body.textContent, actions: [...document.querySelectorAll("#p-wzc-nums form[data-action]")].map((f) => f.dataset.action),
  };
}

/** Pure verdicts have counterexample tests and a browser-side negative control. */
export function zeroTouchProblems(m, { width, role, readOnly = false, draftAnswers = 6, readyDrafts = 1 } = {}) {
  // The page's phone rules serve up to PAGE_PHONE_MAX: beside the sidebar an 800 px window leaves the page no more.
  const out = [], stacks = width <= PAGE_PHONE_MAX;
  if (!m.css || m.fonts !== "loaded" || !/system-ui|Segoe UI|Arial/.test(m.font)) out.push("Shared stylesheet or system fonts are missing");
  if (m.scrollWidth > width + 0.5) out.push("The complete page exceeds its viewport");
  if (m.tiles?.length !== 7 || m.tiles.some((tile) => tile !== m.surface)) out.push("A number tile does not stand out from the page's ground");
  if (m.rate !== "1.8" || !m.rateText?.includes("18%, down 6 points from 24%") || !m.numbers?.includes("176 of 214") || m.rateFont < 24 || m.rateColor !== m.ink) out.push("The rate's value, denominator or primary hierarchy changed");
  if (!m.spark || !m.spark.label?.includes("31%, 30%, 28%, 24%, 23%, 21%, 19%, 18%") || m.spark.height < 50 || m.spark.stroke !== m.spark.ink || m.spark.goalColor !== m.spark.goalExpected || m.spark.dashed === "none") out.push("The rolling trend, its text equivalent or dashed goal is wrong");
  if (m.legends.length !== 6 || m.legends.map((r) => r.count).join() !== "17,5,7,5,3,1" || m.legends.some((r) => r.font < 12 || r.height < 24)) out.push("The six readable causes no longer reconcile with 38 touched runs");
  if (m.legends.some((r) => r.link === null && !(role === "viewer" && r.word === "Questions"))) out.push("A cause has no link to its fix");
  if (!m.labels.length || m.labels.some((r) => r.height < 9.5 || r.color !== r.expected)) out.push("Chart count labels are too small or use the wrong foreground");
  if (!m.bars.length || m.bars.some((b) => b.height < 20 || !b.label?.includes("full scale") || b.rects.some((r) => r.color !== r.expected))) out.push("Cause chart geometry, scale or palette changed");
  if (!m.meters.length || m.meters.some((r) => r.goal !== "12.5%" || !r.label?.includes("goal under 5") || Math.abs(r.fill / r.bed - Math.min(1, r.value / 40)) > 0.02)) out.push("Project meters lost their 40-percent scale or 5-percent goal tick");
  if (m.stacked !== stacks || m.head === stacks) out.push("The project rows are not one column on a phone and side by side above it");
  const order = [...m.sections].sort((a, b) => a.top - b.top || a.left - b.left).map((r) => r.id);
  const all = [...ZERO_TOUCH_CARDS, ...ZERO_TOUCH_PARTS];
  if (stacks && order.join() !== all.join()) out.push("Phone sections are not in the page's order, its cards first");
  if (m.sections.length !== all.length) out.push("A panel of the page is missing");
  if (m.atRest?.join() !== ZERO_TOUCH_CARDS.join()) out.push("At rest the page draws more or less than its own cards");
  if (!m.score?.includes("31%, 30%, 28%, 24%, 23%, 21%, 19%, 18%")) out.push("The page's own chart lost its weeks");
  if (role === "operator" && (m.groups !== 4 || m.openForms || m.readyDrafts !== readyDrafts)) out.push("The four question groups are not drawn with their forms folded, all but the sentence pi drafted");
  if (!m.numbers?.includes("2 runs stopped before they started") || !m.numbers?.includes("gh-2f6a") || !m.numbers?.includes("median 34m")) out.push("Stopped jobs, waiting run or wait median were lost");
  if (role === "viewer") {
    if (m.writeControls || /Test command|Rate limit scope|Package manager/.test(m.questionsText ?? "")) out.push("The viewer received question groups or write controls");
  } else if (readOnly && m.writeControls) out.push("The read-only console received write controls");
  if (!m.draft || m.draft.value !== String(draftAnswers) || m.draft.font < 24 || m.draft.height < 12 || m.draft.color !== m.ink || !m.draft.text?.includes("edited or as drafted") || !m.draft.text?.includes("each run still counts")) out.push("The visible draft-answer count, hierarchy or human-touch explanation is wrong");
  if (m.actions.some((a) => /draft|standing-answer|sandbox/.test(a))) out.push("The read-only draft count exposes an answer or sandbox action");
  return out;
}

export async function checkZeroTouchBrowser({ browser, docs, origin, openPage, clockMs, shots = null }) {
  const results = [];
  const populated = (role) => docs.find((d) => d.file === `panels/zero-touch-populated.${role}.html`);
  const run = async (name, doc, check, { width = 1440, theme = "light", noScript = false, hash = "" } = {}) => {
    const result = { run: { key: `zero-touch-browser-${name}`, doc: doc ?? { path: name, page: "zero-touch", role: "operator" }, label: "Zero touch rendered behavior" }, failures: [], notes: [] };
    results.push(result); let target;
    try {
      ensure(doc, "The required Zero touch fixture is absent");
      const page = await openPage({ browser, key: name, url: origin + doc.path + hash, metrics: { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 }, emulated: theme, clockMs, noScript });
      target = page.t; await page.evaluate("document.fonts.ready", true); await check(page);
      const errors = await page.evaluate("({csp:window.__pdCsp||[],errors:window.__pdErrors||[]})");
      ensure(!errors.csp.length && !errors.errors.length, JSON.stringify(errors));
      ensure(await page.evaluate("getComputedStyle(document.body).getPropertyValue('--canvas').trim()") === (theme === "light" ? "#edeeec" : "#000000"), "The actual rendered theme differs from its requested palette");
      if (shots && (name.startsWith("paint-") && [390, 800, 1024, 1440].includes(width) || ["readonly-keeps-reads", "native-keyboard-no-js", "native-phone-folds-no-js"].includes(name) || name.startsWith("zero-drafts-"))) {
        mkdirSync(shots, { recursive: true });
        await page.evaluate("window.scrollTo(0,0)");
        const layout = await target.send("Page.getLayoutMetrics"), box = layout.cssContentSize ?? layout.contentSize;
        ensure(box.width <= width + 1 && box.height > 0 && box.height < 30000, "The complete capture has valid bounds");
        const png = await target.send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: true, clip: { x: 0, y: 0, width: box.width, height: box.height, scale: 1 } });
        writeFileSync(join(shots, `zero-touch-${name}.png`), Buffer.from(png.data, "base64"));
        writeFileSync(join(shots, `zero-touch-${name}.probe.json`), JSON.stringify({ theme, role: doc.role, noScript, csp: errors.csp, ...await page.evaluate(`(${zeroTouchMetrics})()`) }, null, 2));
      }
    } catch (error) { result.failures.push(`${name}: ${error.message}`); }
    finally { if (target) await target.close().catch(() => {}); }
  };
  for (const role of ROLES) for (const width of WIDTHS) for (const theme of ["light", "dark"]) await run(`paint-${role}-${width}-${theme}`, populated(role), async ({ evaluate }) => {
    // Native open is deliberate: repository metrics are inside their project's disclosure, not elsewhere on the page.
    await evaluate(OPEN_ALL);
    await evaluate("document.querySelectorAll('.wzt-p').forEach(e=>e.open=true)");
    const m = await evaluate(`(${zeroTouchMetrics})()`), problems = zeroTouchProblems(m, { width, role });
    ensure(!problems.length, problems.join("; "));
  }, { width, theme });
  await run("readonly-keeps-reads", docs.find((d) => d.file === "panels/zero-touch-readonly.operator.html"), async ({ evaluate }) => {
    const m = await evaluate(`(${zeroTouchMetrics})()`);
    ensure(!m.writeControls && m.text.includes("38 of 214"), "Read-only lost reads or retained a write");
  }, { width: 800, theme: "dark" });
  for (const noScript of [false, true]) await run(`native-keyboard-${noScript ? "no-js" : "js"}`, populated("operator"), async ({ evaluate, t }) => {
    await evaluate("(()=>{const d=document.querySelector('.wzt-p');d.open=false;d.querySelector('summary').focus();})()");
    await t.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
    await t.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    ensure(await evaluate("document.querySelector('.wzt-p').open"), "Enter did not reveal the project's repository rows");
    const controls = await evaluate("(()=>{const links=[...document.querySelectorAll('a[href^=\"/runs/zero-touch?days=\"]')],f=document.querySelector('form[data-action]');return{windows:links.map(a=>a.getAttribute('href')),disabled:f&&[...f.querySelectorAll('button')].every(b=>b.matches(':disabled')),text:document.body.textContent}})()");
    ensure([7, 30, 90].every((n) => controls.windows.some((href) => href === `/runs/zero-touch?days=${n}`)), "Window links do not preserve the closed 7/30/90-day read schema");
    if (noScript) ensure(controls.disabled && controls.text.includes("Reading and navigation work without it."), "No-script writes can submit or their explanation is missing");
  }, { width: 1024, noScript, hash: "#p-wzc-projs" });
  await run("keyboard-name-preview-refusal", populated("operator"), async ({ evaluate, t }) => {
    await evaluate(`(()=>{window.__ztPosts=[];const old=window.fetch;window.fetch=(url,init)=>{if(String(url).startsWith('/api/act/')){window.__ztPosts.push({url:String(url),headers:init.headers,body:JSON.parse(init.body)});return Promise.resolve({ok:false,status:409,json:async()=>({error:'The grouping configuration changed. Preview it again.'})});}return old(url,init);};const f=[...document.querySelectorAll('form[data-action="zero-touch-name"]')].find(e=>e.closest('details').querySelector('summary').getClientRects().length);window.__ztNameForm=f;const editor=f.closest('details');editor.open=true;f.querySelector('[name=name]').value='Human browser group';f.querySelector('button').focus();})()`);
    await t.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
    await t.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await evaluate("new Promise(r=>setTimeout(r,50))", true);
    const got = await evaluate("({posts:window.__ztPosts,value:window.__ztNameForm.querySelector('[name=name]').value,href:location.href,error:window.__ztNameForm.querySelector('[data-form-error]').textContent})");
    ensure(got.posts.length === 1 && got.posts[0].url === "/api/act/zero-touch-name/preview" && got.posts[0].body.name === "Human browser group" && /^[a-f0-9]{32}$/.test(got.posts[0].body.groupId) && Object.keys(got.posts[0].headers).some((key) => key.toLowerCase() === "x-console-as"), "Keyboard preview lost its exact schema or person binding");
    ensure(got.value === "Human browser group" && !got.href.includes("Human") && got.error.includes("configuration changed"), "A refused preview lost input or exposed it in navigation");
  }, { width: 390, theme: "dark", hash: "#p-wzc-asks" });
  await run("native-phone-folds-no-js", populated("operator"), async ({ evaluate, t }) => {
    await evaluate("document.querySelector('#p-wzc-rules details.wf-fold>summary').focus()");
    await t.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
    await t.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    ensure(await evaluate("(()=>{const d=document.querySelector('#p-wzc-rules details.wf-fold'),style=getComputedStyle(d.querySelector('summary'));return d.open&&d.querySelectorAll('.wzt-cb').length===5&&d.querySelector('.wzt-cb').getBoundingClientRect().height>0&&style.outlineStyle!=='none'&&parseFloat(style.outlineWidth)>=2;})()"), "The causes by project do not open without JavaScript, or keyboard focus is invisible");
  }, { width: 390, noScript: true, hash: "#p-wzc-rules" });
  await run("native-phone-fixes-no-js", populated("operator"), async ({ evaluate }) => {
    ensure(await evaluate("document.querySelectorAll('#p-wzc-fixed .wzt-fx>li').length===3&&document.querySelector('#p-wzc-fixed .wzt-ba').getBoundingClientRect().height>0"), "The fixes' before and after are not drawn on a phone");
  }, { width: 390, noScript: true, hash: "#p-wzc-fixed" });
  await run("instruction-and-paid-group-preview-schemas", populated("operator"), async ({ evaluate }) => {
    await evaluate(`(()=>{window.__ztPosts=[];const old=window.fetch;window.fetch=(url,init)=>{if(String(url).startsWith('/api/act/')){window.__ztPosts.push({url:String(url),headers:init.headers,body:JSON.parse(init.body)});return Promise.resolve({ok:false,status:409,json:async()=>({error:'The source changed. Reload and preview it again.'})});}return old(url,init);};const f=[...document.querySelectorAll('form[data-action="zero-touch-instruction"]')].find(e=>e.querySelector('textarea[name=sentence]')&&!e.querySelector('[name=draft]'));window.__ztSentence=f.querySelector('[name=sentence]');f.closest('details').open=true;f.querySelector('[name=sentence]').value='Use the reviewed test command.';f.requestSubmit();})()`);
    await evaluate("new Promise(r=>setTimeout(r,30))", true);
    await evaluate("document.querySelector('form[data-action=\"zero-touch-group\"]').requestSubmit()");
    await evaluate("new Promise(r=>setTimeout(r,30))", true);
    const posts = await evaluate("window.__ztPosts");
    ensure(posts.length === 2 && posts[0].url === "/api/act/zero-touch-instruction/preview" && Object.keys(posts[0].body).sort().join() === "groupId,index,runId,sentence" && posts[0].body.index === 2 && posts[0].body.sentence === "Use the reviewed test command.", "Instruction preview dropped source identity, integer trigger index or exact sentence");
    ensure(posts[1].url === "/api/act/zero-touch-group/preview" && Object.keys(posts[1].body).join() === "runId" && posts[1].body.runId === "gh-ungrouped" && posts.every((p) => Object.keys(p.headers).some((key) => key.toLowerCase() === "x-console-as")), "Paid grouping did not use its reference-only, person-bound preview schema");
    ensure(await evaluate("!location.href.includes('reviewed')&&window.__ztSentence.value==='Use the reviewed test command.'"), "Refused instruction preview lost input or placed it in URL history");
  }, { hash: "#p-wzc-asks" });
  await run("exceptional-grouping-controls", docs.find((d) => d.file === "panels/zero-touch-grouping-errors.operator.html"), async ({ evaluate }) => {
    const states = await evaluate("[...document.querySelectorAll('[data-group-status]')].map(e=>({status:e.dataset.groupStatus,button:!!e.querySelector('form[data-action]'),text:e.textContent}))");
    ensure(states.length === 8 && states.every((s) => s.text.length > 25), "A grouping failure has no actionable explanation");
    ensure(states.filter((s) => !["stale", "refused", "failed"].includes(s.status)).every((s) => !s.button), "An expired, missing or overlong source offers a paid job that cannot work");
  }, { width: 390, theme: "dark" });
  await run("chart-negative-control", populated("operator"), async ({ evaluate }) => {
    await evaluate(OPEN_ALL);
    await evaluate("document.querySelectorAll('.wzt-cb text').forEach(e=>e.style.fontSize='2px')");
    const problems = zeroTouchProblems(await evaluate(`(${zeroTouchMetrics})()`), { width: 1440, role: "operator" });
    ensure(problems.includes("Chart count labels are too small or use the wrong foreground"), "The chart negative control was not detected");
  });
  await run("draft-count-negative-control", populated("operator"), async ({ evaluate }) => {
    await evaluate(OPEN_ALL);
    await evaluate("[...document.querySelectorAll('#p-wzc-nums .wf-stat')].at(-1).querySelector(':scope>b').textContent='38'");
    const problems = zeroTouchProblems(await evaluate(`(${zeroTouchMetrics})()`), { width: 1440, role: "operator" });
    ensure(problems.includes("The visible draft-answer count, hierarchy or human-touch explanation is wrong"), "A draft count copied from all touches was not detected");
  });
  for (const width of [390, 800, 1440]) await run(`zero-drafts-${width}`, docs.find((d) => d.file === "panels/zero-touch-no-drafts.viewer.html"), async ({ evaluate }) => {
    await evaluate(OPEN_ALL);
    const problems = zeroTouchProblems(await evaluate(`(${zeroTouchMetrics})()`), { width, role: "viewer", draftAnswers: 0 });
    ensure(!problems.length, problems.join("; "));
  }, { width, theme: "dark" });
  return results;
}
