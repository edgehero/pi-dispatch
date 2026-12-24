import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { APPROVAL_FIRST_STATES, answerFirstText } from "@edgehero/pi-dispatch/approval-first";
import { reachOf } from "@edgehero/pi-dispatch/protected-reach";
import { APPROVED_LINES_SHOWN, CHANGE_BY_HAND, CHANGE_LAST_WORDS, TAKE_BACK_WORDS, changeCounts, changeShown, linesSay, modeSays, pushSays, reachSays } from "../src/protected-change-view.mjs";
import { CHANGE_LAST } from "../../worker/src/protected-change.mjs";
import { gatesSay } from "../src/console/panels/automation-edit.mjs";
import { TAKE_BACK_TRY_MS } from "../../worker/src/protected-change-store.mjs";
import { CHANGE_WORDS, changeActions } from "../src/console/protected-change-part.mjs";
import { answerTargetForChat } from "../src/chat-reads.mjs";
import { runQuestion } from "../src/console/panels/run.mjs";
import { REQUEST_WORDS } from "../src/console/panels/request.mjs";
import { resolveSearch } from "../src/console/search.mjs";
import { needsYouRequestIds } from "../src/console/needs-you.mjs";
import { needsCountOf, needsOf, sideOf } from "../src/console/panels/overview.mjs";
import { drawNeeds, needsFleet } from "./helpers/needs-goldens.mjs";
import { pauseReads, paused } from "./helpers/pause-goldens.mjs";
import { TASKS_NOW, active, drawTasks, tasksSnapshot } from "./helpers/task-goldens.mjs";
import { TODO_ID, onHome, todoFleet, todoRecord, todoSnapshot } from "./helpers/todo-acts-goldens.mjs";
import { ASK, ASK_TEXT, drawTask, gh, taskFleet } from "./helpers/task-page-goldens.mjs";
import { BESIDE, CHANGE, CHANGE_COMMIT, CHANGE_DIGEST, CHANGE_DRAW, CHANGE_JOB, CHANGE_PLAN, CHANGE_REQUEST, CHANGE_ROW, TAKE_BACK_PLAN, applied, changeData, drawBeside, drawChange, textsOf } from "./helpers/protected-change-goldens.mjs";

// A change to a protected file on the console (issue #1571, REQ-PROTECTED-CHANGE, the WorkTask card): who reads its lines, what a person
// is offered under them, what each form posts, and that nothing a file or pi wrote is markup or pi-dispatch's own word.

const main = (page) => page.slice(page.indexOf("<main"), page.indexOf("</main>"));
const text = (markup) => markup.replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const draw = async (name) => main(await CHANGE_DRAW[name]());
const actions = (markup) => [...markup.matchAll(/data-action="([^"]+)"/g)].map((m) => m[1]);
const field = (name, value) => `name="${name}" value="${value}"`;

test("an operator reads the question, the three facts and the lines, and approves exactly those: the form names the request and the digest of what was drawn", async () => {
  const page = await draw("task-change.operator");
  const said = text(page);
  for (const words of ["Approve a change", CHANGE_WORDS.why, "What changes 1 file, 5 lines added nothing removed", "What it can reach No new secret, no new permission It starts one image from outside, postgres:17.2, not pinned to a digest", "To undo it One click until #184 merges", CHANGE_WORDS.only]) assert.ok(said.includes(words), words);
  assert.match(page, /<span class="d-add">        image: postgres:17\.2<\/span>/, "a line as it stands, its spaces with it");
  assert.match(page, /<span class="d-gap">Lines 4 to 9<\/span>/);
  assert.ok(page.includes('<div class="diff diff--read">') && !page.includes('<div class="diff">'), "and it wraps: no end of a line stands out of sight");
  assert.deepEqual(actions(page), ["change-approve", "parked-answer"]);
  assert.ok(page.includes(field("requestId", CHANGE_REQUEST)) && page.includes(field("digest", CHANGE_DIGEST)) && page.includes(field("jobId", CHANGE_JOB)));
  assert.ok(!/value="approve"/.test(page), "no other way to approve stands on the page");
  assert.ok(!said.includes("advisory") && !said.includes("What an approval cannot do"), "its gate is the worker's own");
  // Something else is the person's words, a decline its own, with a reason or without.
  assert.match(page, /<div class="field" data-with="_words"><label[^>]*>What should it be instead\?/);
  assert.match(page, /value="decline" data-key="decision"/);
});

