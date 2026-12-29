import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { instantOf, newOutcome } from "../src/outcome-record.mjs";
import { OUTCOME_SCRIPTS } from "../src/outcome-store.mjs";
import { OUTCOME_PARTIALS, computeOutcomes, outcomeCostOf, outcomeTriggerOf, outcomes30dOf, outcomesByWeek, readOutcomes } from "../src/outcomes.mjs";
import { READ_SCRIPT } from "../src/run-mirror.mjs";
import { TOUCH_SCRIPTS } from "../src/touch-state.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 20, 12);
const W = "acme/web";
const A = "acme/api";
const head = (n) => String(n).padStart(40, "a").replace(/[^0-9a-f]/g, "a");
const day = (d, h = 10) => NOW - d * DAY - 12 * HOUR + h * HOUR;

/*
 * 20 runs on 12 pull requests over two hosts: `alpha` keeps its records in this host's files, `beta` in the run mirror.
 *
 *   pull request   runs (billed dollars)                 ended as                              hours open to merge
 *   web #1         r1 0.40, its review 0.05              merged at r1's head, stable           2
 *   web #2         r2 0.30, r3 0.20                      merged at r3's head, stable; touched  6
 *   web #3         r4 0.50, r5 0.10 (pushed nothing)     merged at r4's head, reverted         4
 *   web #4         r6 0.25                               merged by the grant, checks failed    1
 *   web #5         r7 0.70                               closed
 *   web #6         r8 0.08                               open
 *   web #7         r9 0.60                               merged after another push, watching; touched   10
 *   api #1         r10 0.12, r11 0.13                    merged at r11's head, stable          24
 *   api #2         r12 0 billed, 0.90 on a subscription  merged at r12's head, not known after 3
 *   api #3         r13 0.09                              closed
 *   api #4         r14 0.11                              merged at r14's head, stable          5
 *   api #5         r15 0.06, r16 0.04                    open
 *   none           r17, r18 completed and changed nothing; r19 failed, r20 stopped by policy, nothing pushed
 *
 * By hand: 12 opened, 8 merged, 2 closed, 2 open. Merge share 8 / 10. First pass web 1, 3, 4 and api 2, 4: 5 / 8. Hours in
 * order 1 2 3 4 5 6 10 24: the median is 4.5. Billed on the merged ones 0.45 + 0.50 + 0.60 + 0.25 + 0.60 + 0.25 + 0 + 0.11
 * = 2.76, over 8 = 0.345; on subscriptions 0.90 / 8 = 0.1125. No touch: 8 less web 2 and web 7 = 6. Completed with no change:
 * r5 and r18 by `fix`, r17 by `triage`.
 */
