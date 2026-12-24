import { test } from "node:test";
import assert from "node:assert/strict";
import { REASONS, explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { RUN_KINDS } from "@edgehero/pi-dispatch/forges";
import { isSafeHtml } from "../src/console/html.mjs";
import { NEED_KINDS } from "../src/console/needs-you.mjs";
import { countNeeds, loadPageData, pagePanels, parsePageQuery } from "../src/console/pages.mjs";
import { askedIn } from "../src/zero-touch-data.mjs";
import { raisedKindOf } from "../src/console/task-board.mjs";
import { NEEDS_NOW, raisedSnapshot } from "./helpers/needs-goldens.mjs";
import * as ui from "../src/console/kit.mjs";
import { NO_REASON_SHORT, outcomeCell, outcomeParts } from "../src/console/panels/common.mjs";
import {
  RUNS_DAY_UNKNOWN,
  RUNS_EMPTY,
  RUNS_HOST_UNREADABLE,
  RUNS_NONE_WITHOUT_HOST,
  RUNS_MIRROR_DEGRADED,
  RUNS_MIRROR_OFF,
  RUNS_UNREADABLE,
  RUNS_WINDOW_EVERY_PROJECT,
  RUNS_WINDOW_PARTIAL,
  RUNS_WINDOW_TEXT,
  RUNS_WINDOW_UNREAD,
  RUNS_ASIDE_WORDS,
  RUNS_ASKS_MAX,
  RUNS_TABLE_HEADS,
  runsAsks,
  runsAsksModel,
  runsDelivered,
  runsFiltersModel,
  runsFind,
  runsList,
  runsShowModel,
  runsSourceText,
  runsSummaryModel,
  runsTableModel,
  runsTruncatedText,
} from "../src/console/panels/runs.mjs";
import { RUN_FILTER_FIELDS, parseRunFilter, triggerFilterValueOf } from "../src/run-filter.mjs";
import { NO_EXPLANATION, NO_REASON_FAILED, OUTCOME_KEYS, OUTCOME_KEY_WORDS, shortSentence } from "../src/words.mjs";

// Issue #1360: the runs screen's panels (the WorkRuns card) and the outcome cell of the run page's chain, whose words the
// runs table says too. Each panel is a pure model (the arguments it hands the kit) and its
// drawing, so these tests read the models; the pages' goldens hold the markup they draw.

const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);

/** A page query as `parsePageQuery` gives the runs page one: the filter, and `before` in millis. */
function queryOf(qs) {
  const p = new URLSearchParams(qs);
  const before = p.get("before");
  p.delete("before");
  const { filter, refusal } = parseRunFilter(p);
  assert.equal(refusal, undefined, `the fixture's query parses: ${qs}`);
  return { filter, before: before === null ? null : Number(before) };
}

/** A runs page's view, as `pages.mjs` hands a panel one. */
const viewOf = ({ role = "operator", qs = "", data = {}, now = NOW, env = {} } = {}) => ({ page: "runs", role, readOnly: false, query: queryOf(qs), env, now, pages: null, data: { subscriptions: [], ...data } });

/**
 * Whether `href` is a runs page the console takes: the runs path, only the filter's fields and `before`, each once, a
 * filter `parseRunFilter` accepts. Returns the parsed filter.
 */
function runsLink(href) {
  const u = new URL(href, "http://console.test");
  assert.equal(u.pathname, "/runs", href);
  for (const k of new Set(u.searchParams.keys())) {
    assert.ok([...RUN_FILTER_FIELDS, "before"].includes(k), `${href}: ${k} is a runs parameter`);
    assert.equal(u.searchParams.getAll(k).length, 1, `${href}: ${k} once`);
  }
  u.searchParams.delete("before");
  const got = parseRunFilter(u.searchParams);
  assert.equal(got.refusal, undefined, `${href} parses`);
  return got.filter;
}

/** A model as plain data: each fragment as its markup, so a model can be compared and searched as text. */
const plain = (m) => JSON.stringify(m, (_k, v) => (isSafeHtml(v) ? String(v) : v));

/** The last 24 hours, as the fleet reader's `runsWindow` folds them. */
const WINDOW = Object.freeze({
  at: NOW,
  floor: false,
  partial: false,
  byOutcome: { completed: 23, refused: 1, failed: 2, "awaiting-input": 1, cancelled: 1, other: 0 },
  byProject: [
    { project: "web", count: 11, byOutcome: { completed: 9, refused: 0, failed: 1, "awaiting-input": 0, cancelled: 1, other: 0 }, spentMicros: 2_000_000, unpriced: 1 },
    { project: "billing", count: 11, byOutcome: { completed: 10, refused: 1, failed: 0, "awaiting-input": 0, cancelled: 0, other: 0 }, spentMicros: 4_000_000, unpriced: 1 },
    { project: null, count: 6, byOutcome: { completed: 4, refused: 0, failed: 1, "awaiting-input": 1, cancelled: 0, other: 0 }, spentMicros: 130_000, unpriced: 0 },
  ],
  projectsMore: 0,
  byReason: { "scope-cap": 1, "container-never-started": 1, "recovery-cap": 1, "operator-cancel": 1, "awaiting-input": 1 },
  values: { kind: ["github", "gitlab"], flow: ["fix", "triage"], trigger: ["0", "2", "nightly"], host: ["build3", "mini1"], backend: ["local", "podman"], model: ["claude-sonnet-5-5"], reason: ["awaiting-input", "container-never-started", "operator-cancel", "recovery-cap", "scope-cap"] },
  spentMicros: 6_130_000,
  unpriced: 2,
});

/** A project's tag as this page draws it: in its colour where the projects file was read, else plain. */
const tag = (project, slot = null) => `<span class="wf-ptag${slot === null ? "" : ` wf-ptag--${slot}`}">${project}</span>`;

const base = { kind: "github", target: "acme/web#1", host: "mini1", endedAt: "2026-10-08T15:00:00Z", tokens: { total: 5, cost: 0.1 } };

// ---- the sentences ---------------------------------------------------------------------------------------------------

test("the runs page's sentences are pinned, word for word", () => {
  assert.equal(RUNS_UNREADABLE, "The run history could not be read.");
  assert.equal(RUNS_HOST_UNREADABLE, "This host's run history could not be read.");
  assert.equal(RUNS_MIRROR_OFF, "Showing this host's runs: the fleet's run mirror is off.");
  assert.equal(RUNS_MIRROR_DEGRADED, "Other hosts' runs could not be read; showing this host's.");
  assert.equal(runsTruncatedText(2000), "Stopped after examining 2,000 runs; the next page continues from there.");
  assert.equal(RUNS_EMPTY, "No run matches.");
  assert.equal(RUNS_WINDOW_TEXT, "Counts are of the runs that ended in the last 24 hours.");
  assert.equal(runsSourceText({ mirror: "ok", runs: [{ host: "mini1" }, { host: "mini2" }, { host: "build3" }, { host: "mini1" }] }), "read from 3 hosts through the fleet's run mirror");
  assert.equal(runsSourceText({ mirror: "ok", runs: [{ host: "mini1" }] }), "read from 1 host through the fleet's run mirror");
  for (const page of [{ mirror: "off", runs: [{ host: "a" }] }, { mirror: "unreachable: x", runs: [{ host: "a" }] }, { mirror: "ok", runs: [{}] }, { mirror: "ok", runs: [] }, null]) assert.equal(runsSourceText(page), null, JSON.stringify(page));
  assert.equal(NO_REASON_SHORT, shortSentence(NO_REASON_FAILED), "derived, never written twice");
  assert.equal(NO_REASON_SHORT, "No reason was recorded");
});