test("a viewer reads that a change waits and for how long; a read-only console draws the lines and no way to act", async () => {
  for (const name of ["task-change.viewer", "needs-change.viewer"]) {
    const page = await draw(name);
    const said = text(page);
    assert.ok(said.includes("Approve a change") && /19m/.test(said), name);
    for (const never of ["postgres", ".github", "d-add", "1 file", "5 lines", "real database", CHANGE_DIGEST, CHANGE_REQUEST, "change-approve", "data-action"]) assert.ok(!page.includes(never), `${name}: ${never}`);
  }
  const page = await draw("task-change-read-only.operator");
  assert.ok(page.includes("d-add") && text(page).includes("What it can reach No new secret"));
  for (const never of ["change-approve", "parked-answer", CHANGE_WORDS.only, CHANGE_WORDS.unseen]) assert.ok(!page.includes(never), never);
  const done = main(await drawChange(CHANGE, { row: null, changes: [applied()], role: "viewer" }));
  for (const never of [CHANGE_COMMIT.slice(0, 7), ".github", CHANGE_WORDS.approved]) assert.ok(!done.includes(never), never);
  assert.ok(!main(await drawChange(CHANGE, { row: null, changes: [applied()], readOnly: true })).includes("change-take-back"));
});

test("a long change is folded, and Approve is offered once every line of every file was drawn", async () => {
  const [short, all] = [await draw("task-change-long.operator"), await draw("task-change-all.operator")];
  const rows = (page) => [...page.matchAll(/<span class="d-(?:add|del|ctx|gap)">/g)].length;
  assert.equal(rows(short), APPROVED_LINES_SHOWN);
  assert.deepEqual(actions(short), ["parked-answer"], "words and a decline need no more lines");
  assert.ok(text(short).includes(CHANGE_WORDS.unseen));
  assert.match(short, /href="\/tasks\/[^"]*\?lines=all"/);
  assert.equal(rows(all), 22);
  assert.deepEqual(actions(all), ["change-approve", "parked-answer"]);
  const said = text(all);
  for (const words of [".github/workflows/ship.yml, a new file", ".pi/old.md, removed", "It may now write to pull requests", "It reads the secret DEPLOY_KEY", "It changes who has to review web/", "Every later job of api reads this file", "acme-tools/setup@v3, which is not pinned to a commit", "CODEOWNERS: it has letters that can look like others", "* @acme/a<U+200B>ll", "web/ @acme/w\u0435b (a Windows line end)", "(no line end)", "Lines 1 to 13", ".github/hooks/check, a new file, can be run as a program"]) assert.ok(said.includes(words), words);
});

test("what stopped it stands over the lines, and the patch goes to a page only where a person has to apply it by hand", async () => {
  assert.ok(text(await draw("task-change-moved.operator")).includes("The branch moved first Nothing was applied. These are the lines as they would be now."));
  const page = await draw("task-change-identity.operator");
  assert.ok(text(page).includes("The merge identity can't push it") && page.includes("+++ b/.github/workflows/test.yml"));
  assert.match(page, /href="https:\/\/github\.com\/edgehero\/pi-dispatch\/blob\/main\/docs\/merge-grant\.md#what-the-merge-identity-needs"/);
  assert.deepEqual(actions(page), ["change-approve", "parked-answer"], "approved again once the permission is on");
  const record = (last) => ({ change: JSON.stringify({ v: 1, files: [], patch: "SECRET-SHAPED", ...(last ? { last: { word: last } } : {}) }) });
  for (const last of [null, "moved", "closed", "unreached"]) assert.ok(!JSON.stringify(changeShown(record(last))).includes("SECRET-SHAPED"), String(last));
  for (const word of CHANGE_BY_HAND) assert.equal(changeShown(record(word)).patch, "SECRET-SHAPED", word);
  // Known before anybody approves: which permission it is, where to read about it, and the patch.
  const without = await draw("task-change-workflows.operator");
  assert.ok(text(without).includes("The merge App has no Workflows permission") && text(without).includes(CHANGE_WORDS.permission) && without.includes("+++ b/.github/workflows/test.yml"));
  assert.deepEqual(actions(without), ["change-approve", "parked-answer"]);
  for (const bad of [null, {}, { change: "{" }, { change: JSON.stringify({ v: 2, files: [] }) }]) assert.equal(changeShown(bad), null);
  // Every word a worker leaves has its sentence, on the one page or the other.
  for (const word of CHANGE_LAST) assert.ok(Object.hasOwn(CHANGE_LAST_WORDS, word) || Object.hasOwn(TAKE_BACK_WORDS, word), word);
});

