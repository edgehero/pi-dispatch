import assert from "node:assert/strict";
import { test } from "node:test";
import { computeOutcomes } from "@edgehero/pi-dispatch/outcomes";
import { ADVICE_BAR, COMPARE_AT_LEAST, beats, compareModels, comparisonForAgent } from "../src/model-comparison.mjs";
import { OPUS, POOL_A, POOL_B, SONNET, comparisonWorld, followed } from "./helpers/comparison-fixture.mjs";

// Issue #1313: what each model delivered on the same work, against numbers counted by hand (`POOL_WORK` says how).

const NOW = Date.parse("2026-12-24T10:00:00.000Z");
const DAY = 86_400_000;
const at = (over = {}, world = comparisonWorld(NOW)) => compareModels({ ...world, now: NOW, ...over });
const rowIn = (c, group, ref) => c.groups.find((g) => g.group === group).rows.find((r) => r.ref === ref);

test("a pool of two with 60 followed runs comes to the hand count, and says it is randomized", () => {
  const world = comparisonWorld(NOW);
  assert.equal(world.records.filter((r) => r.modelWhy === "random").length, 60);
  const c = at({}, world);
  const group = c.groups.find((g) => g.group === "pool:2");
  assert.deepEqual([group.randomized, group.otherPool, group.rows.length], [true, 0, 2]);
  const [a, b] = [POOL_A, POOL_B].map((ref) => rowIn(c, "pool:2", ref));
  assert.deepEqual([a.runs, b.runs], [34, 26]);
  assert.deepEqual([a.pulls.opened, a.pulls.merged, a.pulls.decided, a.pulls.firstPass, a.pulls.firstPassOf, a.pulls.sentBack], [28, 25, 27, 21, 25, 4]);
  assert.deepEqual([b.pulls.opened, b.pulls.merged, b.pulls.decided, b.pulls.firstPass, b.pulls.firstPassOf, b.pulls.sentBack], [22, 13, 21, 10, 13, 3]);
  assert.deepEqual([a.pulls.mergeShare, b.pulls.mergeShare, a.pulls.firstPassShare], [25 / 27, 13 / 21, 21 / 25]);
  // A repair is paid by the model whose first push needed it, whichever model made the repair.
  assert.deepEqual([a.pulls.paidPerMergedMicros, b.pulls.paidPerMergedMicros], [280_000, 646_154]);
  assert.equal(a.pulls.stood + a.pulls.reverted, a.pulls.merged);
  assert.equal(a.pulls.stood + b.pulls.stood + a.pulls.reverted + b.pulls.reverted, 38);
});

test("what a plan carried is no money paid, and stands apart at list price", () => {
  const c = at({}, comparisonWorld(NOW, { plan: [POOL_A] }));
  const a = rowIn(c, "pool:2", POOL_A);
  // Three of A's merged ones had a follow-up on B, which was billed: 3 x 0.60 over 25.
  assert.deepEqual([a.pulls.paidPerMergedMicros, a.pulls.listPerMergedMicros], [72_000, 280_000]);
});

test("a role with one skill is compared apart from the pool, not randomized, and one with a project's own model apart from the default", () => {
  const c = at();
  const g = c.groups.find((x) => x.kind === "role");
  assert.deepEqual([g.role, g.flow, g.scope, g.randomized, g.rows.map((r) => [r.ref, r.pulls.merged, r.pulls.decided])], ["editor", "fix", "default", false, [[OPUS, 24, 30], [SONNET, 23, 29], [POOL_B, 3, 4]]]);
  const world = comparisonWorld(NOW);
  const own = at({ roles: [...world.roles, { scope: "api", role: "editor", model: SONNET }] }, world);
  assert.deepEqual(own.groups.filter((x) => x.kind === "role").map((x) => x.scope), ["api"]);
  assert.equal(own.advice.find((x) => x.kind === "role"), undefined, "the project's own model is the cheaper one, so nothing beats it");
});

