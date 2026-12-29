/** The page about a project's main (issue #1719, the WorkAfterMergeCalm card): its one question, its merges in time, and its three switches. */
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { MAIN_ASKS } from "@edgehero/pi-dispatch/main-check";
import { agentReadProjection } from "../src/agent-read.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import { parsePageQuery } from "../src/console/pages.mjs";
import { hrefOf } from "../src/console/addresses.mjs";
import { mainPageRead, mainShown, mergeSteps } from "../src/console/panels/project-main.mjs";
import { mainFacts } from "../src/main-check-view.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import * as rm from "../src/read-model.mjs";
import { NOW as AUTOMATION_NOW } from "./helpers/automation-page-goldens.mjs";
import { API_ROW, FILE_ENTRY, MAIN_DRAW, drawMain, drawMainAsk, drawMainAutomation, mainQuestion, withFile } from "./helpers/main-check-goldens.mjs";
import { heldOf, makeStates, shaOf } from "./helpers/main-check-states.mjs";
import { PAGES_NOW as NOW } from "./helpers/project-page-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const MIN = 60_000;
const at = makeStates({ now: NOW, repo: "acme/api", id: "api-works" });
const panel = (page, id) => { const i = page.indexOf(`id="${id}" data-panel>`); if (i < 0) return null; const from = page.indexOf(">", i) + 1; const next = page.indexOf(" data-panel>", from); return page.slice(from, next < 0 ? undefined : page.lastIndexOf("<", next)); };
const text = (html) => (html === null ? null : html.replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([,;.:)])/g, "$1").trim());
const say = (page, id) => text(panel(page, id));
const formsOf = (html, action) => [...(html ?? "").matchAll(new RegExp(`<form[^>]*data-action="${action}"[^>]*>(.*?)</form>`, "gs"))].map((m) => Object.fromEntries([...m[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"([^>]*)>/g)].map((f) => [f[1], { value: f[2], sendsEmpty: f[3].includes("data-sends-empty") }])));

test("after three rounds: one question, what each round came to, every choice with what it does, and what happened in order", async () => {
  const drawn = await drawMainAsk();
  const ask = panel(drawn, "p-wamc-ask"), words = text(ask);
  assert.match(words, /main still fails after 3 rounds\. What now\?/);
  assert.doesNotMatch(ask, /&lt;/, "no mark-up shows as words");
  assert.match(words, /main fails since .* It came in with #519 or #518\. pi tried to fix it 3 times\. While main fails, 2 merges wait\./);
  assert.match(words, /What each round came to Round Its pull request Then 1 #100 Exporting an account answers 500; The filter by date 2 #104 Exporting an account answers 500 3 #107/);
  const { choices } = mainQuestion();
  const places = choices.map((c) => words.indexOf(c.label));
  assert.ok(places.every((p, i) => p > 0 && (i === 0 || p > places[i - 1])), "the record's own choices, in its order");
  for (const effect of [/without #519\. You merge it, and the test runs again/, /one more round, with what the last one left/, /The 2 merges that wait go on, and main stays broken until someone fixes it/]) assert.match(words, effect);
  const story = words.slice(words.indexOf("What happened"));
  const order = ["#518 was merged", "#519 was merged", "main fails", "Round 1 is over", "Round 2 is over", "Round 3 is over", "pi-dispatch asked you"].map((w) => story.indexOf(w));
  assert.ok(order.every((p, i) => p > 0 && (i === 0 || p > order[i - 1])), String(order));
  assert.match(ask, /data-action="question-answer"/);
  assert.doesNotMatch(words, /Suggested|suggests/, "nobody suggests one of them");
  assert.match(words, /Only Try once more and your own words start a new run of the fix\./);
  assert.doesNotMatch(ask, /name="keep"/, "what to do about main holds for this one time, so no project keeps it");
  assert.equal((drawn.match(/class="btn btn--answer"|btn btn--primary/g) ?? []).length <= 1, true, "one button leads");
});

test("every reason a person is asked has a title of its own, and a fix that kept no rounds shows no table", async () => {
  const seen = new Set();
  for (const why of MAIN_ASKS) {
    const words = say(await drawMainAsk({ state: at.failsWith(at.fixAt({ round: 3, asked: why })), why }), "p-wamc-ask");
    const title = /4m ago (.*?\?)/.exec(words)?.[1];
    assert.ok(title, `${why}: ${words.slice(0, 160)}`);
    assert.ok(!seen.has(title), `${why}: "${title}" is another reason's`);
    seen.add(title);
    assert.doesNotMatch(words, /What each round came to|Round 1 is over/, why);
  }
});

test("while pi fixes it, it works, or nobody could read it: nothing asks, and only a good test says that it works", async () => {
  for (const [name, now] of [["main-fails.operator", /main fails since .*pi fixes it.*Nothing here needs you/], ["main-works.operator", /Works with/], ["main-untested.operator", /Not tested yet/], ["main-quiet.operator", /gave no answer/], ["main-unread.operator", /could not be read/], ["main-none.operator", /Nothing tests main here.*nothing here says whether it works/]]) {
    const page = await MAIN_DRAW[name]();
    assert.equal(text(panel(page, "p-wamc-ask") ?? ""), "", `${name} asks nothing`);
    assert.match(say(page, "p-wamc-now"), now, name);
    if (name !== "main-works.operator") assert.doesNotMatch(say(page, "p-wamc-now"), /\bWorks with\b/, name);
  }
  const unread = await MAIN_DRAW["main-unread.operator"]();
  assert.doesNotMatch(unread, /What was merged/, "no merges are said of what was not read");
});

test("a viewer and an agent's token read that it fails and in numbers, never a title, a person, what fails or a form", async () => {
  for (const [name, opts] of [["asks", {}], ["fails", { state: at.failsWith(at.fixAt()) }]]) for (const role of ["viewer", "agent"]) {
    const page = name === "asks" ? await drawMainAsk({ role }) : await drawMain({ "api-works": opts.state }, { role, held: { "api-works": heldOf(NOW, [[23, 9]]) }, over: withFile() });
    const main = page.slice(page.indexOf('id="p-wamc-head"'));
    assert.match(text(main), /2 things do not work/, `${role} ${name}`);
    assert.doesNotMatch(main, /Exporting an account|The filter by date|Export filters|Retry a failed export|\bsam\b|\blee\b|staging|\$2\.00/, `${role} ${name}`);
    assert.doesNotMatch(main, /data-action="(?:question-answer|main-set|main-test|main-let-go)"/, `${role} ${name}`);
  }
  const facts = mainFacts({ state: "read", rows: [{ trigger: { index: 9, id: "api-works", forge: "github", repo: "acme/api", main: API_ROW.main }, state: at.failsWith(at.fixAt({ round: 3, asked: "rounds", rounds: [{ n: 1, at: NOW, number: 100, sha: shaOf(100), runId: "main-1", count: 1, failed: ["The secret export"] }] })), held: [] }] }, { words: true, now: NOW });
  assert.deepEqual(facts.rows[0].fix.rounds[0].failed, ["The secret export"]);
  assert.doesNotMatch(JSON.stringify(agentReadProjection({ mainChecks: facts })), /secret export/);
  // A console that changes nothing has no form either, and still shows the operator's words.
  const only = await drawMainAsk({ readOnly: true, over: (deps) => withFile()(deps) });
  assert.doesNotMatch(only.slice(only.indexOf('id="p-wamc-head"')), /data-action="(?:question-answer|main-set|main-test|main-let-go)"/);
});

test("each switch changes its own field of the automation and nothing beside it", async () => {
  const FIXER = { name: "Fix what is asked", on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix" } };
  const entry = { ...FILE_ENTRY, run: { ...FILE_ENTRY.run, task: "Start it." } };
  const page = await drawMain({ "api-works": at.works() }, { over: withFile(entry) });
  const forms = formsOf(panel(page, "p-wamc-while"), "main-set");
  assert.deepEqual(forms.map((f) => Object.keys(f)), [["mainId", "entryDigest", "hold"], ["mainId", "entryDigest", "fix"], ["mainId", "entryDigest", "status"]]);
  assert.equal(forms[1].fix.sendsEmpty, true, "no label is what turns the fix off, so an empty value is sent");
  const wants = [{ proof: "skill", hold: false, fix: "pi:fix" }, { proof: "skill", hold: true }, { proof: "skill", hold: true, fix: "pi:fix", status: true }];
  for (const [i, form] of forms.entries()) {
    const dir = tempDir("main-switch-"), triggersPath = join(dir, "triggers.json"), paths = { triggersPath, settingsFile: join(dir, "settings.json") };
    nodeFs.writeFileSync(triggersPath, triggersFileText([FIXER, entry], { version: 25 }, {}));
    const ctx = { session: { name: "rob", role: "operator" }, fs: nodeFs, a: { rm, paths, env: {}, fileForms: createFileFormActions({ paths }) } };
    const out = await actionNamed("main-set").preview(Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.value])), ctx);
    assert.equal(out.refusal, undefined, out.refusal);
    assert.equal((await actionNamed("main-set").apply(out, ctx)).ok, true);
    const [, after] = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")).triggers;
    assert.deepEqual({ ...after, run: { ...after.run, main: null } }, { ...entry, run: { ...entry.run, main: null } }, "nothing beside it");
    const plain = (m) => ({ proof: m.proof ?? "skill", hold: m.hold ?? true, ...(m.fix ? { fix: m.fix } : {}), status: m.status ?? false });
    assert.deepEqual(plain(after.run.main), plain(wants[i]));
  }
  // Turning the fix on needs a label first, so it is no switch then but the way to the form that has the choice.
  const off = await MAIN_DRAW["main-fix-off.operator"]();
  assert.equal(formsOf(panel(off, "p-wamc-while"), "main-set").some((f) => "fix" in f), false);
  assert.match(panel(off, "p-wamc-while"), /href="\/automation\/triggers\/10\/edit#p-wae-main"[^>]*>Choose who</);
});

test("how main is checked says what the file says, and a limit or a lock only where the file was read", async () => {
  const read = say(await drawMain({ "api-works": at.works() }, { over: withFile() }), "p-wamc-how");
  assert.match(read, /After a merge into main That changes src\/\*\* With the skill smoke One at a time with staging At most \$2\.00 a run/);
  const unread = say(await drawMain({ "api-works": at.works() }), "p-wamc-how");
  assert.match(unread, /With the skill smoke/);
  assert.doesNotMatch(unread, /At most|One at a time/);
});

test("the merges in time: oldest first, the ones of one failed test as one, a merge of other files by itself, then what waits", () => {
  const row = (state, held = {}) => mainFacts({ state: "read", rows: [{ trigger: { index: 9, id: "api-works", forge: "github", repo: "acme/api", main: API_ROW.main }, state, held }] }, { words: true, now: NOW }).rows[0];
  const said = (r) => mergeSteps(r, NOW).steps.map((s) => (s.waits !== undefined ? `waits ${s.waits}` : `${s.broke ? "broke " : ""}${s.merges.map((m) => m.number).join("+")}`));
  const held = [23, 31, 40].map((number, i) => ({ runId: `r${number}`, number, since: NOW - (9 - i) * MIN, at: NOW - MIN }));
  const fails = row(at.failsWith(at.fixAt()), held);
  assert.deepEqual(said(fails), ["broke 518+519", "520", "waits 23", "waits 31"]);
  assert.equal(mergeSteps(fails, NOW).left, 1, "and the third that waits is counted");
  assert.deepEqual(said(row({ ...at.failsWith(at.fixAt()), letGo: true }, held)), ["broke 518+519", "520"], "none waits once a person let them go");
  assert.deepEqual(said(row(at.works())), ["518", "519", "520"]);
  // Nothing was merged today: the newest three stand there, and the title says that they are the last.
  const later = mergeSteps(row(at.works()), NOW + 3 * 24 * 60 * MIN);
  assert.deepEqual([later.today, later.steps.length], [false, 3]);
});

test("a merge that was tested while main failed is never said to have broken it: a try to fix it fails with it too", async () => {
  const works = at.works();
  const page = await drawMain({ "api-works": { ...works, merges: works.merges.map((m) => (m.touches ? { ...m, test: "mended" } : m)) } });
  assert.match(say(page, "p-wamc-merged"), /main failed with it, and works since/);
  assert.doesNotMatch(say(page, "p-wamc-merged"), /broke it/);
});

test("several repositories: the one that needs a person is open, each other one line leads to its own, and an address may name one", async () => {
  const page = await MAIN_DRAW["main-two.operator"]();
  assert.match(panel(page, "p-wamc-now"), /href="\/projects\/api\/main\?of=/);
  const r = (id, word, fix = null, off = false) => ({ id, word, off, fix: fix === null ? null : { word: fix } });
  const rows = [r("a", "works"), r("b", "fails", "works"), r("c", "fails", "asks"), r("d", "unread")];
  assert.equal(mainShown(rows).id, "c");
  assert.equal(mainShown(rows, "a").id, "a");
  assert.equal(mainShown(rows, "gone").id, "c", "one that is gone opens what is most pressing");
  assert.equal(mainShown(rows.slice(0, 2)).id, "b");
  assert.equal(mainShown([rows[3], rows[0]]).id, "d", "not known comes before works");
  assert.equal(mainShown([r("x", "fails", "asks", true), rows[0]]).id, "a", "an automation that is off asks nothing");
  assert.equal(mainShown([]), null);
});

test("only files that were read say that nothing tests main; a page that lacks a read says which and is not live", async () => {
  const over = (change) => (deps) => ({ ...deps, fleet: { ...deps.fleet, snapshot: async (...args) => change(await deps.fleet.snapshot(...args)) } });
  const pill = (page) => /data-unread/.test(page);
  const none = await drawMain({}, { rows: [], live: true });
  assert.match(say(none, "p-wamc-now"), /Nothing tests main here/);
  assert.equal(pill(none), false);
  for (const [what, change] of [["the projects file", (s) => ({ ...s, projects: { unreadable: "EACCES" } })], ["the triggers file", (s) => ({ ...s, triggers: { unreadable: "EACCES" } })]]) {
    const page = await drawMain({ "api-works": at.works() }, { live: true, over: over(change) });
    assert.doesNotMatch(say(page, "p-wamc-now"), /Nothing tests main|Works/, what);
    assert.match(say(page, "p-wamc-now"), /could not be read/, what);
    assert.equal(pill(page), true, what);
  }
  const { text: words, choices, row } = mainQuestion();
  const asks = await drawMainAsk({ live: true, over: over((s) => ({ ...s, parked: [], parkedUnreachable: true })) });
  assert.match(say(asks, "p-wamc-ask"), /The questions could not be read just now/, `${words.text.length} ${choices.length} ${row.reason}`);
  assert.equal(pill(asks), true, "its question is what is missing");
  const alone = await drawMain({ "api-works": at.works() }, { live: true, over: (deps) => ({ ...deps, mainCheck: null }) });
  assert.doesNotMatch(say(alone, "p-wamc-now"), /Nothing tests main/, "a console that can not look says so");
});

test("the question answered a moment ago, or not found in the snapshot, leads to its task and draws no form", async () => {
  const page = await MAIN_DRAW["main-asks-unlisted.operator"]();
  assert.match(say(page, "p-wamc-ask"), /main still fails after 3 rounds.*Its question is on its task\. Open its task/);
  assert.doesNotMatch(panel(page, "p-wamc-ask"), /data-action="question-answer"/);
});

test("a pull request that takes a merge out is merged by a person on the forge, and the page merges nothing", async () => {
  const page = await MAIN_DRAW["main-take-out.operator"]();
  const ask = panel(page, "p-wamc-ask");
  assert.match(text(ask), /Merge it on its forge to undo that change\. pi-dispatch merges nothing itself/);
  assert.match(ask, /href="https:\/\/github\.com\/acme\/api\/(?:pull|issues)\/\d+" rel="noreferrer noopener"/);
  assert.deepEqual([...ask.matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]), ["main-let-go"], "its one press here is about the merges that wait");
});

test("the address: a project, one repository of it, and nothing it does not know", () => {
  const of = (q) => parsePageQuery("project-main", new URLSearchParams(q));
  assert.deepEqual(of("id=web").query, { id: "web" });
  assert.deepEqual(of("id=web&of=api-works").query, { id: "web", of: "api-works" });
  for (const bad of ["", "id=Not%20one", "id=web&of=..%2F", "id=web&draft=x", "id=web&page=2"]) assert.equal(typeof of(bad).refusal, "string", bad);
  assert.equal(hrefOf("project-main", { id: "web", of: "api-works" }), "/projects/web/main?of=api-works");
});

test("a live load is one for operators and viewers: what a viewer draws of it has no title, no name of a test and no person, on each page that says how main is", async () => {
  const secret = /Exporting an account|The filter by date|Export filters|Retry a failed export|Tidy the export docs|\bsam\b|\blee\b|staging|\$2\.00/;
  const forms = /data-action="(?:question-answer|main-set|main-test|main-let-go)"/;
  const states = [["fails", at.failsWith(at.fixAt())], ["works", at.works()], ["no answer", at.quiet()], ["a pull request takes it out", at.failsWith(at.fixAt({ round: 3, takeOut: { number: 519, pullRequest: 90 } }))]];
  for (const [name, state] of states) {
    const of = (role) => drawMain({ "api-works": state }, { role, live: true, over: withFile() });
    const viewer = await of("viewer"), operator = await of("operator");
    assert.match(operator, secret, `${name}: the load itself has the words`);
    assert.doesNotMatch(viewer.slice(viewer.indexOf("<main")), secret, name);
    assert.doesNotMatch(viewer.slice(viewer.indexOf("<main")), forms, name);
  }
  const asked = await drawMainAsk({ role: "viewer", live: true, over: (deps) => withFile()(deps) });
  assert.match(say(asked, "p-wamc-ask"), /#100 2 things failed.*#518 was merged.*A person decides this/);
  assert.doesNotMatch(asked.slice(asked.indexOf("<main")), secret);
  const own = makeStates({ now: AUTOMATION_NOW, repo: "acme/web", id: "web-works" });
  for (const state of [own.failsWith(own.fixAt()), own.works()]) {
    const page = await drawMainAutomation("trigger", { role: "viewer", live: true, state });
    assert.doesNotMatch(page.slice(page.indexOf("<main")), secret);
  }
});

test("another request on the task of the fix is no question about main: only the one its automation asked stands here", async () => {
  const q = mainQuestion();
  const older = { ...q.row, jobId: "gh-older", parkedAt: q.row.parkedAt - 60 * MIN, question: { ...q.row.question, id: "cd".repeat(32), main: undefined, options: "text", choiceKeys: undefined } };
  const elsewhere = { ...older, question: { ...older.question, main: "web-works" } };
  const approval = { ...older, jobId: "gh-approve", reason: "awaiting-approval", question: undefined };
  for (const beside of [older, elsewhere, approval]) {
    const both = await drawMainAsk({ parked: [beside, q.row] });
    assert.match(say(both, "p-wamc-ask"), /Take #519 out/, "main's own question is the one that is drawn");
    const alone = await drawMainAsk({ parked: [beside] });
    assert.match(say(alone, "p-wamc-ask"), /Its question is on its task\. Open its task/);
    assert.doesNotMatch(panel(alone, "p-wamc-ask"), /question-answer|parked-answer|approval/);
  }
});

test("merges that wait can be let go on from here in every state where the question does not offer it, by an operator alone", async () => {
  const held = { "api-works": heldOf(NOW, [[23, 9]]) }, out = at.failsWith(at.fixAt({ round: 3, takeOut: { number: 519, pullRequest: 90 } }));
  const press = (page) => /data-action="main-let-go"/.test(panel(page, "p-wamc-ask"));
  assert.equal(press(await drawMain({ "api-works": out }, { held })), true, "while a pull request waits for a person");
  assert.equal(press(await MAIN_DRAW["main-asks-unlisted.operator"]()), true, "while its question is not here");
  assert.equal(press(await MAIN_DRAW["main-asks.operator"]()), false, "the question has it among its choices");
  assert.equal(press(await drawMain({ "api-works": { ...out, letGo: true } }, { held })), false, "they go on already");
  assert.equal(press(await drawMain({ "api-works": out }, { held, role: "viewer" })), false);
  assert.equal(press(await drawMain({ "api-works": out }, { held, readOnly: true })), false);
});

test("the line of merges: the one that broke main stays however many came after, and what has no room is counted", () => {
  const word = (test, over = {}) => ({ word: test, hold: true, letGo: false, came: [], waits: [], waiting: 0, ...over });
  const merges = (n, test = "passed") => Array.from({ length: n }, (_, i) => ({ number: 100 + n - i, at: NOW - (i + 1) * MIN, title: `T${100 + n - i}`, test }));
  const said = (r) => { const got = mergeSteps(r, NOW); return [got.steps.map((s) => s.waits ?? (s.broke ? `!${s.merges.map((m) => m.number).join("+")}` : s.merges[0].number)), got.unsaid, got.left]; };
  assert.deepEqual(said(word("works", { merges: merges(9) })), [[104, 105, 106, 107, 108, 109], 3, 0]);
  assert.deepEqual(said(word("fails", { merges: merges(9), came: [101], waits: [{ number: 200 }, { number: 201 }], waiting: 2 })), [["!101", 107, 108, 109, 200, 201], 5, 0]);
  assert.deepEqual(said(word("fails", { merges: merges(9), came: [101, 102, 105] })), [["!101+102+105", 104, 106, 107, 108, 109], 1, 0], "one failed test, one step");
  assert.deepEqual(said(word("fails", { merges: merges(1), waits: [{ number: 200 }, { number: null }], waiting: 5 })), [[101, 200], 0, 4], "one number is known of five");
  assert.deepEqual(said(word("fails", { merges: merges(1), waits: [{ number: null }], waiting: 3 })), [[101], 0, 3], "none is known");
  assert.deepEqual(said(word("fails", { merges: merges(1), waits: [{ number: 101 }], waiting: 1 })), [[101], 0, 0], "one that was merged since waits no more");
  // What broke it may have landed before today, or before the newest merges that are kept in the list: it stands first all the same.
  const old = { number: 90, at: NOW - 30 * 60 * MIN, title: "T90", test: "failed" };
  const yesterday = mergeSteps(word("fails", { merges: [...merges(2), old], came: [90] }), NOW);
  assert.deepEqual([yesterday.today, yesterday.steps.map((s) => s.merges[0].number), yesterday.steps[0].broke], [false, [90, 101, 102], true]);
  const gone = mergeSteps(word("fails", { merges: merges(8), came: [80, 81], more: 6 }), NOW);
  assert.deepEqual([gone.steps[0].broke, gone.steps[0].merges.map((m) => [m.number, m.title, m.at]), gone.steps.length, gone.unsaid], [true, [[80, null, null], [81, null, null]], 6, 3]);
});

test("what was merged stays a few words however many one test had in it, and says what is not on the line", async () => {
  const state = at.failsWith(at.fixAt()), TITLE = `Rewrite ${"the whole export page and ".repeat(8)}more`;
  const base = state.merges.find((m) => m.number === 519);
  const many = Array.from({ length: 7 }, (_, i) => ({ ...base, number: 519 - i, title: `${519 - i} ${TITLE}`, at: base.at - i * MIN }));
  const words = say(await drawMain({ "api-works": { ...state, merges: [state.merges[0], ...many] } }), "p-wamc-merged");
  assert.ok(words.split(" ").length < 80, `${words.split(" ").length} words: ${words}`);
  assert.match(words, /Rewrite the whole export page.*\.\.\., and 6 more/);
  const works = at.works(), one = works.merges.find((m) => m.number === 519);
  const passed = async (length) => say(await drawMain({ "api-works": { ...works, merges: Array.from({ length }, (_, i) => ({ ...one, number: 519 - i, at: one.at - i * MIN })) } }), "p-wamc-merged");
  assert.match(await passed(7), /#519.* 1 more was merged: see Every merge\./);
  assert.match(await passed(12), /At least 2 more were merged: see Every merge\./, "older ones are kept and not listed, and may be of today too");
  const waits = say(await drawMain({ "api-works": at.failsWith(at.fixAt()) }, { held: { "api-works": heldOf(NOW, [[23, 9], [31, 5], [40, 4], [41, 3]]) } }), "p-wamc-merged");
  assert.match(waits, /#23 waits #31 waits 2 more merges wait\./);
});

test("a merge without a word says why everywhere alike: being tested, not tested yet, or a test that gave no answer", async () => {
  const testing = await MAIN_DRAW["main-works.operator"](), quiet = await MAIN_DRAW["main-quiet.operator"](), first = await MAIN_DRAW["main-untested.operator"]();
  assert.match(say(testing, "p-wamc-merged"), /#521 .* is being tested/);
  assert.doesNotMatch(say(testing, "p-wamc-merged"), /not tested yet/);
  assert.match(say(quiet, "p-wamc-merged"), /its test gave no answer/);
  assert.doesNotMatch(quiet, /not tested yet/i);
  assert.match(text(quiet.slice(quiet.indexOf("<main"))), /api gave no answer when it was tested/);
  assert.match(text(first.slice(first.indexOf("<main"))), /api was not tested yet/);
  const waiting = await drawMain({ "api-works": at.reading() });
  assert.match(say(waiting, "p-wamc-merged"), /#521 .* not tested yet/);
});

test("a round says what came of it: no pull request, a test without a word, or how much more failed than is listed", async () => {
  const round = (n, over) => ({ n, at: NOW - (20 - n) * MIN, number: 100 + n, sha: shaOf(100 + n), runId: `main-r${n}`, count: 1, failed: ["It fails"], ...over });
  const state = at.failsWith(at.fixAt({ round: 3, asked: "rounds", rounds: [round(1, { number: null, sha: null, runId: null, count: null, failed: [] }), round(2, { runId: null, count: null, failed: [] }), round(3, { count: 7 })] }));
  const words = say(await drawMainAsk({ state }), "p-wamc-ask");
  assert.match(words, /1 none no pull request came 2 #102 its test said nothing 3 #103 It fails, and 6 more/);
  assert.match(words, /Round 1 is over No pull request came of it\./);
  assert.match(words, /Round 2 is over #102 was merged, and its test said nothing\./);
  assert.match(words, /Round 3 is over #103 was merged, and it still fails\./);
});

test("the page is not live while one of its repositories could not be read, open or not", () => {
  const rows = [API_ROW, { ...API_ROW, index: 10, id: "web-works", repository: "acme/web" }];
  const snapshot = { triggers: { triggers: rows }, projects: { projects: [{ id: "api", members: ["github:acme/api", "github:acme/web"] }] } };
  const facts = (web) => mainFacts({ state: "read", rows: [["acme/api", "api-works", 9, { state: at.failsWith(at.fixAt()) }], ["acme/web", "web-works", 10, web]].map(([repo, id, index, more]) => ({ trigger: { index, id, forge: "github", repo, main: API_ROW.main }, held: {}, ...more })) }, { words: true, now: NOW });
  const web = makeStates({ now: NOW, repo: "acme/web", id: "web-works" }).works();
  assert.deepEqual(mainPageRead(snapshot, facts({ state: web }), { id: "api" }, NOW), { unread: false, asks: false });
  assert.equal(mainPageRead(snapshot, facts({ state: { unread: true } }), { id: "api" }, NOW).unread, true, "the one that is open was read, the other was not");
});
