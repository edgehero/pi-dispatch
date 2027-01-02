import assert from "node:assert/strict";
import { test } from "node:test";
import { computeZeroTouch, readZeroTouch, ZERO_TOUCH_NO_PROJECT } from "../src/zero-touch.mjs";
import { fixVerdictOf } from "../src/zero-touch-fixes.mjs";
import { cleanTouch, touchScopeOf, WAIT_END_REASONS } from "../src/touch-state.mjs";
import { buildRecord } from "../src/run-history.mjs";

const DAY = 86400_000;
const NOW = Date.UTC(2026, 9, 30, 12);
const SCOPE = "a".repeat(64);
const coverage = { fromMs: NOW - 180 * DAY, partial: false, reasons: [] };
const record = (jobId, daysAgo = 1, extra = {}) => ({ jobId, kind: "github", target: "acme/api#1", project: "api", touchScopeId: SCOPE, touchTrackingVersion: 1, endedAt: new Date(NOW - daysAgo * DAY).toISOString(), outcome: "completed", reason: null, ...extra });
const event = (runId, cause, daysAgo = 1, extra = {}) => ({ runId, cause, at: NOW - daysAgo * DAY, type: "touch", scopeId: SCOPE, project: "api", ...extra });
const compute = (extra = {}) => computeZeroTouch({ nowMs: NOW, windowDays: 30, coverage, ...extra });

test("independent distinct-run recount, exclusive earliest causes and duplicate fleet copies", () => {
	const records = [record("a"), record("b"), record("a"), record("c")];
	const events = [event("a", "steer", 2), event("a", "question-answer"), event("a", "rerun"), event("b", "cancel")];
	const result = compute({ records, events });
	assert.deepEqual(result.touchedRunIds, ["a", "b"]);
	assert.equal(result.totals.runs, 3);
	assert.equal(result.totals.rate, 2 / 3 * 100);
	assert.equal(result.causes.reduce((n, c) => n + c.count, 0), 2);
	assert.equal(result.causes.find((c) => c.cause === "steer").count, 1);
	assert.equal(result.projects[0].repositories[0].touched, 2);
});

test("a canary's replays are no run and end no window: with them the report is the one without them (issue #1314)", () => {
	const records = [record("a", 20), record("b", 40), record("c")];
	const events = [event("a", "question-answer", 20)];
	const replay = (jobId, canary) => buildRecord({ job: { id: jobId, data: { kind: "local", canary } }, result: { outcome: "completed" }, startedAt: new Date(NOW - DAY).toISOString(), endedAt: new Date(NOW - DAY / 2).toISOString() });
	const replays = [replay("canary-1", { sourceJobId: "a", instructions: "d".repeat(64), triggerIndex: 0, asked: "same" }), replay("canary-2", { sourceJobId: "a", role: "editor", candidate: "anthropic/m" })];
	assert.ok(replays.every((r) => r.canary && r.touchTrackingVersion !== 1));
	const without = compute({ records, events });
	assert.deepEqual([without.totals.runs, without.coverage.partial], [2, false]);
	assert.deepEqual(compute({ records: [...records, ...replays], events }), without);
});

