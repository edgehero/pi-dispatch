import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIONS } from "../src/console/actions.mjs";
import { PAGES } from "../src/console/pages.mjs";
import { APPROVAL_ADVISORY, APPROVAL_ENFORCED, APPROVAL_GRANTS, parkedApprovalIds } from "../src/console/panels/parked.mjs";
import { openRequest } from "./helpers/open-request.mjs";
import { runChat } from "../src/console/panels/run.mjs";
import { safeRunOf } from "../src/console/run-api.mjs";
import { readParkedRuns } from "../src/read-model.mjs";
import { outcomeWord, outcomeKey } from "../src/words.mjs";

const AT = Date.UTC(2026, 9, 28, 12);
const approval = { jobId: "gh-approval", kind: "github", target: "acme/web#1", outcome: "completed", reason: "awaiting-approval", endedAt: new Date(AT).toISOString(), approval: { requestId: "a".repeat(64), action: "budget-raise", summary: "PRIVATE-SUMMARY" } };

test("approval parks stay in the shared inbox, carry only identifiers, and leave after a newer run answers", () => {
  const rows = readParkedRuns({ runs: [approval], now: () => AT, unansweredOnly: true });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].approval, { requestId: "a".repeat(64), action: "budget-raise" });
  assert.equal(rows[0].reason, "awaiting-approval");
  assert.ok(!JSON.stringify(rows).includes("PRIVATE-SUMMARY"));
  assert.deepEqual(readParkedRuns({ runs: [approval, { ...approval, jobId: "gh-answer", reason: null, endedAt: new Date(AT + 1).toISOString() }], now: () => AT + 1, unansweredOnly: true }), []);
  assert.equal(outcomeWord("completed", "awaiting-approval").word, "awaiting approval");
  assert.equal(outcomeKey("completed", "awaiting-approval"), "awaiting-approval");
});

test("approval controls share the answer confirmation action, and viewers and read-only consoles have none", () => {
  const [row] = readParkedRuns({ runs: [approval], now: () => AT });
  const draw = (role, readOnly = false, action = "budget-raise") => openRequest([{ ...row, approval: { ...row.approval, action }, pendingScan: { jobId: null } }], { role, readOnly, now: AT, data: { parkedChecks: { "gh-approval": { ok: true } } } });
  const op = draw("operator");
  assert.match(op, /Approval for <span class="code">budget-raise/);
  assert.ok(op.includes(APPROVAL_ENFORCED));
  assert.match(op, /name="decision" value="approve"/);
  assert.match(op, /name="decision" value="decline"/);
  assert.equal((op.match(/data-action="parked-answer"/g) ?? []).length, 4, "approve, decline, a decline with its reason and a question back");
  assert.ok(op.includes(APPROVAL_GRANTS));
  assert.ok(draw("operator", false, "deploy:staging").includes(APPROVAL_ADVISORY));
  assert.ok(!op.includes("PRIVATE-SUMMARY"));
  for (const out of [draw("viewer"), draw("operator", true)]) {
    assert.doesNotMatch(out, /<form|name="decision"/);
    assert.ok(out.includes(APPROVAL_ENFORCED), "who enforces it is pi-dispatch's own fact, for every role");
  }
});

