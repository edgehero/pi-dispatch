import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { APPROVAL_FIRST_STATES, answerFirstText } from "@edgehero/pi-dispatch/approval-first";
import { reachOf } from "@edgehero/pi-dispatch/protected-reach";
import { APPROVED_LINES_SHOWN, CHANGE_BY_HAND, CHANGE_LAST_WORDS, TAKE_BACK_WORDS, changeCounts, changeShown, linesSay, modeSays, pushSays, reachSays } from "../src/protected-change-view.mjs";
import { CHANGE_LAST, CHECKS_WAIT_MS } from "../../worker/src/protected-change.mjs";
import { gatesSay } from "../src/console/panels/automation-edit.mjs";
import { TAKE_BACK_TRY_MS } from "../../worker/src/protected-change-store.mjs";
import { CHANGE_WORDS, changeActions, changeReach, changeTitle, reachTable } from "../src/console/protected-change-part.mjs";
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
import { ASK, ASK_TEXT, GATE, drawTask, gh, taskFleet } from "./helpers/task-page-goldens.mjs";
import { BESIDE, CHANGE, CHANGE_COMMIT, CHANGE_DIGEST, CHANGE_DRAW, CHANGE_JOB, CHANGE_PLAN, CHANGE_REQUEST, CHANGE_ROW, TAKE_BACK_PLAN, applied, changeData, drawBeside, drawChange, drawDeclined, RECORD, textsOf } from "./helpers/protected-change-goldens.mjs";

// A change to a protected file on the console (issue #1571, REQ-PROTECTED-CHANGE, the WorkTaskCalm card): who reads its lines, what a person
// is offered under them, what each form posts, and that nothing a file or pi wrote is markup or pi-dispatch's own word.

const main = (page) => page.slice(page.indexOf("<main"), page.indexOf("</main>"));
const text = (markup) => markup.replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const draw = async (name) => main(await CHANGE_DRAW[name]());
/** What a form posts: its own action, and that of a row with one of its own (the calm request's Approve and apply). */
const actions = (markup) => [...markup.matchAll(/data-action(?:-is)?="([^"]+)"/g)].map((m) => m[1]);
const field = (name, value) => `name="${name}" value="${value}"`;

test("an operator reads the question, the lines and what they can reach, and approves exactly those: the form names the request and the digest of what was drawn", async () => {
  const page = await draw("task-change.operator");
  const said = text(page);
  for (const words of ["Only a person can approve a change to this file.", "The 5 lines it adds, to 1 file", "What it can reach No new secret, no new permission. It starts one image from outside, postgres:17.2, not pinned to a digest. You can take it back with one press until #184 merges.", CHANGE_WORDS.approveDoes(184)]) assert.ok(said.includes(words), words);
  assert.match(page, /<span class="d-add">        image: postgres:17\.2<\/span>/, "a line as it stands, its spaces with it");
  assert.match(page, /<span class="d-gap">Lines 4 to 9<\/span>/);
  assert.ok(page.includes('<div class="diff diff--read">') && !page.includes('<div class="diff">'), "and it wraps: no end of a line stands out of sight");
  assert.deepEqual(actions(page), ["parked-answer", "change-approve"]);
  assert.ok(page.includes(field("requestId", CHANGE_REQUEST)) && page.includes(field("digest", CHANGE_DIGEST)) && page.includes(field("jobId", CHANGE_JOB)));
  assert.equal((page.match(/value="approve"/g) ?? []).length, 1, "one way to approve stands on the page");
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
  for (const never of ["change-approve", "parked-answer", CHANGE_WORDS.approveDoes(184), CHANGE_WORDS.unseen]) assert.ok(!page.includes(never), never);
  const done = main(await drawChange(CHANGE, { row: null, changes: [applied()], role: "viewer" }));
  for (const never of [CHANGE_COMMIT.slice(0, 7), ".github", CHANGE_WORDS.approved]) assert.ok(!done.includes(never), never);
  assert.ok(!main(await drawChange(CHANGE, { row: null, changes: [applied()], readOnly: true })).includes("change-take-back"));
});

