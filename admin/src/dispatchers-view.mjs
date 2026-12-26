/**
 * The dispatchers as the console reads them (issue #1097, DES-OPERATOR-CONSOLE "Dispatchers"): the `dispatchers` block of
 * the triggers file this console reads, each joined with its state in Valkey (`INT-DISPATCHER-STATE`): today's counts,
 * its pause and, on its own page, its journal.
 *
 * What each role is handed (`dispatcherForRole`): a viewer the counts and each event's outcome (its phase, the rule, the
 * answer's option and probability, the proof word, the cost), and the ids of the options its file gives words for; an operator
 * also the declaration's own words (its purpose, what each option would do), the event's bounded fields and a response id
 * shortened for display. Issue #1359: #1359's "Automations as a viewer" holds a purpose and a file's words back from a viewer,
 * which the old DispatchersScreen card had shown. Nothing here writes; the pause and resume are
 * `console/dispatcher-actions.mjs`.
 *
 * Issue #789: a workflow dispatcher's page lists its last workflows (`INT-DISPATCHER-STATE` "Workflows") and, with
 * `?wf=`, one workflow's steps and totals. Its checkpoint is the model's own words: the console reads its size in bytes
 * and which step wrote it, never its text. A viewer sees phases, steps and dollars; an operator also the events that wait.
 */
import { readFileSync } from "node:fs";
import { asWritten, isOff, parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { FINDING_ID_RE, makeDispatcherStore, utcDay } from "@edgehero/pi-dispatch/dispatcher-store";
import { DISPATCHER_ID_RE } from "@edgehero/pi-dispatch/dispatcher-contract";
import { makeWorkflowStore, workflowStepJobId } from "@edgehero/pi-dispatch/dispatcher-workflow-store";
import { controlWorkflow, workflowConfigDigest } from "@edgehero/pi-dispatch/dispatcher-workflow-runtime";
import { automationNamed, startDigestOf } from "@edgehero/pi-dispatch/dispatcher-start";
import { ROADMAP_REF_RE } from "@edgehero/pi-dispatch/roadmap-plan";
import { STARTS_KEPT, START_PHASES, START_REASONS, makeStartStore, startBar } from "@edgehero/pi-dispatch/dispatcher-start-store";
import { deploymentDollarCaps } from "./dollar-windows.mjs";

/** A workflow id as a query names it: 32 lowercase hex characters. */
export const WORKFLOW_ID_RE = /^[a-f0-9]{32}$/;
/** How many of a dispatcher's workflows its page lists, newest write first. */
export const DISPATCHER_WORKFLOW_ROWS = 50;

/** How many journal rows a dispatcher's page shows, newest first. */
export const DISPATCHER_JOURNAL_ROWS = 50;

/**
 * Issue #1359: how many of a shadow dispatcher's newest events the dispatchers' overview reads for its lane of today. Past
 * them the lane says it shows the newest, and the day's counts (its own hash) stay whole.
 */
export const DISPATCHER_DAY_EVENTS = 100;
const DAY_MS = 86_400_000;
/** The UTC midnight `at` falls after. */
export const dayStartOf = (at) => Math.floor(at / DAY_MS) * DAY_MS;

/** A response id as the page shows it: its first four characters and its last four, never whole. */
export function shortResponseId(id) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id)) return null;
  return id.length <= 10 ? id : `${id.slice(0, 4)}…${id.slice(-4)}`;
}

/** The refusal for an id the query names, or null: the worker's id rule, before any read. */
export function dispatcherIdRefusal(id) {
  return typeof id === "string" && DISPATCHER_ID_RE.test(id) ? null : "a dispatcher id is 1 to 48 lowercase letters, digits and dashes, starting with a letter";
}

// Issue #1359: `findingId`, the watch store's id for the event (an id every role reads on Watch), so the overview tells an
// event several dispatchers took.
const EVENT_FIELDS = Object.freeze(["eventId", "findingId", "ruleId", "source", "count", "at", "phase", "would", "probability", "proof", "chargeMicros", "costMicros", "reason", "billed"]);

/** One journal event as `role` sees it. */
export function eventForRole(event, role) {
  const out = {};
  for (const field of EVENT_FIELDS) if (event?.[field] !== undefined) out[field] = event[field];
  if (role === "operator") {
    if (event?.state && typeof event.state === "object") out.state = { ...event.state };
    const short = shortResponseId(event?.responseId);
    if (short) out.responseId = short;
  }
  return out;
}

const STEP_FIELDS = Object.freeze(["n", "startedAt", "endedAt", "next", "reason", "costMicros", "minutes"]);

/**
 * A step as the page reads it: its fields, and the run its job was (`workflowStepJobId`) where the worker kept its attempt
 * (issue #1359); a step an earlier worker wrote names no run.
 */
function stepOf(wfId, s) {
  const out = Object.fromEntries(STEP_FIELDS.filter((f) => s?.[f] !== undefined).map((f) => [f, s[f]]));
  if (WORKFLOW_ID_RE.test(wfId ?? "") && Number.isSafeInteger(s?.n) && s.n >= 1 && Number.isSafeInteger(s?.attempt) && s.attempt >= 0) out.runId = workflowStepJobId(wfId, s.n, s.attempt);
  return out;
}

/** One workflow record as `role` sees it; `checkpointBytes` only on its own page. Never the checkpoint's words. */
export function workflowForRole(record, role, { checkpointBytes } = {}) {
  const pick = (value) => (Number.isSafeInteger(value) ? value : null);
  const out = {
    wfId: record.wfId,
    phase: record.phase,
    step: pick(record.step) ?? 0,
    startedAt: pick(record.startedAt),
    updatedAt: pick(record.updatedAt),
    wakeAt: pick(record.wakeAt),
    wokenBy: record.wokenBy === "event" || record.wokenBy === "timer" ? record.wokenBy : null,
    reason: typeof record.reason === "string" ? record.reason : null,
    spentMicros: pick(record.spentMicros) ?? 0,
    heldMicros: pick(record.heldMicros) ?? 0,
    wakeEvents: Array.isArray(record.wakeEvents) ? record.wakeEvents.filter((e) => typeof e === "string") : [],
    waiting: Array.isArray(record.pending) ? record.pending.length : 0,
    steps: (Array.isArray(record.steps) ? record.steps : []).map((s) => stepOf(record.wfId, s)),
    checkpointStep: pick(record.checkpointStep),
    // Issue #1359: the step at work now, from its hold; what started it (its rule, and the watch store's id for its event);
    // the times it woke, which the overview's lane draws.
    stepStartedAt: record.phase === "running" ? pick(record.stepStartedAt) : null,
    startedBy: typeof record.startedBy === "string" ? record.startedBy : null,
    ...(typeof record.findingId === "string" && FINDING_ID_RE.test(record.findingId) ? { findingId: record.findingId } : {}),
    wakes: Array.isArray(record.wakes) ? record.wakes.filter((t) => Number.isSafeInteger(t)) : [],
  };
  if (Number.isSafeInteger(checkpointBytes)) out.checkpointBytes = checkpointBytes;
  if (role === "operator") out.events = (Array.isArray(record.pending) ? record.pending : []).map((p) => ({ ruleId: p?.ruleId ?? null, count: pick(p?.count), at: pick(p?.at) }));
  return out;
}

