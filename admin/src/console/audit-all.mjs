/**
 * The audit log of every machine (issue #1382, the WorkAuditLogCalm card): the console's own hash-chained rows
 * (`audit-view.mjs` `readAuditView`) and the copy each worker keeps in Valkey of what its always-on automations did
 * (`INT-RESIDENT-AUDIT-COPY`), as one list, newest first.
 *
 * TWO KEEPERS, NEVER MIXED UP. The chain vouches for the console's rows alone. A machine's row is that machine's word, shown
 * with the machine's name and never with a state of the chain; a machine that cannot be read, that went silent or that runs a
 * release without the copy is named, so a list without its rows is never read as "it did nothing".
 *
 * THE ORDER. The console's rows keep the chain's own order, whatever their times say (a clock set back must not move a row
 * past the one it is linked to): a row counts as no newer than the row above it, and a line that is no row stands where the
 * file has it. A machine's rows go between them by their time.
 *
 * WHERE A PAGE ENDS. `before` is the chain's place, as ever, and `past` the machines': `<ms>` for every row at that time or
 * older, or `<ms>@<place>@<machine>` for the rows behind that one. Both stand in the Older link, so rows written meanwhile
 * never move a page. A `before` alone (an older link, the damaged line's) takes the machines' rows from that page's newest
 * console row down.
 */
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { machineDidWords } from "./audit-words.mjs";
import { AUDIT_WHO_RE, auditFiltered, isAuditRow, readAuditView } from "./audit-view.mjs";

const PAST_RE = /^([1-9]\d{0,14})(?:@(\d{4}-\d{2}:\d{12})@([A-Za-z0-9][A-Za-z0-9._-]{0,63}))?$/;
const MESSAGE_RE = /^[0-9a-f]{32}$/;
const DAY_MS = 86_400_000;
/** The console's writes about one message, and how far back its story looks: a message's own life and a day, in this many searches. */
const MESSAGE_KINDS = Object.freeze(["resident-message", "resident-message-withdraw"]);
const aboutMessage = (entry, ids) => isAuditRow(entry) && entry.action === "write" && MESSAGE_KINDS.includes(entry.kind) && ids.some((id) => String(entry.target ?? "").endsWith(`:${id}`));
/** A retired machine: what it wrote after its last copy came from nowhere else. Where another worker copies its rows, nothing is missing. */
const left = (m) => m.gone === true && m.copiedBy === undefined;
const STORY_DAYS = 36;
const STORY_SEARCHES = 10;
/** The most machines one page reads the rows of, by name. */
export const AUDIT_MACHINES_MAX = 50;
/** The most rows one export writes. */
export const AUDIT_EXPORT_MAX = 20_000;

/** A `past` as `{ at, place, machine }` (the last two null for a time alone), or null for anything else. */
export function auditPastOf(text) {
  const m = typeof text === "string" ? PAST_RE.exec(text) : null;
  return m === null ? null : { at: Number(m[1]), place: m[2] ?? null, machine: m[3] ?? null };
}

/** Whether the view lists the console's own rows, and the machines'. */
export const wantsChain = (q) => q?.whose !== "always-on" && !q?.machine;
export const wantsMachines = (q) => q?.whose !== "people" && !Number.isSafeInteger(q?.seq) && !q?.role && !q?.action && !q?.outcome;

/** Whether a machine's row is one the filters ask for. */
export function machineRowMatches(row, q) {
  if (q.who && row.name !== q.who && row.by !== q.who) return false;
  if (!q.q) return true;
  const needle = q.q.toLowerCase();
  const did = machineDidWords(row);
  return [row.name, row.event, row.peer, row.item, row.reason, row.message, row.by, `${row.name} ${did.before}${did.about ?? ""}${did.after}`].some((v) => typeof v === "string" && v.toLowerCase().includes(needle));
}

/** Where a machine's rows start on this page (`readResidentAuditCopy`'s `before`): "~" is past every place, "" before all. */
function machineStart(past, machine) {
  if (past === null) return null;
  if (past.machine === null || machine > past.machine) return { at: past.at, place: "~" };
  return { at: past.at, place: machine === past.machine ? past.place : "" };
}

