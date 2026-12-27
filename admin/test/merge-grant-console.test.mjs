import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeTriggerForDisplay } from "../src/read-model.mjs";
import { wideningFieldRefusal } from "../src/write-plans.mjs";
import { MERGE_GATE_FACT_WORDS, MERGE_GATE_REASON_WORDS, makeMergeGateService, mergeGateKeyOf, mergeGateRows } from "../src/merge-gate-view.mjs";
import { MERGE_GATE_REASONS } from "@edgehero/pi-dispatch/merge-gate";
import { TASK_OPEN_REASONS } from "../../worker/src/merge-open.mjs";

// Issue #834: what the console shows of a merge grant and the gate's decisions, and that no tool can write a grant.

const ENTRY = { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "t", mergeGrant: { mode: "shadow", from: ["cron"], paths: ["docs/**"], maxFiles: 10, maxLines: 300, allowManifests: false, checksWaitMinutes: 120 } } };

test("the display carries the grant as written, and nothing for a trigger without one", () => {
	const { digest, ...grant } = normalizeTriggerForDisplay(ENTRY).mergeGrant;
	assert.match(digest, /^[0-9a-f]{64}$/);
	assert.deepEqual(grant, { mode: "shadow", from: ["cron"], paths: ["docs/**"], maxFiles: 10, maxLines: 300, allowManifests: false, checksWaitMinutes: 120, modes: { normal: "shadow" } });
	const sorted = (over) => normalizeTriggerForDisplay({ ...ENTRY, run: { ...ENTRY.run, mergeGrant: { ...ENTRY.run.mergeGrant, ...over } } }).mergeGrant;
	const one = sorted({ classes: { low: ["docs/notes/**"] }, mode: { low: "merge" } });
	assert.deepEqual([one.mode, one.classes, one.modes], ["merge", { low: ["docs/notes/**"] }, { low: "merge", normal: "shadow" }], "issue #1315: a grant that merges one class is never shown as one in shadow");
	assert.equal(sorted({ classes: { person: ["docs/law/**"] } }).modes.person, undefined);
	const { mergeGrant: _g, ...run } = ENTRY.run;
	assert.equal("mergeGrant" in normalizeTriggerForDisplay({ ...ENTRY, run }), false);
	assert.equal("mergeGrant" in normalizeTriggerForDisplay({ ...ENTRY, run: { ...run, mergeGrant: { paths: [] } } }), false, "a shape the loader refuses is not drawn");
});

test("no tool writes a grant, by its name or a near miss of it", () => {
	for (const params of [{ run: { mergeGrant: { paths: ["**"], maxFiles: 1, maxLines: 1 } } }, { run: { merge_grant: {} } }, { fields: { "merge-gate": true } }]) {
		assert.match(wideningFieldRefusal(params, "dispatch_trigger_edit") ?? "", /cannot set run\.mergeGrant: a merge grant is written by hand in the reviewed triggers file, never by a tool/, JSON.stringify(params));
	}
	assert.equal(wideningFieldRefusal({ run: { flow: "x" } }, "dispatch_trigger_edit"), null);
});

test("every reason the gate records has words on the page, and every condition word too", () => {
	assert.deepEqual(Object.keys(MERGE_GATE_REASON_WORDS).sort(), [...MERGE_GATE_REASONS].sort());
	const rows = mergeGateRows({ facts: { grant: "held", author: "file", clean: "clean", pullRequest: "job", files: { state: "read", files: 2, lines: 9 }, review: "approve", checks: "passed", stop: "clear" } });
	assert.equal(rows.length, 8);
	assert.ok(rows.every(([, , ok]) => ok === true), JSON.stringify(rows));
	const stopped = mergeGateRows({ facts: { grant: "changed" } });
	assert.deepEqual(stopped.map(([, , ok]) => ok), [false, null, null, null, null, null, null, null], "conditions not reached say so");
	// Issue #1310: the review comes after the checks, as the gate asks it, so its row is the seventh.
	assert.deepEqual(mergeGateRows({ facts: {} }).map(([label]) => label).slice(5, 7), ["The checks passed", "A second agent reviewed it"]);
	assert.equal(mergeGateRows({ facts: { review: "reject" } })[6][2], false, "a rejected review is not held");
	assert.equal(mergeGateRows({ facts: { review: "none" } })[6][2], true, "a grant without a review holds that condition");
	assert.equal(mergeGateRows({ facts: { review: "waiting" } })[6][2], null, "a review waiting for a second look at a head with no checks is not reached yet");
	assert.match(MERGE_GATE_FACT_WORDS.review.waiting, /no checks/);
	assert.equal(MERGE_GATE_FACT_WORDS.checks.unreadable, "Not readable with this App's permissions, or more than one page of them");
	assert.match(MERGE_GATE_FACT_WORDS.checks["passed-once"], /looks again/);
});