test("its task's page says what follows an approval, to whoever may approve it, and what happened stands in the request", async () => {
  const page = await draw("task-change.operator");
  const said = text(page);
  assert.equal(CHECKS_WAIT_MS, 2 * 3_600_000, "the time the page names");
  assert.ok(said.includes("After you approve One commit on #184, in your name Its checks run 2 hours at most pi goes on in a new run Merge yours, on GitHub"), said);
  assert.ok(said.includes("You waits for you: a protected file"), "the step it stands at names what waits");
  assert.equal((page.match(/The first run asked for an approval/g) ?? []).length, 2, "in the request, and behind Everything that happened");
  assert.match(page, /id="p-wkc-way" data-panel><\/section>/, "so no panel says it again");
  assert.ok(said.includes("Applied none yet on this task"));
  for (const name of ["task-change.viewer", "task-change-read-only.operator"]) assert.ok(!text(await draw(name)).includes(CHANGE_WORDS.then), name);
  // With an earlier change on the branch the page draws that one, and never says there is none.
  const second = text(main(await drawChange(CHANGE, { changes: [applied()] })));
  assert.ok(second.includes(CHANGE_WORDS.approved) && !second.includes("none yet on this task"));
  const unread = text(main(await drawChange(CHANGE, { changes: null })));
  assert.ok(!unread.includes("none yet on this task"), "nobody read whether there is one");
});

test("the heading over the lines counts them, a mode alone is a change too, and each kind of line is read as the table says", () => {
  const files = [{}, {}];
  assert.deepEqual([changeTitle({ files: [{}], added: 1 }), changeTitle({ files, added: 9, removed: 2 }), changeTitle({ files, removed: 3 }), changeTitle({ files: [{}] })],
    ["The line it adds, to 1 file", "The 9 lines it adds and the 2 it removes, in 2 files", "The 3 lines it removes, from 2 files", "What it changes, in 1 file"]);
  const table = text(String(reachTable()));
  for (const words of ["ask for nothing new No new secret, no new permission", "have permissions: It may now write to pull requests", "name a secrets. value It reads the secret DEPLOY_KEY", "It runs acme-tools/setup@v3, which is not pinned to a commit", "are in CODEOWNERS It changes who has to review web/", "are in AGENTS.md or .pi/ Every later job reads this file", "Not checked. Read the lines yourself"]) assert.ok(table.includes(words), words);
});

test("a long change is folded, and Approve is offered once every line of every file was drawn", async () => {
  const [short, all] = [await draw("task-change-long.operator"), await draw("task-change-all.operator")];
  const rows = (page) => [...page.matchAll(/<span class="d-(?:add|del|ctx|gap)">/g)].length;
  assert.equal(rows(short), APPROVED_LINES_SHOWN);
  assert.deepEqual(actions(short), ["parked-answer"], "words and a decline need no more lines");
  assert.ok(text(short).includes(CHANGE_WORDS.unseen));
  assert.match(short, /href="\/tasks\/[^"]*\?lines=all"/);
  assert.equal(rows(all), 22);
  assert.deepEqual(actions(all), ["parked-answer", "change-approve"]);
  const said = text(all);
  for (const words of [".github/workflows/ship.yml, a new file", ".pi/old.md, removed", "It may now write to pull requests", "It reads the secret DEPLOY_KEY", "It changes who has to review web/", "Every later job of api reads this file", "acme-tools/setup@v3, which is not pinned to a commit", "The 16 lines it adds and the 1 it removes, in 4 files", CHANGE_WORDS.whyMany, "CODEOWNERS : It changes who has to review web/. It has letters that can look like others.", "* @acme/a<U+200B>ll", "web/ @acme/w\u0435b (a Windows line end)", "(no line end)", "Lines 1 to 13", ".github/hooks/check, a new file, can be run as a program"]) assert.ok(said.includes(words), words);
});

