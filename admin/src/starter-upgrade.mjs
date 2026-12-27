/**
 * An applied starter's upgrade, its roll back, and what state it is in (issue #1324, `INT-STARTER-LEDGER`, `REQ-STARTERS`).
 *
 * THE ONE PLANNER. An upgrade and a roll back are the same move: from what the ledger says was written, through what is on
 * the disk and in the files now, to a target. An upgrade's target is this release's copy of a built-in starter, or a commit
 * or a folder a person typed for an outside one, resolved with the answers given at apply (the ledger's `body`); a roll
 * back's is `.previous/`, the files and entries as they were before the last upgrade. So one preview says, file by file and
 * entry by entry, for both:
 *
 *   - a file still as it was written is replaced (or removed, where the target drops it), as a diff; one a person edited is
 *     kept and named, unless the person ticked "replace my edit" for it; one a kept entry still runs is kept too;
 *   - an entry still as it was written is replaced; one a person changed is kept and named, with the new version beside it;
 *     a part the target adds is added when it is required and offered when it is optional (never added unasked); one it
 *     drops is removed where it is still as written; one the person removed stays removed;
 *   - each widening on a line of its own: a higher cap per run, a new schedule, a higher day hold, a new page it keeps, a new
 *     egress host, a new role, a higher day cap.
 *
 * A version 1 ledger has no file digests. Of a built-in starter they are the release's frozen record (`STARTER_V1_FILES`), so
 * its files are judged as a version 2 ledger's; of an outside one no file of it can be called as written: each that differs
 * from the target is kept unless ticked. Either way the upgrade records what it wrote, version 2. The closed lists hold: the target is a
 * starter `starterFromFiles` validated, so an upgrade carries nothing an apply could not (`INT-STARTER-FORMAT`).
 *
 * THE WRITES, at the Confirm, each re-checking what the preview read: the folder's files and ledger by digest, and the
 * triggers, projects and limits files by the writers' own `expect`. `.previous.next/` is made exclusively (the lock: a second
 * change of the same starter finds it and stops) and holds what is there now, with the record of it; then the ledger says
 * `upgrading`, the files are written, the day cap row, and the triggers and desks through the triggers file's own writer and
 * lock. A write refused after an earlier one puts the earlier ones back from `.previous.next/`; a take back that is refused
 * leaves the ledger `partial`, with Roll back and Undo. At the end an upgrade's `.previous.next/` becomes `.previous/`, one
 * step only, and a roll back removes both.
 *
 * Authority: a person in the operator console, as for an apply. The fleet chat may propose upgrading a built-in starter as a
 * card; an outside one and a roll back are a person's alone.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import cronParser from "cron-parser";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { roleEntriesFor } from "@edgehero/pi-dispatch/model-roles";
import { parseProjects } from "@edgehero/pi-dispatch/projects";
import { parseScopedLimits } from "@edgehero/pi-dispatch/scoped-limits";
import { STARTER_HALF_FILE_RE, STARTER_HEALTH_KEY, STARTER_LEDGER_FILE, STARTER_LEDGER_VERSION, STARTER_NAME_RE, readAppliedStarterFiles, readStarterFolder, resolveStarter, starterFileDigestOf, starterFilesDigestOf, starterFilesOf, starterFromFiles } from "@edgehero/pi-dispatch/starter-format";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { writeInputs, writeScopedLimits } from "./read-model.mjs";
import { defaultEgressOf, defaultFolderOf, defaultImageOf } from "./resident-plans.mjs";
import { parseStarterSource } from "./starter-sources.mjs";
import { STARTER_V1_FILES } from "./starter-v1-files.mjs";

export const STARTER_UPGRADE_FIELDS = Object.freeze(["name", "source", "replace", "include"]);
export const STARTER_ROLLBACK_FIELDS = Object.freeze(["name"]);
/** The kept copy of what the last upgrade replaced, and the one a change in progress writes first. Dot names: no read of a starter's files sees them. */
export const PREVIOUS_DIR = ".previous";
export const PREVIOUS_NEXT_DIR = ".previous.next";
/** Where the roll back of a change stopped half way moves that change's copy while it works: a dot name, which no read sees. */
const STOPPED_DIR = ".previous.stopped";
/**
 * The states of an applied starter, in the order the row says them when several are true (the WorkAutomations card): a
 * machine whose copy differs can make a job run something else, a newer copy has an act, and an edit only says what an
 * upgrade keeps. `unknown` is a version 1 ledger's.
 */
