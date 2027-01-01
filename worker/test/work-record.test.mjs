import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { MERGE_GATE_KEPT_MS } from "../src/merge-gate-store.mjs";
import { WORK_KEPT_MS } from "../src/retention.mjs";
import { WORK_CAUSES, WORK_RUNS_KEPT, attemptKeyOf, causeOf, workDueKey, workDueMember, workFactsKey, emptyWorkRecord, foldWorkRuns, makeWorkRecorder, makeWorkStore, makeWorkTitleNote, mergeWorkRun, WORK_TITLE_MAX, workAliasKey, workItemOf, workMergerKey, workRecordKey, workRecordOf, workRunOf, workTitleKey, workTitleOf } from "../src/work-record.mjs";
import { publishRedactor } from "../src/doctor-results.mjs";

const AT = Date.parse("2026-12-12T10:00:00.000Z");
const ISSUE = { type: "issue", number: 12 };

function forgeJob(over = {}) {
	return { id: "gh-d-1", data: { kind: "github", repo: "Acme/Web", target: ISSUE, flow: "fix", trigger: { matched: { type: "label", index: 0 } }, ...over } };
}
function runRecord(over = {}) {
	return { flow: "fix", outcome: "completed", reason: "ok", attempt: 1, triggerIndex: 0, endedAt: "2026-12-12T10:07:30.000Z", dollars: { settledMicros: 420000 }, ...over };
}

test("issue #1309: an item's reference is forge first and folded to lower case, so one item is one record however a webhook spells its repository", () => {
	assert.equal(workItemOf("github", "Acme/Web", ISSUE), "github:acme/web#12");
	assert.equal(workItemOf("gitlab", "Group/Project", { type: "pull_request", number: 7 }), "gitlab:group/project!7");
	assert.equal(workItemOf("github", "acme/web", { type: "pull_request", number: 7 }), "github:acme/web#7");
	for (const [kind, repo, target] of [["local", "acme/web", ISSUE], ["github", "", ISSUE], ["github", "acme/web", null], ["github", "acme/web", { type: "issue", number: 0 }], ["github", "acme/web", { type: "commit", number: 3 }], ["github", "acme web", ISSUE], ["github", "acme/web#1", ISSUE]]) {
		assert.equal(workItemOf(kind, repo, target), null, `${kind} ${repo} ${JSON.stringify(target)}`);
	}
});

test("issue #1309: a run's cause comes from the job's closed fields, an answer's before the trigger type its continuation keeps", () => {
	const cases = [
		[{ trigger: { matched: { type: "label" } } }, "start"],
		[{ trigger: { matched: { type: "issue" } } }, "start"],
		[{ trigger: { matched: { type: "pull_request" } } }, "start"],
		[{ trigger: { matched: { type: "comment" } } }, "comment"],
		[{ trigger: { matched: { type: "label" } }, questionContinuation: { id: "q" } }, "answer"],
		[{ trigger: { matched: { type: "comment" } }, questionAnswer: { id: "q" } }, "answer"],
		[{ trigger: { matched: { type: "comment" } }, approvalRequestId: "r-1" }, "answer"],
		// Its deadline declined it, so nobody answered; a later request of the run that went on is a person's again, whatever it carries on.
		[{ trigger: { matched: { type: "label" }, deliveryId: "expiry-r-1" }, approvalRequestId: "r-1" }, "expiry"],
		[{ trigger: { matched: { type: "label" }, deliveryId: "expiry-r-1" }, followUp: {}, approvalRequestId: "r-1" }, "expiry"],
		[{ trigger: { matched: { type: "comment" }, deliveryId: "expiry-r-1" }, approvalRequestId: "r-2" }, "answer"],
		[{ trigger: { matched: { type: "label" }, deliveryId: "expiry-r-1" }, questionAnswer: { id: "q" }, approvalRequestId: "r-1" }, "answer"],
		[{ parkedReply: { at: 1 } }, "answer"],
		[{ purpose: "merge-review" }, "review"],
		// A merge review refused before it resolves is recorded from its raw reference, with no purpose.
		[{ kind: "merge-review", mergeReview: { pullRequest: 40 } }, "review"],
		[{ startedBy: "roadmap-drive", trigger: { matched: { type: "label" } } }, "drive"],
		[{ startedBy: "dispatcher", trigger: { matched: { type: "label" } } }, "dispatcher"],
		[{}, "start"],
		[null, "start"],
	];
	for (const [data, cause] of cases) assert.equal(causeOf(data), cause, JSON.stringify(data));
	for (const [, cause] of cases) assert.ok(WORK_CAUSES.includes(cause));
});