test("how it travels and how it is written are a change's own: no council, no draft and no To do on its page, and the commit and its checks come before pi", async () => {
  const [mine, theirs] = [text(main(await draw("task-change.operator"))), text(main(await draw("task-change.viewer")))];
  for (const said of [mine, theirs]) {
    assert.ok(!/council|votes|draft|To do|A set of questions|await_human_input|How an answer travels/i.test(said), said.match(/.{60}(?:council|votes|draft|To do|A set of questions|await_human_input|How an answer travels).{40}/i)?.[0]);
    assert.ok(!/puts the run back in line/.test(said));
    assert.match(said, /How it travels .*pi proposes .*It is checked .*sees? it .*It is applied .*one commit with exactly those lines, before any run starts.*Its checks run, then pi goes on .*in a new run and is told how they ended.*The merge/);
    assert.match(said, /The change the agent; pi-dispatch reads it off the branch/);
    assert.match(said, /patch with a change to a protected file alone/);
  }
  assert.ok(mine.includes("After your Confirm") && theirs.includes("After an operator's Confirm") && !/[Yy]our (?:Confirm|words)/.test(theirs));
  assert.match(mine, /Approving holds nothing until the checks of its commit are over, then 1 job slot and up to \$2\.00/);
  // A question beside it keeps its own words, with the change's part among them.
  const both = text(main(String(await CHANGE_DRAW["task-change-first.operator"]())));
  assert.ok(both.includes("A set of questions") && both.includes("The change the agent"));
});

test("what stands on the branch is said with its commit, who approved it and Take it back, until its pull request is over", async () => {
  const page = await draw("task-change-done.operator");
  assert.ok(text(page).includes("Applied to #184 Commit 7c2e9b4 on .github/workflows/test.yml , approved by ops at") && text(page).includes("pi goes on in a new run once its checks are over."));
  assert.deepEqual(actions(page), ["change-take-back"]);
  for (const [name, value] of [["kind", "github"], ["repo", "acme/api"], ["branch", "pi/issue-183"], ["requestId", CHANGE_REQUEST], ["commit", CHANGE_COMMIT]]) assert.ok(page.includes(field(name, value)), name);
  const of = async (over) => main(await drawChange(CHANGE, { row: null, changes: [applied(over)] }));
  assert.ok(text(await of({ went: 1 })).includes("pi went on after its checks."));
  for (const over of [{ state: "undoing", undo: { by: "sam", at: TASKS_NOW - 60_000, commit: "9".repeat(40) } }, { last: { word: "merged" } }, { last: { word: "closed" } }, { state: "applying" }, { state: "taken-back", undo: { by: "sam", commit: "9".repeat(40) } }]) assert.deepEqual(actions(await of(over)), [], JSON.stringify(over));
  assert.deepEqual(actions(await of({ last: { word: "changed-since" } })), ["change-take-back"]);
  assert.ok(text(await of({ last: { word: "changed-since" } })).includes(TAKE_BACK_WORDS["changed-since"]));
  assert.ok(!text(await of({ state: "applying", at: 0 })).includes("Being put on"), "one that never got there is not said to be on its way for ever");
  assert.ok(text(await of({ state: "applying", at: 0 })).includes(CHANGE_WORDS.unsure));
  assert.ok(!text(await of({ state: "applying", last: { word: "unreached" } })).includes(CHANGE_WORDS.approved), "the branch was read without it, and its request says so");
  assert.ok(text(page).includes(CHANGE_WORDS.checks) && !text(page).includes("Nothing runs, waits or asks"), "pi goes on by itself, so the task waits");
  for (const over of [{ went: 1 }, { last: { word: "identity" } }, { state: "taken-back" }]) assert.ok(!text(await of(over)).includes(CHANGE_WORDS.checks), JSON.stringify(over));
  assert.ok(text(main(await drawChange(CHANGE, { row: null, changes: { unreachable: true } }))).includes(CHANGE_WORDS.unread));
});

