import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPageData } from "../src/console/pages.mjs";
import { runCostPanel, runEndedProps, runSession, runChain, runRelated, runLimits } from "../src/console/panels/run.mjs";
import { runRecovery, runRefused } from "../src/console/panels/run-live.mjs";
import { runChat, runResources, runModels, runSecrets, runActionsPanel } from "../src/console/panels/run.mjs";
import { runHeadline, runLiveProgress } from "../src/console/panels/run-live.mjs";
import { runSaid } from "./helpers/run-said.mjs";
import { runInbox } from "../src/console/panels/run-actions.mjs";
import { MESSAGES, inboxOf } from "./helpers/run-actions-goldens.mjs";
import { RECOVERY_CAP } from "@edgehero/pi-dispatch/recovery-queue";
import { REPLICAS_MAX } from "@edgehero/pi-dispatch/triggers";

const AT = Date.UTC(2026, 9, 28, 12);
const iso = (ms) => new Date(ms).toISOString();
const record = (extra = {}) => ({ jobId: "gh-747-r2", kind: "github", target: "acme/api#747", outcome: "failed", reason: "recovery-enqueued", host: "mini2", backend: "podman", startedAt: iso(AT - 120_000), endedAt: iso(AT - 60_000), triggerIndex: 2, triggerType: "comment", attempt: 1, checkpoints: { written: 3, failed: 1, skipped: 1 }, ...extra });
const view = (data, role = "operator") => ({ data, role, env: {}, query: { id: data.run?.record?.jobId ?? "gh-747-r2" }, now: AT, readOnly: false });

test("run context reads only capped sibling/recovery ids and matching current trigger metadata", async () => {
  const own = record({ replica: 2, replicas: REPLICAS_MAX });
  const reads = [];
  const fleet = {
    runById: async (id) => { reads.push(id); return { record: id === own.jobId ? own : { ...own, jobId: id } }; },
    runsPage: async () => ({ runs: [], next: null }),
    runTrigger: async (index, kind) => { assert.deepEqual([index, kind], [2, "comment"]); return { index, type: kind, phrase: "pi:fix", mcp: ["forge"], recover: true }; },
    runHolds: async () => [{ seq: 1, state: "settled-crashed", amountMicros: 2_000_000 }],
  };
  const data = await loadPageData("run", { id: own.jobId }, { fleet, now: () => AT });
  assert.equal(reads.length, 1 + REPLICAS_MAX - 1 + RECOVERY_CAP);
  assert.deepEqual(data.siblings.map((r) => r.jobId), ["gh-747-r1", "gh-747-r3"]);
  assert.deepEqual(data.recoveryRuns.map((r) => r.jobId), ["gh-747-r2", "gh-747-r2.r1", "gh-747-r2.r2"]);
  assert.equal(data.trigger.phrase, "pi:fix");
  const out = `${runEndedProps(view(data))}${runRelated(view(data))}`;
  assert.match(out, /row 3/); assert.match(out, /pi:fix/); assert.match(out, /as the triggers file says now/); assert.match(out, /forge/);
  assert.match(out, /gh-747-r1/);
  const tooMany = record({ replicas: 200, replica: 2, checkpoints: undefined, reason: null });
  reads.length = 0;
  await loadPageData("run", { id: tooMany.jobId }, { fleet: { ...fleet, runById: async (id) => (reads.push(id), { record: tooMany }) }, now: () => AT });
  assert.deepEqual(reads, [tooMany.jobId], "malformed replica counts cannot fan out unbounded reads");
});

test("the run page asks for a GitLab merge request a label matched as its pull_request trigger, and every other run by its own type (issue #1144)", async () => {
  for (const [what, extra, type] of [
    ["a GitLab merge request a label matched", { jobId: "gl-12", kind: "gitlab", target: "group/proj!12", triggerIndex: 0, triggerType: "label" }, "pull_request"],
    ["a GitLab issue a label matched", { jobId: "gl-7", kind: "gitlab", target: "group/proj#7", triggerIndex: 3, triggerType: "label" }, "label"],
    ["a GitHub pull request", { jobId: "gh-5", kind: "github", target: "org/repo#5", triggerIndex: 1, triggerType: "pull_request" }, "pull_request"],
  ]) {
    const own = record({ ...extra, reason: null, checkpoints: undefined, replica: undefined, replicas: undefined });
    const asked = [];
    await loadPageData("run", { id: own.jobId }, { now: () => AT, fleet: {
      runById: async () => ({ record: own }), runsPage: async () => ({ runs: [] }),
      runTrigger: async (index, kind) => { asked.push([index, kind]); return null; },
    } });
    assert.deepEqual(asked, [[extra.triggerIndex, type]], what);
  }
});

