import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parsePauseWindows, pauseWindowApplies } from "@edgehero/pi-dispatch/pause-windows";
import { createModelPoolActions } from "../src/model-pool-plans.mjs";
import { AUTOMATION_PAGE_WORDS, automationLayout, automationLimits, automationModels, automationQuietNow, weekStarts } from "../src/console/panels/automation-calm.mjs";
import { heldUntil } from "../src/console/panels/automation.mjs";
import { hoursWeek, movedTo, placesOf, quietEnd, quietHolds, quietOver, quietSpans, quietUntil, weekStartOf, windowText } from "../src/console/panels/hours.mjs";
import { parsePageQuery } from "../src/console/pages.mjs";
import { PULSE_CSS } from "../src/console/pulse-css.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { outcomesView } from "../src/outcomes-view.mjs";
import { AUTOMATION_DRAW, GRANT, NOW, drawAutomation } from "./helpers/automation-page-goldens.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { openedPart } from "./helpers/opened-part.mjs";
import { outcomeReport, outcomeWorld } from "./helpers/outcome-goldens.mjs";
import { GEMINI, POOLS_DRAW, QWEN, SOL, SONNET, drawPoolAutomation, poolsView } from "./helpers/pools-goldens.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1710: one automation (the WorkAutomationCalm card): is it doing its work, and does it need you?

const HOUR = 3_600_000, DAY = 24 * HOUR;
const words = (markup) => cardText(String(markup ?? "")).replace(/\s+/g, " ").trim();
const panel = (page, id) => new RegExp(`<section id="${id}" data-panel>([^]*?)</section>`).exec(String(page))?.[1] ?? "";
const said = (page, id) => words(panel(page, id));
const windows = (...rows) => parsePauseWindows(JSON.stringify({ windows: rows }), "test");
const NIGHT = { scope: "*", from: "20:00", to: "04:00", tz: "UTC" };
/** Monday 5 October 2026. */
const MONDAY = Date.UTC(2026, 9, 5);

test("a quiet window is over an automation where the worker holds its jobs: the same folder or repository, and never one inside it", () => {
  const inFolder = { type: "cron", folder: "/srv/site" }, onRepo = { type: "cron", repository: "acme/web", forge: "github" };
  const scopes = [["*", true, true], ["/srv/site", true, false], ["/srv", false, false], ["/srv/site/docs", false, false], ["acme/web", false, true], ["github:acme/web", false, true], ["forgejo:acme/web", false, false], ["acme/webshop", false, false]];
  for (const [scope, folder, repo] of scopes) {
    const file = windows({ ...NIGHT, scope });
    for (const [t, job, held] of [[inFolder, { kind: "local", folder: "/srv/site" }, folder], [onRepo, { kind: "github", repo: "acme/web" }, repo]]) {
      assert.equal(pauseWindowApplies(file[0], job), held, `the worker, ${scope}`);
      assert.equal(quietHolds({ scope }, t), held, `the page, ${scope}`);
      assert.equal(quietOver({ pauseWindows: { windows: file } }, t).windows.length === 1, held, `its week, ${scope}`);
      assert.equal(heldUntil({ now: MONDAY + 22 * HOUR, data: { snapshot: { pauseWindows: { windows: file } } } }, { t }), held ? MONDAY + 28 * HOUR : null, `Automations, ${scope}`);
    }
  }
});

test("issue #1746: one model says when its last run worked by what pays for it now: a run on the key is none of the plan", () => {
  const run = { jobId: "r1", outcome: "completed", endedAt: new Date(NOW - HOUR).toISOString(), provider: "openai", model: "gpt-6.2-sol", target: "acme/web#1", kind: "github" };
  const line = (connections, more = {}) => words(automationModels({ role: "operator", now: NOW, query: { index: 0 }, data: { snapshot: { subscriptionAuth: { connections }, projects: { missing: true } }, triggerDetail: { trigger: { index: 0, type: "label", provider: "openai", model: "gpt-6.2-sol" }, history: [{ ...run, ...more }] } } }));
  const login = [{ id: "chatgpt", provider: "openai", ownerHost: "mini1", active: true }], paid = { logins: [{ provider: "openai", id: "chatgpt", why: "default" }] };
  assert.match(line([]), /on OpenAI API, last worked/); assert.match(line(login, paid), /last worked/); assert.doesNotMatch(line(login), /last worked/); assert.doesNotMatch(line([], paid), /last worked/);
});

