import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePauseWindows, windowEndAt } from "@edgehero/pi-dispatch/pause-windows";
import { activeMatchesTrigger } from "../src/trigger-match.mjs";
import { triggerListOf, recordMatchesTrigger, scheduledOccurrences, quietIntervals, TRIGGER_LIST_LIMITS } from "../src/trigger-list.mjs";
import { attributeRunsToTriggers, joinRunsToTriggers } from "../src/read-model.mjs";
import { parseRunFilter, runMatches, triggerFilterValueOf } from "../src/run-filter.mjs";

const NOW = Date.UTC(2026, 9, 30, 12);
const DAY = 86400_000;
const rule = (over = {}) => ({ index: 0, type: "label", forge: "github", flow: "fix", any: ["pi"], ...over });
const record = (over = {}) => ({ jobId: "gh-a", kind: "github", triggerIndex: 0, triggerType: "label", flow: "fix", startedAt: new Date(NOW - 3600_000).toISOString(), endedAt: new Date(NOW - 3000_000).toISOString(), outcome: "completed", provider: "provider", model: "model", tokens: { cost: 0.25, metered: true, input: 1, output: 1, total: 2, calls: 1 }, ...over });
const snapshot = (triggers = [rule()], extra = {}) => ({ triggers: { triggers, count: triggers.length }, schedulers: [], pauseWindows: { windows: [] }, ...extra });
// A list the caller read whole (`coverage.whole`), unless a test says otherwise: a count is bare only then.
const build = (extra = {}) => triggerListOf({ snapshot: snapshot(), records: [], coverage: { whole: true }, now: NOW, ...extra });

// Issue #1144: a GitLab merge request a label matched is recorded `triggerType: "label"` (the receiver's match) while its
// trigger's type is `pull_request`, so every join of a run to its trigger dropped it. The records as the worker writes
// them (no target type, the target spelled `<repo><sep><number>`), through each real join, beside the shapes that keep
// their answer: GitHub's and Forgejo's pull requests, a GitLab issue a label matched, and a cron run.
test("each join of a run to its trigger counts a GitLab merge request a label matched as its pull_request trigger's run, and every other shape as before (issue #1144)", () => {
  const triggers = [
    { index: 0, type: "pull_request", forge: "gitlab", flow: "plan", any: ["pi:ask"] },
    { index: 1, type: "pull_request", forge: "github", flow: "review" },
    { index: 2, type: "pull_request", forge: "forgejo", flow: "review" },
    { index: 3, type: "label", forge: "gitlab", flow: "fix", any: ["pi:fix"] },
    { index: 4, type: "cron", id: "nightly", forge: "local", flow: "tidy" },
  ];
  const rows = [
    ["a GitLab merge request a label matched", record({ jobId: "gl-mr", kind: "gitlab", target: "group/proj!12", triggerIndex: 0, triggerType: "label" }), 0],
    ["a GitHub pull request", record({ jobId: "gh-pr", kind: "github", target: "org/repo#5", triggerIndex: 1, triggerType: "pull_request" }), 1],
    ["a Forgejo pull request", record({ jobId: "fj-pr", kind: "forgejo", target: "org/repo#6", triggerIndex: 2, triggerType: "pull_request" }), 2],
    ["a GitLab issue a label matched", record({ jobId: "gl-issue", kind: "gitlab", target: "group/proj#7", triggerIndex: 3, triggerType: "label" }), 3],
    ["a cron run", record({ jobId: "repeat:nightly:1760000000000", kind: "local", target: "local:site", triggerIndex: undefined, triggerType: undefined }), 4],
  ];
  const joined = joinRunsToTriggers({ records: rows.map(([, r]) => r), triggerCount: triggers.length, triggerTypes: Object.fromEntries(triggers.map((t) => [t.index, t.type])), triggers });
  const attributed = attributeRunsToTriggers({ records: rows.map(([, r]) => r), triggers });
  for (const [what, r, index] of rows) {
    const t = triggers[index];
    assert.equal(recordMatchesTrigger(r, t), true, `${what}: the trigger list's join`);
    assert.equal(attributed.byJobId[r.jobId]?.index, index, `${what}: the cost join`);
    if (t.type !== "cron") {
      // The trigger page links its runs by `<row>:<forge>:<type>`, and a runs list offers a record's own trigger the same way.
      const link = parseRunFilter(new URLSearchParams(`trigger=${index}:${t.forge}:${t.type}`)).filter;
      assert.equal(runMatches(r, link), true, `${what}: the trigger page's runs link`);
      assert.equal(triggerFilterValueOf(r), `${index}:${t.forge}:${t.type}`, `${what}: the value the runs list offers`);
    }
  }
  assert.deepEqual(Object.fromEntries(Object.entries(joined.byIndex).map(([i, v]) => [i, v.runs])), { 0: 1, 1: 1, 2: 1, 3: 1 }, "the graph's join: a cron run is attributed by its scheduler id, not here");
  // Not across shapes: the merge request's run is not the GitLab label rule's, nor the GitHub pull request rule's.
  assert.equal(recordMatchesTrigger(rows[0][1], triggers[3]), false);
  assert.equal(recordMatchesTrigger({ ...rows[0][1], triggerIndex: 1, kind: "github" }, triggers[1]), false, "GitHub's `#` names no merge request");
});

