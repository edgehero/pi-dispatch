import { automationDigest } from "@edgehero/pi-dispatch/trigger-identity";
import { aboutFault, FAULT_CAUSES } from "@edgehero/pi-dispatch/fault-reasons";
import { FAULT_FIRST_TRY_MINUTES_DEFAULT, FAULT_RUNS_DEFAULT, FAULT_TRY_EVERY_MINUTES_DEFAULT, faultHost, laterRun, needsAll } from "@edgehero/pi-dispatch/fault-judge";
import { FORGE_LABELS } from "./words.mjs";

/**
 * One fault behind several stopped runs as the console reads it (issue #1580, `DES-ONE-FAULT-ONE-REQUEST`): the worker's own value
 * (`INT-FAULTS-KEY`) made into rows, and what each role may read of a row.
 *
 * WHO READS WHAT. An operator reads all of it. A viewer reads that jobs wait, for what kind of fault, and counts and times: never what the
 * machine or the provider said, what the doctor found, or which machine, key or automation it is. An agent token's copy is rebuilt from ids, closed words, numbers
 * and a machine's name (`agentFaults`), as its other reads name one.
 */

/** How long a page names a fault that is over. */
export const FAULT_OVER_SHOWN_MS = 24 * 3600_000;
const ID_RE = /^[a-f0-9]{16}$/;
export const faultId = (value) => (typeof value === "string" && ID_RE.test(value) ? value : null);
const n = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const text = (value) => (typeof value === "string" && value !== "" ? value : null);
const after = (value) => (typeof value === "string" ? value.slice(value.indexOf("|") + 1) : null);

/**
 * Issue #1605: the login a fault is of, `{ host, provider, id, credit }`, or null where a key or a job's own secret pays (fault-hold.mjs `factsOf`).
 * `credit` where it is of the credit that login's plan includes.
 */
export function faultLogin(fault) {
  const [host, provider, id] = (fault.shared.payer ?? "").split("|");
  return id === undefined || host === "secret" ? null : { host, provider, id: id.replace(/^credit:/, ""), credit: id.startsWith("credit:") };
}

/**
 * What the stopped runs share, by its parts, each a name a person knows or null. `entries` are the triggers file's as written, and `logins` the
 * fleet's rows of logins, or null where they were not read: the one login a machine has of a provider needs no name.
 */
function partsOf(fault, entries, logins) {
  // Of one machine or of all: which one it is, is `host`'s to say.
  const { image, venue, payer } = fault.shared;
  const [automation, forge, provider] = ["automation", "forge", "provider"].map((dim) => fault.shared[dim] ?? after(fault.shared[`${dim}Here`]) ?? undefined);
  const secrets = fault.shared.secrets ?? fault.shared.bundle;
  const login = faultLogin(fault);
  const alone = login !== null && !login.credit && logins !== null && logins.filter((row) => row.ownerHost === login.host && row.provider === login.provider).length === 1;
  const at = automation === undefined || entries === null ? -1 : entries.findIndex((entry) => entry?.on?.id === automation || automationDigest(entry) === automation);
  return {
    // Every job has a venue, so what is with a whole machine shares that too, and it says nothing more.
    whole: fault.shared.machine !== undefined,
    host: faultHost(fault) ?? (payer !== undefined && !payer.startsWith("secret|") ? payer.split("|")[0] : null), forge: text(forge), image: after(image), venue: after(venue), secrets: after(secrets),
    provider: text(provider) ?? (payer !== undefined && !payer.startsWith("secret|") ? login?.provider ?? after(payer) : null), key: payer !== undefined,
    ...(login === null || alone ? {} : { login: { id: login.id, credit: login.credit } }),
    automation: automation === undefined ? null : { index: at < 0 ? null : at, name: at < 0 ? null : text(entries[at].name) },
  };
}