test("a rule on every repository is quiet where its runs were, and says so; one over a part of them is never drawn as over all", () => {
  const t = { type: "label", forge: "github" }, run = (target, kind = "github") => ({ target, kind });
  const file = { pauseWindows: { windows: windows({ ...NIGHT, scope: "github:acme/web" }) } };
  assert.deepEqual(placesOf(t, [run("acme/web#1"), run("acme/web#2"), run("acme/api!3"), run(null, "local")]).map((p) => p.repo), ["acme/web", "acme/api"]);
  const one = quietOver(file, t, [run("acme/web#1")]), two = quietOver(file, t, [run("acme/web#1"), run("acme/api#1")]), none = quietOver(file, t, []);
  assert.deepEqual([one.windows.length, one.some, one.ran], [1, false, ["acme/web"]]);
  assert.deepEqual([two.windows.length, two.some, two.ran], [0, true, []]);
  assert.deepEqual([none.windows.length, none.some], [0, true]);
  const week = (runs) => String(automationLimits({ role: "operator", now: MONDAY + 22 * HOUR, query: { index: 0 }, data: { snapshot: file, triggerDetail: { trigger: { index: 0, ...t }, history: runs } } }));
  assert.match(words(week([])), /Quiet hours only those of some repositories/, "never none, where a window may hold a job of it");
  assert.match(week([]), /aria-label="Quiet: only in some repositories"/);
  // Only a window that could be over a repository of this forge: another forge's is not, nor a folder's last name in an agent's read.
  const elsewhere = (scope, rule) => quietOver({ pauseWindows: { windows: [{ ...NIGHT, scope }] } }, rule, []).some;
  assert.deepEqual([["gitlab:shop/pay", t], ["gitlab:shop/pay", { type: "label", forge: "gitlab" }], ["acme/web", t], ["site", t], ["C:\\srv\\site", t]].map(([scope, rule]) => elsewhere(scope, rule)), [false, true, true, false, false]);
  // The list judges a rule by its runs as its own page does, and by a window that is over none of them not at all.
  const listed = (runs) => heldUntil({ now: MONDAY + 22 * HOUR, data: { snapshot: file } }, { t, recent: runs });
  assert.deepEqual([listed([run("acme/web#1")]), listed([run("acme/api#1")]), listed([])], [MONDAY + 28 * HOUR, null, null]);
  // Issue #1865: a comment rule of Azure DevOps takes those of every repository, whichever it names for a work item. Any other rule there names it by its last part, and a job has its project's name before it.
  const comments = { type: "comment", forge: "azure", repository: "widgets" }, tags = { ...comments, type: "label" }, timer = { type: "cron", forge: "azure", repository: "Shop/widgets" };
  const over = (scope, rule, ...targets) => { const q = quietOver({ pauseWindows: { windows: windows({ ...NIGHT, scope }) } }, rule, targets.map((target) => run(target, "azure"))); return [q.windows.length, q.some]; };
  for (const [scope, rule, targets, want] of [
    ["Shop/gadgets", comments, [], [0, true]], ["azure:Shop/widgets", comments, [], [0, true]], ["Shop/gadgets", comments, ["Shop/gadgets!7"], [1, false]], ["github:Shop/gadgets", comments, [], [0, false]],
    ["Shop/gadgets", tags, [], [0, false]], ["Shop/widgets", tags, [], [0, true]], ["azure:Shop/widgets", tags, ["Shop/widgets#7"], [1, false]], ["Shop/gadgets", tags, ["Shop/widgets#7"], [0, false]],
    ["Shop/widgets", timer, [], [1, false]], ["Shop/gadgets", timer, [], [0, false]],
  ]) assert.deepEqual(over(scope, rule, ...targets), want, `${scope}, ${rule.type} ${targets}`);
  assert.equal(listed([]), null);
  // A folder's quiet hours are nothing to a rule that works in repositories.
  assert.equal(quietOver({ pauseWindows: { windows: windows({ ...NIGHT, scope: "/srv/site" }) } }, t, []).some, false);
});

test("quiet hours that were not read are never drawn as open", () => {
  assert.deepEqual(quietOver({ pauseWindows: { windows: null, unreadable: "ENOENT" } }, { type: "label" }), { known: false, windows: [], some: false, ran: [] });
  assert.equal(quietOver({ pauseWindows: { missing: true, windows: null } }, { type: "label" }).known, true, "no file is no quiet hours");
  const drawn = String(hoursWeek({ start: MONDAY, now: NOW, known: false }));
  assert.doesNotMatch(drawn, /"hr-o"|may start/);
  assert.match(words(drawn), /not known/);
  assert.match(drawn, /aria-label="The quiet hours were not read"/);
  const page = String(automationLimits({ role: "operator", now: NOW, query: { index: 0 }, data: { snapshot: { pauseWindows: null }, triggerDetail: { trigger: { index: 0, type: "label", forge: "github" }, history: [] } } }));
  assert.match(words(page), /The quiet hours could not be read, so whether it may start now is not known\..*Quiet hours not known/);
});