const run = (n, forge, repo, over = {}) => ({ n, forge, repo, host: n % 2 ? "alpha" : "beta", usd: 0, flow: "fix", model: "opus", project: repo === W ? "shop" : "back", outcome: "completed", at: day(20 - n), ...over });
const RUNS = [
	run(1, "github", W, { usd: 0.4, pr: 1, delivery: "merged", hours: 2, after: "stable" }),
	run(2, "github", W, { usd: 0.3, pr: 2, delivery: "moved", hours: 6, after: "stable", opened: day(18) }),
	run(3, "github", W, { usd: 0.2, pr: 2, delivery: "merged", hours: 6, after: "stable", opened: day(18), flow: "answer" }),
	run(4, "github", W, { usd: 0.5, pr: 3, delivery: "merged", hours: 4, after: "reverted", opened: day(16) }),
	run(5, "github", W, { usd: 0.1, pr: 3, delivery: "merged", hours: 4, after: "reverted", opened: day(16), change: "none", firstPass: null, headOf: 4 }),
	run(6, "github", W, { usd: 0.25, pr: 4, delivery: "merged", hours: 1, after: "checks-failed", by: "grant", cron: "nightly" }),
	run(7, "github", W, { usd: 0.7, pr: 5, delivery: "closed" }),
	run(8, "github", W, { usd: 0.08, pr: 6, delivery: "open", model: "haiku" }),
	run(9, "github", W, { usd: 0.6, pr: 7, delivery: "moved", hours: 10, after: "watching", model: "haiku", at: day(4), opened: day(4) }),
	run(10, "forgejo", A, { usd: 0.12, pr: 1, delivery: "moved", hours: 24, after: "stable", opened: day(10) }),
	run(11, "forgejo", A, { usd: 0.13, pr: 1, delivery: "merged", hours: 24, after: "stable", opened: day(10) }),
	run(12, "forgejo", A, { usd: 0.9, notional: 0.9, pr: 2, delivery: "merged", hours: 3, after: "unknown" }),
	run(13, "forgejo", A, { usd: 0.09, pr: 3, delivery: "closed" }),
	run(14, "forgejo", A, { usd: 0.11, pr: 4, delivery: "merged", hours: 5, after: "stable" }),
	run(15, "forgejo", A, { usd: 0.06, pr: 5, delivery: "open", opened: day(5) }),
	run(16, "forgejo", A, { usd: 0.04, pr: 5, delivery: "open", opened: day(5) }),
	run(17, "github", W, { usd: 0.02, change: "none", delivery: "none", flow: "triage" }),
	run(18, "forgejo", A, { usd: 0.03, change: "none", delivery: "none" }),
	run(19, "github", W, { usd: 0.01, change: "none", delivery: "none", outcome: "failed", at: day(1, 8) }),
	run(20, "github", W, { usd: 0.01, change: "none", delivery: "none", outcome: "policy", at: day(1, 9) }),
];
const idOf = (r) => (r.cron ? `repeat:${r.cron}:${r.at - 60_000}` : `run-${r.n}`);
const recordOf = (r) => ({
	jobId: idOf(r), kind: r.forge, target: r.cron ? r.repo : `${r.repo}#${100 + r.n}`, flow: r.flow, outcome: r.outcome, reason: null, exitCode: 0, provider: "anthropic", model: r.model, project: r.project, host: r.host,
	triggerIndex: r.cron ? null : r.n % 2, triggerType: r.cron ? null : "label", jobCreatedAt: new Date(r.at - 12 * 60_000).toISOString(), startedAt: new Date(r.at - 10 * 60_000).toISOString(), endedAt: new Date(r.at).toISOString(),
	// A host with a dollar window settled its runs; the other has only what its meter counted.
	tokens: { cost: r.usd, ...(r.notional ? { costNotional: r.notional } : {}) }, ...(r.host === "alpha" ? { dollars: { reservedMicros: 0, settledMicros: Math.round((r.usd - (r.notional ?? 0)) * 1e6) } } : {}),
});
const REVIEW = { jobId: "merge-review-1", kind: null, purpose: "merge-review", target: `${W}#1`, outcome: "completed", exitCode: 0, host: "beta", tokens: { cost: 0.05 }, startedAt: new Date(day(19, 11)).toISOString(), endedAt: new Date(day(19, 11)).toISOString() };
const RECORDS = [...RUNS.map(recordOf), REVIEW];
const outcomeOf = (r) => {
	const opened = r.opened ?? r.at - 5 * 60_000;
	const isMerged = r.delivery === "merged" || r.delivery === "moved";
	const at = instantOf(Math.min(NOW, r.at + DAY));
	return {
		...newOutcome({ runId: idOf(r), kind: r.forge, repo: r.repo, branch: r.cron ? "schedule" : "issue", endedAt: r.at, head: head(r.headOf ?? r.n), requests: 5 }),
		change: r.change ?? "pushed", pullRequest: r.pr ?? null, openedAt: r.pr ? instantOf(opened) : null, delivery: r.delivery,
		...(isMerged ? { mergedAt: instantOf(opened + r.hours * HOUR), mergeSeenAt: instantOf(Math.min(NOW, r.at + DAY)), mergeCommit: head(900 + r.pr), mergedBy: r.by ?? "other", firstPass: r.firstPass === undefined ? r.delivery === "merged" : r.firstPass, after: r.after } : {}),
		looks: [{ step: "look-0", at: instantOf(r.at), read: true }, { step: "delivery-1d", at, read: true }],
	};
};
const OUTCOMES = RUNS.map(outcomeOf);
const EVENTS = [{ v: 1, id: "1".repeat(64), type: "touch", runId: "run-2", cause: "question-answer", at: day(18, 11) }, { v: 1, id: "2".repeat(64), type: "touch", runId: "run-9", cause: "rerun", at: day(4, 11) }];
const covered = { fromMs: NOW - 60 * DAY, touchFromMs: NOW - 60 * DAY };
const report = (over = {}) => computeOutcomes({ outcomes: OUTCOMES, records: RECORDS, events: EVENTS, nowMs: NOW, coverage: covered, ...over });
const HAND = {
	runs: 20, completed: 18, noChange: 3, unread: 0, pullRequests: 12, merged: 8, closedUnmerged: 2, open: 2, mergeShare: 0.8, firstPass: 5, firstPassUnknown: 0, firstPassShare: 0.625, timeToMergeMs: 4.5 * HOUR, timeToMergeUnknown: 0,
	mergedBilledMicros: 2_760_000, costPerMergedMicros: 345_000, notionalPerMergedMicros: 112_500, costUnknown: 0, costInDoubt: 0, mergedNoTouch: 6, touchUnknown: 0, reverted: 1, checksFailed: 1, stable: 4, watching: 1, afterUnknown: 1, partial: false, reasons: [],
};

test("#1308 every number of the table reconciles with the hand count over 20 runs, 12 pull requests and two hosts", () => {
	const got = report();
	assert.deepEqual(got.totals, HAND);
	assert.deepEqual(got.coverage, { requestedFromMs: NOW - 30 * DAY, fromMs: NOW - 30 * DAY, toMs: NOW, partial: false, reasons: [], unfollowed: 0, unfollowedFromMs: null, elsewhere: [] });
	assert.equal(new Set(RECORDS.map((r) => r.host)).size, 2);
	assert.deepEqual(outcomes30dOf(got.totals, got.coverage), { pullRequests: 12, merged: 8, closedUnmerged: 2, open: 2, firstPass: 5, reverted: 1, noChange: 3, mergedNoTouch: 6, costPerMergedMicros: 345_000, complete: true });
});