/** A `past` above every row a machine can hold: a page of lines with no time at all has shown none of the machines' yet. */
const PAST_NONE = "999999999999999";

const placeAbove = (pos) => {
  const [month, line] = pos.split(":");
  return `${month}:${Number(line) + 1}`;
};

/**
 * The machines as the page names them: `{ list: [{ machine, at, days, silent, gone?, copiedBy?, older }], unreadable, more }`. `older` a machine at
 * work whose release copies no rows. One whose last copy is older than the days it keeps them holds none, and is left out.
 */
export async function auditMachines({ hosts, live = null, now }) {
  const [got, working] = await Promise.all([hosts().catch(() => ({ unreadable: "error" })), typeof live === "function" ? live().catch(() => null) : null]);
  if (!Array.isArray(got?.machines)) return { list: [], unreadable: typeof got?.unreadable === "string" ? got.unreadable : "error", more: 0 };
  const known = new Set(got.machines.map((m) => m.machine));
  const list = got.machines.filter((m) => now - m.at < m.days * DAY_MS).map((m) => ({ ...m, older: false }));
  const older = (Array.isArray(working) ? working : []).map((h) => (typeof h === "string" ? h : h?.name)).filter((name) => typeof name === "string" && WORKER_NAME_RE.test(name) && !known.has(name));
  for (const machine of new Set(older)) list.push({ machine, at: null, days: null, silent: false, older: true });
  return { list: list.sort((a, b) => (a.machine < b.machine ? -1 : 1)), unreadable: null, more: got.more ?? 0 };
}

/**
 * One page of the whole log: `readAuditView`'s answer with `rows` of both keepers (a machine's is `{ machine, place, row }`), `past`
 * beside `next`, and `machines` (`auditMachines`'s, each `unreadable` with a code where its rows could not be read and `from`
 * the time of its oldest row where the copy is full).
 *
 *   - `read` and `verify` are the chain's (`readAuditView`);
 *   - `hosts()` is `readResidentAuditHosts`, `rows(machine, opts)` `readResidentAuditCopy`, `live()` the workers at work. Not given
 *     (a console with no Valkey to read), the page is the console's own log and `machines` is null.
 */