// ---- the outcome cell ------------------------------------------------------------------------------------------------

test("outcomeCell: a completed run is quiet, a word that says why stands alone, any other outcome carries its reason's short sentence, linked to its runs", () => {
  const cell = (r, opts) => String(outcomeCell({ ...base, ...r }, opts));
  assert.equal(cell({ outcome: "completed" }), String(ui.badge("idle", "Completed", { icon: ui.STATUS.ok.icon })), "a grey badge with its check, nothing more");
  assert.equal(cell({ outcome: "completed", reason: "brand-new" }), cell({ outcome: "completed" }), "a completed run's token says nothing more either");
  assert.equal(cell({ outcome: "completed", reason: "awaiting-input" }), String(ui.outcomeBadge("completed", "awaiting-input")), "awaiting input says it all");
  assert.equal(cell({ outcome: "policy", reason: "operator-cancel" }), String(ui.outcomeBadge("policy", "operator-cancel")), "cancelled says it all");
  const scope = shortSentence(REASONS["scope-cap"].sentence);
  assert.equal(cell({ outcome: "policy", reason: "scope-cap" }), `${ui.outcomeBadge("policy", "scope-cap")}<span class="reason"><a href="/runs?outcome=refused&amp;reason=scope-cap" title="scope-cap">${String(ui.withCode(scope.replace(/`/g, "")))}</a></span>`);
  // A recovery end reads failed, and its link finds it by the word: outcome=failed.
  const cap = cell({ outcome: "policy", reason: "recovery-cap" });
  assert.match(cap, /^<span class="badge tone-failed">.*Failed<\/span><span class="reason"><a href="\/runs\?outcome=failed&amp;reason=recovery-cap" title="recovery-cap">/);
  assert.ok(cap.includes(shortSentence(REASONS["recovery-cap"].sentence)), "the catalog's own sentence, cut");
  // A why variant changes the sentence, as the catalog's variant does.
  const variant = cell({ outcome: "policy", reason: "model-unknown", why: "overlay-link" });
  const shortOf = (why) => shortSentence(explainReason("model-unknown", { why }).sentence).replace(/'/g, "&#39;");
  assert.notEqual(shortOf("overlay-link"), shortOf(null));
  assert.ok(variant.includes(`>${shortOf("overlay-link")}</a>`), variant);
  // A token the catalog does not know: itself, in the code face, with no explanation yet, still linked.
  assert.equal(cell({ outcome: "failed", reason: "brand-new-reason" }), `${ui.outcomeBadge("failed")}<span class="reason"><a href="/runs?outcome=failed&amp;reason=brand-new-reason" title="brand-new-reason"><span class="code">brand-new-reason</span>, ${NO_EXPLANATION}</a></span>`);
  // An outcome this release does not know: itself as a failure, and a link by the reason alone.
  assert.match(cell({ outcome: "vapour", reason: "scope-cap" }), /tone-failed.*vapour<\/span><span class="reason"><a href="\/runs\?reason=scope-cap" title="scope-cap">/);
  // `link: false` draws the sentence as text.
  assert.equal(cell({ outcome: "policy", reason: "scope-cap" }, { link: false }), `${ui.outcomeBadge("policy", "scope-cap")}<span class="reason">${String(ui.withCode(scope.replace(/`/g, "")))}</span>`);
  // Every link it draws is one the runs page takes.
  for (const r of [{ outcome: "policy", reason: "scope-cap" }, { outcome: "policy", reason: "recovery-checkpoint-absent" }, { outcome: "failed", reason: "x".repeat(64) }, { outcome: "vapour", reason: "a" }]) {
    for (const m of cell(r).matchAll(/<a href="([^"]*)"/g)) runsLink(m[1].replace(/&amp;/g, "&"));
  }
});

test("outcomeCell prints a reason only when it is a token: free text, markup and an over-long reason read as no reason, in either outcome (REQ-CONSOLE-SECURITY (l))", () => {
  const hostile = ["infra failure, container exit 1", "GET /repos/acme/secret/issues failed: Bad credentials", "<img src=x onerror=alert(1)>", `LONG${"z".repeat(500)}`, "x".repeat(65), "Scope-cap", "", 7, null];
  for (const reason of hostile) {
    for (const outcome of ["failed", "policy", "vapour"]) {
      const got = String(outcomeCell({ ...base, outcome, reason, failedReason: "FREE-TEXT <b>secret</b>" }));
      assert.ok(got.endsWith(`<span class="reason">${NO_REASON_SHORT}</span>`), `${outcome}/${JSON.stringify(reason)}: ${got}`);
      for (const bad of ["Bad credentials", "infra failure", "img", "zzzz", "FREE-TEXT", "secret", "Scope-cap", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"]) assert.ok(!got.includes(bad), `${outcome}/${JSON.stringify(reason)} prints no ${bad}`);
    }
  }
  // A completed run is quiet whatever its reason holds.
  assert.ok(!String(outcomeCell({ ...base, outcome: "completed", reason: "<img src=x>" })).includes("img"));
});

// ---- p-wrs-find -------------------------------------------------------------------------------------------------------

test("the filters: the search pill, the project chips with their counts, a closed list per field and the repository, in the card's order", () => {
  const m = runsFiltersModel(viewOf({ data: { runsWindow: WINDOW } }));
  assert.deepEqual(m.search, { id: "q", name: "q", value: null });
  assert.equal(m.folded, 0);
  assert.deepEqual(m.projects.map((p) => [String(p.label), p.count, p.href, p.on]), [
    ["All", 28, "/runs", true],
    [tag("web"), 11, "/runs?project=web", false],
    [tag("billing"), 11, "/runs?project=billing", false],
  ], "All counts every run of the window; the runs with no project have no chip of their own");
  assert.deepEqual(m.selects.map((s) => [s.label, s.select.name]), [["Outcome", "outcome"], ["Forge", "kind"], ["Reason", "reason"], ["Flow", "flow"], ["Trigger", "trigger"], ["Host", "host"], ["Venue", "backend"], ["Model", "model"]]);
  const opts = Object.fromEntries(m.selects.map((s) => [s.select.name, s.select.options.map((o) => [o.value, o.label])]));
  assert.deepEqual(opts.outcome, [["", "Any"], ...OUTCOME_KEYS.map((k) => [k, OUTCOME_KEY_WORDS[k].word])]);
  assert.deepEqual(opts.kind, [["", "Any"], ...RUN_KINDS.map((k) => [k, k])]);
  assert.deepEqual(opts.reason, [["", "Any"], ...WINDOW.values.reason.map((k) => [k, k])], "the reasons the window offers, bounded as every list is");
  assert.deepEqual(opts.trigger, [["", "Any"], ["0", "row 1"], ["2", "row 3"], ["nightly", "nightly"]], "a position by its row number, its value the index");
  for (const f of ["flow", "host", "backend", "model"]) assert.deepEqual(opts[f], [["", "Any"], ...WINDOW.values[f].map((v) => [v, v])], f);
  for (const s of m.selects) assert.equal(s.select.value, "", `${s.select.name}: Any is chosen`);
  assert.deepEqual(m.repo.input, { id: "rf-repo", name: "repo", value: null, placeholder: "owner/name", autocomplete: "off", spellcheck: false });
  assert.deepEqual([m.hidden, m.applied], [[], []], "no filter: nothing carried, no chip");
  // Every control draws with the kit (their ids are no frame's), and each select shows Any chosen.
  for (const s of m.selects) assert.match(String(ui.field({ label: s.label, id: s.id, control: ui.select(s.select) })), /<option value="" selected>Any<\/option>/);
  assert.match(String(ui.field({ label: m.repo.label, id: m.repo.id, control: ui.input(m.repo.input) })), /<label for="rf-repo">Repository<\/label><input id="rf-repo" class="input" name="repo"/);
  for (const p of m.projects) runsLink(p.href);
});

test("the filters keep the query's values: each select shows its value chosen, one the window does not offer added, and the search keeps its text", () => {
  const qs = "q=gh-2f6a&outcome=policy&host=far-host&trigger=7&model=m9&repo=acme/web&project=ops&problems=1";
  const m = runsFiltersModel(viewOf({ qs, data: { runsWindow: WINDOW } }));
  assert.deepEqual(m.search, { id: "q", name: "q", value: "gh-2f6a" });
  const by = Object.fromEntries(m.selects.map((s) => [s.select.name, s.select]));
  assert.equal(by.outcome.value, "policy");
  assert.deepEqual(by.outcome.options.at(-1), { value: "policy", label: "policy (the record's value)" }, "an old link's record value, named as one");
  assert.deepEqual([by.host.value, by.host.options.at(-1)], ["far-host", { value: "far-host", label: "far-host" }]);
  assert.deepEqual([by.trigger.value, by.trigger.options.at(-1)], ["7", { value: "7", label: "row 8" }]);
  assert.deepEqual([by.model.value, by.model.options.at(-1)], ["m9", { value: "m9", label: "m9" }]);
  assert.equal(by.kind.value, "", "an unset field stays Any");
  assert.equal(m.repo.input.value, "acme/web");
  // The drawn select marks the query's value chosen, and only it.
  const drawn = String(ui.select(by.host));
  assert.equal(drawn.match(/ selected/g).length, 1);
  assert.match(drawn, /<option value="far-host" selected>far-host<\/option>/);
  // A project the window does not count still has its chip, chosen; Apply keeps it and Only problems as hidden fields.
  assert.deepEqual(m.projects.map((p) => [String(p.label), p.on]), [["All", false], [tag("web"), false], [tag("billing"), false], [tag("ops"), true]]);
  assert.deepEqual(m.hidden, [["project", "ops"], ["problems", "1"]]);
  assert.equal(m.folded, 4, "repository, trigger, host and model stand in More filters: the search, the project, the outcome and Only problems stand outside it");
  // A chip keeps the rest of the filter: All drops the project alone.
  assert.deepEqual(runsLink(m.projects[0].href), { repo: "acme/web", trigger: "7", host: "far-host", outcome: "policy", model: "m9", q: "gh-2f6a", problems: "1" });
  assert.deepEqual(runsLink(m.projects[1].href), { ...queryOf(qs).filter, project: "web" });
});

test("the applied filters are chips, each linking to the query without that field (and no page cursor); with none set there is no chip to clear", () => {
  const qs = "project=web&outcome=failed&reason=recovery-cap&trigger=2&kind=github&q=acme&problems=1&before=1760000000000";
  const v = viewOf({ qs, data: { runsWindow: WINDOW } });
  const m = runsFiltersModel(v);
  const f = v.query.filter;
  const set = RUN_FILTER_FIELDS.filter((k) => f[k] !== undefined);
  assert.deepEqual(m.applied.map((c) => c.label), set.map((k) => ({ kind: "Forge", trigger: "Trigger", project: "Project", outcome: "Outcome", reason: "Reason", q: "Search", problems: "Show" })[k]));
  assert.deepEqual(m.applied.map((c) => c.value), ["github", "row 3", "web", "failed", "recovery-cap", "acme", "only problems"], "said as a row says them");
  for (const [i, k] of set.entries()) {
    const { [k]: _dropped, ...rest } = f;
    assert.deepEqual(runsLink(m.applied[i].href), rest, `removing ${k}`);
    assert.ok(!m.applied[i].href.includes("before="), "a changed filter starts at the newest runs");
  }
  assert.deepEqual(runsFiltersModel(viewOf({ data: { runsWindow: WINDOW } })).applied, []);
  // With no window the lists still offer the closed ones and the query's own values.
  const lost = runsFiltersModel(viewOf({ qs: "flow=fix", data: { runsWindow: null } }));
  assert.deepEqual(lost.projects.map((p) => [String(p.label), p.count, p.on]), [["All", null, true]]);
  assert.deepEqual(lost.selects.find((s) => s.select.name === "flow").select.options, [{ value: "", label: "Any" }, { value: "fix", label: "fix" }]);
  assert.equal(lost.selects.find((s) => s.select.name === "kind").select.options.length, RUN_KINDS.length + 1);
});

// ---- the day, in p-wrs-list -------------------------------------------------------------------------------------------------------

test("the summary: the five outcome counts of the window, each a link to those runs, the settled spend, and what it counts", () => {
  const m = runsSummaryModel(viewOf({ data: { runsWindow: WINDOW } }));
  assert.deepEqual(m.strip.items, [
    { n: 23, label: "completed", status: "ok", href: "/runs?outcome=completed", floor: false },
    { n: 1, label: "refused", status: "refused", href: "/runs?outcome=refused", floor: false },
    { n: 2, label: "failed", status: "failed", href: "/runs?outcome=failed", floor: false },
    { n: 1, label: "awaiting input", status: "parked", href: "/runs?outcome=awaiting-input", floor: false },
    { n: 0, label: "awaiting approval", status: "parked", href: "/runs?outcome=awaiting-approval", floor: false },
    { n: 1, label: "cancelled", status: "cancelled", href: "/runs?outcome=cancelled", floor: false },
  ]);
  for (const it of m.strip.items) runsLink(it.href);
  assert.ok(m.strip.label);
  assert.deepEqual([m.spentMicros, m.unpriced], [6_130_000, 2]);
  assert.equal(m.notes, RUNS_WINDOW_TEXT);
  // Drawn over the list as tiles: a count that asks for a look in its status's tone, the settled spend beside them.
  const drawn = String(runsList(viewOf({ data: { runsWindow: WINDOW } })));
  assert.match(drawn, /<a class="wf-stat" href="\/runs\?outcome=completed"><span>completed<\/span><b>23<\/b><\/a><a class="wf-stat tone-refused" href="\/runs\?outcome=refused"><span>refused<\/span><b>1<\/b><\/a><a class="wf-stat tone-failed"/);
  assert.match(drawn, /<a class="wf-stat" href="\/runs\?outcome=awaiting-approval"><span>awaiting approval<\/span><b>0<\/b><\/a>/, "nothing to look at, no tone");
  assert.match(drawn, /<div class="wf-stat"><span>settled spend<\/span><b><span title="\$6\.13">\$6\.13<\/span><\/b><small>2 with no settled amount<\/small><\/div>/);
  assert.ok(!drawn.includes("at least"), "whole counts are said whole");
});

test("the summary keeps the chosen project in its links and counts that project's runs; a floor and a partial window say at least", () => {
  const web = runsSummaryModel(viewOf({ qs: "project=web&outcome=failed&problems=1", data: { runsWindow: WINDOW } }));
  assert.deepEqual(web.strip.items.map((i) => [i.n, i.href]), [[9, "/runs?project=web&outcome=completed"], [0, "/runs?project=web&outcome=refused"], [1, "/runs?project=web&outcome=failed"], [0, "/runs?project=web&outcome=awaiting-input"], [0, "/runs?project=web&outcome=awaiting-approval"], [1, "/runs?project=web&outcome=cancelled"]], "the project's own counts, so a count is what its link finds");
  assert.deepEqual([web.spentMicros, web.unpriced], [2_000_000, 1], "and that project's spend");
  // A project the window names every project of, and not this one, ran nothing in it.
  const none = runsSummaryModel(viewOf({ qs: "project=ops", data: { runsWindow: WINDOW } }));
  assert.ok(none.strip.items.every((i) => i.n === 0));
  assert.deepEqual([none.spentMicros, none.unpriced, none.notes], [0, 0, RUNS_WINDOW_TEXT]);
  // More projects ran than the window counts one by one: the whole counts, said so.
  const many = runsSummaryModel(viewOf({ qs: "project=ops", data: { runsWindow: { ...WINDOW, projectsMore: 3 } } }));
  assert.deepEqual(many.strip.items.map((i) => i.n), [23, 1, 2, 1, 0, 1]);
  assert.equal(many.spentMicros, WINDOW.spentMicros);
  assert.equal(many.notes, `${RUNS_WINDOW_TEXT} ${RUNS_WINDOW_EVERY_PROJECT}`);
  // A floor: every count says at least; a partial window too, and why.
  assert.ok(runsSummaryModel(viewOf({ data: { runsWindow: { ...WINDOW, floor: true } } })).strip.items.every((i) => i.floor === true));
  const partial = runsSummaryModel(viewOf({ data: { runsWindow: { ...WINDOW, partial: true } } }));
  assert.ok(partial.strip.items.every((i) => i.floor === true));
  assert.equal(partial.notes, `${RUNS_WINDOW_TEXT} ${RUNS_WINDOW_PARTIAL}`);
  // An outcome this release does not know is counted, as a failure, with no link (no filter names it).
  const odd = runsSummaryModel(viewOf({ data: { runsWindow: { ...WINDOW, byOutcome: { ...WINDOW.byOutcome, other: 4 } } } }));
  assert.deepEqual(odd.strip.items.at(-1), { n: 4, label: "outcome not known", status: "failed", href: null, floor: false });
  // An unread window is said, not drawn as zeros; a spend that is no amount is none.
  assert.equal(runsSummaryModel(viewOf({ data: { runsWindow: null } })), null);
  const unread = String(runsList(viewOf({ data: { runsWindow: null } })));
  assert.ok(unread.includes(RUNS_WINDOW_UNREAD) && !unread.includes("wf-stat"));
  // Drawn, a floor says so on every count and on the spend, but on no spend that is no amount.
  const least = (w) => String(runsList(viewOf({ data: { runsWindow: { ...WINDOW, ...w } } }))).split("<small>at least</small>").length - 1;
  assert.deepEqual([least({}), least({ floor: true }), least({ partial: true }), least({ partial: true, spentMicros: null })], [0, 7, 7, 6]);
  assert.equal(runsSummaryModel(viewOf({ data: { runsWindow: { ...WINDOW, spentMicros: null, unpriced: -1 } } })).spentMicros, null);
});

test("the list's head: All, Awaiting input, Failed and Only problems, each keeping the rest of the filter and starting at the newest runs; one is on, or none for an outcome it has no link for", () => {
  const show = (qs) => runsShowModel(viewOf({ qs, data: { runsWindow: WINDOW } }));
  assert.deepEqual(show(""), [
    { label: "All", href: "/runs", on: true },
    { label: "Awaiting input", href: "/runs?outcome=awaiting-input", on: false },
    { label: "Failed", href: "/runs?outcome=failed", on: false },
    { label: "Only problems", href: "/runs?problems=1", on: false },
  ]);
  const kept = show("project=web&host=mini1&outcome=failed&before=1760000000000");
  assert.deepEqual(kept.map((s) => [s.href, s.on]), [["/runs?project=web&host=mini1", false], ["/runs?project=web&host=mini1&outcome=awaiting-input", false], ["/runs?project=web&host=mini1&outcome=failed", true], ["/runs?project=web&host=mini1&problems=1", false]]);
  for (const s of kept) runsLink(s.href);
  assert.deepEqual(show("problems=1").map((s) => s.on), [false, false, false, true]);
  assert.deepEqual(show("problems=1&outcome=failed").map((s) => s.on), [false, false, false, true], "both at once is said by the narrower one");
  assert.deepEqual(show("outcome=refused").map((s) => s.on), [false, false, false, false]);
  assert.match(String(runsList(viewOf({ qs: "problems=1", data: { runsWindow: WINDOW } }))), /role="group" aria-label="Show">.*<a href="\/runs\?problems=1" aria-current="page">Only problems<\/a>/);
});

test("the filter form: one GET form a browser sends with no script, its folded fields inside it, what is no control carried hidden, and the chips under it (#1360)", () => {
  const drawn = String(runsFind(viewOf({ qs: "project=web&problems=1&host=mini1&q=acme", data: { runsWindow: WINDOW, projects: { projects: [{ id: "web" }, { id: "billing" }] } } })));
  const form = drawn.slice(0, drawn.indexOf("</form>"));
  assert.match(form, /^<form class="filterbar wr-find" method="get" action="\/runs" role="search" aria-label="Filter runs">/);
  const names = [...form.matchAll(/<(?:input|select)[^>]* name="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names.slice().sort(), [...RUN_FILTER_FIELDS].sort(), "every field of the filter, each once");
  assert.match(form, /<input type="hidden" name="project" value="web"><input type="hidden" name="problems" value="1">/);
  assert.match(form, /<details class="wf-fold wr-more" data-live-fold><summary>.*<b>More filters<\/b><span>1 on<\/span><\/summary>/, "closed as it is drawn, and saying how many are on inside it");
  assert.ok(!/<details[^>]* open/.test(form));
  assert.equal(form.match(/<button[^>]*type="submit"/g).length, 2, "Apply on the row, and at the end of the fold");
  assert.match(form, /<label class="sr" for="rf-outcome">Outcome<\/label>/);
  assert.match(form, /<option value="" selected>Any outcome<\/option>/);
  // A project in its colour, its place in the projects file; the chosen one marked.
  assert.ok(form.includes(`<a href="/runs?project=web&amp;host=mini1&amp;q=acme&amp;problems=1" aria-current="page">${tag("web", 1)} <b>11</b></a>`), form.slice(form.indexOf("projseg"), form.indexOf("projseg") + 900));
  assert.ok(form.includes(tag("billing", 2)));
  const chips = drawn.slice(form.length);
  assert.equal(chips.match(/class="chip"/g).length, 4);
  assert.match(chips, /href="\/runs"[^>]*>Clear filters<\/a>/);
  assert.ok(!String(runsFind(viewOf({ data: { runsWindow: WINDOW } }))).includes("Clear filters"), "no filter, nothing to clear");
});

// ---- the runs, in p-wrs-list and a project's p-runs ----------------------------------------------------------------------------------------------------------

/** A page of runs as `readRunsPage` answers. */
const pageOf = (runs, extra = {}) => ({ runs, next: null, mirror: "ok", truncated: false, examined: runs.length, ...extra });

/** A row's cells as `RUNS_TABLE_HEADS` names them, as markup. */
const cellsOf = (row) => Object.fromEntries(RUNS_TABLE_HEADS.map(([label], i) => [label, String(row.cells[i])]));
const rowsOf = (v) => runsTableModel(v).rows.filter((r) => r.cells).map(cellsOf);

test("the runs table: its eight columns, and what each says of a run: the task with how it ended, what started it with its flow and model, the host with its venue, how long, what it paid with its tokens and cap, and when", () => {
  const runs = [
    { ...base, jobId: "gh-1", project: "web", flow: "fix", backend: "podman", model: "claude-sonnet-5-5", outcome: "completed", startedAt: "2026-10-08T14:40:00Z", dollars: { reservedMicros: 2_000_000 } },
    { ...base, jobId: "gh-2", project: "Not A Project", outcome: "policy", reason: "scope-cap", tokens: null },
  ];
  const v = viewOf({ data: { runsPage: pageOf(runs), projects: { projects: [{ id: "api" }, { id: "web" }] } } });
  assert.deepEqual(RUNS_TABLE_HEADS.map((h) => h[0]), ["Status", "Run", "Task", "Started by", "Host", "Took", "Paid, or the plan", "When"]);
  assert.ok(runsTableModel(v).rows.filter((r) => r.cells).every((r) => r.cells.length === RUNS_TABLE_HEADS.length));
  const [one, two] = rowsOf(v);
  assert.equal(one.Run, '<a class="link code" href="/run?id=gh-1">gh-1</a>');
  // The target after its project's tag, in the project's colour; a project that is no id is not tagged.
  assert.ok(one.Task.startsWith(`<span class="wt__t">${tag("web", 2)} <b>`) && one.Task.includes(">acme/web#1</a></b><small>Completed</small></span>"), one.Task);
  assert.ok(!two.Task.includes("Not A Project") && !two.Task.includes("wf-ptag"));
  assert.ok(two.Task.includes("<small>Refused: "), two.Task);
  assert.ok(two.Task.replace(/<[^>]+>/g, "").endsWith(`Refused: ${shortSentence(REASONS["scope-cap"].sentence).replace(/`/g, "").replace(/'/g, "&#39;")}`), "a run that did not complete says why");
  assert.equal(one["Started by"], '<span class="wt__r">fix<small>claude-sonnet-5-5</small></span>');
  assert.equal(two["Started by"], '<span class="wt__r">-</span>', "it names no flow and no model");
  assert.equal(one.Host, '<span class="wt__r">mini1<small>podman</small></span>');
  assert.equal(two.Host, '<span class="wt__r">mini1<small>local</small></span>', "a record naming no venue is a local run");
  assert.deepEqual([one.Took, two.Took], ["20m", "-"]);
  assert.match(one["Paid, or the plan"], /^<span class="wt__r">.*\$0\.10.*<small>5 tokens, cap <span title="\$2\.00">\$2\.00<\/span><\/small><\/span>$/);
  assert.match(two["Paid, or the plan"], /<small>no cap recorded<\/small>/, "a refused run never started, so it misses no tokens");
  assert.match(rowsOf(viewOf({ data: { runsPage: pageOf([{ ...runs[0], tokens: null }]) } }))[0]["Paid, or the plan"], /<small>tokens not recorded, cap /);
  assert.equal(one.When, '<time datetime="2026-10-08T15:00:00.000Z" title="2026-10-08 15:00 UTC">39m ago</time>', "an age, the whole instant on hover");
  // A host, a flow or a model that is the empty string names none, and a record whose ends do not follow has no length.
  const [blank] = rowsOf(viewOf({ data: { runsPage: pageOf([{ ...base, jobId: "gh-3", outcome: "completed", flow: "", host: "", model: "", startedAt: "2026-10-08T15:30:00Z" }]) } }));
  assert.deepEqual([blank["Started by"], blank.Host, blank.Took], ['<span class="wt__r">-</span>', '<span class="wt__r">-<small>local</small></span>', "-"]);
  // Drawn: each cell carries the class a phone's stacked row places it by, and the money is at the right.
  const drawn = String(runsList(v));
  const classes = [...drawn.slice(drawn.indexOf("gh-1")  - 300).matchAll(/<td(?: class="([^"]*)")?>/g)].slice(0, 8).map((m) => m[1] ?? "");
  assert.deepEqual(classes, RUNS_TABLE_HEADS.map((h) => h[1]));
  assert.match(drawn, /<th scope="col"><span class="sr">Status<\/span><\/th><th scope="col">Run<\/th>.*<th scope="col" class="num">Paid, or the plan<\/th>/);
  assert.match(drawn, /<tr class="wt__g"><th scope="rowgroup" colspan="8">2026-10-08 UTC<\/th><\/tr>/);
});

test("Started by says the name today's triggers file gives that very trigger, never another's that holds the row now (#1359, #1360)", () => {
  const run = { ...base, jobId: "gh-1", flow: "fix", model: "m1", outcome: "completed", triggerIndex: 0, triggerType: "label" };
  const by = (record, triggers) => rowsOf(viewOf({ data: { runsPage: pageOf([record]), runTriggers: { triggers } } }))[0]["Started by"];
  const value = triggerFilterValueOf(run);
  assert.ok(value !== null, "the fixture's run names its trigger");
  assert.equal(by(run, [{ index: 0, forge: "github", type: "label", name: "Fix what is labelled" }]), '<span class="wt__r">Fix what is labelled<small>fix · m1</small></span>');
  for (const other of [[{ index: 0, forge: "github", type: "comment", name: "Another" }], [{ index: 1, forge: "github", type: "label", name: "Another" }], [{ index: 0, forge: "gitlab", type: "label", name: "Another" }], [{ index: 0, forge: "github", type: "label" }], null]) assert.equal(by(run, other), '<span class="wt__r">fix<small>m1</small></span>', JSON.stringify(other));
  assert.equal(by(run, [{ index: 0, forge: "github", type: "label", name: "<b>x</b>" }]), '<span class="wt__r">&lt;b&gt;x&lt;/b&gt;<small>fix · m1</small></span>');
});

test("a run starts with what it asks of a person, as Needs you counts it: never from its outcome alone, which an answer does not change (#1325)", () => {
  const runs = [
    { ...base, jobId: "gh-open", outcome: "completed", reason: "awaiting-input" },
    { ...base, jobId: "gh-answered", outcome: "completed", reason: "awaiting-input" },
    { ...base, jobId: "gh-raise", outcome: "completed", reason: "awaiting-approval" },
    { ...base, jobId: "gh-kept", outcome: "failed" },
    { ...base, jobId: "gh-redone", outcome: "failed" },
    { ...base, jobId: "gh-refused", outcome: "policy", reason: "budget" },
    { ...base, jobId: "gh-done", outcome: "completed" },
    { ...base, jobId: "__proto__", outcome: "failed" },
  ];
  const marks = (data) => runsTableModel(viewOf({ data: { runsPage: pageOf(runs), ...data } })).rows.filter((r) => r.cells).map((r) => /class="mk(?: mk--([a-z]+))?"/.exec(String(r.cells[0]))?.[1] ?? null);
  // The sidebar's kept count carries the marks of what it counts, which is what a page that reads no snapshot has.
  const counted = { count: 3, atLeast: false, runs: { "gh-open": "ask", "gh-raise": "decide", "gh-kept": "fix" }, projects: {}, ready: true };
  assert.deepEqual(marks({ parkedCount: counted }), ["ask", null, "decide", "fix", null, null, "ready", null]);
  // Not read: every slot is empty, a completed run's too, since what a person still has to do on its task is not known.
  const none = runs.map(() => null);
  for (const parkedCount of [null, 3, { count: 3, atLeast: true }]) assert.deepEqual(marks({ parkedCount }), none, JSON.stringify(parkedCount));
  assert.deepEqual(marks({ parkedCount: { ...counted, ready: false } }), ["ask", null, "decide", "fix", null, null, null, null], "with the lanes not read whole nothing is called ready");
  // The page's own snapshot where it holds the lanes' cards: the same rule, answered, answering and superseded left out.
  const snapshot = { work: { read: "whole", lanes: {}, cards: { you: [] } }, parked: [{ jobId: "gh-open", reason: "awaiting-input" }, { jobId: "gh-answered", reason: "awaiting-input", answered: true }, { jobId: "gh-raise", reason: "awaiting-approval" }], failed: { rows: [{ jobId: "gh-kept" }, { jobId: "gh-redone", supersededBy: "gh-new" }] } };
  assert.deepEqual(marks({ snapshot }), ["ask", null, "decide", "fix", null, null, "ready", null]);
  assert.deepEqual(marks({ snapshot: { ...snapshot, parkedUnreachable: "x" } }), none, "questions that were not read mark nothing");
  const { work, ...partly } = snapshot;
  assert.deepEqual(marks({ snapshot: partly }), none, "a snapshot that read less marks nothing by itself");
  assert.deepEqual(marks({ snapshot: partly, parkedCount: counted }), ["ask", null, "decide", "fix", null, null, "ready", null], "and beside the kept count, the count's");
  assert.deepEqual([countNeeds(snapshot, NOW).runs, countNeeds(snapshot, NOW).ready, countNeeds(partly, NOW).ready], [counted.runs, true, false], "the count and the marks are one read");
  // A council's flagged request is marked as Needs you marks it.
  assert.deepEqual(countNeeds({ ...snapshot, parked: [{ jobId: "gh-open", reason: "awaiting-input", council: { outcomes: ["flagged"] } }] }, NOW).runs["gh-open"], "fix");
});

test("a run whose task still needs a person is marked by that and is not Ready: a merge left, failed checks, follow-ups stopped (#1325)", async () => {
  const s = await raisedSnapshot();
  const raised = s.work.cards.you.filter((card) => card.asks.length === 0 && typeof card.last?.runId === "string");
  const runs = raised.map((card) => ({ ...base, jobId: card.last.runId, target: card.item.replace(/^\w+:/, ""), outcome: "completed", reason: null }));
  const rows = runsTableModel(viewOf({ now: NEEDS_NOW, data: { runsPage: pageOf(runs), parkedCount: countNeeds(s, NEEDS_NOW) } })).rows.filter((r) => r.cells);
  const got = Object.fromEntries(rows.map((r, i) => [raisedKindOf(raised[i]), /class="mk(?: mk--([a-z]+))?"/.exec(String(r.cells[0]))[1] ?? null]));
  assert.ok(raised.length >= 3 && Object.hasOwn(got, "merge-left"), Object.keys(got).join(", "));
  assert.deepEqual(got, Object.fromEntries(Object.keys(got).map((kind) => [kind, NEED_KINDS[kind].mark])));
  // An earlier run of the same task is no longer the one it waits on.
  const mark = (parkedCount, jobId) => /class="mk(?: mk--([a-z]+))?"/.exec(String(runsTableModel(viewOf({ now: NEEDS_NOW, data: { runsPage: pageOf([{ ...runs[0], jobId }]), parkedCount } })).rows.filter((r) => r.cells)[0].cells[0]))[1] ?? null;
  assert.equal(mark(countNeeds(s, NEEDS_NOW), "gh-earlier"), "ready");
  // A task kept without its last run, as an older worker keeps it, could be waiting on any completed run: none is called ready.
  const older = { ...s, work: { ...s.work, cards: { ...s.work.cards, you: s.work.cards.you.map((card) => (card === raised[0] ? { ...card, last: null } : card)) } } };
  const kept = countNeeds(older, NEEDS_NOW);
  assert.deepEqual([kept.ready, mark(kept, "gh-earlier"), mark(kept, raised[0].last.runId), mark(kept, raised[1].last.runId)], [false, null, null, NEED_KINDS[raisedKindOf(raised[1])].mark]);
});

test("the runs are grouped by the UTC day they ended, a group row before each day's first run, whatever the clock", () => {
  const runs = [
    { ...base, jobId: "gh-a", endedAt: "2026-10-08T00:00:00.000Z", outcome: "completed" },
    { ...base, jobId: "gh-b", endedAt: "2026-10-07T23:59:59.999Z", outcome: "completed" },
    { ...base, jobId: "gh-c", endedAt: "2026-10-07T00:00:00.000Z", outcome: "completed" },
    { ...base, jobId: "gh-d", endedAt: null, startedAt: "2026-10-06T12:00:00Z", outcome: "completed" },
    { ...base, jobId: "gh-e", endedAt: null, startedAt: null, outcome: "completed" },
  ];
  const shape = (now) => runsTableModel(viewOf({ now, data: { runsPage: pageOf(runs) } })).rows.map((r) => r.group ?? String(r.cells[1]).replace(/<[^>]+>/g, ""));
  assert.deepEqual(shape(NOW), ["2026-10-08 UTC", "gh-a", "2026-10-07 UTC", "gh-b", "gh-c", "2026-10-06 UTC", "gh-d", RUNS_DAY_UNKNOWN, "gh-e"]);
  assert.deepEqual(shape(Date.UTC(2027, 0, 1)), shape(NOW), "a day is said by its date, never relative to now");
  assert.ok(runsTableModel(viewOf({ data: { runsPage: pageOf(runs) } })).rows.filter((r) => r.group).every((r) => Object.keys(r).length === 1), "a group row is { group } alone");
  // Each run's When cell is its UTC time alone, the day being its group row's: the row above it names the date its
  // datetime holds. A run with no instant to draw says "unknown", under the undated group.
  const rows = runsTableModel(viewOf({ data: { runsPage: pageOf(runs) } })).rows;
  let day = null;
  const ended = [];
  for (const r of rows) {
    if (r.group) { day = r.group; continue; }
    const t = String(r.cells.at(-1));
    const at = /^<time datetime="([^"]+)"[^>]*>([^<]+)<\/time>$/.exec(t);
    if (at) assert.equal(`${at[1].slice(0, 10)} UTC`, day, `${t} stands under its own day`);
    ended.push(at ? at[2] : t);
  }
  assert.deepEqual(ended, ["15h ago", "yesterday 23:59 UTC", "yesterday 00:00 UTC", "Tue 12:00 UTC", "unknown"]);
});

test("a run dated past the year 9999 or before 1970 is grouped under the undated words, never a garbled or negative day", () => {
  const groups = (endedAt) => runsTableModel(viewOf({ data: { runsPage: pageOf([{ ...base, jobId: "gh-far", endedAt, outcome: "completed" }]) } })).rows.filter((r) => r.group).map((r) => r.group);
  assert.deepEqual(groups("+275760-09-13T00:00:00.000Z"), [RUNS_DAY_UNKNOWN], "the last instant a Date holds, a six-digit year");
  assert.deepEqual(groups("1969-12-31T12:00:00.000Z"), [RUNS_DAY_UNKNOWN], "before the epoch");
  assert.deepEqual(groups("1970-01-01T00:00:00.000Z"), ["1970-01-01 UTC"], "the epoch itself is a day");
});

test("the table's foot says each sentence when its condition holds, and only then; the pager goes newest and older", () => {
  const two = [{ ...base, jobId: "gh-1", host: "mini1", outcome: "completed" }, { ...base, jobId: "gh-2", host: "build3", outcome: "completed" }];
  const foot = (data, qs = "") => runsTableModel(viewOf({ qs, data })).foot;
  assert.deepEqual(foot({ runsPage: null }), [RUNS_UNREADABLE]);
  assert.deepEqual(foot({ runsPage: { refusal: "limit must be a whole number from 1 to 100" } }), ["limit must be a whole number from 1 to 100"]);
  assert.deepEqual(foot({ runsPage: pageOf([]) }), [RUNS_EMPTY]);
  assert.deepEqual(foot({ runsPage: pageOf(two) }), ["2 runs, read from 2 hosts through the fleet's run mirror."]);
  assert.deepEqual(foot({ runsPage: pageOf(two, { mirror: "off" }) }), ["2 runs.", RUNS_MIRROR_OFF]);
  assert.deepEqual(foot({ runsPage: pageOf(two, { mirror: "unreachable: ECONNREFUSED" }) }), ["2 runs.", RUNS_MIRROR_DEGRADED]);
  assert.deepEqual(foot({ runsPage: pageOf([], { mirror: "off", unreachable: "logs dir unreadable (EACCES)" }) }), [RUNS_HOST_UNREADABLE, RUNS_NONE_WITHOUT_HOST], "files that could not be read hold no \"No run matches.\", and the mirror the reader did not ask is not called off");
  assert.deepEqual(foot({ runsPage: pageOf(two, { truncated: true, examined: 2000, next: 5 }) }), ["2 runs, read from 2 hosts through the fleet's run mirror.", runsTruncatedText(2000)]);
  assert.ok(!foot({ runsPage: pageOf(two) }).some((s) => s.includes("could not") || s.includes("Stopped")), "no warning a page did not earn");
  // The pager: Newest only below the top, Older where the page has a cursor, both keeping the filter.
  const pager = (page, qs = "") => runsTableModel(viewOf({ qs, data: { runsPage: page } })).pager;
  assert.deepEqual(pager(pageOf(two)), { newer: null, older: null, newerLabel: "Newest" });
  assert.deepEqual(pager(pageOf(two, { next: 1760000000000 }), "outcome=failed&before=1760000099999"), { newer: "/runs?outcome=failed", older: "/runs?outcome=failed&before=1760000000000", newerLabel: "Newest" });
  assert.deepEqual(pager(null, "before=5"), { newer: "/runs", older: null, newerLabel: "Newest" }, "an unread page below the top still leads back to it");
  assert.equal(runsTableModel(viewOf({ data: { runsPage: pageOf([]) } })).rows, null, "no table with no run");
  assert.ok(!String(runsList(viewOf({ data: { runsPage: pageOf([]) } }))).includes("<table"));
});

test("the runs list is the same for both roles, and neither is shown a job's failure text or a reason that is no token", () => {
  const runs = [
    { ...base, jobId: "gh-f", outcome: "failed", reason: "GET /repos/acme/secret failed: Bad credentials", failedReason: "FREE-TEXT trace <u>" },
    { ...base, jobId: "gh-p", outcome: "policy", reason: "<img src=x onerror=alert(1)>" },
    { ...base, jobId: "gh-l", outcome: "policy", reason: `LONG${"z".repeat(500)}` },
    { ...base, jobId: "gh-ok", outcome: "failed", reason: "container-never-started" },
    { ...base, jobId: "gh 1<u>&x", outcome: "completed", target: "acme/web#9<script>" },
  ];
  const model = (role) => runsTableModel(viewOf({ role, data: { runsPage: pageOf(runs) } }));
  assert.equal(plain(model("viewer")), plain(model("operator")));
  // As the page draws it, where every value is escaped.
  const out = String(runsList(viewOf({ role: "viewer", data: { runsPage: pageOf(runs) } })));
  for (const bad of ["Bad credentials", "secret", "FREE-TEXT", "trace", "<img", "onerror", "LONGzz", "<script>", "<u>"]) assert.ok(!out.includes(bad), `no ${bad}`);
  assert.ok(out.includes(shortSentence(REASONS["container-never-started"].sentence).replace(/'/g, "&#39;")), "a token's catalog sentence is shown");
  assert.equal(out.split(NO_REASON_SHORT).length - 1, 3, "each reason that is no token says none was recorded");
  // An id the run page would refuse is text, escaped, never a link.
  assert.ok(out.includes("gh 1&lt;u&gt;&amp;x") && !out.includes("/run?id=gh%201"));
  assert.ok(out.includes("acme/web#9&lt;script&gt;"));
});

test("a run's target links out to its forge when the deployment can build the link, and is text otherwise", () => {
  const run = { ...base, jobId: "gh-1", outcome: "completed" };
  const target = (r, env) => /<b>(.*)<\/b>/.exec(String(runsTableModel(viewOf({ env, data: { runsPage: pageOf([r]) } })).rows[1].cells[2]))[1];
  assert.equal(target(run), String(ui.outLink({ href: "https://github.com/acme/web/issues/1", label: "acme/web#1" })));
  assert.equal(target({ ...run, kind: "gitlab" }, {}), "acme/web#1", "a GitLab run on a deployment with no GITLAB_URL");
  assert.equal(target({ ...run, kind: "gitlab" }, { GITLAB_URL: "https://gitlab.example.com" }), String(ui.outLink({ href: "https://gitlab.example.com/acme/web/-/issues/1", label: "acme/web#1" })));
  assert.equal(target({ ...run, target: null }), "-");
});

// ---- beside the list -------------------------------------------------------------------------------------------------

/** Zero touch's answer, as its own role projection hands it on (`zeroTouchView`). */
const groupOf = (id, asked, over = {}) => ({ id, name: `Group ${id}`, repo: "acme/web", project: null, asked, ...over });
const zeroOf = (groups, over = {}) => ({ state: "ready", groups, coverage: { partial: false }, grouping: { enabled: true, state: "ready", partial: false }, ...over });

test("Questions runs keep asking: the groups asked in the window, the most questions first, a few of them and how many more; what is not known is never said as none (#1360)", () => {
  const asked = (runs, questions, runIds = ["gh-1"]) => ({ runs, questions, runIds });
  const model = (zeroTouch) => runsAsksModel(viewOf({ data: { zeroTouch } }));
  const many = model(zeroOf([groupOf("a", asked(1, 1)), groupOf("b", asked(2, 9)), groupOf("c", asked(3, 3)), groupOf("d", asked(2, 3)), groupOf("e", asked(0, 0)), groupOf("f", null)]));
  assert.deepEqual([many.state, many.groups.map((g) => g.id), many.more, many.part], ["groups", ["b", "c", "d"], 1, false], "each question of a set counts, then the runs");
  assert.equal(RUNS_ASKS_MAX, 3);
  assert.deepEqual([model(zeroOf([groupOf("e", asked(0, 0))])).state, model(zeroOf([])).state], ["none", "none-yet"]);
  assert.deepEqual([model(zeroOf([], { grouping: { enabled: false, state: "ready", partial: false } })).state, model(zeroOf([groupOf("a", asked(1, 1))], { grouping: { enabled: false, state: "ready", partial: false } })).state], ["off", "groups"], "grouping that is off says so, and hides no group it made");
  for (const part of [{ coverage: { partial: true } }, { grouping: { state: "ready", partial: true } }]) {
    assert.deepEqual([model(zeroOf([], part)).state, model(zeroOf([groupOf("e", asked(0, 0))], part)).state], ["part", "part"], "none in what was read is not none");
    assert.deepEqual([model(zeroOf([groupOf("a", asked(1, 1))], part)).state, model(zeroOf([groupOf("a", asked(1, 1))], part)).part], ["groups", true]);
  }
  for (const unread of [null, { state: "unavailable" }, zeroOf([groupOf("a", asked(1, 1))], { grouping: { state: "unavailable", partial: true } }), zeroOf([], { grouping: { state: "configuration-unavailable", partial: true } })]) assert.equal(model(unread).state, "unread", JSON.stringify(unread));
  assert.deepEqual([model({ state: "not-started" }).state, model({ state: "waiting" }).state], ["not-started", "waiting"]);
  // Drawn, each state in its own words, and only its own.
  const said = (zeroTouch) => String(runsAsks(viewOf({ data: { zeroTouch } })));
  const W = RUNS_ASIDE_WORDS;
  for (const [z, words] of [[null, W.unread], [{ state: "not-started" }, W.notStarted], [{ state: "waiting" }, W.waiting], [zeroOf([groupOf("e", asked(0, 0))]), W.none], [zeroOf([]), W.noneYet], [zeroOf([], { grouping: { enabled: false, state: "ready", partial: false } }), W.off], [zeroOf([], { coverage: { partial: true } }), W.partNone]]) {
    const html = said(z);
    assert.ok(html.includes(words), words);
    for (const other of [W.unread, W.notStarted, W.waiting, W.none, W.noneYet, W.off, W.part, W.partNone]) if (other !== words) assert.ok(!html.includes(other), `${words}: not ${other}`);
  }
  const drawn = said(zeroOf([groupOf("a", asked(7, 9, ["gh-1", "gh-2"])), groupOf("b", asked(1, 1), { name: null, repo: null })], { coverage: { partial: true } }));
  assert.match(drawn, /<b>Group a<\/b><small>acme\/web · 7 runs, 9 questions<\/small>/);
  assert.match(drawn, /<b>Similar questions, not named yet<\/b><small>Repository not known · 1 run, 1 question<\/small>/);
  assert.match(drawn, /href="\/run\?id=gh-1"/);
  assert.match(drawn, /and 5 more/, "the runs it does not link are counted");
  assert.ok(drawn.includes(W.part));
  assert.ok(said(zeroOf([groupOf("a", asked(1, 1), { name: "<script>x</script>" })])).includes("&lt;script&gt;"));
});

test("Questions runs keep asking is an operator's: a viewer's panel says so and holds nothing of a group, even were one handed to it (#1360)", () => {
  const z = zeroOf([groupOf("a", { runs: 7, questions: 9, runIds: ["gh-secret"] }, { name: "SECRET-NAME" })]);
  for (const role of ["viewer", "agent"]) {
    const html = String(runsAsks(viewOf({ role, data: { zeroTouch: z } })));
    for (const bad of ["SECRET-NAME", "gh-secret", "acme/web", "7 runs", "9 questions"]) assert.ok(!html.includes(bad), `${role}: ${bad}`);
    assert.ok(html.includes("for operators"));
    assert.ok(html.includes("Rates, causes, streaks and fixes are under"));
    assert.match(html, /<a class="link" href="\/runs\/zero-touch">Zero touch<\/a>/);
    assert.ok(!html.includes("shown here"), "nothing of it is on this page");
  }
});

test("the question groups end with the page's other reads where Valkey does not answer: their steps share four seconds, whatever each may take", async () => {
  let clock = 0;
  const deadline = { ms: 6_000, clock: () => clock, timers: { setTimeout: () => 0, clearTimeout: () => {} } };
  const given = [];
  // Zero touch's own steps, each waiting its whole bound: the first has one of its own, the rest ask for what is left.
  const zeroTouch = async ({ within }) => { clock += 2_000; for (let i = 0; i < 3; i++) { const ms = within(2_000); given.push(ms); clock += ms; } return { state: "not-started" }; };
  const data = await loadPageData("runs", parsePageQuery("runs", new URLSearchParams()).query, { now: () => NOW, env: {}, fleet: { parkedCount: async () => 0 }, zeroTouch, deadline }, { role: "operator" });
  assert.deepEqual(given, [2_000, 1, 1]);
  assert.equal(data.zeroTouch.state, "not-started", "and what it says is drawn, not cut");
});

test("Delivered names the issue that measures it, and shows no number (#1308, #1360)", () => {
  const html = String(runsDelivered());
  assert.ok(html.includes("Waits for #1308"));
  assert.doesNotMatch(html.replace(/<[^>]+>|&#39;/g, " ").replace("#1308", "").replace("last 7 days", ""), /\d/, "no made-up number");
});

test("outcomeParts: the word, whether it is quiet, and why, which the table says as text and the chain as its cell (#1360)", () => {
  const parts = (r) => { const p = outcomeParts({ ...base, ...r }); return [p.word, p.why === null ? null : String(p.why)]; };
  assert.deepEqual(parts({ outcome: "completed" }), ["Completed", null]);
  assert.deepEqual(parts({ outcome: "completed", reason: "awaiting-input" }), ["Awaiting input", null]);
  assert.equal(parts({ outcome: "failed", reason: "<img src=x>" })[1], NO_REASON_SHORT);
  assert.ok(parts({ outcome: "failed", reason: "brand-new-reason" })[1].includes(NO_EXPLANATION));
});

test("issue #1360: a group's count is of the runs in the window and of every question they asked", () => {
  const rec = (jobId, day, questions) => [jobId, { jobId, endedAt: `2026-11-${day}T09:00:00.000Z`, ...(questions === undefined ? {} : { request: { questions } }) }];
  const records = new Map([rec("gh-1", "10", 3), rec("gh-2", "12"), rec("gh-3", "11", 1)]);
  assert.deepEqual(askedIn({ runIds: ["gh-1", "gh-2", "gh-3", "gh-3", "gh-gone"] }, records), { runs: 3, questions: 5, runIds: ["gh-2", "gh-3", "gh-1"] }, "newest first, each run once, a run outside the window left out");
  // A count a record cannot hold is one question: the run did ask.
  for (const junk of [0, -1, 1.5, "7", null, NaN]) assert.equal(askedIn({ runIds: ["gh-9"] }, new Map([rec("gh-9", "10", junk)])).questions, 1, String(junk));
  assert.deepEqual(askedIn({}, records), { runs: 0, questions: 0, runIds: [] });
  assert.equal(askedIn({ runIds: Array.from({ length: 8 }, (_, i) => `r${i}`) }, new Map(Array.from({ length: 8 }, (_, i) => rec(`r${i}`, "10")))).runIds.length, 5);
});

test("issue #1360: the question groups beside the runs are read for an operator's page alone, once, for seven days", async () => {
  const calls = [];
  const load = async (who, zeroTouch) => loadPageData("runs", parsePageQuery("runs", new URLSearchParams()).query, { now: () => NOW, env: {}, fleet: { parkedCount: async () => 0 }, zeroTouch }, who);
  const read = async (q) => { calls.push(q); return { state: "not-started" }; };
  assert.equal((await load({ role: "operator" }, read)).zeroTouch.state, "not-started");
  assert.deepEqual(calls.map(({ windowDays, project, scopeId, role }) => ({ windowDays, project, scopeId, role })), [{ windowDays: 7, project: null, scopeId: null, role: "operator" }]);
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", live: true }]) assert.equal((await load(who, read)).zeroTouch, undefined, JSON.stringify(who));
  assert.equal(calls.length, 1);
  // A live tick leaves the panel the page was opened with where it is.
  const tick = await load({ role: "operator", live: true }, read);
  const ids = (await pagePanels("runs", { session: { id: "s", name: "ops", role: "operator" }, query: parsePageQuery("runs", new URLSearchParams()).query, data: tick, readOnly: false })).map((p) => p.id);
  assert.ok(ids.includes("p-wrs-list") && !ids.includes("p-wrs-asks"));
  assert.equal((await load({ role: "operator" }, async () => { throw new Error("ECONNREFUSED"); })).zeroTouch.state, "unavailable");
});