test("Needs you offers the way to the lines and a decline, and never an approval", async () => {
  const page = await draw("needs-change.operator");
  const said = text(page);
  assert.ok(said.includes("A change to a protected file: 1 file, 5 lines added") && said.includes(CHANGE_WORDS.see));
  assert.ok(/name="decision" value="decline"/.test(page) && !/value="approve"/.test(page) && !page.includes("change-approve"));
  assert.ok(!page.includes("d-add") && !page.includes("services:"), "and no line of it");
});

test("the lines and the names in them are text: markup in a path, a line, a secret's name or an image is escaped, and no word of a file is said as pi-dispatch's", async () => {
  const evil = '<img src=x onerror="alert(1)">';
  const f = { path: `.github/workflows/${evil}.yml`, before: null, after: { blob: "1".repeat(40), mode: "100644" }, rows: [{ t: "@", text: evil }, { t: "+", text: evil }], reach: { checked: true, items: [{ w: "secret", name: evil }, { w: "image", name: evil, pinned: false }, { w: "review-rule", name: evil }] } };
  const page = main(await drawChange({ ...CHANGE, files: [f], last: { word: "identity" }, patch: evil }));
  assert.ok(!page.includes("<img src=x"));
  assert.ok(text(page).includes(`It reads the secret ${evil}`));
});

test("what a line can reach is said for every word the worker has, and a word this console does not know is said as not checked", () => {
  const says = (items, over = {}) => reachSays({ path: "a", reach: { checked: true, items, ...over } }, { project: "api" });
  assert.deepEqual(says([]), { path: "a", says: ["No new secret, no new permission"], also: [] });
  assert.deepEqual(says([{ w: "permission", level: "write", name: "*" }]).says, ["It may now write to everything its token can reach"]);
  assert.deepEqual(says([{ w: "secret", name: "GITHUB_TOKEN" }]).says, ["It uses the workflow's own token"]);
  assert.deepEqual(says([{ w: "image", name: "a" }, { w: "image", name: "b" }, { w: "image", name: "c", pinned: true }]).also, ["It starts one image from outside, c", "It starts 2 images from outside, a and b, not pinned to a digest"]);
  assert.deepEqual(says([{ w: "trigger", name: "pull_request_target", outside: true }]).also, ["It now starts on pull_request_target, which somebody outside can cause"]);
  assert.deepEqual(says([{ w: "constructor", name: "x" }]).says, ["Not checked. Read the lines yourself"]);
  assert.deepEqual(says([], { checked: false }).says, ["Not checked. Read the lines yourself"]);
  assert.deepEqual(reachSays({ path: "a" }).says, ["Not checked. Read the lines yourself"]);
  assert.deepEqual(says([{ w: "command", count: 2 }], { more: 3 }).also, ["It runs 2 new commands", "And 3 more: read the lines"]);
  // Every word the worker's own reading can write is one of these.
  const workflow = "on: [pull_request_target, push]\npermissions: write-all\njobs:\n  a:\n    runs-on: self-hosted\n    environment: prod\n    container: node:22\n    steps:\n      - uses: ./x\n      - uses: a/b@v1\n      - uses: a/b@" + "1".repeat(40) + "\n      - run: x ${{ secrets.A }} ${{ toJSON(secrets) }} ${{ secrets[inputs.x] }}\n";
  for (const [path, was, now] of [[".github/workflows/a.yml", "", workflow], ["CODEOWNERS", "", "web/ @a\n"], ["AGENTS.md", "", "hi\n"], [".github/workflows/a.yml", workflow, ""]]) {
    const reach = reachOf({ path, before: was === "" ? null : {}, after: now === "" ? null : {}, beforeText: was, afterText: now, rows: now.split("\n").filter(Boolean).map((l) => ({ t: "+", text: l })) });
    assert.ok(reach.items.length > 0, path);
    assert.ok(!reachSays({ path, reach }).says.includes("Not checked. Read the lines yourself"), JSON.stringify(reach.items));
  }
  assert.deepEqual(changeCounts({ files: [1, 2], added: 0, removed: 1 }), { says: "2 files, 1 line removed", also: "nothing added" });
  assert.deepEqual(changeCounts({ files: [1], added: 1, removed: 2 }), { says: "1 file, 1 line added", also: "2 lines removed" });
});

