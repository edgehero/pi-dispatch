import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { RUN_CSS } from "../src/console/run-css.mjs";
import { RUNS_CSS } from "../src/console/runs-css.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { SESSION_STARTED } from "@edgehero/pi-dispatch/live-transcript";
import { transcriptEntryHtml } from "../src/console/transcript.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { faultOf, faultSnapshot } from "./helpers/fault-goldens.mjs";
import { OLD_PANEL_ANCHORS } from "../src/console/addresses.mjs";
import { artifactPanel, artifactStrip } from "../src/console/panels/artifact.mjs";
import { KEPT_FIRST, KEPT_PICTURE_MAX_BYTES } from "../src/console/panels/kept.mjs";
import { outcomesBetter, outcomesHeld, outcomesMissing, outcomesRest, outcomesSplit, partsOf } from "../src/console/panels/outcomes.mjs";
import { costSoFar } from "../src/console/panels/run-calm.mjs";
import { RUNS_FIRST, RUNS_NOW_FIRST, runsList } from "../src/console/panels/runs.mjs";
import { sandboxKept, sandboxOne } from "../src/console/panels/sandboxes.mjs";
import { zeroTouchAsk, zeroTouchFix, zeroTouchScore, zeroTouchWhy } from "../src/console/panels/zero-touch.mjs";
import { KEPT_WHOLE, drawKept } from "./helpers/kept-goldens.mjs";
import { drawEnded, endedPanels, endedRecord } from "./helpers/run-ended-goldens.mjs";
import { LIVE_WORLDS, SPENT, atWork, cutShort, liveProgress } from "./helpers/run-live-goldens.mjs";
import { runConsoleScript } from "./helpers/script-dom.mjs";
import { OUTCOME_NAMES, outcomeReport, outcomeWorld } from "./helpers/outcome-goldens.mjs";
import { sandboxFixture } from "./helpers/sandbox-goldens.mjs";
import { zeroTouchFixture } from "./helpers/zero-touch-goldens.mjs";

// Issue #1713: what the calm pages of Runs, a run, Outcomes, Zero touch, Kept pages, a kept page and Sandboxes say where the numbers are few, read in
// part or not read at all. Their stored pages hold how each looks; these hold the rule behind a sentence or a width.