test("what stopped it stands over the lines, and the patch goes to a page only where a person has to apply it by hand", async () => {
  assert.ok(text(await draw("task-change-moved.operator")).includes("The branch moved first Nothing was applied. These are the lines as they would be now."));
  const page = await draw("task-change-identity.operator");
  assert.ok(text(page).includes("The merge identity can't push it") && page.includes("+++ b/.github/workflows/test.yml"));
  assert.match(page, /href="https:\/\/github\.com\/edgehero\/pi-dispatch\/blob\/main\/docs\/merge-grant\.md#what-the-merge-identity-needs"/);
  assert.deepEqual(actions(page), ["parked-answer", "change-approve"], "approved again once the permission is on");
  const record = (last) => ({ change: JSON.stringify({ v: 1, files: [], patch: "SECRET-SHAPED", ...(last ? { last: { word: last } } : {}) }) });
  for (const last of [null, "moved", "closed", "unreached"]) assert.ok(!JSON.stringify(changeShown(record(last))).includes("SECRET-SHAPED"), String(last));
  for (const word of CHANGE_BY_HAND) assert.equal(changeShown(record(word)).patch, "SECRET-SHAPED", word);
  // Known before anybody approves: which permission it is, where to read about it, and the patch.
  const without = await draw("task-change-workflows.operator");
  assert.ok(text(without).includes("The merge App has no Workflows permission") && text(without).includes(CHANGE_WORDS.permission) && without.includes("+++ b/.github/workflows/test.yml"));
  assert.deepEqual(actions(without), ["parked-answer", "change-approve"]);
  for (const bad of [null, {}, { change: "{" }, { change: JSON.stringify({ v: 2, files: [] }) }]) assert.equal(changeShown(bad), null);
  // Every word a worker leaves has its sentence, on the one page or the other.
  for (const word of CHANGE_LAST) assert.ok(Object.hasOwn(CHANGE_LAST_WORDS, word) || Object.hasOwn(TAKE_BACK_WORDS, word), word);
});