test("the fleet chat reads that a change waits, no line of it, and drafts no answer to it", async () => {
  const data = await changeData({ chat: true });
  assert.ok(data.requestTexts.texts[CHANGE_REQUEST].summary.includes("real database"), "the request itself is read as any other");
  for (const load of [data, await changeData({ live: true, role: "viewer" })]) {
    assert.ok(!JSON.stringify(load).includes("image: postgres"), "and none of its lines");
    assert.equal(load.protectedChanges, undefined);
  }
  assert.ok(JSON.stringify(await changeData({})).includes("image: postgres"), "which a person's own page has");
  const d = { pages: { loadPageData: async () => ({ snapshot: { parked: [CHANGE_ROW] } }) }, pageDeps: {}, readOnly: () => false };
  const got = await answerTargetForChat({ jobId: CHANGE_JOB }, d, { role: "operator", person: "alice" });
  assert.match(got.refusal, new RegExp(`a change to a protected file, which a person looks at and answers on its page alone \\(/run\\?id=${CHANGE_JOB}\\)`));
});

test("a task with a question whose sandbox waits and another run's change is one task with two requests, each of its own kind, wherever it is counted", async () => {
  const item = gh("api", 131);
  const ask = { ...ASK, question: { ...ASK.question, mode: "fresh" } };
  const change = { ...CHANGE_ROW, target: "acme/api#131", jobId: "gh-other" };
  const running = [active("gh-2f6a", "acme/api#131", "api", TASKS_NOW - 40 * 60_000)];
  const alone = sideOf(await tasksSnapshot({ running, waiting: [], parked: [ask] }), TASKS_NOW);
  for (const parked of [[ask, change], [change, ask]]) {
    const s = await tasksSnapshot({ running, waiting: [], parked });
    assert.deepEqual(Object.entries(s.work.cards).flatMap(([lane, cards]) => cards.filter((c) => c.item === item).map(() => lane)), ["you"], "one card, with its person");
    assert.deepEqual(sideOf(s, TASKS_NOW).projects, alone.projects, "the sidebar's number counts tasks");
    const texts = { ...textsOf(CHANGE), [ASK.question.id]: ASK_TEXT };
    const page = main(String(await drawTask(item, { snapshot: s, fleet: (x) => taskFleet(x, { texts, over: { ...pauseReads(paused()), changesOn: async () => ({ changes: [] }) } }) })));
    assert.ok(text(page).includes("2 requests, the oldest first"));
    assert.deepEqual([(page.match(/data-action="change-approve"/g) ?? []).length, (text(page).match(/pi keeps its place for/g) ?? []).length], [1, 1], "the lines are approved, and one sandbox waits");
    assert.match(text(page), /pi goes on in the same sandbox, from where it stopped/);
    const needs = async (kind) => main(String(await drawNeeds({ snapshot: s, role: "operator", query: `kind=${kind}`, fleet: { ...needsFleet(s), requestTexts: async () => ({ texts }) } }))).split("<tr").filter((row) => row.includes('title="acme/api#131"')).map(text);
    const rows = [await needs("decide"), await needs("do"), await needs("change")];
    assert.deepEqual(rows.map((of) => of.map((row) => [row.includes("Decision"), row.includes(CHANGE_WORDS.see)])), [[[true, false]], [], [[false, true]]], "one row a request, each under its own kind, and never one for both");
    const fleet = { snapshot: async () => s, runById: async () => ({ missing: true }) };
    assert.deepEqual(await resolveSearch(fleet, "api#131", "operator"), { page: "task", query: { item } });
  }
});