const textOf = (markup) => String(markup ?? "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const sum = (list) => list.reduce((a, b) => a + b, 0);

// ---- Outcomes ----------------------------------------------------------------------------------------------------------------------

const REPORT = outcomeReport(outcomeWorld(), { weeks: true });
const outcomes = (totals = {}, over = {}, query = {}) => ({ role: "operator", now: NOW, query: { days: 7, ...query }, session: { name: "ops", role: "operator" }, data: { outcomes: { ...REPORT, names: OUTCOME_NAMES, newest: [], by: { rows: [] }, ...over, totals: { ...REPORT.totals, ...totals } } } });
const NONE = { merged: 0, open: 0, closedUnmerged: 0, stable: 0, watching: 0, reverted: 0, checksFailed: 0, afterUnknown: 0 };
/** The widths of one row of the drawing, by what each part is. */
const widths = (html, row) => Object.fromEntries([...(new RegExp(`<small>${row}</small><div>([^]*?)</div></li>`).exec(html)?.[1] ?? "").matchAll(/ice--(\w+) ice--n(-?\d+)/g)].map((m) => [m[1], Number(m[2])]));

test("#1713 the parts of a bar fill it, and none is left out or below 1, however few they are of", () => {
  for (const total of [3, 5, 9, 15, 24, 48]) for (const counts of [[1, 1], [1, 1, 1], [1, 1, 1, 1, 1].slice(0, Math.min(5, total)), [40, 1, 1], [0, 1, 0, 2], [500, 1, 0, 1, 1].slice(0, 5), [7]]) {
    if (counts.filter((n) => n > 0).length > total) continue;
    const parts = partsOf(counts, total);
    assert.equal(sum(parts), total, `${counts} in ${total}: ${parts}`);
    counts.forEach((n, i) => assert.ok(n === 0 ? parts[i] === 0 : parts[i] >= 1, `${counts} in ${total}: ${parts}`));
  }
  assert.deepEqual(partsOf([0, 0], 48), [0, 0]);
  assert.deepEqual(partsOf([1, 1], 48), [24, 24]);
  assert.ok(partsOf([1000, 1], 48)[1] >= 3, "one that hardly counts can still be pressed");
});

test("#1713 with few merges of many, everything that became of them has its part, right under the merged ones", () => {
  for (const [name, totals, after] of [
    ["2 of 40", { pullRequests: 40, merged: 2, open: 30, closedUnmerged: 8, stable: 1, reverted: 1 }, ["stable", "reverted"]],
    ["3 of 30", { pullRequests: 30, merged: 3, open: 27, stable: 1, watching: 1, reverted: 1 }, ["stable", "watched", "reverted"]],
    ["5 of 400", { pullRequests: 400, merged: 5, open: 395, stable: 1, watching: 1, reverted: 1, checksFailed: 1, afterUnknown: 1 }, ["stable", "watched", "reverted", "late", "unknown"]],
  ]) {
    const html = String(outcomesHeld(outcomes({ ...NONE, ...totals })));
    assert.doesNotMatch(html, /ice--n-|ice--n0/, name);
    const second = widths(html, "What became of them"), third = widths(html, "After the merge");
    const { none = 0, ...parts } = third;
    assert.deepEqual(Object.keys(parts), after, name);
    assert.equal(sum(Object.values(second)), 48, name);
    assert.equal(sum(Object.values(parts)), second.merged, `${name}: they stand under the merged part`);
    assert.equal(none, 48 - second.merged, name);
    assert.ok(Object.values(parts).every((w) => w >= 3), `${name}: each can be pressed`);
  }
});

test("#1713 a pull request whose end is not known has a part of its own, that leads nowhere", () => {
  const html = String(outcomesHeld(outcomes({ ...NONE, pullRequests: 12, merged: 4, open: 2, closedUnmerged: 1, stable: 4 })));
  assert.ok(widths(html, "What became of them").unknown >= 3);
  assert.match(html, /<div class="ice ice--unknown[^>]*title="not known: 5"/);
});

test("#1713 each part of the drawing has its word: in it where it is wide enough, else named under it, and on a phone under it for all but the widest", () => {
  const read = (totals) => {
    const html = String(outcomesHeld(outcomes({ ...NONE, ...totals })));
    const parts = [...html.matchAll(/<(?:a|div) class="ice ice--(\w+) ice--n(\d+)( ice--s| ice--m)?"/g)].filter((m) => m[1] !== "all").map((m) => ({ part: m[1], narrow: m[3]?.trim() === "ice--s", phone: m[3] !== undefined || m[1] !== "merged" }));
    const key = Object.fromEntries([...html.matchAll(/<span( class="ice-w")?><i class="ice--(\w+)"><\/i>/g)].map((m) => [m[2], m[1] === undefined]));
    return { parts, key };
  };
  for (const totals of [{ pullRequests: 40, merged: 2, open: 0, closedUnmerged: 38, stable: 1, reverted: 1 }, { pullRequests: 26, merged: 24, open: 1, closedUnmerged: 1, stable: 9, watching: 12, reverted: 2, checksFailed: 1 }, { pullRequests: 10, merged: 10, reverted: 10 }, { pullRequests: 9, merged: 4, open: 5, stable: 4 }]) {
    const { parts, key } = read(totals);
    assert.ok(parts.length > 0);
    for (const p of parts) {
      assert.equal(key[p.part] === true, p.narrow, `${JSON.stringify(totals)}: ${p.part}, on a computer`);
      assert.equal(p.part in key, p.phone, `${JSON.stringify(totals)}: ${p.part}, on a phone`);
    }
  }
});

test("#1713 a share of fewer than ten is its count, and a share in sight says how many it is of", () => {
  assert.match(textOf(outcomesHeld(outcomes())), /96% of 24 first time right/);
  assert.match(textOf(outcomesHeld(outcomes({ merged: 3, firstPass: 3, mergedNoTouch: 3, stable: 3, watching: 0, reverted: 0, checksFailed: 0, afterUnknown: 0 }))), /3 of 3 first time right/);
  const row = (merged, firstPass) => ({ ...REPORT.totals, key: "web", recorded: true, pullRequests: merged, merged, open: 0, closedUnmerged: 0, firstPass, firstPassUnknown: 0 });
  const split = textOf(outcomesSplit(outcomes({}, { by: { rows: [row(3, 3), row(20, 15)] } })));
  assert.match(split, /3 of 3/);
  assert.doesNotMatch(split, /100%/);
  assert.match(split, /75% 15 of 20/);
});

test("#1713 a week's share is of those that are known, and a week of few says its count", () => {
  const week = (i, over) => ({ fromMs: NOW - (4 - i) * 7 * 86_400_000, toMs: NOW - (3 - i) * 7 * 86_400_000, merged: 20, firstPass: 10, firstPassKnown: 20, noTouch: 20, touchKnown: 20, billedMicros: 20_000_000, priced: 20, costInDoubt: 0, ...over });
  const weeks = { fromMs: NOW - 28 * 86_400_000, weeks: [week(0, { firstPass: 1, firstPassKnown: 1 }), week(1), week(2), week(3, { firstPass: 9, firstPassKnown: 12 })], undated: 0 };
  const html = String(outcomesBetter(outcomes({}, { weeks })));
  assert.match(textOf(html), /First time right 75% 1 of 1, /, "9 of the 12 that are known, not of the 20 that merged; the first week by its count");
  assert.match(html, /aria-label="First time right, by week: 1 of 1, 50%, 50%, 75%"/, "and so it is read out");
});

test("#1713 read in part, a count of none is not known, and only a count is called at least", () => {
  const html = textOf(outcomesHeld(outcomes({ noChange: 0 }, { short: true })));
  assert.match(html, /\? runs changed nothing/);
  assert.doesNotMatch(html, /0 of \d+ runs changed nothing|Each is at least this/);
  assert.match(html, /Counts are at least this\./);
  assert.match(textOf(outcomesMissing(outcomes({}, { short: true }))), /A count is at least what it says\. A share, a time and a cost are of the runs that were read\./);
  assert.doesNotMatch(textOf(outcomesMissing(outcomes())), /Not every run was read/);
  const none = textOf(outcomesHeld(outcomes({ firstPass: 0, mergedNoTouch: 0 }, { short: true })));
  assert.match(none, /\? first time right .*\? without you/);
  assert.match(textOf(outcomesHeld(outcomes({ firstPass: 0, mergedNoTouch: 0 }))), /0% of 24 first time right .*0 of 24 without you/, "read whole, none is a number");
  assert.match(textOf(outcomesHeld(outcomes({ noChange: 0 }))), /0 of 28 runs changed nothing/, "read whole, none is a number");
  for (const doubt of [{ costUnknown: 1 }, { costInDoubt: 2 }]) assert.match(textOf(outcomesHeld(outcomes(doubt))), /paid each, in part/);
  assert.doesNotMatch(textOf(outcomesHeld(outcomes())), /in part/);
  const failed = (totals, over) => /Merged with checks that failed after (none known|none|\S+ ?\S*)/.exec(textOf(outcomesRest(outcomes(totals, over))))?.[1];
  assert.equal(failed({ checksFailed: 0, afterUnknown: 0 }), "none");
  assert.equal(failed({ checksFailed: 0, afterUnknown: 2 }), "none known");
  assert.equal(failed({ checksFailed: 0, afterUnknown: 0 }, { short: true }), "none known");
});

test("#1713 what the numbers miss has its line in every state, and an old link lands on a panel that is drawn in each", () => {
  for (const state of ["ready", "off", "not-started", "unavailable"]) assert.match(String(outcomesRest(outcomes({}, { state }))), /href="#p-woc-missed"/, state);
  for (const id of ["p-wo-numbers", "p-wo-by", "p-wo-list", "p-wo-week", "p-wo-learn"]) assert.equal([OLD_PANEL_ANCHORS[id]].flat().at(-1), "p-woc-held", id);
  for (const state of ["off", "not-started", "unavailable"]) assert.notEqual(textOf(outcomesHeld(outcomes({}, { state }))), "", state);
});

// ---- Zero touch --------------------------------------------------------------------------------------------------------------------

const zero = (change = () => {}, over = {}) => { const raw = zeroTouchFixture(NOW); change(raw); return { role: "operator", readOnly: false, now: NOW, query: { days: 30 }, session: { name: "ops", role: "operator" }, data: { zeroTouch: raw }, ...over }; };

test("#1713 a question nobody grouped was not compared, so nothing is said of how often it came", () => {
  assert.match(textOf(zeroTouchAsk(zero((raw) => { raw.groups = []; raw.ungroupedRunIds = []; }))), /No question came up more than once that is not fixed\./);
  const loose = textOf(zeroTouchAsk(zero((raw) => { raw.groups = []; raw.ungroupedRunIds = ["gh-1", "gh-2"]; })));
  assert.match(loose, /2 questions are in no group yet, so whether one keeps coming is not known\./);
  assert.doesNotMatch(loose, /No question came up/);
  const part = textOf(zeroTouchAsk(zero((raw) => { raw.groups = []; raw.ungroupedRunIds = []; raw.grouping.state = "partial"; })));
  assert.match(part, /read in part, so whether one keeps coming is not known\./);
});

test("#1713 a group that is fixed never leads, however often it was asked", () => {
  const view = zero((raw) => { for (const g of raw.groups) { g.draft = null; if (g.name === "Test command") { g.status = "fixed"; g.count = 90; } } });
  assert.doesNotMatch(textOf(zeroTouchAsk(view)), /Test command/);
  assert.match(textOf(zeroTouchAsk(view)), /Rate limit scope/);
});

test("#1713 a draft nobody could read is said before one is offered for money", () => {
  const view = zero((raw) => { for (const g of raw.groups) g.draft = null; raw.grouping.draftsUnread = true; });
  assert.match(textOf(zeroTouchAsk(view)), /Whether pi drafted a fix for it could not be read, so look there before you ask for one\. .*Draft a fix/);
  assert.doesNotMatch(textOf(zeroTouchAsk(zero())), /could not be read/);
});

test("#1713 a fix that was undone is not one that is in use, and Undo says which one it takes back", () => {
  const undone = zero((raw) => { for (const f of raw.fixes) { f.undoneAt = NOW - 1000; f.undoneBy = "ops"; } });
  assert.match(textOf(zeroTouchFix(undone)), /No fix is in use: each one was undone\./);
  const none = zero((raw) => { raw.fixes = []; });
  assert.match(textOf(zeroTouchFix(none)), /No fix is made yet\./);
  const first = zero((raw) => { raw.fixes = raw.fixes.filter((f) => f.kind === "instructions"); });
  assert.match(textOf(zeroTouchFix(first)), /Undo the last one/);
  const older = zero((raw) => { raw.fixes = raw.fixes.filter((f) => !f.id.endsWith("3")); });
  assert.match(textOf(zeroTouchFix(older)), /Undo the last instruction .*It takes back the line for “Package manager”\./, "a change of the settings is newer, and has no Undo here");
});

test("#1713 no action of a person is said only over days that are counted whole", () => {
  const idle = (change) => textOf(zeroTouchWhy(zero((raw) => { raw.causes = Array.isArray(raw.causes) ? raw.causes.map((c) => ({ ...c, count: 0 })) : Object.fromEntries(Object.keys(raw.causes).map((k) => [k, 0])); change(raw); })));
  assert.match(idle(() => {}), /No run needed a person\./);
  assert.doesNotMatch(idle((raw) => { raw.coverage.partial = true; }), /No run needed a person/);
  assert.match(idle((raw) => { raw.coverage = { ...raw.coverage, partial: true, reasons: ["touch-pending"] }; raw.waiting = { touches: 3, fixes: 0, refused: 0 }; }), /None is counted yet: 3 actions wait to be settled\./);
  assert.match(idle((raw) => { raw.totals.runs = 0; }), /No workload runs ended in the covered interval\./);
  const waits = zero((raw) => { raw.coverage = { ...raw.coverage, partial: true, reasons: ["touch-pending"] }; raw.waiting = { touches: 3, fixes: 0, refused: 0 }; });
  assert.match(textOf(zeroTouchScore(waits)), /3 actions are not counted yet\./);
  assert.doesNotMatch(textOf(zeroTouchScore(zero())), /not counted yet/);
});

// ---- Kept pages, and one of them ---------------------------------------------------------------------------------------------------

const many = (n, over = () => ({})) => Array.from({ length: n }, (_, i) => ({ ...KEPT_WHOLE.entries.find((e) => typeof e.run === "string"), run: `gh-k${i}`, name: `f${i}.html`, type: "text/plain", size: 100, ...over(i) }));
const grid = (page) => /<section id="p-wklc-grid"[^>]*>([^]*?)<\/section>/.exec(page)[1];
const table = (page) => /<section id="p-wklc-xtable"[^>]*>([^]*?)<\/section>/.exec(page)[1];

test("#1713 a small picture is made of a file of 2 MB at most", async () => {
  const drawn = async (size) => grid(await drawKept({ kept: { ...KEPT_WHOLE, entries: many(1, () => ({ size })) } }));
  assert.match(await drawn(KEPT_PICTURE_MAX_BYTES), /<iframe[^>]*sandbox=""/);
  for (const size of [KEPT_PICTURE_MAX_BYTES + 1, 0]) assert.doesNotMatch(await drawn(size), /<iframe|<img/, String(size));
});

test("#1713 past the first files a line opens the same choice as a table, and a count says so where more is behind it", async () => {
  const entries = many(KEPT_FIRST + 3, (i) => (i < 2 ? { name: `p${i}.png`, type: "image/png" } : {}));
  const page = await drawKept({ kept: { ...KEPT_WHOLE, entries } });
  assert.match(textOf(grid(page)), /All 15 Pages 13 Pictures 2/);
  assert.match(textOf(grid(page)), /3 more/);
  assert.doesNotMatch(textOf(grid(await drawKept({ kept: { ...KEPT_WHOLE, entries: many(KEPT_FIRST) } }))), /\d more/);
  const pictures = await drawKept({ query: "show=pictures", kept: { ...KEPT_WHOLE, entries } });
  assert.equal((grid(pictures).match(/<li>/g) ?? []).length, 2);
  assert.equal((table(pictures).match(/<tbody>[^]*<\/tbody>/)[0].match(/<tr/g) ?? []).length, 2, "the table holds what the page was narrowed to");
  assert.match(textOf(table(pictures)), /2 of 15 files on this page/);
  const next = { at: entries[14].at, run: "gh-k14", name: "f14.html" };
  const more = await drawKept({ query: "show=pages", kept: { ...KEPT_WHOLE, entries, next } });
  assert.match(textOf(grid(more)), /All 15\+ Pages 13\+ Pictures 2\+/);
  assert.match(table(more), /href="[^"]*show=pages[^"]*before=|href="[^"]*before=[^"]*show=pages/, "Older keeps the choice");
});

test("#1713 the line under a kept file expects a page by its name, and says of any other text what happens if it holds one", () => {
  const on = { renderHtml: true, scripts: true };
  assert.match(textOf(artifactStrip(on, { page: true })), /^Sealed: its buttons only ask, and you confirm\.$/);
  assert.equal(textOf(artifactStrip(on, { page: false })), "It is shown as its text. If it holds a page, it is sealed and its buttons only ask.");
  assert.equal(textOf(artifactStrip({ renderHtml: true }, { page: false })), "It is shown as its text. If it holds a page, it is sealed, and drawn without its scripts.");
  assert.equal(textOf(artifactStrip({}, { page: false })), "It is shown as its text.");
  const drawn = (name) => textOf(artifactPanel({ role: "operator", readOnly: false, now: NOW, session: { name: "ops", role: "operator" }, query: { id: "gh-1", name }, data: { artifactSettings: on, artifactEntry: { state: "kept", name, type: "text/plain", size: 9, at: NOW, host: "mini1", self: true } } }));
  assert.match(drawn("plan.HTML"), /Sealed: its buttons only ask/);
  assert.match(drawn("notes.txt"), /It is shown as its text\. If it holds a page/);
});

test("#1713 a project narrows the files, the last page's counts are of that page alone, and Newest keeps the choice", async () => {
  const project = { show: "project=web" };
  const all = await drawKept();
  const mine = await drawKept({ query: project.show });
  const files = (page) => (table(page).match(/<tbody>[^]*<\/tbody>/)?.[0].match(/<tr/g) ?? []).length;
  assert.ok(files(all) > 0);
  assert.ok(files(mine) < files(all), "the others are not on it");
  const last = await drawKept({ query: `show=pages&before=${NOW - 6 * 60_000}&id=gh-k0&name=f0.html`, kept: { ...KEPT_WHOLE, entries: many(3), next: null } });
  assert.match(textOf(grid(last)), /All 3\+ /, "files stand before it");
  assert.match(table(last), /href="[^"]*show=pages[^"]*#p-wklc-xtable"[^>]*>(?:<svg[^]*?<\/svg>)?\s*Newest/);
});

// ---- Sandboxes ---------------------------------------------------------------------------------------------------------------------

const sandboxes = (data, query = {}) => ({ role: "operator", readOnly: false, now: NOW, query, session: { name: "ops", role: "operator" }, data: { sandboxes: data } });

test("#1713 a workspace that was opened says that nothing could be read, since it stands alone on its page", () => {
  assert.match(textOf(sandboxOne(sandboxes(undefined, { id: "gh-9575" }))), /^gh-9575 Close .*(?:could not be read|unavailable|not known)/i);
  assert.match(textOf(sandboxOne(sandboxes(undefined, { request: `sb-${"c".repeat(32)}` }))), /^The sandbox you asked for Close ./);
  assert.equal(sandboxOne(sandboxes(undefined)), null, "nothing was opened");
  assert.match(textOf(sandboxOne(sandboxes(sandboxFixture(NOW), { request: `sb-${"c".repeat(32)}` }))), /does not say on which machine it was asked for/);
});

test("#1713 nothing is kept is said only where every machine was read whole", () => {
  const empty = (over) => { const data = sandboxFixture(NOW); data.hosts = data.hosts.map((h, i) => ({ ...h, rows: [], ...(i === 0 ? over : {}) })); return textOf(sandboxKept(sandboxes(data))); };
  assert.match(empty({}), /Nothing is kept\./);
  for (const over of [{ unreadable: true }, { stale: true }, { more: 2 }]) {
    assert.match(empty(over), /Nothing that was read is kept\./, JSON.stringify(over));
    assert.match(empty(over), /What mini1 keeps is not known in full\./);
  }
});

test("#1713 more workspaces than the page draws are a line, and two machines with one id are told apart by the machine", () => {
  const data = sandboxFixture(NOW);
  const row = data.hosts[0].rows[0];
  data.hosts[0].rows = Array.from({ length: 9 }, (_, i) => ({ ...row, id: `gh-s${i}` }));
  const kept = String(sandboxKept(sandboxes(data)));
  const drawn = (kept.match(/<li/g) ?? []).length;
  assert.ok(drawn < 9 + data.hosts[1].rows.length);
  assert.match(textOf(kept), new RegExp(`${9 + data.hosts[1].rows.length - drawn} more`));
  const twice = sandboxFixture(NOW);
  twice.hosts[1].rows = [{ ...twice.hosts[0].rows[0], v: "podman" }];
  const id = twice.hosts[0].rows[0].id;
  assert.match(textOf(sandboxOne(sandboxes(twice, { id }))), /More than one host keeps a workspace of this id\..*On mini1.*On build3/);
  assert.match(textOf(sandboxOne(sandboxes(twice, { id, host: "build3" }))), new RegExp(`^${id} on build3`));
});

// ---- Runs --------------------------------------------------------------------------------------------------------------------------

const runsView = ({ role = "operator", runs = [], snapshot = null, query = {} } = {}) => ({ page: "runs", role, readOnly: false, query: { filter: {}, before: null, ...query }, env: {}, now: NOW, pages: null, data: { subscriptions: [], snapshot, runsPage: { runs, next: null, mirror: "ok", truncated: false, examined: runs.length } } });
const iso = (ms) => new Date(ms).toISOString();
const ranOf = (over = {}) => ({ jobId: "gh-1", kind: "github", target: "acme/web#1", host: "mini1", outcome: "completed", reason: null, queuedAt: iso(NOW - 30 * 60_000), startedAt: iso(NOW - 28 * 60_000), endedAt: iso(NOW - 10 * 60_000), ...over });
const linesOf = (html) => [...String(html).matchAll(/<span class="rn-t">([^]*?)<\/span><span class="rn-c">([^]*?)<\/span>/g)].map((m) => ({ title: textOf(m[1]), cost: textOf(m[2]) }));

test("#1713 nothing spent is said of a run refused before it started, and of no run that worked", () => {
  const cost = (over) => linesOf(runsList(runsView({ runs: [ranOf(over)] })))[0].cost;
  assert.equal(cost({ outcome: "policy", reason: "egress-proxy-missing", budgetReserved: false, startedAt: iso(NOW - 10 * 60_000 - 500), exitCode: null }), "nothing spent");
  assert.match(cost({ outcome: "policy", reason: "cost-cap", exitCode: 78, turns: 9 }), /^18m, not metered/);
  assert.doesNotMatch(cost({ outcome: "policy", reason: "egress-proxy-missing", budgetReserved: false, exitCode: null, tokens: { metered: true, cost: 0.4, input: 10, output: 10 } }), /nothing spent/);
});

test("#1713 the runs at work are a few lines and a way to the others, and only a fault with a line of its own takes its runs off the list", () => {
  const active = Array.from({ length: RUNS_NOW_FIRST + 3 }, (_, i) => ({ jobId: `gh-a${i}`, target: `acme/web#${i}`, host: "mini1", kind: "github", startedAt: NOW - 60_000 }));
  const html = String(runsList(runsView({ snapshot: { active, waiting: [] }, runs: Array.from({ length: RUNS_FIRST + 5 }, (_, i) => ranOf({ jobId: `gh-e${i}` })) })));
  assert.equal(linesOf(html).filter((l) => l.cost === "at work").length, RUNS_NOW_FIRST);
  assert.match(html, /href="\/[^"]*#p-wjc-active">3 more at work</);
  assert.equal(linesOf(html).length, RUNS_NOW_FIRST + RUNS_FIRST);
  assert.doesNotMatch(String(runsList(runsView({ snapshot: { active: active.slice(0, 2), waiting: [] } }))), /more at work/);
  const faults = Array.from({ length: 5 }, (_, i) => faultOf({ id: `${i}`.repeat(16), runs: [{ run: `gh-f${i}`, at: NOW - 60_000 }] }));
  const drawn = String(runsList(runsView({ snapshot: faultSnapshot({ faults }), runs: faults.map((_, i) => ranOf({ jobId: `gh-f${i}`, outcome: "failed", reason: "container-infra-exit" })) })));
  const kept = [...drawn.matchAll(/href="\/run\?id=gh-f(\d)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(kept, [3, 4], "the first three faults stand for their runs");
  assert.match(drawn, /href="\/parked">2 more faults</, "and the rest are counted, with a way to them");
});

test("#1713 the runs that wait for an answer and those at work are counted apart, and each keeps lines of its own", () => {
  const now = (waits, works, query = {}) => {
    const active = [...Array.from({ length: works }, (_, i) => ({ jobId: `gh-a${i}`, project: "web", target: `acme/web#${i}`, host: "mini1", kind: "github", startedAt: NOW - 60_000 })), ...Array.from({ length: waits }, (_, i) => ({ jobId: `gh-w${i}`, project: "web", target: `acme/web#9${i}`, host: "mini1", kind: "github", startedAt: NOW - 60_000 }))];
    const hostBudgets = [{ host: "mini1", jobs: Array.from({ length: waits }, (_, i) => ({ id: `gh-w${i}`, w: true })) }];
    const html = String(runsList(runsView({ snapshot: { active, waiting: [], hostBudgets }, query })));
    return [linesOf(html).filter((l) => l.cost === "at work").length, linesOf(html).filter((l) => l.cost === "").length, /#p-wjc-active">([^<]*)</.exec(html)?.[1] ?? null];
  };
  assert.deepEqual(now(7, 2), [2, 4, "3 more wait for an answer"]);
  assert.deepEqual(now(8, 0), [0, 6, "2 more wait for an answer"]);
  assert.deepEqual(now(5, 5), [3, 3, "2 more at work, 2 more wait for an answer"]);
  assert.deepEqual(now(1, 5), [5, 1, null]);
  assert.deepEqual(now(1, 6), [5, 1, "1 more at work"]);
  assert.deepEqual(now(7, 0, { filter: { project: "web" } }), [0, 6, "1 more waits for an answer, beside those of every project"]);
});

// ---- a run --------------------------------------------------------------------------------------------------------------------------

const spent = (over) => { const { bar, line } = costSoFar({ ...SPENT, ...over }); return { bar: bar === null ? null : textOf(bar), line: line === null ? null : `${line.title}: ${line.small}` }; };

test("#1713 a run's cap holds what is billed, so only that has a bar against it, and an amount nobody knows is never none", () => {
  assert.deepEqual(spent({}), { bar: "Cost $0.42 / $5.00", line: null });
  assert.deepEqual(spent({ atLeast: true }), { bar: "Cost ≥$0.42 / $5.00", line: null });
  assert.deepEqual(spent({ billedMicros: 0, planMicros: 4_900_000 }), { bar: null, line: "At list price, on a plan: $4.90, nothing billed" });
  assert.deepEqual(spent({ billedMicros: 0, planMicros: 4_900_000, atLeast: true, planAtLeast: true }), { bar: null, line: "At list price, on a plan: ≥$4.90, what was billed is not known" });
  assert.deepEqual(spent({ planMicros: 9_000_000 }), { bar: "Cost $0.42 / $5.00", line: "At list price, on a plan: $9.00" });
  assert.deepEqual(spent({ billedMicros: 0, planAtLeast: true }), { bar: null, line: "At list price, on a plan: price not known, nothing billed" });
  assert.deepEqual(spent({ billedMicros: 0 }), { bar: "Cost $0.00 / $5.00", line: null });
  assert.deepEqual(spent({ credit: true }), { bar: "Cost of its plan's credit $0.42 / $5.00", line: null });
});

test("#1713 a run on its second try says which try each number is of", async () => {
  for (const name of ["working-again", "recovering"]) {
    const use = textOf((await endedPanels(LIVE_WORLDS[name]()))["p-wrlc-use"]);
    const at = use.indexOf("The try before this one:");
    assert.ok(at > 0, name);
    assert.ok(use.indexOf("paid") > at && use.indexOf("Turns") < at && use.indexOf("Tool calls") < at, `${name}: ${use}`);
  }
  assert.doesNotMatch(textOf((await endedPanels(atWork()))["p-wrlc-use"]), /The try before/);
  // No word of the later try yet, or none that could be read: its numbers are not known, and the earlier one's stand under that one's name alone.
  for (const [progress, said] of [[null, /How far this try is, is not known\./], [{ unreachable: true }, /progress could not be read/]]) {
    const world = LIVE_WORLDS["working-again"]();
    const p = await endedPanels({ ...world, fleet: { ...world.fleet, progress: async () => progress } });
    const use = textOf(p["p-wrlc-use"]);
    assert.match(use, /What this try used until now is not known\. The try before this one: .*paid/);
    assert.doesNotMatch(use, /Turns|Tool calls/);
    assert.match(textOf(p["p-wrlc-now"]), said);
    assert.doesNotMatch(p["p-wrlc-now"], /class="sp"/, "the earlier try's steps are not this one's");
  }
});

test("#1713 the limit of the turns is that of the try whose turns they are", async () => {
  const world = LIVE_WORLDS["working-again"]();
  const use = async (activeRun) => textOf((await endedPanels({ ...world, ...activeRun }))["p-wrlc-use"]);
  assert.match(await use({}), /Turns \d+ \/ \d+/);
  assert.match(textOf((await endedPanels(LIVE_WORLDS.recovering()))["p-wrlc-use"]), /Turns \d+ (?!\/)/, "the recovery's own limit is not on this page, so the lost try's is not drawn for it");
});

const did = async (over, more = {}) => (await endedPanels({ record: endedRecord(over), ...more }))["p-wrnc-did"];
const STEPS = endedRecord().skillSteps;

test("#1713 a step whose time is not known says so, and no bar stands where its place is not known", async () => {
  assert.equal([...(await did({})).matchAll(/class="way-b"/g)].length, 5);
  const gap = await did({ skillSteps: { ...STEPS, took: [120_000, null, 300_000, null, 110_000] } });
  assert.doesNotMatch(gap, /class="way-b"/);
  assert.equal([...gap.matchAll(/<b class="mn">not known<\/b>/g)].length, 2);
  const last = await did({ outcome: "failed", reason: "non-zero-exit", skillSteps: { ...STEPS, reached: [0, 1, 2], last: 2, took: [120_000, 240_000, null, null, null] } });
  assert.equal([...last.matchAll(/class="way-b"/g)].length, 2, "the ones before the last one have their place");
  assert.equal([...last.matchAll(/not reached/g)].length, 2);
  assert.match(textOf(last), /the last one it said/);
  // A note of pi stands where the state's word did, so the mark says the state.
  const noted = await did({ outcome: "failed", reason: "non-zero-exit", skillSteps: { ...STEPS, reached: [0, 1, 2], last: 2, took: [120_000, 240_000, null, null, null] } }, { fleet: { progress: async () => liveProgress({ startedAt: Date.parse(endedRecord().startedAt), ended: true, outcome: "failed", running: [], stepNotes: [{ step: 2, note: "changing sort" }] }) } });
  assert.match(noted, /<span class="sr">the last one it said<\/span><\/i><span><b>[^<]*<\/b><small>changing sort/);
});

test("#1713 each step and phase has its state in words, and only a run that completed has done the last phase it reached", async () => {
  const phases = async (outcome) => did({ outcome, reason: outcome === "failed" ? "non-zero-exit" : null, skillSteps: null }, { fleet: { progress: async () => liveProgress({ startedAt: Date.parse(endedRecord().startedAt), ended: true, outcome, running: [], skillSteps: null, phases: ["Look", "Change", "Check"], phase: { index: 1, done: null, total: null } }) } });
  const failed = await phases("failed"), done = await phases("completed");
  for (const html of [failed, done]) assert.equal([...html.matchAll(/<li>/g)].length, 3, "the three phases are drawn");
  assert.deepEqual([[...failed.matchAll(/<span class="sr">done<\/span>/g)].length, /Change<\/b><small>the last one it said/.test(failed), /Check<\/b><small>not reached/.test(failed)], [1, true, true]);
  assert.equal([...done.matchAll(/<span class="sr">done<\/span>/g)].length, 2);
  assert.equal([...(await did({})).matchAll(/<span class="sr">done<\/span>/g)].length, 5);
});

test("#1713 pi's notes with the steps are an operator's", async () => {
  const world = { record: endedRecord(), fleet: { progress: async () => liveProgress({ startedAt: Date.parse(endedRecord().startedAt), ended: true, outcome: "completed", running: [], stepNotes: [{ step: 1, note: "seen in Firefox alone" }] }) } };
  assert.match((await endedPanels(world))["p-wrnc-did"], /seen in Firefox alone/);
  const viewer = await drawEnded({ ...world, role: "viewer" });
  assert.match(viewer, /What pi did/);
  assert.doesNotMatch(viewer, /seen in Firefox alone/);
});

test("#1713 plan use is not called billed, and an amount that is not whole says at least", async () => {
  const took = async (over) => textOf((await endedPanels({ record: endedRecord(over) }))["p-wrnc-cost"]);
  const whole = await took({});
  assert.doesNotMatch(whole, /at least \$/);
  assert.match(whole, /\$0\.71 paid/);
  assert.match(await took({ tokens: { ...endedRecord().tokens, metered: false } }), /at least \$0\.71 paid/);
  // A subscription's calls are worth something at list price, and nothing of it is paid.
  const plan = await took({ notionalProviders: ["anthropic"], tokens: { ...endedRecord().tokens, costNotional: 0.71 } });
  assert.match(plan, /\$0\.00 paid \$0\.71 at list price/);
});

test("#1713 The rest of it calls Run again offered where it is, and only the Fork missing", async () => {
  const rest = async (world, over = {}) => textOf((await endedPanels({ ...world, ...over }))["p-wrnc-rest"]);
  assert.match(await rest({ record: endedRecord() }), /Run again and why it has no Fork/);
  assert.match(await rest({ record: endedRecord() }, { readOnly: true }), /Run again and Fork not offered, and why/);
});

// ---- the live page: what the script adds up --------------------------------------------------------------------------------------------

const entry = (n, over) => ({ html: String(transcriptEntryHtml({ id: `${n}-0`, ts: NOW, truncated: false, error: false, ...over })), id: `${n}-0` });
const token = (n) => String(n).padStart(16, "0");
const call = (n, tool, args, over = {}) => entry(n, { kind: "tool-call", tool, call: token(n), text: JSON.stringify(args), line: args?.path, ...over });
async function live(first = { kind: "note", text: SESSION_STARTED }) {
  const w = runConsoleScript(CONSOLE_SCRIPT, await drawEnded(atWork()), { url: "/runs/gh-8d14" });
  const send = (e) => w.streams[0].emit("entry", { html: e.html }, e.id);
  w.streams[0].emit("open");
  if (first !== null) send(entry(1, first));
  return { w, send, box: w.document.querySelector("[data-made]"), said: () => textOf(w.document.querySelector("[data-made-said]").textContent) };
}

test("#1713 Changed so far adds up the edits that did not fail, says what is not known, and leaves its lines alone until there is a newer change", async () => {
  const { send, box, said } = await live();
  assert.equal(box.hidden, true, "nothing is changed yet");
  send(call(2, "write", { path: "a.md", content: "one\ntwo\nthree" }));
  assert.equal(said(), "1 file, 3 lines added, taken out not known");
  send(call(3, "edit", { path: "b.md", edits: [{ oldText: "x\ny", newText: "z" }] }));
  assert.equal(said(), "2 files, 4 lines added, at least 2 taken out");
  const drawn = box.querySelector("[data-made-diff]").firstChild;
  assert.match(textOf(drawn.textContent), /b\.md/);
  send(entry(4, { kind: "assistant", text: "Done with that." }));
  assert.equal(box.querySelector("[data-made-diff]").firstChild, drawn, "the reader's place in it is kept");
  // One whose result says it failed changed nothing.
  send(call(5, "edit", { path: "c.md", edits: [{ oldText: "p", newText: "q" }] }));
  assert.match(said(), /^3 files, 5 lines added/);
  send(entry(6, { kind: "tool-result", tool: "edit", call: token(5), error: true, text: "no match" }));
  assert.equal(said(), "2 files, 4 lines added, at least 2 taken out");
  // A line that was left out may have been an edit.
  send(entry(7, { kind: "skipped" }));
  assert.equal(said(), "at least 2 files, 4 lines added, 2 taken out");
  // A session file written again publishes the same calls again.
  send(entry(8, { kind: "reset" }));
  assert.equal(box.hidden, true);
  send(call(9, "edit", { path: "b.md", edits: [{ oldText: "x\ny", newText: "z" }] }));
  assert.equal(said(), "1 file, 1 line added, 2 taken out");
});

test("#1713 a stream that no longer starts at the run's start says at least", async () => {
  // The oldest entry left can be a person's message on the way, or a note: neither is the start.
  for (const first of [{ kind: "assistant", text: "I go on." }, { kind: "user", text: "Also the docs" }, { kind: "note", text: "thinking level: high" }]) {
    const { send, said } = await live(first);
    send(call(2, "edit", { path: "b.md", edits: [{ oldText: "x", newText: "z" }] }));
    assert.equal(said(), "at least 1 file, 1 line added, 1 taken out", first.kind);
  }
  const cut = await live();
  cut.send(call(2, "edit", null, { text: '{"path":"b.md","edits":[{"oldText":"x', line: "b.md", truncated: true }));
  assert.equal(cut.said(), "at least 1 file, 0 lines added, taken out not known");
});

test("#1713 Changed so far is of this try alone: a try before it on the open page and a run before it in the session are left out", async () => {
  const { send, said } = await live();
  const edit = (n, over) => call(n, "edit", { path: "b.md", edits: [{ oldText: "x", newText: "z\nz" }] }, over);
  send(edit(2));
  send(entry(3, { kind: "note", text: SESSION_STARTED }));
  send(edit(4));
  assert.equal(said(), "1 file, 2 lines added, 1 taken out");
  const resumed = await live();
  resumed.send(edit(2, { prior: "1" }));
  assert.equal(resumed.box.hidden, true, "nothing of this run yet");
  resumed.send(edit(3));
  assert.equal(resumed.said(), "1 file, 2 lines added, 1 taken out");
  // A recovered run that went on from a session: an edit of before may be its own.
  const either = await live();
  either.send(edit(2, { prior: "?" }));
  either.send(edit(3));
  assert.equal(either.said(), "at least 1 file, 2 lines added, 1 taken out");
});

test("#1713 the console reads a call's prior as the worker writes it, and nothing else as that", async () => {
  const { readTranscriptSince } = await import("../src/read-model.mjs");
  const rows = [["1-0", ["kind", "tool-call", "tool", "edit", "prior", "1"]], ["2-0", ["kind", "tool-call", "tool", "edit", "prior", "?"]], ["3-0", ["kind", "tool-call", "tool", "edit", "prior", "x"]], ["4-0", ["kind", "user", "text", "a", "prior", "1"]], ["5-0", ["kind", "tool-call", "tool", "edit"]]];
  const { entries } = await readTranscriptSince({ xrange: async () => rows, xrevrange: async () => rows.slice(-1) }, "gh-1");
  assert.deepEqual(entries.map((e) => e.prior), ["1", "?", undefined, undefined, undefined]);
  assert.deepEqual(entries.map((e) => / data-prior="([^"]*)"/.exec(String(transcriptEntryHtml(e)))?.[1]), ["1", "?", undefined, undefined, undefined]);
});

test("#1713 Hold leaves the transcript where it is as entries come, and Follow goes on with the newest", async () => {
  const { w, send } = await live();
  const box = w.document.querySelector("[data-transcript]");
  box.scrollHeight = 2000; box.clientHeight = 400; box.scrollTop = 1600;
  const press = (value) => w.document.querySelector(`[data-transcript-hold="${value}"]`).click();
  press("1");
  send(entry(2, { kind: "assistant", text: "a" }));
  assert.equal(box.scrollTop, 1600);
  press("0");
  assert.equal(box.scrollTop, 2000);
});

test("#1713 a filter of the transcript ends when it goes back to In short, which has no buttons for it", async () => {
  const { w, send } = await live();
  send(call(2, "read", { path: "a.md" }));
  w.hash("#transcript");
  w.document.querySelector('[data-transcript-filter="messages"]').click();
  const read = w.document.querySelector('[data-transcript] [data-kind="tool-call"]');
  assert.equal(read.hidden, true);
  w.hash("#p-wrl-state");
  assert.equal(read.hidden, false);
  assert.equal(w.document.querySelector('[data-transcript-filter="all"]').getAttribute("aria-pressed"), "true");
});

// ---- the rules of the styles that nothing else holds ------------------------------------------------------------------------------------

test("#1713 no button of a run's page stands in a part that nothing in sight leads to, whatever of the run could not be read", () => {
  const dir = new URL("./fixtures/console/panels/", import.meta.url), files = readdirSync(dir).filter((f) => /^run-.*\.html$/.test(f));
  let looked = 0;
  for (const file of files) {
    const [seen, hidden] = readFileSync(new URL(file, dir), "utf8").split('<div class="rg-part">');
    if (hidden === undefined) continue;
    const named = [...seen.matchAll(/href="[^"#]*#([^"]+)"/g)].map((x) => x[1]);
    for (const [, id, body] of hidden.matchAll(/<section[^>]*id="([^"]+)" data-panel>([^]*?)<\/section>/g)) {
      if (!body.includes("data-action=")) continue;
      looked += 1;
      assert.ok(named.some((to) => to === id || body.includes(`id="${to}"`)), `${file}: ${id} holds a button and no line in sight opens it`);
    }
  }
  assert.ok(looked > 20, `the stored pages hold such parts (${looked})`);
});

test("#1713 the styles keep a half typed message in sight, open a named part, and give the Outcomes drawing its columns and words", () => {
  // The box of an ended run is hidden, but not while its message form is held (script.mjs hold puts `.held` first in the panel).
  assert.match(RUN_CSS, /\.run-did:has\(\[data-tx-over\]\):not\(:has\(#transcript:target\), :has\(> #p-chat > \.held\)\) \{ display: none; \}/);
  assert.match(RUN_CSS, /\.run-main:has\(\[data-tx-over\]\):not\(:has\(#p-chat > \.held\)\) \{ order: 1; \}/);
  // In short is the transcript's own: a failed call kept with the run stands beside it, and keeps its width.
  assert.doesNotMatch(RUN_CSS, /:not\(:has\(#transcript:target\)\) \.tx/);
  assert.match(RUNS_CSS, /\.rg-part > section:not\(:target\):not\(:has\(:target\)\):not\(\[data-part-open\]\) \{ display: none; \}/);
  assert.match(RUNS_CSS, /\.ices li > div \{ display: grid; grid-template-columns: repeat\(48, minmax\(0, 1fr\)\)/);
  assert.match(RUNS_CSS, /\.ices \.ice span \{ display: inline; \} \.ices \.ice\.ice--s span \{ display: none; \}/);
  assert.match(RUNS_CSS, /@media \(max-width: 760px\) \{ \.ices \.ice:not\(\.ice--merged, \.ice--all\) span, \.ices \.ice--m span \{ display: none; \}/);
  assert.match(RUNS_CSS, /\.ice-k \.ice-w \{ display: none; \} @media \(max-width: 760px\) \{ \.ice-k \.ice-w \{ display: inline-flex; \}/);
});

test("#1713 a word both rows of the drawing need is in the key where the narrower of the two has no room for it", () => {
  const html = String(outcomesHeld(outcomes({ ...NONE, pullRequests: 32, merged: 20, stable: 17, afterUnknown: 3 })));
  assert.equal([...html.matchAll(/<i class="ice--unknown"><\/i>not known/g)].length, 1);
  assert.match(html, /<span><i class="ice--unknown"><\/i>not known/);
});

test("#1734 a run that was cut short and went on says it once, with how long its machine was away while that is known, and what was paid before and after", async () => {
  const took = async (over, role = "operator") => { const html = await drawEnded({ role, ...cutShort(over) }); return textOf(/<section id="p-wrnc-took"[^]*?<\/section>/.exec(html)?.[0] ?? /What it took[^]*?<\/section>/.exec(html)[0]); };
  assert.match(await took(), /It was cut short once ?, and went on from what was kept\. build3 was away for 42 minutes\. \$0\.31 was paid until then, and \$0\.71 after\./);
  assert.match(await took({ back: null }), /went on from what was kept\. \$0\.31 was paid/);
  assert.match(await took({ before: { tokens: null, usage: null } }), /What it cost until then was not metered\./);
  const viewer = await took({}, "viewer");
  assert.match(viewer, /It was cut short once/);
  assert.doesNotMatch(viewer, /\$|paid|metered/, "a viewer reads no money");
});
