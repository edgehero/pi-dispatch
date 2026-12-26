import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { finishDigest } from "@edgehero/pi-dispatch/finish-line";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { actionAgentPolicy } from "../src/action-policy.mjs";
import { PAGE_ASKABLE_ACTIONS, actionNamed } from "../src/console/actions.mjs";
import { FOLLOW_UP_ASK_ACTION_NAMES } from "../src/console/follow-up-ask-actions.mjs";
import { PAGES, countNeeds, loadPageData } from "../src/console/pages.mjs";
import { homeYou } from "../src/console/panels/home.mjs";
import { needsPageOf } from "../src/console/panels/needs.mjs";
import { FOLLOW_UP_STOPS, followUpPolicyOf, judgeFollowUp } from "@edgehero/pi-dispatch/follow-up";
import { followUpFactText, followUpAsksEnd, followUpNthText, followUpStopWhyText, followUpStoppedText, followUpTryText } from "../src/follow-up-words.mjs";
import * as rm from "../src/read-model.mjs";
import * as plans from "../src/write-plans.mjs";
import { HEAD, ITEM, SIG, memoryAsks, sentOne, stopped } from "./helpers/follow-up-asks-fixture.mjs";
import { FOLLOW_ENTRY, followEntry } from "./helpers/follow-up-goldens.mjs";
import { drawNeeds, goneChecks, goneSnapshot, needsFleet, needsSnapshot, raisedSnapshot } from "./helpers/needs-goldens.mjs";
import { FOLLOWED, NEEDY, TASKS_NOW, drawTasks, tasksSnapshot } from "./helpers/task-goldens.mjs";
import { ASK, TASK_DRAW, followedTask } from "./helpers/task-page-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1309 part 3: what a person does about a task whose follow-ups stopped, and since issue #1568 how it ends, asked once. A last
// round is one paid run past the limit, so it is previewed with its cost, refused wherever a look would drop it, and starts nothing
// itself: a worker's next look does, with every check an ordinary follow-up passes. Stop following only stops new runs, so it applies
// at once.

/** The three actions over a record in memory, the worker's own operations on it, and real files. */
function world(record = stopped(), { entry = FOLLOW_ENTRY, projects = [{ id: "web", members: ["github:acme/web"] }], env = {}, read = null, ...store } = {}) {
  const dir = tempDir("console-follow-up-asks-");
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: join(dir, "settings.json") };
  const put = (e) => fs.writeFileSync(paths.triggersPath, triggersFileText([e], { triggers: [e] }));
  put(entry);
  fs.writeFileSync(paths.projectsFile, JSON.stringify({ version: projects.some((p) => p.followUps === false) ? 3 : 1, projects }));
  const { held, asks } = memoryAsks(record, store);
  const finish = { value: null };
  const finishLine = { read: async () => ({ finish: finish.value, digest: finishDigest(finish.value) }), set: async (_item, { lines, was }) => { if (finishDigest(finish.value) !== was) return { set: false }; finish.value = { lines, by: "person", at: NOW, found: [] }; return { set: true }; } };
  const fleet = { finishLine, followUpAsks: { ...asks, ...(read === null ? {} : { read }) }, snapshot: async () => ({ active: [] }) };
  const ctx = { a: { rm, plans, paths, env, fleet }, fs, session: { role: "operator", name: "ops" }, deps: {}, now: () => NOW };
  const preview = (name, item = ITEM, more = {}) => actionNamed(name).preview({ item, ...(name === "task-end" && { choice: "last" }), ...more }, ctx);
  const confirm = (name, out) => actionNamed(name).apply({ payload: out.payload, target: out.target }, ctx);
  return { ctx, held, finish, put, preview, confirm, button: (name, out) => actionNamed(name).confirmLabel(out) };
}
const text = (out) => out.summary.join("\n");

