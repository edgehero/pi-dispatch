/** #774: real console/CSP/session/action interactions, with an injected host executor and zero paid work. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { openChrome } from "../../launch/chrome-pipe.mjs";
import { clickOn, loadPage, readAgain } from "./browser-input.mjs";
import { findChrome, chromeLaunchArgs, measureSource, widthVerdict, EDGE_SLACK } from "./console-width-check.mjs";
import { startSetupBrowserFixture, SETUP_BROWSER_TOKENS } from "../../admin/test/helpers/setup-browser.mjs";
import { SECURITY_HEADERS } from "../../admin/src/console/headers.mjs";

export async function checkSetupBrowser({ chrome, shots = null, sandbox = process.env.GITHUB_ACTIONS !== "true" } = {}) {
  const work = mkdtempSync(join(tmpdir(), "pd-setup-browser-")), children = new Set();
  let fixture, browser, tab, stage = "startup";
  const exceptions = [];
  try {
    mkdirSync(join(work, "app")); fixture = await startSetupBrowserFixture(join(work, "app"));
    mkdirSync(join(work, "chrome"));
    browser = await openChrome({ chrome, work: join(work, "chrome"), children, env: { HOME: process.env.HOME }, extraArgs: chromeLaunchArgs({ sandbox }), resolverRules: "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", captureStderr: true });
    assert.equal((await browser.send("Browser.getVersion")).product.split("/")[1], JSON.parse(readFileSync(new URL("../chrome-for-testing.json", import.meta.url))).version);
    tab = await browser.openTarget(); await tab.send("Page.enable"); await tab.send("Runtime.enable"); await tab.send("Network.enable");
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__setupCsp=[];addEventListener('securitypolicyviolation',e=>window.__setupCsp.push(e.violatedDirective+':'+e.blockedURI));" });
    browser.event(message => { if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text); return false; }, "diagnostics", 300000).catch(() => {});
    const evaluate = async expression => {
      const result = await tab.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    };
    const until = async expression => {
      const end = Date.now() + 10_000;
      while (Date.now() < end) {
        // The console reloads after a confirm. A poll landing while the new document is still being parsed finds no
        // `#confirm-slot` yet, and throws: that is "not yet", and only a finished document can say an element is missing.
        // Judged inside the page, in one turn, because a second read could find the document finished by then.
        try { if (await evaluate(`(() => { try { return Boolean(${expression}); } catch (error) { if (document.readyState === "complete") throw error; return false; } })()`)) return; } catch (error) { if (!/context|navigat/.test(error.message)) throw error; }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error(`Timed out: ${expression}; ${await evaluate("document.querySelector('#confirm-slot')?.innerText ?? location.pathname")}`);
    };
    // The bar as a person reads it whole: Every detail opened with its own summary, then what is in sight.
    const whole = async () => {
      if (await evaluate("document.querySelector('#confirm-slot details.pv-d')?.open === false")) await evaluate("document.querySelector('#confirm-slot details.pv-d > summary').click()");
      return evaluate("document.querySelector('#confirm-slot').innerText");
    };
    const navigate = async path => {
      const got = await loadPage({ browser, tab, server: fixture.server, url: fixture.origin + path, what: "setup", responseOf: response => response.url.startsWith(fixture.origin + "/") });
      const headers = Object.fromEntries(Object.entries(got.headers).map(([key, value]) => [key.toLowerCase(), value]));
      assert.equal(headers["content-security-policy"], SECURITY_HEADERS["content-security-policy"]);
      await until("document.readyState==='complete'");
      await readAgain(evaluate, "document.fonts.ready.then(()=>true)");
    };
    // Every provider's key and its form stand behind a line of Connections, drawn while the address names them (issue #1717).
    const openPart = async (path, part) => {
      await navigate(path); await evaluate(`location.hash=${JSON.stringify(part)}`);
      await until(`document.getElementById(${JSON.stringify(part)})?.getClientRects().length>0`);
    };
    const click = selector => clickOn({ tab, evaluate, selector });
    const type = async (selector, text) => { await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.focus();el.select();})()`); await tab.send("Input.insertText", { text }); };
    const press = async (key, code, windowsVirtualKeyCode) => {
      await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode, ...(key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}) });
      await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode });
    };
    const expectAborted = async (signal, label) => {
      if (!signal.aborted) await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`${label}: the host planner was not cancelled`)), 10_000);
        signal.addEventListener("abort", () => { clearTimeout(timeout); resolve(); }, { once: true });
      });
      assert.equal(signal.aborted, true, label);
    };
    const choose = async (selector, value) => {
      const count = await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.focus();return [...el.options].filter(option=>!option.disabled).findIndex(option=>option.value===${JSON.stringify(value)});})()`);
      assert.ok(count >= 0, `the supported selector offers ${value}`);
      const target = await evaluate(`document.querySelector(${JSON.stringify(selector)}).querySelector('option[value="'+${JSON.stringify(value)}+'"]')?.textContent`);
      for (const char of target) { await tab.send("Input.dispatchKeyEvent", { type: "char", text: char }); }
      await press("Tab", "Tab", 9);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector)}).value`), value, "keyboard selects the requested provider/mode");
    };
    const login = async role => {
      await tab.send("Network.clearBrowserCookies"); await navigate("/login");
      await until("document.querySelector('#login-form')&&!document.querySelector('#login-form').hidden");
      await evaluate("document.querySelector('#login-form').closest('details').open=true"); // folded under the code's form (issue #1362)
      await type("#token", SETUP_BROWSER_TOKENS[role]); await click("#login-form button"); await until("location.pathname==='/'");
    };
    const capture = async (name, selector = null) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true }); await evaluate("window.scrollTo(0,0)");
      const metrics = await tab.send("Page.getLayoutMetrics");
      const rect = selector ? await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height};})()`) : { x: 0, y: 0, ...(metrics.cssContentSize ?? metrics.contentSize) };
      const image = await tab.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 } }, 60_000);
      writeFileSync(join(shots, `${name}.png`), Buffer.from(image.data, "base64"));
    };
    const paints = [];
    for (const role of ["operator", "viewer", "agent"]) {
      await login(role);
      for (const theme of ["light", "dark"]) for (const width of [320, 375, 390, 760, 761, 800, 1024, 1440]) {
        stage = `${role} ${theme} ${width}`;
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
        await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
        await navigate("/setup");
        const painted = await evaluate(`(()=>{const style=getComputedStyle(document.body);return{canvas:style.getPropertyValue('--canvas').trim(),fonts:document.fonts.status,font:style.fontFamily,css:[...document.styleSheets].some(sheet=>sheet.href?.endsWith('/static/console.css')&&sheet.cssRules.length>100),segments:document.querySelectorAll('[data-setup-step]').length,forms:document.querySelectorAll('[data-action^="setup-"]').length,labels:[...document.querySelectorAll('[data-setup-step] h3, [data-setup-step] b')].map(el=>el.innerText),csp:window.__setupCsp};})()`);
        assert.equal(painted.canvas, theme === "light" ? "#edeeec" : "#000000"); assert.equal(painted.fonts, "loaded"); assert.match(painted.font, /system-ui|Arial|Segoe UI/); assert.equal(painted.css, true); assert.equal(painted.segments, 8); assert.deepEqual(painted.csp, []);
        const fits = widthVerdict(await evaluate(measureSource(width, EDGE_SLACK)), width);
        assert.equal(fits.ok, true, `${stage}: complete page content must fit: ${JSON.stringify(fits)}`);
        if (role !== "operator") { assert.equal(painted.forms, 0); assert.equal(await evaluate("document.querySelectorAll('input[type=password], [data-action^=\"github-app-\"]').length"), 0); }
        else {
          assert.ok(painted.forms > 0); assert.ok(painted.labels.some(label => label.includes("worker")));
          // Issue #1265: the GitHub App's card, its two forms (the jobs' App and the merge identity's) and setup github folded.
          assert.equal(await evaluate("document.querySelectorAll('#su-github form[data-action=\"github-app-create\"]').length"), 2);
          assert.equal(await evaluate("[...document.querySelectorAll('#su-github details.fallback code')].some(code=>code.textContent.startsWith('pi-dispatch setup github'))"), true);
          // Issue #1365: a viewer's invitation is made here too, by Access's own form.
          assert.equal(await evaluate("document.querySelectorAll('#p-wsuc-look [data-action=\"setup-viewer-add\"]').length"), 1);
        }
        paints.push({ role, theme, width, ...painted });
        if ([375, 1024, 1440].includes(width)) await capture(`setup-${role}-${theme}-${width}`);
        await openPart("/settings/connections", "p-wcc-keyall");
        const keysPaint = await evaluate(`(()=>{const style=getComputedStyle(document.body);return{canvas:style.getPropertyValue('--canvas').trim(),fonts:document.fonts.status,css:[...document.styleSheets].some(sheet=>sheet.href?.endsWith('/static/console.css')&&sheet.cssRules.length>100),forms:document.querySelectorAll('form[data-provider-key-form]').length,csp:window.__setupCsp};})()`);
        assert.equal(keysPaint.canvas, theme === "light" ? "#edeeec" : "#000000"); assert.equal(keysPaint.fonts, "loaded"); assert.equal(keysPaint.css, true); assert.deepEqual(keysPaint.csp, []);
        assert.equal(widthVerdict(await evaluate(measureSource(width, EDGE_SLACK)), width).ok, true, `${stage}: Connections sections fit`);
        assert.equal(keysPaint.forms, role === "operator" ? 1 : 0);
        if (role !== "operator") assert.equal(await evaluate("document.querySelectorAll('input[type=password], [data-provider-pick]').length"), 0);
        paints.push({ role, theme, width, page: "connections", ...keysPaint });
        if ([375, 1024, 1440].includes(width)) await capture(`provider-keys-${role}-${theme}-${width}`);
      }
    }
    await login("operator"); await navigate("/setup");
    stage = "production CSP negative control";
    await evaluate("window.__setupInjected=false;const script=document.createElement('script');script.textContent='window.__setupInjected=true';document.head.appendChild(script)");
    await until("window.__setupCsp.some(value=>value.startsWith('script-src')&&value.endsWith(':inline'))");
    assert.equal(await evaluate("window.__setupInjected"), false);
    await navigate("/setup");
    stage = "worker preview/confirm and evidence";
    await until("document.querySelector('[data-setup-step=worker] [data-action=setup-worker-start] button')&&!document.querySelector('[data-setup-step=worker] [data-action=setup-worker-start] button').disabled");
    await click('[data-setup-step=worker] [data-action="setup-worker-start"] button[type=submit]');
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    assert.equal(fixture.effects.length, 0, "preview never starts a worker");
    assert.match(await whole(), /manual|queued|reserve/i);
    await click("#confirm-slot [data-confirm]");
    await until("document.querySelector('#confirm-slot').hidden || !document.querySelector('#confirm-slot [data-confirm]')");
    assert.deepEqual(fixture.effects, ["setup-worker-start"]);
    await navigate("/setup");
    await until("document.querySelector('[data-setup-step=worker]')?.dataset.state==='starting'");
    for (const theme of ["light", "dark"]) for (const width of [375, 1024, 1440]) {
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await navigate("/setup");
      await until("document.querySelector('[data-setup-step=worker]')?.dataset.state==='starting'");
      assert.equal(await evaluate("document.querySelectorAll('[data-setup-step][data-state=starting]').length"), 1, "one step is starting");
      assert.match(await evaluate("document.querySelector('#p-wsuc-next .wf-card__sub').innerText"), /of 8 ready, 1 starting/);
      assert.equal(await evaluate("document.querySelectorAll('[data-action=setup-worker-start]').length"), 0, "Starting renders the progress state, not the idle start controls");
      assert.match(await evaluate("document.querySelector('[data-setup-step=worker]').innerText"), /Starting: Waiting for a fresh heartbeat/);
      assert.equal(widthVerdict(await evaluate(measureSource(width, EDGE_SLACK)), width).ok, true);
      await capture(`setup-starting-${theme}-${width}`);
    }
    fixture.readyWorker(); await fixture.refresh();
    await until("document.querySelector('[data-setup-step=worker]').dataset.state==='ready'");
    stage = "private key channel";
    const key = "sk-browser-private-canary-774";
    await openPart("/settings/connections", "p-wcc-keyall");
    await type('[data-action="setup-provider-key"] input[name=value]', key);
    await click('[data-action="setup-provider-key"] button[type=submit]');
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    assert.equal(await evaluate("document.querySelector('[data-action=setup-provider-key] input[name=value]').value"), "", "browser clears the write-only field at submission");
    assert.ok(!fixture.keyFile().includes(key), "preview writes no key");
    assert.equal(await evaluate(`document.querySelector('#confirm-slot').textContent.includes(${JSON.stringify(key)})`), false);
    await click("#confirm-slot [data-confirm]");
    await until("document.querySelector('#confirm-slot').hidden || !document.querySelector('#confirm-slot [data-confirm]')");
    assert.ok(fixture.keyFile().includes(key), "confirmed key reaches the injected host boundary");
    assert.ok(!JSON.stringify(fixture.logs).includes(key));
    stage = "multiple providers and separate Replace";
    const firstEnv = fixture.keyFile();
    for (const provider of ["openrouter", "deepseek"]) {
      await openPart("/settings/connections", "p-wcc-keyall");
      await choose('[data-provider-key-form] select[name=provider]', provider);
      await type('[data-provider-key-form] input[name=value]', `private-${provider}-canary-774`);
      await click('[data-provider-key-form] button[type=submit]');
      await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
      assert.match(await whole(), new RegExp(provider));
      await click("#confirm-slot [data-confirm]");
      await until("document.querySelector('#confirm-slot').hidden || !document.querySelector('#confirm-slot [data-confirm]')");
      assert.ok(fixture.keyFile().includes(`private-${provider}-canary-774`));
      assert.ok(fixture.keyFile().includes(firstEnv.trim()), "adding another provider preserves existing credentials and the default");
    }
    await openPart("/settings/connections", "p-wcc-keyall");
    const original = fixture.keyFile();
    await click('[data-provider-pick="openrouter"][data-provider-mode="replace"]');
    assert.equal(await evaluate("document.activeElement?.name"), "value", "row shortcut focuses the new-key input");
    assert.equal(await evaluate("document.querySelector('[data-provider-key-form]').getAttribute('data-action')"), "setup-provider-key-replace");
    await type('[data-provider-key-form] input[name=value]', "replacement-openrouter-private-774");
    await click('[data-provider-key-form] button[type=submit]');
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    assert.equal(fixture.keyFile(), original, "Replace preview has no write");
    assert.match(await whole(), /not retained for Undo/);
    assert.equal(await evaluate("document.querySelector('#confirm-slot [data-confirm]').innerText"), "Replace");
    assert.equal(await evaluate("document.querySelector('[data-provider-key-form] input[name=value]').value"), "");
    await click("#confirm-slot [data-confirm]");
    await until("document.querySelector('#confirm-slot').hidden || !document.querySelector('#confirm-slot [data-confirm]')");
    assert.equal(fixture.keyFile(), original.replace("private-openrouter-canary-774", "replacement-openrouter-private-774"), "Replace changes only the selected key bytes");
    stage = "provider and mode changes cancel pending private input";
    await openPart("/settings/connections", "p-wcc-keyall");
    await choose('[data-provider-key-form] select[name=provider]', "openai");
    await type('[data-provider-key-form] input[name=value]', "unsubmitted-private-openai-774");
    await choose('[data-provider-key-form] select[name=provider]', "deepseek");
    assert.equal(await evaluate("document.querySelector('[data-provider-key-form] input[name=value]').value"), "", "changing provider clears an unsubmitted key");
    await type('[data-provider-key-form] input[name=value]', "unsubmitted-private-mode-774");
    await choose('[data-provider-key-form] select[data-provider-key-mode]', "replace");
    assert.equal(await evaluate("document.querySelector('[data-provider-key-form] input[name=value]').value"), "", "changing mode clears an unsubmitted key");
    await choose('[data-provider-key-form] select[data-provider-key-mode]', "add");
    await choose('[data-provider-key-form] select[name=provider]', "openai");
    const delayed = fixture.delayNextKeyPreview();
    await type('[data-provider-key-form] input[name=value]', "late-private-openai-canary-774");
    await click('[data-provider-key-form] button[type=submit]'); const delayedSignal = await delayed.started;
    await choose('[data-provider-key-form] select[name=provider]', "deepseek");
    await expectAborted(delayedSignal, "provider change aborts the real request and its private planner before it returns");
    delayed.release();
    await until("document.querySelector('#confirm-slot').hidden");
    await choose('[data-provider-key-form] select[name=provider]', "openai");
    const cancelledPlanner = fixture.delayNextKeyPreview();
    await type('[data-provider-key-form] input[name=value]', "cancel-before-plan-private-774");
    await click('[data-provider-key-form] button[type=submit]');
    const cancelledSignal = await cancelledPlanner.started;
    await click("#confirm-slot [data-cancel]");
    await expectAborted(cancelledSignal, "Cancel aborts the real private request before its planner returns");
    cancelledPlanner.release();
    await choose('[data-provider-key-form] select[name=provider]', "deepseek");
    await choose('[data-provider-key-form] select[data-provider-key-mode]', "replace");
    await type('[data-provider-key-form] input[name=value]', "cancelled-private-deepseek-774");
    await click('[data-provider-key-form] button[type=submit]');
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    const cancelledMode = browser.event(message => message.sessionId === tab.sessionId && message.method === "Network.responseReceived" && message.params.response.url.endsWith("/api/act/setup-provider-key-replace/cancel"), "mode change cancellation");
    await choose('[data-provider-key-form] select[data-provider-key-mode]', "add"); await cancelledMode;
    assert.equal(await evaluate("document.querySelector('#confirm-slot').hidden"), true);
    assert.equal(await evaluate("document.querySelector('[data-provider-key-form] input[name=value]').value"), "");
    assert.ok(!fixture.keyFile().includes("late-private") && !fixture.keyFile().includes("cancelled-private"));
    await choose('[data-provider-key-form] select[name=provider]', "openai");
    await type('[data-provider-key-form] input[name=value]', "stale-private-openai-774");
    await click('[data-provider-key-form] button[type=submit]');
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    const beforeStale = fixture.keyFile() + "PI_MAX_COST_USD=2\n";
    fixture.changeEnv(beforeStale);
    await click("#confirm-slot [data-confirm]");
    await until("document.querySelector('#confirm-slot').innerText.includes('deployment changed')");
    assert.equal(fixture.keyFile(), beforeStale, "stale confirmation preserves all current bytes");
    assert.ok(!JSON.stringify(fixture.logs).includes("private-openai"));
    stage = "navigation aborts in-flight private input";
    await openPart("/settings/connections", "p-wcc-keyall");
    await choose('[data-provider-key-form] select[name=provider]', "openai");
    const leaving = fixture.delayNextKeyPreview();
    await type('[data-provider-key-form] input[name=value]', "navigation-private-openai-774");
    await click('[data-provider-key-form] button[type=submit]');
    const plannerSignal = await leaving.started;
    await openPart("/settings/connections", "p-wcc-keyall");
    await expectAborted(plannerSignal, "navigation's actual HTTP disconnect cancels the pending private planner");
    leaving.release();
    await choose('[data-provider-key-form] select[name=provider]', "openai");
    await type('[data-provider-key-form] input[name=value]', "fresh-private-openai-774");
    await click('[data-provider-key-form] button[type=submit]');
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    assert.match(await whole(), /OPENAI_API_KEY/);
    await click("#confirm-slot [data-cancel]");
    assert.equal(fixture.keyFile(), beforeStale, "neither abandoned nor cancelled preview writes a key");
    for (const theme of ["light", "dark"]) for (const width of [375, 1024, 1440]) {
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await openPart("/settings/connections", "p-wcc-keyall");
      assert.equal(widthVerdict(await evaluate(measureSource(width, EDGE_SLACK)), width).ok, true);
      await capture(`provider-keys-configured-${theme}-${width}`, "#p-wcc-keyall");
      await capture(`connections-configured-${theme}-${width}`);
      await click('[data-provider-help="deepseek"] summary');
      await capture(`provider-keys-guide-${theme}-${width}`, "#p-wcc-keyall");
      await openPart("/settings/connections/subscriptions", "p-wlgc-all");
      for (const provider of ["openai", "anthropic"]) await click(`[data-subscription-help="${provider}"] summary`);
      await capture(`provider-subscription-guides-${theme}-${width}`, "#p-wlgc-all");
      await openPart("/settings/connections", "p-wcc-keyall");
      stage = `special authentication guidance ${theme} ${width}`;
      await click('#p-wcc-keyall .pk-guide:not([data-provider-help]) > summary');
      for (const provider of ["amazon-bedrock", "google-ai-ultra", "google-vertex", "openai-codex"]) {
        await click(`[data-provider-help="${provider}"] summary`);
        const special = await evaluate(`(()=>{const guide=document.querySelector('[data-provider-help="${provider}"]'),option=document.querySelector('[data-provider-key-form] option[value="${provider}"]');return{open:guide.open,visible:!!guide.querySelector('.pk-notice').getClientRects().length,disabled:option.disabled,notice:guide.querySelector('.pk-notice').textContent}})()`);
        assert.equal(special.open && special.visible && special.disabled, true, "Special authentication guidance is readable while generic credential entry stays unavailable");
        assert.match(special.notice, provider === "google-vertex" ? /ADC-only.*not supported/ : /worker.*does not support/);
        await capture(`provider-special-${provider}-${theme}-${width}`, `[data-provider-help="${provider}"]`);
      }
      assert.equal(widthVerdict(await evaluate(measureSource(width, EDGE_SLACK)), width).ok, true);
      await capture(`provider-special-guides-${theme}-${width}`, "#p-wcc-keyall");
    }
    stage = "trigger recipe navigation and edit";
    await navigate("/setup"); await click("#su-first > summary"); await click('#su-first a[href="/automation/triggers/new?recipe=comment-answer"]');
    await until("location.search==='?recipe=comment-answer'");
    assert.equal(await evaluate("document.querySelector('form[data-structured=trigger] [name=kind]').value"), "comment");
    assert.equal(await evaluate("document.querySelector('[data-trigger-kind=comment] [name=phrase]').value"), "@pi");
    // A line the recipe filled says what it holds and is closed (issue #1710): a press on it opens it.
    assert.match(await evaluate("document.querySelector('#wanc-does > summary').textContent"), /the skill fix/);
    await click("#wanc-does > summary");
    await type("#wanc-does input[name=flow]", "review");
    await click('button[type=submit][form="wae-new"]'); await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    assert.equal(fixture.document().triggers.length, 0);
    assert.match(await whole(), /review/);
    await click("#confirm-slot [data-confirm]"); await until("document.querySelector('#confirm-slot').hidden || !document.querySelector('#confirm-slot [data-confirm]')");
    assert.equal(fixture.document().triggers[0].run.flow, "review");
    stage = "viewer invitation private result";
    // Issue #1293: made on Access (`p-dev-invite`), under the same grant and the same private result.
    for (const width of [375, 1440]) {
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
      // By way of another page: from this address to itself a browser goes to the fragment and loads nothing.
      await navigate("/setup");
      await navigate("/settings/access#p-dev-invite");
      assert.equal(widthVerdict(await evaluate(measureSource(width, EDGE_SLACK)), width).ok, true, `Access with its invitation fits at ${width}`);
      assert.deepEqual(await evaluate("window.__setupCsp"), [], "Access paints under the production policy");
      await capture(`access-invite-${width}`);
    }
    await until("document.querySelector('#p-dev-invite [data-action=setup-viewer-add] fieldset')&&!document.querySelector('#p-dev-invite [data-action=setup-viewer-add] fieldset').disabled");
    await type('#p-dev-invite [data-action="setup-viewer-add"] input[name=name]', "new-viewer");
    await click('[data-action="setup-viewer-add"] button[type=submit]'); await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    await click("#confirm-slot [data-confirm]"); await until("document.querySelector('[data-setup-invitation]')");
    const href = await evaluate("document.querySelector('[data-setup-invitation] code')?.textContent");
    assert.match(href, /\/login\/code#[A-Za-z0-9_-]{43}&invite=1$/);
    await capture("setup-private-viewer-invitation");
    // The private result is the confirm's answer alone: never in the page the server draws, on Access or Set up.
    const code = href.split("#")[1].split("&")[0];
    for (const path of ["/settings/access", "/setup"]) assert.ok(!(await evaluate(`fetch(${JSON.stringify(path)},{credentials:'same-origin'}).then(r=>r.text())`)).includes(code), `${path} never carries the invitation`);
    await click("[data-setup-revoke] button[type=submit]");
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    assert.equal(await evaluate("document.querySelectorAll('[data-setup-invitation]').length"), 0, "opening Take it back disposes the private link");
    assert.match(await whole(), /Take back the invitation of new-viewer/);
    assert.ok(JSON.parse(readFileSync(fixture.paths.tokensPath, "utf8")).tokens.some(token => token.name === "new-viewer"), "its preview takes nothing back");
    await click("#confirm-slot [data-confirm]");
    await until("document.querySelector('#confirm-slot').hidden || !document.querySelector('#confirm-slot [data-confirm]')");
    assert.ok(!JSON.parse(readFileSync(fixture.paths.tokensPath, "utf8")).tokens.some(token => token.name === "new-viewer"), "taken back, the person who never came in has no entry");
    await tab.send("Page.navigate", { url: href });
    // This browser is still signed in as the operator, so a spent link says that rather than asking for a new one (#849).
    await until("document.body.innerText.includes('You are already signed in')");
    await navigate("/settings/access#p-dev-invite");
    await until("document.querySelector('#p-dev-invite [data-action=setup-viewer-add] fieldset')&&!document.querySelector('#p-dev-invite [data-action=setup-viewer-add] fieldset').disabled");
    await type('#p-dev-invite [data-action="setup-viewer-add"] input[name=name]', "next-viewer");
    await click('[data-action="setup-viewer-add"] button[type=submit]');
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    await click("#confirm-slot [data-confirm]"); await until("document.querySelector('[data-setup-invitation] code')");
    const activeHref = await evaluate("document.querySelector('[data-setup-invitation] code').textContent");
    // Issue #1734: opening the link looks at it alone, so what draws a preview of it uses nothing up; the button signs in.
    const cameIn = () => fixture.logs.filter((line) => line.includes("POST /login/code ")).length, before = cameIn();
    await tab.send("Page.navigate", { url: activeHref });
    await until("document.querySelector('[data-link-state=invited]')&&!document.querySelector('[data-link-state=invited]').hidden");
    assert.equal(await evaluate("document.querySelector('[data-invite-name]').textContent"), "next-viewer", "it says whom it is for");
    assert.equal(cameIn(), before, "opening an invitation signs nobody in");
    await capture("setup-invitation-opened");
    await click("[data-invite-in]"); await until("location.pathname==='/'");
    assert.equal(cameIn(), before + 1, "its button does, once");
    assert.equal(await evaluate("document.querySelectorAll('[data-action^=setup-]').length"), 0, "invitation signs in as the created viewer");
    assert.equal(await evaluate("document.querySelectorAll('[data-setup-invitation]').length"), 0, "private result cannot survive the role change");
    stage = "no JavaScript";
    await login("operator"); await tab.send("Emulation.setScriptExecutionDisabled", { value: true }); await navigate("/setup");
    assert.equal(await evaluate("(()=>{const fields=[...document.querySelectorAll('form[data-action] fieldset')];return fields.length>0&&fields.every(fieldset=>fieldset.disabled)})()"), true);
    const effectsBefore = fixture.effects.length;
    await click("#su-terminal > summary");
    assert.equal(await evaluate("document.querySelector('#su-terminal').open"), true, "terminal disclosure works without script");
    await evaluate("document.querySelector('#su-terminal > summary').focus()");
    await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
    await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await until("!document.querySelector('#su-terminal').open");
    assert.equal(fixture.effects.length, effectsBefore);
    await capture("setup-no-javascript");
    for (const width of [375, 1440]) {
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
      await openPart("/settings/connections", "p-wcc-keyall");
      assert.equal(await evaluate("(()=>{const form=document.querySelector('#p-wcc-keyall form[data-provider-key-form]'),fields=[...document.querySelectorAll('#p-wcc-keyall fieldset')];return !!form&&fields.length>0&&fields.every(fieldset=>fieldset.disabled)})()"), true);
      await click('[data-provider-help="deepseek"] summary');
      assert.equal(await evaluate("document.querySelector('[data-provider-help=deepseek]').open"), true);
      assert.equal(await evaluate("document.querySelector('[data-provider-help=deepseek] a').href"), "https://platform.deepseek.com/api_keys");
      await evaluate("document.querySelector('[data-provider-help=deepseek] summary').focus()");
      await press("Enter", "Enter", 13);
      await until("!document.querySelector('[data-provider-help=deepseek]').open");
      assert.equal(fixture.effects.length, effectsBefore, "native key guidance performs no host action");
      await capture(`provider-keys-no-javascript-${width}`);
    }
    await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
    stage = "read-only";
    const effects = fixture.effects.length;
    await fixture.close(); fixture = null; mkdirSync(join(work, "readonly"));
    fixture = await startSetupBrowserFixture(join(work, "readonly"), { readOnly: true });
    await login("operator");
    for (const theme of ["light", "dark"]) for (const width of [375, 1024, 1440]) {
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await navigate("/setup");
      assert.equal(await evaluate("document.querySelectorAll('[data-action^=setup-], [data-action^=github-app-]').length"), 0);
      assert.match(await evaluate("document.querySelector('#p-wsuc-next').innerText"), /read-only/);
      assert.match(await evaluate("document.querySelector('#su-github').textContent"), /read-only, so it creates no GitHub App/);
      assert.equal(widthVerdict(await evaluate(measureSource(width, EDGE_SLACK)), width).ok, true);
      paints.push({ role: "read-only", theme, width });
      await capture(`setup-readonly-${theme}-${width}`);
      await openPart("/settings/connections", "p-wcc-keyall");
      assert.equal(await evaluate("document.querySelectorAll('form[data-provider-key-form], [data-provider-pick]').length"), 0);
      assert.equal(widthVerdict(await evaluate(measureSource(width, EDGE_SLACK)), width).ok, true);
      paints.push({ role: "read-only", theme, width, page: "connections" });
      await capture(`provider-keys-readonly-${theme}-${width}`);
    }
    if (shots) writeFileSync(join(shots, "capture-proof.json"), JSON.stringify(paints, null, 2));
    return { paints: paints.length, startingPaints: 6, effects, interactions: "real host preview/confirm, heartbeat readiness, multi-provider Add/Replace preservation, keyboard selectors, delayed preview cancellation, stale file refusal, recipe save, the GitHub App card, viewer invitation on Access and fresh revoke, native no-script key guidance and read-only gates", csp: "production header and hostile-inline negative control" };
  } catch (error) { throw new Error(`Setup browser ${stage}: ${error.message}; exceptions=${JSON.stringify(exceptions)}; requests=${JSON.stringify(fixture?.logs.slice(-8))}`, { cause: error }); }
  finally {
    if (tab) await tab.close().catch(() => {});
    if (browser) { await browser.close(); browser.removeSingleton(); }
    for (const child of children) child.kill("SIGKILL");
    await fixture?.close(); rmSync(work, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const chrome = findChrome();
  if (!chrome?.path) { if (process.argv.includes("--require")) throw new Error("Chrome is required"); console.log("SKIP: Chrome is unavailable"); }
  else { const at = process.argv.indexOf("--shots"); console.log(JSON.stringify(await checkSetupBrowser({ chrome: chrome.path, shots: at < 0 ? null : process.argv[at + 1] }))); }
}