test("draft answers recount distinct answered workloads within the selected project, repository and covered window", () => {
	const otherScope = "b".repeat(64);
	const drafted = (runId, daysAgo = 1, extra = {}) => event(runId, "question-answer", daysAgo, { answerSource: "draft", draftRunId: `helper-${runId}`, ...extra });
	const asDrafted = drafted("as-drafted");
	const records = [
		record("as-drafted", 1, { touches: [asDrafted] }), record("as-drafted"), record("edited", 12),
		record("offered"), record("queued-unsent"), record("send-refused"), record("manual"), record("wrong-cause"),
		record("other-repository", 1, { touchScopeId: otherScope }), record("other-project", 1, { project: "web", touchScopeId: otherScope }), record("old-source", 40),
		buildRecord({ job: { id: "helper", data: { kind: "github", purpose: "answer-draft", answerDraft: { runId: "offered", ruleId: "help" } } }, result: { outcome: "completed" }, endedAt: new Date(NOW - DAY).toISOString(), touchTracking: true }),
	];
	const events = [asDrafted, asDrafted, drafted("edited", 11), drafted("other-repository", 1, { scopeId: otherScope }), drafted("other-project", 1, { scopeId: otherScope, project: "web" }), drafted("old-source"), drafted("helper"),
		event("manual", "question-answer", 1, { answerSource: "console" }), event("wrong-cause", "steer", 1, { answerSource: "draft" })];
	const options = { records, events };
	const all = compute(options);
	assert.deepEqual([all.totals.runs, all.totals.touched, all.totals.draftAnswers], [9, 6, 4]);
	assert.equal(all.totals.rate, 6 / 9 * 100, "draft assistance does not remove a person's confirmation from the touch rate");
	assert.deepEqual(compute({ ...options, project: "api" }).totals.draftAnswers, 3);
	assert.deepEqual(compute({ ...options, project: "api", scopeId: SCOPE }).totals.draftAnswers, 2);
	assert.equal(compute({ ...options, windowDays: 7 }).totals.draftAnswers, 3, "the denominator's source-run end, not a later answer's date, selects the window");
	const retained = compute({ ...options, coverage: { fromMs: NOW - 3 * DAY } });
	assert.equal(retained.coverage.partial, true);
	assert.equal(retained.totals.draftAnswers, 3, "only the covered suffix is counted, never the missing older history");
	assert.equal(compute({ records: [record("offered"), record("queued-unsent"), record("send-refused")], events: [] }).totals.draftAnswers, 0, "offering or attempting a send is no evidence that the source run was answered");
	assert.equal(compute({ records: [record("wrong-cause")], events: [event("wrong-cause", "steer", 1, { answerSource: "draft" })] }).totals.draftAnswers, 0, "an unrelated intervention cannot manufacture an answered draft");
});

test("a real project named unassigned cannot absorb runs without a project", () => {
	const records = [record("missing", 1, { project: null }), record("named", 1, { project: "unassigned", touchScopeId: "b".repeat(64) })];
	const events = [event("missing", "steer"), event("named", "rerun", 1, { project: "unassigned" })];
	const all = compute({ records, events });
	assert.equal(all.projects.length, 2);
	assert.equal(all.projects.find(p => p.project === ZERO_TOUCH_NO_PROJECT).name, "No project recorded");
	assert.equal(all.projects.find(p => p.project === "unassigned").name, "unassigned");
	assert.deepEqual(compute({ records, events, project: ZERO_TOUCH_NO_PROJECT }).touchedRunIds, ["missing"]);
	assert.deepEqual(compute({ records, events, project: "unassigned" }).touchedRunIds, ["named"]);
});

test("the production reader includes retained old parks in the current wait interval", async () => {
	const parked = record("old-park", 60, { reason: "awaiting-input" });
	const bytes = Buffer.from(JSON.stringify(parked));
	const redis = { async eval(_script, _count, key) { return key === "touch:meta" ? [["since", String(NOW - 100 * DAY)], [], 0, 0] : [0]; } };
	const fs = { readdirSync: () => ["old-park.json"], statSync: () => ({ isFile: () => true, mtimeMs: NOW - 60 * DAY, size: bytes.length }), readFileSync: () => bytes };
	const result = await readZeroTouch({ redis, logsDir: "/unused", retentionDays: 365, now: () => NOW, windowDays: 7, fs });
	assert.equal(result.totals.runs, 0, "the old park is not a run ending this week");
	assert.equal(result.totals.pending, 1, "an old unanswered park still waits now");
	assert.equal(result.totals.waitingHours, 168, "only the seven-day overlap is counted");
	assert.deepEqual(result.totals.waitingNow.map(row => row.runId), ["old-park"]);
});

test("stops are separate, internal analysis does not dilute workloads, ordinary starts and reads are not touches", () => {
	const result = compute({ records: [record("work"), record("analysis", 1, { purpose: "zero-touch-grouping" })], events: [event("stop", null, 1, { type: "stop" }), event("work", "merge"), event("work", "read"), event("work", "sandbox")] });
	assert.equal(result.totals.runs, 1);
	assert.equal(result.totals.touched, 0);
	assert.equal(result.totals.stopped, 1);
});