test("saved index, type and forge attribute history; a shared flow or mismatched index/type/forge do not", () => {
  const t = rule();
  assert.equal(recordMatchesTrigger(record(), t), true);
  for (const over of [{ triggerIndex: undefined }, { triggerIndex: 1 }, { triggerType: "comment" }, { kind: "gitlab" }]) assert.equal(recordMatchesTrigger(record(over), t), false);
  const cron = rule({ index: 6, type: "cron", id: "nightly" });
  assert.equal(recordMatchesTrigger(record({ jobId: "repeat:nightly:123", kind: "local" }), cron), true);
  assert.equal(recordMatchesTrigger(record({ jobId: "manual:nightly:456", kind: "local" }), cron), true);
  for (const over of [{ jobId: "repeat:other:123", kind: "local" }, { jobId: "repeat:nightly:123", kind: "github" }, { jobId: "local-cli", kind: "local" }]) assert.equal(recordMatchesTrigger(record(over), cron), false);
  // A record's cron id is read at any length: every release before issue #761 took a cron id of any length.
  const long = { ...cron, id: "n".repeat(500) };
  assert.equal(recordMatchesTrigger(record({ jobId: `repeat:${long.id}:123`, kind: "local" }), long), true);
  assert.equal(recordMatchesTrigger(record({ jobId: `manual:${long.id}:60000`, kind: "local" }), long), true);
});

test("statistics use the 30-day range and separate UTC Monday spend from the rolling strip, deduplicating newest records", () => {
  const records = [record(), record({ jobId: "other", triggerIndex: 5 }), record({ jobId: "old", endedAt: new Date(NOW - 31 * DAY).toISOString() }), record({ jobId: "last-week", endedAt: "2026-10-25T20:00:00Z" }), record({ jobId: "future", endedAt: new Date(NOW + DAY).toISOString() }), record({ endedAt: new Date(NOW - 2 * DAY).toISOString(), tokens: null })];
  const got = build({ records });
  assert.equal(got.rows[0].stats.runs30d, 2);
  assert.equal(got.rows[0].stats.weekRuns, 1);
  assert.equal(got.rows[0].stats.weekCostMicros, 250000);
  assert.equal(got.rows[0].stats.costIncomplete, false, "the older duplicate must not overwrite the current metered record");
  assert.equal(got.rows[0].lastRun.jobId, "gh-a");
  assert.equal(got.rows[0].stats.incomplete, false);
  assert.equal(got.weekStart, Date.UTC(2026, 9, 26));
  assert.equal(got.week.start, Date.UTC(2026, 9, 30));
  assert.equal(got.week.end - got.week.start, 7 * DAY);
});

