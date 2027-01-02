import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIONS } from "../src/console/actions.mjs";
import { ACTION_AGENT_POLICIES, AGENT_MODES, PERSON_MODES, actionAgentPolicy, authorizeTransition, evaluateAgentAction } from "../src/action-policy.mjs";
import { executeToolAction, TOOL_ACTIONS, toolActionRequest } from "../src/tool-actions.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { paidStartEnvironment } from "../src/agent-starts.mjs";

const agent = { role: "agent", name: "controller" };
const mode = (action, transition) => evaluateAgentAction(action, transition).mode;
test("every action has an explicit policy with a reason and non-person actions have a tool", () => {
  for (const action of ACTIONS) {
    assert.ok(Object.hasOwn(ACTION_AGENT_POLICIES, action.name), action.name);
    assert.deepEqual(action.agent, actionAgentPolicy(action.name));
    assert.ok(action.agent.reason.length > 15);
    // The Undo of what the fleet chat did is a person's press on the chat's line: no tool names it (issue #1242).
    if (action.agent.mode !== "person" && action.name !== "council-undo") assert.ok(action.agent.tools.length, action.name);
  }
  assert.throws(() => actionAgentPolicy("new-action-without-review"), /no explicit/);
});

test("only actual explicit decreases authorize settings, including exact micro-dollars", () => {
  for (const [key, old, next] of [["dailyCap", 10, 9], ["maxTokens", 200, 100], ["concurrency", 3, 2], ["maxTurns", 30, 20], ["softHoldPct", 90, 80], ["dailyCostUsd", "2.000002", "2.000001"], ["maxCostUsd", 2.000002, "2.000001"], ["dailyCostUsd", 3, 2]]) {
    const transition = { before: { [key]: old, provider: "fixed" }, after: { [key]: next, provider: "fixed" } };
    assert.equal(mode("setting-set", transition), "unattended", key);
    assert.equal(mode("setting-set", { before: transition.after, after: transition.before }), "confirm", `${key} raise`);
    assert.equal(mode("setting-set", { before: {}, after: { [key]: next } }), "confirm", `${key} inherited`);
    assert.equal(mode("setting-set", { before: transition.before, after: {} }), "confirm", `${key} unset`);
    assert.equal(mode("setting-set", { ...transition, after: { ...transition.after, provider: "changed" } }), "confirm", `${key} mixed`);
  }
  for (const value of [null, NaN, Infinity, "10", {}, -1]) assert.equal(mode("setting-set", { before: { dailyCap: value }, after: { dailyCap: 1 } }), "confirm");
  assert.equal(mode("setting-set", { before: { dailyCostUsd: "2" }, after: { dailyCostUsd: "1e-6" } }), "confirm");
  // Issue #1456: "none" lifts the turn limit, so a person confirms it, whatever the file said before; taking it away for a
  // number is judged as no decrease either, since nothing here can compare the two.
  for (const before of [{ maxTurns: 30 }, {}, { maxTurns: "none" }]) assert.equal(mode("setting-set", { before, after: { maxTurns: "none" } }), "confirm", JSON.stringify(before));
  assert.equal(mode("setting-set", { before: { maxTurns: "none" }, after: { maxTurns: 5 } }), "confirm");
  assert.equal(authorizeTransition({ actor: agent, action: "setting-set", transition: { before: { maxTurns: 30 }, after: { maxTurns: "none" } }, granted: true }).ok, false, "a granted headless agent cannot lift it");
  for (const value of [NaN, Infinity, 0.0000001, 0.1 + 0.2, "0.1234567", "0", 0]) assert.equal(mode("setting-set", { before: { dailyCostUsd: 2 }, after: { dailyCostUsd: value } }), "confirm", String(value));
});