export const APPLIED_STARTER_STATES = Object.freeze(["differs", "newer", "edited", "current", "unknown"]);

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sha = (text) => createHash("sha256").update(text).digest("hex");
const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : plain(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
/** `starterEntryDigestOf`, the ledger's digest of an entry, here too so this module imports nothing of the apply's. */
const digestOf = (entry) => sha(JSON.stringify(canonical(entry ?? null)));
const pretty = (value) => `${JSON.stringify(value, null, 2)}\n`;
const refuse = (refusal, status = 400) => ({ refusal, status });
const dollars = (s) => `$${Number(s).toFixed(2)}`;
const PATH_RE = /^(starter\.json|README\.md|(skills|desk)\/[a-z][a-z0-9-]{0,63}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,63})$/;
const PART_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** Whether a trigger asks for a watch source by name: the rule on it, or a schedule that only runs while its target is off (issue #1626). */
export const namesSource = (entry, name) => entry?.on?.source === name || entry?.run?.onlyWhenOff?.source === name;
/** An entry without its health target, for where the target will not be there: it then runs at every hour of its schedule. */
const everyDayOf = (entry) => {
  if (!plain(entry?.run?.onlyWhenOff)) return entry;
  const { onlyWhenOff: _off, ...run } = entry.run;
  return { ...entry, run };
};
/** What a health source measures, in a sentence: its targets by id, where, and how often. */
export function healthSays(source) {
  const { targets, intervalMinutes } = source.health;
  const ids = targets.map((t) => t.id);
  const where = [...new Set(targets.map((t) => t.repo).filter((r) => typeof r === "string").map((r) => r.slice(r.indexOf(":") + 1)))];
  return `Measures ${ids.length <= 1 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`}${where.length > 0 ? ` of ${where.join(" and ")}` : ""} every ${intervalMinutes} minutes, without a model`;
}

/** A role entry's model: `"provider/model"`, `{ model }`, or the first of `{ candidates }` (the apply's `roleModelOf`). */
function roleModelOf(entry) {
  if (typeof entry === "string") return entry;
  if (plain(entry) && typeof entry.model === "string") return entry.model;
  if (plain(entry) && Array.isArray(entry.candidates) && typeof entry.candidates[0] === "string") return entry.candidates[0];
  return null;
}

/**
 * Whether a day cap row is still the one a starter wrote, whose digest its ledger keeps: by its amount, not its spelling. The
 * scoped-limits writer writes every row of the file again on each change, and spells an amount it parsed with two decimals, so
 * the `"10"` an apply wrote reads `"10.00"` once another starter adds its row. A row with any other key, or another amount, is not.
 */
export function limitRowAsWritten(row, digest) {
  if (!plain(row) || typeof row.scope !== "string" || Object.keys(row).some((k) => k !== "scope" && k !== "dayUsd")) return false;
  const amount = Number(row.dayUsd);
  if (!Number.isFinite(amount)) return false;
  const spellings = new Set([row.dayUsd, String(amount), amount.toFixed(2), amount.toFixed(1)]);
  return [...spellings].some((dayUsd) => digestOf({ scope: row.scope, dayUsd }) === digest);
}

/**
 * What a ledger says was written: `{ files: Map(path, sha256) | null, filesDigest, entries: Map(part, entry) | null, desks:
 * Map(name, entry) | null }`. `entries` are the parts it wrote and those a person removed since, which stay removed. Version 1
 * kept only the entries' digests, and no files; of a built-in starter its files are known all the same, as 5.6.0 shipped them
 * (`STARTER_V1_FILES`), since no release changed one before version 2. Of an outside one they are not known.
 */
export function writtenOf(ledger) {
  const entries = plain(ledger?.entries) ? new Map((Array.isArray(ledger.entries.triggers) ? ledger.entries.triggers : []).filter((e) => typeof e?.part === "string" && plain(e.entry)).map((e) => [e.part, e.entry])) : null;
  const desks = plain(ledger?.entries) ? new Map(Object.entries(plain(ledger.entries.residents) ? ledger.entries.residents : {}).filter(([, e]) => plain(e?.entry)).map(([name, e]) => [name, e.entry])) : null;
  // What it measures (issue #1626): a source holds no tag of its starter, so it is the starter's by its ledger alone. A ledger
  // from before has none.
  const sources = new Map(Object.entries(plain(ledger?.entries?.sources) ? ledger.entries.sources : {}).filter(([, e]) => plain(e?.entry)).map(([name, e]) => [name, e.entry]));
  if (Array.isArray(ledger?.files)) {
    const files = ledger.files.filter((f) => typeof f?.path === "string" && typeof f?.sha256 === "string");
    return { files: new Map(files.map((f) => [f.path, f.sha256])), filesDigest: typeof ledger.filesDigest === "string" ? ledger.filesDigest : starterFilesDigestOf(files), entries, desks, sources };
  }
  const frozen = ledger?.source === "builtin" && Number(ledger?.version) < 2 && Object.hasOwn(STARTER_V1_FILES, ledger?.name ?? "") ? STARTER_V1_FILES[ledger.name] : null;
  if (frozen) return { files: new Map(frozen.files.map((f) => [f.path, f.sha256])), filesDigest: frozen.filesDigest, entries, desks, sources };
  return { files: null, filesDigest: null, entries, desks, sources };
}

/**
 * Each entry the triggers file holds of starter `name`, by the part it came from: `{ parts: Map(key, { index, entry, asWritten }),
 * other: [{ index, entry, asWritten }], desks: Map(name, { entry, asWritten }) }`. A part is found by the ledger's own entry
 * where it is still as written (version 2), by a schedule's id (`<starter>_<key>`), then by its trigger type and flow among the
 * starter's parts. One that matches none is `other`: kept, as an entry no part of the target speaks for.
 */
export function entriesOfStarter({ name, ledger, raw, docs = [] }) {
  const written = writtenOf(ledger);
  const v1 = new Set(Array.isArray(ledger?.triggers) ? ledger.triggers : []);
  const byDigest = new Map([...(written.entries ?? new Map())].map(([key, entry]) => [digestOf(entry), key]));
  const candidates = [
    ...[...(written.entries ?? new Map())].map(([key, entry]) => ({ key, type: entry?.on?.type, flow: entry?.run?.flow })),
    ...docs.filter(Boolean).flatMap((doc) => [...doc.parts.map((p) => ({ key: p.key, type: p.trigger.on.type, flow: p.trigger.run.flow })), ...(doc.health ? [{ key: STARTER_HEALTH_KEY, type: "watch", flow: undefined }] : [])]),
  ];
  const parts = new Map();
  const other = [];
  const rows = (Array.isArray(raw?.triggers) ? raw.triggers : []).map((entry, index) => ({ entry, index, d: digestOf(entry) })).filter((r) => r.entry?.starter === name);
  // Issue #1324: what is still as written takes its part first, wherever it stands in the file, so a person's copy of a rule
  // above the starter's own is never taken for it. Then the rest, by a schedule's id and then by trigger type and flow.
  const isWritten = (d) => (written.entries !== null ? byDigest.has(d) : v1.has(d));
  for (const r of [...rows.filter((x) => isWritten(x.d)), ...rows.filter((x) => !isWritten(x.d))]) {
    const { entry, index, d } = r;
    let key = byDigest.get(d) ?? null;
    if ((key === null || parts.has(key)) && entry?.on?.type === "cron" && typeof entry.on.id === "string" && entry.on.id.startsWith(`${name}_`)) key = entry.on.id.slice(name.length + 1);
    if (key === null || parts.has(key)) key = candidates.find((c) => !parts.has(c.key) && c.type === entry?.on?.type && c.flow === entry?.run?.flow)?.key ?? null;
    const asWritten = written.entries !== null ? key !== null && written.entries.has(key) && digestOf(written.entries.get(key)) === d : v1.has(d);
    if (key === null || parts.has(key)) other.push({ index, entry, asWritten });
    else parts.set(key, { index, entry, asWritten });
  }
  other.sort((a, b) => a.index - b.index);
  const desks = new Map();
  for (const [rname, entry] of Object.entries(plain(raw?.residents) ? raw.residents : {})) {
    if (entry?.starter !== name) continue;
    const d = digestOf(entry);
    const asWritten = written.desks !== null ? written.desks.has(rname) && digestOf(written.desks.get(rname)) === d : ledger?.residents?.[rname] === d;
    desks.set(rname, { entry, asWritten });
  }
  const sources = new Map();
  for (const [sname, entry] of written.sources) {
    const now = plain(raw?.watchSources) && Object.hasOwn(raw.watchSources, sname) ? raw.watchSources[sname] : null;
    if (now !== null) sources.set(sname, { entry: now, asWritten: digestOf(now) === digestOf(entry) });
  }
  return { parts, other, desks, sources };
}

/** A starter's document from its files, or null where they do not hold one that validates. */
const docOf = (files) => {
  if (!Array.isArray(files)) return null;
  const got = starterFromFiles(files);
  return got.refused ? null : got.doc;
};

/** The label of a copy: a release, a short commit, or "the folder's copy". */
export function copyLabelOf({ source, release = null, commit = null } = {}) {
  if (source === "builtin") return release ?? "an earlier release";
  if (typeof commit === "string") return commit.slice(0, 7);
  return "the folder's copy";
}

/**
 * What an applied starter's row says (the WorkAutomations card's five states): `{ states, differsOn, newer, edited }`,
 * `states` in `APPLIED_STARTER_STATES`' order, the first standing in the row. `copy` is `readAppliedStarterFiles` of its
 * folder here; `builtin` this release's copy for a built-in starter (`{ files, doc }`); `hosts` the machines' published
 * loads (`readHostLoadsView`), whose `starters` rows say each one's digest. A machine is named only from a current record
 * that lists the starter with another digest than this copy's, or with none it could read: an older or silent one is not known.
 */
export function appliedStateOf({ name, ledger, copy, builtin = null, raw = null, hosts = [], release = null }) {
  const states = [];
  const here = Array.isArray(copy?.files) ? starterFilesDigestOf(copy.files) : null;
  const differsOn = (Array.isArray(hosts) ? hosts : []).filter((h) => h?.state === "current" && Array.isArray(h.starters)).flatMap((h) => {
    const row = h.starters.find((s) => s?.name === name);
    return row && (row.filesDigest === null || (here !== null && row.filesDigest !== here)) ? [h.name] : [];
  });
  if (differsOn.length > 0) states.push("differs");
  const written = writtenOf(ledger);
  if (written.files === null) {
    states.push("unknown");
    return { states, differsOn, newer: null, edited: [] };
  }
  let newer = null;
  if (ledger.source === "builtin" && builtin && Array.isArray(builtin.files)) {
    const target = new Map(builtin.files.map((f) => [f.path, starterFileDigestOf(f.text)]));
    if (starterFilesDigestOf(builtin.files) !== written.filesDigest) {
      const paths = new Set([...written.files.keys(), ...target.keys()]);
      const files = [...paths].filter((p) => written.files.get(p) !== target.get(p)).length;
      const oldDoc = docOf(copy?.files?.some((f) => f.path === "starter.json" && starterFileDigestOf(f.text) === written.files.get("starter.json")) ? copy.files : null);
      const keys = new Set([...(oldDoc?.parts ?? []).map((p) => p.key), ...(builtin.doc?.parts ?? []).map((p) => p.key), ...Object.keys(oldDoc?.residents ?? {}), ...Object.keys(builtin.doc?.residents ?? {}), ...(oldDoc?.health || builtin.doc?.health ? [STARTER_HEALTH_KEY] : [])]);
      const def = (doc, key) => JSON.stringify(canonical(doc?.parts?.find((p) => p.key === key) ?? doc?.residents?.[key] ?? (key === STARTER_HEALTH_KEY ? doc?.health : null) ?? null));
      const parts = oldDoc === null ? null : [...keys].filter((k) => def(oldDoc, k) !== def(builtin.doc, k)).length;
      newer = { release: release ?? null, files, parts };
      states.push("newer");
    }
  }
  const edited = [];
  if (Array.isArray(copy?.files)) {
    const disk = new Map(copy.files.map((f) => [f.path, starterFileDigestOf(f.text)]));
    for (const path of [...new Set([...disk.keys(), ...written.files.keys()])].sort()) if (disk.get(path) !== written.files.get(path)) edited.push(path);
  } else edited.push(`its folder (${copy?.refused ?? "not read"})`);
  if (raw) {
    const mine = entriesOfStarter({ name, ledger, raw });
    for (const [key, e] of mine.parts) if (!e.asWritten) edited.push(`the part ${key}`);
    for (const e of mine.other) if (!e.asWritten) edited.push(automationName(e.entry, e.index, () => `rule ${e.index + 1}`));
    for (const [rname, e] of mine.desks) if (!e.asWritten) edited.push(`the page ${rname} keeps`);
    for (const [sname, e] of mine.sources) if (!e.asWritten) edited.push(`what ${sname} measures`);
  }
  if (edited.length > 0) states.push("edited");
  if (states.length === 0 || (states.length === 1 && states[0] === "differs")) states.push("current");
  return { states, differsOn, newer, edited };
}

/** The most starts a week a pattern is counted to: one a second is past it, and every pattern more often than that is "more". */
const RUNS_COUNTED = 20_000;
/**
 * How many times a cron pattern starts in one week, counted over a fixed week (5 to 12 January 2026, UTC: no clock is read,
 * and every week of a pattern without a day of the month starts as often), or null where it does not parse. The worker's own
 * reading of a pattern is cron-parser's, which this counts with.
 */
export function startsInAWeek(pattern) {
  let it;
  try {
    it = cronParser.parseExpression(String(pattern), { currentDate: new Date(Date.UTC(2026, 0, 5)), endDate: new Date(Date.UTC(2026, 0, 12)), tz: "UTC" });
  } catch {
    return null;
  }
  let n = 0;
  for (; n < RUNS_COUNTED; n += 1) {
    try {
      it.next();
    } catch {
      break;
    }
  }
  return n;
}

/** Each widening between what is there and what the target writes, a sentence each (the card's "What it may do more of"). */
function wideningsOf({ label, steps, oldDoc, newDoc, limit }) {
  const out = [];
  for (const s of steps.filter((x) => x.kind === "trigger" && (x.act === "replace" || x.act === "add"))) {
    const before = Number(s.before?.run?.maxCostUsd);
    const after = Number(s.after?.run?.maxCostUsd);
    const cost = Number.isFinite(after) ? `, up to ${dollars(after)} a run` : "";
    // Issue #1626: an issue it keeps by itself, and a schedule that no longer ends free on a day its target is met.
    if (s.after?.run?.mode === "issue" && s.before === null) out.push(`It keeps an issue in ${s.after.run.issue.repo} for each health target that is off, and closes it once the target was met for ${s.after.run.issue.closeAfter}`);
    if (s.act === "replace" && s.before?.run?.onlyWhenOff && !s.after?.run?.onlyWhenOff) out.push(`Spend: ${s.key} no longer ends free on a day the health target ${s.before.run.onlyWhenOff.target} is met, so it runs at every hour of its schedule${cost}`);
    // A schedule starts by itself, so a part that becomes one, or one that starts more often, may spend more (issue #1324).
    const cron = s.after?.on?.type === "cron";
    const wasCron = s.before?.on?.type === "cron";
    if (cron && (s.act === "add" || !wasCron)) out.push(`A new schedule: ${s.key}, ${s.after.on.pattern} UTC${cost}`);
    else if (cron && s.after.on.pattern !== s.before.on.pattern) {
      const now = startsInAWeek(s.after.on.pattern);
      const was = startsInAWeek(s.before.on.pattern);
      if (now === null || was === null || now > was) out.push(`A schedule that starts more often: ${s.key}, ${s.after.on.pattern} UTC, was ${s.before.on.pattern}${cost}`);
    }
    if (s.act === "replace" && Number.isFinite(after) && (!Number.isFinite(before) || after > before)) out.push(`A higher cap: ${s.key} may cost up to ${dollars(after)} a run${Number.isFinite(before) ? `, was ${dollars(before)}` : ""}`);
  }
  for (const s of steps.filter((x) => x.kind === "desk" && (x.act === "replace" || x.act === "add"))) {
    const before = Number(s.before?.dayHoldUsd);
    const after = Number(s.after?.dayHoldUsd);
    if (s.act === "add") out.push(`A new page it keeps: ${s.key}, its day may cost ${dollars(after)}`);
    else if (Number.isFinite(after) && Number.isFinite(before) && after > before) out.push(`A page it keeps: ${s.key}'s day may cost ${dollars(after)}, was ${dollars(before)}`);
  }
  const oldHosts = new Set(oldDoc?.egressNeeds ?? []);
  for (const host of newDoc?.egressNeeds ?? []) if (oldDoc !== null && !oldHosts.has(host)) out.push(`A new host: ${host}. Allow it under Network, or the parts that need it say they could not reach it`);
  const oldRoles = new Set(oldDoc?.roles ?? []);
  for (const role of newDoc?.roles ?? []) if (oldDoc !== null && !oldRoles.has(role)) out.push(`A new role: ${role}${role === "explorer" ? ", for sizing and searching. Map it to a model first, or it uses cheap" : ". Map it to a model first, on Models"}`);
  if (limit?.act === "replace" && Number(limit.after.dayUsd) > Number(limit.before.dayUsd)) out.push(`A higher day cap: ${label} may spend ${dollars(limit.after.dayUsd)} a day, was ${dollars(limit.before.dayUsd)}`);
  return out;
}

