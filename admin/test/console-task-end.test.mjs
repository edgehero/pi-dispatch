import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { TASK_ENDS, TASK_END_REFUSALS, taskEndsOffered } from "@edgehero/pi-dispatch/follow-up";
import { finishDigest } from "@edgehero/pi-dispatch/finish-line";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { actionAgentPolicy } from "../src/action-policy.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import { END_WORDS, endChoiceText, endTagText, taskEndBody } from "../src/console/task-end-part.mjs";
import * as rm from "../src/read-model.mjs";
import { agentWorkRecord, workShown } from "../src/work-view.mjs";
import * as plans from "../src/write-plans.mjs";
import { END_DRAW, END_ITEM, END_VERDICT, endTask } from "./helpers/end-goldens.mjs";
import { FINISH } from "./helpers/finish-goldens.mjs";
import { HEAD, ITEM, memoryAsks, stopped } from "./helpers/follow-up-asks-fixture.mjs";
import { FOLLOW_ENTRY } from "./helpers/follow-up-goldens.mjs";
import { followedTask } from "./helpers/task-page-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { panelOf } from "./helpers/panel-of.mjs";

// Issue #1568 (REQ-TASK-ROUNDS): how a task ends, asked once on its page, and the one action that says it. What a round may cost, what
// holds it and what drops it are the follow-ups' own tests' (console-follow-up-asks.test.mjs).

const text = (html) => String(html).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const panel = panelOf;
const askOf = async (state) => panel(await END_DRAW[state](), "p-wkc-ask");
const radios = (markup) => [...markup.matchAll(/name="choice" value="([a-z]+)" data-key="choice"[^>]*?( checked)?>/g)].map((m) => `${m[1]}${m[2] ? "*" : ""}`);

function world(record = stopped(), { finish = null, ...store } = {}) {
  const dir = tempDir("console-task-end-");
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: join(dir, "settings.json") };
  fs.writeFileSync(paths.triggersPath, triggersFileText([FOLLOW_ENTRY], { triggers: [FOLLOW_ENTRY] }));
  fs.writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }] }));
  const { held, asks } = memoryAsks(record, store);
  const kept = { value: finish };
  const finishLine = {
    read: async () => (kept.down ? { unread: true } : { finish: kept.value, digest: finishDigest(kept.value) }),
    set: async (_item, { lines, was }) => { if (kept.down) return { error: "x" }; if (finishDigest(kept.value) !== was) return { set: false }; kept.value = { lines, by: "person", at: NOW, found: [] }; return { set: true }; },
  };
  const ctx = { a: { rm, plans, paths, env: {}, fleet: { followUpAsks: asks, finishLine, snapshot: async () => ({ active: [] }) } }, fs, session: { role: "operator", name: "ops" }, deps: {}, now: () => NOW };
  const action = actionNamed("task-end");
  return { held, kept, action, preview: (body) => action.preview({ item: ITEM, ...body }, ctx), confirm: (out) => action.apply({ payload: out.payload, target: out.target }, ctx) };
}

