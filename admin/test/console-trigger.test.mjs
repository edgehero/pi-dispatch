import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lineOf } from "./helpers/edit-lines.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { planPauseWindowEdit, planLimitEdit } from "../src/write-plans.mjs";
import { pauseWindows, scopedLimits } from "../src/console/panels/settings.mjs";
const NOW = Date.UTC(2026,9,30,12);
const snap = () => ({ readAt:NOW,triggers:{triggers:[{type:"comment",forge:"github",phrase:"@pi",flow:"fix",instructions:true,task:true,index:0}]},triggerInstructions:{0:'Private instructions <script>bad()</script>'},triggerTasks:{0:"Private task text"},runs:[],waiting:{rows:[]},settings:{overlay:{}} });
// Issue #1359: an automation's tabs, its Overview by default; its words and its forms are on its Edit tab, its Fire now and Delete
// on its History tab.
async function draw(role, readOnly=false, page="trigger") {
 const data=await loadPageData(page,{index:0},{fleet:{snapshot:async()=>snap()},now:()=>NOW,triggerEditor:()=>({defaults:{},backends:[],forges:[],flows:[]})},{role,readOnly});
 return String((await renderPage(page,{query:{index:0},session:{name:"ops",role},readOnly,data})).html);
}
test("trigger pages keep prompt text private, escape the operator's text, and enforce role/read-only actions",async()=>{
 const tabs=["trigger","trigger-tasks","trigger-edit","trigger-merging","trigger-history"];
 const operator=(await Promise.all(tabs.map((page)=>draw("operator",false,page)))).join(""),viewer=(await Promise.all(tabs.map((page)=>draw("viewer",false,page)))).join(""),ro=(await Promise.all(tabs.map((page)=>draw("operator",true,page)))).join("");
 assert.match(operator,/Private instructions &lt;script&gt;/);assert.match(operator,/Private task text/);
 assert.doesNotMatch(viewer,/Private instructions|Private task text|data-action="(?:trigger-(?:edit|environment-edit|delete|fire|on|off)|automation-(?:add|delete))"/);
 assert.doesNotMatch(ro,/data-action="(?:trigger-(?:edit|environment-edit|delete|fire|on|off)|automation-(?:add|delete))"/);
 // Issue #1710: its Edit tab's lines post the person's planner over the digest of the entry the page drew, and with no triggers
 // file to read that digest from, the tab offers no form and says why.
 assert.match(operator,/This row could not be read whole, so it can&#39;t be changed here\./);assert.doesNotMatch(operator,/data-action="trigger-environment-edit"/);assert.match(operator,/row 1/);
 // Its words stand on its Edit tab alone, in their own lines; no other tab draws them.
 assert.match(await draw("operator",false,"trigger-edit"),/Private instructions &lt;script&gt;/);
 for(const page of ["trigger","trigger-tasks","trigger-merging","trigger-history"]) assert.doesNotMatch(await draw("operator",false,page),/Private instructions|Private task text/,page);
 for(const bad of ["","index=-1","index=01","index=1.5","index=9999999","index=0&index=1","index=0&task=private"])assert.ok(parsePageQuery("trigger",bad).refusal,bad);
 assert.deepEqual(parsePageQuery("trigger","index=2").query,{index:2});
 const add=await renderPage("trigger-add",{query:{},session:{name:"view",role:"viewer"},data:{now:NOW}});assert.equal(add.status,403);assert.doesNotMatch(String(add.html),/data-structured="trigger"/);
});
test("row editing preserves undisclosed absolute scope when another field changes",()=>{
 const dir=tempDir("trigger-row-preserve-"); const paths={pauseWindowsPath:join(dir,"windows.json"),scopedLimitsPath:join(dir,"limits.json"),projectsFile:join(dir,"projects.json")};
 const scope="/home/private/service";
 writeFileSync(paths.pauseWindowsPath,JSON.stringify({version:1,windows:[{scope,from:"22:00",to:"06:00",tz:"UTC"}]}));
 writeFileSync(paths.scopedLimitsPath,JSON.stringify({version:1,limits:[{scope,day:3}]}));
 const pause=planPauseWindowEdit({index:0,fields:{from:"23:00"},paths});assert.equal(pause.plan.entry.scope,scope);assert.equal(pause.plan.entry.from,"23:00");
 const limit=planLimitEdit({params:{index:0,day:4},paths,env:{}});assert.equal(limit.plan.entry.scope,scope);assert.equal(limit.plan.entry.day,4);
 const view={page:"settings-defaults",query:{},role:"operator",data:{snapshot:{pauseWindows:{windows:[{scope,from:"22:00",to:"06:00",tz:"UTC"}]},scopedLimits:{limits:[{scope,day:3}]}}}};
 for(const [render,at] of [[pauseWindows,"window=1"],[scopedLimits,"limit=1"]]){const markup=String(render(view));assert.doesNotMatch(markup,/\/home\/private/);assert.match(markup,/name="index"\s+value="0"/);assert.ok(markup.includes(`/settings/defaults?${at}#p-wdfc-xchange`));}
});

test("configuration page rules are pasted byte for byte from the published design source", async()=>{
 const { CONFIG_CSS } = await import("../src/console/config-css.mjs");
 const source=readFileSync(new URL("../../design/tools/config_controls.py",import.meta.url),"utf8");
 assert.equal(CONFIG_CSS,/CONFIG_CONTROLS_CSS = """([^]*?)"""/.exec(source)?.[1]);
});
test("unloaded trigger files show the newest named doctor result and never fabricate empty queue or skew facts",async()=>{
 const { triggerGolden } = await import("./helpers/trigger-goldens.mjs");
 // Its Overview says the file does not load as doctor names it, and its History draws no run, queue or skew it cannot match.
 assert.match(String(await triggerGolden({invalid:true})),/trigger 5: once needs number/);
 const page=String(await triggerGolden({invalid:true,page:"trigger-history"}));
 assert.match(page,/trigger 5: once needs number/);assert.match(page,/build3/);assert.match(page,/2m ago/);
 assert.doesNotMatch(page,/0 jobs in view would be refused|Jobs in line now:\s*none in view/);
 assert.doesNotMatch(page,/the queue could not be read/,"the queue read fine: it is the row that is not known");assert.doesNotMatch(page,/No runs were found|runs in the last 24 hours|Last 24 hours/,"nor of its runs, which no row can be matched to");
 // Issue #1359 row 4: History draws the one card every tab draws for a row it cannot show, and nothing of a queue it cannot match.
 assert.match(page,/No such row/);assert.doesNotMatch(page,/In line|When a change would refuse a job in line/);
});
test("editor refusal examples are the shared planner's exact sentences and the refusal golden marks the actual field",async()=>{
 const { triggerRefusalExamples }=await import("../src/console/panels/trigger.mjs");
 const { TRIGGER_DRAW }=await import("./helpers/trigger-goldens.mjs");
 const examples=triggerRefusalExamples();assert.equal(examples.length,4);assert.ok(examples.every(e=>typeof e.sentence==="string"&&e.sentence.includes(e.field)));
 const page=String(await TRIGGER_DRAW["trigger-editor-refusals.operator"]());
 assert.match(page,/aria-invalid="true" aria-describedby="trigger-turns-error"/);assert.match(page,/id="trigger-turns-error"/);// Issue #1359: New automation's own planner says a turn limit that is none in the card's words, under the field.
 const { TURNS_REFUSED }=await import("../src/trigger-environment-plans.mjs");assert.ok(page.includes(`${TURNS_REFUSED}. Nothing was changed.`));
});

test("comment detail explains the actual phrase-and-flow override syntax, escaped for either role", async () => {
  const { triggerOn } = await import("../src/console/panels/trigger.mjs");
  for (const role of ["operator", "viewer"]) {
    const trigger = { type: "comment", phrase: "@pi<safe>", flow: "fix", forge: "github" };
    const markup = String(triggerOn({ role, query: { index: 0 }, data: { triggerDetail: { trigger } } }));
    assert.match(markup, /<code>@pi&lt;safe&gt; &lt;flow&gt;<\/code>/);
    assert.match(markup, /another flow named by a trigger in this file/);
    assert.match(markup, /Otherwise this trigger&#39;s default flow runs|Otherwise this trigger's default flow runs/);
    assert.doesNotMatch(markup, /@pi<safe>/);
  }
});


test("merge permission is a line of its Edit tab, with its value, and is no field of the one form", async () => {
  // Issue #1710: it is a person's, changed alone with a Preview of its own.
  const { editDoes } = await import("../src/console/panels/automation-edit-calm.mjs");
  const base = { role: "operator", query: { index: 0 }, data: { triggerEditor: { defaults: { mayMerge: false } }, triggerDetail: { trigger: { index: 0, type: "label", forge: "github", flow: "fix", mayMerge: true } }, triggerGets: { pageDigest: "a".repeat(64), trigger: {} } } };
  const shown = lineOf(`${editDoes(base)}`, "merging");
  assert.match(shown, /<b data-setting-value>its agent may<\/b>[^]*name="key" value="mayMerge"/);
  assert.doesNotMatch(shown, /name="mayMerge"|form="wae-edit"/);
  delete base.data.triggerDetail.trigger.mayMerge;
  assert.match(lineOf(`${editDoes(base)}`, "merging"), /<small data-setting-value>yours<\/small>/);
});

test("a trigger whose runs keep no sandbox says so on its page, in one line and with no control (#1023)", async () => {
  const { triggerRun } = await import("../src/console/panels/trigger.mjs");
  const { normalizeTriggerForDisplay } = await import("../src/read-model.mjs");
  const { agentReadProjection } = await import("../src/agent-read.mjs");
  const entry = (run = {}) => ({ on: { type: "cron", id: "sync", pattern: "*/5 * * * *" }, run: { kind: "local", folder: "/srv/app", command: "sync now", ...run } });
  // The display record carries the flag only where the file says false: true is the default and says nothing.
  const flagged = normalizeTriggerForDisplay(entry({ retainSandbox: false }));
  assert.equal(flagged.retainSandbox, false);
  for (const value of [undefined, true, "false", 0, null]) assert.equal(Object.hasOwn(normalizeTriggerForDisplay(entry(value === undefined ? {} : { retainSandbox: value })), "retainSandbox"), false, JSON.stringify(value));
  assert.equal(agentReadProjection(flagged).retainSandbox, false, "an agent's read of the trigger holds it too: a yes or no, no name");
  const view = (trigger, role = "operator") => ({ role, query: { index: 0 }, data: { triggerEditor: { defaults: {} }, triggerDetail: { trigger, sandbox: { retentionHours: 24 } } } });
  for (const role of ["operator", "viewer"]) {
    const shown = String(triggerRun(view(flagged, role)));
    assert.match(shown, /Sandbox<\/dt>\s*<dd[^>]*>not kept after a run<\/dd>/, `${role}: the fact line`);
    assert.match(shown, /keep no workspace, on any outcome, so there is none to reopen: run\.retainSandbox is false, which a person changes under Set by a person here\./);
    assert.doesNotMatch(shown, /Workspaces are kept for 24 hours|Reopen a retained workspace/, "and the page does not also say they are kept");
    // Issue #1293 (PR 7): a person changes it with Set by a person here's form, which this view (no digest of the entry) does not draw.
    assert.doesNotMatch(shown, /name="retainSandbox"/, "no control of its own");
  }
  assert.match(String(triggerRun(view(agentReadProjection(flagged), "agent"))), /not kept after a run/, "an agent's page says it as well");
  const kept = String(triggerRun(view(normalizeTriggerForDisplay(entry()))));
  assert.doesNotMatch(kept, /not kept after a run|retainSandbox/);
  assert.match(kept, /Reopen a retained workspace with pi-dispatch sandbox &lt;job id&gt;\.\s+Workspaces are kept for 24 hours; 0\s+keeps none\./, "every other trigger's page reads as it did");
});

test("no tool sets or clears run.retainSandbox, and an edit of another field keeps what the file says (#1023)", async () => {
  const { planTriggerAdd, planTriggerEdit } = await import("../src/write-plans.mjs");
  const { writeTriggers } = await import("../src/read-model.mjs");
  const dir = tempDir("retain-sandbox-edit-");
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "cron", id: "sync", pattern: "*/5 * * * *" }, run: { kind: "local", folder: dir, command: "sync now", retainSandbox: false } }] }));
  const runAfter = (params) => {
    const edit = planTriggerEdit({ params, paths: { triggersPath }, env: {} });
    assert.ok(edit.plan, edit.refusal);
    assert.equal(writeTriggers({ triggersPath, mutate: edit.plan.mutate }).ok, true);
    return JSON.parse(readFileSync(triggersPath, "utf8")).triggers[0].run;
  };
  assert.deepEqual(runAfter({ index: 0, maxTurns: 3 }), { kind: "local", folder: dir, command: "sync now", retainSandbox: false, maxTurns: 3 }, "an edit spreads the entry's own run");
  assert.equal(runAfter({ index: 0, maxTurns: 4, retainSandbox: true }).retainSandbox, false, "an edit that carries the key changes the other field only");
  assert.ok(planTriggerEdit({ params: { index: 0, retainSandbox: true }, paths: { triggersPath }, env: {} }).refusal, "and the key alone is no edit at all");
  const add = planTriggerAdd({ params: { kind: "cron", id: "other", pattern: "0 3 * * *", folder: dir, flow: "fix", task: "Fix", retainSandbox: false }, paths: { triggersPath }, env: {} });
  assert.match(add.refusal, /does not take retainSandbox for a cron trigger/);
});

test("auxiliary billing is visible as it is authored, on a line of its own", async () => {
  // Issue #1710: its line says it, set or not, and it is changed alone with a Preview of its own.
  const { editModel } = await import("../src/console/panels/automation-edit-calm.mjs");
  const base = { role: "operator", query: { index: 0 }, data: { triggerEditor: { defaults: { auxiliaryModels: "none" } }, triggerDetail: { trigger: { index: 0, type: "label", forge: "github", flow: "fix", auxiliaryModels: ["openrouter/google/gemini-4-neon"] } }, triggerGets: { pageDigest: "a".repeat(64), trigger: {} } } };
  const shown = lineOf(`${editModel(base)}`, "side");
  assert.match(shown, /<b data-setting-value>openrouter\/google\/gemini-4-neon<\/b>[^]*name="key" value="auxiliaryModels"/);
  assert.doesNotMatch(shown, /name="auxiliaryModels"/);
  delete base.data.triggerDetail.trigger.auxiliaryModels;
  assert.match(lineOf(`${editModel(base)}`, "side"), /<small data-setting-value>the same model<\/small>/);
});