test("issue #1843: what each attempt took of its agent's plan is added up once on the run, and pi's runs have no such field", () => {
	const record = (attempt, week, over = {}) => runRecord({ attempt, agent: "antigravity", planUsed: [{ window: "seven-day", used: week, after: 50 }], ...over });
	// The record holds what all its tries took, and the recorder is told this one's share beside it (`took`).
	const add = (current, r, final, took = r.planUsed) => mergeWorkRun(current, workRunOf({ job: forgeJob(), record: r, final, runId: "gh-d-1", planUsed: took ?? null }), 1);
	const first = add(emptyWorkRecord("github:acme/web#12", 1), record(1, 1.2), false);
	assert.deepEqual(first.runs[0].planUsed, [{ window: "seven-day", used: 1.2 }]);
	const again = add(first, record(1, 1.2), true);
	assert.deepEqual(again.runs[0].planUsed, [{ window: "seven-day", used: 1.2 }], "the same attempt twice took it once");
	assert.deepEqual(add(first, record(2, 3.2), true, [{ window: "seven-day", used: 2, after: 52 }]).runs[0].planUsed, [{ window: "seven-day", used: 3.2 }], "never what the record says of both");
	assert.deepEqual(add(first, record(2, 1.2, { agent: undefined, planUsedBy: "antigravity" }), true, null).runs[0].planUsed, [{ window: "seven-day", used: 1.2 }], "nor again where pi did the next one");
	// One that pi could not start and another agent did is that one's.
	const waited = add(emptyWorkRecord("github:acme/web#12", 1), runRecord({ attempt: 1, budgetReserved: false, tokens: null, exitCode: null }), false), then = add(waited, record(2, 2, { provider: "google-ai-ultra", model: "gemini-4-neon", exitCode: 0 }), true).runs[0];
	assert.deepEqual([waited.runs[0].agent, then.agent, then.model, then.planUsed], [undefined, "antigravity", "gemini-4-neon", [{ window: "seven-day", used: 2 }]]);
	assert.deepEqual(add(first, record(2, 2, { planUsed: undefined }), true).runs[0].planUsed, [{ window: "seven-day", used: 1.2 }], "one that did not say takes nothing away");
	// Two agents did the tries of one run: how long each of them worked is known.
	const timed = (attempt, minutes, over) => record(attempt, 2, { startedAt: new Date(0).toISOString(), endedAt: new Date(minutes * 60_000).toISOString(), exitCode: 0, budgetReserved: true, ...over });
	const pis = add(emptyWorkRecord("github:acme/web#12", 1), timed(1, 30, { agent: undefined, planUsed: undefined }), false), both = add(pis, timed(2, 5), true).runs[0];
	assert.deepEqual(["agentMs" in pis.runs[0], both.agent, both.workedMs, both.agentMs], [false, "antigravity", 35 * 60_000, 5 * 60_000]);
	assert.equal("planUsed" in add(emptyWorkRecord("github:acme/web#12", 1), record(1, 1, { agent: undefined }), true).runs[0], false);
});

test("issue #1309: what a run record adds to its item, and the runs that are on no item", () => {
	const fact = workRunOf({ job: forgeJob(), record: runRecord(), final: true, runId: "gh-d-1" });
	assert.deepEqual(fact, { item: "github:acme/web#12", type: "issue", project: null, pullRequest: null, attempt: "1", micros: 420000, final: true, run: { runId: "gh-d-1", flow: "fix", triggerIndex: 0, outcome: "completed", reason: "ok", ran: false, cause: "start", endedAt: Date.parse("2026-12-12T10:07:30.000Z") } });
	// No dollar window settled it: the metered cost, rounded up.
	assert.equal(workRunOf({ job: forgeJob(), record: runRecord({ dollars: null, tokens: { cost: 0.25 } }), final: true, runId: "gh-d-1" }).micros, 250000);
	assert.equal(workRunOf({ job: forgeJob(), record: runRecord({ dollars: null }), final: true, runId: "gh-d-1" }).micros, 0);
	// A run on a pull request says so, so the store can follow the pull request to the issue it joined.
	assert.equal(workRunOf({ job: forgeJob({ target: { type: "pull_request", number: 40 } }), record: runRecord(), final: true, runId: "gh-d-2" }).pullRequest, "github:acme/web#40");
	// A merge review is a local job: its item is the reviewed run's own.
	const review = workRunOf({ job: { data: { kind: "local", purpose: "merge-review", mergeReview: { subject: { type: "label", kind: "github", repo: "acme/web", target: ISSUE }, pullRequest: 40 } } }, record: runRecord({ purpose: "merge-review" }), final: true, runId: "mr-1" });
	assert.equal(review.item, "github:acme/web#12");
	assert.equal(review.run.cause, "review");
	assert.equal(review.pullRequest, null);
	// A cron run's merge review lands on the pull request, the cron run's only item.
	assert.equal(workRunOf({ job: { data: { kind: "local", purpose: "merge-review", mergeReview: { subject: { type: "cron", kind: "github", repo: "acme/web" }, pullRequest: 41 } } }, record: runRecord({ purpose: "merge-review" }), final: true, runId: "mr-2" }).item, "github:acme/web#41");
	// On no item: a cron run, a project's roadmap job, a local job, the internal purposes, a bad run id.
	for (const [job, record, runId] of [
		[forgeJob({ cron: true, target: undefined }), runRecord(), "c-1"],
		[forgeJob({ roadmap: { project: "web" } }), runRecord(), "r-1"],
		[{ data: { kind: "local", folder: "/x" } }, runRecord(), "l-1"],
		[forgeJob({ purpose: "answer-draft" }), runRecord({ purpose: "answer-draft" }), "a-1"],
		[forgeJob(), runRecord({ purpose: "zero-touch-grouping" }), "z-1"],
		[forgeJob(), runRecord(), "bad id"],
	]) assert.equal(workRunOf({ job, record, final: true, runId }), null, JSON.stringify(job.data));
	// Nothing a stranger chose: a flow or reason out of shape is dropped, never kept.
	const odd = workRunOf({ job: forgeJob(), record: runRecord({ flow: "<b>x</b>", reason: "Not A Word" }), final: true, runId: "gh-d-1" });
	assert.equal(odd.run.flow, null);
	assert.equal(odd.run.reason, null);
});