test("a change waits with its run over: the page says a new run goes on and never that a sandbox keeps its place", async () => {
  const page = text(await draw("task-change.operator"));
  assert.match(page, /each answer starts one more run, with a limit of its own/);
  assert.doesNotMatch(page, /keeps its place|same sandbox|Paused/);
  assert.match(text(main(String(await CHANGE_DRAW["task-change-done.operator"]()))), /pi goes on in a new run once its checks are over/);
});

test("nothing is said of a branch nobody read: not that it was applied, and never that it was not", async () => {
  const said = text(await draw("task-change-unread.operator"));
  assert.ok(said.includes("Nobody can say yet whether it was applied") && said.includes("looks first, so it is never on the branch twice"));
  assert.ok(!said.includes("Nothing was applied") && !said.includes("nothing was applied"), said.slice(0, 400));
  assert.ok(said.includes("On its way to #184, and not seen there"));
  for (const [word, [, body]] of Object.entries(CHANGE_LAST_WORDS)) assert.equal(/othing (?:was|can be) applied/.test(body), word !== "unread", word);
});

test("a take back that gave up says why and is offered again, by the worker's word or once its time is over", async () => {
  const page = await draw("task-change-stuck.operator");
  assert.ok(text(page).includes(TAKE_BACK_WORDS.unreached));
  assert.deepEqual(actions(page), ["change-take-back"]);
  const over = (ms) => drawChange(CHANGE, { row: null, changes: [applied({ state: "undoing", undo: { by: "sam", at: TASKS_NOW - ms, commit: "9".repeat(40) } })] }).then((p) => main(String(p)));
  assert.deepEqual([actions(await over(TAKE_BACK_TRY_MS - 1)), actions(await over(TAKE_BACK_TRY_MS))], [[], ["change-take-back"]]);
  assert.ok(text(await over(TAKE_BACK_TRY_MS)).includes(CHANGE_WORDS.stuck));
});