test("a recovery replica names the original sibling sandboxes, never the other replica's recovery suffix", async () => {
  const own = record({ jobId: "gh-747-r2.r1", recoveryOf: "gh-747-r2", replica: 2, replicas: 2 });
  const reads = [];
  const data = await loadPageData("run", { id: own.jobId }, { now: () => AT, fleet: {
    runById: async (id) => (reads.push(id), { record: id === own.jobId ? own : { ...own, jobId: id } }), runsPage: async () => ({ runs: [] }),
  } });
  assert.ok(reads.includes("gh-747-r1")); assert.ok(!reads.includes("gh-747-r1.r1"));
  assert.equal(data.siblings.length, 1);
});

test("refusal context uses published host floor, newest doctor and queue facts, with operator-only doctor command", async () => {
  const own = record({ outcome: "policy", reason: "backend-floor", budgetReserved: false, tokens: null, exitCode: null });
  const snapshot = { hostBudgets: [{ name: "mini2", queue: "pi-jobs@mini2", ttlAgeMs: 10_000, backends: { floor: { egress: "enforced" } } }],
    doctor: { hosts: [{ name: "mini2", ageMs: 60_000, counts: { fail: 2, warn: 1, ok: 4 }, checks: [{ id: "proxy", level: "fail", label: "The egress proxy is not running" }] }] },
    queueCounts: [{ queue: "pi-jobs@mini2", counts: { waiting: 4, active: 1 } }],
  };
  const data = await loadPageData("run", { id: own.jobId }, { now: () => AT, fleet: {
    runById: async () => ({ record: own }), runsPage: async () => ({ runs: [] }), snapshot: async () => snapshot,
    runsWindow: async () => ({ byReason: { "backend-floor": 3 } }),
  } });
  const why = String(runRefused(view(data)));
  assert.match(why, /egress allowlist: enforced/); assert.match(why, /The egress proxy is not running\. 2 failing, 1 warning, 4 passing/);
  assert.match(why, /reason=backend-floor">3<\/a> in the last 24 hours/); assert.match(why, /data-action="host-doctor"/);
  assert.match(why, /4 waiting, 1 working/); assert.match(why, /last beat 10s ago/);
  assert.doesNotMatch(String(runRefused(view(data, "viewer"))), /data-copy|data-action|<code>/);
});

test("recovery track uses counts without invented checkpoint times, shows restored call judgments and costs per hold", () => {
  const own = record({ recovered: { n: 1, from: "live", fromAttempt: 1, checkpointSeq: 3, replayed: 1, interrupted: 2, notStarted: 1 }, earlier: [{ host: "mini1", startedAt: iso(AT - 240_000), endedAt: iso(AT - 200_000), memMiB: 1024, cpuCenti: 100 }], stalledRepick: true });
  const data = { run: { record: own }, chat: { activeJobId: "gh-747-r2.r1" }, runHolds: [{ seq: 1, amountMicros: 2_000_000, state: "settled-crashed" }, { seq: 2, amountMicros: 2_000_000, state: "held" }], recoveryRuns: [own] };
  const recovery = String(runRecovery(view(data)));
  assert.match(recovery, /<svg/); assert.match(recovery, /evenly spaced/); assert.match(recovery, /their times and kinds were not recorded/);
  assert.equal((recovery.match(/<circle/g) ?? []).length, 5);
  assert.match(recovery, /checkpoint 3/); assert.match(recovery, /Calls interrupted/); assert.match(recovery, /Picked up again/); assert.match(recovery, /mini1/);
  const cost = String(runCostPanel(view(data)));
  assert.match(cost, /whole hold after it was lost/); assert.match(cost, /held while it runs/); assert.match(cost, /four|4 per-job caps/);
});

test("cancelled-before-start keeps its word, viewer banner has no actions, session reasons are sentences", () => {
  const own = record({ outcome: "policy", reason: "operator-cancel", budgetReserved: false, exitCode: null, tokens: null });
  assert.match(String(runSaid(view({ run: { record: own } }))), /Cancelled before it started/);
  assert.doesNotMatch(String(runSaid(view({ run: { record: own } }, "viewer"))), /banner__act|data-action|data-copy/);
  const done = record({ outcome: "completed", reason: null, session: { resumed: false, reason: "absent", bytes: 2048 }, plan: { outcome: "refused", reason: "plan-stale" }, chainRefused: 2 });
  const data = { run: { record: done }, children: [], childrenSearched: 100 };
  const session = String(runSession(view(data)));
  assert.match(session, /fresh:/); assert.match(session, /2 KB/); assert.doesNotMatch(session, /\(absent\)|\(plan-stale\)/);
  assert.match(String(runChain(view(data))), /Refused chain requests/);
  const unknown = String(runHeadline(view({ run: { missing: true }, chat: { found: false, jobState: null } })));
  assert.doesNotMatch(unknown, /Cancel run/);
});


test("a finished saved session warns about later turns; failed saves use the catalog's actual reason", () => {
  const own = record({ outcome: "completed", reason: null, session: { resumed: false, reason: "absent", bytes: 10 } });
  const data = { run: { record: own }, chat: { mode: "fork", state: "finished", newer: { known: true, jobId: "gh-later" } } };
  const fork = String(runChat(view(data)));
  assert.match(fork, /session holds a later run/); assert.match(fork, /gh-later/); assert.match(fork, /acme\/api#747/);
  const failed = String(runChat(view({ ...data, run: { record: { ...own, session: { reason: "promote-failed" } } } })));
  assert.match(failed, /no saved transcript to fork/); assert.doesNotMatch(failed, /no run.resume|data-copy/);
});

// Issue #1360: the sentence stood on the old RunChatStates card and in no stored page.
test("an ended run's inbox says it takes no message, how long it is kept, and offers no Withdraw and no form", () => {
  const inbox = (state, entries) => String(runInbox({ role: "operator", session: { role: "operator" }, query: { id: "gh-4c2e" }, data: { inbox: inboxOf(entries, state) } }));
  const ended = inbox({ state: "completed", open: false, closed: true }, MESSAGES.slice(2));
  assert.match(ended, /The job is completed, not running, so it takes no message; its inbox is kept for an hour after its run\./);
  assert.match(ended, /Late: the run ended before the message arrived, so the agent never saw it\./);
  assert.doesNotMatch(ended, /data-action=/);
  assert.doesNotMatch(inbox({}, MESSAGES), /kept for an hour/);
});

test("resources include physical host CPU count alongside its admission CPU budget", () => {
  const data = { run: { record: record({ capacity: { slots: 3, memMiB: 8192, cpuCenti: 400, cpus: 8 } }) } };
  assert.match(String(runResources(view(data))), /8 physical CPUs/);
});


test("the original lost attempt shows its completed recovery's restored-call metadata", () => {
  const own = record(); const recovery = record({ jobId: `${own.jobId}.r1`, recoveryOf: own.jobId, recovered: { n: 1, from: "live", checkpointSeq: 2, fromAttempt: 1, replayed: 3, interrupted: 1, notStarted: 2 } });
  const out = String(runRecovery(view({ run: { record: own }, recoveryRuns: [own, recovery] })));
  assert.match(out, /checkpoint 2/); assert.match(out, /Calls replayed/); assert.match(out, />3</); assert.match(out, /root context files as the base commit has them/);
});

test("model cache writes count both lifetimes and shadowed bundle names are not received-value chips", () => {
  const data = { run: { record: record({ usage: { piAi: "1.2.0", models: [{ provider: "p", model: "m", calls: 1, input: 10, output: 1, cacheWrite: 2, cacheWrite1h: 3 }] },
    backend: "openshell", bundle: { id: "api", variables: ["TOKEN", "SHADOW"], shadowed: ["SHADOW"], placeholders: 1, plain: 0, placeholderNames: ["TOKEN"] } }) } };
  assert.match(String(runModels(view(data))), /Cache writes<\/dt><dd>5<\/dd>/);
  const secrets = String(runSecrets(view(data)));
  assert.match(secrets, /TOKEN \(placeholder\)/); assert.doesNotMatch(secrets, /SHADOW \(value\)|Variables received: SHADOW/); assert.match(secrets, /bundle(?:'|&#39;)s was not passed: SHADOW/);
});

test("continuation progress pairs the lost attempt summary with live recovery numbers without viewer text", () => {
  const own = record({ progress: { turns: 2, steps: 3, failed: 1, interrupted: 0, toolMs: 1000, longestStepMs: 1000, phasesDeclared: 0, lastPhaseIndex: null, tools: { bash: 3 } } });
  const progress = { v: 1, turn: 7, steps: 10, failed: 2, interrupted: 1, replayed: 3, running: [{ tool: "bash", since: AT - 1000 }], recent: [], phase: { index: 0, done: 1, total: 2 }, phases: ["PRIVATE-PHASE"], note: "PRIVATE-NOTE", prior: null, startedAt: AT - 10_000, updatedAt: AT, ended: false, outcome: null };
  const data = { run: { record: own }, progressContinues: { as: `${own.jobId}.r1` }, recoveryProgress: { progress }, recoveryLive: { host: "mini2", maxTurns: 40 } };
  const op = String(runLiveProgress(view(data))), viewer = String(runLiveProgress(view(data, "viewer")));
  assert.match(op, /The recovery, .*gh-747-r2\.r1.*, is at work\./); assert.match(op, /Before it was lost/); assert.match(op, /7 of 40/); assert.match(op, /Replayed calls/); assert.match(op, /PRIVATE-PHASE/); assert.match(op, /PRIVATE-NOTE/);
  assert.match(viewer, /7 of 40/); assert.doesNotMatch(viewer, /PRIVATE-PHASE|PRIVATE-NOTE/);
});


test("a lost attempt that is continuing offers its recovery and sibling, without a paid re-run", () => {
  const data = { run: { record: record() }, chat: { activeJobId: "gh-747-r2.r1" }, siblings: [record({ jobId: "gh-747-r1" })] };
  const out = String(runSaid(view(data)));
  assert.match(out, /Open gh-747-r2\.r1/); assert.match(String(runRelated(view(data))), /href="\/run\?id=gh-747-r1"/, "its sibling is one of its related runs"); assert.doesNotMatch(out, /data-action="rerun"|Open target on the forge/);
  assert.match(String(runActionsPanel(view(data))), /<b>Run again and Fork<\/b><p>gh-747-r2 goes on as gh-747-r2\.r1, which is at work/);
  assert.doesNotMatch(String(runActionsPanel(view(data))), /data-action/);
});

test("issue #888: resources say what bounded the run, and why it kept the 30-minute limit when it did", () => {
  const watched = record({ limits: { idleMinutes: 15, stallMinutes: 240, maxMinutes: null, basis: "activity", channel: "file", lastStepAt: "2026-11-14T10:00:00.000Z", lastActivityAt: "2026-11-14T10:05:00.000Z" } });
  const out = String(runResources(view({ run: { record: watched } })));
  assert.match(out, /idle 15 min, stall 240 min, no ceiling; stopped only when idle, stalled or at the ceiling/);
  assert.match(out, /Last step seen/);
  assert.match(out, /Last activity seen/);
  const kept = record({ limits: { idleMinutes: 15, stallMinutes: 0, maxMinutes: 60, basis: "wall-clock", why: "subscription" } });
  assert.match(String(runResources(view({ run: { record: kept } }))), /idle 15 min, stall off, ceiling 60 min; kept the 30-minute limit because it signed in to its model with a subscription/);
  assert.doesNotMatch(String(runResources(view({ run: { record: record({}) } }))), /Limits|Last step seen/, "a record without limits shows no row");
});

test("issue #1739: the resources say when the process limit refused a start, and nothing where it never did or was not read", () => {
  const resources = { memPeak: 1, swapPeak: 0, oomKills: 0, memSomeUsec: 0, memFullUsec: 0, cpuUsec: 1, throttledUsec: 0, throttled: 0, pidsPeak: 512 };
  const out = (pidsRefused) => String(runResources(view({ run: { record: record({ resources: { ...resources, pidsRefused } }) } })));
  assert.match(out(39), /<dt>Process limit<\/dt><dd>reached: 39 starts refused/);
  assert.match(out(1), /reached: 1 start refused/);
  for (const none of [0, null, undefined]) assert.doesNotMatch(out(none), /Process limit/);
  // More memory is said only where it brings more: not at the most a job gets, nor on a venue with one limit for every size.
  const advice = (over) => /A job with more memory/.test(String(runResources(view({ run: { record: record({ resources: { ...resources, pidsRefused: 3 }, ...over }) } }))));
  const size = (memMiB) => ({ size: { memMiB, cpuCenti: 200, source: "project" } });
  assert.deepEqual([advice(size(8192)), advice(size(32768)), advice({ ...size(8192), backend: "openshell-bind" }), advice({ size: null })], [true, false, false, false]);
});

test("a capped run's cost panel says what the cap charged, the part above pi's price, the calls that waited, the warning and the refusal's numbers; a run without them renders as before (issue #985)", () => {
  const tokens = { input: 1000, output: 100, total: 1100, cost: 27.51, metered: true, calls: 663, costCapMicros: 150_000_000, costRefused: 1, costChargedMicros: 118_940_000, costLiftedMicros: 91_420_000, costWaited: 12, costWarned: 1 };
  const capped = record({ outcome: "policy", reason: "cost-cap", why: "over-cap", tokens, costRefusal: { spentMicros: 118_940_000, inflightMicros: 30_780_000, externalMicros: 0, boundMicros: 15_100_000 } });
  const out = String(runCostPanel(view({ run: { record: capped } })));
  assert.match(out, /Charged against the cap/); assert.match(out, /\$118\.94, this run and its subprocesses/);
  assert.match(out, /Above pi&#39;s price|Above pi's price/); assert.match(out, /\$91\.42: calls charged their most \(failed or cut after they started, with broken usage, without a price, or a provider&#39;s forward\)/);
  assert.match(out, /Calls that waited/); assert.match(out, /12 waited for room under the cap/);
  assert.match(out, /Cost warning/); assert.match(out, /queued for the agent at 70% of the cap/);
  assert.match(out, /Refused at/); assert.match(out, /\$118\.94 spent \+ \$30\.78 held by calls in flight \+ \$0\.00 elsewhere in the job \+ \$15\.10 for the refused call = \$164\.82, against the \$150\.00 cap/);
  const quiet = String(runCostPanel(view({ run: { record: record({ outcome: "completed", reason: null, tokens: { ...tokens, costLiftedMicros: 0, costWarned: 0 } }) } })));
  assert.match(quiet, /<dt>Above pi&#39;s price<\/dt><dd>\$0\.00<\/dd>/); assert.match(quiet, /not queued/); assert.doesNotMatch(quiet, /Refused at/);
  const before = { input: 1000, output: 100, total: 1100, cost: 27.51, metered: true, calls: 663, costCapMicros: 150_000_000, costRefused: 1 };
  const older = String(runCostPanel(view({ run: { record: record({ outcome: "policy", reason: "cost-cap", why: "over-cap", tokens: before, costRefusal: { spentMicros: 1, inflightMicros: -2, externalMicros: 0, boundMicros: 4 } }) } })));
  for (const label of ["Charged against the cap", "Above pi", "Calls that waited", "Cost warning", "Refused at"]) assert.doesNotMatch(older, new RegExp(label), `${label}: no row for a record from before the keys, or a malformed refusal`);
});

test("issue #1008: a mixed run's cost panel shows billed and notional apart and the allowance against its limit; the cap meter plots what the cap charged", () => {
  const usage = { v: 1, truncated: 0, models: [{ provider: "anthropic", model: "claude-opus-5-5", calls: 600, input: 1, output: 1, cost: 59.75 }, { provider: "openrouter", model: "qwen-max", calls: 63, input: 1, output: 1, cost: 0.33 }] };
  const tokens = { input: 1000, output: 100, total: 1100, cost: 60.08, metered: true, calls: 663, costNotional: 59.75, costCapMicros: 150_000_000, allowanceMicros: 100_000_000, costChargedMicros: 330_000 };
  const mixed = record({ outcome: "completed", reason: null, tokens, usage, notionalProviders: ["anthropic"], dollars: { reservedMicros: 150_000_000, settledMicros: 330_000, basis: "metered" } });
  const out = String(runCostPanel(view({ run: { record: mixed } })));
  assert.match(out, /<dt>Cost<\/dt><dd>\$0\.33 \+ \$59\.75 notional<\/dd>/);
  assert.match(out, /<dt>Billed<\/dt><dd>\$0\.33: the calls the job cap and the dollar windows count<\/dd>/);
  assert.match(out, /<dt>Notional<\/dt><dd>\$59\.75 at list price on anthropic&#39;s subscription: not billed, so no cap or dollar window counts it<\/dd>/);
  assert.match(out, /<dt>Subscription allowance<\/dt><dd>\$59\.75 of \$100\.00 at list price \(59%\)<\/dd>/);
  assert.match(out, /aria-valuenow="0" aria-valuemin="0" aria-valuemax="100" aria-label="Job cap \(dollars\)"/, "the cap charged $0.33 of $150, not the $60.08 recorded");
  assert.equal((out.match(/role="meter"/g) ?? []).length, 1, "one meter, the cap's: the allowance is said in its row");
  // The issue's own run: stopped at $141.70 charged with $37.50 recorded read 25% here.
  const stopped = record({ outcome: "policy", reason: "cost-cap", tokens: { input: 1, output: 1, total: 2, cost: 37.5, metered: true, calls: 9, costCapMicros: 150_000_000, costChargedMicros: 141_700_000 } });
  assert.match(String(runCostPanel(view({ run: { record: stopped } }))), /aria-valuenow="94" aria-valuemin="0" aria-valuemax="100" aria-label="Job cap \(dollars\)"/);
  // An older image's record (notionalProviders without costNotional) and one with no subscription render as before.
  const older = String(runCostPanel(view({ run: { record: record({ outcome: "completed", reason: null, tokens: { ...tokens, costNotional: undefined, allowanceMicros: undefined, costChargedMicros: undefined }, usage, notionalProviders: ["anthropic"] }) } })));
  for (const label of ["Billed", "Notional", "Subscription allowance"]) assert.doesNotMatch(older, new RegExp(`<dt>${label}</dt>`));
  assert.match(older, /<dt>Cost<\/dt><dd>\$60\.08<\/dd>/);
  assert.match(older, /aria-valuenow="40" aria-valuemin="0" aria-valuemax="100" aria-label="Job cap \(dollars\)"/, "without costChargedMicros the recorded cost is what the cap counted");
  const models = String(runModels(view({ run: { record: mixed } })));
  assert.match(models, /\$59\.75 notional<\/td>/); assert.match(models, /\$0\.33<\/td>/);
});

test("issue #1058: the run page says how many unpriced and unreported calls were billed and how many on a subscription; a record without the parts renders its counts as before", () => {
  const usage = { v: 1, truncated: 0, models: [{ provider: "anthropic", model: "claude-opus-5-5", calls: 2, input: 1, output: 1, cost: 0.25 }, { provider: "openai-codex", model: "gpt-6.1-sol", calls: 3, input: 1, output: 1, cost: 3, unpriced: 2 }] };
  const tokens = { input: 2, output: 2, total: 4, cost: 3.25, metered: true, calls: 5, unpriced: 3, costUnreported: 1, costNotional: 3, unpricedNotional: 2, costUnreportedNotional: 1 };
  // "Cost unreported" is the cost card's row and "Unpriced calls" the Model usage card's, which held it before.
  const panel = (t) => { const v = view({ run: { record: record({ outcome: "completed", reason: null, tokens: t, usage, notionalProviders: ["openai-codex"] }) } }); return `${runCostPanel(v)}${runModels(v)}`; };
  const out = panel(tokens);
  assert.match(out, /<dt>Unpriced calls<\/dt><dd>1 billed, 2 on a subscription \(not billed\)<\/dd>/);
  assert.match(out, /<dt>Cost unreported<\/dt><dd>0 billed, 1 on a subscription \(not billed\)<\/dd>/);
  // An older image's record, a part that is not read (no costNotional) and one past its count: the counts alone.
  for (const t of [{ ...tokens, unpricedNotional: undefined, costUnreportedNotional: undefined }, { ...tokens, costNotional: undefined }, { ...tokens, unpricedNotional: 4, costUnreportedNotional: "1" }]) {
    const plain = panel(t);
    assert.match(plain, /<dt>Unpriced calls<\/dt><dd>3<\/dd>/);
    assert.match(plain, /<dt>Cost unreported<\/dt><dd>1<\/dd>/);
  }
  const zero = panel({ ...tokens, unpriced: 0, unpricedNotional: 0, costUnreported: 0, costUnreportedNotional: 0 });
  assert.match(zero, /<dt>Cost unreported<\/dt><dd>0<\/dd>/);
  assert.match(zero, /<dt>Unpriced calls<\/dt><dd>0<\/dd>/);
  assert.equal((out.match(/<dt>Unpriced calls<\/dt>/g) ?? []).length, 1, "one row of it on the page");
});

test("issue #1008: a run that reserved nothing names the cap it ran under; one with no ledger reads billed and notional the same way in every row; the notional word needs costNotional", () => {
  const subOnly = { input: 1, output: 1, total: 2, cost: 7.5, metered: true, calls: 9, costNotional: 7.5, costCapMicros: 150_000_000, costChargedMicros: 0, costRefused: 1 };
  const refusal = { spentMicros: 0, inflightMicros: 0, externalMicros: 0, boundMicros: 151_000_000 };
  const unreserved = record({ outcome: "policy", reason: "cost-cap", why: "over-cap", tokens: subOnly, usage: null, notionalProviders: ["anthropic"], provider: "anthropic", model: "claude-opus-5-5", dollars: { reservedMicros: 0, settledMicros: 0, basis: "unreserved" }, costRefusal: refusal });
  const out = String(runCostPanel(view({ run: { record: unreserved } })));
  assert.match(out, /<dt>Job cap<\/dt><dd>\$150\.00<\/dd>/, "never the reservation's $0.00");
  assert.match(out, /against the \$150\.00 cap/);
  assert.match(out, /<dt>Reserved<\/dt><dd>\$0\.00<\/dd>/);
  // No usage ledger: the Cost row and the Billed and Notional rows say one split, the worker's.
  assert.match(out, /<dt>Cost<\/dt><dd>\$7\.50 notional<\/dd>/);
  assert.match(out, /<dt>Cost class<\/dt><dd>subscription<\/dd>/);
  assert.match(out, /<dt>Billed<\/dt><dd>\$0\.00: /);
  assert.match(out, /<dt>Notional<\/dt><dd>\$7\.50 at list price/);
  // A reserved run keeps the reservation as its cap.
  assert.match(String(runCostPanel(view({ run: { record: { ...unreserved, dollars: { reservedMicros: 120_000_000, settledMicros: 0, basis: "metered" } } } }))), /<dt>Job cap<\/dt><dd>\$120\.00<\/dd>/);
  // The Model usage word follows the record's own word on both keys: no costNotional, no notional row.
  const usage = { v: 1, truncated: 0, models: [{ provider: "anthropic", model: "claude-opus-5-5", calls: 9, input: 1, output: 1, cost: 7.5 }] };
  const older = record({ outcome: "completed", reason: null, tokens: { ...subOnly, costNotional: undefined }, usage, notionalProviders: ["anthropic"] });
  assert.doesNotMatch(String(runModels(view({ run: { record: older } }))), /notional/);
  assert.match(String(runModels(view({ run: { record: { ...older, tokens: subOnly } } }))), /\$7\.50 notional<\/td>/);
});

test("issue #1008: the allowance used rounds up, as the runner's allowance guard reads it, and a damaged Model usage row is skipped", () => {
  const tokens = { input: 1, output: 1, total: 2, cost: 12.3456781, metered: true, calls: 3, costNotional: 12.3456781, allowanceMicros: 100_000_000 };
  const r = record({ outcome: "completed", reason: null, tokens, usage: { v: 1, truncated: 0, models: [null, { provider: "anthropic", model: "claude-opus-5-5", calls: 3, input: 1, output: 1, cost: 12.3456781 }] }, notionalProviders: ["anthropic"] });
  const out = String(runCostPanel(view({ run: { record: r } })));
  assert.match(out, /<dt>Subscription allowance<\/dt><dd>\$12\.345679 of \$100\.00 at list price \(12%\)<\/dd>/, "12,345,678.1 micro-dollars read as 12,345,679, the guard's Math.ceil");
  const models = String(runModels(view({ run: { record: r } })));
  assert.equal((models.match(/<tr><td>/g) ?? []).length, 1, "the null row is no table row");
  assert.doesNotMatch(models, /undefined/);
});

test("a run says whether the warnings at 70% of its turn and time limits were queued, and a run without the keys renders as before (issue #1055)", () => {
  const run = (tokens, limits = { idleMinutes: 15, stallMinutes: 0, maxMinutes: 60, basis: "activity" }) => view({ run: { record: record({ outcome: "completed", reason: null, turns: 22, maxTurns: 30, tokens: { input: 1, output: 1, total: 2, metered: true, ...tokens }, limits }) } });
  const warned = run({ turnsWarned: 1, timeWarned: 1 });
  assert.match(String(runLimits(warned)), /<dt>Turn warning<\/dt><dd><span>queued for the agent at 70% of the turn limit<\/span><\/dd>/);
  assert.match(String(runResources(warned)), /<dt>Time warning<\/dt><dd>queued for the agent at 70% of the time limit<\/dd>/);
  const quiet = run({ turnsWarned: 0, timeWarned: 0 });
  assert.match(String(runLimits(quiet)), /<dt>Turn warning<\/dt><dd><span>not queued<\/span><\/dd>/);
  assert.match(String(runResources(quiet)), /<dt>Time warning<\/dt><dd>not queued<\/dd>/);
  // A run that watched no time limit (none was set) carries `turnsWarned` alone; one from before issue #1055 neither.
  const noCeiling = run({ turnsWarned: 0 }, { idleMinutes: 15, stallMinutes: 0, maxMinutes: null, basis: "activity" });
  assert.doesNotMatch(String(runResources(noCeiling)), /Time warning/);
  const older = run({});
  assert.doesNotMatch(String(runLimits(older)), /Turn warning/);
  // Issue #1456: a run with no turn limit was never warned of one, whatever an older job image wrote, and its turns stand alone.
  const lifted = run({ turnsWarned: 0 });
  lifted.data.run.record.maxTurns = "none";
  assert.doesNotMatch(String(runLimits(lifted)), /Turn warning|of none|of 9007199254740991/);
  assert.doesNotMatch(String(runResources(older)), /Time warning/);
  for (const bad of [true, "1", 2, -1]) assert.doesNotMatch(String(runLimits(run({ turnsWarned: bad }))), /Turn warning/, `${bad}: only 0 or 1 is said`);
});

test("issue #998: the Model usage card says where the main model's credential came from, a declared key by its name and by what declared it, and nothing for a record without it", () => {
  const usage = { v: 1, truncated: 0, models: [{ provider: "openai", model: "gpt-5-mini", calls: 2, input: 10, output: 5, cost: 0.01 }] };
  const row = (over) => /<dt>Credential<\/dt><dd>([^<]*)<\/dd>/.exec(String(runModels(view({ run: { record: record({ outcome: "completed", reason: null, usage, ...over }) } }))))?.[1] ?? null;
  assert.equal(row({ mainCredential: { source: "run-secret", variable: "OPENAI_API_KEY" } }), "the trigger&#39;s declared key OPENAI_API_KEY");
  assert.equal(row({ purpose: "answer-draft", mainCredential: { source: "run-secret", variable: "OPENAI_API_KEY" } }), "the answer rule&#39;s declared key OPENAI_API_KEY");
  assert.equal(row({ purpose: "zero-touch-grouping", mainCredential: { source: "run-secret", variable: "OPENAI_API_KEY" } }), "the zeroTouch block&#39;s declared key OPENAI_API_KEY");
  assert.equal(row({ mainCredential: { source: "host-env" } }), "the host&#39;s key");
  assert.equal(row({ mainCredential: { source: "pi-login" } }), "the host&#39;s pi login");
  assert.equal(row({ mainCredential: { source: "subscription" } }), "a subscription connection");
  assert.equal(row({ mainCredential: { source: "keyless" } }), "no key (keyless)");
  // A word the worker never writes, a value where a name goes, and an older record: no row, or no name.
  assert.equal(row({ mainCredential: { source: "vault" } }), null);
  assert.equal(row({ mainCredential: { source: "run-secret", variable: "sk-proj-private" } }), "the trigger&#39;s declared key");
  assert.equal(row({}), null);
  // A run with no usage ledger still says it.
  assert.match(String(runModels(view({ run: { record: record({ outcome: "failed", reason: null, usage: null, mainCredential: { source: "host-env" } }) } }))), /<dt>Credential<\/dt><dd>the host&#39;s key<\/dd>/);
  assert.equal(String(runModels(view({ run: { record: record({ outcome: "failed", reason: null, usage: null }) } }))), "", "nothing to say, no card, as before");
});