test("issue #1238: an approval's named choices draw one button each for an operator, with their effects, and none for a viewer", () => {
  const [row] = readParkedRuns({ runs: [approval], now: () => AT });
  const choices = { ["a".repeat(64)]: [{ key: "ship-what-works", label: "Ship <what> works", effect: "Opens the pull request & files checkout." }, { key: "wait", label: "Wait" }] };
  const draw = (role, readOnly = false, read = choices) => openRequest([{ ...row, pendingScan: { jobId: null } }], { role, readOnly, now: AT, data: { parkedChecks: { "gh-approval": { ok: true } }, ...(read ? { requestTexts: { texts: Object.fromEntries(Object.entries(read).map(([id, choices]) => [id, { request: { choices } }])) } } : {}) } });
  const op = draw("operator");
  assert.match(op, /name="choice" value="ship-what-works"/);
  assert.match(op, /name="choice" value="wait"/);
  assert.match(op, /Ship &lt;what&gt; works/, "a label is model text, escaped");
  assert.match(op, /Opens the pull request &amp; files checkout\./);
  assert.ok(op.includes(APPROVAL_GRANTS));
  assert.equal((op.match(/data-action="parked-answer"/g) ?? []).length, 6, "approve, decline, two choices, a decline with its reason and the question back");
  assert.doesNotMatch(draw("operator", false, null), /name="choice"/, "no choices read, the form it always was");
  for (const out of [draw("viewer"), draw("operator", true)]) assert.doesNotMatch(out, /name="choice"|Ship &lt;what/);
  assert.deepEqual(parkedApprovalIds({ parked: [row, { ...row, approval: { requestId: "bad" } }, { reason: "awaiting-input", approval: { requestId: "b".repeat(64) } }] }), ["a".repeat(64)]);
  const run = String(runChat({ role: "operator", readOnly: false, now: AT, env: {}, query: { id: approval.jobId }, data: { chat: { mode: "reply", state: "awaiting-approval" }, chatAnswer: { ok: true }, approvalChoices: { choices }, run: { record: approval } } }));
  assert.match(run, /value="ship-what-works" data-key="choice"/);
  assert.match(run, /Opens the pull request &amp; files checkout\. <span class="ny__who">· the agent<\/span> · Nothing is approved\./, "what it does, and that it grants nothing");
});

test("issue #1238: a choice on an approval reaches the planner alone, and its preview says it approves nothing", async () => {
  const action = ACTIONS.find((a) => a.name === "parked-answer");
  const seen = [];
  const plan = { kind: "parked-answer", jobId: "gh-approval", forge: "github", queue: "pi-jobs@worker", job: { trigger: { comment: { body: "/choose ship-what-works" } } }, runFields: null, approval: { requestId: "a".repeat(64), action: "budget-raise", decision: "question", cap: 6, choice: { key: "ship-what-works", label: "Ship what works" } }, target: "acme/web#1", reserve: null };
  const ctx = { a: { paths: {}, env: {}, rm: { planParkedAnswer: async (args) => { seen.push(args); return { plan }; } } }, session: { name: "operator" }, now: () => AT };
  const out = await action.preview({ jobId: "gh-approval", choice: "ship-what-works" }, ctx);
  assert.equal(seen[0].choice, "ship-what-works");
  assert.equal(seen[0].text, "");
  assert.equal(out.summary[0], "Choose Ship what works on web#1");
  assert.equal(out.summary[1], "That is acme/web#1 on GitHub.", "its own words were not read here, so the whole reference stands alone");
  assert.equal(out.summary[3], "Nothing is approved: a named choice grants no permission and no raise.");
});

test("typed console decisions canonicalize into the existing answer planner and preserve the authenticated actor", async () => {
  const action = ACTIONS.find((a) => a.name === "parked-answer");
  const seen = [];
  const ctx = { a: { paths: {}, env: {}, rm: { planParkedAnswer: async (args) => { seen.push(args); return { refusal: "test stopped before enqueue" }; } } }, session: { name: "operator" }, now: () => AT };
  for (const [body, expected] of [[{ decision: "approve", text: "ignored" }, "/approve"], [{ decision: "decline", text: "  stay on staging  " }, "/decline stay on staging"], [{ decision: "decline" }, "/decline"], [{ text: "Which deployment?" }, "Which deployment?"]]) {
    await action.preview({ jobId: "gh-approval", ...body }, ctx);
    assert.equal(seen.at(-1).text, expected);
    assert.equal(seen.at(-1).by, "operator");
  }
  const count = seen.length;
  assert.match((await action.preview({ jobId: "gh-approval", decision: "other" }, ctx)).refusal, /must be approve or decline/);
  assert.equal(seen.length, count, "invalid decisions fail before reading or queueing");
});

test("the terminal API exposes only validated approval metadata", () => {
  assert.deepEqual(safeRunOf("gh-approval", approval).approval, { requestId: "a".repeat(64), action: "budget-raise" });
  assert.equal(safeRunOf("gh-approval", { ...approval, approval: { requestId: "bad", action: "PRIVATE-SUMMARY" } }).approval, undefined);
});