test("missing history stays unknown, an unread or cut view is a lower bound, a read one is whole, and missing configuration is not zero rules", () => {
  const missing = build({ records: null });
  assert.equal(missing.rows[0].stats.runs30d, null);
  assert.equal(missing.stats.weekCostMicros, null);
  assert.equal(missing.coverage.complete, false);
  assert.deepEqual([missing.rows[0].stats.unread, missing.rows[0].stats.incomplete, missing.stats.unread], [true, true, true]);
  // Issue #988: WHOLE is the caller's word, from a reader that knows its own bound. A count is itself only over a
  // list that has it; nothing else makes one bare, and least of all no mark being set.
  const whole = build({ records: [record()], coverage: { whole: true } });
  assert.deepEqual([whole.rows[0].stats.unread, whole.rows[0].stats.incomplete, whole.stats.unread, whole.stats.incomplete], [false, false, false, false]);
  assert.ok(!/lower bounds/.test(whole.problems.join(" ")));
  for (const coverage of [{}, { complete: false }, { complete: true }, { partial: false, truncated: false }, { whole: false }, { whole: "yes" }]) {
    const read = build({ records: [record()], coverage });
    assert.deepEqual([read.rows[0].stats.unread, read.rows[0].stats.incomplete, read.stats.unread, read.stats.incomplete], [false, true, false, true], JSON.stringify(coverage));
    assert.match(read.problems.join(" "), /Counts and spend are lower bounds: the run history was not read whole\./, JSON.stringify(coverage));
  }
  assert.match(build({ records: [record()], coverage: { cut: "the fleet may hold more runs than the 1,000 read" } }).problems.join(" "), /lower bounds: the fleet may hold more runs than the 1,000 read\./);
  // UNREAD, each way a side of the history is not read: this host's scan failed, the snapshot is the files' alone, the
  // fleet's mirror did not answer. A zero is then not known.
  const snapshotOf = (over) => ({ ...snapshot(), ...over });
  // Each with the one clause that names its cause, whatever the caller says of whole.
  for (const [what, args, why] of [
    ["a side the caller says did not answer", { coverage: { whole: true, partial: true } }, "a part of the run history could not be read"],
    ["a side the caller names", { coverage: { whole: true, partial: "this host's run records could not be read" } }, "this host's run records could not be read"],
    ["a snapshot of the files alone", { snapshot: snapshotOf({ schedulersUnread: true }) }, "Valkey could not be read, so the fleet's run records were not"],
    ["a mirror that did not answer", { snapshot: snapshotOf({ runMirror: "unreachable (Command timed out)" }) }, "the fleet's run records could not be read"],
  ]) {
    const unread = build({ records: [record()], ...args });
    assert.deepEqual([unread.stats.unread, unread.stats.incomplete], [true, true], what);
    assert.ok(unread.problems.includes(`Counts and spend are lower bounds: ${why}.`), `${what}: ${unread.problems.join(" | ")}`);
  }
  // The newest runs' own mirror read is not this list's: its word for a cut there says nothing of a list read whole.
  for (const mirror of ["ok", "off", "truncated"]) assert.deepEqual([build({ records: [record()], snapshot: snapshotOf({ runMirror: mirror }) }).stats.incomplete], [false], mirror);
  // CUT at the record limit, whatever the caller says: exactly the limit is every record, and one more is a cut.
  const records = (n) => Array.from({ length: n }, (_, i) => record({ jobId: `gh-${i}`, endedAt: new Date(NOW - i * 1000).toISOString() }));
  const full = build({ records: records(TRIGGER_LIST_LIMITS.records) });
  assert.deepEqual([full.rows[0].stats.runs30d, full.rows[0].stats.incomplete, full.rows[0].stats.unread], [TRIGGER_LIST_LIMITS.records, false, false]);
  const cut = build({ records: records(TRIGGER_LIST_LIMITS.records + 1) });
  assert.equal(cut.rows[0].stats.runs30d, TRIGGER_LIST_LIMITS.records);
  assert.deepEqual([cut.rows[0].stats.incomplete, cut.rows[0].stats.unread], [true, false]);
  assert.ok(cut.problems.includes("Counts and spend are lower bounds: the run history holds more than the 1,000 runs counted here."), cut.problems.join(" | "));
  const unavailable = build({ snapshot: { triggers: { invalid: "unreadable" } }, records: null });
  assert.equal(unavailable.counts.all, null);
  assert.equal(unavailable.counts.schedule, null);
});

test("weekly spend keeps subscription classes and unknown cost separate from exact free refusals", () => {
  const got = build({ records: [record({ jobId: "paid" }), record({ jobId: "plan", provider: "plan-provider" }), record({ jobId: "unknown", tokens: null }), record({ jobId: "free", tokens: null, exitCode: null, budgetReserved: false })], subscriptions: [{ id: "team", provider: "plan-provider", models: ["*"] }] });
  assert.equal(got.stats.weekRuns, 4);
  assert.equal(got.stats.weekCostMicros, 250000);
  assert.equal(got.stats.costIncomplete, true);
  assert.equal(got.stats.weekCost.floor, true);
  const plan = build({ records: [record({ provider: "plan-provider" })], subscriptions: [{ id: "team", provider: "plan-provider", models: ["*"] }] });
  assert.equal(plan.stats.weekCost.class, "plan");
  assert.equal(plan.stats.weekCost.planId, "team");
  const free = build({ records: [record({ tokens: null, exitCode: null, budgetReserved: false })] });
  assert.equal(free.stats.weekCostMicros, 0);
  assert.equal(free.stats.costIncomplete, false);
});

