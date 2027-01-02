import { writeFileSync } from "node:fs";
import { makeFindOptionalModels } from "@edgehero/pi-dispatch/triggers-file";
import { join } from "node:path";
import { makeProcessor } from "../../../worker/src/index.mjs";
import { createAuthService } from "../../../worker/src/auth-connections.mjs";
import { dayKey, monthKey, weekKey } from "../../../worker/src/budget.mjs";
import { loadConfig } from "../../../worker/src/config.mjs";
import { cronFingerprint } from "../../../worker/src/fingerprint.mjs";
import { budgetField, hostBudgetSettings, makeHostBudget } from "../../../worker/src/host-budget.mjs";
import { jobNeeds, routeForgeJob } from "../../../worker/src/capabilities.mjs";
import { JOB_DATA_VERSION } from "../../../worker/src/job-data-version.mjs";
import { builtinModel, checkModelsKnown } from "../../../worker/src/model-catalog.mjs";
import { modelCooldownKey } from "../../../worker/src/model-cooldowns.mjs";
import { EXIT_AUTH_CAPABILITY } from "../../../worker/src/image-preflight.mjs";
import { parsePauseWindows, pauseHoldOf } from "../../../worker/src/pause-windows.mjs";
import { parseProjects } from "../../../worker/src/projects.mjs";
import { QUEUE, hostQueueName } from "../../../worker/src/queue.mjs";
import { resolveSettings } from "../../../worker/src/runtime-settings.mjs";
import { makeInFlight, modelDollarKeyPrefix, parseScopedLimits, scopeDollarKeyPrefix, scopeKeyPrefix } from "../../../worker/src/scoped-limits.mjs";
import { makeSubscriptionQuotaStore, normalizeClaudeQuota } from "../../../worker/src/subscription-quota.mjs";
import { makeSubscriptionRuntime, subscriptionIdentity } from "../../../worker/src/subscription-runtime.mjs";
import { publishSubscriptionStatus, readSubscriptionStatus } from "../../../worker/src/subscription-status.mjs";
import { loadSchedules } from "../../../worker/src/schedules.mjs";
import { makeCheckOnlyWhenOff, makeCheckSwitchedOff } from "../../../worker/src/triggers-file.mjs";
import { healthStateKey, makeHealthStore, nextHealthState } from "@edgehero/pi-dispatch/health-state";
import { TRIGGERS_FILE_VERSION, entriesAsWritten, parseTriggersDocument, triggersFileVersionFor } from "../../../worker/src/triggers.mjs";
import { deferRecordOf, withDeferRecords } from "../../../worker/test/helpers/defer-redis.mjs";
import { modelSelectionRedis } from "../../../worker/test/helpers/model-selection-redis.mjs";
import { filter } from "../../../receiver/src/filter.mjs";
import { groupTriggers } from "../../../receiver/src/trigger-groups.mjs";
import { appliesFacts, appliesNeeds, appliesTo, readAppliesNow } from "../../src/applies-view.mjs";
import { matchTriggerEvent } from "../../src/trigger-check.mjs";
import { tempDir } from "./temp-dir.mjs";

/**
 * One deployment's state, given to both sides of issue #1325's promise: the running pickup (`run`, the worker's own
 * `makeProcessor` with the real `runJob`, subscription runtime, sign-in service, quota store and host budget) and what the
 * console says of the same state (`view`). Neither is told the other's answer, and the state is written once: the counters
 * and cooldowns sit in one store under the worker's own keys, and the console reads the plan as the worker publishes it.
 *
 * What a starting run alone asks is let through on the worker's side (the image, the proxy, the forge), since the view says
 * of those that they are asked later.
 */
