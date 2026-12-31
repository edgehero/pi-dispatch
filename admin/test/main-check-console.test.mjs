/** Whether main works after a merge, on the console (issue #1581, the WorkAfterMergeCalm card): the read, its two buttons, and the words. */
import { planQuestionAnswer } from "../src/job-actions.mjs";
import assert from "node:assert/strict";
import { askOf } from "../src/console/preview-ask.mjs";
import { test } from "node:test";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { HELD_LOST_MS } from "../../worker/src/main-check-start.mjs";
import { branchMoved, freshMain, resultOf, testAsked, testBegan, testQueued } from "@edgehero/pi-dispatch/main-check";
import { mainHeldKey, mainStateKey } from "@edgehero/pi-dispatch/main-check-store";
import { agentReadProjection } from "../src/agent-read.mjs";
import { MAIN_HELD_LOST_MS, mainFacts, mainRowsFor, mainStandsWith, mainStepOf, mainTriggersOf, makeMainCheckService } from "../src/main-check-view.mjs";
import { ACTIONS, PAGE_ASKABLE_ACTIONS, actionNamed } from "../src/console/actions.mjs";
import { estimateReserve, readSettingsView } from "../src/read-model.mjs";
import { html } from "../src/console/html.mjs";
import { homeMainLine, mainAutomationCard, mainWay } from "../src/console/panels/main-check.mjs";
import { drawMain } from "./helpers/main-check-goldens.mjs";
import { makeStates } from "./helpers/main-check-states.mjs";
import { PAGES_NOW } from "./helpers/project-page-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.UTC(2026, 11, 26, 15, 0);
const MIN = 60_000;
const sha = (n) => n.toString(16).padStart(40, "0");
const PATHS = ["src/**"];
const TRIGGER = { index: 2, type: "after_merge", id: "works", forge: "github", repository: "acme/web", paths: PATHS, main: { proof: "skill", hold: true, fix: "pi:fix", status: false } };
const snapshot = (over = {}, rows = [TRIGGER]) => ({ triggers: { triggers: rows }, projects: { projects: [{ id: "shop", members: ["github:Acme/web", "github:acme/api"] }] }, active: [], waiting: { rows: [] }, ...over });
const rowOf = (over = {}) => ({ index: 2, id: "works", forge: "github", repo: "acme/web", main: { ...TRIGGER.main, ...over } });
const merge = (number, over = {}) => ({ number, title: `Change ${number}`, by: "sam", at: NOW - 60 * MIN + number, sha: sha(number), files: ["src/a.js"], ...over });

/** The state after a first look, and what its steps make of it. */
const seen = () => branchMoved(freshMain({ id: "works", kind: "github", repo: "acme/web" }), { branch: "main", tip: sha(1), at: NOW - 90 * MIN, files: null, paths: PATHS });
const merged = (s, tip, merges, files = ["src/a.js"]) => branchMoved(s, { branch: "main", tip: sha(tip), at: NOW - 50 * MIN, files, merges, paths: PATHS });
const tested = (s, what, over = {}) => resultOf({ ...s, want: null }, { sha: s.seen.sha, covers: s.merges.filter((m) => m.test === "waiting").map((m) => m.number), said: { result: what === null ? "passed" : "failed", what: what ?? [] }, runId: "main-works-1", at: NOW - 40 * MIN, ...over });
const FAILS = () => tested(merged(seen(), 3, [merge(3), merge(2)]), ["Paying with a saved card", "The basket"]);
const FIX = { ask: "a1", number: 77, branch: "pi/issue-77", jobId: "job-77", round: 1, at: NOW - 30 * MIN, heard: NOW - 40 * MIN };