test("#1308 split by project, repository, trigger, flow, model and forge, and the same numbers asked for one at a time", () => {
	const { groups } = report();
	const by = (name, pick) => Object.fromEntries(groups[name].map((g) => [g.key, pick(g)]));
	assert.deepEqual(by("flow", (g) => [g.runs, g.noChange]), { fix: [18, 2], answer: [1, 0], triage: [1, 1] });
	assert.deepEqual(by("repository", (g) => [g.pullRequests, g.merged, g.closedUnmerged, g.open, g.costPerMergedMicros]), { "github:acme/web": [7, 5, 1, 1, 480_000], "forgejo:acme/api": [5, 3, 1, 1, 120_000] });
	assert.deepEqual(by("project", (g) => g.pullRequests), { shop: 7, back: 5 });
	assert.deepEqual(by("trigger", (g) => g.runs), { "rule:0": 9, "rule:1": 10, "cron:nightly": 1 });
	assert.deepEqual(by("model", (g) => [g.merged, g.open]), { "anthropic/opus": [7, 1], "anthropic/haiku": [1, 1] });
	assert.deepEqual(by("forge", (g) => [g.runs, g.pullRequests, g.merged]), { github: [12, 7, 5], forgejo: [8, 5, 3] });
	const answer = groups.flow.find((g) => g.key === "answer");
	assert.deepEqual([answer.merged, answer.firstPass, answer.costPerMergedMicros, answer.mergedNoTouch], [1, 0, 500_000, 0], "a pull request is judged by all of its runs, whichever one the split shows");
	for (const [name, key] of [["project", "shop"], ["repository", "forgejo:acme/api"], ["trigger", "cron:nightly"], ["flow", "triage"], ["model", "anthropic/haiku"], ["forge", "forgejo"]]) {
		const { key: _key, recorded, ...numbers } = groups[name].find((g) => g.key === key);
		assert.equal(recorded, true);
		assert.deepEqual(report({ filters: { [name]: key } }).totals, numbers, `${name} ${key}`);
	}
	assert.equal(report({ filters: { project: "~" } }).totals.runs, 0);
});

test("#1308 a row says what became of its own run and what that run cost, and never what its pull request did", () => {
	const row = (n) => { const { checks, checksEditable, review, after, billedMicros, notionalMicros, forge } = report().rows.find((r) => r.runId === idOf(RUNS[n - 1])); return { checks, checksEditable, review, after, billedMicros, notionalMicros, forge }; };
	assert.deepEqual(row(2), { checks: null, checksEditable: null, review: null, after: "stable", billedMicros: 300_000, notionalMicros: 0, forge: "github" });
	assert.deepEqual(row(12), { checks: null, checksEditable: null, review: null, after: "unknown", billedMicros: 0, notionalMicros: 900_000, forge: "forgejo" });
	const lost = report({ records: RECORDS.filter((r) => r.jobId !== "run-7") }).rows.find((r) => r.runId === "run-7");
	assert.deepEqual([lost.billedMicros, lost.trigger, lost.forge], [null, null, "github"], "a run with no record cost nobody knows what");
});

test("#1308 a run that stopped to ask is neither completed nor without a change, and its row says why it stopped", () => {
	const plain = report();
	const quiet = OUTCOMES.find((o) => o.change === "none" && RECORDS.find((r) => r.jobId === o.runId)?.outcome === "completed");
	const asked = report({ records: RECORDS.map((r) => (r.jobId === quiet.runId ? { ...r, reason: "awaiting-input" } : r)) });
	assert.deepEqual([asked.totals.completed, asked.totals.noChange, asked.totals.runs], [plain.totals.completed - 1, plain.totals.noChange - 1, plain.totals.runs]);
	const row = (of) => of.rows.find((r) => r.runId === quiet.runId);
	assert.deepEqual([row(plain).reason, row(asked).reason], [null, "awaiting-input"]);
	assert.equal(row(plain).pending, false, "it was looked at once, and no look is left");
	const open = OUTCOMES.find((o) => o.change === "pushed");
	const early = { ...open, checks: null, delivery: null, pullRequest: null, mergedAt: null, mergeSeenAt: null, mergeCommit: null, mergedBy: null, firstPass: null, after: null, afterChecks: null, looks: [], endedAt: new Date(NOW - 60_000).toISOString() };
	assert.equal(report({ outcomes: OUTCOMES.map((o) => (o === open ? early : o)) }).rows.find((r) => r.runId === open.runId).pending, true);
});

test("#1308 a run on a forge nobody follows is counted beside the numbers and is in none of them", () => {
	const on = (jobId, kind, over = {}) => ({ ...recordOf(RUNS[18]), jobId, kind, target: `acme/infra${kind === "azure" ? "!" : "#"}9`, project: "back", ...over });
	const others = [on("gl-1", "gitlab"), on("gl-2", "gitlab", { project: "shop" }), on("az-1", "azure"), on("gl-old", "gitlab", { endedAt: new Date(NOW - 40 * DAY).toISOString() }), on("gl-never", "gitlab", { exitCode: null }), on("gl-draft", "gitlab", { purpose: "task-draft" })];
	const got = report({ records: [...RECORDS, ...others] });
	assert.deepEqual(got.totals, HAND, "no share, count or cost moves");
	assert.deepEqual(got.coverage.elsewhere, [{ forge: "gitlab", runs: 2 }, { forge: "azure", runs: 1 }]);
	assert.deepEqual(report({ records: [...RECORDS, ...others], filters: { project: "back" } }).coverage.elsewhere, [{ forge: "gitlab", runs: 1 }, { forge: "azure", runs: 1 }]);
	assert.deepEqual(report({ records: [...RECORDS, ...others], filters: { forge: "github" } }).coverage.elsewhere, []);
});

