// What a run took of the plan of another agent (issue #1843), as every page says it: a share and at least, never dollars, never a list price, and never 0% where nothing is counted yet.
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentWorkRecord } from "../src/work-view.mjs";
import { planUsedParts, planUsedText } from "../src/run-agent.mjs";
import { spendApi, spendNumbers } from "../src/spend-view.mjs";
import { fleetPayload } from "./helpers/spend-fleet.mjs";
import { RUN_ENDED_DRAW, drawEnded, endedRecord } from "./helpers/run-ended-goldens.mjs";
import { SPEND_DRAW, agentRecords } from "./helpers/spend-goldens.mjs";
import { OTHER_AGENT_TASK, TASK_DRAW, drawTask } from "./helpers/task-page-goldens.mjs";
import { wordsOf } from "./helpers/real-console.mjs";

const both = (five, week) => [{ window: "five-hour", used: five, after: 50 }, { window: "seven-day", used: week, after: 60 }];

test("a share is said at least, its week first, and nothing counted is no 0%", () => {
  assert.equal(planUsedText(both(12, 3)), "at least 3% of its week and at least 12% of its 5 hours");
  assert.equal(planUsedText(both(12.4, 0.3)), "at least 0.3% of its week and at least 12% of its 5 hours");
  assert.equal(planUsedText(both(0, 0)), "nothing counted yet of its week or its 5 hours");
  assert.equal(planUsedText(both(4, 0)), "at least 4% of its 5 hours", "a limit nothing is counted of says nothing beside one that does");
  assert.equal(planUsedText([{ window: "seven-day", used: 2, after: 3 }]), "at least 2% of its week");
  for (const none of [undefined, null, [], [{ window: "monthly", used: 1, after: 2 }], "3%"]) assert.deepEqual([planUsedText(none), planUsedParts(none)], [null, []]);
});

test("the page of a run says who paid nothing and what was taken, and one that did not say is not known", async () => {
  const words = wordsOf(await RUN_ENDED_DRAW["run-ended-other-agent.operator"]());
  for (const said of ["$0.00 paid at least 3% of its week", "Took of its plan at least 3% of its week and at least 12% of its 5 hours", "Used $0.00, on its agent's plan", "Credential the sign-in of Antigravity on its machine", "nobody was billed, and it has no list price"]) assert.ok(words.includes(said), said);
  assert.ok(!words.includes("notional"));
  const silent = wordsOf(await drawEnded({ record: endedRecord({ agent: "antigravity", provider: "google-ai-ultra", model: "gemini-4-neon", tokens: null, usage: null, dollars: null, mainCredential: null }) }));
  assert.ok(silent.includes("$0.00 paid on the plan of Antigravity") && silent.includes("Took of its plan not known"), "it died before its meter spoke: nothing was paid all the same");
  const pis = wordsOf(await drawEnded());
  assert.ok(!pis.includes("Took of its plan"), "a run of pi's has no such line");
  const later = wordsOf(await drawEnded({ record: endedRecord({ planUsed: both(12, 3), planUsedBy: "antigravity" }) }));
  assert.ok(later.includes("Took of the plan of Antigravity at least 3% of its week and at least 12% of its 5 hours, in an earlier try") && !later.includes("Took of its plan"), "but for one whose earlier try another agent did");
});

test("a task adds up what each of its runs took, and says it beside the time and never beside money", async () => {
  for (const role of ["operator", "viewer"]) {
    const words = wordsOf(await TASK_DRAW[`task-other-agent.${role}`]());
    assert.ok(words.includes("Antigravity worked 48m Antigravity, its week at least 3%"), role);
  }
  // pi did an earlier try of one of them, which is kept under Antigravity's name.
  const [[item, record]] = Object.entries(OTHER_AGENT_TASK.records), [first, ...rest] = record.runs;
  const words = wordsOf(await drawTask(item, { ...OTHER_AGENT_TASK, records: { [item]: { ...record, runs: [{ ...first, agentMs: first.workedMs - 10 * 60_000 }, ...rest] } } }));
  assert.ok(words.includes("Antigravity worked 38m Antigravity, its week at least 3% pi worked 10m"), words.slice(words.indexOf("Antigravity worked"), words.indexOf("Antigravity worked") + 120));
});

test("Spend has a line for each machine, counts those runs as on a plan, and makes up no list price", async () => {
  const words = wordsOf(await SPEND_DRAW["spend-other-agent.viewer"]());
  for (const said of ["27 of 54 runs, $22.68 at list price, without the 9 that have none. Nothing of it is paid.", "Antigravity on mini1: 5 runs, at least 9.6% of a week, and 1 that did not say.", "Antigravity on build3: 4 runs, at least 9.6% of a week."]) assert.ok(words.includes(said), said);
  const alone = agentRecords().filter((r) => r.agent !== undefined), only = await fleetPayload("spend", { records: alone });
  const n = spendNumbers(only);
  assert.deepEqual([n.paid.runs, n.paid.planRuns, n.paid.agentRuns, n.paid.paidMicros, n.paid.atLeast, n.paid.notPriced, n.paid.planListMicros], [9, 9, 9, 0, false, 0, 0]);
  assert.deepEqual(n.agentUse.map((r) => [r.agent, r.machine, r.runs, r.unsaid, r.used]), [["antigravity", "mini1", 5, 1, [{ window: "five-hour", percent: 36 }, { window: "seven-day", percent: 9.6 }]], ["antigravity", "build3", 4, 0, [{ window: "five-hour", percent: 36 }, { window: "seven-day", percent: 9.6 }]]]);
  assert.deepEqual(spendApi(only).agentUse, n.agentUse, "a dashboard reads the same");
  assert.equal(spendNumbers(await fleetPayload("spend")).agentUse, undefined, "no field where nobody runs another agent");
  assert.ok(wordsOf(await SPEND_DRAW["spend-breakdown-other-agent.operator"]()).includes("Antigravity 9 no list price"));
});

test("an agent's copy of a task names who worked on it and what it took, rebuilt", () => {
  const copy = agentWorkRecord({ item: "github:acme/web#1", runs: [{ runId: "gh-1", agent: "antigravity", agentMs: 300_000, planUsed: [{ window: "seven-day", used: 3, words: "x" }] }, { runId: "gh-2", agent: "<b>", agentMs: 1, planUsed: both(1, 1) }] });
  assert.deepEqual(copy.runs.map((r) => [r.agent, r.agentMs, r.planUsed]), [["antigravity", 300_000, [{ window: "seven-day", used: 3 }]], [undefined, undefined, undefined]]);
});
