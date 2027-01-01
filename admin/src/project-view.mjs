/**
 * One project's configuration, from the same readers and planners its writes use (#751).
 * Nothing here runs a resolver. Raw records, member paths and the planners' mutations stay inside this assembly;
 * the returned view carries labels, names and measurements, and the agent projection narrows it again.
 */
import * as nodeFs from "node:fs";
import { basename } from "node:path";
import { councilIdentity } from "@edgehero/pi-dispatch/council-settings";
import { resolveJobSize } from "@edgehero/pi-dispatch/job-size";
import { parseLiveJobs, parseJobsMore } from "@edgehero/pi-dispatch/live-jobs";
import { dayKey, weekKey, monthKey } from "@edgehero/pi-dispatch/budget";
import { PROJECT_ID_RE } from "@edgehero/pi-dispatch/projects";
import { deploymentServiceEnv } from "@edgehero/pi-dispatch/service-env";
import { costsSinceMs, recordInProject, recordInRepo } from "./costs.mjs";
import { recordPaidOf } from "@edgehero/pi-dispatch/spend-money";
import { assembleAllocationView } from "./insights-assembly.mjs";
import { readProjects, readScopedLimits, readTriggers, readSettingsView, readSubscriptions, scanRunRecords, readSizeSuggestions, hostBudgetsOf, secretBundlesView, envBundleProfiles, overlayBundleProfiles, RUN_MIRROR_READ_MS } from "./read-model.mjs";
import { recordMatchesTrigger } from "./trigger-match.mjs";
import { planProjectEdit, planProjectDelete } from "./write-plans.mjs";
import { outcomeKey, recordReason, reasonWords } from "./words.mjs";
import { fromNewerRelease, readableRecords } from "./newer-release.mjs";
import { outcomeNote, projectLoadsOf } from "./loaded-words.mjs";
import { fileCaseOfView, fileWord as fileWordOf } from "./file-case.mjs";
import { mirrorUnread } from "./mirror-words.mjs";
import { waitingMarksFloor, waitingMarksOf } from "./waiting-marks.mjs";
import { flowSizesShown } from "./trigger-size-shown.mjs";

const DAY = 86_400_000;
const instant = (r) => Date.parse(r?.endedAt ?? r?.startedAt ?? "");
const amount = (n) => Number.isSafeInteger(n) && n >= 0 ? n : null;
const folder = (s) => String(s).split(/[\\/]/).filter(Boolean).at(-1) ?? "folder";
const memberLabel = (s) => /^(?:\/|[A-Za-z]:[\\/])/.test(s) ? `.../${folder(s)}` : s;
const WINDOW_KEYS = Object.freeze({ day: dayKey, week: weekKey, month: monthKey });
/** What its runs load reads the last 7 days, rolling: `projectLoadsOf` says why not this week. `historySinceOf` always reaches past it. */
const LOADS_WINDOW_MS = 7 * DAY;
const WORST = Object.freeze({ failed: 6, "awaiting-approval": 5, "awaiting-input": 4, refused: 3, cancelled: 2, completed: 1 });

/**
 * How long the allocation's Valkey read may take: `readAllocations`' own bound, named here because a page hands the
 * read this or what is left of its deadline, whichever is sooner (issue #988).
 */
export const ALLOCATION_READ_MS = 2_500;

/**
 * Four bounded pages across the fleet; the page says when that cap leaves older records outside its view. `within` is
 * `readProjectView`'s: each page's mirror read takes its bound through it, so on a Valkey that does not answer a page
 * is this host's own records with the mirror said as not reached, the reader's own answer, and the search ends
 * incomplete with the runs it read. One the cap ended says how far back it came (`reachedMs`): every run since then was read; and whether
 * there is no mirror behind it (`here`), so that this host's files are the whole history.
 */
export async function readProjectFleetRuns(fleet, { sinceMs, within = null } = {}) {
  if (typeof fleet?.runsPage !== "function") return { runs: [], incomplete: true };
  const runs = [];
  let before = null;
  let here = false;
  for (let page = 0; page < 4; page++) {
    let got;
    try { got = await fleet.runsPage({ before, limit: 100, ...(typeof within === "function" ? { timeoutMs: within(RUN_MIRROR_READ_MS) } : {}) }); } catch { return { runs, incomplete: true }; }
    if (!Array.isArray(got?.runs)) return { runs, incomplete: true };
    runs.push(...got.runs);
    if (got.unreachable || mirrorUnread(got.mirror)) return { runs, incomplete: true };
    if (got.truncated) return { runs, incomplete: true, reachedMs: Number.isFinite(got.next) ? got.next : null, here: got.mirror === "off" };
    here = got.mirror === "off";
    if (got.next === null || got.next === undefined || got.next <= sinceMs) return { runs, incomplete: false };
    if (!Number.isFinite(got.next) || before !== null && got.next >= before) return { runs, incomplete: true };
    before = got.next;
  }
  return { runs, incomplete: true, reachedMs: before, here };
}

