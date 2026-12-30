/** #766/#772: actual application routes, live Valkey, real preview/confirm and CSP; no model or worker starts. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { openChrome } from "../../launch/chrome-pipe.mjs";
import { clickOn, loadPage, readAgain } from "./browser-input.mjs";
import { findChrome, chromeLaunchArgs } from "./console-width-check.mjs";
// The page's phone layout serves up to PAGE_PHONE_MAX beside the sidebar (#1356); a device is emulated as a phone at 760.
import { PAGE_PHONE_MAX } from "../../admin/src/console/shell-geometry.mjs";
import { startAnswererBrowserFixture, ANSWERER_BROWSER_TOKENS } from "../../admin/test/helpers/answerer-browser.mjs";
import { SECURITY_HEADERS } from "../../admin/src/console/headers.mjs";
import { checkModelsBrowser } from "./console-models-browser.mjs";

export async function checkAnswererBrowser({ chrome, shots = null, sandbox = process.env.GITHUB_ACTIONS !== "true" } = {}) {
  const work = mkdtempSync(join(tmpdir(), "pd-answerer-browser-")), children = new Set();
  let fixture, browser, tab, stage = "startup";
  try {
    mkdirSync(join(work, "app")); fixture = await startAnswererBrowserFixture(join(work, "app"));
    mkdirSync(join(work, "browser"));
    browser = await openChrome({ chrome, work: join(work, "browser"), children, env: { HOME: process.env.HOME }, extraArgs: chromeLaunchArgs({ sandbox }), resolverRules: "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", captureStderr: true });
    const product = (await browser.send("Browser.getVersion")).product;
    assert.equal(product.split("/")[1], JSON.parse(readFileSync(new URL("../chrome-for-testing.json", import.meta.url))).version, "Use the verified pinned Chrome for Testing artifact");
    tab = await browser.openTarget();
    await tab.send("Page.enable"); await tab.send("Runtime.enable"); await tab.send("Network.enable");
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__answererCsp=[];addEventListener('securitypolicyviolation',e=>window.__answererCsp.push(e.violatedDirective+':'+e.blockedURI));" });
    const evaluate = async expression => {
      const result = await tab.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    };
    const until = async expression => {
      const end = Date.now() + 10000;
      while (Date.now() < end) {
        try { if (await evaluate(`Boolean(${expression})`)) return; } catch (error) { if (!/context|navigat/.test(error.message)) throw error; }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error(`Timed out waiting for ${expression}`);
    };
    const navigate = async path => {
      const got = await loadPage({ browser, tab, server: fixture.server, url: fixture.origin + path, what: "answerer", responseOf: response => response.url.startsWith(fixture.origin + "/") });
      const headers = Object.fromEntries(Object.entries(got.headers).map(([name, value]) => [name.toLowerCase(), value]));
      assert.equal(headers["content-security-policy"], SECURITY_HEADERS["content-security-policy"]);
      await until("document.readyState==='complete'");
      await readAgain(evaluate, "document.fonts.ready.then(()=>true)");
    };
    // A draft is read on its run's page and opened on its task's, where the reply is written (#1357): the link's own address.
    const ANSWER = "#ans-1-w1";
    const draftLink = `document.querySelector('#p-chat a[href^="/tasks/"][href*="draft=open"]')`;
    const openDraft = async () => {
      await navigate(`/run?id=${encodeURIComponent(fixture.sourceRunId)}`);
      assert.ok(await evaluate(`document.querySelector('#p-chat').textContent.includes(${JSON.stringify(fixture.model.privateDraft.draft)})`), "The run page reads the retained draft");
      assert.equal(await evaluate("document.querySelectorAll('form[data-action=\"parked-answer\"]').length"), 0, "No reply is written before a person opens the draft or answers alone");
      await navigate(await evaluate(`${draftLink}.getAttribute('href')`));
      await until(`document.querySelector('${ANSWER}')`);
    };
    const navigateDropReady = async () => {
      // An initial live panel can replace an enabled button between native mouse press and release. Gate that
      // request until the HTTP node is retained, then prove the real replacement was applied before clicking.
      await tab.send("Fetch.enable", { patterns: [{ urlPattern: `${fixture.origin}/api/events*`, requestStage: "Request" }] });
      const initial = browser.event(m => m.sessionId === tab.sessionId && m.method === "Fetch.requestPaused" && new URL(m.params.request.url).origin === fixture.origin && new URL(m.params.request.url).pathname === "/api/events", "initial answer-draft live request", 10000);
      initial.catch(() => {});
      try {
        await navigate(`/run?id=${encodeURIComponent(fixture.sourceRunId)}`);
        const request = await initial;
        await evaluate("window.__answererInitialDrop=document.querySelector('form[data-action=\"answer-draft-drop\"] button[type=\"submit\"]')");
        assert.equal(await evaluate("!!window.__answererInitialDrop&&!window.__answererInitialDrop.matches(':disabled')"), true, "The HTTP-rendered drop control is armed before its initial live panel");
        await tab.send("Fetch.continueRequest", { requestId: request.params.requestId });
        await until("!window.__answererInitialDrop.isConnected&&document.querySelector('form[data-action=\"answer-draft-drop\"] button[type=\"submit\"]')&&!document.querySelector('form[data-action=\"answer-draft-drop\"] button[type=\"submit\"]').matches(':disabled')");
      } finally {
        await tab.send("Fetch.disable");
      }
    };
    const click = selector => clickOn({ tab, evaluate, selector });
    const type = async (selector, text) => { await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.select();})()`); await tab.send("Input.insertText", { text }); };
    const login = async role => {
      await tab.send("Network.clearBrowserCookies"); await navigate("/login");
      await until("document.querySelector('#login-form')&&!document.querySelector('#login-form').hidden");
      await evaluate("document.querySelector('#login-form').closest('details').open=true"); // folded under the code's form (issue #1362)
      await type("#token", ANSWERER_BROWSER_TOKENS[role]); await click("#login-form button");
      await until("location.pathname==='/'");
    };
    const capture = async name => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true }); await evaluate("window.scrollTo(0,0)");
      const metrics = await tab.send("Page.getLayoutMetrics"), rect = metrics.cssContentSize ?? metrics.contentSize;
      const result = await tab.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: rect.width, height: rect.height, scale: 1 } }, 60000);
      writeFileSync(join(shots, `${name}.png`), Buffer.from(result.data, "base64"));
    };
    // Issue #1706: the list (/parked, and over the board) has each question as a line beside the one that is open, with its draft. The
    // question's task has how that draft was decided and from what, and /parked/rules the rules, their numbers and the standing answers.
    const TASK = `/tasks?open=${encodeURIComponent("github:acme/web#512")}#task-open`;
    /** The same task's own page, where the open request leads, and with its draft in the answer. */
    const TASK_PAGE = `/tasks/${encodeURIComponent("github:acme/web#512")}`;
    const DRAFT_OPEN = `${TASK_PAGE}?draft=open`;
    const checkPaint = async ({ role, width, theme }) => {
      const result = await evaluate(`(()=>{const style=getComputedStyle(document.body);return{width:document.scrollingElement.scrollWidth,canvas:style.getPropertyValue('--canvas').trim(),fonts:document.fonts.status,font:style.fontFamily,css:[...document.styleSheets].some(s=>s.href?.endsWith('/static/console.css')&&s.cssRules.length>100),heads:[...document.querySelectorAll('h2, h3')].map(e=>e.textContent),actions:[...document.querySelectorAll('form[data-action]')].map(e=>e.dataset.action),text:document.body.textContent,csp:window.__answererCsp};})()`);
      const past = result.width <= width + 1 ? [] : await evaluate(`[...document.querySelectorAll('main *,.wf-panel *')].filter(e=>e.getClientRects().length&&e.getBoundingClientRect().right>${width}+1).slice(-6).map(e=>e.tagName+'.'+(e.getAttribute('class')??'')+' in .'+(e.parentElement.getAttribute('class')??'')+': '+e.textContent.slice(0,50))`);
      assert.ok(result.width <= width + 1, `${role} ${theme} ${width}: overflow to ${result.width}: ${JSON.stringify(past)}`);
      assert.equal(result.canvas, theme === "light" ? "#edeeec" : "#000000");
      assert.equal(result.fonts, "loaded"); assert.match(result.font, /system-ui|Arial|Segoe UI/); assert.equal(result.css, true); assert.deepEqual(result.csp, []);
      // An operator reads the draft in the one request that is open, where it is sent from (issue #1706); no list holds it, and no other role is sent it.
      const outside = await evaluate("(()=>{const c=document.body.cloneNode(true);if("+(role === "operator")+")c.querySelectorAll('article.rq').forEach(e=>e.remove());return c.textContent})()");
      assert.ok(!result.text.includes(fixture.model.privateDraft.question) && !outside.includes(fixture.model.privateDraft.draft), "No page holds the question's bytes, and none a draft outside the open request");
      if (role !== "operator") {
        for (const forbidden of ["CONTRIBUTING", "convention", "confidence", "example/drafter", "category-disallowed"]) assert.ok(!result.text.includes(forbidden), `${role} received ${forbidden}`);
        assert.equal(result.actions.length, 0);
      }
      return result;
    };
    /** The address of the question a rule passed on, in the list. */
    let passed = null;
    const checkList = async ({ role, width, theme }) => {
      const result = await checkPaint({ role, width, theme });
      const list = await evaluate(`(()=>{const shown=e=>e.getClientRects().length>0,panel=document.querySelector('#p-wtc-you .nq'),box=panel.getBoundingClientRect(),main=panel.closest('main'),pad=getComputedStyle(main),row=[...panel.querySelectorAll('.qi')].find(e=>e.textContent.includes('web#512')),open=panel.querySelector('article.rq'),edge=open.getBoundingClientRect();return{on:row.getAttribute('aria-current'),says:row.textContent,open:open.innerText,task:open.querySelector('.rq-all').getAttribute('href'),fill:box.width/(main.clientWidth-parseFloat(pad.paddingLeft)-parseFloat(pad.paddingRight)),ways:[...open.querySelectorAll('a.btn')].filter(shown).map(a=>[a.textContent,a.getAttribute('href')]),clamped:[...open.querySelectorAll('.ny__q p')].some(e=>getComputedStyle(e).webkitLineClamp!=='none'&&getComputedStyle(e).display!=='block'),cut:[...open.querySelectorAll('.btn')].filter(shown).filter(e=>{const r=e.getBoundingClientRect();return r.left<edge.left-0.5||r.right>edge.right+0.5}).length,passed:[...panel.querySelectorAll('.qi')].find(e=>e.textContent.includes('api#131')).getAttribute('href')};})()`);
      assert.ok(list.fill >= 0.99, "The list fills its column, whoever reads it");
      assert.equal(list.on, "true", "The question that waits longest is the one that is open");
      assert.ok(list.says.includes("answer drafted"), `${role}: its line says that an answer is drafted: ${list.says}`);
      assert.ok(list.open.includes(role === "operator" ? "Drafted for you" : "A draft is ready"), list.open);
      assert.equal(list.task, TASK_PAGE, `${role}: the open request leads to its task`);
      assert.deepEqual(list.ways, role === "operator" ? [["Open the draft", DRAFT_OPEN], ["Answer myself", `${TASK_PAGE}?draft=own`], ["Don't draft these", "/parked/rules?rule=known-conventions#narrow-known-conventions-convention"]] : []);
      assert.equal(list.cut, 0, `${role} ${theme} ${width}: every button of the open request is inside it`);
      assert.equal(list.clamped, false, "The draft is read whole before it is sent");
      passed = list.passed;
      return result;
    };
    const checkTask = async ({ role, width, theme }) => {
      const result = await checkPaint({ role, width, theme });
      if (role !== "operator") { assert.match(result.text, /A draft is ready[.\s]*An operator reads and sends it\./); return result; }
      await evaluate("document.querySelectorAll('#p-wkc-rest details').forEach(e=>{e.open=true})");
      const drawn = await evaluate(`(()=>{const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden',inside=e=>{const r=e.getBoundingClientRect();return r.left>=-0.5&&r.right<=innerWidth+0.5},rest=document.querySelector('#p-wkc-rest');return{text:document.querySelector('#p-wkc-ask').innerText+rest.innerText,probs:[...rest.querySelectorAll('tbody tr')].filter(visible).map(r=>({name:r.cells[1].textContent,p:r.cells[2].textContent,selected:!!r.cells[0].querySelector('svg'),weight:Number(getComputedStyle(r.cells[1].firstElementChild??r.cells[1]).fontWeight)})),acts:[...document.querySelectorAll('#p-wkc-ask .btn')].filter(visible).map(e=>({label:e.textContent,inside:inside(e)}))};})()`);
      assert.ok(drawn.text.includes("convention, 0.86, and answerable from its sources, 0.91"), "Both decisions are read at every width");
      assert.deepEqual(drawn.probs.map(({ name, p }) => [name, p]), Object.entries(fixture.model.rows[0].probabilities).map(([name, p]) => [name, p.toFixed(2)]), "Every recorded category has its visible label and probability");
      assert.ok(drawn.text.includes("yes 0.91, no 0.09"), "So has the binary option");
      assert.deepEqual(drawn.probs.filter((p) => p.selected).map((p) => p.name), ["convention"], "The chosen class alone is marked");
      assert.ok(drawn.probs[0].weight > drawn.probs[1].weight, "Selected and remaining choices read apart");
      for (const source of fixture.model.privateDraft.sources) assert.ok(drawn.text.includes(source.name), `its source ${source.name}`);
      for (const label of ["Open the draft", "Answer myself", "Drop the draft", "Don't draft these"]) assert.ok(drawn.acts.some((a) => a.label === label && a.inside), `${label} is on the screen at ${width}: ${JSON.stringify(drawn.acts)}`);
      return result;
    };
    const checkRules = async ({ width, theme }) => {
      const result = await checkPaint({ role: "operator", width, theme });
      for (const section of ["When pi asks something you decided before", "What it may draft", "Your standing answers"]) assert.ok(result.heads.some(head => head.includes(section)), section);
      return result;
    };
    const widths = [320, 375, 390, 760, 761, 800, 1024, 1181, 1280, 1440];
    const paints = [];
    for (const role of ["operator", "viewer", "agent"]) {
      await login(role);
      for (const theme of ["light", "dark"]) for (const width of widths) {
        stage = `paint ${role} ${theme} ${width}`;
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
        await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
        await navigate("/parked"); paints.push(await checkList({ role, width, theme }));
        if ([390, 800, 1280, 1440].includes(width)) await capture(`answerer-${role}-${theme}-${width}`);
        await navigate(TASK); paints.push(await checkPaint({ role, width, theme }));
        await navigate(TASK_PAGE); paints.push(await checkTask({ role, width, theme }));
        if ([390, 1440].includes(width)) await capture(`answerer-task-${role}-${theme}-${width}`);
        if (role === "operator") {
          await navigate(passed);
          assert.ok(await evaluate("document.querySelector('#p-wtc-you article.rq').innerText.includes('Not answered for you')"), "The question a rule passed on says so");
          await navigate("/parked/rules"); paints.push(await checkRules({ width, theme }));
        }
      }
      if (role !== "operator") {
        stage = `${role} private run and rule routes`;
        await navigate(`/run?id=${encodeURIComponent(fixture.sourceRunId)}`);
        assert.ok(await evaluate(`![${JSON.stringify(fixture.model.privateDraft.question)},${JSON.stringify(fixture.model.privateDraft.draft)},'CONTRIBUTING','0.86','example/drafter'].some(x=>document.body.textContent.includes(x))`));
        assert.equal(await evaluate("document.querySelectorAll('form[data-action]').length"), 0);
        await navigate("/parked/rules"); assert.ok(!await evaluate("document.body.textContent.includes('known-conventions')"));
        stage = `${role} direct person-action refusal`;
        const refused = await evaluate(`fetch('/api/act/standing-answer-add/preview',{method:'POST',headers:{'content-type':'application/json','x-console-as':${JSON.stringify(`${role}.${role}`)}},body:JSON.stringify({title:'Synthetic',text:'Synthetic standing answer',projects:['web'],repo:'github:acme/web'})}).then(async r=>({status:r.status,body:await r.json()}))`);
        assert.equal(refused.status, 403); assert.ok(!JSON.stringify(refused.body).includes("Synthetic standing answer"));
      }
    }
    stage = "an agent previews and applies a real narrowing write but cannot take its wider inverse";
    const api = (action, phase, body, actor) => evaluate(`fetch('/api/act/'+${JSON.stringify(action)}+'/'+${JSON.stringify(phase)},{method:'POST',headers:{'content-type':'application/json','x-console-as':${JSON.stringify(actor)}},body:JSON.stringify(${JSON.stringify(body)})}).then(async r=>({status:r.status,body:await r.json()}))`);
    const pausePreview = await api("fleet-pause", "preview", {}, "agent.agent");
    assert.equal(pausePreview.status, 200); assert.equal(pausePreview.body.agent.mode, "unattended");
    assert.equal(await fixture.queue.isPaused(), false, "An agent preview leaves the real queue running");
    const pauseApplied = await api("fleet-pause", "confirm", { ticket: pausePreview.body.ticket }, "agent.agent");
    assert.equal(pauseApplied.status, 200); assert.equal(await fixture.queue.isPaused(), true);
    assert.equal((await fixture.agentWrites()).count, 1, "The local audit counts the actual agent applied receipt");
    assert.equal((await api("fleet-pause", "confirm", { ticket: pausePreview.body.ticket }, "agent.agent")).status, 409, "A browser cannot replay a used agent ticket");
    assert.equal((await api("fleet-resume", "preview", {}, "agent.agent")).status, 403, "The current inverse policy requires a person");
    await login("operator");
    const resumePreview = await api("fleet-resume", "preview", {}, "ops.operator");
    assert.equal(resumePreview.status, 200); assert.equal(resumePreview.body.agent.mode, "confirm");
    assert.equal((await api("fleet-resume", "confirm", { ticket: resumePreview.body.ticket }, "ops.operator")).status, 200);
    assert.equal(await fixture.queue.isPaused(), false);
    stage = "shared styling negative control"; await navigate("/parked");
    await evaluate("document.querySelector('link[href=\"/static/console.css\"]').disabled=true");
    await assert.rejects(checkPaint({ role: "operator", width: 1440, theme: "dark" }), /AssertionError|Expected|overflow/);
    stage = "production CSP negative control"; await navigate("/parked");
    await evaluate("window.__inlineRan=false;const probe=document.createElement('script');probe.textContent='window.__inlineRan=true';document.head.appendChild(probe)");
    await until("window.__answererCsp.some(x=>x.startsWith('script-src')&&x.endsWith(':inline'))");
    assert.equal(await evaluate("window.__inlineRan"), false);
    stage = "full-page run, rule, count and filtered-audit evidence";
    for (const theme of ["light", "dark"]) for (const width of [390, 1440]) {
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      for (const [name, path] of [["answerer-run-draft", `/run?id=${encodeURIComponent(fixture.sourceRunId)}`], ["answerer-helper-run", `/run?id=${encodeURIComponent(fixture.model.rows[0].draftRunId === "gh-a07c" ? "answer-draft-browser-0" : fixture.model.rows[0].draftRunId)}`], ["answerer-rules", "/parked/rules"], ["agent-writes-overview", "/"], ["agent-writes-audit", "/settings/audit?role=agent&action=write-applied"]]) {
        await navigate(path);
        if (name === "answerer-helper-run") {
          assert.ok(await evaluate(`document.body.textContent.includes(${JSON.stringify(fixture.model.privateDraft.question)})&&document.body.textContent.includes(${JSON.stringify(fixture.model.privateDraft.draft)})`));
          assert.equal(await evaluate("document.querySelectorAll('form[data-action=\"parked-answer\"]').length"), 0, "The helper never offers to send a reply");
        }
        assert.ok(await evaluate(`document.scrollingElement.scrollWidth<=${width}+1`), `${name} ${theme} ${width}: complete page fits its viewport`);
        await capture(`${name}-${theme}-${width}`);
      }
    }
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    stage = "live edited answer and separate standing adoption";
    await openDraft();
    assert.equal(await evaluate(`document.querySelector('${ANSWER}').value`), fixture.model.privateDraft.draft);
    stage = "a checkbox alone holds a live panel even after focus leaves";
    await click("[data-keep-standing]"); await click("h1"); await fixture.refresh(61000);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(await evaluate("document.querySelector('[data-keep-standing]').checked"), true, "The checkbox alone is dirty even when its string value is unchanged");
    const edited = "Use the reviewed npm test command. <script>synthetic text</script>";
    await type(ANSWER, edited);
    await fixture.refresh(); await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(await evaluate(`({text:document.querySelector('${ANSWER}').value,keep:document.querySelector('[data-keep-standing]').checked})`), { text: edited, keep: true });
    const countBefore = await fixture.queue.getJobCountByTypes("waiting");
    await evaluate("document.querySelector('form[data-action=\"parked-answer\"] button[type=\"submit\"]').focus()");
    for (const type of ["keyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r", unmodifiedText: "\r" } : {}) });
    await until("document.querySelector('[data-confirm]')&&!document.querySelector('[data-confirm]').disabled");
    assert.equal(await fixture.queue.getJobCountByTypes("waiting"), countBefore, "Preview sends no reply");
    assert.ok(await evaluate("document.querySelector('#confirm-slot').textContent.includes('Use the reviewed npm test command.')"));
    await fixture.refresh(); await click("[data-cancel]");
    assert.equal(await evaluate(`document.querySelector('${ANSWER}').value`), edited, "Cancel preserves the person's edit");
    await click('form[data-action="parked-answer"] button[type="submit"]');
    await until("document.querySelector('[data-confirm]')&&!document.querySelector('[data-confirm]').disabled"); await click("[data-confirm]");
    try { await until("document.querySelector('[data-standing-adoption]').open&&document.activeElement?.name==='title'"); }
    catch (error) {
      await capture("answerer-send-adoption-failure");
      const problem = await evaluate("({path:location.pathname,adoptionOpen:document.querySelector('[data-standing-adoption]')?.open,active:document.activeElement?.name,slotTitle:document.querySelector('[data-slot-title]')?.textContent,slotMessage:document.querySelector('[data-slot-message]')?.textContent,slotRefusal:document.querySelector('#confirm-slot .confirm__refusal')?.textContent,fieldsetDisabled:document.querySelector('[data-standing-adoption] fieldset')?.disabled})");
      throw new Error(error.message + ': ' + JSON.stringify(problem));
    }
    const queued = await fixture.queue.getJobs(["waiting"], 0, -1);
    const reply = queued.find(job => job.data.console?.draftSourceRunId === fixture.sourceRunId);
    assert.ok(reply, "The actual confirm queued a reply with its validated provenance");
    assert.equal(reply.data.console.by, "ops"); assert.equal(reply.data.trigger.comment.body, edited);
    assert.equal(fixture.document().standingAnswers.length, 1, "Ticking adoption did not save standing policy");
    await type('[data-standing-adoption] [name="title"]', "Reviewed browser answer");
    await click('[data-standing-adoption] button[type="submit"]'); await until("document.querySelector('[data-confirm]')&&!document.querySelector('[data-confirm]').disabled");
    assert.equal(fixture.document().standingAnswers.length, 1);
    await capture("standing-answer-preview"); await click("[data-confirm]");
    await until("document.readyState==='complete'&&!document.querySelector('[data-standing-adoption][open]')");
    assert.equal(fixture.document().standingAnswers.length, 2); assert.equal(fixture.document().standingAnswers[1].text, edited);
    stage = "no JavaScript rules and native controls";
    await tab.send("Emulation.setScriptExecutionDisabled", { value: true }); await navigate("/parked/rules");
    assert.equal(await evaluate("[...document.querySelectorAll('[data-answerer-control]')].every(e=>e.disabled)"), true);
    assert.ok(await evaluate("document.body.textContent.includes('Reading and navigation work without JavaScript')")); await capture("answerer-rules-no-javascript");
    await navigate(`/run?id=${encodeURIComponent(fixture.sourceRunId)}`);
    assert.equal(await evaluate("document.querySelectorAll('form[data-action=\"parked-answer\"]').length"), 0, "A question whose reply is in line offers no second one");
    await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
    stage = "final receipt and metadata checks";
    const state = await fixture.store.readMeta(fixture.sourceRunId);
    assert.equal(state.status, "sent"); assert.equal(state.disposition, "edited");
    assert.equal(await fixture.store.privateDraft(fixture.sourceRunId), null);
    assert.ok(!fixture.logs.some(line => line.includes(edited)));
    await fixture.close(); fixture = null;
    mkdirSync(join(work, "drop-app")); fixture = await startAnswererBrowserFixture(join(work, "drop-app"));
    await login("operator");
    stage = "no JavaScript also disables dropping a retained draft";
    await tab.send("Emulation.setScriptExecutionDisabled", { value: true }); await navigate(`/run?id=${encodeURIComponent(fixture.sourceRunId)}`);
    assert.equal(await evaluate(`document.querySelector('form[data-action="answer-draft-drop"] button[type="submit"]').disabled`), true);
    await openDraft();
    assert.equal(await evaluate("document.querySelector('form[data-action=\"parked-answer\"] button[type=\"submit\"]').disabled"), true, "No-script answers cannot submit text through a fallback GET");
    await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
    stage = "stale drop confirmation refuses before changing the retained draft";
    await navigateDropReady();
    await click('form[data-action="answer-draft-drop"] button[type="submit"]');
    await until("document.querySelector('[data-confirm]')&&!document.querySelector('[data-confirm]').disabled");
    const originalDocument = fixture.document();
    fixture.saveDocument({ ...originalDocument, answerRules: originalDocument.answerRules.map(rule => ({ ...rule, categories: ["how-to"] })) });
    await fixture.refresh();
    await click("[data-confirm]");
    await until("document.querySelector('#confirm-slot').textContent.includes('changed')");
    assert.equal((await fixture.store.readMeta(fixture.sourceRunId)).status, "drafted");
    await navigate(`/run?id=${encodeURIComponent(fixture.sourceRunId)}`);
    assert.equal((await fixture.service.read({ role: "operator", runId: fixture.sourceRunId })).privateDraftProblem, "config-changed");
    await until("document.body.textContent.includes('This draft cannot be offered')");
    assert.equal(await evaluate("document.querySelector('#run-answer-w1').value"), "");
    await capture("answerer-stale-rule");
    fixture.saveDocument(originalDocument);
    await fixture.refresh();
    stage = "dropping the exact retained draft leaves the parked question and queue unchanged";
    await navigateDropReady();
    const dropCount = await fixture.queue.getJobCountByTypes("waiting");
    await click('form[data-action="answer-draft-drop"] button[type="submit"]');
    await until("document.querySelector('[data-confirm]')&&!document.querySelector('[data-confirm]').disabled");
    await click("[data-confirm]");
    const dropEnd = Date.now() + 5000;
    while ((await fixture.store.readMeta(fixture.sourceRunId))?.status !== "dropped" && Date.now() < dropEnd) await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal((await fixture.store.readMeta(fixture.sourceRunId)).status, "dropped", "The actual confirmation dropped the retained body");
    await fixture.refresh(16000);
    await until("document.readyState==='complete'&&document.querySelector('#run-answer-w1')&&!document.querySelector('[name=draftRunId]')");
    assert.equal((await fixture.store.readMeta(fixture.sourceRunId)).status, "dropped");
    assert.equal(await fixture.store.privateDraft(fixture.sourceRunId), null);
    assert.equal(await fixture.queue.getJobCountByTypes("waiting"), dropCount);
    await capture("answerer-dropped");
    stage = "unavailable answerer evidence remains an explicit failure";
    fixture.state.unavailable = true; await navigate("/parked");
    assert.ok(await evaluate("document.body.textContent.includes('Answer-rule results could not be read')"));
    assert.equal(await evaluate("document.querySelector('#p-wtc-you').textContent.includes('Drafted for you')"), false, "Nothing is said of a draft nobody could read");
    await navigate("/parked/rules"); assert.ok(await evaluate("/answer-rule results could not be read/i.test(document.body.textContent)")); await navigate("/parked");
    await capture("answerer-unavailable"); fixture.state.unavailable = false;
    await fixture.close(); fixture = null;
    mkdirSync(join(work, "readonly-app")); fixture = await startAnswererBrowserFixture(join(work, "readonly-app"), { readOnly: true });
    await login("operator"); stage = "read-only keeps facts and refuses all writes"; await navigate("/parked");
    assert.equal(await evaluate("document.querySelectorAll('form[data-action]').length"), 0);
    await navigate(TASK);
    assert.ok(await evaluate("document.body.textContent.includes('docs/CONTRIBUTING.md')"));
    assert.equal(await evaluate("document.querySelectorAll('form[data-action]').length"), 0);
    await capture("answerer-readonly");
    await fixture.close(); fixture = null;
    mkdirSync(join(work, "long-app")); fixture = await startAnswererBrowserFixture(join(work, "long-app"), { longNames: true });
    await login("operator");
    const longPaints = [];
    let longRulePaints = 0;
    // The smallest element `selector` matches that holds `text` whole: its lines, the card about it, and whether a box between them cuts it.
    const labelsIn = (selector, card, text) => evaluate(`(()=>{const box=r=>({left:r.left,right:r.right}),all=[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e=>e.textContent.includes(${JSON.stringify(text)})&&e.getClientRects().length),target=all.at(-1);if(!target)throw Error('missing label '+${JSON.stringify(text.slice(0, 40))});const around=target.closest(${JSON.stringify(card)}),range=document.createRange();range.selectNodeContents(target);return{text:target.textContent,card:box(around.getBoundingClientRect()),lines:[...range.getClientRects()].map(box),hidden:[...function*(node){for(;node&&node!==around;node=node.parentElement)yield node}(target)].some(n=>{const style=getComputedStyle(n);return ['hidden','clip'].includes(style.overflowX)||style.textOverflow==='ellipsis'})}})()`);
    const held = (labels, what) => {
      for (const label of labels) {
        assert.equal(label.hidden, false, `${what}: long labels are wrapped rather than clipped or ellipsized`);
        assert.ok(label.lines.length > 0 && label.lines.every(line => line.left >= label.card.left - 0.5 && line.right <= label.card.right + 0.5), `${what}: every rendered text line stays inside its card`);
      }
    };
    for (const theme of ["light", "dark"]) for (const width of widths) {
      stage = `long label paint ${theme} ${width}`;
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await navigate("/parked"); await checkList({ role: "operator", width, theme });
      const drafter = await labelsIn("#p-wtc-you article.rq .code", "article.rq", fixture.model.rows[0].draftRunId === "gh-a07c" ? "answer-draft-browser-0" : fixture.model.rows[0].draftRunId);
      held([drafter], "the run that wrote the draft, in the open request");
      await navigate(TASK_PAGE); await checkTask({ role: "operator", width, theme });
      const sources = [];
      for (const source of fixture.model.privateDraft.sources) sources.push(await labelsIn("#p-wkc-ask article.rq *", "article.rq", source.name));
      held(sources, "every source of the draft");
      assert.equal(await evaluate("[...document.querySelectorAll('#p-wkc-ask a')].find(e=>e.textContent==='Open the draft').getAttribute('href')"), DRAFT_OPEN, "The way to the draft opens it on its task's own page");
      longPaints.push({ width, theme });
      if ([375, 800, 1440].includes(width)) await capture(`answerer-long-${theme}-${width}`);
      if (shots && width === 375) {
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 600, deviceScaleFactor: 1, mobile: true });
        await evaluate("document.querySelector('#p-wkc-ask article.rq').scrollIntoView({block:'start'})");
        const shot = await tab.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(shots, `answerer-long-${theme}-375-drafted.png`), Buffer.from(shot.data, "base64"));
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: true });
      }
      if ([375, 800, 1440].includes(width)) {
        await evaluate("document.activeElement?.blur();window.scrollTo(0,0)");
        const draft = "document.activeElement?.textContent==='Open the draft'&&!!document.activeElement.closest('#p-wkc-ask')";
        for (let tabCount = 0; tabCount < 60 && !await evaluate(draft); tabCount++) {
          for (const type of ["keyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
        }
        assert.equal(await evaluate(draft), true, "The way to the draft stays reachable by Tab");
        for (const type of ["keyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r", unmodifiedText: "\r" } : {}) });
        await until(`location.pathname+location.search===${JSON.stringify(DRAFT_OPEN)}&&document.querySelector('${ANSWER}')`);
        assert.equal(await evaluate(`document.querySelector('${ANSWER}').value`), fixture.model.privateDraft.draft, "Keyboard activation fills the answer with this exact source's retained draft");
        await navigate(`/run?id=${encodeURIComponent(fixture.sourceRunId)}`);
        await until(draftLink);
        assert.ok(await evaluate(`document.querySelector('#p-chat').textContent.includes(${JSON.stringify(fixture.model.privateDraft.draft)})`), "The asking run's own page draws the same draft");
        assert.equal(await evaluate("document.querySelector('form[data-action=\"answer-draft-drop\"] [name=runId]').value"), fixture.sourceRunId);
        // The whole id in its request card on the run's page, and under The rest of it on its task's, whose draft is open with its exact source.
        const idLines = where => evaluate(`(()=>{const card=document.querySelector('${where}'),box=card.getBoundingClientRect(),named=[...card.querySelectorAll('*')].filter(e=>e.children.length===0&&e.getClientRects().length&&e.textContent===${JSON.stringify(fixture.sourceRunId)});return{width:document.scrollingElement.scrollWidth,named:named.map(e=>{const range=document.createRange();range.selectNodeContents(e);return [...range.getClientRects()].every(r=>r.width===0||r.left>=box.left-0.5&&r.right<=box.right+0.5)})}})()`);
        const onRun = await idLines("#p-chat .wf-card");
        assert.ok(onRun.width <= width + 1, "The destination run page also fits its viewport");
        assert.ok(onRun.named.length > 0 && onRun.named.every(Boolean), "The run page keeps every line of the asking run's id inside its request card");
        await capture(`answerer-long-run-${theme}-${width}`);
        await openDraft();
        await evaluate("document.querySelectorAll('#p-wkc-rest details').forEach(e=>{e.open=true})");
        const onTask = await idLines("#p-wkc-rest > *");
        assert.ok(onTask.width <= width + 1, "The task page with the draft open fits its viewport");
        assert.ok(onTask.named.length > 0 && onTask.named.every(Boolean), "The task page keeps every line of the asking run's id inside The rest of it");
        assert.equal(await evaluate("document.querySelector('form[data-action=\"parked-answer\"] [name=jobId]').value"), fixture.sourceRunId);
        assert.equal(await evaluate(`document.querySelector('${ANSWER}').value`), fixture.model.privateDraft.draft, "The opened draft is this exact source's");
        await capture(`answerer-long-task-${theme}-${width}`);
      }
      if ([375, 761, 800, 1024, 1440].includes(width)) {
        await navigate("/parked/rules");
        const standingTitle = await evaluate(`(()=>{const title=[...document.querySelectorAll('#p-warc-own .cl a>span')].find(e=>e.firstChild.nodeValue===${JSON.stringify(fixture.model.standing[0].title)}),card=title.closest('.wf-card'),range=document.createRange();range.selectNodeContents(title.firstChild);return{width:document.scrollingElement.scrollWidth,text:title.firstChild.nodeValue,card:{left:card.getBoundingClientRect().left,right:card.getBoundingClientRect().right},lines:[...range.getClientRects()].map(r=>({left:r.left,right:r.right})),hidden:[...function*(node){for(;node&&node!==card;node=node.parentElement)yield node}(title)].some(n=>{const style=getComputedStyle(n);return ['hidden','clip'].includes(style.overflowX)||style.textOverflow==='ellipsis'})}})()`);
        assert.ok(standingTitle.width <= width + 1); assert.equal(standingTitle.text, fixture.model.standing[0].title);
        assert.equal(standingTitle.hidden, false); assert.ok(standingTitle.lines.length > 0 && standingTitle.lines.every(line=>line.left>=standingTitle.card.left-0.5&&line.right<=standingTitle.card.right+0.5), "The rule page preserves every standing-title byte in visible wrapped lines at phone, intermediate and desktop widths");
        if (width <= 800) assert.ok(standingTitle.lines.length > 1, "A standing title wider than the rule card actually wraps");
        longRulePaints++; await capture(`answerer-long-rules-${theme}-${width}`);
      }
    }
    for (const role of ["viewer", "agent"]) {
      await login(role);
      for (const theme of ["light", "dark"]) for (const width of [375, 800, 1440]) {
        stage = `long public label ${role} ${theme} ${width}`;
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
        await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
        await navigate("/parked"); await checkList({ role, width, theme });
        const publicBody = [await evaluate("document.body.textContent")];
        await navigate(TASK_PAGE); await checkTask({ role, width, theme });
        publicBody.push(await evaluate("document.body.textContent"));
        for (const body of publicBody) for (const text of [fixture.model.privateDraft.question,fixture.model.privateDraft.draft,...fixture.model.privateDraft.sources.map(s=>s.name)]) assert.ok(!body.includes(text), "Public role never receives the private source or standing label");
        await navigate("/parked");
        longPaints.push({ role, width, theme }); await capture(`answerer-long-${role}-${theme}-${width}`);
      }
    }
    return { paints: paints.length, longPaints: longPaints.length, longRulePaints, interactions: "real confirmed reply, edited provenance, separate standing adoption, live draft preservation, person-role refusals and native no-script reads" };
  } catch (error) { error.stack = `Answerer browser (${stage}): ${error.stack}`; throw error; }
  finally {
    if (tab) await tab.close().catch(() => {});
    if (browser) { await browser.close(); browser.removeSingleton(); }
    for (const child of children) child.kill("SIGKILL");
    await fixture?.close(); rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = findChrome(); const chrome = typeof found === "string" ? found : found?.path;
  const shotsAt = process.argv.indexOf("--shots");
  const shots = shotsAt >= 0 ? process.argv[shotsAt + 1] : null;
  // Both siblings exercise person-only transitions under the production role/session/CSP guards.
  // Keeping them in this required browser entry point makes a new Models regression fail the same CI context.
  (async () => ({ answerer: await checkAnswererBrowser({ chrome, shots }), models: await checkModelsBrowser({ chrome, shots }) }))().then(result => console.log(JSON.stringify(result)), error => { console.error(error.stack); process.exitCode = 1; });
}