test("the actual record builder preserves the internal purpose before and after grouping resolution", () => {
	const endedAt = new Date(NOW - DAY).toISOString();
	const reference = { runId: "parked-source", digest: "c".repeat(64), configDigest: "d".repeat(64) };
	const built = [
		buildRecord({ job: { id: "refused-analysis", data: { kind: "question-grouping", questionGrouping: reference } }, result: { outcome: "policy", reason: "question-group-refused", budgetReserved: false }, endedAt, touchTracking: true }),
		buildRecord({ job: { id: "paid-analysis", data: { kind: "local", purpose: "zero-touch-grouping", questionGrouping: reference } }, result: { outcome: "completed", tokens: { cost: 0.03 }, budgetReserved: true }, endedAt, touchTracking: true }),
	];
	assert.ok(built.every((r) => r.purpose === "zero-touch-grouping"));
	assert.equal(built[1].budgetReserved, true, "metering and ordinary run history are retained");
	const workload = record("work");
	const result = compute({ records: [workload, ...built], events: [event("work", "steer")] });
	assert.equal(result.totals.runs, 1);
	assert.equal(result.totals.rate, 100, "neither a refused nor a paid analysis job dilutes the workload rate");
	assert.equal(buildRecord({ job: { id: "ordinary", data: { kind: "local" } }, result: { outcome: "completed" }, endedAt }).purpose, undefined);
});

test("scoped stopped counts use known scope evidence and keep unattributed CLI stops visible", () => {
	const otherScope = "b".repeat(64);
	const records = [record("api"), record("web", 1, { touchScopeId: otherScope, project: "web" })];
	const stops = [
		{ type: "stop", runId: "known-api", at: NOW - DAY, scopeId: SCOPE },
		{ type: "stop", runId: "known-web", at: NOW - DAY, scopeId: otherScope },
		{ type: "stop", runId: "unknown-cli-local", at: NOW - DAY },
	];
	const project = compute({ records, events: stops, project: "api" });
	assert.equal(project.totals.stopped, 1, "a stopped job has no record, but an observed scope identifies its project");
	assert.equal(project.totals.stoppedUnattributed, 1, "the shared-queue local CLI stop cannot be called outside this project");
	assert.equal(project.coverage.stopsPartial, true);
	assert.equal(project.totals.runs, 1, "stops stay outside the workload denominator");
	const folder = compute({ records, events: stops, scopeId: SCOPE });
	assert.equal(folder.totals.stopped, 1);
	assert.equal(folder.totals.stoppedUnattributed, 1);
	const all = compute({ records, events: stops });
	assert.equal(all.totals.stopped, 3, "every successful removal is counted fleet-wide");
});

test("same-basename folders have different opaque identities without recording a path", () => {
	const a = touchScopeOf({ kind: "local", folder: "/srv/first/api" }, "one");
	const b = touchScopeOf({ kind: "local", folder: "/srv/second/api" }, "one");
	assert.match(a, /^[a-f0-9]{64}$/);
	assert.notEqual(a, b);
	assert.notEqual(a, touchScopeOf({ kind: "local", folder: "/srv/first/api" }, "two"));
	const result = compute({ records: [record("a", 1, { kind: "local", target: "local:api", touchScopeId: a }), record("b", 1, { kind: "local", target: "local:api", touchScopeId: b })] });
	assert.equal(result.projects[0].repositories.length, 2);
});

test("late intervention uses source ended window while streak uses real intervention time", () => {
	const source = record("source", 20, { outcome: "failed" });
	const result = compute({ records: [source], events: [event("source", "rerun", 1)] });
	assert.equal(result.totals.touched, 1);
	assert.equal(result.projects[0].streakDays, 1);
	assert.equal(result.projects[0].zeroTouch, false);
});