test("#1308 a reader with the triggers file names a run's trigger itself, in the split, the filter and what was not followed", () => {
	const triggerOf = (record) => (record.jobId === "run-3" ? null : outcomeTriggerOf(record));
	const got = report({ triggerOf, filters: { trigger: "rule:1" } });
	assert.deepEqual([got.totals.runs, got.rows.some((r) => r.runId === "run-3")], [9, false]);
	assert.equal(report({ triggerOf }).groups.trigger.find((g) => g.key === null).runs, 1);
	const outcomes = OUTCOMES.filter((o) => !["run-19", "run-3"].includes(o.runId));
	assert.equal(report({ outcomes, filters: { trigger: "rule:1" }, windowDays: 7 }).coverage.unfollowed, 1);
	assert.equal(report({ outcomes, filters: { trigger: "rule:1" }, windowDays: 7, triggerOf: () => null }).coverage.unfollowed, 0);
});

test("#1308 a count narrowed by what only a run record says is short where a record is gone, and by nothing else", () => {
	// Web #1's one run, by `fix` on `opus` in `shop`, and a run of the other project: both records gone, both outcomes kept.
	const records = RECORDS.filter((r) => !["run-1", "run-14"].includes(r.jobId));
	const missing = (over = {}) => report({ records, ...over });
	const says = (got) => [got.coverage.reasons.includes("run-records-missing"), got.totals.reasons.includes("run-records-missing"), got.totals.partial];
	for (const filters of [{ project: "shop" }, { project: "back" }, { project: "~" }, { trigger: "rule:1" }, { flow: "fix" }, { flow: "triage" }, { model: "anthropic/opus" }, { flow: "fix", forge: "forgejo" }, { project: "nobody" }]) {
		assert.deepEqual(says(missing({ filters })), [true, true, true], JSON.stringify(filters));
		assert.ok(!report({ filters }).coverage.reasons.includes("run-records-missing"), `${JSON.stringify(filters)}: every record is here`);
	}
	const shop = missing({ filters: { project: "shop" } }).totals;
	assert.deepEqual([shop.pullRequests, shop.merged, report({ filters: { project: "shop" } }).totals.merged], [6, 4, 5], "the one nobody can place is in neither number");
	// The outcome itself names the repository and the forge, so a run on another of them is not missing here.
	const one = RECORDS.filter((r) => r.jobId !== "run-1");
	for (const filters of [{ forge: "forgejo" }, { repository: `forgejo:${A}` }, { forge: "forgejo", project: "back" }, { repository: `forgejo:${A}`, flow: "fix" }]) assert.deepEqual(says(report({ records: one, filters })), [false, false, false], JSON.stringify(filters));
	// Nor is one that ended before the window.
	assert.deepEqual(says(report({ records: one, windowDays: 7, filters: { project: "shop" } })), [false, false, false]);
	// Each split by what a run record says has those runs in a row of their own, and every row of it may be short.
	const { groups, rows } = missing();
	for (const name of ["project", "trigger", "flow", "model"]) {
		assert.deepEqual(groups[name].filter((g) => g.recorded === false).map((g) => [g.key, g.runs, g.pullRequests, g.merged]), [[null, 2, 2, 2]], name);
		assert.ok(groups[name].every((g) => g.partial && g.reasons.includes("run-records-missing")), name);
	}
	for (const name of ["repository", "forge"]) assert.ok(groups[name].every((g) => g.recorded && g.key !== null), name);
	assert.ok(report().groups.trigger.every((g) => g.recorded));
	assert.deepEqual(rows.filter((r) => !r.recorded).map((r) => r.runId).sort(), ["run-1", "run-14"]);
});

test("#1308 a shorter window counts the runs that ended in it, and a pull request with every run it had", () => {
	const got = report({ windowDays: 7 });
	assert.deepEqual([got.totals.runs, got.totals.pullRequests, got.totals.merged, got.totals.open, got.totals.partial], [8, 3, 2, 1, false]);
	assert.deepEqual(got.pulls.map((p) => p.key).sort(), ["forgejo:acme/api!4", "forgejo:acme/api!5", "github:acme/web!7"]);
	const only = computeOutcomes({ outcomes: OUTCOMES.slice(1, 3), records: RECORDS, events: EVENTS, nowMs: day(17, 11), windowDays: 7, coverage: { fromMs: day(18, 0), touchFromMs: day(18, 0) } });
	assert.deepEqual([only.totals.costPerMergedMicros, only.totals.reasons], [500_000, ["window-cut"]]);
	assert.throws(() => report({ windowDays: 14 }), TypeError);
});

