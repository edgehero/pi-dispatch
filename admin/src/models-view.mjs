import { planProvidersOf, readSubscriptionAuthView, subscriptionAuthForAgent, subscriptionAuthView } from "./subscription-auth-view.mjs";
import { isPlanName, providerPlanOrKey } from "./pool-cost-words.mjs";
/** Models is a read-only observation of reviewed policy and bounded retained evidence, never an admission decision. */
import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { overlayHasExtensions } from "@edgehero/pi-dispatch/host-loads";
import { packagesNeedPi } from "@edgehero/pi-dispatch/sign-in-packages";
import { DEFAULT_MODEL, DEFAULT_PROVIDER, allowedModelsFrom } from "@edgehero/pi-dispatch/config";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { parseProjects } from "@edgehero/pi-dispatch/projects";
import { parseScopedLimits } from "@edgehero/pi-dispatch/scoped-limits";
import { readTrials, triedAgents } from "@edgehero/pi-dispatch/agent-trial-record";
import { AGENT_NOT_ALLOWED, MODEL_AGENT_NAMES, agentLabel, agentShut, linesOf, openPool } from "@edgehero/pi-dispatch/model-agents";
import { allowedFor, lackedWords, lacksOf, placesOf, reviewAsks } from "./agent-places.mjs";
import { isModelPoolName } from "@edgehero/pi-dispatch/model-pools";
import { reviewOfEntry } from "@edgehero/pi-dispatch/review-stage";
import { namedPoolOf, splitModelEntry, modelIdProblem, providerIdProblem, modelSelectionProblem, modelSelectionShares, modelSelectionWeight } from "@edgehero/pi-dispatch/model-ref";
import { SKILL_NAME_RE } from "@edgehero/pi-dispatch/flow-gate";
import { MODEL_ROLE_RE } from "@edgehero/pi-dispatch/model-roles";
import { failoverModelStatus } from "@edgehero/pi-dispatch/model-status";
import { readOverlayModels } from "@edgehero/pi-dispatch/model-endpoints";
import { resolveConfiguredModelRuns, cooldownModelRefs, RADIUS_COST_CAP_LABEL, RADIUS_COST_CAP_FIX } from "@edgehero/pi-dispatch/model-observation";
import { readModelCooldowns } from "@edgehero/pi-dispatch/model-cooldowns";
import { LOGIN_ID_RE } from "@edgehero/pi-dispatch/login-choice";
import { LOGIN_GROUP_UNKNOWN, LOGIN_NOT_ALLOWED } from "@edgehero/pi-dispatch/login-limits";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { modelProposalOf } from "@edgehero/pi-dispatch/model-proposal-protocol";
import { CANNOT_RUN_STATES, keyReadOf, lastRunOn, lastRunsOf, paidResultOf, poolCheckLine, poolRowDigest, POOL_CHECK_STATES } from "@edgehero/pi-dispatch/model-pool-checks";
import { limitRefusal } from "@edgehero/pi-dispatch/canary-instructions";
import { apiKeyVariable, declaredKeyName } from "@edgehero/pi-dispatch/provider-key";
import { providerKeyNames } from "@edgehero/pi-dispatch/provider-key-names";
import { MODEL_WHY, providerFailureOf } from "@edgehero/pi-dispatch/model-failover-protocol";
import { effectiveCostCapMicros, formatMicros } from "@edgehero/pi-dispatch/money";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { attributeRunsToTriggers, readModelDelivery, readSettingsView, readStagedPackages, readTriggers } from "./read-model.mjs";
import { creditOfDraw, groupsRead, loginsOfWork, mayCall, onlyPlanPays, payersOfWork, paysOf, planPaysOf, workRefused } from "./login-reach.mjs";
import { COMPARISON_DAYS, compareModels, comparisonForAgent } from "./model-comparison.mjs";
import { agentReach, modelAgentsDigest } from "./model-agent-reach.mjs";
import { modelPoolDigest, triggerEntryDigest } from "./trigger-edit-core.mjs";
import { dollarWindowSpecs } from "./dollar-windows.mjs";
import { doctorStale } from "./doctor-view.mjs";
import { meteredRunMicros, recordCreditMicros } from "./costs.mjs";
import { newerSkippedSentence, readableRecords } from "./newer-release.mjs";
import { FILE_WORDS, fileCaseOfError, fileCaseOfView } from "./file-case.mjs";
import { mirrorStateOf } from "./mirror-words.mjs";
import { waitingMarksFloor, waitingMarksOf } from "./waiting-marks.mjs";
import { hrefOf } from "./console/addresses.mjs";

/** The waits the Models page lists beside cooldowns, issue #1008's quota reserve among them. */
const MODEL_WAIT_REASONS = Object.freeze(["model-cooldown", "model-window", "subscription-quota", "subscription-reserve", "agent-limit"]);
/** Why no login may pay (issue #1844), by the worker's own two reasons: a group that nobody has is mended in the group, and a login that is not allowed in what the work may use. `own` that the model is of that provider itself. */
const shutStop = (provider, reason, own = true) => (reason === LOGIN_GROUP_UNKNOWN ? { code: LOGIN_GROUP_UNKNOWN, text: `Its jobs are refused: there is no such group of ${subscriptionRoute(provider).name} logins` }
  : { code: LOGIN_NOT_ALLOWED, text: own ? "No login may pay for it" : `Its jobs are refused: no ${subscriptionRoute(provider).name} login may pay` });

export const MODELS_LIMITS = Object.freeze({ fileBytes: 1024 * 1024, records: 1000, days: 30, hosts: 64, proposals: 256, waits: 200, canarySources: 64, timeoutMs: 2500 });
const DAY = 86400_000;
const sha = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const runId = value => typeof value === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(value) ? value : null;
const safeId = value => typeof value === "string" && /^[A-Za-z0-9._:@/-]{1,200}$/.test(value) ? value : null;
const finite = value => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const integer = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const atOf = record => Date.parse(record?.endedAt ?? record?.startedAt ?? "");
const roleValid = role => typeof role === "string" && MODEL_ROLE_RE.test(role) && !["inherit", "constructor", "prototype"].includes(role);
const fields = (source, keys) => Object.fromEntries(keys.filter(key => source?.[key] !== undefined).map(key => [key, source[key]]));

/** Whether an automation, or its review, has a limit of its own, No limit included: what a pool of plans and keys together needs (issue #1683). */
export const hasOwnLimit = (cap) => { if (isNoLimit(cap)) return true; try { return effectiveCostCapMicros(cap ?? undefined, null) > 0; } catch { return false; } };

/** The same authored inputs as doctor's model runs: prompt text and secret references never leave this projection. */
export function collectModelPolicies({ entries = [], modelRoles = {}, modelPools = {}, projects = [], deployment = {}, envList = null, resolveFolder } = {}) {
  const runs = entries.flatMap((entry, index) => {
    const run = entry?.run;
    if (!run || typeof run !== "object") return [];
    return [{ sourceIndex: index, index, label: `trigger ${index + 1}`, authoredProvider: run.provider,
      ...fields(run, ["kind", "folder", "repository", "provider", "model", "models", "fallbackModels", "auxiliaryModels", "modelSelection", "maxCostUsd", "flow"]),
      ...(reviewOfEntry(entry) === undefined ? {} : { review: reviewOfEntry(entry) }),
    }];
  });
  const out = resolveConfiguredModelRuns({ runs, modelRoles, modelPools, projects, deployment, envList, conservativeLocal: true, ...(resolveFolder ? { resolveFolder } : {}) });
  return { ...out, runs: out.runs.map(run => ({ ...run, ...(run.modelSelection ? {} : { provider: run.provider ?? deployment.provider, model: run.model ?? deployment.model }), project: run.project ?? null })) };
}

function metricRows(records) {
  const costs = records.map(record => finite(record?.cost)).filter(value => value !== null);
  const turns = records.map(record => integer(record?.turns)).filter(value => value !== null);
  const tokens = records.map(record => integer(record?.tokens)).filter(value => value !== null);
  const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  return { runs: records.length, completed: records.filter(record => record?.outcome === "completed").length,
    costPerRun: mean(costs), averageTurns: mean(turns), averageTokens: mean(tokens), knownCosts: costs.length, knownTurns: turns.length, knownTokens: tokens.length };
}
function comparisonRecord(record) {
  if (!record) return null;
  const ref = typeof record.provider === "string" && typeof record.model === "string" ? `${record.provider}/${record.model}` : null;
  // A recorded numeric lower bound is not an exact comparison price. Share every floor and meter rule with Spend.
  // One that a plan's included credit paid for (#1606) has no price to compare: it was billed nothing, which is not what it cost.
  const costMicros = finite(record.tokens?.cost) === null || recordCreditMicros(record) !== null ? null : meteredRunMicros(record);
  return { model: splitModelEntry(ref) ? ref : null, outcome: ["completed", "policy", "failed", "error"].includes(record.outcome) ? record.outcome : "unknown",
    cost: costMicros === null ? null : costMicros / 1_000_000, turns: integer(record.turns), tokens: integer(record.tokens?.total) };
}

/** Missing meters keep their own denominators. A completed replay describes execution, never quality. */
export function canaryComparisonLines(sample) {
  const line = (name, metrics) => `${name}: ${metrics?.completed ?? 0}/${metrics?.runs ?? 0} completed; cost per metered run ${finite(metrics?.costPerRun) === null ? "unknown" : `$${metrics.costPerRun.toFixed(6)}`} (${metrics?.knownCosts ?? 0} metered); average turns ${finite(metrics?.averageTurns) === null ? "unknown" : metrics.averageTurns.toFixed(1)} (${metrics?.knownTurns ?? 0} known); average tokens ${finite(metrics?.averageTokens) === null ? "unknown" : Math.round(metrics.averageTokens)} (${metrics?.knownTokens ?? 0} known).`;
  return [line("Candidate", sample?.candidateStats ?? sample?.candidate), line("Sources", sample?.sourceStats), "These are retained comparisons grouped by role, candidate and flow, not a reconstructed experiment or a quality score."];
}