test("scoped edits preserve scope, size, minima and every unedited row", () => {
  const before = { version: 3, limits: [{ scope: "project:alpha", day: 10, hostShare: 50, memory: "2g", minJobs: 1 }, { scope: "project:beta", day: 20 }] };
  const edited = { ...before, limits: [{ ...before.limits[0], day: 9, hostShare: 40 }, before.limits[1]] };
  assert.equal(mode("limit-edit", { before, after: edited, plan: { index: 0 } }), "unattended");
  assert.equal(mode("limit-edit", { before: { version: 2, limits: [{ scope: "acme/web", dayUsd: 2 }] }, after: { version: 2, limits: [{ scope: "acme/web", dayUsd: "1.999999" }] }, plan: { index: 0 } }), "unattended");
  for (const change of [{ scope: "project:other" }, { memory: "4g" }, { minJobs: 2 }, { day: undefined }, { week: 5 }]) {
    const after = { ...edited, limits: [{ ...edited.limits[0], ...change }, edited.limits[1]] };
    assert.equal(mode("limit-edit", { before, after, plan: { index: 0 } }), "confirm");
  }
  assert.equal(mode("limit-edit", { before, after: { ...edited, limits: [edited.limits[0], { ...edited.limits[1], day: 19 }] }, plan: { index: 0 } }), "confirm");
  const base = { version: 3, limits: [] };
  assert.equal(mode("limit-add", { before: base, after: { ...base, limits: [{ scope: "project:alpha", day: 1 }] } }), "unattended");
  for (const extra of [{ minJobs: 1 }, { memory: "2g" }, { cpus: "1" }, { unknown: true }]) assert.equal(mode("limit-add", { before: base, after: { ...base, limits: [{ scope: "project:alpha", day: 1, ...extra }] } }), "confirm");
});

test("flag-only edits do not carry a hidden flow, model, turn, scope or rule change", () => {
  const before = { triggers: [{ on: { type: "comment", phrase: "please" }, run: { flow: "review", recover: true, steer: true, maxTurns: 40 } }], answerRules: [{ id: "manual" }] };
  const after = { ...before, triggers: [{ ...before.triggers[0], run: { ...before.triggers[0].run, recover: false, steer: false } }] };
  assert.equal(mode("trigger-edit", { before, after, plan: { index: 0 } }), "unattended");
  for (const changed of [{ flow: "other" }, { model: "new" }, { maxTurns: 20 }, { maxTurns: "none" }, { progress: false }]) {
    assert.equal(mode("trigger-edit", { before, after: { ...after, triggers: [{ ...after.triggers[0], run: { ...after.triggers[0].run, ...changed } }] }, plan: { index: 0 } }), "confirm");
  }
  assert.equal(mode("trigger-edit", { before, after: { ...after, answerRules: [] }, plan: { index: 0 } }), "confirm");
});

test("agent API and headless tools share refusal semantics; persona cannot grant authority", () => {
  for (const action of ["fleet-resume", "retry-failed", "trigger-add", "parked-answer", "standing-answer-add", "knowledge-adopt", "knowledge-dismiss", "knowledge-reconfirm", "answer-draft-drop", "sandbox-prepare", "sandbox-pin", "sandbox-end", "sandbox-host-set", "model-role-edit", "model-pool-edit", "model-agent-edit", "trigger-environment-edit"]) {
    for (const surface of ["api", "tool"]) assert.equal(authorizeTransition({ actor: agent, action, surface, granted: true, transition: { persona: { approved: true }, safe: true } }).ok, false, action);
  }
  assert.equal(authorizeTransition({ actor: agent, action: "fleet-pause", surface: "tool" }).ok, false);
  assert.equal(authorizeTransition({ actor: agent, action: "fleet-pause", surface: "tool", granted: true }).ok, true);
  assert.equal(authorizeTransition({ actor: { role: "viewer" }, action: "fleet-pause" }).ok, false);
  assert.equal(authorizeTransition({ actor: { role: "operator" }, action: "fleet-resume", surface: "tool", interactive: true }).ok, true);
  assert.equal(authorizeTransition({ actor: { role: "operator" }, action: "parked-answer", surface: "tool", interactive: true }).ok, false, "an answer is never a tool's, an interactive operator's included");
  assert.equal(authorizeTransition({ actor: agent, action: "setting-set", transition: { before: { dailyCap: 3 }, after: { dailyCap: 4 } } }).ok, false, "Undo of lowering is a raise");
});