test("a model with fewer than ten merged or closed is marked too few, and is never advised", () => {
  const few = rowIn(at(), "role:editor:fix:default", POOL_B);
  assert.deepEqual([COMPARE_AT_LEAST, few.pulls.decided, few.pulls.enough], [10, 4, false]);
  assert.equal(rowIn(at(), "role:editor:fix:default", SONNET).pulls.enough, true);
});

test("the advice names the model that is better by the bar, with one step of the weights, and nothing below it", () => {
  const c = at();
  assert.deepEqual(c.advice.map((a) => [a.kind, a.by, a.to.ref, a.from.ref]), [["pool", "cheaper", POOL_A, POOL_B], ["role", "cheaper", SONNET, OPUS]]);
  assert.deepEqual([c.advice[0].weights, c.advice[0].moved, c.advice[0].shareWas, c.advice[0].shareNew], [{ [POOL_A]: 2, [POOL_B]: 1 }, POOL_A, 50, 67]);
  const row = (merged, decided, paid, costUnknown = 0) => ({ pulls: { merged, decided, paidPerMergedMicros: paid, costUnknown } });
  assert.equal(beats(row(16, 20, 85), row(17, 20, 100)), "cheaper", "5 points lower and 15% cheaper is on the bar");
  assert.equal(beats(row(15, 20, 85), row(17, 20, 100)), null, "10 points lower");
  assert.equal(beats(row(16, 20, 86), row(17, 20, 100)), null, "14% cheaper");
  assert.equal(beats(row(16, 19, 10), row(17, 20, 100)), null, "19 on one side");
  assert.equal(beats(row(19, 20, 100), row(17, 20, 100)), "better", "the same cost and 10 points higher");
  assert.equal(beats(row(18, 20, 100), row(17, 20, 100)), null, "5 points higher at the same cost");
  assert.equal(beats(row(20, 20, 101), row(10, 20, 100)), null, "better and dearer is a person's to weigh");
  assert.equal(beats(row(20, 20, 0), row(17, 20, 0)), "better", "two plans, neither billed");
  assert.equal(beats(row(20, 20, 10, 1), row(10, 20, 100)), null, "a mean over a part decides nothing");
  assert.deepEqual(ADVICE_BAR, { decided: 20, sharePointsLower: 5, cheaperPercent: 15, sharePointsHigher: 10 });
});

test("a weight above one is halved, and a pool at its top weight gets no advice", () => {
  const world = comparisonWorld(NOW);
  const selection = (weights) => ({ pools: [{ ...world.pools[0], selection: { ...world.pools[0].selection, weights } }] });
  assert.deepEqual(at(selection({ [POOL_A]: 1, [POOL_B]: 5 }), world).advice[0].weights, { [POOL_A]: 1, [POOL_B]: 2 });
  assert.deepEqual(at(selection({ [POOL_A]: 60, [POOL_B]: 1 }), world).advice.filter((a) => a.kind === "pool"), []);
});

/** The world with more run records in it, and the report a deployment would make of them; `outcomes` for the ones that were followed. */
function withRecords(world, more, { outcomes = [], drop = [] } = {}) {
  const records = [...world.records.filter((r) => !drop.includes(r.jobId)), ...more], kept = [...world.outcomes.filter((o) => !drop.includes(o.runId)), ...outcomes];
  const report = { ...computeOutcomes({ outcomes: kept, records, nowMs: NOW, windowDays: 90, coverage: { fromMs: NOW - 90 * DAY, touchFromMs: NOW - 90 * DAY } }), state: "ready" };
  return { ...world, records, outcomes: kept, report, join: Object.fromEntries(records.map((r) => [r.jobId, { index: r.triggerIndex }])) };
}
const later = (record, ms) => ({ startedAt: new Date(Date.parse(record.startedAt) + ms).toISOString(), jobCreatedAt: new Date(Date.parse(record.jobCreatedAt) + ms).toISOString(), endedAt: new Date(Date.parse(record.endedAt) + ms).toISOString() });