function canariesOf(records, roles, deployment, now, sourceRecords = []) {
  // A newer release's source record is no comparison (issue #761): its cost and turns are past the stable core.
  sourceRecords = readableRecords(sourceRecords).records;
  const index = new Map([...records, ...sourceRecords].map(record => [record.jobId, record]));
  const groups = new Map();
  for (const record of records) {
    const canary = record.canary;
    // A replay a full limit refused was never tried (issue #1650): counted, it would read as a run the candidate did not complete.
    if (!canary || limitRefusal(record) || !runId(record.jobId) || !runId(canary.sourceJobId) || !roleValid(canary.role) || !splitModelEntry(canary.candidate) || typeof record.flow !== "string" || !SKILL_NAME_RE.test(record.flow) || atOf(record) < now - MODELS_LIMITS.days * DAY || atOf(record) > now) continue;
    const tuple = [canary.role, canary.candidate, record.flow];
    const key = JSON.stringify(tuple);
    if (!groups.has(key)) groups.set(key, { id: sha(tuple).slice(0, 16), role: canary.role, candidate: canary.candidate, flow: record.flow, rows: [] });
    const original = index.get(canary.sourceJobId);
    const source = original && !original.canary && original.flow === record.flow && original.modelRole === canary.role && atOf(original) <= atOf(record) ? comparisonRecord(original) : null;
    groups.get(key).rows.push({ jobId: record.jobId, sourceJobId: canary.sourceJobId, candidate: comparisonRecord(record), source });
  }
  return [...groups.values()].map(group => {
    group.rows.sort((a, b) => a.jobId.localeCompare(b.jobId));
    const candidateStats = metricRows(group.rows.map(row => row.candidate));
    const sources = group.rows.flatMap(row => row.source ? [row.source] : []);
    const sourceStats = metricRows(sources);
    const partial = sources.length !== group.rows.length || [candidateStats, sourceStats].some(metrics => [metrics.knownCosts, metrics.knownTurns, metrics.knownTokens].some(count => count < metrics.runs));
    let suggestedCapUsd = null;
    try { const cap = effectiveCostCapMicros(undefined, deployment.maxCostUsd); if (Number.isSafeInteger(cap) && cap > 0 && Number.isSafeInteger(cap * Math.min(10, group.rows.length))) suggestedCapUsd = formatMicros(cap * Math.min(10, group.rows.length)); } catch { /* A copyable command needs the operator to choose a valid cap. */ }
    const sample = { ...group, count: group.rows.length, candidateStats, sourceStats, partial,
      scopes: roles.filter(row => row.role === group.role).map(row => row.scope), suggestedCapUsd,
      whatIf: `${hrefOf("insights-breakdown")}?whatif=${encodeURIComponent(group.candidate)}&flow=${encodeURIComponent(group.flow)}` };
    return { ...sample, digest: sha({ role: sample.role, candidate: sample.candidate, flow: sample.flow, rows: sample.rows, candidateStats, sourceStats, partial }) };
  });
}

function modelWindows(ref, windows) {
  return windows.filter(window => window.ledger === "model" && typeof window.name === "string" && window.name.toLowerCase() === ref.toLowerCase()).map(window => ({ scope: `model:${window.name}`, window: window.window, capMicros: integer(window.capMicros), spentMicros: integer(window.counterMicros ?? window.spentMicros), unavailable: integer(window.counterMicros ?? window.spentMicros) === null }));
}
function nextOf(model, fallbacks, cooldowns, status, cooldownsUnknown, policyUnknown = false) {
  if (policyUnknown) return { kind: "unknown", model: null, reason: "model-policy-unavailable" };
  if (fallbacks.length === 0) return { kind: "direct", model, reason: null };
  if (cooldownsUnknown) return { kind: "unknown", model: null, reason: "cooldowns-unavailable" };
  const candidates = [model, ...fallbacks].filter(ref => status(ref).priced);
  const next = candidates.find(ref => !cooldowns.some(row => row.ref === ref));
  return next ? { kind: "candidate", model: next, reason: "pickup-checks-remain" } : { kind: candidates.length ? "waiting" : "unknown", model: null, reason: candidates.length ? "model-cooldown" : "model-failover-no-candidate" };
}

/** A pickup refusal does not erase the physical models named by the reviewed trigger. */
function authoredRefs(entry, deployment, envList) {
  const run = entry?.run;
  if (!run || typeof run !== "object") return [];
  const chosen = run.model ?? deployment.model;
  const primary = !run.modelSelection && typeof chosen === "string" && !chosen.startsWith("role:") ? `${run.provider ?? deployment.provider}/${chosen}` : null;
  const allowed = run.models ?? envList;
  return [primary, ...(run.modelSelection?.candidates ?? []), ...(Array.isArray(allowed) ? allowed : []), ...(Array.isArray(run.fallbackModels) ? run.fallbackModels : [])].filter(ref => splitModelEntry(ref));
}