test("grouping and chips use explicit options while prompt text and secret references never enter list facts", () => {
  const triggers = [rule({ instructions: "PRIVATE PROMPT", task: "PRIVATE TASK", secrets: { TOKEN: "PRIVATE REF" }, extra: "PRIVATE EXTRA", command: "review PRIVATE ARGUMENT" }), rule({ index: 1, type: "cron", id: "nightly", pattern: "0 3 * * *", replicas: 3, resume: true, awaitInput: true, models: ["p/m"], disarmed: { at: "2026-10-01T00:00:00Z", jobId: "gh-spent", other: "PRIVATE DISARM" } }), rule({ index: 2, forge: "gitlab", instructions: true, secrets: 2, secretsProfile: "work", secretBundle: false }), rule({ index: 3, type: "watch" })];
  const got = build({ snapshot: snapshot(triggers), records: [record({ arbitraryText: "PRIVATE RECORD" })] });
  assert.deepEqual(got.groups.map((g) => g.key), ["schedule", "github", "gitlab"]);
  assert.equal(got.counts.all, 3);
  assert.equal(got.counts.watch, 1);
  assert.equal(got.counts.spent, 1);
  assert.ok(got.rows[1].chips.some((c) => c.kind === "costs-more"));
  assert.ok(got.rows[1].chips.some((c) => c.kind === "asks"));
  assert.ok(got.rows[1].chips.some((c) => c.kind === "narrows"));
  assert.ok(got.rows[2].chips.some((c) => c.text === "2 secret variables via work"));
  assert.equal(got.rows[0].trigger.command, "review");
  assert.equal(got.rows[0].trigger.commandArgs, true);
  assert.doesNotMatch(JSON.stringify(got), /PRIVATE/);
});

test("published next fires survive unknown zones, health stays unknown without a scheduler, and a stalled counter wins", () => {
  const cron = rule({ type: "cron", id: "nightly", pattern: "0 3 * * *" });
  const got = build({ snapshot: snapshot([cron], { schedulers: [{ key: "nightly", pattern: "0 3 * * *", next: NOW + 1000 }], schedulerStalls: { nightly: 2 }, schedulerStallMax: 2 }) });
  assert.equal(got.next.at, NOW + 1000);
  assert.equal(got.rows[0].nextFire.health, "on-time");
  assert.equal(got.week.lanes[0].incomplete, true);
  assert.deepEqual(got.week.lanes[0].occurrences, [{ at: NOW + 1000, kind: "scheduled", published: true }]);
  const missing = build({ snapshot: snapshot([cron]) });
  assert.equal(missing.rows[0].nextFire.health, "unknown");
  assert.equal(missing.rows[0].nextFire.stalls, null);
  const stalled = build({ snapshot: snapshot([cron], { schedulerStalls: { nightly: 3 } }) });
  assert.equal(stalled.rows[0].nextFire.health, "stalled");
});

test("schedule projection uses the supplied host zone, supports seconds, crosses DST and caps dense patterns", () => {
  const start = Date.UTC(2026, 9, 30), end = start + 7 * DAY;
  const local = scheduledOccurrences({ pattern: "0 3 * * *", zone: "Europe/Amsterdam", start, end, now: NOW });
  assert.equal(local.occurrences[0].at, Date.UTC(2026, 9, 31, 2));
  const utc = scheduledOccurrences({ pattern: "0 3 * * *", zone: "UTC", start, end, now: NOW });
  assert.equal(utc.occurrences[0].at, Date.UTC(2026, 9, 31, 3));
  const dst = scheduledOccurrences({ pattern: "0 3 * * *", zone: "Europe/Amsterdam", start: Date.UTC(2026, 9, 24), end: Date.UTC(2026, 9, 27), now: Date.UTC(2026, 9, 24) });
  assert.deepEqual(dst.occurrences.map((o) => new Date(o.at).toISOString()), ["2026-10-24T01:00:00.000Z", "2026-10-25T02:00:00.000Z", "2026-10-26T02:00:00.000Z"]);
  const dense = scheduledOccurrences({ pattern: "* * * * * *", zone: "UTC", start, end, now: NOW });
  assert.equal(dense.occurrences.length, TRIGGER_LIST_LIMITS.occurrences);
  assert.equal(dense.incomplete, true);
  assert.equal(dense.occurrences[1].at - dense.occurrences[0].at, 1000);
  assert.equal(scheduledOccurrences({ pattern: "0 3 * * *", zone: null, start, end, now: NOW }).occurrences.length, 0);
});

