import { isFixDraftJobId } from "@edgehero/pi-dispatch/fix-draft";
import { FIX_DRAFT_NOT, fixDraftShown } from "./fix-draft-view.mjs";
import { TRIAL_STOP_WORDS, argvShown, trialShown } from "./fix-trial-view.mjs";
/** The Zero touch read projection (#770). Only named facts cross this boundary; private classifier input never does. */
const CAUSES = Object.freeze(["question-answer", "approval-decision", "rerun", "config-fix", "steer", "cancel"]);
const id = (v) => typeof v === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(v) ? v : null;
const number = (v) => Number.isFinite(v) && v >= 0 ? v : null;
const count = (v) => Number.isSafeInteger(v) && v >= 0 ? v : 0;
const text = (v, max = 200) => typeof v === "string" && [...v].length <= max && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(v) ? v : null;
const scope = (v) => typeof v === "string" && /^[a-f0-9]{32,64}$/.test(v) ? v : null;
const causes = (v) => CAUSES.map((cause) => ({ cause, count: count(Array.isArray(v) ? v.find((row) => row?.cause === cause)?.count : v?.[cause]) }));
const runIds = (v) => Array.isArray(v) ? [...new Set(v.map(id).filter(Boolean))].slice(0, 5000) : [];
function breakdown(row, repository = false) {
  const out = { project: text(row?.project ?? row?.id, 64), scopeId: scope(row?.scopeId), name: text(row?.name ?? row?.target ?? row?.project ?? row?.id) ?? "Unassigned", target: text(row?.target), runs: count(row?.runs), touched: count(row?.touched), rate: number(row?.rate), deltaPoints: Number.isFinite(row?.deltaPoints) ? row.deltaPoints : null, previousRate: number(row?.previousRate), streakDays: row?.waitingPartial === true ? null : number(row?.streakDays), zeroTouch: row?.zeroTouch === true && row?.waitingPartial !== true, waitingNow: row?.waitingPartial === true ? null : count(row?.waitingNow ?? row?.waiting), waitingPartial: row?.waitingPartial === true, topCause: CAUSES.includes(row?.topCause) ? row.topCause : null, causes: causes(row?.causes), touchedRunIds: runIds(row?.touchedRunIds) };
  if (!repository) out.repositories = Array.isArray(row?.repositories) ? row.repositories.map((r) => breakdown(r, true)) : [];
  return out;
}
/** The Questions and drafts form's fields, rebuilt; null where the file has no section, undefined where nobody read it. */
const settingsShown = (s) => s === undefined || s === null ? s : { capture: s.capture === true, model: text(s.model) ?? "", maxCostUsd: text(s.maxCostUsd, 16) ?? "", confidence: number(s.confidence) ?? 0.9, keys: Array.isArray(s.keys) ? s.keys.map((k) => text(k, 64)).filter(Boolean) : [], secretsProfile: text(s.secretsProfile, 64), drafts: s.drafts === true, draftModel: text(s.draftModel) ?? "", draftMaxCostUsd: text(s.draftMaxCostUsd, 16) ?? "" };
/** The touch store's reason for an index no worker has started yet; the worker's `TOUCH_NOT_STARTED`, held equal by a test. */
export const ZERO_TOUCH_NOT_STARTED = "touch-tracking-not-started";
/** The reasons that say touch evidence could not be read or was lost; the worker's `TOUCH_UNREAD_REASONS`, held equal by a test. */
export const ZERO_TOUCH_UNREAD_REASONS = Object.freeze(["touch-index-unavailable", "touch-index-lost", "touch-actions-unresolved", "touch-events-missing"]);
/** What the page's own read can say of a failure: the closed set a panel has a sentence for. */
export const ZERO_TOUCH_FAILURES = Object.freeze(["read-failed"]);
/**
 * What waits for an operator's settle (issue #1076), from the page's read: actions that ran and whose touch was not
 * recorded (`touches`), ones interrupted before they said whether they ran (`unknown`, which a settle cannot prove),
 * and fixes whose change landed and whose accounting did not finish (`fixes`). Counts only.
 */