test("no advice on a cost that is too low: a repair nobody followed makes its pull request's cost not known, and one that names no item leaves all in doubt", () => {
  const world = comparisonWorld(NOW);
  const role = (c) => c.advice.filter((a) => a.kind === "role").map((a) => a.to.ref);
  assert.deepEqual([role(at({}, world)), at({}, world).costsUncertain], [[SONNET], false]);
  // Each of Sonnet's pull requests had a repair for $2, an hour later, on a machine that follows nothing.
  const own = world.records.filter((r) => r.modelRole === "editor" && `${r.provider}/${r.model}` === SONNET);
  const repair = (r, i, over = {}) => ({ ...r, ...later(r, 3_600_000), jobId: `gh-other-${i}`, host: "mini2", tokens: { cost: 2 }, dollars: { settledMicros: 2_000_000 }, ...over });
  const all = at({}, withRecords(world, own.map((r, i) => repair(r, i))));
  const row = rowIn(all, "role:editor:fix:default", SONNET);
  assert.deepEqual([row.pulls.merged, row.pulls.costUnknown, row.pulls.paidPerMergedMicros], [23, 23, null]);
  assert.deepEqual([role(all), all.costsUncertain, all.historyShort], [[], true, true]);
  const one = at({}, withRecords(world, [repair(own[0], 0)]));
  assert.deepEqual([rowIn(one, "role:editor:fix:default", SONNET).pulls.costUnknown, role(one)], [1, []], "a mean over a part advises nothing either");
  const nameless = at({}, withRecords(world, [repair(own[0], 0, { target: "acme/web" })]));
  const doubt = rowIn(nameless, "role:editor:fix:default", SONNET).pulls;
  assert.ok(doubt.costInDoubt > 0); assert.deepEqual([doubt.costUnknown, doubt.paidPerMergedMicros, role(nameless), nameless.costsUncertain], [0, 380_000, [], true]);
  const elsewhere = at({}, withRecords(world, [repair(own[0], 0, { target: "acme/web#99999" })]));
  assert.deepEqual([role(elsewhere), elsewhere.costsUncertain], [[SONNET], false], "a run on another item pushes to another branch");
});

test("a run a recovery ended is one run, at what all of its attempts cost and took", () => {
  const world = comparisonWorld(NOW);
  const before = rowIn(at({}, world), "role:editor:fix:default", SONNET);
  // Every one of Sonnet's runs was handed over once, at the cost, the turns and the time of the run that ended it.
  const own = world.records.filter((r) => r.modelRole === "editor" && `${r.provider}/${r.model}` === SONNET);
  const ended = own.map((r) => ({ ...r, jobId: `${r.jobId}.r1`, recoveryOf: r.jobId })), handed = own.map((r) => ({ ...r, ...later(r, -3_600_000), reason: "recovery-enqueued", outcome: "failed" }));
  const ids = own.map((r) => r.jobId);
  const outcomes = world.outcomes.filter((o) => ids.includes(o.runId)).map((o) => ({ ...o, runId: `${o.runId}.r1` }));
  const after = rowIn(at({}, withRecords(world, [...ended, ...handed], { outcomes, drop: ids })), "role:editor:fix:default", SONNET);
  assert.deepEqual([after.runs, after.completed, after.pulls.merged, after.pulls.sentBack], [before.runs, before.completed, before.pulls.merged, 0]);
  assert.deepEqual([after.paidPerRunMicros, after.medianTurns, after.medianMs], [2 * before.paidPerRunMicros, 2 * before.medianTurns, 2 * before.medianMs]);
  const unpriced = rowIn(at({}, withRecords(world, [...ended, ...handed.map((r) => ({ ...r, tokens: null, dollars: undefined }))], { outcomes, drop: ids })), "role:editor:fix:default", SONNET);
  assert.deepEqual([unpriced.runs, unpriced.paidRuns, unpriced.paidPerRunMicros], [before.runs, 0, null], "an attempt with no price leaves the run without one");
  // A draw is one draw, whoever ended the run; and a recovery that still goes is no run yet.
  const drawn = world.records.filter((r) => r.modelWhy === "random").slice(0, 3), going = drawn.map((r) => ({ ...r, reason: "recovery-enqueued" }));
  const c = at({}, withRecords(world, going, { drop: drawn.map((r) => r.jobId) }));
  assert.equal(rowIn(c, "pool:2", POOL_A).runs, 34 - 3);
});