/**
 * The plan of a change of one applied starter, pure but for nothing: every read is given. `kind` is `upgrade` or `rollback`.
 *
 *   ledger    the ledger now; `copy` its folder's files now (`{ files }`); `raw` the triggers file as JSON; `limitsRaw` its rows
 *   target    `{ doc, files, source, release?, commit? }` for an upgrade; for a roll back `{ files, record }`, `.previous/`
 *   answers   `{ forge, repo, folder, leaveOut, include, capUsd, project }`, the ledger's body; `roleModels` as mapped now
 *   replace   paths whose edit the person said to replace, or true for every one; `include` the offered parts they chose
 *   newDesk   `(name, entry) -> entry | { refusal }`: the image, folder, worker, venue and egress an apply would give a new desk
 *
 * Answers `{ refusal }` or `{ files, steps, other, limit, widenings, next, counts }`: `files` a row per path with its act
 * (`same`, `replace`, `add`, `remove`, `keep`) and why; `steps` a row per part and desk; `next` the triggers and residents as
 * they will be, and the record the ledger then holds.
 */
export function planStarterChange({ kind, stopped = false, name, label, ledger, copy, raw, limitsRaw = [], target, answers, roleModels = {}, replace = [], include = [], newDesk, skillsDir, siblings = [], repoInProject = true, now }) {
  if (!Array.isArray(copy?.files)) return refuse(`starters/${name}/ does not read as a starter's folder (${copy?.refused ?? "not read"}); copy it again, or Undo it, before changing it.`, 409);
  const written = writtenOf(ledger);
  const replaceAll = replace === true;
  const replaced = new Set(Array.isArray(replace) ? replace : []);
  const disk = new Map(copy.files.map((f) => [f.path, f.text]));
  const oldDoc = docOf(copy.files);
  const rollback = kind === "rollback";
  const record = rollback ? target.record : null;
  const newDoc = rollback ? docOf(target.files) : target.doc;
  const mine = entriesOfStarter({ name, ledger, raw, docs: [oldDoc, newDoc] });

  // ---- the entries the target writes, by part and by desk
  const wantParts = new Map();
  const wantDesks = new Map();
  const wantSources = new Map();
  const leftOut = [];
  if (rollback) {
    // `.previous/` is a folder on the disk, so what its record says is taken only where it is what its own starter.json makes,
    // with the answers this starter was applied with: a record changed by hand (another model, a direct one, a new rule) is
    // refused whole, never written (issue #1324).
    if (newDoc === null) return refuse(`starters/${name}/.previous does not hold a starter that reads, so Roll back is refused. Nothing was written; Undo it, or upgrade it again.`, 409);
    const prior = writtenOf(record);
    // With the answers given at apply and the parts added since, as the ledger's body has them, never the record's own keys: a
    // record that lists an optional part nobody added is a record changed by hand (issue #1324).
    const r = resolveStarter(newDoc, { forge: answers.forge ?? null, repo: answers.repo ?? null, folder: answers.folder ?? null, skillsDir, project: answers.project ?? null, leaveOut: answers.leaveOut ?? [], include: answers.include ?? [], roleModels });
    r.triggers.forEach((t) => {
      if (t.run.model !== undefined && !roleModels[t.run.model.slice(5)] && t.run.model === "role:explorer" && roleModels.cheap) t.run.model = "role:cheap";
    });
    const made = new Map(r.partKeys.map((key, i) => [key, r.triggers[i]]));
    const byHand = (what) => refuse(`Roll back is refused: what starters/${name}/.previous keeps of ${what} is not what its starter.json makes of it with the answers you gave, so it was changed by hand, or the roles were mapped to other models since. Nothing was written; Undo it, or upgrade it again.`, 409);
    for (const [key, entry] of prior.entries ?? []) {
      // A schedule whose target a person took away was written to run every day (issue #1626), which the record then says too.
      if (!made.has(key) || ![digestOf(made.get(key)), digestOf(everyDayOf(made.get(key)))].includes(digestOf(entry))) return byHand(key);
      wantParts.set(key, entry);
    }
    for (const [sname, entry] of prior.sources) {
      if (!Object.hasOwn(r.sources, sname)) continue;
      if (digestOf(r.sources[sname]) !== digestOf(entry)) return byHand(`what ${sname} measures`);
      wantSources.set(sname, entry);
    }
    // A page's own fields are its starter.json's; where it runs (its image, folder, worker and venue) is this host's, as the
    // ledger wrote it now, or as a new page's would be where the upgrade removed it.
    const INFRA = ["image", "folder", "worker", "venue", "egress"];
    const starterSide = (e) => Object.fromEntries(Object.entries(e ?? {}).filter(([k]) => !INFRA.includes(k)));
    for (const [rname, entry] of prior.desks ?? []) {
      const resolved = r.residents[rname] ?? null;
      if (resolved === null || digestOf(starterSide(resolved)) !== digestOf(starterSide(entry))) return byHand(`the page ${rname} keeps`);
      const here = written.desks?.get(rname) ?? mine.desks.get(rname)?.entry ?? newDesk(rname, resolved);
      if (here?.refusal) return here;
      const same = (k) => JSON.stringify(entry[k] ?? null) === JSON.stringify(here[k] ?? null);
      if (!["image", "folder", "worker", "venue"].every(same) || JSON.stringify(entry.egress ?? null) !== JSON.stringify(defaultEgressOf(entry.models).egress ?? null)) return byHand(`where the page ${rname} runs`);
      wantDesks.set(rname, entry);
    }
  } else {
    const applied = [...mine.parts.keys()];
    const r = resolveStarter(newDoc, { forge: answers.forge ?? null, repo: answers.repo ?? null, folder: answers.folder ?? null, skillsDir, project: answers.project ?? null, repoInProject, leaveOut: answers.leaveOut ?? [], include: [...new Set([...(answers.include ?? []), ...applied, ...include])], roleModels });
    const missing = new Set();
    r.triggers.forEach((t, i) => {
      const role = t.run.model?.slice(5);
      if (role !== undefined && !roleModels[role]) {
        if (role === "explorer" && roleModels.cheap) t.run.model = "role:cheap";
        else missing.add(role);
      }
      wantParts.set(r.partKeys[i], t);
    });
    for (const left of r.leftOut.filter((l) => /not mapped/.test(l.why))) missing.add("cheap");
    if (missing.size > 0) return refuse(`Map the roles ${[...missing].join(" and ")} to models you hold first, on Models. ${label} runs on them.`, 409);
    for (const [rname, entry] of Object.entries(r.residents)) {
      const cur = mine.desks.get(rname)?.entry ?? null;
      const made = cur ? { ...entry, image: cur.image, folder: cur.folder, worker: cur.worker, venue: cur.venue, ...defaultEgressOf(entry.models) } : newDesk(rname, entry);
      if (made?.refusal) return made;
      wantDesks.set(rname, made);
    }
    for (const [sname, entry] of Object.entries(r.sources)) wantSources.set(sname, entry);
    leftOut.push(...r.leftOut);
  }
  const oldKeys = new Set([...(oldDoc?.parts ?? []).map((p) => p.key), ...(written.entries ? written.entries.keys() : [])]);
  // Written once and not in the file now: a person removed it, and it stays removed. Version 2 says what was written; of
  // version 1 the digests say it, an entry the target writes now that was written then. A roll back's ledger is the one the
  // upgrade wrote, so a part that upgrade removed is not in it, and goes back.
  const v1Digests = new Set(Array.isArray(ledger.triggers) ? ledger.triggers : []);
  const removedByPerson = (key, after) => (written.entries !== null ? written.entries.has(key) : v1Digests.has(digestOf(after)));
  const deskRemovedByPerson = (rname, after) => (written.desks !== null ? written.desks.has(rname) : ledger.residents?.[rname] === digestOf(after));

  const steps = [];
  const nextTriggers = (Array.isArray(raw.triggers) ? raw.triggers : []).map((t) => t);
  // ---- what it measures (issue #1626), before the schedules that name it: only what the file will hold decides what they say.
  // An automation that stays as it is (a person's own, or a part they changed) keeps the source it asks for, and its target.
  const replaceable = new Set([...mine.parts.values()].filter((e) => e.asWritten).map((e) => e.index));
  const stays = nextTriggers.filter((_, i) => !replaceable.has(i));
  const asksFor = (sname, entry) => stays.some((t) => namesSource(t, sname) && (entry === null || (t.run?.onlyWhenOff !== undefined && !entry.health.targets.some((x) => x.id === t.run.onlyWhenOff.target))));
  const nextSources = { ...(plain(raw.watchSources) ? raw.watchSources : {}) };
  const stepOfSource = (sname, rest) => steps.push({ kind: "source", key: sname, ...rest });
  for (const [sname, after] of wantSources) {
    const cur = mine.sources.get(sname);
    if (cur) {
      if (digestOf(cur.entry) === digestOf(after)) stepOfSource(sname, { act: "same", before: cur.entry, after });
      else if (!cur.asWritten) stepOfSource(sname, { act: "keep", why: "changed", before: cur.entry, after });
      else if (asksFor(sname, after)) stepOfSource(sname, { act: "keep", why: "used", before: cur.entry, after: cur.entry });
      else {
        stepOfSource(sname, { act: "replace", before: cur.entry, after });
        nextSources[sname] = after;
      }
    } else if (written.sources.has(sname)) stepOfSource(sname, { act: "keep", why: "removed", before: null, after });
    else {
      if (Object.hasOwn(nextSources, sname)) return refuse(`A watch source is named ${sname} already: rename it, then preview this again.`, 409);
      stepOfSource(sname, { act: "add", before: null, after });
      nextSources[sname] = after;
    }
  }
  for (const [sname, cur] of mine.sources) {
    if (wantSources.has(sname)) continue;
    if (!cur.asWritten) stepOfSource(sname, { act: "keep", why: "changed-dropped", before: cur.entry, after: null, owned: written.sources.get(sname) });
    else if (asksFor(sname, null)) stepOfSource(sname, { act: "keep", why: "used", before: cur.entry, after: cur.entry });
    else {
      stepOfSource(sname, { act: "remove", before: cur.entry, after: null });
      delete nextSources[sname];
    }
  }
  if (rollback && !stopped) {
    for (const [sname, entry] of written.sources) if (!wantSources.has(sname) && !mine.sources.has(sname)) stepOfSource(sname, { act: "keep", why: "removed", memory: true, before: null, after: entry });
  }
  // A schedule whose target will not be there runs every day, as at an apply without the health part: never one that names nothing,
  // which the file's loader would refuse whole.
  for (const [key, entry] of wantParts) {
    const cond = entry.run?.onlyWhenOff;
    if (cond && !nextSources[cond.source]?.health?.targets?.some((t) => t.id === cond.target)) wantParts.set(key, everyDayOf(entry));
  }
  // The rule goes with its source: where a person took the source out, the rule would be refused, so it is left out as they left it.
  for (const [key, entry] of wantParts) if (entry.on?.type === "watch" && !Object.hasOwn(nextSources, entry.on.source)) wantParts.delete(key);

  // ---- parts: replaced, kept with the new version beside, added, offered, removed, or left as the person left them
  const removeIdx = new Set();
  const addTriggers = [];
  const replaceIdx = [];
  for (const [key, after] of wantParts) {
    const cur = mine.parts.get(key);
    if (cur) {
      if (digestOf(cur.entry) === digestOf(after)) steps.push({ kind: "trigger", key, act: "same", index: cur.index, before: cur.entry, after });
      else if (cur.asWritten) {
        steps.push({ kind: "trigger", key, act: "replace", index: cur.index, before: cur.entry, after });
        replaceIdx.push({ index: cur.index, before: digestOf(cur.entry), after });
        nextTriggers[cur.index] = after;
      } else steps.push({ kind: "trigger", key, act: "keep", why: "changed", index: cur.index, before: cur.entry, after });
    } else if (removedByPerson(key, after)) {
      steps.push({ kind: "trigger", key, act: "keep", why: "removed", before: null, after });
    } else {
      steps.push({ kind: "trigger", key, act: "add", optional: newDoc?.parts?.find((p) => p.key === key)?.optional === true, before: null, after });
      addTriggers.push(after);
    }
  }
  for (const [key, cur] of mine.parts) {
    if (wantParts.has(key)) continue;
    const why = leftOut.find((l) => l.key === key)?.why ?? null;
    if (cur.asWritten) {
      steps.push({ kind: "trigger", key, act: "remove", why, index: cur.index, before: cur.entry, after: null });
      removeIdx.add(cur.index);
    } else steps.push({ kind: "trigger", key, act: "keep", why: "changed-dropped", index: cur.index, before: cur.entry, after: null });
  }
  // A roll back keeps knowing what a person removed since the upgrade, or before it where the record could not say (a version 1
  // ledger's): the next upgrade leaves it out too (issue #1324).
  // Not for a stopped change: there the ledger is what the change was writing, and what it had not reached is not in the file yet.
  if (rollback && !stopped) {
    for (const [key, entry] of written.entries ?? []) if (!wantParts.has(key) && !mine.parts.has(key)) steps.push({ kind: "trigger", key, act: "keep", why: "removed", memory: true, before: null, after: entry });
  }
  for (const e of mine.other) steps.push({ kind: "trigger", key: null, act: "keep", why: "other", index: e.index, before: e.entry, after: null });
  if (!rollback) {
    for (const left of leftOut) {
      if (left.key === STARTER_HEALTH_KEY && newDoc?.health && !oldDoc?.health) steps.push({ kind: "trigger", key: left.key, act: "left-out", why: left.why, before: null, after: null });
      if (wantParts.has(left.key) || mine.parts.has(left.key) || oldKeys.has(left.key) || !newDoc?.parts?.some((p) => p.key === left.key)) continue;
      const part = newDoc.parts.find((p) => p.key === left.key);
      steps.push({ kind: "trigger", key: left.key, act: part.optional === true && /optional/.test(left.why) ? "offer" : "left-out", why: left.why, before: null, after: null, part });
    }
  }
  const nextResidents = { ...(plain(raw.residents) ? raw.residents : {}) };
  for (const [rname, after] of wantDesks) {
    const cur = mine.desks.get(rname);
    if (cur) {
      if (digestOf(cur.entry) === digestOf(after)) steps.push({ kind: "desk", key: rname, act: "same", before: cur.entry, after });
      else if (cur.asWritten) {
        steps.push({ kind: "desk", key: rname, act: "replace", before: cur.entry, after });
        nextResidents[rname] = after;
      } else steps.push({ kind: "desk", key: rname, act: "keep", why: "changed", before: cur.entry, after });
    } else if (deskRemovedByPerson(rname, after)) steps.push({ kind: "desk", key: rname, act: "keep", why: "removed", before: null, after });
    else {
      if (Object.hasOwn(nextResidents, rname)) return refuse(`A resident is named ${rname} already.`, 409);
      steps.push({ kind: "desk", key: rname, act: "add", before: null, after });
      nextResidents[rname] = after;
    }
  }
  for (const [rname, cur] of mine.desks) {
    if (wantDesks.has(rname)) continue;
    if (cur.asWritten) {
      steps.push({ kind: "desk", key: rname, act: "remove", before: cur.entry, after: null });
      delete nextResidents[rname];
    } else steps.push({ kind: "desk", key: rname, act: "keep", why: "changed-dropped", before: cur.entry, after: null });
  }
  if (rollback && !stopped) {
    for (const [rname, entry] of written.desks ?? []) if (!wantDesks.has(rname) && !mine.desks.has(rname)) steps.push({ kind: "desk", key: rname, act: "keep", why: "removed", memory: true, before: null, after: entry });
  }

  // ---- files: what a kept entry still runs stays, whatever else happens to it
  const keptFlows = new Set(steps.filter((s) => s.act === "keep" && s.before && s.kind === "trigger").map((s) => s.before?.run?.flow).filter(Boolean));
  const keptDesks = new Set(steps.filter((s) => s.act === "keep" && s.before && s.kind === "desk").map((s) => String(s.before?.command ?? "").split(" ")[1]).filter(Boolean));
  const usedByKept = (path) => [...keptFlows].some((f) => path.startsWith(`skills/${f}/`)) || [...keptDesks].some((d) => path.startsWith(`desk/${d}/`));
  const targetFiles = new Map(target.files.map((f) => [f.path, f.text]));
  const files = [];
  for (const path of [...new Set([...disk.keys(), ...targetFiles.keys()])].sort()) {
    const now_ = disk.get(path);
    const want = targetFiles.get(path);
    const wasWritten = written.files === null ? null : written.files.get(path) ?? null;
    const asWritten = now_ !== undefined && wasWritten !== null && starterFileDigestOf(now_) === wasWritten;
    const tick = replaceAll || replaced.has(path);
    if (now_ !== undefined && want !== undefined) {
      if (now_ === want) files.push({ path, act: "same", before: now_, after: want });
      else if (asWritten || tick) files.push({ path, act: "replace", mine: !asWritten, before: now_, after: want });
      else files.push({ path, act: "keep", why: written.files === null ? "not-known" : "edited", before: now_, after: want });
    } else if (want !== undefined) files.push({ path, act: "add", before: null, after: want });
    else if (usedByKept(path)) files.push({ path, act: "keep", why: "used", before: now_, after: null });
    // Replace my edits replaces an edit of a file the ledger lists; one it never listed is the person's own, and stays (#1324).
    else if (asWritten || (tick && wasWritten !== null)) files.push({ path, act: "remove", mine: !asWritten, before: now_, after: null });
    else files.push({ path, act: "keep", why: written.files === null ? "not-known" : wasWritten === null ? "yours" : "edited", before: now_, after: null });
  }

  // ---- its day cap: only the row the starter added itself, as written, and never one another starter shares
  let limit = null;
  if (ledger.limit && typeof ledger.limit.scope === "string") {
    const row = (Array.isArray(limitsRaw) ? limitsRaw : []).find((l) => l?.scope === ledger.limit.scope) ?? null;
    // A roll back takes the record's amount alone, on this ledger's own scope, and never above the starter's cap (issue #1324).
    const recorded = rollback && plain(record?.limit?.row) ? record.limit.row.dayUsd : null;
    if (recorded !== null && !(/^(0|[1-9][0-9]{0,4})(\.[0-9]{1,2})?$/.test(String(recorded)) && Number(recorded) > 0 && Number(recorded) <= Number(newDoc.cap.dayUsd))) return refuse(`Roll back is refused: the day cap starters/${name}/.previous keeps is not one its starter.json allows, so it was changed by hand. Nothing was written; Undo it, or upgrade it again.`, 409);
    const want = rollback
      ? (recorded !== null ? { scope: ledger.limit.scope, dayUsd: recorded } : null)
      : { scope: ledger.limit.scope, dayUsd: answers.capUsd !== undefined && Number(answers.capUsd) < Number(newDoc.cap.dayUsd) ? answers.capUsd : newDoc.cap.dayUsd };
    if (row && want && (row.scope !== want.scope || Number(row.dayUsd) !== Number(want.dayUsd) || Object.keys(row).some((k) => k !== "scope" && k !== "dayUsd"))) {
      if (siblings.length > 0) limit = { act: "keep", why: "shared", siblings, before: row, after: want };
      else if (limitRowAsWritten(row, ledger.limit.digest)) limit = { act: "replace", before: row, after: want };
      else limit = { act: "keep", why: "changed", before: row, after: want };
    }
  }

  // ---- the triggers file as it will be, judged by its own loader before anything is planned further
  const keptRemoved = new Set(removeIdx);
  const next = { ...structuredClone(raw), triggers: [...nextTriggers.filter((_, i) => !keptRemoved.has(i)), ...addTriggers].map((t) => structuredClone(t)), residents: nextResidents };
  if (Object.keys(next.residents).length === 0) delete next.residents;
  if (Object.keys(nextSources).length > 0) next.watchSources = structuredClone(nextSources);
  else if (steps.some((s) => s.kind === "source" && s.act === "remove")) delete next.watchSources;

  const widenings = wideningsOf({ label, steps, oldDoc, newDoc, limit });
  const counts = {
    files: Object.fromEntries(["replace", "add", "remove", "keep", "same"].map((a) => [a, files.filter((f) => f.act === a).length])),
    parts: Object.fromEntries(["replace", "add", "remove", "keep", "offer", "same"].map((a) => [a, steps.filter((s) => s.act === a).length])),
  };
  const changes = files.some((f) => ["replace", "add", "remove"].includes(f.act)) || steps.some((s) => ["replace", "add", "remove"].includes(s.act)) || limit?.act === "replace";
  return { files, steps, limit, widenings, counts, changes, next, oldDoc, newDoc, replaceIdx, removeIdx: [...removeIdx], addTriggers, now };
}