test("a repository's streak is not reset by a touched sibling in the same project", () => {
	const otherScope = "b".repeat(64);
	const result = compute({ records: [record("quiet", 1), record("busy", 1, { touchScopeId: otherScope, target: "acme/web#2" })], events: [event("busy", "steer", 1, { scopeId: otherScope })] });
	assert.equal(result.projects[0].streakDays, 1, "the project includes the intervention");
	const quiet = result.projects[0].repositories.find((r) => r.scopeId === SCOPE);
	const busy = result.projects[0].repositories.find((r) => r.scopeId === otherScope);
	assert.equal(quiet.streakDays, 180, "the quiet repository retains its own observed streak");
	assert.equal(quiet.zeroTouch, true);
	assert.equal(busy.streakDays, 1);
	assert.equal(busy.zeroTouch, false);
});

test("legacy records and missing touch history cannot become an untouched or zero-touch claim", () => {
	const old = record("old", 10); delete old.touchTrackingVersion;
	const result = compute({ records: [old, record("new", 1)], coverage: { fromMs: NOW - 30 * DAY, partial: false, reasons: [] } });
	assert.equal(result.coverage.partial, true);
	assert.equal(result.coverage.unknownRuns, 1);
	assert.ok(result.coverage.fromMs > NOW - 10 * DAY);
	assert.equal(result.totals.runs, 1);
	assert.equal(result.projects[0].zeroTouch, false);
	const none = compute({ records: [record("new")], coverage: { fromMs: NOW, partial: true, reasons: ["touch-index-unavailable"] } });
	assert.equal(none.totals.rate, null);
	assert.equal(none.totals.runs, 0);
});

test("the actual record builder preserves unknown resumed-answer lineage and prevents a false zero", () => {
	const gap = buildRecord({ job: { id: "resumed-answer", data: { kind: "github", repo: "acme/api", target: { type: "issue", number: 1 } } }, result: { outcome: "completed", touchLineageSkipped: "source-unavailable" }, endedAt: new Date(NOW - DAY).toISOString(), touchTracking: true });
	assert.equal(gap.touchLineageSkipped, "source-unavailable");
	const result = compute({ records: [gap, record("unprovable-parent", 3, { reason: "awaiting-input" })] });
	assert.equal(result.totals.rate, null);
	assert.equal(result.totals.runs, 0);
	assert.equal(result.coverage.fromMs, NOW);
	assert.equal(result.coverage.partial, true);
	assert.ok(result.coverage.reasons.includes("answer-source-unavailable"));
	assert.ok(result.projects.every((p) => !p.zeroTouch));
	const other = compute({ records: [gap, record("work", 1, { project: "different" })], project: "different" });
	assert.equal(other.totals.runs, 1, "the named gap affects its selected scope, not unrelated projects");
});

test("waits sum clipped run-hours and end at trusted receipt rather than eventual pickup", () => {
	const parkedAt = NOW - 2 * DAY;
	const receivedAt = parkedAt + 2 * 3600_000;
	const result = compute({ records: [record("answered", 2, { reason: "awaiting-input" }), record("pending", 1, { reason: "awaiting-input" })], events: [event("answered", "question-answer", 1, { parkedAt, receivedAt })] });
	assert.equal(result.totals.waitingHours, 26);
	assert.equal(result.totals.medianWaitMs, 2 * 3600_000);
	assert.equal(result.totals.pending, 1);
	assert.equal(result.projects[0].zeroTouch, false);
});