export async function readAuditAll({ read, verify = null, hosts = null, rows = null, live = null, query = {}, perPage = 50, now = Date.now() } = {}) {
  const q = query ?? {};
  const none = () => ({ rows: [], positions: [], next: null });
  const chainAsked = readAuditView({ read: wantsChain(q) ? read : none, verify, query: q, perPage });
  if (!wantsMachines(q) || typeof hosts !== "function" || typeof rows !== "function") return { ...(await chainAsked), past: null, machines: null };
  const [chain, machines] = await Promise.all([chainAsked, auditMachines({ hosts, live, now })]);

  // The console's rows with the time each counts as (see the header).
  let running = Number.POSITIVE_INFINITY;
  const own = chain.rows.map((r) => {
    const at = isAuditRow(r.entry) ? Date.parse(r.entry.at) : Number.NaN;
    if (Number.isFinite(at)) running = Math.min(running, at);
    return { r, at: running };
  });
  const asked = auditPastOf(q.past);
  const first = own.find((o) => Number.isFinite(o.at))?.at ?? null;
  const past = asked ?? (typeof q.before === "string" && first !== null ? { at: first, place: null, machine: null } : null);

  const readable = machines.list.filter((m) => !m.older && (!q.machine || m.machine === q.machine));
  for (const m of readable.slice(AUDIT_MACHINES_MAX)) m.skipped = true;
  const heads = [];
  const names = new Set(chain.who);
  await Promise.all(readable.slice(0, AUDIT_MACHINES_MAX).map(async (m) => {
    const got = await rows(m.machine, { limit: perPage, before: machineStart(past, m.machine), match: (row) => machineRowMatches(row, q) }).catch(() => ({ rows: null, unreadable: "error" }));
    if (!Array.isArray(got?.rows)) {
      m.unreadable = typeof got?.unreadable === "string" ? got.unreadable : "error";
      return;
    }
    m.from = got.from ?? null;
    for (const { row } of got.rows) if (AUDIT_WHO_RE.test(row.name)) names.add(row.name);
    heads.push({ machine: m.machine, rows: got.rows, at: 0, more: got.more === true });
  }));
  heads.sort((a, b) => (a.machine < b.machine ? -1 : 1));

  const out = [];
  let ci = 0;
  let stoppedAt = null;
  // Where the chain's search stopped, counted as its rows are: never newer than what this page or an earlier one stands at.
  const reached = Number.isFinite(chain.reachedAt) ? Math.min(chain.reachedAt, running, past?.at ?? Number.POSITIVE_INFINITY) : null;
  while (out.length < perPage) {
    const c = own[ci];
    let best = null;
    for (const h of heads) {
      const x = h.rows[h.at];
      if (x !== undefined && (best === null || Date.parse(x.row.at) > Date.parse(best.rows[best.at].row.at))) best = h;
    }
    const at = best === null ? null : Date.parse(best.rows[best.at].row.at);
    if (c !== undefined && (at === null || c.at >= at)) {
      out.push({ ...c.r, countsAt: c.at });
      ci += 1;
      continue;
    }
    // The chain's search stopped before its end: what a machine did before that is the next page's, so the two stay in order.
    if (c === undefined && chain.next !== null && reached !== null && (at === null || at < reached)) {
      stoppedAt = reached;
      break;
    }
    if (best === null) break;
    const { place, row } = best.rows[best.at];
    best.at += 1;
    out.push({ machine: best.machine, place, row, countsAt: at });
  }

  const more = ci < own.length || chain.next !== null || heads.some((h) => h.at < h.rows.length || h.more);
  const last = out.at(-1) ?? null;
  const next = ci < own.length ? placeAbove(own[ci].r.pos) : chain.next ?? (own.at(-1)?.r.pos ?? q.before ?? null);
  const pastNext = stoppedAt !== null ? String(Math.max(1, stoppedAt - 1)) : last === null ? q.past ?? null : last.machine !== undefined ? `${last.countsAt}@${last.place}@${last.machine}` : Number.isFinite(last.countsAt) ? String(Math.min(last.countsAt, past?.at ?? last.countsAt)) : q.past ?? PAST_NONE;
  return { ...chain, rows: out.map(({ countsAt: _at, ...r }) => r), next: more ? next : null, past: more ? pastNext : null, who: [...names].sort(), machines };
}

/**
 * One message from sent to answered (`p-walc-xmessage`): every machine's rows about it, its answer or what it answers, oldest
 * first, and the console's own row where a person sent it. `{ id, steps: [{ machine, row } | { entry, state }], unreadable, unsearched, behind }`,
 * `unreadable` what could not be read, `unsearched` true where the console's log goes on past the last search with rows a message may
 * be in, and `behind` the machines whose rows may not all be here: silent, retired, of an older release, or past the most one page reads. Its words are in no row.
 */