// `refused` (issue #1072): changes this host knows were not made, whose refusal waits for a settle.
const waitingOf = (raw) => ({ touches: count(raw?.waiting?.touches), unknown: count(raw?.waiting?.unknown), fixes: count(raw?.waiting?.fixes), refused: count(raw?.waiting?.refused) });
/** A view with nothing counted: no totals, so a panel has no zero to draw. */
const nothing = (state, { nowMs, windowDays, failure = null, waiting = waitingOf(null) }) => ({ state, ...(failure === null ? {} : { failure }), nowMs, windowDays, waiting, coverage: { partial: true, reasons: [] }, totals: {}, projects: [], causes: causes([]), trend: [], groups: [], fixes: [], fixesPartial: true, touchedRunIds: [], waitingRuns: [], ungroupedRunIds: [], grouping: { enabled: false, pending: 0, unassigned: 0, state: "disabled", sources: [] } });
/**
 * Four states. `ready` holds counts. `unavailable` is a read that failed or evidence that was lost: "could not be
 * read", with `failure` where the page's own read threw. `not-started` (issue #962) is a read that worked and found
 * that no worker has started touch tracking: nothing failed, and there is no interval to count in, so it holds no
 * totals either. `waiting` (issue #1076) is a read that worked whose window collapsed only on actions still unresolved
 * (`unresolvedOnly`), with touches this host can settle: the page reads and never settles, so it says what waits.
 * A window that collapsed for any other reason, or with one beside it, stays `unavailable`.
 */