export const NOW = Date.UTC(2026, 11, 15, 12, 0);
export const HOUR = 3_600_000;
const HOST = "mini1";
const ENV = { PI_DAILY_CAP: "200", PI_MAX_COST_USD: "8.00", PI_DAILY_COST_USD: "25.00", PI_PROVIDER: "openrouter", PI_MODEL: "qwen/qwen3-coder" };
const PROJECTS = parseProjects(JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web", "/srv/site"] }] }), "projects.json");
const GENERATION = "12345678-1234-4234-8234-123456789abc";
const KEYED = { day: dayKey, week: weekKey, month: monthKey };

/** When the first of the models a wait names frees up, as its record says; the job itself asks again every minute. */
const soonest = (models) => { const times = (models ?? []).map((m) => m.freeAt).filter((ms) => Number.isSafeInteger(ms)); return times.length === 0 ? null : Math.min(...times); };

/** The plan on `anthropic`: its sign-in's state, its credit, and how much of its five-hour window is used. */
function planOf({ id = "max", state = "connected", creditMicros = null, used = 20, extra = false, reserve = null } = {}) {
  const row = { id, provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: HOST, root: "/opt/pi/adapter", digest: "a".repeat(64), ...(creditMicros === null ? {} : { extraUsageCreditMicros: creditMicros }) };
  const iso = (at) => new Date(at).toISOString();
  return { row, state, reserve, reading: { five_hour: { utilization: used, resets_at: iso(NOW + 3 * HOUR) }, seven_day: { utilization: 10, resets_at: iso(NOW + 48 * HOUR) }, extra_usage: { is_enabled: extra } } };
}

/**
 * `triggers` (the first is the one judged), and what stands in their way: `modelRoles`, `env`, `limits`, `windows`, `plan`
 * (`planOf`'s fields, null for none, with `ageMs`, how long ago its use was read, `unread` for never, and `now`, what the
 * provider answers when it is read again), `keys` (the providers `mini1` holds a key for), `cooling` (ref to end), `spent`
 * (micro-dollars by ledger and window, and `jobs`), and `paused`, the queues somebody paused.
 *
 * The machines: `mini1` is always there. `running` and `waiting` are its jobs (`{ id, project, memMiB, cpuCenti }`), each
 * taken or left waiting by the real host budget in that order, where `budgetEnv` gives it one; `named` whether it declared a
 * name; `caps` what it can serve, its venues (`b:`, `local` alone where it names none) and labels (`l:`) with it; `older` the triggers file version an older release of it reads. `others` are more machines
 * with the same fields and a `name`; `fileOff` is a machine whose own triggers file has the schedule off. `oldReceiver` is a receiver that does not read the off switch, and queues as it did.
 * `watchSources` is the file's, and `health` what each target of its source was last measured as (issue #1626).
 */
const venuesOf = (caps = []) => { const named = caps.filter((c) => c.startsWith("b:")).map((c) => c.slice(2)); return named.length > 0 ? named : ["local"]; };
export async function deployment({ triggers, modelRoles = {}, env = {}, limits = [], windows = [], plan = null, keys = ["openrouter"], cooling = {}, spent = {}, running = [], waiting = [], budgetEnv = null, named = false, caps = [], older = null, fileOff = false, others = [], paused = [], oldReceiver = false, watchSources = null, health = {} }) {
  const store = modelSelectionRedis();
  store.incrby = async (key, n) => { const next = Number(store.store.get(key) ?? 0) + Number(n); store.store.set(key, String(next)); return next; };
  store.decrby = async (key, n) => store.incrby(key, -n);
  const kept = {};
  for (const [name, source] of Object.entries(watchSources ?? {})) for (const target of source.health.targets) if (health[target.id] !== undefined) (kept[healthStateKey(name)] ??= {})[target.id] = JSON.stringify(nextHealthState(null, target, health[target.id], { now: NOW - 60_000, intervalMinutes: source.health.intervalMinutes }));
  store.hgetall = async (key) => kept[key] ?? {};
  store.pipeline = (commands) => ({ exec: async () => commands.map(([op, key]) => [null, op === "get" ? store.store.get(key) ?? null : op === "hgetall" ? Object.entries(kept[key] ?? {}).flat() : -2]) });
  const redis = withDeferRecords(store);
  const set = (key, value) => store.store.set(key, String(value));
  const at = new Date(NOW);
  const limitRows = parseScopedLimits(JSON.stringify({ version: 3, limits }), "scoped-limits.json");
  const pauseRows = parsePauseWindows(JSON.stringify({ windows }), "pause-windows.json");
  const roles = Object.keys(modelRoles).length > 0 ? { modelRoles } : {};
  // The version the file needs, as a writer stamps it: an older machine is held by that and by nothing else.
  const fileVersion = triggersFileVersionFor({ triggers: [triggers].flat(), ...roles, ...(watchSources === null ? {} : { watchSources }) });
  const text = JSON.stringify({ version: fileVersion, triggers: [triggers].flat(), ...(watchSources === null ? {} : { watchSources }), ...(Object.keys(modelRoles).length > 0 ? { modelRoles } : {}) });
  const document = parseTriggersDocument(text, "triggers.json");
  const triggersPath = join(tempDir("applies-world-"), "triggers.json");
  writeFileSync(triggersPath, text);
  const settingsEnv = { ...ENV, ...env };
  const config = loadConfig(settingsEnv);

  const dollars = [];
  for (const [window, micros] of Object.entries(spent.deployment ?? { day: 0 })) { set(KEYED[window](at, "budget:usd"), micros); dollars.push({ ledger: "deployment", name: null, index: null, window, counterMicros: micros }); }
  for (const [index, row] of limitRows.entries()) {
    const model = row.scope.startsWith("model:") ? row.scope.slice(6) : null;
    for (const window of ["day", "week", "month"]) {
      if (!row[`${window}Usd`]) continue;
      const micros = spent[row.scope]?.[window] ?? 0;
      set(KEYED[window](at, model === null ? scopeDollarKeyPrefix(row.scope) : modelDollarKeyPrefix(model)), micros);
      dollars.push({ ledger: model === null ? "scope" : "model", name: model ?? row.scope, index, window, counterMicros: micros });
    }
  }
  const counts = limitRows.map((row) => Object.fromEntries(["day", "week", "month"].filter((w) => Number.isSafeInteger(row[w])).map((w) => { const n = spent.jobs?.[row.scope] ?? 0; set(KEYED[w](at, scopeKeyPrefix(row.scope)), n); return [w, n]; })));
  for (const [ref, until] of Object.entries(cooling)) set(modelCooldownKey(ref), JSON.stringify({ kind: "rate-limited", until }));

  // The plan, signed in through the real service over a store in memory, and its usage recorded in the real quota store.
  // Every machine reads one connections file, and the plan's sign-in is mini1's: another hands its jobs to that machine.
  const names = [HOST, ...others.map((m) => m.name)];
  const signIns = new Map();
  if (plan !== null) {
    const p = planOf(plan);
    const saved = { version: 1, id: p.row.id, provider: p.row.provider, adapter: p.row.adapter, generation: 1, accountGroup: GENERATION, state: p.state, credential: p.state === "connected" ? { access: "a", refresh: "r", expires: NOW + 8 * HOUR } : null, registration: { hostId: GENERATION }, lastRefreshAt: NOW };
    const quota = makeSubscriptionQuotaStore({ redis, now: () => NOW });
    for (const host of names) {
      const auth = createAuthService({ policy: { version: 1, connections: [p.row], bindings: { anthropic: p.row.id } }, host, now: () => NOW, adapters: { [p.row.adapter]: {} }, store: { read: () => saved, transaction: async (_id, fn) => fn(saved, async () => {}) } });
      const prepareSnapshot = async (provider) => { const row = await auth.check(provider); return { ok: true, snapshot: { ...row, kind: "subscription", expiresAt: NOW + 8 * HOUR, deadlineAt: NOW + HOUR, env: { ANTHROPIC_OAUTH_TOKEN: "x" } } }; };
      const usage = async () => { const row = await auth.check("anthropic"); return { ...row, kind: "observation", observedAt: NOW, payload: planOf({ ...plan, used: plan.now ?? plan.used }).reading }; };
      const runtime = makeSubscriptionRuntime({ auth: { ...auth, prepareSnapshot, validateSnapshot: async () => true, usage }, quota, now: () => NOW, lookup: builtinModel, packageRootFor: () => ({ root: "/opt/pi/adapter" }), quotaReservePercent: host === HOST ? p.reserve : null, reserveGranted: async (job) => [triggers].flat()[job.trigger?.matched?.index]?.run.quotaReserve === true, optionalModels: config.optionalModels, optionalNamed: makeFindOptionalModels({ triggersPath }) });
      signIns.set(host, { auth, runtime });
    }
    if (p.state === "connected" && plan.unread !== true) await quota.record(subscriptionIdentity(await signIns.get(HOST).auth.check("anthropic")), normalizeClaudeQuota(p.reading, { observedAt: NOW - (plan.ageMs ?? 0) }));
    for (const host of names) await publishSubscriptionStatus(redis, host, signIns.get(host).runtime);
  }
  const status = await readSubscriptionStatus({ get: store.get }, names);

  // Each machine as the worker keeps it: its budget with what runs and what waits entered through the real gate, oldest first.
  const machines = new Map();
  for (const m of [{ name: HOST, keys, running, waiting, budgetEnv, named, caps, older, fileOff }, ...others]) {
    // Each machine reads its own triggers file, and publishes a fingerprint of the schedules in it.
    const file = m.fileOff ? parseTriggersDocument(JSON.stringify({ version: 21, triggers: [triggers].flat().map((t) => ({ ...t, off: true })), ...roles }), "triggers.json") : document;
    let at = NOW - 60_000, hostBudget = null;
    if (m.budgetEnv) {
      hostBudget = makeHostBudget({ settings: hostBudgetSettings(m.budgetEnv, { memMiB: 4096, cpuCenti: 200 }), jobDefault: { memMiB: 4096, cpuCenti: 200 }, scopedLimits: () => limitRows, countLimit: () => 4, containerGone: async () => null, now: () => at, log: () => {} });
      await hostBudget.ready;
      for (const [list, admitted] of [[m.running ?? [], true], [m.waiting ?? [], false]]) for (const job of list) {
        const gate = hostBudget.gate({ id: job.id, ticket: hostBudget.enter(job.id), project: job.project, size: { memMiB: job.memMiB, cpuCenti: job.cpuCenti }, limits: limitRows, getState: async () => "delayed" });
        if (gate.admitted !== admitted) throw new Error(`the case's own job ${job.id} was ${admitted ? "not admitted" : "admitted"}: ${gate.why ?? ""}`);
      }
      at = NOW;
    }
    const held = hostBudget?.snapshot(limitRows) ?? { memMiB: 65_536, cpuCenti: 3200, running: 0, usedMemMiB: 0, usedCpuCenti: 0, heldMemMiB: 0, heldCpuCenti: 0, waiters: 0 };
    machines.set(m.name, {
      ...m, hostBudget, file,
      row: {
        name: m.name, image: "pi-job:5.7.2", version: m.older ? "5.6.3" : "5.7.2", concurrency: "4", budgetRunning: String(held.running), budgetMemMiB: budgetField(held.memMiB), budgetCpuCenti: budgetField(held.cpuCenti), usedMemMiB: String(held.usedMemMiB), usedCpuCenti: String(held.usedCpuCenti),
        heldMemMiB: String(held.heldMemMiB), heldCpuCenti: String(held.heldCpuCenti), waiters: String(held.waiters), jobs: (m.running ?? []).map(({ id, project, memMiB, cpuCenti }) => ({ id, project, memMiB, cpuCenti })), caps: m.caps ?? [], capsSeen: true, staleMs: 1000, routes: m.named === true, backends: { blessed: venuesOf(m.caps), default: "local", floor: [] },
        credProviders: [...(m.keys ?? keys), ...(plan !== null && plan.state === undefined && m.name === HOST ? ["anthropic"] : [])],
        fpCron: cronFingerprint(file.triggers.filter((t) => t.on.type === "cron").map((t) => ({ schedulerId: t.on.id, pattern: t.on.pattern, run: t.run })), { tz: "UTC" }) ?? "",
        triggersVersion: String(m.older ?? TRIGGERS_FILE_VERSION), jobDataVersion: String(JOB_DATA_VERSION), settingsVersion: "2", pauseWindowsVersion: "1",
      },
    });
  }
  const rows = [...machines.values()].map((m) => m.row);
  const queues = [QUEUE, ...rows.filter((row) => row.routes).map((row) => hostQueueName(row.name))];
  const snapshot = {
    settings: { overlay: {} }, pauseWindows: { windows: pauseRows }, scopedLimits: { limits: limitRows }, projects: { projects: PROJECTS },
    queue: { pausedState: queues.every((name) => paused.includes(name)), pausedPartial: paused.length > 0 && !queues.every((name) => paused.includes(name)), counts: { active: running.length }, fleetDegraded: null }, queueErrors: {}, queueCounts: queues.map((name) => ({ queue: name, paused: paused.includes(name), counts: {} })),
    active: running.map((job) => ({ jobId: job.id, kind: "github", target: "acme/web#1", project: job.project, host: HOST })), activeUnreachable: false,
    budget: { day: 0, week: 0, month: 0, tokensToday: 0 }, scopedBudget: { rows: counts }, dollars: { rows: dollars },
    hostBudgets: rows, subscriptionAuth: status, doctor: { hosts: rows.map(({ name }) => ({ name, at: NOW, checks: [{ id: "egress.proxy", level: "ok" }] })) }, defaultBackend: "local",
  };

  const schedule = [triggers].flat()[0].on.type === "cron" ? [triggers].flat()[0].on.id : null;

  /** What the console says of a schedule, or of `event`, a person's description of it as the form sends it. */
  async function view(event = {}) {
    if (schedule !== null) {
      const facts = appliesFacts({ triggersPath, env: settingsEnv, snapshot, now: NOW });
      return appliesTo(facts, { index: 0, reads: await readAppliesNow(redis, appliesNeeds(facts, { index: 0 })) });
    }
    const { result, event: matched } = matchTriggerEvent({ input: { forge: "github", event: "issue-labeled", repository: "acme/web", actor: "write", number: 41, labels: ["pi:x"], ...event }, triggersPath });
    const facts = appliesFacts({ triggersPath, env: settingsEnv, snapshot, now: NOW });
    // An event that a rule which is off would have taken: the check names it, and What applies says why of that rule.
    if (matched === null && result.off?.index === 0) return appliesTo(facts, { index: 0, place: { kind: "github", repo: "acme/web" }, reads: await readAppliesNow(redis, appliesNeeds(facts, { index: 0 })) });
    if (matched === null) throw new Error(`no event: ${JSON.stringify(result.refusal ?? result.rules)}`);
    const asked = { index: matched.matched.index, event: matched };
    return appliesTo(facts, { ...asked, reads: await readAppliesNow(redis, appliesNeeds(facts, asked)) });
  }

  /**
   * What the worker does with the job the receiver makes of the same event: `{ state, why, until, model, ledger }`, or null
   * where `machine` never takes it, since the receiver sent it to another one's queue. A paused queue hands out no job.
   */
  async function run({ name = "issues", subset, draw = undefined, machine = HOST } = {}) {
    // A rule that is off takes no event. Its job is the one a receiver that does not read the switch queued, after it.
    const judged = oldReceiver ? entriesAsWritten(document.triggers) : document.triggers;
    const { hostBudget, keys: held = keys, older: reads = null, file, row } = machines.get(machine);
    let made, queueName, id = "gh-1";
    if (schedule !== null) {
      // The run its schedule queued on the machine that serves it, as that machine's loader makes its data.
      const [served] = loadSchedules({ triggersFile: "triggers.json", workerNameDeclared: row.routes, workerName: machine, maxCostUsd: null }, { readFileSync: () => JSON.stringify({ version: Math.max(21, fileVersion), ...(watchSources === null ? {} : { watchSources }), triggers: [triggers].flat().map(({ off: _off, ...t }) => t), ...roles }), existsSync: () => true, fleet: row.routes });
      if (served.unserved !== undefined) return null;
      [made, queueName, id] = [served.data, row.routes ? hostQueueName(machine) : QUEUE, `repeat:${schedule}:${NOW}`];
    } else {
      const received = filter(name, subset ?? { action: "labeled", label: { name: "pi:x" }, sender: { id: 2 }, repository: { full_name: "acme/web" }, issue: { number: 41, title: "t", body: "b", labels: [{ name: "pi:x" }], author_association: "OWNER" } }, { triggers: groupTriggers(judged) }, 1, "d-1", true);
      if (!received.enqueue) throw new Error(`no job: ${received.reason}`);
      // Which of several machines that can serve a job gets it comes with the job's id, so one that goes to this one is looked for.
      const route = (jobId) => routeForgeJob({ hosts: rows.map((r) => ({ ...r, caps: r.caps.join(",") })), needs: jobNeeds(received.job), jobId });
      id = Array.from({ length: 64 }, (_, i) => `gh-${i + 1}`).find((jobId) => [null, machine].includes(route(jobId)));
      if (id === undefined) return null;
      const sent = route(id);
      [made, queueName] = [{ kind: "github", ...received.job }, sent === null ? QUEUE : hostQueueName(sent)];
    }
    if (paused.includes(queueName)) return { state: "holds", why: "queue-pause", until: null, model: null, logs: [] };
    const signIn = signIns.get(machine) ?? null;
    const logs = [];
    let started = null;
    const processor = makeProcessor({
      cancelJob() {}, stopContainer() {}, redis, now: () => NOW, hostName: machine, multiHost: row.routes, triggersNewer: () => reads !== null && reads < fileVersion, timeoutMs: 100_000, recordRun() {},
      getSettings: () => ({ ...resolveSettings(config, { overlay: {} }), concurrency: 4 }), readModelRoles: () => document.modelRoles ?? {},
      scopedLimits: () => limitRows, projects: () => PROJECTS, pauseHold: (job, ms) => pauseHoldOf(pauseRows, job, ms), inFlight: makeInFlight(), jobSizeEnv: {},
      ...(hostBudget === null ? {} : { hostBudget }),
      modelEndpoints: () => [], endpointSlots: makeInFlight(), overlayModels: () => null, findLocks: () => ({ locks: [] }),
      deps: {
        // The processor counts its windows by this one, not by the pickup's `now`.
        now: new Date(NOW), allowedModels: config.allowedModels, builtinModel, ...(signIn === null ? {} : { subscriptionRuntime: signIn.runtime }), ...(draw === undefined ? {} : { randomInt: draw }),
        checkModelsKnown: (refs) => checkModelsKnown(refs, { readOverlay: () => null }),
        checkProviderCredential: async (job) => { const checked = signIn === null ? { managed: false } : await signIn.auth.check(job.provider); return checked.managed ? checked : { ok: held.includes(job.provider) }; },
        checkOnlyWhenOff: makeCheckOnlyWhenOff({ triggersPath, readStates: (source) => makeHealthStore(redis).read(source), now: () => NOW }),
        checkSwitchedOff: makeCheckSwitchedOff({ since: { look: () => file.triggers, after: () => true } }),
        blessedBackends: venuesOf(row.caps), machineLabels: async () => ({ labels: row.caps.filter((c) => c.startsWith("l:")).map((c) => c.slice(2)), archUnknown: false }), imagePreflight: async () => ({ ok: true, image: "pi-job", capabilities: [EXIT_AUTH_CAPABILITY, "modelPolicy", "modelFailover", "costCap"] }), egressPreflight: async () => ({ ok: true }), resolveSecrets: async ({ secretsProfile, secrets }) => (jobNeeds({ secretsProfile, secrets }).every((need) => row.caps.includes(need)) ? { ok: true, secrets: {} } : { profileUnknown: secretsProfile }),
        mintToken: async () => "tok", isDefaultBranchProtected: async () => true, prepareWorkspace: async () => ({ workspace: "/w", workspaceDir: "/w", jobDir: "/j" }), stageModelRoleInputs: async () => {},
        runContainer: async ({ job }) => { started = job; return { code: 0, aborted: false, turns: 1 }; }, cleanup: async () => {}, comment: async () => {}, log: (event, fields) => logs.push({ event, ...fields }),
      },
    });
    const data = { ...made, ...(made.modelSelection ? { modelSelectionGeneration: GENERATION } : {}) };
    const job = { id, name: made.kind, attemptsMade: 0, timestamp: NOW, queueName, data, moveToDelayed: async () => {}, updateData: async (next) => { job.data = next; } };
    try {
      const result = await processor(job, "lock", new AbortController().signal);
      const ledger = logs.findLast((l) => l.event === "over_dollar_budget")?.ledger ?? null;
      return { state: result.outcome === "completed" ? "runs" : "refuses", why: result.reason ?? null, model: started === null ? null : `${started.provider}/${started.model}`, ...(ledger === null ? {} : { ledger }), logs };
    } catch (error) {
      if (error?.name !== "DelayedError") throw error;
      const record = deferRecordOf(redis, job.id);
      return { state: "holds", why: record.why, until: record.resetAt ?? soonest(record.models) ?? record.until, model: null, logs };
    }
  }
  return { view, run, snapshot, redis, machines: [...machines.keys()] };
}