/** Caller-supplied clock and I/O facts. No policy oracle here can authorize a run. */
export function modelsViewOf({ entries = [], modelRoles = {}, modelPools = {}, modelAgents = {}, trials = null, packages = false, projects = [], deployment = {}, envList = null, forwardEnv = [], overlay = null, overlayUnknown = false, configUnknown = false, configProblem = null, cooldowns = [], subscriptionAuth = null, records = [], sourceRecords = [], snapshot, windows = [], coverage = {}, now, status: statusFn = failoverModelStatus, resolveFolder } = {}) {
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("modelsViewOf requires the caller's clock");
  const statuses = new Map();
  const status = ref => {
    if (!statuses.has(ref)) statuses.set(ref, overlayUnknown ? { known: null, priced: null, reason: "catalog-unavailable", api: null } : statusFn(ref, { models: overlay }));
    return statuses.get(ref);
  };
  const facts = collectModelPolicies({ entries, modelRoles, modelPools, projects, deployment, envList, ...(resolveFolder ? { resolveFolder } : {}) });
  const banners = facts.checks.map(check => ({ kind: "role-conflict", reason: check.reason, index: check.sourceIndex, project: check.project, ...(check.projectUnknown === true ? { projectUnknown: true } : {}), label: check.label, fix: check.fix }));
  if (configUnknown) banners.unshift({ kind: "configuration-unavailable", reason: "model-roles-invalid", label: configProblem ? `The ${configProblem.file} ${configProblem.word}, so the model policy is not known. Roles and routing are unknown.` : "The model policy could not be read and validated. Roles and routing are unknown.", fix: "Check the triggers, projects and settings files before editing a role." });
  if (overlayUnknown) banners.push({ kind: "catalog-unavailable", reason: "model-unknown", label: "The model catalog overlay could not be read. Price status is unknown.", fix: "Check models.json in the global pi overlay; no default routing is assumed." });
  const observedCooldowns = Array.isArray(cooldowns) ? cooldowns.filter(row => splitModelEntry(row?.ref) && ["rate-limited", "quota-exhausted", "overloaded"].includes(row.kind) && integer(row.until) !== null && row.until > now && row.until <= 253402300799999).map(row => ({ ref: row.ref, kind: row.kind, until: row.until, ...(typeof row.login === "string" && LOGIN_ID_RE.test(row.login) && { login: row.login }) })) : [];
  // Issue #1605: a cooldown belongs to its payer. A model is called cooling down here where the payer of work that chose no login is: a
  // provider's default on any host, else the API key. A subscription status nobody could read leaves every one of them standing.
  const connections = subscriptionAuth?.state === "ready" && Array.isArray(subscriptionAuth.connections) ? subscriptionAuth.connections.filter(row => row.active === true) : null;
  const generalCooldowns = connections === null ? observedCooldowns : observedCooldowns.filter(row => { const defaults = connections.filter(one => one.provider === splitModelEntry(row.ref).provider); return row.login === undefined ? defaults.length === 0 : defaults.some(one => one.id === row.login); });
  if (cooldowns === null) banners.push({ kind: "cooldowns-unavailable", reason: "model-cooldown", label: "Model cooldowns could not be read. Current failover routing is unknown.", fix: "Check Valkey and reload; no model was selected." });
  const scopes = Object.keys(modelRoles).sort((a, b) => a === "default" ? -1 : b === "default" ? 1 : a.localeCompare(b));
  const roles = scopes.flatMap(scope => Object.entries(modelRoles[scope]).map(([role, entry]) => {
    // Issue #1193: a role of candidates shows its first as its model, and every candidate in order beside it.
    const candidates = typeof entry !== "string" && Array.isArray(entry.candidates) ? entry.candidates : [];
    const model = typeof entry === "string" ? entry : entry.model ?? candidates[0];
    const refs = typeof entry === "string" ? [] : entry.fallbackModels ?? [];
    const triggers = facts.runs.filter(run => run.modelRole === role && run.roleScope === scope).map(run => ({ index: run.sourceIndex, number: run.sourceIndex + 1, flow: typeof run.flow === "string" ? run.flow : null, project: run.project, projectUnknown: run.projectUnknown === true, scope,
      fallbackModels: [...(run.fallbackModels ?? [])], model: `${run.provider}/${run.model}` }));
    const fallbackGroups = [...new Set(triggers.map(trigger => JSON.stringify(trigger.fallbackModels)))].map(key => {
      const group = triggers.filter(trigger => JSON.stringify(trigger.fallbackModels) === key);
      return { triggers: group, fallbackModels: JSON.parse(key), next: nextOf(model, JSON.parse(key), generalCooldowns, status, cooldowns === null, overlayUnknown || configUnknown) };
    });
    return { scope, role, model, fallbackGroups, candidates: candidates.map(ref => ({ ref, known: status(ref).known, priced: status(ref).priced })), fallbackModels: refs.map(ref => ({ ref, known: status(ref).known, priced: status(ref).priced, skipped: status(ref).priced === false })),
      triggers, next: nextOf(model, refs, generalCooldowns, status, cooldowns === null, overlayUnknown || configUnknown) };
  }));
  const resolvedRefs = new Set(roles.flatMap(row => [row.model, ...row.candidates.map(item => item.ref), ...row.fallbackModels.map(item => item.ref)]));
  // A pool's run has no one model, so it adds its candidates and its list alone.
  const mainOf = run => run.modelSelection ? [] : [`${run.provider}/${run.model}`];
  for (const run of facts.runs) for (const ref of [...mainOf(run), ...(run.models ?? []), ...(run.fallbackModels ?? []), ...(run.modelSelection?.candidates ?? [])]) if (splitModelEntry(ref)) resolvedRefs.add(ref);
  // A shared pool nothing draws from yet is on the page too, so its models have their state.
  for (const scope of Object.values(modelPools)) for (const pool of Object.values(scope)) for (const ref of pool.candidates) resolvedRefs.add(ref);
  const namedRefs = new Set(resolvedRefs);
  for (const entry of entries) for (const ref of authoredRefs(entry, deployment, envList)) namedRefs.add(ref);
  const refusedRows = new Set(facts.checks.map(check => check.sourceIndex));
  const refusedRefs = new Set(entries.flatMap((entry, index) => refusedRows.has(index) ? authoredRefs(entry, deployment, envList) : []));
  const radius = new Set();
  for (const run of facts.runs) {
    let cap = null; try { cap = effectiveCostCapMicros(run.maxCostUsd, deployment.maxCostUsd); } catch { /* Config warning already names invalid settings. */ }
    if (cap === null) continue;
    for (const ref of [...mainOf(run), ...(run.models ?? []), ...(run.modelSelection?.candidates ?? [])]) if (status(ref).api === "pi-messages") radius.add(ref);
  }
  for (const entry of entries) {
    let cap = null; try { cap = effectiveCostCapMicros(entry?.run?.maxCostUsd, deployment.maxCostUsd); } catch {}
    if (cap !== null) for (const ref of authoredRefs(entry, deployment, envList)) if (status(ref).api === "pi-messages") radius.add(ref);
  }
  let roleCap = null; try { roleCap = effectiveCostCapMicros(undefined, deployment.maxCostUsd); } catch {}
  if (roleCap !== null) for (const role of roles) for (const ref of [role.model, ...role.fallbackModels.map(item => item.ref)]) if (status(ref).api === "pi-messages") radius.add(ref);
  if (radius.size) banners.unshift({ kind: "radius-cost-cap", reason: "cost-cap", label: `${RADIUS_COST_CAP_LABEL}: ${[...radius].join(", ")}`, fix: RADIUS_COST_CAP_FIX });
  const stateFor = (ref, cooling) => {
    const price = status(ref), rows = modelWindows(ref, windows);
    return configUnknown || overlayUnknown || cooldowns === null || rows.some(window => window.unavailable) ? "unknown" : refusedRefs.has(ref) && !resolvedRefs.has(ref) ? "policy-refused" : cooling ? "cooling-down" : price.priced === null ? "unknown" : !price.known ? "unknown-model" : !price.priced ? "unpriced" : rows.some(window => window.spentMicros >= window.capMicros) ? "window-full" : "available";
  };
  /** A model's state but for the cooldown of work that chose no login, for an automation with one of its own. */
  const stateWithout = ref => stateFor(ref, false);
  const models = [...namedRefs].map(ref => {
    const parsed = splitModelEntry(ref), price = status(ref), modelWindowsRows = modelWindows(ref, windows);
    return { ref, provider: parsed.provider, model: parsed.model, known: price.known, priced: price.priced, reason: price.reason,
      windows: modelWindowsRows, state: stateFor(ref, generalCooldowns.some(row => row.ref === ref)) };
  });
  // Issue #996: a weighted pool says so, and each of its candidates carries its share of the whole pool in whole percent (the doctor's
  // rule); a pool without weights keeps exactly its keys.
  const hostRows = (snapshot?.doctor?.hosts ?? []).slice(0, MODELS_LIMITS.hosts);
  // Issue #1108: each host's free key reads (`models.key-read`), for each pool candidate's check line, with the host, when
  // it read and whether that record is stale by its own doctor interval.
  const keyReads = keyReadsOf(snapshot);
  // The newest paid check of each row's candidate (its record's `modelPoolCheck`), for the row as it is now: a result of
  // a row that changed since says nothing of this one.
  const paidChecks = newestPaidChecks(Array.isArray(records) ? records : [], now);
  // Issue #1746: the newest run of each model is its check, and costs nothing. A run on a key is none of a plan, nor the other way round.
  const lastRuns = lastRunsOf(readableRecords(Array.isArray(records) ? records : []).records, { now });
  const poolCheckOf = (entry, ref, index, authored = entry) => poolCheck({ entry, ref, deployment, forwardEnv, keyReads, ran: lastRunOn(lastRuns, ref, payersOf(entry, splitModelEntry(ref).provider)), paid: paidChecks.get(`${index}\n${ref}\n${poolRowDigest(authored)}`) ?? null });
  // Issue #1457: subscription connections as published on hosts, so each pool candidate knows its plan or key and
  // whether its plan stops it now (needs signing in again, window exhausted, reserve reached), and today's UTC draws.
  const subAuth = snapshot?.subscriptionAuth ? subscriptionAuthView(snapshot.subscriptionAuth, { now }) : null;
  const groupsUnread = snapshot?.triggers?.loginGroupsUnread === true;
  const rawConnections = Array.isArray(snapshot?.subscriptionAuth?.connections) ? snapshot.subscriptionAuth.connections : [];
  // Issue #1605: by the logins the automation's own jobs run on, which need not be a provider's default.
  const loginsFor = (entry, provider) => (subAuth === null || !SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) ? null : loginsOfWork({ status: snapshot.subscriptionAuth, on: entry.on, run: entry.run, projects: configUnknown ? null : projects, deployment, groups: groupsRead(snapshot.triggers) }, provider));
  // Whose runs speak for a candidate: the logins its automation's jobs run on, its key where there is none, and any where the logins were not read.
  const payersOf = (entry, provider) => { if (!SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) return []; const work = loginsFor(entry, provider); return work === null || (work.unsure && work.logins.length === 0) ? null : [...work.logins.map((at) => at.id), ...work.lost]; };
  const todayUtcStart = now - (now % DAY);
  const { records: historyRecords, newerSkipped } = readableRecords(Array.isArray(records) ? records : []);
  const ordered = historyRecords.filter(record => runId(record?.jobId) && Number.isFinite(atOf(record)) && atOf(record) <= now).sort((a, b) => atOf(b) - atOf(a));
  const dedup = new Map(); for (const record of ordered) if (!dedup.has(record.jobId)) dedup.set(record.jobId, record);
  const retained = [...dedup.values()].slice(0, MODELS_LIMITS.records);
  const coolingOf = (ref, login) => { const row = observedCooldowns.find((one) => one.ref === ref && one.login === login); return row === undefined ? null : { code: "cooling-down", text: "Cooling down", until: row.until }; };
  const candidateBlockerOf = (ref, state, check, entry, work, capMicros, stays = false) => {
    const marked = entry.run.quotaReserve === true;
    // Whose cooldown counts is the payer's: a login's own, else the key's. Where no login was read, any of the model's stands.
    if (work === null && state === "cooling-down") return { code: "cooling-down", text: "Cooling down", until: observedCooldowns.find((row) => row.ref === ref)?.until ?? null };
    const cooling = work === null ? [] : work.logins.length === 0 ? [coolingOf(ref)] : work.logins.map((at) => coolingOf(ref, at.id));
    if (cooling.length > 0 && cooling.every((row) => row !== null)) return cooling.reduce((first, row) => (row.until < first.until ? row : first));
    if (state === "window-full") return { code: "window-full", text: "Dollar window full" };
    if (state === "policy-refused") return { code: "policy-refused", text: "Trigger policy refused" };
    if (state === "unknown-model") return { code: "unknown-model", text: "Unknown model" };
    if (CANNOT_RUN_STATES.includes(check?.state)) return { code: check.state, text: check.text };
    if (work === null) return null;
    // The login its automation chose is on no machine: its jobs are refused, and no other login or key takes its place.
    if (work.logins.length === 0 && work.lost.length > 0) return work.unsure ? null : { code: "login-missing", text: "Its login is on no machine" };
    // Held to logins that leave it none, of a pool whose other work goes on (issue #1778): no key pays. Where the groups could not be read nobody knows that, and the row says so (`payerUnread`, or `loginUnread` where a plan is all that can pay).
    if (work.logins.length === 0) return work.shut && !groupsUnread ? shutStop(splitModelEntry(ref).provider, work.refused[0]?.reason) : null;
    // Each machine signs in for itself, and a list goes on with the next: a model is stopped only where none of its logins can use it.
    const { provider } = splitModelEntry(ref);
    const plans = work.logins.map((at) => {
      const mine = (conn) => conn?.provider === provider && conn.id === at.id && conn.ownerHost === at.host;
      // The published reading itself: the view leaves out which window is one model's own.
      const conn = subAuth.connections.find(mine), quota = rawConnections.find(mine)?.quota ?? conn?.quota;
      const plan = planPaysOf(conn && { ...conn, quota }, { now, marked, next: at.next, modelRef: ref });
      // This model's own end: another limit of the login may last longer, and is for other models (issue #1751).
      const stop = plan.stop ?? coolingOf(ref, at.id), planUntil = Number.isSafeInteger(plan.stop?.until) ? plan.stop.until : null;
      // Issue #1606: a login whose plan is full keeps its model in the draw while its credit could pay for the run.
      const credit = stop?.code !== "plan-window-full" ? null : creditOfDraw({ status: snapshot.subscriptionAuth, run: entry.run, deployment, at, provider, ref, capMicros, priced: status(ref).priced === true });
      return { next: at.next, plan: { ...plan, stop }, credit: credit?.ok === true, planUntil, stop: stop === null ? null : { ...stop, at, ...(credit === null ? {} : credit.ok ? { onCredit: true } : credit.unsaid ? { creditUnsaid: credit.unsaid } : credit.why === "none" ? {} : { creditWhy: credit.why, ...(Number.isSafeInteger(credit.until) ? { creditUntil: credit.until } : {}) }) }, at };
    });
    // In the worker's own order (`paysOf`): each login's plan and then its credit, and paid extra usage of its own login last.
    // A job whose own login can take another model of its pool stays there, so for this one no next login is asked (login-next.mjs).
    const paid = paysOf(stays ? plans.filter((one) => !one.next) : plans);
    if (paid !== null) return paid.pays === "credit" ? { onCredit: paid.at.at, planUntil: paid.at.stop.until ?? null } : paid.pays === "extra-usage" ? { onExtraUsage: paid.at.at, upToMicros: paid.upTo, planUntil: paid.at.planUntil } : null;
    // It is free again when the first machine's plan is, which nobody knows where one of them says no time.
    const stops = plans.filter((one) => !stays || !one.next).map((one) => one.stop).filter((stop) => stop !== null);
    return { ...stops[0], until: stops.every((stop) => Number.isSafeInteger(stop.until)) ? Math.min(...stops.map((stop) => stop.until)) : null };
  };
  // Issue #1843: where a job of another agent can start, by the machines' own word, and what is a need of every automation here.
  const places = placesOf(snapshot), capped = () => { try { return effectiveCostCapMicros(undefined, deployment.maxCostUsd) !== null; } catch { return true; /* the settings banner names it */ } };
  /**
   * One pool as the jobs of one automation meet it. `entry` holds the models themselves; `drawn` says whose draws of today count, and `more`
   * what the row says beside them: for a shared pool (issue #1683) its name, its scope and the part of the automation that draws.
   */
  const poolRowOf = ({ entry, index, authored = entry, more = {}, drawn = null }) => {
    const sel = entry.run.modelSelection;
    const shares = sel.weights === undefined && sel.agents === undefined ? null : new Map(modelSelectionShares(sel).map(row => [row.ref, row.share]));
    const refs = sel.candidates.filter(ref => splitModelEntry(ref)).slice(0, 16);
    let capMicros = null; try { capMicros = effectiveCostCapMicros(entry.run.maxCostUsd, deployment.maxCostUsd); } catch { /* the settings banner names it */ }
    // Issue #1778: the lines of the draw whose agent takes jobs. A model with none left is out of it, whatever else could run it.
    const job = authored.run ?? {}, asks = more.part === "review" ? reviewAsks(job, entry.run.maxCostUsd) : job, needs = { capped: capped(), packages }, allowed = drawn !== null && index === -1 ? places.allowed : allowedFor(places, asks, needs), opened = openPool(sel, { job, choice: modelAgents, allowed });
    const agentsOf = ref => linesOf(sel, ref, { job, choice: modelAgents }).map(line => ({ agent: line.agent, weight: line.weight, open: !agentShut(line.agent, allowed) }));
    const shutWords = agent => places.allowed(agent) ? `${agentLabel(agent)} can't ${lackedWords(lacksOf(agent, asks, needs))}, which it needs` : `No machine can run a job with ${agentLabel(agent)} now`;
    // Issue #1844: one provider that is left without a login refuses the whole job, before a model of it is drawn. So it stops each of them.
    const refused = subAuth === null || configUnknown || groupsUnread ? null : workRefused({ on: entry.on, run: entry.run, projects, groups: snapshot.triggers?.loginGroups ?? {} });
    const refusedStop = ref => refused === null ? null : shutStop(refused.provider, refused.reason, splitModelEntry(ref).provider === refused.provider);
    // The providers whose own login has room, by its plan or its credit, for one at least of the pool's models that its agent may run.
    const stays = new Set(refs.filter(ref => !opened.shut.includes(ref)).flatMap(ref => {
      const { provider } = splitModelEntry(ref), work = loginsFor(entry, provider), own = work === null ? [] : work.logins.filter(at => !at.next);
      if (own.length === 0 || own.length === work.logins.length) return [];
      const alone = candidateBlockerOf(ref, "available", null, entry, { ...work, logins: own }, capMicros);
      return alone === null || alone.onCredit ? [provider] : [];
    }));
    const drawable = refs.map(ref => {
      const parsed = splitModelEntry(ref);
      const work = loginsFor(entry, parsed.provider);
      const general = models.find(model => model.ref === ref)?.state ?? "unknown";
      const check = poolCheckOf(entry, ref, index, authored);
      const lines = agentsOf(ref), stop = opened.shut.includes(ref) ? { code: AGENT_NOT_ALLOWED, text: lines.length === 0 ? "This pool has no share of it with pi" : shutWords(lines[0].agent) } : refusedStop(ref) ?? candidateBlockerOf(ref, work !== null && general === "cooling-down" ? stateWithout(ref) : general, check, entry, work, capMicros, stays.has(parsed.provider));
      const { onCredit = null, onExtraUsage = null, upToMicros = null, planUntil = null } = stop ?? {}, blocker = onCredit === null && onExtraUsage === null ? stop : null;
      const state = work === null ? general : blocker?.code === "cooling-down" ? "cooling-down" : general === "cooling-down" ? stateWithout(ref) : general;
      const planOrKey = providerPlanOrKey(parsed.provider, { subscription: work !== null && (work.logins.length > 0 || work.lost.length > 0 || work.shut) });
      // A recovery goes on with the model its run drew, so it is no draw of its own.
      const drawsToday = retained.filter(r =>
        ["random", "random-subscription-limit"].includes(r.modelWhy) && typeof r.recoveryOf !== "string"
        && `${r.provider}/${r.model}` === ref
        && atOf(r) >= todayUtcStart
        && (drawn !== null ? drawn(r) : Number.isSafeInteger(r.triggerIndex) ? r.triggerIndex === index : !entry.run.flow || r.flow === entry.run.flow)
      ).length;
      return { ref, state, ...(sel.agents?.[ref] !== undefined || lines.some(line => line.agent !== "pi") ? { agents: lines } : {}), ...(shares ? { share: shares.get(ref) } : {}), check, planOrKey, blocker, drawsToday, ...(work !== null && work.logins.length > 0 ? { logins: work.logins } : {}), ...(work?.unsure ? { loginsUnsure: true } : {}), ...(groupsUnread && work?.shut === true && work.logins.length === 0 ? { [onlyPlanPays(parsed.provider) ? "loginUnread" : "payerUnread"]: true } : {}), ...(onCredit === null ? {} : { onCredit }), ...(onExtraUsage === null ? {} : { onExtraUsage, upToMicros }), ...(Number.isSafeInteger(planUntil) ? { planUntil } : {}) };
    });
    // Paid extra usage goes last (`pickPaidLast`, what-pays.mjs): a model that would start on it is not drawn while another one can be.
    const free = drawable.some(c => c.blocker === null && c.onExtraUsage === undefined);
    const prelim = drawable.map(c => {
      if (!free || c.onExtraUsage === undefined) return c;
      const { onExtraUsage, upToMicros: _upTo, ...rest } = c;
      return { ...rest, blocker: { code: "plan-window-full", text: "Plan window full", until: c.planUntil ?? null, at: onExtraUsage } };
    });
    const eligibleRefs = prelim.filter(c => c.blocker === null).map(c => c.ref);
    const liveShares = eligibleRefs.length > 0
      ? new Map(modelSelectionShares({
          strategy: "random",
          candidates: eligibleRefs,
          ...(opened.selection.weights !== undefined ? { weights: Object.fromEntries(eligibleRefs.map(r => [r, modelSelectionWeight(opened.selection, r)])) } : {}),
        }).map(row => [row.ref, row.share]))
      : new Map();
    return { index, number: index + 1, ...(typeof entry.run.flow === "string" ? { flow: entry.run.flow } : {}), ...(shares ? { weighted: true } : {}), ...more,
      // Issue #1361: what one run may cost, the weights as the file has them, and the row as this page read it, for the weights' form.
      ...(more.limited === undefined ? { limited: hasOwnLimit(entry.run.maxCostUsd) } : {}), capMicros, planCapUsd: ["string", "number"].includes(typeof entry.run.maxSubscriptionUsd) ? String(entry.run.maxSubscriptionUsd) : null, weights: sel.weights ?? null, ...(sel.agents === undefined ? {} : { agents: sel.agents }), pageDigest: triggerEntryDigest(authored),
      candidates: prelim.map(({ blocker, ...c }) => ({
        ...c,
        shareNow: blocker !== null ? 0 : (liveShares.get(c.ref) ?? 0),
        stoppedBy: blocker?.text ?? null, ...(blocker?.code === AGENT_NOT_ALLOWED ? { agentShut: true } : [LOGIN_NOT_ALLOWED, LOGIN_GROUP_UNKNOWN].includes(blocker?.code) ? { refused: true } : {}),
        stoppedCode: blocker?.code ?? null,
        ...(Number.isSafeInteger(blocker?.until) ? { stoppedUntil: blocker.until } : {}),
        ...(blocker?.at ? { stoppedOn: blocker.at } : {}),
        ...(blocker?.creditUnsaid ? { creditUnsaid: blocker.creditUnsaid } : {}),
        ...(blocker?.creditWhy ? { creditWhy: blocker.creditWhy, ...(blocker.creditUntil === undefined ? {} : { creditUntil: blocker.creditUntil }) } : {}),
      })),
    };
  };
  /**
   * What pays for each provider's models here, `{ provider: ["plan" | "key"] }`, null for one of which that is not known (issue #1844): asked of each automation that may call it, and of work that chose nothing where none
   * does. One that is off pays for nothing while another is on.
   */
  const runOf = run => { const { provider: _provider, model: _model, fallbackModels: _list, modelSelection: _pool, ...own } = entries[run.sourceIndex]?.run ?? {};
    return { ...own, models: run.models, ...(run.modelSelection ? { modelSelection: run.modelSelection } : { provider: run.provider, model: run.model, ...(run.fallbackModels ? { fallbackModels: run.fallbackModels } : {}) }) }; };
  const payersFor = provider => {
    if (subAuth === null || configUnknown || groupsUnread) return null;
    const calls = facts.runs.map(run => ({ on: entries[run.sourceIndex]?.on, run: runOf(run), off: entries[run.sourceIndex]?.off === true })).filter(({ run }) => mayCall(run, deployment, provider));
    const live = calls.filter(one => !one.off), asked = live.length > 0 ? live : calls.length > 0 ? calls : [{ on: {}, run: { kind: "github" } }];
    const said = asked.map(({ on, run }) => payersOfWork({ status: snapshot.subscriptionAuth, on, run, projects, deployment, groups: snapshot.triggers?.loginGroups ?? {}, hosts: snapshot.hostBudgets ?? null }, provider));
    return said.includes(null) ? null : ["plan", "key"].filter(one => said.some(row => row.includes(one)));
  };
  const payers = Object.fromEntries([...new Set(models.map(row => row.provider))].filter(provider => SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)).map(provider => [provider, payersFor(provider)]));
  const ownPool = entry => entry?.run?.modelSelection != null && modelSelectionProblem(entry.run.modelSelection) === null;
  const sharedDraws = facts.runs.filter(run => run.modelPool !== undefined);
  const sharedRow = run => {
    const authored = entries[run.sourceIndex], part = run.part ?? "work";
    const { provider: _provider, model: _model, fallbackModels: _list, ...own } = authored.run;
    // A review's record names no automation (merge-review.mjs), so its draws are told by the pool and the skill it reviews with.
    const entry = { ...authored, run: { ...own, models: run.models, modelSelection: run.modelSelection, maxCostUsd: run.maxCostUsd, ...(part === "review" ? { flow: reviewOfEntry(authored).flow } : {}) } };
    return poolRowOf({ entry, authored, index: run.sourceIndex, more: { shared: { name: run.modelPool.name, scope: run.modelPool.scope }, part, off: authored.off === true, limited: hasOwnLimit(run.maxCostUsd) },
      drawn: r => r.modelSelection?.pool === run.modelPool.name && (part === "review" ? r.purpose === "merge-review" && r.flow === entry.run.flow : r.purpose !== "merge-review" && (r.triggerIndex === run.sourceIndex || (!Number.isSafeInteger(r.triggerIndex) && r.flow === entry.run.flow))) });
  };
  const randomPools = entries.flatMap((entry, index) => [...(ownPool(entry) ? [poolRowOf({ entry, index })] : []), ...sharedDraws.filter(run => run.sourceIndex === index).map(sharedRow)]);
  // Issue #1683: every shared pool the file holds, used or not. Who draws now is what its automations meet where they all meet the same,
  // and where they do not, or none draws from it, what work that chose no login of its own meets.
  const seen = row => JSON.stringify(row.candidates.map(c => [c.ref, c.shareNow, c.agentShut === true ? AGENT_NOT_ALLOWED : c.stoppedBy, c.payerUnread === true, c.loginUnread === true]));
  // Issue #1778: an automation that is kept with pi draws what another agent's part leaves shut for the rest.
  const agentsOpen = row => JSON.stringify(row.candidates.map(c => [c.agentShut === true, (c.agents ?? []).filter(line => line.open).map(line => [line.agent, line.weight])]));
  const sharedPools = Object.entries(modelPools).flatMap(([scope, named]) => Object.entries(named).map(([name, pool]) => {
    const uses = randomPools.filter(row => row.shared?.name === name && row.shared.scope === scope);
    const plain = poolRowOf({ entry: { on: {}, run: { kind: "github", modelSelection: { strategy: "random", ...pool }, models: pool.candidates } }, index: -1, drawn: r => r.modelSelection?.pool === name && (scope === "default" || r.project === scope) });
    const one = uses.length > 0 && uses.every(row => seen(row) === seen(uses[0])) ? uses[0] : plain;
    return { name, scope, digest: modelPoolDigest(pool), weights: pool.weights ?? null, ...(pool.agents === undefined ? {} : { agents: pool.agents }), candidates: one.candidates.map((c, i) => ({ ...c, share: modelSelectionShares({ strategy: "random", ...pool }).find(row => row.ref === c.ref).share, drawsToday: plain.candidates[i].drawsToday })),
      ...(uses.some(row => seen(row) !== seen(uses[0])) ? { differs: uses.some(row => agentsOpen(row) !== agentsOpen(uses[0])) ? "agents" : "logins" } : {}), uses: uses.map(({ index, part, off, limited }) => ({ index, part, off, limited })) };
  }));
  // Issue #1778: each other agent that was tried or chosen, and whom it reaches. None of both adds nothing: while pi runs every model no page has a word more.
  const planned = snapshot?.subscriptionAuth ? planProvidersOf(snapshot.subscriptionAuth, { now }) : null, tried = triedAgents(trials ?? []), agentChoices = configUnknown ? [] : Object.entries(MODEL_AGENT_NAMES).flatMap(([provider, names]) => names.flatMap(name => {
    const row = tried[name], chosen = modelAgents[provider] ?? "pi", split = [...Object.values(modelPools).flatMap(named => Object.values(named)), ...entries.map(entry => entry?.run?.modelSelection)].some(pool => Object.keys(pool?.agents ?? {}).some(ref => ref.startsWith(`${provider}/`)));
    if (row === undefined || (row.trial === null && chosen === "pi" && !split)) return [];
    return [{ provider, agent: name, label: row.label, version: row.version, chosen, digest: modelAgentsDigest(modelAgents), tried: row.trial === null ? null : { at: row.trial.at, host: row.trial.host }, ...(trials === null ? { trialsUnread: true } : {}), stands: places.stands(name), ...(places.nowhere(name) ? { nowhere: true } : {}),
      reach: agentReach({ provider, agent: name, choice: modelAgents, places, entries, runs: facts.runs, capped: capped(), packages, planned }), if: agentReach({ provider, agent: name, choice: { ...modelAgents, [provider]: name }, places, entries, runs: facts.runs, capped: capped(), packages, planned }).map(one => ({ index: one.index, standing: one.standing, ...(one.ifPlanned ? { ifPlanned: true } : {}), ...(one.keyOnly ? { keyOnly: true } : {}), ...(one.noPi ? { noPi: true } : {}), ...(one.noneFor ? { noneFor: one.noneFor } : {}) })) }];
  }));
  // One banner per candidate that cannot run, naming every pool it sits in (the WorkModels card's).
  const cannotRun = new Map();
  for (const pool of randomPools) for (const candidate of pool.candidates) {
    if (!CANNOT_RUN_STATES.includes(candidate.check.state)) continue;
    const row = cannotRun.get(candidate.ref) ?? { kind: "pool-cannot-run", reason: candidate.check.state, ref: candidate.ref, text: candidate.check.text, index: pool.index, triggers: [] };
    row.triggers.push({ index: pool.index });
    cannotRun.set(candidate.ref, row);
  }
  banners.unshift(...cannotRun.values());
  const proposals = hostRows.flatMap(host => (host.checks ?? []).flatMap(check => {
    const proposal = modelProposalOf(check.proposal);
    if (!proposal) return [];
    return [{ ...proposal, id: check.id, host: host.name, at: integer(host.at), ageMs: integer(host.ageMs), stale: doctorStale(host), level: check.level,
      label: typeof check.label === "string" ? check.label : "Proposal details were omitted by the host's publication limit.", fix: typeof check.fix === "string" ? check.fix : null }];
  })).slice(0, MODELS_LIMITS.proposals);
  const recentFallbacks = retained.filter(record => MODEL_WHY.includes(record.modelWhy) && record.modelWhy.startsWith("fallback-") && atOf(record) >= now - MODELS_LIMITS.days * DAY).map(record => ({ jobId: record.jobId, ...fields(record, ["provider", "model", "modelRole", "modelWhy"]), providerFailure: providerFailureOf(record.providerFailure) })).slice(0, 20);
  const recentRandom = retained.filter(record => ["random", "random-subscription-limit"].includes(record.modelWhy) && atOf(record) >= now - MODELS_LIMITS.days * DAY).map(record => ({ jobId: record.jobId, ...fields(record, ["provider", "model", "modelWhy"]) })).slice(0, 20);
  const waiting = (snapshot?.waiting?.rows ?? []).filter(row => MODEL_WAIT_REASONS.includes(row.why ?? row.reason)).slice(0, MODELS_LIMITS.waits).map(row => ({ jobId: safeId(row.jobId), queue: safeId(row.queue), reason: row.why ?? row.reason, resetAt: integer(row.resetAt) })).filter(row => row.jobId);
  const notes = ["Comparisons and fallback history use at most 1,000 retained local and mirrored run records over 30 days. Missing remote or expired records are unknown.", "A candidate shown next has not reserved a dollar window or endpoint. Credentials, egress, windows and slots are checked again at pickup.", "Repository agents' role declarations are not readable from this page."];
  if (facts.runs.some(run => run.projectUnknown) || facts.checks.some(check => check.projectUnknown)) notes.push("A local folder could not be resolved on this console host. The possible project scopes are shown; the owning worker resolves its actual folder at pickup.");
  if (records === null) notes.push("Run records could not be read; comparison and fallback history are unknown.");
  if (newerSkipped > 0) notes.push(`${newerSkippedSentence(newerSkipped)}: comparisons and fallback history leave them out.`);
  if (!snapshot?.waiting || snapshot.waiting.unreachable) notes.push("Waiting jobs could not be read; an empty list is not proof that none wait.");
  if (!snapshot?.doctor || snapshot.doctor.unreachable || !hostRows.length) notes.push("No published doctor proposal evidence is available. Reload after doctor publishes on a host.");
  // Issue #962: which of the three lists a failed read left empty, so the page never draws "none" for it. Set only for a
  // snapshot the caller says could not be read (null) or whose own read of that list failed; a caller that gives no
  // snapshot at all (undefined: a comparison over records alone) asked for neither list.
  const waitingUnread = snapshot !== undefined && (snapshot === null || !snapshot.waiting || Boolean(snapshot.waiting.unreachable));
  // Issue #1037: the waiting read's own marks of a floor, for a read that answered: the list above is cut from its
  // rows, so over a read that was cut, that did not read a queue's list, or whose set of queues may be short, "no job
  // waits on a model" is not known and a count of them is "at least". The marks alone, never a row.
  const waitingMarks = waitingUnread || !snapshot?.waiting ? null : waitingMarksOf(snapshot.waiting, { max: MODELS_LIMITS.waits });
  if (waitingMarksFloor(waitingMarks)) notes.push("Not every waiting job was read; the jobs listed as waiting on a model are a floor.");
  const proposalsUnread = snapshot !== undefined && (snapshot === null || !snapshot.doctor || Boolean(snapshot.doctor.unreachable));
  return { now, scopes: [...new Set(["default", ...projects.map(project => project.id), ...scopes])], state: configUnknown ? "unreadable" : "ready", ...(configUnknown && configProblem ? { configProblem: { file: configProblem.file, word: configProblem.word } } : {}), partial: true, banners, roles, payers, randomPools, sharedPools, ...(agentChoices.length === 0 ? {} : { agentChoices }), recentRandom, cooldowns: observedCooldowns, keyReads, cooldownsUnread: cooldowns === null, waitingUnread, ...(waitingMarks === null ? {} : { waitingMarks }), proposalsUnread, models, proposals,
    canaries: canariesOf(retained, roles, deployment, now, sourceRecords), waiting, recentFallbacks,
    coverage: { complete: false, partial: true, records: retained.length, days: MODELS_LIMITS.days, truncated: dedup.size > MODELS_LIMITS.records || coverage.truncated === true, notes } };
}