test("agent reads rebuild counts and identifiers while unknown prose and private context are withheld", () => {
  const privateText = "PRIVATE_CONTEXT_CANARY_42";
  const projected = agentReadProjection({ run: { jobId: "gh-1", turns: 2, reason: "cost-cap", note: privateText, task: privateText, futureProse: privateText }, bundle: { id: "shared", variables: [privateText], placeholderNames: [privateText] }, privateDraft: { draft: privateText }, answerRules: [{ id: privateText }], progress: { note: privateText } });
  assert.deepEqual(projected, { run: { jobId: "gh-1", turns: 2, reason: "cost-cap" }, bundle: { id: "shared", variablesCount: 1, placeholderNamesCount: 1 } });
  assert.ok(!JSON.stringify(projected).includes(privateText));
});

test("a watch decision's provider response id never reaches a model, and its billed yes does (pi 1.6.1)", () => {
  const projected = agentReadProjection({ trace: [{ kind: "decide", status: "answered", responseId: "gen-1764081234-AbCdEf", billed: true }] });
  assert.deepEqual(projected, { trace: [{ kind: "decide", status: "answered", billed: true }] });
});

test("paid grants are process-owned and both must be explicit", () => {
  const deployment = { PI_DISPATCH_RUN_ROOTS: "/allowed", PI_DISPATCH_RUN_PER_HOUR: "9" };
  assert.ok(paidStartEnvironment(deployment, {}).refusal);
  assert.ok(paidStartEnvironment(deployment, { PI_DISPATCH_RUN_ROOTS: "/allowed" }).refusal);
  assert.ok(paidStartEnvironment(deployment, { PI_DISPATCH_RUN_ROOTS: "/allowed", PI_DISPATCH_RUN_PER_HOUR: "Infinity" }).refusal);
  assert.equal(paidStartEnvironment(deployment, { PI_DISPATCH_RUN_ROOTS: "/process", PI_DISPATCH_RUN_PER_HOUR: "2" }).env.PI_DISPATCH_RUN_ROOTS, "/process");
});

test("a dated Fire now or Re-run is person-only, whatever the planned start would otherwise be allowed (issue #1126, OQ-029)", async () => {
  const { evaluateAgentAction } = await import("../src/action-policy.mjs");
  assert.equal(evaluateAgentAction("trigger-fire", { plan: { deferredStart: { at: 1, source: "console" } } }).mode, "person");
  assert.equal(evaluateAgentAction("rerun", { payload: { plan: { kind: "local", agentAdmitted: true, job: { deferredStart: { at: 1, source: "console" } } } } }).mode, "person");
  assert.equal(evaluateAgentAction("trigger-fire", { plan: {} }).mode, "unattended", "an undated fire keeps its policy");
  assert.equal(evaluateAgentAction("rerun", { payload: { plan: { kind: "local", agentAdmitted: true } } }).mode, "unattended");
});

test("central lists: a list's declaration is a person's; its items' moves, pins and unpins an agent's too, as a project's roadmap's", () => {
  assert.deepEqual(["list-add", "list-edit", "list-delete", "list-move", "list-pin", "list-unpin"].map((name) => actionAgentPolicy(name).mode), ["person", "person", "person", "unattended", "unattended", "unattended"]);
  assert.equal(actionAgentPolicy("list-move").mode, actionAgentPolicy("roadmap-move").mode);
  for (const name of ["list-add", "list-edit", "list-delete"]) {
    assert.equal(authorizeTransition({ actor: agent, action: name, surface: "api" }).ok, false, `${name}: an agent token is refused`);
    assert.equal(authorizeTransition({ actor: agent, action: name, surface: "tool", granted: true }).ok, false, `${name}: a tool is refused`);
  }
  for (const name of ["list-move", "list-pin", "list-unpin"]) assert.equal(authorizeTransition({ actor: agent, action: name, surface: "api" }).ok, true, `${name}: an agent token applies it`);
});