test("an ancient park without retained answer proof makes only its wait and streak unknown", () => {
	const old = record("old-approval", 60, { reason: "awaiting-approval" });
	const current = record("current", 1), peer = record("peer", 1, { project: "web", touchScopeId: "b".repeat(64) });
	const options = { records: [old, current, peer], events: [event("current", "steer")], windowDays: 7, coverage: { fromMs: NOW - 50 * DAY } };
	const result = compute(options);
	assert.deepEqual([result.totals.runs, result.totals.touched, result.totals.rate], [2, 1, 50], "current-window rate still has complete evidence");
	assert.equal(result.coverage.partial, false);
	assert.deepEqual([result.totals.waitingPartial, result.totals.waitingUnknown, result.totals.waitingHours, result.totals.pending], [true, 1, null, null]);
	assert.deepEqual(result.totals.waitingNow, [], "no guessed old pending run is published");
	const affected = result.projects.find(p => p.project === "api");
	assert.deepEqual([affected.streakDays, affected.zeroTouch, affected.repositories[0].streakDays, affected.repositories[0].zeroTouch], [null, false, null, false]);
	assert.equal(result.projects.find(p => p.project === "web").zeroTouch, true, "a peer's complete observation is unaffected");
	const proven = compute({ ...options, events: [...options.events, event("old-approval", "approval-decision", 59)] });
	assert.deepEqual([proven.totals.waitingPartial, proven.totals.waitingHours, proven.totals.pending], [false, 0, 0], "a retained terminal decision resolves the old park even before the index epoch");
});

test("system approval expiry and policy revocation end waiting without adding a touch or answer sample", () => {
	const records = [record("expired", 3, { reason: "awaiting-approval" }), record("revoked", 2, { reason: "awaiting-approval" })];
	const events = [
		{ type: "wait-end", reason: "approval-expired", runId: "expired", at: NOW - 2.5 * DAY },
		{ type: "wait-end", reason: "approval-policy-changed", runId: "revoked", at: NOW - DAY },
	];
	const result = compute({ records, events });
	assert.deepEqual([result.totals.runs, result.totals.touched, result.totals.rate, result.totals.stopped], [2, 0, 0, 0]);
	assert.deepEqual([result.totals.pending, result.totals.waitingHours, result.totals.medianWaitMs], [0, 36, null]);
	assert.equal(result.causes.reduce((sum, row) => sum + row.count, 0), 0);
	const earlierHuman = compute({ records, events: [...events, event("expired", "approval-decision", 2.75)] });
	assert.equal(earlierHuman.totals.touched, 1);
	assert.equal(earlierHuman.totals.waitingHours, 30, "the earliest actual closure wins");
	assert.equal(earlierHuman.totals.medianWaitMs, DAY / 4);
	const question = compute({ records: [record("question", 1, { reason: "awaiting-input" })], events: [{ type: "wait-end", reason: "approval-expired", runId: "question", at: NOW - DAY / 2 }] });
	assert.deepEqual([question.totals.pending, question.totals.waitingHours, question.totals.touched], [1, 24, 0], "approval terminal facts cannot close a question's wait");
});

test("thirty observed days need activity and no outstanding park", () => {
	assert.equal(compute({ records: [record("work")] }).projects[0].zeroTouch, true);
	assert.equal(compute({ records: [record("old", 40)] }).projects[0].zeroTouch, false);
	assert.equal(compute({ records: [record("park", 1, { reason: "awaiting-input" })] }).projects[0].zeroTouch, false);
	assert.equal(compute({ records: [record("work")], coverage: { fromMs: NOW - 29 * DAY } }).projects[0].zeroTouch, false);
});

test("fix comparisons include untouched refusal recurrences, equal elapsed spans and run exposure", () => {
	const at = NOW - 2 * DAY;
	const result = compute({ records: [record("before1", 3, { reason: "secret-unresolved", outcome: "policy" }), record("before2", 3.5, { reason: "secret-unresolved", outcome: "policy" }), record("after", 1, { reason: "secret-unresolved", outcome: "policy" }), record("success", 0.5)], fixes: [{ id: "fix", at, scopeId: SCOPE, reason: "secret-unresolved" }] });
	assert.equal(result.totals.touched, 0);
	assert.deepEqual({ before: result.fixes[0].before, after: result.fixes[0].after, spanMs: result.fixes[0].spanMs, afterRuns: result.fixes[0].afterRuns }, { before: 2, after: 1, spanMs: 2 * DAY, afterRuns: 2 });
	assert.deepEqual({ beforeCount: result.fixes[0].beforeCount, beforeRuns: result.fixes[0].beforeRuns, afterCount: result.fixes[0].afterCount, subsequentRuns: result.fixes[0].subsequentRuns, status: result.fixes[0].status, worked: result.fixes[0].worked }, { beforeCount: 2, beforeRuns: 2, afterCount: 1, subsequentRuns: 2, status: "observing", worked: false }, "two runs after it are too few for a word");
	assert.equal(compute({ fixes: [{ at, reason: "secret-unresolved" }] }).fixes[0].worked, false);
});