test("elapsed cron ticks are not painted as observed runs, and only the matching cron record supplies a filled dot", () => {
  const cron = rule({ type: "cron", id: "nightly", pattern: "0 3 * * *" });
  const got = build({ snapshot: snapshot([cron], { schedulers: [{ key: "nightly", pattern: cron.pattern, next: NOW + 15 * 3600_000 }] }), records: [record({ jobId: "repeat:nightly:123", kind: "local" }), record({ jobId: "repeat:other:456", kind: "local" })], scheduleZones: { nightly: "UTC" } });
  const lane = got.week.lanes[0];
  assert.equal(lane.occurrences.filter((o) => o.kind === "ran").length, 1);
  assert.equal(lane.occurrences.find((o) => o.kind === "ran").jobId, "repeat:nightly:123");
  assert.ok(lane.occurrences.filter((o) => o.kind === "scheduled").every((o) => o.at >= NOW));
});

const window = (over = {}) => parsePauseWindows(JSON.stringify({ windows: [{ scope: "github:acme/web", from: "22:00", to: "06:00", tz: "Europe/Amsterdam", ...over }] }), "pause-windows.json")[0];

test("quiet bands preserve previous-day overnight qualification and date restrictions with clipped UTC edges", () => {
  const start = Date.UTC(2026, 9, 30), end = start + DAY;
  const w = window({ days: ["thu"], dateFrom: "2026-10-29", dateTo: "2026-10-29" });
  const got = quietIntervals(w, { start, end });
  assert.deepEqual(got.intervals, [{ start, end: Date.UTC(2026, 9, 30, 5) }]);
  const next = quietIntervals(w, { start: end, end: end + DAY });
  assert.deepEqual(next.intervals, []);
  const list = build({ snapshot: snapshot([], { pauseWindows: { windows: [window(), window({ scope: "*" }), window({ scope: "/srv/repo" })] } }) });
  assert.deepEqual(list.week.quiet.map((q) => q.affects), ["forge", "all", "local"]);
  assert.equal(list.week.quiet[0].scope, "github:acme/web");
});

test("formatter-cache projection agrees with the unchanged worker clock through DST gaps/folds and minute boundaries", () => {
  for (const w of [window({ from: "01:30", to: "03:15" }), window({ from: "02:30", to: "04:00" }), window({ tz: "America/New_York", from: "22:00", to: "02:30", days: ["sat", "sun"] })]) {
    const cache = new Map();
    for (const start of [Date.UTC(2026, 2, 29), Date.UTC(2026, 9, 25), Date.UTC(2026, 10, 1)]) {
      for (let minute = 0; minute < 24 * 60; minute += 7) {
        const at = start + minute * 60000;
        assert.equal(windowEndAt(w, at, cache), windowEndAt(w, at), `${w.tz} ${new Date(at).toISOString()}`);
      }
      const intervals = quietIntervals(w, { start, end: start + DAY, formatters: cache }).intervals;
      for (let minute = 0; minute < 24 * 60; minute += 7) {
        const at = start + minute * 60000;
        const until = windowEndAt(w, at);
        assert.equal(intervals.some((band) => band.start <= at && at < band.end), until !== null && until > at);
      }
    }
    assert.equal(cache.size, 1, "each projection reuses exactly its one timezone formatter");
  }
});