/** A file row's few words: what happens to it (the card's sub line). */
export const FILE_ACT_WORDS = Object.freeze({ replace: "replaced", add: "new", remove: "removed", same: "the same", keep: "kept" });
/** Why a file or a part is kept, in words. */
export const KEPT_WORDS = Object.freeze({
  edited: "kept: you edited it",
  "not-known": "kept: it differs, and whether you edited it is not known (its ledger is from before version 2)",
  yours: "kept: yours, not one of the starter's files",
  used: "kept: an entry you changed still runs it",
  changed: "kept: you changed it. The new version is below, to copy from",
  "changed-dropped": "kept: you changed it, and the new version drops it",
  removed: "kept as you left it: you removed it, so it is not added again",
  other: "kept: not one of its parts",
  shared: "stays as it is: another starter shares the project",
});

/** The record `.previous/applied.json` holds: the ledger as it was, version 2, with what was there before the change. */
export function previousRecordOf({ ledger, copy, mine, limitsRaw }) {
  const written = writtenOf(ledger);
  const row = ledger.limit ? (limitsRaw ?? []).find((l) => l?.scope === ledger.limit.scope) ?? null : null;
  const deskOf = (rname) => (rname.startsWith(`${ledger.name}-`) ? rname.slice(ledger.name.length + 1) : null);
  // What is in the file as written, its entry as the ledger wrote it where it has one (a version 1 ledger's are the entries whose
  // digest it kept, which are then as written by definition); and what the ledger lists and a person removed, which stays
  // removed after a roll back too (issue #1324). Never what a person changed: a roll back leaves that as it is.
  const triggers = [...mine.parts].filter(([, e]) => e.asWritten).map(([part, e]) => ({ part, entry: written.entries?.get(part) ?? e.entry }));
  for (const [part, entry] of written.entries ?? []) if (!mine.parts.has(part)) triggers.push({ part, entry });
  const residents = Object.fromEntries([...mine.desks].filter(([, e]) => e.asWritten).map(([rname, e]) => [rname, { desk: deskOf(rname), entry: written.desks?.get(rname) ?? e.entry }]));
  for (const [rname, entry] of written.desks ?? []) if (!mine.desks.has(rname)) residents[rname] = { desk: deskOf(rname), entry };
  // What it measures, always as written: a source holds no tag, so one the record left out would read as a person's own.
  const sources = Object.fromEntries([...written.sources].map(([sname, entry]) => [sname, { entry }]));
  // Its files as they were written, where they are known: never the copy on the disk, which holds what a person edited, and a
  // roll back would then call it written (issue #1324). An outside starter's version 1 ledger keeps none: still not known.
  const { files: _f, filesDigest: _d, next: _n, ...rest } = ledger;
  void copy;
  return {
    ...rest,
    state: "applied",
    version: STARTER_LEDGER_VERSION,
    ...(written.files ? { files: [...written.files].map(([path, sha256]) => ({ path, sha256 })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)), filesDigest: written.filesDigest } : {}),
    entries: { triggers, residents, ...(Object.keys(sources).length > 0 ? { sources } : {}) },
    ...(ledger.limit ? { limit: { ...ledger.limit, ...(row ? { row } : {}) } } : {}),
  };
}