test("the production fix fold ends a reverted observation at Undo and cannot call it helping", () => {
	const at = NOW - 4 * DAY, undoneAt = NOW - 3 * DAY;
	const result = compute({ records: [record("before", 4.5, { reason: "secret-unresolved" }), record("during", 3.5), record("after-undo", 1, { reason: "secret-unresolved" })], fixes: [{ at, undoneAt, scopeId: SCOPE, reason: "secret-unresolved" }] }).fixes[0];
	assert.equal(result.spanMs, DAY);
	assert.deepEqual([result.beforeCount, result.afterCount, result.subsequentRuns], [1, 0, 1], "runs after removing the fix cannot establish its effectiveness");
	assert.equal(result.status, "observing");
	assert.equal(result.worked, false);
});

test("group fixes count unanswered questions, independently of primary touch cause", () => {
	const records = [record("before", 3, { reason: "awaiting-input" }), record("after", 1, { reason: "awaiting-input" })];
	const result = compute({ records, events: [event("before", "steer", 4)], groups: [{ groupId: "g", runIds: ["before", "after"] }], fixes: [{ at: NOW - 2 * DAY, groupId: "g" }] });
	assert.equal(result.fixes[0].before, 1);
	assert.equal(result.fixes[0].after, 1);
	assert.equal(result.fixes[0].worked, false);
});

test("unclassified questions cannot prove a group fix worked, while complete workload exposure can", () => {
	const before = record("before", 3, { reason: "awaiting-input" });
	const after = record("unclassified", 1, { reason: "awaiting-input" });
	const quiet = [...Array.from({ length: 10 }, (_, i) => record(`quiet-${i}`, 0.5)), ...Array.from({ length: 4 }, (_, i) => record(`earlier-${i}`, 3))];
	const fix = { at: NOW - 2 * DAY, groupId: "g", scopeId: SCOPE };
	const groups = [{ groupId: "g", runIds: ["before"] }, { id: null, runIds: ["unclassified"] }];
	const uncertain = compute({ records: [before, after, ...quiet], groups, fixes: [fix] }).fixes[0];
	assert.equal(uncertain.afterCount, 0, "no assignment has identified the new question as this group");
	assert.equal(uncertain.subsequentRuns, 11);
	assert.equal(uncertain.partial, true, "an unassigned question may be a recurrence");
	assert.equal(uncertain.status, "unknown");
	assert.equal(uncertain.worked, false);
	const complete = compute({ records: [before, ...quiet], groups, fixes: [fix] }).fixes[0];
	assert.deepEqual([complete.partial, complete.status, complete.worked], [false, "helping", true]);
	const other = compute({ records: [before, after, ...quiet], groups: [...groups, { id: "other", runIds: ["unclassified"] }], fixes: [fix] }).fixes[0];
	assert.equal(other.status, "helping", "a known assignment to another group is evidence of a different question");
});

