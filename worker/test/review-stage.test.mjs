import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { gateSubjectOf, makeMergeGate, MERGE_GATE_RECHECK_MS, MERGE_REVIEW_DEADLINE_MS, stageEntryOf } from "../src/merge-gate.mjs";
import { makeMergeReview, mergeReviewJobId, reviewJobIdOf, reviewReferenceOf, reviewStoreKeyOf } from "../src/merge-review.mjs";
import { isReviewRun, REVIEW_CHECKS_WAIT_MINUTES, REVIEW_FINDINGS_CAPABILITY, REVIEW_FINISH_CAPABILITY, REVIEW_TESTS_CAPABILITY, reviewCapOf, reviewFindingsOf, reviewFlowsOf, reviewIdentityOf, reviewMissedKey, reviewOfEntry, reviewSignature, stageReviewKey, validateReview } from "../src/review-stage.mjs";
import { entriesAsWritten, parseTriggers, parseTriggersDocument } from "../src/triggers.mjs";
import { markReviewMissedOn } from "./helpers/review-store.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { barStandIn } from "./helpers/merge-bar.mjs";

// Issue #1310: a review after the checks on any automation (`run.review`), the gate's looks that ask it once per head, and the
// review job that carries what it found to the item's work record.

const REVIEW = { flow: "review", maxCostUsd: "0.30" };
const LABEL = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", resume: true, maxCostUsd: "2.00", review: REVIEW } };
const CRON = { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "Fix broken links in docs/.", review: REVIEW } };
const GRANT = { paths: ["docs/**"], maxFiles: 10, maxLines: 300 };
const fileOf = (entries) => JSON.stringify({ version: 23, triggers: entries });
const isConfigError = (e) => e?.piDispatchConfig === true;
const SHA = "c".repeat(40);
const BASE = "d".repeat(40);
/** The head's key of an entry's review as the gate and the review job name it: the forge, the repository, the review, the head. */
const keyFor = (entry, head = SHA) => {
	const e = entriesAsWritten(parseTriggersDocument(fileOf([entry]), "t").triggers)[0];
	return stageReviewKey("github", "acme/web", head, reviewIdentityOf(e.run.mergeGrant?.review ?? e.run.review, e.run));
};

// -- the field --------------------------------------------------------------------------------------------------------

test("run.review loads on a label, issue and cron-on-a-repository automation, normalized, on all four forges", () => {
	assert.deepEqual(parseTriggers(fileOf([LABEL]), "t")[0].run.review, REVIEW);
	assert.deepEqual(parseTriggers(fileOf([CRON]), "t")[0].run.review, REVIEW);
	const issue = { on: { type: "issue", action: ["closed"] }, run: { kind: "forgejo", flow: "fix", review: { flow: "review" } } };
	assert.deepEqual(parseTriggers(fileOf([issue]), "t")[0].run.review, { flow: "review" });
	for (const kind of ["gitlab", "azure"]) assert.equal(parseTriggers(fileOf([{ ...CRON, run: { ...CRON.run, kind, repository: "acme/web" } }]), "t")[0].run.review.flow, "review", kind);
	assert.equal(parseTriggers(fileOf([{ ...LABEL, run: { ...LABEL.run, review: undefined } }]), "t")[0].run.review, undefined, "none named, none given");
	assert.equal(reviewCapOf({ flow: "r" }, { maxCostUsd: "2.00" }), "2.00", "its own cap, else the automation's");
	assert.equal(reviewCapOf({ flow: "r", maxCostUsd: "0.30" }, { maxCostUsd: "none" }), "0.30");
	assert.equal(reviewCapOf({ flow: "r" }, { maxCostUsd: "none" }), undefined, "never the automation's lifted cap");
});

test("run.review is refused where no pull request of the run's own follows, beside a grant, and past the automation's cap", () => {
	const refuse = (entry, words) => assert.throws(() => parseTriggers(fileOf([entry]), "t"), (e) => isConfigError(e) && e.message.includes(words), words);
	refuse({ on: { type: "comment", phrase: "/pi" }, run: { kind: "github", flow: "fix", review: REVIEW } }, "only on a label, issue, cron trigger");
	refuse({ on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "fix", review: REVIEW } }, "only on a label, issue, cron trigger");
	refuse({ on: CRON.on, run: { kind: "local", folder: "/p", flow: "f", task: "t", review: REVIEW } }, "needs a cron run on a repository");
	refuse({ ...LABEL, run: { ...LABEL.run, mergeGrant: { ...GRANT, from: ["label"] } } }, "name it in run.mergeGrant.review");
	refuse({ ...LABEL, run: { ...LABEL.run, command: "x", flow: undefined } }, "run.review needs a flow, not run.command");
	refuse({ ...LABEL, run: { ...LABEL.run, replicas: 2 } }, "run.review is not accepted beside run.replicas");
	refuse({ ...LABEL, run: { ...LABEL.run, review: { flow: "review", maxCostUsd: "2.50" } } }, "run.review.maxCostUsd must be at most run.maxCostUsd");
	refuse({ ...LABEL, run: { ...LABEL.run, maxCostUsd: "none", followUp: { maxCostUsd: "1.00" }, review: { flow: "review" } } }, 'run.review.maxCostUsd is required beside run.maxCostUsd "none"');
	refuse({ ...LABEL, run: { ...LABEL.run, review: { flow: "review", maxCostUsd: "none" } } }, "run.review.maxCostUsd must be a number");
	refuse({ ...LABEL, run: { ...LABEL.run, review: { flow: "Review" } } }, "run.review.flow must name a skill");
	refuse({ ...LABEL, run: { ...LABEL.run, review: { flow: "review", model: "x" } } }, "run.review.model is not a field");
	refuse({ ...LABEL, run: { ...LABEL.run, review: "review" } }, "run.review must be an object");
	refuse({ ...LABEL, run: { ...LABEL.run, review: undefined, reviews: REVIEW } }, "did you mean run.review?");
	refuse({ ...LABEL, run: { ...LABEL.run, review: undefined, Review: REVIEW } }, "did you mean run.review?");
	assert.equal(validateReview({ kind: "github", flow: "f" }, "label"), undefined);
	// Under a grant the grant's review is the automation's (one review a head), and the chain reads it from either field.
	assert.deepEqual(reviewOfEntry({ run: { mergeGrant: { review: { flow: "g" } } } }), { flow: "g" });
	assert.deepEqual(reviewOfEntry({ run: { review: { flow: "o" } } }), { flow: "o" });
	assert.equal(reviewOfEntry({ run: { mergeGrant: {} } }), undefined);
});

// -- what it found ----------------------------------------------------------------------------------------------------

test("findings are kept whole or not at all: 10 at most, distinct keys of their shape, each line one line, scrubbed and cut", () => {
	const two = [{ key: "sort-not-stable", line: "Two exports of the same second can swap places." }, { key: "no-aria-sort", line: "The sorted column has no aria-sort." }];
	assert.deepEqual(reviewFindingsOf(two), two);
	assert.deepEqual(reviewFindingsOf([]), [], "a verdict that named none");
	for (const bad of [null, "x", [{ key: "a" }], [{ key: "a", line: "x", extra: 1 }], [{ key: "A", line: "x" }], [{ key: "a b", line: "x" }], [{ key: "k".repeat(41), line: "x" }], [{ key: "a", line: "x" }, { key: "a", line: "y" }], [{ key: "a", line: "   " }], [{ key: "a", line: 3 }], Array.from({ length: 11 }, (_, i) => ({ key: `k${i}`, line: "x" })), [{ key: "a", line: "x".repeat(1201) }]]) {
		assert.equal(reviewFindingsOf(bad), null, JSON.stringify(bad)?.slice(0, 60));
	}
	assert.equal(reviewFindingsOf([{ key: "a", line: "one\nline and​this" }])[0].line, "one line andthis", "controls are spaces and invisible characters go");
	assert.equal(reviewFindingsOf([{ key: "a", line: "token ghp_abc" }], (t) => t.replace("ghp_abc", "[redacted]"))[0].line, "token [redacted]", "a line's secrets are taken out");
	const long = reviewFindingsOf([{ key: "a", line: "x".repeat(400) }])[0].line;
	assert.equal([...long].length, 300);
	assert.ok(long.endsWith("…"));
});