test("one last round is one paid run past the rounds: its preview names the cost, the commit and what may still hold or drop it, and a Confirm only asks; a look sends it", async () => {
  const w = world();
  const out = await w.preview("task-end");
  assert.equal(actionNamed("task-end").paid, true);
  assert.notEqual(out.free, true);
  assert.equal(out.extra?.atOnce, undefined, "never applied at once");
  assert.equal(w.button("task-end", out), "One last round for up to $2.00");
  assert.equal(out.costNote, "It holds 1 job slot and up to $2.00 before its first token, in each dollar window that applies. A start lost to a crash may cost that again.");
  assert.match(text(out), /^One last round on web#538\npi goes back to it once, in the same session, for 1 failed check on PR #540 at commit 4f2a1c000000\nIt fixes what is left and nothing else\nIt had the 3 rounds its automation allows, so it goes once more only because a person asks\nAfter it nothing goes back to pi and this task does not ask again: you merge it or close it\n/);
  assert.match(text(out), /with every check any follow-up passes read again/);
  assert.match(text(out), /If anything else is pushed first, if it cannot go, or after an hour, it is dropped and the task asks again how it ends/);
  assert.match(text(out), /The task cost \$3\.00 so far of the \$6\.00 it may cost in all/);
  assert.equal(w.held.record.followUps.again, null, "a preview writes nothing");
  assert.equal((await w.confirm("task-end", out)).ok, true);
  assert.deepEqual([w.held.record.followUps.again, w.held.record.followUps.end], [{ pr: 540, head: HEAD, at: NOW }, { choice: "last", at: NOW, pr: 540, head: HEAD }]);
  assert.equal(w.held.looks, 2, "the next look is asked for, before the ask and after it, and no job is");
  assert.equal(w.held.record.followUps.sent.length, 3);
  // Once, until that look: not a second one on top of it.
  assert.match((await w.preview("task-end")).refusal, /asked for already/);
  assert.equal(actionNamed("task-end").inverse(out), null);
});

test("one last round of an automation that keeps no session says it is a new run (issue #1569)", async () => {
  const { resume: _resume, ...run } = FOLLOW_ENTRY.run;
  const out = await world(stopped(), { entry: { ...FOLLOW_ENTRY, run: { ...run, followUp: { ...run.followUp, mode: "on" } } } }).preview("task-end");
  assert.match(text(out), /pi goes back to it once, in a new run on the same branch, for 1 failed check/);
});

test("a task whose automation was switched off since is tried again as while it was on: its work is begun already (#1359)", async () => {
  const [on, off] = [await world().preview("task-end"), await world(stopped(), { entry: { ...FOLLOW_ENTRY, off: true } }).preview("task-end")];
  assert.ok(!off.refusal, off.refusal);
  assert.deepEqual([text(off), off.costNote], [text(on), on.costNote]);
});

test("past a failure sent before it says that; what one may cost is this deployment's limit where that is the smallest, and no limit is said", async () => {
  const repeat = stopped({}, { sent: [sentOne(1, { sig: SIG })], stopped: { why: "follow-up-repeat", pr: 540, at: NOW }, state: { word: "stopped", why: "follow-up-repeat", cause: "checks", try: 2, of: 3, at: NOW } });
  assert.match(text(await world(repeat).preview("task-end")), /These same failures were sent before, so nothing sends them again by itself/);
  const capped = world(stopped(), { env: { PI_MAX_COST_USD: "1.25" } });
  assert.equal(capped.button("task-end", await capped.preview("task-end")), "One last round for up to $1.25");
  const { maxCostUsd, followUp, ...run } = FOLLOW_ENTRY.run;
  const none = world(stopped(), { entry: { on: FOLLOW_ENTRY.on, run } });
  const out = await none.preview("task-end");
  assert.equal(none.button("task-end", out), "One last round with no dollar limit");
  assert.match(out.costNote, /nothing limits what one may cost/);
  const unread = world(stopped(), { env: { PI_MAX_COST_USD: "two" } });
  assert.equal(unread.button("task-end", await unread.preview("task-end")), "One last round at a cost not known");
});

test("it is refused, with its reason, wherever a look would drop it without a word: every gate an ordinary follow-up passes that the console can judge", async () => {
  const state = (why) => ({ stopped: { why, pr: 540, at: NOW }, state: { word: "stopped", why, cause: "checks", try: 3, of: 3, at: NOW } });
  const cases = [
    ["nobody stopped it", world(stopped({}, { stopped: null, state: null })), /Follow-ups have not stopped/],
    ["a person stopped following", world(stopped({}, { off: { at: NOW } })), /someone pressed Stop following\. Take that back first/],
    ["someone else pushed", world(stopped({}, state("follow-up-head-taken"))), /Someone else pushed to the branch/],
    ["and the head says so though the stop was the rounds", world(stopped({}, { pushed: { head: "b".repeat(40), runId: "gh-1", at: NOW } })), /Someone else pushed to the branch/],
    ["the task's limit", world(stopped({ spentMicros: 4_500_000 })), /One more round would pass what its automation allows to be spent on one task\. Raise that limit first/],
    ["20 were sent", world(stopped({}, { sent: Array.from({ length: 20 }, (_, i) => sentOne(1, { jobId: `gh-follow-up-${i}` })) })), /sent 20 follow-ups, the most one item ever gets/],
    ["its pull request merged", world(stopped({ pr: { number: 540, state: "merged", head: HEAD, ours: true } })), /not open, or is not known to be a job's own/],
    ["a person's pull request", world(stopped({ pr: { number: 540, state: "open", head: HEAD, ours: false } })), /not open, or is not known to be a job's own/],
    ["nothing is wrong any more", world(stopped({ checks: { state: "passed", passed: 8, failed: 0, pending: 0 } })), /Nothing is wrong with its pull request now/],
    ["its automation is another one now", world(stopped(), { entry: { on: FOLLOW_ENTRY.on, run: { ...FOLLOW_ENTRY.run, flow: "review" } } }), /no longer in the triggers file as it was/],
    ["its automation sends none", world(stopped(), { entry: followEntry({}, { mode: "off" }) }), /does not send follow-ups\. Turn them on under Follow-ups on its page first/],
    ["its automation is in shadow", world(stopped(), { entry: followEntry({}, { mode: "shadow" }) }), /in shadow, which records and sends nothing/],
    ["its project opted out", world(stopped(), { projects: [{ id: "web", members: ["github:acme/web"], followUps: false }] }), /turned follow-ups off in its Settings/],
  ];
  for (const [why, w, words] of cases) {
    const out = await w.preview("task-end");
    assert.match(out.refusal ?? "", words, why);
    assert.equal(out.payload, undefined, why);
  }
  const broken = world();
  fs.writeFileSync(broken.ctx.a.paths.triggersPath, "{");
  assert.match((await broken.preview("task-end")).refusal, /The triggers file does not load/);
});

test("a record nobody could read, a newer one and none are three answers, and no item's name is taken on trust", async () => {
  const of = (read) => world(stopped(), { read: async () => read });
  for (const name of FOLLOW_UP_ASK_ACTION_NAMES) {
    const unread = await of({ unread: true }).preview(name);
    assert.deepEqual([unread.status, unread.state], [503, "valkey"], name);
    assert.match((await of({ newer: true }).preview(name)).refusal, /newer release of pi-dispatch wrote/);
    assert.equal((await of({ record: null }).preview(name)).status, 404, name);
    for (const bad of ["acme/web#538", "github:acme/web", "", 5, null]) assert.equal((await world().preview(name, bad)).status, 400, `${name} ${bad}`);
  }
});

test("between the preview and the Confirm: another commit, a higher cost and a record that went each write nothing and say so", async () => {
  const moved = world();
  const out = await moved.preview("task-end");
  moved.held.record = { ...moved.held.record, pr: { ...moved.held.record.pr, head: "c".repeat(40) } };
  assert.match((await moved.confirm("task-end", out)).invalid, /The pull request moved since the preview/);
  assert.equal(moved.held.record.followUps.again, null);
  const dearer = world(stopped(), { env: { PI_MAX_COST_USD: "1.25" } });
  const seen = await dearer.preview("task-end");
  const before = dearer.held.record;
  dearer.ctx.a.env = {};
  assert.match((await dearer.confirm("task-end", seen)).invalid, /what each follow-up may cost changed since this preview/);
  assert.equal(dearer.held.record, before);
  dearer.ctx.a.env = { PI_MAX_COST_USD: "1.00" };
  assert.equal((await dearer.confirm("task-end", seen)).ok, true, "a lower one is less than was agreed to");
  const gone = world();
  const last = await gone.preview("task-end");
  gone.held.record = null;
  assert.match((await gone.confirm("task-end", last)).invalid, /keeps no work record/);
});

/** A task with rounds left that nothing stopped: its next failure goes back by itself. */
const TRIES_LEFT = Object.freeze({ sent: [sentOne(1), sentOne(2)], stopped: null, state: { word: "held", why: "checks-pending", cause: "checks", try: 3, of: 3, at: NOW } });

test("Stop following applies at once and free, says what it leaves running, and its Undo is a paid preview again; the rounds stay counted", async () => {
  const w = world(stopped({}, TRIES_LEFT));
  const out = await w.preview("follow-up-stop");
  assert.deepEqual([actionNamed("follow-up-stop").paid, out.extra.atOnce, out.costNote ?? null], [false, true, null]);
  assert.match(text(out), /^Stop following web#538\nNothing is sent back for this task until someone takes this back/);
  const done = await w.confirm("follow-up-stop", out);
  assert.deepEqual([done.ok, done.says], [true, null], "none runs");
  assert.deepEqual([w.held.record.followUps.off, w.held.record.followUps.state.why], [{ at: NOW }, "person"]);
  assert.match((await w.preview("follow-up-stop")).unchanged, /stopped for web#538 already/);
  const inverse = actionNamed("follow-up-stop").inverse(out);
  assert.deepEqual(inverse, { action: "follow-up-resume", body: { item: ITEM } });
  const back = await w.preview(inverse.action, inverse.body.item);
  assert.equal(w.button("follow-up-resume", back), "Follow it again for up to $2.00 each");
  assert.equal((await w.confirm("follow-up-resume", back)).ok, true);
  assert.deepEqual([w.held.record.followUps.off, w.held.record.followUps.sent.length], [null, 2]);
  assert.equal(w.held.record.followUps.state, null, "nobody stopped it any more, so nothing says so until the next look does");
  assert.match((await w.preview("follow-up-resume")).unchanged, /not stopped for web#538/);
  // Where what runs could not be read, the banner says that, and never that nothing runs.
  const blind = world(stopped({}, TRIES_LEFT));
  blind.ctx.a.fleet.snapshot = async () => ({ active: [], activeUnreachable: true });
  assert.equal((await blind.confirm("follow-up-stop", await blind.preview("follow-up-stop"))).says, "Whether a follow-up runs now could not be read; one that does goes on.");
  // One that runs goes on, which the banner says, since the press showed no preview.
  const going = world(stopped({}, { stopped: null, state: { word: "held", why: "in-flight", cause: "checks", try: 2, of: 3, at: NOW } }));
  going.ctx.a.fleet.snapshot = async () => ({ active: [{ jobId: "gh-f", kind: "github", target: "acme/web#538", followUp: { cause: "checks", try: 2, of: 3 } }, { jobId: "gh-g", kind: "github", target: "acme/web#539", followUp: { cause: "checks", try: 1, of: 3 } }] });
  assert.equal((await going.confirm("follow-up-stop", await going.preview("follow-up-stop"))).says, "The 1 follow-up that runs now goes on.");
});

/** A task someone stopped following, as a look left it a moment ago. */
const OFF = Object.freeze({ at: NOW });
const COST = "Each follow-up may cost up to $2.00 from now on, at most $6.00 in all for one task. A start lost to a crash may cost that again.";
const ONCE = "once a look at its pull request finds nothing in the way";

test("Follow it again is two sentences in every state and never free: what stands now by the worker's own rule, and what each may cost from now on; after it the card says the task's own stop again", async () => {
  assert.notEqual(actionNamed("follow-up-resume").mayBeFree, true, "no preview of it may ever say free");
  const of = (over, follow = {}) => stopped(over, { sent: [sentOne(1)], stopped: null, state: null, off: OFF, ...follow });
  const pr = (over) => ({ pr: { number: 540, state: "open", head: HEAD, ours: true, draft: false, movedAt: NOW, ...over } });
  const used = { sent: [sentOne(1), sentOne(2), sentOne(3)] };
  const passed = { checks: { state: "passed", passed: 8, failed: 0, pending: 0 } };
  const running = { checks: { ...stopped().checks, pending: 1 }, ...pr({}) };
  const taken = { pushed: { head: "b".repeat(40), runId: "gh-1", at: NOW - 3_600_000 } };
  const held = (why) => ({ stopped: { why, pr: 540, at: NOW - 60_000 } });
  const THEN = "which holds until a run that someone asks for, or that the roadmap starts, ends";
  const unreadable = { checks: { state: "unreadable", passed: 0, failed: 0, pending: 0 } };
  const NOT_KNOWN = "What stands now is not known: at the last look";
  // What the worker's rule says of the record with the stop taken back; the trigger's own settings; and what is said for it.
  const NOTHING = [
    ["unable draft", of(pr({ draft: true })), "its pull request is a draft, and no follow-up goes to one"],
    ["unable push-unread", of({}, { pushed: null }), "who pushed to it last is not known, so no follow-up goes"],
    ["unable too-many-checks", of({ checks: { state: "unreadable", tooMany: true } }), "it has more checks than one read holds, so no follow-up goes"],
    ["stopped follow-up-cap", of({}, used), "its 3 rounds are used"],
    ["stopped follow-up-cap", of({}, { ...used, ...held("follow-up-cap") }), "its 3 rounds are used"],
    ["stopped follow-up-cap", of({}, held("follow-up-cap")), `it stopped after 1 round, ${THEN}`],
    ["stopped follow-up-cap", of({}, {}), "its 1 round is used", { maxTries: 1 }],
    ["stopped follow-up-cap", of({}, { sent: Array.from({ length: 20 }, (_, i) => sentOne(1, { jobId: `j${i}`, unrun: true, passed: undefined })) }), "it had the most runs one task ever gets"],
    ["stopped follow-up-cap", of({ spentEarlierMicros: 1 }), "it had more runs than pi keeps of one task"],
    ["stopped follow-up-repeat", of({}, { sent: [sentOne(1, { sig: SIG })] }), "a failure that was sent came back, and one is never sent twice"],
    ["stopped follow-up-repeat", of({}, held("follow-up-repeat")), `it stopped because a failure that was sent came back, ${THEN}`],
    ["stopped follow-up-item-spend", of({ spentMicros: 5_000_000 }), "one more round would pass what this task may cost"],
    ["stopped follow-up-item-spend", of({}, held("follow-up-item-spend")), `it stopped at the task's limit, ${THEN}`],
    ["stopped follow-up-head-taken", of({}, taken), "the forge's page of its pull request showed another commit than pi's last run left: someone pushed, or that page was behind its branch"],
    ["stopped follow-up-head-taken", of({}, { ...taken, ...held("follow-up-head-taken") }), `it stopped after someone else pushed to its branch, ${THEN}`],
    ["nothing, it passed and its rounds are used", of(passed, used), "its 3 rounds are used"],
    ["nothing, the issue is closed", of({ itemState: "closed" }), "its issue is closed, and a closed issue gets no follow-up"],
    ["nothing, it merged", of(pr({ state: "merged" })), "its pull request merged, and no look has found another one"],
    ["nothing, its pull request is closed", of(pr({ state: "closed" })), "its pull request is closed, and no look has found another one"],
    ["nothing, a person's pull request", of(pr({ ours: false })), "it has no pull request that a job of its automation opened"],
    ["nothing, no pull request", of({ pr: null }), "it has no pull request that a job of its automation opened"],
  ].map(([name, record, why, settings]) => [name, record, `Nothing starts from this as things stood at the last look: ${why}`, settings]);
  const shadow = "Nothing starts from this as things stand: its automation's follow-ups are in shadow, which records and sends nothing";
  const TABLE = [
    ...NOTHING,
    ["send", of({}), `Its failed checks go back to pi ${ONCE}`],
    ["send", of({ mergeable: "conflict", baseTip: "c".repeat(40) }), `Its conflict goes back to pi ${ONCE}`],
    ["held checks-pending", of(running), `Some of its checks still ran at the last look. What failed goes back to pi ${ONCE}`],
    ["held checks-pending", of(running, used), "Nothing starts from this as things stood at the last look: its 3 rounds are used"],
    ["nothing, nothing is wrong", of(passed), "Nothing its automation goes back for was wrong at the last look. A new failure may go back to pi while the last push is pi's own"],
    ["nothing, its checks were not read", of(unreadable), `${NOT_KNOWN} its checks could not be read`],
    ["nothing, its checks were not read and it conflicts not", of({ ...unreadable, mergeable: "clean" }), `${NOT_KNOWN} its checks could not be read`],
    ["nothing, whether it merges was not told", of({ ...passed, mergeable: "unknown" }), `${NOT_KNOWN} nobody could say whether its pull request merges`],
    ["nothing, it conflicts and the commit was not read", of({ mergeable: "conflict", baseTip: null, ...passed }), `${NOT_KNOWN} its pull request did not merge, and the commit it does not merge into could not be read`],
    ["nothing, whose it is was not read", of(pr({ ours: null })), `${NOT_KNOWN} whose its pull request is could not be read`],
    ["nothing, whose it is was not read and it merged", of(pr({ ours: null, state: "merged" })), `${NOT_KNOWN} whose its pull request is could not be read`],
    ["nothing, neither was", of({ ...unreadable, mergeable: "unknown" }), `${NOT_KNOWN} its checks could not be read, and nobody could say whether its pull request merges`],
    ["nothing, its checks were not read and no one goes back for them", of(unreadable), "Nothing its automation goes back for was wrong at the last look. A new conflict may go back to pi while the last push is pi's own", { on: ["conflict"] }],
    ["send, and the look could not read its pull request", of({ unreadable: true }), `${NOT_KNOWN} its pull request could not be read`],
    ["nothing, its checks were not read and its rounds are used", of(unreadable, used), "Nothing starts from this as things stood at the last look: its 3 rounds are used"],
    ["nothing, only a conflict is followed", of({}), "Nothing its automation goes back for was wrong at the last look. A new conflict may go back to pi while the last push is pi's own", { on: ["conflict"] }],
    ["nothing, only checks are followed", of(passed), "Nothing its automation goes back for was wrong at the last look. A new failed check may go back to pi while the last push is pi's own", { on: ["checks"] }],
    ["would", of({}), shadow, { mode: "shadow" }],
    ["would-stop follow-up-cap", of({}, used), shadow, { mode: "shadow" }],
    ["would-stop follow-up-head-taken", of({}, taken), shadow, { mode: "shadow" }],
    ["would-stop follow-up-item-spend", of({ spentMicros: 5_000_000 }), shadow, { mode: "shadow" }],
    ["would-stop follow-up-repeat", of({}, { sent: [sentOne(1, { sig: SIG })] }), shadow, { mode: "shadow" }],
    ["nothing, it sends none", of({}), "Nothing starts from this as things stand: its automation does not send follow-ups", { mode: "off" }],
    ["send, and no look since the last run", of({ lookedAt: NOW - 4_000_000 }), "What stands now is not known: no look at its pull request came since its last run ended"],
  ];
  const met = new Set();
  for (const [name, record, now, settings = {}] of TABLE) {
    const w = world(record, { entry: followEntry({}, { mode: "on", maxItemUsd: "6.00", ...settings }) });
    const [loaded] = rm.loaderTriggers(fs.readFileSync(w.ctx.a.paths.triggersPath, "utf8"), w.ctx.a.paths.triggersPath);
    const verdict = judgeFollowUp({ ...record, followUps: { ...record.followUps, off: null } }, followUpPolicyOf(loaded), { at: NOW });
    assert.equal(verdict === null ? "nothing" : [verdict.word, verdict.why].filter(Boolean).join(" "), name.replace(/,.*$/, ""), `the rule's own answer: ${name}`);
    if (verdict !== null) met.add(`${verdict.word} ${verdict.why ?? ""}`.trim());
    const out = await w.preview("follow-up-resume");
    const cost = settings.maxTries === 1 ? COST.replace("$6.00", "$2.00") : COST;
    assert.deepEqual([out.summary, out.costNote, out.free, w.button("follow-up-resume", out)], [["Follow web#538 again", now], cost, undefined, "Follow it again for up to $2.00 each"], name);
    assert.equal((await w.confirm("follow-up-resume", out)).ok, true, name);
    const { off, state, again } = w.held.record.followUps;
    assert.deepEqual([off, again, state?.why], [null, null, undefined], `${name}: nobody stopped it any more`);
  }
  // Every word of the rule is in the table but one only a look can find, a follow-up that is out, and one this record no longer holds.
  assert.deepEqual([...met].sort(), ["held checks-pending", "send", "unable draft", "unable push-unread", "unable too-many-checks", "would", ...FOLLOW_UP_STOPS.flatMap((why) => [`stopped ${why}`, `would-stop ${why}`])].sort());
  // What stopped it is said again by its card, and not that a person did.
  for (const why of FOLLOW_UP_STOPS) {
    const w = world(stopped({}, { off: OFF, ...held(why), state: { word: "stopped", why: "person", cause: "checks", try: 4, of: 3, at: NOW } }));
    assert.equal((await w.confirm("follow-up-resume", await w.preview("follow-up-resume"))).ok, true);
    assert.deepEqual([w.held.record.followUps.state.word, w.held.record.followUps.state.why], ["stopped", why]);
  }
});

test("a follow-up under way is what stands now, with the limit it was queued with; what was not read is said as not read, and one form says the cost in every case", async () => {
  const waits = { sent: [sentOne(1, { passed: undefined })], stopped: null, off: OFF };
  const say = async (last, follow = waits, over = {}) => { const w = world(stopped({}, follow), { last, ...over }); const out = await w.preview("follow-up-resume"); assert.equal((await w.confirm("follow-up-resume", out)).ok, true); return [out.summary[1], out.costNote, w.button("follow-up-resume", out)]; };
  const of = (state, over = {}) => ({ state, other: false, capMicros: 2_000_000, ...over });
  const BUTTON = "Follow it again for up to $2.00 each";
  assert.deepEqual(await say(of("running")), ["A follow-up is under way now", COST, BUTTON]);
  assert.deepEqual(await say(of("waiting")), ["One waits in line, and goes on if it still may as it is picked up", COST, BUTTON]);
  assert.deepEqual(await say(of("waiting", { other: true })), ["Another automation's follow-up waits in line and may go on", COST, BUTTON]);
  // Queued before its automation allowed less, it keeps what it was queued with; one that runs is past the task's limit by now.
  const dear = of("waiting", { capMicros: 3_000_000 });
  assert.deepEqual((await say(dear)).slice(1), ["Each follow-up may cost up to $3.00 from now on, at most $6.00 in all for one task. A start lost to a crash may cost that again.", "Follow it again for up to $3.00 each"]);
  assert.match((await say(dear, waits, { env: { PI_MAX_COST_USD: "2.50" } }))[1], /up to \$2\.50 from now on/);
  assert.match((await say({ ...dear, state: "gone" }))[1], /up to \$2\.00 from now on/);
  assert.match((await say(of("running", { capMicros: 7_000_000 })))[1], /^Each follow-up may cost up to \$7\.00 from now on, at most \$7\.00 in all for one task\./);
  assert.deepEqual((await say(of("running", { capMicros: null }))).slice(1), ["Nothing limits what each follow-up may cost from now on, at most 3 rounds a task: no limit is set here, on the automation or for this deployment", "Follow it again with no dollar limit"]);
  // Not read: the queue, this deployment's limit, the triggers file.
  for (const last of [{ state: null }, null]) {
    const w = world(stopped({}, waits), { last });
    if (last === null) w.ctx.a.fleet.followUpAsks.last = async () => { throw new Error("down"); };
    assert.deepEqual([(await w.preview("follow-up-resume")).summary[1], (await w.preview("follow-up-resume")).costNote], ["Whether a follow-up of this task waits in line or runs could not be read", COST]);
  }
  assert.deepEqual((await say({ state: "gone" }, waits, { env: { PI_MAX_COST_USD: "much" } })).slice(1), ["What each follow-up may cost from now on is not known: this deployment's limit could not be read", "Follow it again at a cost not known"]);
  const w = world(stopped({}, { off: OFF }));
  fs.writeFileSync(w.ctx.a.paths.triggersPath, "{");
  const unread = await w.preview("follow-up-resume");
  const file = "the triggers file does not load, so which automation made this change is not known";
  assert.deepEqual([unread.summary[1], unread.costNote, w.button("follow-up-resume", unread)], [`What starts from this is not known: ${file}`, `What each follow-up may cost from now on is not known: ${file}`, "Follow it again at a cost not known"]);
  assert.equal((await w.confirm("follow-up-resume", unread)).ok, true);
  // The automations that send none, each with its own reason, and one that is there no more.
  const other = followEntry({}, { mode: "on" });
  for (const [over, why, record = stopped({}, { off: OFF })] of [
    [{ projects: [{ id: "web", members: ["github:acme/web"], followUps: false }] }, "its project turned follow-ups off in its Settings"],
    [{ entry: { ...other, run: { ...other.run, flow: "other" } } }, "the automation that made this change is no longer in the triggers file as it was, so there is no job to send it back to"],
    [{}, "no automation that sends follow-ups made its last change, so there is no job to send it back to", stopped({}, { off: OFF, made: null, pushed: null })],
  ]) assert.equal((await world(record, over).preview("follow-up-resume")).summary[1], `Nothing starts from this as things stand: ${why}`);
});

test("a Confirm of Follow it again writes nothing where either of its sentences is another one by then, and asks for a new preview", async () => {
  const changes = {
    "a look that found another failure": (w) => { w.held.record = { ...w.held.record, pr: { ...w.held.record.pr, draft: true } }; },
    "one that went in line": (w) => { w.ctx.a.fleet.followUpAsks.last = async () => ({ state: "waiting", other: false, capMicros: 2_000_000 }); },
    "a file that does not load": (w) => { fs.writeFileSync(w.ctx.a.paths.triggersPath, "{"); },
    "another limit": (w) => { w.ctx.a.env = { PI_MAX_COST_USD: "1.00" }; },
  };
  for (const [what, change] of Object.entries(changes)) {
    const w = world(stopped({}, { off: OFF, ...TRIES_LEFT }));
    const out = await w.preview("follow-up-resume");
    change(w);
    const before = w.held.record;
    assert.match((await w.confirm("follow-up-resume", out)).invalid, /^what stands now, or what each follow-up may cost, changed since this preview, so nothing was written/, what);
    assert.equal(w.held.record, before, what);
    assert.equal((await w.confirm("follow-up-resume", await w.preview("follow-up-resume"))).ok, true, what);
  }
});

test("a last round says why it is refused by the state it found, never that nothing is wrong where something is", async () => {
  for (const [over, followUps, words] of [
    [{ pr: { ...stopped().pr, draft: true } }, {}, /Its pull request is a draft, and no follow-up goes to one/],
    [{}, { pushed: null }, /Who pushed to it last is not known/],
    [{ checks: { state: "unreadable", tooMany: true } }, {}, /It has more checks than one read holds/],
    [{ itemState: "closed" }, {}, /Its issue is closed, and a closed issue gets no follow-up/],
    [{ checks: { state: "passed", passed: 8, failed: 0, pending: 0 } }, {}, /Nothing is wrong with its pull request now/],
    [{ checks: { state: "unreadable", passed: 0, failed: 0, pending: 0 } }, {}, /^What is wrong with its pull request is not known: at the last look its checks could not be read\. A later look may read it; a comment or the label asks for a run\.$/],
    [{ checks: { state: "passed", passed: 8, failed: 0, pending: 0 }, mergeable: "conflict", baseTip: null }, {}, /at the last look its pull request did not merge, and the commit it does not merge into could not be read\./],
    [{ pr: { ...stopped().pr, ours: null } }, {}, /^The pull request is not open, or is not known to be a job's own\.$/],
    [{ checks: { state: "passed", passed: 8, failed: 0, pending: 0 }, mergeable: "unknown" }, {}, /^What is wrong with its pull request is not known: at the last look nobody could say whether its pull request merges\./],
  ]) assert.match((await world(stopped(over, followUps)).preview("task-end")).refusal, words);
});

test("a stop from before its automation allowed more rounds says the rounds it had, and never that it had the most one task gets", async () => {
  // Stopped after its only try; three are allowed by now, and the stop still holds until somebody asks for a run.
  const after = { word: "stopped", why: "follow-up-cap", cause: "checks", try: 2, of: 3, limit: 6_000_000, ran: 1 };
  const said = textOf(askOf(await followedTask(704, { followUp: after, spentMicros: 860_000 })));
  for (const part of ["Stopped: PR #804 is still red after 1 round.", "Its 1 round is used", "over 1 follow-up"]) assert.ok(said.includes(part), `${part}\n${said}`);
  assert.ok(!/most runs|3 rounds/.test(said) && said.includes("One last round"), said);
  const record = stopped({}, { sent: [sentOne(1)], state: { ...after, at: NOW } });
  assert.match(text(await world(record).preview("task-end")), /It stopped after 1 round, so it goes once more only because a person asks/);
  assert.match(text(await world({ ...record, followUps: { ...record.followUps, off: { at: NOW } } }).preview("follow-up-resume")), /as things stood at the last look: it stopped after 1 round, which holds until a run that someone asks for, or that the roadmap starts, ends$/);
  // And one whose runs are more than its record holds had none that counts: no number is made up for it.
  const long = { ...after, try: 1, ran: 0 };
  assert.deepEqual([followUpStoppedText(long), followUpStopWhyText(long)], ["Stopped: this task had more runs than pi goes on from by itself.", "It had more runs than pi keeps of one task, so none goes by itself any more."]);
});

test("Follow it again takes the stop back and says it where no look can come for the task, or nobody knows, and promises no look before that", async () => {
  for (const [answer, says] of [["ok", undefined], ["kept", undefined], ["capped", "As many tasks are followed as the bounds allow, so no look comes for this one now. A comment or the label asks for a run."], [{ error: "x" }, "Valkey did not answer whether a look at its pull request comes."]]) {
    const w = world(stopped({}, { off: OFF, ...TRIES_LEFT }), { schedule: async () => answer });
    const out = await w.preview("follow-up-resume");
    assert.equal(out.summary[1], `Its failed checks go back to pi ${ONCE}`, "what a look would do, and not that one comes");
    const done = await w.confirm("follow-up-resume", out);
    assert.deepEqual([done.ok, done.says, w.held.record.followUps.off], [true, says, null], JSON.stringify(answer));
  }
});

test("one more that no look can come for leaves nothing behind, and one whose write went unanswered is never called unchanged", async () => {
  for (const [answer, said] of [["capped", { invalid: /so no look comes for this one/ }], [{ error: "x" }, { unreachable: true }]]) {
    const w = world(stopped(), { schedule: async () => answer });
    const out = await w.preview("task-end");
    const done = await w.confirm("task-end", out);
    if (said.unreachable) assert.equal(done.unreachable, true); else assert.match(done.invalid, said.invalid);
    assert.equal(w.held.record.followUps.again, null, "a refused Confirm never leaves a paid run to come");
  }
  // The look before it may have let the task go, so one that cannot be had after it leaves the ask standing with nothing on its way.
  for (const last of ["capped", { error: "ECONNRESET" }]) {
    let asked = 0;
    const w = world(stopped(), { schedule: async () => (++asked === 1 ? "ok" : last) });
    const done = await w.confirm("task-end", await w.preview("task-end"));
    assert.deepEqual([done.ok, done.partial, /may or may not stand/.test(done.invalid)], [undefined, true, true], JSON.stringify(done));
  }
  for (const name of FOLLOW_UP_ASK_ACTION_NAMES) {
    const w = world(stopped({}, name === "follow-up-resume" ? { off: { at: NOW } } : {}), { update: async () => ({ error: "timeout" }) });
    const done = await w.confirm(name, await w.preview(name));
    assert.deepEqual([done.partial, /may or may not stand/.test(done.invalid)], [true, true], name);
  }
});

test("all three are a person's alone: no tool has them, no page a job wrote and no Assistant card asks for them", () => {
  assert.deepEqual([...FOLLOW_UP_ASK_ACTION_NAMES], ["task-end", "follow-up-stop", "follow-up-resume"]);
  for (const name of FOLLOW_UP_ASK_ACTION_NAMES) {
    const policy = actionAgentPolicy(name);
    assert.deepEqual([policy.mode, [...policy.tools]], ["person", []], name);
    assert.equal(PAGE_ASKABLE_ACTIONS.includes(name), false, name);
    assert.equal(actionNamed(name).movesTask, true, `${name}: the board is read again after it`);
  }
});

// ---- the task's page, the card and Needs you -----------------------------------------------------------------------------------

const statesOf = (page) => { const from = page.indexOf('id="p-wt-states"'); return page.slice(from, page.indexOf('id="p-wt-ask"', from)); };
const chainOf = (page) => { const from = page.indexOf('id="p-wtc-chain"'); return page.slice(from, page.indexOf('id="p-wt-states"', from)); };
const askOf = (page) => { const from = page.indexOf('id="p-wt-ask"'); const to = page.indexOf('id="p-wt-', from + 20); return page.slice(from, to < 0 ? undefined : to); };
const ACTS = /data-action="(task-end|follow-up-(?:stop|resume))"/g;
const actsIn = (markup) => [...markup.matchAll(ACTS)].map((m) => m[1]);

test("a task's page says where its follow-ups stand, once, with a person's acts where one stopped; a viewer and a read-only console read the same and get none", async () => {
  const stoppedPage = await TASK_DRAW["task-follow-stopped.operator"]();
  assert.deepEqual(actsIn(stoppedPage), ["task-end"], "once on the page, in what the task needs");
  assert.match(textOf(askOf(stoppedPage)), /How should this task end\? All 3 rounds used Stopped: PR #804 is still red after 3 rounds\. 2 of 9 checks failed on PR #804\./);
  assert.doesNotMatch(askOf(stoppedPage), /data-at-once/, "neither a paid round nor a close is ever applied at once");
  assert.equal(textOf(statesOf(stoppedPage)).includes("Its rounds ended"), false, "no second time over the card");
  for (const name of ["task-follow-stopped.viewer", "task-follow-read-only.operator"]) {
    const page = await TASK_DRAW[name]();
    assert.deepEqual(actsIn(page), [], name);
    assert.match(textOf(askOf(page)), /is still red after 3 rounds/, name);
  }
  const viewer = textOf(askOf(await TASK_DRAW["task-follow-stopped.viewer"]()));
  assert.ok(viewer.includes("Stopped: its pull request is still red after 3 rounds.") && !viewer.includes("#804"), "no pull request of a private repository by its number");
  const person = await TASK_DRAW["task-follow-person.operator"]();
  assert.deepEqual(actsIn(person), ["follow-up-resume"]);
  assert.match(textOf(askOf(person)), /A person stopped its follow-ups\..*Follow it again/);
  const taken = await TASK_DRAW["task-follow-taken.operator"]();
  assert.deepEqual(actsIn(taken), ["follow-up-stop"], "the branch is someone else's, so no one more is offered");
  const asked = await TASK_DRAW["task-follow-asked.operator"]();
  assert.deepEqual(actsIn(asked), ["follow-up-stop"]);
  assert.match(textOf(statesOf(asked)), /One more follow-up asked for .*The next look at its pull request sends it, unless something else is pushed first or an hour passes\./);
  // Asked for by a release before issue #1568, which wrote down no end: it goes once more, and says no more than that.
  assert.match(textOf(chainOf(asked)), /Goes back to pi once more, as a person asked, in a few minutes\. \$1\.86 of its \$6\.00 limit\./);
  const held = await TASK_DRAW["task-follow-held.operator"]();
  assert.match(textOf(chainOf(held)), /Build now: round 2 of 3 Test sent it back: 2 of 9 failed .*Goes back to pi for 2 failed checks on PR #802\. It came back twice\. \$0\.40 of its \$6\.00 limit\./);
  assert.doesNotMatch(textOf(statesOf(held)), /Following up/, "the steps say it, once");
  const shadow = await TASK_DRAW["task-follow-shadow.operator"]();
  assert.match(statesOf(shadow), /<a class="link" href="\/automation\/triggers\/\d+#p-wa1-follow">Turn on, on its automation's page<\/a>/);
  assert.equal(textOf(shadow).split("one would go back to pi now").length, 2, "said once");
});

test("each stop says its own reason and what the task cost over them, on its page and in its place on the board; where its rounds ended the board leads to the question, else to what starts a run", async () => {
  const facts = (why, over = {}, more = {}) => ({ ...more, followUp: { word: "stopped", why, cause: "checks", try: 4, of: 3, limit: 3_000_000, ran: 3, ...over }, spentMicros: 1_860_000 });
  const page = async (...of) => textOf(askOf(await followedTask(704, facts(...of))));
  const board = async (...of) => { const s = await tasksSnapshot({ list: [{ ...FOLLOWED.find((f) => f.item === "github:acme/web#704"), ...facts(...of) }], running: [], waiting: [], parked: [] }); return String(await drawTasks({ snapshot: s, query: `open=${encodeURIComponent("github:acme/web#704")}` })).split(`id="task-open"`).at(-1); };
  const cases = [
    ["follow-up-cap", {}, "All 3 rounds used", ["Stopped: PR #804 is still red after 3 rounds.", "Why you after 3 rounds of one task: checks, conflicts and a review's findings together", "$1.86 of its $3.00 limit, over 3 follow-ups"]],
    ["follow-up-repeat", { try: 2, ran: 1 }, "Nothing new in round 1", ["Stopped: PR #804 failed the same checks again.", "Why you the same checks fail again: the same failures are never sent twice", "over 1 follow-up"]],
    ["follow-up-item-spend", { try: 2, ran: 1 }, "At its limit", ["Stopped: one more round would pass what this task may cost.", "Why you the task's limit: the next round would pass what one task may cost"]],
    ["follow-up-head-taken", { try: 2, ran: 1 }, null, ["Stopped: someone else pushed to PR #804.", "Why you someone else pushed to its branch: a person took over", "finish it yourself; a comment or the label hands the branch back to pi. Stop following : nothing is sent back"]],
  ];
  const whys = new Set();
  for (const [why, over, tag, parts] of cases) {
    const markup = await board(why, over);
    const said = textOf(markup);
    for (const part of parts) assert.ok(said.includes(part), `${why}: ${part}\n${said}`);
    assert.equal(markup.includes('href="/tasks/github%3Aacme%2Fweb%23704#p-wt-ask"'), tag !== null, `${why}: the one way to the question`);
    assert.deepEqual(actsIn(markup), tag === null ? ["follow-up-stop"] : [], why);
    whys.add(/Why you (.*?) What to do/.exec(said)?.[1]);
    const own = await page(why, over);
    assert.ok(own.includes(parts[0]) && (tag === null || own.includes(`How should this task end? ${tag}`)), own);
  }
  assert.equal(whys.size, 4, "four reasons, four sentences");
  // No limit for one task: none is named, and none promised.
  const open = await page("follow-up-cap", { limit: undefined });
  assert.ok(open.includes("It cost $1.86, over 3 follow-ups.") && !open.includes("limit"), open);
  // A conflict is explained by the conflict, never by checks that passed.
  const passed = { state: "passed", unit: "check", passed: 9, failed: 0, pending: 0 };
  for (const why of ["follow-up-cap", "follow-up-repeat"]) {
    const said = await page(why, { cause: "conflict" }, { checks: passed, mergeable: "conflict" });
    assert.ok(said.includes(why === "follow-up-cap" ? "Stopped: PR #804 still does not merge after 3 rounds." : "Stopped: PR #804 still does not merge into the same commit."), said);
    assert.ok(!said.includes("passed"), said);
  }
  assert.ok(textOf(await board("follow-up-repeat", { cause: "conflict" }, { checks: passed, mergeable: "conflict" })).includes("Why you the same conflict again: it still does not merge into the same commit, and one conflict is never sent twice"));
  assert.ok((await page("follow-up-head-taken", { cause: "conflict", try: 2 }, { checks: passed, mergeable: "conflict" })).includes("pushed to PR #804. It no longer merges cleanly."));
});

test("one a person asked for past the rounds is never counted among them, running, in line and stopped after it; a task that had the most runs one gets says that, and no round is offered", async () => {
  const past = { cause: "checks", try: 4, of: 3 };
  assert.deepEqual([followUpTryText(past), followUpNthText(past), followUpFactText(null, past)], ["once more, as a person asked", "once more, as a person asked", "once more, running"]);
  assert.deepEqual([followUpTryText({ try: 3, of: 3 }), followUpNthText({ try: 3, of: 3 })], ["round 3 of 3", "round 3 of 3"]);
  const stoppedAs = (over) => ({ word: "stopped", why: "follow-up-cap", cause: "checks", try: 5, of: 3, ran: 4, ...over });
  assert.equal(followUpStoppedText(stoppedAs()), "Stopped: its pull request is still red after 4 rounds.", "the one a person asked for among them");
  // Twenty refused at their pickup: no round was used, and it is no pull request that stayed red after 3.
  const full = stoppedAs({ try: 1, ran: 0, full: true });
  assert.equal(followUpStoppedText(full), "Stopped: this task had the most runs one task ever gets.");
  const said = textOf(askOf(await followedTask(704, { followUp: full })));
  assert.ok(said.includes("At the most runs a task gets") && said.includes("It had the most runs one task ever gets, so no round is offered.") && said.includes("Merge it now") && !said.includes("One last round"), said);
  const now = textOf(await followedTask(704, { followUp: { word: "held", why: "in-flight", cause: "checks", try: 4, of: 3, limit: 6_000_000, ran: 4 } }));
  assert.match(now, /Build now: one more round/, "no round of its own");
  assert.doesNotMatch(now, /4 of 3/);
});

test("issue #1321: the task's page names the machine its follow-up waits for, and once that is given up asks how the task ends, never as a failure that came back", async () => {
  const waits = textOf(await followedTask(704, { followUp: { word: "held", why: "machine-away", cause: "checks", try: 1, of: 3, machine: "mini2" } }));
  assert.ok(waits.includes("It was placed on mini2, which is not running, and goes once mini2 runs again."), waits.slice(0, 900));
  const said = textOf(askOf(await followedTask(704, { followUp: { word: "stopped", why: "follow-up-repeat", cause: "checks", try: 2, of: 3, ran: 1, machine: "mini2" } })));
  assert.ok(said.includes("Its machine is gone") && said.includes("Stopped: its last round was placed on mini2, which did not come back, and never ran."), said);
  assert.doesNotMatch(said, /same checks|The same|Nothing new|stopped by itself/);
});

test("Home's rows say the second line too: why none goes back by itself, and what is wrong beside what stopped it", async () => {
  const row = async (followUp, over = {}, role = "operator") => {
    const snapshot = { ...(await everyKind()), parked: [], failed: { rows: [], more: 0 }, parkedQuestionsMore: 0 };
    const red = { ...FOLLOWED.find((f) => f.item === "github:acme/web#704"), followUp, ...over };
    snapshot.work = (await tasksSnapshot({ list: [red], running: [], waiting: [], parked: [] })).work;
    // Checks that failed are to do; once its rounds are used, how it ends is to decide (issue #1573).
    const page = ["do", "decide"].map((kind) => String(homeYou({ page: "overview", role, readOnly: false, query: { kind }, env: {}, now: TASKS_NOW, pages: PAGES, data: { now: TASKS_NOW, snapshot } }))).join("");
    return textOf(page.split('<li class="ny" data-slot-here>').find((li) => li.includes("web#704")));
  };
  for (const [followUp, says] of [
    [{ word: "stopped", why: "person", cause: "checks", try: 2, of: 3 }, "A person stopped its follow-ups."],
    [{ word: "would", why: "forge-not-measured", cause: "checks", try: 1, of: 3 }, "Follow-ups are recorded on this forge and not sent yet: one would go back to pi now."],
    [{ word: "unable", why: "author-not-writer", cause: "checks", try: 1, of: 3 }, "Its issue's author may not write to the repository, so no follow-up goes."],
    [{ word: "stopped", why: "follow-up-cap", cause: "checks", try: 4, of: 3 }, "2 of 9 checks failed"],
  ]) for (const role of ["operator", "viewer"]) { const said = await row(followUp, {}, role); assert.ok(said.includes(says), `${role}: ${said}`); }
});

test("what went wrong on a task's pull request while pi asks is said beside the question: failed checks, a conflict or both, on the card, the open task, Needs you and the page, for every role and by no check's name", async () => {
  const states = [
    [{ mergeable: "clean" }, "Failed checks while it waits", "2 of 9 checks failed on its pull request."],
    [{ mergeable: "conflict", checks: { state: "passed", unit: "check", passed: 9, failed: 0, pending: 0 } }, "A conflict while it waits", "Its pull request no longer merges cleanly."],
    [{ mergeable: "conflict" }, "Failed checks and a conflict while it waits", "2 of 9 checks failed on its pull request, and it no longer merges cleanly."],
  ];
  for (const [over, title, says] of states) {
    for (const role of ["operator", "viewer"]) {
      const page = await followedTask(704, { followUp: null, ...over }, { asked: ASK, role });
      const line = textOf(statesOf(page));
      assert.ok(line.includes(`${title} ${says} ${role === "operator" ? "Answer the question first; then pi goes on." : "A person answers the question first."}`), line);
      assert.equal(textOf(page).split(says.replace(/^Its/, "its").replace(/\.$/, "")).length <= 2, true, "once on the page");
    }
    const red = { ...FOLLOWED.find((f) => f.item === "github:acme/web#704"), followUp: null, ...over };
    const asked = { ...ASK, target: "acme/web#704", project: "web" };
    const snapshot = await tasksSnapshot({ list: [red], running: [], waiting: [], parked: [asked] });
    const meanwhile = `Meanwhile ${says.charAt(0).toLowerCase()}${says.slice(1)}`;
    const board = await drawTasks({ snapshot, query: `open=${encodeURIComponent("github:acme/web#704")}` });
    for (const [where, markup] of [["the card", panelOf(board, "p-wb-board")], ["the open task", panelOf(board, "p-wb-panel")], ["Needs you", panelOf(await drawNeeds({ snapshot }), "p-wrq-needs")], ["a viewer's", panelOf(await drawNeeds({ snapshot, role: "viewer" }), "p-wrq-needs")]]) assert.ok(textOf(markup).includes(meanwhile), `${where}: ${textOf(markup).slice(0, 400)}`);
  }
  // With nothing wrong, and once its pull request is over, nothing is said.
  for (const over of [{ checks: null, mergeable: "clean" }, { mergeable: "conflict", pr: { number: 804, state: "merged", head: "a", ours: true } }]) {
    const page = await followedTask(704, { followUp: null, ...over }, { asked: ASK });
    assert.deepEqual([textOf(statesOf(page)).includes("while it waits"), textOf(page).includes("Meanwhile")], [false, false]);
  }
});

test("a request whose run has left the run history has its row and its way on: an approval is ended, a question withdrawn, and no answer is offered that would be refused", async () => {
  const s = await goneSnapshot();
  const fleet = needsFleet(s, { checks: goneChecks(s) });
  const list = panelOf(await drawNeeds({ snapshot: s, fleet }), "p-wrq-needs");
  assert.match(list, /data-action="approval-end"/);
  // Past the days a saved conversation is kept a reply starts nothing either, so none is asked for.
  assert.match(textOf(list), /The run that asked has left the run history and its conversation is gone, so nothing can answer it: end it, and the task can run again\./);
  const younger = { ...s, parked: s.parked.map((p) => ({ ...p, parkedAt: p.parkedAt + 10 * 86_400_000, ageMs: p.ageMs - 10 * 86_400_000 })) };
  assert.match(textOf(panelOf(await drawNeeds({ snapshot: younger, fleet: needsFleet(younger, { checks: goneChecks(younger) }) }), "p-wrq-needs")), /The run that asked has left the run history: reply on its issue or pull request, or end it, and the task can run again\./);
  assert.doesNotMatch(list, /data-action="(?:parked-answer|question-answer)"/);
  const open = async (target) => panelOf(await drawTasks({ snapshot: s, fleet, query: `open=${encodeURIComponent(`github:${target}`)}` }), "p-wb-panel");
  const [approval, question] = s.parked;
  assert.match(await open(approval.target), /data-action="approval-end"/);
  const asks = await open(question.target);
  assert.match(asks, /data-action="question-withdraw"/);
  assert.doesNotMatch(asks, /data-action="(?:parked-answer|question-answer)"/);
  assert.match(textOf(asks), /the run that asked has left the run history/i);
  assert.doesNotMatch(await drawNeeds({ snapshot: s, role: "viewer" }), /data-action="(?:approval-end|question-withdraw)"/);
});

// ---- one number, in four places ----------------------------------------------------------------------------------------------

const textOf = (markup) => String(markup).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const panelOf = (page, id) => { const from = page.indexOf(`id="${id}"`); return page.slice(from, page.indexOf("data-panel", from + id.length + 30)); };

/** A fleet that holds every kind of thing that needs a person: what pi asks, what the lanes raise, and what is no task at all. */
async function everyKind(over = {}) {
  const [asks, raised] = [await needsSnapshot(), await raisedSnapshot()];
  const lanes = await tasksSnapshot({ list: [...NEEDY, ...FOLLOWED], running: [], waiting: [], parked: asks.parked });
  return { ...asks, work: lanes.work, doctor: raised.doctor, waiting: { ...asks.waiting, rows: [...asks.waiting.rows, ...raised.waiting.rows] }, subscriptionAuth: { state: "ok", connections: [...asks.subscriptionAuth.connections, ...raised.subscriptionAuth.connections] }, parkedQuestionsMore: 2, ...over };
}
/** What each of the four says, as a reader of `role` reads it on its own page. */
async function fourOf(snapshot, role = "operator") {
  const readable = { snapshot, role, fleet: { ...needsFleet(snapshot), parkedCount: async () => countNeeds(snapshot, TASKS_NOW) } };
  const [needs, board] = [await drawNeeds(readable), await drawTasks(readable)];
  const home = textOf(homeYou({ page: "overview", role, readOnly: false, query: {}, env: {}, now: TASKS_NOW, pages: PAGES, data: { now: TASKS_NOW, snapshot } }));
  const badge = (page) => textOf(panelOf(page, "p-nav-parked")).match(/(\S+) ((?:at least )?[\d,]+) needs? you/)?.slice(1) ?? null;
  return {
    home: home.match(/((?:at least )?[\d,]+) requests, (?:\d+ of \d+ to (?:decide|do|approve) shown|the most urgent first)/)?.[1] ?? null,
    needs: textOf(panelOf(needs, "p-wrq-needs").replace(/<details class="wf-tip".*?<\/details>/s, "")).match(/most urgent first (at least [\d,]+|[\d,]+|not known) /)?.[1] ?? null,
    board: textOf(panelOf(board, "p-wb-board")).match(/((?:at least )?[\d,]+) requests in all/)?.[1] ?? null,
    // What the board says beside its total: its lane's tasks, the always-on questions drawn under them, and the rest.
    sum: [textOf(board.slice(board.indexOf('id="lane-you"'))).match(/Needs you (\d+) Tasks waiting for a person/)?.[1], textOf(panelOf(board, "p-wb-board")).match(/And (\d+) questions? from/)?.[1], textOf(panelOf(board, "p-wb-board")).match(/And (?:at least )?(\d+) more things? needs? you/)?.[1]].reduce((sum, x) => sum + Number(x ?? 0), 0),
    why: textOf(panelOf(board, "p-wb-board")).match(/(?:Not read: |An approval that an older machine)[^.]*\./)?.[0] ?? null,
    badges: [badge(needs), badge(board)],
    kept: ((got) => (got === null ? null : { count: got.count, atLeast: got.atLeast }))(await readable.fleet.parkedCount()),
  };
}

test("Home, the sidebar's badge, the board and Needs you say one number on a fleet that holds every kind, and a viewer reads the same", async () => {
  const snapshot = await everyKind();
  const items = needsPageOf({ role: "operator", readOnly: false, query: {}, now: TASKS_NOW, data: { snapshot } }).items;
  const kinds = new Set(items.map((it) => it.kind));
  for (const kind of ["question", "approval", "resident-question", "failed", "resident", "roadmap", "doctor", "subscription-sign-in", "subscription-used", "wait-unclear", "merge-left", "checks-failed", "conflict", "follow-ups-stopped"]) assert.ok(kinds.has(kind), `${kind} is on the fleet`);
  const n = String(items.length + 2);
  for (const role of ["operator", "viewer"]) {
    const said = await fourOf(snapshot, role);
    assert.deepEqual([said.home, said.needs, said.board, said.why], [n, n, n, null], role);
    assert.equal(said.sum, Number(n), `${role}: the board's own parts come to its total, the questions nobody read among them`);
    for (const badge of said.badges) assert.deepEqual(badge, [n, n], `${role}: the number, and the sentence a screen reader reads`);
    assert.deepEqual(said.kept, { count: Number(n), atLeast: false }, "what the fleet reader keeps for every other page");
  }
});

test("a part nobody read makes all four a floor with the same number, and without the questions none of them says one, never a 0", async () => {
  for (const over of [{ failed: { unreachable: "x" } }, { roadmapsWaiting: { rows: [], unreadable: "timeout" } }, { olderWorkers: ["mini2"] }, { work: { ...(await everyKind()).work, read: "partial" } }]) {
    const said = await fourOf(await everyKind(over));
    assert.match(said.needs, /^at least \d+$/, JSON.stringify(over).slice(0, 60));
    assert.deepEqual([said.home, said.board], [said.needs, said.needs], JSON.stringify(over).slice(0, 60));
    assert.match(said.why ?? "", over.olderWorkers ? /^An approval that an older machine asked for may be missing here\.$/ : /^Not read: .*, so more may wait for you\.$/, `the board says why its number, and the badge's, is a floor: ${JSON.stringify(over).slice(0, 60)}`);
    const n = said.needs.replace("at least ", "");
    for (const badge of said.badges) assert.deepEqual(badge, [`${n}+`, said.needs]);
    assert.deepEqual(said.kept, { count: Number(n), atLeast: true });
  }
  const none = await fourOf(await everyKind({ parkedUnreachable: "timeout" }));
  assert.deepEqual([none.home, none.needs, none.board, none.badges, none.kept], [null, "not known", null, [null, null], { count: null, atLeast: true }]);
});

test("an agent reads the same number in its three places as a person, whatever was not read: only the words differ, and no subscription is named to it", async () => {
  const base = await everyKind();
  const silent = { unreachable: "no answer" };
  const states = { whole: {}, older: { olderWorkers: ["mini2"] }, failed: { failed: silent }, doctor: { doctor: silent }, waiting: { waiting: silent }, lanes: { work: { ...base.work, read: "partial" } }, roadmaps: { roadmapsWaiting: { rows: [], unreadable: "no answer" } }, subscriptions: { subscriptionAuth: { state: "unavailable", connections: [] } }, "some subscriptions": { subscriptionAuth: { state: "partial", connections: [] } }, questions: { parkedUnreachable: "no answer" } };
  for (const [name, over] of Object.entries(states)) {
    const snapshot = { ...base, ...over };
    const [person, agent] = [await fourOf(snapshot), await fourOf(snapshot, "agent")];
    assert.deepEqual([agent.needs, agent.board, agent.badges, agent.why], [person.needs, person.board, person.badges, person.why], name);
  }
  // Home's own load for each.
  const home = async (role) => { const data = await loadPageData("overview", {}, { fleet: needsFleet(base), now: () => TASKS_NOW, deployment: { folder: "pi-dispatch" } }, { role }); return textOf(homeYou({ page: "overview", role, readOnly: false, query: {}, env: {}, now: TASKS_NOW, pages: PAGES, data })).match(/((?:at least )?[\d,]+) requests, (?:\d+ of \d+ to decide shown|the most urgent first)/)?.[1]; };
  assert.match(await home("agent") ?? "", /\d/);
  assert.equal(await home("agent"), await home("operator"));
  const list = textOf(panelOf(await drawNeeds({ snapshot: base, role: "agent", query: "kind=do" }), "p-wrq-needs"));
  assert.match(list, /A subscription .*(?:Needs signing in again|needs signing in again)/);
  const named = base.subscriptionAuth.connections.map((c) => c.id);
  assert.ok(named.length >= 2 && named.every((id) => !list.includes(id)), "which subscription is a person's to read");
  const own = textOf(panelOf(await drawNeeds({ snapshot: base, query: "kind=do" }), "p-wrq-needs"));
  assert.ok(named.every((id) => own.includes(id)), "and a person reads it");
});

test("a request that is being answered waits for nobody, and a task pi asks about is one thing with what went wrong on it: neither is counted twice", async () => {
  const base = await everyKind();
  const before = countNeeds(base, TASKS_NOW).count;
  const [first, ...rest] = base.parked;
  assert.equal(countNeeds({ ...base, parked: [{ ...first, answering: "gh-answer" }, ...rest] }, TASKS_NOW).count, before - 1);
  // The same item asked about and red: its card is one need, and the request's row says the rest.
  const red = NEEDY.find((f) => f.checks?.state === "failed");
  const asked = { ...rest.find((p) => p.question && p.target) ?? first, jobId: "gh-asks", target: red.item.replace(/^github:/, ""), kind: "github", project: red.project };
  const lanes = await tasksSnapshot({ list: [red], running: [], waiting: [], parked: [asked] });
  const alone = { ...lanes, parked: [asked] };
  assert.equal(countNeeds(alone, TASKS_NOW).count, countNeeds({ ...alone, work: { ...alone.work, cards: { ...alone.work.cards, you: [] } } }, TASKS_NOW).count, "the card adds nothing to its request");
  // The lanes are kept a while and the requests are not: read before it was asked, the card is raised still, and one need all the same.
  const earlier = await tasksSnapshot({ list: [red], running: [], waiting: [], parked: [] });
  assert.equal(earlier.work.cards.you[0].asks.length, 0);
  assert.equal(countNeeds({ ...earlier, parked: [asked] }, TASKS_NOW).count, countNeeds(earlier, TASKS_NOW).count, "its question stands for it");
  // A run the setup refused that is a failed job too is one thing to fix: its Retry, with why.
  const refused = await tasksSnapshot({ list: FOLLOWED.filter((f) => f.item === "github:acme/web#710"), running: [], waiting: [], parked: [] });
  const failed = { rows: [{ ...base.failed.rows[0], jobId: refused.work.cards.you[0].last.runId }], more: 0 };
  assert.equal(countNeeds({ ...refused, failed }, TASKS_NOW).count, countNeeds({ ...refused, failed: { rows: [], more: 0 } }, TASKS_NOW).count);
  const [item] = needsPageOf({ role: "operator", readOnly: false, query: {}, now: TASKS_NOW, data: { snapshot: alone } }).items.filter((it) => it.jobId === "gh-asks");
  assert.match(item.beside, /^Meanwhile 2 of 9 checks failed on its pull request\.$/);
});

// ---- over a real Valkey ------------------------------------------------------------------------------------------------------

const url = process.env.VALKEY_TEST_URL;
test("the fleet reader's own path to a task's record: read, asked, stopped and followed again, each written once and looked at next", { skip: url ? false : "VALKEY_TEST_URL is not set" }, async () => {
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const { workDueKey, workDueMember, workRecordKey } = await import("@edgehero/pi-dispatch/work-record");
  const { createFleetReader } = await import("../src/read-model.mjs");
  const item = `github:acme/asks-${process.pid}-${Date.now()}#538`;
  const redis = makeRedisClient(url);
  redis.on("error", () => {});
  const queue = () => ({ name: "pi-jobs", async close() {} });
  const fleet = createFleetReader({ valkeyUrl: url, logsDir: "/nonexistent-pd-1309" }, { makeQueueFn: queue, redisFn: () => redis, nowFn: () => NOW });
  try {
    assert.equal((await fleet.followUpAsks.read(item)).record, null);
    await redis.set(workRecordKey(item), JSON.stringify({ ...stopped(), item, gen: 1 }), "PX", 60_000);
    const { record } = await fleet.followUpAsks.read(item);
    assert.equal(record.followUps.state.why, "follow-up-cap");
    assert.deepEqual(await fleet.followUpAsks.end({ item, choice: "last", pullRequest: 540, head: "0".repeat(40) }), { ok: false, why: "moved" });
    assert.deepEqual(await fleet.followUpAsks.end({ item, choice: "last", pullRequest: 540, head: HEAD }), { ok: true });
    assert.equal(await redis.zscore(workDueKey("github"), workDueMember(item, "web")), String(NOW), "its look comes now");
    const asked = (await fleet.followUpAsks.read(item)).record.followUps;
    assert.deepEqual([asked.again, asked.end], [{ pr: 540, head: HEAD, at: NOW }, { choice: "last", at: NOW, pr: 540, head: HEAD }]);
    assert.equal((await fleet.followUpAsks.stop({ item })).ok, true);
    const off = (await fleet.followUpAsks.read(item)).record.followUps;
    assert.deepEqual([off.off, off.again, off.end ?? null, off.sent.length], [{ at: NOW }, null, null, 3], "a stop drops the one asked for and keeps what was sent");
    assert.equal((await fleet.followUpAsks.resume({ item })).ok, true);
    assert.equal((await fleet.followUpAsks.read(item)).record.followUps.off, null);
  } finally {
    await redis.zrem(workDueKey("github"), workDueMember(item, "web"));
    const keys = await redis.keys(`*${item.slice("github:".length)}*`);
    if (keys.length > 0) await redis.del(...keys);
    await fleet.dispose();
  }
});

test("issue #1310: One last round counts the automation's uncapped review at the deployment's cap, as the worker's look does", async () => {
  // $3.00 spent, a $1.00 follow-up, a $6.00 limit, no cap on the automation, and a review with none of its own.
  const entry = { on: FOLLOW_ENTRY.on, run: { kind: "github", flow: "fix", resume: true, review: { flow: "review" }, followUp: { maxCostUsd: "1.00", maxItemUsd: "6.00" } } };
  const fits = await world(stopped(), { entry, env: { PI_MAX_COST_USD: "1.50" } }).preview("task-end");
  assert.deepEqual([fits.refusal, typeof fits.payload], [undefined, "object"], "$3.00 + $1.00 + a $1.50 review fits under $6.00");
  for (const [why, env] of [["a $2.50 review does not", { PI_MAX_COST_USD: "2.50" }], ["no cap anywhere: no bound", {}]]) {
    const out = await world(stopped(), { entry, env }).preview("task-end");
    assert.match(out.refusal ?? "", /One more round would pass what its automation allows to be spent on one task\. Raise that limit first/, why);
  }
});