test("a pull request counts for the first run that pushed to it, not for one before it that changed nothing", () => {
  const world = comparisonWorld(NOW);
  // The first run of one of A's pull requests was B's, and pushed nothing: it named the pull request, and A's run after it made it.
  const mine = world.outcomes.find((o) => o.pullRequest !== null && o.delivery === "merged" && world.records.some((r) => r.jobId === o.runId && `${r.provider}/${r.model}` === POOL_A));
  const record = world.records.find((r) => r.jobId === mine.runId);
  const idle = { ...record, ...later(record, -60_000), jobId: "gh-idle", provider: "openai", model: "gpt-5" };
  const [a, b] = [POOL_A, POOL_B].map((ref) => rowIn(at({}, world), "pool:2", ref).pulls.opened);
  const world2 = withRecords(world, [idle], { outcomes: [{ ...mine, runId: "gh-idle", endedAt: idle.endedAt, change: "none", head: mine.head, firstPass: null }] });
  assert.deepEqual([POOL_A, POOL_B].map((ref) => rowIn(at({}, world2), "pool:2", ref).pulls.opened), [a, b]);
});

test("an advice keeps its digest while its own two rows stand, and loses it when one of them moves", () => {
  const digest = (world) => at({}, world).advice.find((a) => a.kind === "role").digest;
  const world = comparisonWorld(NOW);
  const first = digest(world);
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(digest({ ...world, records: [...world.records, { ...world.records[0], jobId: "gh-other", modelRole: undefined }] }), first);
  const more = followed([[SONNET, "first", 1]], { now: NOW, from: 9000, over: { flow: "fix", project: "api", modelRole: "editor" } });
  const records = [...world.records, ...more.records];
  const report = { ...computeOutcomes({ outcomes: [...world.outcomes, ...more.outcomes], records, nowMs: NOW, windowDays: 90, coverage: { fromMs: NOW - 90 * DAY, touchFromMs: NOW - 90 * DAY } }), state: "ready" };
  assert.notEqual(digest({ ...world, records, report }), first);
  // The other side counts too: the advice says both.
  const other = followed([[OPUS, "first", 1]], { now: NOW, from: 9100, over: { flow: "fix", project: "api", modelRole: "editor" } });
  const both = [...world.records, ...other.records];
  assert.notEqual(digest({ ...world, records: both, report: { ...computeOutcomes({ outcomes: [...world.outcomes, ...other.outcomes], records: both, nowMs: NOW, windowDays: 90, coverage: { fromMs: NOW - 90 * DAY, touchFromMs: NOW - 90 * DAY } }), state: "ready" } }), first);
  assert.notEqual(at({ days: 90 }, world).advice.find((a) => a.kind === "role").digest, first, "another range is another comparison");
});