test("a set of findings' signature is the sha256 of its sorted keys: the same keys twice are one", () => {
	assert.equal(reviewSignature(["b", "a"]), reviewSignature(["a", "b"]));
	assert.equal(reviewSignature(["a", "a", "b"]), reviewSignature(["a", "b"]));
	assert.notEqual(reviewSignature(["a"]), reviewSignature(["a", "b"]));
	assert.match(reviewSignature(["a"]), /^[0-9a-f]{64}$/);
	assert.equal(stageReviewKey("github", "Acme/Web", SHA), stageReviewKey("github", "acme/web", SHA), "a repository's case is no second head");
	assert.match(stageReviewKey("github", "acme/web", SHA), /^stage-[0-9a-f]{16}-c{40}$/);
	assert.notEqual(stageReviewKey("forgejo", "acme/web", SHA), stageReviewKey("github", "acme/web", SHA));
});

// -- the looks --------------------------------------------------------------------------------------------------------

const LOADED = Object.freeze({ runner: "reported", at: "ready", flow: { tier: "repo" }, problems: { failed: 0 } });
const record = (over = {}) => ({ jobId: "gh-7", outcome: "completed", endedAt: "2026-12-05T03:10:00.000Z", loaded: LOADED, ...over });
const labelJob = { id: "gh-7", data: { kind: "github", repo: "acme/web", flow: "fix", resume: true, target: { type: "issue", number: 12 }, trigger: { event: "issues", action: "labeled", matched: { index: 0, type: "label", label: "pi:fix" } } } };

/** One slot every key reads: a miss is marked only where nothing is stored yet, as the first of the head's. */
const singleMark = (stored) => async ({ key, after, review: r }) => (stored.review === null && after === 0 ? ((stored.review = { ...r, key: reviewMissedKey(key), n: 1 }), 1) : 0);

