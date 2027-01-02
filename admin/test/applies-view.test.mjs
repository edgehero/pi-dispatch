import assert from "node:assert/strict";
import { test } from "node:test";
import { loginCooldownsKey, modelCooldownKey } from "@edgehero/pi-dispatch/model-cooldowns";
import { lockClaimKey, lockFactsKey, lockQueueKey } from "@edgehero/pi-dispatch/named-locks";
import { PICKUP_BOUNDS, PICKUP_BOUND_GROUPS, firstPickupBound } from "@edgehero/pi-dispatch/pickup-bounds";
import { parsePauseWindows } from "@edgehero/pi-dispatch/pause-windows";
import { parseProjects } from "@edgehero/pi-dispatch/projects";
import { semanticWindowIdOf } from "@edgehero/pi-dispatch/queue";
import { parseScopedLimits } from "@edgehero/pi-dispatch/scoped-limits";
import { APPLIES_ENV_KEYS, APPLIES_GROUPS, APPLIES_NOTICE, APPLIES_ROWS, APPLIES_STATES, APPLIES_STATE_WORDS, appliesBadge, appliesFacts, appliesForRole, appliesNeeds, appliesTo, makeAppliesReader, neverForRole, neverOf, readAppliesNow } from "../src/applies-view.mjs";
import { renderTriggerCheckResult } from "../src/console/panels/triggers.mjs";
import { matchTriggerEvent } from "../src/trigger-check.mjs";
import { scheduleOffInstalledText } from "../src/trigger-list.mjs";

// Issue #1325 (REQ-WHAT-APPLIES): the rows of What applies, from a snapshot as the fleet reader makes it. Which row speaks
// first is the worker's own order, which worker/test/pickup-bounds.test.mjs holds to the running worker.