test("a change goes its own way: no council, no draft and no To do on its page, and what an approval holds is said with its checks", async () => {
  const [mine, theirs] = [text(main(await draw("task-change.operator"))), text(main(await draw("task-change.viewer")))];
  for (const said of [mine, theirs]) {
    assert.ok(!/council|votes|draft|To do|A set of questions|await_human_input|How an answer travels/i.test(said), said.match(/.{60}(?:council|votes|draft|To do|A set of questions|await_human_input|How an answer travels).{40}/i)?.[0]);
    assert.ok(!/puts the run back in line/.test(said));
  }
  assert.match(mine, /Approving holds nothing until the checks of its commit are over, then 1 job slot and up to \$2\.00/);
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

test("issue #1734: after Approve the page says where the change is, until pi went on with it", async () => {
  const steps = (html) => [...(/<ol class="sp">([^]*?)<\/ol>/.exec(String(html).slice(String(html).indexOf(CHANGE_WORDS.approved)))?.[1] ?? "").matchAll(/sp__s--(\w+)"[^>]*><i>[^]*?<\/i><b>([^<]*)<\/b><small>([^]*?)<\/small>/g)].map((m) => `${m[1]} ${m[2]}, ${text(m[3])}`);
  const of = async (over) => steps(await drawChange(CHANGE, { row: null, changes: [applied(over)] }));
  assert.deepEqual((await of({})).map((s) => s.replace(/ops, .*/, "ops").replace(/ +([ ,])/g, "$1")), ["done One commit, 7c2e9b4, by ops", "now Its checks run, 2 hours at most", "to pi goes on, in a new run", "to Merge, yours, on GitHub"]);
  assert.deepEqual((await of({ state: "applying" })).slice(0, 2), ["now One commit, in ops's name", "to Its checks run, 2 hours at most"]);
  // Whose the merge is, its own steps say; and nothing above them says that nothing runs.
  const applying = String(await draw("task-change-applying.operator"));
  assert.equal(steps(applying)[3], "to Merge, yours, on GitHub");
  assert.ok(text(applying).includes(CHANGE_WORDS.applying) && !text(applying).includes("Nothing runs, waits or asks"));
  for (const over of [{ went: 1 }, { state: "applying", at: 0 }, { last: { word: "dropped" } }, { last: { word: "merged" } }, { state: "undoing", undo: { by: "sam", at: TASKS_NOW } }, { state: "taken-back", undo: { by: "sam" } }]) assert.deepEqual(await of(over), [], JSON.stringify(over));
  // Two on one task: the newest is the one that is on its way.
  assert.deepEqual(steps(await drawChange(CHANGE, { row: null, changes: [applied({ went: 1 }), applied({ requestId: "f".repeat(64) })] })), []);
  assert.deepEqual(steps(await draw("task-change-done.viewer")), [], "a viewer reads no commit and no name");
});

test("issue #1734: while the checks of an approved change run, its page names the next request in its own words, and offers a message", async () => {
  const read = [];
  const of = async ({ role = "operator", changes = [applied()], parked = [GATE] } = {}) => {
    const snapshot = await tasksSnapshot({ parked });
    const fleet = (s) => { const f = taskFleet(s, { over: { changesOn: async () => ({ changes }) } }); return { ...f, requestTexts: async (ids, ...more) => { read.push(ids); return f.requestTexts(ids, ...more); } }; };
    return text(main(String(await drawTask(gh("api", 183), { role, snapshot, records: { [gh("api", 183)]: RECORD }, fleet, beside: { doneAsks: { of: async () => null, ready: async () => true } } }))));
  };
  const said = await of();
  assert.match(said, /Next: Raise this task's limit from \$5\.00 to \$8\.00 to finish 14 flaky tests\?/);
  assert.ok(said.includes("Tell me when it is done"));
  assert.ok(JSON.stringify(read).includes(GATE.approval.requestId));
  read.length = 0;
  assert.ok(!(await of({ changes: [applied({ went: 1 })] })).includes("Next:"));
  assert.ok(!(await of({ role: "viewer" })).includes("Next:"));
  assert.ok(!JSON.stringify(read).includes(GATE.approval.requestId), "read for nobody who sees no line of it");
});

test("issue #1734: after Decline the page says what pi does without it, with the way back while there is one", async () => {
  const page = main(String(await drawDeclined()));
  assert.ok(text(page).includes(`${CHANGE_WORDS.declined} \u201cNot in this pull request\u201d ${CHANGE_WORDS.declinedStays} ${CHANGE_WORDS.declinedBack}`), "with what the person wrote");
  assert.match(text(page), /Sent by \S+?\. .*is in line\./, "who sent it, and which run takes it");
  assert.deepEqual(actions(page), ["answer-withdraw"]);
  for (const opts of [{ taken: true }, { readOnly: true }]) {
    const said = text(main(String(await drawDeclined(opts))));
    assert.ok(said.includes(CHANGE_WORDS.declined) && !said.includes(CHANGE_WORDS.declinedBack), JSON.stringify(opts));
    assert.equal(said.includes("No undo: pi has your answer"), opts.taken === true, "a worker that took it has it for good");
  }
  assert.ok(!text(main(String(await drawDeclined({ role: "viewer" })))).includes(CHANGE_WORDS.declined));
});

test("Needs you has the lines and the three ways to answer them, as its task has", async () => {
  const page = await draw("needs-change.operator");
  const said = text(page);
  assert.ok(said.includes("The 5 lines it adds, to 1 file") && page.includes("d-add"));
  assert.deepEqual(actions(page), ["parked-answer", "change-approve"]);
  assert.ok(page.includes(field("digest", CHANGE_DIGEST)), "and an approval is of the lines on this page");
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

test("a file that asks for nothing new but starts something is named with it, never counted among the quiet ones", () => {
  const file = (path, items) => ({ path, reach: { checked: true, items } });
  const words = text(String(changeReach({ files: [file("a.yml", [{ w: "command", count: 2 }]), file("b.yml", []), file("c.yml", [])], added: 3, removed: 0, pr: 4 })));
  assert.match(words, /a\.yml *: No new secret, no new permission\. +It runs 2 new commands\./);
  assert.match(words, /The other 2 files: No new secret/);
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
    assert.ok(text(page).includes("Needs you 2"));
    assert.deepEqual([(page.match(/data-action-is="change-approve"/g) ?? []).length, (text(page).match(/pi keeps its place for/g) ?? []).length], [1, 1], "the lines are approved, and one sandbox waits");
    assert.match(text(page), /pi keeps its place for .* It wakes when you send\./);
    const needs = main(String(await drawNeeds({ snapshot: s, role: "operator", query: "kind=change", fleet: { ...needsFleet(s), requestTexts: async () => ({ texts }) } })));
    const rows = needs.slice(needs.indexOf('<nav class="qu"')).split("</nav>")[0].split("<li>").slice(1).map(text);
    assert.deepEqual([rows.filter((row) => row.includes("Per API key, or per account?")).length, rows.filter((row) => row.includes("Let CI run the export tests against a real database?")).length], [1, 1], "one row a request, and never one for both");
    assert.ok(needs.includes("d-add") && !needs.includes("question-answer"), "and the change opens as a change");
    const fleet = { snapshot: async () => s, runById: async () => ({ missing: true }) };
    assert.deepEqual(await resolveSearch(fleet, "api#131", "operator"), { page: "task", query: { item } });
  }
});

test("a change waits with its run over: the page says a new run goes on and never that a sandbox keeps its place", async () => {
  const page = text(await draw("task-change.operator"));
  assert.match(page, /Approving holds nothing until the checks of its commit are over, then 1 job slot/);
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
    const open = needs.slice(needs.indexOf('<article class="rq'), needs.indexOf("</article>"));
    assert.ok(text(open).includes("Per API key, or per account") && text(open).includes(said), text(open));
    assert.deepEqual([actions(open), /name="(?:text|choice)"/.test(open)], [[], false], state);
    // Tasks, where the question is the one that is open, and the task beside the board.
    const alone = await tasksSnapshot({ parked: [row(first)] });
    const board = async (query) => main(String(await drawTasks({ snapshot: alone, query, fleet: { ...taskFleet(alone, { texts }), parkedAnswerCheck: async () => ({ ok: true }) } })));
    for (const query of ["", `open=${encodeURIComponent("github:acme/api#183")}`]) {
      const drawn = await board(query);
      const one = drawn.slice(drawn.indexOf('<article class="rq'), drawn.indexOf("</article>"));
      assert.deepEqual([text(one).includes(said), actions(one)], [true, []], `${state}: ${query}: ${text(one).slice(0, 600)}`);
    }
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

test("a To do beside a change that waits says what comes first and offers no report", async () => {
  const first = { change: true, state: "waits" };
  const snapshot = await todoSnapshot(todoRecord());
  const beside = { ...snapshot, parked: snapshot.parked.map((p) => (p.question?.id === TODO_ID ? { ...p, first } : p)) };
  const said = answerFirstText(first, { report: true });
  const reports = (page) => [...page.matchAll(/href="([^"]*)"/g)].map((m) => m[1]).filter((href) => /[?&;]do=/.test(href) && href.includes("93"));
  const [plain, held] = await Promise.all([snapshot, beside].map((s) => drawNeeds({ snapshot: s, query: "kind=do", fleet: { ...needsFleet(s), ...todoFleet(s, todoRecord()) } })));
  assert.deepEqual([reports(main(plain)).length > 0, text(main(plain)).includes(said)], [true, false]);
  assert.deepEqual([reports(main(held)), text(main(held)).includes(said)], [[], true]);
  // Home answers only its first request; a To do among the others leads to Needs you, which says it.
  assert.deepEqual([reports(main(await onHome(todoRecord()))), reports(main(await onHome(todoRecord(), { first })))], [[], []]);
});
