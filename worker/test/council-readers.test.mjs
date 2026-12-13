// Issue #1240: from this release on every reader of who decided a request accepts a council, and nothing writes one. A worker
// of this release beside a later one must read that one's decision as a decision, never as a damaged record.
import assert from "node:assert/strict";
import { test } from "node:test";
import { approvalAudit } from "../src/approval-policy.mjs";
import { makeApprovalStore } from "../src/approval-state.mjs";
import { DECISION_ACTOR_KINDS, readableActor } from "../src/decision-actor.mjs";
import { councilRequestOutcome } from "../src/council-request.mjs";
import { exposedQuestion, makeQuestionStore, publicQuestion, questionRecordVersionFor } from "../src/question-record.mjs";
import { approvalRecordOf } from "../src/run-history.mjs";
import { hex, NOW } from "./helpers/council-fixtures.mjs";

const COUNCIL = { kind: "council", id: hex("council") };
const decided = (actor, over = {}) => ({
	version: 1, requestId: hex("a"), runId: "gh-1", kind: "github", repo: "acme/api", target: { type: "issue", number: 1 }, action: "budget-raise", toolCallId: "t1", configDigest: hex("c"), sessionKey: "s", host: "worker-1", createdAt: NOW,
	resumeJob: { kind: "github" }, state: "decided", decision: { decisionId: "council-1", decision: "approved", actor, text: "", at: NOW }, ...over,
});

test("the approval store reads a council's decision, and only by its 64-hex id", async () => {
	const read = async (actor, over) => makeApprovalStore({ redis: { eval: async () => [], get: async () => JSON.stringify(decided(actor, over)) }, now: () => NOW }).read(hex("a"));
	assert.deepEqual((await read(COUNCIL)).request?.decision.actor, COUNCIL);
	assert.deepEqual((await read({ kind: "operator", id: hex("o") })).request?.decision.actor.kind, "operator");
	assert.ok((await read({ kind: "system", id: "expiry" })).ok);
	for (const actor of [{ kind: "council", id: "ops" }, { kind: "council" }, { kind: "committee", id: hex("x") }, { kind: "operator", id: "a\u0007" }]) assert.equal((await read(actor)).refused, "state-invalid", JSON.stringify(actor));
});

test("the run history keeps a council's decision on an approval, and drops one it cannot read", () => {
	const audit = approvalAudit(decided(COUNCIL));
	assert.deepEqual(approvalRecordOf(audit), { requestId: hex("a"), action: "budget-raise", decision: "approved", actorKind: "council", actorId: COUNCIL.id, decidedAt: NOW });
	for (const [kind, id] of [["council", "expiry"], ["council", undefined], ["committee", hex("x")]]) assert.equal(approvalRecordOf({ ...audit, actorKind: kind, actorId: id }), null, `${kind} ${id}`);
	assert.equal(approvalRecordOf({ ...audit, actorKind: "system", actorId: "expiry" }).actorKind, "system");
	assert.deepEqual([...DECISION_ACTOR_KINDS], ["forge", "operator", "panel", "system", "council"]);
	assert.equal(readableActor("council", COUNCIL.id), true);
});

test("the question record reads and shows a council's answer, its choice with it", () => {
	const record = { id: hex("q"), state: "answered", mode: "fresh", kind: "github", repo: "acme/api", target: { type: "issue", number: 131 }, flow: "triage", key: "limits", cue: "decision", options: "choice", choices: [{ key: "a", label: "A" }, { key: "b", label: "B" }], text: "A or B?", generation: 1, askCount: 1, askedRunId: "gh-2", askedAt: NOW, expiresAt: NOW + 9, runs: [], answer: { decisionId: "council-1", actor: COUNCIL, text: "/choose a", choice: "a", at: NOW } };
	const read = exposedQuestion(JSON.stringify({ ...record, version: questionRecordVersionFor(record) }));
	assert.deepEqual(read?.answer.actor, COUNCIL);
	assert.deepEqual(publicQuestion(read).answer, { at: NOW, actorKind: "council", choice: "a" });
});

test("neither store writes one: a council is refused at both doors", async () => {
	const never = { eval: async () => assert.fail("nothing is written"), get: async () => JSON.stringify(decided(COUNCIL, { state: "pending", decision: undefined })) };
	assert.equal((await makeApprovalStore({ redis: never, now: () => NOW }).decide({ requestId: hex("a"), decisionId: "council-1", decision: "approved", actor: COUNCIL })).refused, "decision-invalid");
	const answer = await makeQuestionStore({ redis: never, now: () => NOW }).answer({ id: hex("q"), generation: 1, decisionId: "council-1", actor: COUNCIL, choice: "a", text: "/choose a", continuation: "question-1" });
	assert.ok(typeof answer.refused === "string", JSON.stringify(answer));
});

test("a later release's council is never recorded here as a person's own habit", () => {
	assert.deepEqual(councilRequestOutcome("approval", decided(COUNCIL), { generation: 0 }), { ended: "council", at: NOW });
	assert.deepEqual(councilRequestOutcome("question", { generation: 1, state: "answered", answer: { actor: COUNCIL, choice: "a", at: NOW } }, { generation: 1 }), { ended: "council", at: NOW });
});