test("the run chat names the approval gate and its enforcement boundary above the decision controls", () => {
  const draw = (action) => String(runChat({ role: "operator", readOnly: false, now: AT, env: {}, query: { id: approval.jobId }, data: { chat: { mode: "reply", state: "awaiting-approval" }, chatAnswer: { ok: true }, run: { record: { ...approval, approval: { ...approval.approval, action } } } } }));
  assert.match(draw("budget-raise"), /<dt>Gate<\/dt><dd><span class="code">budget-raise<\/span>: the worker enforces it<\/dd>/);
  assert.match(draw("deploy:staging"), /<dt>Gate<\/dt><dd><span class="code">deploy:staging<\/span>: advisory, the worker does not enforce it<\/dd>/);
  assert.match(draw("budget-raise"), /value="approve" data-key="decision"/);
  assert.match(draw("budget-raise"), /value="decline" data-key="decision"/);
});

test("every request that waits has a row, also once its run has left the run history: an approval and a question off their own stores, with what is still known (issue #1309)", () => {
  const id = (c) => c.repeat(64);
  const open = [{ requestId: id("a"), jobId: "gh-old", kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, action: "budget-raise", askedAt: AT - 90 * 86_400_000 }];
  const question = { id: id("b"), state: "open", mode: "resume", kind: "github", repo: "acme/api", target: { type: "pull_request", number: 9 }, flow: "fix", cue: null, options: "text", generation: 1, askCount: 1, askedRunId: "gh-older", askedAt: AT - 40 * 86_400_000, firstAskedAt: AT - 40 * 86_400_000, expiresAt: null, runs: ["gh-older"] };
  const projects = [{ id: "web", members: ["github:acme/web"] }];
  const approvals = { standings: new Map([[id("a"), { state: "pending" }]]), open };
  const questions = { records: new Map([[question.id, question]]), open: [question], more: 0 };
  const rows = readParkedRuns({ runs: [], now: AT, unansweredOnly: true, approvals, questions, projects });
  assert.deepEqual(rows.map((r) => [r.jobId, r.target, r.kind, r.project, r.reason ?? null, r.approval?.requestId ?? r.question.id, r.parkedAt, r.answered, r.unlisted]), [
    ["gh-older", "acme/api#9", "github", null, null, id("b"), AT - 40 * 86_400_000, false, true],
    ["gh-old", "acme/web#7", "github", "web", "awaiting-approval", id("a"), AT - 90 * 86_400_000, false, true],
  ]);
  for (const row of rows) assert.equal(Object.hasOwn(row, "request"), false, "what only its run's record said is not made up");
  // While the run is there its own row stands, and there is no second one.
  const run = { jobId: "gh-old", kind: "github", target: "acme/web#7", outcome: "completed", reason: "awaiting-approval", approval: { requestId: id("a"), action: "budget-raise" }, endedAt: new Date(AT - 90 * 86_400_000).toISOString() };
  const own = readParkedRuns({ runs: [run], now: AT, unansweredOnly: true, approvals, projects });
  assert.deepEqual(own.map((r) => [r.jobId, r.unlisted]), [["gh-old", undefined]]);
  // A question asked again by a run that left is that run's, also while the run that asked it first is still there.
  const first = { jobId: "gh-first", kind: "github", target: "acme/api#9", outcome: "completed", reason: "awaiting-input", question: { id: id("b"), generation: 1, role: "ask", mode: "resume", cue: "input" }, endedAt: new Date(AT - 50 * 86_400_000).toISOString() };
  const again = { ...question, generation: 2 };
  assert.deepEqual(readParkedRuns({ runs: [first], now: AT, unansweredOnly: true, questions: { records: new Map([[again.id, again]]), open: [again], more: 0 } }).map((r) => [r.jobId, r.unlisted]), [["gh-older", true]]);
  assert.deepEqual(readParkedRuns({ runs: [], now: AT, unansweredOnly: true, approvals: { unreachable: "x" }, questions: { unreachable: "x" } }), [], "a store nobody read gives no row; the list says it is not whole");
});