/** What a fault's picture has a line for: the provider or the forge where the fault is of one, else the machine. An automation's own has none. */
const LANE_OF = Object.freeze({ provider: "provider", forge: "forge", setup: null });
/** The most lines and runs of a line a picture holds, the newest. */
const NIGHT_LANES = 4, NIGHT_RUNS = 60;
/** How long before the first run stopped the picture starts. */
const NIGHT_BEFORE_MS = 2 * 3600_000;
/**
 * Issue #1719: the runs around a fault, `[{ name, runs: [{ at, end }] }]`, the fault's own line first: one that completed, one it stopped or a try. A run that
 * ended for something else stands in none. Of the ends the worker keeps (`FAULT_LIMITS.ends`), so a long fault's oldest may be gone.
 */
function nightOf(state, fault) {
  const dim = Object.hasOwn(LANE_OF, fault.cause) ? LANE_OF[fault.cause] : "machine";
  if (dim === null) return [];
  const lanes = new Map();
  for (const end of state.ends) {
    const name = text(end.facts?.[dim]);
    if (name === null || end.at < fault.since - NIGHT_BEFORE_MS || (fault.closedAt !== null && end.at > fault.closedAt)) continue;
    const mine = !end.good && end.fault?.group === fault.group && Object.entries(fault.shared).every(([key, value]) => end.facts[key] === value);
    if (!end.good && !mine) continue;
    const tried = fault.tries.some((one) => one.run === end.run && end.at >= one.at);
    if (!lanes.has(name)) lanes.set(name, { name, own: false, runs: [] });
    const lane = lanes.get(name);
    lane.own ||= mine;
    lane.runs.push({ at: end.at, end: end.good ? "good" : tried ? "try" : "stopped" });
  }
  return [...lanes.values()].sort((a, b) => Number(b.own) - Number(a.own) || b.runs.length - a.runs.length).slice(0, NIGHT_LANES).map(({ name, runs }) => ({ name, runs: runs.slice(-NIGHT_RUNS) }));
}

/** The rows of a stored value: the open faults, the oldest first, then the ones that are over, the newest first. */
export function faultRows(state, { entries = null, logins = null } = {}) {
  const rows = state.faults.map((fault) => {
    const elsewhere = state.ends.filter((end) => end.good && end.at > fault.since && Object.entries(fault.shared).every(([dim, value]) => end.facts?.[dim] !== value));
    return {
      id: fault.id, cause: fault.cause, reason: fault.runs.at(-1)?.reason ?? null, parts: partsOf(fault, entries, logins), since: fault.since, openedAt: fault.openedAt, goodAt: fault.goodAt, again: fault.again,
      said: fault.said, runs: fault.runs, firsts: fault.firsts ?? [], tries: fault.tries, trying: fault.trying, nextTryAt: fault.nextTryAt, doctor: fault.doctor, closedAt: fault.closedAt, closedBy: fault.closedBy,
      costMicros: n(fault.spent?.micros) ?? 0, attempts: n(fault.spent?.runs) ?? 0, elsewhere: elsewhere.length, night: nightOf(state, fault),
    };
  });
  const open = rows.filter((row) => row.closedAt === null).sort((a, b) => a.openedAt - b.openedAt);
  return [...open, ...rows.filter((row) => row.closedAt !== null).sort((a, b) => b.closedAt - a.closedAt)];
}

/** The most work a line of what works again names. */
export const REPAIRED_RUNS_MAX = 20;
/**
 * What works again and refused work meanwhile (issue #1724), `[{ id, cause, parts, since, runs }]`, the newest first. A run that a fault stopped and that nothing starts again by itself (no fault was
 * opened for it, or it goes on from another run) waits for a person: it is named once a later run used all that the fault can be about and got past it, `since` when that ended, and no longer once its
 * task had a later run. The runs of an open fault go on by themselves, so they are not here.
 */
