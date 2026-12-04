/**
 * The dispatchers as the console reads them (issue #1097, DES-OPERATOR-CONSOLE "Dispatchers"): the `dispatchers` block of
 * the triggers file this console reads, each joined with its state in Valkey (`INT-DISPATCHER-STATE`): today's counts,
 * its pause and, on its own page, its journal.
 *
 * What each role is handed (`dispatcherForRole`): a viewer the declaration's words, the counts and each event's outcome
 * (its phase, the rule, the answer's option and probability, the proof word, the cost); an operator also the event's
 * bounded fields and a response id shortened for display. Nothing here writes; the pause and resume are
 * `console/dispatcher-actions.mjs`.
 */
import { readFileSync } from "node:fs";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { makeDispatcherStore, utcDay } from "@edgehero/pi-dispatch/dispatcher-store";
import { DISPATCHER_ID_RE } from "@edgehero/pi-dispatch/dispatcher-contract";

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

/** One dispatcher, its declaration and state, as `role` sees it. */
export function dispatcherForRole(row, role) {
  const { declaration: d } = row;
  return {
    id: d.id,
    purpose: d.purpose,
    mode: d.mode,
    inputs: d.inputs.map((input) => input.watchRule),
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
export function makeDispatchersService({ redis, triggersPath, now = Date.now, readFile = readFileSync, prefix = undefined } = {}) {
  const store = redis ? makeDispatcherStore(redis, { now, ...(prefix ? { prefix } : {}) }) : null;
  function block() {
    let text;
    try { text = readFile(triggersPath, "utf8"); } catch (error) {
      if (error?.code === "ENOENT") return { entries: {} };
      return { unreadable: "could not be read" };
    }
    try { return { entries: parseTriggersDocument(text, triggersPath).dispatchers ?? {} }; }
    catch (error) { return { invalid: true, ...(error?.newer === true ? { newer: true } : {}) }; }
  }
  async function stateOf(id) {
    if (!store) return null;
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
      for (const declaration of Object.values(read.entries)) rows.push(dispatcherForRole({ declaration, state: await stateOf(declaration.id) }, role));
      return { rows, ...(store ? {} : { stateUnavailable: true }) };
    },
    async one(id, role) {
      const why = dispatcherIdRefusal(id);
      if (why) return { refusal: why };
      const read = block();
      if (!read.entries) return { ...read };
      const declaration = Object.hasOwn(read.entries, id) ? read.entries[id] : undefined;
      if (!declaration) return { missing: true };
      let journal = null;
      if (store) { try { journal = await store.journal(id, { limit: DISPATCHER_JOURNAL_ROWS }); } catch { journal = null; } }
      return { row: dispatcherForRole({ declaration, state: await stateOf(id), journal }, role), ...(journal === null ? { journalUnavailable: true } : {}) };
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
  };
}