test("window and lane bounds disclose their cuts, and unbounded direct interval requests are refused", () => {
  const triggers = Array.from({ length: TRIGGER_LIST_LIMITS.lanes + 1 }, (_, index) => rule({ index, type: "cron", id: `c${index}`, pattern: "0 3 * * *" }));
  const windows = Array.from({ length: TRIGGER_LIST_LIMITS.quietWindows + 1 }, (_, i) => window({ scope: `github:acme/r${i}`, dateTo: "2020-01-01" }));
  const got = build({ snapshot: snapshot(triggers, { pauseWindows: { windows } }) });
  assert.equal(got.week.lanes.length, TRIGGER_LIST_LIMITS.lanes);
  assert.equal(got.week.lanesCut, 1);
  assert.equal(got.week.quiet.length, TRIGGER_LIST_LIMITS.quietWindows);
  assert.equal(got.week.quietCut, 1);
  assert.equal(quietIntervals(window(), { start: NOW, end: NOW + 8 * DAY }).incomplete, true);
});


test("a stale pattern or conflicting queue publications cannot lend a current row a next-fire claim", () => {
  const trigger = rule({ type: "cron", id: "nightly", pattern: "0 3 * * *" });
  for (const schedulers of [[{ key: "nightly", pattern: "0 4 * * *", next: NOW + 1000 }], [{ key: "nightly", pattern: trigger.pattern, next: NOW + 1000 }, { key: "nightly", pattern: trigger.pattern, next: NOW + 2000 }]]) {
    const got = build({ snapshot: snapshot([trigger], { schedulers }), scheduleZones: { nightly: "UTC" } });
    assert.equal(got.rows[0].nextFire.at, null);
    assert.equal(got.rows[0].nextFire.health, "unknown");
    assert.equal(got.rows[0].nextFire.zone, null);
    assert.ok(got.rows[0].nextFire.problem);
    assert.equal(got.next, null);
    assert.equal(got.week.lanes[0].occurrences.length, 0);
  }
});


test("a busy lane retains both observed and projected evidence while disclosing its cap", () => {
  const trigger = rule({ type: "cron", id: "busy", pattern: "* * * * * *" });
  const records = Array.from({ length: 800 }, (_, i) => record({ jobId: `repeat:busy:${i}`, kind: "local", endedAt: new Date(NOW - i * 1000).toISOString() }));
  const got = build({ snapshot: snapshot([trigger], { schedulers: [{ key: "busy", pattern: trigger.pattern, next: NOW + 1000 }] }), records, scheduleZones: { busy: "UTC" } });
  const lane = got.week.lanes[0];
  assert.equal(lane.occurrences.length, TRIGGER_LIST_LIMITS.occurrences);
  assert.ok(lane.occurrences.some((dot) => dot.kind === "ran"));
  assert.ok(lane.occurrences.some((dot) => dot.kind === "scheduled"));
  assert.equal(lane.incomplete, true);
  assert.ok(lane.problem);
});


test("a long selector is visibly cut rather than silently pretending the first names are the entire predicate", () => {
  const got = build({ snapshot: snapshot([rule({ any: Array.from({ length: 65 }, (_, i) => `label-${i}`) })]) });
  assert.equal(got.rows[0].trigger.any.length, 64);
  assert.equal(got.rows[0].trigger.displayCut, true);
  assert.match(got.rows[0].unknown.join(" "), /omitted/);
});


test("projection respects BullMQ's strictly-next boundary while a published tick at now remains real evidence", () => {
  const at = Date.UTC(2026, 9, 30);
  const projected = scheduledOccurrences({ pattern: "0 0 * * *", zone: "UTC", start: at, end: at + 7 * DAY, now: at });
  assert.equal(projected.occurrences[0].at, at + DAY);
  const trigger = rule({ type: "cron", id: "midnight", pattern: "0 0 * * *" });
  const got = build({ now: at, snapshot: snapshot([trigger], { schedulers: [{ key: "midnight", pattern: trigger.pattern, next: at }] }), scheduleZones: { midnight: "UTC" } });
  assert.ok(got.week.lanes[0].occurrences.some((dot) => dot.at === at && dot.published === true));
});

 test("saved row keys cannot distinguish a reused same-kind forge rule, and the view names that limitation", () => {
  const replacement = rule({ any: ["new-selector"], flow: "new-flow" });
  assert.equal(recordMatchesTrigger(record(), replacement), true, "records contain no selector fingerprint; adding a flow check would break real comment flow overrides");
  const got = build({ snapshot: snapshot([replacement]), records: [record()] });
  assert.equal(got.rows[0].stats.runs30d, 1);
  assert.match(got.problems.join(" "), /Editing or renumbering.*older configuration/);
});
 test("schedule owners only pass validated safe names from verified zone evidence", () => {
  const cron = rule({ type: "cron", id: "nightly", pattern: "0 3 * * *" });
  const snap = snapshot([cron], { schedulers: [{ key: "nightly", pattern: cron.pattern, next: NOW + 3600000 }] });
  const got = build({ snapshot: snap, scheduleZones: { nightly: { zone: "UTC", hosts: ["mini1", "build-3", "bad/private", "<unsafe>"] } } });
  assert.deepEqual(got.rows[0].nextFire.hosts, ["mini1", "build-3"]);
  assert.deepEqual(build({ snapshot: snapshot([cron]), scheduleZones: { nightly: { zone: "UTC", hosts: ["mini1"] } } }).rows[0].nextFire.hosts, []);
});

