/**
 * What applies to an automation's jobs, and what an event would meet now (issue #1325, `REQ-WHAT-APPLIES`): one row per bound
 * of the worker's own list (`PICKUP_BOUNDS`), with its value, today's use where this console reads one, where it is set, and
 * whether it would hold or refuse a job now. The first that would is marked, by the worker's order (`firstPickupBound`).
 *
 * A READ, never an admission. Every decision is the worker's own function over counters and files this console already holds:
 * nothing is reserved, queued or claimed, no wait check runs and no token is minted. The worker asks again when a job
 * starts, and may answer otherwise. Which model a job runs on and what it then holds in dollars are asked of
 * `readModelWorlds` (the worker's pickup-read.mjs), once for each way that is still open, and only combined here: this file
 * holds no rule of its own for a plan, a key, a list, a pool or a role, and admin/test/applies-worker.test.mjs compares its
 * answers with the running pickup's.
 *
 * A ROW'S STATE, closed (`APPLIES_STATES`):
 *   - `clear`: it was read, and would let a job through now;
 *   - `holds` and `refuses`: it was read, and would keep a job waiting or end it;
 *   - `depends`: it was read, and the answer turns on something not settled yet (`on`, of `PICKUP_OPEN`): the repository an
 *     event names, the machine that takes the job, the model a pool draws, a free slot on a model server;
 *   - `later`: only a starting run asks it (a wait check, the forge's branch protection, a machine's own answer);
 *   - `unknown`: it should have been read here and was not.
 * Only `clear` counts as free. The answer's `verdict` is `clear` when no row stops a job and none is unknown or depends, and
 * those two are listed apart (`unread`, `depends`), since a label rule's repository is no failed read;
 * `later` rows are counted beside it, so a page can say what is still to be asked.
 *
 * WHO SEES WHAT (`appliesForRole`). No row holds a folder's path or a secret's name, for any role: a folder is "its folder".
 * A lock's and a wait check's names are the operator's own words, so a viewer and an agent token read the kind of thing, as
 * `wait-words.mjs` has it. Why it is that login and not another (issue #1778) is said to a person alone (`toAgent`): it names logins
 * the work never ran on, and when their plans are full. A model, a machine, a project's id and a limit's numbers are what each already reads.
 *
 * PURE but for `appliesFacts` (the triggers file, read once) and `readAppliesNow` (one round trip to Valkey). Every other fact
 * is the page's own snapshot.
 */