// Issue #1292 (the owner's decision, 2026-12-07): "parked-answer and question-answer move from person to a confirmed
// proposal" that the fleet chat drafts as a card. A mode of their own, `chat-card`, not plain `confirm`, which would open
// them to every interactive tool surface: the person at the console, and the person confirming the card in their own
// session (the console's API surface, an operator's session), apply it; every other surface refuses it as person-only.
test("parked-answer, question-answer and a To do's report and day (#1470) are chat-card: a person's, at the console or on the Assistant's card; every other surface refuses them (#1292)", async () => {
  assert.deepEqual(AGENT_MODES, ["unattended", "confirm", "chat-card", "person"]);
  assert.deepEqual(PERSON_MODES, ["person", "chat-card"]);
  for (const name of ["parked-answer", "question-answer", "todo-report", "todo-hold"]) {
    const rule = actionAgentPolicy(name);
    assert.deepEqual([rule.mode, rule.tools], ["chat-card", ["dispatch_answer"]], name);
    assert.match(rule.reason, /Assistant's card/, name);
    // The person, at the console or confirming the card: an operator's own session on the API surface.
    assert.equal(authorizeTransition({ actor: { role: "operator" }, action: name, surface: "api" }).ok, true, `${name}: an operator's session`);
    // Every other surface: the operator's pi extension, interactive or headless and granted; an agent token on the API or
    // as a tool, whatever its grant or persona; a viewer; the fleet chat's own session.
    for (const [who, surface, extra] of [[{ role: "operator" }, "tool", { interactive: true }], [{ role: "operator" }, "tool", { granted: true }], [agent, "api", {}], [agent, "tool", { granted: true }], [agent, "tool", { granted: true, interactive: true }], [{ role: "viewer" }, "api", {}], [{ role: "fleet-chat", name: "fleet-chat" }, "api", {}], [{ role: "fleet-chat", name: "fleet-chat" }, "tool", { granted: true }]]) {
      const got = authorizeTransition({ actor: who, action: name, surface, ...extra, transition: { persona: { approved: true }, safe: true } });
      assert.equal(got.ok, false, `${name}: ${who.role} on ${surface} ${JSON.stringify(extra)}`);
    }
  }
  // The Undo of what the fleet chat did (issue #1242) is a person's on its line, has no tool, and no other surface takes it either.
  assert.deepEqual([actionAgentPolicy("council-undo").mode, actionAgentPolicy("council-undo").tools], ["chat-card", []]);
  for (const [who, surface, extra] of [[{ role: "operator" }, "tool", { interactive: true }], [agent, "api", {}], [agent, "tool", { granted: true }], [{ role: "viewer" }, "api", {}]]) assert.equal(authorizeTransition({ actor: who, action: "council-undo", surface, ...extra }).ok, false, `${who.role} on ${surface}`);
  // Only these are chat-card: no other action moved, and a person-only action stays one on every surface.
  // Issue #1310: and a goal, drafted by the fleet chat as a card bound to its very body (`dispatch_plan`), which no tool applies.
  assert.deepEqual(Object.entries(ACTION_AGENT_POLICIES).filter(([, r]) => r.mode === "chat-card").map(([n]) => n).sort(), ["council-undo", "goals-organise", "parked-answer", "plan-create", "question-answer", "todo-hold", "todo-report"]);
  assert.deepEqual([actionAgentPolicy("plan-create").mode, actionAgentPolicy("plan-create").tools], ["chat-card", ["dispatch_plan"]]);
  for (const [who, surface, extra] of [[{ role: "operator" }, "tool", { interactive: true }], [{ role: "operator" }, "tool", { granted: true }], [agent, "api", {}], [agent, "tool", { granted: true }], [{ role: "viewer" }, "api", {}], [{ role: "fleet-chat", name: "fleet-chat" }, "api", {}]]) assert.equal(authorizeTransition({ actor: who, action: "plan-create", surface, ...extra, transition: { persona: { approved: true }, safe: true } }).ok, false, `plan-create: ${who.role} on ${surface}`);
  assert.equal(authorizeTransition({ actor: { role: "operator" }, action: "plan-create", surface: "api" }).ok, true, "plan-create: an operator's session");
  // Issue #1674: a look at the goals too; and what pi may do to them and what of its proposal is kept, no tool and no card at all.
  assert.deepEqual([actionAgentPolicy("goals-organise").mode, actionAgentPolicy("goals-organise").tools], ["chat-card", ["dispatch_goals_organise"]]);
  for (const name of ["goals-organise-stop", "goals-keep", "goals-leave", "goals-undo", "goals-may", "goals-propose"]) {
    assert.deepEqual([actionAgentPolicy(name).mode, actionAgentPolicy(name).tools], ["person", []], name);
    for (const [who, surface, extra] of [[{ role: "operator" }, "tool", { interactive: true }], [agent, "api", {}], [agent, "tool", { granted: true }], [{ role: "viewer" }, "api", {}]]) assert.equal(authorizeTransition({ actor: who, action: name, surface, ...extra }).ok, false, name);
  }
  assert.equal(authorizeTransition({ actor: { role: "operator" }, action: "question-withdraw", surface: "tool", interactive: true }).ok, false);
  // The fleet chat's card tool names the action; a question record's id makes it question-answer, and its reason is
  // the card's alone, never the action's.
  assert.equal(TOOL_ACTIONS.dispatch_answer, "parked-answer");
  assert.deepEqual(await toolActionRequest("dispatch_answer", { jobId: "gh-1", text: "use main", why: "the issue says main" }), { action: "parked-answer", body: { jobId: "gh-1", text: "use main" } });
  // Issue #1470: what became of a To do is a report of it, or a hold on it; a tick and a hold taken off are no tool's and no card's.
  for (const [todo, action] of [["done", "todo-report"], ["cannot", "todo-report"], ["lookup", "todo-report"], ["leave", "todo-report"], ["ordered", "todo-hold"], ["remind", "todo-hold"]]) assert.equal((await toolActionRequest("dispatch_answer", { jobId: "gh-1", todo, why: "x" })).action, action);
  for (const name of ["todo-tick", "todo-release"]) assert.deepEqual([actionAgentPolicy(name).mode, [...actionAgentPolicy(name).tools]], ["person", []], name);
  assert.deepEqual(await toolActionRequest("dispatch_answer", { questionId: "a".repeat(64), choice: "b", why: "x" }), { action: "question-answer", body: { questionId: "a".repeat(64), choice: "b" } });
});

test("the operator's pi extension path refuses an answer before anything is read or planned, interactive or granted (#1292)", async () => {
  for (const [ctx, granted] of [[{ hasUI: true, ui: { confirm: async () => true } }, false], [{ hasUI: false }, true]]) {
    const rows = [];
    let looked = 0;
    const opts = { paths: { logsDir: "/nonexistent", triggersPath: "/nonexistent/t.json", valkeyUrl: "redis://127.0.0.1:1/0" }, env: {}, grantsEnv: {}, granted, audit: { append: (row) => rows.push(row) }, fleet: { snapshot: async () => ({}) }, actionLookup: () => { looked += 1; return null; }, residents: { dispose() {} }, pins: { dispose() {} } };
    for (const params of [{ jobId: "gh-1", text: "approve it", why: "x" }, { questionId: "a".repeat(64), decision: "approve", why: "x" }]) {
      await assert.rejects(executeToolAction("dispatch_answer", params, ctx, opts), /parked-answer is chat-card/);
    }
    assert.equal(looked, 0, "refused before the action is looked up, previewed or judged");
    assert.deepEqual(rows.map((r) => [r.action, r.kind, r.outcome]), [["write", "parked-answer", "refused"], ["write", "parked-answer", "refused"]]);
  }
});
