/**
 * The console's residents (issue #1136, `INT-CONSOLE-STATE-API` "Residents and the lifecycle feed"): one row per entry
 * of the `residents` block of the triggers file this console reads, each joined with what the worker keeps of it in
 * Valkey (its status, its stored pause, its lease holder, its newest segments and, for a model side, its day's spend),
 * read through the worker's own reader (`readResidents`, `@edgehero/pi-dispatch/resident-view`) and never parsed here a
 * second way. The block is read by the worker's own loader (`parseTriggersDocument`), as `pi-dispatch resident list`
 * reads it, and never written: only a person changes it, in the triggers file.
 *
 * A deployment with no block, or an empty one, makes no Valkey read at all. A Valkey that did not answer leaves every
 * row it could not read as not known (`unreadable`), never as an empty list and never as a resident not started yet.
 *
 * What each role is handed (`residentsForRole`): an operator every fact but a path, which `/api/state` never carries;
 * a viewer no credential name, egress host, reason code (its status's, or why a segment ended) or who paused it
 * (ResidentsViewer's rule), while its state word and its stored pause's kind stay; an agent ids, times, counts and
 * closed words only (`agentResidents`), so a resident's purpose, its entry, its folder and exchange paths and its egress
 * hosts never reach a model.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { builtinClassifier, builtinModel } from "@edgehero/pi-dispatch/model-catalog";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { FLEET_CHAT_PAUSE_BY, RESIDENT_PAUSE_KINDS, RESIDENT_REFUSAL_REASONS, RESIDENT_SEGMENT_REASONS, RESIDENT_STATES, RESIDENT_STATUS_STALE_MS, RESIDENT_LOG_LINES_SHOWN, askResidentNewLimit, askResidentRestart, clearResidentPaused, listResidentLogs, readResidentAuditRows, readResidentFeedCopy, readResidentItemFiles, readResidentLogTail, readResidentPage, readResidentPagesManifest, readResidentPauses, readResidentReadsThisHour, readResidentNewLimit, readResidentRestart, readResidents, residentDayCrashed, residentDayGiven, residentDayLimit, residentElsewhereOf, residentEntryDigest, residentNameProblem, residentPageItemOf, residentPageQuestions, setResidentPaused } from "@edgehero/pi-dispatch/resident-view";
import { questionCueWords } from "@edgehero/pi-dispatch/question-contract";
import { makeQuestionStore, residentQuestionId, residentQuestionWordsOf } from "@edgehero/pi-dispatch/question-record";
import { isTodo, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { artifactSizeText } from "@edgehero/pi-dispatch/artifacts-record";
import { artifactFileHref, artifactPageHref } from "./artifact-links.mjs";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { RESIDENT_MESSAGES_KEPT, makeResidentMessages, residentMessagesOrderKey } from "@edgehero/pi-dispatch/resident-messages";
import { queueErrorsOf } from "./words.mjs";

/** How many of its newest feed lines and audit rows a page reads: what it did today is counted from them, so a full answer is a floor (`residentToday`). */
export const RESIDENT_PAGE_ROWS = 200;
/** The bound on each Valkey command of a page's read of the residents, and on the whole read beside the snapshot's own. */
export const RESIDENTS_COMMAND_MS = 1_000;
export const RESIDENTS_READ_MS = 2_000;

/** The reasons a resident's status and segments name, the closed words an agent may read beside its state. */
const RESIDENT_REASONS = new Set([...RESIDENT_REFUSAL_REASONS, ...RESIDENT_SEGMENT_REASONS, ...RESIDENT_PAUSE_KINDS, "kill-switch"]);
const ID = /^[A-Za-z0-9_][A-Za-z0-9._:@/+-]{0,199}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const codeOf = (e) => (typeof e?.code === "string" && /^[A-Z][A-Z0-9_]{0,31}$/.test(e.code) ? e.code : "error");

/**
 * Issue #1266: one call of the worker's message store, bounded: the store never throws (a fault is `{ error }`), and one
 * Valkey did not answer within `ms` is `{ error: "ETIMEDOUT" }`, which for a write means it may or may not have landed.
 */
function boundedStore(promise, ms) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, ms, { error: "ETIMEDOUT" });
    timer.unref?.();
  });
  return Promise.race([Promise.resolve(promise).catch(() => ({ error: "error" })), late]).finally(() => clearTimeout(timer));
}

/**
 * The `residents` block of the triggers file, by the worker's loader: `{ entries }` (an empty object for a file with no
 * block, or none at all), `{ unreadable: code }` for a file that is there and could not be read, `{ invalid: true }`
 * (and `newer` for a file a newer pi-dispatch wrote) for one the loader refuses. Never throws.
 */
export function readResidentsBlock({ triggersPath, fs = nodeFs } = {}) {
  if (typeof triggersPath !== "string" || triggersPath === "") return { entries: {} };
  let text;
  try {
    text = fs.readFileSync(triggersPath, "utf8");
  } catch (error) {
    return error?.code === "ENOENT" ? { entries: {} } : { unreadable: codeOf(error) };
  }
  try {
    return { entries: parseTriggersDocument(text, triggersPath).residents ?? {}, text };
  } catch (error) {
    return { invalid: true, ...(error?.newer === true ? { newer: true } : {}) };
  }
}

/** Whether `ref` names a decision model: a classifier the built-in catalog files under its provider. */
function isDecisionModel(ref) {
  try {
    const { provider, model } = splitModelEntry(ref);
    return Boolean(builtinClassifier(provider, model));
  } catch {
    return false;
  }
}

/**
 * A listed model's input rate in dollars per million tokens, as pi's pinned catalog prices it (issue #1167, the resident
 * page's What it gets): a decision model's from its classifier entry, a chat model's from its own; null where the
 * catalog does not price it (an overlay's model, whose rate the overlay holds). A rate is the catalog's, never a word of
 * the entry's, so every role may read it.
 */
export function residentModelRate(ref, decision = false) {
  try {
    const { provider, model } = splitModelEntry(ref);
    const rate = (decision ? builtinClassifier(provider, model) : builtinModel(provider, model))?.cost?.input;
    return typeof rate === "number" && Number.isFinite(rate) && rate >= 0 ? rate : null;
  } catch {
    return null;
  }
}

/** What the console shows of one validated entry: the worker's normalized fields, and its digest as the supervisor takes it. */
export function residentEntryFacts(entry) {
  return {
    name: entry.name,
    purpose: entry.purpose,
    worker: entry.worker,
    venue: entry.venue,
    side: entry.side,
    memMiB: entry.memMiB,
    cpuCenti: entry.cpuCenti,
    project: entry.project ?? null,
    models: (entry.models ?? []).map((ref) => ({ ref, decision: isDecisionModel(ref) })),
    keys: Object.keys(entry.secrets ?? {}).sort(),
    secretsProfile: entry.secretsProfile ?? null,
    forge: entry.forge ? { profile: entry.forge.profile, host: entry.forge.host } : null,
    egress: [...(entry.egress ?? [])],
    // Issue #1605: the logins a person chose for it, by id, which Connections says it uses.
    ...(entry.logins ? { logins: { ...entry.logins } } : {}),
    privateEndpoints: [...(entry.privateEndpoints ?? [])],
    exchange: entry.exchange ? { with: entry.exchange.with, out: entry.exchange.out, in: entry.exchange.in } : null,
    folder: entry.folder,
    reads: { triggers: [...(entry.reads?.triggers ?? [])], repos: [...(entry.reads?.repos ?? [])], folders: [...(entry.reads?.folders ?? [])] },
    heartbeatS: entry.heartbeat === false ? null : entry.heartbeat?.missedAfterSeconds ?? null,
    restart: { maxRestarts: entry.restart.maxRestarts, withinMinutes: entry.restart.withinMinutes },
    dayHoldMicros: entry.dayHoldMicros ?? null,
    // Issue #1162: the pages outlet's limits as the entry sets them, or null where it has none; issue #1166: whether its
    // living page may ask questions.
    pages: entry.pages ? { maxFiles: entry.pages.maxFiles ?? null, maxFileMb: entry.pages.maxFileMb ?? null, questions: entry.pages.questions === true } : null,
    digest: residentEntryDigest(entry),
    // Issue #1359: whether it declares messages, a closed fact an agent's Messages tab reads (its load reads no file).
    declaresMessages: Boolean(entry.messages),
    // Issue #1292: the fleet chat (the one entry with `console: true`), which the resident lists leave out.
    ...(entry.console === true ? { console: true } : {}),
  };
}

/** `promise`, or what `late()` answers once `ms` have passed; the timer is cleared when the answer comes. */
function within(promise, ms, late) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(late()), ms);
    }),
  ]);
}

/**
 * The residents as the snapshot carries them: `{ state, rows, unreadable }`. `state` is `none` (no block, or an empty
 * one: nothing read from Valkey), `read`, `file-unreadable` (`code`) or `file-invalid` (`newer`); `unreadable` the first
 * read Valkey did not answer, or null. Each row is `{ name, entry, status, paused, lease, segments, elsewhere, spend? }`:
 * `entry` the entry's facts (`residentEntryFacts`), `elsewhere` the worker's rule over the lease and the status at `now`
 * (`residentElsewhereOf`, issue #1153), the rest `readResidents`' own. `read` is a seam for a test. Never throws.
 */
export async function readResidentsView({ triggersPath, redis, fs = nodeFs, now = Date.now(), commandMs = RESIDENTS_COMMAND_MS, totalMs = RESIDENTS_READ_MS, read = readResidents } = {}) {
  const block = readResidentsBlock({ triggersPath, fs });
  if (block.unreadable) return { state: "file-unreadable", code: block.unreadable, rows: [], unreadable: null };
  if (block.invalid) return { state: "file-invalid", newer: block.newer === true, rows: [], unreadable: null };
  const names = Object.keys(block.entries);
  if (names.length === 0) return { state: "none", rows: [], unreadable: null };
  const facts = Object.fromEntries(names.map((name) => [name, residentEntryFacts(block.entries[name])]));
  const empty = () => ({ residents: names.map((name) => ({ name, paused: null, status: null, lease: null, segments: [] })), unreadable: "ETIMEDOUT" });
  let got;
  try {
    got = redis ? await within(read(redis, names, { boundMs: commandMs, spendFor: names.filter((n) => facts[n].side === "model"), pageFor: names.filter((n) => facts[n].pages !== null), now }), totalMs, empty) : { ...empty(), unreadable: "unavailable" };
  } catch (error) {
    got = { ...empty(), unreadable: codeOf(error) };
  }
  const byName = new Map((got?.residents ?? []).map((row) => [row.name, row]));
  const rows = names.map((name) => {
    const row = byName.get(name) ?? { paused: null, status: null, lease: null, segments: [] };
    const status = row.status ?? null;
    const lease = row.lease ?? null;
    // Issue #1153: where it runs elsewhere, judged once, at the read, by the worker's rule, the status's age included.
    const elsewhere = residentElsewhereOf({ entry: facts[name], lease, status, now });
    return { name, entry: facts[name], status, paused: row.paused ?? null, lease, segments: Array.isArray(row.segments) ? row.segments : [], elsewhere, ...(row.spend !== undefined ? { spend: row.spend } : {}), ...(row.page !== undefined ? { page: row.page } : {}) };
  });
  return { state: "read", rows, unreadable: got?.unreadable ?? null };
}