/** UTC windows are the enforcement's own buckets, including holds placed before today in a week/month window. */
export function projectWindowStart(window, now) {
  if (window === "day") return Math.floor(now / DAY) * DAY;
  return costsSinceMs(window === "week" ? "week" : "mtd", now);
}

/** Known holds and their completeness. A missing old-host field is unknown, never an invented zero. */
export function projectHolds(hosts, { id, window = "week", now, unreadable = false } = {}) {
  if (unreadable || !Array.isArray(hosts)) return { micros: null, knownMicros: 0, incomplete: true };
  const key = WINDOW_KEYS[window] ?? weekKey;
  const bucket = key(new Date(now));
  let knownMicros = 0;
  let incomplete = false;
  const seen = new Set();
  for (const h of hosts) {
    const parsed = parseLiveJobs(h?.jobs);
    const more = parseJobsMore(h?.jobsMore);
    if (parsed.jobs === null || parsed.dropped > 0 || more === null || more > 0) incomplete = true;
    for (const job of parsed.jobs ?? []) {
      if (job.p !== id || seen.has(job.id)) continue;
      seen.add(job.id);
      if (amount(job.h) === null || !Number.isSafeInteger(job.ha)) { incomplete = true; continue; }
      if (job.ha > now || key(new Date(job.ha)) !== bucket) continue;
      knownMicros += job.h;
    }
  }
  if (!Number.isSafeInteger(knownMicros)) return { micros: null, knownMicros: null, incomplete: true };
  return { micros: incomplete ? null : knownMicros, knownMicros, incomplete };
}

/** Where the runs a project's page counts begin. A 31-day month may start before the sizing window, and spend must still include its first day. */
const historySinceOf = (now) => Math.min(now - 30 * DAY, costsSinceMs("mtd", now));

/**
 * The runs both of a project's pages count (issue #1363), joined over the fleet from the snapshot's newest, the fleet's pages and this host's
 * files. The local file is authoritative over a mirrored record with the same id, as it is in the fleet reader. `incomplete` says what they were
 * joined from was not read whole (issue #962): the local scan, the fleet's bounded pages, the mirror behind them, or the snapshot's own newest
 * runs. `unreadSince` is the same of a window: pages the cap ended may still have reached past its first moment, and a
 * deployment of one machine has every run in the files that were scanned whole.
 */
function historyOf({ snapshot, scanned, fleetHistory, now }) {
  const records = new Map([...(Array.isArray(snapshot?.runs) ? snapshot.runs : []), ...(Array.isArray(fleetHistory?.runs) ? fleetHistory.runs : [])].map((r) => [r.jobId, r]));
  for (const r of Array.isArray(scanned) ? scanned : []) records.set(r.jobId, r);
  const start = historySinceOf(now);
  const inWindow = (r) => Number.isFinite(instant(r)) && instant(r) <= now && instant(r) >= start;
  const readable = Array.isArray(scanned);
  const unread = !readable || !snapshot || mirrorUnread(snapshot.runMirror);
  return {
    readable, incomplete: unread || fleetHistory?.incomplete !== false,
    unreadSince: (since) => unread || (fleetHistory?.incomplete !== false && fleetHistory?.here !== true && !(Number.isFinite(fleetHistory?.reachedMs) && fleetHistory.reachedMs <= since)),
    // A newer release's record is not read (issue #761): its money, target and trigger are past the stable core. Its
    // `project` is core, so the ones of a project are counted, and they make its history read as incomplete.
    newer: [...records.values()].filter((r) => fromNewerRelease(r) && inWindow(r)),
    records: readableRecords([...records.values()]).records.filter(inWindow).sort((a, b) => instant(b) - instant(a)),
  };
}

/**
 * What one project paid in the budget's window, what is held beside it and its share: the one rule of the Projects list, a project's Overview and
 * its Settings (issue #1363). Under an envelope it is the allocation's own count, whose amounts hold what runs still hold, so that is taken off and
 * said apart; without one it is what `recorded`, its runs over the fleet, were paid for by Spend's own rule (`recordPaidOf`, issue #1361): what a
 * plan carried is `planListMicros`, at list price and never in the amount. One nobody could read is null, one that may be short a `floor`.
 */
