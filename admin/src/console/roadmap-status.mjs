/**
 * Issue #1254: what a roadmap's items are doing now, what holds them, and when each is likely to be worked, for the
 * Roadmap tab, a project's Overview and the fleet's timeline.
 *
 * WHAT EACH ITEM IS DOING, from the console's own snapshot (no read of its own): a run of the item queued or running
 * (`active`), a run that ended waiting for a person (`parked`: a question, or an approval of one action), and a request
 * held until a time or a condition (`held`, the wait gate's). Matched to the roadmap's references by the item's id-only
 * label (the run record's `targetFor`): a forge job's `owner/repo#12` is `github:owner/repo#12`, an Azure job's
 * `Project/repo#12` is the work item `azure:Project#12`. A held row names no forge, so it is matched to the project's
 * members by its repository. References and closed words only: never a title, a question or a reason.
 *
 * WHEN, as a Gantt draws it (`scheduleRoadmap`): an item the flow forecast keeps its forecast. Every other item is
 * estimated, and drawn as one: Now's items start today, side by side; then Next's and Later's, in their order, each in
 * the first of the project's Now slots to come free, never before the items it depends on end (the flow's `dependsOn`
 * and the forge's own blocking links). An estimate is a picture of the order, never a promise.
 */

const DAY_MS = 86_400_000;
/** How long an item with no forecast is drawn as taking, in days. */
export const ROADMAP_ESTIMATE_DAYS = 3;
/** The longest forecast drawn as one, in days: a stored forecast past it (or dated outside 2000 to 2100) is an estimate. */
export const ROADMAP_FORECAST_DAYS_MAX = 366;
const FORECAST_FROM = Date.UTC(2000, 0, 1);
const FORECAST_TO = Date.UTC(2100, 0, 1);