/**
 * One resident's stored pause, for a resume's preview: `{ row }` (the stored row with its `raw`, which the resume
 * compares, or null for none), or `{ unreadable: code }`. Through the worker's reader.
 */
export async function readStoredPause(redis, name, { boundMs = RESIDENTS_COMMAND_MS } = {}) {
  const read = await readResidentPauses(redis, { boundMs });
  if (read.unreadable) return { unreadable: read.unreadable };
  return { row: read.pauses?.[name] ?? null };
}

/** The console's own states beside the worker's closed ones: no status in a day and none ever, one with closed segments, and not read. */
export const RESIDENT_CONSOLE_STATES = Object.freeze(["not-started", "no-word", "unknown"]);

/**
 * What a row's state is, as the console says it: `elsewhere` where the worker's rule says another worker holds its lease
 * and that holder has said nothing fresh (`residentElsewhereOf` at the read, the row's `elsewhere` with `said` false,
 * issue #1153: a worker without the lease writes no status, so no row says it); else the status's closed word, the
 * holder's own where it holds the lease elsewhere; where Valkey answered and holds no status row (none written in the
 * last day), `no-word` for a name with closed segments (its worker ran it and has said nothing since) and `not-started`
 * for one with none; or `unknown` where Valkey did not answer every read.
 */
export function residentStateOf(row, view) {
  if (row?.elsewhere && row.elsewhere.said !== true) return "elsewhere";
  if (row?.status && RESIDENT_STATES.includes(row.status.state)) return row.status.state;
  if (view?.unreadable) return "unknown";
  return Array.isArray(row?.segments) && row.segments.length > 0 ? "no-word" : "not-started";
}

/**
 * The states in which a resident keeps a container or is about to: its lease must be held, or its status is only what
 * was last said. Needs a look says a spent hold only of a resident in one of them (issue #1157): one that runs without
 * its model key.
 */
export const RESIDENT_KEEPING_STATES = Object.freeze(["starting", "running", "restarting"]);
const KEEPING = new Set(RESIDENT_KEEPING_STATES);

/**
 * Whether a row's status is only what its worker last said, not what holds now (issue #1136): its `at` older than the
 * worker's write cadence allows (`RESIDENT_STATUS_STALE_MS`, at least three missed writes), or a state that keeps a
 * container whose lease is gone. A page then draws "its worker last said <state> at <time>", with no live heartbeat age
 * and no uptime that keeps growing from a frozen row. `unknown` is the snapshot's own mark: a lease that was not read is
 * not a lease that is gone. Takes a row of `residentsForRole` or of `agentResidents`.
 */
export function residentLastSaid(r, { now, unknown = false } = {}) {
  if (!RESIDENT_STATES.includes(r?.state)) return false;
  const at = typeof r.at === "string" ? Date.parse(r.at) : NaN;
  if (Number.isFinite(at) && Number.isFinite(now) && now - at > RESIDENT_STATUS_STALE_MS) return true;
  return KEEPING.has(r.state) && r.lease === null && !unknown;
}

/**
 * Whether a crash took today's hold of a row of `readResidents`, so it runs with no key until 00:00 UTC and a person may give
 * it a new limit for today (issue #1906): the ledger says so, or its worker runs it keyless on a day whose hold was raised
 * above what the crash took.
 */
export function residentDayLost(row) {
  const hold = row?.entry?.dayHoldMicros, s = row?.spend;
  if (!Number.isSafeInteger(hold) || !s || s.unreadable || s.unknown) return false;
  const said = row.status?.reason === "hold-spent" && typeof row.status.at === "string" && row.status.at.slice(0, 10) === s.day;
  return residentDayCrashed(s, hold) || (said && s.spent === false && s.heldMicros === 0 && (s.crashedMicros > 0 || residentDayGiven(s)));
}

/**
 * The day's spend as each role reads it: `{ day, holdMicros, settledMicros, heldMicros, spent }`,
 * `{ day, holdMicros, unknown: true, spent }`, or null without a hold. `spent` is the worker's word, never a sum: true
 * where the day ledger's `spent` mark is set or the status says `hold-spent` on the same UTC day, false where the
 * ledger was read without the mark, null where neither could say. Settled plus held equals the hold while a segment
 * holds its key, and a spent day may have money left over, so no arithmetic stands in for it. `crashed: true` (issue
 * #1889) is on a day whose hold went to a segment that ended without its signed last line (`residentDayCrashed`): no
 * segment of it gets a key either, so it reads as spent, and an operator reads why. A viewer and an agent read no crash
 * here, as in no other fact of a resident.
 */
function spendOf(row, { operator = false } = {}) {
  const hold = row.entry?.dayHoldMicros;
  if (!Number.isSafeInteger(hold)) return null;
  const s = row.spend;
  const day = typeof s?.day === "string" ? s.day : null;
  const said = row.status?.reason === "hold-spent" && day !== null && typeof row.status.at === "string" && row.status.at.slice(0, 10) === day;
  const mark = s && !s.unreadable && typeof s.spent === "boolean" ? s.spent : null;
  const spent = mark === true || said ? true : mark === false ? false : null;
  if (!s || s.unreadable || s.unknown || !Number.isSafeInteger(s.settledMicros) || !Number.isSafeInteger(s.heldMicros)) return { day, holdMicros: hold, unknown: true, spent };
  // `said` with no mark: still without its key for a crash, also after its day hold was raised above what the crash took.
  const crashed = residentDayLost(row);
  // Issue #1906: with what a person's new limit took out of the count (`moreMicros`), so what is settled is never read against less.
  return { day, holdMicros: residentDayLimit(s, hold), settledMicros: s.settledMicros, heldMicros: s.heldMicros, ...(s.moreMicros > 0 ? { moreMicros: s.moreMicros } : {}), spent: crashed ? true : spent, ...(crashed && operator ? { crashed: true } : {}) };
}

/**
 * A running resident's grant that a check found not holding (issue #1152, the status's `egress.lost`), as a role reads
 * it, or null: `at` (since when) and `stayed` (whether the proxy stayed on its network without the grant, so the resident
 * may reach more than its own hosts, rather than nothing) for every role; why it failed and why the proxy stayed are
 * reason codes, an operator's alone.
 */
function egressLostOf(lost, operator) {
  if (!lost || typeof lost.at !== "string" || !ISO.test(lost.at)) return null;
  const detach = lost.detach === "blocked" || lost.detach === "failed" ? lost.detach : null;
  return { at: lost.at, stayed: detach !== null, ...(operator ? { why: lost.why ?? null, detach } : {}) };
}

/**
 * Since when no check could read a running resident's egress proxy (issue #1158, the status's `egressUnread`), as every
 * role reads it, or null: `{ since }`, a time alone, since the check's word (`proxy-unread`) is the fact itself.
 */
function egressUnreadOf(unread) {
  return unread && typeof unread.since === "string" && ISO.test(unread.since) ? { since: unread.since } : null;
}

/**
 * Whether a resident is stopped after an exit 2 (issue #1136's need): paused, with its stored pause's kind `exit-2`, or
 * its status's reason `exit-2` while that pause is not stored (its read failed, its store failed and waits for the next
 * tick, or a Resume cleared it a tick ago). Every role's row carries the answer as `exit2` (issue #1157), a boolean, so
 * a viewer's row, which holds no reason code, is judged by the same rule as the snapshot's.
 */
const stoppedOnExit2 = (state, pausedKind, reason) => state === "paused" && (pausedKind === "exit-2" || reason === "exit-2");

/** A segment summary as a role reads it: why it ended is a reason code, an operator's alone. */
const segmentOf = (s, operator) => ({ segment: s.segment, host: s.host, startedAt: s.startedAt, endedAt: s.stoppedAt, ...(operator ? { reason: s.reason } : {}), reservedMicros: s.reservedMicros, settledMicros: s.settledMicros, basis: s.basis });

/**
 * The snapshot's residents for `role` ("operator" or "viewer"; an agent's are `agentResidents`): what `/api/state`
 * answers, and what a page that is not an operator's draws from. Never a path, for any role, and its purpose, its
 * operator's own words, for an operator alone (issue #1176): a viewer's row has no `purpose` key.
 */
