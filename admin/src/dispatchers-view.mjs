/**
 * The dispatchers as the console reads them (issue #1097, DES-OPERATOR-CONSOLE "Dispatchers"): the `dispatchers` block of
 * the triggers file this console reads, each joined with its state in Valkey (`INT-DISPATCHER-STATE`): today's counts,
 * its pause and, on its own page, its journal.
 *
 * What each role is handed (`dispatcherForRole`): a viewer the declaration's words, the counts and each event's outcome
 * (its phase, the rule, the answer's option and probability, the proof word, the cost); an operator also the event's
 * bounded fields and a response id shortened for display. Nothing here writes; the pause and resume are
 * `console/dispatcher-actions.mjs`.
 *
 * Issue #789: a workflow dispatcher's page lists its last workflows (`INT-DISPATCHER-STATE` "Workflows") and, with
 * `?wf=`, one workflow's steps and totals. Its checkpoint is the model's own words: the console reads its size in bytes
 * and which step wrote it, never its text. A viewer sees phases, steps and dollars; an operator also the events that wait.
 */
import { readFileSync } from "node:fs";
import { asWritten, isOff, parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { makeDispatcherStore, utcDay } from "@edgehero/pi-dispatch/dispatcher-store";
import { DISPATCHER_ID_RE } from "@edgehero/pi-dispatch/dispatcher-contract";
import { makeWorkflowStore } from "@edgehero/pi-dispatch/dispatcher-workflow-store";
import { controlWorkflow } from "@edgehero/pi-dispatch/dispatcher-workflow-runtime";

/** A workflow id as a query names it: 32 lowercase hex characters. */
export const WORKFLOW_ID_RE = /^[a-f0-9]{32}$/;
/** How many of a dispatcher's workflows its page lists, newest write first. */
export const DISPATCHER_WORKFLOW_ROWS = 50;

/** How many journal rows a dispatcher's page shows, newest first. */
export const DISPATCHER_JOURNAL_ROWS = 50;

/** A response id as the page shows it: its first four characters and its last four, never whole. */
export function shortResponseId(id) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id)) return null;
  return id.length <= 10 ? id : `${id.slice(0, 4)}…${id.slice(-4)}`;
}

/** The refusal for an id the query names, or null: the worker's id rule, before any read. */
export function dispatcherIdRefusal(id) {
  return typeof id === "string" && DISPATCHER_ID_RE.test(id) ? null : "a dispatcher id is 1 to 48 lowercase letters, digits and dashes, starting with a letter";
}

const EVENT_FIELDS = Object.freeze(["eventId", "ruleId", "source", "count", "at", "phase", "would", "probability", "proof", "chargeMicros", "costMicros", "reason", "billed"]);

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

const STEP_FIELDS = Object.freeze(["n", "endedAt", "next", "reason", "costMicros", "minutes"]);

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
    steps: (Array.isArray(record.steps) ? record.steps : []).map((s) => Object.fromEntries(STEP_FIELDS.filter((f) => s?.[f] !== undefined).map((f) => [f, s[f]]))),
    checkpointStep: pick(record.checkpointStep),
  };
  if (Number.isSafeInteger(checkpointBytes)) out.checkpointBytes = checkpointBytes;
  if (role === "operator") out.events = (Array.isArray(record.pending) ? record.pending : []).map((p) => ({ ruleId: p?.ruleId ?? null, count: pick(p?.count), at: pick(p?.at) }));
  return out;
}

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
    purpose: d.purpose,
    mode: "workflow",
    ...inputsOf(row),
    model: w.step.model,
    maxCostUsd: w.step.maxCostUsd,
    capMicros: w.step.capMicros,
    workflow: {
      maxTurns: w.step.maxTurns,
      maxMinutes: w.step.maxMinutes,
      wake: { minMinutes: w.wake.minMinutes, maxMinutes: w.wake.maxMinutes, events: [...w.wake.events] },
      checkpointMaxBytes: w.checkpoint.maxBytes,
      limits: { maxActive: w.limits.maxActive, maxSteps: w.limits.maxSteps, maxAgeHours: w.limits.maxAgeHours, maxWakesPerHour: w.limits.maxWakesPerHour, maxUsdPerWorkflow: w.limits.maxUsdPerWorkflow, maxUsdPerWorkflowMicros: w.limits.maxUsdPerWorkflowMicros },
    },
    ...(row.state ? { open: row.state.open, paused: row.state.paused ? (role === "operator" ? row.state.paused : { by: null, at: row.state.paused.at ?? null }) : null } : { unavailable: true }),
    ...(row.workflows ? { workflows: row.workflows.map((record) => workflowForRole(record, role)) } : {}),
    ...(row.selected ? { selected: workflowForRole(row.selected.record, role, { checkpointBytes: row.selected.checkpointBytes }) } : {}),
  };
}