test("only runs that did this pool's work count: another set of models, another automation, a canary and a replay do not", () => {
  const world = comparisonWorld(NOW);
  const other = { ...world.records[0], jobId: "gh-x1", modelSelection: { strategy: "random", candidates: [POOL_A, SONNET] } };
  const elsewhere = { ...world.records[0], jobId: "gh-x2" };
  const canary = { ...world.records[0], jobId: "gh-x3", canary: { role: "editor" } };
  const check = { ...world.records[0], jobId: "gh-x4", purpose: "model-pool-check" };
  const refused = { ...world.records[0], jobId: "gh-x5", exitCode: null };
  const c = at({ records: [...world.records, other, elsewhere, canary, check, refused], join: { ...world.join, "gh-x1": { index: 2 }, "gh-x2": { index: 4 }, "gh-x3": { index: 2 }, "gh-x4": { index: 2 }, "gh-x5": { index: 2 } } }, world);
  assert.equal(rowIn(c, "pool:2", POOL_A).runs, 34);
  assert.equal(c.groups[0].otherPool, 1);
});

test("the range counts what ended in it, a pull request by its first run", () => {
  const world = comparisonWorld(NOW);
  const old = followed([[POOL_A, "first", 5]], { now: NOW - 40 * DAY, from: 8000, spreadDays: 5, over: { modelWhy: "random", modelSelection: world.pools[0].selection } });
  const records = [...world.records, ...old.records];
  const report = { ...computeOutcomes({ outcomes: [...world.outcomes, ...old.outcomes], records, nowMs: NOW, windowDays: 90, coverage: { fromMs: NOW - 90 * DAY, touchFromMs: NOW - 90 * DAY } }), state: "ready" };
  const more = { ...world, records, report, join: { ...world.join, ...Object.fromEntries(old.records.map((r) => [r.jobId, { index: 2 }])) } };
  assert.deepEqual([rowIn(at({}, more), "pool:2", POOL_A).pulls.merged, rowIn(at({ days: 90 }, more), "pool:2", POOL_A).pulls.merged], [25, 30]);
  assert.equal(rowIn(at({ days: 90 }, more), "pool:2", POOL_A).runs, 39);
});

test("a run whose record is gone makes the comparison short in the days it ended in, and in no other", () => {
  const world = comparisonWorld(NOW);
  const old = followed([[POOL_A, "first", 1]], { now: NOW - 40 * DAY, from: 8000, spreadDays: 1 });
  const without = (outcomes, records) => ({ ...world, records, report: { ...computeOutcomes({ outcomes, records, nowMs: NOW, windowDays: 90, coverage: { fromMs: NOW - 90 * DAY, touchFromMs: NOW - 90 * DAY } }), state: "ready" } });
  const before = without([...world.outcomes, ...old.outcomes], world.records), inside = without(world.outcomes, world.records.slice(1));
  assert.ok(before.report.coverage.reasons.includes("run-records-missing"));
  assert.deepEqual([at({}, world), at({}, before), at({ days: 90 }, before), at({}, inside)].map((c) => c.historyShort), [false, false, true, true]);
});

test("with no outcomes read, runs and turns stand, no share is drawn and nothing is advised", () => {
  for (const state of ["unavailable", "off", "not-started"]) {
    const c = at({ report: { state } });
    const a = rowIn(c, "pool:2", POOL_A);
    assert.deepEqual([c.state, a.runs, a.pulls, c.advice], [state, 34, null, []]);
    assert.ok(a.medianTurns > 0 && a.medianMs === 540_000);
  }
  assert.equal(at({ report: null }).state, "unavailable");
  const none = at({ records: null });
  assert.deepEqual([none.unreadRuns, none.groups, none.advice, none.historyShort], [true, [], [], true]);
});

test("a history that starts inside the range, a mirror not read and a run nobody followed each make it short", () => {
  assert.equal(at().historyShort, false);
  assert.equal(at({ unread: true }).historyShort, true);
  assert.deepEqual([at({ wholeFromMs: NOW - 3 * DAY }).historyShort, at({ wholeFromMs: NOW - 3 * DAY }).historyFromMs], [true, NOW - 3 * DAY]);
  assert.equal(at({ wholeFromMs: NOW - 80 * DAY }).historyShort, false);
  const world = comparisonWorld(NOW);
  assert.equal(at({ report: { ...world.report, coverage: { ...world.report.coverage, reasons: ["runs-not-followed"] } } }, world).historyShort, true);
  assert.equal(at({ report: { ...world.report, coverage: { ...world.report.coverage, fromMs: NOW - 5 * DAY } } }, world).followedFromMs, NOW - 5 * DAY);
});