const NOW = Date.UTC(2026, 11, 15, 12, 0);
const HOUR = 3_600_000;
const ENV = { PI_DAILY_CAP: "200", PI_MAX_COST_USD: "8.00", PI_DAILY_COST_USD: "25.00", PI_PROVIDER: "openrouter", PI_MODEL: "qwen/qwen3-coder" };
const limitsOf = (limits) => ({ limits: parseScopedLimits(JSON.stringify({ version: 3, limits }), "l.json") });
const windowsOf = (windows) => ({ windows: parsePauseWindows(JSON.stringify({ windows }), "p.json") });
const PROJECTS = { projects: parseProjects(JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web", "/srv/site"] }] }), "projects.json") };
const LIMITS = limitsOf([{ scope: "acme/web", day: 40, concurrent: 2 }, { scope: "project:web", day: 60, week: 250, concurrent: 3, weekUsd: "35.00" }]);
const HOST = { name: "mini1", image: "pi-job:5.7.1", concurrency: "3", budgetRunning: "1", budgetMemMiB: "16384", budgetCpuCenti: "800", usedMemMiB: "4096", usedCpuCenti: "200", heldMemMiB: "0", heldCpuCenti: "0", jobs: [], caps: ["s:default", "w:ci-green"], capsSeen: true, staleMs: 1000, version: "5.7.2", triggersVersion: "21", jobDataVersion: "26", settingsVersion: "2", pauseWindowsVersion: "1", credProviders: ["openrouter", "anthropic"], backends: { blessed: ["local"], default: "local" } };

/** A deployment with nothing in a job's way. */
function snapshotOf(more = {}) {
  return {
    settings: { overlay: {} },
    pauseWindows: { windows: [] },
    scopedLimits: LIMITS,
    projects: PROJECTS,
    queue: { pausedState: false, pausedPartial: false, counts: { active: 1 }, fleetDegraded: null },
    queueErrors: {}, queueCounts: [{ queue: "pi-jobs", paused: false, counts: {} }],
    active: [{ jobId: "gh-1", kind: "github", target: "acme/web#1", project: "web", host: "mini1" }], activeUnreachable: false,
    budget: { day: 61, week: 300, month: 900, tokensToday: 9_200_000 },
    scopedBudget: { rows: [{ day: 14 }, { day: 14, week: 71 }] },
    dollars: { rows: [{ ledger: "deployment", name: null, index: null, window: "day", counterMicros: 15_040_000 }, { ledger: "scope", name: "project:web", index: 1, window: "week", counterMicros: 24_100_000 }] },
    hostBudgets: [HOST],
    subscriptionAuth: { state: "ready", partial: false, connections: [] },
    doctor: { hosts: [{ name: "mini1", at: NOW, checks: [{ id: "egress.proxy", level: "ok" }] }] },
    defaultBackend: "local",
    ...more,
  };
}
const LABEL = { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "fix", maxCostUsd: "2.00", maxTurns: 60 } };
const NIGHTLY = { on: { type: "cron", id: "tidy", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/site", flow: "tidy", task: "Tidy" } };
const factsOf = (trigger, { snapshot = {}, env = ENV, ...more } = {}) => appliesFacts({ triggersPath: "/d/triggers.json", fs: { readFileSync: () => JSON.stringify({ version: more.version ?? 20, triggers: [trigger].flat(), ...(more.modelRoles ? { modelRoles: more.modelRoles } : {}), ...(more.loginGroups ? { loginGroups: more.loginGroups } : {}), ...(more.modelAgents ? { modelAgents: more.modelAgents } : {}) }) }, env, snapshot: snapshot === null ? null : snapshotOf(snapshot), now: NOW, ...(more.endpoints ? { endpoints: more.endpoints } : {}) });
const EVENT = { kind: "github", repo: "acme/web", type: "issue", number: 41, matched: { index: 0, type: "label" }, flow: "fix" };
const READS = { canary: false, cooldowns: new Map(), loginCooldowns: new Map(), locks: new Map(), windows: [{ jobId: null, leftMs: -2 }] };
/** The answer for one trigger; a model's cooldown the case does not name was read and is none. */
const judge = async (trigger, { event = EVENT, reads = READS, index = 0, place, branch, ...more } = {}) => {
  const facts = factsOf(trigger, more);
  const needs = appliesNeeds(facts, { index, event, place });
  return appliesTo(facts, { index, event, place, branch, reads: reads === null ? null : { ...reads, cooldowns: new Map([...needs.refs.map((ref) => [ref, null]), ...reads.cooldowns]), loginCooldowns: new Map([...needs.refs.map((ref) => [ref, new Map()]), ...reads.loginCooldowns]) } });
};
const rowOf = (view, key) => view.rows.find((r) => r.key === key);
const spoken = (view, key) => [rowOf(view, key)?.says, rowOf(view, key)?.state];

test("issue #1610: room on a machine is judged at the automation's own size, and what it leaves out is its project's", async () => {
  const sized = (run) => ({ ...LABEL, run: { ...LABEL.run, ...run } });
  const small = await judge(sized({ memory: "2g" }), { version: 24 });
  assert.equal(spoken(small, "machines")[0], "mini1 has room for 2 GiB and 2 CPUs");
  const big = await judge(sized({ memory: "14g" }), { version: 24 });
  assert.match(spoken(big, "machines")[0], /none has room now/, "4 of its 16 GiB are taken");
  assert.match(spoken(await judge(sized({ memory: "20g" }), { version: 24 }), "machines")[0], /20 GiB and 2 CPUs fits on no machine here/);
});

test("with nothing in the way every row is drawn, in the cards' groups, and nothing stops a job", async () => {
  const view = await judge(LABEL);
  assert.equal(view.first, null, JSON.stringify(view.rows.filter((r) => r.state !== "clear"), null, 1));
  assert.equal(view.verdict, "clear");
  assert.deepEqual([view.unread, view.depends], [[], []]);
  assert.deepEqual(view.later, ["branch"], "only the forge's branch protection is still to ask");
  assert.deepEqual(view.rows.map((r) => [APPLIES_GROUPS[r.group], r.name]), [
    ["When it may run", "Queue"], ["When it may run", "Quiet hours"], ["When it may run", "Waits for"],
    ["Slots", "One at a time with"], ["Slots", "acme/web"], ["Slots", "Project web"],
    ["Models", "Allowed"], ["Models", "Its model"], ["Models", "Its key"],
    ["Room on a machine", "Machines"],
    ["Who must agree", "Gates"], ["Who must agree", "Questions"],
    ["Where", "Venue"], ["Where", "Job image"], ["Where", "May reach"], ["Where", "Branch protection"],
    ["Money", "Jobs, acme/web"], ["Money", "Jobs, project web"], ["Money", "Jobs, everyone"], ["Money", "Dollars, everyone"], ["Money", "Dollars, project web"], ["Money", "One run"],
  ]);
  assert.deepEqual(view.without, ["tokens", "dollars-scope", "dollars-model"], "the limits nobody set are named by their rows' keys, never drawn as free");
  assert.deepEqual([spoken(view, "queue")[0], spoken(view, "waits")[0], spoken(view, "locks")[0]], ["running: nothing has paused it", "nothing: no date and no check", "no lock"]);
  assert.equal(spoken(view, "scope-slots")[0], "1 of 2 at a time");
  assert.equal(spoken(view, "machines")[0], "mini1 has room for 4 GiB and 2 CPUs");
  assert.equal(spoken(view, "jobs-scope")[0], "14 of 40 today; no week or month cap");
  assert.equal(spoken(view, "jobs-project")[0], "14 of 60 today, 71 of 250 this week");
  assert.equal(spoken(view, "dollars-everyone")[0], "$15.04 of $25.00 today");
  assert.equal(spoken(view, "one-run")[0], "$2.00 a run, 60 turns");
});

test("every row is of the worker's list, and the states and groups are closed", async () => {
  const keys = new Set(PICKUP_BOUNDS.map((b) => b.key));
  assert.deepEqual(Object.keys(APPLIES_GROUPS), [...PICKUP_BOUND_GROUPS]);
  for (const view of [await judge(LABEL), await judge(NIGHTLY, { event: null }), await judge(LABEL, { event: null, snapshot: null })]) {
    for (const row of view.rows) {
      assert.ok(APPLIES_STATES.includes(row.state), row.state);
      assert.ok(row.bounds.every((bound) => keys.has(bound)), row.key);
      assert.ok(row.setIn.label.length > 0);
      assert.ok(!/undefined|NaN|null/.test(row.says), row.says);
    }
    assert.ok(view.without.every((key) => Object.hasOwn(APPLIES_ROWS, key)));
  }
});

/** Each thing that can stop a job, and the row that must say so. */
const STOPS = {
  queue: { snapshot: { queue: { pausedState: true, counts: { active: 0 } } }, state: "holds" },
  settings: { snapshot: { settings: { invalid: "not JSON" } }, state: "refuses" },
  pause: { snapshot: { pauseWindows: windowsOf([{ scope: "acme/web", from: "11:00", to: "14:00" }]) }, state: "holds", until: NOW + 2 * HOUR },
  waits: { trigger: { ...LABEL, run: { ...LABEL.run, waitFor: [{ after: new Date(NOW + HOUR).toISOString() }] } }, state: "holds", until: NOW + HOUR },
  canary: { reads: { ...READS, canary: true }, state: "holds" },
  locks: { trigger: { ...LABEL, run: { ...LABEL.run, locks: ["deploy"] } }, reads: { ...READS, locks: new Map([["deploy", { held: true, jobId: "gh-9" }]]) }, state: "holds" },
  "scope-slots": { snapshot: { active: ["1", "2"].map((n) => ({ jobId: `gh-${n}`, kind: "github", target: `acme/web#${n}`, project: "web" })), queue: { pausedState: false, counts: { active: 2 } } }, state: "holds" },
  "project-slots": { snapshot: { active: ["1", "2", "3"].map((n) => ({ jobId: `repeat:other:${n}`, project: "web" })), queue: { pausedState: false, counts: { active: 3 } } }, state: "holds" },
  allowed: { trigger: { ...LABEL, run: { ...LABEL.run, provider: "openrouter", model: "z-ai/glm-5" } }, env: { ...ENV, PI_ALLOWED_MODELS: "openrouter/qwen/qwen3-coder" }, state: "refuses" },
  machines: { snapshot: { hostBudgets: [{ ...HOST, usedMemMiB: "14336" }] }, state: "holds" },
  venue: { trigger: { ...LABEL, run: { ...LABEL.run, backend: "podman" } }, state: "refuses" },
  egress: { snapshot: { doctor: { hosts: [{ name: "mini1", checks: [{ id: "egress.proxy", level: "fail" }] }] } }, state: "refuses" },
  tokens: { env: { ...ENV, PI_DAILY_TOKEN_CAP: "9000000" }, state: "refuses" },
  "jobs-scope": { snapshot: { scopedBudget: { rows: [{ day: 40 }, { day: 14, week: 71 }] } }, state: "refuses" },
  "jobs-project": { snapshot: { scopedBudget: { rows: [{ day: 14 }, { day: 14, week: 250 }] } }, state: "refuses" },
  "jobs-everyone": { snapshot: { budget: { day: 200, week: 0, month: 0, tokensToday: 9_200_000 } }, state: "refuses" },
  "dollars-everyone": { snapshot: { dollars: { rows: [{ ledger: "deployment", window: "day", counterMicros: 23_500_000 }, { ledger: "scope", index: 1, window: "week", counterMicros: 0 }] } }, state: "refuses" },
  "dollars-project": { snapshot: { dollars: { rows: [{ ledger: "deployment", window: "day", counterMicros: 0 }, { ledger: "scope", index: 1, window: "week", counterMicros: 33_000_001 }] } }, state: "refuses" },
};

test("each limit that stops a job is the first row that would, and says when it lifts where something says when", async () => {
  for (const [key, { state, until, trigger = LABEL, ...world }] of Object.entries(STOPS)) {
    const view = await judge(trigger, world);
    assert.equal(view.first, key, `${key}: ${JSON.stringify(view.rows.filter((r) => r.state !== "clear"))}`);
    assert.equal(view.verdict, state, key);
    if (until !== undefined) assert.equal(rowOf(view, key).until, until, key);
  }
});

test("of two that stop a job the first is the worker's, whatever order a page draws them in", async () => {
  // A size that fits no machine is asked before a wait, and a page draws Machines four groups after it.
  const big = { scopedLimits: limitsOf([{ scope: "project:web", memory: "64g" }]) };
  const waiting = { ...LABEL, run: { ...LABEL.run, waitFor: [{ after: new Date(NOW + HOUR).toISOString() }] } };
  const view = await judge(waiting, { snapshot: big });
  assert.equal(view.first, "machines");
  assert.equal(view.bound, "job-size");
  assert.equal(view.verdict, "refuses", "the only machine there is refuses it");
  const named = { ...HOST, routes: true };
  assert.equal((await judge(LABEL, { snapshot: { ...big, hostBudgets: [named, { ...named, name: "mini2" }] } })).verdict, "holds", "a machine with a name hands it back to the shared queue, where another may have the room");
  assert.equal((await judge(LABEL, { snapshot: { ...big, hostBudgets: [named] } })).verdict, "holds", "and does so alone too");
  const mixed = await judge(LABEL, { snapshot: { scopedLimits: limitsOf([{ scope: "project:web", memory: "8g" }]), hostBudgets: [named, { ...HOST, name: "mini2", budgetMemMiB: "4096", usedMemMiB: "0", budgetRunning: "0" }] } });
  assert.deepEqual([rowOf(mixed, "machines").state, rowOf(mixed, "machines").on], ["depends", ["machine"]], "one with room, and one that would refuse it for good");
  // Every two stops that can stand in one deployment, against the worker's own list.
  const alone = Object.fromEntries(await Promise.all(Object.entries(STOPS).map(async ([key, { trigger = LABEL, ...world }]) => { const { bound, verdict } = await judge(trigger, world); return [key, { bound, verdict }]; })));
  const apart = (one, two, part) => one[part] === undefined || two[part] === undefined || (part === "snapshot" && Object.keys(one.snapshot).every((name) => !Object.hasOwn(two.snapshot, name)));
  let pairs = 0;
  for (const [a, one] of Object.entries(STOPS)) for (const [b, two] of Object.entries(STOPS)) {
    // A settings file that does not load leaves no cap to judge, so nothing that rests on one stands beside it.
    if (a >= b || [a, b].includes("settings") || !["trigger", "snapshot", "env", "reads"].every((part) => apart(one, two, part))) continue;
    const got = await judge(one.trigger ?? two.trigger ?? LABEL, { snapshot: { ...one.snapshot, ...two.snapshot }, env: one.env ?? two.env ?? ENV, reads: one.reads ?? two.reads ?? READS });
    const expected = firstPickupBound((bound) => (bound === alone[a].bound ? alone[a].verdict : bound === alone[b].bound ? alone[b].verdict : null));
    assert.equal(got.bound, expected, `${a} and ${b}`);
    pairs += 1;
  }
  assert.ok(pairs > 90, `${pairs} pairs`);
});

test("a row that was not read says so and never counts as free", async () => {
  const dark = await judge(LABEL, { snapshot: null, reads: null, env: null });
  assert.equal(dark.first, null);
  assert.equal(dark.verdict, "unknown");
  for (const key of ["queue", "pause", "scope-slots", "allowed", "machines", "venue", "jobs-everyone", "dollars-everyone", "one-run"]) assert.equal(rowOf(dark, key).state, "unknown", key);
  assert.equal((await judge(LABEL, { snapshot: { scopedBudget: { rows: [{ day: null }, { day: 14, week: 71 }] } } })).verdict, "unknown");
  assert.deepEqual(spoken(await judge(LABEL, { snapshot: { dollars: { unreachable: "timeout" } } }), "dollars-everyone"), ["not known of $25.00 today", "unknown"]);
  assert.equal(rowOf(await judge(LABEL, { snapshot: { active: [], activeUnreachable: true } }), "scope-slots").state, "unknown", "a short read of what runs is no free slot");
  assert.equal(rowOf(await judge({ ...LABEL, run: { ...LABEL.run, locks: ["deploy"] } }, { reads: null }), "locks").state, "unknown");
  const silent = await judge(LABEL, { reads: null });
  assert.deepEqual([rowOf(silent, "canary").state, silent.verdict], ["unknown", "unknown"], "with the round trip failed, a canary that holds every job is not called absent");
  assert.equal(rowOf(await judge(LABEL), "canary"), undefined, "and a read that found none draws no row");
  // A full count is full even where more may run.
  assert.equal(rowOf(await judge(LABEL, { snapshot: { scopedLimits: limitsOf([{ scope: "acme/web", concurrent: 1 }]), activeUnreachable: true } }), "scope-slots").state, "holds");
});

test("a forge rule's repository is the event's: without one its rows depend on it, with one they are judged", async () => {
  const alone = await judge(LABEL, { event: null });
  assert.deepEqual(["scope-slots", "project-slots", "jobs-scope", "jobs-project", "dollars-project"].map((key) => rowOf(alone, key).state), Array(5).fill("depends"));
  assert.equal(rowOf(alone, "scope-slots").says, "depends on the repository: an event says which");
  assert.equal(alone.verdict, "unknown", "which is not free");
  assert.equal(rowOf(await judge(LABEL, { event: null, snapshot: { pauseWindows: windowsOf([{ scope: "acme/docs", from: "11:00", to: "14:00" }]) } }), "pause").state, "depends");
  assert.equal((await judge(LABEL, { event: null, snapshot: { pauseWindows: windowsOf([{ scope: "*", from: "11:00", to: "14:00" }]) } })).first, "pause", "one over everything holds it wherever it runs");
  const other = await judge(LABEL, { event: { ...EVENT, repo: "acme/api" } });
  assert.deepEqual(other.without, ["scope-slots", "project-slots", "tokens", "jobs-scope", "jobs-project", "dollars-scope", "dollars-project", "dollars-model"], "another repository has none of these limits");
});

test("a schedule in a folder: its own run holds it, and another local job's folder is not published", async () => {
  const free = await judge(NIGHTLY, { event: null, snapshot: { active: [], queue: { pausedState: false, counts: { active: 0 } } } });
  assert.deepEqual(spoken(free, "scope-slots"), ["one job at a time, none in it", "clear"]);
  assert.equal(free.project, "web", "a folder's project is known from the files");
  const own = await judge(NIGHTLY, { event: null, snapshot: { active: [{ jobId: `repeat:tidy:${NOW}`, project: "web" }], queue: { pausedState: false, counts: { active: 1 } } } });
  assert.equal(own.first, "scope-slots");
  assert.equal(rowOf(await judge(NIGHTLY, { event: null, snapshot: { active: [{ jobId: "repeat:other:1" }], queue: { pausedState: false, counts: { active: 1 } } } }), "scope-slots").state, "unknown");
  assert.ok(!JSON.stringify(appliesForRole(own, "operator")).includes("/srv/site"), "no row holds the folder's path");
  assert.ok(!own.rows.some((r) => r.key === "branch"));
});

// ── Models and money ─────────────────────────────────────────────────────────────────────────────────────────────────

const USAGE = { state: "available", observedAt: NOW, fresh: true, windows: [], extraUsage: { enabled: false } };
const EXHAUSTED = { ...USAGE, state: "exhausted", until: NOW + 3 * HOUR };
const plan = (more = {}) => ({ state: "ready", partial: false, connections: [{ id: "max", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", active: true, ownerHost: "mini1", state: "connected", compatibility: "verified", quota: USAGE, ...more }] });
const poolOf = (candidates, more = {}) => ({ ...LABEL, run: { ...LABEL.run, models: candidates, modelSelection: { strategy: "random", candidates }, ...more } });
const BOTH = ["anthropic/claude-sonnet-5-5", "openrouter/qwen/qwen3-coder"];

test("a pool says who is left out and why, how many can be drawn, and stops only when none can", async () => {
  const signedOut = await judge(poolOf(BOTH), { snapshot: { subscriptionAuth: plan({ state: "reauth-required" }) } });
  assert.deepEqual(spoken(signedOut, "drawn"), ["it draws one when a run starts. anthropic/claude-sonnet-5-5 is left out: its plan, max, must be signed in to again by a person", "clear"]);
  assert.deepEqual([signedOut.pool, signedOut.groups.find((g) => g.key === "models").word], [{ role: null, size: 2, drawable: 1 }, "1 of 2 can be drawn"]);
  assert.deepEqual(signedOut.plans, [{ id: "max", provider: "anthropic", state: "reauth-required", until: null }]);
  const cooling = (until) => ({ ...READS, cooldowns: new Map([["openrouter/qwen/qwen3-coder", until]]) });
  const none = await judge(poolOf(BOTH), { snapshot: { subscriptionAuth: plan({ quota: EXHAUSTED }) }, reads: cooling(NOW + HOUR) });
  assert.deepEqual([none.first, none.verdict], ["drawn", "holds"]);
  assert.equal(rowOf(none, "drawn").until, NOW + HOUR, "the first of them to come free");
  const unread = await judge(poolOf(BOTH), { reads: cooling(NaN) });
  assert.deepEqual(spoken(unread, "drawn"), ["not known: Valkey did not answer", "unknown"], "a cooldown nobody can read is not free");
  assert.equal(unread.pool.drawable, null);
  assert.ok(!JSON.stringify(unread).includes("0 of 2"), "and a pool nobody read is not one with nothing to draw");
  assert.equal((await judge(poolOf(["openrouter/qwen/qwen3-coder"]), { reads: cooling(NOW - 1) })).verdict, "clear", "one that passed is");
  assert.equal((await judge(poolOf(BOTH, { models: undefined }), { env: { ...ENV, PI_ALLOWED_MODELS: "openrouter/qwen/qwen3-coder" } })).first, "allowed", "one candidate off the list refuses the whole pool");
  // A pool that is a role's models goes by the role's name, as the cards call it.
  const strong = await judge(poolOf(BOTH), { modelRoles: { default: { strong: { candidates: [...BOTH].reverse() } } }, snapshot: { subscriptionAuth: plan() } });
  assert.equal(strong.pool.role, "strong");
  assert.equal(rowOf(strong, "drawn").says, "strong draws one when a run starts");
});

test("a fallback list says which model runs, and who it walked past", async () => {
  const list = { ...LABEL, run: { ...LABEL.run, provider: "openrouter", model: "z-ai/glm-5", fallbackModels: ["openrouter/qwen/qwen3-coder"], models: ["openrouter/z-ai/glm-5", "openrouter/qwen/qwen3-coder"] } };
  assert.deepEqual(spoken(await judge(list), "drawn"), ["openrouter/z-ai/glm-5, the first that can run of 2", "clear"]);
  assert.equal(rowOf(await judge(list, { reads: { ...READS, cooldowns: new Map([["openrouter/z-ai/glm-5", NOW + HOUR]]) } }), "drawn").says, "openrouter/qwen/qwen3-coder, the first that can run of 2. openrouter/z-ai/glm-5 is left out: cooling down after its provider refused it");
});

test("a run is judged by the login its automation or its project chose, not by the default (#1605)", async () => {
  const row = plan().connections[0];
  const two = { ...plan(), connections: [{ ...row, quota: EXHAUSTED }, { ...row, id: "two", active: false }] };
  const claude = (logins) => ({ ...LABEL, run: { ...LABEL.run, provider: "anthropic", model: "claude-sonnet-5-5", models: ["anthropic/claude-sonnet-5-5"], ...(logins && { logins }) } });
  const at = (trigger, projects) => judge(trigger, { version: 24, snapshot: { hostBudgets: [{ ...HOST, caps: [...HOST.caps, "a:anthropic:max", "a:anthropic:two"], triggersVersion: "24", jobDataVersion: "28" }], subscriptionAuth: two, ...(projects && { projects }) } });
  const byDefault = await at(claude());
  assert.deepEqual([byDefault.verdict, byDefault.plans.map((p) => p.id)], ["holds", ["max"]]);
  const own = await at(claude({ anthropic: "two" }));
  assert.deepEqual([own.verdict, own.plans.map((p) => p.id)], ["clear", ["two"]]);
  const chose = { ...PROJECTS, projects: PROJECTS.projects.map((p) => (p.id === "web" ? { ...p, logins: { anthropic: "two" } } : p)) };
  const projects = await at(claude(), chose);
  assert.deepEqual([projects.verdict, projects.plans.map((p) => p.id)], ["clear", ["two"]]);
  assert.deepEqual((await at(claude({ anthropic: "max" }), chose)).plans.map((p) => p.id), ["max"], "the automation's before its project's");
  // Issue #1605: and its cooldown is the login's.
  const list = ["anthropic/claude-sonnet-5-5", "openrouter/qwen/qwen3-coder"];
  const cools = (login, id) => judge(poolOf(list, login ? { logins: { anthropic: login } } : {}), { version: 24, reads: { ...READS, loginCooldowns: new Map([[list[0], new Map([[id, NOW + HOUR]])]]) }, snapshot: { hostBudgets: [{ ...HOST, caps: [...HOST.caps, "a:anthropic:max", "a:anthropic:two"], triggersVersion: "24", jobDataVersion: "28" }], subscriptionAuth: { ...two, connections: two.connections.map((one) => ({ ...one, quota: row.quota })) } } });
  const said = async (login, id) => /cooling down/.test(rowOf(await cools(login, id), "drawn").says);
  assert.deepEqual([await said(null, "max"), await said("two", "two"), await said(null, "two"), await said("two", "max")], [true, true, false, false]);
  const gone = await at(claude({ anthropic: "gone" }));
  assert.notEqual(gone.verdict, "clear", "a login no machine keeps never reads as the default's");
  assert.deepEqual(gone.plans, []);
});

test("a group that goes by room or by the hour says which login it is and why, and by its order says nothing more (#1778)", async () => {
  const row = plan().connections[0], used = (usedPercent) => ({ ...USAGE, windows: [{ id: "w", observedAt: NOW, window: "five-hour", scope: "account", usedPercent, resetAt: NOW + HOUR, state: "available" }] });
  const next = { anthropic: ["max", "two"] }, logins = { max: { provider: "anthropic", ownerHost: "mini1" }, two: { provider: "anthropic", ownerHost: "mini1" } };
  const status = (max, two) => ({ ...plan(), connections: [{ ...row, quota: max }, { ...row, id: "two", active: false, quota: two }], hosts: { mini1: { bound: { anthropic: { id: "max", ownerHost: "mini1" } }, logins, next } } });
  const held = { ...LABEL, run: { ...LABEL.run, provider: "anthropic", model: "claude-sonnet-5-5", models: ["anthropic/claude-sonnet-5-5"], onlyLogins: { anthropic: "both" } } };
  const at = async (group, max, two) => {
    const view = await judge(held, { version: 28, loginGroups: { both: { provider: "anthropic", logins: ["max", "two"], ...group } }, snapshot: { hostBudgets: [{ ...HOST, caps: [...HOST.caps, "a:anthropic:max", "a:anthropic:two"], triggersVersion: "28", jobDataVersion: "35" }], subscriptionAuth: status(max, two) } });
    return [view.plans.map((p) => p.id), rowOf(view, "drawn").says];
  };
  assert.deepEqual(await at({ prefer: "room" }, used(70), used(20)), [["two"], "anthropic/claude-sonnet-5-5, on two, which has the most room now: max has less room"]);
  assert.deepEqual(await at({}, used(70), used(20)), [["max"], "anthropic/claude-sonnet-5-5, on max"]);
  assert.deepEqual(await at({ prefer: "room" }, used(70), { ...USAGE, windows: [] }), [["max"], "anthropic/claude-sonnet-5-5, on max: two does not say how much it has left"], "one that does not say leaves them in their order");
  assert.deepEqual(await at({ hours: [{ from: "00:00", to: "23:59", first: "two" }] }, used(20), used(20)), [["two"], "anthropic/claude-sonnet-5-5, on two, which its group puts first at this hour"]);
  // The hours put the other one first, and that one is full: they are not why it is this one.
  const full = { ...used(100), state: "exhausted", until: NOW + HOUR, windows: used(100).windows.map((one) => ({ ...one, state: "exhausted" })) };
  assert.match((await at({ hours: [{ from: "00:00", to: "23:59", first: "two" }] }, used(20), full))[1], /, on max: two is full/);
  // A job on a pull request that goes on with its conversation is moved by no list, so its room is not compared either.
  const resumes = async (on) => { const view = await judge({ on, run: { ...held.run, resume: true } }, { version: 28, loginGroups: { both: { provider: "anthropic", logins: ["max", "two"], prefer: "room" } }, snapshot: { hostBudgets: [{ ...HOST, caps: [...HOST.caps, "a:anthropic:max", "a:anthropic:two"], triggersVersion: "28", jobDataVersion: "35" }], subscriptionAuth: status(used(70), used(20)) } }); return [view.plans.map((p) => p.id), rowOf(view, "drawn")?.says]; };
  assert.deepEqual(await resumes({ type: "pull_request", action: ["synchronize"] }), [["max"], "anthropic/claude-sonnet-5-5, on max"]);
  assert.deepEqual((await resumes(LABEL.on))[0], ["two"], "for an issue the move is taken back only where there is a conversation");
  delete next.anthropic;
  assert.deepEqual(await at({ prefer: "room" }, used(70), used(20)), [["max"], "anthropic/claude-sonnet-5-5, on max: two can't take over from it: no list of next logins has them together"], "why the most room changes nothing here");
  assert.deepEqual([appliesForRole({ rows: [{ key: "drawn", says: "a model, on max: two is full", toAgent: "a model, on max", bounds: [], setIn: {} }] }, "agent").rows[0].says, appliesForRole({ rows: [{ key: "drawn", says: "a model, on max: two is full", toAgent: "a model, on max", bounds: [], setIn: {} }] }, "viewer").rows[0]], ["a model, on max", { key: "drawn", group: undefined, name: undefined, says: "a model, on max: two is full", state: undefined, bounds: [], setIn: {} }]);
});

test("a helper without room is named in what a start would go without, and two machines that differ in it are judged apart (#1847)", async () => {
  const helper = "anthropic/claude-sonnet-5-5", key = "openrouter/qwen/qwen3-coder";
  const helped = { ...LABEL, run: { ...LABEL.run, provider: "openrouter", model: "qwen/qwen3-coder", models: [key, helper], auxiliaryModels: [helper] } };
  const full = plan({ quota: EXHAUSTED, optionalModels: [helper] }), [row] = full.connections;
  const one = await judge(helped, { snapshot: { subscriptionAuth: full } });
  assert.equal(one.verdict, "clear");
  assert.match(rowOf(one, "drawn").says, /, without anthropic\/claude-sonnet-5-5, since its plan is full/);
  // The same login on both, and only mini1's own setting lets a job go without it.
  const both = { ...full, connections: [row, { ...row, ownerHost: "mini2", active: false, optionalModels: undefined }], hosts: Object.fromEntries(["mini1", "mini2"].map((name) => [name, { bound: { anthropic: { id: "max", ownerHost: name } }, logins: { max: { provider: "anthropic", ownerHost: name } } }])) };
  for (const names of [["mini1", "mini2"], ["mini2", "mini1"]]) {
    const two = await judge(helped, { snapshot: { subscriptionAuth: both, hostBudgets: names.map((name) => ({ ...HOST, name })) } });
    assert.deepEqual([rowOf(two, "drawn").state, rowOf(two, "drawn").on], ["depends", ["machine"]], names.join());
  }
});

test("the quota this deployment keeps back holds a job, but not one that may use it", async () => {
  const near = { subscriptionAuth: plan({ reservePercent: 80, quota: { ...USAGE, windows: [{ id: "w", observedAt: NOW, window: "five-hour", scope: "account", usedPercent: 86, resetAt: NOW + HOUR, state: "available" }] } }) };
  const claude = { ...LABEL, run: { ...LABEL.run, provider: "anthropic", model: "claude-sonnet-5-5", models: ["anthropic/claude-sonnet-5-5"] } };
  const held = await judge(claude, { snapshot: near });
  assert.equal(held.bound, "subscription");
  assert.equal(rowOf(held, "drawn").until, NOW + HOUR);
  // Another machine's login may have the same id: what is kept back is its own machine's to say (#1605).
  const [row] = near.subscriptionAuth.connections;
  const twins = { ...near.subscriptionAuth, connections: [{ ...row, ownerHost: "mini0", active: false, reservePercent: 50 }, row], hosts: { mini1: { bound: { anthropic: { id: "max", ownerHost: "mini1" } }, logins: { max: { provider: "anthropic", ownerHost: "mini1" } } } } };
  assert.match(rowOf(await judge(claude, { snapshot: { subscriptionAuth: twins } }), "drawn").says, /at the 80% this deployment keeps back/);
  assert.equal((await judge({ ...claude, run: { ...claude.run, quotaReserve: true } }, { snapshot: near })).verdict, "clear");
  assert.equal(rowOf(await judge(claude, { snapshot: { subscriptionAuth: { state: "unavailable", partial: true, connections: [] } } }), "drawn").state, "unknown", "a status nobody read does not say it runs on a key");
});

test("a job on a plan holds no dollars, so a full window does not stop it", async () => {
  const full = { dollars: { rows: [{ ledger: "deployment", window: "day", counterMicros: 25_000_000 }, { ledger: "scope", index: 1, window: "week", counterMicros: 35_000_000 }] } };
  const claude = { ...LABEL, run: { ...LABEL.run, provider: "anthropic", model: "claude-sonnet-5-5", models: ["anthropic/claude-sonnet-5-5"], maxSubscriptionUsd: "20.00" } };
  const view = await judge(claude, { snapshot: { ...full, subscriptionAuth: plan() } });
  assert.equal(view.verdict, "clear");
  assert.equal(rowOf(view, "dollars-everyone").says, "$25.00 of $25.00 today. On a plan or a free model a run holds none of it");
  assert.equal(rowOf(view, "one-run").says, "$2.00 a run, $20.00 at list price on a plan, 60 turns");
  assert.equal((await judge(claude, { snapshot: full })).first, "dollars-everyone", "on an API key it is refused");
  const mixed = await judge(poolOf(BOTH), { snapshot: { ...full, subscriptionAuth: plan() } });
  assert.deepEqual([rowOf(mixed, "dollars-everyone").state, rowOf(mixed, "dollars-everyone").on, mixed.verdict], ["depends", ["model"], "unknown"], "the draw decides, so nobody says it would start");
  assert.equal(rowOf(mixed, "dollars-everyone").says, "$25.00 of $25.00 today. No room for a run's $2.00, which only a billed model holds: it depends on which model is drawn");
  assert.equal(appliesBadge(rowOf(mixed, "dollars-everyone")), "Depends on the model drawn");
});

test("equal fits a dollar window, a model's own window is read for the model it is of, and no window holds a job without a limit", async () => {
  const at = async (micros) => (await judge(LABEL, { snapshot: { dollars: { rows: [{ ledger: "deployment", window: "day", counterMicros: micros }, { ledger: "scope", index: 1, window: "week", counterMicros: 0 }] } } })).verdict;
  assert.deepEqual([await at(23_000_000), await at(23_000_001)], ["clear", "refuses"]);
  const model = { scopedLimits: limitsOf([{ scope: "model:openrouter/qwen/qwen3-coder", dayUsd: "10.00" }]), dollars: { rows: [{ ledger: "deployment", window: "day", counterMicros: 0 }, { ledger: "model", name: "openrouter/qwen/qwen3-coder", window: "day", counterMicros: 9_000_000 }] } };
  assert.equal((await judge(LABEL, { snapshot: model })).bound, "dollars-model");
  assert.equal((await judge(poolOf(["openrouter/qwen/qwen3-coder"]), { snapshot: model })).bound, "model-window", "a drawn model waits for its window");
  assert.equal((await judge(poolOf(["openrouter/qwen/qwen3-coder"]), { snapshot: model })).verdict, "holds");
  const uncapped = await judge({ ...LABEL, run: { kind: "github", flow: "fix" } }, { env: { PI_DAILY_CAP: "200" } });
  assert.equal(uncapped.first, "one-run");
  assert.equal(rowOf(uncapped, "one-run").says, "no limit of its own, and a dollar window cannot hold a run without one, 30 turns");
});

test("the soft hold refuses as the worker's does", async () => {
  const soft = await judge(LABEL, { env: { ...ENV, PI_SOFT_HOLD_PCT: "30" } });
  assert.equal(soft.first, "jobs-everyone");
  assert.match(rowOf(soft, "jobs-everyone").says, /Inside the soft hold of 30%/);
});

test("a role's model is looked up by the pickup's own resolver", async () => {
  const role = { ...LABEL, run: { ...LABEL.run, model: "role:strong" } };
  const view = await judge(role, { modelRoles: { default: { strong: { candidates: ["openrouter/qwen/qwen3-coder", "openrouter/z-ai/glm-5"] } } } });
  assert.deepEqual(spoken(view, "drawn"), ["openrouter/qwen/qwen3-coder, of strong", "clear"]);
  assert.equal(rowOf(view, "drawn").name, "Its role's model");
  assert.equal((await judge(role, { modelRoles: {} })).first, "drawn", "a role nobody declares refuses");
});

// ── Every bound, and what is not settled ─────────────────────────────────────────────────────────────────────────────

const REPOSITORY_CRON = { on: { type: "cron", id: "sweep", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "sweep", task: "Sweep", maxCostUsd: "2.00" } };

test("every bound the worker asks is a row, a limit nobody set, or set aside with why", async () => {
  // The table covers the worker's list, each bound once but the two that share a file or a choice.
  assert.deepEqual([...new Set(Object.values(APPLIES_ROWS).flat())].sort(), PICKUP_BOUNDS.map((b) => b.key).sort());
  const full = { ...LABEL, run: { ...LABEL.run, locks: ["deploy"], secrets: { TOKEN: "op://v/t" }, privateEndpoints: ["board"], image: "pi-job:custom" } };
  const once = { on: { type: "issue", action: ["closed"], number: 41, once: true }, run: { kind: "github", flow: "fix", maxCostUsd: "2.00" } };
  for (const [name, view] of Object.entries({ label: await judge(LABEL), full: await judge(full), folder: await judge(NIGHTLY, { event: null }), schedule: await judge(REPOSITORY_CRON, { event: null }), open: await judge(LABEL, { event: null }), once: await judge(once), pool: await judge(poolOf(BOTH)), dark: await judge(LABEL, { snapshot: null, reads: null, env: null }), split: await judge(LABEL, { snapshot: { envelopeSet: true } }), canary: await judge(LABEL, { reads: { ...READS, canary: true } }) })) {
    const said = [...new Set(view.rows.map((r) => r.key.split(":")[0])), ...view.without, ...view.aside.map((a) => a.key)];
    assert.deepEqual([...said].sort(), Object.keys(APPLIES_ROWS).sort(), `${name}: each row of the table once`);
    for (const { why } of view.aside) assert.ok(why.length > 4);
    for (const row of view.rows) assert.ok(row.bounds.every((bound) => APPLIES_ROWS[row.key.split(":")[0]].includes(bound)), `${name}: ${row.key}`);
    assert.deepEqual(view.later, view.rows.filter((r) => r.state === "later").map((r) => r.key));
  }
  assert.deepEqual(spoken(await judge(once), "once"), ["it takes one event and is then spent: not spent yet", "clear"]);
});

test("an automation that is off says so first, and nothing is judged as starting", async () => {
  const off = { ...LABEL, name: "Fix api issues", off: true };
  const facts = factsOf(off, { version: 21 });
  assert.deepEqual(appliesNeeds(facts, { index: 0, event: EVENT }), { refs: [], locks: [], windows: [] }, "so nothing is asked of Valkey for it");
  // Everything else in its way as well: the first thing a person reads is that it is off.
  const view = await judge(off, { version: 21, snapshot: { queue: { pausedState: true, counts: { active: 0 } }, budget: null } });
  assert.deepEqual([view.off, view.name, view.first, view.bound, view.verdict, view.unread, view.depends], [true, "Fix api issues", "off", "automation-off", "refuses", [], []]);
  assert.deepEqual(view.rows.map((r) => [r.name, r.says]), [["Switched off", "it starts nothing until a person switches it on; what it began goes on"]]);
  assert.deepEqual([...view.rows.map((r) => r.key), ...view.without, ...view.aside.map((a) => a.key)].sort(), Object.keys(APPLIES_ROWS).sort());
  assert.equal(view.groups[0].word, "switched off");
  const on = await judge(LABEL);
  assert.deepEqual([on.off, on.name, on.aside.find((a) => a.key === "off").why], [false, null, "it is switched on"]);
  assert.equal((await judge({ ...LABEL, name: "Fix frontend issues" })).name, "Fix frontend issues");
  const page = String(renderTriggerCheckResult({ matched: { index: 0, row: 1, name: "Fix api issues", flow: "fix", route: "start" }, rules: [], gates: [], meets: view }));
  assert.match(page, /It is switched off, so this event starts nothing and nothing below is asked\./);
});

test("a schedule that is off here may be on in another machine's file, and then it depends on the machine", async () => {
  const nightly = { ...REPOSITORY_CRON, off: true };
  const two = (other) => ({ hostBudgets: [{ ...HOST, fpCron: "aaaa" }, { ...HOST, name: "mini2", fpCron: other }], doctor: { hosts: ["mini1", "mini2"].map((name) => ({ name, at: NOW, checks: [{ id: "egress.proxy", level: "ok" }] })) } });
  const apart = await judge(nightly, { event: null, version: 21, snapshot: two("bbbb") });
  assert.deepEqual([apart.off, apart.verdict, rowOf(apart, "off").name, rowOf(apart, "off").on], [false, "unknown", "Switched off", ["machine"]]);
  assert.equal(rowOf(apart, "off").says, "off in this console's file. A machine whose file has it off refuses its runs, and one whose file has it on still starts them. The triggers files of mini1 and mini2 do not hold the same schedules");
  assert.ok(scheduleOffInstalledText(two("bbbb").hostBudgets).includes(rowOf(apart, "off").says.split("file. ")[1]), "the list page's own sentence");
  assert.ok(apart.rows.length > 10, "and what its run would meet is said, since one may start it");
  const here = await judge(REPOSITORY_CRON, { event: null, snapshot: two("bbbb") });
  assert.deepEqual([rowOf(here, "off").name, rowOf(here, "off").says.split(".")[0], here.verdict], ["Its switch", "on in this console's file", "unknown"]);
  const alike = await judge(nightly, { event: null, version: 21, snapshot: two("aaaa") });
  assert.deepEqual([alike.off, alike.verdict], [true, "refuses"]);
  assert.equal((await judge({ ...LABEL, off: true }, { version: 21, snapshot: two("bbbb") })).off, true, "a label rule is the receiver's, and its file is one");
});

test("the event check names the rule that is off and would have taken the event, before the one that takes it", async () => {
  const check = (triggers, labels = ["pi:frontend"]) => {
    const text = Buffer.from(JSON.stringify({ version: 21, triggers }));
    const fs = { openSync: () => 1, fstatSync: () => ({ isFile: () => true, size: text.length }), readSync: (_fd, buffer, offset, length) => (offset >= text.length ? 0 : text.copy(buffer, offset, 0, length)), closeSync: () => {} };
    return matchTriggerEvent({ input: { forge: "github", event: "issue-labeled", repository: "acme/web", actor: "write", labels, number: 41 }, triggersPath: "x", fs });
  };
  const off = { ...LABEL, name: "Fix api issues", off: true };
  const alone = check([off]);
  assert.deepEqual([alone.result.matched, alone.result.off, alone.event], [null, { index: 0, row: 1, name: "Fix api issues" }, null]);
  const page = String(renderTriggerCheckResult(alone.result));
  assert.match(page, /<b>Fix api issues \(rule 1\) is switched off\.<\/b> It would take this event if it were on\. Now it starts nothing\./);
  assert.ok(page.indexOf("is switched off") < page.indexOf("The rules"));
  const under = check([off, LABEL]);
  assert.deepEqual([under.result.matched.index, under.result.off.index], [1, 0], "the rule under it takes the event now");
  assert.equal(check([LABEL, off]).result.off, undefined, "one that would not have taken it is no news");
  assert.equal(check([off], ["other"]).result.off, undefined);
  assert.equal(check([LABEL]).result.off, undefined);
});

test("what could not be read and what depends are two lists, and neither is clear", async () => {
  const open = await judge(LABEL, { event: null });
  assert.deepEqual(open.unread, []);
  assert.deepEqual(open.depends.map((d) => [d.key, d.on]), ["scope-slots", "project-slots", "jobs-scope", "jobs-project", "dollars-project"].map((key) => [key, ["repository"]]));
  assert.deepEqual([open.verdict, open.repository], ["unknown", null]);
  assert.equal(open.groups.find((g) => g.key === "slots").word, "depends on the repository");
  const dark = await judge(LABEL, { snapshot: { budget: null } });
  assert.deepEqual([dark.unread, dark.depends, dark.groups.find((g) => g.key === "money").word], [["jobs-everyone"], [], "1 not known"]);
  // A page of a project with several repositories asks for one, and the answer says whose word the repository is.
  const placed = await judge(LABEL, { event: null, place: { kind: "github", repo: "acme/web" } });
  assert.deepEqual([placed.verdict, placed.repository, placed.recent], ["clear", { kind: "github", repo: "acme/web", from: "asked" }, undefined]);
  assert.equal((await judge(LABEL)).repository.from, "event");
  assert.equal((await judge(REPOSITORY_CRON, { event: null })).repository.from, "file");
});

test("each group comes to a word", async () => {
  const words = (view) => view.groups.map((g) => g.word);
  assert.deepEqual(words(await judge(LABEL)), ["now", "free", "as it names", "yes", "nobody", "ready", "within every limit"]);
  const stopped = await judge(LABEL, { snapshot: { pauseWindows: windowsOf([{ scope: "*", from: "11:00", to: "14:00" }]), dollars: { rows: [{ ledger: "deployment", window: "day", counterMicros: 25_000_000 }, { ledger: "scope", index: 1, window: "week", counterMicros: 0 }] } } });
  assert.deepEqual([words(stopped)[0], words(stopped)[6]], ["held now", "refused now"]);
  assert.deepEqual(stopped.groups.map((g) => g.name), Object.values(APPLIES_GROUPS));
});

test("a queue paused on some machines is the one its jobs stand in", async () => {
  const counts = (shared, ...own) => ({ queue: { pausedState: false, pausedPartial: true, counts: { active: 0 }, fleetDegraded: null }, queueCounts: [{ queue: "pi-jobs", paused: shared, counts: {} }, ...own.map(([name, paused]) => ({ queue: `pi-jobs@${name}`, paused, counts: {} }))] });
  assert.equal((await judge(LABEL, { snapshot: counts(false, ["mini1", true]) })).verdict, "clear", "an event's job stands in the shared queue");
  assert.equal((await judge(LABEL, { snapshot: counts(true, ["mini1", false]) })).first, "queue");
  const at = (worker) => ({ ...REPOSITORY_CRON, run: { ...REPOSITORY_CRON.run, worker } });
  assert.equal((await judge(at("mini1"), { event: null, snapshot: counts(false, ["mini1", true]) })).first, "queue", "a schedule's stands in its machine's own");
  assert.deepEqual(spoken(await judge(at("mini2"), { event: null, snapshot: counts(false, ["mini1", true]) }), "queue"), ["paused on some machines, and whether on its own was not read", "unknown"]);
  const either = await judge(REPOSITORY_CRON, { event: null, snapshot: counts(false, ["mini1", true], ["mini2", false]) });
  assert.deepEqual([rowOf(either, "queue").state, rowOf(either, "queue").on], ["depends", ["machine"]]);
  assert.equal(rowOf(await judge(LABEL, { snapshot: { queueErrors: { "pi-jobs": "timeout" } } }), "queue").state, "unknown", "a queue that did not answer is not running");
});

test("a date a person put on the request holds it until then, and its ten-minute window is the dated one", async () => {
  const dated = (deferredStart) => ({ ...EVENT, deferredStart });
  const later = await judge(LABEL, { event: dated({ at: NOW + 10 * 24 * HOUR, source: "label" }) });
  assert.deepEqual([later.first, later.verdict, rowOf(later, "waits").says, rowOf(later, "waits").until], ["waits", "holds", "the date it was asked for", NOW + 10 * 24 * HOUR]);
  assert.equal((await judge(LABEL, { event: dated({ at: NOW - 1, source: "comment" }) })).verdict, "clear", "a date that has passed runs now");
  assert.equal((await judge(LABEL, { event: dated({ invalid: true, source: "comment" }) })).verdict, "refuses");
  assert.equal((await judge(LABEL, { event: dated({ at: NOW + 61 * 24 * HOUR, source: "label" }) })).verdict, "refuses", "further out than sixty days");
  assert.equal((await judge(LABEL, { event: dated({ at: NOW + 61 * 24 * HOUR, source: "label" }), env: { ...ENV, PI_DEFERRED_START_MAX_MS: String(90 * 24 * HOUR) } })).verdict, "holds", "unless the deployment allows it");
  // Its trigger's own date, when later, is the one that holds it.
  const both = await judge({ ...LABEL, run: { ...LABEL.run, waitFor: [{ after: new Date(NOW + 2 * HOUR).toISOString() }] } }, { event: dated({ at: NOW + HOUR, source: "label" }) });
  assert.deepEqual([rowOf(both, "waits").says, rowOf(both, "waits").until], ["its date", NOW + 2 * HOUR]);
  const [plain] = appliesNeeds(factsOf(LABEL), { index: 0, event: EVENT }).windows, [apart] = appliesNeeds(factsOf(LABEL), { index: 0, event: dated({ at: NOW + HOUR }) }).windows;
  assert.equal(apart, `${plain}:after:${NOW + HOUR}`);
});

test("the event check hands the date on, from a label and from a comment", async () => {
  const check = (trigger, input) => {
    const text = Buffer.from(JSON.stringify({ version: 20, triggers: [trigger] }));
    const fs = { openSync: () => 1, fstatSync: () => ({ isFile: () => true, size: text.length }), readSync: (_fd, buffer, offset, length) => (offset >= text.length ? 0 : text.copy(buffer, offset, 0, length)), closeSync: () => {} };
    return matchTriggerEvent({ input: { forge: "github", repository: "acme/web", actor: "write", number: 41, ...input }, triggersPath: "x", fs }).event.deferredStart;
  };
  const at = Date.UTC(2026, 11, 25, 9);
  assert.equal(check(LABEL, { event: "issue-labeled", labels: ["pi:frontend", "pi:after:2026-12-25T09:00:00Z"] }).at, at);
  assert.equal(check({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } }, { event: "issue-comment", comment: "@pi after 2026-12-25T09:00:00Z" }).at, at);
  assert.equal(check(LABEL, { event: "issue-labeled", labels: ["pi:frontend"] }), undefined);
});

test("a rule of several copies looks up a window for each, and says when only some join", async () => {
  const copies = { ...LABEL, run: { ...LABEL.run, replicas: 2 } };
  const { windows } = appliesNeeds(factsOf(copies), { index: 0, event: EVENT });
  assert.deepEqual(windows.map((id) => id.slice(-3)), [":r1", ":r2"]);
  const recent = async (...held) => (await judge(copies, { reads: { ...READS, windows: held.map((jobId) => ({ jobId, leftMs: 60_000 })) } })).recent;
  assert.deepEqual(await recent("gh-7", "gh-8"), { state: "joins", jobId: "gh-7", jobs: ["gh-7", "gh-8"], of: 2, until: NOW + 60_000 });
  assert.equal((await recent(null, "gh-8")).state, "joins-some");
  assert.deepEqual(await recent(null, null), { state: "free" });
});

test("a pause window with dates says them", async () => {
  const says = async (dates) => rowOf(await judge(LABEL, { snapshot: { pauseWindows: windowsOf([{ scope: "*", from: "20:00", to: "22:00", ...dates }]) } }), "pause").says;
  assert.equal(await says({}), "everything: 20:00 to 22:00 UTC. Open now");
  assert.equal(await says({ dateFrom: "2026-12-20", dateTo: "2026-12-31" }), "everything: 20:00 to 22:00 UTC, 2026-12-20 to 2026-12-31. Open now");
  assert.equal(await says({ dateFrom: "2026-12-24", dateTo: "2026-12-24" }), "everything: 20:00 to 22:00 UTC, 2026-12-24 only. Open now");
  assert.equal(await says({ dateFrom: "2027-01-01" }), "everything: 20:00 to 22:00 UTC, from 2027-01-01. Open now");
});

test("machines that answer apart leave it open, and one that says nothing is not a yes", async () => {
  const two = (second, first = {}) => ({ hostBudgets: [{ ...HOST, ...first }, { ...HOST, name: "mini2", ...second }], doctor: { hosts: ["mini1", "mini2"].map((name) => ({ name, at: NOW, checks: [{ id: "egress.proxy", level: "ok" }] })) } });
  const keys = await judge(LABEL, { snapshot: two({ credProviders: ["anthropic"] }) });
  assert.deepEqual([keys.verdict, keys.depends, rowOf(keys, "key").says], ["unknown", [{ key: "key", on: ["machine"] }], "mini2 has no key for openrouter. It depends on which machine takes it"]);
  assert.deepEqual(spoken(await judge(LABEL, { snapshot: { hostBudgets: [{ ...HOST, credProviders: null }] } }), "key"), ["not known: no machine says which keys it holds", "unknown"], "a machine of an older release publishes none");
  const silent = await judge(LABEL, { snapshot: { hostBudgets: [{ ...HOST, backends: null }] } });
  assert.deepEqual(spoken(silent, "venue"), ["local, and no machine says whether it runs it", "unknown"]);
  const apart = await judge(LABEL, { snapshot: two({ backends: { blessed: ["podman"], default: "local", floor: [] } }) });
  assert.deepEqual([rowOf(apart, "venue").state, rowOf(apart, "venue").on], ["depends", ["machine"]]);
  const proxies = await judge(LABEL, { snapshot: { ...two({}), doctor: { hosts: [{ name: "mini1", checks: [{ id: "egress.proxy", level: "ok" }] }, { name: "mini2", checks: [{ id: "egress.proxy", level: "fail" }] }] } } });
  assert.deepEqual([rowOf(proxies, "egress").says, rowOf(proxies, "egress").state, proxies.verdict], ["mini2's network proxy is down; mini1 may take it", "depends", "unknown"]);
  assert.deepEqual(spoken(await judge(LABEL, { snapshot: { queue: { pausedState: false, pausedPartial: false, counts: { active: 1 }, fleetDegraded: "timeout" } } }), "machines"), ["not known: the machines were not read", "unknown"], "a fleet read in part says nothing of room");
  const floor = await judge(LABEL, { snapshot: { hostBudgets: [{ ...HOST, backends: { blessed: ["local"], default: "local", floor: ["isolation"] } }] } });
  assert.equal(rowOf(floor, "floor").state, "later");
});

test("room counts on a machine that can run the job, and one that cannot is said to have it in vain", async () => {
  const claude = { ...LABEL, run: { ...LABEL.run, provider: "anthropic", model: "claude-sonnet-5-5", models: ["anthropic/claude-sonnet-5-5"] } };
  const full = { ...HOST, usedMemMiB: "14336" }, bound = { anthropic: { id: "max", ownerHost: "mini1" } };
  const view = await judge(claude, { snapshot: { subscriptionAuth: { ...plan(), hosts: { mini1: { bound }, mini2: { bound } } }, hostBudgets: [full, { ...HOST, name: "mini2" }], doctor: { hosts: ["mini1", "mini2"].map((name) => ({ name, at: NOW, checks: [{ id: "egress.proxy", level: "ok" }] })) } } });
  assert.deepEqual([view.first, view.verdict], ["machines", "holds"]);
  assert.equal(rowOf(view, "machines").says, "none has room now: mini1, no room for its size; mini2 has room and cannot run it");
  assert.ok(view.rows.every((r) => r.stopped === undefined && r.byMachine === undefined), "what settles the rows leaves with it");
});

test("a schedule's own last run holds the next, and a project at its share has no room", async () => {
  const run = (active, more = {}) => ({ active, queue: { pausedState: false, counts: { active: active.length }, fleetDegraded: null }, ...more });
  const busy = await judge(REPOSITORY_CRON, { event: null, snapshot: run([{ jobId: `repeat:sweep:${NOW}`, kind: "github", target: "acme/web", project: "web" }]) });
  assert.deepEqual([busy.first, busy.bound, rowOf(busy, "schedule").says], ["schedule", "schedule", "its last run is still at work, and the next waits for it"]);
  assert.equal(rowOf(await judge(REPOSITORY_CRON, { event: null, snapshot: run([], { activeUnreachable: true }) }), "schedule").state, "unknown");
  const jobs = [1, 2].map((n) => ({ id: `gh-${n}`, project: "web", memMiB: 4096, cpuCenti: 200 }));
  const share = { scopedLimits: limitsOf([{ scope: "project:web", hostShare: 50 }]), hostBudgets: [{ ...HOST, concurrency: "4", budgetRunning: "2", usedMemMiB: "8192", usedCpuCenti: "400", jobs }] };
  assert.deepEqual(spoken(await judge(LABEL, { snapshot: share }), "machines"), ["none has room now: mini1, web is at its 50% of it", "holds"]);
  assert.equal(rowOf(await judge(LABEL, { snapshot: { ...share, hostBudgets: [{ ...share.hostBudgets[0], jobs: null }] } }), "machines").state, "unknown", "whose jobs they are decides it");
  assert.equal(rowOf(await judge(LABEL, { event: null, snapshot: share }), "machines").state, "depends", "and which project it is in");
});

test("a free lock with other jobs in its line holds one that asks now, and a waiter nobody has seen for a minute does not", async () => {
  const locked = { ...LABEL, run: { ...LABEL.run, locks: ["deploy"] } };
  const line = async (...asked) => judge(locked, { reads: { ...READS, locks: new Map([["deploy", { held: false, jobId: null, asked }]]) } });
  assert.deepEqual(spoken(await line(), "locks"), ["a lock, free now", "clear"]);
  const behind = await line(5000);
  assert.deepEqual([behind.first, ...spoken(behind, "locks")], ["locks", "a lock that is free, with other jobs in line before it", "holds"]);
  assert.equal((await line(61_000, null)).verdict, "clear", "the worker takes such a waiter out of the line first");
});

test("a label rule is judged on the queue the receiver sends it to", async () => {
  const served = { ...LABEL, run: { ...LABEL.run, secretsProfile: "vault", secrets: { T: "op://v/t" } } };
  const hosts = [{ ...HOST, routes: true, caps: ["s:vault"] }, { ...HOST, name: "mini2", routes: true, caps: [] }];
  const at = (pause, more = {}) => ({ hostBudgets: hosts, doctor: { hosts: ["mini1", "mini2"].map((name) => ({ name, at: NOW, checks: [{ id: "egress.proxy", level: "ok" }] })) }, queue: { pausedState: false, pausedPartial: true, counts: { active: 0 }, fleetDegraded: null }, queueCounts: ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2"].map((queue) => ({ queue, paused: queue === pause, counts: {} })), ...more });
  assert.equal((await judge(served, { snapshot: at("pi-jobs@mini1") })).first, "queue");
  assert.equal((await judge(served, { snapshot: at("pi-jobs") })).verdict, "clear");
  const two = await judge(served, { snapshot: at("pi-jobs@mini1", { hostBudgets: [hosts[0], { ...hosts[0], name: "mini3" }, hosts[1]], queueCounts: ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2", "pi-jobs@mini3"].map((queue) => ({ queue, paused: queue === "pi-jobs@mini1", counts: {} })) }) });
  assert.deepEqual([rowOf(two, "queue").state, rowOf(two, "queue").on], ["depends", ["machine"]], "of two that can serve it the job's id picks one");
  // With no name to send it to, the shared queue lets a machine take it that cannot read its secrets, and that one refuses.
  const loose = await judge(served, { snapshot: at("none", { hostBudgets: hosts.map((h) => ({ ...h, routes: false })) }) });
  assert.deepEqual([rowOf(loose, "secrets").state, loose.verdict], ["depends", "unknown"]);
  assert.equal((await judge(served, { snapshot: at("none", { hostBudgets: [hosts[1]] }) })).first, "secrets", "and none that can refuses it");
});

test("a machine on an older release holds what it cannot read, by each store's own version", async () => {
  const on = async (trigger, host, more = {}) => judge(trigger, { version: 21, snapshot: { hostBudgets: [{ ...HOST, ...host }], ...more } });
  const lifted = { ...LABEL, run: { ...LABEL.run, maxTurns: "none" } };
  const older = await on(lifted, { version: "5.6.3", triggersVersion: "20" });
  assert.deepEqual([older.first, older.bound, older.verdict, rowOf(older, "release").says], ["release", "newer-release", "holds", "mini1 (5.6.3) runs a release that cannot read it yet, and holds a job of it until upgraded"]);
  assert.equal((await on(lifted, { jobDataVersion: "25" })).first, "release", "a job's own data has a version too");
  assert.equal((await on(LABEL, { settingsVersion: "1" }, { settings: { overlay: { maxTurns: "none" } } })).first, "release", "and the settings file");
  const silent = await on(lifted, { triggersVersion: null });
  assert.deepEqual([rowOf(silent, "release").state, silent.verdict], ["unknown", "unknown"], "a machine that does not say is not a yes");
  assert.equal((await judge(LABEL, { version: 1, snapshot: { hostBudgets: [{ ...HOST, triggersVersion: null, jobDataVersion: null }] } })).verdict, "clear", "a file every release reads asks nobody");
});

test("a plan's use that was read too long ago is not known, and the rows say it is read again", async () => {
  const claude = { ...LABEL, run: { ...LABEL.run, provider: "anthropic", model: "claude-sonnet-5-5", models: ["anthropic/claude-sonnet-5-5"] } };
  for (const quota of [{ ...USAGE, observedAt: NOW - 6 * 60_000 }, { ...USAGE, observedAt: null, fresh: false, state: "unknown" }]) {
    const view = await judge(claude, { snapshot: { subscriptionAuth: plan({ quota }) } });
    assert.deepEqual([view.verdict, spoken(view, "drawn")], ["unknown", ["not known: how much of its plan is used was not read in the last 5 minutes, and is read again when a run starts", "unknown"]]);
  }
});

test("a budget split, a rule's secrets and a branch somebody read are said as they stand", async () => {
  const split = await judge(LABEL, { snapshot: { envelopeSet: true } });
  assert.deepEqual([rowOf(split, "split").state, split.verdict], ["unknown", "unknown"], "a share nobody read here is not room");
  const secrets = await judge({ ...LABEL, run: { ...LABEL.run, secrets: { A: "op://v/a", B: "op://v/b" } } });
  assert.deepEqual(spoken(secrets, "secrets"), ["2, read from their store when a run starts", "later"]);
  assert.deepEqual(spoken(await judge(LABEL, { branch: { protected: true, says: "main needs a review and takes no force push" } }), "branch"), ["main needs a review and takes no force push", "clear"]);
  const open = await judge(LABEL, { branch: { protected: false, says: "main needs no review and takes a force push" } });
  assert.deepEqual([open.first, open.verdict], ["branch", "refuses"]);
  const unread = await judge(LABEL, { branch: { protected: null } });
  assert.deepEqual([...spoken(unread, "branch"), unread.verdict], ["not known: GitHub did not answer. It is asked again before a run", "unknown", "unknown"]);
});

test("a plan's refusal is said after a full machine, as the worker says it", async () => {
  const claude = { ...LABEL, run: { ...LABEL.run, provider: "anthropic", model: "claude-sonnet-5-5", models: ["anthropic/claude-sonnet-5-5"] } };
  const without = { ...claude, run: { ...claude.run, excludeExtensions: ["pi-anthropic-oauth"] } };
  const full = { hostBudgets: [{ ...HOST, usedMemMiB: "14336" }] };
  const view = await judge(without, { snapshot: { subscriptionAuth: plan({ state: "connected" }), ...full } });
  assert.deepEqual([view.first, view.verdict], ["machines", "holds"]);
  assert.deepEqual([(await judge(without, { snapshot: { subscriptionAuth: plan({ state: "connected" }) } })).first, rowOf(view, "drawn").state], ["drawn", "refuses"]);
  // Issue #1840: with no package at all the login's own is loaded still, so nothing refuses it.
  const alone = await judge({ ...claude, run: { ...claude.run, packages: false } }, { snapshot: { subscriptionAuth: plan({ state: "connected" }) } });
  assert.deepEqual([alone.first, rowOf(alone, "drawn").state], [null, "clear"]);
  // Issue #1605: a login that is signed out is a wait of the plan's own, which the worker meets before it looks at the machine.
  const out = await judge(claude, { snapshot: { subscriptionAuth: plan({ state: "reauth-required" }), ...full } });
  assert.deepEqual([out.first, out.verdict, rowOf(out, "drawn").state], ["drawn", "holds", "holds"]);
});

test("a rule with no limit says so, and never as a number", async () => {
  const lifted = await judge({ ...LABEL, run: { ...LABEL.run, maxCostUsd: "none", maxTurns: "none" } }, { version: 21 });
  assert.equal(rowOf(lifted, "one-run").says, "$8.00 a run, no turn limit", "the word lifts the rule's own limit, and the deployment's still holds");
  const open = await judge({ ...LABEL, run: { ...LABEL.run, maxCostUsd: "none", maxTurns: "none" } }, { version: 21, env: { PI_DAILY_CAP: "200", PI_PROVIDER: ENV.PI_PROVIDER, PI_MODEL: ENV.PI_MODEL }, snapshot: { scopedLimits: limitsOf([]) } });
  assert.deepEqual(spoken(open, "one-run"), ["no dollar limit, no turn limit", "clear"]);
  assert.ok(!JSON.stringify([lifted, open]).includes("none a run") && !JSON.stringify([lifted, open]).includes("$none"));
});

test("the page names what keeps a task from starting, what was not read and what depends, each apart", async () => {
  const triggers = [{ ...LABEL, run: { ...LABEL.run, locks: ["night-gate"], waitFor: [{ profile: "ci-green" }] } }];
  const draw = async (view, role = "viewer") => String(renderTriggerCheckResult({ matched: { index: 0, row: 1, flow: "fix", route: "start" }, rules: [], gates: [], meets: appliesForRole(view, role) })).replace(/\s+/g, " ");
  const clear = await draw(await judge(LABEL));
  assert.match(clear, /Nothing read here would hold it or refuse it\. 1 more is asked only when its run starts\./);
  const dark = await draw(await judge(LABEL, { snapshot: { budget: null } }));
  assert.doesNotMatch(dark, /Nothing read here/);
  assert.match(dark, /Not known: Jobs, everyone\. So nothing here says it would start\./);
  const open = await draw(await judge(LABEL, { event: null }));
  assert.doesNotMatch(open, /Nothing read here|Not known:/);
  assert.match(open, /depend on the repository\. So nothing here says it would start\./);
  assert.match(open, /<b>Depends on the repository<\/b>/);
  const named = await judge(triggers[0]);
  assert.match(await draw(named, "operator"), /night-gate.*ci-green|ci-green.*night-gate/);
  assert.doesNotMatch(await draw(named, "viewer"), /night-gate|ci-green/);
});

// ── The reads ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Valkey's clock, an hour behind this console's: a waiter's age is told by the one that stamped it. */
const SERVER_NOW = NOW - HOUR;

/** A Valkey that answers GET, PTTL, TIME and a lock's line from a map, counting what it is asked. */
function fakeRedis(values = {}) {
  const asked = [];
  return { asked, trips: 0, pipeline(commands) { this.trips += 1; asked.push(...commands); return { exec: async () => commands.map(([command, key]) => [null, command === "time" ? [String(SERVER_NOW / 1000), "0"] : command === "pttl" ? (key in values ? 240_000 : -2) : values[key] ?? null]) }; } };
}

test("beside the page's snapshot it is one round trip: a read for the canary, two a model (an API key's cooldown and its logins'), three a lock and Valkey's time, two for an event", async () => {
  const trigger = poolOf(BOTH, { locks: ["deploy", "release"] });
  const facts = factsOf(trigger);
  const needs = appliesNeeds(facts, { index: 0 });
  assert.deepEqual(needs, { refs: BOTH, locks: ["deploy", "release"], windows: [] });
  const id = semanticWindowIdOf("github", { repo: "acme/web", target: { type: "issue", number: 41 }, flow: "fix", trigger: { matched: EVENT.matched } });
  const window = `bull:pi-jobs:de:${id}`;
  const redis = fakeRedis({ [modelCooldownKey(BOTH[1])]: JSON.stringify({ kind: "rate-limited", until: NOW + HOUR }), [loginCooldownsKey(BOTH[0])]: { one: JSON.stringify({ kind: "rate-limited", until: NOW + 7 }) }, [lockClaimKey("deploy")]: "mini1#gh-9/a1", [lockQueueKey("deploy")]: ["gh-10", "gh-11"], [lockFactsKey("deploy")]: { "gh-10": `${SERVER_NOW - 9000}:${SERVER_NOW - 5000}` }, [window]: "gh-7" });
  await readAppliesNow(redis, needs);
  assert.deepEqual([redis.trips, redis.asked.length], [1, 12]);
  const event = appliesNeeds(facts, { index: 0, event: EVENT });
  assert.deepEqual(event.windows, [id], "the window's id is the one a producer adds under");
  redis.asked.length = 0;
  const reads = await readAppliesNow(redis, event);
  assert.deepEqual([redis.trips, redis.asked.length], [2, 14]);
  assert.ok(redis.asked.every(([command]) => ["get", "pttl", "zrange", "hgetall", "time"].includes(command)), "it writes nothing");
  assert.equal(reads.canary, false);
  assert.equal(reads.cooldowns.get(BOTH[1]), NOW + HOUR);
  assert.deepEqual([[...reads.loginCooldowns.get(BOTH[0])], reads.loginCooldowns.get(BOTH[1]).size], [[["one", NOW + 7]], 0]);
  assert.deepEqual(reads.locks.get("deploy"), { held: true, jobId: "gh-9", asked: [5000, null] });
  assert.deepEqual(reads.windows, [{ jobId: "gh-7", leftMs: 240_000 }]);
  const view = await appliesTo(facts, { index: 0, event: EVENT, reads });
  assert.deepEqual(view.recent, { state: "joins", jobId: "gh-7", jobs: ["gh-7"], of: 1, until: NOW + 240_000 }, "an event inside the ten minutes starts no second job");
  assert.equal(appliesNeeds(facts, { index: 0, event: { ...EVENT, number: undefined } }).windows.length, 0, "an event with no item has no window");
});

test("a Valkey that does not answer, or answers an error, is null and never an empty answer", async () => {
  // The reader unrefs its deadline. This fake has no socket to keep the event loop alive until it fires.
  const alive = setInterval(() => {}, 1000);
  try {
    assert.equal(await readAppliesNow({ pipeline: () => ({ exec: () => new Promise(() => {}) }) }, {}, { timeoutMs: 5 }), null);
  } finally {
    clearInterval(alive);
  }
  assert.equal(await readAppliesNow({ pipeline: () => ({ exec: async () => [[new Error("LOADING"), null]] }) }), null);
  assert.equal(await readAppliesNow({ pipeline: () => { throw new Error("closed"); } }), null);
  assert.deepEqual((await judge(LABEL, { reads: null })).recent, { state: "unknown" });
});

// ── Who sees what ────────────────────────────────────────────────────────────────────────────────────────────────────

test("a lock's and a check's names are an operator's, and no role reads a path or a secret's name", async () => {
  const trigger = { ...LABEL, run: { ...LABEL.run, locks: ["night-gate"], waitFor: [{ profile: "ci-green" }], secrets: { DEPLOY_TOKEN: "op://vault/deploy" } } };
  const folder = await judge(NIGHTLY, { event: null, snapshot: { pauseWindows: windowsOf([{ scope: "/srv/site", from: "11:00", to: "14:00" }]) } });
  assert.equal(rowOf(folder, "pause").says, "its folder: 11:00 to 14:00 UTC. Quiet now");
  for (const role of ["viewer", "agent", "operator"]) assert.ok(!JSON.stringify(appliesForRole(folder, role)).includes("/srv/site"), role);
  const view = await judge(trigger, { reads: { ...READS, locks: new Map([["night-gate", { held: true, jobId: "gh-9" }]]) } });
  for (const role of ["viewer", "agent"]) {
    const text = JSON.stringify(appliesForRole(view, role));
    for (const word of ["night-gate", "ci-green", "DEPLOY_TOKEN", "op://"]) assert.ok(!text.includes(word), `${role}: ${word}`);
    assert.match(text, /a lock another job holds/);
  }
  const operator = appliesForRole(view, "operator");
  assert.deepEqual(rowOf(operator, "locks").own, { locks: ["night-gate"], held: ["night-gate"] });
  assert.deepEqual(rowOf(operator, "waits").own, { checks: ["ci-green"] });
  for (const word of ["DEPLOY_TOKEN", "op://"]) assert.ok(!JSON.stringify(operator).includes(word), word);
  assert.equal(rowOf(view, "waits").state, "later", "the check is a starting run's to ask: no script runs here");
  assert.equal(appliesForRole(null, "viewer"), null);
});

test("what never takes effect is judged on the same facts, with the plans the hosts published", async () => {
  const triggers = [LABEL, { ...LABEL, run: { ...LABEL.run, flow: "late" } }, { ...NIGHTLY, run: { ...NIGHTLY.run, maxCostUsd: "8.00", provider: "anthropic", model: "claude-sonnet-5-5", models: ["anthropic/claude-sonnet-5-5"] } }];
  const limits = { scopedLimits: limitsOf([{ scope: "project:web", dayUsd: "3.00" }]) };
  const reasons = (snapshot) => neverOf(factsOf(triggers, { snapshot })).notes.map((n) => [n.reason, n.index]);
  assert.deepEqual(reasons({ ...limits, subscriptionAuth: plan() }), [["earlier-rule", 1]], "on a plan its cap holds nothing");
  assert.deepEqual(reasons(limits), [["earlier-rule", 1], ["job-cap-over-window", 2]], "with no plan anywhere it can never fit");
  assert.deepEqual(reasons({ ...limits, subscriptionAuth: { state: "partial", connections: [] } }), [["earlier-rule", 1]], "and a status read in part proves nothing");
  assert.deepEqual(neverOf({ ...factsOf(LABEL), triggers: null }).untold, [{ reason: "earlier-rule", file: "triggers" }]);
});

test("a spent one-shot and a row that is not there have no jobs to speak of", async () => {
  const spent = { on: { type: "issue", action: ["closed"], number: 4, once: true, disarmed: { at: "2026-12-01T00:00:00Z" } }, run: { kind: "github", flow: "fix" } };
  assert.equal(await judge(spent), null);
  assert.equal(await judge(LABEL, { index: 7 }), null);
  assert.deepEqual(appliesNeeds(factsOf(spent), { index: 0 }), { refs: [], locks: [], windows: [] });
  assert.ok(APPLIES_ENV_KEYS.every((key) => !/SECRET|TOKEN$|PASSWORD|VALKEY/.test(key)));
});

test("the facts take their caller's clock and have none of their own", async () => {
  assert.throws(() => appliesFacts({ triggersPath: "x" }), /clock/);
  // A pool with a plan, a lock, a date, a window and a pause: whatever the view asks, nothing in it looks at a clock of its own.
  const busy = poolOf(BOTH, { locks: ["deploy"], waitFor: [{ after: new Date(NOW + HOUR).toISOString() }] });
  const snapshot = { subscriptionAuth: plan(), scopedLimits: limitsOf([{ scope: `model:${BOTH[1]}`, dayUsd: "5.00", weekUsd: "9.00" }]), pauseWindows: windowsOf([{ scope: "*", from: "20:00", to: "22:00" }]) };
  const real = Date.now;
  const before = JSON.stringify(await judge(busy, { snapshot, event: { ...EVENT, deferredStart: { at: NOW + HOUR, source: "label" } } }));
  Date.now = () => { throw new Error("a clock of its own"); };
  try { assert.equal(JSON.stringify(await judge(busy, { snapshot, event: { ...EVENT, deferredStart: { at: NOW + HOUR, source: "label" } } })), before); } finally { Date.now = real; }
});

// ── The reader, and the event check over it ──────────────────────────────────────────────────────────────────────────

/** A reader over one triggers file and the `.env` a test gives, counting what it asks of each. */
function readerOf(triggers, { env = ENV, readNow = async () => READS, unread = [], at = NOW } = {}) {
  const asked = { env: 0, needs: [], files: 0 };
  const reader = makeAppliesReader({
    triggersPath: "/d/triggers.json",
    fs: { readFileSync: () => { asked.files += 1; return JSON.stringify({ version: 20, triggers }); } },
    readEnv: (keys) => { asked.env += 1; assert.deepEqual(keys, APPLIES_ENV_KEYS); if (env === null) throw new Error("unreadable"); return { env, unread, hazardLine: null }; },
    readNow: async (needs) => { asked.needs.push(needs); const reads = await readNow(needs); return reads === null ? null : { ...reads, cooldowns: new Map(needs.refs.map((ref) => [ref, null])), loginCooldowns: new Map(needs.refs.map((ref) => [ref, new Map()])) }; },
    now: () => at,
  });
  return { reader, asked };
}

test("the reader asks Valkey once for a trigger, and never for what never takes effect", async () => {
  const { reader, asked } = readerOf([poolOf(BOTH, { locks: ["deploy"] }), LABEL, { ...LABEL, run: { ...LABEL.run, flow: "late" } }]);
  const view = await reader.of(0, snapshotOf(), { role: "viewer", event: EVENT });
  assert.equal(view.verdict, "clear");
  assert.equal(asked.needs.length, 1);
  const never = reader.never(snapshotOf(), "viewer");
  assert.deepEqual(never.notes.map((n) => [n.reason, n.rows, n.sentence]), [["earlier-rule", [2, 1], "Rule 2 never starts: rule 1 is earlier and takes every issue labelled pi:frontend."], ["earlier-rule", [3, 1], "Rule 3 never starts: rule 1 is earlier and takes every issue labelled pi:frontend."]]);
  assert.equal(asked.needs.length, 1, "files alone");
});

test("a note calls a rule by the name a person gave it, and one that is off is in none", async () => {
  const late = { ...LABEL, run: { ...LABEL.run, flow: "late" } };
  const notes = (triggers) => makeAppliesReader({ triggersPath: "x", fs: { readFileSync: () => JSON.stringify({ version: 21, triggers }) }, readEnv: () => ({ env: ENV }), now: () => NOW }).never(snapshotOf(), "viewer").notes.map((n) => [n.title, n.sentence]);
  assert.deepEqual(notes([{ ...LABEL, name: "Fix frontend issues" }, late]), [["An earlier rule always takes it", "Rule 2 never starts: rule 1, Fix frontend issues, is earlier and takes every issue labelled pi:frontend."]]);
  assert.deepEqual(notes([{ ...LABEL, off: true }, late]), [], "it takes no event from the next");
  assert.deepEqual(notes([LABEL, { ...late, off: true }]), [], "and is no news itself");
  const nightly = { ...NIGHTLY, name: "Docs nightly", run: { ...NIGHTLY.run, maxCostUsd: "8.00", provider: "openrouter", model: "z-ai/glm-5" } };
  const capped = makeAppliesReader({ triggersPath: "x", fs: { readFileSync: () => JSON.stringify({ version: 20, triggers: [nightly] }) }, readEnv: () => ({ env: ENV }), now: () => NOW }).never(snapshotOf({ scopedLimits: limitsOf([{ scope: "project:web", dayUsd: "3.00" }]) }), "viewer");
  assert.equal(capped.notes[0].title, "Docs nightly is refused every night");
});

test("the proof is kept for the files it was made from, and made again when one changes or the hour turns", async () => {
  const triggers = [LABEL, { ...LABEL, run: { ...LABEL.run, flow: "late" } }];
  let at = NOW, proofs = 0;
  const reader = makeAppliesReader({ triggersPath: "x", fs: { readFileSync: () => JSON.stringify({ version: 20, triggers }) }, readEnv: () => ({ env: ENV }), now: () => at, prove: (facts) => { proofs += 1; return neverOf(facts); } });
  const notes = (snapshot = snapshotOf()) => reader.never(snapshot, "operator").notes.length;
  assert.deepEqual([notes(), notes(), proofs], [1, 1, 1]);
  assert.deepEqual([notes(snapshotOf({ budget: { day: 99 } })), proofs], [1, 1], "a counter is none of its business");
  assert.deepEqual([notes(snapshotOf({ pauseWindows: windowsOf([{ scope: "acme/docs", from: "20:00", to: "08:00" }, { scope: "acme/docs", from: "08:00", to: "20:00" }]) })), proofs], [2, 2]);
  triggers.pop();
  assert.deepEqual([notes(), proofs], [0, 3]);
  at += HOUR;
  assert.deepEqual([notes(), proofs], [0, 4]);
});

test("a deployment whose file cannot be told, and a reader that throws, leave unknown rows and no guess", async () => {
  for (const options of [{ env: null }, { unread: ["PI_DAILY_CAP"] }]) {
    const view = await readerOf([LABEL], options).reader.of(0, snapshotOf(), { role: "operator", event: EVENT });
    assert.equal(rowOf(view, "jobs-everyone").state, "unknown", JSON.stringify(options));
    assert.equal(view.verdict, "unknown");
  }
  const thrown = await readerOf([{ ...LABEL, run: { ...LABEL.run, locks: ["deploy"] } }], { readNow: async () => { throw new Error("closed"); } }).reader.of(0, snapshotOf(), { role: "operator", event: EVENT });
  assert.equal(rowOf(thrown, "locks").state, "unknown");
});

test("a folder goes by its last name, an agent reads that it is one, and a rule by its own name where it has one", async () => {
  const proof = { notes: [{ reason: "no-open-hour", scope: "/srv/site", windows: 2, rules: [4] }, { reason: "earlier-rule", index: 13, by: [1], label: "pi:frontend" }, { reason: "job-cap-over-window", index: 0, capMicros: 4_000_000, window: { ledger: "project", name: "docs", window: "day", capMicros: 3_000_000 } }], untold: [] };
  const said = (role, nameOf) => neverForRole(proof, role, { nameOf }).notes.map((n) => n.sentence);
  assert.deepEqual(said("operator", (i) => (i === 1 ? "Fix frontend issues" : null)), [
    "The folder site starts nothing: its 2 pause windows together cover the whole week. One window only makes a task wait until it ends.",
    "Rule 14 never starts: rule 2, Fix frontend issues, is earlier and takes every issue labelled pi:frontend.",
    "Its job cap, $4.00, is above docs's day cap, $3.00.",
  ]);
  assert.match(said("agent")[0], /^A folder starts nothing/);
  assert.equal(neverForRole(proof, "viewer").notes[2].title, "Rule 1 is refused every time");
  for (const role of ["operator", "viewer", "agent"]) assert.ok(!JSON.stringify(neverForRole(proof, role)).includes("/srv/"), role);
});

test("the event check answers with what the matched rule would meet, in the event's repository, and says the live check may differ", async () => {
  const triggers = [LABEL, { on: { type: "label", any: ["pi"] }, run: { kind: "azure", repository: "web", flow: "fix" } }];
  const text = Buffer.from(JSON.stringify({ version: 20, triggers }));
  const fs = { openSync: () => 1, fstatSync: () => ({ isFile: () => true, size: text.length }), readSync: (_fd, buffer, offset, length) => (offset >= text.length ? 0 : text.copy(buffer, offset, 0, length)), closeSync: () => {} };
  const input = { forge: "github", event: "issue-labeled", repository: "acme/web", actor: "write", labels: ["pi:frontend"], number: 41 };
  const { result, event } = matchTriggerEvent({ input, triggersPath: "x", fs });
  assert.deepEqual(event, { ...EVENT, matched: { index: 0, type: "label", label: "pi:frontend" } });
  assert.equal(matchTriggerEvent({ input: { ...input, number: undefined }, triggersPath: "x", fs }).event.number, undefined, "the form's default number names no item");
  assert.equal(matchTriggerEvent({ input: { ...input, labels: ["other"] }, triggersPath: "x", fs }).event, null);
  assert.equal(matchTriggerEvent({ input: { ...input, forge: "azure", repository: "acme/described", labels: ["pi"] }, triggersPath: "x", fs }).event.repo, "acme/web", "an Azure work item's repository is its rule's");
  const { reader } = readerOf(triggers, { readNow: async () => ({ ...READS, windows: [{ jobId: "gh-7", leftMs: 60_000 }] }) });
  const quiet = snapshotOf({ pauseWindows: windowsOf([{ scope: "acme/web", from: "11:00", to: "14:00" }]) });
  const page = String(renderTriggerCheckResult({ ...result, meets: await reader.of(0, quiet, { role: "viewer", event }), never: reader.never(quiet, "viewer") }));
  assert.match(page, /What it would meet now/);
  assert.match(page, /<b>Quiet hours<\/b> would make it wait until/);
  assert.ok(page.includes(APPLIES_NOTICE));
  assert.match(page, /would join .*gh-7.* and start no second one/s);
  assert.doesNotMatch(page, /Never takes effect/, "nothing to say is not a heading");
  assert.match(page, /asked later, when its run starts/);
  assert.equal(APPLIES_STATE_WORDS.clear, null);
  const twice = readerOf([LABEL, LABEL]).reader.never(snapshotOf(), "viewer");
  assert.match(String(renderTriggerCheckResult({ ...result, never: twice })), /An earlier rule always takes it.*rule 1 is earlier/s);
});

test("a mapped label depends on the repository and considers only its own lock", async () => {
  const repositoryLock = { default: "other", byRepo: { "github:acme/web": "web" } };
  const entry = { ...LABEL, run: { ...LABEL.run, repositoryLock } };
  const opts = { version: 23, reads: { ...READS, locks: new Map([["web", { held: true, jobId: "gh-9" }]]) } };
  assert.equal(rowOf(await judge(entry, { ...opts, event: null }), "locks").state, "depends");
  assert.equal(rowOf(await judge(entry, opts), "locks").state, "holds");
  assert.equal(rowOf(await judge(entry, { ...opts, event: { ...EVENT, repo: "acme/api" } }), "locks").state, "clear");
  assert.deepEqual(appliesNeeds(factsOf(entry, opts), { index: 0, event: EVENT }).locks, ["web"]);
});

test("issue #1843: a job of another agent hears whether its machine can run it, what it can't do, and that its own plan is asked before a start", async () => {
  const NEON = "google-ai-ultra/gemini-4-neon", QWEN = "openrouter/qwen/qwen3-coder", chosen = { version: 29, modelAgents: { "google-ai-ultra": "antigravity" } };
  const single = { ...LABEL, run: { ...LABEL.run, provider: "google-ai-ultra", model: "gemini-4-neon", maxCostUsd: undefined } };
  const stands = (state) => ({ ...chosen, env: {}, snapshot: { hostBudgets: [{ ...HOST, agentJobs: { antigravity: { state, venue: "local" } } }] } });
  const said = async (state, entry = single) => { const all = await judge(entry, stands(state)); return { all, drawn: rowOf(all, "drawn"), agent: all.rows.find((row) => row.key === "agent"), key: rowOf(all, "key") }; };
  const ready = await said("ready");
  assert.deepEqual([ready.drawn.state, ready.agent.state], ["clear", "clear"]);
  assert.match(ready.drawn.says, /gemini-4-neon, with Antigravity on its own plan\. Whether that has room is asked right before a start/);
  assert.match(ready.agent.says, /^Antigravity, which can do all it asks for/);
  assert.match(ready.key.says, /its agent signs in for it/);
  for (const [state, does, words] of [["signed-out", "refuses", /nobody signed in to its agent there/], ["trial-failed", "refuses", /did not pass the trial there/], ["trial-needed", "holds", /tried there first, which costs nothing/]]) {
    const { drawn } = await said(state);
    assert.equal(drawn.state, does, state);
    assert.match(drawn.says, words);
  }
  assert.match(rowOf(await judge(single, { ...chosen, env: {} }), "drawn").says, /no machine says whether it can run its agent/);
  const capped = await said("ready", { ...single, run: { ...single.run, maxCostUsd: "2.00" } });
  assert.equal(capped.agent.state, "refuses");
  assert.match(capped.agent.says, /^Antigravity can't .*dollars.*Refused before it spends anything$/);
  const kept = await said("ready", { ...single, run: { ...single.run, agent: "pi" } });
  assert.doesNotMatch(JSON.stringify(kept.all), /Antigravity|its agent/, "one that stays with pi hears nothing of it");
  const pool = await said("ready", poolOf([NEON, QWEN]));
  assert.notEqual(pool.drawn.state, "refuses");
});