export function zeroTouchView(raw, { role = "viewer", windowDays = 30, nowMs = 0 } = {}) {
  const observed = raw?.coverage ?? raw?.window;
  const reasons = Array.isArray(observed?.reasons) ? observed.reasons : [];
  const collapsed = observed?.partial === true && number(observed.fromMs) !== null && observed.fromMs >= (number(raw?.nowMs) ?? nowMs);
  const notStarted = raw?.state === "not-started" || collapsed && reasons.includes(ZERO_TOUCH_NOT_STARTED) && !reasons.some((r) => ZERO_TOUCH_UNREAD_REASONS.includes(r));
  const waiting = waitingOf(raw);
  // `state: "waiting"` is this projection's own word, read again: the page projects its data, and the panels project it once more.
  if (raw && typeof raw === "object" && (raw.unresolvedOnly === true || raw.state === "waiting") && raw.failure === undefined && waiting.touches > 0) return nothing("waiting", { nowMs, windowDays: [7, 30, 90].includes(raw.windowDays ?? raw.days) ? raw.windowDays ?? raw.days : windowDays, waiting });
  if (!raw || typeof raw !== "object" || raw.state === "unavailable" || reasons.includes("touch-index-unavailable") || collapsed && !notStarted) return nothing("unavailable", { nowMs, windowDays, failure: ZERO_TOUCH_FAILURES.includes(raw?.failure) ? raw.failure : null });
  if (notStarted) return nothing("not-started", { nowMs, windowDays: [7, 30, 90].includes(raw.windowDays ?? raw.days) ? raw.windowDays ?? raw.days : windowDays });
  const totals = raw.totals ?? raw.summary ?? {};
  const coverage = raw.coverage ?? raw.window ?? {};
  const out = { state: "ready", nowMs: number(raw.nowMs) ?? nowMs, windowDays: [7, 30, 90].includes(raw.windowDays ?? raw.days) ? raw.windowDays ?? raw.days : windowDays,
    coverage: { requestedFromMs: number(coverage.requestedFromMs), fromMs: number(coverage.fromMs), partial: coverage.partial === true || coverage.complete === false, reasons: Array.isArray(coverage.reasons) ? coverage.reasons.map((v) => text(v)).filter(Boolean) : [] },
    totals: { runs: count(totals.runs), touched: count(totals.touched), rate: number(totals.rate), previousRate: number(totals.previousRate), stopped: count(totals.stopped), stoppedUnattributed: count(totals.stoppedUnattributed), waitingHours: totals.waitingPartial === true ? null : number(totals.waitingHours), waitingPartial: totals.waitingPartial === true, waitingUnknown: count(totals.waitingUnknown), medianWaitMs: totals.waitingPartial === true ? null : number(totals.medianWaitMs) ?? (number(totals.medianWaitHours) === null ? null : totals.medianWaitHours * 3600000), pending: totals.waitingPartial === true ? null : count(totals.pending ?? totals.waitingNow), draftAnswers: count(totals.draftAnswers), deltaPoints: Number.isFinite(totals.deltaPoints) ? totals.deltaPoints : null },
    projects: Array.isArray(raw.projects) ? raw.projects.map((r) => breakdown(r)) : [], causes: causes(raw.causes),
    trend: Array.isArray(raw.trend) ? raw.trend.slice(-8).map((r) => ({ atMs: number(r?.atMs ?? r?.at), rate: number(r?.rate), runs: count(r?.runs), touched: count(r?.touched), partial: r?.partial === true })) : [],
    waitingRuns: Array.isArray(raw.waitingRuns ?? totals.waitingNow) ? (raw.waitingRuns ?? totals.waitingNow).map((r) => ({ runId: id(r?.runId ?? r?.jobId), parkedAt: number(r?.parkedAt) })).filter((r) => r.runId && r.parkedAt !== null) : [],
    touchedRunIds: runIds(raw.touchedRunIds), ungroupedRunIds: role === "operator" ? runIds(raw.ungroupedRunIds) : [], groups: [], fixes: [], fixesPartial: raw.fixesPartial === true, waiting, fixesOpen: count(raw.fixesOpen), fixesOpenDays: count(raw.fixesOpenDays), grouping: { enabled: raw.grouping?.enabled === true, partial: raw.grouping?.partial === true, pending: count(raw.grouping?.pending), unassigned: count(raw.grouping?.unassigned), ...(role === "operator" ? { draftsUnread: raw.grouping?.draftsUnread === true, settings: settingsShown(raw.grouping?.settings) } : {}), state: ["ready", "ok", "disabled", "pending", "partial", "failed", "configuration-unavailable", "unavailable"].includes(raw.grouping?.state) ? raw.grouping.state : "disabled", ...(["invalid", "unreadable"].includes(raw.grouping?.configuration) ? { configuration: raw.grouping.configuration } : {}), sources: role === "operator" && Array.isArray(raw.grouping?.sources ?? raw.groupingStatuses) ? (raw.grouping?.sources ?? raw.groupingStatuses).map((r) => ({ runId: id(r?.runId), status: ["unassigned", "pending", "assigned", "source-expired", "source-unavailable", "source-oversize", "candidates-expired", "group-limit", "stale", "refused", "failed"].includes(r?.status) ? r.status : "source-unavailable" })).filter((r) => r.runId) : [] } };
  // Viewer fix descriptions are generated from closed kinds; instruction text and actor identity are absent for both roles.
  out.fixes = Array.isArray(raw.fixes) ? raw.fixes.map((f) => ({ id: id(f?.id), at: number(f?.at), undoneAt: number(f?.undoneAt), kind: ["instructions", "config"].includes(f?.kind) ? f.kind : "config", groupId: id(f?.groupId), reason: typeof f?.reason === "string" && /^[a-z][a-z0-9-]{0,79}$/.test(f.reason) ? f.reason : null, triggerIndex: Number.isSafeInteger(f?.triggerIndex) && f.triggerIndex >= 0 ? f.triggerIndex : null, beforeCount: number(f?.beforeCount), beforeRuns: number(f?.beforeRuns), afterCount: number(f?.afterCount), spanMs: number(f?.spanMs), partial: f?.partial !== false, subsequentRuns: count(f?.subsequentRuns), status: ["observing", "helping", "no-change", "worse", "unknown"].includes(f?.status) ? f.status : "observing", draftRun: role === "operator" && isFixDraftJobId(f?.draftRun) ? f.draftRun : null })).filter((f) => f.id) : [];
  if (role === "operator") out.groups = Array.isArray(raw.groups) ? raw.groups.map((g) => ({ id: id(g?.id), name: text(g?.name, 120), scopeId: scope(g?.scopeId), repo: text(g?.repo), project: text(g?.project, 64), count: count(g?.count), runIds: runIds(g?.runIds), asked: g?.asked && typeof g.asked === "object" ? { runs: count(g.asked.runs), questions: count(g.asked.questions), runIds: runIds(g.asked.runIds).slice(0, 5) } : null, status: ["open", "fixed", "unassigned"].includes(g?.status) ? g.status : "open", fixedAt: number(g?.fixedAt), triggerIndex: Number.isSafeInteger(g?.triggerIndex) && g.triggerIndex >= 0 ? g.triggerIndex : null, room: number(g?.room), called: text(g?.called, 120), draftNot: Object.hasOwn(FIX_DRAFT_NOT, g?.draftNot ?? "") ? g.draftNot : null, draft: g?.draft ? fixDraftShown(g.draft) : null, trial: trialShown(g?.trial ?? null), trialArgv: argvShown(g?.trialArgv), trialStop: Object.hasOwn(TRIAL_STOP_WORDS, g?.trialStop ?? "") ? g.trialStop : null })).filter((g) => g.id) : [];
  return out;
}
export const ZERO_TOUCH_CAUSE_KEYS = CAUSES;