test("issue #1606: what the credit of a plan paid is counted beside the spend, once an attempt, for every run the item ever had, and in no other record", () => {
	const paid = (settledMicros, over = {}) => runRecord({ dollars: null, tokens: { cost: settledMicros / 1e6 }, planCredit: { login: "claude-a", start: 1, end: 2, reservedMicros: 3_000_000, settledMicros, basis: "metered" }, ...over });
	const on = (record, more, runId = "gh-d-1") => mergeWorkRun(record, workRunOf({ job: forgeJob(), record: more, final: true, runId }), AT + 1);
	const plain = on(emptyWorkRecord("github:acme/web#12", AT), runRecord());
	assert.equal("creditMicros" in plain || "creditMicros" in plain.runs[0], false);
	const first = mergeWorkRun(emptyWorkRecord("github:acme/web#12", AT), workRunOf({ job: forgeJob(), record: paid(400_000), final: false, runId: "gh-d-1" }), AT + 1);
	const again = on(on(first, paid(400_000)), paid(250_000, { attempt: 2 }));
	assert.deepEqual([again.spentMicros, again.creditMicros, again.runs[0].settledMicros, again.runs[0].creditMicros], [0, 650_000, 0, 650_000]);
	let many = again;
	for (let i = 0; i < WORK_RUNS_KEPT + 3; i++) many = on(many, paid(10, { endedAt: AT + 100 + i }), `gh-${i}`);
	assert.deepEqual([many.runs.length, many.creditMicros], [WORK_RUNS_KEPT, 650_000 + 10 * (WORK_RUNS_KEPT + 3)]);
	assert.equal(foldWorkRuns(plain, on(emptyWorkRecord("github:acme/web#40", AT), paid(70), "gh-pr"), AT).creditMicros, 70);
});

test("issue #1309: merging runs counts each attempt's spend once, ends a run on its final record only, and keeps the newest 50", () => {
	const start = emptyWorkRecord("github:acme/web#12", AT);
	const run = { runId: "gh-d-1", flow: "fix", triggerIndex: 0, outcome: "failed", reason: "infra", cause: "start", endedAt: AT + 1 };
	const retried = mergeWorkRun(start, { run, attempt: "1", micros: 100, final: false }, AT + 1);
	assert.equal(retried.runs[0].final, false);
	assert.equal(retried.spentMicros, 100);
	// The same attempt written again (a lost lock's second record) adds nothing.
	assert.equal(mergeWorkRun(retried, { run, attempt: "1", micros: 100, final: false }, AT + 2), retried);
	const ended = mergeWorkRun(retried, { run: { ...run, outcome: "completed", reason: "ok", endedAt: AT + 3 }, attempt: "2", micros: 50, final: true }, AT + 3);
	assert.deepEqual(ended.runs[0].attempts, ["1", "2"]);
	assert.equal(ended.runs[0].outcome, "completed");
	assert.equal(ended.runs[0].final, true);
	assert.equal(ended.spentMicros, 150);
	// A late copy of an earlier attempt never reopens a run that ended.
	// Issue #1580: refused for good, and then the same job went again and completed.
	const refused = mergeWorkRun(start, { run: { ...run, outcome: "policy", reason: "egress-proxy-stopped", endedAt: AT + 1 }, attempt: "1", micros: 0, final: true }, AT + 1);
	const again = { run: { ...run, outcome: "completed", reason: null, endedAt: AT + 9 }, attempt: "2", micros: 50, final: true };
	assert.deepEqual([mergeWorkRun(refused, again, AT + 9).runs[0]].map((r) => [r.outcome, r.reason, r.endedAt, r.settledMicros]), [["completed", null, AT + 9, 50]]);
	assert.equal(mergeWorkRun(refused, { ...again, final: false }, AT + 9).runs[0].outcome, "policy", "one that is not over yet says nothing of how it ended");
	assert.equal(mergeWorkRun(mergeWorkRun(refused, again, AT + 9), { run: { ...run, outcome: "failed", endedAt: AT + 5 }, attempt: "3", micros: 0, final: true }, AT + 10).runs[0].outcome, "completed", "nor does a copy of an earlier end");
	const late = mergeWorkRun(ended, { run, attempt: "3", micros: 7, final: false }, AT + 4);
	assert.equal(late.runs[0].outcome, "completed");
	assert.equal(late.spentMicros, 157, "its spend still counts: it was paid");
	// The newest 50 are listed; the older ones' spend stays in the total.
	let many = start;
	for (let i = 0; i < WORK_RUNS_KEPT + 3; i++) many = mergeWorkRun(many, { run: { ...run, runId: `gh-${i}`, endedAt: AT + i }, attempt: "1", micros: 10, final: true }, AT + i);
	assert.equal(many.runs.length, WORK_RUNS_KEPT);
	assert.equal(many.runs[0].runId, `gh-${WORK_RUNS_KEPT + 2}`, "newest first");
	assert.equal(many.spentEarlierMicros, 30);
	assert.equal(many.spentMicros, (WORK_RUNS_KEPT + 3) * 10);
});

