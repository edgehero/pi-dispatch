/** The Automations list (#1359, which took the Triggers list of #750) and the read-only hypothetical checker under the real
 * console CSP. Requests are intercepted in-page; endpoint authorization and receiver matching have separate integration tests. */
// A page's phone layout serves up to PAGE_PHONE_MAX beside the sidebar (#1356); a device is emulated as a phone below 760.
import { PAGE_PHONE_MAX } from "../../admin/src/console/shell-geometry.mjs";
const ensure = (value, message) => { if (!value) throw new Error(message); };
export async function checkTriggersBrowser({ browser, docs, origin, openPage, clockMs }) {
  const results = [];
  async function run(name, pageName, role, check, { width = 1440, theme = "light", noScript = false, docOverride = null } = {}) {
    const doc = docOverride ?? docs.find((d) => d.page === pageName && d.role === role && d.file === `${pageName}.${role}.html`);
    const result = { run: { key: `triggers-browser-${name}`, doc: doc ?? { id:name,path:name,page:pageName,role }, label:"the Automations list and the hypothetical checker" }, failures:[],notes:[] };
    results.push(result);
    let target;
    try {
      ensure(doc, `${pageName} ${role} fixture absent`);
      const page = await openPage({ browser, key:name, url:origin+doc.path, metrics:{width,height:1000,deviceScaleFactor:1,mobile:width<760},emulated:theme,clockMs,noScript });
      target=page.t;
      await check(page);
      const errors=await page.evaluate(`({csp:window.__pdCsp||[],errors:window.__pdErrors||[]})`);
      ensure(!errors.csp.length&&!errors.errors.length,JSON.stringify(errors));
    } catch (e) { result.failures.push(`${name}: ${e.message}`); }
    finally { if(target) await target.close().catch(()=>{}); }
  }
  // Issue #1359: the list's rows keep their words readable beside their state at every width, its rows opened too, and the week
  // keeps its seven days, its marks in their tokens and its whole key, on a phone as on a desktop (the card's one strip).
  for(const role of ["operator","viewer"]) for(const width of [390,800,1024,1440]) for(const theme of ["light","dark"])
    await run(`layout-${role}-${width}-${theme}`,"automation",role,async({evaluate})=>{
      const paint = await evaluate(`(()=>{
        const problems=[],card=document.querySelector('.wf-card');
        const visible=e=>!!e&&e.getClientRects().length>0;
        const ctx=document.createElement('canvas').getContext('2d');
        const color=value=>{ctx.fillStyle='#ff00ff';ctx.fillStyle=value.trim();return ctx.fillStyle;};
        const token=(e,name)=>color(getComputedStyle(e).getPropertyValue('--'+name));
        for(const d of document.querySelectorAll('details.wf-auto__d, details.wf-fold'))d.open=true;
        if(!card||getComputedStyle(card).fontFamily==='Times New Roman'||document.scrollingElement.scrollWidth>${width})problems.push('fonts or page width');
        const rows=[...document.querySelectorAll('#p-wau-list .wf-auto')];
        if(!rows.length)problems.push('rows absent');
        for(const row of rows){
          const name=row.querySelector('.wf-auto__n'),said=row.querySelector('.wf-auto__m > p'),state=row.querySelector('.wf-auto__x'),arrow=row.querySelector('.wf-auto__d > summary');
          // A name is a link as wide as its words, and the column that holds it is display: contents on a narrow page (its parts
          // join the row's grid), so the sentence, a block as wide as the room the row gives them, is what must not be squeezed.
          for(const [what,e,min] of [['name',name,14],['sentence',said,13]]){if(!visible(e)||parseFloat(getComputedStyle(e).fontSize)<min||!said||said.getBoundingClientRect().width<${width<=PAGE_PHONE_MAX?120:200})problems.push(what+' compressed or unreadable: '+(said&&Math.round(said.getBoundingClientRect().width)));}
          if(!visible(state)||!visible(arrow))problems.push('state or arrow hidden');
          if(name&&state&&visible(name)&&visible(state)&&name.getBoundingClientRect().right>state.getBoundingClientRect().left+1&&name.getBoundingClientRect().top<state.getBoundingClientRect().bottom-1&&name.getBoundingClientRect().bottom>state.getBoundingClientRect().top+1)problems.push('a name runs under its state');
          for(const dd of row.querySelectorAll('.wf-props dd'))if(dd.scrollWidth>dd.clientWidth+1)problems.push('a fact overflows its row');
        }
        for(const sw of document.querySelectorAll('#p-wau-list .wf-sw--on'))if(color(getComputedStyle(sw).backgroundColor)!==token(sw,'ok'))problems.push('switch on, not in its tone');
        const week=document.querySelector('#p-wau-week .aw-svg');
        if(week){
          const axes=[...week.querySelectorAll('text.aw-ax[text-anchor="middle"]')],legend=document.querySelector('#p-wau-week .aw-key');
          if(!visible(week)||week.getBoundingClientRect().width<240)problems.push('the week strip, hidden or narrow');
          if(axes.length!==7||axes[0].textContent!=='Today'||!axes.every(e=>parseFloat(getComputedStyle(e).fontSize)>=11&&color(getComputedStyle(e).fill)===token(e,'ink-muted')))problems.push('seven readable UTC day labels');
          if(!visible(legend)||!['ran','will start','refused','quiet'].every(t=>legend.textContent.includes(t)))problems.push('complete key');
          for(const e of week.querySelectorAll('.aw-next')){const style=getComputedStyle(e);if(color(style.stroke)!==token(e,'running')||parseFloat(style.strokeWidth)<2||color(style.fill)!==token(e,'surface'))problems.push('marks of starts to come');}
          for(const e of week.querySelectorAll('.aw-quiet'))if(color(getComputedStyle(e).fill)!==token(e,'surface-3'))problems.push('quiet spans');
          for(const e of week.querySelectorAll('.aw-day'))if(color(getComputedStyle(e).stroke)!==token(e,'line-strong'))problems.push('day lines');
        }
        if(${JSON.stringify(role)}==='viewer'&&(document.querySelector('a[href="/automation/triggers/new"]')||document.querySelector('form[data-action]')||document.querySelector('#wau-say')))problems.push('viewer write controls');
        return problems;
      })()`);
      ensure(!paint.length, `Automations layout/style/role failures: ${paint.join('; ')}`);
    },{width,theme});
  // The event checker on its own page, at a phone's width and a desktop's: its form whole, never wider than the page.
  for(const width of [390,1440])
    await run(`check-layout-${width}`,"trigger-check","viewer",async({evaluate})=>{
      // Issue #1359: Check an event's form, each control armed by the script but those of a field this event does not ask for
      // (hidden and disabled, so it is never sent), and its answer's result part.
      ensure(await evaluate(`(()=>{const f=document.querySelector('form[data-trigger-check]');const controls=f?[...f.querySelectorAll('input,select,textarea,button')]:[];return f&&controls.length>0&&controls.every(e=>!e.disabled||!!e.closest('[hidden]'))&&controls.some(e=>!e.disabled)&&document.scrollingElement.scrollWidth<=${width}&&!!document.querySelector('[data-event-check-part="result"]');})()`),"the event checker's form, enabled and within the page");
    },{width});
  const readOnlyDoc=docs.find(d=>d.file.endsWith("automation-readonly.operator.html"));
  if(readOnlyDoc) await run("readonly-remains-checkable","automation","operator",async({evaluate})=>{
    ensure(await evaluate(`(()=>!document.querySelector('a[href="/automation/triggers/new"]')&&!document.querySelector('form[data-action]')&&!document.querySelector('#wau-say')&&!!document.querySelector('a[href="/automation/check"]')&&document.body.textContent.includes('On a read-only console'))()`),"Read-only deployment hides writes and keeps the event check");
  },{docOverride:readOnlyDoc,width:800,theme:"dark"});
  await run("no-js-check-disabled","trigger-check","viewer",async({evaluate})=>{
    // Issue #1359: Check an event's form draws each control disabled, and the script arms them.
    ensure(await evaluate(`(()=>{const f=document.querySelector('form[data-trigger-check]');const controls=f?[...f.querySelectorAll('input,select,textarea,button')]:[];return f&&controls.length>0&&controls.every(e=>e.disabled)&&!f.getAttribute('action')&&!!document.querySelector('noscript');})()`),"Without JavaScript a hypothetical description could navigate into URL history");
  },{width:390,noScript:true});
  await run("forge-event-review-controls","trigger-check","operator",async({evaluate})=>{
    ensure(await evaluate(`(()=>{const f=document.querySelector('form[data-trigger-check]');const set=(name,value)=>{const e=f.querySelector('[name="'+name+'"]');e.value=value;e.dispatchEvent(new Event('change',{bubbles:true}));};for(const forge of ['github','gitlab','forgejo','azure']){set('forge',forge);for(const name of ['event','action']){const select=f.querySelector('[name="'+name+'"]'),o=select.selectedOptions[0];if(!o||o.disabled||o.hidden||o.dataset.checkForge!==forge)return false;}set('event','pull-request');if(forge==='azure'&&!f.querySelector('[name="labels"]').disabled)return false;if(forge!=='github'&&!f.querySelector('[name="prAuthor"]').disabled)return false;}set('forge','github');set('event','pull-request');set('action','review_submitted');return ['prAuthor','reviewState','reviewBody'].every(n=>!f.querySelector('[name="'+n+'"]').disabled)&&f.querySelector('[name="comment"]').disabled;})()`),"Forge-specific vocabularies or reviewer/author controls disagree with checker contract");
  });
  // Issue #1359: Check an event's answer stands in its result part, from an answer's parts.
  await run("viewer-check-preserves-private-input","trigger-check","viewer",async({evaluate,t})=>{
    await evaluate(`(()=>{window.__triggerPosts=[];window.__triggerReplies=[];const original=window.fetch;window.fetch=(url,init)=>{if(String(url)==='/api/trigger-check'){window.__triggerPosts.push({url:String(url),headers:init.headers,body:JSON.parse(init.body)});return new Promise(resolve=>window.__triggerReplies.push((status,body)=>resolve({ok:status===200,status,json:async()=>body})));}return original(url,init);};const f=document.querySelector('form[data-trigger-check]');f.querySelector('[name="repository"]').value='org/repo';const event=f.querySelector('[name="event"]');event.value='issue-comment';event.dispatchEvent(new Event('change',{bubbles:true}));const c=f.querySelector('[name="comment"]');c.value='@pi private-browser-canary';c.dispatchEvent(new Event('input',{bubbles:true}));f.querySelector('[type="submit"]').focus();})()`);
    await t.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:"\r",unmodifiedText:"\r"});
    await t.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
    ensure(await evaluate(`window.__triggerPosts.length===1&&window.__triggerPosts[0].body.comment==='@pi private-browser-canary'&&Object.keys(window.__triggerPosts[0].headers).some(k=>k.toLowerCase()==='x-console-as')&&!location.href.includes('private-browser-canary')`),"Keyboard viewer check failed or private body entered navigation");
    await evaluate(`window.__triggerReplies[0](200,{html:'<p>Row 1 hypothetically matches. Authentication not checked.</p>',parts:{result:'<div class="wf-card__h"><h2>Then this starts</h2></div><p data-check-say tabindex="-1">Row 1 hypothetically matches. Authentication not checked.</p>',others:''}})`);
    ensure(await evaluate(`(()=>{const r=document.querySelector('[data-event-check-part="result"]');return r.textContent.includes('hypothetically matches')&&document.activeElement===r.querySelector('[data-check-say]')&&document.querySelector('[data-event-check-part="others"]').hidden&&document.querySelector('[name="comment"]').value==='@pi private-browser-canary';})()`),"Server result/focus/input preservation failed");
    await evaluate(`(()=>{const f=document.querySelector('form[data-trigger-check]');f.requestSubmit();const c=f.querySelector('[name="comment"]');c.value='changed-private-browser-canary';c.dispatchEvent(new Event('input',{bubbles:true}));window.__triggerReplies[1](200,{html:'<p>STALE-SERVER-ANSWER</p>',parts:{result:'<p>STALE-SERVER-ANSWER</p>',others:'<p>STALE-SERVER-ANSWER</p>'}});})()`);
    ensure(await evaluate(`!document.querySelector('main').textContent.includes('STALE-SERVER-ANSWER')&&document.querySelector('[name="comment"]').value==='changed-private-browser-canary'`),"Stale answer replaced edited input state");
    await evaluate(`(()=>{document.querySelector('form[data-trigger-check]').requestSubmit();window.__triggerReplies[2](401,{html:'<img src=x onerror="window.__privateLeak=true">',error:'private-server-error'});})()`);
    ensure(await evaluate(`(()=>{const r=document.querySelector('[data-event-check-part="result"]');return r.textContent.includes('session changed or ended')&&!r.innerHTML.includes('private-server-error')&&!r.querySelector('img')&&!window.__privateLeak;})()`),"Hostile session answer reached markup or lost session explanation");
  },{width:390,theme:"dark"});
  return results;
}
