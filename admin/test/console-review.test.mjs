import { test } from "node:test";
import assert from "node:assert/strict";
import { laneOf } from "@edgehero/pi-dispatch/work-lanes";
import { agentReadProjection } from "../src/agent-read.mjs";
import { agentWorkRecord, workShown, workVerdicts } from "../src/work-view.mjs";
import { findingsFor, foundBody, foundCount, rejectionShort, rejectionStays, rejectionWent, reviewOfAutomation, testsSaid, verdictOf } from "../src/console/review-part.mjs";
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

// -- who reads what a review found (the review round's blockers) ------------------------------------------------------

test("the board's cards read what a review found for an operator's page and the live load an operator watches, never the chat's", async () => {
  const { REVIEWED_FINDINGS, reviewedSnapshot, tasksData, tasksFleet } = await import("./helpers/task-goldens.mjs");
  const { pageForChat } = await import("../src/chat-reads.mjs");
  const pages = await import("../src/console/pages.mjs");
  const s = await reviewedSnapshot();
  const asked = [];
  const findings = { byItem: REVIEWED_FINDINGS.byItem };
  const read = async (who) => (await tasksData({ snapshot: s, findings, ...who })).data.boardFindings;
  assert.deepEqual(await read({}), findings, "an operator's page");
  assert.deepEqual(await read({ live: true }), findings, "the live load of a group an operator watches");
  for (const role of ["viewer", "agent"]) assert.equal(await read({ role }), undefined, role);
  // The fleet chat reads a page as its operator, and reads no finding: its text never holds a line, and nothing asks for one.
  const fleet = { ...tasksFleet(s), work: { ofItem: async () => ({ none: true }), findingsMany: async (items) => (asked.push(items), findings) } };
  const chat = await pageForChat({ path: "/tasks" }, { pages, pageDeps: { fleet, work: fleet.work, now: () => Date.UTC(2026, 9, 8, 15, 39, 8) } }, { role: "operator", person: "ops" });
  assert.equal(chat.page, "tasks");
  for (const word of ["no-test-for-empty", "No test covers an export", "sort-not-stable"]) assert.ok(!chat.text.includes(word), `the chat reads no ${word}`);
  assert.deepEqual(asked, [], "nothing asked for the findings");
  assert.equal(pages.findingsLoad({ role: "operator", chat: true }), false);
  assert.equal(pages.findingsLoad({ live: true, role: "viewer" }), false);
});

test("the run page reads what its review found for an operator's page and the live load, and no viewer, agent or chat load asks", async () => {
  const { loadPageData } = await import("../src/console/pages.mjs");
  const at = Date.UTC(2026, 11, 20, 12);
  const rec = { jobId: "gh-4c2e", kind: "github", target: "acme/web#521", flow: "fix", outcome: "completed", reason: "ok", triggerIndex: 0, triggerType: "label", startedAt: new Date(at - 60_000).toISOString(), endedAt: new Date(at).toISOString() };
  const record = { ...RECORD, verdicts: [verdict()] };
  const asked = [];
  const deps = {
    now: () => at,
    fleet: { runById: async () => ({ record: rec, source: "local" }), runTrigger: async () => ({ index: 0, type: "label", review: { flow: "review" } }), transcriptMeta: async () => ({ exists: false, ended: false, outcome: null, length: 0, firstId: null, lastId: null }), childrenOf: async () => ({ children: [], searched: 50 }), parkedCount: async () => 0, runs: async () => [], snapshot: async () => null, progressOfRun: async () => ({ progress: null, continues: false, continuesAs: null }) },
    work: { ofRun: async () => ({ record }), findingsOf: async (item) => (asked.push(item), { reviews: [{ runId: "gh-a19e", head: SHA, pr: 529, at: 1, findings: [{ key: "k", line: "a line" }] }] }) },
  };
  for (const who of [{ role: "operator" }, { live: true, readOnly: false }]) {
    const data = await loadPageData("run", { id: "gh-4c2e" }, deps, who);
    assert.equal(data.workFindings.reviews[0].findings[0].line, "a line", JSON.stringify(who));
  }
  assert.equal(asked.length, 2);
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }, { live: true, role: "viewer" }]) {
    const data = await loadPageData("run", { id: "gh-4c2e" }, deps, who);
    assert.equal(data.workFindings, undefined, JSON.stringify(who));
  }
  assert.equal(asked.length, 2, "none of them asked");
});