/** What may hold a stopped or paused workflow's resume: a closed word each (`workflowResumeHold`). */
export const WORKFLOW_RESUME_HOLDS = Object.freeze(["config", "steps", "spend", "age", "wakes"]);

/**
 * Issue #1359: what would refuse a person's resume of a workflow or stop it for a person again at once, before its next step
 * spends, by the worker's own rules (`controlWorkflow`, the runtime's pickup), as the triggers file reads now: its dispatcher's
 * step, waits or inputs changed since it started (`config`), or its steps, dollars, age or wakes this hour spent. `null`, or
 * `{ hold, words }`: `hold` one of `WORKFLOW_RESUME_HOLDS`, `words` what to raise or do, in pi-dispatch's words and the file's
 * numbers. The one rule a Resume's preview refuses by and the Needs you item says, so the item never offers a resume that
 * cannot run.
 */
export function workflowResumeHold(record, declaration, now) {
  const w = declaration?.workflow;
  if (!w || !record) return null;
  if (workflowConfigDigest(declaration) !== record.configDigest) return { hold: "config", words: `the step, waits or inputs of ${declaration.id} changed since it started, so it cannot be resumed under them: cancel it, and the next event its watch rules admit starts a new one` };
  const L = w.limits;
  if ((record.step ?? 0) + 1 > L.maxSteps) return { hold: "steps", words: `it has run ${L.maxSteps} of its ${L.maxSteps} steps, so its next step would stop it for a person again: raise maxSteps in its workflow block and resume it, or cancel it` };
  if ((record.spentMicros ?? 0) + (record.heldMicros ?? 0) + (w.step.capMicros ?? 0) > L.maxUsdPerWorkflowMicros) return { hold: "spend", words: `its next step's cap would pass its $${L.maxUsdPerWorkflow}, so it would stop for a person again: raise maxUsdPerWorkflow and resume it, or cancel it` };
  if (Number.isSafeInteger(record.startedAt) && now - record.startedAt > L.maxAgeHours * 3_600_000) return { hold: "age", words: `it is older than its ${L.maxAgeHours} hours, so its next step would expire it: cancel it, and the next event starts a new one` };
  const wakes = (Array.isArray(record.wakes) ? record.wakes : []).filter((t) => Number.isSafeInteger(t) && now - t < 3_600_000).length;
  if (wakes + 1 > L.maxWakesPerHour) return { hold: "wakes", words: `it woke ${wakes} times in the last hour, its limit of ${L.maxWakesPerHour}, so waking it now would stop it for a person again: resume it once an hour has passed, or cancel it` };
  return null;
}

/** How many of a learning automation's starts its page lists, the newest first (issue #1268). */
export const DISPATCHER_START_ROWS = 50;
/** A start's id and a proposal's, as a body names one. */
export const START_ID_RE = /^[a-f0-9]{32}$/;
const WEEK_MS = 7 * DAY_MS;

/**
 * Issue #1268: what a learning automation may start, joined with what it started: `{ list, recent, stopped }`. An entry of the list
 * says how it stands: `real` (an investigation), `on` (a person let it start, under what the file says now), `shadow`, `off` (the
 * automation is switched off) or `gone`; with its record (`bar`), what one run may cost and the rules whose issue it works on.
 */
function startsFacts({ declaration, doc, starts, switches, stopped, now }) {
  const issues = declaration.inputs.map((i) => i.watchRule).filter((rule) => doc.triggers.map(asWritten).some((t) => t.on.type === "watch" && t.on.id === rule && t.run.issue !== undefined));
  const list = (declaration.workflow.starts ?? []).map((s) => {
    const base = { name: s.name, kind: s.kind, maxPerDay: s.maxPerDay, week: starts.filter((r) => r.name === s.name && r.kind === s.kind && ["starting", "started", "ended"].includes(r.phase) && r.at >= now - WEEK_MS).length };
    if (s.kind === "investigation") {
      const rule = doc.triggers.find((t) => asWritten(t).on.type === "watch" && asWritten(t).on.id === s.name);
      return { ...base, state: rule === undefined ? "gone" : isOff(rule) ? "off" : "real", capUsd: rule === undefined ? null : String(asWritten(rule).run.maxCostUsd) };
    }
    const named = automationNamed(doc, s.name);
    if (named === null) return { ...base, state: "gone", capUsd: null };
    const entry = asWritten(named.entry);
    const digest = startDigestOf(doc, declaration, s.name);
    const bar = startBar(starts, s.name, digest);
    const labels = [entry.on.any, entry.on.all].flat().map((l) => (typeof l === "string" ? l : l?.name)).filter((l) => typeof l === "string");
    return { ...base, state: isOff(named.entry) ? "off" : switches[s.name]?.digest === digest ? "on" : "shadow", capUsd: String(entry.run.maxCostUsd), index: named.index, labels, issues, bar, wasOn: switches[s.name] !== undefined && switches[s.name].digest !== digest, ...(switches[s.name] !== undefined ? { on: { by: switches[s.name].by ?? null, at: switches[s.name].at ?? null } } : {}) };
  });
  const went = starts.filter((r) => ["starting", "started", "ended"].includes(r.phase) && r.at >= now - WEEK_MS);
  // Past the bound the store keeps, older ones are gone: a week that began before the oldest kept is counted from what is left of it.
  const full = starts.length >= STARTS_KEPT;
  return { list, recent: starts.slice(0, DISPATCHER_START_ROWS), total: starts.length, week: { all: went.length, reads: went.filter((r) => r.kind === "investigation").length }, ...(full ? { full: true, ...(starts.at(-1).at >= now - WEEK_MS ? { weekCut: true } : {}) } : {}), stopped };
}

