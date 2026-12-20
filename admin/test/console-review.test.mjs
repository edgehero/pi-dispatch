import { test } from "node:test";
import assert from "node:assert/strict";
import { laneOf } from "@edgehero/pi-dispatch/work-lanes";
import { agentReadProjection } from "../src/agent-read.mjs";
import { agentWorkRecord, workShown, workVerdicts } from "../src/work-view.mjs";
import { findingsFor, foundBody, rejectionWent, reviewOfAutomation, verdictOf } from "../src/console/review-part.mjs";
import { reviewNotOffered } from "../src/console/panels/automation-edit.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";

// Issue #1310: a review's verdict as each role reads it. Its word and how many findings for everyone; the keys and lines an operator's
// page reads apart, and no agent copy or viewer's page carries.

const SHA = "c".repeat(40);
const verdict = (over = {}) => ({ head: SHA, pr: 529, of: "gh-4c2e", runId: "gh-a19e", verdict: "reject", reason: null, count: 3, sig: "f".repeat(64), at: 1, by: "automation", ...over });
const RECORD = { v: 1, gen: 4, item: "github:acme/web#521", type: "issue", runs: [], pr: { number: 529, state: "open", head: SHA }, checks: { state: "passed", passed: 9, failed: 0, pending: 0, names: ["<b>evil</b>"] }, etags: { pr: "W/x" }, verdicts: [verdict()] };

test("every role's copy of the record holds the verdict's word and how many, never its signature, a key or a line", () => {
  const shown = workShown(RECORD);
  assert.deepEqual(shown.verdicts, [{ head: SHA, pr: 529, of: "gh-4c2e", runId: "gh-a19e", verdict: "reject", reason: null, count: 3, by: "automation", at: 1 }]);
  assert.ok(!JSON.stringify(shown).includes("f".repeat(64)), "no signature");
  const agent = agentWorkRecord(RECORD);
  assert.deepEqual(agent.verdicts, shown.verdicts);
  // Anything a stored record holds that is not of the shape is dropped, a field at a time.
  assert.deepEqual(workVerdicts([{ head: "<b>", verdict: "maybe", reason: "Not A Word", count: "3", by: "me", runId: "a b" }]), [{ head: null, pr: null, of: null, runId: null, verdict: null, reason: null, count: null, by: null, at: null }]);
  assert.deepEqual(workVerdicts("x"), []);
});

test("an agent's copy of a page reads no finding, and an automation's review as a skill's name and an amount", () => {
  const data = { workFindings: { reviews: [{ runId: "r", head: SHA, findings: [{ key: "k", line: "a secret line" }] }] }, boardFindings: { byItem: {} }, review: { flow: "review", maxCostUsd: "0.30", extra: "<b>" } };
  const copy = agentReadProjection(data);
  assert.equal(copy.workFindings, undefined);
  assert.equal(copy.boardFindings, undefined);
  assert.deepEqual(copy.review, { flow: "review", maxCostUsd: "0.30" });
  assert.equal(agentReadProjection({ review: { flow: "Bad Flow" } }).review, undefined);
  // The chain's review counts go by the same key and keep their numbers (they are no automation's review).
  assert.deepEqual(agentReadProjection({ chain: { review: { reviewed: 2, rejected: 1, toPerson: 0, paidMicros: 9 } } }).chain.review, { reviewed: 2, rejected: 1, toPerson: 0, paidMicros: 9 });
});

test("the run page picks the verdict of its own head, and what it found by that review's own run", () => {
  assert.equal(verdictOf(RECORD, { runId: "gh-4c2e" }).runId, "gh-a19e");
  assert.equal(verdictOf(RECORD, { runId: "gh-a19e" }).runId, "gh-a19e", "the review's own run page too");
  assert.equal(verdictOf(RECORD, { runId: "gh-other" }), null);
  const v = RECORD.verdicts[0];
  assert.deepEqual(findingsFor({ reviews: [{ runId: "gh-a19e", head: SHA, findings: [{ key: "k", line: "l" }] }] }, v), { findings: [{ key: "k", line: "l" }] });
  assert.deepEqual(findingsFor({ reviews: [{ runId: "gh-older", head: SHA, findings: [] }] }, v), { gone: true });
  assert.deepEqual(findingsFor({ unread: true }, v), { unread: true });
  assert.match(String(foundBody({ reviews: [{ runId: "gh-a19e", head: SHA, findings: [{ key: "k", line: "<script>x</script>" }] }] }, v, true)), /&lt;script&gt;x&lt;\/script&gt;/, "a line is escaped");
  assert.doesNotMatch(String(foundBody({ reviews: [{ runId: "gh-a19e", head: SHA, findings: [{ key: "k", line: "words" }] }] }, v, false)), /words/, "a viewer reads none");
  assert.deepEqual(rejectionWent({ word: "held", why: "in-flight", cause: "review", try: 1, of: 3 }), { word: "back", try: 1, of: 3, why: "in-flight" });
  assert.deepEqual(rejectionWent({ word: "stopped", why: "follow-up-repeat", cause: "review" }), { word: "twice" });
  assert.equal(rejectionWent({ word: "held", cause: "checks" }), null);
  assert.deepEqual(reviewOfAutomation({ mergeGrant: { review: { flow: "g" } }, review: { flow: "o" } }), { flow: "g", grant: true });
  assert.deepEqual(reviewOfAutomation({ review: { flow: "o", maxCostUsd: "0.30" } }), { flow: "o", maxCostUsd: "0.30", grant: false });
});

test("Its chain offers a review where a run pushes a pull request of its own, the loader's rule", () => {
  assert.equal(reviewNotOffered({ type: "label", runKind: "github" }), null);
  assert.equal(reviewNotOffered({ type: "cron", repository: "acme/web" }), null);
  assert.match(reviewNotOffered({ type: "cron", folder: "/srv" }), /folder/);
  assert.match(reviewNotOffered({ type: "comment" }), /only an issue's label/);
  assert.match(reviewNotOffered({ type: "label", command: "x" }), /command/);
  assert.match(reviewNotOffered({ type: "label", replicas: 2 }), /replica/);
  // The Edit tab's form sends the switch and its two boxes as the one value run.review takes, or none to take it away.
  assert.match(CONSOLE_SCRIPT, /if \(structured === "review"\) return \{ index: out\.index, pageDigest: out\.pageDigest, key: "review", value: out\.on === true \?/);
});

test("a review's rejection that goes back waits in line; the same findings twice are a person's; another rejection stands in review", () => {
  const now = Date.UTC(2026, 11, 20);
  const facts = (followUp) => ({ item: "github:acme/web#7", pr: { number: 40, state: "open", movedAt: now - 10 }, checks: { state: "passed" }, mergeable: "clean", review: "none", since: now - 20, followUp });
  assert.equal(laneOf(facts({ word: "held", why: "in-flight", cause: "review" }), {}, now).lane, "line");
  assert.equal(laneOf(facts({ word: "stopped", why: "follow-up-repeat", cause: "review" }), {}, now).lane, "you");
  assert.equal(laneOf(facts({ word: "would", why: "forge-not-measured", cause: "review" }), {}, now).lane, "review", "shadow sends none: it stands in review");
  assert.equal(laneOf(facts(null), {}, now).lane, "review");
});