test("issue #1706: a run's attempts add the time each worked, once, and keep when the first began; one that started no container worked not at all", () => {
	const at = (min) => new Date(AT + min * 60_000).toISOString();
	const on = (record, over, final) => mergeWorkRun(record, workRunOf({ job: forgeJob(), record: runRecord(over), final, runId: "gh-d-1" }), AT + 1);
	const first = on(emptyWorkRecord("github:acme/web#12", AT), { attempt: 1, outcome: "failed", reason: "infra", exitCode: 3, startedAt: at(0), endedAt: at(10) }, false);
	const both = on(first, { attempt: 2, exitCode: 0, startedAt: at(30), endedAt: at(35) }, true);
	assert.deepEqual([both.runs[0].workedMs, both.runs[0].startedAt], [15 * 60_000, AT]);
	assert.equal(on(both, { attempt: 2, exitCode: 0, startedAt: at(30), endedAt: at(35) }, true).runs[0].workedMs, 15 * 60_000, "a second copy of an attempt adds nothing");
	// Issue #1567: a run that waited for its answer in its own sandbox worked the rest of its time.
	const waited = mergeWorkRun(emptyWorkRecord("github:acme/web#12", AT), workRunOf({ job: forgeJob(), record: runRecord({ exitCode: 0, startedAt: at(0), endedAt: at(630) }), final: true, runId: "gh-d-1", pausedMs: 600 * 60_000 }), AT + 1).runs[0];
	assert.deepEqual([waited.workedMs, waited.pausedMs], [30 * 60_000, 600 * 60_000]);
	const never = on(emptyWorkRecord("github:acme/web#12", AT), { outcome: "failed", reason: "container-never-started", startedAt: at(0), endedAt: at(10) }, true);
	assert.deepEqual(["workedMs" in never.runs[0], "startedAt" in never.runs[0]], [false, false]);
	const old = on(emptyWorkRecord("github:acme/web#12", AT), { exitCode: 0 }, true);
	assert.equal("workedMs" in old.runs[0], false, "a record without its start says no time");
	assert.equal("workedMs" in on(emptyWorkRecord("github:acme/web#12", AT), { exitCode: 0, startedAt: at(10), endedAt: at(0) }, true).runs[0], false, "and one whose clock went back none either");
});

test("issue #1309: a recovery's cost counts beside the attempt it continues, though each recovery's first record is attempt 1 again", () => {
	assert.equal(attemptKeyOf({ jobId: "gh-d-1", attempt: 2 }, "gh-d-1"), "2");
	assert.equal(attemptKeyOf({ jobId: "gh-d-1.r1", attempt: 1 }, "gh-d-1"), "r1/1");
	assert.equal(attemptKeyOf({ jobId: "gh-d-1.r2", attempt: 1 }, "gh-d-1"), "r2/1");
	assert.equal(attemptKeyOf({ jobId: "other", attempt: 1 }, "gh-d-1"), "x/1");
	assert.equal(attemptKeyOf({ attempt: 0 }, "gh-d-1"), "1");
	// The crashed attempt's recovery-enqueued record, then the recovery's own, then a second recovery: all counted.
	const job = forgeJob();
	let record = emptyWorkRecord("github:acme/web#12", AT);
	const steps = [
		[{ jobId: "gh-d-1", attempt: 1, reason: "recovery-enqueued", outcome: "failed", dollars: { settledMicros: 100 } }, { id: "gh-d-1", data: job.data }, false],
		[{ jobId: "gh-d-1.r1", attempt: 1, reason: "recovery-enqueued", outcome: "failed", dollars: { settledMicros: 200 } }, { id: "gh-d-1.r1", data: { ...job.data, recoveryOf: "gh-d-1" } }, false],
		[{ jobId: "gh-d-1.r2", attempt: 1, reason: "ok", outcome: "completed", dollars: { settledMicros: 400 } }, { id: "gh-d-1.r2", data: { ...job.data, recoveryOf: "gh-d-1" } }, true],
	];
	for (const [over, stepJob, final] of steps) record = mergeWorkRun(record, workRunOf({ job: stepJob, record: runRecord(over), final, runId: "gh-d-1" }), AT + 1);
	assert.equal(record.runs.length, 1, "one run");
	assert.deepEqual(record.runs[0].attempts, ["1", "r1/1", "r2/1"]);
	assert.equal(record.runs[0].final, true);
	assert.equal(record.spentMicros, 700);
});

test("issue #1309: a work record lives as long as the merge gate's decision on its run", () => {
	// DES-WORK-RECORD: the record of a run and the gate's decision on it go together, so the two values are held equal.
	assert.equal(WORK_KEPT_MS, MERGE_GATE_KEPT_MS);
});