const TARGET_RE = /^(.+?)([#!])([1-9][0-9]{0,9})$/;

/** The roadmap reference of a run's target (`targetFor`'s label) on forge `kind`, or null. */
export function refOfTarget(kind, target) {
  const m = TARGET_RE.exec(typeof target === "string" ? target : "");
  if (!m) return null;
  if (kind === "azure") {
    // A work item belongs to its Azure project (`azure:Project#77`); a pull request to its repository (`azure:Project/repo!5`).
    if (m[2] === "!") return m[1].includes("/") ? `azure:${m[1]}!${m[3]}` : null;
    const project = m[1].split("/")[0];
    return project ? `azure:${project}#${m[3]}` : null;
  }
  return ["github", "gitlab", "forgejo"].includes(kind) ? `${kind}:${m[1]}${m[2]}${m[3]}` : null;
}

/**
 * A held row's reference: its target's repository matched against the project's members, or null. A held row names no
 * forge, so a repository two members share (the same path on two forges) is ambiguous and matches neither.
 */
function refOfHeld(target, members) {
  const m = TARGET_RE.exec(typeof target === "string" ? target : "");
  if (!m) return null;
  const kinds = members.filter((member) => member.slice(member.indexOf(":") + 1) === m[1]).map((member) => member.slice(0, member.indexOf(":")));
  return kinds.length === 1 ? refOfTarget(kinds[0], target) : null;
}

/**
 * Each item's state now, as `Map<ref, { running, parked, held }>`: `running` the jobs queued or running for it
 * (`{ jobId }`), `parked` its runs waiting for a person (`{ by: "question" | "approval", action?, jobId }`), `held` its
 * requests waiting for a time or a condition (`{ until, jobId }`, `until` epoch ms or null). `members` the project's
 * member labels; `project` its id, so a held row another project's runs hold (the row names its project) is left out.
 */
export function itemStatuses(snapshot, members = [], project = null) {
  const out = new Map();
  const at = (ref) => {
    if (!out.has(ref)) out.set(ref, { running: [], parked: [], held: [] });
    return out.get(ref);
  };
  const labels = (Array.isArray(members) ? members : []).filter((m) => typeof m === "string" && m.includes(":"));
  for (const a of Array.isArray(snapshot?.active) ? snapshot.active : []) {
    const ref = refOfTarget(a?.kind, a?.target);
    if (ref) at(ref).running.push({ jobId: typeof a.jobId === "string" ? a.jobId : null });
  }
  for (const p of Array.isArray(snapshot?.parked) ? snapshot.parked : []) {
    if (p?.answered === true) continue;
    const ref = refOfTarget(p?.kind, p?.target);
    if (!ref) continue;
    at(ref).parked.push(p.reason === "awaiting-approval" ? { by: "approval", action: typeof p.approval?.action === "string" ? p.approval.action : null, jobId: p.jobId ?? null } : { by: "question", jobId: p.jobId ?? null });
  }
  for (const h of Array.isArray(snapshot?.held?.rows) ? snapshot.held.rows : []) {
    if (typeof project === "string" && typeof h?.project === "string" && h.project !== project) continue;
    const ref = refOfHeld(h?.target, labels);
    if (ref) at(ref).held.push({ until: Number.isFinite(h.after) ? h.after : null, jobId: typeof h.jobId === "string" ? h.jobId : null });
  }
  return out;
}

/** What waits on an item, as the one word a bar and a chip say first: `parked`, `held`, `running`, or null. */
export function statusWordOf(status) {
  if (!status) return null;
  if (status.parked.length > 0) return "parked";
  if (status.held.length > 0) return "held";
  if (status.running.length > 0) return "running";
  return null;
}

/**
 * The bars of a Gantt: `[{ ref, lane, start, end, estimated, after }]` for every item on Now, Next and Later. `items` the
 * lanes' items in order (`{ ref, lane, forecast, after }`, `after` the references it depends on), `now` today's start in
 * epoch ms, `slots` the project's Now limit (how many items are worked side by side).
 */
export function scheduleRoadmap(items, { now, slots = 2 } = {}) {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const width = Number.isSafeInteger(slots) && slots > 0 ? slots : 2;
  const list = Array.isArray(items) ? items : [];
  const known = new Set(list.map((i) => i.ref));
  const afterOf = (item) => [...new Set((Array.isArray(item.after) ? item.after : []).filter((r) => known.has(r) && r !== item.ref))];
  const ends = new Map();
  const bars = new Map();
  // A forecast keeps its own place.
  for (const item of list) {
    const f = item.forecast;
    const start = f && typeof f.start === "string" ? Date.parse(`${f.start}T00:00:00Z`) : NaN;
    if (!Number.isFinite(start) || start < FORECAST_FROM || start > FORECAST_TO || !Number.isSafeInteger(f.days) || f.days <= 0 || f.days > ROADMAP_FORECAST_DAYS_MAX) continue;
    ends.set(item.ref, start + f.days * DAY_MS);
    bars.set(item.ref, { ref: item.ref, lane: item.lane, start, end: start + f.days * DAY_MS, estimated: false, after: afterOf(item) });
  }
  // Every other item in lane order, but never before what it depends on: the first whose dependencies all have an end
  // goes next; a cycle (which the judge refuses in a flow's update, but a forge's links may hold) falls back to lane order.
  const free = Array.from({ length: width }, () => today);
  const pending = list.filter((item) => !bars.has(item.ref));
  // An item on a cycle of what is still pending: drawn first when nothing is ready, so no item outside the cycle starts
  // before what it depends on.
  const onCycle = (start) => {
    const seen = new Set();
    const stack = afterOf(start).filter((r) => !ends.has(r));
    while (stack.length > 0) {
      const r = stack.pop();
      if (r === start.ref) return true;
      if (seen.has(r)) continue;
      seen.add(r);
      const item = pending.find((i) => i.ref === r);
      if (item) stack.push(...afterOf(item).filter((x) => !ends.has(x)));
    }
    return false;
  };
  while (pending.length > 0) {
    let index = pending.findIndex((item) => afterOf(item).every((r) => ends.has(r)));
    if (index < 0) index = Math.max(0, pending.findIndex(onCycle));
    const [item] = pending.splice(index, 1);
    const after = afterOf(item);
    let slot = 0;
    for (let s = 1; s < free.length; s += 1) if (free[s] < free[slot]) slot = s;
    const start = Math.max(today, free[slot], ...after.map((r) => ends.get(r) ?? today));
    const end = start + ROADMAP_ESTIMATE_DAYS * DAY_MS;
    free[slot] = end;
    ends.set(item.ref, end);
    bars.set(item.ref, { ref: item.ref, lane: item.lane, start, end, estimated: true, after });
  }
  return list.map((item) => bars.get(item.ref));
}