/** A learning automation's starts as `role` sees them: an operator who judged and who switched, a viewer that it was done. */
function startsForRole(facts, role) {
  const person = (p) => (p === null || p === undefined ? null : { by: role === "operator" && typeof p.by === "string" ? p.by : null, at: Number.isSafeInteger(p.at) ? p.at : null });
  return {
    stopped: facts.stopped === null ? null : person(facts.stopped),
    list: facts.list.map(({ on, ...s }) => ({ ...s, ...(on !== undefined ? { on: person(on) } : {}) })),
    total: facts.total, week: facts.week, ...(facts.full ? { full: true } : {}), ...(facts.weekCut ? { weekCut: true } : {}),
    recent: facts.recent.filter((r) => START_PHASES.includes(r.phase) && START_ID_RE.test(r.id ?? "")).map((r) => ({
      id: r.id, at: r.at, wf: WORKFLOW_ID_RE.test(r.wf ?? "") ? r.wf : null, step: Number.isSafeInteger(r.step) ? r.step : null, name: r.name, kind: r.kind, phase: r.phase,
      reason: START_REASONS.includes(r.reason) ? r.reason : null, ref: typeof r.ref === "string" ? r.ref : null, jobId: typeof r.jobId === "string" ? r.jobId : null,
      ok: typeof r.ok === "boolean" ? r.ok : null, costMicros: Number.isSafeInteger(r.costMicros) ? r.costMicros : null,
      mark: typeof r.mark?.right === "boolean" ? { right: r.mark.right, ...person(r.mark) } : null,
    })),
  };
}

/** What a learning automation proposed: its words are a model's, for an operator alone; a viewer reads how many wait. */
const proposalsForRole = (rows, role) => (role === "operator" ? rows.map((p) => ({ id: p.id, at: p.at, title: p.title, why: p.why, pattern: p.pattern, task: p.task, maxTurns: Number.isSafeInteger(p.maxTurns) ? p.maxTurns : null, wf: WORKFLOW_ID_RE.test(p.from?.wf ?? "") ? p.from.wf : null, step: Number.isSafeInteger(p.from?.step) ? p.from.step : null })) : rows.map((p) => ({ id: p.id, at: p.at })));

/** The watch rules a dispatcher reads, and which of them are switched off now (issue #1359) and so admit no event. */
function inputsOf({ declaration, rulesOff = [] }) {
  const inputs = declaration.inputs.map((input) => input.watchRule);
  const off = inputs.filter((rule) => rulesOff.includes(rule));
  return { inputs, ...(off.length > 0 ? { inputsOff: off } : {}) };
}

/** A workflow dispatcher, as `role` sees it: its step, its waits and its bounds, never its task's words. */
function workflowDispatcherForRole(row, role) {
  const { declaration: d } = row;
  const w = d.workflow;
  return {
    id: d.id,
    ...(role === "operator" ? { purpose: d.purpose } : {}),
    mode: "workflow",
    ...inputsOf(row),
    model: w.step.model,
    maxCostUsd: w.step.maxCostUsd,
    capMicros: w.step.capMicros,
    workflow: {
      maxTurns: w.step.maxTurns,
      maxMinutes: w.step.maxMinutes,
      wake: { minMinutes: w.wake.minMinutes, maxMinutes: w.wake.maxMinutes, events: [...w.wake.events], ...(w.wake.sameFields ? { sameFields: [...w.wake.sameFields] } : {}) },
      ...(w.proposes === true ? { proposes: true } : {}),
      checkpointMaxBytes: w.checkpoint.maxBytes,
      limits: { maxActive: w.limits.maxActive, maxSteps: w.limits.maxSteps, maxAgeHours: w.limits.maxAgeHours, maxWakesPerHour: w.limits.maxWakesPerHour, maxUsdPerWorkflow: w.limits.maxUsdPerWorkflow, maxUsdPerWorkflowMicros: w.limits.maxUsdPerWorkflowMicros },
    },
    ...(row.state ? { open: row.state.open, paused: row.state.paused ? (role === "operator" ? row.state.paused : { by: null, at: row.state.paused.at ?? null }) : null } : { unavailable: true }),
    ...(row.starts ? { starts: startsForRole(row.starts, role) } : {}),
    ...(row.proposals ? { proposals: proposalsForRole(row.proposals, role) } : {}),
    ...(row.workflows ? { workflows: row.workflows.map((record) => workflowForRole(record, role)) } : {}),
    ...(row.selected ? { selected: { ...workflowForRole(row.selected.record, role, { checkpointBytes: row.selected.checkpointBytes }), ...(row.selected.hold ? { resumeHold: row.selected.hold } : {}) } } : {}),
  };
}

/** One dispatcher, its declaration and state, as `role` sees it. */
export function dispatcherForRole(row, role) {
  const { declaration: d } = row;
  if (d.mode === "workflow") return workflowDispatcherForRole(row, role);
  return {
    id: d.id,
    ...(role === "operator" ? { purpose: d.purpose } : {}),
    mode: d.mode,
    ...inputsOf(row),
    model: d.decide.model,
    maxCostUsd: d.decide.maxCostUsd,
    // Issue #1359: the event's fields its decision model is shown beside the counts (`projectWatchDecisionState`): their names,
    // as the file writes them, never a value.
    sees: Array.isArray(d.decide.fields) ? d.decide.fields.filter((f) => typeof f === "string") : [],
    options: Object.keys(d.decide.questions.act.criteria),
    thresholds: { ...d.decide.act },
    // The file's words for each option are an operator's; every role reads which options have them (`acting`), by their ids.
    ...(role === "operator" ? { would: { ...d.would } } : {}),
    acting: Object.keys(d.would ?? {}),
    limits: { decisionsPerDay: d.limits.decisionsPerDay, maxUsdPerDay: d.limits.maxUsdPerDay, maxUsdPerDayMicros: d.limits.maxUsdPerDayMicros },
    capMicros: d.capMicros,
    ...(row.state ? { today: row.state.today, open: row.state.open, paused: row.state.paused ? (role === "operator" ? row.state.paused : { by: null, at: row.state.paused.at ?? null }) : null } : { unavailable: true }),
    ...(row.journal ? { journal: row.journal.map((event) => eventForRole(event, role)) } : {}),
  };
}