test("the question offers what can still be done, suggests by the worker's rule, and explains each choice beside it", async () => {
  // The card's own story: the last round found the same again, so a smaller change is suggested.
  const same = await askOf("task-end.operator");
  assert.match(text(same), /Nothing new in round 1 How should this task end\? Stopped: the reviewer found the same 3 things again on PR #823\. Round 1 3 findings went back to pi\. \$0\.42 Now The same 3 findings\. pi stopped by itself\. It cost \$1\.02 of its \$6\.00 limit, over 1 follow-up\./);
  assert.deepEqual(radios(same), ["last", "smaller*", "merge", "own"]);
  assert.equal(same.split("<em>suggested</em>").length, 2, "one suggestion");
  assert.ok(same.indexOf("Make it smaller") < same.indexOf("<em>suggested</em>"));
  for (const words of ["pi gets one more run, for what is left and nothing else.", "One review then looks at them alone.", "Shows what stays and what goes before it changes anything", "pi-dispatch opens an issue for each finding, or adds it where the same one is open.", "Merge it on GitHub. pi-dispatch merges nothing for this.", END_WORDS.ownDoes, END_WORDS.once]) assert.ok(text(same).includes(words), words);
  // Three rounds, each for something else: one last one is suggested, and one about security is advised against.
  const three = await askOf("task-end-rounds.operator");
  assert.match(text(three), /Round 1 2 failed checks went back to pi\. \$0\.31 Round 2 A conflict went back to pi\. \$0\.18 Round 3 3 findings went back to pi\. \$0\.42 Now 3 findings\. Nothing goes back by itself any more\./);
  assert.deepEqual(radios(three), ["last*", "smaller", "merge", "own"]);
  assert.match(text(three), /pi-dispatch advises against it: one of the findings is about security or safety\..*but not for one about security, which stays on this page\./);
  assert.ok(FINISH.lines.every((line) => three.includes(line)), "the finish line to change is the one that stands");
  // At its limit no round, on a conflict no merge, each with why.
  const limit = await askOf("task-end-limit.operator");
  assert.deepEqual(radios(limit), ["merge*"]);
  assert.match(text(limit), /One more round could pass the \$1\.50 this task may cost\. Raise that under Follow-ups on its automation, and it goes on from there\./);
  const conflict = await askOf("task-end-conflict.operator");
  assert.deepEqual(radios(conflict).filter((r) => r.startsWith("merge")), []);
  assert.match(text(conflict), /does not merge into the default branch, so nobody can merge it as it is\./);
  // One form for all of it: Close this task is its second button, so Enter is never a close.
  for (const markup of [same, limit]) {
    assert.equal(markup.split('data-action="task-end"').length, 2);
    assert.match(markup, /type="submit"[^>]*>(?:<svg[\s\S]*?<\/svg>)?Send answer<\/button><button class="btn" type="submit" name="choice" value="close"/);
  }
});

test("issue #1573: Merge it now says that a test only a person can do becomes an issue too", async () => {
  assert.match(text(panel(await endTask({ verdict: { ...END_VERDICT, yours: 1 } }), "p-wkc-ask")), /\. The same for the open test for a person\./);
  const body = (over) => text(String(taskEndBody({ item: "github:acme/web#538", f: { word: "stopped", why: "follow-up-repeat", cause: "review", try: 2, of: 3 }, rounds: [], n: 1, red: false, conflict: false, spentMicros: null, limitText: null, forge: "GitHub", lead: "Stopped.", detail: null, fold: null, finish: null, acts: true, viewer: false, ...over })));
  assert.doesNotMatch(body({}), /for a person/);
  assert.match(body({ yours: 1 }), /pi-dispatch opens an issue for the finding, or adds it where the same one is open\. The same for the open test for a person\./);
  assert.match(body({ yours: 2, n: 2, red: true, f: { word: "stopped", why: "follow-up-cap", cause: "checks", try: 4, of: 3 } }), /Its failed checks stay failed until someone fixes them\. pi-dispatch opens an issue for each open test for a person, or adds it where the same one is open\./);
});

test("a viewer reads the rounds and that a person decides, and a console that takes no changes offers none", async () => {
  const viewer = await askOf("task-end.viewer");
  assert.match(text(viewer), /found the same 3 things again on its pull request\. Round 1 3 findings went back to pi\. \$0\.42 .*A person decides how it ends\./);
  assert.ok(!/<form|<input|#823|No test covers/.test(viewer), "no form, no pull request by its number and nothing a review wrote");
  const only = await askOf("task-end-read-only.operator");
  assert.ok(!/<form|<input/.test(only) && text(only).includes("What it found, twice"));
});

test("after it nobody is asked: a round to come, one that left something, ready as it is, closing and refused each say so", async () => {
  const asked = await END_DRAW["task-end-asked.operator"]();
  assert.match(text(panel(asked, "p-wkc-states")), /Its last round is asked for A person ended this task: Make it smaller\. The next look at its pull request sends it, or it asks again how it ends\. Stop following/);
  assert.match(text(panel(asked, "p-wkc-done")), /Build now: in line .*Goes back to pi for its last round in a few minutes/);
  const left = await askOf("task-end-left.operator");
  assert.match(text(left), /Yours to finish.*Its last round is over: 3 findings are left on PR #823\..*Merge it on its forge, or Close this task/);
  assert.deepEqual([...left.matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]), ["task-end"], "one button, a close, and no question");
  assert.deepEqual(radios(left), []);
  const viewer = await askOf("task-end-left.viewer");
  assert.ok(text(viewer).includes("Its last round is over: 3 findings are left.") && !viewer.includes("data-action"));
  const merge = await END_DRAW["task-end-merge.operator"]();
  assert.match(text(panel(merge, "p-wkc-states")), /A person ended this task It merges as it is\. What its last review left stands in issues\./);
  assert.match(text(panel(merge, "p-wkc-done")), /You done: merge it as it is Merge waits for you: yours, on GitHub .*Merge on GitHub/);
  assert.match(text(panel(merge, "p-wkc-done")), /Done means .*Exports of an expired key count too: api#179 \./, "the issues, though nobody wrote a line");
  const close = await END_DRAW["task-end-close.operator"]();
  assert.match(text(panel(close, "p-wkc-done")), /You now: being closed Merge not needed: not merged pi-dispatch closes its pull request and its issue in a few minutes/);
  assert.match(text(await askOf("task-end-refused.operator")), /GitHub did not close it \(403\): close it there, or ask again\..* Why you A person ended this task with a close, and the forge refused it/);
  // A question that waits is answered first: it may change what is left.
  const running = await endTask({ followUp: { end: { choice: "last", at: NOW, sent: true }, word: "held", why: "in-flight", try: 2 } });
  assert.match(text(panel(running, "p-wkc-done")), /Build now: its last round/);
});

test("a round by a finish line of one's own sets the lines first, over the ones its page was drawn with, and asks for the round", async () => {
  const w = world(stopped(), { finish: { lines: ["Old line", "Kept line"], by: "pi", at: NOW, found: [] } });
  const was = finishDigest(w.kept.value);
  const out = await w.preview({ choice: "own", lines: "- Kept line\n- New line", was });
  assert.ok(out.payload, out.refusal);
  assert.match(out.summary.join("\n"), /^One last round by your finish line on web#538\n.*\nIt works to these lines, and a review judges the change by them alone\n1\. Kept line\n2\. New line\nNo longer: Old line\n/);
  assert.equal(w.action.confirmLabel(out), "One last round for up to $2.00");
  assert.equal(w.kept.value.lines[0], "Old line", "a preview writes nothing");
  assert.equal((await w.confirm(out)).ok, true);
  assert.deepEqual([w.kept.value.lines, w.kept.value.by, w.held.record.followUps.end.choice], [["Kept line", "New line"], "person", "own"]);
  for (const [body, words] of [[{ lines: "", was }, /Write at least one line/], [{ lines: "x" }, /was must name the lines/], [{ lines: "x", was: "f".repeat(64) }, /Done means changed since you read it/]]) assert.match((await world().preview({ choice: "own", ...body })).refusal, words);
  // The task moved on: neither is written. Its lines moved on: no round goes without them.
  const moved = world();
  const empty = finishDigest(null);
  const seen = await moved.preview({ choice: "own", lines: "One", was: empty });
  moved.held.record = { ...moved.held.record, pr: { ...moved.held.record.pr, head: "c".repeat(40) } };
  assert.match((await moved.confirm(seen)).invalid, /The pull request moved since the preview/);
  assert.equal(moved.kept.value, null);
  const other = world();
  const mine = await other.preview({ choice: "own", lines: "One", was: empty });
  other.kept.value = { lines: ["Someone else's"], by: "person", at: NOW, found: [] };
  assert.match((await other.confirm(mine)).invalid, /Done means changed since you read it/);
  assert.equal(other.held.record.followUps.end, undefined);
  // The round could not be asked for after the lines were set: both are said.
  const half = world(stopped(), { schedule: async () => "capped" });
  const answer = await half.confirm(await half.preview({ choice: "own", lines: "One", was: empty }));
  assert.deepEqual([answer.partial, /^Done means is set to your lines, and the last round was not asked for\. As many tasks are followed/.test(answer.invalid)], [true, true], JSON.stringify(answer));
});

test("a merge as it is and a close start no run and cost nothing: each says what the next look does on the forge, and is written as ended at once", async () => {
  const record = stopped({ verdicts: [{ head: HEAD, pr: 540, verdict: "reject", count: 2, at: NOW }] });
  const w = world(record);
  const merge = await w.preview({ choice: "merge" });
  assert.deepEqual([merge.free, merge.danger, merge.costNote], [true, undefined, undefined]);
  assert.match(merge.summary.join("\n"), /^Merge web#538 as it is\nYou merge PR #540 on GitHub: pi-dispatch merges nothing for this\nA check failed on it, so pi-dispatch advises against it\nAt the next look pi-dispatch opens an issue for each of the 2 things its last review found, or adds it as a comment where the same one is open\. Anyone who reads the repository can read that\. A security finding gets none/);
  // Issue #1573: a test only a person can do becomes one too, beside the findings or alone, whatever the verdict.
  const tests = async (over) => (await world(stopped({ verdicts: [{ head: HEAD, pr: 540, verdict: "reject", count: 2, at: NOW, ...over }] })).preview({ choice: "merge" })).summary;
  const one = "It opens an issue for the open test for a person";
  assert.deepEqual([merge.summary.some((line) => line === null || /for a person/.test(line)), (await tests({ yours: 1 })).filter((line) => line === `${one} too, in the same way`).length], [false, 1]);
  for (const alone of [{ count: 0, yours: 1 }, { verdict: "approve", count: 0, yours: 1 }]) assert.deepEqual((await tests(alone)).slice(3), [`${one}, or adds it as a comment where the same one is open`, "Nothing goes back to pi and this task does not ask again"]);
  assert.ok((await tests({ count: 0 })).includes("Its last review left nothing that becomes an issue"));
  assert.equal(w.action.confirmLabel(merge), "Merge it as it is");
  assert.equal((await w.confirm(merge)).ok, true);
  assert.deepEqual([w.held.record.followUps.end, w.held.record.followUps.again, w.held.record.followUps.state.why], [{ choice: "merge", at: NOW, pr: 540, head: HEAD }, null, "ended"]);
  // Once: whatever they ask now, somebody said it already.
  for (const choice of TASK_ENDS) assert.equal((await w.preview({ choice })).refusal, TASK_END_REFUSALS.ended, choice);
  const c = world(record);
  const close = await c.preview({ choice: "close" });
  assert.deepEqual([close.free, close.danger], [true, true]);
  assert.match(close.summary.join("\n"), /^Close web#538\nAt the next look pi-dispatch closes PR #540 and web#538 on GitHub, without merging\. The branch stays\nIt says so in one comment on the pull request/);
  assert.equal((await c.confirm(close)).ok, true);
  assert.equal(c.held.record.followUps.end.choice, "close");
  assert.match((await world(stopped({ mergeable: "conflict" })).preview({ choice: "merge" })).refusal, /nobody can merge it as it is/);
  assert.match((await world().preview({ choice: "later" })).refusal, /choice must be one of last, smaller, own, merge, close/);
});

test("it is a person's alone, by one name, and every choice has its words", () => {
  const policy = actionAgentPolicy("task-end");
  assert.deepEqual([policy.mode, [...policy.tools]], ["person", []]);
  assert.ok(TASK_ENDS.every((choice) => typeof endChoiceText(choice) === "string"));
  assert.deepEqual([{ why: "follow-up-cap", try: 4 }, { why: "follow-up-cap", try: 2 }, { why: "follow-up-cap", try: 1 }, { why: "follow-up-cap", try: 1, full: true }, { why: "follow-up-repeat", try: 3 }, { why: "follow-up-item-spend", try: 3 }].map(endTagText), ["All 3 rounds used", "Its 1 round is used", "No round is left", "At the most runs a task gets", "Nothing new in round 2", "At its limit"]);
  assert.deepEqual(Object.keys(taskEndsOffered({ why: "follow-up-cap" }).offered), [...TASK_ENDS]);
});

test("the record's rounds and how it ended reach a page and an agent's copy as closed words and numbers", () => {
  const sent = stopped().followUps.sent.map((s, i) => ({ ...s, n: i + 1 }));
  const record = { ...stopped({ runs: [{ runId: sent[1].jobId, settledMicros: 420_000, endedAt: NOW, cause: "follow-up", outcome: "completed", final: true }] }, { sent, end: { choice: "close", at: NOW, pr: 540, head: HEAD, refused: 403 }, state: { word: "stopped", why: "ended", cause: "checks", try: 4, of: 3, at: NOW } }) };
  const shown = workShown(record);
  assert.deepEqual(shown.rounds.map((r) => [r.cause, r.n, r.micros]), [["checks", 1, null], ["checks", 2, 420_000], ["checks", 3, null]]);
  assert.deepEqual(shown.followUps.end, { choice: "close", at: NOW, refused: 403 });
  const copy = agentWorkRecord(shown);
  assert.deepEqual([copy.rounds, copy.followUps.end], [shown.rounds, shown.followUps.end]);
  assert.ok(!JSON.stringify([shown.rounds, shown.followUps]).includes(HEAD), "no commit and no signature");
  assert.deepEqual(agentWorkRecord({ ...shown, rounds: [{ cause: "<b>", n: "x", runId: "../", end: "later" }], followUps: { ...shown.followUps, end: { choice: "later" } } }).rounds, [{ cause: null, n: null, at: null, runId: null, micros: null }]);
  assert.equal(END_ITEM.startsWith("github:"), true);
});

test("Stop this task closes it too, wherever its end is a person's, for an operator who may act", async () => {
  const acts = (page) => [...panel(page, "p-wt-head").matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(acts(await followedTask(704)), ["task-end"], "its rounds ended");
  assert.match(panel(await followedTask(704), "p-wt-head"), /name="choice" value="close"/);
  assert.deepEqual(acts(await followedTask(704, {}, { role: "viewer" })), []);
  assert.deepEqual(acts(await followedTask(706)), [], "someone else pushed to it: that is not its end");
});