test("portfolio run option survives the safe rule projection and explains its budget-split write chip", () => {
  const got = build({ snapshot: snapshot([rule({ type: "cron", id: "portfolio", pattern: "0 6 * * 1", portfolio: true })]) });
  assert.equal(got.rows[0].trigger.portfolio, true);
  assert.ok(got.rows[0].chips.some(chip => chip.kind === "writes" && chip.text === "budget split"));
  const ordinary = build();
  assert.ok(!ordinary.rows[0].chips.some(chip => chip.text === "budget split"));
});

test("a lifted limit survives projection as its word, and reads as what may cost more, never as a narrowing (issue #1456)", () => {
  const chips = (over) => build({ snapshot: snapshot([rule(over)]) }).rows[0].chips.map(({ kind, text }) => [kind, text]);
  const lifted = build({ snapshot: snapshot([rule({ maxTurns: "none", maxCostUsd: "none" })]) }).rows[0];
  assert.deepEqual([lifted.trigger.maxTurns, lifted.trigger.maxCostUsd], ["none", "none"]);
  const said = chips({ maxTurns: "none", maxCostUsd: "none" });
  assert.deepEqual(said.filter(([kind]) => kind === "costs-more"), [["costs-more", "no turn limit"], ["costs-more", "no dollar limit of its own"]]);
  assert.ok(!said.some(([, text]) => text === "reviewed constraints"), JSON.stringify(said));
  assert.ok(chips({ maxTurns: "none", maxCostUsd: "none", models: ["anthropic/a"] }).some(([, text]) => text === "reviewed constraints"), "a model list still narrows beside it");
  assert.ok(!chips({ maxTurns: 40 }).some(([kind]) => kind === "costs-more"), "a number is no such thing");
  // A subscription allowance and an approved raise take no word.
  const other = build({ snapshot: snapshot([rule({ maxSubscriptionUsd: "none", gateBudgetRaiseUsd: "none" })]) }).rows[0].trigger;
  assert.deepEqual([Object.hasOwn(other, "maxSubscriptionUsd"), Object.hasOwn(other, "gateBudgetRaiseUsd")], [false, false]);
});

test("fractional reviewed dollar caps survive projection while invalid money is excluded", () => {
  const got = build({ snapshot: snapshot([rule({ maxCostUsd: 0.25, gateBudgetRaiseUsd: 0.5 })]) });
  assert.equal(got.rows[0].trigger.maxCostUsd, 0.25);
  assert.equal(got.rows[0].trigger.gateBudgetRaiseUsd, 0.5);
  assert.ok(got.rows[0].chips.some(chip => chip.kind === "narrows"));
  // Issue #1710: the file's reader hands every amount over as text, and a cap that was dropped here read as no cap at all.
  const written = build({ snapshot: snapshot([rule({ maxCostUsd: "2.00", maxSubscriptionUsd: "20", gateBudgetRaiseUsd: "0.5" })]) }).rows[0].trigger;
  assert.deepEqual([written.maxCostUsd, written.maxSubscriptionUsd, written.gateBudgetRaiseUsd], [2, 20, 0.5]);
  for (const value of [-0.5, Infinity, NaN, "-0.5", "1e3", "half", ""]) {
    const invalid = build({ snapshot: snapshot([rule({ maxCostUsd: value, gateBudgetRaiseUsd: value })]) });
    assert.ok(!Object.hasOwn(invalid.rows[0].trigger, "maxCostUsd"));
    assert.ok(!Object.hasOwn(invalid.rows[0].trigger, "gateBudgetRaiseUsd"));
  }
});