/**
 * The upgrade's and roll back's previews and writes, for `createStarterActions`, which hands in its reads: `{ paths, fs, now,
 * startersDir, readLedger, writeLedger, builtins, release, loadSource, listApplied, readHosts, workerName, versions }`.
 */
export function createStarterChanges({ paths, fs, now, startersDir, readLedger, writeLedger, builtins, release, loadSource, listApplied, readHosts, workerName, versions = {} }) {
  const dirOf = (name) => join(startersDir(), name);
  const isDir = (at) => {
    try {
      return fs.lstatSync(at).isDirectory();
    } catch {
      return false;
    }
  };
  const readJson = (path) => {
    try {
      return { text: fs.readFileSync(path, "utf8") };
    } catch (error) {
      return error?.code === "ENOENT" ? { text: null } : { unreadable: error?.code ?? "error" };
    }
  };

  /** Everything a change reads, or a refusal: the ledger, its copy, the triggers file and its rows, the role models. */
  function readState(name) {
    const ledger = readLedger(name);
    if (!ledger) return refuse(`${name} is not applied on this computer (no starters/${name}/${STARTER_LEDGER_FILE}).`, 404);
    if (!["applied", "partial", "upgrading"].includes(ledger.state)) return refuse(`${name} is ${ledger.state ?? "in no state this console knows"}: wait for it, or Undo it.`, 409);
    const snap = readJson(paths.triggersPath);
    if (snap.unreadable || snap.text === null) return refuse("The triggers file could not be read; correct it before changing a starter.", 409);
    let raw;
    try {
      parseTriggersDocument(snap.text, paths.triggersPath, versions);
      raw = JSON.parse(snap.text);
    } catch {
      return refuse("The triggers file is invalid; correct it before changing a starter.", 409);
    }
    const limitsSnap = readJson(paths.scopedLimitsPath ?? "");
    let limitsRaw = [];
    try {
      if (paths.scopedLimitsPath && limitsSnap.text) {
        parseScopedLimits(limitsSnap.text, paths.scopedLimitsPath);
        limitsRaw = JSON.parse(limitsSnap.text).limits ?? [];
      }
    } catch {
      return refuse("The scoped-limits file is invalid; correct it before changing a starter.", 409);
    }
    const copy = readAppliedStarterFiles(dirOf(name), { fs });
    const ledgerText = readJson(join(dirOf(name), STARTER_LEDGER_FILE)).text ?? "";
    const projectId = ledger.projectId ?? null;
    const entries = roleEntriesFor(raw.modelRoles, projectId);
    const roleModels = Object.fromEntries(["strong", "cheap", "explorer"].map((r) => [r, roleModelOf(entries[r])]).filter(([, m]) => typeof m === "string"));
    const siblings = projectId === null ? [] : listApplied().filter((a) => a.name !== name && a.ledger?.projectId === projectId).map((a) => a.name);
    return { ledger, raw, triggersText: snap.text, limitsRaw, copy, ledgerText, roleModels, siblings, copyDigest: sha(`${Array.isArray(copy.files) ? starterFilesDigestOf(copy.files) : "unread"}\n${sha(ledgerText)}`) };
  }

  /** Whether the project a starter runs in holds its repository now: what it measures is measured for a member alone (issue #1626). */
  const isMember = ({ project, forge, repo }) => {
    if (!project || !forge || !paths.projectsFile) return true;
    try {
      return parseProjects(fs.readFileSync(paths.projectsFile, "utf8"), paths.projectsFile).find((p) => p.id === project)?.members.includes(`${forge}:${repo}`) === true;
    } catch {
      return false;
    }
  };

  const bodyOf = (ledger) => (plain(ledger.body) ? ledger.body : {});
  const itemOf = (ledger) => (Array.isArray(bodyOf(ledger).starters) ? bodyOf(ledger).starters.find((s) => s?.name === ledger.name) ?? {} : {});
  const labelOf = (ledger, doc) => doc?.label ?? itemOf(ledger).label ?? ledger.name;

  /** This host's image and worker for a desk the target adds, or a refusal naming what is missing. */
  async function deskBaseOf() {
    let hosts = [];
    try {
      const got = await readHosts();
      hosts = Array.isArray(got?.hosts) ? got.hosts : [];
    } catch {
      hosts = [];
    }
    const image = defaultImageOf(hosts, workerName);
    if (typeof image !== "string") return refuse(`The job image on ${workerName ?? "this host"} has no registry digest yet: run pi-dispatch up, then preview it again.`, 409);
    if (typeof workerName !== "string") return refuse("This console knows no worker of its own host to run a new page.", 409);
    return { image, worker: workerName };
  }

  function checkBody(op, body) {
    const fields = op === "starter-upgrade" ? STARTER_UPGRADE_FIELDS : STARTER_ROLLBACK_FIELDS;
    if (!plain(body) || Object.keys(body).some((k) => !fields.includes(k))) return `The form takes ${fields.join(", ")}.`;
    if (typeof body.name !== "string" || !STARTER_NAME_RE.test(body.name)) return "Name one applied starter.";
    if (body.replace !== undefined && body.replace !== true && (!Array.isArray(body.replace) || body.replace.length > 200 || body.replace.some((p) => typeof p !== "string" || !PATH_RE.test(p)))) return "replace lists a starter's file paths, or is true for every file you edited.";
    if (body.include !== undefined && body.include !== true && (!Array.isArray(body.include) || body.include.length > 16 || body.include.some((k) => typeof k !== "string" || !PART_RE.test(k)))) return "include lists the part keys to add, or is true for every part it offers.";
    if (body.source !== undefined && typeof body.source !== "string") return "The source is folder:<path> or github:<owner>/<repo>@<commit>.";
    return null;
  }

  /** The upgrade's target: this release's copy, or the source a person typed for an outside one. */
  async function targetOf(state, body) {
    const { ledger } = state;
    if (ledger.source === "builtin") {
      if (body.source !== undefined && body.source !== "builtin") return refuse(`${ledger.name} is a built-in starter: its upgrade is this release's copy.`);
      const found = builtins().find((s) => s.name === ledger.name);
      if (!found || found.refused) return refuse(`This release has no built-in starter named ${ledger.name}: Undo it, or keep it as it is.`, 404);
      return { doc: found.doc, files: found.files, source: "builtin", release };
    }
    if (typeof body.source !== "string") return refuse(`Type the new commit of ${ledger.name}: github:owner/repo@ and all 40 characters, never a branch or a tag. Nothing here looks for one.`);
    // A branch, a tag or a short sha is refused as at an apply, before it is compared with where the starter came from.
    const parsed = parseStarterSource(body.source);
    if (parsed.refused) return refuse(parsed.refused);
    const was = String(ledger.source ?? "");
    const kindOf = (s) => (s.startsWith("folder:") ? "folder" : "github");
    if (kindOf(body.source) !== kindOf(was)) return refuse(`${ledger.name} came from ${was.split(":")[0]}; its upgrade is a new ${kindOf(was) === "github" ? "commit of the same repository" : "read of a folder"}.`);
    if (kindOf(was) === "github") {
      const where = (s) => s.replace(/#sha256:[0-9a-f]{64}$/, "").replace(/@[0-9a-f]{40}/, "@");
      if (where(body.source) !== where(was)) return refuse(`${ledger.name} came from ${where(was).replace(/@$/, "")}; its upgrade is a commit of that repository and folder.`);
    }
    return loadSource({ name: ledger.name }, body.source);
  }

  async function previewChange(op, body, ctx) {
    const why = checkBody(op, body);
    if (why) return refuse(why);
    if (op === "starter-rollback" && (typeof ctx.asked?.chat === "string" || ctx.asked?.page)) return refuse("A roll back is yours, on the starter's own page: the Assistant proposes upgrading a built-in starter only.", 403);
    const state = readState(body.name);
    if (state.refusal) return state;
    const asked = typeof ctx.asked?.chat === "string" || Boolean(ctx.asked?.page);
    // Which edits to replace and which parts to add are a person's ticks on the plan they read, never a card's (issue #1324).
    if (asked && (body.replace !== undefined || body.include !== undefined)) return refuse("Replace my edit and Add it are yours to tick, on the starter's own page: a card proposes the upgrade alone.", 403);
    const kind = op === "starter-rollback" ? "rollback" : "upgrade";
    // A change stopped half way (a console killed in it) left its copy of what was there in `.previous.next/`: Roll back takes
    // that first, and an upgrade waits for it (issue #1324).
    const stopped = isDir(join(dirOf(body.name), PREVIOUS_NEXT_DIR));
    // A stopped change's ledger is the one before it, with `next`, what the change was writing: its roll back plans from that, so
    // what the change wrote reads as written and goes back, and what it had not reached reads as the same (issue #1324).
    const ledger = kind === "rollback" && stopped && plain(state.ledger.next) && state.ledger.next.name === body.name ? state.ledger.next : state.ledger;
    if (op === "starter-upgrade" && asked && ledger.source !== "builtin") return refuse("An outside starter's upgrade is yours, on its own page: the Assistant proposes upgrading a built-in starter only.", 403);
    if (kind === "upgrade" && stopped) return refuse(`A change of ${body.name} stopped half way: what was there before it is kept in starters/${body.name}/${PREVIOUS_NEXT_DIR}. Roll back puts it back; then upgrade it again.`, 409);
    let target;
    if (kind === "rollback") {
      const from = stopped ? PREVIOUS_NEXT_DIR : PREVIOUS_DIR;
      const prevDir = join(dirOf(body.name), from);
      const read = readStarterFolder(prevDir, { fs, applied: true });
      const record = (() => {
        try {
          const doc = JSON.parse(fs.readFileSync(join(prevDir, STARTER_LEDGER_FILE), "utf8"));
          return plain(doc) && doc.name === body.name && plain(doc.entries) ? doc : null;
        } catch {
          return null;
        }
      })();
      if (read.refused || record === null) return refuse(`Nothing of ${body.name} is kept to go back to: Roll back follows an upgrade, one step.`, 409);
      target = { files: read.files, record, from, source: record.source, release: record.release ?? null, commit: record.commit ?? null };
    } else {
      target = await targetOf(state, body);
      if (target.refusal) return target;
    }
    const answers = { ...bodyOf(ledger), ...itemOf(ledger), project: ledger.projectId ?? null };
    const doc = kind === "rollback" ? docOf(target.files) : target.doc;
    const label = labelOf(ledger, doc);
    // A desk the target adds gets this host's image and worker, as an apply's does: read once, and only where it may add one.
    const residentsNow = plain(state.raw.residents) ? state.raw.residents : {};
    const recordDesks = kind === "rollback" && plain(target.record.entries?.residents) ? Object.keys(target.record.entries.residents) : [];
    const ledgerDesks = plain(ledger.entries?.residents) ? ledger.entries.residents : {};
    const mayAddDesk = kind === "upgrade"
      ? Object.keys(doc?.residents ?? {}).some((key) => !Object.hasOwn(residentsNow, `${body.name}-${key}`))
      : recordDesks.some((rname) => !Object.hasOwn(residentsNow, rname) && !Object.hasOwn(ledgerDesks, rname));
    const deskBase = mayAddDesk ? await deskBaseOf() : null;
    const plan = planStarterChange({
      kind, stopped: kind === "rollback" && stopped, name: body.name, label, ledger, copy: state.copy, raw: state.raw, limitsRaw: state.limitsRaw, target, answers, roleModels: state.roleModels,
      replace: body.replace ?? [], include: body.include === true ? (doc?.parts ?? []).filter((p) => p.optional === true).map((p) => p.key) : (body.include ?? []),
      newDesk: (rname, entry) => (deskBase === null ? refuse("This console could not read its host for a new page's image.", 409) : deskBase.refusal ? { refusal: `${deskBase.refusal} ${kind === "rollback" ? "Roll back puts back" : "The new version adds"} the page ${rname} keeps.`, status: 409 } : { ...entry, image: deskBase.image, folder: defaultFolderOf(paths.triggersPath, rname), worker: deskBase.worker, venue: "local", ...defaultEgressOf(entry.models) }),
      skillsDir: join(dirOf(body.name), "skills"), siblings: state.siblings, repoInProject: isMember(answers), now: now(),
    });
    if (plan.refusal) return plan;
    let nextText;
    try {
      nextText = triggersFileText(plan.next.triggers, plan.next, versions);
      parseTriggersDocument(nextText, paths.triggersPath, versions);
    } catch (error) {
      return refuse(`The triggers file would not load after this change (${String(error?.message ?? "").split(": /")[0].slice(0, 300)}); nothing was written.`, 409);
    }
    // A version 1 ledger is recorded as version 2 by its upgrade, also where nothing else changes.
    const recorded = !(Number(ledger.version) >= 2);
    // A stopped change's roll back always has its Confirm, which takes its copy away, also where the change had written nothing yet.
    if (!plan.changes && !recorded && !(kind === "rollback" && stopped)) return { unchanged: kind === "rollback" ? `${label} is as it was before its last upgrade: there is nothing to roll back.` : `${label} is up to date with ${copyLabelOf(target)}: its files and entries are the same.` };
    const mine = entriesOfStarter({ name: body.name, ledger, raw: state.raw, docs: [plan.oldDoc, plan.newDoc] });
    void mine;
    // What an upgrade that changes something keeps for its roll back is written at the Confirm, from what the Confirm reads.
    const keepsStep = kind === "upgrade" && plan.changes;
    const from = copyLabelOf({ source: ledger.source, release: ledger.release ?? null, commit: ledger.commit ?? null });
    const to = copyLabelOf(target);
    const summary = summaryOf({ kind, label, plan, from, to, recorded, ledger, answers, siblings: state.siblings, asked: ctx.asked, kept: kind === "rollback" ? target.from : PREVIOUS_DIR });
    // Named by its flow or desk, since a diff's head shows a path's last part alone and every flow is a SKILL.md.
    const named = (path) => {
      const [top, name, ...rest] = path.split("/");
      return rest.length > 0 ? `the ${top === "desk" ? "desk" : "flow"} ${name}: ${rest.join(" ")}` : path;
    };
    const fileDiffs = plan.files.filter((f) => ["replace", "add", "remove"].includes(f.act) || (f.act === "keep" && f.after !== null)).map((f) => ({ file: `${named(f.path)}, ${f.act === "keep" ? KEPT_WORDS[f.why] : FILE_ACT_WORDS[f.act]}`, before: f.before ?? "", after: f.after ?? "" }));
    return {
      target: paths.triggersPath,
      expect: writeInputs({ paths: [paths.triggersPath, paths.scopedLimitsPath], fs }),
      beforeText: state.triggersText,
      afterText: nextText,
      beforeDigest: sha(state.triggersText),
      afterDigest: sha(nextText + JSON.stringify(plan.files.map((f) => [f.path, f.act])) + JSON.stringify(plan.limit)),
      // The files the Confirm writes. A built-in starter's upgrade has its files and parts, each with its diff, on the card that
      // asked, so its bar holds the two files beside them; an outside one's and a roll back's are read only here, so every diff is.
      diffs: [
        ...(plan.steps.some((s) => ["replace", "add", "remove"].includes(s.act)) ? [{ file: "triggers.json", before: state.triggersText, after: nextText }] : []),
        ...(plan.limit?.act === "replace" ? [{ file: "scoped-limits.json: its day cap", before: pretty(plan.limit.before), after: pretty(plan.limit.after) }] : []),
        ...(kind === "upgrade" && target.source === "builtin" ? [] : [
          ...plan.steps.filter((s) => s.act === "keep" && s.why === "changed").map((s) => ({ file: `${s.key}: yours, and what ${to} has`, before: pretty(s.before), after: pretty(s.after) })),
          ...fileDiffs,
        ]),
      ],
      widenings: plan.widenings,
      summary,
      // A record-only upgrade changes no file and no entry, so nothing it does can spend (issue #1324): its Confirm is not a paid act.
      ...(kind === "upgrade" && !plan.changes ? { free: true } : {}),
      plan: { op: kind === "rollback" ? "starter-rollback" : "starter-upgrade", name: body.name, label, from, to, inverseBody: keepsStep ? { name: body.name } : null, view: planView(plan) },
      payload: {
        op: kind === "rollback" ? "starter-rollback" : "starter-upgrade",
        name: body.name,
        copyDigest: state.copyDigest,
        files: { write: plan.files.filter((f) => f.act === "replace" || f.act === "add").map((f) => ({ path: f.path, text: f.after })), remove: plan.files.filter((f) => f.act === "remove").map((f) => f.path) },
        triggers: { replace: plan.replaceIdx, remove: plan.removeIdx.map((index) => ({ index, before: digestOf(state.raw.triggers[index]) })), add: plan.addTriggers },
        residents: Object.fromEntries(plan.steps.filter((s) => s.kind === "desk" && ["replace", "add", "remove"].includes(s.act)).map((s) => [s.key, { act: s.act, before: s.before ? digestOf(s.before) : null, after: s.after }])),
        sources: Object.fromEntries(plan.steps.filter((s) => s.kind === "source" && ["replace", "add", "remove"].includes(s.act)).map((s) => [s.key, { act: s.act, after: s.after }])),
        limit: plan.limit?.act === "replace" ? { scope: plan.limit.after.scope, before: digestOf(plan.limit.before), row: plan.limit.after } : null,
        keepsStep,
        ...(kind === "rollback" ? { from: target.from } : {}),
        next: nextRecordOf({ kind, ledger, target, plan, answers, body, previousRecord: kind === "rollback" ? target.record : null }),
      },
    };
  }

  /** The ledger after the change: version 2, what the target wrote, and the entries as the target writes them. */
  function nextRecordOf({ kind, ledger, target, plan, answers, body, previousRecord }) {
    // Every part and page the target writes, a person's change kept beside it, and what a person removed, which a later upgrade
    // leaves out as this one did (issue #1324: left out of the ledger, the next upgrade added it back).
    const entries = {
      triggers: plan.steps.filter((s) => s.kind === "trigger" && s.after && s.act !== "offer" && s.act !== "left-out").map((s) => ({ part: s.key, entry: s.after })),
      residents: Object.fromEntries(plan.steps.filter((s) => s.kind === "desk" && s.after).map((s) => [s.key, { desk: s.key.startsWith(`${ledger.name}-`) ? s.key.slice(ledger.name.length + 1) : null, entry: s.after }])),
    };
    const written = plan.steps.filter((s) => s.kind === "source" && (s.after ?? s.owned));
    if (written.length > 0) entries.sources = Object.fromEntries(written.map((s) => [s.key, { entry: s.after ?? s.owned }]));
    const base = kind === "rollback" ? previousRecord : ledger;
    const includeNow = [...new Set([...(answers.include ?? []), ...plan.steps.filter((s) => s.kind === "trigger" && s.act === "add" && s.optional).map((s) => s.key)])];
    const ownBody = kind === "rollback" ? base.body : plain(ledger.body) && Array.isArray(ledger.body.starters) ? { ...ledger.body, ...(target.source !== "builtin" ? { source: body.source } : {}), starters: ledger.body.starters.map((s) => (s?.name === ledger.name ? { ...s, ...(includeNow.length > 0 ? { include: includeNow } : {}) } : s)) } : ledger.body;
    const { release: _r, commit: _c, files: _f, filesDigest: _d, next: _n, limit: baseLimit, sources: _s, ...rest } = base;
    // The day cap is the ledger's own scope's, whatever a record names (issue #1324: a record edited to name another project's
    // cap would have its Undo remove that one).
    const limit = ledger.limit ? (kind === "rollback" && baseLimit?.scope === ledger.limit.scope ? baseLimit : ledger.limit) : null;
    const files = kind === "rollback" ? (Array.isArray(previousRecord?.files) ? { files: previousRecord.files, filesDigest: previousRecord.filesDigest } : {}) : { files: starterFilesOf(target.files), filesDigest: starterFilesDigestOf(target.files) };
    return {
      ...rest,
      version: STARTER_LEDGER_VERSION,
      source: kind === "rollback" ? base.source : target.source,
      body: ownBody,
      triggers: entries.triggers.map((e) => digestOf(e.entry)),
      residents: Object.fromEntries(Object.entries(entries.residents).map(([n, e]) => [n, digestOf(e.entry)])),
      ...(entries.sources ? { sources: Object.fromEntries(Object.entries(entries.sources).map(([n, e]) => [n, digestOf(e.entry)])) } : {}),
      ...(target.source === "builtin" && typeof target.release === "string" ? { release: target.release } : {}),
      ...(typeof target.commit === "string" ? { commit: target.commit } : {}),
      // A roll back records what was written before the upgrade, never the copy kept then, which holds what a person edited; where
      // that was not known (an outside starter's version 1 ledger), it is still not known.
      ...files,
      ...(limit ? { limit } : {}),
      entries,
    };
  }

  /** The planned change's writes, each re-checked; refused ones taken back from `.previous.next/`. */
  async function applyChange(entry) {
    const p = entry.payload;
    const name = p.name;
    if (typeof name !== "string" || !STARTER_NAME_RE.test(name)) return { invalid: "The starter change is not one this console planned; preview it again." };
    const dir = dirOf(name);
    const state = readState(name);
    if (state.refusal) return { invalid: `${state.refusal} Nothing was written.` };
    if (state.copyDigest !== p.copyDigest) return { invalid: `starters/${name}/ changed after the preview: preview it again. Nothing was written.` };
    const next = join(dir, PREVIOUS_NEXT_DIR);
    // The roll back of a change stopped half way moves that change's copy aside first, which claims it, so the lock can be made.
    const stopped = join(dir, STOPPED_DIR);
    const fromStopped = p.op === "starter-rollback" && p.from === PREVIOUS_NEXT_DIR;
    if (fromStopped) {
      try {
        fs.renameSync(next, stopped);
      } catch {
        return { invalid: `What starters/${name}/${PREVIOUS_NEXT_DIR} kept changed after the preview: preview it again. Nothing was written.` };
      }
    }
    try {
      fs.mkdirSync(next, { mode: 0o755 });
    } catch (error) {
      // Never "remove it": after a console was killed half way it holds the only copy of what was there (issue #1324).
      return { invalid: error?.code === "EEXIST" ? `Another change of ${name} is under way, or one stopped half way (starters/${name}/${PREVIOUS_NEXT_DIR} is there, with what was there before it): Roll back puts that back. Nothing was written.` : `starters/${name}/${PREVIOUS_NEXT_DIR} could not be made (${error?.code ?? "error"}); nothing was written.` };
    }
    const putFile = (base, path, text) => {
      const at = join(base, path);
      fs.mkdirSync(join(at, ".."), { recursive: true, mode: 0o755 });
      const tmp = `${at}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, text, { mode: 0o644 });
      fs.renameSync(tmp, at);
    };
    const dropEmpty = (path) => {
      for (let at = join(dir, path, ".."); at.startsWith(`${dir}/`) && at !== dir; at = join(at, "..")) {
        try {
          if (fs.readdirSync(at).length > 0) break;
          fs.rmdirSync(at);
        } catch {
          break;
        }
      }
    };
    const removeTree = (at) => fs.rmSync(at, { recursive: true, force: true });
    // A file this writer left half way when a console was stopped in a change (`<name>.<pid>.tmp`, which no read of the copy
    // sees): taken away once a change of the starter is made, never in its kept copies (issue #1324).
    const sweepHalfFiles = (at) => {
      let names = [];
      try {
        names = fs.readdirSync(at);
      } catch {
        return;
      }
      for (const n of names) {
        if (n.startsWith(".")) continue;
        const path = join(at, n);
        let st = null;
        try {
          st = fs.lstatSync(path);
        } catch {
          continue;
        }
        if (st.isDirectory()) sweepHalfFiles(path);
        else if (st.isFile() && STARTER_HALF_FILE_RE.test(n)) {
          try {
            fs.rmSync(path, { force: true });
          } catch {
            // it stays, and every read passes over it
          }
        }
      }
    };
    // Put a stopped change's copy back where it was, when this one changed nothing.
    const unclaim = () => {
      if (!fromStopped) return;
      try {
        removeTree(next);
        fs.renameSync(stopped, next);
      } catch {
        // it stays aside, a dot folder no read of the starter sees; Roll back then reads `.previous/`
      }
    };
    // 1. What is there now, in `.previous.next/`, with the record a roll back restores: read here, at the Confirm.
    try {
      for (const f of state.copy.files) putFile(next, f.path, f.text);
      const mine = entriesOfStarter({ name, ledger: state.ledger, raw: state.raw, docs: [docOf(state.copy.files)] });
      fs.writeFileSync(join(next, STARTER_LEDGER_FILE), pretty(previousRecordOf({ ledger: state.ledger, copy: state.copy, mine, limitsRaw: state.limitsRaw })), { mode: 0o600 });
    } catch (error) {
      removeTree(next);
      unclaim();
      return { invalid: `What is there now could not be kept (${error?.code ?? "error"}); nothing was changed.` };
    }
    const takeBack = ({ limits = false } = {}) => {
      const failed = [];
      try {
        const kept = new Set(state.copy.files.map((f) => f.path));
        for (const f of state.copy.files) putFile(dir, f.path, f.text);
        for (const path of p.files.write.map((f) => f.path).filter((x) => !kept.has(x))) {
          fs.rmSync(join(dir, path), { force: true });
          dropEmpty(path);
        }
      } catch {
        failed.push(`starters/${name}/`);
      }
      if (limits && p.limit) {
        const res = writeScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath, projectsPath: paths.projectsFile, mutate: (list) => list.map((l) => (l.scope === p.limit.scope ? (state.limitsRaw.find((r) => r?.scope === p.limit.scope) ?? l) : l)), fs });
        if (res.invalid) failed.push("scoped-limits.json");
      }
      if (failed.length === 0) {
        try { writeLedger(name, state.ledger); } catch { failed.push(STARTER_LEDGER_FILE); }
        removeTree(next);
        unclaim();
      } else {
        // What could not be put back stays named. The ledger says what was there, which the triggers file still holds (its write
        // is the last), and `.previous.next/` stays with the copy of it, so Roll back can finish it.
        try {
          writeLedger(name, { ...underWay, state: "partial" });
        } catch {
          // the ledger keeps `upgrading`, which the page reads as partial too
        }
      }
      return failed;
    };
    // 2. The ledger says a change is under way, as it was until the change is made (issue #1324: a console killed in the middle
    // leaves a ledger that still says what the triggers file holds, and Roll back reads the copy in `.previous.next/`), then the files.
    // What the change writes, as the ledger will say it at the end, with the day cap row it writes: a roll back of this change
    // stopped half way plans from it.
    const oldRow = p.limit ? (state.limitsRaw.find((r) => r?.scope === p.limit.scope) ?? null) : null;
    const rowAfter = p.limit && oldRow ? { ...oldRow, dayUsd: p.limit.row.dayUsd } : null;
    const { next: _was, ...ledgerNow } = state.ledger;
    const underWay = { ...ledgerNow, next: { ...p.next, ...(rowAfter ? { limit: { scope: p.limit.scope, digest: digestOf(rowAfter), row: rowAfter } } : {}) } };
    try {
      writeLedger(name, { ...underWay, state: "upgrading" });
      for (const f of p.files.write) putFile(dir, f.path, f.text);
      for (const path of p.files.remove) {
        fs.rmSync(join(dir, path), { force: true });
        dropEmpty(path);
      }
    } catch (error) {
      const failed = takeBack();
      return { invalid: `The starter's files could not be written (${error?.code ?? "error"}); ${failed.length === 0 ? "nothing was changed" : `and ${failed.join(" and ")} could not be put back: Roll back or Undo finishes it`}.`, ...(failed.length > 0 ? { partial: true } : {}) };
    }
    // 3. Its day cap row, the one the starter added, still as the preview read it.
    if (p.limit) {
      const expect = (Array.isArray(entry.expect) ? entry.expect : []).filter((e) => e.path === paths.scopedLimitsPath);
      const res = writeScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath, projectsPath: paths.projectsFile, mutate: (list) => list.map((l) => (l.scope === p.limit.scope ? { ...l, dayUsd: p.limit.row.dayUsd } : l)), expect, fs });
      if (res.invalid) {
        const failed = takeBack();
        return { invalid: `scoped-limits.json: ${res.invalid}${failed.length > 0 ? `; and ${failed.join(" and ")} could not be put back: Roll back or Undo finishes it` : ""}`, ...(failed.length > 0 ? { partial: true } : {}) };
      }
    }
    // 4. Its triggers and desks, through the triggers file's own writer and lock, each still as the preview read it.
    let res;
    try {
      res = writeTriggers({
        triggersPath: paths.triggersPath,
        mutate: (entries) => {
          const out = entries.map((t) => t);
          for (const r of p.triggers.replace) {
            if (digestOf(out[r.index]) !== r.before) throw Object.assign(new Error("an entry changed"), { changed: true });
            out[r.index] = structuredClone(r.after);
          }
          const drop = new Set(p.triggers.remove.map((r) => {
            if (digestOf(out[r.index]) !== r.before) throw Object.assign(new Error("an entry changed"), { changed: true });
            return r.index;
          }));
          return [...out.filter((_, i) => !drop.has(i)), ...structuredClone(p.triggers.add)];
        },
        mutateDocument: (doc) => {
          const next_ = structuredClone(doc);
          const residents = plain(doc.residents) ? { ...doc.residents } : {};
          for (const [rname, r] of Object.entries(p.residents)) {
            if (r.act === "add") residents[rname] = structuredClone(r.after);
            else if (r.act === "replace") residents[rname] = structuredClone(r.after);
            else if (r.act === "remove") delete residents[rname];
          }
          if (Object.keys(residents).length > 0) next_.residents = residents;
          else delete next_.residents;
          const sources = plain(doc.watchSources) ? { ...doc.watchSources } : {};
          for (const [sname, s] of Object.entries(p.sources)) {
            if (s.act === "remove") delete sources[sname];
            else sources[sname] = structuredClone(s.after);
          }
          if (Object.keys(sources).length > 0) next_.watchSources = sources;
          else if (Object.keys(p.sources).length > 0) delete next_.watchSources;
          return next_;
        },
        expect: (Array.isArray(entry.expect) ? entry.expect : []).filter((e) => e.path === paths.triggersPath),
        fs,
        now,
        ...versions,
      });
    } catch (error) {
      res = { invalid: error?.changed ? "an entry changed after the preview" : `it could not be written (${error?.code ?? "error"})` };
    }
    if (res?.invalid || res?.ok === false) {
      const failed = takeBack({ limits: Boolean(p.limit) });
      return { invalid: `triggers.json: ${res?.invalid ?? "it was not written"}. ${failed.length === 0 ? "The files and the day cap were put back; nothing was changed." : `Partial: the files were written, and triggers.json was refused. They are put back from what was kept; ${failed.join(" and ")} could not be.`}`, ...(failed.length > 0 ? { partial: true } : {}) };
    }
    // 5. Done: the ledger, with its day cap row as the file holds it now; an upgrade keeps one step back, a roll back none.
    let limitDigest = null;
    if (p.limit) {
      try {
        const row = (JSON.parse(fs.readFileSync(paths.scopedLimitsPath, "utf8")).limits ?? []).find((l) => l?.scope === p.limit.scope);
        if (row) limitDigest = { scope: p.limit.scope, digest: digestOf(row), row };
      } catch {
        // the ledger keeps the row it had; Undo then keeps the cap, which is the safe side
      }
    }
    // The ledger first: until `.previous.next/` is moved, Roll back reads it, and plans from this ledger.
    try {
      writeLedger(name, { ...p.next, ...(limitDigest ? { limit: limitDigest } : {}), state: "applied", at: new Date(now()).toISOString() });
    } catch {
      // the triggers are written: the `upgrading` ledger's `next` says what was, and Roll back reads `.previous.next/`
      return { ok: true, [p.op === "starter-rollback" ? "rolledBack" : "upgraded"]: name };
    }
    sweepHalfFiles(dir);
    try {
      if (p.op === "starter-upgrade" && p.keepsStep) {
        removeTree(join(dir, PREVIOUS_DIR));
        fs.renameSync(next, join(dir, PREVIOUS_DIR));
      } else {
        removeTree(next);
        // A roll back of a stopped change puts back what was there before it, and keeps the step before that.
        if (fromStopped) removeTree(stopped);
        else if (p.op === "starter-rollback") removeTree(join(dir, PREVIOUS_DIR));
      }
    } catch {
      // the change is made; a copy that could not be moved stays, and Roll back reads it
    }
    return { ok: true, [p.op === "starter-rollback" ? "rolledBack" : "upgraded"]: name };
  }

  /**
   * What the starter's own page draws of an applied one (issue #1324): its state, and the plan of its upgrade where its target
   * is local (a built-in starter's, which reads no network), and of its roll back where one step is kept. Writes nothing.
   */
  async function appliedView(name, { hosts = [], role = "operator" } = {}) {
    const ledger = readLedger(name);
    if (!ledger) return null;
    const copy = readAppliedStarterFiles(dirOf(name), { fs });
    const builtin = ledger.source === "builtin" ? builtins().find((s) => s.name === name && !s.refused) ?? null : null;
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(paths.triggersPath, "utf8"));
    } catch {
      raw = null;
    }
    const state = appliedStateOf({ name, ledger, copy, builtin, raw, hosts, release });
    const person = { surface: "console", role: "operator", asked: null };
    // A version 1 ledger's upgrade records it, also where nothing else differs.
    const upgrade = ledger.source === "builtin" && (state.states.includes("newer") || state.states.includes("unknown") || !(Number(ledger.version) >= 2)) ? await previewChange("starter-upgrade", { name }, person) : null;
    const kept = isDir(join(dirOf(name), PREVIOUS_DIR)) || isDir(join(dirOf(name), PREVIOUS_NEXT_DIR));
    const rollback = kept ? await previewChange("starter-rollback", { name }, person) : null;
    const from = copyLabelOf({ source: ledger.source, release: ledger.release ?? null, commit: ledger.commit ?? null });
    // A viewer reads what changes, never an operator's words: no entry, no file's text, and no answer given at apply (issue #1324).
    const shown = role === "operator" ? (v) => v : viewerPlanOf;
    return { name, ledger: { version: ledger.version, state: ledger.state, at: ledger.at ?? null, source: ledger.source, release: ledger.release ?? null, commit: ledger.commit ?? null, filesDigest: ledger.filesDigest ?? null }, from, ...state, upgrade: shown(viewOfPreview(upgrade)), rollback: shown(viewOfPreview(rollback)) };
  }

  return { previewChange, applyChange, appliedView };
}