test("a fix's word is by rate over its own automation's runs, not by count (issue #1314)", () => {
	const word = (before, beforeRuns, after, afterRuns, more = {}) => fixVerdictOf({ before, beforeRuns, after, afterRuns, ...more });
	assert.deepEqual([word(5, 10, 0, 9), word(5, 10, 9, 9), word(5, 10, 0, 10)], ["observing", "observing", "helping"], "nothing is said before ten runs");
	assert.deepEqual([word(4, 10, 2, 10), word(4, 10, 3, 10), word(4, 10, 4, 10), word(4, 10, 5, 10)], ["helping", "no-change", "no-change", "worse"], "half the rate is the line, itself on the helping side");
	assert.deepEqual([word(2, 10, 4, 40), word(4, 40, 2, 10)], ["helping", "worse"], "more questions of many more runs is less often");
	assert.deepEqual([word(2, 6, 10, 30), word(2, 6, 5, 30)], ["no-change", "helping"], "thirds compare exactly");
	for (const [why, after, said] of [["at most half as often", 0, "helping"], ["not half as often", 15, "no-change"], ["more often", 29, "worse"]]) {
		assert.deepEqual([word(2, 4, after, 30), word(3, 5, after, 30)], ["observing", said], `${why}: four runs before it are too few to compare with, five are not (issue #1652)`);
	}
	assert.deepEqual([word(1, 1, 0, 10), word(1, 4, 0, 10, { partial: true }), word(0, 4, 0, 10), word(0, 0, 0, 10, { partial: true })], ["observing", "unknown", "observing", "unknown"], "a day that is not covered is said before how few runs there were");
	assert.deepEqual([word(5, 10, 0, 10, { partial: true }), word(0, 0, 0, 10), word(0, 0, 3, 10)], ["unknown", "observing", "observing"], "what is not covered has no word, and nothing before it is nothing to compare with");
	assert.equal(word(0, 10, 0, 10), "observing", "never asked in either span is no proof that it helps");
	assert.equal(word(0, 10, 1, 10), "worse");
	assert.equal(word(5, 10, 0, 10, { undone: true }), "observing");
	assert.equal(word(5, 10, 0, 9, { partial: true }), "observing");
	const at = NOW - 5 * DAY;
	const mine = (id, days, more = {}) => record(id, days, { triggerIndex: 3, ...more });
	const asked = { reason: "awaiting-input" };
	const others = Array.from({ length: 30 }, (_, i) => record(`other-${i}`, 1, { triggerIndex: 4 }));
	const runs = [mine("b1", 7, asked), ...["b2", "b3", "b4", "b5"].map((id) => mine(id, 7)), ...Array.from({ length: 9 }, (_, i) => mine(`a${i}`, 1))];
	const fix = { at, groupId: "g", scopeId: SCOPE, triggerIndex: 3 };
	const groups = [{ id: "g", runIds: ["b1"] }];
	const [few] = compute({ records: [...runs, ...others], groups, fixes: [fix] }).fixes;
	assert.deepEqual([few.beforeRuns, few.subsequentRuns, few.status], [5, 9, "observing"], "another automation's runs never stand in for its own");
	const [ten] = compute({ records: [...runs, mine("a9", 1), ...others], groups, fixes: [fix] }).fixes;
	assert.deepEqual([ten.subsequentRuns, ten.status], [10, "helping"]);
	const [thin] = compute({ records: [...runs.filter((r) => r.jobId !== "b5"), mine("a9", 1), ...others], groups, fixes: [fix] }).fixes;
	assert.deepEqual([thin.beforeRuns, thin.status, thin.worked], [4, "observing", false], "another automation's runs before it count for nothing either");
});

test("telemetry rejects unknown causes and strips every text-bearing field", () => {
	assert.equal(cleanTouch({ runId: "run", cause: "merge", at: NOW }), null);
	const clean = cleanTouch({ runId: "run", cause: "steer", at: NOW, question: "secret question", instruction: "secret" });
	assert.ok(clean);
	assert.ok(!JSON.stringify(clean).includes("secret"));
	assert.equal(cleanTouch({ runId: "run", cause: "steer", at: NOW, target: "<script>" }), null);
});