function projectSpendOf({ id, history, recorded, newer, snapshot, allocation, subscriptions, pricing, envelopeFile, now }) {
  const window = ["day", "week", "month"].includes(allocation?.window) ? allocation.window : "week";
  const since = projectWindowStart(window, now);
  const selected = recorded.filter((r) => instant(r) >= since);
  // A failed registry tick retains its last rows. Those rows are useful context, not evidence of current holds or room.
  // No snapshot at all (issue #962) is the registry unread too: "no holds" would be a zero nobody read.
  const registryUnreadable = !snapshot || Boolean(snapshot.queue?.fleetDegraded || snapshot.fleetDegraded);
  // Read in part (issue #1062): the holds of a host whose row did not answer are not known either, said as such.
  const registryPart = Boolean(snapshot?.queue?.fleetDegraded) && snapshot?.queue?.registryReadInPart === true;
  const holds = projectHolds(snapshot?.hostBudgets, { id, window, now, unreadable: registryUnreadable });
  let spent = history.readable ? 0 : null;
  let floor = history.unreadSince(since) || newer.some((r) => instant(r) >= since);
  let planListMicros = 0;
  let creditMicros = 0;
  for (const r of selected) {
    const cost = recordPaidOf(r, { subscriptions, pricing });
    if (cost.paidMicros === null) floor = true;
    else if (spent !== null) spent += cost.paidMicros;
    planListMicros += cost.listMicros;
    creditMicros += cost.creditMicros ?? 0; // issue #1606: in neither, and in no share of a budget
    floor ||= cost.floor;
  }
  const envelope = allocation?.unset !== true && Boolean(envelopeFile);
  const usedMicros = envelope ? amount(allocation?.spend?.projects?.[id]) : spent !== null && holds.micros !== null ? spent + holds.micros : null;
  const settledMicros = envelope ? usedMicros !== null && holds.micros !== null && usedMicros >= holds.micros ? usedMicros - holds.micros : null : spent;
  return {
    selected, registryUnreadable, registryPart,
    spend: { window, since, envelope, usedMicros, settledMicros, heldMicros: holds.micros, heldKnownMicros: holds.knownMicros, heldIncomplete: holds.incomplete, heldUnread: registryUnreadable, ...(registryPart ? { heldReadInPart: true } : {}), floor: envelope ? false : floor, planListMicros: envelope ? null : amount(planListMicros), ...(creditMicros > 0 ? { creditMicros: amount(creditMicros) } : {}), shareMicros: amount(allocation?.state?.allocations?.[id]), problem: allocation?.problem ? envelopeWords(allocation) : allocation?.unreachable ? "The allocation could not be read from Valkey." : null },
  };
}

const guarded = async (fn, fallback) => { try { return await fn(); } catch { return fallback; } };
/** The four reads a project's money is made of, each asked once however many projects are counted from it. */
const moneyReads = (io, { paths, env, now, fs, within }) => [
  guarded(() => io.subscriptions({ subscriptionsPath: paths.subscriptionsPath, fs }), null),
  guarded(() => io.scan({ logsDir: paths.logsDir, sinceMs: historySinceOf(now), nowMs: now, fs }), null),
  guarded(() => io.allocation(paths, null, { consoleView: true, role: "viewer", nowMs: now, envFn: () => env, ...(typeof within === "function" ? { timeoutMs: within(ALLOCATION_READ_MS) } : {}) }), { problem: "The allocation could not be read." }),
  guarded(() => io.fleetRuns({ sinceMs: historySinceOf(now), nowMs: now }), { runs: [], incomplete: true }),
];

/**
 * What every project of `ids` paid (issue #1363, the Projects list): `{ state, window, projects: { [id]: spend } }`, each amount
 * `projectSpendOf`'s, so a card says what its project's Overview does. The reads are made once for all of them, and no run is read per project.
 * `state` is "no-envelope" for a deployment without a budget, "no-split" for one whose budget nobody split yet, "split", or "unread".
 */
export async function readProjectsSpend({ ids = [], paths = {}, env = {}, now = Date.now(), pricing, snapshot = null, fleet = null, reads = {}, fs = nodeFs, within = null } = {}) {
  const io = { subscriptions: readSubscriptions, scan: scanRunRecords, allocation: assembleAllocationView, fleetRuns: (opts) => readProjectFleetRuns(fleet, { ...opts, within }), ...reads };
  const [subs, scanned, allocation, fleetHistory] = await Promise.all(moneyReads(io, { paths, env, now, fs, within }));
  const history = historyOf({ snapshot, scanned, fleetHistory, now });
  const envelope = allocation?.unset !== true && Boolean(paths.envelopeFile);
  const state = !envelope ? "no-envelope" : allocation?.problem || allocation?.unreachable || allocation?.stateProblem ? "unread" : allocation?.state ? "split" : "no-split";
  const of = (id) => projectSpendOf({ id, history, recorded: history.records.filter((r) => recordInProject(r, id)), newer: history.newer.filter((r) => recordInProject(r, id)), snapshot, allocation, subscriptions: Array.isArray(subs?.subscriptions) ? subs.subscriptions : [], pricing, envelopeFile: paths.envelopeFile, now }).spend;
  const spends = ids.map((id) => [id, of(id)]);
  return { state, window: spends[0]?.[1].window ?? "week", projects: Object.fromEntries(spends) };
}

