/** #771: real browser interactions against the actual console routes, guards, script, CSS and CSP. Zero paid work. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { openChrome } from "../../launch/chrome-pipe.mjs";
import { clickOn, loadPage } from "./browser-input.mjs";
import { EDGE_SLACK, chromeLaunchArgs, findChrome, measureSource, widthVerdict } from "./console-width-check.mjs";
import { parseSandboxOpenUrl } from "../../worker/src/opener-protocol.mjs";
import { startSandboxBrowserFixture, SANDBOX_BROWSER_TOKENS } from "../../admin/test/helpers/sandbox-browser.mjs";
import { SECURITY_HEADERS } from "../../admin/src/console/headers.mjs";

export async function checkSandboxBrowser({ chrome, shots = null, sandbox = process.env.GITHUB_ACTIONS !== "true" } = {}) {
  const work = mkdtempSync(join(tmpdir(), "pd-sandbox-browser-")), children = new Set();
  let fixture, extraFixture, browser, tab, keeperAbort, keeperReader, stage = "startup";
  try {
    fixture = await startSandboxBrowserFixture(work, { browser: true });
    mkdirSync(join(work, "browser"));
    browser = await openChrome({ chrome, work: join(work, "browser"), children, env: { HOME: process.env.HOME }, extraArgs: chromeLaunchArgs({ sandbox }), resolverRules: "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", captureStderr: true });
    tab = await browser.openTarget(); await tab.send("Page.enable"); await tab.send("Runtime.enable"); await tab.send("Network.enable");
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__sandboxCsp=[]; addEventListener('securitypolicyviolation',e=>window.__sandboxCsp.push(e.violatedDirective+':'+e.blockedURI));" });
    const evaluate = async (expression) => {
      let r;
      for (let attempt = 0; attempt < 20; attempt++) {
        try { r = await tab.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); break; }
        catch (error) { if (!/navigated|context|closed/.test(error.message) || attempt === 19) throw error; await new Promise((resolve) => setTimeout(resolve, 50)); }
      }
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ": " + r.exceptionDetails.exception?.description);
      return r.result.value;
    };
    const until = async (expression) => {
      const end = Date.now() + 10000;
      while (Date.now() < end) {
        if (await evaluate(`Boolean(${expression})`)) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(expression + " failed: " + await evaluate("JSON.stringify({url:location.href,slot:document.querySelector(\"#confirm-slot\")?.innerText,focus:document.activeElement?.outerHTML.slice(0,300)})"));
    };
    const navigate = async (path) => {
      const got = await loadPage({ browser, tab, server: fixture.server, url: fixture.origin + path, what: "sandbox", responseOf: (response) => response.url.startsWith(fixture.origin + "/") && new URL(response.url).pathname === path.split("?")[0] });
      const headers = Object.fromEntries(Object.entries(got.headers).map(([name, value]) => [name.toLowerCase(), value]));
      assert.equal(headers["content-security-policy"], SECURITY_HEADERS["content-security-policy"], "the actual document response carries the production CSP");
      await until(`location.origin === ${JSON.stringify(fixture.origin)} && location.pathname === ${JSON.stringify(path.split("?")[0])} && document.readyState === 'complete'`);
      if (stage !== "no JavaScript") await evaluate("document.fonts.ready.then(()=>true)");
    };
    const click = (selector) => clickOn({ tab, evaluate, selector });
    /** Issue #1713: a part behind a line of the page opens by its own address, as that line opens it. */
    const openPart = async (id) => { await evaluate(`location.hash=${JSON.stringify("#" + id)}`); await until(`document.getElementById(${JSON.stringify(id)})?.getClientRects().length>0`); };
    /** Every part at once, for what holds of the whole page. */
    const openParts = () => evaluate("document.querySelectorAll('.rg-part>section').forEach(e=>e.setAttribute('data-part-open',''))");
    const type = async (selector, text) => { await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.select();})()`); await tab.send("Input.insertText", { text }); };
    const login = async (role) => {
      await navigate("/login"); await until("document.querySelector('#login-form') && !document.querySelector('#login-form').hidden");
      await evaluate("document.querySelector('#login-form').closest('details').open = true"); // the token form is folded under the code's (issue #1362)
      await type("#token", SANDBOX_BROWSER_TOKENS[role]); await click("#login-form button"); await until("location.pathname === '/'");
    };
    const shot = async (name) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      await evaluate("window.scrollTo(0,0)");
      await new Promise((resolve) => setTimeout(resolve, 50));
      const metrics = await tab.send("Page.getLayoutMetrics");
      const box = metrics.cssContentSize ?? metrics.contentSize;
      assert.ok(box.width > 0 && box.width <= 2000 && box.height > 0 && box.height < 30000, `${name}: sensible complete-page capture bounds ${JSON.stringify(box)}`);
      // An explicit page clip also captures correctly after a confirm has scrolled to its action card.
      const r = await tab.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: box.width, height: box.height, scale: 1 } }, 60_000);
      writeFileSync(join(shots, `${name}.png`), Buffer.from(r.data, "base64"));
      writeFileSync(join(shots, `${name}.probe.json`), JSON.stringify(await evaluate("({width:innerWidth,height:innerHeight,canvas:getComputedStyle(document.body).getPropertyValue('--canvas').trim(),fonts:document.fonts.status,font:getComputedStyle(document.body).fontFamily,sheets:[...document.styleSheets].map(s=>({href:s.href,rules:s.cssRules.length})),csp:window.__sandboxCsp||[],browserLinks:[...document.querySelectorAll('.sandbox-browser')].map(a=>({href:a.href,visible:a.getClientRects().length>0})),nativeLinks:[...document.querySelectorAll('a[href^=\"pi-dispatch-open:\"]')].map(a=>({href:a.href,visible:a.getClientRects().length>0}))})"), null, 2));
    };
    await login("operator");
    const path = "/runs/sandboxes?id=gh-9575&host=mini1&repo=acme/web&index=0&ref=HEAD";
    stage = "CSP negative control";
    await navigate(path);
    await evaluate("window.__sandboxInlineRan=false;const probe=document.createElement('script');probe.textContent='window.__sandboxInlineRan=true';document.head.appendChild(probe)");
    await until("window.__sandboxCsp.some(x=>x.startsWith('script-src')&&x.endsWith(':inline'))");
    assert.equal(await evaluate("window.__sandboxInlineRan"), false, "the real policy blocks an inline script instead of merely carrying an unused header");
    await navigate(path); // A fresh document clears the intentional violation before positive interactions.
    const measurements = [];
    for (const theme of ["light", "dark"]) for (const width of [320, 375, 390, 760, 761, 800, 1024, 1440, 1600]) {
      stage = `render ${theme} ${width}`;
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      await navigate(path);
      await until("document.querySelector('[data-action=sandbox-prepare]')");
      // What stands in sight before a line is pressed: the sandbox the address names, the shell that is open on it, and the ways on.
      assert.deepEqual(await evaluate("[...document.querySelectorAll('section[data-panel][id^=\"p-wsbc-\"]')].filter(e=>e.children.length&&e.getClientRects().length).map(e=>e.id)"), ["p-wsbc-one", "p-wsbc-open", "p-wsbc-rest"]);
      assert.equal(await evaluate("[...document.querySelectorAll('.sandbox-browser')].filter(e=>e.getClientRects().length).length"), width > 760 ? 1 : 0, "the browser's route stands with the sandbox it is of, and never on a phone");
      assert.equal(await evaluate("[...document.querySelectorAll('[data-action=sandbox-end] button')].filter(e=>e.getClientRects().length).length"), 1, "End too, at every width");
      await openParts();
      const m = await evaluate(`(()=>{const b=getComputedStyle(document.body);const links=[...document.querySelectorAll('a[href^="pi-dispatch-open:"]')];return {width:document.documentElement.scrollWidth,canvas:b.getPropertyValue('--canvas').trim(),fontReady:document.fonts.status,font:b.fontFamily,cardRadius:getComputedStyle(document.querySelector('.wf-card')).borderRadius,links:links.map(a=>({href:a.href,visible:a.getClientRects().length>0})),browserLinks:[...document.querySelectorAll('.sandbox-browser')].map(a=>({href:a.href,visible:a.getClientRects().length>0,target:a.target,rel:a.rel})),csp:window.__sandboxCsp};})()`);
      assert.ok(m.width <= width + 1, `Sandboxes ${theme} ${width} overflowed to ${m.width}`);
      assert.equal(m.canvas, theme === "light" ? "#edeeec" : "#000000"); assert.equal(m.fontReady, "loaded"); assert.equal(m.cardRadius, "26px"); assert.deepEqual(m.csp, []);
      const factWidths = await evaluate("[...document.querySelectorAll('.wf-props dd')].filter(e=>e.textContent.trim()).map(e=>e.getBoundingClientRect().width)");
      assert.ok(factWidths.length >= 8, "the opened workspace's facts and the plan's are drawn");
      assert.ok(factWidths.every((w) => w >= 80), `Sandboxes ${width}: readable fact values, minimum ${Math.min(...factWidths)}px`);
      assert.ok(m.links.length >= 3); for (const link of m.links) { parseSandboxOpenUrl(link.href); assert.equal(link.visible, width > 760); }
      const browserExplanation = await evaluate("document.querySelector('#p-wsbc-how').innerText");
      assert.ok(browserExplanation.includes("760 pixels") && browserExplanation.includes("copy the command"));
      assert.equal(browserExplanation.includes("Open in browser stands beside"), width > 760, "the phone explains its copy fallback instead of directing people to a hidden control");
      assert.equal(m.browserLinks.length, 2, "the shell's own line and the shells in full");
      for (const link of m.browserLinks) {
        assert.equal(new URL(link.href).pathname + new URL(link.href).search, "/sandbox/gateway/launch?host=mini1&id=gh-9575", "only the live shell receives a browser CTA; kept/prepared workspaces keep their native route");
        assert.equal(link.visible, width > 760);
        assert.equal(link.target, "_blank"); assert.ok(link.rel.includes("noopener"));
      }
      if (width <= 760) {
        await evaluate("document.querySelector('.sandbox-browser').focus()");
        assert.equal(await evaluate("document.activeElement?.matches('.sandbox-browser')"), false, "phone browser CTA is unfocusable");
        await evaluate("document.querySelector('a[href^=\"pi-dispatch-open:\"]').focus()");
        assert.equal(await evaluate("document.activeElement?.matches('a[href^=\"pi-dispatch-open:\"]')"), false, "phone opener is unfocusable");
      }
      measurements.push({ theme, width, ...m });
      if ([375, 1024, 1440].includes(width)) await shot(`sandboxes-${theme}-${width}`);
    }
    for (const theme of ["light", "dark"]) for (const state of ["off", "unavailable"]) {
      stage = `browser fallback ${state} ${theme}`;
      await tab.send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 1000, deviceScaleFactor: 1, mobile: false });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      fixture.browserView.enabledHosts = [];
      if (state === "unavailable") fixture.browserView.problem = "Browser-terminal information could not be read. Use the native terminal route.";
      else delete fixture.browserView.problem;
      await navigate(path); await openParts();
      assert.equal(await evaluate("document.querySelectorAll('.sandbox-browser').length"), 0);
      assert.ok(await evaluate("document.querySelectorAll('a[href^=\"pi-dispatch-open:\"]').length>=3 && document.querySelectorAll('[data-sandbox-command]').length>=2"), "gateway failure never removes native openers or commands");
      assert.ok(await evaluate(`document.querySelector('#p-wsbc-how').innerText.includes(${JSON.stringify(state === "off" ? "No host is enrolled" : "could not be read")})`));
      assert.equal(fixture.effects.queued.length, 0); assert.equal(fixture.effects.ended.length, 0);
      await shot(`sandboxes-browser-${state}-${theme}-1024`);
    }
    fixture.browserView.enabledHosts = ["mini1"]; delete fixture.browserView.problem;
    const exceptional = ["long-names", "failed", "pending", "preparing", "ready", "refused", "unknown"];
    const originalId = fixture.inventory.hosts[0].rows[0].id;
    const longId = "gh-" + "a".repeat(190), requestId = "sb-" + "e".repeat(32);
    for (const theme of ["light", "dark"]) for (const width of [320, 375, 1024, 1440]) for (const state of exceptional) {
      stage = `exception ${state} ${theme} ${width}`;
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
      await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
      fixture.inventory.hosts[0].rows[0].id = state === "long-names" ? longId : originalId;
      fixture.requests.set(requestId, { id: requestId, host: "mini1", state, ...(state === "ready" ? { result: { id: requestId, host: "mini1", backend: "local", until: fixture.inventory.hosts[0].rows[0].until, pinned: false } } : state === "refused" ? { message: "The host's image, size, venue, egress or retention changed; preview the sandbox again." } : {}) });
      fixture.advance();
      await navigate(state === "long-names" ? `/runs/sandboxes?${new URLSearchParams({ id: longId, host: "mini1", repo: "owner/" + "repository-with-a-long-name-".repeat(5), index: "0", ref: "HEAD" })}` : `/runs/sandboxes?${new URLSearchParams({ id: originalId, host: "mini1", request: requestId })}`);
      await openParts();
      const identifier = state === "long-names" ? longId : requestId;
      const identifierSelector = state === "long-names" ? "#p-wsbc-all a.code" : "#p-wsbc-one .banner__s .code";
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(identifierSelector)})?.textContent`), identifier, "the complete identifier remains visible, without shortening the counterexample");
      const measured = await evaluate(measureSource(width, EDGE_SLACK));
      const verdict = widthVerdict(measured, width);
      assert.equal(verdict.ok, true, `${stage}: ${JSON.stringify(verdict)}`);
      assert.deepEqual(await evaluate("window.__sandboxCsp"), []);
      if ([320, 375].includes(width) || state === "long-names" && width === 1024) await shot(`sandboxes-${state}-${theme}-${width}`);
    }
    fixture.inventory.hosts[0].rows[0].id = originalId;
    fixture.advance();
    if (shots) {
      for (const theme of ["light", "dark"]) for (const width of [375, 1024, 1440]) {
        stage = `companion captures ${theme} ${width}`;
        await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 760 });
        await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
        for (const [name, url] of [["run", "/run?id=gh-9575"], ["host", "/fleet/host/settings?name=mini1#p-whsc-f5"]]) {
          await navigate(url); await until(name === "host" ? "document.querySelector('#p-whsc-f5:target')" : "document.querySelector('[data-sandbox-command]')");
          if (name === "run") {
            const widths = await evaluate("[...document.querySelectorAll('.fact dd')].filter(e=>e.textContent.trim()).map(e=>e.getBoundingClientRect().width)");
            assert.ok(widths.every((w) => w >= 80), `Run ${width}: readable fact values, minimum ${Math.min(...widths)}px`);
          } else {
            const command = await evaluate("(()=>{const e=document.querySelector('#p-whsc-f5 .cmd code');return {text:e.textContent,width:e.getBoundingClientRect().width,scroll:e.scrollWidth}})()");
            assert.equal(command.text, "pi-dispatch opener install --config sandbox-hosts.json");
            assert.ok(command.scroll <= command.width + 1, `Host ${width}: the complete opener setup command wraps inside its card`);
          }
          assert.deepEqual(await evaluate("window.__sandboxCsp"), []);
          await shot(`${name}-${theme}-${width}`);
        }
      }
    }
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    stage = "live GET drafts";
    const streamReady = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Network.responseReceived" && m.params.response.url.startsWith(fixture.origin + "/api/events?page=sandboxes"), "sandbox live stream connected");
    await navigate(path); await streamReady; await openPart("p-wsbc-fresh");
    const originalImage = fixture.inventory.hosts[0].settings.image;
    // Response headers precede the first applied panel. Prove that application before retaining field identities.
    fixture.inventory.hosts[0].settings.image = "pi-job:initial-sse-ready";
    await fixture.refresh();
    await until("document.querySelector('#p-wsbc-fresh')?.innerText.includes('pi-job:initial-sse-ready')");
    await evaluate("window.__sbRef=document.querySelector('#sb-ref');window.__sbRepo=document.querySelector('#sb-repo')");
    await type("#sb-repo", "acme/draft"); await type("#sb-ref", "feature/draft");
    fixture.inventory.hosts[0].settings.image = "pi-job:live-refresh";
    await fixture.refresh();
    await until("document.querySelector('#p-wsbc-fresh .held')");
    assert.deepEqual(await evaluate("({ref:document.querySelector('#sb-ref').value,repo:document.querySelector('#sb-repo').value,sameRef:window.__sbRef===document.querySelector('#sb-ref'),sameRepo:window.__sbRepo===document.querySelector('#sb-repo'),focus:document.activeElement===window.__sbRef})"), { ref: "feature/draft", repo: "acme/draft", sameRef: true, sameRepo: true, focus: true });
    await click("#p-wsbc-rest h2");
    assert.equal(await evaluate("window.__sbRef===document.querySelector('#sb-ref') && document.querySelector('#sb-ref').value==='feature/draft'"), true, "dirty draft survives leaving its field");
    await shot("sandboxes-live-held");
    await type("#sb-repo", "acme/web"); await type("#sb-ref", "HEAD"); await click("#p-wsbc-rest h2");
    await until("!document.querySelector('#p-wsbc-fresh .held') && document.querySelector('#p-wsbc-fresh').innerText.includes('pi-job:live-refresh')");
    assert.equal(await evaluate("window.__sbRef===document.querySelector('#sb-ref')"), false, "reverted unfocused draft takes the newest actual SSE panel");
    // A port being typed holds the opened workspace's panel, and a row opens another workspace: its document is a real one,
    // held open here, so what is read of the new page is read of the new page.
    await type("#sb-port", "8080:30");
    const workspace = fixture.inventory.hosts[0].rows.find((r) => r.id.startsWith("sb-")).id;
    const pickedWorkspace = fixture.inventory.hosts[0].rows.find((r) => r.id === workspace);
    const originalWorkspaceImage = fixture.inventory.hosts[0].rows[0].image;
    fixture.inventory.hosts[0].rows[0].image = "pi-job:picker-live-refresh";
    pickedWorkspace.image = "pi-job:reviewed-workspace";
    await evaluate("window.__sbPort=document.querySelector('#sb-port')");
    await fixture.refresh(); await until("document.querySelector('#p-wsbc-one .held')");
    assert.equal(await evaluate("window.__sbPort===document.querySelector('#sb-port') && document.activeElement===window.__sbPort && window.__sbPort.value==='8080:30'"), true, "a live update keeps the port being typed");
    const reviewedWorkspace = `new URLSearchParams(location.search).get('id')===${JSON.stringify(workspace)} && document.querySelector('#p-wsbc-one')?.innerText.includes('pi-job:reviewed-workspace')`;
    const documentGate = fixture.holdWorkspaceDocument(workspace);
    try {
      await openPart("p-wsbc-all"); await click(`#p-wsbc-all a[href*="${workspace}"]`);
      await until(`new URLSearchParams(location.search).get('id')===${JSON.stringify(workspace)} && document.readyState==='loading' && !document.querySelector('#p-wsbc-one')`);
      const response = await documentGate.started;
      assert.equal(response.status, 200); assert.equal(response.csp, SECURITY_HEADERS["content-security-policy"]);
      assert.equal(await evaluate(`Boolean(${reviewedWorkspace})`), false, "the exact destination predicate waits while its real document is still parsing");
    } finally { documentGate.release(); }
    await until(reviewedWorkspace);
    // Issue #1360: a port, typed and previewed. While the host's egress policy is on there is a reason and no link; off, one
    // link, whose port the opener's own parser reads. The preview is a GET: nothing is asked of a host.
    stage = "publish a port";
    const portLinks = async () => (await evaluate("[...document.querySelectorAll('a[href^=\"pi-dispatch-open:\"]')].map(a=>a.href)")).map(parseSandboxOpenUrl).filter((l) => l.publish !== undefined);
    const settings = fixture.inventory.hosts[0].settings, egress = settings.egress;
    settings.egress = true; fixture.advance();
    await navigate(`/runs/sandboxes?${new URLSearchParams({ id: workspace, host: "mini1" })}`);
    await type("#sb-port", "8080:3000"); await click("#p-wsbc-one form[method=get] button");
    await until("location.search.includes('publish=8080%3A3000') && document.querySelector('#p-wsbc-one')?.innerText.includes('egress policy is on')");
    assert.deepEqual(await portLinks(), [], "no link carries a port the host would refuse");
    settings.egress = false; fixture.advance();
    await navigate(`/runs/sandboxes?${new URLSearchParams({ id: workspace, host: "mini1", publish: "8080:3000" })}`);
    assert.deepEqual(await portLinks(), [{ verb: "open", id: workspace, host: "mini1", publish: "8080:3000" }]);
    assert.match(await evaluate("document.querySelector('#p-wsbc-one .confirm').innerText"), /127\.0\.0\.1:8080 of mini1/);
    await shot("sandboxes-port");
    settings.egress = egress;
    assert.equal(fixture.effects.queued.length, 0, "reviewing GET choices dispatches no host work");
    fixture.inventory.hosts[0].settings.image = originalImage;
    fixture.inventory.hosts[0].rows[0].image = originalWorkspaceImage;
    fixture.advance();
    await navigate(path); await openPart("p-wsbc-fresh");
    stage = "preparation";
    await type("#sb-ref", "pr:42"); await click("#p-wsbc-fresh form[method=get] button");
    await until("location.search.includes('pr%3A42') && document.querySelector('[data-action=sandbox-prepare]')");
    assert.equal(await evaluate("document.querySelector('[data-action=sandbox-prepare] input[name=ref]').value"), "pr:42");
    await click("[data-action=sandbox-prepare] button"); await until("document.querySelector('[data-confirm]') && !document.querySelector('[data-confirm]').disabled");
    assert.equal(fixture.effects.queued.length, 0, "Preview did not prepare or start a shell");
    await click("[data-cancel]"); assert.equal(fixture.effects.queued.length, 0);
    await click("[data-action=sandbox-prepare] button"); await until("document.querySelector('[data-confirm]') && !document.querySelector('[data-confirm]').disabled");
    // An actual keyboard Enter confirms the focused button; the single-use ticket prevents double dispatch.
    await evaluate("document.querySelector('[data-confirm]').focus()");
    await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
    await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await until("location.search.includes('request=sb-')"); await until("document.body.innerText.includes('is ready')");
    assert.equal(fixture.effects.queued.length, 1); assert.equal(fixture.effects.queued[0].ref, "pr:42"); assert.equal(fixture.effects.queued[0].host, "mini1");
    await shot("sandboxes-prepared");
    stage = "End";
    await navigate(path); await click("[data-action=sandbox-end] button"); await until("document.querySelector('[data-confirm]') && !document.querySelector('[data-confirm]').disabled");
    assert.equal(fixture.effects.ended.length, 0); await click("[data-confirm]"); await until("!document.querySelector('[data-action=sandbox-end]')");
    assert.equal(fixture.effects.ended.length, 1); assert.equal(fixture.effects.ended[0].nonce, "1".repeat(32));
    stage = "Fleet settings";
    await navigate("/fleet/host/settings?name=mini1#p-whsc-f5"); await until("document.querySelector('[data-action=sandbox-host-set]')");
    await type("#whs-t-target", "ops@mini1-new"); await click("[data-action=sandbox-host-set] button"); await until("document.querySelector('[data-confirm]') && !document.querySelector('[data-confirm]').disabled");
    // The page loads itself again after Confirm: until then the field holds what was typed, and leaving the page would race that load.
    assert.equal(fixture.service.hosts().config.hosts.mini1.target, "ops@mini1"); await evaluate("window.__beforeConfirm = true"); await click("[data-confirm]");
    await until("window.__beforeConfirm === undefined && document.readyState === 'complete' && document.querySelector('#whs-t-target')?.value === 'ops@mini1-new'");
    assert.equal(fixture.service.hosts().config.hosts.mini1.target, "ops@mini1-new");
    // By way of another page: the same address with its #part again loads nothing.
    await navigate("/fleet/host?name=mini1"); await navigate("/fleet/host/settings?name=mini1#p-whsc-f5"); await until("document.querySelector('#whs-t-target')?.value === 'ops@mini1-new'"); await shot("host-target-saved");
    const state = await evaluate("fetch('/api/state').then(r=>r.text())"); assert.doesNotMatch(state, /sandboxHosts|sandbox:shell|\"nonce\"|ops@mini1-new/);
    assert.deepEqual(await evaluate("window.__sandboxCsp"), []);
    stage = "incomplete registrations and cleanup warnings";
    // Keep a second authenticated stream subscribed to an old empty view. Freezing only periodic ticks
    // makes the old replay deterministic; subscribe-triggered and explicitly requested ticks still run.
    await fixture.pauseTicks();
    const cookies = await tab.send("Network.getCookies", { urls: [fixture.origin] });
    const cookie = cookies.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    // Issue #1188: the keeper met the token's cap (4) and got 429. The extra streams were the Overview page's, opened
    // just as the sign-in navigated away and kept open by Chrome's back-forward cache until the page closed its stream on
    // pagehide; and the console frees a slot only when it sees the response close. Wait until the console holds no
    // stream beyond the current page's, so a stream that is merely closing cannot fail this, and one that never closes
    // fails naming them.
    const settledBy = Date.now() + 10000;
    while (fixture.liveSize().streams > 1) {
      if (Date.now() > settledBy) throw new Error(`the earlier pages' live streams were still open after 10 s: ${JSON.stringify(fixture.liveSize())}`);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    keeperAbort = new AbortController();
    const keeperSignal = AbortSignal.any([keeperAbort.signal, AbortSignal.timeout(15000)]);
    const warm = await fetch(fixture.origin + "/api/events?page=sandboxes&as=ops.operator&" + path.split("?")[1], { headers: { cookie, accept: "text/event-stream" }, signal: keeperSignal });
    assert.equal(warm.status, 200);
    keeperReader = warm.body.getReader();
    let warmText = "";
    while (!warmText.includes('"id":"p-wsbc-now"')) {
      const part = await keeperReader.read();
      assert.equal(part.done, false, "the second real stream remains subscribed to the warm view");
      warmText += new TextDecoder().decode(part.value);
    }
    assert.match(warmText, /No live sandbox shell was registered/);
    fixture.inventory.sessionsMore = 12; fixture.inventory.sessionsUnreadable = 2; fixture.inventory.noticesUnavailable = true;
    fixture.inventory.notices = [{ host: "mini1", id: "gh-9575", at: fixture.inventory.hosts[0].at, reason: "network-kept" }];
    // Deliberately do not advance the clock: both the view and its five-second data cache are warm.
    const freshDocument = await fetch(fixture.origin + path, { headers: { cookie } }).then((r) => r.text());
    assert.match(freshDocument, /network was kept/);
    const firstOpen = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Network.eventSourceMessageReceived" && m.params.eventName === "panel" && JSON.parse(m.params.data).id === "p-wsbc-now", "first new Sandboxes shell panel");
    const streamResponse = browser.event((m) => m.sessionId === tab.sessionId && m.method === "Network.responseReceived" && m.params.response.url.startsWith(fixture.origin + "/api/events?page=sandboxes"), "new primary Sandboxes subscription");
    firstOpen.catch(() => {}); streamResponse.catch(() => {});
    await navigate(path);
    const firstFrame = await firstOpen;
    assert.equal(keeperSignal.aborted, false, "the old view is still held by the second stream when the first primary frame arrives");
    assert.equal(firstFrame.params.requestId, (await streamResponse).params.requestId, "the first panel belongs to the new primary subscription");
    assert.match(JSON.parse(firstFrame.params.data).html, /network was kept.*incomplete.*No readable shell/s, "the FIRST stream panel must preserve fresh HTTP facts; a later repair cannot excuse stale replay");
    await evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
    await openPart("p-wsbc-now");
    assert.match(await evaluate("document.querySelector('#p-wsbc-now').innerText"), /network was kept.*incomplete.*No readable shell/s);
    assert.equal(await evaluate("document.querySelectorAll('[data-action=sandbox-end]').length"), 0);
    assert.deepEqual(await evaluate("window.__sandboxCsp"), []);
    assert.equal(keeperSignal.aborted, false, "the keeper survived the complete stale-replay counterexample");
    keeperAbort.abort(); await keeperReader.cancel().catch(() => {}); keeperReader = null; keeperAbort = null;
    await shot("sandboxes-cleanup-warning");
    // Native GET selectors and selectable commands survive with the application script disabled.
    stage = "no JavaScript";
    await tab.send("Emulation.setScriptExecutionDisabled", { value: true }); await navigate(path);
    assert.equal(await evaluate("document.querySelector('[data-copy]').hidden"), true);
    assert.match(await evaluate("document.body.innerText"), /require JavaScript/);
    await openPart("p-wsbc-fresh"); await type("#sb-ref", "feature/no-js"); await click("#p-wsbc-fresh form[method=get] button"); await until("location.search.includes('feature%2Fno-js')");
    assert.equal(fixture.effects.queued.length, 1); await shot("sandboxes-no-javascript");
    await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
    stage = "read-only";
    const writableFixture = fixture;
    mkdirSync(join(work, "readonly")); extraFixture = await startSandboxBrowserFixture(join(work, "readonly"), { readOnly: true, browser: true }); fixture = extraFixture;
    await login("operator"); await navigate(path); await openParts(); assert.equal(await evaluate("document.querySelectorAll('[data-action]').length"), 0); assert.equal(await evaluate("document.querySelectorAll('.sandbox-browser').length"), 0); assert.ok(await evaluate("document.querySelector('#p-wsbc-how').innerText.includes('1 host is enrolled')")); await shot("sandboxes-readonly");
    await extraFixture.close(); extraFixture = null; fixture = writableFixture;
    stage = "viewer";
    await login("viewer"); await navigate("/runs"); assert.equal(await evaluate("!!document.querySelector('a[href=\"/runs/sandboxes\"]')"), false);
    await navigate("/runs/sandboxes"); assert.match(await evaluate("document.body.innerText"), /operator/i); assert.doesNotMatch(await evaluate("document.body.innerText"), /gh-9575|ops@mini1/); await shot("sandboxes-viewer-denied");
    for (const url of ["/api/sandbox-hosts", "/api/events?page=sandboxes&as=watcher.viewer"]) assert.equal(await evaluate(`fetch(${JSON.stringify(url)}).then(r=>r.status)`), 403);
    assert.equal(fixture.effects.queued.length, 1);
    return { measurements, exceptionalRenders: exceptional.length * 8, queued: fixture.effects.queued.length, ended: fixture.effects.ended.length };
  } catch (error) { throw new Error(`Sandbox browser ${stage}: ${error.message}; effects ${JSON.stringify({queued:fixture?.effects.queued.length,ended:fixture?.effects.ended.length,requests:fixture?.effects.logs.slice(-10)})}`, { cause: error }); } finally {
    keeperAbort?.abort(); await keeperReader?.cancel().catch(() => {});
    if (tab) await tab.close().catch(() => {}); if (browser) { await browser.close(); browser.removeSingleton(); }
    for (const child of children) child.kill("SIGKILL"); await fixture?.close(); if (extraFixture && extraFixture !== fixture) await extraFixture.close(); rmSync(work, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const chrome = findChrome();
  if (!chrome?.path) { if (process.argv.includes("--require")) throw new Error("Chrome is required"); console.log("SKIP: Chrome is unavailable"); }
  else { const at = process.argv.indexOf("--shots"), out = await checkSandboxBrowser({ chrome: typeof chrome === "string" ? chrome : chrome.path, shots: at < 0 ? null : process.argv[at + 1] }); console.log(`Sandbox browser: ${out.measurements.length} responsive/theme renders, ${out.exceptionalRenders} exceptional renders, real preview/confirm, preparation, End, Fleet settings, role isolation and no-JavaScript GET passed.`); }
}