test("issue #1309: a stored record is read only when it is one this release knows; a newer one says so, never reads as no work", () => {
	assert.equal(workRecordOf(null), null);
	assert.equal(workRecordOf("not json"), null);
	assert.deepEqual(workRecordOf(JSON.stringify({ v: 2, item: "anything" })), { newer: true });
	assert.equal(workRecordOf(JSON.stringify({ v: 1, gen: 1, item: "github:acme/web#12", runs: "x" })), null);
	assert.equal(workRecordOf(JSON.stringify({ ...emptyWorkRecord("github:acme/web#12", AT), gen: 3 })).gen, 3);
});

test("issue #1309: the recorder never throws and logs a code, never a value", async () => {
	const lines = [];
	const log = (event, fields) => lines.push([event, fields]);
	await makeWorkRecorder({ store: { noteRun: async () => { throw new Error("secret value"); } }, log })({ job: forgeJob(), record: runRecord(), final: true, runId: "gh-d-1" });
	await makeWorkRecorder({ store: { noteRun: async () => ({ error: "ECONNRESET" }) }, log })({ job: forgeJob(), record: runRecord(), final: true, runId: "gh-d-1" });
	await makeWorkRecorder({ store: { noteRun: async () => "ok" }, log })({ job: forgeJob(), record: runRecord(), final: true, runId: "gh-d-1" });
	assert.deepEqual(lines, [["work_record_skipped", { reason: "error" }], ["work_record_skipped", { runId: "gh-d-1", reason: "valkey-ECONNRESET" }]]);
	assert.ok(!JSON.stringify(lines).includes("secret"));
});

test("issue #1357: a title is kept as one line with its secrets, its control and its invisible characters out, cut to 200 characters", () => {
	const c = (n) => String.fromCodePoint(n);
	assert.equal(workTitleOf("Date format for exports"), "Date format for exports");
	assert.equal(workTitleOf(`  two${c(0)}lines${c(10)}and a\ttab${c(0x2028)}end `), "two lines and a tab end");
	assert.equal(workTitleOf(`${c(27)}[31mred${c(27)}[0m`), "[31mred [0m", "no escape reaches a terminal");
	assert.equal(workTitleOf(`safe${c(0x202e)}gnp.exe`), "safegnp.exe", "nothing turns the text round");
	// Markup stays text: escaping is the page's, and a title that lost its angle brackets would be another title.
	assert.equal(workTitleOf("<img src=x onerror=alert(1)> & \"quotes\""), "<img src=x onerror=alert(1)> & \"quotes\"");
	// Secrets: the token shapes, a split one joined first, and this host's own values.
	const token = `ghp_${"a".repeat(36)}`;
	assert.equal(workTitleOf(`Rotate ${token} now`), "Rotate [redacted] now");
	assert.equal(workTitleOf(`Rotate ghp_${c(0x200b)}${"a".repeat(36)} now`), "Rotate [redacted] now");
	assert.equal(workTitleOf("the key is hunter2hunter2", publishRedactor(["hunter2hunter2"])), "the key is [redacted]");
	assert.equal(workTitleOf(`hf_${"b".repeat(24)} leaked`, publishRedactor([])), "[redacted] leaked");
	// Cut last, by characters and not by halves of one, and never through a value.
	const long = workTitleOf("\u{1F600}".repeat(400));
	assert.equal([...long].length, WORK_TITLE_MAX);
	assert.ok(long.endsWith("\u2026"));
	assert.ok(!/ghp_/.test(workTitleOf(`${"x ".repeat(95)}${token}`)), "a token across the cut is taken whole first");
	for (const none of ["", "   ", c(10), c(0x200b), null, undefined, 7, {}]) assert.equal(workTitleOf(none), null);
});