/** A preview as the page draws it: its plan's rows, its summary and widenings, or the refusal or the no-change sentence. */
function viewOfPreview(out) {
  if (out === null) return null;
  if (out.refusal) return { refusal: out.refusal };
  if (out.unchanged) return { unchanged: out.unchanged };
  return { summary: out.summary, widenings: out.widenings, from: out.plan.from, to: out.plan.to, label: out.plan.label, recordOnly: out.free === true, ...out.plan.view };
}

/**
 * A plan as a viewer reads it: each file and part, what happens to it and its cost, never an entry, a file's text or the answers
 * given at apply (a desk's purpose and a rule's task are an operator's words, as a folder is). Its lines are an operator's too.
 */
export function viewerPlanOf(view) {
  if (view === null || view.refusal || view.unchanged) return view;
  const cost = (e) => (plain(e) ? { ...(plain(e.on) ? { on: { type: e.on.type, ...(typeof e.on.pattern === "string" ? { pattern: e.on.pattern } : {}) } } : {}), ...(plain(e.run) ? { run: { maxCostUsd: e.run.maxCostUsd ?? null, ...(e.run.mode === "issue" ? { mode: "issue" } : {}) } } : {}), ...(e.dayHoldUsd !== undefined ? { dayHoldUsd: e.dayHoldUsd } : {}) } : null);
  return {
    ...view,
    summary: [],
    files: view.files.map((f) => ({ ...f, before: null, after: null })),
    parts: view.parts.map((p) => ({ ...p, before: cost(p.before), after: cost(p.after) })),
    viewer: true,
  };
}