/**
 * Issue #1359: the deployment's own day cap in dollars, for the dispatchers' overview, read as every dollar window is: the settings
 * overlay over the environment (`deploymentDollarCaps`). `settings` is `readSettingsView`'s answer. `{ capMicros }`, `{ unset }`
 * where neither sets one, `{ invalid }` where the setting does not parse, `{ unread }` where the settings file is refused: never
 * none for a cap nobody could read.
 */
export function dispatcherDayCap(settings, env) {
  if (!settings || settings.invalid) return { unread: true };
  const { caps, invalid } = deploymentDollarCaps(settings.overlay ?? {}, env ?? {});
  if (invalid.includes("dailyCostUsd")) return { invalid: true };
  return Number.isSafeInteger(caps.day) ? { capMicros: caps.day } : { unset: true };
}

/**
 * Issue #1359: the events several dispatchers took today, for the overview's Where they meet: each finding (the watch store's
 * id) that a shadow dispatcher journaled today and another journaled too, or a workflow dispatcher started a workflow from.
 * From the rows as their role reads them, so it names nothing they do not: `[{ findingId, ruleId, at, took: [{ id, mode,
 * event? , workflow? }] }]`, the newest first. An event that only woke a workflow is not told: a workflow keeps the events
 * that woke it only until its next step (`INT-DISPATCHER-STATE`).
 */
export function meetingsOf(rows, { now }) {
  return meetingsRead(rows, { now }).met;
}

/** The phases of an event a dispatcher decided, a call made: what "acted on" counts. */
const DECIDED_PHASES = Object.freeze(["answered", "review-needed", "uncertain"]);

/**
 * `meetingsOf` with what it could not tell (`unnamed`): how many of today's decided events and started workflows name no finding,
 * which a worker of an earlier release wrote, so whether another dispatcher took the same event is not known for them.
 */
export function meetingsRead(rows, { now }) {
  const since = dayStartOf(now);
  let unnamed = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const items = row?.mode === "workflow" ? (Array.isArray(row.workflows) ? row.workflows : []).filter((wf) => Number.isSafeInteger(wf.startedAt) && wf.startedAt >= since) : (Array.isArray(row?.journal) ? row.journal : []).filter((e) => Number.isSafeInteger(e.at) && e.at >= since && DECIDED_PHASES.includes(e.phase));
    unnamed += items.filter((x) => typeof x.findingId !== "string").length;
  }
  return { met: meetingsOfNamed(rows, since), unnamed };
}

function meetingsOfNamed(rows, since) {
  const byFinding = new Map();
  const take = (findingId, at, ruleId, entry) => {
    if (typeof findingId !== "string") return;
    if (!byFinding.has(findingId)) byFinding.set(findingId, { findingId, ruleId, at, took: [] });
    const m = byFinding.get(findingId);
    if (Number.isSafeInteger(at) && at > m.at) m.at = at;
    m.took.push(entry);
  };
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.mode === "workflow") {
      for (const wf of Array.isArray(row.workflows) ? row.workflows : []) if (Number.isSafeInteger(wf.startedAt) && wf.startedAt >= since) take(wf.findingId, wf.startedAt, wf.startedBy, { id: row.id, mode: "workflow", workflow: wf });
    } else {
      // Acted on: decided, a call made. An event written down as paused, capped or refused at the door was not acted on.
      for (const event of Array.isArray(row?.journal) ? row.journal : []) if (Number.isSafeInteger(event.at) && event.at >= since && DECIDED_PHASES.includes(event.phase)) take(event.findingId, event.at, event.ruleId, { id: row.id, mode: row?.mode ?? "shadow", event });
    }
  }
  return [...byFinding.values()].filter((m) => new Set(m.took.map((t) => t.id)).size > 1).sort((a, b) => b.at - a.at);
}

/**
 * The service the console wires (`read-model.mjs`): `list(role)` every dispatcher with today's counts, `overview(role)` the
 * same with what each did today (issue #1359), `one(id, role)` one with its journal, `block()` the declaration alone for the
 * actions, and the pause's reads and writes. `dayCap()` is the deployment's own day cap in dollars (`{ capMicros }`, or
 * `{ unset }`, `{ invalid }`), read from its settings and environment where the console reads every dollar window.
 */
