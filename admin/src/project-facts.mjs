/**
 * What the Projects list and a project's Overview read of each project beside the snapshot (issue #1363), as plain page data: the budget's
 * split, health (#1316), how much it knows (#1317), its council's record (#1242) and what was delivered (#1308). PURE.
 *
 * ONE SHAPE FOR EVERY ROLE. Each function here rebuilds its value from ids, references, numbers, times and closed words, so a value put
 * through it twice is the same value: the loader makes a page's data with it, and an agent's copy of that page (`agent-read.mjs`) is made by
 * it again. A project's id is a key here, never a field's name, so a project called `notes` or `text` is not taken for one.
 * What a person or a model wrote (a note's words) is only in `knowledgeFacts`' `proposals`, which `words` alone keeps.
 *
 * NOT KNOWN IS NULL, never zero: each caller draws it as "not known".
 */
import { COUNCIL_BAR } from "@edgehero/pi-dispatch/council-count";
import { HEALTH_REPAIR_REASONS } from "@edgehero/pi-dispatch/health-repair";
import { HEALTH_STATES, HEALTH_UNKNOWN_REASONS } from "@edgehero/pi-dispatch/health-state";

const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const WORD_RE = /^[A-Za-z0-9_][A-Za-z0-9._:@/+#!~-]{0,299}$/;
/** How many projects a map holds, and how many rows a project's list does. */
const PROJECTS_MAX = 500;
const ROWS_MAX = 64;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const int = (v) => (Number.isSafeInteger(v) ? v : null);
const id = (v) => (typeof v === "string" && WORD_RE.test(v) ? v : null);
const one = (list, v, otherwise = null) => (list.includes(v) ? v : otherwise);
const list = (v) => (Array.isArray(v) ? v : []);
const time = (v) => (typeof v === "string" ? (Number.isFinite(Date.parse(v)) ? Date.parse(v) : null) : int(v));
/** A map of project id to what `of` makes of its value. */
const perProject = (value, of) => Object.fromEntries((plain(value) ? Object.entries(value) : []).filter(([key]) => PROJECT_RE.test(key)).slice(0, PROJECTS_MAX).map(([key, v]) => [key, of(v)]));

/** The numbers of the outcomes report (`readOutcomes`) a page draws of a project. */
export const DELIVERED_NUMBERS = Object.freeze(["pullRequests", "merged", "closedUnmerged", "open", "firstPass", "firstPassUnknown", "firstPassShare", "timeToMergeMs", "timeToMergeUnknown", "costPerMergedMicros", "costUnknown", "reverted"]);
/** What was delivered (`deliveredOf`): numbers alone. */
export function deliveredFacts(value) {
  const state = one(["ready", "off", "not-started"], value?.state, "unread");
  return { state, partial: value?.partial === true, projects: perProject(value?.projects, (v) => ({ ...Object.fromEntries(DELIVERED_NUMBERS.map((k) => [k, num(v?.[k])])), partial: v?.partial === true })) };
}

export const SPLIT_STATES = Object.freeze(["split", "no-split", "no-envelope", "unread"]);
/**
 * What each project paid in the budget's window against its share: `{ state, window, floor, projects: { [id]: { used, share, floor, weight } } }`.
 * `state` is one of `SPLIT_STATES`: no envelope is a deployment without shares, whose amounts are what its runs settled.
 */
export function splitFacts(value) {
  return { state: one(SPLIT_STATES, value?.state, "unread"), window: one(["day", "week", "month"], value?.window, "week"), atLeast: value?.atLeast === true, projects: perProject(value?.projects, (v) => ({ used: num(v?.used), share: num(v?.share), floor: num(v?.floor), weight: num(v?.weight) })) };
}

/** `splitFacts` over the allocation's own view (`assembleAllocationView`), for the projects `ids`. */
export function splitOfAllocation(view, ids) {
  if (!plain(view) || view.problem) return splitFacts(null);
  const own = (map, key) => (plain(map) && Object.hasOwn(map, key) ? map[key] : null);
  const spent = view.unreachable || !plain(view.spend) ? null : view.spend.projects;
  return splitFacts({ state: view.unreachable || view.stateProblem ? "unread" : view.state ? "split" : "no-split", window: view.window, projects: Object.fromEntries(ids.map((key) => [key, { used: own(spent, key), share: own(view.state?.allocations, key), floor: own(view.floors, key), weight: own(view.state?.weights, key) }])) });
}

const MEASURES = Object.freeze(["ci-red-hours", "open-items", "oldest-open-days", "probe"]);
const targetFacts = (t) => ({
  id: id(t?.id), measure: one(MEASURES, t?.measure), repo: id(t?.repo), label: typeof t?.label === "string" ? t.label.slice(0, 100) : null, probe: id(t?.probe), max: num(t?.max), min: num(t?.min), state: one(HEALTH_STATES, t?.state, "unknown"),
  value: num(t?.value), atLeast: t?.atLeast === true, valueAt: time(t?.valueAt), at: time(t?.at), offSince: time(t?.offSince),
  unknown: plain(t?.unknown) ? { reason: one(HEALTH_UNKNOWN_REASONS, t.unknown.reason), since: time(t.unknown.since) } : null,
  issues: list(t?.issues).slice(0, 4).map((i) => ({ repo: id(i?.repo), number: int(i?.number), state: one(["opening", "open", "closed"], i?.state) })),
});
const repairFacts = (r) => (!plain(r) ? null : {
  triggers: list(r.triggers).filter(Number.isSafeInteger).slice(0, ROWS_MAX), matched: int(r.matched) ?? 0, count: int(r.count) ?? 0, met: r.met === true || r.bar?.met === true,
  compared: list(r.compared).slice(0, 10).map((c) => ({ at: time(c?.at), jobId: id(c?.jobId), started: id(c?.started), would: id(c?.would), same: c?.same === true })),
  verdicts: list(r.verdicts).slice(0, 10).map((v) => ({ at: time(v?.at), issue: id(v?.issue), target: id(v?.target), would: v?.would === true, reason: one(HEALTH_REPAIR_REASONS, v?.reason, "unread"), trigger: int(v?.trigger) })),
});
/** Each project's health targets and what a repair would have started: `{ state: "read" | "unread", projects: { [id]: { everyMinutes, targets, repair } } }`. */
export function healthFacts(value) {
  if (plain(value) && Array.isArray(value.sources)) {
    const projects = {};
    const of = (key) => (projects[key] ??= { everyMinutes: null, targets: [], repair: null });
    for (const s of value.sources) if (PROJECT_RE.test(s?.project ?? "")) { const p = of(s.project); p.everyMinutes = Math.min(p.everyMinutes ?? Infinity, int(s.intervalMinutes) ?? Infinity); p.targets.push(...list(s.targets)); }
    for (const [key, p] of Object.entries(value.projects ?? {})) if (PROJECT_RE.test(key)) of(key).repair = p?.repair ?? null;
    return healthFacts({ state: "read", projects });
  }
  if (value?.state !== "read") return { state: "unread", projects: {} };
  return { state: "read", projects: perProject(value.projects, (p) => ({ everyMinutes: int(p?.everyMinutes), targets: list(p?.targets).slice(0, ROWS_MAX).map(targetFacts), repair: repairFacts(p?.repair) })) };
}

/**
 * How much one project knows: `{ state, answers, reconfirm, notes }`, each a count or null where it is not known, and for a load whose words an
 * operator reads (`words`) the notes that wait, newest first.
 */
export function knowledgeFacts(value, { project = null, words = false } = {}) {
  const row = Array.isArray(value?.counts) ? value.counts.find((c) => c?.project === project) ?? null : value;
  const out = { state: plain(value) && (Array.isArray(value.counts) || value.state === "read") ? "read" : "unread", answers: int(row?.answers), reconfirm: int(row?.reconfirm), notes: int(row?.notes) };
  if (!words || !Array.isArray(value?.proposals)) return out;
  const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : null);
  return { ...out, proposals: value.proposals.filter((n) => project === null || n?.project === project).slice(0, 3).map((n) => ({ id: id(n?.id), title: text(n?.title, 200), text: text(n?.text, 4000), sources: list(n?.sources).slice(0, 8).map((s) => ({ path: text(s?.path, 300) })), runId: id(n?.runId), at: time(n?.at) })) };
}

/** Each project's council against its bar, and one project's day: `{ [id]: { requests, agreed, would, today } }`; null for one that was not read. */
export const councilFacts = (value) => perProject(value, (v) => (!plain(v) ? null : { requests: COUNCIL_BAR.requests, would: int(v.would), agreed: int(v.agreed), today: plain(v.today) ? { councils: int(v.today.councils), settled: int(v.today.settled), split: int(v.today.split) } : null }));
/** What a project's councils came to since the day began, by the closed words of their records. */
export function councilDayOf(records, now) {
  const from = Math.floor(now / 86_400_000) * 86_400_000;
  const mine = list(records).filter((r) => (int(r?.endedAt) ?? int(r?.startedAt) ?? 0) >= from);
  const said = (...words) => mine.filter((r) => list(r.outcomes).some((w) => words.includes(w))).length;
  return { councils: mine.length, settled: said("settled", "would-settle"), split: said("split") };
}