import { listMoves } from "./login-reach.mjs";
import { GUARANTEES } from "@edgehero/pi-dispatch/agents";
import { packagesNeedPi } from "@edgehero/pi-dispatch/sign-in-packages";
import { agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { jobCountVerdict, tokenCapVerdict, windowState } from "@edgehero/pi-dispatch/budget";
import { CANARY_LOCK_KEY } from "@edgehero/pi-dispatch/canary-lock";
import { hostsPlacedOn, jobNeeds, loginWishes } from "@edgehero/pi-dispatch/capabilities";
import { loadConfig } from "@edgehero/pi-dispatch/config";
import { cronRunPrefixes, semanticWindowKeyOf } from "@edgehero/pi-dispatch/bullmq-internals";
import { dollarWindowCaps, dollarWindowFits } from "@edgehero/pi-dispatch/dollar-budget";
import { deferredStartMaxOf } from "@edgehero/pi-dispatch/deferred-start";
import { admit, neverFits, publishedBudget, projectBudgetRow } from "@edgehero/pi-dispatch/host-budget";
import { healthStateKey, healthStatesOf } from "@edgehero/pi-dispatch/health-state";
import { jobDataVersionFor } from "@edgehero/pi-dispatch/job-data-version";
import { resolveJobSize } from "@edgehero/pi-dispatch/job-size";
import { builtinModel as catalogModel } from "@edgehero/pi-dispatch/model-catalog";
import { loginCooldownsKey, modelCooldownKey } from "@edgehero/pi-dispatch/model-cooldowns";
import { withoutText } from "./missing-helpers.mjs";
import { modelOnList, splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { roleEntriesFor, roleRefsOf } from "@edgehero/pi-dispatch/model-roles";
import { effectiveCostCapMicros, formatMicros } from "@edgehero/pi-dispatch/money";
import { LOCK_LINE_SCAN_MAX, LOCK_PRUNE_MS, holderOf, lockClaimKey, lockFactsKey, lockQueueKey } from "@edgehero/pi-dispatch/named-locks";
import { judgeOnlyWhenOff } from "@edgehero/pi-dispatch/only-when-off";
import { automationScope, neverTakesEffect, neverWords } from "@edgehero/pi-dispatch/never-takes-effect";
import { pauseHoldOf, pauseHolds, pauseWindowApplies, pauseWindowsVersionFor } from "@edgehero/pi-dispatch/pause-windows";
import { PICKUP_BOUNDS, PICKUP_BOUND_GROUPS, firstPickupBound } from "@edgehero/pi-dispatch/pickup-bounds";
import { askedLogins } from "@edgehero/pi-dispatch/login-choice";
import { askedOnlyLogins, chooseLogins } from "@edgehero/pi-dispatch/login-limits";
import { PICKUP_OPEN, dependsOnOf, drawnAt, handedOver, pickupCooldownRefs, readModelWorlds } from "@edgehero/pi-dispatch/pickup-read";
import { projectOf } from "@edgehero/pi-dispatch/projects";
import { QUEUE, SEMANTIC_WINDOW_MS, defaultRepeatStrategy, hostQueueName, semanticWindowIdOf } from "@edgehero/pi-dispatch/queue";
import { resolveSettings, settingsVersionFor } from "@edgehero/pi-dispatch/runtime-settings";
import { concurrencyFor, dollarCapsFor, isModelScope, isProjectScope, limitFor, modelDollarRows, projectDollarCapsFor, projectRowFor } from "@edgehero/pi-dispatch/scoped-limits";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "@edgehero/pi-dispatch/subscription-routes";
import { selectedLocks, asWritten, isOff, parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { poolTitleOf, runWithPool } from "./pool-names.mjs";
import { recordInRepo } from "./costs.mjs";
import { placementRows, triggerSandboxHosts } from "./console/trigger-sandbox.mjs";
import { notionalBoundProviders, subscriptionAuthView } from "./subscription-auth-view.mjs";
import { afterMs } from "@edgehero/pi-dispatch/wait-for";
import { scheduleFilesDiffer, scheduleFilesDifferText } from "./trigger-list.mjs";
import { triggerSizeShown } from "./trigger-size-shown.mjs";
import { listed } from "./words.mjs";
import { passedWords } from "./login-how.mjs";

export const APPLIES_STATES = Object.freeze(["clear", "holds", "refuses", "depends", "later", "unknown"]);

/** A state as a badge says it, beside a row that stops a job or cannot be told; a clear row has none. */
export const APPLIES_STATE_WORDS = Object.freeze({ clear: null, holds: "Would wait", refuses: "Would refuse", depends: "Depends", later: "Asked when a run starts", unknown: "Not known" });

/** What a row that depends turns on (`PICKUP_OPEN`), in words: short for a badge, and whole for its sentence. */
export const APPLIES_ON_WORDS = Object.freeze({
  repository: Object.freeze({ short: "the repository", says: "depends on the repository: an event says which" }),
  machine: Object.freeze({ short: "the machine", says: "depends on which machine takes it" }),
  model: Object.freeze({ short: "the model drawn", says: "depends on which model is drawn" }),
  server: Object.freeze({ short: "its model server", says: "depends on whether its model server has a free slot" }),
});
/** A row's badge, with what it depends on. */
export const appliesBadge = (row) => (row.state === "depends" ? `Depends on ${listed(row.on.map((on) => APPLIES_ON_WORDS[on].short))}` : APPLIES_STATE_WORDS[row.state]);

/**
 * Every row there is, by key, with the bounds of the worker's list it speaks for. An answer holds each as a row, in
 * `without` (a limit nobody set) or in `aside` (what does not concern this automation, with why), so nothing the worker asks
 * is left out unsaid; admin/test/applies-view.test.mjs holds this table to `PICKUP_BOUNDS` and each answer to this table.
 */
export const APPLIES_ROWS = Object.freeze({
  off: ["automation-off"], target: ["health-target"], release: ["newer-release"], settings: ["settings", "newer-release"], queue: ["queue-pause"], pause: ["pause-window"], waits: ["wait-for"], once: ["one-shot"],
  canary: ["canary"], locks: ["locks"], schedule: ["schedule"], "scope-slots": ["repository-slots", "folder"], "project-slots": ["project-slots"],
  allowed: ["model-choice", "model-allowed"], drawn: ["model-choice", "subscription", "model-cooldown", "model-window"], key: ["model-key"], endpoints: ["model-endpoint"],
  machines: ["host-room", "job-size", "host-slots"],
  gates: ["approval"], questions: ["question"],
  venue: ["venue"], labels: ["labels"], agent: ["agent"], floor: ["venue-floor"], image: ["image"], egress: ["egress"], "private-endpoints": ["private-endpoint", "private-endpoint-slots"], secrets: ["secrets"], branch: ["branch-protection"],
  tokens: ["tokens-day"], "jobs-scope": ["jobs-scope"], "jobs-project": ["jobs-project"], "jobs-everyone": ["jobs-deployment"], split: ["envelope", "dollars-other"],
  "dollars-everyone": ["dollars-deployment"], "dollars-scope": ["dollars-scope"], "dollars-project": ["dollars-project"], "dollars-model": ["dollars-model"], "one-run": ["job-cap"],
});

/** The groups' headings, as the cards have them, in the order a page shows them. */
export const APPLIES_GROUPS = Object.freeze({ when: "When it may run", slots: "Slots", models: "Models", room: "Room on a machine", who: "Who must agree", where: "Where", money: "Money" });

/** Said wherever the rows of an event are shown. */
export const APPLIES_NOTICE = "The live check may differ: nothing is held for you here.";

/**
 * The deployment's settings the caps come from, beside what the console's read side already holds. The worker reads them from
 * its `.env`; the console takes them from the same file at each read, and a file it cannot tell makes the rows unknown.
 */
export const APPLIES_ENV_KEYS = Object.freeze(["PI_DAILY_CAP", "PI_WEEKLY_CAP", "PI_MONTHLY_CAP", "PI_DAILY_TOKEN_CAP", "PI_SOFT_HOLD_PCT", "PI_MAX_TURNS", "PI_MAX_COST_USD", "PI_DAILY_COST_USD", "PI_WEEKLY_COST_USD", "PI_MONTHLY_COST_USD", "PI_PROVIDER", "PI_MODEL", "PI_ALLOWED_MODELS", "PI_JOB_MEMORY", "PI_JOB_CPUS", "PI_DEFERRED_START_MAX_MS", "PI_WAIT_AFTER_MAX_MS"]);

// ── The facts ────────────────────────────────────────────────────────────────────────────────────────────────────────

const rowsOf = (view, key) => (Array.isArray(view?.[key]) ? view[key] : view?.missing === true ? [] : null);

/**
 * What the rows are judged from: the triggers file through the loaders' own parse, the deployment's effective settings
 * (`env` over the worker's defaults, the settings file over both, as at a pickup), and the snapshot as it is. `env` null means
 * the deployment's file could not be told. `endpoints` is the console's reading of the local model servers (a function, which
 * may throw), null for a wiring without one, and `overlay` its reading of the overlay models.json, asked only where the
 * worker would ask and throwing as the worker's does. A part that does not load is null, and its rows say so.
 */
export function appliesFacts({ triggersPath, snapshot = null, env = null, endpoints = null, overlay = null, builtinModel = catalogModel, fs = nodeFs, now }) {
  if (!Number.isSafeInteger(now)) throw new TypeError("appliesFacts needs the caller's clock");
  let document = null, reserves = [], optionals = [], credits = [], sizes = [], fileVersion = 1;
  try {
    const text = fs.readFileSync(triggersPath, "utf8");
    document = parseTriggersDocument(text, "triggers file");
    // `run.quotaReserve` is the live file's alone: the loader checks it and carries it nowhere, so it is read as the worker reads it.
    const raw = JSON.parse(text);
    reserves = raw.triggers.map((entry) => entry?.run?.quotaReserve === true);
    // Issue #1847: and so is `run.optionalModels`, an empty list included.
    optionals = raw.triggers.map((entry) => (Array.isArray(entry?.run?.optionalModels) ? entry.run.optionalModels.filter((ref) => typeof ref === "string") : null));
    // Issue #1606: and so is `run.planCredit`.
    credits = raw.triggers.map((entry) => (typeof entry?.run?.planCredit === "boolean" ? entry.run.planCredit : null));
    // Issue #1610: and so is a size of its own.
    sizes = raw.triggers.map((entry) => triggerSizeShown(entry?.run));
    fileVersion = Number.isSafeInteger(raw.version) ? raw.version : 1;
  } catch { document = null; }
  const own = env === null ? null : Object.fromEntries(APPLIES_ENV_KEYS.filter((key) => typeof env[key] === "string").map((key) => [key, env[key]]));
  let config = null;
  try { if (own !== null) config = loadConfig(own); } catch { /* the worker would not start on it */ }
  const read = snapshot?.settings ?? null;
  const settings = read === null ? null : read.invalid ? { invalid: read.invalid, newer: read.newer } : config === null ? null : resolveSettings(config, { overlay: read.overlay ?? {} });
  let modelEndpoints = null, modelEndpointsUnread = false;
  try { modelEndpoints = typeof endpoints === "function" ? endpoints() : null; } catch { modelEndpointsUnread = true; }
  return {
    now,
    triggers: document?.triggers ?? null,
    modelRoles: document?.modelRoles ?? {},
    modelPools: document?.modelPools ?? {},
    loginGroups: document?.loginGroups ?? {},
    // Issue #1843: pi's packages are nothing to another agent, so a job of one is refused where some are staged and it leaves them in.
    packages: packagesNeedPi(snapshot?.stagedPackages?.packages) || snapshot?.ownExtensions === true,
    // Issue #1778: which agent runs a provider's models, which a pickup asks before it draws one.
    modelAgents: document?.modelAgents ?? {},
    watchSources: document?.watchSources ?? {},
    reserves, optionals, credits,
    sizes,
    // What a worker must read of the files every job meets, by the registry's own fields (issue #761): as declared, or as needed.
    versions: { triggersVersion: fileVersion, settingsVersion: read === null || read.invalid ? 1 : settingsVersionFor(read.overlay ?? {}), pauseWindowsVersion: pauseWindowsVersionFor(rowsOf(snapshot?.pauseWindows, "windows") ?? []) },
    env: own,
    settingsInvalid: Boolean(settings?.invalid),
    settingsNewer: settings?.newer === true,
    settings: settings === null || settings.invalid ? null : settings,
    allowedModels: config?.allowedModels ?? null,
    windows: rowsOf(snapshot?.pauseWindows, "windows"),
    limits: rowsOf(snapshot?.scopedLimits, "limits"),
    projects: rowsOf(snapshot?.projects, "projects"),
    modelEndpoints, modelEndpointsUnread, builtinModel,
    overlay: overlay ?? (() => modelEndpoints?.models ?? null),
    deferredMaxMs: deferredStartMaxOf(own), afterMaxMs: config?.waitAfterMaxMs ?? null,
    snapshot,
  };
}

/**
 * What can never take effect, from the same facts (`neverTakesEffect`). The published subscriptions say which providers run
 * on a plan; where that was not read whole, every provider that may be on one counts as if it were.
 */
export function neverOf(facts) {
  if (facts.triggers === null) return { notes: [], untold: [{ reason: "earlier-rule", file: "triggers" }] };
  const status = facts.snapshot?.subscriptionAuth;
  return neverTakesEffect({
    triggers: facts.triggers, windows: facts.windows, limits: facts.limits, projects: facts.projects, settings: facts.settings,
    allowedModels: facts.allowedModels, modelEndpoints: facts.modelEndpoints, modelEndpointsUnread: facts.modelEndpointsUnread, builtinModel: facts.builtinModel,
    planProviders: status?.state === "ready" ? notionalBoundProviders(status, { now: facts.now, any: true }) : new Set(SUBSCRIPTION_ROUTE_PROVIDERS),
    nextRunOf: (pattern) => defaultRepeatStrategy(facts.now, { pattern }), now: facts.now,
  });
}

/**
 * The trigger at `index` with the place its jobs run: the event's repository where one came, the repository a page asks it
 * for (`place`, a label rule of a project with several), else what the file names. `repository` says which of the three.
 * One that is switched off (issue #1359) is read as the file has it, and `off` says so: what it would do is not what it does.
 * A schedule runs on a machine by that machine's own file. Where the machines' files hold other schedules than each other's,
 * `differ` names them, and this console's file does not settle whether it starts.
 */
function subjectOf(facts, { index, event = null, place = null }) {
  const loaded = facts.triggers?.[index] ?? null;
  const entry = loaded === null ? null : asWritten(loaded);
  if (entry === null || typeof entry.run?.kind !== "string") return null;
  const asked = entry.run.kind === "local" ? null : event ?? place;
  const scope = asked !== null ? { kind: asked.kind ?? entry.run.kind, repo: asked.repo } : automationScope(entry);
  const repository = entry.run.kind === "local" || scope === null ? null : { kind: scope.kind, repo: scope.repo, from: event !== null ? "event" : asked !== null ? "asked" : "file" };
  const differ = entry.on.type === "cron" ? scheduleFilesDiffer(facts.snapshot?.hostBudgets) : null;
  return { entry, index, off: isOff(loaded) && differ === null, offHere: isOff(loaded), differ, name: automationName(loaded, index, () => null), on: entry.on, run: entry.run, quotaReserve: facts.reserves?.[index] === true, optionalModels: facts.optionals?.[index] ?? null, planCredit: facts.credits?.[index] ?? null, size: facts.sizes?.[index] ?? {}, scope, repository, event, project: scope === null || facts.projects === null ? null : projectOf(scope, facts.projects) };
}

/** Its run as a job carries it: the logins it chose (issue #1605) under the name a producer puts them. */
const askedRun = ({ logins, onlyLogins, ...run }) => ({ ...run, ...askedLogins({ logins }), ...askedOnlyLogins({ onlyLogins }) });

/** The logins a job of `subject` runs on for the providers a person chose one for, its project's behind its own (issue #1605), as the pickup takes them; null for none. */
function loginsFor(facts, subject, project) {
  const { logins = {} } = loginLimitsFor(facts, subject, project);
  return Object.keys(logins).length === 0 ? null : logins;
}
/** The worker's own answer to what its project and it choose together (login-limits.mjs), with what the job is held to, or why it is refused. */
const loginLimitsFor = (facts, subject, project) => chooseLogins({ automation: subject.run, project: (facts.projects ?? []).find((row) => row.id === project) ?? null, groups: facts.loginGroups ?? {}, now: facts.now ?? null });

/** A new job's data as this trigger makes it: its run fields, by the names every producer carries them under, and its place. */
const dataOf = ({ run, scope }) => ({ ...askedRun(run), ...(scope === null ? {} : scope.kind === "local" ? { folder: scope.folder } : { repo: scope.repo }) });

/** The projects its repository may be in: its own, or with no repository yet every one whose roles could choose its model. */
const projectsOf = (facts, subject) => (subject.scope !== null && facts.projects !== null ? [subject.project] : [null, ...new Set([...Object.keys(facts.modelRoles), ...Object.keys(facts.modelPools)].filter((id) => id !== "default"))]);

/** Its run with the models of the shared pool it names (issue #1683), for the rows that speak of them: the version its project has. A name no pool has holds none. */
const shownRun = (facts, subject) => runWithPool(subject.run, facts.modelPools, subject.scope !== null && facts.projects !== null ? subject.project : undefined);

/**
 * Where its job stands and who may take it: `{ queues, hosts, own }`. A schedule's stands in its machine's own queue, where
 * machines have one. A forge event's stands in the shared one, unless the receiver sends it to a machine that can serve it
 * because another cannot (`hostsPlacedOn`, the receiver's own rule, which names every machine that could be chosen, since which
 * of several it is comes with the job's id). `own` is true where the queue is a machine's own.
 */
function placeOf(facts, { on, run, event }) {
  const rows = Array.isArray(facts.snapshot?.hostBudgets) ? facts.snapshot.hostBudgets : [];
  const queues = (Array.isArray(facts.snapshot?.queueCounts) ? facts.snapshot.queueCounts : []).map((row) => row.queue);
  if (on.type === "cron") {
    if (typeof run.worker === "string") return { queues: [hostQueueName(run.worker)], hosts: rows.filter((h) => h.name === run.worker), own: true };
    const each = [...new Set([...rows.filter(routes).map((h) => hostQueueName(h.name)), ...queues.filter((name) => name.startsWith(hostQueueName("")))])];
    return each.length === 0 ? { queues: [QUEUE], hosts: rows, own: false } : { queues: each, hosts: rows, own: true };
  }
  // A test of main (issue #1581) goes to the machine it names, and to the shared queue otherwise: the worker adds it, and no receiver places it.
  if (on.type === "after_merge") return typeof run.worker === "string" ? { queues: [hostQueueName(run.worker)], hosts: rows.filter((h) => h.name === run.worker), own: true } : { queues: [QUEUE], hosts: rows, own: false };
  const needs = jobNeeds(event === null ? askedRun(run) : { ...askedRun(run), deferredStart: event.deferredStart });
  const sent = hostsPlacedOn({ hosts: placementRows(rows), needs, mcp: run.mcp, wishes: loginWishes(askedRun(run)) });
  return sent.length === 0 ? { queues: [QUEUE], hosts: rows, own: false } : { queues: sent.map(hostQueueName), hosts: rows.filter((h) => sent.includes(h.name)), own: true };
}

/** Whether a machine declared a name, and so drains a queue of its own beside the shared one. */
const routes = (host) => host.routes === true || host.routes === "true";

/** What a machine's release makes of this job (issue #761): it `reads` every store the job meets, is `older`, or is `silent` about one. */
function releaseOf(host, { versions }, { run, event, scope }) {
  const needs = { ...versions, jobDataVersion: jobDataVersionFor({ ...askedRun(run), ...(run.repositoryLock && { locks: selectedLocks(run, scope?.repo) ?? [run.repositoryLock.default] }), ...(event?.deferredStart !== undefined ? { deferredStart: event.deferredStart } : {}) }) };
  const asked = Object.entries(needs).filter(([, version]) => version > 1);
  if (asked.some(([field, version]) => /^\d+$/.test(host[field] ?? "") && Number(host[field]) < version)) return "older";
  return asked.some(([field]) => !/^\d+$/.test(host[field] ?? "")) ? "silent" : "reads";
}

/**
 * The machines that may take the job, with whether each may run its venue: those it can reach, less the ones that would hand
 * it back for an upgrade while another reads it. `takers` are those of them that may run the venue and hold the labels it asks
 * for (issue #1321), or all where none is both.
 */
function takersOf(facts, subject) {
  const { on: _on, run } = subject;
  const place = placeOf(facts, subject);
  const release = new Map(place.hosts.map((h) => [h.name, releaseOf(h, facts, subject)]));
  const current = place.hosts.filter((h) => release.get(h.name) !== "older");
  const able = triggerSandboxHosts({ type: "cron", backend: run.backend, requires: run.requires }, { hostBudgets: current.length > 0 ? current : place.hosts });
  const may = able.filter((h) => h.blessed !== false && h.lacksLabels === undefined);
  return { place, release, able, takers: may.length > 0 ? may : able };
}

/** Each machine it can reach, as the pickup's read takes it: its default venue, the keys it says it holds, and the share of a plan it keeps back. */
function pickupHostsOf(facts, machines) {
  const { snapshot: s } = facts;
  const plans = Array.isArray(s?.subscriptionAuth?.connections) ? s.subscriptionAuth.connections : [];
  // With no machine read, the owner of a plan stands for them: what it would say of the models, with its keys not known.
  const names = machines.place.hosts.length > 0 ? machines.place.hosts.map((h) => h.name) : [plans.find((row) => row.active === true)?.ownerHost ?? "-"];
  return names.map((name) => {
    const host = (s?.hostBudgets ?? []).find((row) => row.name === name);
    return { name, venue: host?.backends?.default ?? s?.defaultBackend ?? "local", credProviders: Array.isArray(host?.credProviders) ? host.credProviders : null, agentJobs: host?.agentJobs ?? null, reservePercent: plans.find((row) => row.ownerHost === name && Number.isInteger(row.reservePercent))?.reservePercent ?? null, optionalModels: plans.find((row) => row.ownerHost === name && Array.isArray(row.optionalModels))?.optionalModels ?? null };
  });
}

/** The ids of the ten-minute windows an event's jobs would take, one a replica, or none where the event names no item. */
function windowsOf({ event, run }) {
  if (event === null || !Number.isSafeInteger(event.number)) return [];
  const { kind, repo, type, number, matched, flow, command, deferredStart } = event;
  const copies = Number.isSafeInteger(run.replicas) ? Array.from({ length: run.replicas }, (_, i) => i + 1) : [undefined];
  try { return copies.map((replica) => semanticWindowIdOf(kind, { repo, target: { type, number }, flow, command, trigger: { matched }, deferredStart, replica })); } catch { return []; }
}

/**
 * A schedule that only runs while a health target is off (`run.onlyWhenOff`, issue #1626), judged as its pickup would now. Met, a run
 * that comes due now ends free. The target's own name is an operator's word, so only `own` holds it.
 */
function targetRow({ facts, run, reads, add, skip, here }) {
  if (run.onlyWhenOff === undefined) return skip("target", "it runs whatever its health targets say");
  const row = (says, state) => add("target", ["health-target"], "Only while a target is off", says, state, here, { own: { checks: [run.onlyWhenOff.target] } });
  if (reads === null || reads.health === undefined) return row(NOT_READ, "unknown");
  const judged = judgeOnlyWhenOff(run.onlyWhenOff, { watchSources: facts.watchSources, states: reads.health, now: facts.now });
  if (judged.met) return row("the target is met now, so a run that comes due ends without starting and costs nothing", "refuses");
  return row(judged.state === "off" ? "the target is off now, so it runs" : "whether the target is met is not known, so it runs", "clear");
}

/** What `readAppliesNow` must ask for this trigger: the models the pickup may look up, its locks, an event's windows, and the health source a schedule goes by (issue #1626). */
export function appliesNeeds(facts, { index, event = null, place = null } = {}) {
  const subject = subjectOf(facts, { index, event, place });
  if (subject === null || subject.off) return { refs: [], locks: [], windows: [] };
  return { refs: pickupCooldownRefs(dataOf(subject), { settings: facts.settings, modelRoles: facts.modelRoles, modelPools: facts.modelPools, projects: projectsOf(facts, subject) }), locks: selectedLocks(subject.run, subject.scope?.repo) ?? [], windows: windowsOf(subject), ...(subject.on.type === "cron" && subject.run.onlyWhenOff ? { health: subject.run.onlyWhenOff.source } : {}) };
}

/**
 * The few facts no snapshot holds, in ONE round trip: the canary's lease, each model's cooldown, each named lock's claim and
 * its line with how long ago each waiter last asked (with Valkey's time, which that is told by), and whether an event's ten-minute windows are held. Reads alone. Null where Valkey did not answer within `timeoutMs`.
 */
export async function readAppliesNow(redis, { refs = [], locks = [], windows = [], health = null } = {}, { timeoutMs = 2000 } = {}) {
  const windowKeys = windows.map((id) => semanticWindowKeyOf({ name: QUEUE }, id));
  const commands = [CANARY_LOCK_KEY, ...refs.map(modelCooldownKey)].map((key) => ["get", key]).concat(refs.map((ref) => ["hgetall", loginCooldownsKey(ref)]), locks.flatMap((name) => [["get", lockClaimKey(name)], ["zrange", lockQueueKey(name), "0", String(LOCK_LINE_SCAN_MAX - 1)], ["hgetall", lockFactsKey(name)]]), locks.length > 0 ? [["time"]] : [], windowKeys.flatMap((key) => [["get", key], ["pttl", key]]), health === null ? [] : [["hgetall", healthStateKey(health)]]);
  let timer;
  try {
    const late = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs, null); timer.unref?.(); });
    const replies = await Promise.race([redis.pipeline(commands).exec(), late]);
    if (!Array.isArray(replies) || replies.length !== commands.length || replies.some((reply) => reply?.[0])) return null;
    const values = replies.map((reply) => reply[1]);
    let at = 0;
    const next = () => values[at++];
    const canary = next() !== null;
    const cooldowns = new Map(refs.map((ref) => [ref, cooldownOf(next())]));
    // Issue #1605: and each login's own.
    const loginCooldowns = new Map(refs.map((ref) => [ref, new Map(Object.entries(next() ?? {}).map(([login, raw]) => [login, cooldownOf(raw)]))]));
    const lines = locks.map((name) => ({ name, claim: next(), line: next(), facts: next() }));
    // The worker stamps a waiter by Valkey's own clock and takes it out of the line by that clock (`LOCK_TAKE`), so a line is
    // aged by it here too: a console whose clock runs a minute ahead would read a line of live waiters as gone.
    const clock = locks.length > 0 ? serverMs(next()) : null;
    return {
      canary, cooldowns, loginCooldowns,
      locks: new Map(lines.map(({ name, claim, line, facts }) => [name, { held: claim !== null, jobId: holderOf(claim)?.jobId ?? null, asked: agesOf(line, facts, clock) }])),
      windows: windows.map(() => { const held = next(), left = Number(next()); return { jobId: typeof held === "string" ? held : null, leftMs: left }; }),
      ...(health === null ? {} : { health: healthStatesOf(next()) }),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Valkey's `TIME` in epoch ms. It throws on any other answer, so a line nobody can age makes the whole read unread. */
function serverMs(reply) {
  const ms = Array.isArray(reply) ? Number(reply[0]) * 1000 + Math.floor(Number(reply[1]) / 1000) : NaN;
  if (!Number.isSafeInteger(ms)) throw new Error("invalid server time");
  return ms;
}

/** How long ago each waiter in a lock's line last asked, in ms by Valkey's clock; null for one whose facts do not say. */
const agesOf = (line, facts, clock) => (Array.isArray(line) ? line : []).map((id) => { const seen = /^\d{1,16}:(\d{1,16})$/.exec(facts?.[id] ?? ""); return seen === null ? null : clock - Number(seen[1]); });

/** A cooldown's end, or null for none; a value no worker writes is unknown (NaN), never free. */
function cooldownOf(raw) {
  if (raw === null || raw === undefined) return null;
  try { const { until } = JSON.parse(raw); return Number.isSafeInteger(until) ? until : NaN; } catch { return NaN; }
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const usd = (micros) => `$${formatMicros(micros)}`;
const PERIODS = Object.freeze({ day: "today", week: "this week", month: "this month" });
const WINDOWS = Object.freeze(["day", "week", "month"]);
const FORGE_WORDS = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });
const DEPENDS = APPLIES_ON_WORDS.repository.says;
const BY_REPOSITORY = Object.freeze({ on: Object.freeze(["repository"]) });
const NOT_READ = "not known: Valkey did not answer";
const size = ({ memMiB, cpuCenti }) => `${memMiB % 1024 === 0 ? `${memMiB / 1024} GiB` : `${memMiB} MiB`} and ${cpuCenti / 100} ${cpuCenti === 100 ? "CPU" : "CPUs"}`;
const tokens = (n) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));