export function residentsForRole(view, role) {
  const operator = role === "operator";
  const rows = (Array.isArray(view?.rows) ? view.rows : []).map((row) => {
    const e = row.entry ?? {};
    const s = row.status;
    const state = residentStateOf(row, view);
    return {
      name: row.name,
      // Issue #1176: its purpose is its operator's words, read by an operator alone (never a viewer or an agent).
      ...(operator ? { purpose: e.purpose ?? null } : {}),
      host: e.worker ?? null,
      venue: e.venue ?? null,
      side: e.side ?? null,
      project: e.project ?? null,
      memMiB: count(e.memMiB),
      cpuCenti: count(e.cpuCenti),
      state,
      ...(operator ? { reason: s?.reason ?? null } : {}),
      // Issue #1157: stopped after an exit 2, for every role, so both Needs lists judge this row by one rule.
      exit2: stoppedOnExit2(state, row.paused?.kind, s?.reason),
      at: s?.at ?? null,
      reportedBy: s?.host ?? null,
      segment: s?.segment ? { number: s.segment.number, startedAt: s.segment.startedAt } : null,
      heartbeatAgeMs: s ? s.heartbeatAgeMs : null,
      heartbeatS: e.heartbeatS ?? null,
      restarts: s ? s.restarts : null,
      restartsMax: e.restart?.maxRestarts ?? null,
      restartsWithinMinutes: e.restart?.withinMinutes ?? null,
      // Issue #1153: where it runs elsewhere, from its lease: the holder's name, and `lease` or `twin`.
      elsewhere: row.elsewhere ? { host: row.elsewhere.host, why: row.elsewhere.why } : null,
      egressLost: egressLostOf(s?.egress?.lost, operator),
      egressUnread: egressUnreadOf(s?.egressUnread),
      // Issue #1218: the running segment's subscription login (its providers, and whether every call is notional), or null.
      login: s?.login && Array.isArray(s.login.providers) ? { providers: s.login.providers.filter((p) => word(p) !== null).slice(0, 4), notional: s.login.notional === true } : null,
      // Issue #1266: whether its worker delivers its messages, from its status (`messages: { people }`, written only by a
      // worker that does, while its entry declares them), or null: an earlier worker's status, or none. A closed fact.
      messages: s?.messages !== null && typeof s?.messages === "object" ? { people: s.messages.people === true } : null,
      spend: spendOf(row, { operator }),
      // Issue #1906: a new limit an operator asked for today that its worker did not give, and the closed word why.
      ...(operator ? { newLimit: typeof s?.newLimit?.at === "string" && ISO.test(s.newLimit.at) && word(s.newLimit.refused) !== null ? { at: s.newLimit.at, refused: s.newLimit.refused } : null } : {}),
      models: (e.models ?? []).map((m) => ({ ref: m.ref, decision: m.decision })),
      ...(operator ? { credentials: [...(e.keys ?? []), ...(e.secretsProfile ? [e.secretsProfile] : []), ...(e.forge ? [e.forge.profile] : [])], forge: e.forge ? { profile: e.forge.profile, host: e.forge.host } : null, egress: [...(e.egress ?? [])] } : { forge: e.forge ? { host: e.forge.host } : null }),
      exchange: e.exchange ? { with: e.exchange.with } : null,
      // Issue #1162: whether its entry switches the pages outlet on; what it holds is the resident page's own read.
      pagesOn: e.pages !== null && e.pages !== undefined,
      // Issue #1164: its living page's head as this role reads it (`residentPageHeadFor`), null without `pages`.
      page: residentPageHeadFor(row, operator ? "operator" : "viewer"),
      // Issue #1234: a viewer reads no name, but whether the fleet chat paused it is no person's name, so it is kept.
      paused: row.paused ? { kind: row.paused.kind, at: row.paused.at, ...(operator ? { by: row.paused.by, ...(row.paused.for ? { for: row.paused.for } : {}) } : row.paused.by === FLEET_CHAT_PAUSE_BY ? { by: FLEET_CHAT_PAUSE_BY } : {}) } : null,
      lease: row.lease ? { host: row.lease.host, generation: row.lease.generation } : null,
      // A row without its segments read is drawn with none, as an agent's is, never a page that throws: Overview draws
      // every row it is handed since issue #1168.
      segments: (Array.isArray(row.segments) ? row.segments : []).map((seg) => segmentOf(seg, operator)),
      // Issue #1292: the fleet chat, for every role (a closed fact, never a word of the entry's): the resident lists
      // leave it out, and where it is shown it is marked as the fleet chat.
      ...(e.console === true ? { fleetChat: true } : {}),
    };
  });
  return { state: view?.state ?? "none", unknown: Boolean(view?.unreadable), rows };
}

const word = (v) => (typeof v === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v) ? v : null);
const id = (v) => (typeof v === "string" && ID.test(v) ? v : null);
const time = (v) => (typeof v === "string" && ISO.test(v) ? v : null);
const micros = (v) => (v === null ? null : count(v));

/**
 * The residents an agent reads (issue #1136, `INT-CONSOLE-STATE-API`): each row rebuilt by name
 * from ids, times, counts and closed words, and nothing else. A resident's purpose, its entry, its folder and exchange
 * paths, its egress hosts, its credential names and who paused it are never among them. Takes the snapshot's
 * residents, or a `/api/state` document's (`residentsForRole`'s), whichever it is handed.
 */
export function agentResidents(value) {
  const rows = (Array.isArray(value?.rows) ? value.rows : []).map((row) => {
    const status = row.status;
    const entry = row.entry;
    const state = entry ? residentStateOf(row, value) : RESIDENT_STATES.includes(row.state) || RESIDENT_CONSOLE_STATES.includes(row.state) ? row.state : null;
    const reason = word(entry ? status?.reason : row.reason);
    const segment = entry ? status?.segment : row.segment;
    const spend = entry ? spendOf(row) : row.spend;
    const lost = entry ? egressLostOf(status?.egress?.lost, true) : row.egressLost;
    const unread = egressUnreadOf(entry ? status?.egressUnread : row.egressUnread);
    const away = row.elsewhere;
    return {
      name: id(row.name),
      host: id(entry ? entry.worker : row.host),
      venue: word(entry ? entry.venue : row.venue),
      side: word(entry ? entry.side : row.side),
      project: id(entry ? entry.project : row.project),
      memMiB: count(entry ? entry.memMiB : row.memMiB),
      cpuCenti: count(entry ? entry.cpuCenti : row.cpuCenti),
      state,
      reason: reason !== null && RESIDENT_REASONS.has(reason) ? reason : null,
      // Issue #1157: a boolean, from the snapshot's rule or the document's own answer.
      exit2: entry ? stoppedOnExit2(state, row.paused?.kind, status?.reason) : state === "paused" && row.exit2 === true,
      at: time(entry ? status?.at : row.at),
      segment: segment ? { number: count(segment.number), startedAt: time(segment.startedAt) } : null,
      heartbeatAgeMs: count(entry ? status?.heartbeatAgeMs : row.heartbeatAgeMs),
      // The entry's counts an agent's page needs to say true things: the beat a missed one is judged by (none: only the
      // container's exit is watched) and the restart window.
      heartbeatS: count(entry ? entry.heartbeatS : row.heartbeatS),
      restarts: count(entry ? status?.restarts : row.restarts),
      restartsMax: count(entry ? entry.restart?.maxRestarts : row.restartsMax),
      restartsWithinMinutes: count(entry ? entry.restart?.withinMinutes : row.restartsWithinMinutes),
      elsewhere: away && id(away.host) && (away.why === "lease" || away.why === "twin") ? { host: id(away.host), why: away.why } : null,
      // Issue #1152: closed words and a time only; a viewer's document carries no why, and none is made up here.
      egressLost: lost && time(lost.at) ? { at: time(lost.at), stayed: lost.stayed === true, why: word(lost.why ?? null), detach: lost.detach === "blocked" || lost.detach === "failed" ? lost.detach : null } : null,
      // Issue #1158: a time only.
      egressUnread: unread,
      spend: spend ? { day: typeof spend.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(spend.day) ? spend.day : null, holdMicros: micros(spend.holdMicros ?? null), ...(spend.unknown ? { unknown: true } : { settledMicros: micros(spend.settledMicros ?? null), heldMicros: micros(spend.heldMicros ?? null) }), spent: typeof spend.spent === "boolean" ? spend.spent : null, ...(spend.crashed === true ? { crashed: true } : {}) } : null,
      models: ((entry ? entry.models : row.models) ?? []).map((m) => ({ ref: typeof m?.ref === "string" && /^[A-Za-z0-9@~][A-Za-z0-9_./:@~+-]{0,299}$/.test(m.ref) ? m.ref : null, decision: m?.decision === true })),
      exchange: (entry ? entry.exchange : row.exchange) ? { with: id((entry ? entry.exchange : row.exchange).with) } : null,
      paused: row.paused ? { kind: RESIDENT_PAUSE_KINDS.includes(row.paused.kind) ? row.paused.kind : null, at: time(row.paused.at) } : null,
      lease: row.lease ? { host: id(row.lease.host), generation: count(row.lease.generation) } : null,
      segments: (Array.isArray(row.segments) ? row.segments : []).map((s) => ({ segment: count(s.segment), host: id(s.host), startedAt: time(s.startedAt), endedAt: time(s.stoppedAt ?? s.endedAt), reason: RESIDENT_SEGMENT_REASONS.includes(s.reason) ? s.reason : null, reservedMicros: micros(s.reservedMicros ?? null), settledMicros: micros(s.settledMicros ?? null), basis: word(s.basis) })),
      // Issue #1164: its living page as ids, times, counts and closed words, never the resident's words.
      page: agentPageOf(entry ? residentPageHeadFor(row, "operator") : row.page),
      // Issue #1292: whether it is the fleet chat, a boolean from the entry or the document's own answer.
      ...((entry ? entry.console === true : row.fleetChat === true) ? { fleetChat: true } : {}),
      // Issue #1359: whether its entry declares messages, a boolean the same way, so its Messages tab says it declares none
      // rather than counting a thread it cannot have.
      ...((entry ? entry.declaresMessages === true : row.messages === true) ? { messages: true } : {}),
    };
  });
  return { state: word(value?.state) ?? "none", unknown: Boolean(value?.unreadable ?? value?.unknown), rows };
}

// ── Issue #1164: a resident's living page ────────────────────────────────────────────────────────────────────────────

/** How long a running resident's page may go without changing before its state reads stale. */
export const RESIDENT_PAGE_STALE_MS = 10 * 60_000;
const PAGE_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const PAGE_TONES = new Set(["ok", "attention", "failed", "idle"]);
const countsOf = (c) => (c && typeof c === "object" ? Object.fromEntries(["blocks", "numbers", "tables", "rows", "lists", "texts", "questions"].map((k) => [k, count(c[k] ?? (k === "questions" ? 0 : undefined))])) : null);

/**
 * A row's living page head as `role` reads it (`/api/state`), from the worker's read (`readResidents`' `page`): null for an
 * entry without `pages`; `{ unknown: true }` where Valkey did not answer; `{ absent: true }` where no page was published;
 * else `{ tone, updatedAt, readAt, counts, refusal }` (`refusal` `{ reason, at }` or null), and for an operator alone the
 * resident's `summary`, its words. A viewer reads the state, the times and the closed words, never the resident's words.
 */
export function residentPageHeadFor(row, role) {
  if (!row?.entry?.pages && row?.page === undefined) return null;
  const p = row?.page;
  if (!p) return row?.entry?.pages ? { absent: true } : null;
  if (p.unreadable) return { unknown: true };
  if (p.absent) return { absent: true };
  const head = p.head ?? null;
  return {
    tone: PAGE_TONES.has(head?.tone) ? head.tone : null,
    updatedAt: typeof head?.updatedAt === "string" && PAGE_ISO.test(head.updatedAt) ? head.updatedAt : null,
    readAt: typeof p.readAt === "string" && PAGE_ISO.test(p.readAt) ? p.readAt : null,
    counts: countsOf(head?.counts),
    refusal: p.refusal && typeof p.refusal.reason === "string" ? { reason: p.refusal.reason, at: p.refusal.at ?? null } : null,
    ...(role === "operator" ? { summary: typeof head?.summary === "string" ? head.summary : null } : {}),
  };
}