/** One dispatcher, its declaration and state, as `role` sees it. */
export function dispatcherForRole(row, role) {
  const { declaration: d } = row;
  if (d.mode === "workflow") return workflowDispatcherForRole(row, role);
  return {
    id: d.id,
    purpose: d.purpose,
    mode: d.mode,
    ...inputsOf(row),
    model: d.decide.model,
    maxCostUsd: d.decide.maxCostUsd,
    options: Object.keys(d.decide.questions.act.criteria),
    thresholds: { ...d.decide.act },
    would: { ...d.would },
    limits: { decisionsPerDay: d.limits.decisionsPerDay, maxUsdPerDay: d.limits.maxUsdPerDay, maxUsdPerDayMicros: d.limits.maxUsdPerDayMicros },
    capMicros: d.capMicros,
    ...(row.state ? { today: row.state.today, open: row.state.open, paused: row.state.paused ? (role === "operator" ? row.state.paused : { by: null, at: row.state.paused.at ?? null }) : null } : { unavailable: true }),
    ...(row.journal ? { journal: row.journal.map((event) => eventForRole(event, role)) } : {}),
  };
}

/**
 * The service the console wires (`read-model.mjs`): `list(role)` every dispatcher with today's counts, `one(id, role)`
 * one with its journal, `block()` the declaration alone for the actions, and the pause's reads and writes.
 */
export function makeDispatchersService({ redis, triggersPath, now = Date.now, readFile = readFileSync, prefix = undefined, workflowPrefix = undefined } = {}) {
  const store = redis ? makeDispatcherStore(redis, { now, ...(prefix ? { prefix } : {}) }) : null;
  const workflows = redis ? makeWorkflowStore({ redis, now, ...(workflowPrefix ? { prefix: workflowPrefix } : {}) }) : null;
  function block() {
    let text;
    try { text = readFile(triggersPath, "utf8"); } catch (error) {
      if (error?.code === "ENOENT") return { entries: {} };
      return { unreadable: "could not be read" };
    }
    try {
      const doc = parseTriggersDocument(text, triggersPath);
      return { entries: doc.dispatchers ?? {}, rulesOff: doc.triggers.filter(isOff).map(asWritten).filter((t) => t.on.type === "watch").map((t) => t.on.id) };
    }
    catch (error) { return { invalid: true, ...(error?.newer === true ? { newer: true } : {}) }; }
  }
  async function stateOf(id, mode = "shadow") {
    if (!store) return null;
    if (mode === "workflow") {
      try {
        const [open, paused] = await Promise.all([workflows.open(id), store.pause(id)]);
        return { open: open.length, paused };
      } catch { return null; }
    }
    try {
      const [today, open, paused] = await Promise.all([store.day(id, utcDay(now())), store.openCount(id), store.pause(id)]);
      return { today, open, paused };
    } catch { return null; }
  }
  return {
    block,
    async list(role) {
      const read = block();
      if (!read.entries) return { ...read, rows: [] };
      const rows = [];
      for (const declaration of Object.values(read.entries)) rows.push(dispatcherForRole({ declaration, rulesOff: read.rulesOff, state: await stateOf(declaration.id, declaration.mode) }, role));
      return { rows, ...(store ? {} : { stateUnavailable: true }) };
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
              if (record) selected = { record, checkpointBytes: await workflows.checkpointBytes(id, wf) };
              else wfMissing = true;
            }
          } catch { recent = null; selected = null; }
        }
        return { row: dispatcherForRole({ declaration, rulesOff: read.rulesOff, state: await stateOf(id, "workflow"), workflows: recent, selected }, role), ...(recent === null ? { workflowsUnavailable: true } : {}), ...(wfMissing ? { wfMissing: true } : {}) };
      }
      let journal = null;
      if (store) { try { journal = await store.journal(id, { limit: DISPATCHER_JOURNAL_ROWS }); } catch { journal = null; } }
      return { row: dispatcherForRole({ declaration, rulesOff: read.rulesOff, state: await stateOf(id), journal }, role), ...(journal === null ? { journalUnavailable: true } : {}) };
    },
    async pauseOf(id) {
      if (!store) return { unreadable: "no-valkey" };
      try { return { row: await store.pause(id) }; } catch { return { unreadable: "error" }; }
    },
    async setPause(id, by) {
      if (!store) return { unreadable: "no-valkey" };
      try { await store.setPause(id, { by }); return { ok: true }; } catch { return { unreadable: "error" }; }
    },
    async clearPause(id) {
      if (!store) return { unreadable: "no-valkey" };
      try { return { ok: await store.clearPause(id) }; } catch { return { unreadable: "error" }; }
    },
    /** One workflow's record for an action's preview: `{ row }` (null when there is none) or `{ unreadable }`. */
    async workflowOf(id, wfId) {
      if (!workflows) return { unreadable: "no-valkey" };
      try { return { row: await workflows.read(id, wfId) }; } catch { return { unreadable: "error" }; }
    },
    /** A person's pause, resume or cancel of one workflow (the worker's `controlWorkflow`, one compare-and-set). */
    async controlWorkflow(declaration, wfId, action) {
      if (!workflows) return { unreadable: "no-valkey" };
      try { return await controlWorkflow(workflows, { dispatcher: declaration, wfId, action, now }); } catch { return { unreadable: "error" }; }
    },
  };
}