export function makeDispatchersService({ redis, triggersPath, now = Date.now, readFile = readFileSync, prefix = undefined, workflowPrefix = undefined, startPrefix = undefined, dayCap = () => ({ unread: true }) } = {}) {
  const store = redis ? makeDispatcherStore(redis, { now, ...(prefix ? { prefix } : {}) }) : null;
  const workflows = redis ? makeWorkflowStore({ redis, now, ...(workflowPrefix ? { prefix: workflowPrefix } : {}) }) : null;
  // Issue #1268: what learning automations started, would have started and proposed.
  const starts = redis ? makeStartStore({ redis, now, ...(startPrefix ? { prefix: startPrefix } : {}) }) : null;
  function block() {
    let text;
    try { text = readFile(triggersPath, "utf8"); } catch (error) {
      if (error?.code === "ENOENT") return { entries: {} };
      return { unreadable: "could not be read" };
    }
    try {
      const doc = parseTriggersDocument(text, triggersPath);
      return { doc, entries: doc.dispatchers ?? {}, rulesOff: doc.triggers.filter(isOff).map(asWritten).filter((t) => t.on.type === "watch").map((t) => t.on.id) };
    }
    catch (error) { return { invalid: true, ...(error?.newer === true ? { newer: true } : {}) }; }
  }
  /**
   * The pause as the worker judges it, by the key being there (issue #1359): one whose record does not parse still pauses the
   * dispatcher, so it reads as paused with no one and no time (`unreadable`), never as not paused.
   */
  async function pausedOf(id) {
    const { row, raw } = await store.pauseRaw(id);
    return row ?? (raw !== null ? { by: null, at: null, unreadable: true } : null);
  }
  async function stateOf(id, mode = "shadow") {
    if (!store) return null;
    if (mode === "workflow") {
      try {
        const [open, paused] = await Promise.all([workflows.open(id), pausedOf(id)]);
        return { open: open.length, paused };
      } catch { return null; }
    }
    try {
      const [today, open, paused] = await Promise.all([store.day(id, utcDay(now())), store.openCount(id), pausedOf(id)]);
      return { today, open, paused };
    } catch { return null; }
  }
  /**
   * Its starts and its proposals (issue #1268), each only where its file has them; null where Valkey did not answer. `stored` for its own
   * page, which also shows what one whose list a person emptied since had started: a start is no less a fact for that.
   */
  async function startsOf(declaration, doc, { stored = false } = {}) {
    const w = declaration.workflow ?? {};
    if (!starts || (!stored && w.starts === undefined && w.proposes !== true)) return {};
    try {
      const [recent, switches, stopped, proposals] = await Promise.all([starts.recent(declaration.id), starts.switches(declaration.id), starts.stopped(), starts.proposals(declaration.id)]);
      return { ...(w.starts !== undefined || recent.length > 0 ? { starts: startsFacts({ declaration, doc, starts: recent, switches, stopped, now: now() }) } : {}), proposals };
    } catch { return null; }
  }
  /** What one dispatcher did today, for the overview: a shadow one's newest events of today, a workflow one's last workflows. */
  async function todayOf(declaration) {
    if (!store) return null;
    try {
      if (declaration.mode === "workflow") return { workflows: await workflows.recent(declaration.id, { limit: DISPATCHER_WORKFLOW_ROWS }) };
      const since = dayStartOf(now());
      const events = await store.journal(declaration.id, { limit: DISPATCHER_DAY_EVENTS });
      const today = events.filter((e) => Number.isSafeInteger(e?.at) && e.at >= since);
      // Every event read is today's, and the read was full: there may be more of today than the lane draws.
      return { journal: today, ...(events.length >= DISPATCHER_DAY_EVENTS && today.length === events.length ? { journalCut: true } : {}) };
    } catch { return null; }
  }
  /** The deployment's day cap, never a throw: a read that fails is not known, which is not no cap. */
  const capOf = () => { try { return dayCap() ?? { unread: true }; } catch { return { unread: true }; } };
  return {
    block,
    /**
     * Issue #1359 (#1462): the workflows that stopped for a person, for Needs you, one need each, read as the worker keeps them
     * (each workflow dispatcher's open set, whose records say `review`). `{ rows: [{ dispatcher, wf, reason, step, at,
     * spentMicros }] }` the newest first; `{ none: true }` where no workflow dispatcher is declared; `unreadable` where the file
     * or a dispatcher's set could not be read, its rows then the ones that were. Ids, numbers, an amount and a closed reason.
     */
    async stopped() {
      const read = block();
      if (read.unreadable || read.invalid) return { rows: [], unreadable: "file" };
      const flows = Object.values(read.entries ?? {}).filter((d) => d?.mode === "workflow");
      if (flows.length === 0) return { none: true };
      if (!workflows) return { rows: [], unreadable: "no-valkey" };
      const rows = [];
      let unread = false;
      for (const d of flows) {
        try {
          for (const r of await workflows.open(d.id)) {
            if (r?.phase !== "review") continue;
            const hold = workflowResumeHold(r, d, now());
            rows.push({ dispatcher: d.id, wf: r.wfId, reason: typeof r.reason === "string" ? r.reason : null, step: Number.isSafeInteger(r.step) ? r.step : 0, at: Number.isSafeInteger(r.updatedAt) ? r.updatedAt : null, spentMicros: Number.isSafeInteger(r.spentMicros) ? r.spentMicros : 0, wakeEvents: ids(r.wakeEvents).slice(0, 16), ...(hold ? { hold } : {}) });
          }
        } catch { unread = true; }
      }
      rows.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
      return { rows, ...(unread ? { unreadable: "valkey" } : {}) };
    },
    async list(role) {
      const read = block();
      if (!read.entries) return { ...read, rows: [] };
      const rows = [];
      for (const declaration of Object.values(read.entries)) {
        // What a step may start and started (issue #1268), as its own page has it, so Automations' row never says less.
        const [state, started] = await Promise.all([stateOf(declaration.id, declaration.mode), declaration.mode === "workflow" ? startsOf(declaration, read.doc, { stored: true }) : {}]);
        rows.push({ ...dispatcherForRole({ declaration, rulesOff: read.rulesOff, state, ...(started ?? {}) }, role), ...(started === null ? { startsUnavailable: true } : {}) });
      }
      return { rows, ...(store ? {} : { stateUnavailable: true }) };
    },
    /**
     * Issue #1359, the dispatchers' overview (the WorkWatchLearn card's `/automation/dispatchers`): every dispatcher with its
     * counts and what it did today (`todayOf`), each read on its own, so one that fails says so and the others stand
     * (`todayUnread`), the deployment's day cap, and the events several of them took (`meetingsOf`).
     */
    async overview(role) {
      const read = block();
      if (!read.entries) return { ...read, rows: [] };
      const rows = await Promise.all(Object.values(read.entries).map(async (declaration) => {
        const [state, today, started] = await Promise.all([stateOf(declaration.id, declaration.mode), todayOf(declaration), declaration.mode === "workflow" ? startsOf(declaration, read.doc) : {}]);
        const row = dispatcherForRole({ declaration, rulesOff: read.rulesOff, state, ...(today ?? {}), ...(started ?? {}) }, role);
        return { ...row, ...(today === null ? { todayUnread: true } : {}), ...(today?.journalCut ? { journalCut: true } : {}), ...(started === null ? { startsUnavailable: true } : {}) };
      }));
      const { met, unnamed } = meetingsRead(rows, { now: now() });
      return { rows, dayCap: capOf(), meet: met, meetUnnamed: unnamed, now: now(), ...(store ? {} : { stateUnavailable: true }) };
    },
    async one(id, role, { wf = null } = {}) {
      const why = dispatcherIdRefusal(id);
      if (why) return { refusal: why };
      const read = block();
      if (!read.entries) return { ...read };
      const declaration = Object.hasOwn(read.entries, id) ? read.entries[id] : undefined;
      if (!declaration) return { missing: true };
      if (declaration.mode === "workflow") {
        if (wf !== null && !WORKFLOW_ID_RE.test(wf)) return { refusal: "a workflow id is 32 lowercase hex characters" };
        let recent = null;
        let selected = null;
        let wfMissing = false;
        if (workflows) {
          try {
            recent = await workflows.recent(id, { limit: DISPATCHER_WORKFLOW_ROWS });
            if (wf !== null) {
              const record = await workflows.read(id, wf);
              // What would hold its resume (`workflowResumeHold`), for the one stopped for a person or paused, as its Needs you item says.
              if (record) selected = { record, checkpointBytes: await workflows.checkpointBytes(id, wf), hold: ["review", "paused"].includes(record.phase) ? workflowResumeHold(record, declaration, now()) : null };
              else wfMissing = true;
            }
          } catch { recent = null; selected = null; }
        }
        const started = await startsOf(declaration, read.doc, { stored: true });
        return { row: dispatcherForRole({ declaration, rulesOff: read.rulesOff, state: await stateOf(id, "workflow"), workflows: recent, selected, ...(started ?? {}) }, role), ...(started === null ? { startsUnavailable: true } : {}), ...(recent === null ? { workflowsUnavailable: true } : {}), ...(wfMissing ? { wfMissing: true } : {}) };
      }
      let journal = null;
      if (store) { try { journal = await store.journal(id, { limit: DISPATCHER_JOURNAL_ROWS }); } catch { journal = null; } }
      return { row: dispatcherForRole({ declaration, rulesOff: read.rulesOff, state: await stateOf(id), journal }, role), ...(journal === null ? { journalUnavailable: true } : {}) };
    },
    /** The pause, `{ row, raw }` (`raw` the bytes a resume's confirm clears and no other), or `{ unreadable }`. */
    async pauseOf(id) {
      if (!store) return { unreadable: "no-valkey" };
      try { return await store.pauseRaw(id); } catch { return { unreadable: "error" }; }
    },
    /** A person's pause, over none (issue #1359): `{ ok }`, `{ exists }` where one was stored since the preview, or `{ unreadable }`. */
    async setPause(id, by) {
      if (!store) return { unreadable: "no-valkey" };
      try { return (await store.setPause(id, { by, onlyIfNone: true })) ? { ok: true } : { exists: true }; } catch { return { unreadable: "error" }; }
    },
    /** A person's resume of the pause the preview read (`expect`), and no other: `{ ok }` true where it was cleared. */
    async clearPause(id, { expect = null } = {}) {
      if (!store) return { unreadable: "no-valkey" };
      try { return { ok: await store.clearPause(id, { expect }) }; } catch { return { unreadable: "error" }; }
    },
    /**
     * Issue #1268, Home's "pi suggests": every proposal that waits, `{ rows: [{ dispatcher, id, at, title, why, pattern, task,
     * maxTurns, wf, step }] }` the newest first as `role` reads one; `{ none: true }` where no learning automation may propose.
     */
    async proposed(role) {
      const read = block();
      if (!read.entries) return { rows: [], unreadable: "file" };
      const may = Object.values(read.entries).filter((d) => d.workflow?.proposes === true);
      if (may.length === 0) return { none: true };
      if (!starts) return { rows: [], unreadable: "no-valkey" };
      try {
        const rows = (await Promise.all(may.map(async (d) => proposalsForRole(await starts.proposals(d.id), role).map((p) => ({ dispatcher: d.id, ...p }))))).flat();
        return { rows: rows.sort((a, b) => b.at - a.at) };
      } catch { return { rows: [], unreadable: "valkey" }; }
    },
    /** The starts of one learning automation as an action judges them: the facts above with the digest its switch is set under. */
    async startsRead(id) {
      const read = block();
      const declaration = read.entries && Object.hasOwn(read.entries, id) ? read.entries[id] : null;
      if (declaration === null) return { missing: true };
      if (declaration.workflow?.starts === undefined) return { none: true };
      const got = await startsOf(declaration, read.doc);
      if (got === null || !got.starts) return { unreadable: "valkey" };
      return { ...got.starts, declaration, digestOf: (name) => startDigestOf(read.doc, declaration, name) };
    },
    /** One write of a person's on the starts, each `{ ok }`, `{ gone }` where it is no longer there to change, or `{ unreadable }`. */
    async markStart(id, startId, right, by) {
      if (!starts) return { unreadable: "no-valkey" };
      try {
        const out = await starts.update(id, startId, (r) => (r.phase === "would" ? { ...r, mark: { right, by, at: now() } } : null));
        return out === null ? { gone: true } : { ok: true };
      } catch { return { unreadable: "error" }; }
    },
    async switchStart(id, name, { on, by, digest }) {
      if (!starts) return { unreadable: "no-valkey" };
      try {
        if (on) await starts.turnOn(id, name, { by, digest });
        else await starts.turnOff(id, name);
        return { ok: true };
      } catch { return { unreadable: "error" }; }
    },
    async startsStop() {
      if (!starts) return { unreadable: "no-valkey" };
      try { return { row: await starts.stopped() }; } catch { return { unreadable: "error" }; }
    },
    async stopStarts(on, by, seen) {
      if (!starts) return { unreadable: "no-valkey" };
      try { if (on) { await starts.stop(by, "person"); return { ok: true }; } return (await starts.resume(seen)) ? { ok: true } : { gone: true }; } catch { return { unreadable: "error" }; }
    },
    async dismissProposal(id, proposal, by) {
      if (!starts) return { unreadable: "no-valkey" };
      try { return (await starts.dismiss(id, proposal, by)) ? { ok: true } : { gone: true }; } catch { return { unreadable: "error" }; }
    },
    /** One workflow's record for an action's preview: `{ row }` (null when there is none) or `{ unreadable }`. */
    async workflowOf(id, wfId) {
      if (!workflows) return { unreadable: "no-valkey" };
      try { return { row: await workflows.read(id, wfId) }; } catch { return { unreadable: "error" }; }
    },
    /**
     * A person's pause, resume or cancel of one workflow (the worker's `controlWorkflow`, one compare-and-set), on the record
     * as its preview read it (`expectGen`, issue #1359): one written since is refused with `changed`.
     */
    async controlWorkflow(declaration, wfId, action, { expectGen = null } = {}) {
      if (!workflows) return { unreadable: "no-valkey" };
      try { return await controlWorkflow(workflows, { dispatcher: declaration, wfId, action, now, expectGen }); } catch { return { unreadable: "error" }; }
    },
  };
}