/** A head as an agent reads it: the counts, the times and the closed words, rebuilt by name, or null. */
function agentPageOf(head) {
  if (!head || typeof head !== "object") return null;
  if (head.unknown) return { unknown: true };
  if (head.absent) return { absent: true };
  const at = (v) => (typeof v === "string" && PAGE_ISO.test(v) ? v : null);
  return { tone: PAGE_TONES.has(head.tone) ? head.tone : null, updatedAt: at(head.updatedAt), readAt: at(head.readAt), counts: countsOf(head.counts), refusal: head.refusal && word(head.refusal.reason) ? { reason: word(head.refusal.reason), at: at(head.refusal.at) } : null };
}

/**
 * Which of the seven states a resident's page is in (issue #1164), PURE over its row as a page or `/api/state` holds it
 * (`residentsForRole`'s or `agentResidents`', whose `page` is a head and whose `state` is the resident's) and `now`:
 *   - `off`: its entry has no `pages`;  `unknown`: Valkey did not answer;  `none`: switched on, no page published yet;
 *   - `refused`: the last read was refused (`refusal`), the last good page still there beside the reason;
 *   - `stopped`: the resident does not run here now (one drawn Runs elsewhere or Not known may run on its lease
 *     holder), its page as last published;
 *   - `stale`: it runs and its page has not changed for `RESIDENT_PAGE_STALE_MS` (the worker's time of its last change);
 *   - `live`: otherwise.
 * Answers `{ state, ...the head }`, never blank.
 */
export function residentPageState(row, { now } = {}) {
  const head = row?.page;
  if (!head) return { state: row?.pagesOn === false || head === null ? "off" : "unknown" };
  if (head.unknown) return { state: "unknown" };
  if (head.absent) return { state: "none" };
  if (head.refusal) return { state: "refused", ...head };
  if (!["starting", "running", "restarting"].includes(row?.state)) return { state: "stopped", ...head };
  const read = typeof head.readAt === "string" ? Date.parse(head.readAt) : NaN;
  if (!Number.isFinite(read) || (Number.isFinite(now) && now - read > RESIDENT_PAGE_STALE_MS)) return { state: "stale", ...head };
  return { state: "live", ...head };
}

/**
 * A resident's full page from Valkey, for its own page (issue #1164): the worker's reader with the page itself
 * (`readResidentPage`, judged again by this release's rules), or `{ unreadable }`. Never for an agent's load.
 */
export async function readResidentLivingPage(redis, name, { boundMs = RESIDENTS_COMMAND_MS, read = readResidentPage, known = null } = {}) {
  if (!redis || residentNameProblem(name) !== null) return { unreadable: "unavailable" };
  try {
    return await read(redis, name, { full: true, boundMs, ...(known !== null ? { known } : {}) });
  } catch (error) {
    return { unreadable: codeOf(error) };
  }
}

/**
 * Issue #1263: how many items a resident's worker read for it this UTC hour (`readResidentReadsThisHour`), for its page's
 * Forge read row: `{ count }`, or `{ unreadable }` where Valkey did not answer within `boundMs`, which the row says as
 * not known and never as 0. Never throws.
 */
export async function readResidentForgeReads(redis, name, { boundMs = RESIDENTS_COMMAND_MS, now = Date.now(), read = readResidentReadsThisHour } = {}) {
  if (!redis || residentNameProblem(name) !== null) return { unreadable: "unavailable" };
  let timer;
  try {
    return await Promise.race([read(redis, name, { now }), new Promise((resolve) => { timer = setTimeout(() => resolve({ unreadable: "ETIMEDOUT" }), boundMs); })]);
  } catch (error) {
    return { unreadable: codeOf(error) };
  } finally {
    clearTimeout(timer);
  }
}

/** Whether `repo` (`<forge>:<owner>/<name>`) is one the entry `reads`, compared as the feed compares a repository. */
const readsRepo = (reads, repo) => (reads?.repos ?? []).some((r) => typeof r === "string" && r.toLowerCase() === repo.toLowerCase());

/**
 * Whether a living page's item (`<forge>:<owner>/<name>#<n>`) links to its forge (issue #1167): only an item of a
 * repository the entry `reads`. The one rule for a table's item and a question's, so neither links a repository the
 * resident does not read.
 */
export function residentItemLinked(reads, item) {
  const of = residentPageItemOf(item);
  return of !== null && of !== undefined && readsRepo(reads, of.repo);
}

/**
 * A resident's full page per role (issue #1164), PURE over the full page (`readResidentLivingPage`'s), the entry's facts
 * and the role, beside `residentPageState`'s state; the resident page's "Its page" card draws it (issue #1167):
 *   - an agent: null (its `/api/state` row has the head's ids and counts);
 *   - a viewer: `{ tone, updatedAt, readAt, refusal }`, never a word the resident wrote;
 *   - an operator: those, `summary`, and `blocks` in the console's order (numbers first, then the rest as the resident
 *     ordered them), each cell as it was written and, for an item or a run, `link`: an item's link only for a repository
 *     the entry `reads` (`{ item, repo, number, href: null, linked }`, the console builds the forge's address), a run's
 *     only where `runExists(id)` says it exists (`{ job, linked }`). The words are the resident's, to be drawn escaped.
 * A page the reader could not take (`unknown`) has no block.
 */
export function residentPageView(read, { role, reads = null, runExists = () => false } = {}) {
  if (role === "agent") return null;
  const page = read?.page ?? null;
  const base = { tone: page?.tone ?? read?.head?.tone ?? null, updatedAt: page?.updatedAt ?? read?.head?.updatedAt ?? null, readAt: read?.readAt ?? null, refusal: read?.refusal ?? null };
  if (role !== "operator") return base;
  if (!page) return { ...base, summary: read?.head?.summary ?? null, blocks: [] };
  const cell = (c) => {
    if (c && typeof c === "object" && typeof c.item === "string") {
      const item = residentPageItemOf(c.item);
      return { item: c.item, repo: item?.repo ?? null, number: item?.number ?? null, linked: residentItemLinked(reads, c.item) };
    }
    if (c && typeof c === "object" && typeof c.job === "string") return { job: c.job, linked: runExists(c.job) === true };
    return c;
  };
  const blocks = page.blocks.map((b) => (b.type === "table" ? { ...b, rows: b.rows.map((r) => r.map(cell)) } : b));
  return { ...base, summary: page.summary, blocks: [...blocks.filter((b) => b.type === "numbers"), ...blocks.filter((b) => b.type !== "numbers")] };
}

// ── Issue #1166: a resident's questions ─────────────────────────────────────────────────────────────────────────────

/**
 * How many open questions each resident asks now, from the snapshot's parked rows (`readParkedRuns`' resident rows):
 * `{ read, counts, todos }`, `counts` a Map of name to its count, `todos` of how many of those are To dos (issue #1462), `read`
 * false where the parked list was not read (then no count is known, never 0). A To do a person holds until a day that has not
 * come at `now` asks nobody, as Home's Needs you leaves it out (`todoHeld`). For Needs a look and Home's Always on.
 */
export function residentAsks(snapshot, { now = null } = {}) {
  const read = Array.isArray(snapshot?.parked) && !snapshot.parkedUnreachable;
  const counts = new Map();
  const todos = new Map();
  if (read) {
    for (const p of snapshot.parked) {
      if (typeof p?.resident !== "string" || p.answered === true || todoHeld(p.question, now) !== null) continue;
      counts.set(p.resident, (counts.get(p.resident) ?? 0) + 1);
      if (isTodo(p.question)) todos.set(p.resident, (todos.get(p.resident) ?? 0) + 1);
    }
  }
  return { read, counts, todos };
}

/** What one resident asks, in words: "a question", "2 questions and a To do" (issue #1462), from `residentAsks`' counts. */
export function residentAsksText(asks, name) {
  const n = asks?.counts?.get(name) ?? 0;
  const todos = asks?.todos?.get(name) ?? 0;
  const parts = [n - todos > 0 ? (n - todos === 1 ? "a question" : `${n - todos} questions`) : null, todos > 0 ? (todos === 1 ? "a To do" : `${todos} To dos`) : null].filter(Boolean);
  return parts.join(" and ");
}

/**
 * A resident's question records for its page (issue #1166, the resident page's read since issue #1167): the records of the page's
 * question blocks, by the block's key (`residentQuestionId`), read by id in one read: `{ records }`, a Map of key to the
 * record as the store hands it (null for none yet, `{ newer: true }` for one a newer release wrote), or `{ unreadable }`.
 * An operator's read: the records hold the words. Never throws.
 */
export async function readResidentQuestions(redis, name, page, { boundMs = RESIDENTS_COMMAND_MS, prefix } = {}) {
  if (!redis || residentNameProblem(name) !== null) return { unreadable: "unavailable" };
  const keys = residentPageQuestions(page).map((q) => q.key);
  if (keys.length === 0) return { records: new Map() };
  try {
    const store = makeQuestionStore({ redis, ...(typeof prefix === "string" ? { prefix } : {}) });
    const ids = keys.map((key) => residentQuestionId(name, key));
    const got = await within(store.readMany(ids), boundMs, () => ({ error: "ETIMEDOUT" }));
    if (!got?.ok) return { unreadable: got?.error ?? got?.refused ?? "error" };
    return { records: new Map(keys.map((key, i) => [key, got.records.get(ids[i]) ?? null])) };
  } catch (error) {
    return { unreadable: codeOf(error) };
  }
}

/** A question's state in a person's words (issue #1166), `name` the resident's, `stopped` whether it runs now. */
export function residentQuestionStateText(record, name) {
  if (record === null || record === undefined) return "not asked yet: the resident's worker reads its page within a minute";
  if (record.newer === true) return "written by a newer release";
  switch (record.state) {
    case "open": return "waiting for an answer";
    case "answered": return `answered, waiting for ${name}`;
    case "claimed": return `answered, and in ${name}'s /inbox`;
    case "withdrawn": return record.closed?.cause === "policy" ? `withdrawn: ${name}'s entry no longer asks questions` : "withdrawn";
    case "expired": return record.closed?.cause === "unclaimed" ? `expired: answered, and ${name} did not start within 30 days to take it` : "expired after 30 days with no answer";
    case "closed": return "closed: it left the page";
    case "superseded": return "set aside for a newer question";
    default: return "not known";
  }
}