/**
 * One pool candidate's check line (issue #1108, `poolCheckLine`, doctor's words): where its key comes from on a job (the
 * trigger's `run.secrets` by the pickup's own rule, `declaredKeyName` with the generated key table, else the worker's own
 * variable), each host's free read of that variable, and the job cap a run of that trigger holds. Where hosts read it
 * differently, the worst current line is shown, with its host; a stale record speaks only where no current one does.
 */
const TONE_RANK = Object.freeze({ failed: 3, attention: 2, ok: 1, idle: 0 });
/** Each host's free key reads in a snapshot's doctor records, as the view reads them. */
export function keyReadsOf(snapshot) {
  return (snapshot?.doctor?.hosts ?? []).slice(0, MODELS_LIMITS.hosts).flatMap(host => (host.checks ?? []).flatMap(check => {
    const read = keyReadOf(check.keyRead);
    return read ? [{ ...read, host: host.name, at: integer(host.at), stale: doctorStale(host) }] : [];
  }));
}
/** One trigger row's pool candidates' check lines, `ref -> line`, for the paid check's preview (the page's own words). */
export function poolChecksOf({ entry, candidates = entry?.run?.modelSelection?.candidates ?? [], snapshot, forwardEnv = [], deployment = {} }) {
  const keyReads = keyReadsOf(snapshot);
  return new Map(candidates.filter(ref => splitModelEntry(ref)).map(ref => [ref, poolCheck({ entry, ref, deployment, forwardEnv, keyReads })]));
}
/** A paid result is old past two days, two of the default doctor interval, as a free read is past two of its host's. */
const PAID_STALE_MS = 2 * DAY;
function newestPaidChecks(records, now) {
  const out = new Map();
  for (const record of readableRecords(records).records) {
    if (record?.purpose !== "model-pool-check" || !record.modelPoolCheck) continue;
    const { index, candidate, rowDigest } = record.modelPoolCheck;
    const result = paidResultOf(record);
    if (!result || !Number.isSafeInteger(index) || typeof candidate !== "string" || !/^[a-f0-9]{64}$/.test(rowDigest ?? "") || result.at > now) continue;
    const key = `${index}\n${candidate}\n${rowDigest}`;
    if ((out.get(key)?.at ?? -1) < result.at) out.set(key, { ...result, host: safeId(result.host), stale: now - result.at > PAID_STALE_MS });
  }
  return out;
}
function poolCheck({ entry, ref, deployment, forwardEnv, keyReads, paid = null, ran = null }) {
  const { provider } = splitModelEntry(ref);
  const declared = declaredKeyName({ provider, secrets: entry.run.secrets, secretFiles: entry.run.secretFiles }, { forwardEnv, candidatesOf: providerKeyNames });
  const name = declared ?? apiKeyVariable(providerKeyNames(provider));
  const keySource = declared ? { kind: "run-secrets", name } : name ? { kind: "worker", name } : { kind: "none" };
  let capMicros = null; try { capMicros = effectiveCostCapMicros(entry.run.maxCostUsd, deployment.maxCostUsd); } catch { /* the settings banner names it */ }
  const reads = keyReads.filter(read => read.provider === provider && read.key === name);
  const lines = (reads.length ? reads : [null]).map(keyRead => {
    const line = poolCheckLine({ provider, keySource, keyRead, capMicros, paid, ran });
    if (line.at !== undefined) return { ...line, host: ran.host ?? null };
    return { ...line, host: (paid && (!keyRead || (paid.at ?? 0) > (keyRead.at ?? 0)) ? paid.host : keyRead?.host) ?? null };
  });
  const rank = line => (line.state === "old-result" ? -1 : TONE_RANK[line.tone] ?? 0);
  return lines.reduce((worst, line) => (rank(line) > rank(worst) ? line : worst));
}