function harness({ entries = [LABEL], reads = {}, review = null, now = Date.parse("2026-12-05T03:12:00Z"), stopped = false, keyed = null } = {}) {
	const dir = tempDir("pi-review-stage-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, fileOf(entries));
	const queued = [];
	const reviews = [];
	const recorded = [];
	const noted = [];
	const stored = { review };
	const read = {
		issueAuthorCanWrite: async () => true,
		defaultBranchOf: async () => "main",
		findJobPullRequest: async () => ({ number: 5, head: SHA, base: "main", authorId: 42, draft: false }),
		branchRequirementsOf: async () => ({ approvals: 1, dismissStale: true, lastPush: false, checks: ["test"] }),
		mergeBaseOf: async () => BASE,
		readChangeSet: async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" }], lines: 4 }),
		checksStateOf: async () => ({ state: "passed", names: ["test"] }),
		pullRequestStateOf: async () => ({ merged: false, closed: false }),
		classicProtectionOf: async () => ({ approvals: 0, dismissStale: false, lastPush: false, checks: null }),
		branchTipOf: async () => SHA,
		...reads,
	};
	const gate = makeMergeGate({
		triggersPath, read, now: () => now, selfId: () => 42, stopped: () => stopped,
		reads: async () => ({ request: async () => { throw new Error("the reads are faked"); }, token: "t" }),
		store: {
			...barStandIn(),
			record: async (r) => (recorded.push(r), true), agreement: async () => {},
			// `keyed`: a Map of key to verdict, the store's own SET NX by key; else one slot every key reads.
			reviewOf: async (key) => (keyed === null ? stored.review : keyed.get(key) ?? null),
			setReview: async ({ runId, review: r }) => (keyed === null ? (stored.review === null ? ((stored.review = { ...r, key: runId }), true) : false) : keyed.has(runId) ? false : (keyed.set(runId, r), true)),
			markReviewMissed: keyed === null ? singleMark(stored) : markReviewMissedOn(keyed),
			decisionOf: async () => null,
		},
		enqueue: async (step, subject, opts) => queued.push({ step, subject, ...opts }),
		enqueueReview: async (reference) => reviews.push(reference),
		onReview: (note) => noted.push(note),
	});
	return { gate, queued, reviews, recorded, noted, stored, triggersPath };
}

test("a run of an automation with its own review and no grant is queued for its looks, marked stage", async () => {
	const h = harness();
	assert.deepEqual(await h.gate.afterRun({ job: labelJob, record: record() }), { queued: true, pin: "push", head: "c".repeat(40) });
	assert.equal(h.queued[0].step, "check-0");
	assert.equal(h.queued[0].subject.stage, true);
	assert.equal(h.queued[0].subject.head, SHA);
	assert.equal((await harness({ entries: [{ ...LABEL, run: { ...LABEL.run, review: undefined } }] }).gate.afterRun({ job: labelJob, record: record() })).why, "no-grant", "no review, no grant: no looks");
	// Under a grant the gate's own look asks the grant's review: the subject is no stage.
	const granted = harness({ entries: [{ ...LABEL, run: { ...LABEL.run, review: undefined, mergeGrant: { ...GRANT, from: ["label"], review: REVIEW } } }] });
	await granted.gate.afterRun({ job: labelJob, record: record() });
	assert.equal(granted.queued[0].subject.stage, undefined);
	const entries = entriesAsWritten(parseTriggersDocument(fileOf([LABEL]), "t").triggers);
	assert.deepEqual(stageEntryOf(entries, gateSubjectOf(labelJob, record())).review, REVIEW);
});

test("the review waits for its head's checks: passed at two looks with the same names, then asked once with its deadline", async () => {
	const subject = { ...gateSubjectOf(labelJob, record()), stage: true, head: SHA, pin: "push" };
	const h = harness();
	assert.deepEqual(await h.gate.check(subject, 0), { outcome: "waiting", step: 0 }, "a first pass may not hold every check yet");
	assert.equal(h.reviews.length, 0);
	assert.deepEqual([h.queued[0].step, h.queued[0].delayMs, h.queued[0].subject.checksSeen], ["check-1", MERGE_GATE_RECHECK_MS, "test"]);
	assert.equal(h.recorded.length, 0, "a review stage records no gate decision");
	const second = await h.gate.check(h.queued[0].subject, 1);
	assert.deepEqual(second, { outcome: "waiting", step: 1, review: "requested" });
	assert.equal(h.reviews.length, 1);
	const asked = h.reviews[0];
	assert.deepEqual([asked.head, asked.base, asked.pullRequest, asked.subject.stage, asked.subject.reviewKey, asked.subject.reviewPr], [SHA, BASE, 5, true, keyFor(LABEL), 5]);
	const deadline = h.queued.find((q) => q.step === "check-deadline");
	assert.equal(deadline.delayMs, MERGE_REVIEW_DEADLINE_MS);
	// Another name showing up between the looks is another set: it waits once more.
	const grew = harness({ reads: { checksStateOf: async () => ({ state: "passed", names: ["test", "lint"] }) } });
	assert.deepEqual(await grew.gate.check({ ...subject, checksSeen: "test" }, 1), { outcome: "waiting", step: 1 });
	assert.equal(grew.reviews.length, 0);
});

test("a head with no checks is reviewed once it stayed the same for two looks; failed or pending checks buy no review", async () => {
	const subject = { ...gateSubjectOf(labelJob, record()), stage: true, head: SHA, pin: "push" };
	const none = harness({ reads: { checksStateOf: async () => ({ state: "none", names: [] }) } });
	assert.deepEqual(await none.gate.check(subject, 0), { outcome: "waiting", step: 0 });
	assert.equal(none.queued[0].subject.noneSeen, SHA);
	assert.deepEqual(await none.gate.check(none.queued[0].subject, 1), { outcome: "waiting", step: 1, review: "requested" });
	assert.equal(none.reviews.length, 1);
	const failed = harness({ reads: { checksStateOf: async () => ({ state: "failed", names: ["test"] }) } });
	assert.deepEqual(await failed.gate.check(subject, 0), { outcome: null, why: "checks-failed" });
	assert.equal(failed.reviews.length + failed.queued.length, 0, "a red build costs no review: its follow-up is the checks'");
	// Pending past the wait (from when the run ended) ends it; before that a look comes again.
	const late = Date.parse("2026-12-05T03:10:00Z") + REVIEW_CHECKS_WAIT_MINUTES * 60_000;
	const pending = harness({ now: late, reads: { checksStateOf: async () => ({ state: "pending", names: ["test"] }) } });
	assert.deepEqual(await pending.gate.check(subject, 9), { outcome: null, why: "checks-pending" });
	const early = harness({ reads: { checksStateOf: async () => ({ state: "pending", names: ["test"] }) } });
	assert.deepEqual(await early.gate.check(subject, 0), { outcome: "waiting", step: 0 });
});

test("the review stage ends, buying nothing, for a moved head, a draft, another's pull request, a changed automation or a head reviewed", async () => {
	const subject = { ...gateSubjectOf(labelJob, record()), stage: true, head: SHA, pin: "push", checksSeen: "test" };
	const ends = async (h, why, s = subject) => {
		assert.deepEqual(await h.gate.check(s, 1), { outcome: null, why }, why);
		assert.equal(h.reviews.length, 0, why);
	};
	await ends(harness({ reads: { findJobPullRequest: async () => ({ number: 5, head: "e".repeat(40), base: "main", authorId: 42, draft: false }), branchTipOf: async () => "e".repeat(40) } }), "head-moved");
	// Issue #1571: a pull request that is behind the branch is no moved head. It is looked at again, at most as long as its checks are waited for.
	const lagging = (tip, now) => harness({ ...(now && { now }), reads: { findJobPullRequest: async () => ({ number: 5, head: "e".repeat(40), base: "main", authorId: 42, draft: false }), branchTipOf: async () => tip } });
	const behind = lagging(SHA);
	assert.deepEqual([await behind.gate.check(subject, 1), behind.reviews.length], [{ outcome: "waiting", step: 1 }, 0]);
	assert.deepEqual([behind.queued.length, behind.queued[0].step, behind.queued[0].delayMs, behind.queued[0].subject.head], [1, "check-2", MERGE_GATE_RECHECK_MS, SHA]);
	await ends(lagging(null), "head-moved");
	await ends(lagging(SHA, Date.parse("2026-12-05T03:10:00Z") + REVIEW_CHECKS_WAIT_MINUTES * 60_000), "head-moved");
	await ends(harness({ reads: { findJobPullRequest: async () => ({ number: 5, head: SHA, base: "main", authorId: 42, draft: true }) } }), "draft");
	await ends(harness({ reads: { findJobPullRequest: async () => ({ number: 5, head: SHA, base: "main", authorId: 7, draft: false }) } }), "not-job-pull-request");
	await ends(harness({ reads: { findJobPullRequest: async () => null } }), "no-pull-request");
	await ends(harness({ entries: [{ ...LABEL, run: { ...LABEL.run, review: undefined } }] }), "review-changed");
	await ends(harness({ review: { v: 1, head: SHA, verdict: "approve", reason: null, at: 1 } }), "reviewed");
	await ends(harness(), "job-not-clean", { ...subject, clean: false });
	// Stop all merging stops merges: an automation's own review merges nothing, so it is asked all the same.
	const stopped = harness({ stopped: true });
	await stopped.gate.check(subject, 1);
	assert.equal(stopped.reviews.length, 1);
});

test("a stage's deadline stores no verdict once beside the head, notes it on the item, and leaves the head unreviewed", async () => {
	const key = keyFor(LABEL);
	const subject = { ...gateSubjectOf(labelJob, record()), stage: true, head: SHA, reviewKey: key, reviewPr: 5, reviewStep: 1 };
	const h = harness();
	assert.deepEqual(await h.gate.reviewDeadline(subject), { outcome: null });
	assert.deepEqual([h.stored.review.key, h.stored.review.verdict, h.stored.review.reason], [reviewMissedKey(key), null, "timed-out"]);
	assert.deepEqual([h.noted.length, h.noted[0].reason, h.noted[0].pullRequest, h.noted[0].verdict], [1, "timed-out", 5, null]);
	const settled = harness({ review: { v: 1, head: SHA, verdict: "reject", reason: null, at: 1 } });
	await settled.gate.reviewDeadline(subject);
	assert.equal(settled.noted.length, 0, "a review that settled is not noted again");
	assert.equal(settled.recorded.length + settled.reviews.length, 0);
	// A grant's review that timed out is noted on the item too, and its look leaves the run.
	const GRANTED = { ...LABEL, run: { ...LABEL.run, review: undefined, mergeGrant: { ...GRANT, from: ["label"], review: REVIEW } } };
	const grant = harness({ entries: [GRANTED] });
	await grant.gate.reviewDeadline({ ...gateSubjectOf(labelJob, record()), head: SHA, reviewStep: 0, reviewPr: 5, checksSeen: "test" });
	assert.deepEqual([grant.noted.length, grant.noted[0].reason], [1, "timed-out"]);
});

test("under a grant the review comes after the checks: none is bought while they run or once they failed", async () => {
	const GRANTED = { ...LABEL, run: { ...LABEL.run, review: undefined, mergeGrant: { ...GRANT, from: ["label"], review: REVIEW } } };
	const subject = { ...gateSubjectOf(labelJob, record()), head: SHA, pin: "push" };
	const pending = harness({ entries: [GRANTED], reads: { checksStateOf: async () => ({ state: "pending", names: ["test"] }) } });
	assert.deepEqual(await pending.gate.check(subject, 0), { outcome: "waiting", step: 0 });
	assert.equal(pending.reviews.length, 0, "no review while the checks run");
	const failed = harness({ entries: [GRANTED], reads: { checksStateOf: async () => ({ state: "failed", names: ["test"] }) } });
	assert.deepEqual(await failed.gate.check(subject, 0), { outcome: "left", reason: "checks-failed" });
	assert.equal(failed.reviews.length, 0, "a red build buys no review");
	const passed = harness({ entries: [GRANTED] });
	assert.deepEqual(await passed.gate.check(subject, 0), { outcome: "waiting", step: 0, review: "requested" });
	assert.equal(passed.recorded.at(-1).decision.facts.checks, "passed", "asked with its checks passed");
	// No checks at all: never merged, and reviewed once the head stayed the same for two looks.
	const bare = harness({ entries: [GRANTED], reads: { checksStateOf: async () => ({ state: "none", names: [] }) } });
	assert.deepEqual(await bare.gate.check(subject, 0), { outcome: "waiting", step: 0 });
	assert.equal(bare.recorded.at(-1).decision.facts.review, "waiting");
	assert.deepEqual(await bare.gate.check(bare.queued[0].subject, 1), { outcome: "waiting", step: 1, review: "requested" });
	const seen = harness({ entries: [GRANTED], reads: { checksStateOf: async () => ({ state: "none", names: [] }) }, review: { v: 1, head: SHA, verdict: "approve", reason: null, at: 1 } });
	assert.deepEqual(await seen.gate.check({ ...subject, noneSeen: SHA }, 2), { outcome: "left", reason: "checks-none" }, "an approval merges nothing without checks");
});

// -- the review job ---------------------------------------------------------------------------------------------------

function reviewHarness({ entries = [LABEL], review = null, keyed = null, ownOptions = undefined, stopped = undefined, triggersPath: shared = null, finishOn = undefined, onYours = undefined, order = [] } = {}) {
	const dir = tempDir("pi-review-job-");
	const triggersPath = shared ?? join(dir, "triggers.json");
	if (shared === null) writeFileSync(triggersPath, fileOf(entries));
	const stored = { review };
	const steps = [];
	const noted = [];
	const placed = new Map();
	const runtime = makeMergeReview({
		triggersPath,
		store: {
			placedOf: async (jobId) => placed.get(jobId) ?? null,
			reviewOf: async (key) => (keyed === null ? stored.review : keyed.get(key) ?? null),
			setReview: async ({ runId, review: r }) => (keyed === null ? (stored.review === null ? ((stored.review = { ...r, key: runId }), true) : false) : keyed.has(runId) ? false : (keyed.set(runId, r), true)),
			markReviewMissed: keyed === null ? singleMark(stored) : markReviewMissedOn(keyed),
		},
		...(ownOptions !== undefined && { ownOptions }),
		...(stopped !== undefined && { stopped }),
		...(finishOn !== undefined && { finishOn }),
		...(onYours !== undefined && { onYours }),
		enqueueStep: async (step, subject) => steps.push({ step, subject }),
		mint: async () => "token",
		onReview: (note) => { noted.push(note); order.push("noted"); },
		onJudged: async (seen) => { order.push(["judged", seen.verdict, seen.judged.outside.length, seen.runId]); throw new Error("the forge is down"); },
		redact: (text) => text.replaceAll("hunter2hunter2", "[redacted]"),
		git: async () => "",
		askpass: () => ({ dir: join(dir, "askpass"), path: join(dir, "askpass", "x") }),
		materialize: async () => ({ written: [] }),
		now: () => 1_000,
	});
	return { runtime, stored, steps, noted, dir, order };
}

const stageRef = () => {
	const subject = { ...gateSubjectOf(labelJob, record()), stage: true, head: SHA, reviewKey: keyFor(LABEL), reviewStep: 1 };
	return { kind: "merge-review", mergeReview: { subject, head: SHA, base: BASE, pullRequest: 5 } };
};

test("an automation's own review resolves against its run.review, with its cap, and the stop of merging is not asked", async () => {
	const { runtime } = reviewHarness();
	const got = await runtime.resolve(stageRef());
	assert.equal(got.data.flow, "review");
	assert.equal(got.data.maxCostUsd, "0.30");
	assert.equal(got.data.github, false);
	assert.equal(got.data.packages, false);
	const removed = reviewHarness({ entries: [{ ...LABEL, run: { ...LABEL.run, review: undefined } }] });
	assert.equal((await removed.runtime.resolve(stageRef())).result.reason, "merge-review-grant-changed");
	assert.equal(removed.stored.review.reason, "grant-changed");
	const settled = reviewHarness({ review: { v: 1, head: SHA, verdict: "approve", reason: null, at: 1 } });
	assert.equal((await settled.runtime.resolve(stageRef())).result.reason, "merge-review-not-needed", "once per head");
	// The key a stage's reference names must be its head's, so no reference can claim another head's review.
	const forged = stageRef();
	forged.mergeReview.subject.reviewKey = keyFor(LABEL, "e".repeat(40));
	assert.equal(reviewReferenceOf(forged), null);
	assert.equal(reviewStoreKeyOf(reviewReferenceOf(stageRef())), keyFor(LABEL));
	assert.equal(reviewJobIdOf(reviewReferenceOf(stageRef())), mergeReviewJobId(keyFor(LABEL), SHA));
});

test("an image that declares reviewFindings is asked for findings; an older one gets the input it reads", async () => {
	const { runtime, dir } = reviewHarness();
	const data = { ...(await runtime.resolve(stageRef())).data };
	for (const [capabilities, version] of [[[REVIEW_FINDINGS_CAPABILITY, "mergeReview"], 2], [["mergeReview"], 1], [undefined, 1]]) {
		const jobDir = join(dir, `job-${version}-${capabilities?.length ?? 0}`);
		mkdirSync(jobDir, { recursive: true });
		const prepared = await runtime.prepare(data, { jobDir, ...(capabilities !== undefined && { capabilities }) });
		assert.deepEqual(JSON.parse(readFileSync(join(jobDir, "merge-review.json"), "utf8")), { version, head: SHA });
		assert.equal(prepared.findings, version === 2);
	}
});

test("the verdict is read with what it found, scrubbed, noted on the item and stored once; a list the tool would never write is no verdict", async () => {
	const collect = async ({ verdict, findings = true }) => {
		const h = reviewHarness();
		const data = (await h.runtime.resolve(stageRef())).data;
		const outboxDir = join(h.dir, "outbox");
		mkdirSync(outboxDir, { recursive: true });
		writeFileSync(join(outboxDir, "merge-verdict.json"), JSON.stringify(verdict));
		const got = await h.runtime.collect({ job: data, prepared: { outboxDir, findings }, completed: true });
		return { ...h, got };
	};
	const found = [{ key: "no-test", line: "No test covers it; the key hunter2hunter2 leaked." }];
	const rejected = await collect({ verdict: { v: 2, verdict: "reject", head: SHA, findings: found } });
	assert.deepEqual(rejected.got, { verdict: "reject", findings: 1 });
	assert.equal(rejected.noted.length, 1);
	const note = rejected.noted[0];
	assert.deepEqual([note.verdict, note.head, note.pullRequest, note.runId, note.subject.stage], ["reject", SHA, 5, mergeReviewJobId(keyFor(LABEL), SHA), true]);
	assert.deepEqual(note.findings, [{ key: "no-test", line: "No test covers it; the key [redacted] leaked." }]);
	assert.equal(rejected.steps.length, 0, "an automation's own review queues no gate look");
	assert.equal(rejected.stored.review.key, keyFor(LABEL));
	// An older image's word: no findings, which is never a rejection with findings.
	const older = await collect({ verdict: { v: 1, verdict: "reject", head: SHA }, findings: false });
	assert.deepEqual([older.got.verdict, older.noted[0].findings], ["reject", undefined]);
	// A version the worker did not ask for, or a list off its bounds, is no verdict: the item says not reviewed.
	for (const [verdict, findings] of [[{ v: 2, verdict: "reject", head: SHA, findings: found }, false], [{ v: 1, verdict: "approve", head: SHA }, true], [{ v: 2, verdict: "reject", head: SHA, findings: [{ key: "BAD", line: "x" }] }, true], [{ v: 2, verdict: "reject", head: "e".repeat(40), findings: [] }, true]]) {
		const h = await collect({ verdict, findings });
		assert.deepEqual([h.got.verdict, h.noted[0].verdict, h.noted[0].reason], [null, null, "no-verdict"], JSON.stringify(verdict).slice(0, 60));
	}
});

test("a grant's review still queues its gate's look, and notes its verdict on the item too", async () => {
	const GRANTED = { ...LABEL, run: { ...LABEL.run, review: undefined, mergeGrant: { ...GRANT, from: ["label"], review: REVIEW } } };
	const keyed = new Map();
	const h = reviewHarness({ entries: [GRANTED], keyed });
	const subject = { ...gateSubjectOf(labelJob, record()), head: SHA, reviewStep: 0, reviewKey: keyFor(GRANTED) };
	const ref = { kind: "merge-review", mergeReview: { subject, head: SHA, base: BASE, pullRequest: 5 } };
	const data = (await h.runtime.resolve(ref)).data;
	const outboxDir = join(h.dir, "outbox-grant");
	mkdirSync(outboxDir, { recursive: true });
	writeFileSync(join(outboxDir, "merge-verdict.json"), JSON.stringify({ v: 2, verdict: "approve", head: SHA, findings: [] }));
	await h.runtime.collect({ job: data, prepared: { outboxDir, findings: true }, completed: true });
	assert.deepEqual(h.steps.map((s) => s.step), ["check-review"]);
	assert.deepEqual([h.noted[0].verdict, h.noted[0].findings, h.noted[0].runId], ["approve", [], mergeReviewJobId(keyFor(GRANTED), SHA)], "its job is the head's, whichever kind");
	assert.deepEqual([keyed.get("gh-7")?.verdict, keyed.get(keyFor(GRANTED))?.verdict], ["approve", "approve"]);
});

// -- once per head under a grant, and a grant's review on every check (issue #1310, the review round's blockers) -------------

const GRANTED_LABEL = { ...LABEL, run: { ...LABEL.run, review: undefined, mergeGrant: { ...GRANT, from: ["label"], review: REVIEW } } };
const runOf = (jobId) => ({ ...labelJob, id: jobId });
const headKey = keyFor(GRANTED_LABEL);

test("under a grant a head is reviewed once whichever run asks: a later run of the same head takes its verdict and buys none", async () => {
	const keyed = new Map();
	const first = harness({ entries: [GRANTED_LABEL], keyed });
	const a = { ...gateSubjectOf(runOf("gh-7"), record({ jobId: "gh-7" })), head: SHA, pin: "push" };
	assert.deepEqual(await first.gate.check(a, 0), { outcome: "waiting", step: 0, review: "requested" });
	// Its review job settles: under its run, and, since it ran, under the head too (merge-review.mjs `settle`).
	const job = reviewHarness({ entries: [GRANTED_LABEL], keyed });
	const data = (await job.runtime.resolve({ kind: "merge-review", mergeReview: first.reviews[0] })).data;
	const outboxDir = join(job.dir, "outbox-head");
	mkdirSync(outboxDir, { recursive: true });
	writeFileSync(join(outboxDir, "merge-verdict.json"), JSON.stringify({ v: 2, verdict: "approve", head: SHA, findings: [] }));
	await job.runtime.collect({ job: data, prepared: { outboxDir, findings: true }, completed: true });
	assert.deepEqual([keyed.get("gh-7")?.verdict, keyed.get(headKey)?.verdict], ["approve", "approve"]);
	assert.equal(reviewJobIdOf(reviewReferenceOf({ mergeReview: first.reviews[0] })), mergeReviewJobId(headKey, SHA), "the job is the head's, so two runs asking at once make one");
	// A follow-up that pushed nothing, a relabel, a force-push back: another run of the same head.
	const later = harness({ entries: [GRANTED_LABEL], keyed });
	const b = { ...gateSubjectOf(runOf("gh-8"), record({ jobId: "gh-8" })), head: SHA, pin: "push" };
	assert.deepEqual(await later.gate.check(b, 0), { outcome: "would-merge", reason: null });
	assert.equal(later.reviews.length, 0, "no second review of the head");
	assert.equal(later.recorded.at(-1).decision.facts.review, "approve");
	// A run whose ask was the other's job decides at its deadline, with the head's verdict and no timed-out note.
	const waited = harness({ entries: [GRANTED_LABEL], keyed });
	assert.equal(first.queued.find((q) => q.step === "check-deadline").subject.reviewKey, headKey, "the deadline knows the review it waits for");
	assert.deepEqual(await waited.gate.reviewDeadline({ ...gateSubjectOf(runOf("gh-9"), record({ jobId: "gh-9" })), head: SHA, reviewStep: 0, reviewPr: 5, reviewKey: headKey }), { outcome: "would-merge", reason: null });
	assert.deepEqual([keyed.get("gh-9")?.verdict, waited.noted.length], ["approve", 0]);
});

/** A store whose writes keep their order, to say which came first. */
class Written extends Map {
	order = [];
	set(key, value) { this.order.push(key); return super.set(key, value); }
}

/**
 * The gate's looks and the review jobs on one store, through the real look and settle: a job id already queued adds nothing, as
 * BullMQ's does, and a job picked up is resolved (a refusal spends nothing), run (paid) and settled with its verdict.
 */
function reviewWorld(entries = [GRANTED_LABEL]) {
	const keyed = new Written();
	const gate = harness({ entries, keyed });
	const jobs = new Map();
	const world = { keyed, gate, jobs, paid: 0, stopped: false, ownOptions: false };
	const runtime = () => reviewHarness({ entries, keyed, stopped: () => world.stopped, ownOptions: async () => world.ownOptions, triggersPath: gate.triggersPath });
	const queue = () => { for (const reference of gate.reviews) { const id = reviewJobIdOf(reviewReferenceOf({ mergeReview: reference })); if (!jobs.has(id)) jobs.set(id, { reference, ran: false }); } };
	world.look = async (id) => { const out = await gate.gate.check({ ...gateSubjectOf(runOf(id), record({ jobId: id })), head: SHA, pin: "push" }, 0); queue(); return out; };
	world.deadline = async (id) => gate.gate.reviewDeadline(gate.queued.findLast((q) => q.step === "check-deadline" && q.subject.runId === id).subject);
	world.waiting = () => [...jobs].filter(([, j]) => !j.ran).map(([id]) => id);
	/** `verdict` approve or reject, or `killed` for a run that ended before it completed and wrote none. */
	world.pickup = async (id, verdict = "approve") => {
		const job = jobs.get(id);
		job.ran = true;
		const r = runtime();
		const resolved = await r.runtime.resolve({ kind: "merge-review", mergeReview: job.reference });
		if (resolved.data === undefined) return resolved.result.reason;
		world.paid += 1;
		const outboxDir = join(r.dir, `outbox-${world.paid}`);
		mkdirSync(outboxDir, { recursive: true });
		if (verdict !== "killed") writeFileSync(join(outboxDir, "merge-verdict.json"), JSON.stringify({ v: 2, verdict, head: SHA, findings: [] }));
		await r.runtime.collect({ job: resolved.data, prepared: { outboxDir, findings: true }, completed: verdict !== "killed" });
		return `paid ${verdict}`;
	};
	return world;
}
const missedJob = (n, key = headKey) => mergeReviewJobId(`${key}:missed:${n}`, SHA);

test("a head whose grant review never ran is asked again by the next run, under the job of that miss, the mark written first", async () => {
	// Each way a review never reviews the head: refused at pickup (the grant changed, the stop, a task's own options), never
	// settled (its deadline), or killed before it completed: its run decides with no review, and the head is marked, not reviewed.
	const ways = [
		["grant-changed", (w) => { writeFileSync(w.gate.triggersPath, fileOf([{ ...GRANTED_LABEL, run: { ...GRANTED_LABEL.run, mergeGrant: { ...GRANT, from: ["label"] } } }])); }, (w) => w.pickup(w.waiting()[0])],
		["stopped", (w) => { w.stopped = true; }, (w) => w.pickup(w.waiting()[0])],
		["refused", (w) => { w.ownOptions = true; }, (w) => w.pickup(w.waiting()[0])],
		["timed-out", () => {}, (w) => w.deadline("gh-7")],
		["not-completed", () => {}, (w) => w.pickup(w.waiting()[0], "killed")],
	];
	for (const [reason, set, miss] of ways) {
		const w = reviewWorld();
		await w.look("gh-7");
		const first = w.waiting()[0];
		assert.equal(first, mergeReviewJobId(headKey, SHA));
		set(w);
		await miss(w);
		writeFileSync(w.gate.triggersPath, fileOf([GRANTED_LABEL]));
		Object.assign(w, { stopped: false, ownOptions: false });
		assert.equal(w.keyed.get("gh-7")?.reason, reason);
		assert.equal(w.keyed.has(headKey), false, `${reason}: a review that never ran reviews no head`);
		assert.deepEqual([w.keyed.get(reviewMissedKey(headKey))?.reason, w.keyed.get(reviewMissedKey(headKey))?.n], [reason, 1]);
		assert.ok(w.keyed.order.indexOf(reviewMissedKey(headKey)) < w.keyed.order.indexOf("gh-7"), `${reason}: the mark before the run's result`);
		// The head's job is kept, so a later run asks under the job of this miss, and that one runs.
		assert.deepEqual(await w.look("gh-8"), { outcome: "waiting", step: 0, review: "requested" }, reason);
		assert.deepEqual(w.waiting(), reason === "timed-out" ? [first, missedJob(1)] : [missedJob(1)], `${reason}: the job of this miss, not the head's kept one`);
		assert.equal(await w.pickup(missedJob(1)), "paid approve");
		assert.deepEqual([w.keyed.get("gh-8")?.verdict, w.keyed.get(headKey)?.verdict], ["approve", "approve"], `${reason}: the head is reviewed at last`);
	}
	// An automation's own review: the same, and its first run's deadline leaves the head unreviewed.
	const keyed = new Map();
	const first = harness({ keyed });
	const stage = (id) => ({ ...gateSubjectOf(runOf(id), record({ jobId: id })), stage: true, head: SHA, checksSeen: "test" });
	await first.gate.check(stage("gh-7"), 1);
	await first.gate.reviewDeadline(first.queued.find((q) => q.step === "check-deadline").subject);
	assert.equal(keyed.has(keyFor(LABEL)), false);
	const later = harness({ keyed });
	await later.gate.check(stage("gh-8"), 1);
	assert.equal(reviewJobIdOf(reviewReferenceOf({ mergeReview: later.reviews[0] })), missedJob(1, keyFor(LABEL)));
});

test("after a miss, every run that asks shares one job, a miss of that job moves the mark on, and a job the head no longer needs buys nothing", async () => {
	const w = reviewWorld();
	await w.look("gh-7");
	w.stopped = true;
	assert.equal(await w.pickup(w.waiting()[0]), "merge-review-not-needed");
	w.stopped = false;
	// A relabel's run and a follow-up's run that pushed nothing both look at the head before either review is picked up: one job.
	await w.look("gh-relabel");
	await w.look("gh-follow-up");
	assert.deepEqual(w.waiting(), [missedJob(1)]);
	// That job is refused too: the mark moves on, never stuck at the first miss, and the next run asks under the second.
	w.stopped = true;
	await w.pickup(missedJob(1));
	w.stopped = false;
	assert.equal(w.keyed.get(reviewMissedKey(headKey))?.n, 2);
	// The run whose ask was that job's too reaches its deadline: an older miss, which moves nothing.
	await w.deadline("gh-follow-up");
	assert.equal(w.keyed.get(reviewMissedKey(headKey))?.n, 2, "a miss of a job asked under an older mark moves nothing");
	await w.look("gh-9");
	assert.deepEqual(w.waiting(), [missedJob(2)]);
	assert.equal(await w.pickup(missedJob(2), "reject"), "paid reject");
	assert.equal(w.paid, 1, "one paid review of the head");
	// Two jobs of one head in line at once: the head's own, which carries the run that asked first, and a miss's, after another
	// run that shared the head's job reached its deadline first (a deadline step retried late). The first to run reviews the head;
	// the other buys nothing, and its run takes the head's verdict now and looks again.
	const v = reviewWorld();
	await v.look("gh-7");
	await v.look("gh-8");
	await v.deadline("gh-8");
	await v.look("gh-9");
	assert.deepEqual(v.waiting(), [mergeReviewJobId(headKey, SHA), missedJob(1)]);
	assert.equal(await v.pickup(mergeReviewJobId(headKey, SHA), "reject"), "paid reject");
	const steps = [];
	const late = reviewHarness({ entries: [GRANTED_LABEL], keyed: v.keyed, triggersPath: v.gate.triggersPath });
	v.jobs.get(missedJob(1)).ran = true;
	assert.equal((await late.runtime.resolve({ kind: "merge-review", mergeReview: v.jobs.get(missedJob(1)).reference })).result.reason, "merge-review-not-needed");
	steps.push(...late.steps.map((x) => [x.step, x.subject.runId]));
	assert.deepEqual([v.paid, v.keyed.get("gh-9")?.verdict, steps, late.noted.length], [1, "reject", [["check-review", "gh-9"]], 0]);
	// A run that asked after a miss reaches its deadline before that miss's job is picked up: the job carries that run, which
	// decided, so it will buy nothing, and the deadline moves the mark on, or every later run would wait for a job that never runs.
	const d = reviewWorld();
	await d.look("gh-7");
	d.stopped = true;
	await d.pickup(d.waiting()[0]);
	d.stopped = false;
	await d.look("gh-8");
	await d.deadline("gh-8");
	assert.equal(d.keyed.get(reviewMissedKey(headKey))?.n, 2);
	await d.look("gh-9");
	assert.deepEqual(d.waiting(), [missedJob(1), missedJob(2)]);
	assert.deepEqual([await d.pickup(missedJob(1)), await d.pickup(missedJob(2))], ["merge-review-not-needed", "paid approve"]);
	assert.equal(d.keyed.get(headKey)?.verdict, "approve");
	// The same after a review that was killed before it completed: a miss once, never the head's review for its 35 days.
	const k = reviewWorld();
	await k.look("gh-7");
	assert.equal(await k.pickup(k.waiting()[0], "killed"), "paid killed");
	await k.look("gh-8");
	assert.equal(await k.pickup(missedJob(1)), "paid approve");
	assert.deepEqual([k.paid, k.keyed.get(headKey)?.verdict, k.keyed.get("gh-7")?.reason], [2, "approve", "not-completed"]);
});

test("a head's verdict is taken only for the same review: another automation's lenient approval of the branch is no strict review's", async () => {
	// Two automations on one issue share its branch pi/issue-12: X has its own lenient review, Y a grant with a strict one.
	const X = { ...LABEL, run: { ...LABEL.run, review: { flow: "lenient-review", maxCostUsd: "0.05" } } };
	const Y = { on: { type: "label", any: ["pi:docs"] }, run: { ...LABEL.run, review: undefined, mergeGrant: { ...GRANT, from: ["label"], review: { flow: "strict-review", maxCostUsd: "1.00" } } } };
	const keyed = new Map();
	// X's run left the head; its own review ran there and approved, through the real settle.
	const xRun = harness({ entries: [X, Y], keyed });
	await xRun.gate.check({ ...gateSubjectOf(labelJob, record()), stage: true, head: SHA, checksSeen: "test" }, 1);
	const xJob = reviewHarness({ entries: [X, Y], keyed });
	const data = (await xJob.runtime.resolve({ kind: "merge-review", mergeReview: xRun.reviews[0] })).data;
	assert.equal(data.flow, "lenient-review");
	const outboxDir = join(xJob.dir, "outbox-x");
	mkdirSync(outboxDir, { recursive: true });
	writeFileSync(join(outboxDir, "merge-verdict.json"), JSON.stringify({ v: 2, verdict: "approve", head: SHA, findings: [] }));
	await xJob.runtime.collect({ job: data, prepared: { outboxDir, findings: true }, completed: true });
	assert.equal(keyed.get(keyFor(X))?.verdict, "approve");
	// Y's run on the same issue pushed nothing: its grant's look at the same head asks for its own strict review.
	const yJob = { ...labelJob, id: "gh-9", data: { ...labelJob.data, trigger: { ...labelJob.data.trigger, matched: { index: 1, type: "label", label: "pi:docs" } } } };
	const yRun = harness({ entries: [X, Y], keyed });
	assert.deepEqual(await yRun.gate.check({ ...gateSubjectOf(yJob, record({ jobId: "gh-9" })), head: SHA, pin: "push" }, 0), { outcome: "waiting", step: 0, review: "requested" });
	assert.equal(yRun.reviews.length, 1, "the grant's own review is asked");
	assert.notEqual(keyFor(Y), keyFor(X));
	assert.equal(yRun.reviews[0].subject.reviewKey, keyFor(Y));
	assert.notEqual(reviewJobIdOf(reviewReferenceOf({ mergeReview: yRun.reviews[0] })), reviewJobIdOf(reviewReferenceOf({ mergeReview: xRun.reviews[0] })), "and its job is not X's");
	// The same skill on another model is another review; the same skill and model on another automation is the same one.
	assert.notEqual(keyFor({ ...X, run: { ...X.run, model: "other-model" } }), keyFor(X));
	assert.notEqual(keyFor({ ...X, run: { ...X.run, thinkingLevel: "high" } }), keyFor(X));
	assert.notEqual(keyFor({ ...X, run: { ...X.run, maxTurns: 60 } }), keyFor(X), "nor one with other turns");
	assert.equal(keyFor({ ...X, on: { type: "label", any: ["pi:other"] }, run: { ...X.run, flow: "tidy" } }), keyFor(X));
	// A review changed between the ask and the pickup is not bought under the key that names the old one.
	const changed = reviewHarness({ entries: [X, { ...Y, run: { ...Y.run, mergeGrant: { ...Y.run.mergeGrant, review: { flow: "lenient-review", maxCostUsd: "1.00" } } } }], keyed });
	assert.equal((await changed.runtime.resolve({ kind: "merge-review", mergeReview: yRun.reviews[0] })).result.reason, "merge-review-grant-changed");
	assert.equal(keyed.get("gh-9")?.reason, "grant-changed");
	assert.equal(keyed.has(keyFor(Y)), false);
});

test("a shadow grant with a review asks it on every check of the head, so a failed check the branch does not require buys none", async () => {
	const GRANTED = { ...LABEL, run: { ...LABEL.run, review: undefined, mergeGrant: { ...GRANT, from: ["label"], review: REVIEW } } };
	const subject = { ...gateSubjectOf(labelJob, record()), head: SHA, pin: "push" };
	// The ruleset requires "test", which passed; "lint", which it does not require, failed or still runs.
	for (const [every, outcome] of [["failed", { outcome: "left", reason: "checks-failed" }], ["pending", { outcome: "waiting", step: 0 }]]) {
		const h = harness({ entries: [GRANTED], reads: { checksStateOf: async ({ required }) => (required === null ? { state: every, names: ["test", "lint"] } : { state: "passed", names: ["test"] }) } });
		assert.deepEqual(await h.gate.check(subject, 0), outcome, every);
		assert.equal(h.reviews.length, 0, `${every}: no review of a red or running build`);
	}
	// A grant with no review in shadow still decides on what the branch requires, as before.
	const plain = harness({ entries: [{ ...GRANTED, run: { ...GRANTED.run, mergeGrant: { ...GRANT, from: ["label"] } } }], reads: { checksStateOf: async ({ required }) => (required === null ? { state: "failed", names: ["lint"] } : { state: "passed", names: ["test"] }) } });
	assert.deepEqual(await plain.gate.check(subject, 0), { outcome: "would-merge", reason: null });
});

test("an automation's own review is not paid for a task a person gave an option of its own, nor one whose options are not known", async () => {
	for (const own of [async () => true, async () => null, async () => { throw new Error("down"); }]) {
		const h = reviewHarness({ ownOptions: own });
		const got = await h.runtime.resolve(stageRef());
		assert.equal(got.result.reason, "merge-review-not-needed");
		assert.equal(h.stored.review.reason, "refused");
	}
	const ok = reviewHarness({ ownOptions: async () => false });
	assert.equal((await ok.runtime.resolve(stageRef())).data.flow, "review");
});

test("issue #1568: a review of a task with a finish line is given it, judges by it, and hands on what holds and what is beside it", async () => {
	const lines = ["A key gets 60 exports a minute", "The answer says when to try again"];
	const list = { lines, digest: "d".repeat(64), found: [{ key: "old", line: "Seen before.", issue: "github:acme/api#141" }] };
	const prepare = async (capabilities, finish = list) => {
		const h = reviewHarness({ finishOn: async (item) => { h.asked.push(item); return finish; } });
		h.asked = [];
		const data = (await h.runtime.resolve(stageRef())).data;
		const jobDir = join(h.dir, "job");
		mkdirSync(jobDir, { recursive: true });
		const prepared = await h.runtime.prepare(data, { jobDir, capabilities });
		const read = (name) => readFileSync(join(jobDir, name), "utf8");
		return { h, data, prepared, input: JSON.parse(read("merge-review.json")), event: JSON.parse(read("event.json")), prompt: read("prompt.md") };
	};
	const ALL = ["mergeReview", REVIEW_FINDINGS_CAPABILITY, REVIEW_FINISH_CAPABILITY];
	const got = await prepare(ALL);
	assert.deepEqual(got.input, { version: 3, head: SHA, lines: 2 });
	assert.deepEqual([got.event.doneMeans, got.event.found], [lines, list.found]);
	assert.match(got.prompt, /each of the 2 lines in \/job\/event\.json under `doneMeans` is true\. Judge the change against them and nothing else/);
	assert.match(got.prompt, /reported one such finding already/);
	for (const line of [...lines, "Seen before."]) assert.equal(got.prompt.includes(line), false, "the prompt holds nobody's words");
	assert.deepEqual(got.prepared.finish, { lines: 2, digest: list.digest });
	// An older image, and a task without a list, review as they did.
	for (const [capabilities, finish, version] of [[ALL.slice(0, 2), list, 2], [["mergeReview"], list, 1], [ALL, { lines: [], digest: null, found: [] }, 2]]) {
		const old = await prepare(capabilities, finish);
		assert.deepEqual([old.input, old.event.doneMeans, old.prepared.finish], [{ version, head: SHA }, undefined, undefined]);
		assert.match(old.prompt, /`approve` only when the change does what its task asked/);
	}
	const collect = async (verdict, finish = { lines: 2, digest: list.digest }) => {
		const h = reviewHarness();
		const data = (await h.runtime.resolve(stageRef())).data;
		const outboxDir = join(h.dir, "outbox");
		mkdirSync(outboxDir, { recursive: true });
		writeFileSync(join(outboxDir, "merge-verdict.json"), JSON.stringify({ head: SHA, ...verdict }));
		return { ...h, got: await h.runtime.collect({ job: data, prepared: { outboxDir, findings: true, ...(finish ? { finish } : {}) }, completed: true }) };
	};
	const late = { key: "late", line: "It does not say when; hunter2hunter2.", holds: "2" };
	const beside = { key: "expired", line: "Expired keys count too.", holds: "outside" };
	const rejected = await collect({ v: 3, verdict: "reject", findings: [late, beside] });
	assert.deepEqual(rejected.got, { verdict: "reject", findings: 1 });
	assert.deepEqual(rejected.noted[0].findings, [{ key: "late", line: "It does not say when; [redacted]." }], "what goes to the follow-up is what holds");
	assert.deepEqual(rejected.noted[0].judged, { digest: list.digest, holds: { late: "2" }, outside: [{ key: "expired", line: "Expired keys count too." }] });
	assert.deepEqual(rejected.order, ["noted", ["judged", "reject", 1, mergeReviewJobId(keyFor(LABEL), SHA)]], "what follows comes last, and a forge that is down takes nothing back");
	const approved = await collect({ v: 3, verdict: "approve", findings: [beside] });
	assert.deepEqual([approved.got, approved.noted[0].findings, approved.noted[0].judged.outside.length], [{ verdict: "approve", findings: 0 }, [], 1]);
	// What its tool would never write is no verdict: a verdict its findings do not carry, a line the list has not, a version nobody asked for.
	for (const [verdict, finish] of [[{ v: 3, verdict: "reject", findings: [beside] }], [{ v: 3, verdict: "approve", findings: [late] }], [{ v: 3, verdict: "reject", findings: [{ ...late, holds: "3" }] }], [{ v: 3, verdict: "reject", findings: [{ key: "late", line: "x" }] }], [{ v: 2, verdict: "approve", findings: [] }], [{ v: 3, verdict: "approve", findings: [] }, null]]) {
		const h = await collect(verdict, finish);
		assert.deepEqual([h.got.verdict, h.noted[0].reason, h.noted[0].judged, h.order], [null, "no-verdict", undefined, ["noted"]], JSON.stringify(verdict));
	}
});

test("issue #1573: a review that may say a test is missing: the pipeline's goes back to pi with the rest, a person's is asked for once nothing does", async () => {
	const prepare = async (capabilities, lines = []) => {
		const h = reviewHarness({ finishOn: async () => ({ lines, digest: null, found: [] }) });
		const data = (await h.runtime.resolve(stageRef())).data;
		const jobDir = join(h.dir, "job");
		mkdirSync(jobDir, { recursive: true });
		const prepared = await h.runtime.prepare(data, { jobDir, capabilities });
		return { prepared, input: JSON.parse(readFileSync(join(jobDir, "merge-review.json"), "utf8")), prompt: readFileSync(join(jobDir, "prompt.md"), "utf8") };
	};
	const ALL = ["mergeReview", REVIEW_FINDINGS_CAPABILITY, REVIEW_FINISH_CAPABILITY, REVIEW_TESTS_CAPABILITY];
	const WORD = /say in that finding's `test` whether the `pipeline` can run it or only a `person` can/;
	for (const [capabilities, lines, input] of [[ALL, [], { version: 4, head: SHA, lines: 0 }], [ALL, ["It exports"], { version: 4, head: SHA, lines: 1 }], [ALL.slice(0, 3), ["It exports"], { version: 3, head: SHA, lines: 1 }], [["mergeReview", REVIEW_TESTS_CAPABILITY], [], { version: 1, head: SHA }]]) {
		const got = await prepare(capabilities, lines);
		assert.deepEqual([got.input, got.prepared.tests, WORD.test(got.prompt)], [input, input.version === 4, input.version === 4], JSON.stringify(capabilities));
	}
	const collect = async (verdict, { tests = true, finish = null, onYours } = {}) => {
		const asked = [];
		const h = reviewHarness({ onYours: async (seen) => { asked.push(seen); return onYours === undefined ? true : onYours(); } });
		const data = (await h.runtime.resolve(stageRef())).data;
		const outboxDir = join(h.dir, "outbox");
		mkdirSync(outboxDir, { recursive: true });
		writeFileSync(join(outboxDir, "merge-verdict.json"), JSON.stringify({ v: 4, head: SHA, ...verdict }));
		const got = await h.runtime.collect({ job: data, prepared: { outboxDir, findings: true, tests, ...(finish ? { finish } : {}) }, completed: true });
		return { ...h, asked, got, note: h.noted[0] };
	};
	const bug = { key: "late", line: "It does not say when." };
	const pipe = { key: "no-unit", line: "No test covers the empty list.", test: "pipeline" };
	const hand = { key: "button", line: "Press the button; hunter2hunter2.", test: "person" };
	const both = await collect({ verdict: "reject", findings: [bug, pipe, hand] });
	assert.deepEqual(both.got, { verdict: "reject", findings: 2 });
	assert.deepEqual(both.note.findings, [bug, { key: "no-unit", line: pipe.line }], "what goes back to pi");
	assert.deepEqual(both.note.tests, { missing: ["no-unit"], yours: [{ key: "button", line: "Press the button; [redacted]." }], asked: false });
	assert.equal(both.asked.length, 0, "pi's round comes first, and what it pushes is what the person tries");
	const mine = await collect({ verdict: "reject", findings: [hand] });
	assert.deepEqual([mine.got, mine.note.findings, mine.note.tests.asked], [{ verdict: "reject", findings: 0 }, [], true]);
	assert.deepEqual([mine.asked[0].yours, mine.asked[0].pullRequest, mine.asked[0].runId], [[{ key: "button", line: "Press the button; [redacted]." }], 5, mine.note.runId]);
	for (const onYours of [() => false, () => { throw new Error("no"); }]) assert.equal((await collect({ verdict: "reject", findings: [hand] }, { onYours })).note.tests.asked, false, "a To do that does not stand is not said to");
	const plain = await collect({ verdict: "approve", findings: [bug] });
	assert.deepEqual([plain.got, plain.note.tests], [{ verdict: "approve", findings: 1 }, undefined]);
	const listed = await collect({ verdict: "reject", findings: [{ ...hand, holds: "2" }, { ...pipe, holds: "1" }, { key: "beside", line: "Else.", holds: "outside" }] }, { finish: { lines: 2, digest: "d".repeat(64) } });
	assert.deepEqual([listed.note.findings.map((f) => f.key), listed.note.judged.holds, listed.note.judged.outside.length], [["no-unit"], { button: "2", "no-unit": "1" }, 1], "both leave their line open");
	// What its tool would never write is no verdict.
	for (const [verdict, options] of [
		[{ verdict: "approve", findings: [hand] }], [{ verdict: "approve", findings: [pipe] }], [{ verdict: "reject", findings: [{ ...bug, test: "nobody" }] }],
		[{ verdict: "reject", findings: [{ ...hand, holds: "outside" }, { ...bug, holds: "1" }] }, { finish: { lines: 1, digest: null } }], [{ verdict: "reject", findings: [hand] }, { tests: false }],
		[{ v: 2, verdict: "reject", findings: [bug] }], [{ v: 3, verdict: "reject", findings: [{ ...bug, holds: "1" }] }, { finish: { lines: 1, digest: null } }],
	]) assert.deepEqual((await collect(verdict, options)).got, { verdict: null }, JSON.stringify(verdict));
});

test("the worker hands the review its own redactor, so a line of a finding loses this host's secrets", () => {
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const block = start.slice(start.indexOf("mergeReview = makeMergeReview({"), start.indexOf("});", start.indexOf("mergeReview = makeMergeReview({")));
	assert.match(block, /\n\t\tonReview: reviewNote,\n\t\tredact: publishRedactor\(secretValuesIn\(env\)\),\n/);
});


test("each word the worker asks a review by is one the image of this release declares and proves", () => {
	const read = (path) => readFileSync(new URL(`../../image/${path}`, import.meta.url), "utf8");
	const declared = /LABEL dev\.pi-dispatch\.capabilities="([^"]+)"/.exec(read("Dockerfile"))[1].split(",");
	for (const word of [REVIEW_FINDINGS_CAPABILITY, REVIEW_FINISH_CAPABILITY, REVIEW_TESTS_CAPABILITY]) {
		assert.ok(declared.includes(word), word);
		assert.ok(read("verify-image.sh").includes(`\t\t\t${word})\n`), `${word} has a proof`);
	}
});

