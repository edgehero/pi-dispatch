import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { gateSubjectOf, makeMergeGate, MERGE_GATE_RECHECK_MS, MERGE_REVIEW_DEADLINE_MS, stageEntryOf } from "../src/merge-gate.mjs";
import { makeMergeReview, mergeReviewJobId, reviewJobIdOf, reviewReferenceOf, reviewStoreKeyOf } from "../src/merge-review.mjs";
import { REVIEW_CHECKS_WAIT_MINUTES, REVIEW_FINDINGS_CAPABILITY, reviewCapOf, reviewFindingsOf, reviewOfEntry, reviewSignature, stageReviewKey, validateReview } from "../src/review-stage.mjs";
import { entriesAsWritten, parseTriggers, parseTriggersDocument } from "../src/triggers.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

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
			record: async (r) => (recorded.push(r), true), agreement: async () => {},
			// `keyed`: a Map of key to verdict, the store's own SET NX by key; else one slot every key reads.
			reviewOf: async (key) => (keyed === null ? stored.review : keyed.get(key) ?? null),
			setReview: async ({ runId, review: r }) => (keyed === null ? (stored.review === null ? ((stored.review = { ...r, key: runId }), true) : false) : keyed.has(runId) ? false : (keyed.set(runId, r), true)),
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
	assert.deepEqual(await h.gate.afterRun({ job: labelJob, record: record() }), { queued: true, pin: "push" });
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
	assert.deepEqual([asked.head, asked.base, asked.pullRequest, asked.subject.stage, asked.subject.reviewKey, asked.subject.reviewPr], [SHA, BASE, 5, true, stageReviewKey("github", "acme/web", SHA), 5]);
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
	await ends(harness({ reads: { findJobPullRequest: async () => ({ number: 5, head: "e".repeat(40), base: "main", authorId: 42, draft: false }) } }), "head-moved");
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