test("issue #1315: a change of a class, the reviewer who asks for a person and a bar not met each say so", () => {
	const row = (facts, of) => mergeGateRows({ facts }).find(([l]) => l === of);
	assert.deepEqual(row({ files: { state: "person", person: "deployment" } }, "Every file is inside its paths").slice(1), ["One is on this deployment's own floor", false]);
	assert.deepEqual(row({ files: { state: "person", person: "grant" } }, "Every file is inside its paths").slice(1), ["One is in the grant's class for a person", false]);
	assert.deepEqual(row({ review: "person" }, "A second agent reviewed it").slice(1), ["Nothing wrong, and a person should look", false]);
	assert.equal(row({ review: "skipped-low" }, "A second agent reviewed it")[2], true, "a low change holds that condition with no review");
	assert.equal(row({ bar: "not-met" }, "Its class has earned merging")[2], false);
	assert.equal(row({ review: "approve" }, "Its class has earned merging"), undefined);
});

test("issue #1358: an option of a task's own is a condition of its own, said only where the gate met one", () => {
	const row = (facts) => mergeGateRows({ facts }).find(([l]) => l === "Its task runs as its automation says");
	assert.equal(row({ grant: "held" }), undefined);
	assert.deepEqual(row({ options: "own" }), ["Its task runs as its automation says", "No: a person gave the task one of its own", false]);
	assert.deepEqual(row({ options: "unknown" }), ["Its task runs as its automation says", "Not known: the item's record did not answer", false]);
	assert.match(MERGE_GATE_REASON_WORDS["task-options"], /a person's to merge/);
});

test("issue #1573: a test only a person can do is a condition of its own, said only where one is open or that is not known", () => {
	const row = (facts) => mergeGateRows({ facts }).find(([l]) => l === "The tests for a person are done");
	assert.equal(row({ review: "approve" }), undefined);
	assert.deepEqual(row({ test: "open" }), ["The tests for a person are done", "No: one is still open", false]);
	assert.deepEqual(row({ test: "unknown" }), ["The tests for a person are done", "Not known: not every test of this task is on record for this commit. Test the change yourself, then merge it", false]);
	assert.equal(MERGE_GATE_REASON_WORDS["test-open"], "A test for a person is still open");
});

test("issue #1571: every reason of the gate has a word, and what else of its task is open is a condition of its own, said only where something is", () => {
	assert.deepEqual(Object.keys(MERGE_GATE_REASON_WORDS).sort(), [...MERGE_GATE_REASONS].sort());
	const row = (facts, of) => mergeGateRows({ facts }).find(([l]) => l === of);
	assert.equal(row({ test: "open" }, "Nothing else of its task is open"), undefined);
	for (const open of [...TASK_OPEN_REASONS, "unknown"]) {
		const [, says, ok] = row({ open }, "Nothing else of its task is open");
		assert.match(says, /^(No: |Not known: )/, open);
		assert.equal(ok, false);
	}
	assert.deepEqual(row({ clean: "waits" }, "The run finished clean"), ["The run finished clean", "No: it asked something and waits for an answer or an approval", false]);
});

test("the journal key: a cron trigger by its id, an event rule by its row", () => {
	assert.equal(mergeGateKeyOf({ type: "cron", id: "docs", index: 4 }), "cron:docs");
	assert.equal(mergeGateKeyOf({ type: "label", index: 4 }), "rule:4");
	assert.equal(mergeGateKeyOf({ type: "label" }), null);
});

test("the service reads a decision and a trigger's journal, and says unread when Valkey does not answer", async () => {
	const decision = { v: 1, runId: "repeat:docs:1", at: 5, outcome: "would-merge", reason: null, facts: {}, agreement: { person: "merged", at: 6 } };
	const redis = {
		get: async (key) => (key === "merge-gate:run:repeat:docs:1" ? JSON.stringify(decision) : null),
		zrevrange: async () => ["repeat:docs:1"],
		mget: async (...keys) => keys.map((k) => (k === "merge-gate:run:repeat:docs:1" ? JSON.stringify(decision) : null)),
	};
	const service = makeMergeGateService({ redis });
	assert.deepEqual(await service.decision("repeat:docs:1"), decision);
	assert.equal(await service.decision("not there"), null);
	const journal = await service.journal("cron:docs");
	assert.equal(journal.total, 1);
	assert.deepEqual(journal.counts, { wouldMerge: 1, merged: 0, left: 0, waiting: 0, agreed: 1, disagreed: 0, pending: 0 });
	const down = makeMergeGateService({ redis: { get: async () => { throw new Error("down"); }, zrevrange: async () => { throw new Error("down"); } } });
	assert.deepEqual(await down.decision("repeat:docs:1"), { unread: true });
	assert.deepEqual(await down.journal("cron:docs"), { unread: true });
});

test("a tool never changes a trigger that holds a merge grant, whatever field it sends; a person on the console may", async () => {
	const { writeFileSync } = await import("node:fs");
	const { join } = await import("node:path");
	const { tempDir } = await import("./helpers/temp-dir.mjs");
	const { planTriggerEdit } = await import("../src/write-plans.mjs");
	const label = { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", mergeGrant: { from: ["label"], paths: ["docs/**"], maxFiles: 5, maxLines: 50 } } };
	const triggersPath = join(tempDir("merge-grant-edit-"), "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ version: 17, triggers: [label] }));
	const got = planTriggerEdit({ params: { index: 0, flow: "other" }, paths: { triggersPath }, env: {} });
	assert.equal(got.refusal, "dispatch_trigger_edit cannot change trigger #1: it holds a merge grant, so it is changed by hand in the reviewed triggers file, never by a tool");
	const person = planTriggerEdit({ params: { index: 0, flow: "other" }, paths: { triggersPath }, env: {}, surface: "console" });
	assert.equal(person.refusal?.includes("merge grant") ?? false, false, "the console's person is not refused for the grant");
});

test("merge mode on the console: the merged outcome, the identity and the merge rows, and every new reason has its words (issue #834)", async () => {
	for (const reason of ["merge-identity-missing", "branch-not-ready", "merge-refused"]) assert.ok(MERGE_GATE_REASONS.includes(reason) && MERGE_GATE_REASON_WORDS[reason], reason);
	const shadowRows = mergeGateRows({ facts: { grant: "held", stop: "clear" } });
	assert.equal(shadowRows.some(([label]) => label === "The merge identity" || label === "The forge merged it"), false, "a shadow decision shows no merge rows");
	const rows = mergeGateRows({ outcome: "merged", facts: { grant: "held", identity: "held", merge: "merged", stop: "clear" } });
	assert.deepEqual(rows.find(([label]) => label === "The merge identity"), ["The merge identity", MERGE_GATE_FACT_WORDS.identity.held, true]);
	assert.deepEqual(rows.find(([label]) => label === "The forge merged it"), ["The forge merged it", "Merged at the judged commit", true]);
	const refused = mergeGateRows({ outcome: "left", reason: "merge-refused", facts: { identity: "missing", merge: "merge-refused" } });
	assert.equal(refused.find(([label]) => label === "The merge identity")[2], false);
	assert.equal(refused.find(([label]) => label === "The forge merged it")[1], "Refused by the forge");
	const { runMergeGate } = await import("../src/console/panels/run-live.mjs");
	const text = String(runMergeGate({ data: { mergeGate: { outcome: "merged", reason: null, head: "a".repeat(40), pullRequest: 5, at: 1, facts: { identity: "held", merge: "merged" } } } }));
	assert.match(text, /Merged by the gate, with the merge identity/);
	assert.match(text, /The merge identity/);
	assert.doesNotMatch(text, /A person(&#39;|')s verdict/, "a merged run has no person's verdict to read back");
});

test("merge mode on the console: what became of an approval, a merge being read back, and a branch requiring code owners", () => {
	const row = (facts, label) => mergeGateRows({ facts }).find(([l]) => l === label);
	assert.deepEqual(row({ approval: "standing", merge: "merge-refused" }, "The merge identity's approval"), ["The merge identity's approval", "Its approval may still be standing: look on the pull request, and dismiss it by hand", false]);
	assert.equal(row({ approval: "dismissed", merge: "merge-refused" }, "The merge identity's approval")[2], true);
	assert.equal(row({ merge: "attempted" }, "The forge merged it")[1], "Asked of the forge; the gate reads its answer");
	assert.equal(MERGE_GATE_FACT_WORDS.branch["code-owners"], "Requires a code owner's review, which the merge identity cannot give");
});

test("the pin and the stop on the run page: where the head was pinned, and a stop that cannot be read (issue #1228)", () => {
  const row = (decision, label) => mergeGateRows(decision).find(([l]) => l === label);
  assert.deepEqual(row({ mode: "merge", facts: { pin: "push" } }, "Its head is pinned at"), ["Its head is pinned at", MERGE_GATE_FACT_WORDS.pin.push, true]);
  assert.equal(row({ mode: "merge", facts: { pin: "first-look" } }, "Its head is pinned at")[2], false, "never merged in merge mode");
  assert.equal(row({ mode: "shadow", facts: { pin: "first-look" } }, "Its head is pinned at")[2], null, "no failure in shadow mode");
  assert.equal(row({ facts: { stop: "unknown" } }, "The switch is off")[1], MERGE_GATE_FACT_WORDS.stop.unknown);
  assert.match(MERGE_GATE_REASON_WORDS["stop-switch"], /Stop all merging on the console/);
});