test("an agent gets whole numbers, model references and closed words, and no digest to adopt with", () => {
  const got = comparisonForAgent(at());
  const text = JSON.stringify(got);
  assert.ok(!/digest|jobId|gh-|acme|mini1/.test(text), text.slice(0, 200));
  assert.deepEqual(got.advice.map((a) => [a.kind, a.by, a.to, a.from]), [["pool", "cheaper", POOL_A, POOL_B], ["role", "cheaper", SONNET, OPUS]]);
  assert.deepEqual(got.advice.map((a) => a.moved), [POOL_A, undefined], "whose weight moves, so an agent reads the sentence an operator reads");
  assert.deepEqual([got.costsUncertain, got.groups[0].rows[0].pulls.costInDoubt], [false, 0]);
  assert.deepEqual([got.groups[0].rows[0].pulls.merged, got.groups[0].rows[0].pulls.decided, got.bar.decided, got.comparedFrom], [25, 27, 20, 10]);
  assert.equal(comparisonForAgent(null), null);
  assert.equal(comparisonForAgent(at({ report: null })).groups[0].rows[0].pulls, null);
});

test("where a pool has a version for a project, a run counts for the version its project draws from, and for one alone", () => {
  const world = comparisonWorld(NOW), [pool] = world.pools;
  const records = world.records.map((r, i) => (r.modelWhy === "random" ? { ...r, project: i % 2 === 0 ? "web" : "api" } : r));
  const version = (scope) => ({ ...pool, part: "work", shared: { name: "strong", scope } });
  const c = at({ records, pools: [version("default"), version("web")] }, world);
  const runs = (scope) => c.groups.find((g) => g.shared?.scope === scope).rows.reduce((n, row) => n + row.runs, 0);
  const web = records.filter((r) => r.modelWhy === "random" && r.project === "web").length;
  assert.deepEqual([runs("web"), runs("default")], [web, 60 - web]);
  // A review's record names no project, so its versions are counted together and say so.
  const reviews = Array.from({ length: 4 }, (_, i) => ({ ...world.records[0], jobId: `gh-r${i}`, purpose: "merge-review", flow: "review", project: null, modelSelection: { ...pool.selection, pool: "strong" } }));
  const review = (scope) => ({ ...version(scope), part: "review", flow: "review" });
  const d = at({ records: [...world.records, ...reviews], pools: [review("default"), review("web")] }, world);
  assert.deepEqual(d.groups.filter((g) => g.part === "review").map((g) => [g.together, g.rows.reduce((n, row) => n + row.runs, 0)]), [[true, 4], [true, 4]]);
});

test("the same model with another agent is a row of its own, and no advice counts it (issue #1778)", () => {
  const world = comparisonWorld(NOW), drawn = world.records.filter((r) => r.modelWhy === "random" && `${r.provider}/${r.model}` === POOL_A).map((r) => r.jobId);
  const with_ = (ids) => at({ records: world.records.map((r) => (ids.includes(r.jobId) ? { ...r, agent: "antigravity" } : r)) }, world);
  const rows = with_(drawn.slice(0, 5)).groups.find((g) => g.group === "pool:2").rows;
  assert.deepEqual(rows.map((r) => [r.ref, r.agent ?? null, r.runs]).sort((a, b) => a[2] - b[2]), [[POOL_A, "antigravity", 5], [POOL_B, null, 26], [POOL_A, null, 29]]);
  assert.deepEqual([at({}, world), with_(drawn)].map((c) => c.advice.some((a) => a.kind === "pool")), [true, false], "all of the better one's runs were another agent's, so pi's share of it is not advised");
});