/**
 * One word per case for a configuration file the policy could not take (issue #988): it "could not be read" where the
 * read failed (an errno, or the settings reader's own word for it), and it "does not load" where it was read and is
 * refused. A file that does not exist never comes here: it is an empty document.
 */
const fileProblemWord = (error) => FILE_WORDS[error?.settingsUnreadable === true ? "unreadable" : fileCaseOfError(error)];
const settingsRefusal = (invalid) => Object.assign(new Error("invalid settings"), { settingsUnreadable: fileCaseOfView({ invalid }) === "unreadable" });

function readText(path, fs, { missing = null } = {}) {
  if (!path) return missing;
  try {
    const stat = fs.lstatSync(path);
    if (!stat.isFile() || stat.size > MODELS_LIMITS.fileBytes) throw new Error("unsupported configuration file");
    return fs.readFileSync(path, "utf8");
  } catch (error) { if (error?.code === "ENOENT") return missing; throw error; }
}
function bounded(promise, ms = MODELS_LIMITS.timeoutMs) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("model observation timed out")), ms); })]).finally(() => clearTimeout(timer));
}
/** A read's bound under `within` (a page's deadline, issue #988), or its own where the caller has none. */
const boundOf = (within) => (typeof within === "function" ? within(MODELS_LIMITS.timeoutMs) : MODELS_LIMITS.timeoutMs);
/**
 * A history read through the fleet reader, bounded here as before and, where the caller has a deadline, handed that
 * same bound as the reader's own (`read` is called with `{ timeoutMs }`): the reader then ends first, with the answer
 * it gives itself for a mirror that did not answer (this host's records, the mirror said as not reached), where a
 * wait cut from outside would leave nothing. A caller with no deadline calls the reader as before (`read(null)`).
 */