test("issue #1357: a run's start notes the title of the item it is on, and logs a code, never an item or a word of it", async () => {
	const noted = [];
	const note = makeWorkTitleNote({ store: { noteTitle: async (item, title, { asOf }) => (noted.push([item, title, asOf]), "ok") } });
	await note(forgeJob({ target: { ...ISSUE, title: "Date format" } }).data, 1_000);
	await note(forgeJob({ target: { type: "pull_request", number: 40, title: "A pull request's" } }).data);
	// A dated request's item was read again at its date, which is when its title was so.
	await note(forgeJob({ target: { ...ISSUE, title: "Date format, read again" }, deferredStart: { at: 5_000, read: 5_000 } }).data, 1_000);
	for (const data of [null, "x", forgeJob().data, forgeJob({ cron: true, target: { ...ISSUE, title: "t" } }).data, forgeJob({ purpose: "answer-draft", target: { ...ISSUE, title: "t" } }).data, { kind: "local", folder: "/srv/site", target: { ...ISSUE, title: "t" } }]) await note(data);
	assert.deepEqual(noted, [["github:acme/web#12", "Date format", 1_000], ["github:acme/web#40", "A pull request's", null], ["github:acme/web#12", "Date format, read again", 5_000]]);
	const lines = [];
	const log = (event, fields) => lines.push([event, fields]);
	await makeWorkTitleNote({ store: { noteTitle: async () => ({ error: "ECONNRESET" }) }, log })(forgeJob({ target: { ...ISSUE, title: "Secret plan" } }).data);
	await makeWorkTitleNote({ store: { noteTitle: async () => { throw new Error("Secret plan"); } }, log })(forgeJob({ target: { ...ISSUE, title: "Secret plan" } }).data);
	assert.deepEqual(lines, [["work_title_skipped", { reason: "valkey-ECONNRESET" }], ["work_title_skipped", { reason: "error" }]]);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("work-record tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the compare-and-set needs real Valkey";
const PREFIX = `test-work-${randomBytes(6).toString("hex")}:`;
let redis;
async function setup() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		redis = makeRedisClient(url);
		redis.on("error", () => {});
	}
	let at = AT;
	const clock = { now: () => at, set: (value) => { at = value; } };
	return { store: makeWorkStore({ redis, now: clock.now, prefix: PREFIX }), clock };
}
test.after(async () => {
	if (!redis) return;
	let cursor = "0";
	do {
		const [next, found] = await redis.scan(cursor, "MATCH", `${PREFIX}*`, "COUNT", 500);
		if (found.length) await redis.del(...found);
		cursor = next;
	} while (cursor !== "0");
	await redis.quit();
});

test("issue #1309: runs land on their item's record with its TTL, and two writers at once both land", { skip }, async () => {
	const { store } = await setup();
	const fact = (runId, micros) => ({ ...workRunOf({ job: forgeJob(), record: runRecord({ dollars: { settledMicros: micros } }), final: true, runId }) });
	assert.equal(await store.noteRun(fact("gh-1", 100)), "ok");
	assert.equal(await store.noteRun(fact("gh-1", 100)), "unchanged");
	const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => store.noteRun(fact(`gh-p-${i}`, 10))));
	assert.deepEqual(answers, Array(8).fill("ok"));
	const { record } = await store.read("github:acme/web#12");
	assert.equal(record.runs.length, 9);
	assert.equal(record.spentMicros, 180);
	assert.equal(record.gen, 9);
	const ttl = await redis.pttl(workRecordKey("github:acme/web#12", PREFIX));
	assert.ok(ttl > WORK_KEPT_MS - 60_000 && ttl <= WORK_KEPT_MS, String(ttl));
});

test("issue #1309: a run on a job's own pull request lands on its issue once the look joined them; a newer release's record is left alone", { skip }, async () => {
	const { store } = await setup();
	const onPr = workRunOf({ job: forgeJob({ repo: "acme/joined", target: { type: "pull_request", number: 40 }, trigger: { matched: { type: "comment" } } }), record: runRecord(), final: true, runId: "gh-pr-1" });
	assert.equal(await store.noteRun(onPr), "ok");
	assert.equal((await store.read("github:acme/joined#40")).record.runs.length, 1, "not joined yet: its own record");
	assert.equal(await store.joinPullRequest("github:acme/joined#40", "github:acme/joined#12"), "ok");
	assert.equal(await store.noteRun({ ...onPr, run: { ...onPr.run, runId: "gh-pr-2" } }), "ok");
	assert.equal((await store.read("github:acme/joined#12")).record.runs[0].cause, "comment");
	await redis.set(workRecordKey("github:acme/newer#1", PREFIX), JSON.stringify({ v: 2, gen: 4, item: "github:acme/newer#1" }));
	const newer = workRunOf({ job: forgeJob({ repo: "acme/newer", target: { type: "issue", number: 1 } }), record: runRecord(), final: true, runId: "gh-n-1" });
	assert.equal(await store.noteRun(newer), "newer");
	assert.deepEqual(await store.read("github:acme/newer#1"), { newer: true });
	assert.equal(JSON.parse(await redis.get(workRecordKey("github:acme/newer#1", PREFIX))).gen, 4, "left as it was");
	// A value this release cannot read is replaced rather than blocking every later run.
	await redis.set(workRecordKey("github:acme/broken#1", PREFIX), "{not json");
	const broken = workRunOf({ job: forgeJob({ repo: "acme/broken", target: { type: "issue", number: 1 } }), record: runRecord(), final: true, runId: "gh-b-1" });
	assert.equal(await store.noteRun(broken), "ok");
	assert.equal((await store.read("github:acme/broken#1")).record.runs.length, 1);
});

test("issue #1309: a run's end puts its item on its forge's due set at once, with the run's project, and a record past the bounds says capped", { skip }, async () => {
	const { store } = await setup();
	const lines = [];
	const recorder = makeWorkRecorder({ store, log: (event, fields) => lines.push([event, fields]), now: () => AT });
	await recorder({ job: forgeJob({ repo: "acme/due" }), record: runRecord(), final: true, runId: "gh-due-1", project: "web" });
	assert.deepEqual(lines, []);
	assert.equal(Number(await redis.zscore(workDueKey("github", PREFIX), workDueMember("github:acme/due#12", "web"))), AT, "the project rides in the member");
	const { record } = await store.read("github:acme/due#12");
	assert.equal(record.project, "web");
	assert.equal(record.type, "issue");
	assert.equal(record.look, null);
	// The project is the first run's, even when that was none: a later run of a project never adds a second due member.
	await recorder({ job: forgeJob({ repo: "acme/late" }), record: runRecord(), final: true, runId: "gh-late-1", project: null });
	await recorder({ job: forgeJob({ repo: "acme/late" }), record: runRecord(), final: true, runId: "gh-late-2", project: "web" });
	assert.equal((await store.read("github:acme/late#12")).record.project, null);
	assert.equal(await redis.zscore(workDueKey("github", PREFIX), workDueMember("github:acme/late#12", "web")), null);
	assert.ok(await redis.zscore(workDueKey("github", PREFIX), workDueMember("github:acme/late#12", null)));
	// Past the bounds: a store whose schedule refuses.
	const capped = makeWorkRecorder({ store: { ...store, schedule: async () => "capped" }, now: () => AT });
	await capped({ job: forgeJob({ repo: "acme/full" }), record: runRecord(), final: true, runId: "gh-full-1", project: "web" });
	assert.equal((await store.read("github:acme/full#12")).record.look, "capped");
});