test("#1308 unknown is never zero and never a success: each gap leaves its number out, counts it, and makes the report partial", () => {
	const change = (n, over) => OUTCOMES.map((o, i) => (i === n - 1 ? { ...o, ...over } : o));
	const drop = (id) => RECORDS.filter((r) => r.jobId !== id);
	const lost = report({ records: drop("run-14") }).totals;
	assert.deepEqual([lost.costUnknown, lost.mergedBilledMicros, lost.costPerMergedMicros, lost.partial], [1, 2_650_000, Math.round(2_650_000 / 7), true]);
	assert.ok(lost.reasons.includes("run-records-missing") && lost.reasons.includes("costs-unknown"));
	const unpriced = report({ records: RECORDS.map((r) => (r.jobId === "run-14" ? { ...r, tokens: null } : r)) }).totals;
	assert.deepEqual([unpriced.costUnknown, unpriced.reasons], [1, ["costs-unknown"]]);
	const unread = report({ outcomes: change(14, { delivery: "unknown", pullRequest: null, openedAt: null, mergedAt: null, mergeCommit: null, mergedBy: null, firstPass: null, after: null }) }).totals;
	assert.deepEqual([unread.unread, unread.merged, unread.reasons.includes("outcomes-unread")], [1, 7, true]);
	const stale = report({ outcomes: change(8, { looks: [...OUTCOMES[7].looks, { step: "delivery-7d", at: instantOf(NOW), read: false }] }) }).totals;
	assert.deepEqual([stale.open, stale.reasons], [2, ["outcomes-unread"]], "an open one whose last look failed may have been merged since");
	const cut = report({ coverage: { fromMs: day(18, 9.99), touchFromMs: 0 } }).totals;
	assert.ok(cut.reasons.includes("window-cut"));
	const older = report({ outcomes: change(14, { openedAt: instantOf(NOW - 70 * DAY) }) }).totals;
	assert.deepEqual([older.firstPassUnknown, older.costUnknown, older.reasons.includes("pull-requests-cut")], [1, 1, true], "a pull request older than the records may have had runs nobody can see");
	const push = report({ outcomes: change(1, { change: "unknown", firstPass: null }) }).totals;
	assert.deepEqual([push.firstPass, push.firstPassUnknown, push.firstPassShare], [4, 1, 4 / 7]);
	const touch = report({ coverage: { ...covered, touchFromMs: NOW - 10 * DAY } }).totals;
	// The index reaches back 10 days: r11, r12 and r14 of api 1, 2 and 4, but api 1's first run (r10) began before it. So api 2
	// and api 4 are known to have none, and web 1, 3, 4 and api 1 are not known; web 2 and web 7 are touched whatever it covers.
	assert.deepEqual([touch.mergedNoTouch, touch.touchUnknown, touch.reasons], [2, 4, ["touches-unknown"]]);
	const none = computeOutcomes({ outcomes: OUTCOMES.slice(16, 18), records: RECORDS.slice(16, 18), nowMs: NOW, coverage: covered }).totals;
	assert.deepEqual([none.mergeShare, none.firstPassShare, none.timeToMergeMs, none.costPerMergedMicros, none.partial], [null, null, null, null, false], "no decided pull request has no share");
	for (const totals of [lost, unread, stale, cut, older, touch]) for (const reason of totals.reasons) assert.ok(OUTCOME_PARTIALS.includes(reason), reason);
});

test("#1308 a run nobody followed is said, and one that never started, lost its attempt or judged another's is not one", () => {
	const missing = report({ outcomes: OUTCOMES.filter((o) => o.runId !== "run-17") });
	assert.deepEqual([missing.coverage.unfollowed, missing.totals.reasons], [1, ["runs-not-followed"]]);
	assert.equal(report({ outcomes: OUTCOMES.filter((o) => o.runId !== "run-17"), filters: { project: "back" } }).coverage.unfollowed, 0);
	const more = (over) => report({ records: [...RECORDS, { ...recordOf(RUNS[0]), jobId: "other", ...over }] }).coverage.unfollowed;
	assert.equal(more({}), 1);
	for (const over of [{ exitCode: null }, { reason: "recovery-enqueued" }, { purpose: "council" }, { kind: "local" }, { kind: "gitlab" }, { endedAt: new Date(NOW - 60_000).toISOString() }]) assert.equal(more(over), 0, JSON.stringify(over));
});

test("#1308 what a run cost: its settled dollars, else its meter's less what a subscription paid, else not known; a lost attempt counts", () => {
	assert.deepEqual(outcomeCostOf({ dollars: { settledMicros: 5 }, tokens: { cost: 1, costNotional: 0.5 } }), { billed: 5, notional: 500_000 });
	assert.deepEqual(outcomeCostOf({ tokens: { cost: 1, costNotional: 0.25 } }), { billed: 750_000, notional: 250_000 });
	assert.deepEqual(outcomeCostOf({ tokens: {} }), { billed: null, notional: 0 });
	assert.deepEqual(outcomeCostOf({ dollars: { settledMicros: 5 }, tokens: { cost: 1, costNotional: "x" } }), { billed: null, notional: 0 }, "a count nobody can read settled at the floor, which is no cost");
	const lost = { ...recordOf(RUNS[13]), reason: "recovery-enqueued", tokens: { cost: 1 }, dollars: undefined };
	const ended = { ...recordOf(RUNS[13]), jobId: "run-14.r1", recoveryOf: "run-14" };
	const got = report({ records: [...RECORDS.filter((r) => r.jobId !== "run-14"), lost, ended], outcomes: OUTCOMES.map((o) => (o.runId === "run-14" ? { ...o, runId: "run-14.r1" } : o)) });
	assert.equal(got.pulls.find((p) => p.key === "forgejo:acme/api!4").billedMicros, 1_110_000);
	assert.equal(outcomeTriggerOf({ jobId: "repeat:nightly:1700000000000.r1", recoveryOf: "repeat:nightly:1700000000000" }), "cron:nightly");
	const twin = report({ outcomes: [...OUTCOMES, { ...outcomeOf(RUNS[0]), runId: "twin", repo: `forgejo:${W}`, kind: "forgejo" }], records: [...RECORDS, { ...recordOf(RUNS[0]), jobId: "twin", kind: "forgejo" }] });
	assert.equal(twin.pulls.find((p) => p.key === "github:acme/web!1").billedMicros, null, "a review that may be of either forge's pull request is nobody's to add");
});