export function repairedRows(state, { entries = null, logins = null } = {}) {
  const groups = new Map();
  for (const end of state.ends) {
    if (end.good || end.fault === null || end.fault === undefined || (end.of !== undefined && end.goes !== false) || state.ends.some((other) => laterRun(end, other))) continue;
    const shared = aboutFault(end.fault, end.facts);
    const good = state.ends.filter((other) => other.good && (other.startedAt ?? other.at) >= end.at && needsAll({ ...end.fault, shared }, other.facts)).sort((a, b) => a.at - b.at)[0];
    if (good === undefined) continue;
    const key = JSON.stringify([end.fault.group, ...Object.entries(shared).sort()]);
    const was = groups.get(key) ?? { id: end.run, cause: end.fault.cause, parts: partsOf({ shared }, entries, logins), since: good.at, runs: [] };
    // Stopped twice, it works since the last time it began to.
    groups.set(key, { ...was, since: Math.max(was.since, good.at), runs: [{ run: end.run, job: end.job, queue: end.queue, task: end.task, at: end.at, reason: end.reason }, ...was.runs] });
  }
  return [...groups.values()].map((row) => ({ ...row, count: row.runs.length, runs: row.runs.slice(0, REPAIRED_RUNS_MAX) })).sort((a, b) => b.since - a.since);
}

/** The three settings as this deployment's environment has them. A worker reads its own machine's. */
export function faultSettingsOf(env) {
  const whole = (key, least, otherwise) => (/^\d{1,9}$/.test(env?.[key] ?? "") && Number(env[key]) >= least ? Number(env[key]) : otherwise);
  return { runs: whole("PI_FAULT_RUNS", 0, FAULT_RUNS_DEFAULT), first: whole("PI_FAULT_FIRST_TRY_MINUTES", 1, FAULT_FIRST_TRY_MINUTES_DEFAULT), every: whole("PI_FAULT_TRY_EVERY_MINUTES", 1, FAULT_TRY_EVERY_MINUTES_DEFAULT) };
}

const listOf = (s) => (Array.isArray(s?.faults?.rows) ? s.faults.rows : []);
export const openFaultsOf = (s) => listOf(s).filter((row) => row?.closedAt === null);
export const faultOfId = (s, id) => listOf(s).find((row) => row?.id === id) ?? null;
/** Whether the faults were asked for and not read: a snapshot without the field has none. */
export const faultsUnread = (s) => s?.faults?.unreadable !== undefined;

/**
 * What waits for a fault, `{ stopped, held, count }`: the runs it stopped that are not over, by their row in line where they have one, and
 * the jobs that never started. `rows` are the waiting ones, or null where they were not read, and then only the stopped are known.
 */
export function faultWaits(fault, rows) {
  const waiting = (Array.isArray(rows) ? rows : []).filter((row) => row?.why === "fault" && row.fault === fault.id);
  const stopped = fault.runs.filter((run) => run.gone !== true && run.goes !== false).map((run) => ({ run, row: waiting.find((row) => row.jobId === run.job) ?? null }));
  // The newest run of a job stands for it.
  const byJob = [...new Map(stopped.map((one) => [`${one.run.queue} ${one.run.job}`, one])).values()];
  const held = waiting.filter((row) => !byJob.some((one) => one.run.job === row.jobId)).sort((a, b) => (a.queuedAt ?? 0) - (b.queuedAt ?? 0));
  return { stopped: byJob, held, count: byJob.length + held.length };
}