/** Only the two calls the worker emits can become a size preview. No arbitrary call is translated into a write. */
export function projectSizeAction(call, id) {
  if (typeof call !== "string") return null;
  const match = /^(dispatch_limit_(edit|add)) (\{[^\n]{1,180}\})$/.exec(call);
  if (!match) return null;
  let fields;
  try { fields = JSON.parse(match[3]); } catch { return null; }
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return null;
  const allowed = match[2] === "edit" ? ["index", "memory", "cpus"] : ["scope", "memory", "cpus"];
  if (Object.keys(fields).some((k) => !allowed.includes(k))) return null;
  if (match[2] === "edit" ? !Number.isSafeInteger(fields.index) || fields.index < 0 : fields.scope !== `project:${id}`) return null;
  if (!Object.hasOwn(fields, "memory") && !Object.hasOwn(fields, "cpus")) return null;
  if (fields.memory !== undefined && !/^[1-9][0-9]*(?:g|m)$/.test(fields.memory)) return null;
  if (fields.cpus !== undefined && (typeof fields.cpus !== "number" || !Number.isFinite(fields.cpus) || fields.cpus <= 0)) return null;
  const { index, ...limit } = fields;
  return { action: `limit-${match[2]}`, limit, ...(index === undefined ? {} : { index }), row: index === undefined ? null : index + 1 };
}

/**
 * A file view's state in the one word of its case (issue #988), or null for a file that gave its list (`key`): it
 * "does not exist", it "does not load" (it was read and is refused), or it "could not be read" (nobody could read it,
 * or the read threw). One umbrella, "could not be loaded", said all three.
 */
const fileWord = (view, key) => fileWordOf(fileCaseOfView(view, key));

/**
 * The envelope file's trouble in the word of its case (issue #988, the allocation view's `envelopeCase`): it "does not
 * exist", "could not be read" or "does not load". One sentence, "The allocation file could not be read", said all three.
 */
const envelopeWords = (allocation) => `The envelope file ${fileWordOf(allocation?.envelopeCase) ?? "does not load"}. Run pi-dispatch doctor for the reason.`;

/** Only typed facts from the actual preflight may explain a blocker; raw planner text never becomes page copy. */
function projectRefusal(result, id, operation, words = {}) {
  if (!result?.refusal) return null;
  const blocker = result.blocker;
  const deleting = operation === "delete";
  const prefix = `Delete project ${id}: refused while`;
  if (blocker?.kind === "bundle") {
    const bindings = (blocker.bindings ?? []).filter((b) => b.project === id && typeof b.bundle === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(b.bundle));
    if (bindings.length) {
      const names = bindings.map((b) => b.bundle).join(", ");
      return deleting ? `${prefix} secret bundle ${names} names it. Change that bundle in triggers.json first.` : `Members cannot be edited while secret bundle ${names} names ${id}. Change the bundle in triggers.json first.`;
    }
  }
  if (blocker?.kind === "limits") {
    const rows = (blocker.rows ?? []).filter((r) => r.project === id && Number.isSafeInteger(r.index) && r.index >= 0).map((r) => r.index + 1);
    if (rows.length) return `${prefix} scoped limits ${rows.length === 1 ? "row" : "rows"} ${rows.join(", ")} (project:${id}) ${rows.length === 1 ? "names" : "name"} it. Remove ${rows.length === 1 ? "that row" : "those rows"} first.`;
  }
  if (blocker?.kind === "envelope-floor" && blocker.projects?.includes(id)) return `${prefix} an envelope floor names it. Remove that floor first.`;
  // A planner that refuses a file the page's own reader took has read it: it does not load.
  if (blocker?.kind === "source" && ["triggers", "projects", "scoped-limits"].includes(blocker.source)) return `The ${blocker.source} file ${words[blocker.source] ?? "does not load"}, so this project's change cannot be checked. Run pi-dispatch doctor and correct that file.`;
  return "The project configuration could not be checked. Run pi-dispatch doctor, then preview again.";
}

function runView(r, subscriptions, pricing) {
  const reason = recordReason(r);
  const cost = recordPaidOf(r, { subscriptions, pricing });
  return { jobId: r.jobId ?? null, target: r.kind === "local" ? memberLabel(r.target ?? "local folder") : r.target ?? null, kind: r.kind ?? null, at: Number.isFinite(instant(r)) ? instant(r) : null, outcome: outcomeKey(r.outcome, reason) ?? "unknown", reason, reasonSentence: reason ? reasonWords(reason).sentence ?? reason : null, host: r.host ?? null, micros: cost.paidMicros, costFloor: cost.floor, planListMicros: cost.onPlan ? cost.listMicros : null, ...(cost.creditMicros === undefined ? {} : { creditMicros: cost.creditMicros }), note: outcomeNote(r), what: r.purpose === "council" ? "council" : r.roadmapUpdate !== null && typeof r.roadmapUpdate === "object" ? "roadmap" : null };
}