test("a stage's deadline stores no verdict once, notes it on the item, and never asks again", async () => {
	const key = stageReviewKey("github", "acme/web", SHA);
	const subject = { ...gateSubjectOf(labelJob, record()), stage: true, head: SHA, reviewKey: key, reviewPr: 5, reviewStep: 1 };
	const h = harness();
	assert.deepEqual(await h.gate.reviewDeadline(subject), { outcome: null });
	assert.deepEqual([h.stored.review.key, h.stored.review.verdict, h.stored.review.reason], [key, null, "timed-out"]);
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

function reviewHarness({ entries = [LABEL], review = null, keyed = null, ownOptions = undefined } = {}) {
	const dir = tempDir("pi-review-job-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, fileOf(entries));
	const stored = { review };
	const steps = [];
	const noted = [];
	const runtime = makeMergeReview({
		triggersPath,
		store: {
			reviewOf: async (key) => (keyed === null ? stored.review : keyed.get(key) ?? null),
			setReview: async ({ runId, review: r }) => (keyed === null ? (stored.review === null ? ((stored.review = { ...r, key: runId }), true) : false) : keyed.has(runId) ? false : (keyed.set(runId, r), true)),
		},
		...(ownOptions !== undefined && { ownOptions }),
		enqueueStep: async (step, subject) => steps.push({ step, subject }),
		mint: async () => "token",
		onReview: (note) => noted.push(note),
		redact: (text) => text.replaceAll("hunter2hunter2", "[redacted]"),
		git: async () => "",
		askpass: () => ({ dir: join(dir, "askpass"), path: join(dir, "askpass", "x") }),
		materialize: async () => ({ written: [] }),
		now: () => 1_000,
	});
	return { runtime, stored, steps, noted, dir };
}

const stageRef = () => {
	const subject = { ...gateSubjectOf(labelJob, record()), stage: true, head: SHA, reviewKey: stageReviewKey("github", "acme/web", SHA), reviewStep: 1 };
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
	forged.mergeReview.subject.reviewKey = stageReviewKey("github", "acme/web", "e".repeat(40));
	assert.equal(reviewReferenceOf(forged), null);
	assert.equal(reviewStoreKeyOf(reviewReferenceOf(stageRef())), stageReviewKey("github", "acme/web", SHA));
	assert.equal(reviewJobIdOf(reviewReferenceOf(stageRef())), mergeReviewJobId(stageReviewKey("github", "acme/web", SHA), SHA));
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
	assert.deepEqual([note.verdict, note.head, note.pullRequest, note.runId, note.subject.stage], ["reject", SHA, 5, mergeReviewJobId(stageReviewKey("github", "acme/web", SHA), SHA), true]);
	assert.deepEqual(note.findings, [{ key: "no-test", line: "No test covers it; the key [redacted] leaked." }]);
	assert.equal(rejected.steps.length, 0, "an automation's own review queues no gate look");
	assert.equal(rejected.stored.review.key, stageReviewKey("github", "acme/web", SHA));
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
	const h = reviewHarness({ entries: [GRANTED] });
	const subject = { ...gateSubjectOf(labelJob, record()), head: SHA, reviewStep: 0 };
	const ref = { kind: "merge-review", mergeReview: { subject, head: SHA, base: BASE, pullRequest: 5 } };
	const data = (await h.runtime.resolve(ref)).data;
	const outboxDir = join(h.dir, "outbox-grant");
	mkdirSync(outboxDir, { recursive: true });
	writeFileSync(join(outboxDir, "merge-verdict.json"), JSON.stringify({ v: 2, verdict: "approve", head: SHA, findings: [] }));
	await h.runtime.collect({ job: data, prepared: { outboxDir, findings: true }, completed: true });
	assert.deepEqual(h.steps.map((s) => s.step), ["check-review"]);
	assert.deepEqual([h.noted[0].verdict, h.noted[0].findings, h.noted[0].runId], ["approve", [], mergeReviewJobId(stageReviewKey("github", "acme/web", SHA), SHA)], "its job is the head's, whichever kind");
	assert.equal(h.stored.review.key, "gh-7");
});

// -- once per head under a grant, and a grant's review on every check (issue #1310, the review round's blockers) -------------

const GRANTED_LABEL = { ...LABEL, run: { ...LABEL.run, review: undefined, mergeGrant: { ...GRANT, from: ["label"], review: REVIEW } } };
const runOf = (jobId) => ({ ...labelJob, id: jobId });
const headKey = stageReviewKey("github", "acme/web", SHA);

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
	assert.deepEqual(await waited.gate.reviewDeadline({ ...gateSubjectOf(runOf("gh-9"), record({ jobId: "gh-9" })), head: SHA, reviewStep: 0, reviewPr: 5 }), { outcome: "would-merge", reason: null });
	assert.deepEqual([keyed.get("gh-9")?.verdict, waited.noted.length], ["approve", 0]);
});

test("a grant's review that never ran stays its run's, and one that never settled says so for its head too", async () => {
	const keyed = new Map();
	const job = reviewHarness({ entries: [{ ...GRANTED_LABEL, run: { ...GRANTED_LABEL.run, mergeGrant: { ...GRANT, from: ["label"] } } }], keyed });
	const ref = { kind: "merge-review", mergeReview: { subject: { ...gateSubjectOf(labelJob, record()), head: SHA, reviewStep: 0 }, head: SHA, base: BASE, pullRequest: 5 } };
	await job.runtime.resolve(ref);
	assert.equal(keyed.get("gh-7")?.reason, "grant-changed");
	assert.equal(keyed.has(headKey), false, "a review that did not run reviews no head");
	const lost = new Map();
	const h = harness({ entries: [GRANTED_LABEL], keyed: lost });
	await h.gate.reviewDeadline({ ...gateSubjectOf(labelJob, record()), head: SHA, reviewStep: 0, reviewPr: 5 });
	assert.deepEqual([lost.get("gh-7")?.reason, lost.get(headKey)?.reason], ["timed-out", "timed-out"]);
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

test("the worker hands the review its own redactor, so a line of a finding loses this host's secrets", () => {
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const block = start.slice(start.indexOf("mergeReview = makeMergeReview({"), start.indexOf("});", start.indexOf("mergeReview = makeMergeReview({")));
	assert.match(block, /\n\t\tonReview: reviewNote,\n\t\tredact: publishRedactor\(secretValuesIn\(env\)\),\n/);
});