const GENERIC = Object.freeze({ runtime: "a machine", network: "a machine", image: "a machine", secrets: "a machine", provider: "a model provider", forge: "a forge", setup: "an automation", unknown: "a machine" });
export const forgeLabel = (kind) => FORGE_LABELS[kind] ?? kind;
/** Which login of a provider, by its id: every other login of it goes on. */
const loginWords = (login) => (login === undefined ? "" : login.credit ? ` on the included credit of the login ${login.id}` : ` on the login ${login.id}`);
/** What the fault is with, in one name: "mini1", "openrouter", "GitHub"; to a viewer the kind of thing alone. */
export function faultPlace(fault, { viewer = false } = {}) {
  const p = fault?.parts;
  if (viewer || !p) return GENERIC[fault?.cause] ?? "a machine";
  if (fault.cause === "provider" && p.provider !== null) return `${p.provider}${loginWords(p.login)}`;
  if (fault.cause === "forge" && p.forge !== null) return forgeLabel(p.forge);
  if (fault.cause === "setup" && p.automation?.name) return p.automation.name;
  return p.host ?? p.provider ?? (p.forge === null ? p.automation?.name ?? GENERIC[fault.cause] : forgeLabel(p.forge));
}
/** Which jobs wait, as an operator reads it: "of Fix bugs for GitHub on mini1". `short` names an image by its last part, for a title. */
export function faultJobs(fault, { short = false } = {}) {
  const p = fault.parts;
  return [
    ...(p.automation === null ? [] : [p.automation.name === null ? "of one automation" : `of ${p.automation.name}`]), ...(p.forge === null ? [] : [`for ${forgeLabel(p.forge)}`]),
    ...(p.provider === null ? (p.key ? ["with one of its keys"] : []) : [`with ${p.provider}${loginWords(p.login)}`]), ...(p.image === null ? [] : [`with the image ${short ? p.image.slice(p.image.lastIndexOf("/") + 1) : p.image}`]), ...(p.secrets === null ? [] : [`with the secrets profile ${p.secrets}`]),
    ...(p.host === null ? [] : [`${p.venue !== null && p.image === null && p.whole !== true ? `in ${p.venue} ` : ""}on ${p.host}`]),
  ].join(" ");
}
const CAUSE_NOUNS = Object.freeze({ runtime: "What runs the containers", network: "The network", image: "The job image", provider: "The model provider", secrets: "The secrets", forge: "The way to the forge", setup: "The setup", unknown: "An error the worker has no word for" });
export const faultCauseNoun = (cause) => CAUSE_NOUNS[cause] ?? CAUSE_NOUNS.unknown;
/** A wait's own words for its fault, where its row was read: "A fault on mini1". */
export const faultNoun = (fault, opts) => { const place = faultPlace(fault, opts); return ["provider", "forge", "setup"].includes(fault?.cause) ? `A fault with ${place}` : `A fault on ${place}`; };

/** An agent token's copy: ids, closed words, numbers and a machine's name. Never what was said or found, a key, an image or a name a person gave. */
export function agentFaults(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const rows = (Array.isArray(value.rows) ? value.rows : []).slice(0, 20).filter((row) => faultId(row?.id) !== null && Object.hasOwn(FAULT_CAUSES, row.cause ?? "")).map((row) => ({
    id: row.id, cause: row.cause, since: n(row.since), openedAt: n(row.openedAt), goodAt: n(row.goodAt), again: n(row.again) ?? 0, nextTryAt: n(row.nextTryAt), closedAt: n(row.closedAt), costMicros: n(row.costMicros) ?? 0,
    attempts: n(row.attempts) ?? 0, elsewhere: n(row.elsewhere) ?? 0, reason: /^[a-z0-9-]{1,64}$/.test(row.reason ?? "") ? row.reason : null, said: null, doctor: null, closedBy: row.closedBy ? { why: ["person", "gone", "off", "idle"].includes(row.closedBy.why) ? row.closedBy.why : "run" } : null,
    trying: row.trying ? { at: n(row.trying.at) } : null, tries: (Array.isArray(row.tries) ? row.tries : []).map((one) => ({ at: n(one?.at), endedAt: n(one?.endedAt), said: ["fault", "good", "unclear", "waited", "doctor"].includes(one?.said) ? one.said : "unclear" })),
    runs: (Array.isArray(row.runs) ? row.runs : []).filter((run) => /^[A-Za-z0-9:._#-]{1,200}$/.test(run?.job ?? "")).map((run) => ({ run: run.job, job: run.job, queue: null, at: n(run.at), first: n(run.first) ?? n(run.at), times: n(run.times) ?? 1, goes: run.goes !== false, gone: run.gone === true, backAt: n(run.backAt) })), firsts: (Array.isArray(row.firsts) ? row.firsts : []).map(n).filter((at) => at !== null),
    parts: { host: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(row.parts?.host ?? "") ? row.parts.host : null, forge: Object.hasOwn(FORGE_LABELS, row.parts?.forge ?? "") ? row.parts.forge : null, provider: null, key: row.parts?.key === true, image: null, venue: null, secrets: null, automation: row.parts?.automation ? { index: n(row.parts.automation.index), name: null } : null },
  }));
  return { rows, ...(value.unreadable === undefined ? {} : { unreadable: "error" }), ...(value.settings ? { settings: { runs: n(value.settings.runs) ?? 0, first: n(value.settings.first) ?? 0, every: n(value.settings.every) ?? 0 } } : {}) };
}