/** Where a row is changed: its words, and the page of this console that changes it today (null where none does). */
const AT = Object.freeze({
  queue: { label: "Fleet", page: "fleet" },
  windows: { label: "Settings > Pause windows", page: "settings-defaults", anchor: "p-wdfc-xwin" },
  limits: { label: "Settings > Scoped limits", page: "settings-defaults", anchor: "p-wdfc-xlim" },
  settings: { label: "Settings", page: "settings-defaults", anchor: "p-wdfc-xall" },
  models: { label: "Models", page: "models-all", anchor: "p-wm2-pools" },
  agents: { label: "Models", page: "models", anchor: "p-wpls-agents" },
  subscriptions: { label: "Connections", page: "connections-subscriptions", anchor: "p-wlgc-each" },
  endpoints: { label: "Connections", page: "connections", anchor: "p-wcc-ends" },
  privateEndpoints: { label: "Connections", page: "connections", anchor: "p-wcc-private" },
  fleet: { label: "Fleet", page: "fleet" },
  venues: { label: "Venues", page: "venues" },
  updates: { label: "Updates", page: "updates" },
  connections: { label: "Connections", page: "connections" },
  spend: { label: "Spend", page: "insights" },
});

// ── The rows ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The running jobs a fleet read saw that `mine` answers for: `{ count, whole }`, whole false where some may be missing. */
function runningOf(snapshot, mine) {
  const active = Array.isArray(snapshot?.active) ? snapshot.active : null;
  if (active === null) return null;
  const total = Number(snapshot.queue?.counts?.active ?? active.length);
  return { count: active.filter(mine).length, whole: snapshot.activeUnreachable !== true && total <= active.length };
}

/** How a ceiling stands against what runs: full holds even on a short read, and room is only said of a whole one. */
const ceilingState = (running, limit) => (running === null ? "unknown" : running.count >= limit ? "holds" : running.whole ? "clear" : "unknown");
const atOnce = (running, limit) => (running === null ? NOT_READ : `${running.whole ? "" : "at least "}${running.count} of ${limit} at a time`);

/** Several worlds' answers as one row's: the state all give, `unknown` where one was not read, else what it `depends` on. */
function combined(worlds, tell) {
  const told = worlds.map((world) => ({ at: world.at, ...tell(world) }));
  const unread = told.find((t) => t.state === "unknown");
  if (told.length === 0 || unread) return { state: "unknown", told };
  if (told.every((t) => t.state === told[0].state)) {
    const untils = told.map((t) => t.until).filter((ms) => Number.isSafeInteger(ms));
    return { state: told[0].state, told, bound: told[0].bound ?? null, ...(told[0].state === "holds" && untils.length > 0 ? { until: Math.min(...untils) } : {}) };
  }
  const alone = dependsOnOf(told, (t) => t.state);
  // Two things may have to fall together (a machine and a draw), which no single one tells apart: each that varies is named.
  const varies = { repository: (at) => at.project, machine: (at) => at.host.name, model: drawnAt, server: (at) => at.slots };
  return { state: "depends", told, on: alone.length > 0 ? alone : PICKUP_OPEN.filter((open) => new Set(told.map((t) => varies[open](t.at))).size > 1) };
}

/** The same over the worlds whose job has a model: what a chosen model is asked next. Open where the choice itself is. */
function overChosen(worlds, tell) {
  if (worlds.some((w) => w.state === "unread")) return { state: "unknown", told: [] };
  const chosen = worlds.filter((w) => w.state === "go");
  return chosen.length === 0 ? { state: "later", told: [] } : combined(chosen, tell);
}

/** A combined answer as a row's fields. */
const asRow = ({ state, bound = null, on, until }, fallback) => ({ ...(on ? { on } : {}), ...(until !== undefined ? { until } : {}), stopped: state === "holds" || state === "refuses" ? { [bound ?? fallback]: state } : {} });

/**
 * What one run may cost and how many turns it takes, as values (issue #1710), for the page that draws each as a line: `{ run: { micros, turns } }`,
 * null for no limit, and nothing where the settings were not read. The dollars are the smaller of its own and the deployment's, as the worker's are.
 */
function runLimits(settings, run) {
  if (settings === null) return {};
  const turns = run.maxTurns ?? settings.maxTurns ?? null;
  return { run: { micros: effectiveCostCapMicros(run.maxCostUsd, settings.maxCostUsd), turns: typeof turns === "number" ? turns : null } };
}

/**
 * The rows for the trigger at `index`, or null where the file holds no such trigger or it starts nothing (a spent one-shot).
 * `event` is `{ kind, repo, type, number, matched, flow, command, deferredStart }` for an event the trigger matched, `place`
 * the repository a page asks a label rule for (`{ kind, repo }`), `reads` `readAppliesNow`'s answer, null for none, and
 * `branch` what a caller read of the default branch: `{ protected: true, false or null, says }`, absent when it asked nothing.
 *
 * One that is switched off (`off`) starts nothing, so nothing is judged as starting: its one row says so, `off` is true, and every
 * other row of the table is set aside. What it began goes on, and those jobs are judged by the worker that has them.
 *
 * Answers `{ index, name, off, scope, repository, project, rows, groups, first, bound, verdict, unread, depends, later, without, aside, pool,
 * plans, at, recent? }`:
 *   - each row `{ key, group, name, says, state, bounds, setIn, on?, until?, own?, run? }`, `on` what a `depends` row turns on;
 *   - `groups`: each heading with what it comes to now in a word, `{ key, name, word, state }`;
 *   - `first`, the key of the row that would stop a job first among those that were read, and `bound`, its name in the worker's
 *     list: a row in `unread` that the worker asks earlier may stop it for a reason of its own;
 *   - `verdict`: `holds` or `refuses` where a row stops a job now, `unknown` where one was not read or depends, else `clear`;
 *   - `unread`, `depends` (`[{ key, on }]`) and `later`: the rows that could not be read, that turn on something not settled
 *     yet, and that only a starting run asks. Each apart, so a page never says "could not be read" of a label rule;
 *   - `without`, the limits nobody set, and `aside`, the rows that do not concern it, `[{ key, why }]`;
 *   - `repository`, `{ kind, repo, from }`, the repository it was judged for and whose word that is;
 *   - `pool`, `{ role, size, drawable }` of a pool (`drawable` null when unread), and `plans`, the plans its models are on.
 */