// ---- an agent token's copy (issue #1359) --------------------------------------------------------------------------------

const AGENT_ID_RE = /^[A-Za-z0-9_][A-Za-z0-9._:@/+-]{0,127}$/;
const AGENT_MODEL_RE = /^[A-Za-z0-9@~][A-Za-z0-9_./:@~+-]{0,299}$/;
const AGENT_USD_RE = /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/;
const AGENT_WORD_RE = /^[a-z][a-z0-9-]{0,63}$/;
const EVENT_PHASES = Object.freeze(["admitted", "dispatching", "answered", "review-needed", "uncertain", "capped", "paused", "refused", "lost"]);
const WORKFLOW_PHASES = Object.freeze(["starting", "woken", "running", "waiting", "paused", "review", "finished", "expired", "cancelled", "refused"]);
const id = (v) => (typeof v === "string" && AGENT_ID_RE.test(v) ? v : null);
const ids = (v) => (Array.isArray(v) ? v.map(id).filter((x) => x !== null) : []);
const n = (v) => (Number.isSafeInteger(v) ? v : null);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const usd = (v) => (typeof v === "string" && AGENT_USD_RE.test(v) ? v : null);
const word = (v, closed = null) => (typeof v === "string" && (closed ? closed.includes(v) : AGENT_WORD_RE.test(v)) ? v : null);
const counts = (o) => (o !== null && typeof o === "object" && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).filter(([k, v]) => AGENT_ID_RE.test(k) && Number.isSafeInteger(v))) : {});
const kept = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

