/** #773: real files, Valkey observations, authenticated HTTP, production CSP and reviewed role-map writes. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { openChrome } from "../../launch/chrome-pipe.mjs";
import { clickOn, loadPage, readAgain, sendOn } from "./browser-input.mjs";
import { findChrome, chromeLaunchArgs } from "./console-width-check.mjs";
// A page's phone layout serves up to PAGE_PHONE_MAX beside the sidebar (#1356); a device is emulated as a phone at 760.
import { PAGE_PHONE_MAX } from "../../admin/src/console/shell-geometry.mjs";
import { startModelsBrowserFixture, MODELS_BROWSER_TOKENS, MODEL_REFS } from "../../admin/test/helpers/models-browser.mjs";
import { SECURITY_HEADERS } from "../../admin/src/console/headers.mjs";
import { consoleSubscriptionFixture } from "../../admin/test/helpers/subscription-auth-fixture.mjs";
import { makeSubscriptionQuotaStore, normalizeClaudeQuota } from "../../worker/src/subscription-quota.mjs";

export async function checkModelsBrowser({ chrome, shots = null, sandbox = process.env.GITHUB_ACTIONS !== "true" } = {}) {
  const work = mkdtempSync(join(tmpdir(), "pd-models-browser-")), children = new Set();
  let fixture, browser, tab, paints = 0, stage = "startup";
  const subscriptionStyleChecks = [], sessionCookies = new Map();
  try {
    mkdirSync(join(work, "app")); fixture = await startModelsBrowserFixture(join(work, "app"));
    mkdirSync(join(work, "browser"));
    browser = await openChrome({ chrome, work: join(work, "browser"), children, env: { HOME: process.env.HOME }, extraArgs: chromeLaunchArgs({ sandbox }), resolverRules: "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", captureStderr: true });
    assert.equal((await browser.send("Browser.getVersion")).product.split("/")[1], JSON.parse(readFileSync(new URL("../chrome-for-testing.json", import.meta.url))).version);
    tab = await browser.openTarget();
    await tab.send("Page.enable"); await tab.send("Runtime.enable"); await tab.send("Network.enable");
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__modelsCsp=[];window.__modelsReplies=[];window.__modelsClipboard=null;const originalClipboardWrite=navigator.clipboard?.writeText?.bind(navigator.clipboard);if(originalClipboardWrite)navigator.clipboard.writeText=async value=>{await originalClipboardWrite(value);window.__modelsClipboard=value;};addEventListener('securitypolicyviolation',e=>window.__modelsCsp.push(e.violatedDirective+':'+e.blockedURI));const originalFetch=window.fetch;window.fetch=async(...args)=>{const response=await originalFetch(...args);if(String(args[0]).includes('/api/act/')){const body=await response.clone().json();window.__modelsReplies.push({url:String(args[0]),status:response.status,body});}return response;};" });
    const evaluate = async expression => {
      const result = await tab.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    };
    const waitFor = async (predicate, label) => {
      const until = Date.now() + 10000;
      while (Date.now() < until) {
        try { if (await predicate()) return; } catch (error) { if (!/context|navigat/.test(error.message)) throw error; }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw Error(`Timed out: ${label}`);
    };
    const until = expression => waitFor(() => evaluate(`Boolean(${expression})`), expression);
    const navigate = async path => {
      const got = await loadPage({ browser, tab, server: fixture.server, url: fixture.origin + path, what: "Models", responseOf: response => response.url.startsWith(fixture.origin + "/") });
      const headers = Object.fromEntries(Object.entries(got.headers).map(([key, value]) => [key.toLowerCase(), value]));
      assert.equal(headers["content-security-policy"], SECURITY_HEADERS["content-security-policy"]);
      await until("document.readyState==='complete'"); await readAgain(evaluate, "document.fonts.ready.then(()=>true)");
    };
    // A calm page draws a part behind "The rest of it" while the address names it (issue #1716).
    const openPart = async id => { await evaluate(`location.hash=${JSON.stringify(id)}`); await until(`document.getElementById(${JSON.stringify(id)})?.getClientRects().length>0`); };
    const click = selector => clickOn({ tab, evaluate, selector });
    const type = async (selector, text) => { await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.select();})()`); await tab.send("Input.insertText", { text }); };
    const key = async (key, code, windowsVirtualKeyCode) => { for (const type of ["keyDown", "keyUp"]) await tab.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, ...(type === "keyDown" && key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}) }); };
    const login = async role => {
      await tab.send("Network.clearBrowserCookies");
      const cacheKey = `${fixture.origin}:${role}`;
      if (sessionCookies.has(cacheKey)) {
        await tab.send("Network.setCookies", { cookies: sessionCookies.get(cacheKey) });
        await navigate("/spend/models"); return;
      }
      await navigate("/login");
      await until("document.querySelector('#login-form')&&!document.querySelector('#login-form').hidden");
      await evaluate("document.querySelector('#login-form').closest('details').open=true"); // folded under the code's form (issue #1362)
      await type("#token", MODELS_BROWSER_TOKENS[role]); await click("#login-form button");
      await until("location.pathname==='/'");
      const cookies = (await tab.send("Network.getCookies", { urls: [fixture.origin] })).cookies;
      sessionCookies.set(cacheKey, cookies.map(({ name, value, domain, path, httpOnly, secure, sameSite }) => ({ name, value, domain, path, httpOnly, secure, ...(sameSite ? { sameSite } : {}) })));
      await navigate("/spend/models");
    };
    const post = async (action, operation, body) => evaluate(`fetch(${JSON.stringify(`/api/act/${action}/${operation}`)},{method:'POST',headers:{'content-type':'application/json','x-console-as':document.querySelector('.wf-me').dataset.name+'.'+document.querySelector('.wf-me').dataset.role},body:JSON.stringify(${JSON.stringify(body)})}).then(async response=>({status:response.status,body:await response.json()}))`);
    const capture = async (name, selector = null) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true }); await evaluate("window.scrollTo(0,0)");
      const metrics = await tab.send("Page.getLayoutMetrics"), size = metrics.cssContentSize ?? metrics.contentSize;
      const clip = selector ? await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1}})()`) : { x: 0, y: 0, width: size.width, height: size.height, scale: 1 };
      const shot = await tab.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip }, 60000);
      writeFileSync(join(shots, `${name}.png`), Buffer.from(shot.data, "base64"));
    };
    // Issue #1361: Models reads and Change models holds every form, so each is painted for who may do what on it. Issue #1683: Models is the calm
    // page, which holds no form, and what it was is Models in full.
    const PAINTED = { calm: { path: "/spend/models", titles: ["Pools", "Who does what"] }, models: { path: "/spend/models/all", titles: ["Pools", "Who does what", "Cooling down", "Plans and the key", "Models in use"] }, "models-edit": { path: "/spend/models/edit", titles: ["Pools", "Roles", "Ask which models retire", "The rest of it", "Change a role", "In numbers", "How full each plan is", "Model lifecycle checks"] } };
    const paintPage = async (page, { role, width, theme, readOnly = false, name = "models" }) => {
      const at = `${name} ${page} ${role} ${theme} ${width}`;
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width <= 760 });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await navigate(PAINTED[page].path);
      const actual = await evaluate(`(()=>{const style=getComputedStyle(document.body),main=document.querySelector('main'),seen=e=>!!e.getClientRects().length;return{width:document.scrollingElement.scrollWidth,canvas:style.getPropertyValue('--canvas').trim(),fonts:document.fonts.status,font:style.fontFamily,css:[...document.styleSheets].some(s=>s.href?.endsWith('/static/console.css')&&s.cssRules.length>100),headings:[...document.querySelectorAll('h2')].map(e=>e.textContent),forms:[...main.querySelectorAll('form[data-action]')].map(f=>f.dataset.action),commands:main.textContent.includes('pi-dispatch canary'),csp:window.__modelsCsp,section:document.querySelector('nav.wf-side .wf-nav > a[aria-current="page"]')?.textContent,tab:document.querySelector('nav[aria-label="Spend views"] a[aria-current="page"]')?.textContent,text:main.textContent,cut:[...main.querySelectorAll('button,.btn,input:not([type=hidden]),select,textarea')].filter(seen).filter(e=>{const r=e.getBoundingClientRect();if(r.width<1)return false;for(let box=e.parentElement;box&&box!==document.body;box=box.parentElement){const o=getComputedStyle(box).overflowX;if(o==='auto'||o==='scroll'||o==='hidden'){const b=box.getBoundingClientRect();if(r.right>b.right+1||r.left<b.left-1)return true;}}return r.right>document.documentElement.clientWidth+1||r.left<-1;}).map(e=>(e.textContent||e.name||e.getAttribute('aria-label')||'').trim().slice(0,60))};})()`);
      assert.ok(actual.width <= width + 1, `${at}: page wider than viewport (${actual.width})`);
      assert.equal(actual.canvas, theme === "light" ? "#edeeec" : "#000000"); assert.equal(actual.fonts, "loaded"); assert.match(actual.font, /system-ui|Arial|Segoe UI/); assert.equal(actual.css, true); assert.deepEqual(actual.csp, []);
      for (const title of PAINTED[page].titles) assert.ok(actual.headings.includes(title), `${at}: ${title}`);
      assert.deepEqual(actual.cut, [], `${at}: a control that shows only after scrolling sideways`);
      const writes = actual.forms.filter((action) => /^(?:model|host-canary|cooldown|trigger-environment)/.test(action));
      if (role === "operator" && !readOnly && page !== "calm") assert.ok(name === "models-empty" || writes.includes(page === "models" ? "cooldown-clear" : "model-role-edit"), `${at}: ${writes.join(", ")}`);
      else { assert.deepEqual(writes, [], at); assert.equal(actual.commands, false, at); }
      // Both are Spend's in the sidebar for every role, and both stand under its view Models.
      assert.equal(actual.section, "Spend"); assert.equal(actual.tab, "Models");
      if (page === "models-edit") assert.equal(await evaluate("document.querySelector('.wf-crumbs a[href=\"/spend/models\"]')!==null"), true);
      if (name === "models" && page === "models-edit") for (const fact of ["$0.24", "$0.06", "120,000", "140,000"]) assert.ok(actual.text.includes(fact), `${at}: ${fact}`);
      await capture(`${name}-${{ models: "", calm: "calm-" }[page] ?? "edit-"}${role}${readOnly ? "-readonly" : ""}-${theme}-${width}`); paints++;
    };
    const paint = async (what) => { for (const page of Object.keys(PAINTED)) await paintPage(page, what); };

    stage = "read roles, themes and complete sections";
    for (const role of ["operator", "viewer", "agent"]) {
      await login(role);
      for (const theme of ["light", "dark"]) for (const width of [320, 390, 768, 1280, 1440]) await paint({ role, width, theme });
      if (role !== "operator") {
        const denied = await post("model-role-edit", "preview", { scope: "default", role: "editor", model: MODEL_REFS.candidate });
        assert.equal(denied.status, 403);
      }
    }

    stage = "subscription facts, role restrictions, phone field widths and actual CSP";
    const subscriptionClock = fixture.state.subscriptionAuth.now;
    // On Connections a login is a `.lgn` (issue #1605).
    const subscriptionPaint = async ({ page, role, width, theme, readOnly = false, name = "subscription" }) => {
      const panel = page === "connections" ? "p-wlgc-all" : "p-wmec-quota";
      stage = `${name} ${page} ${role} ${theme} ${width}`;
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width <= 760 });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await navigate(page === "connections" ? "/settings/connections/subscriptions" : "/spend/models/edit"); await openPart(page === "connections" ? "p-wlgc-all" : "p-wmec-quota");
      await evaluate(`document.querySelectorAll('#${panel} details.wf-fold').forEach(e=>{e.open=true;})`);
      const state = await evaluate(`(()=>{const panel=document.querySelector('#${panel}');if(!panel)throw Error('Missing subscription panel: '+location.pathname+' '+document.body.textContent.slice(-1600));const style=getComputedStyle(document.body),visible=e=>!!e.getClientRects().length;return{text:panel.textContent,width:document.scrollingElement.scrollWidth,canvas:style.getPropertyValue('--canvas').trim(),fonts:document.fonts.status,font:style.fontFamily,ink:style.getPropertyValue('--ink').trim(),css:[...document.styleSheets].some(s=>s.href?.endsWith('/static/console.css')&&s.cssRules.length>100),commands:[...panel.querySelectorAll('.fallback .cmd')].filter(e=>!e.closest('[data-subscription-help]')).length,forms:panel.querySelectorAll('form').length,formActions:[...panel.querySelectorAll('form')].map(f=>f.getAttribute('data-action')),csp:window.__modelsCsp,facts:[...panel.querySelectorAll('.wf-props dd')].filter(visible).map(e=>({width:e.getBoundingClientRect().width,parent:e.parentElement.getBoundingClientRect().width,text:e.textContent,overflow:e.scrollWidth>e.clientWidth+1})),glyphs:[...panel.querySelectorAll('.badge')].every(e=>e.querySelector('svg use')),badges:[...panel.querySelectorAll('.badge')].map(e=>{const box=e.getBoundingClientRect(),lines=[...e.childNodes].filter(n=>n.nodeType===3&&n.textContent.trim()).flatMap(n=>{const r=document.createRange();r.selectNodeContents(n);return[...r.getClientRects()]});return{word:e.textContent,inside:lines.every(r=>r.left>=box.left-1&&r.right<=box.right+1&&r.top>=box.top-1&&r.bottom<=box.bottom+1)}}),links:[...panel.querySelectorAll('a')].map(e=>e.getAttribute('href'))};})()`);
      if (state.width > width + 1) {
        // Named, since a wider font alone can cause it and a picture of it is on no one's screen.
        const wide = await evaluate(`[...document.querySelectorAll('main *')].filter(e=>e.getBoundingClientRect().right>${width}+1).slice(-4).map(e=>e.tagName+'.'+e.className+': '+e.textContent.trim().slice(0,80)).join(' | ')`);
        assert.fail(`${name} ${page} ${width}: the page is ${state.width}px wide: ${wide}`);
      }
      assert.equal(state.canvas, theme === "light" ? "#edeeec" : "#000000"); assert.equal(state.fonts, "loaded"); assert.equal(state.css, true); assert.deepEqual(state.csp, []); assert.equal(state.glyphs, true);
      for (const badge of state.badges) assert.equal(badge.inside, true, `${name}: ${badge.word} text must fit its complete badge`);
      // Issue #1293 (PR 6b): an operator on a console that writes gets the host's own sign-in, sign-out and usage forms
      // (person-only host requests to the host that owns the connection); nobody else gets any form, and no other mutation.
      // Issue #1605: Connections also adds a login, changes what people read of it and removes it, and #1640 says what a job may cost beside its plan; this one is the default already.
      if (role === "operator" && !readOnly) assert.ok(state.forms > 0 && state.formActions.every((a) => (page === "connections" ? /^host-auth-(login|logout|usage|trial|add|edit|extra|remove)$/ : /^host-auth-(login|logout|usage|trial)$/).test(a ?? "")), `${name} ${page}: only the host's own sign-in and login forms, got ${state.formActions.join(", ")}`);
      else assert.equal(state.forms, 0, "Subscription sign-in has no browser authentication mutation but the operator's host requests");
      assert.equal(state.commands > 0, role === "operator" && !readOnly);
      assert.ok(state.text.includes("claude-work")); assert.ok(state.text.includes("mini1"));
      assert.ok(state.links.includes("/fleet/host?name=mini1"));
      if (page === "connections" && role === "agent" && theme === "light" && width === 1440) { await navigate("/settings/connections"); assert.ok(await evaluate("document.querySelector('#p-wcc-look').textContent.includes('Limited Connections view')&&!document.querySelector('#p-wcc-look').textContent.includes('could not read')")); await navigate("/settings/connections/subscriptions"); await openPart("p-wlgc-all"); }
      if (page === "connections") { assert.ok(state.text.includes("pi-anthropic-oauth@0.3.6")); assert.ok(state.text.includes("Pinned artifact verified; job checks remain")); assert.ok(state.text.includes("not a successful paid request")); }
      else { assert.ok(state.text.includes("100% / 100%") && state.text.includes("42% / 100%")); assert.ok(state.text.includes("the dollar caps still apply")); assert.ok(state.text.includes("Not authorized for paid overage")); }
      for (const fact of state.facts) {
        assert.equal(fact.overflow, false, `${name}: ${fact.text} must fit its field`);
        if (width <= 600) assert.ok(fact.width >= fact.parent * 0.95 && fact.width >= 180, `${name}: ${fact.text} squeezed to ${fact.width}px in ${fact.parent}px`);
      }
      subscriptionStyleChecks.push({ page, role, readOnly, width, theme, canvas: state.canvas, ink: state.ink, font: state.font, fonts: state.fonts, sharedStylesheet: state.css, fieldWidths: state.facts });
      await capture(`${name}-${page}-${role}${readOnly ? "-readonly" : ""}-${theme}-${width}`);
      if (role === "operator" && !readOnly) await capture(`${name}-${page}-card-${theme}-${width}`, `#${panel} .wf-card`);
      paints++;
    };
    for (const role of ["operator", "viewer", "agent"]) {
      await login(role);
      for (const page of ["connections", "models"]) for (const theme of ["light", "dark"]) for (const width of [320, 390, 768, 1440]) await subscriptionPaint({ page, role, width, theme });
    }
    stage = "maximum valid connection and owner names keep every command and text line readable";
    await login("operator");
    const longId = "a".repeat(64), longHost = "h".repeat(64);
    fixture.state.subscriptionAuth = consoleSubscriptionFixture(subscriptionClock, value => { Object.assign(value.connections[0], { id: longId, ownerHost: longHost, adapter: "@gotgenes/pi-anthropic-auth@3.4.3" }); });
    for (const page of ["connections", "models"]) for (const theme of ["light", "dark"]) for (const width of [320, 375, 390, 768, 1440]) {
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width <= 760 });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await navigate(page === "connections" ? "/settings/connections/subscriptions" : "/spend/models/edit"); await openPart(page === "connections" ? "p-wlgc-all" : "p-wmec-quota");
      const panel = page === "connections" ? "p-wlgc-all" : "p-wmec-quota";
      // Its connection and machine are under More about, closed until a person opens it.
      await evaluate(`document.querySelectorAll('#${panel} details.wf-fold').forEach(e=>{e.open=true;})`);
      const result = await evaluate(`(()=>{const panel=document.querySelector('#${panel}'),card=panel.querySelector('.card,.wf-card').getBoundingClientRect(),visible=e=>!!e.getClientRects().length;return{width:document.scrollingElement.scrollWidth,text:panel.textContent,commands:[...panel.querySelectorAll('.fallback .cmd code')].filter(e=>!e.closest('[data-subscription-help]')).map(e=>e.textContent),owner:panel.querySelector('.wf-props a[href^="/fleet/host?"]')?.getAttribute('href'),ownerText:panel.querySelector('.wf-props a[href^="/fleet/host?"]')?.textContent,guides:[...panel.querySelectorAll('[data-subscription-help] a')].map(e=>e.getAttribute('href')),csp:window.__modelsCsp,boxes:[...panel.querySelectorAll('.lgn__h > b,.wf-props dd,.lgn__p,.lgn__n,.lgn .wf-sys__l,.fallback .cmd,.fallback code')].filter(visible).map(e=>{const r=e.getBoundingClientRect(),walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT),lines=[];while(walker.nextNode()){const node=walker.currentNode;if(!node.textContent.trim())continue;const range=document.createRange();range.selectNodeContents(node);for(const line of range.getClientRects())lines.push({left:line.left,right:line.right,top:line.top,bottom:line.bottom});}return{text:e.textContent,left:r.left,right:r.right,top:r.top,bottom:r.bottom,cardLeft:card.left,cardRight:card.right,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth,scrollHeight:e.scrollHeight,clientHeight:e.clientHeight,ellipsis:getComputedStyle(e).textOverflow,lines};})}})()`);
      assert.ok(result.width <= width + 1, `${page} ${theme} ${width}: maximum valid names must fit the viewport`);
      assert.ok(result.text.includes(longId) && result.text.includes(longHost), "The complete accepted identifiers remain present");
      assert.equal(result.owner, `/fleet/host?name=${longHost}`);
      assert.equal(result.ownerText, longHost, "The account owner link retains the complete accepted host identifier");
      if (page === "connections") assert.ok(result.guides.includes("https://github.com/edgehero/pi-dispatch/blob/main/docs/subscription-auth.md"), "Host guides coexist with the account owner and exact account commands");
      assert.equal(result.commands.length, page === "connections" ? 3 : 1);
      assert.ok(result.commands.every(command => command.endsWith(longId)), "Every complete copy command retains the full connection identifier");
      assert.deepEqual(result.csp, []);
      for (const box of result.boxes) {
        assert.ok(box.left >= box.cardLeft - 1 && box.right <= box.cardRight + 1, `${page} ${width}: ${box.text} expands its card`);
        // Up to 988 px wide the place to tap a link reaches 5 px past its line and draws nothing there: far less than a line of text that is cut.
        assert.ok(box.scrollWidth <= box.clientWidth + 1 && box.scrollHeight <= box.clientHeight + (width <= 988 ? 6 : 1), `${page} ${width}: ${box.text} requires hidden scrolling`);
        assert.notEqual(box.ellipsis, "ellipsis");
        assert.ok(box.lines.length > 0 && box.lines.every(line => line.left >= box.left - 1 && line.right <= box.right + 1 && line.top >= box.top - 1 && line.bottom <= box.bottom + 1), `${page} ${width}: every rendered line of ${box.text} must fit its own box`);
      }
      subscriptionStyleChecks.push({ name: "maximum-valid-names", page, theme, width, boxes: result.boxes.length, renderedLines: result.boxes.reduce((count, box) => count + box.lines.length, 0), completeCommands: result.commands });
      await capture(`subscription-long-${page}-${theme}-${width}`);
      await capture(`subscription-long-${page}-card-${theme}-${width}`, `#${panel} .wf-card`); paints++;
    }
    fixture.state.subscriptionAuth = consoleSubscriptionFixture(subscriptionClock);
    stage = "subscription keyboard Copy writes the exact terminal command";
    await login("operator"); await navigate("/settings/connections/subscriptions"); await openPart("p-wlgc-all");
    const originalSubscription = JSON.stringify(fixture.state.subscriptionAuth), originalReplies = await evaluate("window.__modelsReplies.length");
    await browser.send("Browser.grantPermissions", { origin: fixture.origin, permissions: ["clipboardSanitizedWrite"] });
    // Issue #1293: the command is folded below the host's own Sign in, so a person opens "Or on the host" first.
    await evaluate("document.querySelectorAll('#p-wlgc-all .lgn details').forEach(e=>{e.open=true;})");
    await until("document.querySelector('#p-wlgc-all .lgn .fallback [data-copy]')?.getClientRects().length>0");
    await evaluate("document.querySelector('#p-wlgc-all .lgn .fallback [data-copy]').focus()"); await key("Enter", "Enter", 13);
    await until("document.querySelector('#p-wlgc-all .lgn .fallback [data-copy]').textContent==='Copied'");
    assert.equal(await evaluate("window.__modelsClipboard"), "pi-dispatch auth login claude-work");
    assert.equal(JSON.stringify(fixture.state.subscriptionAuth), originalSubscription, "Copying sign-in changes no credential or observation");
    assert.equal(await evaluate("window.__modelsReplies.length"), originalReplies, "Copy makes no authentication request");

    stage = "monitoring focus cannot hide authoritative weekly exhaustion";
    let quotaClock = subscriptionClock;
    const quota = makeSubscriptionQuotaStore({ redis: fixture.redis, now: () => quotaClock });
    const identity = { connectionId: "claude-work", owner: "mini1", accountDigest: "12345678-1234-1234-1234-123456789abc", bucket: "anthropic:subscription", generation: 1 };
    for (const weeklyUsed of [42, 100]) {
      const observation = normalizeClaudeQuota({ five_hour: { utilization: 12, resets_at: new Date(quotaClock + 5 * 3_600_000).toISOString() }, seven_day: { utilization: weeklyUsed, resets_at: new Date(quotaClock + 7 * 86_400_000).toISOString() }, extra_usage: { is_enabled: false } }, { observedAt: quotaClock });
      const recorded = await quota.record(identity, observation);
      assert.equal(recorded.ok, true);
      const admitted = await quota.admit(identity, { windows: ["five-hour"], consumeTrial: false, requireExtraUsageKnownDisabled: true });
      assert.equal(admitted.ok, weeklyUsed < 100, "The actual Valkey admission still enforces an excluded exhausted week");
      if (weeklyUsed >= 100) { assert.equal(admitted.reason, "subscription-quota"); assert.equal(admitted.until, quotaClock + 7 * 86_400_000); }
      fixture.state.subscriptionAuth = consoleSubscriptionFixture(quotaClock, value => { value.connections[0].quotaWindows = ["five-hour"]; value.connections[0].quota = recorded.status; });
      for (const width of [390, 1440]) {
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width <= 760 });
        await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: width === 390 ? "dark" : "light" }] });
        await navigate("/spend/models/edit"); await openPart("p-wmec-quota");
        const observed = await evaluate("(()=>{const e=document.querySelector('#p-wmec-quota');return{text:e.textContent,until:[...e.querySelectorAll('time[data-time=exact]')].map(time=>time.dateTime),rows:[...e.querySelectorAll('.meterrow')].map(row=>row.textContent),width:document.scrollingElement.scrollWidth}})()");
        assert.ok(observed.width <= width && observed.text.includes("Five-hour account window") && observed.text.includes("12% / 100%"));
        if (weeklyUsed < 100) { assert.equal(observed.rows.length, 1); assert.ok(!observed.text.includes("42% / 100%") && !observed.text.includes("Seven-day account window")); }
        else {
          assert.equal(observed.rows.length, 2); assert.ok(observed.text.includes("Seven-day account window") && observed.text.includes("100% / 100%"));
          assert.ok(observed.text.includes("Required exhaustion evidence outside the monitoring focus"));
          // Its words are the reader's own zone (#1325), which is this machine's, so the instant is read from the element.
          assert.match(observed.text, /Waiting until \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
          assert.ok(observed.until.includes(new Date(admitted.until).toISOString()));
        }
        await capture(`subscription-models-focus-${weeklyUsed < 100 ? "five-hour" : "mandatory-week"}-${width}`);
        await capture(`subscription-models-focus-${weeklyUsed < 100 ? "five-hour" : "mandatory-week"}-card-${width}`, "#p-wmec-quota .wf-card"); paints++;
      }
      quotaClock++; fixture.advance(1);
    }

    stage = "subscription stale, unknown-reset trial and exceptional account status";
    fixture.state.subscriptionAuth = consoleSubscriptionFixture(subscriptionClock, value => { value.connections[0].quota.observedAt -= 600_000; });
    await navigate("/spend/models/edit"); assert.ok(await evaluate("document.querySelector('#p-wmec-quota').textContent.includes('Exhaustion retained')"));
    assert.ok(await evaluate("document.querySelector('#p-wmec-quota').textContent.includes('Stale or freshness unknown')"));
    await capture("subscription-models-stale");
    fixture.state.subscriptionAuth = consoleSubscriptionFixture(subscriptionClock, value => { Object.assign(value.connections[0].quota, { blockedUnknownReset: true, until: null, trialAvailable: false }); value.connections[0].quota.windows[0].resetAt = null; });
    await navigate("/spend/models/edit");
    assert.ok(await evaluate("document.querySelector('#p-wmec-quota').textContent.includes('Exhausted; reset unknown')"));
    assert.ok(await evaluate("document.querySelector('#p-wmec-quota').textContent.includes('pi-dispatch auth trial claude-work')"));
    assert.ok(await evaluate("document.querySelector('#p-wmec-quota').textContent.includes('does not clear account exhaustion or start a job here')"));
    await capture("subscription-models-unknown-reset");
    fixture.state.subscriptionAuth.connections[0].quota.trialAvailable = true;
    await navigate("/spend/models/edit");
    assert.ok(await evaluate("(()=>{const t=document.querySelector('#p-wmec-quota').textContent;return t.includes('One trial is authorized; other pickup gates still apply')&&t.includes('One quota trial is already authorized')&&!t.includes('pi-dispatch auth trial')})()"));
    await capture("subscription-models-trial-authorized");
    fixture.state.subscriptionAuth = consoleSubscriptionFixture(subscriptionClock, value => { value.connections[0].quota = null; value.connections[0].state = "refresh-uncertain"; value.connections[0].compatibility = "conflicting"; });
    await navigate("/settings/connections/subscriptions"); await openPart("p-wlgc-all");
    assert.ok(await evaluate("document.querySelector('#p-wlgc-all').textContent.includes('Refresh outcome uncertain')&&document.querySelector('#p-wlgc-all').textContent.includes('Conflicting provider overrides')"));
    await capture("subscription-connections-refresh-conflict");
    await navigate("/spend/models/edit");
    assert.ok(await evaluate("(()=>{const t=document.querySelector('#p-wmec-quota').textContent;return t.includes('usage unknown')&&t.includes('Reset unknown')&&!t.includes('/ 100%')&&!t.includes('Quota observed available')})()"));
    await capture("subscription-models-unknown");
    stage = "both adapter families and precise compatibility states";
    for (const [adapter, provider, kind] of [["openai-chatgpt", "openai", "pi-dispatch built-in"], ["@gotgenes/pi-anthropic-auth@3.4.3", "anthropic", "community"]]) {
      fixture.state.subscriptionAuth = consoleSubscriptionFixture(subscriptionClock, value => { Object.assign(value.connections[0], { adapter, provider }); });
      for (const theme of ["light", "dark"]) for (const width of [320, 1440]) {
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width <= 760 });
        await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
        await navigate("/settings/connections/subscriptions"); await openPart("p-wlgc-all");
        const result = await evaluate("(()=>{const e=document.querySelector('#p-wlgc-all');return{text:e.textContent,width:document.scrollingElement.scrollWidth,fields:[...e.querySelectorAll('dd')].map(x=>({width:x.getBoundingClientRect().width,overflow:x.scrollWidth>x.clientWidth+1}))}})()");
        assert.ok(result.text.includes(adapter) && result.text.includes(provider) && result.text.includes(kind));
        assert.ok(result.width <= width && result.fields.every(field => !field.overflow && (width > 600 || field.width >= 180)));
        await capture(`subscription-adapter-${provider}-${theme}-${width}`); paints++;
      }
    }
    for (const [compatibility, words] of [["disabled", "Extension disabled"], ["unstaged", "Extension not staged"], ["unpinned", "Exact version not pinned"], ["version-mismatch", "Adapter version mismatch"], ["unavailable", "Adapter unavailable"]]) {
      fixture.state.subscriptionAuth = consoleSubscriptionFixture(subscriptionClock, value => { Object.assign(value.connections[0], { compatibility, state: "adapter-unavailable" }); });
      await navigate("/settings/connections/subscriptions"); await openPart("p-wlgc-all");
      assert.ok(await evaluate(`document.querySelector('#p-wlgc-all').textContent.includes(${JSON.stringify(words)})`));
    }
    fixture.state.subscriptionAuth = consoleSubscriptionFixture(subscriptionClock, value => { value.partial = true; });
    await navigate("/settings/connections/subscriptions"); await openPart("p-wlgc-all");
    assert.ok(await evaluate("document.querySelector('#p-wlgc-all').textContent.includes('Partial subscription observations')"));
    await capture("subscription-connections-partial");
    fixture.state.subscriptionAuth = { state: "ready", partial: false, connections: [] };
    await navigate("/settings/connections/subscriptions"); await openPart("p-wlgc-all");
    assert.ok(await evaluate("document.querySelector('#p-wlgc-all').textContent.includes('No subscription connection is configured')"));
    // Issue #1073: null is a status nobody read (the reader returns it when the registry is unreachable or the read
    // throws), so the card says it is not known. Issue #1361: hosts that published nothing are no failure, and a status
    // that was damaged or cut may hide a connection; neither is "not published".
    fixture.state.subscriptionAuth = null;
    await navigate("/settings/connections/subscriptions"); await openPart("p-wlgc-all");
    assert.ok(await evaluate("(()=>{const t=document.querySelector('#p-wlgc-all').textContent;return t.includes('Subscription status not known')&&!t.includes('Subscription status not published')&&!t.includes('No subscription connection is configured')})()"));
    await capture("subscription-connections-unread");
    for (const [status, words] of [[{ state: "partial", partial: true, missing: true, connections: [] }, "What a machine says of its plans was not read whole"], [{ state: "partial", partial: true, missing: false, silent: true, connections: [] }, "No machine reports a subscription connection"]]) {
      fixture.state.subscriptionAuth = status;
      await navigate("/settings/connections/subscriptions"); await openPart("p-wlgc-all");
      assert.ok(await evaluate(`(()=>{const t=document.querySelector('#p-wlgc-all').textContent;return t.includes(${JSON.stringify(words)})&&!t.includes('Subscription status not known')&&!t.includes('Subscription status not published')&&!t.includes('No subscription connection is configured')})()`), words);
    }
    await capture("subscription-connections-unpublished");
    fixture.state.subscriptionAuth = consoleSubscriptionFixture(subscriptionClock);
    stage = "subscription no-JavaScript facts and terminal instructions";
    for (const role of ["operator", "viewer", "agent"]) {
      await login(role); await tab.send("Emulation.setScriptExecutionDisabled", { value: true });
      for (const page of ["connections", "models"]) {
        await navigate(page === "connections" ? "/settings/connections/subscriptions" : "/spend/models/edit"); await openPart(page === "connections" ? "p-wlgc-all" : "p-wmec-quota");
        const panel = page === "connections" ? "p-wlgc-all" : "p-wmec-quota";
        assert.ok(await evaluate(`(()=>{const e=document.querySelector('#${panel}');return e.textContent.includes('claude-work')&&e.textContent.includes('pi-dispatch auth')===${role === "operator"}&&[...e.querySelectorAll('[data-copy]')].every(b=>b.hidden)&&[...e.querySelectorAll('form')].every(f=>/^host-auth-(login|logout|usage|trial${page === "connections" ? "|add|edit|extra|remove" : ""})$/.test(f.getAttribute('data-action')||''))&&(${role === "operator"}||!e.querySelector('form'))})()`));
        await capture(`subscription-${page}-${role}-no-javascript`);
      }
      await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
    }
    await login("operator");
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await navigate("/spend/models/edit");
    const original = fixture.document();
    stage = "Change opens the role's form, keyboard preview, exact diff and persistence";
    await navigate("/spend/models/all"); await click('#p-wm2-roles a[href="/spend/models/edit#p-wmec-role"]'); await until("location.pathname==='/spend/models/edit'&&document.readyState==='complete'");
    const EDITOR = '#p-wmec-role form[data-action="model-role-edit"]';
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(EDITOR)}+' [name=model]').value`), MODEL_REFS.primary);
    assert.deepEqual(fixture.document(), original, "Opening the form changes no file");
    await type(`${EDITOR} [name=model]`, MODEL_REFS.candidate);
    await evaluate(`document.querySelector(${JSON.stringify(EDITOR)}+' button[type=submit]').focus()`);
    await key("Enter", "Enter", 13);
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    assert.deepEqual(fixture.document(), original, "Preview changes no file");
    const preview = await evaluate("document.querySelector('#confirm-slot').textContent");
    assert.ok(preview.includes("modelRoles")); assert.ok(preview.includes("next delivery")); assert.match(preview, /recovery/i);
    const first = await evaluate("window.__modelsReplies.find(r=>r.url.endsWith('/preview')&&r.body.ticket)?.body");
    await capture("models-edit-preview");
    await click("#confirm-slot [data-confirm]");
    await waitFor(() => fixture.document().modelRoles.default.editor?.model === MODEL_REFS.candidate, "confirmed role write");
    assert.deepEqual(fixture.document().triggers, original.triggers);
    assert.deepEqual(fixture.document().modelRoles.web, original.modelRoles.web);
    assert.equal(fixture.pickup("editor").model, "gpt-4o"); assert.equal(fixture.pickup("editor").provider, "openai");
    await until("document.querySelector('form.undo')");
    assert.equal((await post("model-role-edit", "confirm", { ticket: first.ticket })).status, 409, "A used confirm ticket cannot write again");
    await capture("models-edit-saved");
    stage = "reviewed Undo restores original representation";
    await click("form.undo button"); await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    await click("#confirm-slot [data-confirm]"); await waitFor(() => JSON.stringify(fixture.document()) === JSON.stringify(original), "Undo file restoration");

    stage = "Adopt prefill and bound canary numbers";
    await navigate("/spend/models/edit"); await openPart("p-wmec-try"); await click('#p-wmec-try a[href*="canary="]'); await until("location.search.includes('canary=')&&document.readyState==='complete'");
    assert.deepEqual(fixture.document(), original);
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(EDITOR)}+' [name=scope]').value`), "", "Adopt cannot infer project scope");
    await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(EDITOR)}+' [name=scope]');e.value='default';e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await click(`${EDITOR} button[type=submit]`);
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    const adoption = await evaluate("document.querySelector('#confirm-slot').textContent");
    assert.ok(adoption.includes("0.240000") && adoption.includes("0.060000"), "Confirm repeats trusted source/candidate cost");
    await capture("models-adopt-preview"); await click("#confirm-slot [data-cancel]");
    assert.deepEqual(fixture.document(), original);
    const sample = (await fixture.modelsView()).canaries[0];
    const adoptBody = { scope: "default", role: sample.role, model: sample.candidate, canary: { role: sample.role, candidate: sample.candidate, flow: sample.flow, digest: sample.digest } };
    const staleCanary = await post("model-role-edit", "preview", adoptBody);
    assert.equal(staleCanary.status, 200);
    const changedRecord = fixture.records.get(sample.rows[0].jobId), beforeCost = changedRecord.tokens.cost;
    changedRecord.tokens.cost = 0.07;
    assert.equal((await post("model-role-edit", "confirm", { ticket: staleCanary.body.ticket })).status, 409, "Changed actual canary metrics invalidate confirmation");
    assert.equal((await post("model-role-edit", "preview", adoptBody)).status, 409, "Stale displayed comparison needs a reload");
    changedRecord.tokens.cost = beforeCost;
    assert.deepEqual(fixture.document(), original);

    stage = "stale file, expired ticket and unknown model refusals";
    const fresh = await post("model-role-edit", "preview", { scope: "default", role: "reviewer", model: MODEL_REFS.candidate });
    assert.equal(fresh.status, 200); assert.ok(fresh.body.ticket);
    fixture.saveDocument({ ...original, modelRoles: { ...original.modelRoles, default: { ...original.modelRoles.default, auxiliary: MODEL_REFS.fallback } } });
    const stale = await post("model-role-edit", "confirm", { ticket: fresh.body.ticket }); assert.equal(stale.status, 409);
    fixture.saveDocument(original);
    const expires = await post("model-role-edit", "preview", { scope: "default", role: "reviewer", model: MODEL_REFS.candidate });
    fixture.advance(300001); assert.equal((await post("model-role-edit", "confirm", { ticket: expires.body.ticket })).status, 409);
    const invalid = await post("model-role-edit", "preview", { scope: "default", role: "reviewer", model: "openai/definitely-not-a-real-model-773" });
    assert.ok(invalid.status >= 400); assert.deepEqual(fixture.document(), original);

    stage = "the lifecycle checks are saved once, and a form drawn before that is refused";
    const CHECKS = '#p-wmec-watch form[data-action="model-checks-save"]', checksFile = join(work, "app", "model-proposals.json");
    await navigate("/spend/models/edit"); await openPart("p-wmec-watch");
    const drawnChecks = await evaluate(`document.querySelector(${JSON.stringify(CHECKS)}+' [name=seen]').value`);
    await click(`${CHECKS} [name=openai]`); await type(`${CHECKS} [name=proxyUrl]`, "http://127.0.0.1:3128");
    await click(`${CHECKS} button[type=submit]`);
    await until("window.__modelsReplies.some(r=>r.url.includes('model-checks-save'))");
    assert.equal(await evaluate("String(window.__modelsReplies.find(r=>r.url.includes('model-checks-save')).status)"), "200");
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    // A confirmed change reads the page again: the post below would go with the page that leaves, so the new one is waited for.
    await evaluate("window.__beforeSave=true");
    await click("#confirm-slot [data-confirm]"); await waitFor(() => existsSync(checksFile), "saved model checks");
    await until("!window.__beforeSave&&document.readyState==='complete'");
    assert.deepEqual(JSON.parse(readFileSync(checksFile, "utf8")), { version: 1, lifecycleProviders: ["openai"], proxyUrl: "http://127.0.0.1:3128" });
    assert.equal((await post("model-checks-save", "preview", { seen: drawnChecks, openai: true, proxyUrl: "http://127.0.0.1:3128" })).status, 409);
    await navigate("/spend/models/edit"); assert.equal(await evaluate(`document.querySelector(${JSON.stringify(CHECKS)}+' [name=openai]').checked`), true, "the page shows what was saved");

    stage = "a switch of what doctor asks turns its own provider and keeps the rest of the file";
    const ASK = '#p-wmec-retire form[data-action="model-checks-save"]', asked = () => JSON.parse(readFileSync(checksFile, "utf8")).lifecycleProviders;
    assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(ASK)}).length`), 2);
    await evaluate("window.__beforeSave=true"); await click(`${ASK} button[type=submit]`);
    await until("document.querySelector('#confirm-slot [data-confirm]')&&!document.querySelector('#confirm-slot [data-confirm]').disabled");
    assert.deepEqual(asked(), ["openai"], "a preview writes nothing");
    await click("#confirm-slot [data-confirm]"); await waitFor(() => asked().length === 2, "the switch's own save");
    await until("!window.__beforeSave&&document.readyState==='complete'");
    assert.deepEqual(JSON.parse(readFileSync(checksFile, "utf8")), { version: 1, lifecycleProviders: ["anthropic", "openai"], proxyUrl: "http://127.0.0.1:3128" });

    stage = "every old anchor of Models lands on what took its part";
    for (const [old, now] of [["/spend/models#p-roles", "/spend/models#p-wpls-roles"], ["/spend/models#p-cooldowns", "/spend/models/all#p-wm2-cool"], ["/spend/models#p-wm2-plans", "/spend/models/all#p-wm2-plans"], ["/spend/models#p-proposals", "/spend/models/edit#p-wmec-try"], ["/spend/models#p-subscription-quota", "/spend/models/edit#p-wmec-quota"]]) {
      await navigate("/fleet"); await sendOn(evaluate, `location.assign('${old}')`);
      await until(`location.pathname+location.hash===${JSON.stringify(now)}&&document.getElementById(${JSON.stringify(now.split("#")[1])})?.getClientRects().length>0`);
    }

    stage = "no-JavaScript facts, plain links and disabled writes";
    await tab.send("Emulation.setScriptExecutionDisabled", { value: true }); await navigate("/spend/models/edit");
    assert.ok(await evaluate("[...document.querySelectorAll('#p-wmec-watch form,#p-wmec-try form,#p-wmec-weights form')].flatMap(f=>[...f.querySelectorAll('button[type=submit]')]).every(e=>e.disabled)"));
    await capture("models-edit-no-javascript"); await navigate("/spend/models/all");
    assert.ok(await evaluate("document.querySelector('nav.wf-side a[href=\"/spend\"][aria-current=\"page\"]')!==null"));
    assert.ok(await evaluate("document.querySelector('#p-wm2-roles a[href^=\"/spend/models/edit\"]')!==null"));
    await capture("models-no-javascript"); await navigate("/spend/models");
    assert.ok(await evaluate("document.querySelector('main a[href^=\"/spend/models/pool?new=1\"]')!==null&&document.querySelector('main a[href^=\"/spend/models/all\"]')!==null"));
    await capture("calm-no-javascript");
    await tab.send("Emulation.setScriptExecutionDisabled", { value: false }); await navigate("/spend/models");
    stage = "CSP negative control";
    await evaluate("(()=>{const e=document.createElement('div');e.setAttribute('style','color:red');document.body.append(e);})()");
    await until("window.__modelsCsp.length>0");
    assert.ok((await evaluate("window.__modelsCsp")).every(value => value.startsWith("style-src")));
    assert.ok(fixture.verifyAudit().ok); assert.ok(!(await fixture.redis.keys("bull:*" )).length, "Editing roles never enqueues work");

    await fixture.close(); fixture = null;
    for (const variant of [{ name: "models-readonly", readOnly: true }, { name: "models-empty", empty: true }, { name: "models-long", longNames: true }]) {
      stage = variant.name; mkdirSync(join(work, variant.name)); fixture = await startModelsBrowserFixture(join(work, variant.name), variant);
      await login("operator");
      for (const theme of ["light", "dark"]) for (const width of [320, 390, 768, 1280, 1440]) await paint({ role: "operator", width, theme, readOnly: variant.readOnly, name: variant.name });
      if (variant.readOnly) {
        for (const page of ["connections", "models"]) for (const theme of ["light", "dark"]) for (const width of [320, 390, 768, 1440]) await subscriptionPaint({ page, role: "operator", width, theme, readOnly: true, name: "subscription-readonly" });
      }
      if (variant.readOnly) assert.equal((await post("model-role-edit", "preview", { scope: "default", role: "editor", model: MODEL_REFS.candidate })).status, 403);
      if (variant.empty) await navigate("/spend/models");
      if (variant.empty) assert.ok(await evaluate("document.querySelector('main').textContent.includes('No role is set')"));
      if (variant.longNames) for (const value of fixture.records.values()) { await navigate("/spend/models/edit"); assert.ok(value.canary === undefined || await evaluate(`document.body.innerHTML.includes(encodeURIComponent(${JSON.stringify(value.jobId)}))`), "Full long run references remain present"); }
      if (variant.longNames) {
        await tab.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 900, deviceScaleFactor: 1, mobile: true });
        await navigate("/spend/models/edit"); await openPart("p-wmec-role"); await click('#p-wmec-role .wf-views a[href*="role=eeee"]'); await until("location.search.includes('role=eeee')&&document.readyState==='complete'");
        const button = await evaluate("(()=>{const e=document.querySelector('#p-wmec-role .wf-views a[aria-current]'),r=e.getBoundingClientRect(),card=e.closest('.wf-card').getBoundingClientRect(),range=document.createRange();range.selectNodeContents(e);return{text:e.textContent,left:r.left,right:r.right,cardLeft:card.left,cardRight:card.right,height:r.height,width:document.scrollingElement.scrollWidth,lines:[...range.getClientRects()].map(line=>({left:line.left,right:line.right})),ellipsis:getComputedStyle(e).textOverflow};})()");
        assert.ok(button.text.includes("e".repeat(32)), "The longest accepted role is drawn completely");
        assert.ok(button.left >= button.cardLeft && button.right <= button.cardRight, "The complete role tab fits its phone card");
        assert.ok(button.lines.length && button.lines.every(line => line.left >= button.left - 1 && line.right <= button.right + 1), "Every rendered line of the role tab fits it");
        assert.notEqual(button.ellipsis, "ellipsis");
        assert.ok(button.width <= 320); await capture("models-long-edit-dark-320");
      }
      await fixture.close(); fixture = null;
    }
    if (shots) writeFileSync(join(shots, "subscription-style-checks.json"), `${JSON.stringify(subscriptionStyleChecks, null, 2)}\n`);
    return { ok: true, paints, subscription: "safe roles, complete phone fields, quota/staleness/trial counterexamples, real clipboard write, no-JavaScript facts", csp: "production header and negative control", writes: "preview, confirm, undo, stale, expired and role/read-only refusals" };
  } catch (error) { error.stack = `Models browser (${stage}): ${error.stack}`; throw error; }
  finally {
    await tab?.close().catch(() => {});
    if (browser) { await browser.close(); browser.removeSingleton(); }
    for (const child of children) child.kill("SIGKILL");
    await fixture?.close(); rmSync(work, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = findChrome(), chrome = typeof found === "string" ? found : found?.path;
  const shots = process.argv.indexOf("--shots");
  checkModelsBrowser({ chrome, shots: shots >= 0 ? process.argv[shots + 1] : null }).then(result => console.log(JSON.stringify(result)), error => { console.error(error.stack); process.exitCode = 1; });
}
