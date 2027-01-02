import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { zeroTouchView, ZERO_TOUCH_NOT_STARTED, ZERO_TOUCH_UNREAD_REASONS } from "../src/zero-touch-view.mjs";
import { loadPageData, parsePageQuery, pageQueryString, renderPage, panelIds } from "../src/console/pages.mjs";
import { QUESTION_GROUP_STATUSES } from "@edgehero/pi-dispatch/question-groups";
import { ZERO_TOUCH_CAUSES, ZERO_TOUCH_COVERAGE_WORDS, ZERO_TOUCH_PANELS, ZERO_TOUCH_SOURCE_WORDS, ZERO_TOUCH_WORDS, zeroTouchAsks, zeroTouchFix, zeroTouchFixed, zeroTouchNumbers, zeroTouchProjects, zeroTouchRules } from "../src/console/panels/zero-touch.mjs";
import { FIX_DRAFT_WHY } from "@edgehero/pi-dispatch/fix-draft";
import { FIX_DRAFT_NOT } from "../src/fix-draft-view.mjs";
import { TRIAL_STOP_WORDS, argvShown, trialCapUsd, trialCommand, trialEnvOf, trialOf, trialShown, trialStop, trialText } from "../src/fix-trial-view.mjs";
import { CANARY_VENUE_KEYS, decodeCandidate } from "@edgehero/pi-dispatch/canary-instructions";
import { zeroTouchFixture, ZERO_TOUCH_DRAFT, ZERO_TOUCH_DRAW, ZERO_TOUCH_PROJECTS, ZERO_TOUCH_SETTINGS } from "./helpers/zero-touch-goldens.mjs";
import { assertClean } from "./helpers/console-pages-harness.mjs";
import { fixesInPart, makeZeroTouchService, trialFor, undoRates } from "../src/zero-touch-data.mjs";
import { computeZeroTouch, TOUCH_NOT_STARTED, TOUCH_UNREAD_REASONS } from "@edgehero/pi-dispatch/zero-touch";
const NOW = 1800000000000;
/** One number of the page: its tile by its label, as text. */
const statOf = (out, label) => new RegExp(`<div class="wf-stat[^"]*"><span>${label}</span>([^]*?)</div>(?=\\s*<div class="wf-stat|\\s*</div>)`).exec(String(out))?.[1].replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() ?? null;
const viewOf = (raw, over = {}) => ({ role: "operator", readOnly: false, now: NOW, query: { days: 30 }, data: { zeroTouch: raw }, ...over });
/** The words of a page, tags and the scripts' own text dropped. */
const wordsOf = (page) => String(page).replace(/<(script|style|template)\b[^]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

test("the page renders the actual draft-answer recount for every reading role and selected interval", async () => {
  const day = 86400000, scope = "a".repeat(64), other = "b".repeat(64);
  const records = [["as-drafted", 1, "api", scope], ["edited", 12, "api", scope], ["other-repo", 1, "api", other], ["other-project", 1, "web", other], ["offered", 1, "api", scope], ["helper", 1, "api", scope]].map(([jobId, days, project, touchScopeId]) => ({ jobId, project, touchScopeId, kind: "github", target: `acme/${project}#1`, touchTrackingVersion: 1, endedAt: new Date(NOW - days * day).toISOString(), ...(jobId === "helper" ? { purpose: "answer-draft" } : {}) }));
  const events = ["as-drafted", "as-drafted", "edited", "other-repo", "other-project", "helper"].map(runId => ({ runId, cause: "question-answer", answerSource: "draft", draftRunId: "private-helper", at: NOW - day }));
  for (const [selection, expected] of [[{}, 4], [{ project: "api" }, 3], [{ project: "api", scopeId: scope }, 2], [{ project: "api", scopeId: scope, windowDays: 7 }, 1]]) {
    const report = computeZeroTouch({ records, events, nowMs: NOW, coverage: { fromMs: NOW - 90 * day }, ...selection });
    assert.equal(report.totals.draftAnswers, expected);
    for (const role of ["operator", "viewer", "agent"]) {
      const page = String((await renderPage("zero-touch", { session: { name: "reader", role }, data: { now: NOW, zeroTouch: report }, query: { days: selection.windowDays ?? 30, project: selection.project ?? null, scope: selection.scopeId ?? null } })).html);
      const tile = statOf(page, "Answered from a draft");
      assert.ok(tile.startsWith(`${expected} ${ZERO_TOUCH_WORDS.drafts}`), `${role}: the selected count, ${tile}`);
      assert.doesNotMatch(page.match(/<section id="p-wzc-nums" data-panel>([^]*?)<\/section>/)[1], /Coming next|Available with|#772|private-helper|as-drafted|other-project/);
    }
  }
});

test("draft counts distinguish covered zero, partial retained counts and unavailable history", async () => {
  for (const count of [0, 1, 6]) {
    const raw = zeroTouchFixture(NOW); raw.totals.draftAnswers = count;
    const view = { role: "viewer", data: { zeroTouch: raw }, query: { days: 30 }, now: NOW };
    assert.equal(statOf(zeroTouchNumbers(view), "Answered from a draft"), `${count} ${ZERO_TOUCH_WORDS.drafts}`);
    raw.coverage.partial = true;
    assert.equal(statOf(zeroTouchNumbers(view), "Answered from a draft"), `${count} ${ZERO_TOUCH_WORDS.drafts}. ${ZERO_TOUCH_WORDS.draftsPartial}`, "never the retained suffix as a whole-window count");
  }
  for (const raw of [null, { state: "unavailable", totals: { draftAnswers: 0 } }, { ...zeroTouchFixture(NOW), coverage: { partial: true, fromMs: NOW, reasons: ["touch-index-lost"] } }]) {
    // A report that could not be read (issue #988): the page says why once, and draws no number.
    assert.doesNotMatch(String(zeroTouchNumbers(viewOf(raw))), /wf-stat|<b>0<\/b>/, "lost evidence is not a known zero");
    const page = String((await renderPage("zero-touch", { session: { name: "ops", role: "operator" }, data: { now: NOW, zeroTouch: raw }, query: { days: 30 } })).html);
    assert.equal(page.split(ZERO_TOUCH_WORDS.unavailable).length - 1, 1, "said once on the page");
    assert.deepEqual([...page.matchAll(/<section id="(p-wzc-[a-z]+)" data-panel>/g)].map(([, id]) => id), ["p-wzc-nums"], "the numbers panel alone is drawn");
  }
});

test("Zero touch query refuses unknown, duplicate and malformed input before a reader is called", () => {
  for (const query of ["days=8", "days=7&days=30", "scope=../../secret", "project=<script>", "question=SECRET_QUESTION"]) {
    const result = parsePageQuery("zero-touch", query);
    assert.equal(typeof result.refusal, "string", query);
    assert.ok(!result.refusal.includes("SECRET_QUESTION"));
  }
  const parsed = parsePageQuery("zero-touch", "days=90&project=api").query;
  assert.deepEqual(parsed, { days: 90, project: "api", scope: null });
  assert.equal(pageQueryString("zero-touch", parsed), "days=90&project=api");
});

test("missing-project drilldowns preserve their reserved identity without changing ordinary project filters", async () => {
  const query = parsePageQuery("zero-touch", "days=7&project=%7E").query;
  assert.equal(query.project, "~");
  assert.deepEqual(parsePageQuery("zero-touch", pageQueryString("zero-touch", query)).query, query);
  const touched = parsePageQuery("runs", "touched=1&days=7&project=%7E").query;
  assert.equal(touched.filter.project, "~");
  assert.deepEqual(parsePageQuery("runs", pageQueryString("runs", touched)).query, touched);
  assert.equal(typeof parsePageQuery("runs", "project=%7E").refusal, "string", "the ordinary run project filter still takes project ids only");
  assert.equal(typeof parsePageQuery("zero-touch", "project=~&project=unassigned").refusal, "string");
  const scopeId = "a".repeat(64);
  const report = computeZeroTouch({ nowMs: NOW, windowDays: 7, coverage: { fromMs: NOW - 60 * 86400000 }, records: [{ jobId: "missing", project: null, touchScopeId: scopeId, touchTrackingVersion: 1, kind: "github", target: "acme/missing#1", endedAt: new Date(NOW - 86400000).toISOString() }], events: [{ runId: "missing", cause: "steer", at: NOW - 86400000 }] });
  const page = String((await renderPage("zero-touch", { session: { name: "ops", role: "operator" }, data: { now: NOW, zeroTouch: report }, query })).html);
  assert.match(page, /href="\/runs\/zero-touch\?days=7&amp;project=%7E"/);
  assert.match(page, new RegExp(`href="/runs/zero-touch\\?days=7&amp;project=%7E&amp;scope=${scopeId}"`), "the selected project reveals its repository link");
  assert.match(page, /href="\/runs\?project=%7E&amp;touched=1&amp;days=7"/);
  assert.match(wordsOf(page), /Only runs in no project\. Show every project \./);
  assert.match(wordsOf(page), /The selected project 1 of 1/);
  assert.match(page, /Runs in no project only\. <a class="link" href="\/runs\/zero-touch\?days=7">Every project<\/a>/, "only as the way back to them all");
  assert.doesNotMatch(page, /<b>Every project<\/b>/, "never as whose numbers these are");
});

test("the page shows incomplete waiting history without suppressing the valid current rate", async () => {
  const scopeId = "a".repeat(64), day = 86400000;
  const report = computeZeroTouch({ nowMs: NOW, windowDays: 7, coverage: { fromMs: NOW - 50 * day }, records: [
    { jobId: "current", project: "api", touchScopeId: scopeId, touchTrackingVersion: 1, kind: "github", target: "acme/api#1", endedAt: new Date(NOW - day).toISOString() },
    { jobId: "old-approval", project: "api", touchScopeId: scopeId, touchTrackingVersion: 1, kind: "github", target: "acme/api#2", reason: "awaiting-approval", endedAt: new Date(NOW - 60 * day).toISOString() },
  ], events: [{ runId: "current", cause: "steer", at: NOW - day }] });
  const projected = zeroTouchView(report, { role: "viewer", nowMs: NOW });
  assert.deepEqual([projected.totals.rate, projected.totals.waitingHours, projected.totals.pending, projected.totals.waitingUnknown], [100, null, null, 1]);
  assert.equal(projected.projects[0].streakDays, null);
  assert.equal(projected.projects[0].zeroTouch, false);
  const rendered = String((await renderPage("zero-touch", { session: { name: "viewer", role: "viewer" }, data: { now: NOW, zeroTouch: report }, query: { days: 7 } })).html);
  assert.match(rendered, /100%/);
  // A count and its noun agree (issue #988).
  assert.ok(wordsOf(rendered).includes("1 of 1 run needed a person"));
  assert.doesNotMatch(wordsOf(rendered), /\b1 runs\b/);
  assert.equal(statOf(rendered, "Waited for a person"), `not known ${ZERO_TOUCH_WORDS.waitingPartial}`, "no 0h, and no count of what waits now");
  assert.ok(wordsOf(rendered).includes("waiting history incomplete"), "on the project's row too");
  assert.doesNotMatch(rendered, /zero touch, 30\+ days/);
});

test("page reads its bounded report once, without a fleet snapshot or classifier side effect", async () => {
  const calls = [];
  const query = { days: 7, project: "api", scope: null };
  const data = await loadPageData("zero-touch", query, { now: () => NOW, zeroTouch: async (q) => { calls.push(q); return zeroTouchFixture(NOW); }, fleet: { snapshot: () => assert.fail("no snapshot"), parkedCount: async () => 0 } }, { role: "viewer" });
  assert.equal(calls.length, 1);
  // The read is also handed the page's deadline (`within`, issue #988), a function and no part of what is asked for.
  const { within, ...asked } = calls[0];
  assert.equal(typeof within, "function");
  assert.deepEqual(asked, { windowDays: 7, project: "api", scopeId: null, role: "viewer" });
  assert.deepEqual(data.zeroTouch.groups, []);
  assert.equal(data.zeroTouch.totals.touched, 38);
});

test("role projection drops private and unknown data before rendering or result serialization", () => {
  const raw = zeroTouchFixture(NOW);
  raw.question = "SECRET_QUESTION"; raw.excerpts = ["SECRET_QUESTION"]; raw.groups[0].question = "SECRET_QUESTION";
  raw.fixes[0].sentence = "SECRET_INSTRUCTION"; raw.fixes[0].actor = "SECRET_ACTOR";
  const viewer = JSON.stringify(zeroTouchView(raw, { role: "viewer", nowMs: NOW }));
  for (const text of ["SECRET_QUESTION", "SECRET_INSTRUCTION", "SECRET_ACTOR", "Test command", "Package manager"]) assert.ok(!viewer.includes(text), text);
  const operator = JSON.stringify(zeroTouchView(raw, { role: "operator", nowMs: NOW }));
  assert.ok(operator.includes("Test command"));
  assert.ok(!operator.includes("SECRET_QUESTION"));
  assert.ok(!operator.includes("SECRET_INSTRUCTION"));
});

test("cause charts, project/repository values and metric scale retain the actual counts", async () => {
  const report = zeroTouchFixture(NOW);
  assert.equal(report.causes.reduce((sum, c) => sum + c.count, 0), report.totals.touched);
  assert.deepEqual(ZERO_TOUCH_CAUSES.map((c) => c.cause), report.causes.map((c) => c.cause));
  const result = await renderPage("zero-touch", { session: { name: "ops", role: "operator" }, data: { now: NOW, zeroTouch: report }, query: { days: 30, project: "api" } });
  const html = String(result.html);
  assert.match(html, /38 of 214 runs needed a person/);
  assert.match(html, /acme\/api-docs/);
  assert.match(html, /aria-valuenow="4\.0"/);
  assert.match(html, /width="10\.0%"/); // 4% on the published card's 40% meter scale.
  assert.match(html, /x1="12.5%"/); // The same scale places the 5% goal here.
  assert.match(html, /full scale 13 touched runs/);
  assert.match(html, /Questions 9, Approvals 2, Failed, then run again 2/);
  assert.match(html, /aria-current="page"[^>]*>.*?Zero touch/);
  assert.match(html, /<details class="wzt-p" open>/);
  assert.equal(panelIds("zero-touch").filter((id) => id.startsWith("p-wzc-")).length, 10);
});

test("a fix whose questions were read in part is observed while its runs are few, and not known after that; a fix of the settings keeps its own word (#1314)", () => {
  const fix = (over) => ({ id: "f", groupId: "g", beforeCount: 6, beforeRuns: 20, afterCount: 0, subsequentRuns: 20, partial: false, worked: true, status: "helping", undoneAt: null, ...over });
  const [many, few, undone, config] = fixesInPart([fix(), fix({ subsequentRuns: 9 }), fix({ undoneAt: 5 }), fix({ groupId: null })], true);
  assert.deepEqual([many, few, undone].map((f) => [f.status, f.partial, f.worked]), [["unknown", true, false], ["observing", true, false], ["observing", true, false]]);
  assert.deepEqual(config, fix({ groupId: null }));
  const whole = [fix()];
  assert.equal(fixesInPart(whole, false), whole);
});

test("operators can preview only guarded writes; viewer/read-only keep the read interactions", async () => {
  const operator = await ZERO_TOUCH_DRAW["zero-touch-populated.operator"]();
  for (const action of ["zero-touch-name", "zero-touch-instruction", "zero-touch-group", "zero-touch-undo"]) assert.ok(operator.includes(`data-action="${action}"`), action);
  assert.ok(!operator.includes("Draft it for me")); assert.ok(!operator.includes("Save standing answer"));
  for (const key of ["zero-touch-populated.viewer", "zero-touch-readonly.operator"]) {
    const html = await ZERO_TOUCH_DRAW[key]();
    assert.ok(!html.includes("data-action="), key);
    assert.ok(html.includes("<details class=\"wzt-p\""));
    assert.ok(html.includes("/runs/zero-touch?days=7"));
  }
  const viewer = await ZERO_TOUCH_DRAW["zero-touch-populated.viewer"]();
  assert.ok(!viewer.includes("Test command")); assert.ok(!viewer.includes("gh-71c2"));
});

test("missing and partial history cannot render a reassuring zero-rate or successful fix", async () => {
  const unavailable = await ZERO_TOUCH_DRAW["zero-touch-unavailable.operator"]();
  assert.ok(unavailable.includes(ZERO_TOUCH_WORDS.unavailable));
  assert.ok(!unavailable.includes("<b>0%"));
  assert.ok(!unavailable.includes("undefined"));
  assert.ok(!unavailable.includes("No workload runs ended"));
  const partial = await ZERO_TOUCH_DRAW["zero-touch-partial.operator"]();
  assert.ok(partial.includes("Partial 90-day window"));
  assert.ok(partial.includes("the interval before was not covered"));
  const observing = await ZERO_TOUCH_DRAW["zero-touch-observing.operator"]();
  assert.ok(observing.includes("A part of the days before or after it is not covered, so its counts are not compared."));
});

test("unreadable touch coverage and a collapsed observed window never render known zero counts", async () => {
  // Tracking that has not started beside evidence that was lost or not read is still unread: the last three.
  for (const reasons of [["touch-index-unavailable"], ["touch-index-lost"], ["touch-actions-unresolved"], ["touch-events-missing"], ["touch-tracking-not-started", "touch-index-lost"], ["touch-tracking-not-started", "touch-actions-unresolved"], ["touch-tracking-not-started", "touch-index-unavailable"]]) {
    const raw = zeroTouchFixture(NOW);
    raw.coverage = { requestedFromMs: NOW - 30 * 86400_000, fromMs: reasons[0] === "touch-index-unavailable" ? NOW - 10 * 86400_000 : NOW, partial: true, reasons };
    raw.totals = { runs: 0, touched: 0, rate: null };
    const shown = zeroTouchView(raw, { role: "operator", nowMs: NOW });
    assert.equal(shown.state, "unavailable", reasons.join());
    assert.deepEqual(shown.totals, {}, reasons.join());
    assert.deepEqual(shown.projects, [], reasons.join());
    const page = String((await renderPage("zero-touch", { session: { name: "ops", role: "operator" }, data: { now: NOW, zeroTouch: raw }, query: { days: 30 } })).html);
    assert.ok(page.includes(ZERO_TOUCH_WORDS.unavailable));
    assert.ok(!page.includes(ZERO_TOUCH_WORDS.notStarted), reasons.join());
    for (const claim of ["0 of 0", "No runs", "No touches", "wf-stat"]) assert.ok(!page.includes(claim), `${reasons.join()}: ${claim}`);
  }
  const partial = zeroTouchFixture(NOW);
  partial.coverage = { requestedFromMs: NOW - 90 * 86400_000, fromMs: NOW - 10 * 86400_000, partial: true, reasons: ["retained-window"] };
  const shown = zeroTouchView(partial, { role: "viewer", nowMs: NOW });
  assert.equal(shown.state, "ready", "a shorter observed interval remains useful");
  assert.equal(shown.totals.touched, 38);
  assert.equal(shown.totals.runs, 214);
});

test("tracking that has not started says so once, with no totals and no zeros, and is not a failed read", async () => {
  const notStarted = (over = {}) => { const raw = zeroTouchFixture(NOW); raw.coverage = { requestedFromMs: NOW - 30 * 86400_000, fromMs: NOW, partial: true, reasons: ["touch-tracking-not-started"] }; raw.totals = { runs: 0, touched: 0, rate: null, draftAnswers: 0, pending: 0, waitingHours: 0, stopped: 0 }; return Object.assign(raw, over); };
  // By its reasons alone, and by the state the worker's report carries.
  for (const raw of [notStarted(), notStarted({ state: "not-started" })]) {
    for (const role of ["operator", "viewer"]) {
      const shown = zeroTouchView(raw, { role, nowMs: NOW });
      assert.equal(shown.state, "not-started");
      assert.deepEqual([shown.totals, shown.projects, shown.groups, shown.fixes, shown.trend], [{}, [], [], [], []]);
      assert.deepEqual(zeroTouchView(shown, { role, nowMs: NOW }), shown, "the page's projection is read again by each panel");
      const page = String((await renderPage("zero-touch", { session: { name: role, role }, data: { now: NOW, zeroTouch: raw }, query: { days: 30 } })).html);
      const words = wordsOf(page);
      assert.equal(words.split(ZERO_TOUCH_WORDS.notStarted).length - 1, 1, "said once");
      assert.ok(!words.includes("could not be read"), "nothing failed");
      for (const claim of ["0 of 0", "No runs", "No touches", "Not enough history", " 0 runs", " 0h", "0 waiting now", "0 fixes recorded", " 0% ", ZERO_TOUCH_WORDS.empty, ZERO_TOUCH_WORDS.noFixes, ZERO_TOUCH_WORDS.noGroups, "undefined", "NaN"]) assert.ok(!words.includes(claim), `${role}: ${claim}`);
      assert.ok(!page.includes("<b>0</b>") && !page.includes("<b>0%"));
      assert.deepEqual([...page.matchAll(/<section id="(p-wzc-[a-z]+)"/g)].map((m) => m[1]), ["p-wzc-nums"], "the numbers panel alone");
      assert.ok(page.includes("/runs/zero-touch?days=7"), "the window can still be chosen");
      // The card keeps the window that was asked for, the report's own or the page's.
      for (const days of [7, 90]) {
        assert.equal(zeroTouchView({ ...raw, windowDays: days }, { role, nowMs: NOW }).windowDays, days);
        assert.equal(zeroTouchView({ ...raw, windowDays: undefined }, { role, nowMs: NOW, windowDays: days }).windowDays, days);
        const asked = String((await renderPage("zero-touch", { session: { name: role, role }, data: { now: NOW, zeroTouch: { ...raw, windowDays: days } }, query: { days } })).html);
        assert.match(asked, new RegExp(`aria-current="[a-z]+"[^>]*>${days} days<`), `${role}: ${days} days`);
      }
    }
  }
  // Each card on its own, as a reader of one panel gets it: a title, and no count.
  const view = { role: "operator", now: NOW, query: { days: 30 }, data: { zeroTouch: zeroTouchView(notStarted(), { role: "operator", nowMs: NOW }) } };
  for (const [id, panel] of ZERO_TOUCH_PANELS) {
    if (id !== "p-wzc-nums") { assert.equal(String(panel(view)), "", `${id}: nothing of its own`); continue; }
    const words = wordsOf(panel(view)).replace(/(7|30|90) days/g, "");
    assert.ok(!/\d/.test(words) && words.includes(ZERO_TOUCH_WORDS.notStarted), words);
  }
  // The golden is that state, drawn through the page's own load.
  const golden = wordsOf(await ZERO_TOUCH_DRAW["zero-touch-not-started.operator"]());
  assert.equal(golden.split(ZERO_TOUCH_WORDS.notStarted).length - 1, 1);
  assert.ok(!golden.includes("could not be read"));
  // The control: a read that showed an interval with no runs in it keeps its own empty words and its zeros.
  const empty = await ZERO_TOUCH_DRAW["zero-touch-empty.viewer"]();
  assert.ok(empty.includes("No runs") && wordsOf(empty).includes("0 of 0 runs needed a person") && !empty.includes(ZERO_TOUCH_WORDS.notStarted) && !empty.includes(ZERO_TOUCH_WORDS.unavailable));
  // A report the worker called unavailable stays so, whatever its reasons hold.
  assert.equal(zeroTouchView(notStarted({ state: "unavailable" }), { role: "viewer", nowMs: NOW }).state, "unavailable");
  // A started index over a short interval is ready, as before.
  const started = notStarted({ coverage: { requestedFromMs: NOW - 30 * 86400_000, fromMs: NOW - 3600_000, partial: true, reasons: [] } });
  assert.equal(zeroTouchView(started, { role: "viewer", nowMs: NOW }).state, "ready");
});

test("a report waiting only on actions this host can settle says so with the settle, once, and never settles on the view (#1076)", async () => {
  const collapsed = (over = {}) => ({ ...zeroTouchFixture(NOW), state: "unavailable", unresolvedOnly: true, coverage: { requestedFromMs: NOW - 30 * 86400_000, fromMs: NOW, partial: true, reasons: ["touch-actions-unresolved"] }, waiting: { touches: 2, unknown: 1, fixes: 0 }, ...over });
  const view = zeroTouchView(collapsed(), { role: "operator", nowMs: NOW });
  assert.deepEqual([view.state, view.waiting], ["waiting", { touches: 2, unknown: 1, fixes: 0, refused: 0 }]);
  assert.deepEqual(view.totals, {}, "no zero nobody counted");
  // The page projects its data and the panels project it again: the second pass keeps the state.
  assert.equal(zeroTouchView(view, { role: "operator", nowMs: NOW }).state, "waiting");
  // The controls: nothing here to settle, a collapse with another reason beside it, and a read that failed stay unavailable.
  assert.equal(zeroTouchView(collapsed({ waiting: { touches: 0, unknown: 1, fixes: 0 } }), { role: "operator", nowMs: NOW }).state, "unavailable");
  assert.equal(zeroTouchView(collapsed({ unresolvedOnly: undefined }), { role: "operator", nowMs: NOW }).state, "unavailable");
  assert.equal(zeroTouchView({ state: "unavailable", failure: "read-failed", waiting: { touches: 2 } }, { role: "operator", nowMs: NOW }).state, "unavailable");
  const operator = wordsOf(await ZERO_TOUCH_DRAW["zero-touch-waiting.operator"]());
  const said = "Zero touch is waiting for 2 actions to be settled: they ran, and their touches were not recorded. Until then the rate is not shown; missing history is never counted as zero touches.";
  assert.equal(operator.split(said).length - 1, 1, operator);
  assert.ok(operator.includes("Settle them") && !operator.includes("could not be read") && !operator.includes("Zero-touch streak"), "the numbers panel alone, with the settle");
  const viewer = wordsOf(await ZERO_TOUCH_DRAW["zero-touch-waiting.viewer"]());
  assert.ok(viewer.includes(said) && viewer.includes(ZERO_TOUCH_WORDS.settleBy) && !viewer.includes("Settle them"));
  // A ready report with touches this host holds (their begin never reached Valkey): counted as not yet recorded.
  const ready = wordsOf((await renderPage("zero-touch", { session: { name: "ops", role: "operator" }, data: { now: NOW, zeroTouch: { ...zeroTouchFixture(NOW), waiting: { touches: 1, unknown: 0, fixes: 0 } } }, query: { days: 30 } })).html);
  assert.ok(ready.includes("1 action that ran is waiting to be settled, so its touch is not counted yet.") && ready.includes("Settle them") && ready.includes("18%"));
});

test("the view's reason lists are the worker's own", () => {
  assert.equal(ZERO_TOUCH_NOT_STARTED, TOUCH_NOT_STARTED);
  assert.deepEqual([...ZERO_TOUCH_UNREAD_REASONS], [...TOUCH_UNREAD_REASONS]);
});

test("a read that throws is caught and says what failed; a read that answered nothing says only that it could not be read", async () => {
  const load = (zeroTouch) => loadPageData("zero-touch", { days: 30 }, { now: () => NOW, zeroTouch, fleet: { parkedCount: async () => 0 } }, { role: "operator" });
  const page = async (data) => wordsOf((await renderPage("zero-touch", { session: { name: "ops", role: "operator" }, data, query: { days: 30 } })).html);
  const thrown = await load(async () => { throw new Error("ECONNREFUSED 10.0.0.7:6379 /srv/secret/path"); });
  assert.deepEqual([thrown.zeroTouch.state, thrown.zeroTouch.failure], ["unavailable", "read-failed"]);
  const said = await page(thrown);
  assert.equal(said.split(ZERO_TOUCH_WORDS.readFailed).length - 1, 1, "the reason, once");
  assert.equal(ZERO_TOUCH_WORDS.readFailed, "The read itself failed on this console. Its log has the reason.", "only what is known: no cause is guessed");
  // The log the sentence points at: one line, the error's code or kind, never its text. A log that throws fails no page.
  const lines = [];
  const logged = (zeroTouch, log = (line) => lines.push(line)) => loadPageData("zero-touch", { days: 30 }, { now: () => NOW, zeroTouch, log, fleet: { parkedCount: async () => 0 } }, { role: "operator" });
  await logged(async () => { throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.7:6379"), { code: "ECONNREFUSED" }); });
  await logged(async () => { throw new TypeError("/srv/secret/path is not a record"); });
  await logged(async () => { throw Object.assign(new Error("x"), { code: "bad code\n/srv/secret", name: "also bad/name" }); });
  await logged(async () => zeroTouchFixture(NOW));
  await logged(async () => null);
  assert.deepEqual(lines, ["console: the Zero touch read failed (ECONNREFUSED)", "console: the Zero touch read failed (TypeError)", "console: the Zero touch read failed (error)"]);
  assert.equal((await logged(async () => { throw new Error("down"); }, () => { throw new Error("log is gone"); })).zeroTouch.failure, "read-failed");
  assert.ok(said.includes(ZERO_TOUCH_WORDS.unavailable));
  assert.ok(!said.includes("ECONNREFUSED") && !said.includes("/srv/secret"), "never the error's own text");
  assert.ok(!said.includes(ZERO_TOUCH_WORDS.notStarted));
  // A failure the panel has no sentence for is not carried.
  assert.ok(!Object.hasOwn(zeroTouchView({ state: "unavailable", failure: "<b>anything</b>" }, { role: "operator", nowMs: NOW }), "failure"));
  // The controls: a read that answered null, and one that answered, say no such reason.
  const none = await load(async () => null);
  assert.ok(!Object.hasOwn(none.zeroTouch, "failure"));
  const plain = await page(none);
  assert.ok(plain.includes(ZERO_TOUCH_WORDS.unavailable) && !plain.includes(ZERO_TOUCH_WORDS.readFailed));
  const read = await page(await load(async () => zeroTouchFixture(NOW)));
  assert.ok(!read.includes(ZERO_TOUCH_WORDS.readFailed) && !read.includes(ZERO_TOUCH_WORDS.unavailable));
});

test("a read that failed says so once and draws no number; a read that answered with no streak yet says what makes one", async () => {
  for (const unread of [null, { state: "unavailable" }, { state: "unavailable", failure: "read-failed" }]) assert.equal(statOf(zeroTouchNumbers(viewOf(unread)), "Zero-touch streak"), null, JSON.stringify(unread));
  const page = wordsOf(await ZERO_TOUCH_DRAW["zero-touch-unavailable.operator"]());
  // Issue #988: one panel, and the sentence once, where eight cards said "could not be read" seven times over.
  assert.equal(page.split(ZERO_TOUCH_WORDS.unavailable).length - 1, 1);
  assert.equal(page.split("could not be read").length - 1, 1);
  const raw = zeroTouchFixture(NOW);
  raw.projects = [];
  assert.equal(statOf(zeroTouchNumbers(viewOf(raw)), "Zero-touch streak"), "not known 30 days of observed activity make a zero-touch project");
});

// ---- issue #1360: what the WorkZeroTouchCalm card carried over ------------------------------------------------------------------

test("the numbers: touches per 10 attempts against the 5% goal, with its word and its week-by-week line over the goal", () => {
  const out = (rate, over = {}) => { const raw = zeroTouchFixture(NOW); raw.totals.rate = rate; raw.totals.deltaPoints = -6; Object.assign(raw, over); return zeroTouchNumbers(viewOf(raw)); };
  assert.match(statOf(out(18), "Touches per 10 attempts"), /^1\.8 18%, down 6 points from 24% Above goal /);
  // An earlier rate nobody could work out is left out, and a window with none before it says so.
  const before = (totals) => { const raw = zeroTouchFixture(NOW); Object.assign(raw.totals, totals); return statOf(zeroTouchNumbers(viewOf(raw)), "Touches per 10 attempts"); };
  assert.match(before({ previousRate: null }), /^1\.8 18%, down 6 points Above goal /);
  assert.match(before({ previousRate: null, deltaPoints: null }), /^1\.8 18%, the interval before was not covered Above goal /);
  for (const [rate, word, tone] of [[4.9, "Under goal", "ok"], [5, "Above goal", "attention"], [29.9, "Above goal", "attention"], [30, "High", "failed"]]) {
    assert.match(String(out(rate)), new RegExp(`<span class="badge tone-${tone}">[^]*?${word}</span>`), `${rate}%`);
  }
  assert.equal(statOf(out(18), "Attempts with no person"), "82% 176 of 214. The goal is over 95%");
  const svg = /<svg class="wzt-spark"[^]*?<\/svg>/.exec(String(out(18)))[0];
  assert.ok(svg.includes("wzt-spark__goal") && svg.includes('aria-label="Rolling 30-day touch rate at weekly intervals: 31%, 30%, 28%, 24%, 23%, 21%, 19%, 18%. Goal under 5 percent."'));
  // A week nobody covered is a gap in the line, never a 0; none covered draws no line.
  const trend = zeroTouchFixture(NOW).trend.map((v, i) => ({ ...v, partial: i === 3 }));
  assert.equal((String(out(18, { trend })).match(/class="wzt-spark__l"/g) ?? []).length, 2);
  assert.ok(String(out(18, { trend: trend.map((v) => ({ ...v, partial: true })) })).includes("Weekly trend is not covered yet."));
  const seg = String(zeroTouchNumbers(viewOf(zeroTouchFixture(NOW), { query: { days: 30, project: "api" } })));
  for (const days of [7, 90]) assert.ok(seg.includes(`href="/runs/zero-touch?days=${days}&amp;project=api"`), "the window's choice keeps the project");
});

test("the numbers: the longest streak and its 30-day badge, the wait for a person, and what waits now", () => {
  const raw = zeroTouchFixture(NOW);
  assert.equal(statOf(zeroTouchNumbers(viewOf(raw)), "Zero-touch streak"), "9 days ops, the longest now. 30 days make a zero-touch project");
  raw.projects[3].streakDays = 31; raw.projects[3].zeroTouch = true;
  assert.equal(statOf(zeroTouchNumbers(viewOf(raw)), "Zero-touch streak"), "31 days ops, the longest now Zero touch, 30+ days");
  raw.projects[3].waitingNow = 1;
  assert.match(statOf(zeroTouchNumbers(viewOf(raw)), "Zero-touch streak"), /^4 days shop/, "a project something waits in now has no streak to claim");
  raw.totals.waitingNow = [{ runId: "gh-2f6a", parkedAt: NOW - 26 * 60000 }];
  assert.equal(statOf(zeroTouchNumbers(viewOf(raw)), "Waited for a person"), "41h median 34m; 1 waits now: gh-2f6a , 26m");
  raw.totals.pending = 0; raw.totals.waitingNow = [];
  assert.equal(statOf(zeroTouchNumbers(viewOf(raw)), "Waited for a person"), "41h median 34m; nothing waits now");
});

test("by project: a meter with the goal's tick and its word, the change, the last touch, its repositories and its runs", () => {
  const out = String(zeroTouchProjects(viewOf(zeroTouchFixture(NOW))));
  const rows = [...out.matchAll(/<details class="wzt-p"[^>]*>([^]*?)<\/details>/g)].map((m) => m[1]);
  assert.equal(rows.length, 5);
  const words = rows.map((r) => wordsOf(r.replace(/<svg[^]*?<\/svg>/g, " ")).trim());
  assert.match(words[1], /^api 13 of 64 runs 20% Above goal down 13 points from 33% waiting now most often: questions acme\/api 12 of 39 runs 31% High /);
  assert.match(words[2], /^billing 13 of 41 runs 32% High up 4 points from 28% 1 day most often: config fixed/);
  assert.match(words[3], /^ops 1 of 34 runs 3% Under goal down 2 points from 5% 9 days/);
  assert.equal((out.match(/class="wzt-goal" x1="12\.5%"/g) ?? []).length, (out.match(/role="meter"/g) ?? []).length, "every meter has the goal's tick");
  assert.ok(rows[1].includes('href="/runs?project=api&amp;touched=1&amp;days=30">Open as runs</a>'));
  assert.ok(rows[1].includes(`href="/runs/zero-touch?days=30&amp;project=api&amp;scope=${"2".padStart(64, "0")}">acme/api</a>`), "a repository narrows the page to itself");
  for (const over of [{ role: "viewer" }, { readOnly: true }]) assert.ok(!String(zeroTouchProjects(viewOf(zeroTouchFixture(NOW), over))).includes("Open as runs"));
  // Text, never markup, whatever a project is called.
  const raw = zeroTouchFixture(NOW); raw.projects[0].name = "<img src=x>";
  assert.ok(!String(zeroTouchProjects(viewOf(raw))).includes("<img"));
});

test("by project: each project has its colour, its place in the projects file, as on every other page; the page reads that file's ids alone", async () => {
  const tags = (projects) => {
    const v = viewOf(zeroTouchFixture(NOW));
    return [...String(zeroTouchProjects({ ...v, data: { ...v.data, projects } })).matchAll(/<span class="(wf-ptag[^"]*)">([^<]*)<\/span>/g)].map((m) => `${m[2]} ${m[1]}`);
  };
  assert.deepEqual(tags(ZERO_TOUCH_PROJECTS), ["web wf-ptag wf-ptag--1", "api wf-ptag wf-ptag--2", "billing wf-ptag wf-ptag--3", "ops wf-ptag wf-ptag--4", "shop wf-ptag"], "the first four alone");
  assert.deepEqual(tags(null), ["web wf-ptag", "api wf-ptag", "billing wf-ptag", "ops wf-ptag", "shop wf-ptag"], "a file that was not read colours none");
  // The ids are for the colours: one the report does not name is drawn for nobody.
  const only = { projects: [{ id: "only-in-the-file" }, ...ZERO_TOUCH_PROJECTS.projects] };
  for (const role of ["operator", "viewer"]) {
    const query = parsePageQuery("zero-touch", new URLSearchParams());
    const data = await loadPageData("zero-touch", query, { now: () => NOW, zeroTouch: async () => zeroTouchFixture(NOW), projects: () => only, fleet: { parkedCount: async () => 0 } }, { role });
    const page = String((await renderPage("zero-touch", { session: { name: "reader", role }, data, query })).html);
    assert.ok(page.includes("wf-ptag--2\">web<") && !page.includes("only-in-the-file"), role);
  }
  const load = async (projects) => (await loadPageData("zero-touch", { days: 30, project: null, scope: null }, { now: () => NOW, zeroTouch: async () => zeroTouchFixture(NOW), projects, fleet: { parkedCount: async () => 0 } }, { role: "viewer" })).projects;
  assert.deepEqual(await load(() => ({ projects: [{ id: "web", name: "Web", members: ["/srv/web"] }] })), { projects: [{ id: "web" }] }, "never a name or a folder");
  assert.deepEqual(await load(() => ({ unreadable: "EACCES" })), { projects: [] });
  assert.equal(await load(() => { throw new Error("EACCES /srv"); }), null);
  assert.equal(await load(undefined), null);
});

test("causes: six, across the fleet and by project, each counted and linked to its fix", () => {
  const out = String(zeroTouchRules(viewOf(zeroTouchFixture(NOW))));
  assert.match(out, /aria-label="Every project: Questions 17, Approvals 5, Failed, then run again 7, Setup was wrong 5, Steered 3, Cancelled 1; full scale 38 touched runs"/);
  const links = [...out.matchAll(/<li class="tone-[a-z]+">[^]*?<b>([^<]+)<\/b>[^]*?<a class="link" href="([^"]+)"[^]*?<b>(\d+)<\/b><\/li>/g)].map((m) => m.slice(1));
  assert.deepEqual(links, [["Questions", "#p-wzc-asks", "17"], ["Approvals", "/automation", "5"], ["Failed, then run again", "/runs?outcome=failed", "7"], ["Setup was wrong", "#p-wzc-fixed", "5"], ["Steered", "/automation", "3"], ["Cancelled", "/runs?outcome=cancelled", "1"]]);
  for (const [, href] of links.filter(([, h]) => h.startsWith("/runs"))) assert.ok(!parsePageQuery("runs", href.split("?")[1]).refusal, href);
  assert.equal((out.match(/class="wzt-cb"/g) ?? []).length, 6, "one bar for all, one for each of five projects");
  // Each project's counts stand in words under its bar too: the bar names a count only where its part is wide enough.
  const inWords = [...out.matchAll(/<b>([^<]+)<\/b><small>[^<]*<\/small><\/span><svg(?:(?!<\/li>)[^])*<\/svg><small>([^<]*)<\/small><\/li>/g)].map((m) => m.slice(1));
  assert.deepEqual(inWords, [["web", "questions 5 · approvals 1 · re-run 2 · steered 1"], ["api", "questions 9 · approvals 2 · re-run 2"], ["billing", "questions 2 · approvals 2 · re-run 3 · config fixed 5 · steered 1"], ["ops", "cancelled 1"], ["shop", "questions 1 · steered 1"]]);
  const quiet = zeroTouchFixture(NOW);
  quiet.projects[4] = { ...quiet.projects[4], touched: 0, causes: [] };
  assert.match(String(zeroTouchRules(viewOf(quiet))), /<b>shop<\/b>[^]*?<\/svg><small>no touches<\/small>/);
  assert.ok(out.includes(ZERO_TOUCH_WORDS.counting) && out.includes("Not a touch: a merge (always a person&#39;s)"));
  assert.ok(!String(zeroTouchRules(viewOf(zeroTouchFixture(NOW), { role: "viewer" }))).includes("#p-wzc-asks"), "a viewer is sent to no question groups");
});

test("grouping and settling: name, instruction and the paid grouping job are previews; a fixed group says none since", () => {
  const out = String(zeroTouchAsks(viewOf(zeroTouchFixture(NOW))));
  assert.match(out, /data-action="zero-touch-group"[^]*?<button class="btn btn--sm btn--paid" type="submit">Group it</);
  assert.match(wordsOf(out), /2 similar questions, not named yet acme\/web 2 runs [^]*? Name this group /);
  assert.match(wordsOf(out), /Package manager acme\/web Fixed Asked in gh-09fa , gh-7f21 and 3 more\. Fixed 2027-01-01 UTC, none since\. See the fix/);
  assert.equal((out.match(/data-action="zero-touch-instruction"/g) ?? []).length, 5, "one a group and two more for the draft, none for the fixed group");
  assert.match(out, /name="index" value="2" data-type="int"/);
  // None since is said only over a whole observation with runs in it.
  const raw = zeroTouchFixture(NOW); raw.fixes[0].partial = true;
  assert.ok(!wordsOf(zeroTouchAsks(viewOf(raw))).includes("none since"));
  const idle = zeroTouchFixture(NOW); idle.fixes[0].subsequentRuns = 0;
  assert.ok(!wordsOf(zeroTouchAsks(viewOf(idle))).includes("none since"), "no run since proves nothing");
  assert.deepEqual(Object.keys(ZERO_TOUCH_SOURCE_WORDS), [...QUESTION_GROUP_STATUSES], "every grouping state has its own sentence");
  for (const sentence of Object.values(ZERO_TOUCH_SOURCE_WORDS)) assert.ok(sentence.length > 10);
});

test("fixes: one word each from the report's own verdict, with Undo in sight where the fix does not help (issue #1314)", () => {
  const drawn = (over, options) => { const raw = zeroTouchFixture(NOW); raw.fixes = [{ ...raw.fixes[0], ...over }]; return String(zeroTouchFixed(viewOf(raw, options))); };
  const badge = (over) => /<span class="badge tone-[a-z]+">[^]*?<\/svg>([^<]+)<\/span>/.exec(drawn(over))?.[1];
  assert.deepEqual([{}, { status: "no-change" }, { status: "worse" }, { status: "unknown" }, { status: "observing", subsequentRuns: 4 }, { undoneAt: NOW - 1000 }, { status: "made up" }].map(badge), ["Helping", "No change", "Worse", "Unknown", "Observing", "Undone", "Observing"]);
  const inSight = (over) => /<div class="tk__acts"><form class="act" data-action="zero-touch-undo"/.test(drawn(over));
  assert.deepEqual([inSight({ status: "worse" }), inSight({ status: "no-change" }), inSight({}), inSight({ status: "observing" })], [true, true, false, false]);
  assert.match(drawn({}), /<b>Undo this fix<\/b>[^]*?data-action="zero-touch-undo"[^]*?name="days" value="30" data-type="int"/, "any fix can still be taken back");
  assert.ok(!drawn({ status: "worse", undoneAt: NOW - 1000 }).includes("data-action="), "one taken back already is not taken back again");
  assert.ok(!drawn({ status: "worse" }, { role: "viewer" }).includes("data-action="));
  assert.match(wordsOf(drawn({ status: "worse", afterCount: 9 })), /It was asked in 9 of 20 runs, against 5 of 22 runs before\. That is more often/);
  assert.match(wordsOf(drawn({ status: "observing", subsequentRuns: 4 })), /4 of 10 runs so far/);
  const before = (beforeRuns, over) => wordsOf(drawn({ status: "observing", subsequentRuns: 12, beforeRuns, ...over }));
  assert.match(before(3), /Only 3 runs came before it in the same time\. It takes 5 to compare with\./, "issue #1652: why nothing is said yet");
  assert.match(before(1), /Only 1 run came before it/);
  assert.match(before(0), /No run came before it in the same time\. It takes 5/);
  assert.match(before(3, { subsequentRuns: 4 }), /4 of 10 runs so far/, "what is still to come is said first");
  for (const enough of [5, null]) assert.match(before(enough), /It was asked in no run before it or after it/);
  const card = (beforeRuns, subsequentRuns = 12) => { const raw = zeroTouchFixture(NOW); raw.fixes = [{ ...raw.fixes[0], status: "observing", beforeRuns, subsequentRuns }]; return wordsOf(zeroTouchFix(viewOf(raw))); };
  assert.deepEqual([3, 0, 5].map((n) => /\. (Only 3 runs before it|No run before it|12 runs since)/.exec(card(n))?.[1]), ["Only 3 runs before it", "No run before it", "12 runs since"], "the short card says the reason too");
  assert.match(card(3, 4), /4 runs since/);
  const out = String(zeroTouchFixed(viewOf(zeroTouchFixture(NOW))));
  assert.equal((out.match(/data-action="zero-touch-undo"/g) ?? []).length, 2, "a sentence can be taken out; a configuration change is undone where it was made");
  assert.match(wordsOf(out), /The same 14 days before and after\. Drafted by run fix-draft-00000000000000d2/);
  assert.ok(!drawn({}, { role: "viewer" }).includes("fix-draft-"), "a viewer reads the word and the counts");
});

test("a group's draft: offered, on its way, ready, not usable, over; and what each lets a person do (issue #1314)", async () => {
  const part = (over, options) => { const raw = zeroTouchFixture(NOW); raw.groups = [{ ...raw.groups[0], ...over }]; return String(zeroTouchAsks(viewOf(raw, options))); };
  const buys = (out) => (out.match(/data-action="zero-touch-draft"/g) ?? []).length;
  const none = part({ draft: undefined });
  assert.match(none, /data-action="zero-touch-draft"[^]*?name="groupId" value="a{31}1"[^]*?btn--paid" type="submit">Draft a fix</);
  assert.ok(!none.includes('name="again"') && !none.includes("Drafted by run"));
  const ready = part({});
  assert.match(wordsOf(ready), /Drafted by run fix-draft-00000000000000d1 , for trigger 3's instructions Run the export tests with npm run test:export; .* Why: Each run asked .* Room left 1,412 of 2,000 characters Tried on 5 kept runs: 4 completed without asking, 1 asked the same question; \$0\.82 against \$0\.95 Made from 3 questions of the 4 it read /);
  assert.equal((ready.match(/name="draft" value="00000000000000d1"/g) ?? []).length, 2, "added as it is, or edited first");
  assert.match(ready, /<b>Edit first<\/b>[^]*?<textarea[^>]*name="sentence"[^>]*>Run the export tests with/);
  assert.match(wordsOf(ready), /The draft was a paid job\. It cost \$0\.04 ?\./);
  assert.equal(buys(ready), 0, "one that is ready is not bought again");
  for (const state of ["pending", "running"]) {
    const out = part({ draft: { ...ZERO_TOUCH_DRAFT, state, sentence: undefined } });
    assert.deepEqual([buys(out), out.includes('data-action="zero-touch-draft-stop"')], [0, true], state);
  }
  for (const over of [{ unusable: "changed" }, { unusable: "room" }, { state: "failed", why: "cap" }, { state: "failed", why: null }, { state: "stopped" }, { state: "expired" }, { state: "lost" }]) {
    const out = part({ draft: { ...ZERO_TOUCH_DRAFT, ...over } });
    assert.deepEqual([buys(out), out.includes('name="again" value="00000000000000d1"'), out.includes("Run the export tests")], [1, true, false], JSON.stringify(over));
  }
  for (const why of FIX_DRAFT_WHY) assert.ok(!part({ draft: { ...ZERO_TOUCH_DRAFT, state: "failed", why } }).includes("The draft failed"), `${why} has its own words`);
  for (const not of Object.keys(FIX_DRAFT_NOT)) {
    const out = part({ draft: undefined, draftNot: not });
    assert.deepEqual([buys(out), wordsOf(out).includes(FIX_DRAFT_NOT[not])], [0, true], not);
  }
  assert.ok(!part({}, { readOnly: true }).includes("data-action="));
  assert.ok(!part({}, { role: "viewer" }).includes("npm run test:export"));
  // What a model wrote is drawn as text, and one that does not read as a draft is not drawn at all.
  assert.ok(part({ draft: { ...ZERO_TOUCH_DRAFT, sentence: "<img src=x onerror=alert(1)>" } }).includes("&lt;img src=x"));
  assert.ok(!part({ draft: { ...ZERO_TOUCH_DRAFT, sentence: "a\u202eb" } }).includes("Drafted by run"));
});

test("an Undo's preview says both rates and both spans, or that they are not known (issue #1314)", () => {
  const fix = { at: Date.UTC(2027, 0, 10), spanMs: 4 * 86_400_000, beforeCount: 5, beforeRuns: 22, afterCount: 6, subsequentRuns: 12, partial: false };
  assert.equal(undoRates(fix), "Before the fix, 2027-01-06 to 2027-01-10: asked in 5 of 22 runs (23%). After it, 2027-01-10 to 2027-01-14: 6 of 12 runs (50%).");
  assert.match(undoRates({ ...fix, beforeRuns: 0, beforeCount: 0, partial: true }), /asked in no run of this trigger\. .*A part of those days is not covered\.$/);
  assert.match(undoRates({ ...fix, spanMs: 0 }), /made just now/);
  for (const none of [undefined, null, { ...fix, beforeRuns: null }, { ...fix, afterCount: undefined }, { ...fix, spanMs: null }]) assert.match(undoRates(none), /could not be read\.$/);
});

test("Questions and drafts: the zeroTouch section as a form, its keys by name alone (issue #1314)", () => {
  const form = (settings, options) => { const raw = zeroTouchFixture(NOW); raw.grouping.settings = settings; return String(zeroTouchAsks(viewOf(raw, options))); };
  const out = form({ ...ZERO_TOUCH_SETTINGS, keys: ["ANTHROPIC_API_KEY"], secrets: { ANTHROPIC_API_KEY: "op://vault/key" } });
  for (const name of ["capture", "model", "maxCostUsd", "confidence", "drafts", "draftModel", "draftMaxCostUsd", "secrets", "secretsProfile"]) assert.match(out, new RegExp(`name="${name}"`), name);
  assert.ok(out.includes("Now ANTHROPIC_API_KEY.") && !out.includes("op://"));
  assert.match(wordsOf(form(null)), /Questions and drafts off /);
  assert.ok(!form(ZERO_TOUCH_SETTINGS, { readOnly: true }).includes("zero-touch-settings"));
});

test("as a viewer: no question group, no group's name, no person on a fix, no instruction text, no form and no Sandboxes tab", async () => {
  const raw = zeroTouchFixture(NOW);
  raw.fixes[0].actor = "SECRET_ACTOR"; raw.fixes[0].sentence = "SECRET_INSTRUCTION";
  const page = String((await renderPage("zero-touch", { session: { name: "watcher", role: "viewer" }, data: { now: NOW, zeroTouch: raw }, query: { days: 30 } })).html);
  for (const never of ["Test command", "Package manager", "SECRET_ACTOR", "SECRET_INSTRUCTION", "data-action=", ">Sandboxes<", "gh-71c2", "in no group yet"]) assert.ok(!page.includes(never), never);
  assert.ok(wordsOf(page).includes(ZERO_TOUCH_WORDS.viewer) && wordsOf(page).includes("A question runs kept asking"));
  const operator = String((await renderPage("zero-touch", { session: { name: "ops", role: "operator" }, data: { now: NOW, zeroTouch: raw }, query: { days: 30 } })).html);
  assert.ok(operator.includes(">Sandboxes<") && operator.includes("Test command"));
});

test("the touched-runs count is known only from a ready report", async () => {
  const service = makeZeroTouchService({ paths: { valkeyUrl: "redis://unused", logsDir: "/nonexistent/zero-touch-runs", triggersPath: "/nonexistent/zero-touch-runs/triggers.json" } });
  const total = async (state) => (await service.runs.call({ read: async () => ({ state, records: [], touchedRunIds: [], coverage: { partial: state !== "ready" }, totals: { touched: 0 } }) }, {})).touchTotal;
  assert.equal(await total("ready"), 0);
  assert.equal(await total("unavailable"), null);
  assert.equal(await total("not-started"), null, "a window that covers no interval counted nothing: not a known 0");
});

test("waiting links, previous-rate words, human name bounds and private-context failures match the cards", async () => {
  const report = zeroTouchFixture(NOW);
  report.groups[0].name = "😀".repeat(120);
  const shown = zeroTouchView(report, { role: "operator", nowMs: NOW });
  assert.equal([...shown.groups[0].name].length, 120);
  const populated = await ZERO_TOUCH_DRAW["zero-touch-populated.operator"]();
  assert.ok(populated.includes("gh-2f6a</a>, 26m"));
  assert.ok(populated.includes("from 24%"));
  assert.ok(populated.includes("none since"));
  const errors = await ZERO_TOUCH_DRAW["zero-touch-grouping-errors.operator"]();
  assert.ok(errors.includes('data-group-status="source-expired"'));
  assert.ok(errors.includes("a new grouping job cannot restore it"));
  assert.ok(errors.includes("The grouping job failed"));
  assert.ok(!errors.includes('value="gh-group-0"')); // Expired source has a link, never a paid retry control.
  assert.ok(populated.includes("<fieldset data-config-controls disabled>"));
  assert.ok(populated.includes("Reading and navigation work without it."));
});

test("a scoped selection exposes stops whose project cannot be recovered", async () => {
  const report = zeroTouchFixture(NOW); report.totals.stopped = 0; report.totals.stoppedUnattributed = 3;
  const result = await renderPage("zero-touch", { session: { name: "ops", role: "viewer" }, data: { now: NOW, zeroTouch: report }, query: { days: 30, project: "api" } });
  assert.ok(String(result.html).includes("3 stops have no recorded project or scope, so this selection may have more."));
});

test("every exceptional-state fixture obeys the page reference and markup rules", async () => {
  for (const [key, draw] of Object.entries(ZERO_TOUCH_DRAW)) assertClean(key, await draw());
});

test("touched-run links keep their exact window and scope through canonical live refresh queries", async () => {
  const scope = "a".repeat(64);
  const parsed = parsePageQuery("runs", `project=api&touched=1&days=90&scope=${scope}`);
  assert.ok(!parsed.refusal);
  const canonical = pageQueryString("runs", parsed.query);
  assert.equal(canonical, `project=api&touched=1&days=90&scope=${scope}`);
  assert.deepEqual(parsePageQuery("runs", canonical), parsed);
  const calls = [];
  await loadPageData("runs", parsed.query, { now: () => NOW, zeroTouchRuns: async (query) => { calls.push(query); return { runs: [], next: null, mirror: "ok", touchTotal: 3 }; }, fleet: { snapshot: async () => ({}), runsPage: () => assert.fail("a touched stream must not use the ordinary unfiltered page"), runsWindow: async () => null, parkedCount: async () => 0 } }, { role: "operator" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].windowDays, 90);
  assert.equal(calls[0].scopeId, scope);
  for (const query of ["touched=2", "touched=1&days=8", "days=90", "touched=1&scope=../escape"]) assert.ok(parsePageQuery("runs", query).refusal, query);
});

test("a fix whose accounting did not finish and that no settle records is said so, with what ends it; one a settle records waits for it; other gaps keep Reload to retry (#987, #1076)", async () => {
  const draw = async (change) => {
    const raw = zeroTouchFixture(NOW);
    change(raw);
    return String((await renderPage("zero-touch", { session: { name: "ops", role: "operator" }, data: { now: NOW, zeroTouch: raw }, query: { days: 30 } })).html);
  };
  // It said "Reload to retry" of a row a reload never cleared.
  const open = await draw((raw) => { raw.fixesPartial = true; raw.fixesOpen = 1; raw.fixesOpenDays = 30; });
  assert.ok(wordsOf(open).includes("Fix history is incomplete: the accounting of 1 change did not finish and its file does not show it, so no settle records it. Left alone, its record ends by itself within 30 days of the attempt. Missing changes are not evidence that no fix was made."), open.match(/Fix history[^<]*/)?.[0]);
  // Nothing is promised of making the change again: it may not be possible (the file already reads so), and where it
  // is, the open row is committed beside the new one.
  assert.ok(!open.includes("Reload to retry") && !/made again|counted once/i.test(open));
  const two = await draw((raw) => { raw.fixesPartial = true; raw.fixesOpen = 2; raw.fixesOpenDays = 1; });
  assert.ok(wordsOf(two).includes("Fix history is incomplete: the accounting of 2 changes did not finish and their files do not show them, so no settle records them. Left alone, their records end by themselves within 1 day of the attempt."), two.match(/Fix history[^<]*/)?.[0]);
  // Issue #1076: a fix whose file shows it waits for an operator's settle, since a page view no longer commits it. Said
  // with the action for an operator who can act, and with who can for a viewer and on a read-only console.
  const waiting = await draw((raw) => { raw.fixesPartial = true; raw.fixesOpen = 0; raw.waiting = { touches: 0, unknown: 0, fixes: 2 }; });
  assert.ok(waiting.includes("2 fixes are waiting to be settled: their changes landed and their accounting did not finish. Until then they are not listed here."), waiting.match(/[0-9]+ fix[^<]*/)?.[0]);
  assert.ok(waiting.includes('data-action="zero-touch-settle"') && !waiting.includes("Reload to retry"));
  for (const [session, readOnly] of [[{ name: "watcher", role: "viewer" }, false], [{ name: "ops", role: "operator" }, true]]) {
    const raw = zeroTouchFixture(NOW);
    Object.assign(raw, { fixesPartial: true, fixesOpen: 0, waiting: { touches: 0, unknown: 0, fixes: 1 } });
    const page = String((await renderPage("zero-touch", { session, readOnly, data: { now: NOW, zeroTouch: raw }, query: { days: 30 } })).html);
    assert.ok(page.includes("1 fix is waiting to be settled") && !page.includes('data-action="zero-touch-settle"') && page.includes("An operator settles what waits from this page, on a writable console."), `${session.role}${readOnly ? ", read-only" : ""}`);
  }
  // Issue #1072: a change this host knows was not made, whose refusal Valkey did not take, waits for the same settle,
  // which closes it: said beside the fixes that landed, with the action once.
  const refused = await draw((raw) => { raw.fixesPartial = true; raw.fixesOpen = 0; raw.waiting = { touches: 0, unknown: 0, fixes: 1, refused: 1 }; });
  assert.ok(refused.includes("1 fix is waiting to be settled: its change landed and its accounting did not finish."), refused.match(/[0-9]+ fix[^<]*/)?.[0]);
  assert.ok(refused.includes("1 change that was not made is waiting to be settled: its accounting did not finish. A settle closes it, and it is never listed as a fix."), refused.match(/[0-9]+ change[^<]*/)?.[0]);
  const actions = (page) => page.split('data-action="zero-touch-settle"').length - 1;
  assert.equal(actions(refused), actions(waiting), "one action for both, as for the fixes alone (the card draws its list for a desk and for a phone)");
  const refusedOnly = await draw((raw) => { raw.fixesPartial = true; raw.fixesOpen = 0; raw.waiting = { touches: 0, unknown: 0, fixes: 0, refused: 2 }; });
  assert.ok(refusedOnly.includes("2 changes that were not made are waiting to be settled: their accounting did not finish. A settle closes them, and they are never listed as a fix."), refusedOnly.match(/[0-9]+ change[^<]*/)?.[0]);
  assert.ok(refusedOnly.includes('data-action="zero-touch-settle"') && !refusedOnly.includes("Reload to retry") && !refusedOnly.includes("waiting to be settled: their changes landed"));
  // A history that could not be read, or whose proof did not run to its end, is one a reload can mend.
  const unread = await draw((raw) => { raw.fixesPartial = true; raw.fixesOpen = 0; });
  assert.ok(unread.includes("Fix history is incomplete. Reload to retry; missing changes are not evidence that no fix was made."));
  // Nothing open and nothing missing: no note.
  assert.ok(!(await draw((raw) => { raw.fixesPartial = false; raw.fixesOpen = 3; })).includes("Fix history is incomplete"));
});

test("unreadable grouping and fix stores never announce known empty histories", async () => {
  const raw = zeroTouchFixture(NOW);
  raw.groups = []; raw.fixes = [];
  raw.grouping = { enabled: true, state: "unavailable", partial: true };
  raw.fixesPartial = true;
  const page = String((await renderPage("zero-touch", { session: { name: "ops", role: "operator" }, data: { now: NOW, zeroTouch: raw }, query: { days: 30 } })).html);
  assert.ok(page.includes("Question groups could not be read"));
  assert.ok(page.includes("Fix history is incomplete"));
  assert.ok(!page.includes(ZERO_TOUCH_WORDS.noGroups));
  assert.ok(!page.includes(ZERO_TOUCH_WORDS.noFixes));
});

test("a fix's bar has the tone of its word, and only one that helps is green", async () => {
  const cases = [[{ status: "worse" }, "failed"], [{ status: "helping" }, "ok"], [{ status: "no-change" }, "attention"], [{ status: "unknown", partial: true }, "idle"], [{ status: "observing" }, "idle"], [{ status: "helping", undoneAt: NOW - 1000 }, "idle"]];
  for (const [changes, tone] of cases) {
    const report = zeroTouchFixture(NOW);
    report.fixes = [{ ...report.fixes[0], ...changes }];
    const page = String((await renderPage("zero-touch", { session: { name: "ops", role: "operator" }, data: { now: NOW, zeroTouch: report }, query: { days: 30 } })).html);
    assert.ok(page.includes(`<span>After</span><svg class="pbar tone-${tone}"`), JSON.stringify(changes));
  }
});

test("a stacked cause chart contains all causes even when the supplied summary is smaller than its stack", async () => {
  const report = zeroTouchFixture(NOW);
  report.totals.touched = 0;
  const page = String((await renderPage("zero-touch", { session: { name: "ops", role: "viewer" }, data: { now: NOW, zeroTouch: report }, query: { days: 30 } })).html);
  const chart = page.match(/<ul class="wzt-cbs">([\s\S]*?)<\/ul>/)?.[1];
  assert.ok(chart);
  assert.match(chart, /full scale 38 touched runs/);
  const segments = [...chart.matchAll(/x="([\d.]+)%" y="0" width="([\d.]+)%"/g)].map((m) => ({ start: Number(m[1]), width: Number(m[2]) }));
  assert.equal(segments.length, 6, "every nonzero cause survives; clipping or dropping the last cause is not a fix");
  for (const segment of segments) assert.ok(segment.start >= 0 && segment.width > 0 && segment.start + segment.width <= 100.1, JSON.stringify(segment));
  assert.ok(Math.abs(segments.at(-1).start + segments.at(-1).width - 100) < 0.1);
  for (const [label, value] of [["Questions", 17], ["Approvals", 5], ["Failed, then run again", 7], ["Setup was wrong", 5], ["Steered", 3], ["Cancelled", 1]]) assert.ok(chart.includes(`${label} ${value}`));
  report.projects = [report.projects[1], report.projects[0]];
  report.projects[0].touched = 0; // Thirteen actual cause occurrences, beside the nine-count sibling.
  const scoped = String((await renderPage("zero-touch", { session: { name: "ops", role: "viewer" }, data: { now: NOW, zeroTouch: report }, query: { days: 30 } })).html);
  const desktop = [...scoped.matchAll(/<ul class="wzt-cbs">([\s\S]*?)<\/ul>/g)][1]?.[1];
  assert.ok(desktop);
  assert.deepEqual([...desktop.matchAll(/full scale (\d+) touched runs/g)].map((m) => Number(m[1])), [13, 13], "unequal project stacks retain one shared scale even with an inconsistent summary");
  const ends = [...desktop.matchAll(/<svg class="wzt-cb"[^>]*>([\s\S]*?)<\/svg>/g)].map((svg) => {
    const last = [...svg[1].matchAll(/x="([\d.]+)%" y="0" width="([\d.]+)%"/g)].at(-1);
    return Number(last[1]) + Number(last[2]);
  });
  assert.ok(Math.abs(ends[0] - 100) < 0.1);
  assert.ok(Math.abs(ends[1] - 9 / 13 * 100) < 0.1, "the smaller stack is visibly smaller on the common scale");
  const empty = await ZERO_TOUCH_DRAW["zero-touch-empty.viewer"]();
  assert.ok(!/<svg class="wzt-cb"[^>]*><g/.test(empty), "a true empty report has no invented cause segments");
  assert.ok(empty.includes("No workload runs ended in the covered interval."));
});

test("why a window is covered in part is said in words for every code the report gives, and a run history's own sentence as it is", () => {
  const codes = ["touch-state.mjs", "zero-touch.mjs"].flatMap((file) => [...readFileSync(new URL(`../../worker/src/${file}`, import.meta.url), "utf8").matchAll(/reasons\.push\("([a-z-]+)"\)/g)].map((m) => m[1]));
  assert.ok(codes.length >= 5, `the scan found ${codes.length}`);
  // The two states that draw the numbers panel's own sentence instead of a cover.
  assert.deepEqual(codes.filter((c) => c !== "touch-tracking-not-started" && !Object.hasOwn(ZERO_TOUCH_COVERAGE_WORDS, c)), []);
  const raw = zeroTouchFixture(NOW);
  raw.coverage = { requestedFromMs: NOW - 30 * 86400_000, fromMs: NOW - 10 * 86400_000, partial: true, reasons: ["touch-events-missing", "the run mirror did not answer"] };
  const page = String(zeroTouchNumbers({ role: "operator", now: NOW, query: { days: 30 }, data: { zeroTouch: raw } }));
  assert.ok(page.includes(`<p class="wf-sys__l">${ZERO_TOUCH_COVERAGE_WORDS["touch-events-missing"]}</p>`));
  assert.ok(page.includes('<p class="wf-sys__l">the run mirror did not answer.</p>'));
  assert.doesNotMatch(page, /touch-events-missing/);
});

test("trying a sentence (issue #1314): the command is the worker's own, carries the sentence where no shell reads it, and is offered only where it can run", () => {
  const entry = { on: { type: "label" }, run: { kind: "github" } };
  const nasty = "Run `npm test`; $(id) && 'x' > /tmp/y";
  const argv = trialCommand({ entry, index: 2, groupId: "a".repeat(32), sentence: nasty, capUsd: "3" });
  assert.deepEqual([argv.slice(0, 7), argv.slice(-2)], [["pi-dispatch", "canary", "--instructions", "--trigger", "3", "--group", "a".repeat(32)], ["--cap-usd", "3"]]);
  assert.equal(decodeCandidate(argv[8]), nasty);
  assert.deepEqual(argvShown(argv), argv);
  assert.equal(trialCommand({ entry, index: 2, sentence: nasty, capUsd: "3" }).includes("--group"), false);
  for (const over of [{ entry: null }, { entry: { on: { type: "cron" }, run: {} } }, { entry: { on: { type: "label" }, run: { command: "go" } } }, { sentence: "two\nlines" }, { sentence: "x".repeat(2001) }]) assert.equal(trialCommand({ entry, index: 0, sentence: "x", capUsd: "1", ...over }), null, JSON.stringify(over).slice(0, 60));
  for (const bad of [null, [], ["rm"], [...argv.slice(0, 2), "--role", ...argv.slice(3)], [...argv.slice(0, 8), "$(id)", ...argv.slice(9)]]) assert.equal(argvShown(bad), null);
});

test("trying a sentence: its numbers are those of that exact text on that trigger, each kept run once, and only pairs with a known cost are compared", () => {
  const digest = "d".repeat(64);
  const minute = (n) => new Date(NOW - n * 60_000).toISOString();
  const paid = (cost) => ({ provider: "anthropic", model: "claude-haiku-4-5", tokens: { total: 10, cost, metered: true } });
  const original = (jobId, cost) => ({ jobId, triggerIndex: 2, outcome: "completed", endedAt: minute(90), ...paid(cost) });
  const replay = (jobId, sourceJobId, asked, { cost = 0.1, ended = 10, outcome = "completed", ...over } = {}) => ({ jobId, outcome, endedAt: minute(ended), ...paid(cost), canary: { sourceJobId, instructions: digest, triggerIndex: 2, ...(asked === null ? {} : { asked }), ...over } });
  const records = [original("a", 0.2), original("b", 0.3), original("c", null), original("d", 0.4),
    replay("r1", "a", "same", { ended: 30 }), replay("r2", "a", "none"), replay("r3", "b", "same"), replay("r4", "c", "other"), replay("r5", "d", null, { outcome: "failed", cost: null }), replay("r6", "gone", "unknown"),
    replay("x1", "e", "none", { instructions: "e".repeat(64) }), replay("x2", "f", "none", { triggerIndex: 1 }), { ...replay("x3", "g", "none"), v: 99 }, { ...replay("x4", "h", "none"), canary: { sourceJobId: "h", role: "editor", candidate: "anthropic/m" } }];
  const t = trialOf(records, { digest, index: 2 });
  assert.deepEqual(t, { runs: 5, none: 1, same: 1, other: 1, unknown: 1, ended: 1, cost: 200_000, before: 500_000, priced: 2 });
  assert.equal(trialText(t), "5 kept runs: 1 completed without asking, 1 asked the same question, 1 asked another question, 1 asked a question that was not compared, 1 did not complete; $0.20 against $0.50 for the 2 with a known cost");
  assert.equal(trialText({ runs: 1, none: 1, same: 0, other: 0, unknown: 0, ended: 0, cost: 0, before: 0, priced: 0 }), "1 kept run: 1 completed without asking");
  assert.deepEqual([trialOf(records, { digest: null, index: 2 }), trialOf([], { digest, index: 2 })], [null, null]);
  assert.deepEqual(trialShown({ ...t, sentence: "PRIVATE" }), t);
  for (const bad of [null, "x", {}, { ...t, runs: 0 }, { ...t, cost: -1 }, { ...t, none: "1" }]) assert.equal(trialShown(bad), null);
  assert.deepEqual([trialCapUsd([], 2), trialCapUsd(records, 2), trialCapUsd(records, 2, { compareUsd: 0.05 }), trialCapUsd(records, 1)], ["1", "3", "4", "1"]);
});

test("trying a sentence: a ready draft offers the command to an operator who can act, folded, and nothing on the page runs it", () => {
  const html = String(zeroTouchAsks({ role: "operator", data: { zeroTouch: zeroTouchFixture(NOW) } }));
  assert.match(wordsOf(html), /Try on kept runs pi-dispatch canary --instructions --trigger 3 --group a{31}1 --candidate [A-Za-z0-9_-]+ --cap-usd 3 Copy Run it on the machine that kept the runs, while no job is running\./);
  assert.ok(!/data-action="[^"]*canary/.test(html));
  const readOnly = String(zeroTouchAsks({ role: "operator", readOnly: true, data: { zeroTouch: zeroTouchFixture(NOW) } }));
  assert.ok(!readOnly.includes("--candidate") && readOnly.includes("Tried on"));
  const viewer = String(zeroTouchAsks({ role: "viewer", data: { zeroTouch: zeroTouchFixture(NOW) } }));
  assert.ok(!viewer.includes("--candidate") && !viewer.includes("Tried on"));
});

test("a deployment the canary refuses gets the reason and no command; limits and an automation's own skills are no reason (#1650)", () => {
  assert.equal(trialStop({ env: { VALKEY_URL: "redis://x" } }), null);
  assert.equal(trialStop({ env: { PI_MODEL_ENDPOINTS_FILE: "x" } }), "deployment");
  for (const key of ["PI_SCOPED_LIMITS_FILE", "PI_PROJECTS_FILE", "PI_PAUSE_WINDOWS_FILE", "PI_HOST_MEMORY_BUDGET", "PI_HOST_RESERVE_CPUS"]) assert.equal(trialStop({ env: { [key]: "x" } }), null, key);
  // What the worker's .env says counts, over what this console was started with; a file that cannot be read leaves the console's own.
  assert.deepEqual(trialEnvOf({ env: { A: "1", PI_BACKENDS: "local" }, readEnv: (keys) => ({ env: Object.fromEntries(keys.map((k) => [k, k])) }) }), { A: "1", ...Object.fromEntries(CANARY_VENUE_KEYS.map((k) => [k, k])) });
  for (const key of CANARY_VENUE_KEYS) assert.equal(trialStop({ env: trialEnvOf({ readEnv: () => ({ env: {}, unread: [key] }) }) }), "deployment", `${key}: a line nobody could take`);
  const argvOf = (run, env) => trialFor([], { entry: { on: "label", run }, index: 0, groupId: "a".repeat(32), sentence: "Use pnpm.", config: null, env });
  assert.deepEqual([argvOf({ flow: "fix", skillsDir: "starters/dev-light/skills" }, { PI_SCOPED_LIMITS_FILE: "x" }), argvOf({ flow: "fix" }, { PI_BACKENDS: "podman" })].map((t) => [t.trialArgv !== null, t.trialStop]), [[true, null], [false, "deployment"]]);
  assert.deepEqual(trialEnvOf({ env: { A: "1" }, readEnv: () => { throw new Error("no"); } }), { A: "1" });
  assert.deepEqual(Object.keys(TRIAL_STOP_WORDS), ["deployment"]);
  const raw = zeroTouchFixture(NOW); raw.groups = raw.groups.map((g) => (g.trialArgv ? { ...g, trialArgv: null, trialStop: "deployment" } : g));
  const html = wordsOf(String(zeroTouchAsks({ role: "operator", data: { zeroTouch: raw } })));
  assert.ok(html.includes(TRIAL_STOP_WORDS.deployment)); assert.ok(!html.includes("canary --instructions"));
});

test("a replay a full limit refused was never tried: it counts for nothing and hides none before it", () => {
  const digest = "d".repeat(64);
  const replay = (minute, over) => ({ v: 1, jobId: `canary-${minute}`, outcome: "completed", endedAt: new Date(NOW - 3_600_000 + minute * 60_000).toISOString(), canary: { sourceJobId: "one", instructions: digest, triggerIndex: 0, asked: "none" }, ...over });
  for (const reason of ["scope-cap", "project-cap", "dollar-cap", "over-budget", "soft-hold", "daily-token-cap"]) {
    const refused = replay(2, { outcome: "policy", reason });
    assert.equal(trialOf([refused], { digest, index: 0 }), null, reason);
    assert.deepEqual([trialOf([replay(1), refused], { digest, index: 0 }).none, trialOf([replay(1), refused], { digest, index: 0 }).ended], [1, 0]);
  }
  assert.equal(trialOf([replay(2, { outcome: "policy", reason: "cost-cap" })], { digest, index: 0 }).ended, 1, "one that ran into its own cap was tried");
});