function agentEvent(e) {
  return kept({ eventId: id(e?.eventId), findingId: id(e?.findingId), ruleId: id(e?.ruleId), source: id(e?.source), count: n(e?.count), at: n(e?.at), phase: word(e?.phase, EVENT_PHASES), would: id(e?.would), probability: num(e?.probability), proof: word(e?.proof, ["answered", "uncertain"]), chargeMicros: n(e?.chargeMicros), costMicros: n(e?.costMicros), reason: word(e?.reason), billed: typeof e?.billed === "boolean" ? e.billed : null });
}

function agentWorkflow(w) {
  const steps = (Array.isArray(w?.steps) ? w.steps : []).map((s) => kept({ n: n(s?.n), startedAt: n(s?.startedAt), endedAt: n(s?.endedAt), next: word(s?.next, ["wait", "finish", "review"]), reason: word(s?.reason), costMicros: n(s?.costMicros), minutes: n(s?.minutes), runId: id(s?.runId) }));
  return kept({ wfId: typeof w?.wfId === "string" && WORKFLOW_ID_RE.test(w.wfId) ? w.wfId : null, phase: word(w?.phase, WORKFLOW_PHASES), step: n(w?.step), startedAt: n(w?.startedAt), updatedAt: n(w?.updatedAt), wakeAt: n(w?.wakeAt), wokenBy: word(w?.wokenBy, ["event", "timer"]), reason: word(w?.reason), spentMicros: n(w?.spentMicros), heldMicros: n(w?.heldMicros), wakeEvents: ids(w?.wakeEvents), waiting: n(w?.waiting), steps, checkpointStep: n(w?.checkpointStep), checkpointBytes: n(w?.checkpointBytes), stepStartedAt: n(w?.stepStartedAt), startedBy: id(w?.startedBy), findingId: id(w?.findingId), wakes: (Array.isArray(w?.wakes) ? w.wakes : []).filter((t) => Number.isSafeInteger(t)), resumeHold: word(w?.resumeHold?.hold, WORKFLOW_RESUME_HOLDS) ? { hold: w.resumeHold.hold } : null });
}

/** What it may start and started, as an agent token reads it (issue #1268): names of the file, ids, numbers and closed words; nobody's name. */
function agentStarts(s) {
  if (s === null || typeof s !== "object") return null;
  const bar = (b) => (b && typeof b === "object" ? { compared: n(b.compared) ?? 0, same: n(b.same) ?? 0, met: b.met === true } : null);
  return kept({
    stopped: s.stopped ? { at: n(s.stopped.at) } : null, total: n(s.total), week: s.week ? { all: n(s.week.all) ?? 0, reads: n(s.week.reads) ?? 0 } : null, full: s.full === true ? true : null, weekCut: s.weekCut === true ? true : null,
    list: (Array.isArray(s.list) ? s.list : []).map((x) => kept({ name: id(x?.name), kind: word(x?.kind, ["investigation", "automation"]), state: word(x?.state, ["real", "on", "shadow", "off", "gone"]), maxPerDay: n(x?.maxPerDay), week: n(x?.week), capUsd: usd(x?.capUsd), bar: bar(x?.bar), wasOn: x?.wasOn === true ? true : null, ...(Array.isArray(x?.issues) ? { issues: ids(x.issues) } : {}), ...(Array.isArray(x?.labels) ? { labels: ids(x.labels) } : {}) })),
    recent: (Array.isArray(s.recent) ? s.recent : []).map((r) => kept({ id: START_ID_RE.test(r?.id ?? "") ? r.id : null, at: n(r?.at), wf: WORKFLOW_ID_RE.test(r?.wf ?? "") ? r.wf : null, step: n(r?.step), name: id(r?.name), kind: word(r?.kind, ["investigation", "automation"]), phase: word(r?.phase, START_PHASES), reason: word(r?.reason, START_REASONS), ref: typeof r?.ref === "string" && ROADMAP_REF_RE.test(r.ref) ? r.ref : null, jobId: id(r?.jobId), ok: typeof r?.ok === "boolean" ? r.ok : null, costMicros: n(r?.costMicros), mark: typeof r?.mark?.right === "boolean" ? kept({ right: r.mark.right, at: n(r.mark.at) }) : null })),
  });
}