test("issue #1568: a finding of a review by Done means says what it holds the change back for, in words, and one that says nothing says nothing", () => {
  const v = verdict();
  const findings = [{ key: "late", line: "x" }, { key: "worse", line: "x" }, { key: "leak", line: "x" }, { key: "burns", line: "x" }, { key: "constructor", line: "x" }];
  const read = (holds) => ({ reviews: [{ runId: v.runId, head: v.head, findings, ...(holds ? { holds } : {}) }] });
  const says = (holds) => [...String(foundBody(read(holds), v, true)).matchAll(/<li><code>([^<]*)<\/code><span>x<\/span>(?:<small>([^<]*)<\/small>)?<\/li>/g)].map((m) => [m[1], m[2] ?? null]);
  assert.deepEqual(says({ late: "2", worse: "breaks", leak: "security", burns: "safety" }), [["late", "Not true yet: line 2 of Done means"], ["worse", "It breaks something that works today"], ["leak", "It affects security"], ["burns", "It affects safety"], ["constructor", null]]);
  assert.deepEqual(says(null).map(([, w]) => w), [null, null, null, null, null]);
  assert.doesNotMatch(String(foundBody(read({ late: "2" }), v, false)), /Done means|late/, "a viewer reads none of it");
});

test("issue #1573: a verdict says whose a missing test is, as counts for every role, and its words to an operator alone", () => {
  assert.deepEqual(["limit", "reported", "SECRET", 3].map((unasked) => workVerdicts([verdict({ yours: 1, asked: false, unasked })])[0].unasked), ["limit", "reported", undefined, undefined]);
  const [shown] = workVerdicts([verdict({ missing: 1, yours: 2, asked: true, evil: "x" })]);
  assert.deepEqual([shown.missing, shown.yours, shown.asked, shown.evil], [1, 2, true, undefined]);
  assert.deepEqual(["missing", "yours", "asked"].filter((k) => k in workVerdicts([verdict({ missing: 0, yours: "2", asked: true })])[0]), [], "nothing that is no count");
  assert.deepEqual(testsSaid({ count: 1, missing: 1 }), ["a test the pipeline can run is missing"]);
  assert.deepEqual(testsSaid({ count: 0, yours: 1, asked: true }), ["a test for a person, asked with a To do"]);
  assert.deepEqual(testsSaid({ count: 0, yours: 2, asked: false }, null), ["2 tests for a person, but no To do could be left: do them before you merge"]);
  // Asked once the rest is done only where a round for the rest is on its way: a review after it is what asks. Else nobody will, and it says so.
  const both = { count: 2, missing: 2, yours: 1, asked: false };
  for (const f of [{ word: "held", cause: "review" }, { word: "stopped", why: "follow-up-cap", asked: 5 }]) assert.deepEqual(testsSaid(both, f), ["2 tests the pipeline can run are missing", "a test for a person, asked once the rest is done"], JSON.stringify(f));
  for (const f of [null, { word: null }, { word: "would", why: "shadow" }, { word: "unable", why: "draft" }, { word: "stopped", why: "follow-up-cap", cause: "review" }, { word: "stopped", why: "task-ended", end: { choice: "last" } }]) assert.deepEqual(testsSaid({ ...both, missing: 0 }, f), ["a test for a person, and nobody asks for it: do it before you merge"], JSON.stringify(f));
  // Where the review said no for the tests alone, doing them frees nothing: that commit's merge stays a person's.
  for (const [yours, are] of [[1, "it is"], [2, "they are"]]) assert.match(testsSaid({ verdict: "reject", count: 0, yours, asked: true }, null)[0], new RegExp(`asked with a To do; the merge is yours, also once ${are} done$`));
  assert.deepEqual(testsSaid({ verdict: "approve", count: 0, yours: 1, asked: true }, null), ["a test for a person, asked with a To do; no merge grant merges this change while it is open"]);
  assert.deepEqual(testsSaid({ ...both, missing: 0, unasked: "reported" }, null), ["a test for a person, reported already, so the merge is yours"]);
  assert.deepEqual(testsSaid({ count: 0, yours: 2, unasked: "limit" }, null), ["2 tests for a person, asked 3 times, so not again: do them before you merge"]);
  assert.deepEqual(testsSaid({ ...both, missing: 0 }), ["a test for a person, not asked by this review"], "one that a newer review followed says nothing of what comes");
  assert.deepEqual(testsSaid({ count: 3 }), []);
  const kept = { reviews: [{ runId: "gh-a19e", head: SHA, findings: [{ key: "no-test", line: "No test holds it" }], missing: ["no-test"], yours: [{ key: "print", line: "Print it <b>once</b>" }] }] };
  const text = String(foundBody(kept, verdict(), true));
  assert.match(text, /<code>no-test<\/code><span>No test holds it<\/span><small>A test the pipeline can run is missing<\/small>/);
  // Where that is all it found, the heading over it says so, and none stands under it again.
  const alone = String(foundBody({ reviews: [{ ...kept.reviews[0], findings: [], missing: [] }] }, verdict({ count: 0, yours: 1 }), true));
  assert.match(alone, /^<ul class="fnd"><li><code>print<\/code>/);
  assert.deepEqual([foundCount({ count: 0, yours: 1 }), foundCount({ count: 2, yours: 2 }), foundCount({ count: 1 }), foundCount({ count: 0 })], ["1 test for a person", "2 findings, 2 tests for a person", "1 finding", "0 findings"]);
  assert.match(text, /Tests for a person<\/h3><ul class="fnd"><li><code>print<\/code><span>Print it &lt;b&gt;once&lt;\/b&gt;<\/span><\/li>/);
  assert.doesNotMatch(String(foundBody(kept, verdict(), false)), /print|no-test/i, "a viewer reads none of it");
});