/**
 * A resident's page questions per role (issue #1166), which "Its page" draws (issue #1167), PURE over the full page
 * (`readResidentLivingPage`'s `page`), its records (`readResidentQuestions`' Map of key to record) and the role, one
 * entry per question block in page order:
 *   - an agent: `{ id, state, generation }`, `photo: true` where a report came with one (issue #1653), and nothing else (ids, closed
 *     words and counts);
 *   - a viewer: those, `cue`, `cueWords` (the cue's fixed words), `options`, `stateText`, `askedAt`, `answeredAt`,
 *     `deliveredAt`: never the resident's words (its block's `key` among them: `id` names the block), a choice's label
 *     or who answered;
 *   - an operator: those, `key`, `question` and `item` (the resident's words, drawn escaped), `choices` with their
 *     labels, and `answer`: who answered (the console token's name), when, and what (`{ by, at, decision, choice, text }`).
 * `records` null (the read failed) gives each block the state `unknown`. A page with no question is `[]`.
 */
export function residentPageQuestionsView(page, records, { role, name } = {}) {
  return residentPageQuestions(page).map((q) => {
    const read = records instanceof Map;
    const record = read ? records.get(q.key) ?? null : null;
    const id = residentQuestionId(name, q.key);
    // A record asks this very block where its digest is the block's; one of an earlier block is not this question yet
    // (the resident changed it, and its worker reads the page within a minute).
    const current = record !== null && record.newer !== true && record.askedRunId === q.digest ? record : null;
    const state = !read ? "unknown" : record?.newer === true ? "newer" : current === null ? "not-asked" : current.state;
    // Issue #1653: that a report of it came with a photo, which every role reads, and never which.
    const base = { id, state, generation: current?.generation ?? null, ...(current?.answer?.report?.photo ? { photo: true } : {}) };
    if (role === "agent") return base;
    const answer = current?.answer ?? null;
    const stateText = state === "unknown" ? "not known: the question store could not be read" : residentQuestionStateText(state === "newer" ? record : current, name);
    const viewer = { ...base, cue: q.cue, cueWords: questionCueWords(q.cue), options: q.options, stateText, askedAt: current?.askedAt ?? null, answeredAt: answer?.at ?? null, deliveredAt: Number.isSafeInteger(answer?.delivered?.at) ? answer.delivered.at : null };
    if (role !== "operator") return viewer;
    const words = current ? residentQuestionWordsOf(record) : null;
    // Issue #1495: and its request fields as its worker stored them for this very block (the record's, scrubbed, with a link
    // or a block a secret stood in held back and counted), an operator's as its words are; none before the worker asks it.
    // Rejected: the page's own block, which held what the record holds back.
    const request = current?.request && typeof current.request === "object" ? (({ askedRunId: _a, ...r }) => r)(current.request) : null;
    return { ...viewer, key: q.key, question: q.question, item: q.item ?? null, request, choices: Array.isArray(q.choices) ? q.choices.map((c) => ({ ...c })) : null, answer: words?.answer ? { by: words.answer.by, at: words.answer.at, decision: words.answer.decision, choice: words.answer.choice, text: words.answer.text, ...(words.answer.report ? { report: words.answer.report } : {}), decisionId: typeof answer?.decisionId === "string" ? answer.decisionId : null } : null };
  });
}

/**
 * Issue #1266: a resident's message thread as its Messages tab carries it (`p-wrmc-all`, #1359), PURE over the store's `thread`
 * answer: `{ state: "unknown" }` where Valkey did not answer (never none), else `{ state: "read", records, unreadable,
 * words }`, newest first. `words` true keeps each record's text and the session name of the person who sent it, an
 * operator's page's alone; otherwise (a viewer, and an operator's page read for the fleet chat) a record keeps its
 * parties, times and state and no text, no person's name and no reason word: counts and states. An agent's load reads
 * no thread at all.
 */
export function residentThreadView(read, { words = false } = {}) {
  if (!read?.ok || !Array.isArray(read.records)) return { state: "unknown" };
  const party = (p) => (p?.kind === "resident" ? { kind: "resident", name: p.name } : words ? { kind: "person", by: p?.by ?? null } : { kind: "person" });
  const records = read.records.map((r) => ({
    id: r.id,
    to: typeof r.to === "string" ? r.to : party(r.to),
    from: party(r.from),
    replyTo: r.replyTo ?? null,
    at: r.at,
    state: r.state,
    ...(words && r.state === "refused" && typeof r.reason === "string" ? { reason: r.reason } : {}),
    ...(Number.isSafeInteger(r.deliveredAt) ? { deliveredAt: r.deliveredAt } : {}),
    ...(Number.isSafeInteger(r.answeredAt) ? { answeredAt: r.answeredAt } : {}),
    ...(typeof r.answerId === "string" ? { answerId: r.answerId } : {}),
    ...(words ? { text: typeof r.text === "string" ? r.text : "" } : {}),
  }));
  return { state: "read", records, unreadable: Number.isSafeInteger(read.unreadable) ? read.unreadable : 0, words: words === true };
}

/** The states a message is counted in for an agent's page (issue #1359): the store's own, in the order a thread says them. */
export const RESIDENT_MESSAGE_COUNTED_STATES = Object.freeze(["queued", "delivered", "answered", "refused", "withdrawn", "expired"]);

/**
 * Issue #1359 (the owner's decision of 15 Dec): a thread as an agent token's page draws it, counts and states and never a
 * word, a name or a party: `{ state: "read", total, waits, counts }`, `waits` the messages from people still waiting for
 * their one answer, `counts` by `RESIDENT_MESSAGE_COUNTED_STATES` (a state this release does not know is counted in
 * `total` alone), or `{ state: "unknown" }` where Valkey did not answer. PURE over the store's `thread` answer.
 */
export function residentThreadCounts(read) {
  if (!read?.ok || !Array.isArray(read.records)) return { state: "unknown" };
  const counts = Object.fromEntries(RESIDENT_MESSAGE_COUNTED_STATES.map((s) => [s, 0]));
  let waits = 0;
  for (const r of read.records) {
    if (Object.hasOwn(counts, r?.state)) counts[r.state] += 1;
    if (r?.from?.kind === "person" && (r.state === "queued" || r.state === "delivered")) waits += 1;
  }
  return { state: "read", total: read.records.length, waits, counts };
}

/** Whether `name` is a resident's name by the worker's rule: the page and the actions refuse any other before a read. */
export const residentNameRefusal = (name) => {
  if (typeof name !== "string" || name === "") return "name must be a resident's name";
  const problem = residentNameProblem(name);
  return problem === null ? null : `name must be a resident's name: a resident's name ${problem}`;
};

/**
 * The residents' reads and writes an action or a tool makes (issue #1136): the block from the triggers file, and the
 * worker's own reads and writes of the pause hash, each bounded. `redis` is a held client (the console's), or `redisFn`
 * builds one on first use (a tool's, which `dispose` disconnects). Without either, every Valkey call answers
 * `{ unreadable: "unavailable" }`: nothing is written.
 *
 *   block()                     `readResidentsBlock`
 *   stored(name)                that resident's stored pause: `{ row }` (null for none, else with its `raw`) or `{ unreadable }`
 *   read(names, { spendFor })   `readResidents`' answer
 *   pause({ name, by, for })    `setResidentPaused` with kind `person`, set-if-absent: never over a stored pause; `for`
 *                               (issue #1234) whom the fleet chat paused it for, when it did
 *   resume({ name, expect })    `clearResidentPaused`: only while the field still holds `expect`
 *   restartAsked(name)          a restart waiting for its worker (issue #1191): `{ row }` (null for none) or `{ unreadable }`
 *   restart({ name, by })       `askResidentRestart`, set-if-absent: a restart already waiting is never asked twice
 *   newLimitAsked(name), newLimit({ name, by, day, micros, settled })  the same two for a new limit after a crash (issue #1906)
 *   openFromPeople(name)        issue #1266: the messages from people open for it, the store's own read (`{ ok, records }`),
 *                               and `complete`: false where its thread holds more ids than the store reads, so the
 *                               count is at least what it is and the push decides
 *   message(id)                 one message record, the store's `read` (`{ ok, record }`, `record` null for none)
 *   pushMessage({ to, by, text, id })  a person's message, the store's `push`, under the id the preview named
 *   withdrawMessage({ id })     a person's open message withdrawn, the store's `withdraw` (`delivered` whether it had been)
 * Each message call is the worker's store (`@edgehero/pi-dispatch/resident-messages`) and answers its shapes; one Valkey
 * did not answer within `commandMs` is `{ error: "ETIMEDOUT" }`, which for a write means it may or may not have landed.
 */
export function makeResidentsService({ triggersPath, redis = null, redisFn = null, fs = nodeFs, now = () => Date.now(), commandMs = RESIDENTS_COMMAND_MS } = {}) {
  let client = redis;
  let owned = false;
  const valkey = () => {
    if (client === null && typeof redisFn === "function") {
      client = redisFn();
      owned = true;
      client?.on?.("error", () => {});
    }
    return client;
  };
  const none = { unreadable: "unavailable" };
  return {
    block: () => readResidentsBlock({ triggersPath, fs }),
    async stored(name) {
      return valkey() ? readStoredPause(valkey(), name, { boundMs: commandMs }) : none;
    },
    async read(names, { spendFor = [] } = {}) {
      return valkey() ? readResidents(valkey(), names, { boundMs: commandMs, spendFor, now: now() }) : { residents: [], unreadable: "unavailable" };
    },
    async pause({ name, by, for: forWhom = null }) {
      return valkey() ? setResidentPaused(valkey(), name, { by, kind: "person", ...(forWhom !== null ? { for: forWhom } : {}), ifAbsent: true, now, boundMs: commandMs }) : { ok: false, ...none };
    },
    async resume({ name, expect }) {
      return valkey() ? clearResidentPaused(valkey(), name, { expect, boundMs: commandMs }) : { ok: false, ...none };
    },
    async restartAsked(name) {
      return valkey() ? readResidentRestart(valkey(), name, { boundMs: commandMs }) : none;
    },
    async restart({ name, by }) {
      return valkey() ? askResidentRestart(valkey(), name, { by, now, boundMs: commandMs }) : { ok: false, ...none };
    },
    async newLimitAsked(name) {
      return valkey() ? readResidentNewLimit(valkey(), name, { boundMs: commandMs }) : none;
    },
    async newLimit({ name, by, day, micros, settled }) {
      return valkey() ? askResidentNewLimit(valkey(), name, { by, day, micros, settled, now, boundMs: commandMs }) : { ok: false, ...none };
    },
    async openFromPeople(name) {
      if (!valkey()) return { error: "unavailable" };
      // The store reads the thread's oldest RESIDENT_MESSAGES_KEPT ids, and its push counts every id the thread holds,
      // which is more while more are owed: `complete` says whether the count read here is the push's, else at least it.
      const [open, held] = await Promise.all([
        boundedStore(makeResidentMessages({ redis: valkey(), now }).openFromPeople(name), commandMs),
        boundedStore(Promise.resolve().then(() => valkey().zcard(residentMessagesOrderKey(name))), commandMs),
      ]);
      return open?.ok ? { ...open, complete: Number.isSafeInteger(held) && held <= RESIDENT_MESSAGES_KEPT } : open;
    },
    async message(id) {
      return valkey() ? boundedStore(makeResidentMessages({ redis: valkey(), now }).read(id), commandMs) : { error: "unavailable" };
    },
    async pushMessage({ to, by, text, id }) {
      // The preview names the message's id (its audit target), so the store takes that one: a push never makes a second.
      return valkey() ? boundedStore(makeResidentMessages({ redis: valkey(), now, newId: () => id }).push({ to, by, text }), commandMs) : { error: "unavailable" };
    },
    async withdrawMessage({ id }) {
      return valkey() ? boundedStore(makeResidentMessages({ redis: valkey(), now }).withdraw({ id }), commandMs) : { error: "unavailable" };
    },
    dispose() {
      if (!owned) return;
      try {
        client?.disconnect?.();
      } catch {
        // a dropped client has stopped mattering
      }
    },
  };
}

