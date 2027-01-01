/**
 * The words of a preview (issue #1706, `preview-ask.mjs` and `preview-asks.mjs`): every action has its own, and what no
 * entry can forget the composer adds. `console-actions.test.mjs` holds the same rules over a real preview of every action.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { planProjectDelete, planProjectEdit } from "../src/write-plans.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { ACTIONS } from "../src/console/actions.mjs";
import { ASK_LIMITS, askOf, buttonWords, plainTitle, shortRef } from "../src/console/preview-ask.mjs";
import { PREVIEW_ASKS } from "../src/console/preview-asks.mjs";
import { faults, HELD_ELSEWHERE, heldAsk, unsaidWord } from "./helpers/ask-rules.mjs";

const names = ACTIONS.map((a) => a.name);

test("every action of the console has words of its own, and no words are left of an action that is gone", () => {
  assert.deepEqual(names.filter((n) => !Object.hasOwn(PREVIEW_ASKS, n)), []);
  assert.deepEqual(Object.keys(PREVIEW_ASKS).filter((n) => !names.includes(n)), []);
  assert.throws(() => askOf("no-such-action"), /no-such-action has no words of its own/);
});

test("a report to an always-on automation names it, and says that the photo goes along (issue #1653)", () => {
  const said = (report, more = [], plan = { resident: "triage" }) => askOf("todo-report", { out: { target: "b".repeat(64), free: true, payload: { plan: { ...plan, report } }, summary: ["Report the To do triage asked on its page as done, as ops", ...more] }, label: "Report it", undo: "Its own worker writes it into its inbox." }).lines.map((l) => l.words);
  assert.deepEqual(said({ outcome: "done", photo: "a".repeat(64) }, ["1 of its 2 steps is ticked; triage reads which.", "2 of its 3 steps are ticked; triage reads which."]), ["triage goes on with your word", "Your photo goes with it", "No Undo"]);
  assert.deepEqual(said({ outcome: "done" }, ["triage asked to have back: the meter. Your report has none, and goes as it is."]), ["triage asked for something you left empty", "triage goes on with your word", "No Undo"]);
  assert.deepEqual(said({ outcome: "done" }, [], {}), ["pi goes on with your word", "No Undo"], "a task's is pi's, as it was");
});

test("Done asks about the step nobody ticked by its words, about more of them by number, and about none where all are ticked (issue #1872)", () => {
  const ask = (plan, outcome = "done") => askOf("todo-report", { out: { target: "b".repeat(64), payload: { plan: { ...plan, report: { outcome } } }, summary: [`Report the To do on web#552 as ${outcome === "done" ? "done" : "something that cannot be done"}, as ops`] }, label: "Report it", undo: "Withdraw", undoable: true });
  const open = (...ns) => ns.map((n) => ({ n, words: `Do thing ${n}` }));
  const one = ask({ steps: 2, ticked: 1, open: open(2) });
  assert.deepEqual([one.title, one.go], ["Tell pi that both are done?", "Yes, tell pi"]);
  assert.deepEqual(one.lines[0], { icon: "attention", words: "Step 2 has no tick yet", small: "is it done as well? Do thing 2" });
  assert.deepEqual(ask({ steps: 4, ticked: 1, open: open(2, 3, 4) }).lines[0], { icon: "attention", words: "3 steps have no tick yet", small: "are they done as well? Steps 2, 3, 4" });
  const all = ask({ steps: 3, ticked: 3, open: [], resident: "triage" });
  assert.deepEqual([all.title, all.go, all.lines.some((line) => line.icon === "attention")], ["Tell triage that all 3 are done?", "Yes, tell triage", false]);
  assert.equal(ask({ steps: 1, ticked: 0, open: [] }).title, "Tell pi that it is done?");
  const cannot = ask({ steps: 2, ticked: 1, open: open(2) }, "cannot");
  assert.ok(cannot.go === "Report" && !cannot.lines.some((line) => /tick/.test(line.words)), "what cannot be done asks about no step");
});

test("the most it may pay is on the button as the action says it, and in a line", () => {
  const ask = (label, more = {}) => askOf("retry-failed", { out: { summary: ["Retry failed job gh-1 on pi-jobs"], ...more }, label, paid: true });
  for (const [label, go, line] of [
    ["Retry for up to $2.00", "Try again, up to $2.00", "It may pay $2.00"],
    ["Retry, at least $1.50", "Try again, at least $1.50", "It may pay at least $1.50"],
    ["Retry (reserve unknown)", "Try again", "What it may pay is not known"],
    ["Retry (zero-rated)", "Try again", "It pays nothing"],
    ["Retry, 1 job slot", "Try again", "No limit in dollars holds it"],
    ["Retry, no dollar reserve (subscription)", "Try again", "It pays no dollars"],
  ]) {
    const got = ask(label);
    assert.deepEqual([got.go, got.lines.some((l) => l.icon === "spend" && l.words === line)], [go, true], JSON.stringify(got));
    assert.deepEqual(faults(got, { undoable: false }), [], label);
  }
  assert.equal(ask("Retry", { reserve: { invalid: true } }).lines.find((l) => l.icon === "attention").words, "It will not start");
  assert.equal(buttonWords("Turn on for up to $2.00 each"), "Turn on, up to $2.00 each");
});

test("whether there is an Undo is always the last line, and what lets a job do more is always said, whatever the entry has to say itself", () => {
  for (const name of names) {
    for (const undoable of [true, false]) {
      let ask;
      // An entry may need the planner's own answer: those are drawn from real ones in console-actions.test.mjs.
      try { ask = askOf(name, { out: { summary: ["Change it"], targets: [{}, {}], target: "x" }, label: "Change it for up to $2.00", undo: "Put it back", undoable, widens: true, paid: true }); } catch { continue; }
      const last = ask.lines.at(-1);
      assert.equal(last.icon, "rerun", name);
      assert.match(last.words, /Undo|undoes|Withdraw|take (?:it|each) back/, name);
      assert.ok(ask.lines.length <= ASK_LIMITS.lines, name);
      assert.ok(ask.lines.some((l) => l.icon === "spend"), `${name}: the money`);
      assert.ok(PREVIEW_ASKS[name].wide === true || ask.lines.some((l) => l.words === "It lets its jobs do more than now"), `${name}: that it widens`);
    }
  }
});

test("a job is named by its task: the title in the question where it is short, with the reference under it; a long one stands under the reference; without one it is this job", () => {
  const ask = (subject) => askOf("rerun", { out: { summary: ["Re-run gh-1: a run"] }, label: "Re-run", undo: "Cancel the new run", undoable: true, subject });
  assert.deepEqual(((a) => [a.title, a.about])(ask({ ref: "web#491", text: "Refunds fail" })), ["Run Refunds fail again?", "web#491"]);
  const long = "x".repeat(61);
  assert.deepEqual(((a) => [a.title, a.about])(ask({ ref: "web#491", text: long })), ["Run web#491 again?", long]);
  assert.deepEqual(((a) => [a.title, a.about])(ask({ ref: "web#491", text: null })), ["Run web#491 again?", null]);
  assert.deepEqual(((a) => [a.title, a.about])(ask(null)), ["Run this again?", null]);
  // A title is a stranger's text, so a pattern of `replace` in it stays the text it is.
  assert.equal(ask({ ref: "web#491", text: "Pay $& and $1" }).title, "Run Pay $& and $1 again?");
});

test("a reference is short, and a planner's first line is cut to its question", () => {
  for (const [from, to] of [["github:acme/web#491", "web#491"], ["gitlab:a/b/c!7", "c!7"], ["local:ops#1", "ops-1"], ["Move acme/web#2 up", "Move web#2 up"], ["see docs/a.md", "see docs/a.md"]]) assert.equal(shortRef(from), to);
  for (const [from, to] of [["Set maxTurns: 30 to 40", "Set maxTurns"], ["Answer web#1 for up to $2.00, held now", "Answer web#1"], ["Cancel it (acme/web#4)", "Cancel it"], ["Send it to triage, as rob", "Send it to triage"]]) assert.equal(plainTitle(from), to);
});

test("a roadmap's move says which goal it moves and how that stands then, and a goal named late is not one", () => {
  const ask = (...lines) => askOf("roadmap-move", { out: { summary: ["Move acme/web#2 from Now to Later on web's roadmap", ...lines] }, label: "Move", undo: "Move it back", undoable: true });
  assert.deepEqual(ask("Exports are stable: 3 days of slack now, not reached in time then", "Billing: 21 days of slack now, waits for Exports are stable then").lines[0], { icon: "fit", words: "Exports are stable", small: "not reached in time then, and 1 more" });
  assert.ok(!ask("It then stands at 1 of 3 in Later").lines.some((l) => l.icon === "fit"));
});

test("what a limit does to a job is what the worker does: one on runs or dollars refuses it, one at once lets it wait", () => {
  const line = (entry) => askOf("limit-add", { out: { summary: ["Add limit"], plan: { entry: { scope: "acme/web", ...entry } } }, label: "Add", undo: "Delete it", undoable: true }).lines.map((l) => l.words);
  assert.ok(line({ day: 3 }).includes("Its jobs are refused past 3 runs a day"));
  assert.ok(line({ weekUsd: "20" }).includes("Its jobs are refused past $20 a week"));
  assert.ok(line({ concurrent: 1 }).includes("Its jobs wait while one of them runs"));
  // A change shows both numbers, and says where it lets more through than now; a limit that goes says which one.
  const edit = (before, entry) => askOf("limit-edit", { out: { summary: ["Edit scoped limit row 1"], plan: { before: { scope: "acme/web", ...before }, entry: { scope: "acme/web", ...entry } } }, label: "Change it", undo: "Back", undoable: true });
  const up = edit({ day: 10 }, { day: 20 });
  assert.deepEqual([up.change, up.lines[0].words, up.lines[0].small], [["10 runs a day", "20 runs a day"], "It lets more through than now", "10 runs a day becomes 20 runs a day"]);
  assert.ok(!edit({ day: 20 }, { day: 10 }).lines.some((l) => /more through/.test(l.words)));
  assert.deepEqual(edit({ day: 10, week: 30 }, { week: 30 }).change, ["10 runs a day", "no limit"]);
  assert.equal(edit({ day: 10, week: 30 }, { day: 11, week: 31 }).change, null, "two numbers have no one that is large");
  assert.equal(askOf("limit-delete", { out: { summary: ["Delete scoped limit row 2", "Remove scoped limit row 2: acme/api day 5 dayUsd 10"], plan: {} }, label: "Delete", undoable: false }).lines[0].words, "It lifts 5 runs a day and $10 a day");
});

test("a way back is promised only where there is one, and what an older machine can't read is said", () => {
  const last = (name, undoable, undo) => askOf(name, { out: { summary: ["Do it"], plan: {}, payload: {} }, label: "Do it", undo, undoable }).lines.at(-1);
  assert.deepEqual(last("todo-report", false, "Its own worker writes it into its inbox."), { icon: "rerun", words: "No Undo", small: "Its own worker writes it into its inbox" });
  assert.equal(last("todo-report", true, "Withdraw").words, "You can take it back");
  assert.equal(last("triggers-copy", false, "take it out there").words, "No Undo");
  const older = "The triggers file goes to version 24. A worker, receiver or poller of an earlier release does not read that: upgrade every machine first.";
  assert.ok(askOf("standing-answer-add", { out: { summary: ["Adopt \"Which key?\" for web", older], plan: {} }, label: "Adopt", undoable: false }).lines.some((l) => l.words === "Upgrade every machine first"));
});

test("the rules find what breaks them", () => {
  const good = { title: "Delete the project web?", go: "Delete the project", change: null, lines: [{ icon: "done", words: "It is gone", small: "" }, { icon: "rerun", words: "No Undo", small: "" }] };
  assert.deepEqual(faults(good, { undoable: false }), []);
  for (const bad of [{ title: "Delete the project web" }, { go: "Remove the project" }, { go: "Project delete" }, { lines: good.lines.slice(0, 1) }, { lines: good.lines.toReversed() }, { title: "Delete undefined project?" }, { lines: [{ icon: "nope", words: "x", small: "" }, good.lines[1]] }]) {
    assert.notDeepEqual(faults({ ...good, ...bad }, { undoable: false }), [], JSON.stringify(bad));
  }
  assert.notDeepEqual(faults(good, { undoable: true }), [], "No Undo where there is one");
  assert.equal(unsaidWord({ title: "Cancel 2 held jobs?", go: "Cancel them" }), null);
});

test("the four acts whose planners need a machine of their own, over answers as those planners make them", () => {
  const held = new Set();
  const lines = (name, out, body) => heldAsk(name, out, body, held).lines.map((l) => l.words);
  assert.ok(lines("fleet-upgrade-end", { target: "fleet", payload: {}, summary: ["End the fleet upgrade here and resume the queues", "mini2 may still run an older release."] }).includes("Jobs start again"));
  assert.ok(lines("fleet-upgrade-end", { target: "fleet", payload: {}, summary: ["End the fleet upgrade here and resume the queues", "Every machine was done.", "It holds no queue paused."] }).includes("It held nothing paused"));
  const slot = { slots: 1, dollarsMicros: 1_000_000, capMicros: 1_000_000, zeroRated: false };
  assert.ok(lines("fleet-upgrade-rerun", { target: "fleet", targets: [{ jobId: "gh-1", reserve: slot }, { jobId: "gh-2", reserve: slot }], payload: { runs: {} }, reserve: { bulk: true, slots: 2, dollarsMicros: 2_000_000, unknown: 0 }, summary: ["Run again 2 runs queued during the upgrade to 5.9.0 or before it"] }).some((l) => l.startsWith("It may pay")));
  const unlink = { target: "mini1", payload: { host: "mini1", input: { connection: "claude-main" }, plan: { provider: "anthropic", owner: "mini2" } }, summary: ["Take claude-main out for mini1"] };
  assert.equal(heldAsk("host-auth-unlink", unlink, { host: "mini1", connection: "claude-main" }, held).title, "Take claude-main out for mini1?");
  assert.ok(lines("valkey-listen", { target: "mini1", danger: true, payload: { op: "setup-env-set", before: "" }, summary: ["Let other machines reach Valkey at 10.0.0.2"] }).includes("Machines on that network can reach it"));
  assert.ok(lines("valkey-listen", { target: "mini1", danger: true, payload: { op: "setup-env-unset", before: "10.0.0.2" }, summary: ["Close Valkey to other machines"] }).includes("Only this machine can reach it"));
  assert.deepEqual([...held].sort(), HELD_ELSEWHERE["console-preview-ask.test.mjs"]);
});

test("what changes is said, and a sentence that explains is not a change", () => {
  const said = (name, summary, more = {}) => askOf(name, { out: { summary, ...more }, label: "Confirm", undoable: true }).lines.map((l) => [l.words, l.small]);
  const run = askOf("trigger-edit", { out: { summary: ["Edit trigger row 2", "Turns: the deployment's 30 to no limit.", "Only a person lifts a limit: an agent's proposal waits for a person.", "Stamps the file version 21: a host from before 5.0.0 ignores that.", "mini1 reads what this change needs."] } });
  assert.deepEqual([run.change, run.lines.map((l) => l.icon)], [["Turns: the deployment's 30", "no limit"], ["clock", "fleet", "rerun"]], "alone, with neither sentence beside it");
  const council = ["Change billing's council", "A day's cap goes from $3.00 to $2.00: this narrows it", "It may decide roadmap requests too: this widens its mandate", "Its shadow record starts again: 9 requests counted so far", "For requests asked from now on", "Kept in projects.json"];
  assert.deepEqual(said("council-settings", council).slice(0, 2), [["It may decide roadmap requests too", "A day's cap goes from $3.00 to $2.00"], ["Its record in shadow starts again", ""]]);
  assert.equal(said("council-settings", [...council, "A council's time goes from 5 to 4 minutes: this narrows it"])[0][1], "and 2 more changes");
  assert.deepEqual(said("health-set", ["Change watch source billing-health", "triage is measured no more. An issue open for it stays open for a person to close: nothing measures it well again"])[0], ["triage is measured no more", "an issue that is open for it stays"]);
  // A project's change in its planner's own sentences: a name, and repositories that come and go, several of them on one line.
  const projectsFile = join(tempDir("preview-ask-"), "projects.json");
  writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "billing", name: "billing", members: ["github:acme/billing", "github:acme/old"] }] }));
  const edit = (params) => { const { plan } = planProjectEdit({ params: { id: "billing", ...params }, paths: { projectsFile, scopedLimitsPath: null, triggersPath: null }, env: {} }); return said("project-edit", [plan.title, ...plan.summary], { plan })[0]; };
  assert.deepEqual(edit({ name: "Billing and invoices" }), ["Its name was billing", ""]);
  assert.deepEqual(edit({ members: ["github:acme/billing", "github:acme/old", "github:acme/api", "github:acme/web"] }), ["It gets 2 repositories", ""]);
  assert.deepEqual(edit({ members: ["github:acme/billing", "github:acme/api"] }), ["It gets github:acme/api", "and loses github:acme/old"]);
  // What a repository gains or loses with its project: its budget, its hosts and who pays, each said or counted.
  const full = { id: "billing", name: "Billing", members: ["github:acme/billing", "github:acme/old"], egress: { block: ["ads.example.com"] }, logins: { anthropic: "work" } };
  writeFileSync(projectsFile, JSON.stringify({ version: 8, projects: [full, { id: "plain", members: ["github:acme/plain"] }] }));
  const all = (params) => { const { plan, refusal } = planProjectEdit({ params: { id: "billing", ...params }, paths: { projectsFile, scopedLimitsPath: null, triggersPath: null }, env: {} }); assert.equal(refusal, undefined); return said("project-edit", [plan.title, ...plan.summary], { plan }).slice(0, -1); };
  assert.deepEqual(all({ members: ["github:acme/billing"] }), [["It loses github:acme/old", ""], ["What the project blocks may open again for it", "also for the runs at work now"], ["The project's budget holds it no more", "and 1 more, under Every detail"]]);
  assert.deepEqual(all({ members: [...full.members, "github:acme/new"] }), [["It gets github:acme/new", ""], ["What the project blocks is blocked for it too", "also for the runs at work now"], ["The project's logins pay for it", "from the next job on"]]);
  assert.deepEqual(all({ members: ["github:acme/billing", "github:acme/new"] }).slice(0, 2), [["It gets github:acme/new", "and loses github:acme/old"], ["What the project blocks may open again for what leaves", "also for the runs at work now"]], "one comes and one goes: each line says which");
  const gone = planProjectDelete({ id: "billing", paths: { projectsFile, scopedLimitsPath: null, triggersPath: null }, env: {} }).plan;
  assert.deepEqual(said("project-delete", [gone.title, ...gone.summary], { plan: gone }).slice(0, -1), [["Its repositories, tasks and runs stay", ""], ["What the project blocks may open again for its repositories", "also for the runs at work now"], ["The project's logins pay for its repositories no more", "what the automation names pays, else the machine's default"]]);
  assert.deepEqual(said("project-delete", ["Delete project billing", "An agent may put merging back in shadow by itself again for github:acme/web: the project kept that for a person"], { plan: { deleted: "billing" } })[1], ["An agent may put merging back in shadow", "by itself, for its repositories: the project kept that for a person"]);
  assert.deepEqual(all({ name: "" })[0], ["Its name was Billing", "it is shown as billing"]);
  assert.deepEqual(said("project-edit", ["Edit project plain"], { plan: { before: { id: "plain" }, after: { id: "plain", name: "Plain" } } })[0], ["It gets a name of its own", ""]);
  // A row's field and the sentence that explains it are one change.
  assert.deepEqual(askOf("trigger-edit", { out: { summary: ["Edit trigger row 2", "trigger row 2 (label) maxTurns: 30 to -", "Turns: no limit. A run goes on until it is done, idle for 10m, or stopped."] } }).change, ["Max turns: 30", "not set"]);
  assert.deepEqual(said("model-role-edit", ["Set model role default/editor"], { payload: { body: { model: "openai/gpt-5" } } })[0], ["Its first model is openai/gpt-5", ""]);
});

test("who may use a new credit, and what a job does without it, are said as they will be (#1751)", () => {
  const said = (name, plan) => { const got = askOf(name, { out: { target: "mini1", payload: { host: "mini1", plan }, summary: ["Use the included credit"] }, body: {}, label: "Confirm" }); return got.lines.map((l) => `${l.words} ${l.small ?? ""}`).join(" / "); };
  const credit = (usedBy) => said("host-auth-credit", { connection: "claude-own", after: { usd: "100.00", usedBy } });
  assert.match(credit("every"), /For every automation with a dollar limit of its own one can turn it off for itself/); assert.match(credit("marked"), /Only for the automations you allow it/);
});

test("a line never says what its planner denies", () => {
  const lines = (name, summary, more = {}) => { const got = askOf(name, { out: { summary, ...more }, label: "Confirm", undoable: false }); return [got.title, ...got.lines.map((l) => [l.words, l.small].filter(Boolean).join(", "))]; };
  const says = (name, summary, more) => lines(name, summary, more).join(" | ");
  const nothing = "Nothing is posted on web#415: its pull request keeps no copy of an answer given here, and the audit log has it.";
  const kept = "Kept for the whole project api: later runs and reviews of its other tasks get this answer.";
  assert.match(says("parked-answer", ["Answer web#415", nothing]), /Nothing is written on the task, the audit log has your answer/);
  assert.doesNotMatch(says("parked-answer", ["Answer web#415", nothing]), /also goes on the task/);
  assert.match(says("parked-answer", ["Answer web#415", "Posts your answer on web#415 as a reply."]), /Your answer also goes on the task, with your name/);
  assert.match(says("parked-answer", ["Answer web#415", kept]), /it is kept for the whole project/);
  assert.match(says("question-answer", ["Answer web#415", kept, "This replaces project api's answer: x"]), /it replaces the project's earlier answer/);
  assert.doesNotMatch(says("answer-withdraw", ["Take back sam's choice on web#415", "No open question of it is on record: it closed since, so it may not ask again."]), /answer it again/);
  assert.match(says("answer-withdraw", ["Take back sam's choice on web#415"]), /The request waits for you again.*answer it again in Needs you/);
  const off = (line) => says("trigger-off", ["Switch off trigger row 1", ...(line ? [line] : [])]);
  assert.match(off("The receiver on mini2 (5.7.1) does not read a file at version 21, so it keeps the triggers of before until upgraded and restarted"), /An older machine goes on starting it/);
  assert.match(off("Which release each machine runs could not be read: one of an earlier release does not read the switch"), /Nothing starts it any more, but for a machine of an earlier release/);
  assert.match(off(null), /Nothing starts it any more \|/);
  assert.match(says("follow-up-resume", ["Follow web#538 again", "Nothing starts from this as things stood at the last look: its 3 rounds are used"]), /Nothing starts from it as it is now, its 3 rounds are used/);
  const source = says("secret-profile-add", ["Declare a secret resolver", "This replaces the current resolver, prod: /r"], { plan: { name: "prod" } });
  assert.match(source, /^Replace the secret source prod\?.*What uses it reads from the new one/);
  assert.doesNotMatch(source, /No automation uses it yet/);
  assert.match(says("login-choose", ["Run web on gpt-x", "No machine that runs now says it has gpt-x: until one does, these jobs wait"], { plan: { login: "gpt-x" } }), /No machine that runs now has that login/);
  assert.match(says("mcp-server-add", ["Change acme on mini1", "acme-write goes: this names no tool that writes. A job that uses that name is refused before it starts"]), /A job that uses a name that goes is refused/);
  const env = (line) => says("host-env-set", ["Set PI_X on mini1", line], { payload: { key: "PI_X", restart: "now" } });
  assert.match(env("The worker on mini1 restarts now and interrupts the 1 job it runs: gh-7 (2m)."), /Its worker restarts now, and cuts off what it runs/);
  assert.match(says("host-secret-replace", ["Replace GITLAB_TOKEN on mini2", "The receiver on mini2 restarts at once; a webhook is answered 503."], { payload: { restart: "now" } }), /The receiver there restarts at once/);
  assert.match(says("package-canary", ["Try x 2", "A job like it is already queued or running."], { payload: { canary: { name: "x", version: "2" } } }), /One like it runs.*someone else's code, with the job's keys, that job alone uses it/);
});

test("the jobs it refuses, what it widens and a file an older machine misreads are said, and a row's fields as they change", () => {
  const got = (summary) => askOf("trigger-edit", { out: { summary: ["Edit trigger row 1", ...summary] }, label: "Confirm", undoable: true });
  const words = (summary) => got(summary).lines.map((l) => [l.words, l.small]);
  const refused = (n) => `With this change, a host reading this file refuses ${n} of this trigger's jobs in line, before it spends: gh-1 as trigger-skew.`;
  assert.deepEqual(words([refused(1)]).filter(([w]) => /refused/.test(w)), [["1 job in line is refused by it", "before it spends anything"]]);
  assert.equal(words([refused(3)]).some(([w]) => w === "3 jobs in line are refused by it"), true);
  assert.equal(words([]).some(([w]) => /refused/.test(w)), false);
  assert.deepEqual(words(["This widens what a run may do: turns go from 30 to no limit. Idle still ends one."]).find(([w]) => /more than now/.test(w)), ["It lets its jobs do more than now", "turns go from 30 to no limit"]);
  const stamp = "Stamps the file version 21: a host from before 5.0.0 ignores that and runs this trigger's jobs wider.";
  assert.equal(words([stamp]).some(([w]) => w === "Upgrade every machine first"), true);
  assert.equal(words([stamp, "mini1 and mini2 each read what this change needs."]).some(([w]) => w === "Upgrade every machine first"), false, "where each one reads it there is nothing to upgrade");
  assert.deepEqual(got(["trigger row 1 (label) flow: triage to review"]).change, ["Flow: triage", "review"]);
  assert.deepEqual(got(["trigger row 1 (label) flow: triage to triage, memory: - to 6g"]).change, ["Memory: not set", "6g"], "only what changes");
  assert.deepEqual(words(["trigger row 1 (label) flow: triage to review, memory: - to 6g"])[0], ["Flow: triage to review", "Memory: not set to 6g"]);
});

test("a re-run that pi takes over says what pi gets, what it draws from and that it stays with it (#1778)", () => {
  const got = (plan) => askOf("rerun", { out: { summary: ["Let pi go on with gh-1: a github run"], payload: { plan } }, label: "Let pi go on", undo: "Cancel the new run", undoable: true, subject: { ref: "web#491", text: "Fix the export" } });
  const pi = got({ agent: "pi", from: "Antigravity", draws: "the month Google gives apps such as pi" });
  assert.match(pi.title, /^Let pi go on with Fix the export\?$/); assert.equal(pi.go, "Let pi go on");
  assert.deepEqual(pi.lines.slice(0, 3).map((l) => [l.words, l.small]), [["It gets no talk of Antigravity", "so it reads the code again"], ["It draws from the month Google gives apps such as pi", ""], ["Its follow-ups stay with pi", ""]]);
  assert.match(got({}).title, /^Run Fix the export again\?$/); assert.equal(got({}).go, "Run again");
});