test("issue #1573: a rejection that goes nowhere says why, by what the follow-ups do there, and one that goes back or came to a person says nothing", () => {
  const v = verdict();
  const off = { followUp: { mode: "off" } };
  for (const [f, row, said] of [
    [null, off, "its follow-ups are off, so nothing goes back to pi"],
    [null, null, "nothing went back to pi"],
    [{ word: null }, null, "nothing went back to pi"],
    [{ word: "would", why: "shadow", cause: "review" }, null, "its follow-ups are in shadow, so nothing goes back to pi"],
    [{ word: "would", why: "forge-not-measured", cause: "review" }, null, "follow-ups are not sent on this forge yet, so nothing goes back to pi"],
    [{ word: "unable", why: "draft" }, null, "no follow-up can go"],
    [{ word: "held", cause: "review" }, off, null],
    [{ word: "stopped", why: "follow-up-cap", cause: "review" }, off, null],
  ]) assert.equal(rejectionStays(v, f, row), said, JSON.stringify(f));
  assert.equal(rejectionStays(verdict({ verdict: "approve", count: 0 }), null), null);
  assert.equal(rejectionStays(verdict({ count: 0, yours: 1 }), null), null, "what is left is a person's: its To do says it");
  assert.equal(rejectionStays(verdict({ count: null }), null), null, "an older image's names nothing to fix, which its own words say");
  // A card's few words: what it was rejected for and why it stays, and nothing where a follow-up says it.
  assert.deepEqual(rejectionShort(verdict({ count: 1, missing: 1 }), null, off), ["rejected: a missing test", "its follow-ups are off"]);
  assert.deepEqual(rejectionShort(verdict({ count: 3, missing: 1 }), { word: "would", why: "shadow" }), ["rejected: 3 findings, 1 a missing test", "its follow-ups are in shadow"]);
  assert.deepEqual(rejectionShort(verdict({ count: 0, yours: 1, asked: false }), null), ["a test for a person, nobody asked"]);
  assert.deepEqual(rejectionShort(verdict({ verdict: "approve", count: 0, yours: 1, asked: true }), null), ["a test for a person"], "an approval has one open from an earlier review");
  assert.deepEqual(rejectionShort(verdict({ count: 0, yours: 1, unasked: "reported" }), null), ["a test for a person, reported"]);
  assert.deepEqual(rejectionShort(verdict({ count: 1, yours: 1 }), { word: "held", cause: "review" }), [], "its round says where it is");
  assert.deepEqual(rejectionShort(verdict(), { word: "held", cause: "review" }), []);
  assert.deepEqual(rejectionShort(verdict({ verdict: "approve" }), null), []);
});