/** The fleet's queue, whose pause (the kill switch) holds every resident, and a host's own, which holds that host's. */
export const FLEET_QUEUE = "pi-jobs";
export const hostQueueOf = (worker) => `${FLEET_QUEUE}@${worker}`;

/**
 * One resident as a switch judges it, from a row of the snapshot (`readResidentsView`'s, with its `entry`) or of a role's
 * projection (`residentsForRole`, `agentResidents`): `{ name, host, state, reason, stored }`, `stored` whether a pause
 * of its own is stored. `state` is `unknown` for a row whose worker's word was not read.
 */
function switchRowOf(row, view) {
  const raw = row?.entry !== undefined;
  return {
    name: row?.name,
    host: raw ? row.entry?.worker ?? null : row?.host ?? null,
    state: raw ? residentStateOf(row, view) : row?.state ?? "unknown",
    reason: (raw ? row.status?.reason : row?.reason) ?? null,
    stored: Boolean(row?.paused),
  };
}

/** Which of `queues` (`[{ queue, paused }]`, the snapshot's `queueCounts`) are paused, by name. */
function pausedQueues(queues) {
  return new Set((Array.isArray(queues) ? queues : []).filter((q) => q?.paused === true && typeof q.queue === "string").map((q) => q.queue));
}

const which = (names) => `${names.length === 1 ? "resident" : `${names.length} residents`} ${names.join(", ")}`;
const verb = (names, one, many) => (names.length === 1 ? one : many);

/**
 * The lines a fleet or queue switch's preview adds for residents (issue #1136, the kill switch covers them,
 * `DES-RESIDENT-SUPERVISOR` "Stop paths"): they name only the residents the switch reaches. `residents` is the
 * snapshot's (`readResidentsView`'s `{ state, rows, unreadable }`); `queue` the one queue a queue switch flips (null:
 * every queue, the fleet's switch); `queues` the snapshot's `queueCounts`, whose paused flags say what still holds a
 * resident after a resume.
 *
 *   a pause    names the residents it stops: running, starting or restarting, on the hosts the queue covers (`pi-jobs`
 *              covers every host, `pi-jobs@<worker>` that worker's), and not one whose own stored pause stops it anyway
 *   a resume   names the residents the kill switch stopped that start again: never one with a pause of its own, or one
 *              refused, which stay stopped; one whose other queue stays paused (`pi-jobs` while a host's queue is
 *              resumed, or the host's while `pi-jobs` is) is named as still held by it
 *
 * Where what each resident's worker last said could not be read, the line names the residents the switch covers and
 * says that which of them it reaches is not known. None where it reaches no resident, or there is none.
 */
export function residentsSwitchLines(residents, { paused, queue = null, queues = null }) {
  const rows = (Array.isArray(residents?.rows) ? residents.rows : []).map((row) => switchRowOf(row, residents)).filter((r) => typeof r.name === "string" && r.host !== null);
  const covered = rows.filter((r) => queue === null || queue === FLEET_QUEUE || queue === hostQueueOf(r.host));
  if (covered.length === 0) return [];
  const sorted = (list) => list.map((r) => r.name).sort();
  if (Boolean(residents?.unreadable) || covered.some((r) => r.state === "unknown")) {
    const names = sorted(covered);
    return [paused ? `The kill switch covers residents: those of ${names.join(", ")} that run stop too, any forge credential withdrawn first; which of them run now could not be read` : `Residents may start again: those of ${names.join(", ")} the kill switch stopped start again from their entries as the triggers file reads then, and may spend; which of them it stopped could not be read`];
  }
  if (paused) {
    const stops = sorted(covered.filter((r) => KEEPING.has(r.state) && !r.stored));
    if (stops.length === 0) return [];
    return [`The kill switch covers residents: ${which(stops)} ${verb(stops, "stops", "stop")} too, any forge credential withdrawn first, and ${verb(stops, "starts", "start")} again when the switch is resumed`];
  }
  // What stays paused once this resume is written: the fleet's switch resumes every queue.
  const still = queue === null ? new Set() : new Set([...pausedQueues(queues)].filter((q) => q !== queue));
  const holder = (r) => (still.has(FLEET_QUEUE) ? FLEET_QUEUE : still.has(hostQueueOf(r.host)) ? hostQueueOf(r.host) : null);
  const stopped = covered.filter((r) => !r.stored && r.state === "paused" && r.reason === "kill-switch");
  const starts = sorted(stopped.filter((r) => holder(r) === null));
  const lines = starts.length === 0 ? [] : [`Residents start again: ${which(starts)}, stopped by the kill switch, ${verb(starts, "starts", "start")} again from ${verb(starts, "its entry", "their entries")} as the triggers file reads then, and may spend`];
  const held = stopped.filter((r) => holder(r) !== null);
  for (const q of [...new Set(held.map(holder))].sort()) {
    const names = sorted(held.filter((r) => holder(r) === q));
    lines.push(`${q === FLEET_QUEUE ? `The fleet's pause (${q})` : `The pause of ${q}`} still holds ${which(names)}: ${verb(names, "it stays", "they stay")} stopped until ${q} is resumed too`);
  }
  return lines;
}

/**
 * The Fleet bar's line on residents (issue #1136): what the kill switch would do to them now, naming only those it
 * reaches. Pause everything stops the residents that run (running, starting or restarting); Resume starts again those it
 * holds (stopped by the kill switch, with no pause of their own). Null where it reaches none, or no row was read whole.
 */
export function residentsSwitchNote(residents) {
  const rows = (Array.isArray(residents?.rows) ? residents.rows : []).map((row) => switchRowOf(row, residents)).filter((r) => typeof r.name === "string");
  if (rows.length === 0) return null;
  if (Boolean(residents?.unreadable ?? residents?.unknown) || rows.some((r) => r.state === "unknown")) return { unknown: rows.map((r) => r.name).sort() };
  const stops = rows.filter((r) => KEEPING.has(r.state) && !r.stored).map((r) => r.name).sort();
  const held = rows.filter((r) => !r.stored && r.state === "paused" && r.reason === "kill-switch").map((r) => r.name).sort();
  return stops.length === 0 && held.length === 0 ? null : { stops, held };
}

/**
 * Whether the fleet's kill switch holds a resident on `worker` now (issue #1136, `DES-RESIDENT-SUPERVISOR` "Stop
 * paths"), from the queues' paused flags the console reads (`queueCounts`, `queueErrors`): `{ held: [queue, ...] }`
 * naming the paused ones of `pi-jobs` and `pi-jobs@<worker>`, empty where neither is, or `{ unknown: true }` where one of
 * the two was answered with an error, or no queue was read at all. A queue the read does not list does not exist yet,
 * so it pauses nothing. Never judged from the status row: a row from a worker that has gone quiet says nothing of now.
 */
export function killSwitchOver(snapshot, worker) {
  const rows = Array.isArray(snapshot?.queueCounts) ? snapshot.queueCounts : null;
  if (rows === null || rows.length === 0) return { unknown: true };
  const names = [FLEET_QUEUE, hostQueueOf(worker)];
  const paused = pausedQueues(rows);
  // A queue answered with an error counts as paused where its flag was still read (`queueErrorsPaused`), else unknown.
  for (const e of queueErrorsOf(snapshot)) {
    if (!names.includes(e.queue)) continue;
    if (e.paused === undefined) return { unknown: true };
    if (e.paused) paused.add(e.queue);
  }
  return { held: names.filter((q) => paused.has(q)) };
}

/** Issue #1234: the pause words are the worker's, so the console and `pi-dispatch resident` say the same. */
export { residentPauseKindWords, residentPauseWords } from "@edgehero/pi-dispatch/resident-view";

/** The marker a secret reference is shown as, the confirm diff's (`confirm-view.mjs`): an entry's text names that one is there, not what. */
const SECRET_SHOWN = "(a secret reference, not shown)";

/**
 * One entry as the triggers file holds it, as text for a person to read (issue #1136: the entry is shown with no edit
 * control): its JSON as written, two spaces deep, with every `secrets` and `secretFiles` value replaced by the marker the
 * confirm diff uses. Null where the file's text does not hold it.
 */
/** A value with its object keys sorted, as `resident-plans.mjs` digests an entry. */
const canonicalOf = (v) => (Array.isArray(v) ? v.map(canonicalOf) : v !== null && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonicalOf(v[k])])) : v);
/**
 * The digest `resident-edit` checks its `expectedDigest` against (`residentEntryDigestOf`, its keys sorted), of the entry as
 * the file holds it; null where the file or the entry cannot be read. Read here rather than imported from the planner, so a
 * page never loads the writer.
 */
