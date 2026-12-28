/**
 * The words of a preview (issue #1706, `preview-ask.mjs` and `preview-asks.mjs`): every action has its own, and what no
 * entry can forget the composer adds. `console-actions.test.mjs` holds the same rules over a real preview of every action.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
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
      assert.match(last.words, /Undo|undoes|Withdraw/, name);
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
  assert.equal(last("todo-report", true, "Withdraw").words, "Withdraw takes it back");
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