function fleetRead(within, read) {
  if (typeof within !== "function") return bounded(read(null));
  const ms = boundOf(within);
  return bounded(read({ timeoutMs: ms }), ms);
}

/**
 * Fetch an explicit bounded history only for Models, then hydrate named originals through the authoritative by-id reader.
 * `within` is `readModelsView`'s: each read's bound, or what is left of a page's deadline when that is sooner, handed to
 * the fleet reader as well (`fleetRead`), so a page cut at its deadline still counts this host's own records.
 */
export async function readModelsHistory({ fleet, now, seed = null, within = null } = {}) {
  if (typeof fleet?.runsPage !== "function") return { records: Array.isArray(seed) ? seed : null, sourceRecords: [], partial: true, truncated: false, sourcesUnknown: true };
  const records = [], sourceRecords = [];
  let before = null, partial = false, truncated = false;
  for (let pageIndex = 0; pageIndex < 10; pageIndex++) {
    let page;
    try { page = await fleetRead(within, (bound) => fleet.runsPage({ before, limit: 100, ...bound })); } catch { partial = true; break; }
    if (!Array.isArray(page?.runs) || page.unreachable || page.refusal) { partial = true; break; }
    if (mirrorStateOf(page.mirror) !== "read" || page.truncated) partial = true;
    for (const record of page.runs.slice(0, MODELS_LIMITS.records - records.length)) if (runId(record?.jobId) && Number.isFinite(atOf(record)) && atOf(record) <= now && atOf(record) >= now - MODELS_LIMITS.days * DAY && records.length < MODELS_LIMITS.records) records.push(record);
    if (page.runs.length > 100 || records.length >= MODELS_LIMITS.records) { truncated = page.next !== null || page.runs.length > 100; break; }
    if (page.next === null || page.next === undefined || page.next <= now - MODELS_LIMITS.days * DAY) break;
    if (!Number.isSafeInteger(page.next) || page.next < 0 || before !== null && page.next >= before) { partial = true; break; }
    before = page.next;
    if (pageIndex === 9) truncated = true;
  }
  const present = new Set(records.map(record => record.jobId));
  const originals = [...new Set(records.flatMap(record => runId(record.canary?.sourceJobId) && !present.has(record.canary.sourceJobId) ? [record.canary.sourceJobId] : []))];
  let sourcesUnknown = originals.length > MODELS_LIMITS.canarySources;
  const wanted = originals.slice(0, MODELS_LIMITS.canarySources);
  if (wanted.length && typeof fleet.runById !== "function") sourcesUnknown = true;
  else for (let offset = 0; offset < wanted.length; offset += 4) {
    const batch = await Promise.allSettled(wanted.slice(offset, offset + 4).map(id => fleetRead(within, (bound) => (bound ? fleet.runById(id, bound) : fleet.runById(id)))));
    batch.forEach((result, index) => {
      const id = wanted[offset + index], record = result.status === "fulfilled" ? result.value?.record : null;
      if (record?.jobId === id) sourceRecords.push(record);
      else sourcesUnknown = true;
    });
  }
  return { records, sourceRecords, partial, truncated, sourcesUnknown };
}

/**
 * Dedicated page/tool reads. Reuses the caller's snapshot; no read is added to unrelated pages. `snapshot` is the
 * caller's: an object, null for one the caller tried and could not read (issue #962: it is NOT read again here, since a
 * second read of a Valkey that does not answer only stacks a second timeout on the page; the view then says the waiting
 * jobs and the doctor proposals are not known), or undefined for a caller that has none, which is read here.
 *
 * `within` (issue #988) is a page's deadline: `(ownMs) => ms`, a read's own bound or what is left of the deadline when
 * that is sooner. Every bounded read here takes its bound through it, so on a Valkey that does not answer the reads end
 * together at the deadline, each as the unread one it is, and the view is still drawn from the files. A caller with no
 * deadline (a tool) passes none, and each read keeps its own bound.
 *
 * `comparisonDays` (issue #1313) asks for what each model delivered over that range (`model-comparison.mjs`), with a read of every
 * machine's runs and outcomes of its own; without it the view has no `comparison`, and a caller that draws none reads none.
 *
 * `history` false (issue #1683) leaves out the runs, for a page that asks only which pools and roles there are.
 *
 * `files` (issue #1073) is the reader's `fileViews`, handed by a page whose snapshot failed: the settings overlay is
 * then the one that load read, not a second reading of the file.
 */