test("issue #1309 part 2: an item's lane facts are written with its record, in the same script, and kept as long", { skip }, async () => {
  const { store } = await setup();
  const fact = workRunOf({ job: forgeJob({ repo: "acme/facts" }), record: runRecord(), final: true, runId: "gh-f-1" });
  assert.equal(await store.noteRun(fact), "ok");
  const facts = JSON.parse(await redis.get(workFactsKey("github:acme/facts#12", PREFIX)));
  assert.equal(facts.item, "github:acme/facts#12");
  assert.equal(facts.runs, 1);
  const ttl = await redis.pttl(workFactsKey("github:acme/facts#12", PREFIX));
  assert.ok(ttl > WORK_KEPT_MS - 60_000 && ttl <= WORK_KEPT_MS, String(ttl));
  assert.equal(await store.update("github:acme/facts#12", (c) => ({ ...c, review: "approved" })), "ok");
  assert.equal(JSON.parse(await redis.get(workFactsKey("github:acme/facts#12", PREFIX))).review, "approved", "every write moves them together");
});

test("issue #1357: an item's title has a key of its own, kept 35 days, in neither its record nor its lane facts", { skip }, async () => {
	const { store, clock } = await setup();
	const item = "github:acme/titles#12";
	assert.equal(await store.noteTitle(item, "Date format for <b>exports</b>"), "ok");
	assert.equal(await redis.get(workTitleKey(item, PREFIX)), "Date format for <b>exports</b>");
	const ttl = await redis.pttl(workTitleKey(item, PREFIX));
	assert.ok(ttl > WORK_KEPT_MS - 60_000 && ttl <= WORK_KEPT_MS, String(ttl));
	assert.equal(await store.noteRun(workRunOf({ job: forgeJob({ repo: "acme/titles", target: { ...ISSUE, title: "Date format for <b>exports</b>" } }), record: runRecord(), final: true, runId: "gh-t-1" })), "ok");
	for (const key of [workRecordKey(item, PREFIX), workFactsKey(item, PREFIX)]) assert.ok(!(await redis.get(key)).includes("Date format"), key);
	// A job queued before the title kept was last known true brings the older one, and changes nothing; a later one does.
	assert.equal(await store.noteTitle(item, "The title it had", { asOf: clock.now() - 60_000 }), "older");
	assert.equal(await redis.get(workTitleKey(item, PREFIX)), "Date format for <b>exports</b>");
	assert.equal(await store.noteTitle("github:acme/titles#15", "None kept yet", { asOf: clock.now() - 60_000 }), "ok");
	await redis.pexpire(workTitleKey("github:acme/titles#15", PREFIX), WORK_KEPT_MS - 120_000);
	assert.equal(await store.noteTitle("github:acme/titles#15", "Edited since", { asOf: clock.now() - 60_000 }), "ok");
	// What anything with the Valkey's URL wrote is cleaned as it is read, and an item with none is left out.
	await redis.set(workTitleKey("github:acme/titles#13", PREFIX), `a${String.fromCharCode(7)}b ghp_${"c".repeat(36)}`);
	assert.deepEqual(await store.titlesOf([item, "github:acme/titles#13", "github:acme/titles#14", "nonsense", null]), { titles: { [item]: "Date format for <b>exports</b>", "github:acme/titles#13": "a b [redacted]" }, openedBy: {} });
	assert.deepEqual(await store.titlesOf([]), { titles: {}, openedBy: {} });
	// Many records in one command: the ones there are, by item, and a count of the ones a newer release wrote.
	await redis.set(workRecordKey("github:acme/titles#13", PREFIX), JSON.stringify({ v: 99, item: "github:acme/titles#13", runs: [], gen: 1 }));
	const many = await store.readMany([item, "github:acme/titles#13", "github:acme/titles#14", "nonsense", null]);
	assert.deepEqual([Object.keys(many.records), many.records[item].runs[0].runId, many.unread], [[item], "gh-t-1", 1]);
	assert.deepEqual(await store.readMany([]), { records: {}, unread: 0 });
	await redis.del(workRecordKey("github:acme/titles#13", PREFIX));
	// A look that found the item unchanged keeps the title; one with none kept says so.
	await redis.pexpire(workTitleKey(item, PREFIX), 1_000);
	assert.equal(await store.keepTitle(item), "ok");
	assert.ok((await redis.pttl(workTitleKey(item, PREFIX))) > WORK_KEPT_MS - 60_000);
	assert.equal(await store.keepTitle("github:acme/titles#14"), "none");
	// A pull request joined to its issue names the task by the issue, so it keeps no title of its own.
	await redis.set(workAliasKey("github:acme/titles#40", PREFIX), item);
	assert.equal(await store.noteTitle("github:acme/titles#40", "pi: fix #12"), "unchanged");
	assert.equal(await redis.exists(workTitleKey("github:acme/titles#40", PREFIX)), 0);
	assert.equal(await store.noteTitle(item, " "), "unchanged");
	assert.equal(await store.noteTitle("nonsense", "x").then((r) => r.error), "item-invalid");
});