export function residentEntryFormDigest(text, name) {
  let raw;
  try {
    raw = JSON.parse(text)?.residents?.[name];
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  return createHash("sha256").update(JSON.stringify(canonicalOf(raw))).digest("hex");
}

/**
 * Issue #1359 (the WorkResidentEditCalm card): an entry's fields as its form draws them, for an operator's Edit tab: every field as
 * the file holds it, but `secrets` and `secretFiles` by their names alone, since a reference is never shown back and is written
 * again to change it. Null where the file holds no such entry.
 */
export function residentEntryFormOf(text, name) {
  let raw;
  try {
    raw = JSON.parse(text)?.residents?.[name];
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const names = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : v !== null && typeof v === "object" ? Object.keys(v) : []);
  return Object.freeze(Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, key === "secrets" || key === "secretFiles" ? Object.freeze(names(value)) : structuredClone(value)])));
}

export function residentEntryText(text, name) {
  let raw;
  try {
    raw = JSON.parse(text)?.residents?.[name];
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  // Issue #1359 (an always-on automation's History): a path shows its last folder, and a secret that one is there, never which.
  const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const shownOf = (key, value) => {
    if ((key === "secrets" || key === "secretFiles") && plain(value)) return Object.fromEntries(Object.keys(value).map((k) => [k, SECRET_SHOWN]));
    if (key === "folder") return lastFolderOf(value);
    if (key === "exchange" && plain(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === "out" || k === "in" ? lastFolderOf(v) : v]));
    if (key === "reads" && plain(value) && Array.isArray(value.folders)) return { ...value, folders: value.folders.map(lastFolderOf) };
    return value;
  };
  const shown = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, shownOf(key, value)]));
  return JSON.stringify({ [name]: shown }, null, 2);
}

/** A path as a resident's entry is shown (issue #1359): `…/` and its last folder; anything that is not a path as it is. */
export function lastFolderOf(value) {
  if (typeof value !== "string" || !value.includes("/")) return value;
  const last = value.split("/").filter(Boolean).at(-1);
  return last === undefined ? value : `…/${last}`;
}

/**
 * Issue #1359: the other entries of the block that name `name` (`{ name, fields }`, `fields` of `exchange` and `messages`,
 * by name), each a pair the loader holds both sides of: a delete of `name` alone would leave each naming no entry, so the
 * file would not load, and the planner's delete of a pair takes it out of each of them in the same write.
 */