/** The plan's rows for a page: no entry's text but the diffs the page shows. Bookkeeping of a roll back is not a row. */
function planView(plan) {
  return {
    files: plan.files.filter((f) => f.act !== "same").map((f) => ({ path: f.path, act: f.act, why: f.why ?? null, mine: f.mine === true, bytes: Buffer.byteLength(f.after ?? f.before ?? ""), before: f.before, after: f.after })),
    same: plan.files.filter((f) => f.act === "same").length,
    parts: plan.steps.filter((s) => s.act !== "same" && !s.memory).map((s) => ({ kind: s.kind, key: s.key, act: s.act, why: s.why ?? null, index: Number.isSafeInteger(s.index) ? s.index : null, optional: s.optional === true || s.part?.optional === true, before: s.before, after: s.after, part: s.part ? { when: s.part.trigger.on.type, maxCostUsd: s.part.trigger.run.maxCostUsd ?? null, flow: s.part.trigger.run.flow } : null })),
    limit: plan.limit,
    counts: plan.counts,
  };
}

/** The preview's lines (the card's confirm bar): what it replaces, adds and removes, what it keeps, the answers, where it goes. */
function summaryOf({ kind, label, plan, from, to, recorded, ledger, answers, siblings, asked, kept = PREVIOUS_DIR }) {
  const f = plan.counts.files;
  const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  const list = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
  const keptFiles = plan.files.filter((x) => x.act === "keep").map((x) => x.path);
  const by = (act) => plan.steps.filter((s) => s.act === act && s.key).map((s) => s.key);
  const keptParts = plan.steps.filter((s) => s.act === "keep" && s.key && s.why !== "removed").map((s) => s.key);
  const lines = [];
  if (kind === "rollback") {
    const stopped = kept === PREVIOUS_NEXT_DIR;
    lines.push(stopped ? `Roll back the change of ${label} that stopped half way, to ${to}` : `Roll back ${label} to ${to}`);
    lines.push(`Puts back ${n(f.replace + f.add, "file")}${f.remove > 0 ? `, and removes the ${n(f.remove, "file")} the ${stopped ? "change" : "upgrade"} added` : ""}, from starters/${ledger.name}/${kept}`);
    const back = [...by("replace"), ...by("add")];
    if (back.length > 0 || by("remove").length > 0) lines.push(`${back.length > 0 ? `Puts back ${list(back)}` : ""}${back.length > 0 && by("remove").length > 0 ? "; " : ""}${by("remove").length > 0 ? `removes ${list(by("remove"))}` : ""}`);
    if (keptParts.length > 0) lines.push(`Leaves ${list(keptParts)} as ${keptParts.length === 1 ? "it is" : "they are"}: the upgrade kept your change`);
    if (keptFiles.length > 0) lines.push(`Keeps ${list(keptFiles)}, which changed since the upgrade`);
    lines.push("Audited as starter-rollback");
    return lines;
  }
  lines.push(recorded && !plan.changes ? `Record what ${label} wrote` : `Upgrade ${label} to ${to}`);
  if (recorded && !plan.changes) lines.push(`Its files and entries are ${to}'s: nothing else changes. From now on an upgrade can tell what you edited`);
  else {
    const fileWords = [f.replace > 0 ? `replaces ${n(f.replace, "file")}` : null, f.add > 0 ? `adds ${f.add}` : null, f.remove > 0 ? `removes ${f.remove}` : null].filter(Boolean);
    // Each kept file under why it is kept: one a person edited, one they added, one whose edit cannot be told, one a kept rule runs.
    const keptBy = (why) => plan.files.filter((x) => x.act === "keep" && x.why === why).map((x) => x.path);
    const keptWords = [["edited", "you edited"], ["yours", "you added"], ["not-known", "may be yours: whether you edited", "it is not known"], ["used", "a rule you changed still runs"]].flatMap(([why, words, tail]) => {
      const paths = keptBy(why);
      if (paths.length === 0) return [];
      return [`keeps ${list(paths)}, which ${tail ? `${paths.length === 1 ? "differs and" : "differ and"} ${words} ${paths.length === 1 ? tail : tail.replace("it is", "each is")}` : words}`];
    });
    if (fileWords.length > 0 || keptFiles.length > 0) lines.push(`${fileWords.length > 0 ? `${fileWords.join(", ").replace(/^./, (c) => c.toUpperCase())}` : "Changes no file"}${keptWords.length > 0 ? `; ${keptWords.join("; ")}` : ""}`);
    const partWords = [by("replace").length > 0 ? `replaces ${list(by("replace"))}` : null, by("add").length > 0 ? `adds ${list(by("add"))}` : null, by("remove").length > 0 ? `removes ${list(by("remove"))}` : null].filter(Boolean);
    if (partWords.length > 0 || keptParts.length > 0) lines.push(`${partWords.length > 0 ? partWords.join(", ").replace(/^./, (c) => c.toUpperCase()) : "Changes no part"}${keptParts.length > 0 ? `; keeps ${list(keptParts)}, which you changed` : ""}`);
    const offered = by("offer");
    if (offered.length > 0) lines.push(`Offers ${list(offered)}, which ${to} adds as optional: tick ${offered.length === 1 ? "it" : "them"} to add ${offered.length === 1 ? "it" : "them"}, or leave ${offered.length === 1 ? "it" : "them"} out`);
  }
  const where = [answers.forge ? `${{ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" }[answers.forge] ?? answers.forge}, ${answers.repo}` : null, answers.folder ? `the folder ${answers.folder}` : null].filter(Boolean);
  if (where.length > 0) lines.push(`Uses the answers you gave when you applied it: ${where.join(", ")}${ledger.projectId ? `. It runs in project ${ledger.projectId}${plan.limit?.act === "replace" ? "" : ", whose day cap stays as it is"}` : ""}${siblings.length > 0 ? `, which ${list(siblings)} share${siblings.length === 1 ? "s" : ""}` : ""}`);
  // The console says what the audit log calls it, once, after these lines.
  if (plan.changes) lines.push(`What is there now moves to starters/${ledger.name}/${PREVIOUS_DIR}, for Roll back`);
  if (typeof asked?.chat === "string") lines.push("Asked by the Assistant, in your conversation: read it before you confirm.");
  return lines;
}