test("issue #1699: who merged an item's pull request is a login or nobody, judged on the way in and out, and a later release's is not read", { skip }, async () => {
	const { store } = await setup();
	const item = "github:acme/mergers#7", key = workMergerKey(item, PREFIX);
	assert.deepEqual([await store.noteMerger(item, null), await store.mergerOf(item)], ["none", null], "a look that read no merge keeps nothing");
	assert.equal(await store.noteMerger(item, { pr: 9, by: "renovate[bot]" }), "ok");
	assert.deepEqual(await store.mergerOf(item), { pr: 9, by: "renovate[bot]" });
	assert.ok((await redis.pttl(key)) > WORK_KEPT_MS - 60_000);
	await redis.pexpire(key, 1_000);
	assert.equal(await store.noteMerger(item, null), "ok");
	assert.ok((await redis.pttl(key)) > WORK_KEPT_MS - 60_000, "one that did not change keeps it");
	// Azure DevOps gives a mail address, and it is not even stored.
	for (const bad of ["ops@example.com", "ops smith", "<b>ops</b>", "o".repeat(65), "", 12, null, undefined]) {
		assert.equal(await store.noteMerger(item, { pr: 9, by: bad }), "ok");
		assert.deepEqual([await store.mergerOf(item), JSON.parse(await redis.get(key)).by], [{ pr: 9, by: null }, null], String(bad));
	}
	for (const [kept, want] of [['{"v":1,"pr":9,"by":"<i>x</i>"}', { pr: 9, by: null }], ['{"v":2,"pr":9,"by":"ops"}', null], ['{"v":1,"pr":"9","by":"ops"}', null], ["not json", null]]) {
		await redis.set(key, kept);
		assert.deepEqual(await store.mergerOf(item), want, kept);
	}
	// Opened by the address of the pull request that is its issue's.
	const pull = "github:acme/mergers#9";
	assert.equal(await store.mergerOf(pull), null);
	await redis.set(key, '{"v":1,"pr":9,"by":"ops"}');
	await redis.set(workAliasKey(pull, PREFIX), item);
	assert.deepEqual(await store.mergerOf(pull), { pr: 9, by: "ops" });
	assert.deepEqual([await store.noteMerger("nonsense", { pr: 1, by: "ops" }), await store.mergerOf("nonsense")], [{ error: "item-invalid" }, null]);
});

test("issue #1357: who opened an item stands beside its title, in that key alone, checked for a login's shape on the way in and out", { skip }, async () => {
	const { store } = await setup();
	const at = (n) => `github:acme/openers#${n}`;
	assert.equal(await store.noteTitle(at(1), "Export\nlimit", { openedBy: "lee" }), "ok");
	assert.deepEqual(await store.titlesOf([at(1)]), { titles: { [at(1)]: "Export limit" }, openedBy: { [at(1)]: "lee" } });
	// A run's start knows the title and not who opened it: the login it has stays. A look that knows it writes it.
	assert.equal(await store.noteTitle(at(1), "Export limit, per key"), "ok");
	assert.deepEqual(await store.titlesOf([at(1)]), { titles: { [at(1)]: "Export limit, per key" }, openedBy: { [at(1)]: "lee" } });
	assert.ok((await redis.pttl(workTitleKey(at(1), PREFIX))) > WORK_KEPT_MS - 60_000);
	assert.equal(await store.noteTitle(at(2), "By an app", { openedBy: "renovate[bot]" }), "ok");
	assert.equal((await store.titlesOf([at(2)])).openedBy[at(2)], "renovate[bot]");
	// Azure DevOps gives a mail address; a login has no space, no markup and an end.
	for (const [i, bad] of ["lee@example.com", "lee smith", "<b>lee</b>", "l".repeat(65), "", 12, null].entries()) {
		assert.equal(await store.noteTitle(at(10 + i), "Export limit", { openedBy: bad }), "ok");
		assert.deepEqual((await store.titlesOf([at(10 + i)])).openedBy, {}, String(bad));
		assert.equal(await redis.get(workTitleKey(at(10 + i), PREFIX)), "Export limit", `${bad} is not even stored`);
	}
	await redis.set(workTitleKey(at(3), PREFIX), "Written by hand\n<img src=x>");
	assert.deepEqual(await store.titlesOf([at(3)]), { titles: { [at(3)]: "Written by hand" }, openedBy: {} });
	assert.equal(await store.noteRun(workRunOf({ job: forgeJob({ repo: "acme/openers", target: { ...ISSUE, number: 1, title: "Export limit" } }), record: runRecord(), final: true, runId: "gh-o-1" })), "ok");
	for (const key of [workRecordKey(at(1), PREFIX), workFactsKey(at(1), PREFIX)]) assert.ok(!(await redis.get(key)).includes("lee"), key);
});