export async function readAuditMessage({ id, read, verify = null, hosts, rows, live = null, links = null, now = Date.now() }) {
  if (typeof id !== "string" || !MESSAGE_RE.test(id)) return null;
  const machines = await auditMachines({ hosts, live, now });
  const linked = typeof links === "function" ? await links(id).catch(() => null) : null;
  const ids = new Set([id, linked?.replyTo, linked?.answerId].filter((x) => typeof x === "string" && MESSAGE_RE.test(x)));
  const steps = [];
  const unreadable = machines.unreadable === null ? [] : ["every machine"];
  // A person's message is one row of the console's own, found by its id. A message lives for 35 days at most, so the search ends at a
  // stretch of rows that are all older: one row with a wrong time ends nothing. Nothing about a message is older than its sending.
  const chainOfMessage = async (one) => {
    const found = [];
    let before = null;
    for (let i = 0; i < STORY_SEARCHES; i += 1) {
      const view = await readAuditView({ read, verify, query: { q: one, ...(before === null ? {} : { before }) }, perPage: 20 }).catch(() => ({ unreadable: "error" }));
      if (typeof view.unreadable === "string") return { found, end: "unreadable" };
      found.push(...view.rows);
      if (view.next === null || found.some((r) => aboutMessage(r.entry, [one]) && r.entry.kind === "resident-message") || (Number.isFinite(view.newestAt) && view.newestAt < now - STORY_DAYS * DAY_MS)) return { found, end: "whole" };
      before = view.next;
    }
    return { found, end: "unsearched" };
  };
  const chainRows = Promise.all([...ids].map(chainOfMessage));
  const readable = machines.list.filter((m) => !m.older);
  const unasked = readable.slice(AUDIT_MACHINES_MAX);
  await Promise.all(readable.slice(0, AUDIT_MACHINES_MAX).map(async (m) => {
    const got = await rows(m.machine, { limit: 50, match: (row) => ids.has(row.message) }).catch(() => ({ rows: null }));
    if (!Array.isArray(got?.rows)) unreadable.push(m.machine);
    // Reversed: a machine's own rows of one moment keep the order they were written in.
    else for (const { row } of [...got.rows].reverse()) steps.push({ machine: m.machine, row, at: Date.parse(row.at) });
  }));
  const seen = new Set();
  const chains = await chainRows;
  if (chains.some((c) => c.end === "unreadable")) unreadable.push("this console's own log");
  for (const { found } of chains) for (const r of found) {
    // A write's own receipt says nothing a reader of this needs beside the write, and a damaged row is listed whatever was asked for.
    if (!aboutMessage(r.entry, [...ids]) || seen.has(r.pos)) continue;
    seen.add(r.pos);
    steps.push({ entry: r.entry, state: r.state, at: Date.parse(r.entry.at) });
  }
  return { id, steps: steps.sort((a, b) => a.at - b.at).map(({ at: _at, ...s }) => s), unreadable, unsearched: chains.some((c) => c.end === "unsearched"), behind: machines.list.filter((m) => m.silent || left(m) || m.older || unasked.includes(m)).map((m) => m.machine) };
}

/** `own` first and whatever `row` says beside it, `own`'s words standing for a name both have. */
const withOwn = (own, row) => ({ ...own, ...row, ...own });

/**
 * The filtered log as JSON lines, a page at a time: each row says who kept it (`keptBy` `chain` or `machine`). The last line, where
 * one is, says what is not in the file: past `AUDIT_EXPORT_MAX` rows, or a machine whose rows could not be read, were not read, or
 * may be behind since it went silent. What a row says of itself never stands in for who kept it or how it stands in the chain.
 */
export async function* auditExportLines(opts, { max = AUDIT_EXPORT_MAX, perPage = 499 } = {}) {
  let query = opts.query ?? {};
  let written = 0;
  const missing = new Map();
  for (;;) {
    const view = await readAuditAll({ ...opts, query, perPage });
    if (typeof view.unreadable === "string") missing.set("chain", view.unreadable);
    if (view.machines?.unreadable) missing.set("machines", view.machines.unreadable);
    for (const m of view.machines?.list ?? []) if (query.machine && m.machine !== query.machine) continue; else if (m.older) missing.set(m.machine, "older-release"); else if (m.unreadable) missing.set(m.machine, m.unreadable); else if (m.skipped) missing.set(m.machine, "not-read"); else if (m.silent || left(m)) missing.set(m.machine, `${m.silent ? "silent" : "gone"}-since ${new Date(m.at).toISOString()}`);
    if (view.machines?.more > 0) missing.set("machinesPast", view.machines.more);
    let text = "";
    let over = false;
    for (const r of view.rows) {
      if (written === max) {
        over = true;
        break;
      }
      written += 1;
      text += `${JSON.stringify(r.machine === undefined ? withOwn({ keptBy: "chain", state: r.state, place: r.pos }, r.entry) : withOwn({ keptBy: "machine", machine: r.machine }, r.row))}\n`;
    }
    if (text !== "") yield text;
    const goesOn = view.next !== null || view.past !== null;
    if (!goesOn || written === max || Number.isSafeInteger(query.seq)) {
      const cut = over || (goesOn && written === max);
      if (cut || missing.size > 0) yield `${JSON.stringify({ notInThisFile: { ...(cut ? { rowsPast: max } : {}), ...Object.fromEntries(missing) } })}\n`;
      return;
    }
    query = { ...query, before: view.next, past: view.past };
  }
}

/** Whether the view asks for less than everything: the panel's Clear, and its words where nothing is listed. */
export const auditNarrowed = (q) => auditFiltered(q) || Boolean(q?.whose || q?.machine);
