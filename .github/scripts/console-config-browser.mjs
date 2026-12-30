/** Configuration's real DOM interactions under the production CSP (#750). HTTP answers are canned;
 * the actual action planners and persistence are verified separately by the action tests. */
import { windowWas } from "../../admin/src/console/shell-geometry.mjs";

const ensure = (ok, why) => {
  if (!ok) throw new Error(why);
};
export async function checkConfigBrowser({
  browser,
  docs,
  origin,
  openPage,
  clockMs,
}) {
  const results = [];
  const run = async (
    name,
    pageName,
    check,
    { width = 1440, theme = "light", noScript = false, docOverride = null } = {},
  ) => {
    const doc = docOverride ?? docs.find(
      (d) =>
        d.page === pageName &&
        d.role === "operator" &&
        !d.file.startsWith("panels/"),
    );
    const result = {
      run: {
        key: `config-browser-${name}`,
        doc: doc ?? { id: name, path: name, page: pageName, role: "operator" },
        label: "configuration browser behavior",
      },
      failures: [],
      notes: [],
    };
    results.push(result);
    let target;
    try {
      ensure(doc, `${pageName} fixture absent`);
      const page = await openPage({
        browser,
        key: name,
        url: origin + doc.path,
        metrics: {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: width < 760,
        },
        emulated: theme,
        clockMs,
        noScript,
      });
      target = page.t;
      await check(page);
      const errors = await page.evaluate(
        `({csp:window.__pdCsp||[],errors:window.__pdErrors||[]})`,
      );
      ensure(
        !errors.csp.length && !errors.errors.length,
        JSON.stringify(errors),
      );
    } catch (e) {
      result.failures.push(`${name}: ${e.message}`);
    } finally {
      if (target) await target.close().catch(() => {});
    }
  };
  // Settings, calm (#1717): its six parts, each in the frame, the search in one place, and nothing wider than the window.
  for (const width of [390, 800, 1440])
    for (const theme of ["light", "dark"])
      await run(
        `paint-config-${width}-${theme}`,
        "config",
        async ({ evaluate }) => {
          const wrong = await evaluate(
            `(()=>{const seen=(e)=>e.getClientRects().length>0,finds=[...document.querySelectorAll('input[name="q"]')].filter(seen),cards=[...document.querySelectorAll('main .wf-card')].filter(seen),btn=document.querySelector('main .wf-card .btn'),main=document.querySelector('main'),ms=getComputedStyle(main),inner=main.clientWidth-parseFloat(ms.paddingLeft)-parseFloat(ms.paddingRight);const narrow=cards.filter(e=>!(e.getBoundingClientRect().width>=(${width}<760?inner*.8:260)));return Object.entries({['one search, not '+finds.length]:finds.length===1,'no side list':!document.querySelector('.st__nav'),'its six parts':['con','safe','tell','gen','tools','rest'].every(id=>document.getElementById('p-wsec-'+id)?.querySelector('.wf-card')),'round cards':cards.every(e=>parseFloat(getComputedStyle(e).borderRadius)>=10),['wide cards: '+narrow.map(e=>e.innerText.slice(0,20)+' '+Math.round(e.getBoundingClientRect().width)).join(', ')]:narrow.length===0,'its own font':btn&&getComputedStyle(btn).fontFamily!=='Times New Roman','no wider than the window':document.scrollingElement.scrollWidth<=${width}}).filter(([,ok])=>!ok).map(([name])=>name)})()`,
          );
          ensure(Array.isArray(wrong) && wrong.length === 0, `Settings misses: ${JSON.stringify(wrong)}`);
        },
        { width, theme },
      );
  // Defaults for every job stands beside no list of sections: its cards fill the frame, and nothing is wider than the window (issue #1722).
  for (const width of [390, 800, 1440])
    for (const theme of ["light", "dark"])
      await run(
        `paint-settings-defaults-${width}-${theme}`,
        "settings-defaults",
        async ({ evaluate }) => {
          ensure(
            await evaluate(
              `(()=>{const cards=[...document.querySelectorAll('main .wf-card')].filter(e=>e.getClientRects().length>0),btn=document.querySelector('main .wf-card .btn');return document.querySelector('.st__nav')===null&&cards.length>=4&&cards.every(e=>parseFloat(getComputedStyle(e).borderRadius)>=10&&e.getBoundingClientRect().width>=260)&&!!btn&&getComputedStyle(btn).fontFamily!=='Times New Roman'&&document.scrollingElement.scrollWidth<=${width};})()`,
            ),
            "The cards of Defaults for every job or its responsive layout is absent",
          );
        },
        { width, theme },
      );
  const mockPosts = `(()=>{const original=window.fetch;window.__configPosts=[];window.fetch=(url,opts)=>{if(String(url).startsWith('/api/act/')){window.__configPosts.push({url:String(url),body:JSON.parse(opts.body)});return Promise.resolve({ok:false,status:400,json:async()=>({error:'flow must name an available skill. Nothing was changed.',field:'flow'})});}return original(url,opts);};})()`;
  // Issue #1710: an automation's Edit tab and New automation are lines, each opening in place in its card's frame, its lists in the
  // console's font, and nothing wider than the window.
  for (const pageName of ["trigger-edit", "trigger-add"]) for (const width of [390, 800, 1440])
    for (const theme of ["light", "dark"])
      await run(
        `paint-${pageName}-${width}-${theme}`,
        pageName,
        async ({ evaluate }) => {
          ensure(
            await evaluate(
              `(()=>{const lines=[...document.querySelectorAll('.sets details[data-setting]')],card=lines[0]&&lines[0].closest('.wf-card'),select=document.querySelector('.sets select');lines.forEach(d=>{d.open=true;});const summary=lines[0]&&lines[0].querySelector('summary');return !!card&&lines.length>=8&&summary.getBoundingClientRect().height>=${width > 988 ? 36 : 32}&&parseFloat(getComputedStyle(card).borderRadius)>=10&&!!select&&getComputedStyle(select).fontFamily!=='Times New Roman'&&document.scrollingElement.scrollWidth<=${width};})()`,
            ),
            "The page's setting lines, frame or responsive layout is absent",
          );
        },
        { width, theme },
      );
  // Issue #1710: what New automation says of itself follows its fields as they are typed: its steps, what saving does, and the line of
  // the field; and Save, which stands beside the form, sends it.
  await run("new-steps-follow", "trigger-add", async ({ evaluate }) => {
    await evaluate(mockPosts);
    const said = await evaluate(`(()=>{const f=document.querySelector('#wae-new'),type=(n,v)=>{const e=[...f.querySelectorAll('[name="'+n+'"]')].find(x=>!x.disabled);if(e.type==='checkbox')e.checked=v;else e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));};type('labels','pi:docs, pi:site');type('flow','docs');type('maxCostUsd','2.50');type('reviewOn',true);const t=(id)=>document.querySelector(id).innerText.replace(/\\s+/g,' ');const one={does:t('#p-wanc-does'),save:t('#p-wanc-save'),line:t('#wanc-does summary')};type('kind','comment');type('phrase','@pi please');return {...one,after:t('#p-wanc-does'),every:t('#p-wanc-save')};})()`);
    ensure(said.does.includes("pi:docs or pi:site, in any repository") && said.does.includes("with the skill docs") && said.does.includes("A review") && !said.does.includes("The checks run"), `the steps do not follow the fields: ${said.does}`);
    ensure(said.save.includes("A run may pay $2.50") && said.line.includes("the skill docs"), `what saving does, or a line, does not follow: ${said.save} | ${said.line}`);
    ensure(said.after.includes("Someone writes a phrase") && said.after.includes("@pi please, in any repository") && !said.after.includes("pi:docs") && said.every.includes("The phrase starts it"), `another event leaves the last one's words: ${said.after}`);
    await evaluate(`document.querySelector('#p-wanc-save button[type="submit"]').click()`);
    await evaluate(`new Promise(r=>setTimeout(r,60))`, true);
    const posted = await evaluate(`window.__configPosts.at(-1)`);
    ensure(posted?.url === "/api/act/automation-add/preview" && posted.body.trigger?.phrase === "@pi please" && posted.body.trigger.flow === "docs", "Save beside the form did not send it");
  });
  // No forge set up: the forge list is required and holds nothing, so Save sends nothing, never a default forge.
  await run("no-webhook-blocks-submit", "trigger-add", async ({evaluate}) => {
    ensure(await evaluate(`(()=>{const f=document.querySelector('form[data-action="automation-add"][data-structured="trigger"]');f.querySelector('[name="flow"]').value='triage';const forge=f.querySelector('[name="forge"]');let submits=0;f.addEventListener('submit',()=>submits++);f.requestSubmit();return forge.options.length===0&&forge.validity.valueMissing&&submits===0;})()`), "An absent webhook still permits an implicit default forge submission");
  }, {docOverride:docs.find(d=>d.file.endsWith("trigger-editor-no-webhook.operator.html"))});
  // Each event of a forge on New automation shows its own fields alone and posts the person's add with them, the turn limit a number.
  await run("kind-forge-and-preview", "trigger-add", async ({ evaluate }) => {
    await evaluate(mockPosts);
    for (const kind of ["label", "comment", "pull_request", "issue"]) {
      const answer = await evaluate(
        `(()=>{const f=document.querySelector('form[data-action="automation-add"][data-structured="trigger"]'),set=(n,v)=>{const es=[...f.elements].filter(e=>e.name===n&&!e.disabled);if(es[0])es[0].value=v;};set('kind',${JSON.stringify(kind)});f.querySelector('[name="kind"]').dispatchEvent(new Event('change',{bubbles:true}));set('flow','triage');set('phrase','@pi');set('labels','pi');set('action','opened');set('number','42');set('maxTurns','40');f.requestSubmit();return [...f.querySelectorAll('[data-trigger-kind]')].filter(e=>!e.hidden).map(e=>e.dataset.triggerKind);})()`,
      );
      ensure(answer.length === 1 && answer[0] === kind, `${kind}: unrelated kind fields remain visible`);
      await evaluate(`new Promise(r=>setTimeout(r,60))`, true);
      const posted = await evaluate(`window.__configPosts.at(-1)`);
      ensure(posted?.url === "/api/act/automation-add/preview" && posted.body.trigger?.kind === kind, `${kind}: fields were not packed as the add contract`);
      ensure(posted.body.trigger.maxTurns === 40, `${kind}: maxTurns lost its numeric type`);
      ensure(!("folder" in posted.body.trigger) && !("task" in posted.body.trigger) && !("id" in posted.body.trigger), `${kind}: a schedule's fields leaked into the add`);
      for (const other of ["phrase", "action", "number", "reviewState"]) if (({ comment: ["phrase"], pull_request: ["action", "reviewState"], issue: ["number"] })[kind]?.includes(other) !== true) ensure(!(other in posted.body.trigger) || posted.body.trigger[other] === undefined, `${kind}: ${other} of another event leaked into the add`);
    }
    // The planner names the field it refuses, and the page says it there, opened, and focuses it.
    ensure(
      await evaluate(`(()=>{const f=document.querySelector('form[data-action="automation-add"][data-structured="trigger"]'),c=f.querySelector('[name="flow"]');return c.getAttribute('aria-invalid')==='true'&&!!document.getElementById(c.getAttribute('aria-describedby'))&&document.activeElement===c&&c.closest('details').open;})()`),
      "Refusal was not associated with and focused on its field",
    );
  });
  // A schedule is its own page: its name in the file, its pattern, its folder and its task, and no flag a schedule cannot take.
  await run("schedule-preview", "trigger-add", async ({ evaluate }) => {
    await evaluate(mockPosts);
    await evaluate(`(()=>{const f=document.querySelector('form[data-action="automation-add"][data-structured="trigger"]'),set=(n,v)=>{const e=[...f.elements].find(x=>x.name===n);if(e)e.value=v;};set('flow','tidy');set('id','nightly');set('pattern','0 3 * * *');set('folder','/allowed/repo');set('task','Review');f.requestSubmit();})()`);
    await evaluate(`new Promise(r=>setTimeout(r,60))`, true);
    const posted = await evaluate(`window.__configPosts.at(-1)`);
    ensure(posted?.url === "/api/act/automation-add/preview" && posted.body.trigger?.kind === "cron" && posted.body.trigger.pattern === "0 3 * * *" && posted.body.trigger.task === "Review", "a schedule's fields were not packed as the add contract");
    ensure(!("statusComment" in posted.body.trigger) && !("recover" in posted.body.trigger), "a schedule sent a flag it cannot take");
  }, {docOverride:docs.find(d=>d.file.endsWith("automation-new-schedule.operator.html"))});
  // Issue #1359 (row 6): the watch form shows a way of reading's boxes while it is picked, and sends them alone, every box it draws
  // whole (an emptied one as empty), so its planner tells emptied from left as it was.
  await run("watch-form-preview", "trigger-add", async ({ evaluate }) => {
    await evaluate(mockPosts);
    const shown = await evaluate(`(()=>{const f=document.querySelector('form[data-action="watch-set"]');f.querySelector('input[name="pull"][value="loki"]').click();return [...f.querySelectorAll('[data-shown-with]')].filter(e=>!e.hidden).map(e=>e.dataset.shownWith);})()`);
    ensure(JSON.stringify(shown) === JSON.stringify(["finding", "loki", "investigate"]), `the kind of delivery, Loki and an investigation alone should show: ${JSON.stringify(shown)}`);
    await evaluate(`(()=>{const f=document.querySelector('form[data-action="watch-set"]'),set=(n,v)=>{const e=[...f.elements].find(x=>x.name===n&&!x.closest('[hidden]'));if(e)e.value=v;};set('sourceId','edge-logs');set('secretEnv','WATCH_EDGE_SECRET');set('url','https://loki.internal');set('query','{service="edge"}');set('says','service=edge');set('ruleId','edge-5xx');set('fingerprint','service');set('window','10m');set('cooldown','1h');set('perDay','6');f.requestSubmit();})()`);
    await evaluate(`new Promise(r=>setTimeout(r,60))`, true);
    const posted = await evaluate(`window.__configPosts.at(-1)`);
    ensure(posted?.url === "/api/act/watch-set/preview" && posted.body.pull === "loki" && posted.body.url === "https://loki.internal" && posted.body.sourceId === "edge-logs", `the watch form's boxes were not sent: ${JSON.stringify(posted)}`);
    ensure(!("path" in posted.body) && !("unit" in posted.body) && posted.body.maxBodyBytes === "" && posted.body.mode === "investigate" && "flow" in posted.body, `a way not picked was sent, or an empty box left out: ${JSON.stringify(posted.body)}`);
    const issue = await evaluate(`(()=>{const f=document.querySelector('form[data-action="watch-set"]');f.querySelector('input[name="mode"][value="issue"]').click();return [...f.querySelectorAll('[data-shown-with]')].filter(e=>!e.hidden).map(e=>e.dataset.shownWith);})()`);
    ensure(JSON.stringify(issue) === JSON.stringify(["finding", "loki"]), `an issue rule hides an investigation's boxes: ${JSON.stringify(issue)}`);
  }, { docOverride: docs.find((d) => d.file.endsWith("automation-new-watch.operator.html")) });
  // The learning form sends a ticked watch rule in one list, and only the picked mode's boxes.
  await run("learn-form-preview", "trigger-add", async ({ evaluate }) => {
    await evaluate(mockPosts);
    await evaluate(`(()=>{const f=document.querySelector('form[data-action="dispatcher-set"]');f.querySelector('input[name="reads"][value="deploys"]').click();f.querySelector('[name="id"]').value='edge-dispatch';f.requestSubmit();})()`);
    await evaluate(`new Promise(r=>setTimeout(r,60))`, true);
    const posted = await evaluate(`window.__configPosts.at(-1)`);
    ensure(posted?.url === "/api/act/dispatcher-set/preview" && posted.body.dmode === "shadow" && JSON.stringify(posted.body.reads) === JSON.stringify(["deploys"]), `the learning form's list was not sent: ${JSON.stringify(posted)}`);
    ensure(!("wfReads" in posted.body) && !("stepModel" in posted.body) && !("wakes" in posted.body), `a mode not picked was sent: ${JSON.stringify(posted.body)}`);
  }, { docOverride: docs.find((d) => d.file.endsWith("automation-new-learning.operator.html")) });
  // Every box of every answer stands inside its part when its fold is open, on a phone and on a wide screen: a table of four
  // columns in half a part once scrolled all but the first out of sight.
  for (const width of [390, 1440])
    await run(`learn-answers-${width}`, "trigger-add", async ({ evaluate }) => {
      const out = await evaluate(`(()=>{const part=document.querySelector('form[data-action="dispatcher-set"] .ae-form');part.querySelectorAll('details.wf-fold').forEach(d=>{d.open=true;});const box=part.getBoundingClientRect();const outside=[...part.querySelectorAll('input[name^="opt"],input[name^="at"],input[name^="means"],input[name^="would"]')].filter(e=>{const r=e.getBoundingClientRect();return r.width<40||r.left<box.left-1||r.right>box.right+1;}).map(e=>e.name);return {outside,wide:document.scrollingElement.scrollWidth<=${width}};})()`);
      ensure(out.outside.length === 0 && out.wide, `an answer's box stands out of sight: ${JSON.stringify(out)}`);
    }, { width, docOverride: docs.find((d) => d.file.endsWith("automation-new-learning-shadow.operator.html")) });
  await run(
    "sections-without-javascript",
    "config",
    async ({ evaluate }) => {
      ensure(
        await evaluate(`["connections","defaults","notifications","integrations","access","updates","backup","audit"].every(s=>[...document.querySelectorAll('main a[href="/settings/'+s+'"]')].some(a=>a.getClientRects().length>0))&&document.querySelector('[data-theme-toggle]').hidden`),
        "Without a script the sections of Settings are gone, or a switch shows that only a script can work",
      );
    },
    { noScript: true },
  );
  await run(
    "facts-without-javascript",
    "settings-defaults",
    async ({ evaluate }) => {
      ensure(
        await evaluate(
          `document.querySelectorAll('#p-wdfc-xall tbody tr').length>=14&&!!document.getElementById('p-wdfc-xwin')&&!!document.getElementById('p-wdfc-xlim')&&document.querySelector('[data-theme-toggle]').hidden&&[...document.querySelectorAll('main form[data-action]')].every(f=>!f.hasAttribute('action')&&!f.hasAttribute('method'))`,
        ),
        "Without a script the settings, the pauses or the limits are gone, or a form would send something",
      );
    },
    { noScript: true },
  );
  return results;
}