const facts = (state, { held = [], main, words = true, trigger } = {}) => mainFacts({ state: "read", rows: [{ trigger: trigger ?? rowOf(main), state, held }] }, { words, now: NOW });
const text = (html) => (html === null ? null : String(html).replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").replace(/ ([,;.:)])/g, "$1").trim());
const viewOf = (mainChecks, { role = "operator", snap = snapshot(), readOnly = false } = {}) => ({ now: NOW, role, readOnly, actions: { canAct: role === "operator" && !readOnly }, query: { id: "shop" }, data: { snapshot: snap, mainChecks } });
/** Everything about one repository, as its automation's own page says it. */
const whole = (view) => mainAutomationCard(view, "works");
const cardText = (f, opts) => text(whole(viewOf(f, opts)));

test("the console waits as long for a merge that looks no more as the worker does", () => assert.equal(MAIN_HELD_LOST_MS, HELD_LOST_MS));

test("the triggers of the snapshot: only After a merge, and unread is not none", () => {
  assert.deepEqual(mainTriggersOf(snapshot({}, [{ type: "cron", id: "x", index: 0 }, TRIGGER])).map((t) => [t.index, t.id, t.repo, t.off]), [[2, "works", "acme/web", false]]);
  assert.equal(mainTriggersOf({ triggers: { invalid: "x" } }), null);
  assert.equal(mainTriggersOf(snapshot({}, [{ ...TRIGGER, off: true }]))[0].off, true);
});

test("no name of a test, no title and no person for a viewer or an agent; the same value read twice is the same", () => {
  const full = facts({ ...FAILS(), fix: FIX });
  assert.deepEqual([full.rows[0].failed.length, full.rows[0].merges[0].title, full.rows[0].merges[0].by], [2, "Change 3", "sam"]);
  const viewer = facts({ ...FAILS(), fix: FIX }, { words: false });
  assert.doesNotMatch(JSON.stringify(viewer), /saved card|Change 3|sam/);
  assert.equal(viewer.rows[0].tested.count, 2);
  assert.deepEqual(mainFacts(full), viewer, "an agent's copy of an operator's page loses them too");
  assert.deepEqual(mainFacts(viewer), viewer);
  assert.deepEqual(agentReadProjection({ mainChecks: full }).mainChecks, viewer);
  for (const damaged of [null, 7, { state: "read", rows: [null, 3, { word: "works!" }] }]) assert.doesNotThrow(() => mainFacts(damaged));
});

test("a state of another repository is none, and one nobody could read is not known", () => {
  assert.equal(facts({ ...FAILS(), repo: "acme/old" }).rows[0].word, "new");
  assert.equal(facts({ unread: true }).rows[0].word, "unread");
  assert.equal(facts(null).rows[0].word, "new");
  assert.match(cardText({ state: "unread", rows: [] }), /could not be read, so nothing here says that it does/);
});

test("the card: works with its commit and time, and each merge with what its test said", () => {
  let s = tested(merged(seen(), 3, [merge(3), merge(2)]), null);
  s = merged(s, 4, [merge(4, { files: ["docs/a.md"] })], ["docs/a.md"]);
  assert.match(cardText(facts(s)), /Works with 0000000, tested at .*#4 Change 4 Opened by sam, merged .*\. It changed no file the test looks at\. Works #3 Change 3/);
  s = testBegan(testQueued(merged(s, 5, [merge(5)]), { jobId: "main-works-5", sha: sha(5), at: NOW - 6 * MIN }), "main-works-5");
  assert.match(cardText(facts(s)), /Its test of 0000000 runs\. Testing #5/);
  // Its job says how long it runs; the state keeps only when it was asked for.
  assert.match(cardText(facts(s), { snap: snapshot({ active: [{ jobId: "main-works-5", startedAt: NOW - 2 * MIN }] }) }), /Its test of 0000000 runs for 2m\./);
  assert.match(cardText(facts(s), { snap: snapshot({ waiting: { rows: [{ jobId: "main-works-5" }] } }) }), /Its test waits in line\./, "one that a fault or a pause holds after it began");
  const waits = facts({ ...s, run: null, want: { sha: sha(5), at: NOW }, tries: 1, notBefore: NOW + 20 * MIN });
  assert.match(cardText(waits), /Its last test gave no answer\. It is tested again at /);
  assert.match(String(whole(viewOf(waits))), /data-action="main-test"/);
  const asked = facts({ ...s, run: null, want: { sha: sha(5), at: NOW }, notBefore: null });
  assert.doesNotMatch(String(whole(viewOf(asked))), /data-action="main-test"/);
  // One that landed since it began is not in it.
  const later = merged(s, 6, [merge(6)]);
  assert.match(cardText(facts(later)), /Not tested yet #6 .* Testing #5/);
  assert.match(String(whole(viewOf(facts(s)))), /data-action="main-test"/);
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) assert.doesNotMatch(String(whole(viewOf(facts(s), opts))), /data-action/);
  const viewer = cardText(facts(s, { words: false }), { role: "viewer" });
  assert.match(viewer, /Works with 0000000/);
  assert.doesNotMatch(viewer, /Change|sam/);
});

test("never tested, no answer, not looked at, off: none of them says that main works", () => {
  const said = [
    [null, {}, /worker has not looked at it yet/], [seen(), {}, /Not tested yet\. The next merge/], [{ ...merged(seen(), 3, [merge(3)]), want: null, tries: 1 }, {}, /gave no answer\. That says nothing of main/],
    [{ ...merged(seen(), 3, [merge(3)]), want: null, tries: 3 }, {}, /gave no answer and is not tried again.*Not known #3/], [FAILS(), { trigger: { ...rowOf(), off: true } }, /This automation is off/], [{ unread: true }, {}, /could not be read/],
  ];
  for (const [state, opts, words] of said) { const t = cardText(facts(state, opts)); assert.match(t, words); assert.doesNotMatch(t, /\bWorks with/); }
  // It works with one commit, and a test of a later one said nothing: both are said.
  const quiet = (tries) => cardText(facts({ ...merged(tested(merged(seen(), 3, [merge(3)]), null), 4, [merge(4)]), want: null, tries }));
  assert.match(quiet(1), /Works with 0000000.*The test of a later commit gave no answer, and it is tried again\./);
  assert.match(quiet(3), /Works with 0000000.*later commit gave no answer and is not tried again, so whether that one works is not known\. .*Not known #4/);
  assert.equal(mainWay(viewOf(facts(FAILS())), ["github:acme/api"], "shop"), null, "a project without one has no line");
  assert.equal(mainWay(viewOf(undefined), ["github:acme/web"], "shop"), null);
});

test("while main fails: since when, what it came in with, who fixes it, what waits and what goes on", () => {
  const held = [{ runId: "r1", number: 23, since: NOW - 9 * MIN, at: NOW - MIN }, { runId: "r2", number: 31, since: NOW - 5 * MIN, at: NOW - MIN }, { runId: "r3", number: 9, since: NOW - 90 * MIN, at: NOW - 30 * MIN }];
  const f = facts({ ...FAILS(), fix: FIX }, { held });
  const running = snapshot({ active: [{ jobId: "job-77", startedAt: NOW - 6 * MIN }] });
  const t = cardText(f, { snap: running });
  assert.match(t, /main fails since .* Paying with a saved card; The basket\. It came in with #3 or #2\./);
  // Its own fix, merged since and in a test that failed again, is no cause of it.
  const again = tested(merged(FAILS(), 5, [merge(5, { at: NOW - 20 * MIN })]), ["The basket"], { at: NOW - 10 * MIN });
  assert.equal(again.merges[0].test, "failed");
  assert.match(cardText(facts({ ...again, fix: { ...FIX, pullRequest: 5 } })), /It came in with #3 or #2\./);
  assert.match(t, /pi fixes it web#77 Running 6m, round 1 of 3\. One task, however often main is tested\./);
  assert.match(t, /Waits 2 merges: #23 and #31 .*They go on in this order once main works\. Let them go on/);
  assert.match(t, /Goes on Everything else/);
  assert.match(t, /Nothing here needs you\. You are asked only if its rounds do not fix it\./);
  assert.match(String(whole(viewOf(f, { snap: running }))), /href="\/tasks\/[^"]*77[^"]*"/);
  const viewer = cardText(facts({ ...FAILS(), fix: FIX }, { held, words: false }), { role: "viewer" });
  assert.match(viewer, /main fails since .* 2 things do not work\. It came in with/);
  assert.match(viewer, /Nothing here needs a person/);
  assert.doesNotMatch(viewer, /saved card|Let them go on/);
});

test("each place its fix can be in has its own words, and only a run at work says that nothing needs you", () => {
  const at = (fix, opts = {}) => cardText(facts({ ...FAILS(), ...(opts.state ?? {}), fix }, opts), opts);
  const cases = [
    [null, /pi fixes it A task to fix main It is being opened/, true], [{ ask: "a", round: 1, at: NOW }, /It is being opened/, true],
    [{ ask: "a", round: 1, at: NOW, why: "forge-refused" }, /No task yet .*forge-refused.*within an hour/, false], [{ ask: "a", round: 1, at: NOW, why: "no-answer", unsure: 1 }, /forge did not answer whether its task was opened/, false],
    [{ not: "no-project" }, /Nobody fixes it .*in no project/, false], [{ ...FIX, asked: "rounds" }, /Waits for you web#77 asks what should happen Its rounds did not fix it/, false],
    [{ ...FIX, left: "closed" }, /Nobody fixes it Its task was closed by a person/, false], [{ ...FIX, takeOut: { number: 3, pullRequest: 90 } }, /#90 takes #3 out again Merge it to undo that change/, false],
    [{ ...FIX, retest: "stopped" }, /Tested again web#77 A person asked for one more test/, true], [{ ...FIX, fault: { n: 1, reason: "job-image-missing" } }, /A fault stopped its last run \(job-image-missing\), which used no round/, true],
    [{ ...FIX, round: 4, more: 1, pullRequest: 88 }, /Round 4 of 4, #88 is its pull request/, true],
    // What an earlier round made is judged, and is no part of the round after it.
    [{ ...FIX, round: 2, pullRequest: 88, judged: 88 }, /Round 2 of 3\. /, true], [{ ...FIX, round: 2, pullRequest: 89, judged: 88 }, /Round 2 of 3, #89 is its pull request/, true],
  ];
  for (const [fix, words, quiet] of cases) { const t = at(fix); assert.match(t, words); assert.equal(/Nothing here needs you/.test(t), quiet, t); }
  assert.match(at(null, { main: { fix: null } }), /names nothing that fixes main, so a person does/);
  assert.match(at(FIX, { main: { hold: false } }), /Goes on Every merge Its automation holds no merge back/);
  assert.match(at(FIX, { state: { letGo: true } }), /A person let them\. They wait again after its next good test\. Hold them again/);
  assert.match(at({ ...FIX, statusLacks: 403 }, { main: { status: true }, state: { statusLacks: 403 } }), /lacks the right to write a commit status/);
});

test("the Overview has one line, which says how main stands and in how many repositories, and opens its page", () => {
  const api = { trigger: { ...rowOf(), index: 3, id: "api-works", repo: "acme/api" }, state: tested(merged({ ...seen(), repo: "acme/api" }, 3, [merge(3)]), null), held: [] };
  const f = mainFacts({ state: "read", rows: [api, { trigger: rowOf(), state: FAILS(), held: [] }] }, { now: NOW });
  const said = (got, members, over = {}) => { const w = mainWay(viewOf(got, over), members, "shop"); assert.equal(w.href, "/projects/shop/main"); return `${w.title}: ${text(html`${w.small}`)}`; };
  assert.equal(said(f, ["github:acme/web", "github:acme/api"]), "main: fails in 1 of 2 repositories");
  assert.match(said(f, ["github:acme/web"]), /^main: fails since /);
  assert.match(said(f, ["github:acme/api"]), /^main: works, tested at /);
  // Beside one that nothing tests, the line names what it speaks of.
  assert.match(said(f, ["github:acme/api", "github:acme/docs"]), /^main of acme\/api: works, tested at /);
  const asks = mainFacts({ state: "read", rows: [{ trigger: rowOf(), state: { ...FAILS(), fix: { ...FIX, asked: "rounds" } }, held: [] }] }, { now: NOW });
  assert.match(said(asks, ["github:acme/web"]), /, waits for you$/);
  assert.match(said(asks, ["github:acme/web"], { role: "viewer" }), /, waits for a person$/);
  const two = (state) => mainFacts({ state: "read", rows: [api, { trigger: rowOf(), held: [], ...state }] }, { now: NOW });
  assert.equal(said(two({ state: tested(merged(seen(), 3, [merge(3)]), null) }), ["github:acme/web", "github:acme/api"]), "main: works in all 2 repositories");
  // Not read, not tested and no answer are never drawn as working, and what nothing tests is not among "all".
  assert.equal(said(two({ state: tested(merged(seen(), 3, [merge(3)]), null) }), ["github:acme/web", "github:acme/api", "github:acme/docs"]), "main: works in the 2 repositories that are tested");
  assert.equal(said(two({ state: { ...merged(seen(), 3, [merge(3)]), want: null, tries: 3 } }), ["github:acme/web", "github:acme/api"]), "main: works in 1 of 2 repositories, not known for the other");
  const none = mainFacts({ state: "read", rows: [{ ...api, state: { ...seen(), repo: "acme/api" } }, { trigger: rowOf(), state: seen(), held: [] }] }, { now: NOW });
  assert.equal(said(none, ["github:acme/web", "github:acme/api"]), "main: not known for any of 2 repositories");
  const mixed = mainFacts({ state: "read", rows: [{ ...api, state: { unread: true } }, { trigger: rowOf(), state: FAILS(), held: [] }] }, { now: NOW });
  assert.equal(said(mixed, ["github:acme/web", "github:acme/api"]), "main: fails in 1 of 2 repositories, not known for 1");
  assert.equal(said(two({ state: { unread: true } }), ["github:acme/web", "github:acme/api"]), "main: not known for 1 of 2 repositories");
  assert.equal(said(two({ state: seen() }), ["github:acme/web", "github:acme/api"]), "main: works in 1 of 2 repositories, not known for the other");
  // One number for all that neither works nor fails, whatever the reason: a repository left out of the words would read as working.
  const NONE = { unread: { state: { unread: true } }, "no answer": { state: { ...merged(seen(), 3, [merge(3)]), want: null, tries: 3 } }, "never tested": { state: seen() }, off: { trigger: { ...rowOf(), off: true }, state: FAILS() } };
  const several = (...rows) => said(mainFacts({ state: "read", rows: rows.map((r, i) => ({ held: [], state: { ...r.state, repo: `acme/r${i}` }, trigger: { ...(r.trigger ?? rowOf()), index: i + 1, id: `t${i}`, repo: `acme/r${i}` } })) }, { now: NOW }), rows.map((_, i) => `github:acme/r${i}`));
  const WORKS = { state: tested(merged(seen(), 3, [merge(3)]), null) }, RED = { state: FAILS() };
  for (const [name, dark] of Object.entries(NONE)) {
    assert.equal(several(RED, dark), "main: fails in 1 of 2 repositories, not known for 1", name);
    assert.equal(several(RED, dark, WORKS), "main: fails in 1 of 3 repositories, not known for 1", name);
    assert.equal(several(RED, dark, NONE.unread), "main: fails in 1 of 3 repositories, not known for 2", name);
    assert.equal(several(dark, NONE.unread), "main: not known for any of 2 repositories", name);
    assert.equal(several(dark, NONE.unread, WORKS), "main: not known for 2 of 3 repositories", name);
  }
  assert.equal(said({ state: "unread", rows: [] }, ["github:acme/web"]), "main: could not be read");
  assert.deepEqual(mainRowsFor(f, ["github:ACME/api"]).map((r) => r.id), ["api-works"]);
  // One that is off beside one that is on, for the same repository: the one that is on speaks.
  const both = mainFacts({ state: "read", rows: [{ trigger: { ...rowOf(), index: 1, id: "old", off: true }, state: null, held: [] }, { trigger: rowOf(), state: FAILS(), held: [] }] }, { now: NOW });
  assert.match(said(both, ["github:acme/web"]), /^main: fails since /);
  assert.equal(mainStepOf(both, { repo: "github:acme/web", pr: { number: 3, state: "merged", closedAt: NOW } })?.state, "back");
  assert.deepEqual(mainRowsFor({ ...both, rows: both.rows.slice(0, 1) }, ["github:acme/web"]).map((r) => r.id), ["old"]);
});

test("Home has one line while main fails, and none while it works", () => {
  const line = (f, over = {}) => text(homeMainLine(f, { now: NOW, ...over }));
  assert.equal(line(facts({ ...FAILS(), fix: FIX })), "main of acme/web fails for 40m, pi fixes it");
  assert.equal(line(facts({ ...FAILS(), fix: { ...FIX, asked: "rounds" } }), { viewer: true }), "main of acme/web fails for 40m, it waits for a person");
  assert.equal(line(facts({ ...FAILS(), fix: { not: "no-project" } })), "main of acme/web fails for 40m, nobody fixes it");
  // As its card says it: a task that is being opened, one that could not be, a run that a fault stopped, and an automation that names no fix.
  assert.equal(line(facts(FAILS())), "main of acme/web fails for 40m, pi fixes it");
  assert.equal(line(facts({ ...FAILS(), fix: { ask: "a", round: 1, at: NOW, why: "forge-refused" } })), "main of acme/web fails for 40m, its task could not be opened yet");
  assert.equal(line(facts({ ...FAILS(), fix: { ...FIX, why: "job-image-missing" } })), "main of acme/web fails for 40m, pi fixes it");
  assert.equal(line(facts(FAILS(), { main: { fix: null } })), "main of acme/web fails for 40m, nobody fixes it");
  assert.equal(line(facts(tested(merged(seen(), 3, [merge(3)]), null))), null);
  assert.equal(line(facts(seen())), null);
  assert.equal(line(facts(FAILS(), { trigger: { ...rowOf(), off: true } })), null, "one that is off holds nothing and tests nothing");
  assert.equal(line(undefined), null);
  assert.match(line({ state: "unread", rows: [] }), /not read this time/);
  assert.match(line(facts({ unread: true })), /not known for 1 repository/);
  assert.match(String(homeMainLine(facts(FAILS()), { now: NOW, projectOf: () => "shop" })), /href="\/projects\/shop\/main\?of=works"/);
});

test("the sixth step of a task: what main says of its own merge, and none where nothing tests main", () => {
  const pr = (number, over = {}) => ({ number, state: "merged", closedAt: NOW - 60 * MIN, ...over });
  const at = (state, p, opts) => { const s = mainStepOf(facts(state, opts), { repo: "github:Acme/web", pr: p, now: NOW }); return s === null ? null : `${s.state}: ${s.text}`; };
  const works = tested(merged(seen(), 3, [merge(3), merge(2, { files: ["docs/a.md"] })]), null);
  assert.deepEqual([at(works, pr(3)), at(works, pr(2)), at(works, pr(1))], ["done: works with it", "skip: not needed", null], "one merged before it was set up has five steps");
  assert.equal(at(works, pr(9, { closedAt: NOW })), "now: is next", "the look has not seen that merge yet");
  assert.equal(at(works, pr(9, { closedAt: NOW - 30 * MIN })), "later: not known", "nor will it: it was merged into another branch, or never listed");
  assert.deepEqual([at(works, { number: 9, state: "open" }), at(works, null), at(works, { number: 9, state: "closed" })], ["later: ", "later: ", "skip: not merged"]);
  assert.equal(at({ ...FAILS(), fix: FIX }, pr(3)), "back: web#77 fixes it");
  assert.equal(at({ ...FAILS(), fix: { ...FIX, asked: "rounds" } }, pr(3)), "back: main fails");
  const waits = merged(seen(), 3, [merge(3)]);
  assert.equal(at(waits, pr(3)), "now: is next");
  const line = testQueued(waits, { jobId: "main-works-5", sha: sha(3), at: NOW });
  assert.equal(at(line, pr(3)), "now: in line");
  const runs = testBegan(line, "main-works-5");
  assert.equal(at(runs, pr(3)), "now: being tested");
  assert.equal(at(merged(runs, 5, [merge(5)]), pr(5)), "now: is next", "it landed after the test began");
  assert.equal(at({ ...waits, want: null, tries: 3 }, pr(3)), "later: not known");
  assert.deepEqual([at({ unread: true }, pr(3)), at(null, pr(3)), at(works, pr(3), { trigger: { ...rowOf(), off: true } })], ["later: not known", null, null]);
  assert.equal(at({ unread: true }, pr(9, { state: "open" })), "later: ", "and an open one says nothing of it");
  assert.equal(mainStepOf(null, { repo: "github:acme/web", pr: pr(3) }), null);
  // Issue #1699: when main first worked with it, which is when its task was done; nothing for one that was tested before that was kept, and for one not needed.
  const when = (state, n) => mainStepOf(facts(state), { repo: "github:acme/web", pr: pr(n), now: NOW });
  assert.deepEqual([when(works, 3), when({ ...works, merges: works.merges.map(({ worksAt: _, ...m }) => m) }, 3), when(works, 2)], [{ state: "done", text: "works with it", at: works.merges.find((m) => m.number === 3).worksAt }, { state: "done", text: "works with it" }, { state: "skip", text: "not needed" }]);
  assert.ok(Number.isSafeInteger(when(works, 3).at));
});

test("issue #1699: a merge that left the state's list is known on its task's page alone, and one that nothing is left of is not known", () => {
  const t = (min) => NOW - min * MIN, repo = "github:acme/web";
  const left = [{ number: 2, at: t(90), test: "passed", worksAt: t(80) }, { number: 1, at: t(95), test: "failed" }];
  const state = { ...tested(merged(seen(), 3, [merge(3)]), null), past: left };
  const pr = (number, closedAt) => ({ number, state: "merged", closedAt });
  const past = (s, over = {}) => mainFacts({ state: "read", rows: [{ trigger: { ...rowOf(), ...over }, state: s, held: [] }] }, { now: NOW, past: true });
  const step = (f, p) => { const s = mainStepOf(f, { repo, pr: p, now: NOW }); return s === null ? null : [s.state, s.text, s.at ?? null]; };
  assert.deepEqual([step(past(state), pr(2, t(90))), step(past(state), pr(1, t(95)))], [["done", "works with it", t(80)], ["back", "main fails", null]]);
  assert.deepEqual([step(facts(state), pr(2, t(90))), Object.keys(facts(state).rows[0].numbers)], [null, ["3"]], "no other page carries them");
  assert.deepEqual(Object.keys(mainFacts(past({ ...state, past: Array.from({ length: 100 }, (_, i) => ({ number: 200 - i, at: t(90 + i), test: "passed", worksAt: t(80) })) })).rows[0].numbers).length, 40, "nor an agent's copy, which keeps the newest");
  assert.deepEqual([step(past(state), pr(9, t(200))), step(past({ ...state, forgot: t(100) }), pr(9, t(200))), step(past({ ...state, forgot: t(300) }), pr(9, t(200)))], [null, ["later", "not known", null], null], "made before it was set up, or before what the state still knows");
  // A full list that this release wrote dropped nothing without a word, and one that an earlier worker moved since did.
  const full = { ...state, seen: { ...state.seen, at: t(5) }, merges: Array.from({ length: 40 }, (_, i) => merge(80 - i, { at: t(10 + i), test: "passed" })), past: [], pastTo: 80 };
  assert.deepEqual([step(past(full), pr(9, t(200))), step(past({ ...full, pastTo: 79 }), pr(9, t(200)))], [null, ["later", "not known", null]]);
  // What the page of a task asks before it says Done.
  const triggers = [{ forge: "github", repo: "Acme/web" }], stands = (f, p, named = triggers) => mainStandsWith(f, named, { repo, pr: p, now: NOW });
  const off = (s) => past(s, { off: true });
  assert.deepEqual(stands(past(state), pr(2, t(90))), { word: "works", at: t(80) });
  assert.deepEqual([stands(past({ ...state, past: [{ ...left[0], worksAt: undefined }] }), pr(2, t(90))), stands(past(state), pr(9, t(200)))], [{ word: "works", at: null }, { word: "none" }]);
  for (const [why, got] of Object.entries({
    fails: stands(past(state), pr(1, t(95))), forgot: stands(past({ ...state, forgot: t(100) }), pr(9, t(200))), "main unread": stands({ state: "unread", rows: [] }, pr(2, t(90))),
    "its state unread": stands(past({ unread: true }), pr(2, t(90))), "never came": stands(null, pr(2, t(90))), "triggers unread": stands(past(state), pr(2, t(90)), null), "off after it failed": stands(off(state), pr(1, t(95))),
  })) assert.deepEqual(got, { word: "not" }, why);
  assert.deepEqual([stands(null, pr(2, t(90)), []), stands(null, pr(2, t(90)), [{ forge: "gitlab", repo: "acme/web" }]), stands(off({ ...state, past: [{ ...left[0], test: "waiting", worksAt: undefined }] }), pr(2, t(90)))], [{ word: "none" }, { word: "none" }, { word: "none" }], "nothing tests main for it");
  assert.deepEqual(["passed", "mended"].map((test) => stands(off({ ...state, past: [{ ...left[0], test }] }), pr(2, t(90)))), [{ word: "works", at: t(80) }, { word: "works", at: t(80) }], "switched off after it worked");
});

// ---- the two buttons ----------------------------------------------------------------------------------------------------------

/** What of Valkey this uses, with the store's own compare and set. */
function fakeRedis(state) {
  const r = {
    values: new Map(state === null ? [] : [[mainStateKey("works"), JSON.stringify(state)]]), hashes: new Map(), down: false, before: null,
    async get(key) { if (r.down) throw new Error("ECONNREFUSED"); return r.values.get(key) ?? null; },
    async hgetall(key) { if (r.down) throw new Error("ECONNREFUSED"); return r.hashes.get(key) ?? {}; },
    async eval(_script, _n, key, was, next) { r.before?.(); r.before = null; if ((r.values.get(key) ?? "") !== was) return 0; r.values.set(key, next); return 1; },
    state: () => JSON.parse(r.values.get(mainStateKey("works"))),
  };
  return r;
}
const ENTRY = { on: { type: "after_merge", id: "works", paths: PATHS }, run: { kind: "github", repository: "acme/web", flow: "smoke", task: "Test it.", provider: "openai", model: "gpt-x", maxTurns: 10, maxCostUsd: "1.50", main: { fix: "pi:fix" } } };
function world(state, entry = ENTRY) {
  const triggersPath = join(tempDir("main-check-"), "triggers.json");
  const put = (e) => nodeFs.writeFileSync(triggersPath, JSON.stringify({ version: 25, triggers: e === null ? [] : [e] }));
  put(entry);
  const redis = fakeRedis(state);
  const ctx = { fs: nodeFs, session: { name: "rob", role: "operator" }, a: { mainCheck: makeMainCheckService({ redis }), paths: { triggersPath }, rm: { estimateReserve }, env: {} } };
  return { redis, put, ctx, preview: (name, body) => actionNamed(name).preview(body, ctx), apply: (name, out) => actionNamed(name).apply({ payload: out.payload }, ctx) };
}

test("Test main now names what it may cost, asks for one test of the newest commit, and never for a second beside one in line", async () => {
  const w = world(tested(merged(seen(), 3, [merge(3)]), null));
  const out = await w.preview("main-test", { id: "works" });
  assert.match(out.summary.join("\n"), /Test main of acme\/web now, at 0000000[\s\S]*One paid run of works\.[\s\S]*1\.50/);
  assert.equal(out.reserve.dollarsMicros, 1_500_000);
  assert.match(actionNamed("main-test").confirmLabel(out), /^Test main now for up to \$1\.50$/);
  assert.equal(w.redis.state().want, null, "a preview asks for nothing");
  assert.deepEqual(await w.apply("main-test", out), { ok: true });
  assert.equal(w.redis.state().want.sha, sha(3));
  assert.match((await w.preview("main-test", { id: "works" })).unchanged, /asked for already/);
  assert.match((await w.apply("main-test", out)).invalid, /asked for already/);
  // One that gave no answer waits half an hour for its next try: a person who put right what stopped it asks for it now.
  const later = tested(merged(seen(), 3, [merge(3)]), null);
  const waits = world({ ...later, want: { sha: sha(3), at: Date.now() }, tries: 1, notBefore: Date.now() + 1_800_000 });
  const again = await waits.preview("main-test", { id: "works" });
  assert.deepEqual(await waits.apply("main-test", again), { ok: true });
  assert.deepEqual([waits.redis.state().tries, waits.redis.state().notBefore], [0, null]);
  assert.match((await waits.preview("main-test", { id: "works" })).unchanged, /asked for already/);
  const checks = world(tested(merged(seen(), 3, [merge(3)]), null), { ...ENTRY, run: { kind: "github", repository: "acme/web", main: { proof: "checks" } } });
  const free = await checks.preview("main-test", { id: "works" });
  assert.deepEqual([free.free, free.reserve, actionNamed("main-test").confirmLabel(free)], [true, undefined, "Read its checks again"]);
});

test("a change that Valkey was sent and did not answer may stand, and the page says so; one that changed at every try did not", async () => {
  for (const [name, state, said] of [["main-test", tested(merged(seen(), 3, [merge(3)]), null), /The test of main may or may not have been asked for/], ["main-let-go", FAILS(), /Whether merges go on may or may not have been changed/]]) {
    const w = world(state);
    const out = await w.preview(name, name === "main-test" ? { id: "works" } : { id: "works", on: true });
    const real = w.redis.eval;
    w.redis.eval = async () => { throw Object.assign(new Error("Command timed out"), { valkeyMayStillRun: true }); };
    const lost = await w.apply(name, out);
    assert.match(lost.invalid ?? "", said, name);
    assert.equal(lost.partial, true);
    w.redis.eval = async () => 0;
    assert.match((await w.apply(name, out)).invalid, /changed at every try; nothing was changed/);
    w.redis.eval = real;
    assert.deepEqual(await w.apply(name, out), { ok: true });
  }
});

test("a test is refused where the worker knows no commit, the automation is off, gone or another's, or Valkey is away", async () => {
  assert.match((await world(null).preview("main-test", { id: "works" })).refusal, /has not looked at that repository yet/);
  assert.match((await world(seen(), { ...ENTRY, off: true }).preview("main-test", { id: "works" })).refusal, /switched off/);
  assert.match((await world(seen(), null).preview("main-test", { id: "works" })).refusal, /no After a merge automation has that name/);
  assert.equal((await world(seen()).preview("main-test", {})).status, 400);
  const w = world(seen());
  const out = await w.preview("main-test", { id: "works" });
  w.put({ ...ENTRY, run: { ...ENTRY.run, repository: "acme/api" } });
  assert.match((await w.apply("main-test", out)).invalid, /was changed since the preview/);
  w.put(ENTRY);
  w.redis.down = true;
  assert.equal((await w.preview("main-test", { id: "works" })).status, 503);
  assert.deepEqual(await w.apply("main-test", out), { unreachable: true });
});

test("what the preview said is what the Confirm does: another proof, skill or limit since then is refused, and so is a higher limit of the deployment", async () => {
  const w = world(seen(), { ...ENTRY, run: { kind: "github", repository: "acme/web", main: { proof: "checks" } } });
  const free = await w.preview("main-test", { id: "works" });
  assert.equal(free.free, true);
  w.put(ENTRY);
  assert.match((await w.apply("main-test", free)).invalid, /was changed since the preview/, "a free read never becomes a paid test");
  for (const over of [{ maxCostUsd: "50.00" }, { flow: "other" }]) {
    w.put(ENTRY);
    const out = await w.preview("main-test", { id: "works" });
    w.put({ ...ENTRY, run: { ...ENTRY.run, ...over } });
    assert.match((await w.apply("main-test", out)).invalid, /was changed since the preview/);
  }
  const lifted = world(seen(), { ...ENTRY, run: { ...ENTRY.run, maxCostUsd: "none" } });
  assert.deepEqual(await lifted.apply("main-test", await lifted.preview("main-test", { id: "works" })), { ok: true }, "no limit of its own is a limit it can say");
  const { maxCostUsd: _own, ...open } = ENTRY.run;
  const under = world(seen(), { ...ENTRY, run: open });
  under.ctx.a.paths.settingsFile = join(tempDir("main-cap-"), "settings.json");
  under.ctx.a.rm = { estimateReserve, readSettingsView };
  under.ctx.a.env = { PI_MAX_COST_USD: "2.00" };
  const out = await under.preview("main-test", { id: "works" });
  under.ctx.a.env = { PI_MAX_COST_USD: "9.00" };
  assert.match((await under.apply("main-test", out)).invalid, /higher now than the preview said/);
  for (const one of [w, under]) assert.equal(one.redis.state().want, null, "none of these asked for a test");
});

test("letting merges go on is for the failure it showed, which it names, and never for a later one", async () => {
  const w = world(FAILS());
  const go = await w.preview("main-let-go", { id: "works", on: true });
  assert.match(go.summary.join("\n"), /What fails: \S/);
  const later = { ...FAILS(), since: FAILS().since + 1 };
  w.redis.values.set(mainStateKey("works"), JSON.stringify(later));
  assert.match((await w.apply("main-let-go", go)).invalid, /worked again in between, and fails anew/);
  assert.equal(w.redis.state().letGo, false);
  w.redis.values.set(mainStateKey("works"), JSON.stringify(FAILS()));
  w.put({ ...ENTRY, run: { ...ENTRY.run, repository: "acme/api" } });
  assert.match((await w.apply("main-let-go", go)).invalid, /was changed since the preview/);
  w.put(ENTRY);
  assert.deepEqual(await w.apply("main-let-go", go), { ok: true });
});

test("let them go on and hold them again: each the other's way back, on the state as it is at the confirm", async () => {
  const w = world({ ...FAILS(), fix: { ...FIX, asked: "rounds", left: "let-go" } });
  w.redis.hashes.set(mainHeldKey("works"), { r1: JSON.stringify({ since: 1, at: NOW, jobId: "j", number: 23 }), r2: JSON.stringify({ since: 2, at: NOW, jobId: "k", number: 31 }) });
  const go = await w.preview("main-let-go", { id: "works", on: true });
  assert.match(go.summary.join("\n"), /though it fails its test[\s\S]*2 wait now: #23, #31\. They go on in the order they came, each still judged by its own grant/);
  // The worker wrote the state in between: what it wrote stays, and this goes on top.
  w.redis.before = () => w.redis.values.set(mainStateKey("works"), JSON.stringify({ ...w.redis.state(), tries: 2 }));
  assert.deepEqual(await w.apply("main-let-go", go), { ok: true });
  assert.deepEqual([w.redis.state().letGo, w.redis.state().tries], [true, 2]);
  const rule = actionNamed("main-let-go");
  assert.deepEqual(rule.inverse(go), { action: "main-let-go", body: { id: "works", on: false } });
  assert.match((await w.preview("main-let-go", { id: "works", on: true })).unchanged, /go on already/);
  const back = await w.preview("main-let-go", rule.inverse(go).body);
  assert.deepEqual(await w.apply("main-let-go", back), { ok: true });
  assert.deepEqual([w.redis.state().letGo, w.redis.state().fix.left, w.redis.state().fix.asked], [false, undefined, "rounds"], "the question a person ended that way stands again");
  const works = world(tested(merged(seen(), 3, [merge(3)]), null));
  assert.match((await works.preview("main-let-go", { id: "works", on: true })).unchanged, /does not fail/);
  assert.match((await works.apply("main-let-go", go)).invalid, /does not fail/, "it was fixed before the confirm");
  assert.equal((await w.preview("main-let-go", { id: "works" })).status, 400);
  // The state of the repository it tested before is none of this one's: neither read nor written.
  const other = world({ ...FAILS(), repo: "acme/old" });
  const service = other.ctx.a.mainCheck;
  assert.deepEqual([await service.mergesGo(rowOf(), true, FAILS().since), await service.testNow(rowOf(), NOW)], [{ refused: "works" }, { refused: "not-seen" }]);
  assert.equal(other.redis.state().letGo, false);
});

test("merges that are kept and not listed are counted, and a state of a newer worker is not known, never not looked at", async () => {
  const many = merged(seen(), 30, Array.from({ length: 11 }, (_, i) => merge(30 - i)));
  assert.match(cardText(facts(many)), /3 older merges are kept and not listed\./);
  assert.doesNotMatch(cardText(facts(merged(seen(), 3, [merge(3)]))), /older/);
  const redis = fakeRedis({ ...FAILS(), v: 99 });
  const { rows } = await makeMainCheckService({ redis }).read([rowOf()]);
  assert.match(cardText(mainFacts({ state: "read", rows }, { now: NOW })), /could not be read, so nothing here says that it does/);
});

test("a list of merges says its order, and a card without one does not", () => {
  const works = facts(tested(merged(seen(), 3, [merge(3)]), null));
  assert.match(cardText(works), /newest merge first/);
  for (const f of [facts(FAILS()), facts(null), facts(FAILS(), { trigger: { ...rowOf(), off: true } })]) assert.doesNotMatch(cardText(f), /newest merge first/);
});

test("both are a person's alone, and no page a job wrote may ask for them", () => {
  for (const name of ["main-test", "main-let-go"]) {
    assert.equal(ACTIONS.find((a) => a.name === name).agent.mode, "person");
    assert.equal(PAGE_ASKABLE_ACTIONS.includes(name), false);
  }
  assert.equal(testAsked(seen(), { at: 1 }).want.sha, sha(1));
});

test("the preview of an answer about main says what that choice does: a merge taken out and merges let go on start no run and cost nothing", async () => {
  const QID = "c".repeat(64), plans = [], automation = world(null);
  const choices = [["take-30", "Take #30 out"], ["test-again", "Test it again"], ["one-more", "Try once more"], ["let-go", "Let merges go on"]].map(([key, label]) => ({ key, label }));
  const preview = async (choice, asker = { flow: "fix", main: "works" }) => {
    const record = { version: 3, id: QID, state: "open", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "issue", number: 31 }, flow: "fix", key: "main", cue: "decision", options: "choice", generation: 1, askCount: 1, askedRunId: "gh-ask", askedAt: NOW, expiresAt: NOW + 1, runs: ["gh-ask"], text: "What should happen?", choices, request: null, asker, continueJobJson: "{}" };
    const redisFn = () => ({ on() {}, disconnect() {}, async get(key) { return String(key) === `run:question:q:${QID}` ? JSON.stringify(record) : null; }, async hgetall() { return {}; }, async smembers() { return []; }, async eval() { throw new Error("no write"); } });
    const ctx = { session: { name: "rob", role: "operator" }, now: () => NOW, env: {}, fs: nodeFs, a: { env: {}, paths: { triggersPath: automation.ctx.a.paths.triggersPath, settingsFile: join(tempDir("main-answer-"), "settings.json") }, rm: { estimateReserve, readSettingsView, planQuestionAnswer: async (input) => { plans.push(await planQuestionAnswer({ ...input, url: "redis://unused", triggersPath: null, redisFn, random: () => Buffer.alloc(8, 1), now: () => NOW })); return plans.at(-1); } } } };
    const out = await actionNamed("question-answer").preview({ questionId: QID, generation: 1, choice }, ctx);
    assert.equal(out.refusal, undefined, out.refusal);
    return { out, said: out.summary.join("\n"), label: actionNamed("question-answer").confirmLabel(out), lines: askOf("question-answer", { out, body: { choice } }).lines.map((l) => l.words) };
  };
  const take = await preview("take-30");
  assert.equal(plans.at(-1).settles, null, "it holds this one time, so it is kept for no other task");
  assert.match(take.said, /^Answer web#31: Take #30 out\nThe worker opens a pull request that puts the lines of #30 back as they were, and you merge it\. Where it cannot be sure of them it opens none, says so on the task and asks again\. No run starts, so nothing is paid\.\n/);
  assert.deepEqual([take.out.free, take.out.reserve, take.label], [true, null, "Send the answer"]);
  assert.deepEqual(take.lines.slice(0, 2), ["A pull request opens that takes #30 out", "Your answer also goes on the task, with your name"], "what its headline says is what the worker does");
  assert.equal((await preview("let-go")).lines[0], "Merges of the same files go on");
  assert.equal((await preview("test-again")).lines[0], "main is tested once more");
  assert.match((await preview("let-go")).said, /Merges of the same files go on, until a test of main passes\. No run starts/);
  const again = await preview("test-again");
  assert.match(again.said, /main is tested once more, by its After a merge automation\. Up to \$1\.50 a test\. No other run starts\./);
  assert.deepEqual([again.out.free, again.out.reserve, again.label], [undefined, null, "Send the answer"], "a test may cost, so it is not called free");
  automation.put({ ...ENTRY, run: { kind: "github", repository: "acme/web", main: { proof: "checks" } } });
  assert.match((await preview("test-again")).said, /own checks on main are read again\. No run starts, so nothing is paid/);
  for (const none of [null, { ...ENTRY, off: true }]) {
    automation.put(none);
    for (const choice of ["test-again", "take-30", "let-go"]) assert.equal((await preview(choice)).lines[0], "It ends the question, and nothing more", choice);
    for (const choice of ["test-again", "take-30", "let-go"]) assert.match((await preview(choice)).said, /Nothing tests main: its After a merge automation is off, or gone\. This ends the question and nothing more\./, choice);
  }
  for (const paid of [await preview("one-more"), await preview("take-30", { flow: "fix" })]) {
    assert.match(paid.said, /that run is the one that costs money/);
    assert.notEqual(paid.out.reserve, null);
    assert.match(paid.lines[0], /^pi goes on/);
  }
});

test("a pull request that takes a merge out is said where the project lists what waits for a person", async () => {
  const at = makeStates({ now: PAGES_NOW, repo: "acme/api", id: "api-works" });
  const page = async (fix, over) => (await drawMain({ "api-works": at.failsWith(at.fixAt(fix)) }, { page: "project-home", ...over }));
  const takes = { round: 3, takeOut: { number: 519, pullRequest: 90 } };
  for (const role of ["operator", "viewer"]) {
    const html = await page(takes, { role });
    assert.match(html, /#90 that takes #519 out of main waits for a person to merge it\./, role);
    assert.doesNotMatch(html, /Nothing (?:needs you|waits for a person)/, role);
  }
  const fixing = await page({});
  assert.match(fixing, /Nothing needs you/);
  assert.doesNotMatch(fixing, /waits for a person to merge it/);
});