test("a week of hours has a night in one column, its runs where they started, and the line now", () => {
  const spans = quietSpans(windows(NIGHT), MONDAY);
  assert.equal(new Date(quietEnd(spans, MONDAY + 21 * HOUR)).toISOString(), "2026-10-06T04:00:00.000Z");
  assert.equal(quietEnd(spans, MONDAY + 12 * HOUR), null);
  const week = String(hoursWeek({ start: MONDAY, now: MONDAY + 3 * DAY + 12 * HOUR, spans, marks: [{ at: MONDAY + 6 * HOUR, look: "ok" }, { at: MONDAY + 3 * DAY + 9 * HOUR, look: "bad" }, { at: MONDAY + 8 * DAY, look: "ok" }] }));
  const rows = [...week.matchAll(/<li(?: class="hr-on")?><b>([^<]+)<\/b>([^]*?)<\/li>/g)];
  assert.deepEqual(rows.map((m) => m[1]), ["Mon 5", "Tue 6", "Wed 7", "Thu 8", "Fri 9", "Sat 10", "Sun 11"]);
  assert.match(rows[1][2], /class="hr-q" x="0\.00%" y="3" width="16\.67%"/, "00:00 to 04:00");
  assert.match(rows[1][2], /class="hr-q" x="83\.33%" y="3" width="16\.67%"/, "20:00 to 24:00");
  assert.match(rows[0][2], /hr-m--ok" cx="25\.00%"/);
  assert.match(rows[3][2], /<rect class="hr-m hr-m--bad" x="37\.50%"/, "a failure is a square, so it is told apart without its colour");
  assert.deepEqual(rows.map((m) => /hr-now/.test(m[2])), [false, false, false, true, false, false, false]);
  assert.match(week, /aria-label="Quiet: Mon 5 00:00 to 04:00, 20:00 to 24:00; Tue 6 [^"]*\. 2 ran, 1 failed"/);
  assert.equal(weekStartOf(MONDAY + 6 * DAY + 23 * HOUR), MONDAY);
  assert.equal(weekStartOf(MONDAY), MONDAY);
});

test("a start that falls in quiet hours is drawn where the worker lets it go, with its own time as an outline", () => {
  const spans = quietSpans(windows(NIGHT), MONDAY);
  const at = MONDAY + 2 * HOUR, open = MONDAY + 12 * HOUR;
  assert.deepEqual([movedTo(spans, at), movedTo(spans, open)], [MONDAY + 4 * HOUR, open]);
  const week = String(hoursWeek({ start: MONDAY, now: MONDAY, spans, marks: [{ at, look: "plan", to: movedTo(spans, at) }] }));
  assert.match(week, /hr-m--plan hr-m--was" cx="8\.33%"/);
  assert.match(week, /hr-m--plan" cx="16\.67%"/);
  // Two windows that touch are one quiet time, so a start is not let go between them.
  const touch = quietSpans(windows({ scope: "*", from: "01:00", to: "03:00", tz: "UTC" }, { scope: "*", from: "03:00", to: "05:00", tz: "UTC" }), MONDAY);
  assert.equal(movedTo(touch, MONDAY + 2 * HOUR), MONDAY + 5 * HOUR);
  assert.equal(windowText({ from: "20:00", to: "04:00", tz: "Europe/Amsterdam", days: ["mon", "fri"] }), "20:00 to 04:00 on Mon, Fri, Europe/Amsterdam");
});

test("while it is quiet its head says until when, and nothing while it may start or is off", () => {
  const view = (over = {}, off = false) => ({ now: Date.UTC(2026, 9, 8, 22), role: "operator", data: { snapshot: { pauseWindows: { windows: windows(NIGHT) } }, triggerDetail: { trigger: { index: 0, type: "label", forge: "github", off }, history: [], queued: [{ jobId: "a" }, { jobId: "b" }] }, ...over } });
  assert.match(words(automationQuietNow(view())), /^Quiet until .*, and 2 tasks wait\.$/);
  assert.equal(automationQuietNow({ ...view(), now: Date.UTC(2026, 9, 8, 12) }), null);
  assert.equal(automationQuietNow(view({}, true)), null);
});

test("30 days are three numbers, a bar a week and everything else one press away; what was not read is no number", async () => {
  const page = await POOLS_DRAW["automation-ran.operator"](), did = panel(page, "p-wa1c-did");
  assert.match(words(did), /^Last 30 days History 18 merged 100% first time right \$0\.31 paid each, and \$0\.85 at list price on plans/);
  const bars = [...did.matchAll(/<text x="\d+" y="[\d.]+" text-anchor="middle">(\d+)<\/text>/g)].map((m) => Number(m[1]));
  assert.equal(bars.length, 4);
  assert.match(words(openedPart(page, "wa1c-delivered")), /Merged 18.*Paid, all its runs/);
  const unread = said(await AUTOMATION_DRAW["automation-delivered-unread.viewer"](), "p-wa1c-did");
  assert.match(unread, /could not be read, so no number stands here/);
  assert.doesNotMatch(unread, /\d+ merged|<svg/);
  assert.match(said(await AUTOMATION_DRAW["automation-no-runs.operator"](), "p-wa1c-did"), /Nothing of it started in 30 days\. Start it once/);
  assert.doesNotMatch(said(await AUTOMATION_DRAW["automation-history-unread.operator"](), "p-wa1c-did"), /Nothing of it started/, "a history not read is not one with no run");
});

test("where not every run was read the merged are at least so many, and none seen is not none", async () => {
  const { automationDid } = await import("../src/console/panels/automation-calm.mjs");
  const t = { type: "label", index: 0, any: ["pi:x"], forge: "github", flow: "fix", runKind: "github" }, run = { jobId: "gh-1", triggerIndex: 0, triggerType: "label", kind: "github", target: "acme/web#1", outcome: "completed", startedAt: new Date(NOW - 26 * HOUR).toISOString(), endedAt: new Date(NOW - 25 * HOUR).toISOString() };
  const view = { role: "operator", now: NOW, page: "trigger", query: { index: 0 }, data: { snapshot: { triggers: { triggers: [t] }, active: [], recordsWhole: true }, triggerDetail: { trigger: t, history: [run], historyIncomplete: false }, delivered: outcomesView(outcomeReport(outcomeWorld(), { days: 30 }), { weeks: weekStarts(NOW) }) } };
  const did = (short, totals) => words(automationDid({ ...view, data: { ...view.data, delivered: { ...view.data.delivered, state: "ready", short, totals: { ...view.data.delivered.totals, ...totals } } } }));
  assert.match(did(true, { merged: 0 }), /No merged pull request was seen\. Not every run was read, so there may be one\./);
  assert.doesNotMatch(did(false, { merged: 0, pullRequests: 3 }), /may be one/);
  assert.match(did(true, { merged: 18 }), /\u226518 merged/);
  assert.match(did(false, { merged: 18 }), / 18 merged/);
});

test("a merge is counted in the week it merged in, and one whose time was not kept in none", () => {
  const report = outcomeReport(outcomeWorld(), { days: 30 }), starts = weekStarts(NOW);
  const at = (from) => ({ ...report, pulls: report.pulls.map((p) => (p.delivery === "merged" ? { ...p, mergedAt: from(p) } : p)) });
  const n = report.pulls.filter((p) => p.delivery === "merged").length;
  assert.deepEqual(outcomesView(at(() => starts[1]), { starts }).mergedWeeks, { rows: starts.map((from, i) => ({ from, n: i === 1 ? n : 0 })), before: 0, undated: 0 }, "the first moment of a week is that week's");
  assert.deepEqual(outcomesView(at(() => starts[1] - 1), { starts }).mergedWeeks.rows.map((r) => r.n), [n, 0, 0, 0]);
  assert.equal(outcomesView(at(() => null), { starts }).mergedWeeks.undated, n);
  // The number is of 30 days and the bars of whole weeks: what merged before the first bar is counted beside them.
  const early = outcomesView(at(() => starts[0] - 1), { starts }).mergedWeeks;
  assert.deepEqual([early.rows.map((r) => r.n), early.before], [[0, 0, 0, 0], n]);
  assert.equal(Object.hasOwn(outcomesView(report, {}), "mergedWeeks"), false, "only when a page asks");
});

test("each model has what it merged for this automation alone: a dot each under ten, a share from ten on, and never a none where runs were not read", async () => {
  const models = panel(await POOLS_DRAW["automation-ran.operator"](), "p-wa1c-models");
  const rows = [...models.matchAll(/<li><a [^>]*>([^]*?)<\/a><\/li>/g)].map((m) => m[1]).filter((r) => /mr__n/.test(r));
  assert.deepEqual(rows.map((r) => [(r.match(/mb__d"/g) ?? []).length, (r.match(/mb__d--no"/g) ?? []).length]), [[8, 1], [5, 2], [2, 1], [3, 1]]);
  assert.doesNotMatch(rows.map(words).join(" "), /%/, "under ten it draws no conclusion");
  assert.match(words(rows[0]), /claude-sonnet-5-5 Claude sign in again 6 runs 8 of 9 \$0\.00 \$1\.10/);
  assert.match(words(rows[3]), /qwen3-coder OpenRouter 0 runs 3 of 4 \$1\.87$/, "a key has no list price beside what was paid");
  assert.match(words(models), /Claude needs signing in again\. Until then 25% of its runs cost dollars, where you set 14%\./);
  const none = await drawPoolAutomation({ file: { run: { modelSelection: { strategy: "random", pool: "strong" }, provider: undefined, model: undefined, models: undefined, maxSubscriptionUsd: "20.00" } }, outcomes: async () => { throw new Error("ECONNREFUSED"); }, state: { history: false } })("trigger");
  const unread = said(none, "p-wa1c-models");
  assert.match(unread, /runs not known.*not known/);
  assert.doesNotMatch(unread, /0 runs|none/);
});

test("the weights are changed for this one alone or for all that draw, each by its own button, and each is planned as the file's own change", async () => {
  let file = null;
  const page = await drawPoolAutomation({ query: "change=weights", sawFile: (doc) => { file = doc; }, file: { alike: true, run: { modelSelection: { strategy: "random", pool: "strong" }, provider: undefined, model: undefined, models: undefined, maxCostUsd: "2.00", maxSubscriptionUsd: "20.00" } } })("trigger");
  const dir = tempDir("automation-weights-"), paths = { triggersPath: join(dir, "triggers.json"), projectsFile: null, settingsFile: null, globalPiDir: null };
  nodeFs.writeFileSync(paths.triggersPath, JSON.stringify(file));
  const service = createModelPoolActions({ paths, env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5-5" }, now: () => NOW, checkModelsKnown: () => ({ ok: true }), planProviders: async () => new Set(["anthropic", "openai", "google-ai-ultra"]) });
  // A pool in which another automation has no limit of its own asks them all on its own page, so there it is a link.
  assert.ok(page.includes('value="change" data-needs-js'));
  const sent = (op) => {
    const w = runConsoleScript(CONSOLE_SCRIPT, page), form = w.document.querySelector('#p-wa1c-weights form[data-action="model-pool-edit"]');
    const box = form.querySelector(`[data-pool-row="${SONNET}"]`).querySelector("[data-pool-weight]");
    box.value = "6"; box.dispatchEvent(new Event("input", { bubbles: true }));
    w.submit(form, [...form.querySelectorAll('button[name="op"]')].find((b) => b.getAttribute("value") === op));
    return w.fetch.calls.at(-1).body;
  };
  const own = sent("own"), all = sent("change"), by = { surface: "console", role: "operator" };
  assert.deepEqual([own.op, own.index, "scope" in own, "name" in own, "expected" in own], ["own", 1, false, false, false]);
  assert.deepEqual([all.op, all.name, "index" in all, "pageDigest" in all], ["change", "strong", false, false]);
  const read = () => JSON.parse(nodeFs.readFileSync(paths.triggersPath, "utf8"));
  const here = await service.preview(own, by);
  assert.ok(here.plan, JSON.stringify(here));
  await service.apply(here, by);
  assert.deepEqual(read().triggers[1].run.modelSelection, { strategy: "random", candidates: [SONNET, SOL, GEMINI, QWEN], weights: { [SONNET]: 6, [SOL]: 2 } });
  assert.deepEqual([read().modelPools, read().triggers[2]], [file.modelPools, file.triggers[2]], "the pool and the other automation stay as they are");
  nodeFs.writeFileSync(paths.triggersPath, JSON.stringify(file));
  const both = await service.preview(all, by);
  assert.ok(both.plan, JSON.stringify(both));
  await service.apply(both, by);
  assert.equal(read().modelPools.default.strong.weights[SONNET], 6);
  assert.deepEqual(read().triggers, file.triggers);
});

test("where another automation of the pool has no limit yet, the change for all goes on to the pool's page, which asks one of each", async () => {
  const page = await drawPoolAutomation({ query: "change=weights", file: { alike: "no-limit", run: { modelSelection: { strategy: "random", pool: "strong" }, provider: undefined, model: undefined, models: undefined, maxCostUsd: "2.00", maxSubscriptionUsd: "20.00" } } })("trigger");
  const form = panel(page, "p-wa1c-weights");
  assert.match(form, /<a class="btn btn--sm" href="[^"]*name=strong[^"]*change=weights[^"]*#p-wpl-change">Change it for all 2<\/a>/);
  assert.doesNotMatch(form, /value="change"/);
});

test("changing its models is an operator's: a viewer, an agent token and a read-only console read the mix and open no form", async () => {
  for (const over of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) for (const change of ["weights", "pool"]) {
    const page = await drawPoolAutomation({ query: `change=${change}`, ...over, file: { run: { modelSelection: { strategy: "random", pool: "strong" }, provider: undefined, model: undefined, models: undefined, maxSubscriptionUsd: "20.00" } } })("trigger");
    const who = `${JSON.stringify(over)} ${change}`;
    assert.equal(panel(page, "p-wa1c-weights") + panel(page, "p-wa1c-another"), "", who);
    assert.doesNotMatch(panel(page, "p-wa1c-models"), /Change the weights|Use another pool|\/edit/, who);
    assert.match(said(page, "p-wa1c-models"), /claude-sonnet-5-5/, who);
  }
  assert.deepEqual(parsePageQuery("trigger", new URLSearchParams("index=1&change=weights")).query, { index: 1, change: "weights" });
  assert.match(parsePageQuery("trigger", new URLSearchParams("index=1&change=all")).refusal, /weights or pool/);
});

test("when no model of its pool can run, it says so with when the first is back, and never as one that is slow", async () => {
  const stopped = (m) => { for (const row of m.randomPools) for (const c of row.candidates) Object.assign(c, { state: "cooling-down", stoppedBy: "Cooling down", stoppedCode: "cooling-down", shareNow: 0, stoppedUntil: NOW + 3 * HOUR }); };
  const page = await drawAutomation({ file: { pools: { default: { strong: { candidates: [SONNET, QWEN] } } }, run: { modelSelection: { strategy: "random", pool: "strong" }, provider: undefined, model: undefined, models: undefined, maxSubscriptionUsd: "20.00" } }, models: (doc) => poolsView({ entries: doc.triggers, pools: doc.modelPools, drawn: [], comparison: false, signedOut: false, change: stopped }) });
  assert.match(said(page, "p-wa1c-models"), /None of its models can run now ?; the first is back .*so its runs wait/);
});

test("a limit is the one that counts: the smaller of its own and the deployment's, bold only where it is this automation's", async () => {
  const limit = async (run) => { const p = panel(await drawAutomation({ file: { run } }), "p-wa1c-limits"); const m = /One run, paid<\/span>(?:<b>|<small>|<[^>]+>)*([^<]+)/.exec(p); return [m?.[1], /One run, paid[^]*?<b[^>]*>\$/.test(p.slice(p.indexOf("One run, paid"), p.indexOf("Turns in a run")))]; };
  // The deployment's own is $8.00.
  assert.deepEqual(await limit({ maxCostUsd: "5.00" }), ["$5.00", true]);
  assert.deepEqual(await limit({ maxCostUsd: "20.00" }), ["$8.00", false], "a limit above the deployment's is not what a run may cost");
  assert.deepEqual(await limit({ maxCostUsd: undefined }), ["$8.00", false]);
});

test("its page leads with what needs a person, and with its numbers and tasks where nothing does", async () => {
  const flat = (items) => items.flatMap((x) => (typeof x === "string" ? [x] : flat(x.items)));
  const order = (page) => [...page.matchAll(/<section id="(p-wa1c-[a-z]+|p-wam-main)" data-panel>(?!<\/section>)/g)].map((m) => m[1]);
  assert.deepEqual(order(await POOLS_DRAW["automation-draws.operator"]()).filter((id) => id !== "p-wa1c-state"), ["p-wa1c-you", "p-wa1c-did", "p-wa1c-models", "p-wa1c-limits", "p-wa1c-steps", "p-wa1c-tasks", "p-wa1c-rest"]);
  assert.deepEqual(order(await AUTOMATION_DRAW["automation-unset.operator"]()), ["p-wa1c-did", "p-wa1c-tasks", "p-wa1c-models", "p-wa1c-limits", "p-wa1c-steps", "p-wa1c-rest"]);
  // Each panel stands once whichever way round, so the live page swaps every one.
  assert.equal(new Set(flat(automationLayout(null))).size, flat(automationLayout(null)).length);
});

test("one that is off says so first, with the way to switch it on for a person who may, and what it already queued", async () => {
  const off = await AUTOMATION_DRAW["automation-turned-off.operator"]();
  assert.match(said(off, "p-wa1c-state"), /^Switched off It is switched off, so nothing new starts .* Switch it on$/);
  assert.match(panel(off, "p-wa1c-state"), /data-action="trigger-on"/);
  const viewer = await drawAutomation({ role: "viewer", file: { off: true } });
  assert.match(said(viewer, "p-wa1c-state"), /It is switched off/);
  assert.doesNotMatch(viewer, /data-action="trigger-on"/);
  assert.match(said(off, "p-wa1c-limits"), /One run, paid \$5\.00.*Turns in a run 30/, "its limits are the same while it is off");
  assert.equal(AUTOMATION_PAGE_WORDS.you, "Needs you");
});

test("quiet hours whose place was left out of a read are not known, never none, and every window is asked however many there are", async () => {
  const at = MONDAY + 16 * HOUR, over = { ...NIGHT, from: "15:00", to: "18:00" };
  assert.deepEqual([quietOver({ pauseWindows: { windows: [{ ...over, scope: null }] } }, { type: "label" }).known, quietHolds({ scope: null }, { type: "label" })], [false, false]);
  const many = windows(...Array.from({ length: 16 }, (_, i) => ({ ...over, from: "00:00", to: `01:${String(i + 10)}` })), over);
  assert.equal(quietUntil(many, at), MONDAY + 18 * HOUR, "the seventeenth holds as the first does");
  assert.equal(quietUntil(windows(over, { ...over, from: "18:00", to: "20:00" }), at), MONDAY + 20 * HOUR, "one that follows on is the same quiet time");
  assert.equal(quietUntil(many, MONDAY + 12 * HOUR), null);
  // The list says the same end as the page, for windows that follow on and for the seventeenth.
  const t = { type: "label", forge: "github" }, listed = (file) => heldUntil({ now: at, data: { snapshot: { pauseWindows: { windows: file } } } }, { t });
  assert.deepEqual([listed(many), listed(windows(over, { ...over, from: "18:00", to: "20:00" }))], [MONDAY + 18 * HOUR, MONDAY + 20 * HOUR]);
  const always = windows({ ...over, from: "00:00", to: "12:00" }, { ...over, from: "12:00", to: "00:00" }), head = (file) => words(automationQuietNow({ now: at, role: "operator", data: { snapshot: { pauseWindows: { windows: file } }, triggerDetail: { trigger: { index: 0, ...t }, history: [], queued: [] } } }));
  assert.equal(quietUntil(always, at), Number.POSITIVE_INFINITY);
  assert.match(head(always), /^Quiet for more than a week ?\.$/);
  const page = (file) => words(automationLimits({ role: "operator", now: at, query: { index: 0 }, data: { snapshot: { pauseWindows: { windows: file } }, triggerDetail: { trigger: { index: 0, ...t }, history: [] } } }));
  assert.match(page(many), /Only the first 16 of its 17 quiet hours are drawn, so it may be quiet where the week is open\./);
  assert.doesNotMatch(page(many.slice(1)), /Only the first/);
  // An agent's read keeps a folder's last name alone, which two folders may share: whether that window is over it is not known.
  const site = { type: "cron", folder: "site" };
  assert.deepEqual([quietOver({ pauseWindows: { windows: [{ ...over, scope: "site" }] } }, site).known, quietOver({ pauseWindows: { windows: [{ ...over, scope: "docs" }] } }, site).known, quietHolds({ scope: "site" }, site), quietHolds({ scope: "*" }, site)], [false, true, false, true]);
  const agent = await drawAutomation({ role: "agent", state: { change: (s) => { s.pauseWindows = { windows: windows({ ...NIGHT, from: "00:00", to: "23:59" }) }; } } });
  assert.match(said(agent, "p-wa1c-limits"), /What the quiet hours are over is not in this read/);
  assert.doesNotMatch(said(agent, "p-wa1c-limits"), /Quiet hours none|Sun 11 may start/);
});

test("its models and steps say at least, and not known, where a read was cut or failed", async () => {
  const stop = await drawAutomation({ index: 1, file: { grant: { ...GRANT, mode: "merge" } }, beside: { mergeGate: { recordsOf: async () => null, journal: async () => null, notesOf: async () => ({}), stopOf: async () => ({ unreadable: "error" }) } } });
  assert.match(said(stop, "p-wa1c-steps"), /whether all merging is stopped could not be read/);
  assert.doesNotMatch(said(stop, "p-wa1c-steps"), /by the worker, once all is right/);
  const full = (page) => words(page).match(/Land (?:you merge|its merge grant)[^;.]*/)?.[0];
  assert.match(full(stop), /^Land you merge for now: whether all merging is stopped could not be read/, "and its steps in full say the same");
  const held = await drawAutomation({ index: 1, file: { grant: { ...GRANT, mode: "merge" } }, beside: { mergeGate: { recordsOf: async () => null, journal: async () => null, notesOf: async () => ({}), stopOf: async () => ({ row: { at: NOW, by: "ada" } }) } } });
  assert.match(full(held), /^Land you merge since all merging is stopped/);
});

test("no link of one automation leads to a line its Edit tab does not have", async () => {
  const { AUTOMATION_DRAW: DRAW } = await import("./helpers/automation-page-goldens.mjs");
  const edits = new Map(), at = async (index, over) => { const key = `${index}`; if (!edits.has(key)) edits.set(key, await drawAutomation({ ...over, page: "trigger-edit", index })); return edits.get(key); };
  let seen = 0;
  for (const index of [0, 1, 2, 3]) for (const page of ["trigger", "trigger-merging"]) for (const role of ["operator", "viewer"]) {
    const drawn = await drawAutomation({ index, page, role });
    for (const [, line] of drawn.matchAll(/\/automation\/triggers\/\d+\/edit#(wae-[a-z]+)"/g)) { seen += 1; assert.ok((await at(index)).includes(` id="${line}"`), `${index} ${page} ${role}: #${line}`); }
  }
  assert.ok(seen > 10, `${seen} links were walked`);
  assert.ok(Object.keys(DRAW).length > 0);
});

test("a run is said by what became of it: refused, cancelled and failed are three things, and what was not metered is not free", async () => {
  const run = (over) => ({ jobId: `tidy-${over.outcome}`, triggerIndex: 0, triggerType: "cron", kind: "local", target: null, startedAt: new Date(NOW - 26 * HOUR).toISOString(), endedAt: new Date(NOW - 25 * HOUR).toISOString(), ...over });
  const { automationDid, automationLatest } = await import("../src/console/panels/automation-calm.mjs");
  const t = { type: "cron", index: 0, folder: "/srv/site", pattern: "0 2 * * *", flow: "tidy", runKind: "local" }, history = [run({ outcome: "refused" }), run({ outcome: "cancelled" }), run({ outcome: "failed" }), run({ outcome: "completed" })];
  const view = { role: "operator", now: NOW, page: "trigger", query: { index: 0 }, data: { snapshot: { triggers: { triggers: [t] }, active: [], recordsWhole: true }, triggerDetail: { trigger: t, history, historyIncomplete: false } } };
  assert.match(words(automationLatest(view)), /Refused.*Cancelled.*Failed.*Went well/);
  assert.match(words(automationDid(view)), /What they cost was not metered/);
  assert.doesNotMatch(words(automationDid(view)), /\$0\.00/);
  const paid = { ...view, data: { ...view.data, triggerDetail: { ...view.data.triggerDetail, history: [...history, { ...run({ outcome: "completed", jobId: "tidy-old" }), startedAt: new Date(NOW - 29 * DAY).toISOString(), tokens: { input: 1, output: 1, cost: 0.5, byModel: [{ provider: "openai", model: "gpt-5.5", cost: 0.5 }] } }] } } };
  assert.match(words(automationDid(paid)), /\$0\.50 paid, 4 not metered/);
  assert.match(words(automationDid(paid)), /1 more started before \d+ [A-Z][a-z]{2}, where these weeks begin\./, "the bars and the number add up");
});

test("with the pools unread no weight is changed", async () => {
  const file = { pools: { default: { strong: { candidates: [SONNET, QWEN] } } }, run: { modelSelection: { strategy: "random", pool: "strong" }, provider: undefined, model: undefined, models: undefined, maxSubscriptionUsd: "20.00" } };
  const page = await drawAutomation({ file, query: "change=weights", models: () => ({ state: "unreadable", partial: true, sharedPools: [], randomPools: [], roles: [] }) });
  assert.match(said(page, "p-wa1c-weights"), /could not be read now, so none is changed here/);
});

test("what a model merged is at least so much where not every run was read, and none only where all were", async () => {
  const { automationModels } = await import("../src/console/panels/automation-calm.mjs");
  const at = (run, delivered) => {
    const t = { type: "label", index: 0, any: ["pi:x"], forge: "github", flow: "fix", runKind: "github", ...run };
    return words(automationModels({ role: "operator", now: NOW, page: "trigger", query: { index: 0 }, data: { snapshot: { triggers: { triggers: [t] } }, triggerDetail: { trigger: t, history: [] }, delivered: { state: "ready", by: { rows: [] }, totals: { merged: 18, closedUnmerged: 0, costPerMergedMicros: null }, ...delivered } } }));
  };
  const pool = { modelSelection: { kind: "random", candidates: ["openai/gpt-5.5", "anthropic/claude-sonnet-5-5"] } };
  assert.match(at(pool, { short: false }), / none/);
  assert.doesNotMatch(at(pool, { short: true }), / none/);
  const one = { provider: "openai", model: "gpt-5.5" };
  assert.match(at(one, { short: true }), /merged at least 18 of at least 18 here/);
  assert.match(at(one, { short: false }), /merged 18 of 18 here/);
});

test("every mark a week of hours can draw has its look in the styles all pages share, so Edit draws one as the automation's own page does", () => {
  const start = weekStartOf(NOW), looks = ["ok", "bad", "you", "no", "now", "plan"];
  const marks = looks.map((look, i) => ({ at: start + i * 3_600_000, look, ...(look === "plan" ? { to: start + 9 * 3_600_000 } : {}) }));
  const drawn = [true, false].map((known) => String(hoursWeek({ start, now: NOW, spans: known ? [{ start, end: start + 3_600_000 }] : [], marks, known }))).join("");
  const names = new Set([...drawn.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(" ")).filter((name) => /^hr-./.test(name)));
  for (const look of looks) assert.ok(names.has(`hr-m--${look}`), look);
  assert.ok(names.has("hr-u") && names.has("hr-i--u"), "hours that were not read");
  assert.deepEqual([...names].filter((name) => !new RegExp(`\\.${name}(?![\\w-])`).test(PULSE_CSS)), []);
});
