import { test } from "node:test";
import assert from "node:assert/strict";
import { WORK_CAUSES } from "@edgehero/pi-dispatch/work-record";
import { WORK_CAUSE_WORDS, WORK_LOOK_WORDS, WORK_NOT_MEASURED, makeWorkService, workChecksText, workForAgent, workItemOfRun, workLookState, workMergeText, workPullRequestText, workReviewText, workRunText, workShown, workSpentText } from "../src/work-view.mjs";
import { usdText } from "../src/console/panels/common.mjs";
import { readWorkTool } from "../src/tool-reads.mjs";
import { CHAT_TOOLS } from "../src/chat-service.mjs";

const HOSTILE = "<img src=x onerror=alert(1)>";
const RECORD = () => ({
  v: 1, gen: 7, item: "github:acme/web#516", type: "issue", project: "web", spentMicros: 890_000, spentEarlierMicros: 0,
  runs: [
    { runId: "gh-77d0", cause: "comment", outcome: "completed", final: true, settledMicros: 180_000, endedAt: 2_000 },
    { runId: "gh-4c2e", cause: "start", outcome: "completed", final: true, settledMicros: 710_000, endedAt: 1_000 },
  ],
  pr: { number: 523, state: "open", draft: false, ours: true }, checks: { state: "failed", unit: "check", passed: 7, failed: 1, pending: 1, names: [HOSTILE, "build"] },
  review: "approved", mergeable: "clean", measured: true, look: null, unreadable: false, lookedAt: 5_000, etags: { pr: 'W/"x"' },
});

test("issue #1309: a run's item is the work record's reference, folded to lower case; a cron, local or merge review run is on none", () => {
  assert.equal(workItemOfRun({ kind: "github", target: "Acme/Web#516" }), "github:acme/web#516");
  assert.equal(workItemOfRun({ kind: "gitlab", target: "group/project!7" }), "gitlab:group/project!7");
  for (const record of [{ kind: "github", target: "acme/web" }, { kind: "local", target: "local:site" }, { kind: null, target: "acme/web#4" }, null, { kind: "github" }]) assert.equal(workItemOfRun(record), null, JSON.stringify(record));
});

test("issue #1309: the record a page or a tool shows has no check name and no ETag, and nothing else is changed", () => {
  const shown = workShown(RECORD());
  assert.equal(JSON.stringify(shown).includes(HOSTILE), false);
  assert.equal("etags" in shown, false);
  assert.equal("gen" in shown, false);
  assert.deepEqual(shown.checks, { state: "failed", unit: "check", passed: 7, failed: 1, pending: 1 });
  assert.deepEqual(shown.runs, RECORD().runs);
  const agent = workForAgent({ record: shown });
  assert.equal(JSON.stringify(agent).includes(HOSTILE), false);
  assert.equal(agent.says.checks, "1 of 9 failed at the head");
  assert.deepEqual(workForAgent({ unread: true }), { work: null, unread: true });
  assert.deepEqual(workForAgent({ none: true, item: "github:acme/web#1" }), { work: null, item: "github:acme/web#1", none: true });
  assert.deepEqual(workForAgent(null), { work: null, why: "not on an item" });
});

test("issue #1309: This work's words, the WorkRun card's, for every state the record holds", () => {
  assert.deepEqual(workChecksText({ state: "passed", passed: 9, failed: 0, pending: 0 }), { text: "9 of 9 passed at the head", mark: "ready" });
  assert.deepEqual(workChecksText({ state: "pending", passed: 2, failed: 0, pending: 3 }), { text: "3 of 5 still running", mark: null });
  assert.deepEqual(workChecksText({ state: "pending", passed: null, failed: null, pending: null }), { text: "still running", mark: null }, "a forge that gave no counts");
  assert.equal(workChecksText({ state: "unreadable" }).text, "could not be read");
  assert.equal(workChecksText({ state: "none" }).text, "none reported at the head");
  assert.equal(workPullRequestText({ number: 5, state: "open", draft: true, ours: null }), "a draft");
  assert.equal(workPullRequestText({ number: 5, state: "merged", ours: false }), "merged, not the job's own");
  assert.equal(workSpentText(RECORD(), usdText), "$0.89 across 2 runs");
  assert.equal(workSpentText({ ...RECORD(), spentEarlierMicros: 1 }, usdText), "$0.89 across 2 runs and earlier ones");
  assert.equal(workRunText(RECORD().runs[1], "gh-4c2e"), "the first run: completed (this attempt)");
  assert.equal(workRunText({ ...RECORD().runs[0], final: false, outcome: "failed" }, "x"), "a comment: not ended yet");
  for (const cause of WORK_CAUSES) assert.equal(typeof WORK_CAUSE_WORDS[cause], "string", `every cause the worker writes has its words: ${cause}`);
  assert.equal(workReviewText({ ...RECORD(), measured: false }), WORK_NOT_MEASURED);
  assert.equal(workMergeText({ ...RECORD(), mergeable: "conflict" }), "a conflict");
  assert.equal(workMergeText({ ...RECORD(), mergeable: null }), null, "a pull request that ended says nothing of merging");
  assert.equal(workLookState(RECORD()), null);
  assert.equal(workLookState({ ...RECORD(), lookedAt: null }), WORK_LOOK_WORDS.never);
  assert.equal(workLookState({ ...RECORD(), look: "capped" }), WORK_LOOK_WORDS.capped);
  assert.equal(workLookState({ ...RECORD(), look: "stopped" }), WORK_LOOK_WORDS.stopped);
  assert.equal(workLookState({ ...RECORD(), unreadable: true }), WORK_LOOK_WORDS.unreadable);
});