/**
 * Page-specific I/O: `reads` replaces individual readers in tests; `snapshot` is the fleet's existing safe snapshot.
 * No method is added to the global snapshot, so these joins cost the overview and state API nothing.
 *
 * `within` (issue #988) is a page's deadline: `(ownMs) => ms`, a read's own bound or what is left of the deadline when
 * that is sooner. The two reads here that ask Valkey, the allocation and the fleet's run pages, are each handed their
 * bound through it, so each ends inside the deadline with the answer it gives itself for a Valkey that did not answer
 * (the envelope file's window, total and floors with the split not read; this host's runs with the mirror not
 * reached), and the view is drawn from that and the files. A caller with no deadline passes none, and each reader is
 * then called as before.
 */
export async function readProjectView({ id, paths = {}, env = {}, deploymentDir = null, platform = process.platform, uid = process.geteuid?.(), now = Date.now(), pricing, snapshot = null, fleet = null, reads = {}, fs = nodeFs, within = null } = {}) {
  if (typeof id !== "string" || !PROJECT_ID_RE.test(id)) return { id: null, state: "missing" };
  const io = { projects: readProjects, limits: readScopedLimits, triggers: readTriggers, settings: readSettingsView, subscriptions: readSubscriptions, scan: scanRunRecords, allocation: assembleAllocationView, sizing: readSizeSuggestions, edit: planProjectEdit, delete: planProjectDelete, fleetRuns: (opts) => readProjectFleetRuns(fleet, { ...opts, within }), ...reads };
  let pv;
  try { pv = await io.projects({ projectsPath: paths.projectsFile, fs }); } catch { pv = null; }
  // One word per case (issue #988). A projects file that does not exist, or is not configured, holds no project: the
  // page for one is then the page of a project that is not there, as for an id the file does not hold. One that was
  // read and is refused "does not load"; "could not be read" is said of a file nobody could read, and of no answer.
  if (pv?.missing === true || pv?.unset === true) return { id, state: "missing" };
  if (pv?.invalid) return { id, state: "unreadable", problem: "The projects file does not load. Run pi-dispatch doctor for the reason." };
  if (!pv || pv.unreadable || !Array.isArray(pv.projects)) return { id, state: "unreadable", problem: "The projects file could not be read. Run pi-dispatch doctor for the reason." };
  const current = pv.projects?.find((p) => p.id === id);
  if (!current) return { id, state: "missing" };
  const unseen = (pv.unseen ?? []).filter((row) => row.id === id).map(({ field, character }) => ({ field, character }));
  let sizeMetadata = null;
  let sizeMetadataUnreadable = false;
  if (deploymentDir !== null) {
    try {
      sizeMetadata = (reads.environment ?? deploymentServiceEnv)({ env: {}, dir: deploymentDir, keys: ["PI_JOB_MEMORY", "PI_JOB_CPUS"], fs, platform, uid });
      sizeMetadataUnreadable = !sizeMetadata || Boolean(sizeMetadata.unreadable || sizeMetadata.untrusted || sizeMetadata.hazard || sizeMetadata.unread?.length || sizeMetadata.hazardSkipped?.length);
      // This page describes the deployment's file. The console shell's different setting does not change a service.
      env = { ...env };
      for (const key of ["PI_JOB_MEMORY", "PI_JOB_CPUS"]) if (typeof sizeMetadata?.env?.[key] === "string") env[key] = sizeMetadata.env[key];
    } catch { sizeMetadataUnreadable = true; }
  }
  const [sl, triggers, settings, subs, scanned, allocation, fleetHistory] = await Promise.all([
    guarded(() => io.limits({ scopedLimitsPath: paths.scopedLimitsPath, fs }), null),
    guarded(() => io.triggers({ triggersPath: paths.triggersPath, fs }), null),
    guarded(() => io.settings({ settingsFile: paths.settingsFile, fs }), null),
    ...moneyReads(io, { paths, env, now, fs, within }),
  ]);
  const limits = Array.isArray(sl?.limits) ? sl.limits : [];
  const subscriptions = Array.isArray(subs?.subscriptions) ? subs.subscriptions : [];
  const joined = historyOf({ snapshot, scanned, fleetHistory, now });
  const newer = joined.newer.filter((r) => recordInProject(r, id));
  const newerSkipped = newer.length;
  const history = joined.records;
  const recorded = history.filter((r) => recordInProject(r, id));
  const day = recorded.filter((r) => instant(r) >= now - DAY);
  // Each number over a history that was not read whole is a floor, and "no run" is not known.
  const historyIncomplete = joined.incomplete || newerSkipped > 0;
  const { spend, selected, registryUnreadable, registryPart } = projectSpendOf({ id, history: joined, recorded, newer, snapshot, allocation, subscriptions, pricing, envelopeFile: paths.envelopeFile, now });
  const { window } = spend;
  const hostRows = snapshot?.hostBudgets;
  const limitRows = limits.flatMap((l, index) => l.scope === `project:${id}` ? [{ index, ...l }] : []);
  let size = null;
  try {
    if (sl && !sl.invalid && !sl.unreadable) {
      const resolved = resolveJobSize({ project: id, limits, env });
      const row = limitRows[0];
      const rowHas = (field) => row?.[field] !== null && row?.[field] !== undefined;
      const source = (field, key) => rowHas(field) ? "project row" : sizeMetadataUnreadable ? "unknown (deployment metadata unreadable)" : sizeMetadata?.env?.[key] ? "deployment settings" : env[key] ? deploymentDir ? "worker environment visible here" : "deployment settings" : deploymentDir ? "default (a host's worker environment may override it)" : "default";
      size = { ...resolved, memMiB: sizeMetadataUnreadable && !rowHas("memory") ? null : resolved.memMiB, cpuCenti: sizeMetadataUnreadable && !rowHas("cpus") ? null : resolved.cpuCenti, memorySource: source("memory", "PI_JOB_MEMORY"), cpuSource: source("cpus", "PI_JOB_CPUS") };
    }
  } catch { /* A malformed deployment size stays unknown, never the default. */ }
  const sizeUnknown = sizeMetadataUnreadable && (!size || size.memMiB === null || size.cpuCenti === null);
  // Read in part (issue #1062), the size is judged against the budgets of the rows that answered, said so on the card;
  // a row kept from an earlier read is not one of them.
  const budgetRows = Array.isArray(hostRows) ? (registryPart ? hostRows.filter((h) => h?.notRead !== true) : registryUnreadable ? null : hostRows) : null;
  const sizing = sizeUnknown ? null : await guarded(() => io.sizing({ logsDir: paths.logsDir, projectIds: [id], limits, env, hostBudgets: budgetRows ? hostBudgetsOf(budgetRows) : null, nowMs: now, withSeries: true, triggersPath: paths.triggersPath, projects: pv?.projects ?? [], fs }), null);
  const suggestion = sizing?.projects?.[id] ?? null;
  const sizingView = suggestion ? { ...suggestion, action: projectSizeAction(suggestion.call, id), series: Array.isArray(suggestion.series) ? suggestion.series.slice(-50) : [] } : null;
  const bundles = secretBundlesView({ triggers, settings, env, projects: pv, runs: history, fs });
  let bundle = bundles?.bundles?.find((b) => b.project === id) ?? null;
  // Issue #1293 (PR 5): the bundle resolvers this host declares, by name, for the page's Bind form (never a path).
  const bundleResolvers = [...new Set([...Object.keys(envBundleProfiles(env.PI_SECRET_BUNDLES).profiles), ...Object.keys(overlayBundleProfiles(settings))])].filter((name) => /^[A-Za-z0-9._-]{1,64}$/.test(name)).sort();
  // A no-op member edit bypasses the bundle guard. Judge an actual valid membership change, never write it.
  const memberSet = new Set((pv.projects ?? []).flatMap((p) => p.members ?? []));
  let probe = `github:pi-dispatch-preflight/${id}`;
  while (memberSet.has(probe)) probe += "-x";
  const probeMembers = current.members.length > 1 ? current.members.slice(0, -1) : [probe];
  const edit = await guarded(() => io.edit({ params: { id, members: probeMembers }, paths, env, fs }), { refusal: "The console could not check whether the members can change." });
  const deletion = await guarded(() => io.delete({ id, paths, env, fs }), { refusal: "The console could not check whether this project can be deleted." });
  // The display reader is deliberately lenient. A strict planner may find a broken bundle declaration it could
  // not display, so its trigger-load refusal is also evidence that "no bundle" would be an unsafe claim.
  const triggersFile = fileWord(triggers, "triggers");
  const fileWords = { triggers: triggersFile, "scoped-limits": fileWord(sl, "limits") };
  const bundleKnown = triggersFile === null && ![edit, deletion].some((result) => result?.blocker?.kind === "source" && result.blocker.source === "triggers" || result?.refusal && !result.blocker);
  if (!bundleKnown) bundle = null;
  const counts = Object.fromEntries(["completed", "failed", "refused", "cancelled", "awaiting-input", "awaiting-approval"].map((k) => [k, 0]));
  for (const r of day) { const key = outcomeKey(r.outcome, recordReason(r)); if (key) counts[key]++; }
  const worst = [...day].sort((a, b) => (WORST[outcomeKey(b.outcome, recordReason(b))] ?? 0) - (WORST[outcomeKey(a.outcome, recordReason(a))] ?? 0) || instant(b) - instant(a))[0];
  const queued = Array.isArray(snapshot?.waiting?.rows) ? snapshot.waiting.rows.filter((r) => r.project === id) : [];
  // Whether that count is a floor, and why (issue #1037): the waiting read's own marks. `truncated` alone was looked
  // at, so over a set of queues that may be short (`queuesShort`) the count was drawn whole; and the page had no word
  // for the cause, which it now takes from these marks.
  const inLineMarks = waitingMarksOf(snapshot?.waiting ?? null);
  // One rule says which records are a trigger's (issue #988, `recordMatchesTrigger`), as on `/automation/triggers` and the
  // trigger's own page. This page took a record's row number alone, so the three counted one history differently.
  const triggerCounts = new Map();
  for (const r of readableRecords(day).records) {
    const t = triggers?.triggers?.find((t) => recordMatchesTrigger(r, t));
    if (t) triggerCounts.set(t.index, { index: t.index, type: t.type, forge: t.forge ?? null, id: t.id ?? null, ...(t.name !== undefined && { name: t.name }), flow: t.flow ?? null, count: (triggerCounts.get(t.index)?.count ?? 0) + 1 });
  }
  const members = current.members.map((m) => {
    const local = /^(?:\/|[A-Za-z]:[\\/])/.test(m);
    // Local records deliberately keep a basename, not a host path. Two members with that basename cannot be split.
    const ambiguous = local && current.members.filter((other) => /^(?:\/|[A-Za-z]:[\\/])/.test(other) && folder(other) === folder(m)).length > 1;
    const memberRuns = history.filter((r) => m.startsWith("/") ? r.kind === "local" && r.project === id && r.target === `local:${folder(m)}` : recordInRepo(r, m));
    const weekly = memberRuns.filter((r) => instant(r) >= costsSinceMs("week", now));
    return { label: memberLabel(m), local, count: ambiguous ? null : weekly.length, last: !ambiguous && memberRuns[0] ? runView(memberRuns[0], subscriptions, pricing) : null, ...(ambiguous ? { caveat: "Local run records carry only the last folder name, so these members' runs cannot be told apart." } : {}) };
  });
  const weights = allocation?.state?.weights ?? {};
  const totalWeight = Object.values(weights).filter((v) => typeof v === "number" && Number.isFinite(v) && v >= 0).reduce((n, v) => n + v, 0);
  return {
    id, state: "ready", project: { id, name: current.name ?? null }, followUps: current.followUps !== false, optOut: [...(current.optOut ?? [])], ...(current.anySite && { anySite: { ...current.anySite } }), taskKinds: (current.taskKinds ?? []).map((rule) => ({ ...rule })), file: basename(paths.projectsFile ?? "projects.json"), now,
    // Issue #1242: its council, for the page's own form and for nothing else: an agent's copy is rebuilt below without it.
    council: current.council ?? null,
    // And which council that is, its repositories part of it, as its record is counted (issue #1241).
    councilWho: current.council ? councilIdentity(current.council, current.members) : null,
    councilEntry: current.council ? { id, council: current.council, members: current.members } : null,
    // And which of its words the file has with a character nobody sees in them: `name` and `goals`, and never the words.
    ...(unseen.length > 0 ? { unseen } : {}),
    members, memberInput: current.members.some((m) => /^(?:\/|[A-Za-z]:[\\/])/.test(m)) ? "" : current.members.join("\n"),
    historyIncomplete,
    ...(newerSkipped > 0 ? { newerSkipped } : {}),
    runs24h: { total: day.length, counts, inLine: snapshot?.waiting && !snapshot.waiting.unreachable ? queued.length : null, inLineIncomplete: waitingMarksFloor(inLineMarks), ...(inLineMarks === null ? {} : { inLineMarks }), worst: worst ? runView(worst, subscriptions, pricing) : null },
    recent: recorded.slice(0, 5).map((r) => runView(r, subscriptions, pricing)), totalRuns: recorded.length,
    spend,
    allocation: { window, shareMicros: amount(allocation?.state?.allocations?.[id]), totalMicros: amount(allocation?.totalMicros), floorMicros: amount(allocation?.floors?.[id]), weight: amount(weights[id]), totalWeight: amount(totalWeight), split: allocation?.state ? { id: allocation.state.planId ?? null, writer: allocation.state.writer ?? null, appliedAt: allocation.state.appliedAt ?? null, validUntil: allocation.state.validUntil ?? null } : null, refused: selected.filter((r) => recordReason(r) === "allocation-cap").length, unset: !spend.envelope, problem: allocation?.problem ? envelopeWords(allocation) : allocation?.unreachable ? "The allocation could not be read." : null },
    size, sizing: sizingView, sizingUnreadable: (registryUnreadable && !registryPart) || !sizing || Boolean(sizing.unreachable) || !sl || Boolean(sl.invalid || sl.unreadable), ...(registryPart ? { sizingReadInPart: true } : {}), limits: limitRows, limitsUnreadable: !sl || Boolean(sl.invalid || sl.unreadable), ...(!sl || sl.invalid || sl.unreadable ? { limitsFile: fileWordOf(fileCaseOfView(sl, "limits")) } : {}), bundle, bundleKnown, bundleResolvers,
    // Issue #1201: the window's run ids too, newest first, for an operator's page to read which skills they used.
    loads: (() => {
      const inWindow = recorded.filter((r) => instant(r) >= now - LOADS_WINDOW_MS);
      return { ...projectLoadsOf(inWindow, { historyIncomplete }), jobIds: inWindow.map((r) => r.jobId).filter((id) => typeof id === "string") };
    })(),
    triggers: [...triggerCounts.values()].sort((a, b) => a.index - b.index), triggersKnown: triggersFile === null, ...(triggersFile === null ? {} : { triggersFile }), editRefusal: projectRefusal(edit, id, "edit", fileWords), deleteRefusal: projectRefusal(deletion, id, "delete", fileWords),
  };
}