// Issue #811: a job id comes back after a lost queue and a hand redelivery, while the touch index keeps the older job's
// events under it. An event counts against a run only from the run's job creation time on (`jobCreatedAt`, less the
// clock skew); a lower bound, so a late answer and a touch during an earlier, stalled attempt still count, and a record
// without the time applies none. The scope and project streaks still read every event.
test("an older job's touches under a reused id do not count against the new run; its own late and stalled-attempt touches do (#811)", () => {
	const created = NOW - 2 * DAY;
	const reused = record("reused", 1, { jobCreatedAt: new Date(created).toISOString(), startedAt: new Date(created + 3 * 3600_000).toISOString() });
	const older = event("reused", "steer", 20);
	assert.deepEqual(compute({ records: [reused], events: [older] }).touchedRunIds, [], "the older job's steer is not this run's");
	assert.deepEqual(compute({ records: [reused], events: [{ ...older, at: created - 4 * 60_000 }] }).touchedRunIds, ["reused"], "within the clock skew it is");
	assert.deepEqual(compute({ records: [reused], events: [{ ...older, at: created - 6 * 60_000 }] }).touchedRunIds, [], "past the skew it is not");
	const stalled = event("reused", "cancel", 0, { at: created + 3600_000 });
	const late = event("reused", "question-answer", 0, { at: NOW - 3600_000 });
	for (const [label, own] of [["a cancel during an earlier, stalled attempt, before this record's start", stalled], ["an answer after the run ended", late]]) {
		const result = compute({ records: [reused], events: [older, own] });
		assert.deepEqual(result.touchedRunIds, ["reused"], label);
		assert.equal(result.causes.find((c) => c.cause === own.cause).count, 1, `${label}: the first cause is the run's own`);
		assert.equal(result.causes.find((c) => c.cause === "steer").count, 0, `${label}: never the older job's`);
	}
	assert.equal(compute({ records: [reused], events: [event("reused", "question-answer", 20, { answerSource: "draft", draftRunId: "helper-old" }), stalled] }).totals.draftAnswers, 0, "the older job's drafted answer is not this run's");
	const parked = record("parked", 1, { reason: "awaiting-input", parkedAt: NOW - DAY, jobCreatedAt: new Date(NOW - DAY - 600_000).toISOString() });
	assert.equal(compute({ records: [parked], events: [event("parked", "question-answer", 20)] }).totals.pending, 1, "the older job's answer does not close the new run's wait");
	const { jobCreatedAt: _created, ...unbounded } = reused;
	assert.deepEqual(compute({ records: [unbounded], events: [older] }).touchedRunIds, ["reused"], "a record without the time applies no bound, as before");
	const streak = compute({ records: [reused], events: [older] });
	assert.equal(streak.projects[0].repositories[0].lastTouchAt, older.at, "the repository's streak still counts it as activity in that repository");
});

// Issue #811: the bound holds every per-run read, not only the counts. A record's own cancel or steer stands in for its
// index event only while the run has none of its own, so an older job's event of that cause under the id must not take
// that place and then be dropped by the bound. An older job's wait end does not end the new run's wait either.
test("an older job's cancel, steer or wait end under a reused id answers for none of the new run's own evidence (#811)", () => {
	const created = NOW - 2 * DAY;
	const reused = (extra) => record("reused", 1, { outcome: "failed", jobCreatedAt: new Date(created).toISOString(), ...extra });
	for (const [label, rec, older] of [
		["its own operator cancel", reused({ reason: "operator-cancel" }), event("reused", "cancel", 20)],
		["its own delivered steer", reused({ steered: { delivered: 1 } }), event("reused", "steer", 20)],
	]) {
		const result = compute({ records: [rec], events: [older] });
		assert.deepEqual(result.touchedRunIds, ["reused"], label);
		assert.equal(result.causes.find((c) => c.cause === older.cause).count, 1, `${label}: the run's own cause`);
	}
	const parked = record("parked", 1, { reason: "awaiting-approval", parkedAt: NOW - DAY, jobCreatedAt: new Date(NOW - DAY - 600_000).toISOString() });
	for (const reason of WAIT_END_REASONS) {
		const { totals } = compute({ records: [parked], events: [{ type: "wait-end", reason, runId: "parked", at: NOW - 20 * DAY }] });
		assert.equal(totals.pending, 1, `${reason}: the older job's wait end does not end the new run's wait`);
		assert.equal(totals.waitingHours, 24, reason);
	}
	// The run's own wait end still ends it.
	assert.equal(compute({ records: [parked], events: [{ type: "wait-end", reason: WAIT_END_REASONS[0], runId: "parked", at: NOW - DAY / 2 }] }).totals.pending, 0);
});