test("issue #1309: the service follows a pull request's join to its issue, and a Valkey that does not answer reads as unread", async () => {
  const stored = { "work:pr:github:acme/web#523": "github:acme/web#516", "work:i:github:acme/web#516": JSON.stringify(RECORD()) };
  const svc = makeWorkService({ redis: { get: async (key) => stored[key] ?? null } });
  assert.equal((await svc.ofItem("github:acme/web#523")).record.item, "github:acme/web#516");
  assert.equal((await svc.ofRun({ kind: "github", target: "acme/web#516" })).record.checks.names, undefined);
  assert.deepEqual(await svc.ofItem("github:acme/web#9"), { none: true, item: "github:acme/web#9" });
  assert.equal(await svc.ofRun({ kind: "github", target: "acme/web" }), null);
  const down = makeWorkService({ redis: { get: async () => { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); } } });
  assert.deepEqual(await down.ofItem("github:acme/web#516"), { unread: true });
});

test("issue #1309: dispatch_work answers by reference for an agent and the fleet chat alike, with no check name, and refuses what is not a reference", async () => {
  const stored = { "work:i:github:acme/web#516": JSON.stringify(RECORD()) };
  const fleet = { work: makeWorkService({ redis: { get: async (key) => stored[key] ?? null } }), dispose: async () => {} };
  const agent = await readWorkTool("GitHub:Acme/Web#516", { fleet });
  assert.equal(agent.item, "github:acme/web#516");
  assert.equal(agent.work.pr.number, 523);
  assert.equal(JSON.stringify(agent).includes(HOSTILE), false);
  assert.match((await readWorkTool("acme/web#516", { fleet })).refusal, /reference such as github:owner\/repo#12/);
  const tool = CHAT_TOOLS.find((t) => t.name === "dispatch_work");
  assert.equal(tool.kind, "read");
  const chat = await tool.read({ item: "github:acme/web#516" }, { fleet });
  assert.deepEqual(chat, agent, "the chat reads what an agent token reads");
  assert.match((await tool.read({ item: "nope" }, { fleet })).refusal, /reference/);
});

test("issue #1309, the review: an agent's copy of a run page rebuilds the work read from closed words, keeping what an operator reads and nothing else", async () => {
  const { agentReadProjection } = await import("../src/agent-read.mjs");
  const { agentWork, agentWorkRecord } = await import("../src/work-view.mjs");
  const stored = { ...RECORD(), pr: { number: 523, state: "open", draft: true, ours: true, title: HOSTILE }, look: "stopped", review: HOSTILE, flowText: HOSTILE };
  const projected = agentReadProjection({ work: { record: workShown(stored) } });
  assert.equal(JSON.stringify(projected).includes(HOSTILE), false);
  assert.equal(projected.work.record.pr.draft, true, "a draft stays a draft");
  assert.equal(projected.work.record.look, "stopped");
  assert.equal(projected.work.record.review, null, "a word out of its set is dropped, not passed");
  assert.equal(projected.work.record.mergeable, "clean");
  assert.equal(projected.work.record.item, "github:acme/web#516");
  assert.deepEqual(agentWork({ unread: true }), { unread: true });
  assert.equal(agentWorkRecord({ item: "not an item" }), null);
});

test("issue #1309, the review: the console hands the pages the work reader, and dispatch_work answers as it rebuilt it", async () => {
  const { readFileSync } = await import("node:fs");
  const cli = readFileSync(new URL("../src/console/cli.mjs", import.meta.url), "utf8");
  assert.match(cli, /\n\s+work: fleet\.work,\n/, "the page deps carry the work reader, as they carry the merge gate's");
  const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  assert.match(index, /"dispatch_models", "dispatch_work"\]\.includes\(definition\.name\)\) return result;/, "a typed reader that rebuilds its own answer");
});

test("issue #1309, the review: a run still going reads its item's work record from the live job's kind and target", async () => {
  const { loadPageData } = await import("../src/console/pages.mjs");
  const asked = [];
  const deps = {
    now: () => 10_000, env: {},
    fleet: { runById: async () => ({ record: null }), jobStatus: async () => ({ found: true, state: "active" }), runLiveFacts: async () => ({ kind: "github", target: "acme/web#516", host: "mini1" }), parkedCount: async () => 0 },
    work: { ofRun: async (record) => (asked.push(record), { record: workShown(RECORD()) }) },
  };
  const data = await loadPageData("run", { id: "gh-live1" }, deps, { role: "operator" });
  assert.deepEqual(asked, [{ kind: "github", target: "acme/web#516" }]);
  assert.equal(data.work.record.item, "github:acme/web#516");
});