export async function appliesTo(facts, { index, event = null, place = null, reads = null, branch } = {}) {
  const subject = subjectOf(facts, { index, event, place });
  if (subject === null) return null;
  const { run, on, scope, project } = subject;
  const { snapshot: s, now } = facts;
  const local = run.kind === "local";
  const here = { label: `Rule ${index + 1}`, page: "trigger", query: { index } };
  const rows = [], without = [], aside = [];
  /**
   * One row. `stopped` names which of its bounds stop the job, where it is more than its first, and `byMachine` says that its
   * answer is a machine's. Both are read once, at the end (`settle`), and leave with it.
   */
  const add = (key, bounds, name, says, state, setIn, more = {}) => {
    const { stopped = { [bounds[0]]: state }, byMachine = MACHINE_ROWS.includes(key), ...rest } = more;
    const group = PICKUP_BOUNDS.find((b) => b.key === bounds[0]).group;
    rows.push({ key, group, name, says, state, bounds, setIn, ...rest, stopped: state === "holds" || state === "refuses" ? stopped : {}, byMachine });
  };
  const skip = (key, why) => aside.push({ key, why });
  if (subject.off) {
    add("off", ["automation-off"], "Switched off", "it starts nothing until a person switches it on; what it began goes on", "refuses", here, runLimits(facts.settings, run));
    for (const key of Object.keys(APPLIES_ROWS)) if (key !== "off") skip(key, "it is switched off, so no new job asks this");
    return { index, name: subject.name, off: true, scope: null, repository: subject.repository, project, rows, groups: PICKUP_BOUND_GROUPS.map((key) => (key === "when" ? { key, name: APPLIES_GROUPS[key], word: "switched off", state: "refuses" } : { key, name: APPLIES_GROUPS[key], word: "not asked", state: "clear" })), first: "off", bound: "automation-off", verdict: "refuses", unread: [], depends: [], later: [], without, aside, pool: null, plans: [], at: now, ...(event === null ? {} : { recent: null }) };
  }
  if (subject.differ !== null) add("off", ["automation-off"], subject.offHere ? "Switched off" : "Its switch", `${subject.offHere ? "off" : "on"} in this console's file. ${scheduleFilesDifferText(subject.differ)}`, "depends", here, { on: ["machine"] });
  else skip("off", "it is switched on");
  targetRow({ facts, run, reads, add, skip, here });

  // ── When it may run ──
  if (facts.settingsInvalid) add("settings", facts.settingsNewer ? ["newer-release"] : ["settings"], "Settings file", facts.settingsNewer ? "a newer pi-dispatch wrote it: jobs wait for the upgrade" : "it does not load, so every job is refused", facts.settingsNewer ? "holds" : "refuses", AT.settings);
  else skip("settings", facts.settings === null ? "the rows it sets say it was not read" : "it loads");
  const machines = takersOf(facts, subject);
  releaseRow({ facts, machines, add, skip });
  queueRow({ facts, place: machines.place, add });
  pauseRow({ facts, subject, add });
  waitsRow({ facts, subject, hosts: machines.place.hosts, add, here });
  if (on.once === true) add("once", ["one-shot"], "One event", "it takes one event and is then spent: not spent yet", "clear", here);
  else skip("once", "it takes every event its rule names");
  // A canary is drawn only while it runs, and while this read cannot say that none does.
  if (reads === null) add("canary", ["canary"], "Model canary", NOT_READ, "unknown", AT.models);
  else if (reads.canary) add("canary", ["canary"], "Model canary", "running alone for some minutes: every job waits for it", "holds", AT.models);
  else skip("canary", "none is running");

  // ── Slots ──
  {
    const selected = selectedLocks(run, subject.scope?.repo);
    const names = selected ?? [];
    // A job takes its locks when each is free AND it heads each line: one that asks now stands behind every waiter there, but
    // those not seen for a minute, which the worker takes out of the line first.
    const at = (name) => { const lock = reads.locks.get(name); return lock?.held ? "held" : (lock?.asked ?? []).some((ago) => ago !== null && ago <= LOCK_PRUNE_MS) ? "line" : "free"; };
    const held = reads === null ? null : names.filter((name) => at(name) !== "free");
    const own = { own: { locks: names, held } };
    if (selected === null) add("locks", ["locks"], "One at a time with", "one lock chosen by repository", "depends", here, BY_REPOSITORY);
    else if (names.length === 0) add("locks", ["locks"], "One at a time with", "no lock", "clear", here);
    else if (held === null) add("locks", ["locks"], "One at a time with", NOT_READ, "unknown", here, own);
    else if (held.length === 0) add("locks", ["locks"], "One at a time with", `${names.length === 1 ? "a lock" : `${names.length} locks`}, free now`, "clear", here, own);
    else add("locks", ["locks"], "One at a time with", held.some((name) => at(name) === "held") ? `${held.length === 1 ? "a lock" : `${held.length} locks`} another job holds` : `${held.length === 1 ? "a lock that is free, with other jobs" : `${held.length} locks that are free, with other jobs`} in line before it`, "holds", here, own);
  }
  slotRows({ facts, subject, add, without, skip });

  // ── Models ──
  const asked = await readModelWorlds(dataOf(subject), {
    now, settings: facts.settings, allowedModels: facts.allowedModels, modelRoles: facts.modelRoles, modelPools: facts.modelPools, modelAgents: facts.modelAgents, packages: facts.packages, limits: facts.limits, quotaReserve: subject.quotaReserve, optionalModels: subject.optionalModels ?? null, planCredit: subject.planCredit ?? null,
    endpoints: facts.modelEndpoints?.endpoints ?? [], overlay: facts.modelEndpointsUnread ? () => { throw Object.assign(new Error("model endpoints not read"), { code: "EAGAIN" }); } : facts.overlay,
    jobLogins: (_data, { project }) => loginsFor(facts, subject, project),
    jobLimits: (_data, { project }) => loginLimitsFor(facts, subject, project), movable: listMoves(subject.on, subject.run),
    status: s?.subscriptionAuth ?? null, lookup: facts.builtinModel, cooldowns: reads?.cooldowns ?? null, loginCooldowns: reads?.loginCooldowns ?? null,
    spentOf: (ref, window) => dollarsUsed(facts, (d) => d.ledger === "model" && d.name.toLowerCase() === ref, window) ?? undefined,
  }, { hosts: pickupHostsOf(facts, machines), projects: projectsOf(facts, subject) });
  // The rows speak of the machines that may take it. What each machine answers to all of it together is `standing`.
  // On a machine's own queue nobody else takes what it hands back.
  const worlds = (machines.place.own ? (all) => all : handedOver)(machines.takers.length === 0 ? asked : asked.flatMap((w) => { const names = w.at.host.names.filter((name) => machines.takers.some((h) => h.name === name)); return names.length === 0 ? [] : [{ ...w, at: { ...w.at, host: { ...w.at.host, name: names[0], names } } }]; }));
  const standing = standingOf({ facts, subject, machines, asked });
  const chose = plansOf(facts, subject, worlds), plans = tookOf(facts, chose, worlds.filter((w) => w.state === "go"));
  const pool = modelRows({ facts, subject, worlds, plans: chose, took: plans, reads, add, skip, here });

  // ── Room on a machine ──
  const hosts = roomRow({ facts, subject, machines, standing, add });

  // ── Who must agree ──
  {
    const gates = run.gates ?? [];
    add("gates", ["approval"], "Gates", gates.length === 0 ? "none before a run" : `none before a run; ${gates.includes("budget-raise") ? `a raise of one run's limit asks a person${run.gateBudgetRaiseUsd !== undefined ? `, up to $${run.gateBudgetRaiseUsd}` : ""}` : `${listed(gates)} ${gates.length === 1 ? "asks" : "ask"} a person`}${gates.includes("protected-change") ? "; a change to a protected file goes on the branch once a person approved its lines" : ""}`, "clear", here);
    add("questions", ["question"], "Questions", run.awaitInput === true ? "it may stop to ask, and a person answers" : "it does not stop to ask", "clear", here);
  }

  // ── Where ──
  whereRows({ facts, subject, worlds, hosts, add, skip, here, branch });

  // ── Money ──
  // What a job holds turns on its model's class, and that on the machine: every machine's job is asked, not only the takers'.
  moneyRows({ facts, subject, worlds: asked, add, without, skip, here });

  const bound = settle({ rows, standing, own: machines.place.own });
  const order = (r) => PICKUP_BOUND_GROUPS.indexOf(r.group);
  rows.sort((a, b) => order(a) - order(b));
  const first = bound === null ? null : rows.find((r) => r.bounds.includes(bound) && ["holds", "refuses"].includes(r.state)) ?? null;
  const unread = rows.filter((r) => r.state === "unknown").map((r) => r.key);
  const depends = rows.filter((r) => r.state === "depends").map((r) => ({ key: r.key, on: [...r.on] }));
  return {
    index, name: subject.name, off: false, scope: scope === null ? null : local || scope.kind === "local" ? { kind: "local" } : scope, repository: subject.repository, project, rows,
    groups: PICKUP_BOUND_GROUPS.map((key) => groupOf(key, rows.filter((r) => r.group === key), first, pool)),
    first: first?.key ?? null, bound, verdict: first !== null ? first.state : rows.some((r) => r.state === "holds" || r.state === "refuses") || unread.length + depends.length > 0 ? "unknown" : "clear",
    unread, depends, later: rows.filter((r) => r.state === "later").map((r) => r.key), without, aside, pool, plans: plans.map(({ ownerHost: _, ...row }) => row), at: now,
    ...(event === null ? {} : { recent: recentOf(subject, reads, now) }),
  };
}

/** The rows whose answer is a machine's: its release, what it can run and read, its venue, its labels, its proxy and its room. */
const MACHINE_ROWS = Object.freeze(["release", "drawn", "key", "machines", "venue", "labels", "egress", "secrets"]);

/**
 * What each machine that may be handed the job answers to ALL of it, since one machine must pass every check: a map by name of
 * `{ stops, open, why }`, the bounds that stop it there, whether something is not known (`unknown`) or turns on the draw
 * (`depends`), and why it is full. One row says who has room and another who has the plan, and those may be two machines.
 * `roomRow` adds its own.
 */
function standingOf({ facts, subject, machines, asked }) {
  const { snapshot: s } = facts;
  const { run } = subject;
  const venues = new Map(triggerSandboxHosts({ type: "cron", backend: run.backend }, { hostBudgets: machines.place.hosts }).map((h) => [h.name, h.blessed]));
  const doctor = Array.isArray(s?.doctor?.hosts) ? s.doctor.hosts : [];
  const lacks = (needs) => servingOf(machines.place.hosts, needs).lack;
  const noLabel = hostsLacking(machines.place.hosts, run.requires);
  const noCheck = lacks(jobNeeds({ waitFor: run.waitFor })), noSecrets = lacks(jobNeeds({ secretsProfile: run.secretsProfile, secrets: run.secrets, secretFiles: run.secretFiles }));
  return new Map(machines.place.hosts.map(({ name }) => {
    const stops = new Map();
    let open = null;
    const release = machines.release.get(name);
    // A job on a machine's own queue is held by that queue's pause alone.
    const paused = machines.place.own && s?.queue?.pausedPartial === true ? (Array.isArray(s.queueCounts) ? s.queueCounts : []).find((row) => row.queue === hostQueueName(name))?.paused : false;
    if (paused === true) stops.set("queue-pause", "holds");
    if (typeof paused !== "boolean") open = "unknown";
    if (release === "older") stops.set("newer-release", "holds");
    if (release === "silent" || venues.get(name) === null) open = "unknown";
    if (venues.get(name) === false) stops.set("venue", "refuses");
    if (noLabel.includes(name)) stops.set("labels", "refuses");
    if (noCheck.includes(name)) stops.set("wait-for", "refuses");
    if (noSecrets.includes(name)) stops.set("secrets", "refuses");
    const proxy = (doctor.find((h) => h.name === name)?.checks ?? []).find((c) => /^egress\.proxy(?:-\d+)?$/.test(c.id));
    if (proxy?.level === "fail") stops.set("egress", "refuses");
    const told = asked.filter((w) => w.at.host.names.includes(name)).map((w) => (w.state === "unread" || (w.state === "go" && w.gate === null && w.keyless === null) ? { state: "unknown" }
      : w.state !== "go" ? { state: w.state, bound: PICKUP_BOUNDS.find((b) => b.group === "models" && (w.state === "holds" ? b.holds : b.refuses).includes(w.state === "holds" ? w.why : w.reason))?.key ?? "model-choice" }
      : w.gate !== null ? { state: "refuses", bound: "model-allowed" } : w.keyless.length > 0 ? { state: "refuses", bound: "model-key" } : w.lacks?.length > 0 ? { state: "refuses", bound: "agent" } : { state: "clear" }));
    if (told.some((t) => t.state === "unknown")) open = "unknown";
    else if (told.some((t) => t.state !== told[0].state)) open ??= "depends";
    else if (told.length > 0 && told[0].state !== "clear") stops.set(told[0].bound, told[0].state);
    return [name, { stops, open, why: null }];
  }));
}

/** Why a machine does not take a job, beside its name, by the bound that stops it there. A full one says its own why. */
const MACHINE_WHY = Object.freeze({
  "newer-release": "its release cannot read it yet", "wait-for": "it has no such check", "queue-pause": "its queue is paused", "job-size": "its size never fits there", "model-key": "it has no key", venue: "it may not run its venue", labels: "it does not hold its labels", egress: "its network proxy is down", secrets: "it cannot read its secrets", subscription: "its plan is another machine's or cannot be used",
});

const FULL = Object.freeze(["host-room", "host-slots"]);
/** What the rows say stops a job at a bound, and the bound they say stops it first. */
const stoppedBy = (rows, key) => rows.map((row) => row.stopped[key]).find(Boolean) ?? null;
const firstStop = (rows) => firstPickupBound((key) => stoppedBy(rows, key));

/**
 * The machines first, then the rows. Each machine is asked everything that stops a job anywhere, in the worker's order: what
 * it does now (`now`) and, where that is a wait, whether something refuses the job behind it (`then`). Off the shared queue a
 * machine that holds a job hands it back, so one that runs it is enough, and one that refuses ends it. A job on a machine's own
 * queue (`own`) is that machine's alone. So together they:
 *   - hold it, where every one holds it now, whatever would refuse it later;
 *   - refuse it, where one refuses it and none of the others could ever run it;
 *   - leave it open, where which machine takes it decides.
 * The machines' rows are then held to that answer, since a row alone knows only who passes ITS check. Answers the bound that
 * stops the job first, or null.
 */
function settle({ rows, standing, own }) {
  const mine = rows.filter((row) => row.byMachine);
  const shared = new Map(rows.filter((row) => !row.byMachine).flatMap((row) => Object.entries(row.stopped)));
  const each = [...standing].map(([name, { stops, open, why }]) => {
    const at = (key) => shared.get(key) ?? stops.get(key) ?? null;
    const bound = firstPickupBound(at);
    const now = bound === null ? open ?? "clear" : at(bound);
    return { name, bound, now, then: now === "holds" && [...shared.values(), ...stops.values()].includes("refuses") ? "refuses" : now, why: !stops.has(bound) ? "" : (FULL.includes(bound) ? why : MACHINE_WHY[bound]) ?? "no model can run there" };
  });
  const says = new Set(each.map((m) => m.now));
  const answer = each.length === 0 ? null : says.size === 1 ? each[0].now : own ? "open" : says.has("clear") ? (says.has("refuses") ? "open" : "clear") : says.has("refuses") && each.every((m) => m.then === "refuses") ? "refuses" : "open";
  const machines = rows.find((row) => row.key === "machines");
  const set = (row, state, stopped, more = {}) => { delete row.until; Object.assign(row, { state, stopped, ...more }); };
  const apart = () => each.filter((m) => m.why !== "").map((m) => `${m.name}, ${m.why}`);
  if (answer === "open") {
    for (const row of mine) if (row.state === "holds" || row.state === "refuses") set(row, "depends", {}, { on: ["machine"], says: `${row.says}. It ${APPLIES_ON_WORDS.machine.says}` });
    if (machines !== undefined && !mine.some((row) => row.state === "depends" || row.state === "unknown")) set(machines, "depends", {}, { on: ["machine"], says: `it ${APPLIES_ON_WORDS.machine.says}: ${listed(apart())}` });
  } else if (answer === "holds" && machines !== undefined) {
    // Every machine holds it for a reason of its own. The one that is only full is the nearest to taking it, so it is the
    // row that speaks, and a refusal that waits behind it is not yet this job's.
    const first = firstStop(rows);
    if (first === null || stoppedBy(rows, first) !== "holds") set(machines, "holds", { [each.find((m) => FULL.includes(m.bound))?.bound ?? "host-room"]: "holds" }, { says: `none can take it now: ${listed(apart())}` });
  } else if (answer === "refuses") for (const row of mine) if (row.state === "holds") set(row, "depends", {}, { on: ["machine"], says: `${row.says}. It ${APPLIES_ON_WORDS.machine.says}` });
  // Where they answer apart, no one stop is the job's: a row may still say it would refuse, and the answer is not known.
  const bound = answer === "open" ? null : firstStop(rows);
  for (const row of rows) { delete row.stopped; delete row.byMachine; }
  return bound;
}

/** What each group comes to when nothing in it stops a job: the cards' words. */
const GROUP_WORDS = Object.freeze({ when: "now", slots: "free", models: "as it names", room: "yes", who: "nobody", where: "ready", money: "within every limit" });

/** One heading's word: what stops a job in it, else what is not known or not settled, else that it is clear. */
function groupOf(key, rows, first, pool) {
  const stop = rows.find((r) => r === first) ?? rows.find((r) => r.state === "holds" || r.state === "refuses") ?? null;
  const of = (state) => rows.filter((r) => r.state === state);
  const [unread, open, later] = [of("unknown"), of("depends"), of("later")];
  const state = stop !== null ? stop.state : unread.length > 0 ? "unknown" : open.length > 0 ? "depends" : "clear";
  const drawn = pool !== null && pool.drawable !== null ? `${pool.drawable} of ${pool.size} can be drawn` : null;
  const word = stop !== null ? (stop.state === "holds" ? "held now" : "refused now") : unread.length > 0 ? `${unread.length} not known` : open.length > 0 ? `depends on ${listed([...new Set(open.flatMap((r) => r.on))].map((on) => APPLIES_ON_WORDS[on].short))}` : key === "models" && drawn !== null ? drawn : later.length > 0 && later.length === rows.length ? "asked when a run starts" : GROUP_WORDS[key];
  return { key, name: APPLIES_GROUPS[key], word, state };
}

/** Whether the same item and skill were asked in the last ten minutes: the event then joins that job and starts none. */
function recentOf(subject, reads, now) {
  const ids = windowsOf(subject);
  if (ids.length === 0) return null;
  if (reads === null || !Array.isArray(reads.windows) || reads.windows.length !== ids.length) return { state: "unknown" };
  const held = reads.windows.filter((w) => w.jobId !== null);
  if (held.length === 0) return { state: "free" };
  const left = held.every((w) => w.leftMs > 0 && w.leftMs <= SEMANTIC_WINDOW_MS) ? Math.min(...held.map((w) => w.leftMs)) : null;
  // A rule of several copies joins each to its own window: where some have passed, those copies start again.
  return { state: held.length === ids.length ? "joins" : "joins-some", jobId: held[0].jobId, jobs: held.map((w) => w.jobId), of: ids.length, until: left === null ? null : now + left };
}

/** Whether the machines' releases read what this job meets: one that does not holds the job until it is upgraded. */
function releaseRow({ facts, machines, add, skip }) {
  const { place, release } = machines;
  const by = (what) => place.hosts.filter((h) => release.get(h.name) === what).map((h) => h.name);
  const [older, silent] = [by("older"), by("silent")];
  if (older.length === 0 && silent.length === 0) return skip("release", place.hosts.length === 0 ? "no machine was read" : "every machine that may take it reads its files");
  const named = (names) => listed(names.map((name) => { const { version } = place.hosts.find((h) => h.name === name); return typeof version === "string" ? `${name} (${version})` : name; }));
  const says = older.length > 0 ? `${named(older)} ${older.length === 1 ? "runs" : "run"} a release that cannot read it yet, and ${older.length === 1 ? "holds" : "hold"} a job of it until upgraded` : `not known: ${named(silent)} ${silent.length === 1 ? "does" : "do"} not say whether ${silent.length === 1 ? "its release reads" : "their releases read"} it`;
  const state = older.length === place.hosts.length ? "holds" : silent.length > 0 ? "unknown" : "depends";
  add("release", ["newer-release"], "Release", says, state, AT.updates, state === "depends" ? { on: ["machine"] } : {});
}

/** The queue its jobs stand in (`placeOf`): the shared one, or the own queue of the machine that will run it. */
function queueRow({ facts, place, add }) {
  const { snapshot: s } = facts;
  const q = s?.queue ?? null;
  const rows = Array.isArray(s?.queueCounts) ? s.queueCounts : [];
  const said = (words, state, more = {}) => add("queue", ["queue-pause"], "Queue", words, state, AT.queue, { byMachine: place.own && q?.pausedState !== true, ...more });
  const running = "running: nothing has paused it", paused = "paused: nothing starts until a person resumes it";
  if (q === null) return said(NOT_READ, "unknown");
  if (q.pausedState === true) return said(paused, "holds");
  if (q.pausedPartial !== true) return Object.keys(s.queueErrors ?? {}).length > 0 ? said(NOT_READ, "unknown") : said(running, "clear");
  const mine = place.queues.map((name) => rows.find((row) => row.queue === name)?.paused);
  if (mine.some((state) => typeof state !== "boolean")) return said("paused on some machines, and whether on its own was not read", "unknown");
  if (mine.every((state) => state === mine[0])) return said(mine[0] ? paused : running, mine[0] ? "holds" : "clear");
  return said("paused on some machines: it depends on which one takes it", "depends", { on: ["machine"] });
}

/** Which of `hosts` can serve a need (`s:<profile>`, `w:<profile>`): by name, `lack`, and `silent` where a machine publishes no list. */
function servingOf(hosts, needs) {
  const silent = hosts.filter((h) => h.capsSeen !== true).map((h) => h.name);
  return { silent, lack: hosts.filter((h) => h.capsSeen === true && !needs.every((need) => h.caps.includes(need))).map((h) => h.name) };
}

/**
 * Which of `hosts` lack a label its jobs require (issue #1321), by name. A machine that publishes no list lacks it too: a
 * release that has labels publishes them.
 */
const hostsLacking = (hosts, requires) => (jobNeeds({ requires }).length === 0 ? [] : hosts.filter((h) => !jobNeeds({ requires }).every((need) => h.caps?.includes(need))).map((h) => h.name));

/** Its date and its checks: the trigger's `run.waitFor`, and the date a person put on the request (`deferredStart`). */
function waitsRow({ facts, subject, hosts, add, here }) {
  const { now, deferredMaxMs, afterMaxMs } = facts;
  const { run, event } = subject;
  const waits = run.waitFor ?? [];
  const checks = waits.filter((w) => w.profile !== undefined).map((w) => w.profile);
  const after = afterMs(run);
  const dated = event?.deferredStart ?? null;
  const check = checks.length === 0 ? "" : `${checks.length === 1 ? "a check" : `${checks.length} checks`}, asked when a run starts`;
  const own = checks.length > 0 ? { own: { checks } } : {};
  const row = (words, state, more = {}) => add("waits", ["wait-for"], "Waits for", words, state, here, { ...more, ...own });
  const refused = (words) => row(words, "refuses");
  // The worker's order: the trigger's own date past its ceiling, the request's date, then whichever is later holds it.
  if (after !== null && afterMaxMs !== null && after - now > afterMaxMs) return refused("a date further out than this deployment lets a job wait");
  if (dated !== null && !Number.isSafeInteger(dated.at)) return refused("the date it was asked for does not read: it is written pi:after:2026-12-25, or after 2026-12-25 in a comment");
  if (dated !== null && dated.at - now > deferredMaxMs) return refused("the date it was asked for is further out than this deployment lets a request wait");
  const until = Math.max(dated !== null && dated.at > now ? dated.at : 0, after !== null && after > now + 1000 ? after : 0);
  if (until > 0) return row(`${dated !== null && dated.at === until ? "the date it was asked for" : "its date"}${check ? `, then ${check}` : ""}`, "holds", { until });
  // A machine without the check's profile refuses the job it takes. One that publishes no list is asked when it starts.
  const { lack } = servingOf(hosts, jobNeeds({ waitFor: waits }));
  if (checks.length > 0 && lack.length > 0) {
    const all = lack.length === hosts.length;
    return row(`${listed(lack)} ${lack.length === 1 ? "has" : "have"} no such check${all ? "" : ` and would refuse it: it ${APPLIES_ON_WORDS.machine.says}`}`, all ? "refuses" : "depends", { byMachine: true, ...(all ? {} : { on: ["machine"] }) });
  }
  row(waits.length === 0 ? "nothing: no date and no check" : check || "nothing more: its date has passed", checks.length > 0 ? "later" : "clear");
}

function pauseRow({ facts, subject, add }) {
  const { windows, now } = facts;
  const name = "Quiet hours";
  if (windows === null) return add("pause", ["pause-window"], name, "not known: the pause windows file was not read", "unknown", AT.windows);
  const job = subject.scope ?? { repo: "*" };
  const own = windows.filter((w) => pauseWindowApplies(w, job));
  const held = pauseHoldOf(windows, job, now);
  const holds = pauseHolds(held, now);
  const dates = (w) => (w.dateFrom && w.dateTo ? (w.dateFrom === w.dateTo ? `, ${w.dateFrom} only` : `, ${w.dateFrom} to ${w.dateTo}`) : w.dateFrom ? `, from ${w.dateFrom}` : w.dateTo ? `, until ${w.dateTo}` : "");
  const window = (w) => `${w.scope === "*" ? "everything" : subject.scope?.kind === "local" ? "its folder" : subject.scope?.repo ?? w.scope}: ${w.from} to ${w.to} ${w.tz}${w.days ? ` on ${listed(w.days.map((d) => ({ sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" })[d]))}` : ""}${dates(w)}`;
  // A forge rule's own repository may have windows this read cannot hold against it.
  const others = subject.scope === null && windows.some((w) => w.scope !== "*");
  const text = own.length === 0 ? (others ? DEPENDS : "none over it") : `${own.slice(0, 2).map(window).join("; ")}${own.length > 2 ? `; and ${own.length - 2} more` : ""}. ${holds ? "Quiet now" : "Open now"}${others && !holds ? `. A window of its own repository ${DEPENDS}` : ""}`;
  add("pause", ["pause-window"], name, text, holds ? "holds" : others ? "depends" : "clear", AT.windows, { ...(holds ? { until: held.until } : others ? BY_REPOSITORY : {}) });
}

function slotRows({ facts, subject, add, without, skip }) {
  const { limits, snapshot: s } = facts;
  const { run, on, scope, project } = subject;
  const at = limits === null ? "not known: the scoped limits file was not read" : null;
  if (on.type === "cron" && typeof on.id === "string" && scope?.kind !== "local") {
    const prefixes = cronRunPrefixes(on.id);
    const running = runningOf(s, (job) => prefixes.some((prefix) => String(job.jobId).startsWith(prefix)));
    add("schedule", ["schedule"], "Its own schedule", running?.count > 0 ? "its last run is still at work, and the next waits for it" : running === null || !running.whole ? NOT_READ : "one run at a time, none at work", ceilingState(running, 1), { label: "pi-dispatch's own rule", page: null });
  } else skip("schedule", on.type === "cron" ? "its folder takes one job at a time, its own last run among them" : "it has no schedule");
  if (run.kind === "local" && scope !== null) {
    // A running job's folder is published nowhere: none running at all is free, this schedule's own run is not, and any
    // other local job may be the one in it.
    const prefixes = typeof on.id === "string" ? cronRunPrefixes(on.id) : [];
    const own = runningOf(s, (job) => prefixes.some((prefix) => String(job.jobId).startsWith(prefix)));
    const any = runningOf(s, (job) => job.kind === undefined);
    const state = any === null ? "unknown" : own.count > 0 ? "holds" : any.count === 0 && any.whole ? "clear" : "unknown";
    add("scope-slots", ["folder"], "Its folder", state === "holds" ? "its last run is still in it, and one job at a time works there" : state === "clear" ? "one job at a time, none in it" : any === null ? NOT_READ : "one job at a time; which folder a running job works in is not published", state, { label: "pi-dispatch's own rule", page: null });
  } else if (scope === null) {
    if (at !== null) add("scope-slots", ["repository-slots"], "Its repository", at, "unknown", AT.limits);
    else if (limits.some((l) => !isProjectScope(l.scope) && Number.isSafeInteger(l.concurrent))) add("scope-slots", ["repository-slots"], "Its repository", DEPENDS, "depends", AT.limits, BY_REPOSITORY);
    else without.push("scope-slots");
  } else if (at !== null) add("scope-slots", ["repository-slots"], scope.repo, at, "unknown", AT.limits);
  else {
    const limit = concurrencyFor(scope, limits);
    const row = limitFor(limits, scope);
    const running = runningOf(s, (job) => recordInRepo(job, row?.scope ?? scope.repo));
    if (Number.isFinite(limit)) add("scope-slots", ["repository-slots"], scope.repo, atOnce(running, limit), ceilingState(running, limit), AT.limits);
    else without.push("scope-slots");
  }
  if (at !== null) add("project-slots", ["project-slots"], "Its project", at, "unknown", AT.limits);
  else if (facts.projects === null) add("project-slots", ["project-slots"], "Its project", NO_PROJECTS, "unknown", AT.limits);
  else if (project !== null) {
    const limit = projectRowFor(limits, project)?.concurrent;
    const running = runningOf(s, (job) => job.project === project);
    if (Number.isSafeInteger(limit)) add("project-slots", ["project-slots"], `Project ${project}`, atOnce(running, limit), ceilingState(running, limit), projectAt(project));
    else without.push("project-slots");
  } else if (scope === null && limits.some((l) => isProjectScope(l.scope) && Number.isSafeInteger(l.concurrent))) add("project-slots", ["project-slots"], "Its project", DEPENDS, "depends", AT.limits, BY_REPOSITORY);
  else without.push("project-slots");
}

const NO_PROJECTS = "not known: the projects file was not read, so which project it is in cannot be told";
const projectAt = (project) => ({ label: `${project} > Settings`, page: "project", query: { id: project } });

/** The plans its models' calls run on, as their hosts publish them: `[{ id, provider, state, until, ownerHost }]`, each once. The machine is not in the answer. */
function plansOf(facts, subject, worlds) {
  const view = subscriptionAuthView(facts.snapshot?.subscriptionAuth ?? null, { now: facts.now });
  const asked = new Set([...worlds.flatMap((w) => [...(w.ref ? [w.ref] : []), ...w.left.map((l) => l.ref)]), ...(shownRun(facts, subject).modelSelection?.candidates ?? [])].map((ref) => splitModelEntry(ref)?.provider));
  const logins = [...new Set(worlds.map((w) => w.at.project ?? null))].map((project) => loginsFor(facts, subject, project));
  return view.connections.filter((row) => asked.has(row.provider) && (logins.length === 0 ? [null] : logins).some((chosen) => (Object.hasOwn(chosen ?? {}, row.provider) ? chosen[row.provider] === row.id : row.active === true))).map((row) => ({ id: row.id, provider: row.provider, state: row.state, until: row.quota.until, ownerHost: row.ownerHost }));
}

/**
 * The logins the worker would take, where it takes one: `plans` says what the work chose, and a group or a list of next logins may have moved it on. What
 * was left out, and a provider nothing was taken of, keeps the row of `plans`.
 */
function tookOf(facts, plans, chosen) {
  const took = chosen.flatMap((w) => w.plans.map((plan) => ({ ...plan, hosts: w.at.host.names })));
  if (took.length === 0) return plans;
  const rows = subscriptionAuthView(facts.snapshot?.subscriptionAuth ?? null, { now: facts.now }).connections.filter((row) => took.some((plan) => {
    const at = (one) => one.id === plan.id && one.provider === plan.provider, near = (one) => at(one) && plan.hosts.includes(one.ownerHost);
    return at(row) && (near(row) || !facts.snapshot.subscriptionAuth.connections.some(near));
  }));
  return [...rows.map((row) => ({ id: row.id, provider: row.provider, state: row.state, until: row.quota.until, ownerHost: row.ownerHost })), ...plans.filter((plan) => !rows.some((row) => row.provider === plan.provider))];
}

/** Why it would be that login (issue #1778), where one of several is taken and every machine that may take the job says the same; nothing otherwise. */
function howSaid(worlds) {
  const all = [...new Set(worlds.map((w) => JSON.stringify(w.plans.find((plan) => plan.provider === w.job.provider)?.how ?? null)))], how = all.length === 1 ? JSON.parse(all[0]) : null;
  if (how === null) return "";
  const passed = passedWords(how.passed), by = { room: "which has the most room now", hours: "which its group puts first at this hour" }[how.by] ?? null;
  return `${by === null ? "" : `, ${by}`}${passed === "" ? "" : `: ${passed}`}`;
}

/** Why the worker passed a model over, in words: its own reason codes, with the plan a reason speaks of. */
function leftWords(reason, plan, facts) {
  const named = plan === null ? "its plan" : `its plan, ${plan.id},`;
  const reserve = facts.snapshot?.subscriptionAuth?.connections?.find((row) => row.id === plan?.id && row.ownerHost === plan.ownerHost)?.reservePercent;
  return ({
    "subscription-quota": `${named} is used up`, "subscription-reserve": `${named} is at the ${Number.isInteger(reserve) ? `${reserve}%` : "share"} this deployment keeps back`, "subscription-owner": `${named} belongs to another machine`, "login-signed-out": `${named} must be signed in to again by a person`,
    "auth-reauth-required": `${named} must be signed in to again by a person`, "auth-connection-missing": "its login is not on that machine", "auth-refresh-uncertain": `the renewal of ${plan === null ? "its plan" : plan.id}'s sign-in is uncertain`,
    "auth-credit-cap-required": "what a run may cost is above the credit its plan allows", "auth-mixed-billing": "a plan and an API key are never mixed in one run", "auth-route-unbounded": "a plan needs a list of the models it may call, and a pool of plans and keys its own limit a run",
    "auth-model-not-offered": `${named} does not offer it`, "auth-venue-unsupported": "its plan does not run on this venue", "auth-adapter-unavailable": "its plan's package is not on its machine", "auth-adapter-disabled": "this rule leaves its plan's package out", "subscription-extra-usage": "its plan may bill extra",
    cooldown: "cooling down after its provider refused it", "model-cooldown": "cooling down after its provider refused it", "model-window": "its dollar window is full", "model-cost-cap-missing": "it has a dollar window, and a run has no limit to hold in it",
    "model-not-allowed": "it is not on the allowed list", "model-unknown": "no catalog knows it", "model-unpriced": "it has no known price", "provider-unconfigured": "no key for its provider", "endpoint-busy": "its model server is full",
    "agent-not-allowed": "its automation stays with pi, and its pool gives pi no share of it",
    ...AGENT_LEFT_WORDS,
    "model-pool-unknown": "no shared pool has the name it draws from", "model-role-unknown": "its role is not declared", "model-role-unheld": "no machine can run a model of its role", "model-role-provider-conflict": "its provider clashes with its role's", "model-roles-invalid": "its role does not load",
  })[reason] ?? `refused as ${reason}`;
}

/** Why a job of an agent that is not pi does not start on a machine now (issue #1843). */
const AGENT_LEFT_WORDS = Object.freeze({
  "agent-signed-out": "nobody signed in to its agent there", "agent-trial-failed": "its agent did not pass the trial there", "agent-venue-unsupported": "its agent runs in Docker or Podman alone, on the machine's own job image",
  "agent-address-blocked": "a blocklist there closes an address its agent needs",
  "agent-trial": "its agent is tried there first, which costs nothing", "agent-limit": "its agent's plan is full", "agent-busy": "another job works with its agent",
});

/** The role a pool is, where its models are exactly a role's: the name a page calls it by. */
function poolRole(facts, { run, project }) {
  const same = (refs) => refs.length === run.modelSelection.candidates.length && refs.every((ref) => run.modelSelection.candidates.includes(ref));
  return Object.entries(roleEntriesFor(facts.modelRoles, project)).find(([, entry]) => same(roleRefsOf(entry)))?.[0] ?? null;
}

const MISSING_WORDS = Object.freeze({ settings: "this deployment's settings were not read", plans: "whether it is on a plan was not read", keys: "no machine says which keys it holds", cooldowns: "Valkey did not answer", windows: "its dollar windows were not read", "models-file": "the models file was not read", agents: "no machine says whether it can run its agent", usage: "how much of its plan is used was not read in the last 5 minutes, and is read again when a run starts" });

function modelRows({ facts, subject, worlds, plans, took, add, skip, here }) {
  const run = shownRun(facts, subject), shared = run.modelPool ?? null, title = shared === null ? null : poolTitleOf(shared.name);
  const isPool = run.modelSelection !== undefined;
  const size = isPool ? run.modelSelection.candidates.length : 0;
  const list = run.models ?? facts.allowedModels;
  const allowedAt = run.models !== undefined ? here : { label: "Settings", page: "settings-defaults", anchor: "p-wdfc-xall" };
  const planFor = (ref) => plans.find((plan) => plan.provider === splitModelEntry(ref)?.provider) ?? null;
  // Two machines that keep logins of their own can each take another one.
  const takenFor = (ref) => { const ids = [...new Set(took.filter((plan) => plan.provider === splitModelEntry(ref)?.provider).map((plan) => plan.id))]; return ids.length === 0 ? "a plan" : ids.join(" or "); };
  const chosen = worlds.filter((w) => w.state === "go");
  const drawable = worlds.some((w) => w.state === "unread") ? null : new Set(chosen.map((w) => w.ref)).size;
  const pool = isPool ? { role: title ?? poolRole(facts, { run, project: subject.project }), size, drawable } : null;

  // Which list, and who is not on it. The worker's own answer is below: the gate of a chosen model, or no model at all.
  const named = isPool ? run.modelSelection.candidates : [...new Set([...chosen.map((w) => w.ref), ...worlds.flatMap((w) => w.left).filter((l) => l.reason === "model-not-allowed").map((l) => l.ref)])];
  const outside = list === null ? [] : named.filter((ref) => { const split = splitModelEntry(ref); return split === null || !modelOnList(list, split.provider, split.model); });
  const off = outside.length > 0 && worlds.length > 0 && worlds.every((w) => w.state === "refuses" && ["model-selection-policy-changed", "model-selection-no-candidate", "model-failover-no-candidate"].includes(w.reason)) && (isPool || outside.length === named.length);
  const gate = off ? { state: "refuses", bound: "model-choice" } : overChosen(worlds, (w) => (w.gate === null ? { state: "clear" } : { state: "refuses", bound: "model-allowed" }));
  const refusal = chosen.find((w) => w.gate !== null)?.gate ?? null;
  const whose = shared !== null ? (shared.missing === true ? `not known: no shared pool is named ${title}` : `the models of ${title}, ${size}`) : run.models !== undefined ? `its own list, ${run.models.length} ${run.models.length === 1 ? "model" : "models"}` : facts.settings === null ? "not known: this deployment's settings were not read" : list === null ? "any model: no list is set" : `this deployment's list, ${list.length} ${list.length === 1 ? "model" : "models"}`;
  const extra = outside.length > 0 ? `; ${listed(outside)} ${outside.length === 1 ? "is" : "are"} not on it` : refusal !== null ? `; ${leftWords(refusal.reason, null, facts)}` : shared !== null ? "" : pool?.role ? `; the ${size} of ${pool.role} are on it` : "";
  // With no model chosen the list has nothing to answer for yet: what stopped the choice is the next row.
  add("allowed", ["model-choice", "model-allowed"], "Allowed", `${whose}${extra}`, gate.state === "later" ? "clear" : gate.state, allowedAt, asRow(gate, "model-allowed"));

  const role = worlds.find((w) => w.job?.modelRole)?.job.modelRole ?? (typeof (run.model ?? facts.settings?.model) === "string" && (run.model ?? facts.settings.model).startsWith("role:") ? (run.model ?? facts.settings.model).slice(5) : null);
  const name = isPool ? "Its pool" : run.fallbackModels?.length > 0 ? "Its models, in order" : role !== null ? "Its role's model" : "Its model";
  const drawn = combined(worlds, (w) => {
    if (w.state === "unread") return { state: "unknown" };
    if (w.state === "go") return { state: "clear" };
    const reason = w.state === "holds" ? w.why : w.reason;
    const row = PICKUP_BOUNDS.find((b) => b.group === "models" && (w.state === "holds" ? b.holds : b.refuses).includes(reason));
    return { state: w.state, bound: row?.key ?? "model-choice", until: w.until ?? undefined };
  });
  const left = [...new Map(worlds.flatMap((w) => w.left).filter((l) => !chosen.some((w) => w.ref === l.ref)).map((l) => [l.ref, l])).values()];
  const leftOut = left.map((l) => `${l.ref} is left out: ${leftWords(l.reason, planFor(l.ref), facts)}`);
  const why = (w) => { const reason = w.state === "holds" ? w.why : w.reason; const mine = w.left.at(-1); return mine === undefined || isPool || run.fallbackModels?.length > 0 ? leftWords(reason, null, facts) : `${mine.ref}: ${leftWords(reason, planFor(mine.ref), facts)}`; };
  const missing = [...new Set(worlds.filter((w) => w.state === "unread").flatMap((w) => w.missing))];
  const says = (how = true) => {
    if (facts.settingsInvalid) return "not looked at: the settings file does not load";
    if (missing.length > 0) return `not known: ${listed(missing.map((what) => MISSING_WORDS[what]))}`;
    const tail = leftOut.length > 0 ? `. ${leftOut.slice(0, 2).join(". ")}${leftOut.length > 2 ? `, and ${leftOut.length - 2} more` : ""}` : "";
    const open = drawn.state === "depends" ? `. It ${listed(drawn.on.map((on) => APPLIES_ON_WORDS[on].says))}` : "";
    const stopped = worlds.find((w) => w.state !== "go");
    if (chosen.length === 0) return isPool || run.fallbackModels?.length > 0 ? `none can run now${leftOut.length > 0 ? tail : `: ${why(stopped)}`}` : why(stopped);
    const refs = [...new Set(chosen.map((w) => w.ref))];
    const by = [...new Set(chosen.map((w) => w.agent))];
    const lead = isPool ? `${pool.role === null ? "it" : pool.role} draws one when a run starts` : by.length === 1 && by[0] !== undefined ? `${listed(refs)}, with ${agentLabel(by[0])} on its own plan. Whether that has room is asked right before a start` : `${listed(refs)}${chosen.every((w) => w.plans.some((plan) => plan.provider === w.job.provider)) ? `, on ${takenFor(refs[0])}${how ? howSaid(chosen) : ""}` : ""}${role !== null ? `, of ${role}` : run.fallbackModels?.length > 0 ? `, the first that can run of ${run.fallbackModels.length + 1}` : ""}`;
    // Issue #1847: the helpers it would start without. Said only where each machine and each draw says the same.
    const gone = [...new Set(chosen.map((w) => withoutText(w.omitted)))], short = gone.length === 1 && gone[0] !== "" ? `, ${gone[0]}` : gone.length > 1 ? ", on some without a helper whose plan has no room" : "";
    return `${lead}${short}${tail}${open}`;
  };
  const cause = { subscription: AT.subscriptions, "model-window": AT.limits }[drawn.bound] ?? (isPool || run.fallbackModels !== undefined || run.model !== undefined ? here : AT.models);
  add("drawn", ["model-choice", "subscription", "model-cooldown", "model-window"], name, says(), drawn.state, left.some((l) => l.reason?.startsWith("subscription-") || l.reason?.startsWith("auth-")) ? AT.subscriptions : cause, { ...asRow(drawn, "model-choice"), ...(says() === says(false) ? {} : { toAgent: says(false) }) });

  const key = overChosen(worlds, (w) => (w.keyless === null ? { state: "unknown" } : w.keyless.length > 0 ? { state: "refuses", bound: "model-key" } : { state: "clear" }));
  const lacking = chosen.filter((w) => w.keyless?.length > 0);
  const lacks = [...new Set(lacking.flatMap((w) => w.at.host.names))], providers = [...new Set(chosen.flatMap((w) => w.keyless ?? []))];
  add("key", ["model-key"], "Its key", key.state === "unknown" ? (missing.length > 0 ? "not known until its model is" : "not known: no machine says which keys it holds") : key.state === "later" ? "asked once a model can run" : key.state === "clear" ? (chosen.every((w) => w.agent !== undefined) ? "its agent signs in for it" : chosen.every((w) => w.agent !== undefined || w.plans.length > 0) ? "its plan signs in for it" : `${listed([...new Set(chosen.flatMap((w) => w.at.host.names))])} can sign in for it`) : `${listed(lacks)} ${lacks.length === 1 ? "has" : "have"} no key for ${listed(providers)}${key.state === "depends" ? `. It ${listed(key.on.map((on) => APPLIES_ON_WORDS[on].says))}` : ""}`, key.state, AT.connections, asRow(key, "model-key"));

  const servers = new Set(worlds.flatMap((w) => w.servers));
  if (facts.modelEndpointsUnread) add("endpoints", ["model-endpoint"], "Model servers", "not known: the model endpoints file was not read", "unknown", AT.endpoints);
  else if (servers.size > 0) add("endpoints", ["model-endpoint"], "Model servers", `a model on ${servers.size === 1 ? "one" : `${servers.size}`} of this deployment's own takes one of its slots; how many are free is asked when a run starts`, "later", AT.endpoints);
  else skip("endpoints", "no model of it is on a server of this deployment");
  return pool;
}

/**
 * A machine's room for one more job of this size, by the worker's own admission (`admit`) over what the machine last
 * published: its budget, its running jobs with their projects, and what its waiting jobs hold, all ranked before this one.
 * `{ state, why }`: `room`, `full`, `never`, or `unknown` where the row does not say enough.
 */
function roomOn(host, ask, { hostShare: share, minJobs }) {
  const budget = publishedBudget(host);
  const number = (value) => (typeof value === "string" && /^\d{1,15}$/.test(value) ? Number(value) : Number.isSafeInteger(value) ? value : null);
  if (neverFits(ask, budget, share) !== null) return { state: "never" };
  const count = number(host.concurrency), running = number(host.budgetRunning) ?? (Array.isArray(host.jobs) ? host.jobs.filter((job) => job?.w !== true).length : null);
  if (count === null || running === null) return { state: "unknown" };
  const slots = `its ${count} ${count === 1 ? "slot is" : "slots are"} taken`;
  // A machine with no budget bounds its jobs by the slot count alone.
  if (budget.memMiB === null && budget.cpuCenti === null) return running >= count ? { state: "full", counted: true, why: slots } : { state: "room" };
  const used = { memMiB: number(host.usedMemMiB), cpuCenti: number(host.usedCpuCenti) };
  const jobs = (Array.isArray(host.jobs) ? host.jobs : []).map((job) => ({ id: job.id, project: job.project ?? null, memMiB: job.memMiB ?? null, cpuCenti: job.cpuCenti ?? null }));
  const whole = Array.isArray(host.jobs) && jobs.length >= running && jobs.every((job) => job.memMiB !== null && job.cpuCenti !== null);
  if (used.memMiB === null || used.cpuCenti === null || (share !== null && ask.project !== null && !whole)) return { state: "unknown" };
  // The sums the machine published decide; the jobs say whose they are. A job its list left out is there with no project.
  const sum = (field) => jobs.reduce((total, job) => total + (job[field] ?? 0), 0);
  const rest = { id: "rest", project: null, memMiB: Math.max(0, used.memMiB - sum("memMiB")), cpuCenti: Math.max(0, used.cpuCenti - sum("cpuCenti")) };
  const ledger = [...jobs.map((job) => ({ ...job, memMiB: job.memMiB ?? 0, cpuCenti: job.cpuCenti ?? 0 })), ...(running > jobs.length ? Array.from({ length: running - jobs.length }, (_, i) => (i === 0 ? rest : { id: `rest-${i}`, project: null, memMiB: 0, cpuCenti: 0 })) : [])];
  const waiters = number(host.waiters) ?? 0;
  const heldMem = number(host.heldMemMiB) ?? 0, heldCpu = number(host.heldCpuCenti) ?? 0;
  const holds = heldMem === 0 && heldCpu === 0 ? [] : Array.from({ length: Math.max(1, waiters) }, (_, i) => ({ id: `held-${i}`, project: null, memMiB: i === 0 ? heldMem : 0, cpuCenti: i === 0 ? heldCpu : 0 }));
  const verdict = admit({ budget: { ...budget, count }, ledger, holds, ask, shareOf: () => share });
  // Room kept for jobs that already wait. A project with places of its own (`minJobs`) passes the oldest of them while it
  // runs fewer, and whose those holds are is published nowhere.
  if (!verdict.ok && minJobs > 0 && admit({ budget: { ...budget, count }, ledger, holds: [], ask, shareOf: () => share }).ok) return { state: "unknown", why: `its free room is kept for jobs that wait, which ${ask.project}'s own ${minJobs} ${minJobs === 1 ? "place" : "places"} may pass` };
  return verdict.ok ? { state: "room" } : { state: "full", why: { share: `${ask.project} is at its ${share}% of it`, count: slots }[verdict.why] ?? "no room for its size" };
}

function roomRow({ facts, subject, machines, standing, add }) {
  const { snapshot: s, limits } = facts;
  const { project, scope } = subject;
  const name = "Machines";
  const all = Array.isArray(s?.hostBudgets) ? s.hostBudgets : null;
  const bounds = ["host-room", "job-size", "host-slots"];
  if (all === null || all.length === 0 || s.queue?.fleetDegraded) { add("machines", bounds, name, all?.length === 0 && !s.queue?.fleetDegraded ? "no machine is up" : "not known: the machines were not read", "unknown", AT.fleet); return null; }
  const { able, takers, place } = machines;
  let asked = null;
  try { if (limits !== null && facts.env !== null && facts.projects !== null) asked = resolveJobSize({ project, limits, env: facts.env, trigger: subject.size }); } catch { /* a size the worker would not start on */ }
  if (asked === null || able.length === 0) { add("machines", bounds, name, able.length === 0 ? "none that is up can take it" : "not known: a job's size was not read", "unknown", AT.fleet); return able; }
  const own = projectBudgetRow(limits, project ?? undefined);
  // A size that can never fit is refused on a machine's own queue and by a machine that has none. Off the shared queue a
  // machine with a name hands it back, since another may have the room.
  const every = place.hosts.map((host) => ({ name: host.name, refuses: place.own || !routes(host), ...roomOn(host, { id: "this job", project, ...asked }, own) }));
  // Room counts on a machine that can run it: one that something else stops has none to give. Where no machine is left, the
  // rows of what stops them say it, and this one speaks of them all.
  const takes = every.filter((h) => takers.some((t) => t.name === h.name));
  const runs = takes.filter((h) => standing.get(h.name).stops.size === 0);
  const judged = runs.length > 0 ? runs : takes;
  const idle = takes.filter((h) => !judged.includes(h) && h.state === "room").map((h) => h.name);
  for (const h of every) {
    const at = standing.get(h.name);
    if (h.state === "full") { at.stops.set(h.counted ? "host-slots" : "host-room", "holds"); at.why = h.why; }
    else if (h.state === "never") at.stops.set("job-size", h.refuses ? "refuses" : "holds");
    else if (h.state === "unknown") at.open = "unknown";
  }
  const names = (state) => judged.filter((h) => h.state === state).map((h) => h.name);
  const room = names("room"), full = judged.filter((h) => h.state === "full"), never = names("never");
  // A label rule's project may ask another size, or be held to a share: with no repository yet, room here is for the common size.
  // What the automation sets itself (issue #1610) no project changes.
  const asks = (l, field) => subject.size?.[field] === undefined && l[field] !== undefined && l[field] !== null;
  const shaped = scope === null && limits.some((l) => isProjectScope(l.scope) && (asks(l, "memory") || asks(l, "cpus") || Number.isFinite(l.hostShare) || l.minJobs > 0));
  const refuse = judged.filter((h) => h.state === "never" && h.refuses).map((h) => h.name);
  const kept = judged.find((h) => h.state === "unknown" && h.why !== undefined);
  const words = room.length > 0 ? `${listed(room)} ${room.length === 1 ? "has" : "have"} room for ${size(asked)}${shaped ? `; its project may set another size, which ${DEPENDS}` : refuse.length > 0 ? `; ${listed(refuse)} never will, and would refuse it` : ""}`
    : never.length === judged.length ? `${size(asked)} fits on no machine here`
    : kept !== undefined ? `not known: on ${kept.name} ${kept.why}`
    : full.length > 0 ? `none has room now: ${listed(full.map((h) => `${h.name}, ${h.why}`))}${idle.length > 0 ? `; ${listed(idle)} ${idle.length === 1 ? "has" : "have"} room and cannot run it` : ""}` : "not known: no machine says what is free";
  const state = shaped ? "depends" : room.length > 0 ? (refuse.length > 0 || (place.own && room.length < judged.length) ? "depends" : "clear") : refuse.length === judged.length ? "refuses" : refuse.length > 0 ? "depends" : never.length === judged.length ? "holds" : judged.some((h) => h.state === "unknown") ? "unknown" : "holds";
  add("machines", bounds, name, words, state, AT.fleet, { ...(state === "depends" ? (shaped ? BY_REPOSITORY : { on: ["machine"] }) : {}), stopped: state === "holds" || state === "refuses" ? { [never.length === judged.length ? "job-size" : full.every((h) => h.counted) ? "host-slots" : "host-room"]: state } : {} });
  return able;
}

function whereRows({ facts, subject, worlds, hosts, add, skip, here, branch }) {
  const { snapshot: s } = facts;
  const { run, scope } = subject;
  const unread = "not known: the machines were not read";
  const venue = run.backend ?? s?.defaultBackend ?? "local";
  const byMachine = { on: ["machine"] };
  if (hosts === null) add("venue", ["venue"], "Venue", `${venue}; which machines run it was not read`, "unknown", AT.venues);
  else {
    const yes = hosts.filter((h) => h.blessed === true).map((h) => h.name), no = hosts.filter((h) => h.blessed === false).map((h) => h.name);
    const silent = hosts.length - yes.length - no.length;
    const state = hosts.length === 0 || silent > 0 ? "unknown" : yes.length === 0 ? "refuses" : no.length > 0 ? "depends" : "clear";
    const runs = yes.length > 0 ? `, which ${listed(yes)} ${yes.length === 1 ? "runs" : "run"}` : "";
    add("venue", ["venue"], "Venue", state === "refuses" ? `${venue}, which no machine here may run` : `${venue}${runs}${silent > 0 || hosts.length === 0 ? `${runs === "" ? ", and no machine says whether it runs it" : ", and not every machine says whether it does"}` : ""}${no.length > 0 ? `; ${listed(no)} would refuse it` : ""}`, state, run.backend === undefined ? AT.venues : here, state === "depends" ? byMachine : {});
  }
  if ((run.requires ?? []).length === 0) skip("labels", "it asks for none, so any machine that runs its venue may take it");
  else if (hosts === null || hosts.length === 0) add("labels", ["labels"], "Labels", `${listed(run.requires)}; which machines hold ${run.requires.length === 1 ? "it" : "them"} was not read`, "unknown", here);
  else {
    // Asked of the machines that may run its venue, as its secrets are: a label on one that may not run it is no answer.
    const runs = hosts.filter((h) => h.blessed !== false), judged = runs.length > 0 ? runs : hosts;
    const no = judged.filter((h) => h.lacksLabels !== undefined).map((h) => h.name), yes = judged.filter((h) => h.lacksLabels === undefined).map((h) => h.name);
    const them = run.requires.length === 1 ? "it" : "them all";
    add("labels", ["labels"], "Labels", yes.length === 0 ? `${listed(run.requires)}: no live host can run this, since none${judged.length < hosts.length ? " that runs its venue" : ""} holds ${them}. Refused before it spends anything` : `${listed(run.requires)}, which ${listed(yes)} ${yes.length === 1 ? "holds" : "hold"}${no.length > 0 ? `; ${listed(no)} would refuse it` : ""}`, yes.length === 0 ? "refuses" : no.length > 0 ? "depends" : "clear", here, yes.length > 0 && no.length > 0 ? byMachine : {});
  }
  {
    // Issue #1843: whichever agent its model gives it. pi does all of it, so a job of pi alone says no more than that.
    const go = worlds.filter((w) => w.state === "go"), others = go.filter((w) => w.agent !== undefined), short = others.filter((w) => w.lacks.length > 0);
    const labels = listed([...new Set(others.map((w) => agentLabel(w.agent)))]), can = [...new Set(short.flatMap((w) => w.lacks.map((need) => GUARANTEES[need.guarantee].can)))];
    if (others.length === 0) skip("agent", go.length === 0 ? "asked once a model can run" : "it runs with pi, which can do all it asks for");
    else if (short.length === 0) add("agent", ["agent"], "Its agent", `${labels}${others.length < go.length ? ", or pi, as its model is drawn" : ""}, which can do all it asks for`, "clear", AT.agents);
    else add("agent", ["agent"], "Its agent", `${labels} can't ${listed(can)}, which it asks for. Refused before it spends anything${short.length < go.length ? "; with pi it runs" : ""}`, short.length === go.length ? "refuses" : "depends", AT.agents, short.length === go.length ? {} : { on: dependsOnOf(go, (w) => (w.lacks?.length ?? 0) > 0) });
  }
  const able = (hosts ?? []).filter((h) => h.blessed !== false && h.lacksLabels === undefined).map((h) => h.name);
  const budgets = (s?.hostBudgets ?? []).filter((h) => able.includes(h.name));
  {
    const floors = budgets.filter((h) => (Array.isArray(h.backends?.floor) ? h.backends.floor.length > 0 : Boolean(h.backends?.floor)));
    if (floors.length > 0) add("floor", ["venue-floor"], "Venue's guarantees", `${listed(floors.map((h) => h.name))} ${floors.length === 1 ? "asks" : "ask"} some of the venue, looked at when a run starts`, "later", AT.venues);
    else skip("floor", "no machine asks a guarantee of its venue; what a machine itself is missing, doctor names");
  }
  {
    const told = budgets.filter((h) => typeof h.image === "string" && h.image !== "");
    const says = run.image !== undefined ? "its own; whether a machine has it is asked when a run starts" : told.length === 0 ? (hosts === null ? unread : "not known: no machine says which it has") : listed([...new Set(told.map((h) => h.image))].map((image) => `${image} on ${listed(told.filter((h) => h.image === image).map((h) => h.name))}`));
    add("image", ["image"], "Job image", says, run.image !== undefined ? "later" : told.length === 0 || told.length < budgets.length ? "unknown" : "clear", run.image !== undefined ? here : AT.updates);
  }
  {
    const doctor = Array.isArray(s?.doctor?.hosts) ? s.doctor.hosts : [];
    const proxy = able.map((name) => ({ name, check: (doctor.find((h) => h.name === name)?.checks ?? []).find((c) => /^egress\.proxy(?:-\d+)?$/.test(c.id)) ?? null }));
    const down = proxy.filter((p) => p.check?.level === "fail").map((p) => p.name), up = proxy.filter((p) => p.check !== null && p.check.level !== "fail").map((p) => p.name);
    const state = down.length > 0 ? (down.length === proxy.length ? "refuses" : "depends") : up.length === proxy.length && proxy.length > 0 ? "clear" : "later";
    add("egress", ["egress"], "May reach", down.length > 0 ? `${listed(down)}'s network proxy is down${state === "refuses" ? ". Refused before it spends anything" : `; ${listed(proxy.filter((p) => !down.includes(p.name)).map((p) => p.name))} may take it`}` : state === "clear" ? "what its machine's allowlist names, through the proxy" : "asked of its machine when a run starts: its last doctor run says nothing of a proxy", state, AT.connections, state === "depends" ? byMachine : {});
  }
  if ((run.privateEndpoints ?? []).length > 0) add("private-endpoints", ["private-endpoint", "private-endpoint-slots"], "Private endpoints", `${listed(run.privateEndpoints)}; a machine that declares ${run.privateEndpoints.length === 1 ? "it" : "them"} is looked for when a run starts`, "later", AT.privateEndpoints);
  else skip("private-endpoints", "it names none");
  const secrets = Object.keys(run.secrets ?? {}).length + Object.keys(run.secretFiles ?? {}).length;
  const profile = jobNeeds({ secretsProfile: run.secretsProfile, secrets: run.secrets, secretFiles: run.secretFiles });
  const { lack } = servingOf(hosts === null ? [] : budgets, profile);
  if (profile.length > 0 && lack.length > 0) add("secrets", ["secrets"], "Its secrets", `${listed(lack)} cannot read ${secrets === 1 ? "it" : "them"}${lack.length === budgets.length ? "" : ` and would refuse it: it ${APPLIES_ON_WORDS.machine.says}`}`, lack.length === budgets.length ? "refuses" : "depends", here, lack.length === budgets.length ? {} : byMachine);
  else if (secrets > 0) add("secrets", ["secrets"], "Its secrets", `${secrets}, read from their store when a run starts`, "later", here);
  else skip("secrets", "it names none");
  if (run.kind === "local") return skip("branch", "a folder has no forge");
  const forge = FORGE_WORDS[run.kind] ?? run.kind;
  const at = { label: `${scope?.repo ?? "the repository"} on ${forge}`, page: null };
  // Read only where the caller asked the forge (`branch`): a snapshot holds no word of it.
  if (branch === undefined || branch === null) add("branch", ["branch-protection"], "Branch protection", `asked of ${forge} when a run starts: its default branch must be protected`, "later", at);
  else if (typeof branch.protected !== "boolean") add("branch", ["branch-protection"], "Branch protection", `not known: ${branch.says ?? `${forge} did not answer`}. It is asked again before a run`, "unknown", at);
  else add("branch", ["branch-protection"], "Branch protection", branch.says ?? (branch.protected ? "its default branch is protected" : "its default branch is not protected"), branch.protected ? "clear" : "refuses", at);
}

/** A count of jobs against its windows, the next one added, as the reservation adds it: `{ says, state }`. */
function countRow(caps, used, softHoldPct = null) {
  const set = WINDOWS.filter((w) => Number.isSafeInteger(caps[w]));
  if (set.length === 0) return null;
  const missing = WINDOWS.slice(1).filter((w) => !set.includes(w));
  const says = `${set.map((w) => `${Number.isSafeInteger(used?.[w]) ? used[w] : "not known"} of ${caps[w]} ${PERIODS[w]}`).join(", ")}${missing.length === 2 ? "; no week or month cap" : ""}`;
  const verdict = jobCountVerdict(Object.fromEntries(WINDOWS.map((w) => [w, set.includes(w) && Number.isSafeInteger(used?.[w]) ? { state: windowState(used[w] + 1, caps[w], softHoldPct) } : null])));
  const read = set.every((w) => Number.isSafeInteger(used?.[w]));
  return { says: verdict.reason === "soft-hold" ? `${says}. Inside the soft hold of ${softHoldPct}%` : says, state: !verdict.allowed ? "refuses" : read ? "clear" : "unknown" };
}

/** A dollar window's settled and held micro-dollars from the snapshot, or null where it was not read. */
function dollarsUsed(facts, mine, window) {
  const read = facts.snapshot?.dollars;
  if (!read || read.unreachable) return null;
  const row = (read.rows ?? []).find((d) => d.window === window && mine(d));
  return Number.isSafeInteger(row?.counterMicros) ? row.counterMicros : null;
}

function moneyRows({ facts, subject, worlds, add, without, skip, here }) {
  const { settings, limits, snapshot: s } = facts;
  const { scope, project, run } = subject;
  const unread = facts.settingsInvalid ? "not looked at: the settings file does not load" : "not known: this deployment's settings were not read";
  const limitsUnread = "not known: the scoped limits file was not read";
  const budget = s?.budget ?? null;
  const own = scope === null || limits === null ? null : limitFor(limits, scope);
  const projectRow = project === null || limits === null ? null : projectRowFor(limits, project);
  const place = scope?.kind === "local" ? "its folder" : scope?.repo ?? "its repository";
  const usedOf = (row) => (row === null ? null : s?.scopedBudget?.rows?.[limits.indexOf(row)] ?? null);
  const projectName = project === null ? "its project" : `project ${project}`, projectPlace = project === null ? AT.limits : projectAt(project);

  if (settings === null) add("tokens", ["tokens-day"], "Tokens, everyone", unread, "unknown", AT.settings);
  else if (settings.dailyTokenCap === null) without.push("tokens");
  else {
    const spent = Number.isSafeInteger(budget?.tokensToday) ? budget.tokensToday : null;
    add("tokens", ["tokens-day"], "Tokens, everyone", spent === null ? NOT_READ : `${tokens(spent)} of ${tokens(settings.dailyTokenCap)} today`, spent === null ? "unknown" : tokenCapVerdict({ cap: settings.dailyTokenCap, spent }).allowed ? "clear" : "refuses", AT.settings);
  }
  /** Whether a row of the limits file that sets `fields` may apply once the repository is known. */
  const mayApply = (ofProject, set) => scope === null && limits.some((l) => isProjectScope(l.scope) === ofProject && !isModelScope(l.scope) && WINDOWS.some((w) => set(l, w)));
  const scopedRow = (key, name, row, at, ofProject) => {
    if (limits === null) return add(key, [key], name, limitsUnread, "unknown", at);
    if (ofProject && facts.projects === null) return add(key, [key], name, NO_PROJECTS, "unknown", at);
    if (mayApply(ofProject, (l, w) => Number.isSafeInteger(l[w]))) return add(key, [key], name, DEPENDS, "depends", at, BY_REPOSITORY);
    const counted = row === null ? null : countRow({ day: row.day, week: row.week, month: row.month }, usedOf(row));
    if (counted === null) without.push(key);
    else add(key, [key], name, counted.says, counted.state, at);
  };
  scopedRow("jobs-scope", `Jobs, ${place}`, own, AT.limits, false);
  scopedRow("jobs-project", `Jobs, ${projectName}`, projectRow, projectPlace, true);
  if (settings === null) add("jobs-everyone", ["jobs-deployment"], "Jobs, everyone", unread, "unknown", AT.settings);
  else {
    const counted = countRow({ day: settings.dailyCap, week: settings.weeklyCap, month: settings.monthlyCap }, budget, settings.softHoldPct);
    add("jobs-everyone", ["jobs-deployment"], "Jobs, everyone", counted.says, counted.state, AT.settings);
  }
  if (s?.envelopeSet === true) add("split", ["envelope", "dollars-other"], "Budget split", "a split of the budget applies, and its share of each window is not read here", "unknown", AT.spend);
  else skip("split", "no split of the budget is set");

  // Every dollar window is asked with one amount, the job's whole cap, by a job whose chosen model bills: the worker's own
  // answer in each world (`reserve`). One that holds nothing (a plan, a free model) passes a full window.
  const amount = settings === null ? null : effectiveCostCapMicros(run.maxCostUsd, settings.maxCostUsd);
  const full = (w, at) => w.used !== null && Number.isSafeInteger(at) && !dollarWindowFits(w.used + at, w.capMicros);
  /** One ledger's row: what its windows hold, and whether this job's whole cap still fits in each world that asks it. */
  const dollarRow = (key, bound, name, windows, at, { asks = () => true, label = "", more = {} } = {}) => {
    const told = overChosen(worlds, (w) => {
      if (!w.reserve.billed || w.reserve.amountMicros === null || !asks(w)) return { state: "clear" };
      return windows.some((x) => full(x, w.reserve.amountMicros)) ? { state: "refuses", bound } : { state: windows.some((x) => x.used === null) ? "unknown" : "clear" };
    });
    const asked = worlds.filter((w) => w.state === "go" && asks(w));
    const note = told.state === "refuses" ? `. No room for a run's ${usd(amount)}`
      : told.state === "depends" ? `. No room for a run's ${usd(amount)}, which only a billed model holds: it ${listed(told.on.map((on) => APPLIES_ON_WORDS[on].says))}`
      : told.state === "later" ? ". Asked once a model can run"
      : told.state === "unknown" ? (worlds.some((w) => w.state === "unread") ? ". What a run would hold is not known until its model is" : "")
      : asked.length > 0 && asked.every((w) => !w.reserve.billed) ? ". On a plan or a free model a run holds none of it"
      : asked.length === 0 && windows.some((w) => full(w, amount)) ? ". Full, so it is not drawn" : "";
    add(key, [bound], name, `${label}${windows.map((w) => `${w.used === null ? "not known" : usd(w.used)} of ${usd(w.capMicros)} ${PERIODS[w.window]}`).join(", ")}${note}`, told.state, at, { ...asRow(told, bound), ...more });
  };
  const windowsOfCaps = (caps, mine) => WINDOWS.flatMap((window) => (Number.isSafeInteger(caps?.[window]) ? [{ window, capMicros: caps[window], used: dollarsUsed(facts, mine, window) }] : []));
  let set = false;
  if (settings === null) add("dollars-everyone", ["dollars-deployment"], "Dollars, everyone", unread, "unknown", AT.spend);
  else {
    const windows = windowsOfCaps(dollarWindowCaps(settings), (d) => d.ledger === "deployment");
    if (windows.length === 0) without.push("dollars-everyone");
    else { set = true; dollarRow("dollars-everyone", "dollars-deployment", "Dollars, everyone", windows, AT.spend); }
  }
  const perScope = (key, name, caps, row, at, ofProject) => {
    if (limits === null) return add(key, [key], name, limitsUnread, "unknown", at);
    if (ofProject && facts.projects === null) return add(key, [key], name, NO_PROJECTS, "unknown", at);
    if (mayApply(ofProject, (l, w) => l[`${w}Usd`])) return add(key, [key], name, DEPENDS, "depends", at, BY_REPOSITORY);
    const windows = row === null ? [] : windowsOfCaps(caps, (d) => d.ledger === "scope" && d.index === limits.indexOf(row));
    if (windows.length === 0) return without.push(key);
    set = true;
    dollarRow(key, key, name, windows, at);
  };
  perScope("dollars-scope", `Dollars, ${place}`, scope === null || limits === null ? null : dollarCapsFor(scope, limits)?.caps, own, AT.limits, false);
  perScope("dollars-project", `Dollars, ${projectName}`, limits === null ? null : projectDollarCapsFor(limits, project)?.caps, projectRow, projectPlace, true);

  // Each model's own window: the ones a chosen job would hold in (its auxiliary models' among them, the worker's rows), and
  // those of the models it was passed over for, whose full window is why.
  if (limits === null) add("dollars-model", ["dollars-model"], "Dollars, one model", limitsUnread, "unknown", AT.limits);
  else {
    const mine = [...(shownRun(facts, subject).modelSelection?.candidates ?? []), ...(run.fallbackModels ?? []), ...worlds.flatMap((w) => [...(w.ref ? [w.ref] : []), ...w.left.map((l) => l.ref)])];
    const rows = new Map([...modelDollarRows(limits, mine), ...worlds.flatMap((w) => w.reserve?.rows ?? [])].map((row) => [row.ref, row]));
    if (rows.size === 0) without.push("dollars-model");
    for (const row of rows.values()) {
      dollarRow(`dollars-model:${row.ref}`, "dollars-model", "Dollars, one model", windowsOfCaps(row.caps, (d) => d.ledger === "model" && d.name.toLowerCase() === row.ref), AT.limits, { asks: (w) => w.reserve.rows.some((r) => r.ref === row.ref), label: `${row.ref.split("/").at(-1)}: `, more: { ref: row.ref } });
    }
  }
  {
    const turns = run.maxTurns ?? settings?.maxTurns ?? null;
    const plan = run.maxSubscriptionUsd !== undefined ? `, $${run.maxSubscriptionUsd} at list price on a plan` : "";
    const spell = typeof turns === "number" ? `, ${turns} turns` : turns === null ? "" : ", no turn limit";
    // A dollar window needs a limit a run to hold in it: without one the worker refuses the job as configured wrong.
    const told = settings === null ? { state: "unknown" } : amount !== null ? { state: "clear" } : overChosen(worlds, (w) => (set || w.reserve.rows.length > 0 ? { state: "refuses", bound: "job-cap" } : { state: "clear" }));
    const says = settings === null ? unread : amount !== null ? `${usd(amount)} a run${plan}${spell}` : `${told.state === "refuses" ? "no limit of its own, and a dollar window cannot hold a run without one" : "no dollar limit"}${plan}${spell}`;
    add("one-run", ["job-cap"], "One run", says, told.state === "later" ? "clear" : told.state, here, { ...asRow(told, "job-cap"), ...runLimits(settings, run) });
  }
}

// ── Who sees what ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The answer for one role, rebuilt field by field, so nothing a later row gains leaks by default. `operator` reads the names
 * of the locks and the checks beside the words; a `viewer` and an `agent` read the words alone, which hold none. For an agent
 * the pages are addresses without this deployment's words: a repository it did not name is one it already reads elsewhere.
 */
export function appliesForRole(view, role) {
  if (view === null || view === undefined) return null;
  const { rows, ...rest } = view;
  return { ...rest, rows: rows.map(({ key, group, name, says, toAgent, state, bounds, setIn, on, ref, until, own, run }) => ({ key, group, name, says: role === "agent" ? toAgent ?? says : says, state, bounds: [...bounds], setIn: { ...setIn }, ...(on !== undefined ? { on: [...on] } : {}), ...(ref !== undefined ? { ref } : {}), ...(until !== undefined ? { until } : {}), ...(run !== undefined ? { run: { ...run } } : {}), ...(role === "operator" && own !== undefined ? { own: { ...own } } : {}) })) };
}

/**
 * The proofs' notes for one role, each in its card's words: `{ notes: [{ reason, rows, title, sentence, setIn }], untold }`.
 * `rows` are the row numbers it speaks of, first the rule itself. A folder goes by its last name, as every page has it, and
 * an agent token reads that it is a folder. `nameOf(index)` gives the name a person gave it (`automationName`) beside its
 * number, null where it has none.
 */
export function neverForRole({ notes, untold }, role, { nameOf = () => null } = {}) {
  const ruleOf = (index) => `rule ${index + 1}${nameOf(index) === null ? "" : `, ${nameOf(index)}`}`;
  const folder = (scope) => /^(?:\/|[A-Za-z]:[\\/])/.test(scope);
  const placeOf = (scope) => (!folder(scope) ? scope : role === "agent" ? "a folder" : `the folder ${scope.split(/[\\/]/).filter(Boolean).at(-1) ?? ""}`);
  return {
    notes: notes.map((note) => ({
      reason: note.reason,
      rows: (note.index === undefined ? note.rules : [note.index, ...(note.by ?? [])]).map((index) => index + 1),
      ...neverWords(note, { ruleOf, placeOf, titleOf: (index) => nameOf(index) ?? `Rule ${index + 1}` }),
      setIn: note.reason === "no-open-hour" ? { ...AT.windows } : { label: `Rule ${note.index + 1}`, page: "trigger", query: { index: note.index } },
    })),
    untold: untold.map(({ reason, file }) => ({ reason, file })),
  };
}

/**
 * The console's reader of both, over the page's own snapshot. `readEnv(keys)` is the deployment's `.env` as the service reads it
 * (`{ env, unread, hazardLine }`, or a throw), and `readNow(needs)` the fleet reader's one round trip (`readAppliesNow`).
 *
 * `of(index, snapshot, { role, event, place, branch })` is What applies for one trigger, in the repository `place` a
 * page asks it for, or for an event it matched. `never(snapshot, role)` asks Valkey nothing. `now` is the caller's
 * clock and has no default, so no answer is judged by another than its counters. Its proof is kept for the files it was
 * made from and the hour, since a scope with no open hour is followed over a year, and the list that draws it loads
 * often.
 */
export function makeAppliesReader({ triggersPath, readEnv, readNow = async () => null, endpoints = null, overlay = null, builtinModel = catalogModel, fs = nodeFs, now, prove = neverOf }) {
  const envOf = () => {
    try { const read = readEnv(APPLIES_ENV_KEYS); return read.unread?.length > 0 || (read.hazardLine ?? null) !== null ? null : read.env; } catch { return null; }
  };
  const factsOf = (snapshot) => appliesFacts({ triggersPath, snapshot, env: envOf(), endpoints, overlay, builtinModel, fs, now: now() });
  let kept = { key: null, proof: null };
  return {
    async of(index, snapshot, { role, event = null, place = null, branch } = {}) {
      const facts = factsOf(snapshot);
      const needs = appliesNeeds(facts, { index, event, place });
      return appliesForRole(await appliesTo(facts, { index, event, place, branch, reads: await Promise.resolve().then(() => readNow(needs)).catch(() => null) }), role);
    },
    never(snapshot, role) {
      const facts = factsOf(snapshot);
      const { snapshot: _snapshot, builtinModel: _catalog, overlay: _overlay, env: _env, now: at, ...files } = facts;
      const key = createHash("sha256").update(JSON.stringify([files, facts.snapshot?.subscriptionAuth ?? null, Math.floor(at / 3_600_000)])).digest("hex");
      if (kept.key !== key) kept = { key, proof: prove(facts) };
      return neverForRole(kept.proof, role, { nameOf: (index) => automationName(facts.triggers?.[index], index, () => null) });
    },
  };
}