test("a file's mode is said where no line shows it, in the facts, beside its name and in the preview", async () => {
  const side = (mode) => ({ blob: "1".repeat(40), mode });
  const [plain, run] = [side("100644"), side("100755")];
  assert.deepEqual([modeSays({ before: null, after: plain }), modeSays({ before: plain, after: plain }), modeSays({ before: run, after: null })], [null, null, null]);
  assert.deepEqual([modeSays({ before: null, after: run }), modeSays({ before: run, after: run }), modeSays({ before: plain, after: run }), modeSays({ before: run, after: plain })], ["can be run as a program", "can be run as a program", "can now be run as a program", "can no longer be run as a program"]);
  assert.ok(text(await draw("task-change-long.operator")).includes(".github/hooks/check can be run as a program"), "in the facts, so also where the file itself is folded away");
  const preview = async (over) => {
    const rm = { planChangeApprove: async () => ({ plan: { ...CHANGE_PLAN, ...over } }) };
    const [approve] = changeActions({ planned: (got) => got, funnelResult: (x) => x, text: (body, name) => body[name] });
    return (await approve.preview({ requestId: "r", digest: "d" }, { a: { rm, paths: {} }, now: () => 0, session: { name: "ops" } })).summary.join("\n");
  };
  assert.match(await preview({ modes: [".husky/pre-commit can be run as a program"], paths: [".husky/pre-commit"] }), /It covers the file's mode too: \.husky\/pre-commit can be run as a program/);
  assert.match(await preview({}), /pi's own token cannot push this file, before or after/);
  const says = (paths, forge = "github") => pushSays({ forge, paths });
  assert.deepEqual([says(["AGENTS.md"]), says(["AGENTS.md", "CODEOWNERS"]), says([".github/workflows/a.yml", "AGENTS.md"]), says([".github/workflows/a.yml"], "forgejo")],
    ["pi is told not to push it itself", "pi is told not to push them itself", "pi's own token cannot push the workflow file, and pi is told not to push the other one itself", "pi is told not to push it itself"]);
  assert.deepEqual([linesSay({ from: 4, to: 9 }), linesSay({ from: 1, to: 1 }), linesSay({})], ["Lines 4 to 9", "Line 1", ""]);
});

test("the Edit tab says beside its one field for it what the gate does, what it needs on GitHub, and that it is off elsewhere", () => {
  const page = readFileSync(new URL("./fixtures/console/panels/automation-edit.operator.html", import.meta.url), "utf8");
  assert.ok(text(page).includes(gatesSay()), "in the row that sets it");
  const schedule = readFileSync(new URL("./fixtures/console/panels/automation-edit-schedule.operator.html", import.meta.url), "utf8");
  assert.ok(!schedule.includes("run.gates takes"), "a schedule has no pull request to put it on");
  assert.ok(gatesSay().endsWith(" It needs run.resume, and the merge App needs Workflows: Read and write on GitHub for a workflow file.") && gatesSay("it is off here").endsWith(" It needs run.resume. It is off here."));
});

test("a long removed line says that all of it goes, and a take back that goes on says that it looks first", async () => {
  const cut = (t) => ({ ...CHANGE, files: [{ ...CHANGE.files[0], rows: [{ t, text: "x", cut: 12 }] }] });
  const says = async (t) => text(main(await drawChange(cut(t))));
  assert.ok((await says("-")).includes("12 more characters, removed with it"));
  assert.ok((await says(" ")).includes("12 more characters, unchanged"));
  const back = changeActions({ planned: (got) => got, funnelResult: (x) => x, text: (body, name) => body[name] })[1];
  const lines = async (again) => (await back.preview({}, { a: { rm: { planChangeTakeBack: async () => ({ plan: { ...TAKE_BACK_PLAN, again } }) }, paths: {} }, now: () => 0, session: { name: "ops" } })).summary.join("\n");
  assert.match(await lines(true), /The branch is read first, so nothing is taken back twice/);
  assert.doesNotMatch(await lines(false), /read first/);
});

test("a question whose answer would start a run beside a change has no box in any state of it: its task, its row and its run say what comes first, and it still counts", async () => {
  const row = (first) => ({ ...BESIDE, first });
  for (const state of APPROVAL_FIRST_STATES) {
    const first = { change: true, state };
    const said = answerFirstText(first);
    const page = main(await drawBeside(first, { row: null }));
    assert.deepEqual([actions(page), text(page).split(said).length - 1, text(page).includes(REQUEST_WORDS.later)], [["question-withdraw", "change-take-back"], 1, true], state);
    assert.ok(!page.includes("wf-answer") && !/name="(?:text|choice)"/.test(page), state);
    const s = await tasksSnapshot({ parked: [CHANGE_ROW, row(first)] });
    const texts = { ...textsOf(CHANGE), [ASK.question.id]: ASK_TEXT };
    const needs = main(String(await drawNeeds({ snapshot: s, role: "operator", fleet: { ...needsFleet(s), requestTexts: async () => ({ texts }) } })));
    const mine = needs.split("<tr").find((r) => r.includes("Per API key, or per account")).split("</tr>")[0];
    assert.ok(text(mine).includes(said) && text(mine).includes("Open its task"), text(mine));
    assert.deepEqual([actions(mine), text(mine).replace(said, "").includes("Answer")], [[], false], state);
    // The board: its card where the question is the one it draws, and the task beside it.
    const alone = await tasksSnapshot({ parked: [row(first)] });
    const board = async (query) => String(await drawTasks({ snapshot: alone, query, fleet: { ...taskFleet(alone, { texts }), parkedAnswerCheck: async () => ({ ok: true }) } }));
    const card = (await board("")).split("<article").find((a) => a.includes("Per API key, or per account"));
    assert.deepEqual([text(card).includes(said), text(card).includes("Open its task"), actions(card)], [true, true, []], `${state}: ${text(card)}`);
    const beside = await board(`open=${encodeURIComponent("github:acme/api#183")}`);
    const side = beside.slice(beside.indexOf("wf-x"));
    assert.deepEqual([text(side).includes(said), actions(side).filter((a) => a !== "question-withdraw")], [true, []], `${state}: ${text(side).slice(0, 600)}`);
    // One number (issue #1573): it is still a person's to decide, beside the change that is theirs to approve.
    const counted = needsCountOf(needsOf(s, { now: TASKS_NOW })).kinds;
    assert.deepEqual([counted.decide, counted.change, ...["decide", "change"].map((of) => needsYouRequestIds(s, TASKS_NOW, of).questions.length)], [1, 1, 1, 0], state);
    const free = await tasksSnapshot({ parked: [CHANGE_ROW, row(undefined)] });
    assert.deepEqual(sideOf(s, TASKS_NOW), sideOf(free, TASKS_NOW), "counted as before: nobody but a person can answer it");
  }
  // The same page once the change is over, and beside a sandbox that takes the answer itself.
  assert.ok(actions(main(await drawBeside(undefined))).includes("question-answer"));
  const live = main(await drawBeside({ change: true, state: "waits" }, { over: pauseReads(paused()) }));
  assert.ok(actions(live).includes("question-answer") && !text(live).includes(REQUEST_WORDS.later));
  const viewer = await draw("task-change-first.viewer");
  assert.ok(!text(viewer).includes("a protected file first"), "and a viewer reads that it waits, and not for what");
  const record = { v: 1, jobId: BESIDE.jobId, kind: "github", target: BESIDE.target, project: "api", outcome: "completed", reason: "awaiting-input", startedAt: "2026-10-08T15:00:00Z", endedAt: "2026-10-08T15:10:00Z", question: { id: BESIDE.question.id, generation: 1, role: "ask", mode: "fresh", cue: "decision" } };
  const run = (answerFirst) => String(runQuestion({ page: "run", role: "operator", readOnly: false, query: { id: BESIDE.jobId }, env: {}, now: TASKS_NOW, pages: [], data: { now: TASKS_NOW, run: { record }, chat: { mode: null }, question: { question: { ...BESIDE.question, kind: "github", target: BESIDE.target, askedRunId: BESIDE.jobId, askedAt: BESIDE.parkedAt } }, requestTexts: { texts: { [BESIDE.question.id]: ASK_TEXT } }, questionChoices: { choices: { [BESIDE.question.id]: [{ key: "per-key", label: "Per API key" }] }, words: {} }, ...(answerFirst ? { answerFirst } : {}) } }));
  const first = { change: true, state: "working" };
  assert.ok(actions(run()).includes("question-answer"), text(run()));
  const closed = run({ refusal: answerFirstText(first), first });
  assert.ok(text(closed).includes(answerFirstText(first)) && !actions(closed).includes("question-answer"), text(closed));
});

test("a commit that somebody pushed over is not said to be applied, and its take back says so too", async () => {
  const page = text(await draw("task-change-over.operator"));
  assert.ok(page.includes(`Pushed over on #${CHANGE.pr}`) && page.includes(TAKE_BACK_WORDS.dropped));
  assert.ok(!page.includes(`Applied to #${CHANGE.pr}`) && !page.includes("pi goes on in a new run once its checks are over"));
  assert.ok(text(await draw("task-change-done.operator")).includes(`Applied to #${CHANGE.pr}`));
});

test("a To do beside a change that waits says what comes first and offers no report, on Home and in Needs you alike", async () => {
  const first = { change: true, state: "waits" };
  const snapshot = await todoSnapshot(todoRecord());
  const beside = { ...snapshot, parked: snapshot.parked.map((p) => (p.question?.id === TODO_ID ? { ...p, first } : p)) };
  const said = answerFirstText(first, { report: true });
  const reports = (page) => [...page.matchAll(/href="([^"]*)"/g)].map((m) => m[1]).filter((href) => /[?&;]do=/.test(href) && href.includes("93"));
  const [plain, held] = await Promise.all([snapshot, beside].map((s) => drawNeeds({ snapshot: s, query: "kind=do", fleet: { ...needsFleet(s), ...todoFleet(s, todoRecord()) } })));
  assert.deepEqual([reports(main(plain)).length > 0, text(main(plain)).includes(said)], [true, false]);
  assert.deepEqual([reports(main(held)), text(main(held)).includes(said)], [[], true]);
  assert.deepEqual([reports(main(await onHome(todoRecord()))).length > 0, reports(main(await onHome(todoRecord(), { first }))), text(main(await onHome(todoRecord(), { first }))).includes(said)], [true, [], true]);
});