/** One dispatcher as an agent token reads it: its ids, numbers, amounts and closed words, never a person's or an event's words. */
function agentRow(r) {
  if (r === null || typeof r !== "object") return null;
  const workflow = r.workflow && typeof r.workflow === "object" ? { maxTurns: n(r.workflow.maxTurns), maxMinutes: n(r.workflow.maxMinutes), wake: { minMinutes: n(r.workflow.wake?.minMinutes), maxMinutes: n(r.workflow.wake?.maxMinutes), events: ids(r.workflow.wake?.events), ...(Array.isArray(r.workflow.wake?.sameFields) ? { sameFields: ids(r.workflow.wake.sameFields) } : {}) }, ...(r.workflow.proposes === true ? { proposes: true } : {}), checkpointMaxBytes: n(r.workflow.checkpointMaxBytes), limits: kept({ maxActive: n(r.workflow.limits?.maxActive), maxSteps: n(r.workflow.limits?.maxSteps), maxAgeHours: n(r.workflow.limits?.maxAgeHours), maxWakesPerHour: n(r.workflow.limits?.maxWakesPerHour), maxUsdPerWorkflow: usd(r.workflow.limits?.maxUsdPerWorkflow), maxUsdPerWorkflowMicros: n(r.workflow.limits?.maxUsdPerWorkflowMicros) }) } : null;
  return kept({
    id: id(r.id), mode: word(r.mode, ["shadow", "workflow"]), inputs: ids(r.inputs), ...(Array.isArray(r.inputsOff) ? { inputsOff: ids(r.inputsOff) } : {}),
    model: typeof r.model === "string" && AGENT_MODEL_RE.test(r.model) ? r.model : null, maxCostUsd: usd(r.maxCostUsd), capMicros: n(r.capMicros),
    // The options its file gives words for, by their ids alone: which answer would have started something, never what.
    sees: ids(r.sees), options: ids(r.options), ...(r.would && typeof r.would === "object" ? { acting: ids(Object.keys(r.would)) } : Array.isArray(r.acting) ? { acting: ids(r.acting) } : {}), thresholds: r.thresholds && typeof r.thresholds === "object" ? Object.fromEntries(Object.entries(r.thresholds).filter(([k, v]) => AGENT_ID_RE.test(k) && Number.isFinite(v))) : null,
    limits: r.limits && typeof r.limits === "object" ? kept({ decisionsPerDay: n(r.limits.decisionsPerDay), maxUsdPerDay: usd(r.limits.maxUsdPerDay), maxUsdPerDayMicros: n(r.limits.maxUsdPerDayMicros) }) : null,
    workflow,
    today: r.today && typeof r.today === "object" ? { ...counts(Object.fromEntries(Object.entries(r.today).filter(([k]) => k !== "would"))), would: counts(r.today.would) } : null,
    open: n(r.open), paused: r.paused ? { by: null, at: n(r.paused.at) } : r.paused === null ? null : undefined,
    unavailable: r.unavailable === true ? true : null, todayUnread: r.todayUnread === true ? true : null, journalCut: r.journalCut === true ? true : null,
    journal: Array.isArray(r.journal) ? r.journal.map(agentEvent) : null,
    workflows: Array.isArray(r.workflows) ? r.workflows.map(agentWorkflow) : null,
    starts: agentStarts(r.starts), startsUnavailable: r.startsUnavailable === true ? true : null, proposals: Array.isArray(r.proposals) ? r.proposals.length : null,
    selected: r.selected ? agentWorkflow(r.selected) : null,
  });
}

/**
 * Issue #1359: the dispatchers' pages as an agent token reads them, ids and counts only: each dispatcher's ids, model, amounts,
 * counts and phases, its events by their ids, numbers and closed words, and its workflows the same way. Never its purpose, the
 * words its file gives an option, an event's fields, a response id, who paused it or what waits for a step.
 */
/**
 * An agent token's copy of the workflows that stopped for a person (`stopped()`, the snapshot's `workflowsStopped`): ids, step
 * numbers, times, an amount and the catalog's reason codes, each checked, never a word of the triggers file.
 */
export function agentWorkflowsStopped(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  if (value.none === true) return { none: true };
  const rows = (Array.isArray(value.rows) ? value.rows : []).slice(0, 200).filter((r) => DISPATCHER_ID_RE.test(r?.dispatcher ?? "") && WORKFLOW_ID_RE.test(r?.wf ?? "")).map((r) => ({
    dispatcher: r.dispatcher, wf: r.wf, reason: word(r.reason), step: n(r.step) ?? 0, at: n(r.at), spentMicros: n(r.spentMicros) ?? 0, wakeEvents: ids(r.wakeEvents),
    // What holds its resume, as its closed word alone: the item says it in words of its own.
    ...(word(r.hold?.hold, WORKFLOW_RESUME_HOLDS) ? { hold: { hold: r.hold.hold } } : {}),
  }));
  return { rows, ...(typeof value.unreadable === "string" ? { unreadable: true } : {}) };
}

export function agentDispatchers(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const yes = (v) => (v === undefined || v === null || v === false ? null : true);
  const list = value.list && typeof value.list === "object" ? (() => {
    const rows = (Array.isArray(value.list.rows) ? value.list.rows : []).map(agentRow).filter(Boolean);
    const cap = value.list.dayCap;
    const at = n(value.list.now);
    return kept({ rows, unreadable: yes(value.list.unreadable), invalid: yes(value.list.invalid), newer: yes(value.list.newer), stateUnavailable: yes(value.list.stateUnavailable), now: at, dayCap: cap && typeof cap === "object" ? kept({ capMicros: n(cap.capMicros), unset: yes(cap.unset), invalid: yes(cap.invalid), unread: yes(cap.unread) }) : null, ...(Array.isArray(value.list.meet) && at !== null ? (() => { const { met, unnamed } = meetingsRead(rows, { now: at }); return { meet: met, meetUnnamed: unnamed }; })() : {}) });
  })() : null;
  const one = value.one && typeof value.one === "object" ? kept({ row: agentRow(value.one.row), refusal: yes(value.one.refusal), missing: yes(value.one.missing), startsUnavailable: yes(value.one.startsUnavailable), unreadable: yes(value.one.unreadable), invalid: yes(value.one.invalid), journalUnavailable: yes(value.one.journalUnavailable), workflowsUnavailable: yes(value.one.workflowsUnavailable), wfMissing: yes(value.one.wfMissing) }) : null;
  return kept({ unavailable: yes(value.unavailable), list, one });
}