/** New model-visible fields are rebuilt explicitly. Bundle variable names and member paths stay with the person. */
/**
 * Issue #1292: the reads every project's view makes alike, made once for several projects (the fleet chat's Projects
 * read, as `readConfigTool` shares them for `dispatch_projects`): this host's run history and the fleet's pages of it,
 * the allocation, the size suggestions of all of `projectIds`, and the files. Each is its first caller's answer, so 32
 * projects scan the history once and read the fleet's mirror once, not 32 times. `within` bounds the Valkey reads.
 */
export function sharedProjectReads({ fleet = null, projectIds = [], within = null } = {}) {
  // The view awaits each of these but the environment, which it reads in its own turn: that one stays synchronous.
  const once = (fn) => {
    let kept = null;
    return (...args) => (kept ??= Promise.resolve().then(() => fn(...args)));
  };
  const onceNow = (fn) => {
    let done = false;
    let value;
    let error = null;
    return (...args) => {
      if (!done) {
        done = true;
        try { value = fn(...args); } catch (e) { error = e; }
      }
      if (error) throw error;
      return value;
    };
  };
  return {
    triggers: once(readTriggers),
    settings: once(readSettingsView),
    subscriptions: once(readSubscriptions),
    environment: onceNow(deploymentServiceEnv),
    scan: once(scanRunRecords),
    allocation: once(assembleAllocationView),
    sizing: once((opts) => readSizeSuggestions({ ...opts, projectIds })),
    fleetRuns: once((opts) => readProjectFleetRuns(fleet, { ...opts, within })),
  };
}