export function residentNamedBy(entries, name) {
  const out = [];
  for (const [other, entry] of Object.entries(entries ?? {})) {
    if (other === name || entry === null || typeof entry !== "object") continue;
    const fields = [];
    if (entry.exchange?.with === name) fields.push("exchange");
    if ((entry.messages?.to ?? []).includes(name) || (entry.messages?.from ?? []).includes(name)) fields.push("messages");
    if (fields.length > 0) out.push({ name: other, fields });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** How many of a resident's segment logs its History lists (issue #1359), newest first: the rest are said as a count. */
export const RESIDENT_LOGS_LISTED_MAX = 12;

/**
 * What a resident's own page reads beside the snapshot (issue #1136, `INT-CONSOLE-STATE-API`): the block from the
 * triggers file (whether the name is in it: a name that is not is the page's 404), and only on the host its entry names
 * its feed copy's newest lines and, for an operator's load, its audit rows. A console on another host reads no file of
 * the resident's and names the host that has them. The entry's text is read for an operator's load alone. The page
 * judges "here" again with the snapshot's lease and status hosts (`residentFilesHost`): an entry just moved, or a lease
 * held elsewhere, names the host they point to rather than this host's files.
 *
 * `{ block: "read", known, host, here, selfHost, image, command, entryPages, forgeRead, reads?, entryText?, feed?, audit?, pages? }`
 * (`entryPages` the entry's `pages` with `questions`, or null; `reads` an operator's alone), or `{ block: "unreadable",
 * code }` or `{ block: "invalid", newer }`. `feed` and `audit` are the worker's readers' answers (`{ lines }` / `{ rows }`,
 * each with `absent: true` where its folder is not on this host, or `{ unreadable }`). `pages` (issue #1162) is the
 * store's manifest of its pages on this host, as `residentPagesOf` shapes it, `{ state: "off" }` for an entry without
 * `pages`; another host's are `fleet.residentPages`' to ask. Read for an operator's and a viewer's load alike, since an
 * agent's page reads nothing here. Never throws.
 */
export function readResidentLocal({ name, triggersPath, logsDir, residentsDir, artifactsDir = null, selfHost = null, operator = false, logs = false, logSegment = null, items = false, fs = nodeFs, now = Date.now(), feedRead = readResidentFeedCopy, auditRead = readResidentAuditRows, pagesRead = readResidentPagesManifest, logsRead = listResidentLogs, tailRead = readResidentLogTail, itemsRead = readResidentItemFiles } = {}) {
  const block = readResidentsBlock({ triggersPath, fs });
  if (block.unreadable) return { block: "unreadable", code: block.unreadable };
  if (block.invalid) return { block: "invalid", newer: block.newer === true };
  const entry = Object.hasOwn(block.entries, name) ? block.entries[name] : null;
  if (entry === null) return { block: "read", known: false };
  const here = typeof selfHost === "string" && selfHost === entry.worker;
  const out = { block: "read", known: true, host: entry.worker, here, selfHost: typeof selfHost === "string" ? selfHost : null, image: operator ? entry.image : null, command: operator ? entry.command : null };
  // Issue #1167: what its entry says of its pages (whether it asks questions among it), for What it gets on any host;
  // and for an operator what it reads, the repositories its living page may link an item of.
  out.entryPages = entry.pages ? { maxFiles: entry.pages.maxFiles ?? null, maxFileMb: entry.pages.maxFileMb ?? null, questions: entry.pages.questions === true } : null;
  // Issue #1266: what its entry says of its messages, for every role: whether people may message it, and the residents
  // its pair names (the loader refused a pair one side names, so `to` and `from` each name a partner that names it back).
  out.entryMessages = entry.messages ? { people: entry.messages.people === true, to: [...(entry.messages.to ?? [])], from: [...(entry.messages.from ?? [])] } : null;
  // Issue #1263: whether its worker reads items for it, for What it gets on any host (the repositories are `reads`').
  out.forgeRead = entry.forgeRead === true;
  if (entry.proposeNotes === true) out.proposeNotes = true;
  if (operator) out.reads = { triggers: [...(entry.reads?.triggers ?? [])], repos: [...(entry.reads?.repos ?? [])], folders: [...(entry.reads?.folders ?? [])] };
  if (operator) out.entryText = residentEntryText(block.text, name);
  // Issue #1293 (PR 7): the digest of the entry as the file holds it, which a person's form on its page carries
  // (`resident-edit`'s `expectedDigest`), so an entry changed since the page was drawn is refused at the preview.
  if (operator) out.entryDigest = residentEntryFormDigest(block.text, name);
  // Issue #1359: and its fields as its Edit tab's form draws them, an operator's as its entry is (`residentEntryFormOf`).
  if (operator) out.entryForm = residentEntryFormOf(block.text, name);
  // Issue #1359: the entries that name it, for its Delete of a pair, an operator's as its entry is.
  if (operator) out.namedBy = residentNamedBy(block.entries, name);
  if (here) {
    // Issue #1359: its segment logs on this host and the end of one (`logSegment`, else the newest), for an operator's
    // History alone (`logs`): what its program wrote may hold an item's text.
    if (operator && logs) {
      try {
        if (typeof logsDir !== "string" || logsDir === "") out.logs = { unreadable: "unset" };
        else {
          const all = logsRead(logsDir, name, { fs });
          const current = all[0]?.segment ?? null;
          const want = Number.isSafeInteger(logSegment) ? logSegment : current;
          const tail = want !== null && all.some((l) => l.segment === want) ? tailRead(logsDir, name, want, { fs, lines: RESIDENT_LOG_LINES_SHOWN }) : null;
          out.logs = { segments: all.slice(0, RESIDENT_LOGS_LISTED_MAX), more: Math.max(0, all.length - RESIDENT_LOGS_LISTED_MAX), current, asked: Number.isSafeInteger(logSegment) ? logSegment : null, shown: tail === null ? null : { segment: want, ...tail } };
        }
      } catch (error) {
        out.logs = { unreadable: codeOf(error) };
      }
    }
    // Issue #1359: the items its worker read for it, as it got them, for an operator's Messages tab alone (`items`): text
    // from outside, which its page fences and never draws for a viewer, an agent or the fleet chat.
    if (operator && items && entry.forgeRead === true) {
      try {
        out.items = typeof residentsDir === "string" && residentsDir !== "" ? itemsRead(residentsDir, name, { fs }) : { unreadable: "unset" };
      } catch (error) {
        out.items = { unreadable: codeOf(error) };
      }
    }
    try {
      out.feed = typeof residentsDir === "string" && residentsDir !== "" ? feedRead(residentsDir, name, { limit: RESIDENT_PAGE_ROWS, fs }) : { lines: null, unreadable: "unset" };
    } catch (error) {
      out.feed = { lines: null, unreadable: codeOf(error) };
    }
    if (operator) {
      try {
        out.audit = typeof logsDir === "string" && logsDir !== "" ? auditRead(logsDir, name, { limit: RESIDENT_PAGE_ROWS, fs, now: () => now }) : { rows: null, unreadable: "unset" };
      } catch (error) {
        out.audit = { rows: null, unreadable: codeOf(error) };
      }
    }
    if (!entry.pages) out.pages = { state: "off" };
    else {
      try {
        out.pages = residentPagesOf(typeof artifactsDir === "string" && artifactsDir !== "" ? pagesRead(artifactsDir, name, { fs }) : { unreadable: "unset" }, selfHost);
      } catch {
        out.pages = { state: "unreadable" };
      }
    }
  }
  return out;
}

/**
 * A pages manifest read (`readResidentPagesManifest`'s `{ manifest }`, `{ absent }` or `{ unreadable }`) as a resident's
 * page carries it (issue #1162), the shape `fleet.residentPages` answers too: `{ state: "kept", readAt, maxFiles, files,
 * dropped, host }` (each file `{ name, size, type, changedAt, leftAt, keepUntil }`, no digest), `{ state: "none" }` or
 * `{ state: "unreadable" }`. PURE.
 */
export function residentPagesOf(read, host = null) {
  const m = read?.manifest;
  if (m) return { state: "kept", readAt: m.readAt, maxFiles: m.maxFiles, files: m.files.map((f) => ({ name: f.name, size: f.size, type: f.type, changedAt: f.changedAt, leftAt: f.leftAt, keepUntil: f.keepUntil })), dropped: { ...m.dropped }, host };
  return read?.absent === true ? { state: "none" } : { state: "unreadable" };
}

/**
 * A resident's pages per role (issue #1162), PURE over its pages answer (`residentPagesOf`'s, or `fleet.residentPages`'),
 * the role, the resident's name and whether its entry has `pages`; the resident page's Pages card draws it (issue #1167). Null for an agent, which
 * reads no file a resident kept. Otherwise `{ state, ... }`:
 *   - `off`: its entry has no `pages`; `files-off`: the host that keeps them keeps no file (`PI_ARTIFACTS_MAX_FILES=0`);
 *   - `kept`: `rows`, each `{ name, size, sizeText, changedAt, left, leftAt, keepUntil, href }` (the folder's files first
 *     by name, then those that left, most recent first), `readAt`, `dropped` and `host`;
 *   - `none` (nothing kept yet), `unreadable`, `unknown` (not asked yet on a live tick), and `elsewhere` with `why`
 *     (`not-running`, `no-answer`, `busy`, `earlier`) and `host`.
 * `href` opens the file: text inside the console (`/runs/kept`, issue #1192), an HTML page in its sealed frame, anything else
 * through `/api/artifact`; each names the host only where another host keeps it. The names are kept
 * file names (`ARTIFACT_NAME_RE`), so a viewer sees them as an operator does, as for a run's artifacts.
 */
export function residentPagesView(pages, { role, name, pagesOn = true, selfHost = null } = {}) {
  if (role === "agent") return null;
  if (!pagesOn || pages?.state === "off") return { state: "off" };
  if (pages?.unasked === true || pages === null || pages === undefined) return { state: "unknown" };
  if (pages.state === "elsewhere") return { state: "elsewhere", why: pages.why ?? "no-answer", host: pages.host ?? null };
  if (pages.state !== "kept") return { state: pages.state === "none" ? "none" : "unreadable" };
  if (pages.maxFiles === 0) return { state: "files-off", host: pages.host ?? null, readAt: pages.readAt };
  const remote = typeof pages.host === "string" && pages.host !== selfHost;
  const hrefOf = (file, type) => (type === "text/plain" ? artifactPageHref : artifactFileHref)({ resident: name }, file, remote ? pages.host : null);
  const held = pages.files.filter((f) => f.leftAt === null).sort((a, b) => a.name.localeCompare(b.name));
  const gone = pages.files.filter((f) => f.leftAt !== null).sort((a, b) => (a.leftAt === b.leftAt ? a.name.localeCompare(b.name) : a.leftAt < b.leftAt ? 1 : -1));
  const rows = [...held, ...gone].map((f) => ({ name: f.name, size: f.size, sizeText: artifactSizeText(f.size), changedAt: f.changedAt, left: f.leftAt !== null, leftAt: f.leftAt, keepUntil: f.keepUntil, href: hrefOf(f.name, f.type) }));
  return { state: "kept", rows, readAt: pages.readAt, dropped: { ...pages.dropped }, host: pages.host ?? null };
}

/**
 * Where a resident's own files are, judged by all three hosts that name it (issue #1136): the entry's `worker`, the
 * lease holder and the worker that wrote its status. `{ here: true }` only where the files were read on this host and
 * neither the lease nor the status points elsewhere; else `{ here: false, host, why }`, `host` the one they point to
 * (the lease's first, then the status's, then the entry's: a status counts only where nobody holds the lease, since the last
 * holder's stays for a moment after an automation moved back, issue #1647) and `why` which one: `lease` or `status` where it disagrees
 * with the entry, `entry` where the entry alone names another host. `r` is the page's row (`residentsForRole`'s or an
 * agent's), `local` `readResidentLocal`'s answer.
 */
export function residentFilesHost(r, local) {
  const lease = r?.lease?.host ?? null;
  const status = lease === null ? r?.reportedBy ?? null : null;
  const self = local?.selfHost ?? null;
  if (local?.here === true && (lease === null || lease === self) && (status === null || status === self)) return { here: true };
  // The worker's rule (issue #1153), judged against the host whose triggers file this page read.
  const away = residentElsewhereOf({ entry: { worker: local?.host }, lease: r?.lease ?? null });
  if (away?.why === "lease") return { here: false, host: away.host, why: "lease" };
  if (status !== null && status !== local?.host) return { here: false, host: status, why: "status" };
  return { here: false, host: local?.host ?? lease ?? status, why: "entry" };
}

/**
 * What a resident can need a person for, in the order both lists that ask one keep (Overview's Needs you and the
 * Residents tab's Needs a look): stopped in a crash loop, refused, stopped after an exit 2 (issue #1136); then, while
 * it runs, its egress grant found not holding (`egress-lost`, issue #1152) or its proxy no check could read
 * (`egress-unread`, issue #1158); then its lease held under a worker name two workers carry (`twin`, issue #1153),
 * which only a person fixes, by giving each host its own `PI_WORKER_NAME` (issue #1157).
 */
export const RESIDENT_NEED_KINDS = Object.freeze(["crash-loop", "refused", "exit-2", "egress-lost", "egress-unread", "twin"]);

/**
 * How long no check may have read a running resident's egress proxy before both lists name it (`egress-unread`, issue
 * #1157): two of its worker's 30-second egress checks, so one check that timed out on a busy runtime puts no row on
 * Overview and takes no All clear away. Its status and its page say the fact from the first such check (issue #1167).
 */
export const RESIDENT_EGRESS_UNREAD_NEED_MS = 60_000;

/**
 * Which of `RESIDENT_NEED_KINDS` one resident's row needs a person for, in that order (issue #1157), the one rule of
 * both lists: a row of the snapshot (with its `entry`, its state judged by `residentStateOf` against `view`) or of a
 * role's projection (`residentsForRole`, `agentResidents`, with `view` its `{ unknown }`), each read for the same
 * facts: an exit 2 is the snapshot's pause and reason, a projection's `exit2`, the one answer every role's row carries.
 * The egress facts are its status's, so they count only where that status is what holds now, the card's guard
 * (`residentLastSaid` at `now`): a status older than its worker's write cadence, or a running one whose lease is gone,
 * is only what its worker last said. An unconfirmed grant counts only once no check has read the proxy for longer than
 * `RESIDENT_EGRESS_UNREAD_NEED_MS` at `now`, and never without a clock. A twin is judged from the lease at the read
 * (`residentElsewhereOf`), so it needs no such guard.
 */
export function residentNeedKinds(row, view, { now = null } = {}) {
  const raw = row?.entry !== undefined;
  const state = raw ? residentStateOf(row, view) : row?.state;
  const kinds = [];
  if (state === "crash-loop") kinds.push("crash-loop");
  if (state === "refused") kinds.push("refused");
  if (raw ? stoppedOnExit2(state, row.paused?.kind, row.status?.reason) : state === "paused" && row?.exit2 === true) kinds.push("exit-2");
  const unknown = Boolean(view?.unreadable) || view?.unknown === true || state === "unknown";
  const said = residentLastSaid({ state, at: raw ? row.status?.at ?? null : row?.at ?? null, lease: row?.lease ?? null }, { now, unknown });
  const lost = raw ? row.status?.egress?.lost : row?.egressLost;
  const unread = raw ? row.status?.egressUnread : row?.egressUnread;
  if (!said && typeof lost?.at === "string") kinds.push("egress-lost");
  const unreadFor = typeof unread?.since === "string" && Number.isFinite(now) ? now - Date.parse(unread.since) : NaN;
  if (!said && unreadFor > RESIDENT_EGRESS_UNREAD_NEED_MS) kinds.push("egress-unread");
  if (row?.elsewhere?.why === "twin") kinds.push("twin");
  return kinds;
}

/**
 * The residents that need a person (issue #1136, Overview's Needs you), one entry per need, in `RESIDENT_NEED_KINDS`'
 * order and, within a kind, the block's: `{ name, state, reason, stored, need, resume }` (`stored`, whether a pause of
 * its own is stored; `resume`, whether the need's one action is Resume: a crash loop's or an exit 2's, over that pause,
 * which Resume clears, never a refusal's, an egress need's or a shared name's, which its page says how to meet), with
 * `stayed` for `egress-lost` (whether the proxy stayed on its network without the grant, so it may reach more than its
 * own hosts, rather than none), `host` for `twin` (the name two workers carry) and `fleetChat: true` for the fleet chat's
 * (issue #1292: it is in no resident list, but what it needs still needs a person), and `at`, since when, where its stored
 * stop or its egress facts say (issue #1357). Takes the snapshot's residents or a
 * role's (`residentsForRole`, `agentResidents`), whichever it is handed, and `now` for the egress facts' guard
 * (`residentNeedKinds`). A row Valkey did not answer for is not counted here: the residents' own page says it is not
 * known. A resident's open question (issue #1166) needs a person too, and is counted once, among Needs you's questions
 * (the parked rows, `residentAsks`): never here as well, so one question is never also one to fix. A spent hold is
 * never one to fix: Needs a look names it, of a resident that runs.
 */
export function residentsNeedingAPerson(view, { now = null } = {}) {
  const rows = (Array.isArray(view?.rows) ? view.rows : []).map((r) => ({ r, kinds: residentNeedKinds(r, view, { now }) }));
  const out = [];
  for (const need of RESIDENT_NEED_KINDS) {
    for (const { r, kinds } of rows) {
      if (!kinds.includes(need)) continue;
      const base = { name: r.name, state: r.entry ? residentStateOf(r, view) : r.state, reason: (r.entry ? r.status?.reason : r.reason) ?? null, stored: Boolean(r.paused), need, resume: Boolean(r.paused) && (need === "crash-loop" || need === "exit-2") };
      // Issue #1292: the fleet chat's need is still one to fix, named as the fleet chat's.
      if (r.entry ? r.entry.console === true : r.fleetChat === true) base.fleetChat = true;
      if (need === "egress-lost") base.stayed = r.entry ? ["blocked", "failed"].includes(r.status?.egress?.lost?.detach) : r.egressLost?.stayed === true;
      if (need === "twin") base.host = r.elsewhere.host;
      // Issue #1357: since when, where it is known: its own stored stop, or when its egress was first found so.
      const since = need === "crash-loop" || need === "exit-2" ? r.paused?.at : need === "egress-lost" ? (r.entry ? r.status?.egress?.lost?.at : r.egressLost?.at) : need === "egress-unread" ? (r.entry ? r.status?.egressUnread?.since : r.egressUnread?.since) : null;
      const at = typeof since === "string" ? Date.parse(since) : NaN;
      if (Number.isFinite(at)) base.at = at;
      out.push(base);
    }
  }
  return out;
}