test("trigger lists show enabled merge permission without carrying its queue policy reference", () => {
  const got = build({ snapshot: snapshot([rule({ mayMerge: true, mayMergePolicy: "private-digest" })]) });
  assert.equal(got.rows[0].trigger.mayMerge, true);
  assert.ok(got.rows[0].chips.some((c) => c.text === "may merge"));
  assert.equal(JSON.stringify(got).includes("private-digest"), false);
  assert.equal(build().rows[0].trigger.mayMerge, undefined);
});

test("the trigger list retains a validated random pool as a policy without inventing a primary", () => {
  const modelSelection = { strategy: "random", candidates: ["openai/gpt-5", "anthropic/claude-haiku-4-5"] };
  const view = build({ snapshot: snapshot([rule({ modelSelection })]) });
  assert.deepEqual(view.rows[0].trigger.modelSelection, modelSelection);
  assert.equal(view.rows[0].trigger.provider, undefined);
  assert.equal(view.rows[0].trigger.model, undefined);
  // Issue #996: a weighted pool keeps its weights, a fresh copy, and one without them gains no key.
  const weighted = { ...modelSelection, weights: { "openai/gpt-5": 4 } };
  const kept = build({ snapshot: snapshot([rule({ modelSelection: weighted })]) }).rows[0].trigger.modelSelection;
  assert.deepEqual(kept, weighted);
  assert.notEqual(kept.weights, weighted.weights);
  assert.equal(Object.hasOwn(view.rows[0].trigger.modelSelection, "weights"), false);
});

test("list facts keep auxiliary grants distinct from the allowed ceiling and copy their array", () => {
  const auxiliaryModels = ["openrouter/google/gemini-4-neon"];
  const got = build({ snapshot: snapshot([rule({ models: ["anthropic/claude-opus-5-5", ...auxiliaryModels], auxiliaryModels })]) });
  assert.deepEqual(got.rows[0].trigger.auxiliaryModels, auxiliaryModels);
  assert.notEqual(got.rows[0].trigger.auxiliaryModels, auxiliaryModels);
});

test("issue #1008: a run on a subscription alone billed an exact $0, so the week's spend is complete and adds nothing for it", () => {
  const sub = record({ jobId: "sub", provider: "anthropic", model: "claude-opus-5-5", notionalProviders: ["anthropic"], tokens: { cost: 59.75, costNotional: 59.75, metered: true, input: 1, output: 1, total: 2, calls: 3 }, usage: { v: 1, truncated: 0, models: [{ provider: "anthropic", model: "claude-opus-5-5", calls: 3, cost: 59.75 }] } });
  const got = build({ records: [sub] });
  assert.equal(got.stats.weekCostMicros, 0);
  assert.equal(got.stats.costIncomplete, false, "no run of unknown cost");
  assert.equal(got.stats.weekCost.class, "subscription");
});

// Issue #1710: a job at work has no record yet; its row of the board says which automation queued it.
test("a job at work is an automation's by the row and the type it was queued with, and a schedule's by its id", () => {
  const label = { index: 1, type: "label", forge: "github" };
  const row = { jobId: "gh-1", kind: "github", target: "acme/web#1", triggerIndex: 1, triggerType: "label" };
  assert.equal(activeMatchesTrigger(row, label), true);
  for (const over of [{ triggerIndex: 2 }, { triggerType: "comment" }, { kind: "gitlab" }, { triggerIndex: undefined, triggerType: undefined }]) assert.equal(activeMatchesTrigger({ ...row, ...over }, label), false, JSON.stringify(over));
  const nightly = { index: 0, type: "cron", id: "nightly", runKind: "local" };
  assert.equal(activeMatchesTrigger({ jobId: "repeat:nightly:1764900000000" }, nightly), true);
  assert.equal(activeMatchesTrigger({ jobId: "repeat:weekly:1764900000000" }, nightly), false);
  assert.equal(activeMatchesTrigger({ jobId: "repeat:nightly:1764900000000" }, { ...nightly, forge: "github", repository: "acme/web" }), true, "a schedule on a repository");
  // A command's job is found by its own generation, so a row number alone never claims one.
  assert.equal(activeMatchesTrigger({ jobId: "local-1", triggerIndex: 1, triggerType: "label" }, { ...label, runKind: "local" }), false);
  for (const nothing of [null, undefined]) assert.equal(activeMatchesTrigger(nothing, label), false);
  assert.equal(activeMatchesTrigger(row, null), false);
});