export async function readModelsView({ paths = {}, env = {}, deploymentDir = null, now = Date.now(), snapshot, files = null, fleet = null, fs = nodeFs, redis = null, reads = {}, within = null, comparisonDays = null, history = true } = {}) {
  now = typeof now === "function" ? now() : now;
  let configUnknown = false, overlayUnknown = false, entries = [], modelRoles = {}, modelPools = {}, modelAgents = {}, projects = [], limits = [], overlay = null, envList = null;
  const held = snapshot ?? (files !== null && typeof files === "object" ? files : null);
  let settings = held?.settings?.overlay ?? {};
  // Which file stopped the policy, for the page's word (issue #988): `at` names the one being taken when the read threw.
  let at = "triggers file", configProblem = null;
  try {
    const text = reads.triggers ? await reads.triggers() : readText(paths.triggersPath, fs, { missing: '{"triggers":[]}' });
    const parsed = parseTriggersDocument(text, paths.triggersPath);
    entries = JSON.parse(text).triggers;
    modelRoles = parsed.modelRoles ?? {};
    modelPools = parsed.modelPools ?? {};
    modelAgents = parsed.modelAgents ?? {};
    at = "projects file";
    const projectText = reads.projects ? await reads.projects() : readText(paths.projectsFile, fs);
    projects = projectText === null ? [] : parseProjects(projectText, paths.projectsFile);
    at = "scoped-limits file";
    const limitsText = reads.limits ? await reads.limits() : readText(paths.scopedLimitsPath, fs);
    limits = limitsText === null ? [] : parseScopedLimits(limitsText, paths.scopedLimitsPath);
    at = "settings overlay";
    if (held?.settings?.invalid) throw settingsRefusal(held.settings.invalid);
    if (!held?.settings) { const view = readSettingsView({ settingsFile: paths.settingsFile, fs }); if (view.invalid) throw settingsRefusal(view.invalid); settings = view.overlay ?? {}; }
    at = null;
    envList = allowedModelsFrom(env);
  } catch (error) {
    configUnknown = true;
    if (at !== null) configProblem = { file: at, word: fileProblemWord(error) };
  }
  try { overlay = reads.overlay ? await reads.overlay() : readOverlayModels(paths.globalPiDir, { readFileSync: (path, encoding) => readText(path, fs), lstatSync: path => fs.lstatSync(path) }); }
  catch { overlayUnknown = true; }
  const deployment = { provider: settings.provider ?? env.PI_PROVIDER ?? DEFAULT_PROVIDER, model: settings.model ?? env.PI_MODEL ?? DEFAULT_MODEL, maxCostUsd: settings.maxCostUsd ?? env.PI_MAX_COST_USD ?? null };
  if (providerIdProblem(deployment.provider) !== null || modelIdProblem(deployment.model) !== null) configUnknown = true;
  if (snapshot === undefined && fleet) { try { snapshot = await fleet.snapshot({ waiting: true }); } catch { snapshot = null; } }
  // Beside the reads below, never after them: on a Valkey that does not answer they end together.
  const deliveryRead = comparisonDays === null ? null : Promise.resolve().then(() => (reads.delivery ?? readModelDelivery)({ url: paths.valkeyUrl, env, now: () => now, fs, timeoutMs: boundOf(within) })).catch(() => ({ records: null, unread: true, report: null }));
  const source = snapshot?.recordDetails instanceof Map ? [...snapshot.recordDetails.values()] : Array.isArray(snapshot?.runs) ? snapshot.runs : null;
  let records, sourceRecords = [], historyCoverage = { partial: true };
  try {
    // A page that asks only which pools and roles there are (issue #1683) reads no run.
    if (!history) records = [];
    else if (reads.records) records = await reads.records();
    else { historyCoverage = await readModelsHistory({ fleet, now, seed: source, within }); records = historyCoverage.records; sourceRecords = historyCoverage.sourceRecords; }
  } catch { records = null; }
  const policies = collectModelPolicies({ entries, modelRoles, modelPools, projects, deployment, envList });
  // A shared pool nothing draws from yet is read as well: its line says what could draw now.
  const unused = Object.values(modelPools).flatMap(named => Object.values(named)).map(pool => ({ modelSelection: { strategy: "random", ...pool }, models: pool.candidates }));
  const configuredRefs = cooldownModelRefs([...policies.runs, ...unused], deployment);
  let client = redis, owned = false, cooldowns = configuredRefs.length ? null : [], counters = null, trials = null;
  const specs = dollarWindowSpecs({ caps: {}, limits, now: new Date(now) }).filter(row => row.ledger === "model");
  try {
    if (!client && (configuredRefs.length || specs.length) && (!reads.cooldowns && configuredRefs.length || !reads.counters && specs.length)) { client = (reads.redis ?? makeRedisClient)(paths.valkeyUrl); client.on?.("error", () => {}); owned = true; }
    if (configuredRefs.length) cooldowns = await bounded(reads.cooldowns ? reads.cooldowns(configuredRefs, { now: () => now }) : readModelCooldowns(client, configuredRefs, { now: () => now }), boundOf(within));
    // Issue #1778: what the trials of other agents saw. Asked beside the rest, and only of a client this read has anyway.
    if (reads.trials || client) trials = await bounded(reads.trials ? reads.trials() : readTrials(client), boundOf(within)).catch(() => null);
    if (specs.length) {
      const values = await bounded(reads.counters ? reads.counters(specs.map(row => row.key)) : client.mget(...specs.map(row => row.key)), boundOf(within));
      if (!Array.isArray(values) || values.length !== specs.length) throw new Error("incomplete model counters");
      counters = new Map(specs.map((row, index) => [row.key, values?.[index] == null ? 0 : /^\d+$/.test(String(values[index])) && Number.isSafeInteger(Number(values[index])) ? Number(values[index]) : null]));
    }
  } catch { /* Unknown observations remain visible; a read never changes worker policy. */ }
  finally { if (owned) client?.disconnect?.(); }
  const windows = specs.map(spec => ({ ...spec, counterMicros: counters?.get(spec.key) ?? null }));
  const [subscriptionAuth, delivery] = await Promise.all([readSubscriptionAuthView({ snapshot, read: reads.subscriptionAuth, now }), deliveryRead]);
  const forwardEnv = String(env.PI_FORWARD_ENV ?? "").split(",").map(name => name.trim()).filter(name => name !== "");
  const view = modelsViewOf({ subscriptionAuth, entries, modelRoles, modelPools, modelAgents, trials, packages: packagesNeedPi(readStagedPackages({ globalPiDir: paths.globalPiDir, fs }).packages) || overlayHasExtensions(paths.globalPiDir, { allowed: env.PI_GLOBAL_ALLOW_EXTENSIONS !== "0", fs }), projects, deployment, envList, forwardEnv, overlay, overlayUnknown, configUnknown, configProblem, cooldowns, records, sourceRecords, snapshot, windows, coverage: historyCoverage, now, ...(reads.status ? { status: reads.status } : {}) });
  if (delivery === null) return { subscriptionAuth, ...view };
  const live = Array.isArray(snapshot?.hostBudgets) && snapshot.queue?.fleetDegraded === false ? snapshot.hostBudgets.map(row => row.name) : null;
  const rows = (() => { try { return readTriggers({ triggersPath: paths.triggersPath, fs }).triggers ?? []; } catch { return []; } })();
  const whole = Array.isArray(delivery.records) && typeof delivery.wholeWith === "function" ? delivery.wholeWith(live) : null;
  const comparison = compareModels({
    report: delivery.report, records: delivery.records, unread: delivery.unread === true || whole?.partial === true, wholeFromMs: whole?.fromMs ?? null, now, days: COMPARISON_DAYS.includes(comparisonDays) ? comparisonDays : COMPARISON_DAYS[0],
    pools: configUnknown ? [] : comparedPools(entries, policies.runs),
    join: attributeRunsToTriggers({ records: delivery.records ?? [], triggers: rows }).byJobId, roles: view.roles,
  });
  return { subscriptionAuth, ...view, comparison };
}

/** What the comparison takes of each automation's pools: its own, and each version of a shared one that its work or its review can meet. */
export const comparedPools = (entries, runs) => entries.flatMap((entry, index) => {
  const flow = typeof entry?.run?.flow === "string" ? entry.run.flow : null, own = entry?.run?.modelSelection;
  return [...(own == null || namedPoolOf(own) !== null ? [] : [{ index, flow, selection: own }]),
    ...runs.filter(run => run.sourceIndex === index && run.modelPool !== undefined).map(run => ({ index, flow: run.part === "review" ? reviewOfEntry(entry).flow : flow, selection: run.modelSelection, shared: { ...run.modelPool }, part: run.part ?? "work" }))];
});

/**
 * Explicit machine projection: no doctor prose, command, path, prompt, URL, arbitrary field or secret reaches a model.
 *
 * `waiting` is NULL where the waiting jobs were not read (issue #1037, `waitingUnread`), never `[]`: an empty list said
 * that no job waits on a model, of a read nobody made. `waitingIncomplete` is true where the list is a floor (the
 * read was cut, did not read a queue's list, or its set of queues may be short), and `waitingMarks` says which.
 */