export function projectViewForAgent(view) {
  if (view?.state !== "ready") return { id: view?.id ?? null, state: view?.state ?? "unreadable" };
  const b = view.bundle;
  return { id: view.id, state: "ready", spend: { window: view.spend.window, usedMicros: view.spend.usedMicros, settledMicros: view.spend.settledMicros, heldMicros: view.spend.heldMicros, shareMicros: view.spend.shareMicros, incomplete: view.spend.heldIncomplete || view.historyIncomplete }, size: view.size ? { memMiB: view.size.memMiB, cpuCenti: view.size.cpuCenti, source: view.size.source, memorySource: view.size.memorySource, cpuSource: view.size.cpuSource } : null, suggestion: view.sizing ? { memory: { reason: view.sizing.memory?.reason ?? null, current: view.sizing.memory?.current ?? null, suggested: view.sizing.memory?.suggested ?? null }, cpu: { reason: view.sizing.cpu?.reason ?? null, current: view.sizing.cpu?.current ?? null, suggested: view.sizing.cpu?.suggested ?? null }, call: view.sizing.call ?? null, action: projectSizeAction(view.sizing.call, view.id), flows: flowSizesShown(view.sizing).map((f) => ({ flow: f.flow, triggers: f.triggers, sized: f.sized, memory: { reason: f.memory.reason, current: f.memory.current, suggested: f.memory.suggested }, cpu: { reason: f.cpu.reason, current: f.cpu.current, suggested: f.cpu.suggested }, call: f.call, byHand: f.words.byHand })) } : null, bundleKnown: view.bundleKnown !== false, bundle: b ? { id: b.id, profile: b.profile, declared: b.declared, variables: b.last?.variables?.length ?? 0, forkReviews: b.forkReviews === true } : null, editRefusal: view.editRefusal, deleteRefusal: view.deleteRefusal, editRefused: Boolean(view.editRefusal), deleteRefused: Boolean(view.deleteRefusal) };
}