test("#1606 a run on the credit a plan comes with was paid nothing, and what it took is said beside that for the pull request and for each merged one", () => {
	const onCredit = (record, settledMicros) => ({ ...record, dollars: null, planCredit: { login: "claude-a", start: NOW - DAY, end: NOW + DAY, reservedMicros: 5_000_000, settledMicros, basis: "metered" } });
	// r4 (0.50) of web #3 ran on the credit in place of a key: 0.50 less billed over the 8 merged, and 0.50 of the credit.
	const got = report({ records: RECORDS.map((r) => (r.jobId === "run-4" ? onCredit(r, 500_000) : r)) });
	const pull = got.pulls.find((p) => p.key === "github:acme/web!3");
	assert.deepEqual([pull.billedMicros, pull.creditMicros, pull.notionalMicros], [100_000, 500_000, 0]);
	assert.deepEqual(got.totals, { ...HAND, mergedBilledMicros: 2_260_000, costPerMergedMicros: 282_500, creditPerMergedMicros: 62_500 });
	const row = got.rows.find((r) => r.runId === "run-4");
	assert.deepEqual([row.billedMicros, row.creditMicros], [0, 500_000]);
	assert.equal(JSON.stringify(report()).includes("credit"), false, "and nothing is said of one where none paid");
});

test("#1308 a cost that may be too low is not known and says so: a retry under one id, a cut mirror, and a run nobody followed before the window", () => {
	// A retry and a pickup after a stall replace the record: its tokens and its settled dollars are the last attempt's alone.
	const earlier = [{ host: "alpha", startedAt: new Date(day(6, 8)).toISOString(), endedAt: new Date(day(6, 9)).toISOString(), memMiB: null, cpuCenti: null }];
	for (const over of [{ earlier }, { stalledRepick: true }]) {
		for (const dollars of [undefined, { settledMicros: 110_000 }]) assert.equal(outcomeCostOf({ tokens: { cost: 0.11 }, dollars, ...over }).billed, null, JSON.stringify(over));
		const got = report({ records: RECORDS.map((r) => (r.jobId === "run-14" ? { ...r, ...over } : r)) }).totals;
		assert.deepEqual([got.costUnknown, got.mergedBilledMicros, got.partial, got.reasons], [1, 2_650_000, true, ["costs-unknown"]]);
	}
	assert.equal(outcomeCostOf({ tokens: { cost: 0.11 }, earlier: [], stalledRepick: false }).billed, 110_000);
	// Another host's runs are in the mirror alone: where it starts later than what is shown, one of theirs may be missing.
	const cut = (fromMs, over = {}) => report({ coverage: { ...covered, mirrorFromMs: fromMs }, ...over }).totals.reasons;
	assert.deepEqual(cut(NOW - 5 * DAY), ["run-history-partial"]);
	assert.deepEqual(cut(NOW - 31 * DAY), []);
	assert.deepEqual(cut(NOW - 6 * DAY, { windowDays: 7 }), ["run-history-partial"]);
	const long = OUTCOMES.map((o) => (o.runId === "run-14" ? { ...o, openedAt: instantOf(NOW - 20 * DAY) } : o));
	assert.deepEqual([cut(NOW - 10 * DAY, { windowDays: 7 }), cut(NOW - 10 * DAY, { windowDays: 7, outcomes: long })], [[], ["run-history-partial"]], "a pull request it shows was opened before it starts");
	// A run nobody followed is not on the pull request it may have worked on, whenever that was opened.
	const lost = { ...recordOf(RUNS[13]), jobId: "lost", tokens: { cost: 5 }, dollars: undefined, flow: "answer", endedAt: new Date(NOW - 9 * DAY).toISOString() };
	const week = (over, record = {}) => report({ windowDays: 7, records: [...RECORDS, { ...lost, ...record }], ...over });
	const got = week({ outcomes: long });
	assert.deepEqual([got.coverage.unfollowed, got.coverage.unfollowedFromMs, got.totals.reasons], [1, NOW - 9 * DAY, ["runs-not-followed", "costs-unknown"]]);
	assert.deepEqual([got.totals.costUnknown, got.pulls.find((p) => p.key === "forgejo:acme/api!4").billedMicros], [1, null], "it was on the item this pull request's own run was on");
	assert.deepEqual(week({ outcomes: long, filters: { flow: "fix" } }).totals.reasons, ["runs-not-followed", "costs-unknown"], "whichever split shows the pull request");
	assert.deepEqual(week({}).totals.reasons, ["runs-not-followed", "costs-unknown"], "also where it ended before that pull request was opened: it was on the same item");
	assert.deepEqual(week({}, { target: `${A}#200` }).totals.reasons, [], "on another item, it ended before every pull request shown was opened");
	assert.deepEqual(week({ outcomes: long }, { target: `${W}#3` }).totals.reasons, [], "another repository's");
});

