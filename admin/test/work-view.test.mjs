import { test } from "node:test";
import assert from "node:assert/strict";
import { WORK_CAUSES } from "@edgehero/pi-dispatch/work-record";
import { WORK_CAUSE_WORDS, WORK_LOOK_WORDS, WORK_NOT_MEASURED, makeWorkService, runAskedOf, workChecksText, workForAgent, workItemOfRun, workLookState, workMergeText, workPullRequestText, workReviewText, workRunText, workShown, workSpentText } from "../src/work-view.mjs";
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

test("issue #1309: This work's words, the WorkRunCalm card's, for every state the record holds", () => {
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
  // One run is the first, however the record orders them and however many attempts it took; a run started after it is another.
  const run = (runId, endedAt, over = {}) => ({ runId, endedAt, cause: "start", outcome: "completed", reason: null, final: true, ...over });
  const runs = [run("r3", 30), run("r2", 20, { cause: "answer" }), run("r1", 10), run("r1", 5, { final: false, outcome: "failed" })];
  assert.deepEqual(runs.map((r) => workRunText(r, "r3", runs)), ["another run: completed (this attempt)", "an answer: completed", "the first run: completed", "the first run: not ended yet"]);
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

test("issue #1309: dispatch_work answers by reference for an agent and the Assistant alike, with no check name, and refuses what is not a reference", async () => {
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

test("issue #1606: dispatch_work says what the credit of a plan paid, beside what was billed, on the runs it paid and on the item", async () => {
  const record = RECORD();
  const [run, ...rest] = record.runs;
  const read = async (stored) => (await readWorkTool("github:acme/web#516", { fleet: { work: makeWorkService({ redis: { get: async (key) => (key === "work:i:github:acme/web#516" ? JSON.stringify(stored) : null) } }), dispose: async () => {} } })).work;
  const paid = await read({ ...record, creditMicros: 650_000, runs: [{ ...run, creditMicros: 650_000 }, ...rest] });
  assert.deepEqual([paid.creditMicros, paid.runs[0].creditMicros, "creditMicros" in paid.runs[1], paid.spentMicros], [650_000, 650_000, false, record.spentMicros]);
  for (const odd of [undefined, 0, -1, "650000", HOSTILE]) assert.equal("creditMicros" in await read({ ...record, creditMicros: odd }), false, String(odd));
  assert.match(CHAT_TOOLS.find((t) => t.name === "dispatch_work").description, /creditMicros where the API credit that comes with a plan paid/);
});

test("issue #1309 part 3: where an item's follow-ups stand is shown in closed words and numbers alone, to a page, a viewer and an agent alike", async () => {
  const { agentWorkRecord, workFollowUps } = await import("../src/work-view.mjs");
  const followUps = {
    made: { runId: "r", repo: "Acme/Web", flow: "fix", matched: { index: 0, label: HOSTILE } }, pushed: { head: "a".repeat(40), at: 1 }, off: null, again: null,
    sent: [{ sig: "f".repeat(64), cause: "checks", pr: 523, try: 1, jobId: "j" }], shadow: [], commented: [{ sig: "e".repeat(64) }], stopped: { why: "follow-up-repeat", pr: 523, at: 4_000 },
    state: { word: "stopped", why: "follow-up-repeat", cause: "checks", sig: "f".repeat(64), try: 2, of: 3, at: 4_000 },
  };
  const stored = { ...RECORD(), checks: { ...RECORD().checks, failing: [{ name: HOSTILE, conclusion: "failure" }], fixable: true, signature: "f".repeat(64) }, baseTip: "b".repeat(40), refusedSeen: { head: "a".repeat(40), tip: "b".repeat(40), at: 1 }, openedFor: { by: "canary-operator", at: 1, actor: "41", labels: ["pi"], jobId: "gh-1" }, followUps };
  const says = { word: "stopped", why: "follow-up-repeat", cause: "checks", try: 2, of: 3, since: 4_000, sent: 1, wouldSend: 0, ran: 1 };
  const shown = workShown(stored);
  assert.deepEqual(shown.followUps, says);
  assert.deepEqual(agentWorkRecord(shown).followUps, says);
  for (const copy of [shown, agentWorkRecord(shown)]) for (const kept of [HOSTILE, "canary-operator", "f".repeat(64), "e".repeat(64), "a".repeat(40), "b".repeat(40), "Acme/Web"]) assert.equal(JSON.stringify(copy).includes(kept), false, kept);
  assert.equal(workShown(RECORD()).followUps, null, "an item none was ever due on");
  assert.deepEqual(workFollowUps({ state: { word: HOSTILE, why: HOSTILE, cause: HOSTILE, try: "2", of: HOSTILE, at: HOSTILE }, sent: {} }), { word: null, why: null, cause: null, try: null, of: null, since: null, sent: 0, wouldSend: 0, ran: 0 });
  assert.deepEqual(workFollowUps({ state: { word: "held", why: HOSTILE, cause: "conflict", try: 1, of: 3, at: 5 } }), { word: "held", why: null, cause: "conflict", try: 1, of: 3, since: 5, sent: 0, wouldSend: 0, ran: 0 });
  const away = { state: { word: "held", why: "machine-away", cause: "checks", try: 1, of: 3, at: 5 } };
  assert.equal(workFollowUps({ state: { ...away.state, machine: "mini2" } }).machine, "mini2", "issue #1321: a machine by its name");
  assert.equal(Object.hasOwn(workFollowUps({ state: { ...away.state, machine: HOSTILE } }), "machine"), false);
  // What one task may cost, how many went (one refused at its pickup is none), that no more may, and since when one more is asked for.
  const many = Array.from({ length: 20 }, (_, i) => ({ sig: "f".repeat(64), cause: "checks", pr: 523, try: 1, jobId: `j${i}`, ...(i > 0 && { unrun: true }) }));
  const full = workFollowUps({ state: { ...followUps.state, limit: 6_000_000 }, sent: many, again: { pr: 523, head: "a".repeat(40), at: 4_500 } });
  assert.deepEqual([full.limit, full.ran, full.full, full.asked], [6_000_000, 1, true, 4_500]);
  const odd = workFollowUps({ state: { ...followUps.state, limit: HOSTILE }, sent: [], again: { at: HOSTILE } });
  assert.deepEqual([Object.hasOwn(odd, "limit"), Object.hasOwn(odd, "asked"), Object.hasOwn(odd, "full")], [false, false, false]);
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

// ---- lanes (issue #1309 part 2) ----
const LANE_NOW = Date.parse("2026-12-12T12:00:00.000Z");
const factsOf = (item, over = {}) => JSON.stringify({ v: 1, item, pr: { number: 9, state: "open", draft: false, ours: true, closedAt: null, movedAt: LANE_NOW - 1000 }, checks: { state: "pending", failed: 0, pending: 1 }, review: "none", mergeable: "clean", gate: null, lookedAt: LANE_NOW - 100, since: LANE_NOW - 5000, spentMicros: 10, runs: 1, ...over });
function laneRedis(facts, aliases = {}) {
  return {
    zrange: async (key) => (key.endsWith("due:github") ? Object.keys(facts).map((item) => `web ${item}`) : []),
    mget: async (...keys) => keys.map((k) => (k.startsWith("work:pr:") ? aliases[k.slice("work:pr:".length)] ?? null : facts[k.replace(/^work:f:/, "")] ?? null)),
  };
}

test("issue #1309 part 2: the lanes read places every followed item and every running one, oldest first, with what waits on the queues", async () => {
  const { readWorkLanes } = await import("../src/work-view.mjs");
  const facts = {
    "github:acme/web#1": factsOf("github:acme/web#1"),
    "github:acme/web#2": factsOf("github:acme/web#2", { checks: { state: "passed", failed: 0, pending: 0 }, review: "approved" }),
    "github:acme/web#3": factsOf("github:acme/web#3", { pr: { number: 30, state: "merged", closedAt: LANE_NOW - 60_000 } }),
    "github:acme/web#4": factsOf("github:acme/web#4"),
    "github:acme/web#5": factsOf("github:acme/web#5", { pr: { number: 50, state: "open", movedAt: LANE_NOW - 9000 } }),
  };
  const asked = [];
  const got = await readWorkLanes({
    redis: laneRedis(facts), now: LANE_NOW,
    active: [{ kind: "github", target: "Acme/Web#7", startedAt: LANE_NOW - 50 }, { kind: "local", target: "local:x" }],
    parked: [{ kind: "github", target: "acme/web#4", parkedAt: LANE_NOW - 70 }, { kind: null, target: null, resident: "r" }],
    pending: async (targets) => (asked.push(...targets), { byKey: new Map([["github\u0000acme/web#1", "gh-q"]]), complete: true }),
  });
  assert.equal(got.read, "whole");
  assert.deepEqual(Object.fromEntries(Object.entries(got.lanes).map(([k, v]) => [k, v.count])), { line: 1, work: 1, you: 1, review: 1, merge: 1, done: 1 });
  assert.deepEqual(got.lanes.work.refs, [{ item: "github:acme/web#7", since: LANE_NOW - 50 }], "a first run with no record, by its job");
  assert.equal(got.lanes.you.refs[0].item, "github:acme/web#4");
  assert.equal(got.lanes.review.refs[0].item, "github:acme/web#5");
  assert.equal(got.lanes.line.refs[0].item, "github:acme/web#1");
  assert.ok(!asked.some((t) => t.target === "acme/web#7"), "a running item is not looked for in the queues");
  assert.deepEqual(got.items.map((i) => [i.item, i.lane]), [["github:acme/web#4", "you"], ["github:acme/web#7", "work"]]);
  // A part not read says partial; Valkey down says unreadable, never empty lanes.
  assert.equal((await readWorkLanes({ redis: laneRedis(facts), now: LANE_NOW, pending: null })).read, "partial");
  assert.equal((await readWorkLanes({ redis: laneRedis(facts), now: LANE_NOW, pending: async () => ({ byKey: new Map(), complete: false }) })).read, "partial");
  const down = await readWorkLanes({ redis: { zrange: async () => { throw new Error("down"); } }, now: LANE_NOW });
  assert.deepEqual(down, { read: "unreadable", lanes: null, items: [] });
});

test("issue #1309 part 2: /api/state carries each lane's count for every role, the agent's rebuilt, and dispatch_work with no item answers the lanes", async () => {
  const { stateOf } = await import("../src/console/live.mjs");
  const { readWorkLanes, agentWorkLanes } = await import("../src/work-view.mjs");
  const block = await readWorkLanes({ redis: laneRedis({ "github:acme/web#1": factsOf("github:acme/web#1") }), now: LANE_NOW, pending: async () => ({ byKey: new Map(), complete: true }) });
  for (const role of ["operator", "viewer", "agent"]) {
    const state = stateOf({ work: block }, role, { now: LANE_NOW });
    assert.deepEqual(state.work, { read: "whole", lanes: { line: { count: 0 }, work: { count: 0 }, you: { count: 0 }, review: { count: 1 }, merge: { count: 0 }, done: { count: 0 } } }, role);
  }
  assert.deepEqual(stateOf({}, "viewer", { now: LANE_NOW }).work, { read: "unreadable", lanes: null }, "a snapshot that did not read the lanes says so");
  const hostile = agentWorkLanes({ ...block, lanes: { ...block.lanes, review: { count: 1, refs: [{ item: HOSTILE, since: 1 }], oldestSince: 1 } }, items: [{ item: HOSTILE }] });
  assert.equal(JSON.stringify(hostile).includes(HOSTILE), false);
  const fleet = { snapshot: async (opts) => (opts?.work === true ? { work: block } : {}), dispose: async () => {} };
  const lanes = await readWorkTool(undefined, { fleet });
  assert.equal(lanes.lanes.lanes.review.count, 1);
  assert.equal(lanes.lanes.lanes.review.refs[0].item, "github:acme/web#1");
  const tool = CHAT_TOOLS.find((t) => t.name === "dispatch_work");
  assert.deepEqual(await tool.read({}, { fleet }), lanes, "the chat reads the same lanes");
});

test("issue #1309 part 2, the review: an answer being worked asks nobody, a job's own pull request counts for its issue, and a read short of the running jobs says partial", async () => {
  const { readWorkLanes } = await import("../src/work-view.mjs");
  const facts = { "github:acme/web#12": factsOf("github:acme/web#12", { checks: { state: "failed", failed: 1, pending: 0 }, pr: { number: 40, state: "open", draft: false, ours: true, closedAt: null, movedAt: LANE_NOW - 1000 } }) };
  // The question is being answered by gh-ans, which runs on the joined pull request #40.
  const got = await readWorkLanes({
    redis: laneRedis(facts, { "github:acme/web#40": "github:acme/web#12" }), now: LANE_NOW,
    active: [{ kind: "github", target: "acme/web#40", startedAt: LANE_NOW - 30 }],
    parked: [{ kind: "github", target: "acme/web#12", parkedAt: LANE_NOW - 90, answering: "gh-ans" }],
    pending: async () => ({ byKey: new Map(), complete: true }),
  });
  assert.deepEqual(Object.fromEntries(Object.entries(got.lanes).map(([k, v]) => [k, v.count])), { line: 0, work: 1, you: 0, review: 0, merge: 0, done: 0 }, "one card, in Working");
  assert.deepEqual(got.lanes.work.refs, [{ item: "github:acme/web#12", since: LANE_NOW - 30 }]);
  // A review trigger's job queued on the joined pull request puts the issue in line.
  const asked = [];
  const queued = await readWorkLanes({ redis: laneRedis(facts), now: LANE_NOW, pending: async (targets) => (asked.push(...targets), { byKey: new Map([["github\u0000acme/web#40", "gh-r"]]), complete: true }) });
  assert.equal(queued.lanes.line.count, 1);
  assert.ok(asked.some((t) => t.target === "acme/web#40"), "the pull request's own target is looked for too");
  assert.equal((await readWorkLanes({ redis: laneRedis(facts), now: LANE_NOW, activeUnread: true, pending: async () => ({ byKey: new Map(), complete: true }) })).read, "partial");
  assert.equal((await readWorkLanes({ redis: laneRedis(facts), now: LANE_NOW, parkedUnread: true, pending: async () => ({ byKey: new Map(), complete: true }) })).read, "partial");
});

test("issue #1309 part 4: an item leaves In line when its waiting job is dropped because it closed: in no lane until the look reads the close, then Done", async () => {
  const { readWorkLanes } = await import("../src/work-view.mjs");
  const item = "github:acme/web#12";
  const read = async (over, queued) => {
    const facts = { [item]: factsOf(item, { type: "issue", pr: null, checks: null, itemState: "open", ...over }) };
    const got = await readWorkLanes({ redis: laneRedis(facts), now: LANE_NOW, pending: async () => ({ byKey: new Map(queued ? [["github\u0000acme/web#12", "gh-q"]] : []), complete: true }) });
    return got.byItem[item] ?? null;
  };
  assert.equal(await read({}, true), "line", "while the job waits");
  assert.equal(await read({}, false), null, "picked up and dropped");
  assert.equal(await read({ itemState: "closed", closedAt: LANE_NOW - 60_000 }, false), "done", "once the look its run's end asked for has read the close");
});

test("runAskedOf: the earliest ask of the running jobs a close did not start, unknown when one has none; resumed when one goes on with earlier work; forClose when a close started every one (#1514)", () => {
  const row = (askedAt, closeExempt) => ({ jobId: "gh-1", askedAt, ...(closeExempt ? { closeExempt } : {}) });
  for (const [rows, want, why] of [
    [[], null, "nothing runs"],
    [null, null, "no rows"],
    [[row(300), row(100)], { at: 100, resumed: false, forClose: false }, "the earliest"],
    [[row(300), row(null)], { at: null, resumed: false, forClose: false }, "one unknown makes it unknown"],
    [[row(300), row(50, "close")], { at: 300, resumed: false, forClose: false }, "a close trigger's job does not count, the other decides"],
    [[row(50, "close"), row(60, "close")], { at: null, resumed: false, forClose: true }, "every one a close trigger's"],
    [[row(300), row(400, "started")], { at: 300, resumed: true, forClose: false }, "a later attempt or a recovery"],
    [[row(300, "answer")], { at: 300, resumed: true, forClose: false }, "an answer's continuation"],
    [[row(50, "close"), row(400, "answer")], { at: 400, resumed: true, forClose: false }, "a continuation beside a close trigger's job"],
  ]) assert.deepEqual(runAskedOf(rows), want, why);
});