export function modelsForAgent(view) {
  const model = value => splitModelEntry(value) ? value : null;
  const metrics = value => Object.fromEntries(["runs", "completed", "costPerRun", "averageTurns", "averageTokens", "knownCosts", "knownTurns", "knownTokens"].map(key => [key, finite(value?.[key])]));
  const next = value => ({ kind: ["direct", "candidate", "waiting", "unknown"].includes(value?.kind) ? value.kind : "unknown", model: model(value?.model), reason: ["pickup-checks-remain", "cooldowns-unavailable", "model-policy-unavailable", "model-cooldown", "model-failover-no-candidate"].includes(value?.reason) ? value.reason : null });
  const trigger = row => ({ index: integer(row?.index), number: integer(row?.number), project: safeId(row?.project), scope: safeId(row?.scope), flow: safeId(row?.flow), projectUnknown: row?.projectUnknown === true, model: model(row?.model), fallbackModels: (row?.fallbackModels ?? []).map(model).filter(Boolean) });
  // `onPlan` (issue #1683): whether its work runs on a plan and never on a key, so a mix says who pays. Whose login it is stays the operator's.
  // Where nobody knows who pays (`payerUnread`, issue #1868) it is left out.
  // Issue #1778: a model's lines by their agent, each a known name with its weight and whether it can be drawn.
  const linesFor = lines => (Array.isArray(lines) ? { agents: lines.filter(line => agentNames.includes(line?.agent)).map(line => ({ agent: line.agent, weight: integer(line.weight), open: line.open === true })) } : {});
  const candidateOf = (candidate, weighted) => ({ ref: model(candidate.ref), ...linesFor(candidate.agents), ...(candidate.agentShut === true ? { agentShut: true } : {}), ...(candidate.refused === true ? { refused: true } : {}), ...(candidate.loginUnread === true ? { loginUnread: true } : {}), ...(candidate.payerUnread === true ? { payerUnread: true } : typeof candidate.planOrKey === "string" ? { onPlan: isPlanName(String(candidate.ref).split("/")[0], candidate.planOrKey) } : {}), state: ["cooling-down", "window-full", "unknown", "unknown-model", "unpriced", "policy-refused", "available"].includes(candidate.state) ? candidate.state : "unknown", share: weighted && Number.isSafeInteger(candidate.share) && candidate.share >= 0 && candidate.share <= 100 ? candidate.share : null, ...(Number.isSafeInteger(candidate.shareNow) && candidate.shareNow >= 0 && candidate.shareNow <= 100 ? { shareNow: candidate.shareNow, ...(candidate.shareNow === 0 ? { leftOut: typeof candidate.stoppedBy === "string" || candidate.stoppedBy === undefined } : {}) } : {}), ...(Number.isSafeInteger(candidate.drawsToday) && candidate.drawsToday >= 0 ? { drawsToday: candidate.drawsToday } : {}), ...(LOGIN_ID_RE.test(candidate.onCredit?.id ?? "") ? { onCredit: { id: candidate.onCredit.id }, planUntil: integer(candidate.planUntil) } : {}), ...(LOGIN_ID_RE.test(candidate.onExtraUsage?.id ?? "") ? { onExtraUsage: { id: candidate.onExtraUsage.id }, upToMicros: integer(candidate.upToMicros), planUntil: integer(candidate.planUntil) } : {}), check: { state: Object.hasOwn(POOL_CHECK_STATES, candidate.check?.state) ? candidate.check.state : "not-checked", host: safeId(candidate.check?.host) } });
  const agentNames = ["pi", ...Object.values(MODEL_AGENT_NAMES).flat()];
  const modelReason = reason => ["model-unknown", "model-not-allowed", "model-unpriced", "catalog-unavailable"].includes(reason) ? reason : null;
  const bannerReasons = { "role-conflict": ["model-pool-unknown", "model-role-unknown", "model-role-provider-conflict", "model-roles-invalid", "model-selection-policy-changed"], "radius-cost-cap": ["cost-cap"], "configuration-unavailable": ["model-roles-invalid"], "catalog-unavailable": ["model-unknown"], "cooldowns-unavailable": ["model-cooldown"], "pool-cannot-run": [...CANNOT_RUN_STATES] };

  return { subscriptionAuth: subscriptionAuthForAgent(view?.subscriptionAuth), scopes: (view?.scopes ?? []).filter(scope => safeId(scope)), state: view?.state === "ready" ? "ready" : "unreadable", partial: view?.partial !== false, now: integer(view?.now),
    // `share` (issue #996): a weighted pool's candidate's share of the whole pool in whole percent, null in a pool without weights.
    // `shareNow`, `stoppedCode`, `drawsToday` (issue #1457): live share after leaving out stopped candidates, and today's draws.
    // `onExtraUsage`: the login that goes on past its full plan on paid extra usage, `upToMicros` a job. `onCredit` (issue #1606): the login whose included credit keeps the model in the draw while its plan is full, by its id alone.
    randomPools: (view?.randomPools ?? []).slice(0, MODELS_LIMITS.waits).map(pool => ({ index: integer(pool.index), weighted: pool.weighted === true, ...(pool.shared ? { shared: { name: isModelPoolName(pool.shared.name) ? pool.shared.name : null, scope: safeId(pool.shared.scope) }, part: pool.part === "review" ? "review" : "work" } : {}), candidates: (pool.candidates ?? []).slice(0, 16).map(candidate => candidateOf(candidate, pool.weighted === true)) })),
    // Issue #1683: the shared pools by their names, their models, their weights, and the automations that draw from each by their row. Never a pool's digest: only a person's change sends one.
    sharedPools: (view?.sharedPools ?? []).filter(pool => isModelPoolName(pool.name)).slice(0, MODELS_LIMITS.waits).map(pool => ({ name: pool.name, scope: safeId(pool.scope), weights: pool.weights === null || pool.weights === undefined ? null : Object.fromEntries(Object.entries(pool.weights).filter(([ref, weight]) => model(ref) && Number.isSafeInteger(weight)).slice(0, 16)),
      candidates: (pool.candidates ?? []).slice(0, 16).map(candidate => candidateOf(candidate, true)), ...(["agents", "logins"].includes(pool.differs) ? { differs: pool.differs } : {}),
      uses: (pool.uses ?? []).slice(0, MODELS_LIMITS.waits).map(use => ({ index: integer(use.index), part: use.part === "review" ? "review" : "work", off: use.off === true, limited: use.limited === true })) })),
    ...(Array.isArray(view?.agentChoices) ? { agentChoices: view.agentChoices.filter(row => Object.hasOwn(MODEL_AGENT_NAMES, row.provider) && agentNames.includes(row.agent) && agentNames.includes(row.chosen)).map(row => ({ provider: row.provider, agent: row.agent, chosen: row.chosen, tried: row.tried !== null, ...(row.nowhere === true ? { nowhere: true } : {}) })) } : {}),
    // Issue #1844: what pays for each provider's models, a plan or a key, so that a person and an agent read the same.
    payers: Object.fromEntries(Object.entries(view?.payers ?? {}).filter(([provider]) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)).map(([provider, said]) => [provider, Array.isArray(said) ? ["plan", "key"].filter(one => said.includes(one)) : null])),
    recentRandom: (view?.recentRandom ?? []).slice(0, 20).map(row => ({ jobId: runId(row.jobId), provider: providerIdProblem(row.provider) === null ? row.provider : null, model: modelIdProblem(row.model) === null ? row.model : null, modelWhy: ["random", "random-subscription-limit"].includes(row.modelWhy) ? row.modelWhy : null })),
    roles: (view?.roles ?? []).map(row => ({ scope: safeId(row.scope), role: roleValid(row.role) ? row.role : null, model: model(row.model),
      candidates: (row.candidates ?? []).slice(0, 8).map(item => ({ ref: model(item.ref), priced: typeof item.priced === "boolean" ? item.priced : null })),
      fallbackModels: (row.fallbackModels ?? []).map(item => ({ ref: model(item.ref), priced: typeof item.priced === "boolean" ? item.priced : null, skipped: item.skipped === true })),
      triggers: (row.triggers ?? []).map(trigger),
      fallbackGroups: (row.fallbackGroups ?? []).map(group => ({ triggers: (group.triggers ?? []).map(trigger), fallbackModels: (group.fallbackModels ?? []).map(model).filter(Boolean), next: next(group.next) })),
      next: next(row.next) })),
    models: (view?.models ?? []).map(row => ({ ref: model(row.ref), provider: providerIdProblem(row.provider) === null ? row.provider : null, known: typeof row.known === "boolean" ? row.known : null, priced: typeof row.priced === "boolean" ? row.priced : null,
      reason: modelReason(row.reason),
      state: ["cooling-down", "window-full", "unknown", "unknown-model", "unpriced", "policy-refused", "available"].includes(row.state) ? row.state : "unknown",
      windows: (row.windows ?? []).map(window => ({ window: ["day", "week", "month"].includes(window.window) ? window.window : null, scope: splitModelEntry(window.scope?.slice(6)) ? window.scope : null, capMicros: integer(window.capMicros), spentMicros: integer(window.spentMicros), unavailable: window.unavailable === true })) })),
    cooldowns: (view?.cooldowns ?? []).map(row => ({ ref: model(row.ref), kind: ["rate-limited", "quota-exhausted", "overloaded"].includes(row.kind) ? row.kind : null, until: integer(row.until), ...(typeof row.login === "string" && LOGIN_ID_RE.test(row.login) && { login: row.login }) })),
    // Issue #1759: that doctor's part was not read, or no list of proposals read as a doctor that names none.
    ...(view?.proposalsUnread === true && { proposalsUnread: true }),
    proposals: (view?.proposals ?? []).flatMap(row => modelProposalOf(row) ? [{ ...modelProposalOf(row), id: safeId(row.id), host: safeId(row.host), at: integer(row.at), ageMs: integer(row.ageMs), stale: row.stale === true, level: ["ok", "warn", "fail"].includes(row.level) ? row.level : null }] : []),
    canaries: (view?.canaries ?? []).map(row => ({ id: safeId(row.id), digest: /^[a-f0-9]{64}$/.test(row.digest ?? "") ? row.digest : null, role: roleValid(row.role) ? row.role : null, candidate: model(row.candidate), flow: safeId(row.flow),
      candidateStats: metrics(row.candidateStats), sourceStats: metrics(row.sourceStats), partial: row.partial === true,
      rows: (row.rows ?? []).map(pair => ({ jobId: safeId(pair.jobId), sourceJobId: safeId(pair.sourceJobId), candidate: { model: model(pair.candidate?.model), outcome: safeId(pair.candidate?.outcome), cost: finite(pair.candidate?.cost), turns: integer(pair.candidate?.turns), tokens: integer(pair.candidate?.tokens) }, source: pair.source ? { model: model(pair.source.model), outcome: safeId(pair.source.outcome), cost: finite(pair.source.cost), turns: integer(pair.source.turns), tokens: integer(pair.source.tokens) } : null })) })),
    waiting: view?.waitingUnread === true ? null : (view?.waiting ?? []).map(row => ({ jobId: safeId(row.jobId), reason: MODEL_WAIT_REASONS.includes(row.reason) ? row.reason : null, resetAt: integer(row.resetAt) })),
    waitingUnread: view?.waitingUnread === true,
    // Issue #1716: a pool whose cooldowns nobody read has no "can run now" for an agent either.
    cooldownsUnread: view?.cooldownsUnread === true,
    waitingIncomplete: view?.waitingUnread !== true && waitingMarksFloor(view?.waitingMarks ?? null),
    ...(view?.waitingUnread !== true && view?.waitingMarks ? { waitingMarks: (({ byQueue: _perQueue, ...marks }) => marks)(waitingMarksOf(view.waitingMarks, { max: MODELS_LIMITS.waits })) } : {}),
    recentFallbacks: (view?.recentFallbacks ?? []).map(row => ({ jobId: runId(row.jobId), provider: providerIdProblem(row.provider) === null ? row.provider : null, model: modelIdProblem(row.model) === null ? row.model : null, modelRole: roleValid(row.modelRole) ? row.modelRole : null, modelWhy: MODEL_WHY.includes(row.modelWhy) ? row.modelWhy : null, providerFailure: providerFailureOf(row.providerFailure) })),
    banners: (view?.banners ?? []).map(row => ({ kind: Object.hasOwn(bannerReasons, row.kind) ? row.kind : "unknown", reason: Object.hasOwn(bannerReasons, row.kind) && bannerReasons[row.kind].includes(row.reason) ? row.reason : null, index: integer(row.index), project: safeId(row.project), projectUnknown: row.projectUnknown === true, ...(row.kind === "pool-cannot-run" ? { ref: model(row.ref) } : {}) })),
    // Issue #1313: what each model delivered on the same work and what the numbers advise, whole numbers and closed words; null where
    // nobody asked for it. No tool can adopt one: a person does, on the page.
    comparison: comparisonForAgent(view?.comparison ?? null),
    coverage: { complete: false, partial: true, records: integer(view?.coverage?.records), days: MODELS_LIMITS.days, truncated: view?.coverage?.truncated === true } };
}