test("#1313 a run nobody followed takes the cost of the pull request it worked on, and only of that one; where it cannot be told, the cost is in doubt", () => {
	// api #4 is of run 14, on item 114, and was merged five hours after it was opened.
	const opened = day(6) - 5 * 60_000;
	const missed = (over, start = opened + HOUR) => ({ ...recordOf(RUNS[13]), jobId: "missed", startedAt: instantOf(start), jobCreatedAt: instantOf(start), endedAt: instantOf(start + 20 * 60_000), ...over });
	const api4 = (records, outcomes = OUTCOMES) => { const p = report({ records, outcomes }).pulls.find((x) => x.key === "forgejo:acme/api!4"); return [p.billedMicros, p.costInDoubt]; };
	const beside = (...args) => api4([...RECORDS, missed(...args)]);
	assert.deepEqual(api4(RECORDS), [110_000, false]);
	assert.deepEqual(beside({}), [null, false], "on the item its own run was on");
	assert.deepEqual(beside({ target: `${A}#4` }), [null, false], "on the pull request itself");
	assert.deepEqual(beside({ target: `${A}#200` }), [110_000, false], "on another item, so on another branch");
	assert.deepEqual(beside({ target: `${W}#114` }), [110_000, false], "another repository");
	assert.deepEqual(beside({ kind: "github" }), [110_000, false], "another forge");
	assert.deepEqual(beside({}, opened + 6 * HOUR), [110_000, false], "it started after the merge");
	assert.deepEqual(beside({}, opened - HOUR), [null, false], "it ended before the pull request was there, on the item it is for: its push is in it");
	assert.ok(report({ records: [...RECORDS, missed({}, opened - 40 * DAY)] }).coverage.reasons.includes("runs-not-followed"), "and the report says that a run was not followed, however long before");
	assert.deepEqual(beside({ target: `${A}#200` }, opened - HOUR), [110_000, false], "on another item before it was there");
	assert.deepEqual(beside({ target: A }), [110_000, true], "its record names no item");
	assert.equal(report({ records: [...RECORDS, missed({ target: A })] }).totals.costInDoubt, 1, "and the numbers count how many of their costs are in doubt");
	assert.deepEqual(beside({ jobId: "repeat:weekly:1700000000000", target: A }), [110_000, false], "another schedule has a branch of its own");
	// None of its own runs ran when it was opened, and this one did: it may have been the one that opened it.
	const later = RECORDS.map((r) => (r.jobId === "run-14" ? { ...r, startedAt: instantOf(opened + HOUR), jobCreatedAt: instantOf(opened + HOUR), endedAt: instantOf(opened + 2 * HOUR) } : r));
	assert.deepEqual(api4([...later, missed({ target: `${A}#200` }, opened - 60_000)]), [110_000, true]);
	assert.deepEqual(api4([...RECORDS, missed({ target: `${A}#200` }, opened - 60_000)]), [110_000, false], "its own run opened it");
	// A schedule's pull request, and a run of the same schedule that nobody followed.
	const cron = RUNS[5], of = (id) => ({ ...recordOf(cron), jobId: `repeat:${id}:${cron.at + HOUR}`, startedAt: instantOf(cron.at + 60_000), endedAt: instantOf(cron.at + 30 * 60_000) });
	const web4 = (id) => report({ records: [...RECORDS, of(id)] }).pulls.find((x) => x.key === "github:acme/web!4").billedMicros;
	assert.deepEqual([web4("nightly"), web4("weekly")], [null, 250_000]);
	const sooner = { ...of("nightly"), startedAt: instantOf(cron.at - 5 * DAY), endedAt: instantOf(cron.at - 5 * DAY + 60_000) };
	assert.equal(report({ records: [...RECORDS, sooner] }).pulls.find((x) => x.key === "github:acme/web!4").billedMicros, 250_000, "a schedule's run of days before was a task of its own");
});

/** Valkey as the three stores read it: one host's runs in the mirror, the outcomes and the touches. */
function storesOf({ outcomes = OUTCOMES, mirrored = RECORDS.filter((r) => r.host === "beta"), since = NOW - 60 * DAY, touches = EVENTS, down = null, mirrorSince = NOW - 60 * DAY } = {}) {
	const bodies = new Map([...mirrored.map((r) => [`runs:rec:${r.jobId}`, r]), ...outcomes.map((o) => [`outcome:run:${o.runId}`, o]), ...touches.map((e) => [`touch:event:${e.id}`, e])]);
	return {
		async eval(script) {
			if (script === OUTCOME_SCRIPTS.READ) { if (down === "outcomes") throw new Error("down"); return [since === null ? [] : ["since", String(since)], 1, outcomes.flatMap((o) => [o.runId, String(Date.parse(o.endedAt))])]; }
			if (script === TOUCH_SCRIPTS.READ) return [["since", String(NOW - 60 * DAY)], touches.map((e) => e.id), 0, 1];
			if (script === READ_SCRIPT) return [mirrored.length, String(NOW - 60 * DAY), null, String(mirrorSince), 1, mirrored.flatMap((r) => [r.jobId, String(Date.parse(r.endedAt))])];
			throw new Error("unexpected script");
		},
		async mget(...keys) { return keys.map((k) => (bodies.has(k) ? JSON.stringify(bodies.get(k)) : null)); },
	};
}
function alphaFiles(records = RECORDS.filter((r) => r.host === "alpha")) {
	const dir = join(tempDir("outcomes-read-"), "logs");
	mkdirSync(dir);
	for (const r of records) writeFileSync(join(dir, `${r.jobId.replaceAll(":", "_")}.json`), JSON.stringify(r));
	return dir;
}