test("a review of an automation's own is asked for what a run pushed before it asked something, which merges nothing", async () => {
	const h = harness();
	await h.gate.afterRun({ job: labelJob, record: record({ reason: "awaiting-input" }) });
	assert.equal(h.queued[0].subject.clean, true, "a grant's look says run-waits there (merge-waits.test.mjs)");
});

test("which runs are reviews: pi-dispatch's own, a skill an automation names for its review, and the skill `review`; never a repair or a word in a title (#1884)", () => {
	const flows = reviewFlowsOf([{ on: {}, run: { flow: "fix", review: { flow: "look-again" } } }, { on: {}, run: { flow: "fix", review: { flow: "outranked" }, mergeGrant: { review: { flow: "grant-look" } } } }, { on: {}, run: { flow: "fix" } }, null]);
	assert.deepEqual([...flows].sort(), ["grant-look", "look-again", "review"]);
	for (const run of [{ kind: "merge-review" }, { purpose: "merge-review", kind: "github", flow: "fix" }, { flow: "review" }, { flow: "look-again" }, { flow: "grant-look" }]) assert.equal(isReviewRun(run, flows), true, JSON.stringify(run));
	for (const run of [{ flow: "fix" }, { flow: "fix", title: "review the exports", trigger: { text: "review this" } }, { flow: "code-review" }, { flow: "fix", repairOf: "gh-v1" }, { flow: ["review"] }, {}, null, undefined]) assert.equal(isReviewRun(run, flows), false, JSON.stringify(run));
	assert.deepEqual([isReviewRun({ flow: "review" }), isReviewRun({ flow: "look-again" })], [true, false], "with no triggers file read, the skill `review` alone");
	for (const none of [null, undefined, {}, "x"]) assert.deepEqual([...reviewFlowsOf(none)], ["review"]);
});