test("#1308 read from the stores: this host's files and the other host's mirror give the same hand count", async () => {
	const read = (over = {}, stores = {}) => readOutcomes({ redis: storesOf(stores), logsDir: alphaFiles(), localHost: "alpha", retentionDays: 60, now: () => NOW, ...over });
	const got = await read();
	assert.equal(got.state, "ready");
	assert.deepEqual(got.totals, HAND);
	const cut = await read({ windowDays: 90 });
	assert.deepEqual([cut.coverage.fromMs, cut.totals.reasons], [NOW - 60 * DAY, ["window-cut"]], "a window longer than the history");
	assert.equal((await read({}, { since: null, outcomes: [] })).state, "not-started");
	const down = await read({}, { down: "outcomes" });
	assert.deepEqual([down.state, down.totals.partial, down.totals.mergeShare], ["unavailable", true, null]);
	// Each machine has its own setting: one that is off still shows what the others followed, and is off only where nothing is kept.
	const here = await read({ enabled: false });
	assert.deepEqual([here.state, here.followedHere, here.totals], ["ready", false, HAND]);
	assert.equal(got.followedHere, true);
	for (const stores of [{ since: null, outcomes: [] }, { outcomes: [] }]) assert.equal((await read({ enabled: false }, stores)).state, "off");
	assert.equal((await read({ enabled: false }, { down: "outcomes" })).state, "unavailable", "what did not answer is not off");
	assert.equal((await read({ redis: null })).state, "unavailable");
	const big = alphaFiles();
	writeFileSync(join(big, "big.json"), JSON.stringify({ ...recordOf(RUNS[0]), jobId: "big", pad: "x".repeat(300 * 1024) }));
	assert.deepEqual((await read({ logsDir: big })).totals.reasons, ["run-history-partial"], "a record too large to read may be a run of a pull request shown");
	assert.deepEqual((await read({}, { mirrorSince: NOW - 5 * DAY })).totals.reasons, ["run-history-partial"], "this host's files reach back further than the other host's mirror");
	// One host alone, its mirror younger than its files: every run is in the files, so nothing is missing.
	const mine = RECORDS.map((r) => ({ ...r, host: "alpha" }));
	const late = { mirrored: mine.filter((r) => Date.parse(r.endedAt) > NOW - 10 * DAY), mirrorSince: NOW - 10 * DAY };
	for (const localHost of ["alpha", null]) assert.deepEqual((await read({ logsDir: alphaFiles(mine), localHost }, late)).totals, HAND, `this host is ${localHost}`);
	const second = { ...late, mirrored: [...late.mirrored, { ...REVIEW, jobId: "other", host: "beta", target: `${W}#99`, endedAt: new Date(NOW - DAY).toISOString() }] };
	assert.deepEqual((await read({ logsDir: alphaFiles(mine) }, second)).totals.reasons, ["run-history-partial"], "another host is named, and its older runs are in no source");
	const alone = await readOutcomes({ redis: storesOf({ mirrored: [] }), logsDir: alphaFiles(), localHost: "alpha", retentionDays: 60, now: () => NOW });
	assert.deepEqual([alone.totals.pullRequests, alone.totals.reasons.includes("run-records-missing")], [12, true], "the other host's outcomes are there; what its runs cost is not");
});

test("#1713 by week: read from the stores where it is asked for, over 90 days whatever window is open, and in no other report", async () => {
	const read = (over = {}) => readOutcomes({ redis: storesOf(), logsDir: alphaFiles(), localHost: "alpha", retentionDays: 60, now: () => NOW, ...over });
	const want = outcomesByWeek(report({ windowDays: 90 }));
	for (const windowDays of [7, 90]) assert.deepEqual((await read({ windowDays, weeks: true })).weeks.weeks.map((w) => w.merged), want.weeks.map((w) => w.merged), `${windowDays} days open`);
	assert.equal("weeks" in (await read()), false, "a reader that did not ask pays for no second count");
});

test("#1713 by week: a merged pull request stands in the week it was merged in, once, and the weeks add up to the hand count", () => {
	const got = outcomesByWeek(report({ windowDays: 90 }));
	// The records reach back 60 days, so all eight weeks are whole.
	assert.equal(got.weeks.length, 8);
	assert.equal(got.weeks.at(-1).toMs, NOW);
	assert.ok(got.weeks.every((w, i) => w.toMs - w.fromMs === 7 * DAY && (i === 0 || w.fromMs === got.weeks[i - 1].toMs)));
	const sum = (key) => got.weeks.reduce((n, w) => n + (w[key] ?? 0), 0);
	assert.deepEqual([sum("merged"), sum("firstPass"), sum("firstPassKnown"), sum("noTouch"), sum("touchKnown"), sum("billedMicros"), sum("priced"), got.undated], [8, 5, 8, 6, 8, HAND.mergedBilledMicros, 8, 0]);
	// By hand: api #1 was opened on day 10 and merged a day later; web #7 on day 4; api #2 on day 8 and api #4 on day 6.
	assert.deepEqual(got.weeks.slice(-3).map((w) => w.merged), [4, 2, 2]);
	assert.ok(got.weeks.slice(0, 5).every((w) => w.merged === 0 && w.billedMicros === null), "a week with no merge has no cost, never $0.00");
});

test("#1713 by week: a week the records do not reach is left out, not drawn low; what is not known is counted beside its number", () => {
	const cut = outcomesByWeek(report({ windowDays: 90, coverage: { fromMs: NOW - 15 * DAY, touchFromMs: NOW - 6 * DAY } }));
	assert.equal(cut.weeks.length, 2, "15 days hold two whole weeks");
	assert.ok(cut.weeks[0].touchKnown < cut.weeks[0].merged, "a touch before the index began is not known");
	assert.equal(outcomesByWeek(report({ windowDays: 7 })).weeks.length, 1, "a report of 7 days has one week");
	const none = outcomesByWeek(report({ windowDays: 90, coverage: { fromMs: NOW } }));
	assert.deepEqual(none.weeks, []);
	const undated = OUTCOMES.map((o) => (o.pullRequest === 4 && o.repo === `github:${W}`.toLowerCase() ? { ...o, mergedAt: null } : o));
	const got = outcomesByWeek(report({ windowDays: 90, outcomes: undated }));
	assert.equal(got.undated + got.weeks.reduce((n, w) => n + w.merged, 0), 8);
	assert.throws(() => outcomesByWeek(report(), { weeks: 0 }), /whole number/);
});
